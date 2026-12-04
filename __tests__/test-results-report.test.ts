import { describe, expect, it } from 'vitest'
import { buildTestResults, reasonGroup } from '@/lib/inventory/test-results'
import { refurbDateRange } from '@/lib/refurbishment/weekly-report'
import type { UnitTest } from '@/lib/inventory/unit-tests'

let n = 0
function test(p: Partial<UnitTest>): UnitTest {
  n++
  return {
    id: `t${n}`, serialId: `s${n}`, serialNumber: `SN${n}`, productId: 'p1', productName: 'HP 840 G5',
    number: 1, status: 'completed', isLaptop: true, startedAt: '2026-12-01T06:00:00.000Z',
    checks: [], installs: {}, spec: {}, issues: [],
    ...p,
  } as UnitTest
}

describe('refurbDateRange', () => {
  it('covers both days in Kenya time', () => {
    const r = refurbDateRange('2026-12-01', '2026-12-03')
    expect(new Date(r.from).toISOString()).toBe('2026-11-30T21:00:00.000Z')
    expect(new Date(r.to).toISOString()).toBe('2026-12-03T21:00:00.000Z')
    expect(r.label).toBe('1 Dec 2026 – 3 Dec 2026')
    expect(r.start).toBe('2026-12-01')
  })
  it('swaps dates typed the wrong way round and labels a single day', () => {
    expect(refurbDateRange('2026-12-03', '2026-12-01').start).toBe('2026-12-01')
    expect(refurbDateRange('2026-12-02', '2026-12-02').label).toBe('2 Dec 2026')
  })
})

describe('reasonGroup', () => {
  it('groups battery readings and short notes', () => {
    expect(reasonGroup('Battery 52%')).toBe('Battery below the limit')
    expect(reasonGroup('Keyboard: two keys dead')).toBe('Keyboard')
    expect(reasonGroup('Screen cracked')).toBe('Screen cracked')
  })
})

describe('buildTestResults', () => {
  const range = refurbDateRange('2026-12-01', '2026-12-02')
  const tests = [
    test({ serialNumber: 'A', result: 'passed', completedAt: '2026-12-01T08:00:00.000Z', testedByName: 'Ann' }),
    test({ serialNumber: 'B', result: 'failed', failReasons: ['Battery 40%', 'Keyboard: dead keys'], completedAt: '2026-12-01T09:00:00.000Z', testedByName: 'Ben' }),
    test({ serialNumber: 'B', number: 2, result: 'passed', completedAt: '2026-12-02T10:00:00.000Z', testedByName: 'Ann' }),
    test({ serialNumber: 'C', result: 'failed', failReasons: ['Battery 55%'], override: { by: 'x' } as never, completedAt: '2026-12-02T11:00:00.000Z', testedByName: 'Ben' }),
    test({ serialNumber: 'D', result: 'failed', failReasons: ['Battery 30%'], completedAt: '2026-12-02T12:00:00.000Z', testedByName: 'Ben' }),
    // Outside the period, still running, cancelled.
    test({ serialNumber: 'E', result: 'passed', completedAt: '2026-12-03T08:00:00.000Z' }),
    test({ serialNumber: 'F', status: 'in_progress' }),
    test({ serialNumber: 'G', status: 'cancelled', result: 'passed', completedAt: '2026-12-01T08:00:00.000Z' }),
  ]
  const r = buildTestResults(tests, range)

  it('counts every finished test in the period, retests included', () => {
    expect(r.totals).toEqual({
      tested: 5, machines: 4, passed: 3, passedOverride: 1, failed: 2, passRate: 60,
      firstTests: 4, firstPassed: 2, retests: 1, retestsPassed: 1,
    })
  })
  it('lists testers, busiest first', () => {
    expect(r.testers).toEqual([
      { name: 'Ben', tested: 3, passed: 1, failed: 2, passRate: 33 },
      { name: 'Ann', tested: 2, passed: 2, failed: 0, passRate: 100 },
    ])
  })
  it('groups fail reasons, including overrides', () => {
    expect(r.reasons).toEqual([
      { reason: 'Battery below the limit', count: 3 },
      { reason: 'Keyboard', count: 1 },
    ])
  })
  it('lists tests newest first', () => {
    expect(r.rows.map(x => x.serialNumber)).toEqual(['D', 'C', 'B', 'B', 'A'])
    expect(r.rows[1].result).toBe('passed_override')
  })
  it('handles an empty period', () => {
    const e = buildTestResults([], range)
    expect(e.totals.tested).toBe(0)
    expect(e.totals.passRate).toBeNull()
  })
})
