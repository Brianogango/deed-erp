/**
 * Dia's view across many document lines: what sold or was quoted, how
 * often, at what prices, and (for repair quotes) what customers approved
 * or declined. Pure, so the numbers can be tested without a database.
 */

export type AnalysedLine = {
  docRef: string
  docDate: string
  customer: string
  /** Product name, or the line's own description when it has no product. */
  item: string
  productId?: string | null
  /** Repair quote line type: part, labor, service … */
  lineType?: string
  qty: number
  unitPrice: number
  lineTotal: number
  /** Unit cost from the product card, when known and allowed. */
  unitCost?: number | null
  /** Quotes: the quote became an invoice. Repair quotes: approved / declined / deferred / undecided. */
  outcome?: string
}

export type ItemSummary = {
  item: string
  lines: number
  docs: number
  qty: number
  value: number
  avgPrice: number
  minPrice: number
  maxPrice: number
  /** Only when every line has a cost. */
  grossMargin?: number
  marginPct?: number
  outcomes?: Record<string, number>
}

export type LineAnalysis = {
  docCount: number
  lineCount: number
  totalValue: number
  items: ItemSummary[]
  /** Repair quotes: totals per line type. Quotes: per outcome. */
  breakdown?: Record<string, { lines: number; value: number }>
  outcomes?: Record<string, { lines: number; value: number }>
  sample: AnalysedLine[]
}

const r2 = (n: number) => Math.round(n * 100) / 100

export function itemKey(line: Pick<AnalysedLine, 'item'>): string {
  return line.item.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** Matches a line on its item name, ignoring case and spacing. */
export function lineMatches(line: Pick<AnalysedLine, 'item'>, search?: string): boolean {
  if (!search?.trim()) return true
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const hay = itemKey(line)
  return words.every(w => hay.includes(w))
}

export function analyseLines(
  all: AnalysedLine[],
  opts: { search?: string; sortBy?: 'value' | 'qty' | 'docs'; limit?: number; sampleSize?: number } = {},
): LineAnalysis {
  const lines = all.filter(l => lineMatches(l, opts.search))
  const groups = new Map<string, { item: string; ls: AnalysedLine[] }>()
  for (const l of lines) {
    const k = itemKey(l)
    const g = groups.get(k) ?? { item: l.item.trim(), ls: [] }
    g.ls.push(l)
    groups.set(k, g)
  }

  const items: ItemSummary[] = [...groups.values()].map(({ item, ls }) => {
    const qty = ls.reduce((s, l) => s + l.qty, 0)
    const value = ls.reduce((s, l) => s + l.lineTotal, 0)
    const prices = ls.map(l => l.unitPrice).filter(p => p > 0)
    const summary: ItemSummary = {
      item,
      lines: ls.length,
      docs: new Set(ls.map(l => l.docRef)).size,
      qty,
      value: r2(value),
      avgPrice: qty ? r2(value / qty) : 0,
      minPrice: prices.length ? Math.min(...prices) : 0,
      maxPrice: prices.length ? Math.max(...prices) : 0,
    }
    if (ls.every(l => l.unitCost != null && l.unitCost > 0)) {
      const cost = ls.reduce((s, l) => s + (l.unitCost as number) * l.qty, 0)
      summary.grossMargin = r2(value - cost)
      summary.marginPct = value ? Math.round((value - cost) / value * 1000) / 10 : undefined
    }
    if (ls.some(l => l.outcome)) {
      summary.outcomes = {}
      for (const l of ls) {
        const o = l.outcome ?? 'unknown'
        summary.outcomes[o] = (summary.outcomes[o] ?? 0) + 1
      }
    }
    return summary
  })

  const sortBy = opts.sortBy ?? 'value'
  items.sort((a, b) => b[sortBy] - a[sortBy] || b.value - a.value || a.item.localeCompare(b.item))

  const tally = (key: (l: AnalysedLine) => string | undefined) => {
    const out: Record<string, { lines: number; value: number }> = {}
    for (const l of lines) {
      const k = key(l)
      if (!k) continue
      const t = out[k] ?? { lines: 0, value: 0 }
      t.lines++
      t.value = r2(t.value + l.lineTotal)
      out[k] = t
    }
    return Object.keys(out).length ? out : undefined
  }

  return {
    docCount: new Set(lines.map(l => l.docRef)).size,
    lineCount: lines.length,
    totalValue: r2(lines.reduce((s, l) => s + l.lineTotal, 0)),
    items: items.slice(0, opts.limit ?? 25),
    breakdown: tally(l => l.lineType),
    outcomes: tally(l => l.outcome),
    sample: [...lines].sort((a, b) => b.docDate.localeCompare(a.docDate)).slice(0, opts.sampleSize ?? 15),
  }
}

type RepairQuoteLike = {
  sentDate?: string
  approvedDate?: string
  rejectedDate?: string
  lines?: Array<{ type?: string; description?: string; productName?: string; productId?: string; qty?: number; unitPrice?: number; subtotal?: number; decision?: string; isDiagnosisFee?: boolean }>
} | null | undefined

/**
 * Outcome of one repair quote line. A line decision wins; otherwise the
 * whole quote's approval or rejection; otherwise still waiting.
 */
export function repairLineOutcome(quote: RepairQuoteLike, decision?: string): string {
  if (decision === 'approved' || decision === 'declined' || decision === 'deferred') return decision
  if (quote?.rejectedDate) return 'declined'
  if (quote?.approvedDate) return 'approved'
  return quote?.sentDate ? 'awaiting customer' : 'not sent'
}

export function repairQuoteLines(
  repair: { jobNumber: string; intakeDate: string; customer: string; quote: RepairQuoteLike },
  unitCost?: (productId: string) => number | null | undefined,
): AnalysedLine[] {
  const q = repair.quote
  if (!q?.lines?.length) return []
  return q.lines.map(l => {
    const qty = Number(l.qty) || 0
    const unitPrice = Number(l.unitPrice) || 0
    return {
      docRef: repair.jobNumber,
      docDate: (q.sentDate || repair.intakeDate).slice(0, 10),
      customer: repair.customer,
      item: (l.productName || l.description || l.type || 'Line').trim(),
      productId: l.productId ?? null,
      lineType: l.isDiagnosisFee ? 'diagnosis fee' : l.type ?? 'other',
      qty,
      unitPrice,
      lineTotal: Number(l.subtotal) || qty * unitPrice,
      unitCost: l.productId && unitCost ? unitCost(l.productId) ?? null : null,
      outcome: repairLineOutcome(q, l.decision),
    }
  })
}
