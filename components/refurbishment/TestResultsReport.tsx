'use client'

import { useEffect, useState } from 'react'
import { DataTable, type ColumnDef } from '@/components/data-table'
import { PeriodPicker } from '@/components/erp/PeriodPicker'
import type { TestResultRow, TestResultsReport as Report, TesterRow } from '@/lib/inventory/test-results'

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const nth = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`
const pct = (n: number | null) => (n == null ? '—' : `${n}%`)
const RESULT: Record<TestResultRow['result'], { label: string; cls: string }> = {
  passed: { label: 'Passed', cls: 'tb-pill tb-pill--ok' },
  passed_override: { label: 'Passed · override', cls: 'tb-pill tb-pill--warn' },
  failed: { label: 'Failed', cls: 'tb-pill tb-pill--bad' },
}

/** Refurbishment → Test results: every test finished in the period you pick. */
export function TestResultsReport({ from, to, onRangeChange }: {
  from: string
  to: string
  onRangeChange: (range: { from: string; to: string }) => void
}) {
  const [report, setReport] = useState<Report | null>(null)
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let live = true
    setLoading(true); setError('')
    fetch(`/api/inventory/unit-tests?report=1&from=${from}&to=${to}`, { cache: 'no-store' })
      .then(async res => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.error || 'Could not load test results')
        if (live) { setReport(body.report); setLabel(body.label ?? '') }
      })
      .catch(e => { if (live) setError(e instanceof Error ? e.message : 'Could not load test results') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [from, to])

  const t = report?.totals
  const show = (n: number | undefined) => (loading || n == null ? '—' : n)

  const testerCols: ColumnDef<TesterRow>[] = [
    { key: 'name', label: 'Tester', priority: 1, width: '1.6fr', render: r => <span className="text-xs font-medium">{r.name}</span>, exportValue: r => r.name },
    { key: 'tested', label: 'Tested', align: 'right' as const, priority: 1, width: '80px', render: r => <span className="text-xs">{r.tested}</span>, exportValue: r => r.tested },
    { key: 'passed', label: 'Passed', align: 'right' as const, priority: 1, width: '80px', render: r => <span className="text-xs" style={{ color: 'var(--success)' }}>{r.passed}</span>, exportValue: r => r.passed },
    { key: 'failed', label: 'Failed', align: 'right' as const, priority: 1, width: '80px', render: r => <span className="text-xs" style={{ color: 'var(--danger)' }}>{r.failed}</span>, exportValue: r => r.failed },
    { key: 'rate', label: 'Pass rate', align: 'right' as const, priority: 2, width: '90px', render: r => <span className="text-xs">{pct(r.passRate)}</span>, exportValue: r => r.passRate ?? '' },
  ]
  const rowCols: ColumnDef<TestResultRow>[] = [
    { key: 'date', label: 'Date', priority: 1, width: '110px', render: r => <span className="text-xs">{day(r.completedAt)}</span>, exportValue: r => r.completedAt },
    {
      key: 'machine', label: 'Machine', priority: 1, width: '2fr', accessor: r => `${r.productName} ${r.serialNumber}`,
      render: r => <div className="min-w-0"><p className="m-0 text-xs font-medium text-t1 erp-truncate" title={r.productName}>{r.productName}</p><p className="m-0 font-mono text-[10px] text-t3">{r.serialNumber}</p></div>,
      exportValue: r => `${r.productName} (${r.serialNumber})`,
    },
    { key: 'tester', label: 'Tester', priority: 2, width: '1fr', render: r => <span className="text-xs">{r.testerName}</span>, exportValue: r => r.testerName },
    { key: 'number', label: 'Test', priority: 2, width: '60px', render: r => <span className="text-xs">{nth(r.number)}</span>, exportValue: r => r.number },
    { key: 'result', label: 'Result', priority: 1, width: '130px', render: r => <span className={RESULT[r.result].cls}>{RESULT[r.result].label}</span>, exportValue: r => RESULT[r.result].label },
    { key: 'why', label: 'Why it failed', priority: 3, width: '2fr', render: r => <span className="text-[11px] text-t2">{r.result === 'passed' ? '—' : r.failReasons.join(' · ') || '—'}</span>, exportValue: r => r.failReasons.join('; ') },
  ]

  const bar = t && t.tested ? [
    { w: (t.passed - t.passedOverride) / t.tested, c: 'var(--success)' },
    { w: t.passedOverride / t.tested, c: 'var(--warning)' },
    { w: t.failed / t.tested, c: 'var(--danger)' },
  ] : []

  return (
    <div className="flex flex-col gap-4">
      <div className="rwr-week">
        <PeriodPicker from={from} to={to} onChange={onRangeChange} label="Results period" />
        <p className="m-0 text-[11px] text-t3">{label}</p>
      </div>
      {error && <div role="alert" className="p-3 rounded-lg text-xs" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}>{error}</div>}

      <div className="tb-tiles">
        <div className="tb-tile"><span>Tested</span><strong>{show(t?.tested)}</strong><small>{t ? `tests · ${t.machines} machine${t.machines === 1 ? '' : 's'}` : 'tests'}</small></div>
        <div className="tb-tile"><span>Passed</span><strong style={{ color: 'var(--success)' }}>{show(t?.passed)}</strong><small>{t ? `${pct(t.passRate)}${t.passedOverride ? ` · ${t.passedOverride} by override` : ''}` : ''}</small></div>
        <div className="tb-tile"><span>Failed</span><strong style={{ color: 'var(--danger)' }}>{show(t?.failed)}</strong><small>sent to refurbishment</small></div>
        <div className="tb-tile"><span>Retests</span><strong>{show(t?.retests)}</strong><small>{t ? `${t.retestsPassed} passed · first tests ${t.firstPassed}/${t.firstTests} passed` : ''}</small></div>
      </div>
      {bar.length > 0 && (
        <div className="flex h-2.5 rounded-full overflow-hidden" aria-hidden="true">
          {bar.map((b, i) => <i key={i} style={{ width: `${b.w * 100}%`, background: b.c }} />)}
        </div>
      )}

      <section className="tb-card">
        <div className="tb-card__head"><h3>By tester <span className="tb-count">{report?.testers.length ?? 0}</span></h3></div>
        <div className="rwr-table">
          <DataTable tableId="test-results-testers" columns={testerCols} rows={report?.testers ?? []} hideSearch hideColumnFilters rowKey={r => r.name} emptyMessage={loading ? 'Loading…' : 'No tests in this period'}
            exportTitle={`Test results by tester ${label}`} exportFilename={`test-results-testers-${from}-${to}`} />
        </div>
      </section>

      {(report?.reasons.length ?? 0) > 0 && (
        <section className="tb-card">
          <div className="tb-card__head"><h3>Why machines failed</h3><span className="tb-muted">Tests that failed or passed by override</span></div>
          <ul className="m-0 px-4 py-1 list-none">
            {report!.reasons.map(r => (
              <li key={r.reason} className="flex justify-between text-xs py-1.5 border-b border-dashed border-border-lt"><span>{r.reason}</span><strong>{r.count}</strong></li>
            ))}
          </ul>
        </section>
      )}

      <section className="tb-card">
        <div className="tb-card__head"><h3>Tests <span className="tb-count">{report?.rows.length ?? 0}</span></h3><span className="tb-muted">Newest first, retests included</span></div>
        <div className="rwr-table">
          <DataTable tableId="test-results-tests" columns={rowCols} rows={report?.rows ?? []} hideColumnFilters rowKey={r => r.id} emptyMessage={loading ? 'Loading…' : 'No tests in this period'}
            exportTitle={`Test results ${label}`} exportFilename={`test-results-${from}-${to}`} />
        </div>
      </section>
    </div>
  )
}
