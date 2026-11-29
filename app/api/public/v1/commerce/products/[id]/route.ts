import { NextResponse } from 'next/server'
import { partnerCorsHeaders } from '@/lib/partner-api'
import { authenticateCommerceRequest } from '@/lib/commerce/keys.server'
import { loadCommerceCatalog } from '@/lib/commerce/catalog.server'

export const dynamic = 'force-dynamic'

// ── GET /api/public/v1/commerce/products/{id} ───────────────────────────────
// One product for the store's product page. Serial-tracked machines also list
// every unit that can be sold right now with its unit passport (grade, battery
// and storage health, checks passed, cosmetic notes) from the latest bench
// test. Serials are masked to their last three characters.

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
  const [item] = await loadCommerceCatalog({ productId: id, withUnits: true })
  if (!item) return json({ error: 'Product not found' }, request, { status: 404 })
  return json({ item }, request, { headers: { 'Cache-Control': 'private, max-age=15' } })
}
