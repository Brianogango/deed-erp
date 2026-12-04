/**
 * Test bench results for a period: every test finished in it (retests
 * included, not only each machine's latest), who tested, what passed and
 * failed, and the usual reasons for failing. Pure.
 */
import { effectiveResult, type UnitTest } from '@/lib/inventory/unit-tests'

export type TestResultRow = {
  id: string
  completedAt: string
  serialNumber: string
  productName: string
  number: number
  testerName: string
  result: 'passed' | 'passed_override' | 'failed'
  failReasons: string[]
}

export type TesterRow = { name: string; tested: number; passed: number; failed: number; passRate: number | null }

export type TestResultsReport = {
  totals: {
    tested: number
    machines: number
    passed: number
    passedOverride: number
    failed: number
    passRate: number | null
    firstTests: number
    firstPassed: number
    retests: number
    retestsPassed: number
  }
  testers: TesterRow[]
  reasons: Array<{ reason: string; count: number }>
  rows: TestResultRow[]
}

const rate = (passed: number, total: number) => (total ? Math.round(passed / total * 100) : null)

/** "Battery 52%" and "KB: two keys dead" group under "Battery" and "KB". */
export function reasonGroup(reason: string): string {
  const r = reason.trim()
  if (/^battery\s+\d+%$/i.test(r)) return 'Battery below the limit'
  const short = /^([^:]{1,40}):/.exec(r)?.[1]
  return (short ?? r).trim()
}

/** `from`/`to` are instants: [from, to). */
export function buildTestResults(tests: UnitTest[], range: { from: number; to: number }): TestResultsReport {
  const rows: TestResultRow[] = []
  for (const t of tests) {
    const result = effectiveResult(t)
    if (result === 'pending' || !t.completedAt) continue
    const at = Date.parse(t.completedAt)
    if (Number.isNaN(at) || at < range.from || at >= range.to) continue
    rows.push({
      id: t.id,
      completedAt: t.completedAt,
      serialNumber: t.serialNumber,
      productName: t.productName,
      number: Number(t.number) || 1,
      testerName: t.testedByName || t.startedByName || 'Unknown',
      result,
      failReasons: t.failReasons ?? [],
    })
  }
  rows.sort((a, b) => b.completedAt.localeCompare(a.completedAt))

  const passedRows = rows.filter(r => r.result !== 'failed')
  const first = rows.filter(r => r.number <= 1)
  const retests = rows.filter(r => r.number > 1)

  const testers = new Map<string, TesterRow>()
  for (const r of rows) {
    const t = testers.get(r.testerName) ?? { name: r.testerName, tested: 0, passed: 0, failed: 0, passRate: null }
    t.tested++
    if (r.result === 'failed') t.failed++; else t.passed++
    testers.set(r.testerName, t)
  }

  const reasons = new Map<string, number>()
  for (const r of rows) {
    if (r.result === 'passed') continue
    // One count per reason per test.
    for (const g of new Set(r.failReasons.map(reasonGroup))) reasons.set(g, (reasons.get(g) ?? 0) + 1)
  }

  return {
    totals: {
      tested: rows.length,
      machines: new Set(rows.map(r => r.serialNumber)).size,
      passed: passedRows.length,
      passedOverride: rows.filter(r => r.result === 'passed_override').length,
      failed: rows.length - passedRows.length,
      passRate: rate(passedRows.length, rows.length),
      firstTests: first.length,
      firstPassed: first.filter(r => r.result !== 'failed').length,
      retests: retests.length,
      retestsPassed: retests.filter(r => r.result !== 'failed').length,
    },
    testers: [...testers.values()]
      .map(t => ({ ...t, passRate: rate(t.passed, t.tested) }))
      .sort((a, b) => b.tested - a.tested || a.name.localeCompare(b.name)),
    reasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)).slice(0, 8),
    rows,
  }
}
