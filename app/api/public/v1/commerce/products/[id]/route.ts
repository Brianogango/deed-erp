import { NextResponse } from 'next/server'
import { partnerCorsHeaders } from '@/lib/partner-api'
import { authenticateCommerceRequest } from '@/lib/commerce/keys.server'
import { loadCommerceCatalog } from '@/lib/commerce/catalog.server'
import { loadAppState } from '@/lib/server-store'
import { sanitizeStoreMenu, suggestStoreMenu } from '@/lib/commerce/menu'
import { careOffers, sanitizeCare } from '@/lib/commerce/care'
import { suggestAddons } from '@/lib/commerce/addons'

export const dynamic = 'force-dynamic'

// ── GET /api/public/v1/commerce/products/{id} ───────────────────────────────
// One product for the store's product page. Serial-tracked machines also list
// every unit that can be sold right now with its unit passport (grade, battery
// and storage health, checks passed, cosmetic notes) from the latest bench
// test. Serials are masked to their last three characters.
//
// Also returned: `care` — the Deed Care+ plans on offer for this item, each
// priced as a percentage of the item's price — and `addons` — up to three
// in-stock accessories suggested automatically from the groups set for this
// item's Shop-menu group (Settings → Online store).

const json = (body: unknown, request: Request, init?: ResponseInit) =>
  NextResponse.json(body, { ...init, headers: { ...partnerCorsHeaders(request), ...(init?.headers ?? {}) } })

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: partnerCorsHeaders(request) })
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateCommerceRequest(request)
  if (!auth.ok) return json({ error: auth.error }, request, { status: auth.status })
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'Product not found' }, request, { status: 404 })
  const [[item], catalog, state] = await Promise.all([
    loadCommerceCatalog({ productId: id, withUnits: true }),
    loadCommerceCatalog({}),
    loadAppState(['deed_companySettings']),
  ])
  if (!item) return json({ error: 'Product not found' }, request, { status: 404 })
  const settings = (state.deed_companySettings ?? {}) as { storeMenu?: unknown; deedCare?: unknown }
  const menu = settings.storeMenu ? sanitizeStoreMenu(settings.storeMenu) : suggestStoreMenu([...new Set(catalog.map(c => c.category ?? '').filter(Boolean))])
  const care = careOffers(sanitizeCare(settings.deedCare ?? null), { price: item.dealPrice ?? item.price, productType: item.productType, warrantyMonths: item.warrantyMonths })
  const addons = suggestAddons(item, catalog, menu).map(a => ({ id: a.id, name: a.name, category: a.category, price: a.price, dealPrice: a.dealPrice, images: a.images.slice(0, 1) }))
  return json({ item, care, addons }, request, { headers: { 'Cache-Control': 'private, max-age=15' } })
}
