import { NextResponse } from 'next/server'
import { partnerCorsHeaders } from '@/lib/partner-api'
import { authenticateCommerceRequest } from '@/lib/commerce/keys.server'
import { loadCommerceCatalog } from '@/lib/commerce/catalog.server'

export const dynamic = 'force-dynamic'

// ── Deed Commerce catalogue — GET /api/public/v1/commerce/products ──────────
// For Deed's own online store only: a partner key with the `commerce` scope.
// Returns the retail (selling) price, stock per collection point
// (warehouse, shop) and whether each product can be collected today. Cost,
// supplier and reseller prices are never included.
//
// Query: page, pageSize (max 100), q, category, productType (new | refurbished),
//        inStock=1 (only products with stock).

const json = (body: unknown, request: Request, init?: ResponseInit) =>
  NextResponse.json(body, { ...init, headers: { ...partnerCorsHeaders(request), ...(init?.headers ?? {}) } })

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: partnerCorsHeaders(request) })
}

export async function GET(request: Request) {
  const auth = await authenticateCommerceRequest(request)
  if (!auth.ok) return json({ error: auth.error }, request, { status: auth.status })
  const url = new URL(request.url)
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 50))
  const type = (url.searchParams.get('productType') || url.searchParams.get('condition') || '').toLowerCase()
  const items = await loadCommerceCatalog({
    q: url.searchParams.get('q')?.trim() || null,
    category: url.searchParams.get('category')?.trim() || null,
    productType: type === 'new' || type === 'refurbished' ? type : null,
  })
  const filtered = url.searchParams.get('inStock') === '1' ? items.filter(i => i.inStock) : items
  const total = filtered.length
  return json({
    items: filtered.slice((page - 1) * pageSize, page * pageSize),
    pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    meta: { currency: 'KES', priceIncludesVat: true, generatedAt: new Date().toISOString() },
  }, request, { headers: { 'Cache-Control': 'private, max-age=30' } })
}
