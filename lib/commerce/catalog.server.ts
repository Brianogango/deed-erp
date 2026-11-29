import 'server-only'
import prisma from '@/lib/prisma'
import { loadAppState } from '@/lib/server-store'
import { inferTrackingMethod, isSerialTracking } from '@/lib/inventory-identifiers'
import { partnerImagesFromSlots, type ProductImageSlot } from '@/lib/product-images'
import { matchCatalogPhotoPack } from '@/lib/catalog-photos'
import { resolveProductType } from '@/lib/product-label-meta'
import { UNIT_TESTS_KEY } from '@/lib/inventory/unit-tests.server'
import type { UnitTest } from '@/lib/inventory/unit-tests'
import { retailPrice, stockByLocation, unitPassport, type CommerceSerial } from './catalog'

type Json = Record<string, unknown>
const arr = <T = Json>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
const rec = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})

export interface CatalogQuery { q?: string | null; category?: string | null; productType?: 'new' | 'refurbished' | null; productId?: string | null; withUnits?: boolean }

/**
 * Products the store may show, with the retail price and stock per collection
 * point. Same publishing rules as the partner feed (active, sellable, not in a
 * hidden category); priced at the ERP selling price instead of the reseller price.
 */
export async function loadCommerceCatalog(query: CatalogQuery) {
  const { q, category, productId } = query
  const [rows, state] = await Promise.all([
    prisma.product.findMany({
      where: {
        isActive: true,
        sellingPrice: { gt: 0 },
        ...(productId ? { id: productId } : {}),
        ...(category ? { category: { is: { name: { equals: category, mode: 'insensitive' } } } } : {}),
        ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { sku: { contains: q, mode: 'insensitive' } }, { description: { contains: q, mode: 'insensitive' } }] } : {}),
      },
      select: {
        id: true, sku: true, name: true, description: true, sellingPrice: true, productType: true, specs: true, updatedAt: true, trackingMethod: true,
        category: { select: { name: true } },
        images: { select: { sortOrder: true, isPrimary: true }, orderBy: { sortOrder: 'asc' } },
      },
      orderBy: { name: 'asc' },
    }),
    loadAppState(['deed_products', 'deed_serials', 'deed_bulkStock', 'deed_companySettings', ...(query.withUnits ? [UNIT_TESTS_KEY] : [])]),
  ])

  const hidden = new Set(arr<string>(rec(state.deed_companySettings).partnerHiddenCategories).map(c => String(c).trim().toLowerCase()).filter(Boolean))
  const json = new Map(arr(state.deed_products).filter(p => p?.id).map(p => [String(p.id), p]))
  const serials = arr<CommerceSerial>(state.deed_serials).filter(s => s?.productId)
  const bulk = arr<{ productId: string; location: string; qty: number }>(state.deed_bulkStock).filter(b => b?.productId)
  const tests = query.withUnits ? arr<UnitTest>(state[UNIT_TESTS_KEY]) : []

  return rows.flatMap(row => {
    const jp = json.get(row.id) ?? {}
    if (jp.isActive === false || jp.canBeSold === false) return []
    const cat = (jp.category as string | undefined) ?? row.category?.name ?? null
    if (cat && hidden.has(cat.trim().toLowerCase())) return []
    const price = retailPrice(row.sellingPrice != null ? Number(row.sellingPrice) : null, jp.sellingPrice, jp.salePrice)
    if (price === null) return []
    const productType = resolveProductType(jp.productType, row.productType)
    if (query.productType && productType !== query.productType) return []
    const serialTracked = isSerialTracking(inferTrackingMethod({
      trackingMethod: (jp.trackingMethod as string | undefined) ?? row.trackingMethod, category: cat,
      requiresSerial: jp.requiresSerial as boolean | undefined, unit: jp.unit as string | undefined,
    }))
    const stock = stockByLocation(row.id, serialTracked, serials, bulk)
    const uploaded: Partial<Record<ProductImageSlot, boolean>> = {}
    for (const image of row.images ?? []) {
      const slot = image.sortOrder === 2 ? 2 : image.isPrimary || image.sortOrder === 1 ? 1 : null
      if (slot) uploaded[slot] = true
    }
    const pack = Object.keys(uploaded).length ? null : matchCatalogPhotoPack(row.name, row.sku)
    const months = Number(jp.warrantyMonths)
    const units = query.withUnits && serialTracked
      ? serials.filter(s => s.productId === row.id).flatMap(s => { const u = unitPassport(s, tests, price); return u ? [u] : [] })
      : undefined
    return [{
      id: row.id,
      sku: row.sku,
      name: row.name,
      description: row.description || '',
      category: cat,
      productType,
      specs: rec(row.specs),
      price,
      currency: 'KES',
      /** Set when a campaign price applies (A6.3); none run in the ERP yet. */
      dealPrice: null as number | null,
      warrantyMonths: Number.isFinite(months) && months > 0 ? months : null,
      serialTracked,
      stock,
      inStock: stock.total >= 1,
      images: partnerImagesFromSlots(row.id, uploaded, pack?.id ?? null),
      updatedAt: row.updatedAt.toISOString(),
      ...(units ? { units } : {}),
    }]
  })
}
