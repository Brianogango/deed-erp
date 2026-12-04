import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ default: {} }))

import { SchemaType } from '@google/generative-ai'
import { toGeminiParameters } from '@/lib/jarvis/provider/gemini'
import { analyseLines, lineMatches, repairLineOutcome, repairQuoteLines, type AnalysedLine } from '@/lib/jarvis/line-analysis'
import { analyzeDocumentLinesTool, canSeeMargin, quoteOutcome } from '@/lib/jarvis/tools/analyze-document-lines'
import { readQuotationTool } from '@/lib/jarvis/tools/read-quotation'
import { isToolAllowedForRole } from '@/lib/jarvis/permissions'
import { getTool } from '@/lib/jarvis/tools'

const line = (p: Partial<AnalysedLine>): AnalysedLine => ({
  docRef: 'INV-1', docDate: '2026-12-01', customer: 'Acme', item: 'HP 840 G5', qty: 1, unitPrice: 30000, lineTotal: 30000, ...p,
})

describe('analyseLines', () => {
  const lines = [
    line({ docRef: 'INV-1', qty: 2, unitPrice: 30000, lineTotal: 60000, unitCost: 22000 }),
    line({ docRef: 'INV-2', item: 'hp  840 g5', qty: 1, unitPrice: 32000, lineTotal: 32000, unitCost: 22000, docDate: '2026-12-03' }),
    line({ docRef: 'INV-2', item: 'Laptop bag', qty: 5, unitPrice: 1000, lineTotal: 5000 }),
  ]

  it('groups the same item regardless of case and spacing', () => {
    const r = analyseLines(lines)
    expect(r.docCount).toBe(2)
    expect(r.lineCount).toBe(3)
    expect(r.totalValue).toBe(97000)
    expect(r.items[0]).toMatchObject({ item: 'HP 840 G5', lines: 2, docs: 2, qty: 3, value: 92000, avgPrice: 30666.67, minPrice: 30000, maxPrice: 32000, grossMargin: 26000, marginPct: 28.3 })
  })
  it('leaves margin out when a line has no cost', () => {
    expect(analyseLines(lines).items[1].grossMargin).toBeUndefined()
  })
  it('sorts by quantity and filters by words', () => {
    expect(analyseLines(lines, { sortBy: 'qty' }).items[0].item).toBe('Laptop bag')
    expect(analyseLines(lines, { search: '840 hp' }).lineCount).toBe(2)
    expect(lineMatches({ item: 'Dell 5490' }, 'hp')).toBe(false)
  })
  it('lists the newest lines as a sample', () => {
    expect(analyseLines(lines).sample[0].docRef).toBe('INV-2')
  })
})

describe('repair quote lines', () => {
  const quote = {
    sentDate: '2026-12-02T08:00:00.000Z',
    approvedDate: '2026-12-02T12:00:00.000Z',
    lines: [
      { type: 'part', productName: '450 G2 battery', productId: 'p1', qty: 1, unitPrice: 4500, subtotal: 4500, decision: 'approved' },
      { type: 'part', description: 'Keyboard', qty: 1, unitPrice: 3000, subtotal: 3000, decision: 'declined' },
      { type: 'labor', description: 'Labour', qty: 1, unitPrice: 1500, subtotal: 1500 },
      { type: 'service', description: 'Diagnosis', qty: 1, unitPrice: 500, subtotal: 500, isDiagnosisFee: true },
    ],
  }
  const ls = repairQuoteLines({ jobNumber: 'REP/1', intakeDate: '2026-12-01T00:00:00.000Z', customer: 'Jane', quote }, id => (id === 'p1' ? 2500 : null))

  it('reads each line with its outcome and type', () => {
    expect(ls.map(l => l.outcome)).toEqual(['approved', 'declined', 'approved', 'approved'])
    expect(ls[3].lineType).toBe('diagnosis fee')
    expect(ls[0]).toMatchObject({ item: '450 G2 battery', unitCost: 2500, docDate: '2026-12-02' })
  })
  it('tallies outcomes and line types', () => {
    const r = analyseLines(ls)
    expect(r.outcomes).toEqual({ approved: { lines: 3, value: 6500 }, declined: { lines: 1, value: 3000 } })
    expect(r.breakdown?.part).toEqual({ lines: 2, value: 7500 })
  })
  it('works out the outcome without a line decision', () => {
    expect(repairLineOutcome({ rejectedDate: 'x' })).toBe('declined')
    expect(repairLineOutcome({ sentDate: 'x' })).toBe('awaiting customer')
    expect(repairLineOutcome({})).toBe('not sent')
    expect(repairQuoteLines({ jobNumber: 'R', intakeDate: '2026-12-01', customer: 'J', quote: null })).toEqual([])
  })
})

describe('quotation outcome', () => {
  const today = new Date('2026-12-04T00:00:00Z')
  it('knows invoiced, lost, expired and open quotes', () => {
    expect(quoteOutcome({ status: 'approved', convertedToId: 'i1' }, today)).toBe('became an invoice')
    expect(quoteOutcome({ status: 'cancelled' }, today)).toBe('lost')
    expect(quoteOutcome({ status: 'draft', validUntil: new Date('2026-12-01') }, today)).toBe('expired')
    expect(quoteOutcome({ status: 'draft', validUntil: new Date('2026-12-10') }, today)).toBe('open')
  })
})

describe('Dia line tools', () => {
  it('are registered with Gemini-safe schemas', () => {
    expect(getTool('read_quotation')).toBe(readQuotationTool)
    expect(getTool('analyze_document_lines')).toBe(analyzeDocumentLinesTool)
    const params = toGeminiParameters(analyzeDocumentLinesTool.inputSchema) as any
    expect(params.type).toBe(SchemaType.OBJECT)
    expect(params.required).toEqual(expect.arrayContaining(['kind', 'fromDate', 'toDate']))
  })
  it('are given to the right roles', () => {
    expect(isToolAllowedForRole('analyze_document_lines', 'director')).toBe(true)
    expect(isToolAllowedForRole('analyze_document_lines', 'technical_lead')).toBe(true)
    expect(isToolAllowedForRole('analyze_document_lines', 'technician')).toBe(false)
    expect(isToolAllowedForRole('read_quotation', 'sales_rep')).toBe(true)
    expect(isToolAllowedForRole('read_quotation', 'technician')).toBe(false)
  })
  it('shows cost and margin only to the Director and Finance', () => {
    const u = (role: string) => ({ id: 'u', role, permissions: undefined }) as never
    expect(canSeeMargin(u('director'))).toBe(true)
    expect(canSeeMargin(u('finance_officer'))).toBe(true)
    expect(canSeeMargin(u('sales_rep'))).toBe(false)
    expect(canSeeMargin(u('technical_lead'))).toBe(false)
  })
})
