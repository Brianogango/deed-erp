import { NextResponse } from 'next/server'
import { getRequiredSession, requirePermission, withApiErrorHandling } from '@/lib/auth/api'
import { writeFinancialAudit } from '@/lib/finance-audit'
import { loadAppState, saveStoreKeys } from '@/lib/server-store'
import { ORG_POSITIONS_KEY, sanitizePositions } from '@/lib/hr/org-positions'

export const dynamic = 'force-dynamic'

/** The company's positions chart (roles and who holds them). */
export async function GET() {
  return withApiErrorHandling(async () => {
    await getRequiredSession()
    const state = await loadAppState([ORG_POSITIONS_KEY]).catch(() => ({})) as Record<string, unknown>
    const raw = state[ORG_POSITIONS_KEY]
    const saved = raw !== undefined && raw !== null
    return NextResponse.json({ positions: sanitizePositions(raw), saved })
  })
}

/** Replace the whole chart (HR edits it as one drawing). */
export async function PUT(request: Request) {
  return withApiErrorHandling(async () => {
    const actor = await requirePermission('manageHR')
    const body = await request.json().catch(() => ({}))
    const positions = sanitizePositions(body?.positions)
    await saveStoreKeys({ [ORG_POSITIONS_KEY]: JSON.stringify(positions) })
    await writeFinancialAudit({ userId: actor.id, action: 'org_chart.saved', entityType: 'org_chart', entityId: 'positions', newValues: { positions: positions.length } })
    return NextResponse.json({ positions })
  })
}
