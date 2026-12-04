/**
 * Correcting a purchase order after it was confirmed.
 *
 * Draft and sent orders are edited freely. A confirmed or part-received order
 * is corrected on purpose: someone opens a correction with a reason, changes
 * what has not arrived yet, and finishes it; the change is kept in the order's
 * history. A fully received or billed order is corrected on the bill or with a
 * return instead, because its stock and accounts already follow those prices.
 */

export type CorrectionLine = {
  id: string
  productId: string
  productName: string
  qty: number
  qtyReceived: number
  unitPrice: number
  taxRate: number
}

export type CorrectionPO = {
  status: string
  lines: CorrectionLine[]
  correction?: OpenCorrection | null
}

export type OpenCorrection = {
  reason: string
  by: string
  byName: string
  at: string
  /** The lines as they were when the correction started. */
  before: CorrectionLine[]
}

export type CorrectionRecord = {
  reason: string
  byName: string
  at: string
  changes: string[]
}

/** Why the order cannot be corrected now, or null when it can. */
export function correctionBlock(po: CorrectionPO, opts: { hasBill: boolean }): string | null {
  if (po.status === 'draft' || po.status === 'sent') return 'Draft and sent orders can be edited directly.'
  if (po.status === 'cancelled') return 'A cancelled order cannot be corrected.'
  if (opts.hasBill) return 'This order has a bill. Correct the amounts on the bill, or record a return.'
  if (po.status === 'received') return 'Everything on this order has arrived. Correct prices on the bill, or record a return for wrong quantities.'
  return null
}

/** What may change on one line during a correction. */
export function lineRules(line: Pick<CorrectionLine, 'qtyReceived'>) {
  const received = Math.max(0, Number(line.qtyReceived) || 0)
  return {
    /** Units already received keep the price they were received at. */
    canChangePrice: received === 0,
    /** Never below what has already arrived. */
    minQty: Math.max(1, received),
    canRemove: received === 0,
  }
}

/** A line change refused during a correction, or null. */
export function lineChangeProblem(line: CorrectionLine, change: { qty?: number; unitPrice?: number; taxRate?: number }): string | null {
  const rules = lineRules(line)
  if (change.qty !== undefined && change.qty < rules.minQty) {
    return rules.minQty > 1 || line.qtyReceived > 0
      ? `${line.productName}: ${line.qtyReceived} already received, so the quantity cannot go below ${rules.minQty}.`
      : 'Quantity must be at least 1.'
  }
  if (!rules.canChangePrice && ((change.unitPrice !== undefined && change.unitPrice !== line.unitPrice) || (change.taxRate !== undefined && change.taxRate !== line.taxRate))) {
    return `${line.productName}: units already received keep their price. Correct it on the bill.`
  }
  return null
}

const kes = (n: number) => `KES ${Number(n || 0).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`

/** Plain-language list of what a correction changed. */
export function describeChanges(before: CorrectionLine[], after: CorrectionLine[]): string[] {
  const out: string[] = []
  for (const was of before) {
    const now = after.find(l => l.id === was.id)
    if (!now) { out.push(`Removed ${was.productName} (${was.qty} × ${kes(was.unitPrice)})`); continue }
    if (now.qty !== was.qty) out.push(`${was.productName}: quantity ${was.qty} → ${now.qty}`)
    if (now.unitPrice !== was.unitPrice) out.push(`${was.productName}: unit price ${kes(was.unitPrice)} → ${kes(now.unitPrice)}`)
    if (now.taxRate !== was.taxRate) out.push(`${was.productName}: VAT ${was.taxRate}% → ${now.taxRate}%`)
  }
  for (const now of after) {
    if (!before.some(l => l.id === now.id)) out.push(`Added ${now.productName} (${now.qty} × ${kes(now.unitPrice)})`)
  }
  return out
}

/** Status after a correction or "close the rest": everything that will come has come. */
export function statusAfterLines(status: string, lines: Array<Pick<CorrectionLine, 'qty' | 'qtyReceived'>>): string {
  if (status !== 'confirmed' && status !== 'partial') return status
  const anyReceived = lines.some(l => l.qtyReceived > 0)
  if (!anyReceived) return status
  return lines.every(l => l.qtyReceived >= l.qty) ? 'received' : 'partial'
}

/** "Close the rest": the supplier will not deliver what is still open. */
export function closeRemaining<T extends Pick<CorrectionLine, 'qty' | 'qtyReceived' | 'id'>>(lines: T[]): T[] {
  return lines.filter(l => l.qtyReceived > 0).map(l => ({ ...l, qty: l.qtyReceived }))
}

type StoredItem = { id: string; productId?: string | null; description?: string | null; qtyOrdered: number | string; qtyReceived: number | string; qtyBilled: number | string; unitCost: number | string; taxRate: number | string }
type SubmittedLine = { id?: string; productId?: string; productName?: string; description?: string; qty?: unknown; unitPrice?: unknown; taxRate?: unknown }

/**
 * The server's check on a line edit to an order past "sent". Saving the
 * whole order resends unchanged lines, so only real changes are judged:
 * received units keep their quantity floor and price, and a billed order's
 * lines do not change at all (correct it on the bill).
 */
export function serverLineProblem(status: string, items: StoredItem[], lines: SubmittedLine[]): string | null {
  if (status === 'draft' || status === 'sent') return null
  const num = (v: unknown) => Number(v) || 0
  const matchFor = (l: SubmittedLine) => (l.id ? items.find(i => i.id === l.id) : undefined)
    ?? (l.productId ? items.find(i => i.productId === l.productId) : undefined)
  const changed = lines.some(l => {
    const prev = matchFor(l)
    return !prev || num(prev.qtyOrdered) !== Math.floor(num(l.qty)) || num(prev.unitCost) !== num(l.unitPrice) || num(prev.taxRate) !== num(l.taxRate)
  }) || items.some(i => !lines.some(l => matchFor(l)?.id === i.id))
  if (!changed) return null
  if (items.some(i => num(i.qtyBilled) > 0)) return 'This order has been billed. Correct the amounts on the bill, or record a return.'
  for (const l of lines) {
    const prev = matchFor(l)
    if (!prev || num(prev.qtyReceived) <= 0) continue
    const name = String(l.productName ?? l.description ?? prev.description ?? 'A line')
    if (Math.floor(num(l.qty)) < num(prev.qtyReceived)) return `${name}: ${num(prev.qtyReceived)} already received, so the quantity cannot go below that.`
    if (num(prev.unitCost) !== num(l.unitPrice) || num(prev.taxRate) !== num(l.taxRate)) return `${name}: units already received keep their price. Correct it on the bill.`
  }
  return null
}
