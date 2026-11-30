import { NextResponse } from 'next/server'
import { partnerCorsHeaders } from '@/lib/partner-api'
import { authenticateCommerceRequest } from '@/lib/commerce/keys.server'
import { loadCommerceCatalog } from '@/lib/commerce/catalog.server'
import { loadAppState } from '@/lib/server-store'
import { resolveStoreMenu, sanitizeStoreMenu, suggestStoreMenu, type CategoryCount } from '@/lib/commerce/menu'

export const dynamic = 'force-dynamic'

// ── Deed Commerce store menu — GET /api/public/v1/commerce/menu ─────────────
// The departments the online store shows in its Shop menu, in order, as set in
// Settings → Online store. Each department lists its categories with counts:
// in-stock products for product departments, listed items for service
// departments (IT services, installations…), which never run out.
// Each department also carries `navLabel` (its short name for the header bar)
// and `inBar` (whether it gets its own header button; the rest are reached from
// All categories). Until the menu is set up, departments are suggested from
// category names.

const json = (body: unknown, request: Request, init?: ResponseInit) =>
  NextResponse.json(body, { ...init, headers: { ...partnerCorsHeaders(request), ...(init?.headers ?? {}) } })

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: partnerCorsHeaders(request) })
}

export async function GET(request: Request) {
  const auth = await authenticateCommerceRequest(request)
  if (!auth.ok) return json({ error: auth.error }, request, { status: auth.status })
  const [items, state] = await Promise.all([loadCommerceCatalog({}), loadAppState(['deed_companySettings'])])
  const counts = new Map<string, CategoryCount>()
  for (const item of items) {
    const name = (item.category || '').trim()
    if (!name) continue
    const c = counts.get(name.toLowerCase()) ?? { category: name, inStock: 0, listed: 0 }
    c.listed++
    if (item.inStock) c.inStock++
    counts.set(name.toLowerCase(), c)
  }
  const saved = (state.deed_companySettings as { storeMenu?: unknown } | undefined)?.storeMenu
  const menu = saved ? sanitizeStoreMenu(saved) : suggestStoreMenu([...counts.values()].map(c => c.category))
  return json({
    departments: resolveStoreMenu(menu, [...counts.values()]),
    meta: { configured: Boolean(saved), generatedAt: new Date().toISOString() },
  }, request, { headers: { 'Cache-Control': 'private, max-age=60' } })
}
