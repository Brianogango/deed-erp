/**
 * The company's structure as positions (roles), drawn as an org chart HR can
 * edit freely: rename, add, delete, reorder, move under another position, and
 * put people in each one. Stored as one list; `parentId` builds the tree.
 */
export interface OrgPosition {
  id: string
  title: string
  parentId: string | null
  /** Order among siblings (left to right, top to bottom). */
  order: number
  /** Employees holding this position. */
  employeeIds: string[]
}

export const ORG_POSITIONS_KEY = 'deed_orgPositions'
const MAX = 300

const newId = () => `pos_${Math.random().toString(36).slice(2, 10)}`

/** A starting structure matching the company chart HR shared; edit from here. */
export function starterPositions(): OrgPosition[] {
  const out: OrgPosition[] = []
  const add = (title: string, parentId: string | null) => {
    const p: OrgPosition = { id: newId(), title, parentId, order: out.filter(x => x.parentId === parentId).length, employeeIds: [] }
    out.push(p)
    return p.id
  }
  add('C.E.O', null)
  const coo = add('C.O.O', null)
  add('HR Lead', coo)
  const cs = add('Customer Success Lead', coo); add('Support Officer', cs)
  const mk = add('Marketing Lead', coo); add('Digital Marketing Officer', mk); add('Marketing Officer', mk)
  const sl = add('Sales Lead', coo); add('Account Manager - Corporate & Schools', sl); add('Account Manager - Retailers', sl); add('Account Manager - Digital Sales', sl)
  const fn = add('Finance Lead', coo); add('Front Office & Admin', fn); add('Procurement Officer', fn)
  const tc = add('Technical Lead', coo); add('Ass. Technician Lead', tc); add('Associate Technician', tc); add('Store/Inventory Manager', tc)
  return out
}

/** Clean an untrusted list: valid fields, unique ids, no missing parents, no loops. */
export function sanitizePositions(input: unknown): OrgPosition[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const list: OrgPosition[] = []
  for (const raw of input.slice(0, MAX)) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const id = typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : ''
    const title = typeof r.title === 'string' ? r.title.trim().slice(0, 80) : ''
    if (!id || !title || seen.has(id)) continue
    seen.add(id)
    list.push({
      id, title,
      parentId: typeof r.parentId === 'string' ? r.parentId : null,
      order: Number.isFinite(Number(r.order)) ? Number(r.order) : 0,
      employeeIds: Array.isArray(r.employeeIds) ? [...new Set(r.employeeIds.filter((e): e is string => typeof e === 'string' && e.length <= 64))].slice(0, 20) : [],
    })
  }
  const ids = new Set(list.map(p => p.id))
  for (const p of list) if (p.parentId && (!ids.has(p.parentId) || p.parentId === p.id)) p.parentId = null
  // Break loops: anyone whose chain of parents returns to them goes to the top.
  const byId = new Map(list.map(p => [p.id, p]))
  for (const p of list) {
    const walked = new Set<string>([p.id])
    let cur = p.parentId ? byId.get(p.parentId) : undefined
    while (cur) {
      if (walked.has(cur.id)) { p.parentId = null; break }
      walked.add(cur.id)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
  }
  return list
}

export const childrenOf = (list: OrgPosition[], parentId: string | null) =>
  list.filter(p => p.parentId === parentId).sort((a, b) => a.order - b.order)

/** Is `id` the same as, or somewhere below, `ancestorId`? */
export function isWithin(list: OrgPosition[], id: string, ancestorId: string): boolean {
  const byId = new Map(list.map(p => [p.id, p]))
  let cur: OrgPosition | undefined = byId.get(id)
  const walked = new Set<string>()
  while (cur && !walked.has(cur.id)) {
    if (cur.id === ancestorId) return true
    walked.add(cur.id)
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return false
}

const renumber = (list: OrgPosition[], parentId: string | null) =>
  childrenOf(list, parentId).forEach((p, i) => { p.order = i })

/** Move a position (and everything under it) to a new parent, at the end or at `index`. */
export function movePosition(list: OrgPosition[], id: string, parentId: string | null, index?: number): OrgPosition[] {
  const next = list.map(p => ({ ...p, employeeIds: [...p.employeeIds] }))
  const me = next.find(p => p.id === id)
  if (!me) return list
  if (parentId && isWithin(next, parentId, id)) return list // can't go under itself
  const from = me.parentId
  me.parentId = parentId
  const sibs = childrenOf(next, parentId).filter(p => p.id !== id)
  sibs.splice(index === undefined ? sibs.length : Math.max(0, Math.min(index, sibs.length)), 0, me)
  sibs.forEach((p, i) => { p.order = i })
  renumber(next, from)
  return next
}

/** Swap with the previous (-1) or next (+1) sibling. */
export function shiftPosition(list: OrgPosition[], id: string, dir: -1 | 1): OrgPosition[] {
  const me = list.find(p => p.id === id)
  if (!me) return list
  const sibs = childrenOf(list, me.parentId)
  const i = sibs.findIndex(p => p.id === id)
  if (i + dir < 0 || i + dir >= sibs.length) return list
  return movePosition(list, id, me.parentId, i + dir)
}

export function addPosition(list: OrgPosition[], title: string, parentId: string | null): OrgPosition[] {
  return [...list, { id: newId(), title: title.trim() || 'New position', parentId, order: childrenOf(list, parentId).length, employeeIds: [] }]
}

/** Delete a position; whatever was under it moves up to its parent. */
export function removePosition(list: OrgPosition[], id: string): OrgPosition[] {
  const me = list.find(p => p.id === id)
  if (!me) return list
  let next = list.filter(p => p.id !== id).map(p => ({ ...p, employeeIds: [...p.employeeIds] }))
  for (const child of childrenOf(list, id)) next = movePosition(next, child.id, me.parentId)
  renumber(next, me.parentId)
  return next
}

/**
 * Reporting lines implied by the chart: each person reports to the first
 * person found in the positions above theirs. People at the top get none.
 */
export function managersFromPositions(list: OrgPosition[]): Map<string, string | null> {
  const byId = new Map(list.map(p => [p.id, p]))
  const out = new Map<string, string | null>()
  for (const p of list) {
    let manager: string | null = null
    let cur = p.parentId ? byId.get(p.parentId) : undefined
    const walked = new Set<string>()
    while (cur && !walked.has(cur.id)) {
      walked.add(cur.id)
      if (cur.employeeIds.length) { manager = cur.employeeIds[0]; break }
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    for (const e of p.employeeIds) if (!out.has(e)) out.set(e, manager === e ? null : manager)
  }
  return out
}
