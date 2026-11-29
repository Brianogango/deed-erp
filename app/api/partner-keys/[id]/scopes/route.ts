import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { withApiErrorHandling, requirePermission } from '@/lib/auth/api'
import { writeFinancialAudit } from '@/lib/finance-audit'
import { KNOWN_SCOPES, readKeyScopes, setKeyScopes, type KeyScope } from '@/lib/commerce/keys.server'

/** Turn scopes on or off for a partner key, e.g. `commerce` for Deed's own online store. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApiErrorHandling(async () => {
    const actor = await requirePermission('admin.partner_keys')
    const key = await prisma.partnerApiKey.findUnique({ where: { id } })
    if (!key || !key.isActive) return NextResponse.json({ error: 'Key not found' }, { status: 404 })
    const body = await request.json().catch(() => ({}))
    const scopes = (Array.isArray(body?.scopes) ? body.scopes : []).filter((s: unknown): s is KeyScope => KNOWN_SCOPES.includes(s as KeyScope))
    const before = (await readKeyScopes())[id] ?? []
    await setKeyScopes(id, scopes)
    await writeFinancialAudit({ userId: actor.id, action: 'partner_key_scopes', entityType: 'partner_api_key', entityId: id, oldValues: { scopes: before }, newValues: { scopes } })
    return NextResponse.json({ ok: true, scopes })
  })
}
