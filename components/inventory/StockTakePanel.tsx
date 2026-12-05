'use client'

/**
 * Stock take by scanning (lib/inventory/stock-take.ts).
 *
 * Start a count for one place → scan stickers (serial: that unit; barcode:
 * +1) → finish → a manager reviews and sends the corrections. Staff count
 * blind: the expected numbers show only to people who approve stock changes.
 * The count is saved on the server as you go.
 */
import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useInventoryStore, LOCATIONS, type LocationId } from '@/lib/store'
import { userCan } from '@/lib/auth/can'
import { ScanInputRow } from '@/components/BarcodeScanner'
import { Confirm } from '@/components/ui'
import { Fa, faBarcode, faCheck, faCircleCheck, faClipboardCheck, faMinus, faPlus, faTriangleExclamation, faWarehouse, faWrench, faXmark } from '@/components/icons'
import {
  applyStockTakeOp, expectedAtPlace, readStockTakeScan, stockTakeProgress, stockTakeResults, summariseResults,
  type ScanResult, type StockTake, type StockTakeOp,
} from '@/lib/inventory/stock-take'

const PLACES: Array<{ id: LocationId; icon: typeof faWarehouse }> = [
  { id: 'warehouse', icon: faWarehouse },
  { id: 'shop', icon: faTriangleExclamation },
  { id: 'repair_unit', icon: faWrench },
  { id: 'pending_testing', icon: faBarcode },
]
const placeName = (id: string) => LOCATIONS[id as LocationId]?.name ?? id.replace(/_/g, ' ')

type Feedback = { id: number; tone: 'ok' | 'warn' | 'bad'; title: string; detail: string }

/** A short beep and buzz so the counter knows the scan landed without looking. */
function signal(ok: boolean) {
  try {
    navigator.vibrate?.(ok ? 40 : [60, 60, 60])
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = ok ? 1250 : 330
    gain.gain.value = 0.08
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + (ok ? 0.08 : 0.25))
    osc.onended = () => { void ctx.close() }
  } catch { /* sound is a nicety */ }
}

export default function StockTakePanel() {
  const {
    products, serials, bulkStock, users, currentUserId, showToast,
    createAdjustment, submitTransfer,
  } = useInventoryStore()
  const me = useMemo(() => users.find(u => u.id === currentUserId) ?? null, [users, currentUserId])
  const isManager = userCan(me, 'manageInventoryApprovals')
  const canWriteOff = userCan(me, 'inventory.unit_tests.write_off')

  const [list, setList] = useState<StockTake[]>([])
  const [loading, setLoading] = useState(true)
  const [take, setTake] = useState<StockTake | null>(null)
  const [place, setPlace] = useState<LocationId>('warehouse')
  const [category, setCategory] = useState('')
  const [busy, setBusy] = useState(false)

  const loadList = useCallback(async () => {
    try {
      const res = await fetch('/api/stock-takes', { cache: 'no-store' })
      const body = await res.json().catch(() => ({}))
      if (res.ok) setList(body.stockTakes ?? [])
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void loadList() }, [loadList])

  const start = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/stock-takes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location: place, ...(category ? { category } : {}) }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) { showToast(body.error || 'Could not start the count', 'error'); return }
      if (body.resumed) showToast(`A count of ${placeName(place)} is already open — carrying on with it`)
      setTake(body.take)
    } finally {
      setBusy(false)
    }
  }

  if (take) {
    return (
      <ActiveCount
        initial={take}
        isManager={isManager}
        canWriteOff={canWriteOff}
        products={products}
        serials={serials}
        bulkStock={bulkStock}
        showToast={showToast}
        createAdjustment={createAdjustment}
        submitTransfer={submitTransfer}
        onExit={() => { setTake(null); void loadList() }}
      />
    )
  }

  const expected = expectedAtPlace({ location: place, category: category || undefined, products, serials, bulkStock })
  const units = expected.reduce((n, e) => n + e.expected, 0)
  const categories = [...new Set(expectedAtPlace({ location: place, products, serials, bulkStock })
    .map(e => products.find(p => p.id === e.productId)?.category).filter(Boolean) as string[])].sort()
  const open = list.filter(t => t.status === 'counting' || t.status === 'submitted')
  const done = list.filter(t => t.status === 'closed').slice(0, 5)

  return (
    <div className="flex flex-col gap-3 max-w-xl">
      <div className="card p-4">
        <h2 className="text-sm font-bold text-[var(--text-1)] m-0">Stock take</h2>
        <p className="text-xs text-[var(--text-3)] mt-0.5 mb-3">Scan what is on the shelf. Serial stickers tick the unit; barcodes count one each.</p>
        <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-3)] m-0">Where are you counting?</p>
        <div className="flex flex-wrap gap-2 mt-2">
          {PLACES.map(p => (
            <button
              key={p.id} type="button"
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${place === p.id ? 'bg-[#20164D] text-white border-[#20164D]' : 'bg-white border-[var(--border)]'}`}
              onClick={() => { setPlace(p.id); setCategory('') }}
            >
              <Fa icon={p.icon} className="mr-1.5" />{placeName(p.id)}
            </button>
          ))}
        </div>
        <label className="block text-[11px] font-bold uppercase tracking-wide text-[var(--text-3)] mt-4">Category (optional)</label>
        <select aria-label="Category to count" className="form-select mt-1.5 w-full" value={category} onChange={e => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {categories.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <p className="text-xs text-[var(--text-3)] mt-3 mb-0 flex justify-between">
          <span><Fa icon={faBarcode} className="mr-1" />{expected.length} products in stock here</span>
          <span>{units} units</span>
        </p>
        <button type="button" className="btn-primary w-full mt-4 min-h-[44px]" disabled={busy} onClick={start}>
          {busy ? 'Starting…' : `Start counting: ${placeName(place)}`}
        </button>
        {!isManager && (
          <p className="text-[11px] text-[var(--text-3)] mt-2 mb-0">You count without seeing the expected numbers; a manager reviews the result.</p>
        )}
      </div>

      {open.length > 0 && (
        <div className="card p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-3)] m-0 mb-1">Counts in progress</p>
          {open.map(t => (
            <button key={t.id} type="button" className="w-full text-left py-2 border-b last:border-b-0 border-[var(--border)]" onClick={() => setTake(t)}>
              <span className="block text-sm font-bold">{placeName(t.location)}{t.category ? ` · ${t.category}` : ''}</span>
              <span className="block text-xs text-[var(--text-3)]">
                {t.status === 'submitted' ? `Finished by ${t.submittedBy} — waiting for review` : `${t.counters.join(', ')} · started ${new Date(t.startedAt).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`}
              </span>
            </button>
          ))}
        </div>
      )}

      {done.length > 0 && (
        <div className="card p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-3)] m-0 mb-1">Last completed</p>
          {done.map(t => (
            <div key={t.id} className="py-2 border-b last:border-b-0 border-[var(--border)]">
              <span className="block text-sm font-bold">{placeName(t.location)}{t.category ? ` · ${t.category}` : ''} · {new Date(t.closedAt ?? t.updatedAt).toLocaleDateString('en-KE', { day: 'numeric', month: 'short' })}</span>
              <span className="block text-xs text-[var(--text-3)]">
                Closed by {t.closedBy} · {t.outcome?.adjustments ?? 0} adjustments · {t.outcome?.transfers ?? 0} moves · {t.outcome?.writeOffs ?? 0} written off
              </span>
            </div>
          ))}
        </div>
      )}
      {loading && <p className="text-xs text-[var(--text-3)]">Loading counts…</p>}
    </div>
  )
}

type Store = ReturnType<typeof useInventoryStore>

function ActiveCount({
  initial, isManager, canWriteOff, products, serials, bulkStock, showToast, createAdjustment, submitTransfer, onExit,
}: {
  initial: StockTake
  isManager: boolean
  canWriteOff: boolean
  products: Store['products']
  serials: Store['serials']
  bulkStock: Store['bulkStock']
  showToast: Store['showToast']
  createAdjustment: Store['createAdjustment']
  submitTransfer: Store['submitTransfer']
  onExit: () => void
}) {
  const [take, setTake] = useState(initial)
  const [code, setCode] = useState('')
  const [feedback, setFeedback] = useState<Feedback[]>([])
  const [filter, setFilter] = useState<'todo' | 'counted' | 'problems'>('todo')
  const [reviewFilter, setReviewFilter] = useState<'diff' | 'problems' | 'all'>('diff')
  const [saving, setSaving] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [sending, setSending] = useState(false)
  const [settled, setSettled] = useState<Record<string, string>>({})
  const pending = useRef(0)
  const chain = useRef<Promise<void>>(Promise.resolve())
  const fbId = useRef(0)
  const takeRef = useRef(take)
  takeRef.current = take

  const location = take.location
  const expected = useMemo(
    () => expectedAtPlace({ location, category: take.category, products, serials, bulkStock }),
    [location, take.category, products, serials, bulkStock],
  )
  const progress = stockTakeProgress(take, expected)
  const { rows, problems } = useMemo(
    () => stockTakeResults({ take, expected, products, serials }),
    [take, expected, products, serials],
  )
  const summary = summariseResults(rows, problems)

  /** Apply now, save in order; the server's copy wins once nothing is waiting. */
  const send = useCallback((ops: StockTakeOp[]) => {
    setTake(t => ops.reduce((acc, op) => applyStockTakeOp(acc, op, 'me', new Date().toISOString()), t))
    pending.current++
    setSaving(true)
    chain.current = chain.current.then(async () => {
      try {
        const res = await fetch(`/api/stock-takes/${takeRef.current.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ops }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok) { showToast(body.error || 'The count could not be saved', 'error'); return }
        if (pending.current === 1) setTake(body.take)
      } catch {
        showToast('No connection — the last scan was not saved. Scan it again.', 'error')
      } finally {
        pending.current--
        if (pending.current === 0) setSaving(false)
      }
    })
    return chain.current
  }, [showToast])

  // Others counting the same place: pick up their scans.
  useEffect(() => {
    if (take.status === 'closed' || take.status === 'discarded') return
    const timer = setInterval(async () => {
      if (pending.current > 0) return
      const res = await fetch(`/api/stock-takes/${takeRef.current.id}`, { cache: 'no-store' }).catch(() => null)
      if (!res?.ok || pending.current > 0) return
      const body = await res.json().catch(() => null)
      if (body?.take) setTake(body.take)
    }, 8000)
    return () => clearInterval(timer)
  }, [take.status])

  const say = (tone: Feedback['tone'], title: string, detail: string) => {
    signal(tone === 'ok')
    const id = ++fbId.current
    setFeedback(f => [{ id, tone, title, detail }, ...f].slice(0, 3))
  }

  const onScan = (raw: string) => {
    setCode('')
    if (!raw.trim()) return
    const r: ScanResult = readStockTakeScan({ code: raw, location, products, serials })
    if (r.kind === 'unit') {
      const again = take.units.some(u => u.serialId === r.serialId)
      if (!again) void send([{ type: 'unit', serialId: r.serialId, serial: r.serial, productId: r.productId }])
      const scanned = take.units.filter(u => u.productId === r.productId).length + (again ? 0 : 1)
      const exp = expected.find(e => e.productId === r.productId)?.expected
      const count = isManager && exp !== undefined ? `${scanned} of ${exp} found` : `${scanned} scanned`
      if (r.problem?.type === 'wrong_place') say('warn', `${r.productName} · ${r.serial}`, `Booked to ${placeName(r.problem.bookedTo)} — counted here and flagged`)
      else if (r.problem?.type === 'gone') say('bad', `${r.productName} · ${r.serial}`, `Recorded as ${r.problem.status.replace(/_/g, ' ')} — flagged for a manager`)
      else say('ok', `${r.productName} · ${r.serial}`, again ? `Already scanned · ${count}` : count)
      return
    }
    if (r.kind === 'quantity') {
      void send([{ type: 'add', productId: r.productId, qty: 1 }])
      const n = (take.counts[r.productId] ?? 0) + 1
      const exp = expected.find(e => e.productId === r.productId)?.expected
      say('ok', r.productName, isManager && exp !== undefined ? `${n} of ${exp}` : `${n} counted`)
      return
    }
    if (r.kind === 'needs_serial') {
      say('warn', r.productName, 'This barcode is the product’s — scan the unit’s serial sticker so we know which one')
      return
    }
    void send([{ type: 'unknown', code: r.code }])
    say('bad', 'Code not in the system', `${r.code} — kept for review`)
  }

  const productName = (id: string) => products.find(p => p.id === id)?.name ?? 'Product'

  // ── Finish / settle ─────────────────────────────────────────────────────
  const [managerReview, setManagerReview] = useState(take.status === 'submitted')
  const showReview = isManager && (managerReview || take.status === 'submitted')

  const finish = async () => {
    if (isManager) {
      await send([{ type: 'submit' }])
      setManagerReview(true)
      return
    }
    await send([{ type: 'submit' }])
    showToast('Count finished — a manager will review it')
    onExit()
  }

  const adjustable = rows.filter(r => !r.serialTracked && r.counted !== null && r.diff !== 0)

  const writeOff = async (serialId: string, serial: string) => {
    const res = await fetch('/api/inventory/serial-write-off', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serialId, action: 'write_off', reference: take.ref, reason: `Not found in the ${placeName(location)} stock take ${take.ref}` }),
    }).catch(() => null)
    const body = await res?.json().catch(() => null)
    if (!res?.ok) { showToast(body?.error || `Could not write off ${serial}`, 'error'); return }
    setSettled(s => ({ ...s, [serialId]: 'Written off' }))
    showToast(`${serial} written off`)
  }

  const moveHere = async (serialId: string, serial: string, productId: string, from: string) => {
    const ok = await submitTransfer(from as LocationId, location as LocationId, productId, productName(productId), 1, [serialId], `Found in ${placeName(location)} during stock take ${take.ref}`)
    if (ok) { setSettled(s => ({ ...s, [serialId]: `Moved to ${placeName(location)}` })); showToast(`${serial} moved to ${placeName(location)}`) }
  }

  const sendAdjustments = async () => {
    setSending(true)
    let made = 0
    try {
      for (const r of adjustable) {
        try {
          createAdjustment(r.productId, r.name, r.diff > 0 ? 'add' : 'subtract', Math.abs(r.diff), 'count_correction',
            `Stock take ${take.ref} in ${placeName(location)} — expected ${r.expected}, counted ${r.counted}`, location as LocationId)
          made++
        } catch { /* the store says why */ }
      }
      const writeOffs = Object.values(settled).filter(v => v === 'Written off').length
      const transfers = Object.values(settled).filter(v => v.startsWith('Moved')).length
      await send([{ type: 'close', outcome: { adjustments: made, transfers, writeOffs } }])
      showToast(made ? `${made} adjustment${made === 1 ? '' : 's'} sent for approval — count closed` : 'Count closed')
      onExit()
    } finally {
      setSending(false)
    }
  }

  const tone: Record<Feedback['tone'], React.CSSProperties> = {
    ok: { background: '#ECFDF5', borderColor: '#A7F3D0', color: '#065F46' },
    warn: { background: '#FFFBEB', borderColor: '#FDE68A', color: '#92400E' },
    bad: { background: '#FEF2F2', borderColor: '#FECACA', color: '#991B1B' },
  }

  // ── Review (manager) ────────────────────────────────────────────────────
  if (showReview) {
    const diffRows = rows.filter(r => r.diff !== 0 || r.missingUnits.length)
    const shown = reviewFilter === 'all' ? rows : reviewFilter === 'diff' ? diffRows : []
    return (
      <div className="flex flex-col gap-3 max-w-xl">
        <div className="card p-4">
          <button type="button" className="text-xs font-semibold text-[var(--text-3)] mb-1" onClick={onExit}>← All counts</button>
          <h2 className="text-base font-extrabold text-[#20164D] m-0">Review · {placeName(location)} count</h2>
          <p className="text-xs text-[var(--text-3)] m-0 mt-0.5">{take.ref} · {expected.length} products expected · counted by {take.counters.join(', ')}</p>
          <div className="grid grid-cols-2 gap-2 mt-3">
            <Tile label="Matched" value={summary.matched} />
            <Tile label="Short" value={summary.short} color="text-red-700" />
            <Tile label="Over" value={summary.over} color="text-blue-700" />
            <Tile label="Units missing" value={summary.unitsMissing} color="text-amber-700" />
          </div>
          {summary.notCounted > 0 && (
            <p className="text-xs text-[var(--text-3)] mt-2 mb-0">{summary.notCounted} quantity product{summary.notCounted === 1 ? ' was' : 's were'} not counted — left as they are.</p>
          )}
        </div>

        <div className="flex gap-2 overflow-x-auto">
          <Chip on={reviewFilter === 'diff'} onClick={() => setReviewFilter('diff')}>Differences {diffRows.length}</Chip>
          <Chip on={reviewFilter === 'problems'} onClick={() => setReviewFilter('problems')}>Problems {problems.length + take.unknownCodes.length}</Chip>
          <Chip on={reviewFilter === 'all'} onClick={() => setReviewFilter('all')}>All {rows.length}</Chip>
        </div>

        {shown.map(r => (
          <div key={r.productId} className="card p-3">
            <div className="flex justify-between gap-2 items-start">
              <b className="text-sm">{r.name}</b>
              <Pill diff={r.diff} text={r.counted === null ? 'Not counted' : `${r.expected} → ${r.counted}`} />
            </div>
            {!r.serialTracked && r.counted !== null && r.diff !== 0 && (
              <p className="text-xs text-[var(--text-3)] m-0 mt-1">Adjust {r.diff > 0 ? '+' : '−'}{Math.abs(r.diff)} (count correction)</p>
            )}
            {r.missingUnits.map(u => (
              <div key={u.serialId} className="flex items-center justify-between gap-2 mt-2">
                <span className="text-xs">Missing <span className="font-mono bg-gray-100 rounded px-1.5 py-0.5">{u.serial}</span></span>
                {settled[u.serialId]
                  ? <span className="text-xs font-semibold text-emerald-700">{settled[u.serialId]}</span>
                  : canWriteOff
                    ? <button type="button" className="btn-secondary px-2.5 py-1 text-[11px]" onClick={() => void writeOff(u.serialId, u.serial)}>Write off as lost</button>
                    : <span className="text-[11px] text-[var(--text-3)]">Keep looking</span>}
              </div>
            ))}
          </div>
        ))}

        {reviewFilter === 'problems' && (
          <>
            {problems.map(p => (
              <div key={p.serialId} className="card p-3">
                <div className="flex justify-between gap-2 items-start">
                  <b className="text-sm">{p.productName}</b>
                  <span className="text-[11px] font-bold rounded-full px-2 py-0.5 bg-amber-50 text-amber-700">{p.type === 'wrong_place' ? 'Wrong place' : 'Not in stock'}</span>
                </div>
                <p className="text-xs text-[var(--text-3)] m-0 mt-1">
                  <span className="font-mono">{p.serial}</span> found here, {p.type === 'wrong_place' ? `booked to ${placeName(p.detail)}` : p.detail}
                </p>
                {p.type === 'wrong_place' && (settled[p.serialId]
                  ? <p className="text-xs font-semibold text-emerald-700 m-0 mt-2">{settled[p.serialId]}</p>
                  : <button type="button" className="btn-secondary mt-2 px-2.5 py-1 text-[11px]" onClick={() => void moveHere(p.serialId, p.serial, p.productId, p.detail)}>Move to {placeName(location)}</button>)}
              </div>
            ))}
            {take.unknownCodes.map(c => (
              <div key={c.code} className="card p-3">
                <div className="flex justify-between gap-2 items-start">
                  <b className="text-sm">Unknown code</b>
                  <span className="text-[11px] font-bold rounded-full px-2 py-0.5 bg-amber-50 text-amber-700">Not in system</span>
                </div>
                <p className="text-xs text-[var(--text-3)] m-0 mt-1"><span className="font-mono">{c.code}</span> · scanned by {c.by}. Add it to the product or unit it belongs to.</p>
              </div>
            ))}
            {!problems.length && !take.unknownCodes.length && <p className="text-xs text-[var(--text-3)]">No problems.</p>}
          </>
        )}

        <div className="card p-3 sticky bottom-2">
          <button type="button" className="btn-primary w-full min-h-[44px]" disabled={sending || saving} onClick={sendAdjustments}>
            {sending ? 'Sending…' : adjustable.length ? `Send ${adjustable.length} adjustment${adjustable.length === 1 ? '' : 's'} for approval` : 'Close the count'}
          </button>
          <button type="button" className="w-full text-xs font-semibold text-[var(--text-3)] mt-2" onClick={() => { setManagerReview(false); void send([{ type: 'reopen' }]) }}>
            Carry on counting
          </button>
        </div>
      </div>
    )
  }

  // ── Counting ───────────────────────────────────────────────────────────
  const unitsOf = (productId: string) => take.units.filter(u => u.productId === productId)
  const counted = (productId: string) => unitsOf(productId).length > 0 || take.counts[productId] !== undefined
  // Rows to count: what is expected here, plus anything found that was not.
  const extraIds = [...new Set([...Object.keys(take.counts), ...take.units.map(u => u.productId)])].filter(id => !expected.some(e => e.productId === id))
  const countRows = [
    ...expected.map(e => ({ productId: e.productId, name: e.name, serialTracked: e.serialTracked, expected: e.expected })),
    ...extraIds.map(id => ({ productId: id, name: productName(id), serialTracked: !take.counts[id] && unitsOf(id).length > 0, expected: 0 })),
  ]
  const problemIds = new Set(problems.map(p => p.productId))
  const shownRows = filter === 'todo' ? countRows.filter(r => !counted(r.productId))
    : filter === 'counted' ? countRows.filter(r => counted(r.productId))
    : countRows.filter(r => problemIds.has(r.productId))
  const pct = progress.total ? Math.round(progress.checked / progress.total * 100) : 0

  if (take.status === 'submitted' && !isManager) {
    return (
      <div className="card p-4 max-w-xl">
        <button type="button" className="text-xs font-semibold text-[var(--text-3)] mb-1" onClick={onExit}>← All counts</button>
        <h2 className="text-base font-extrabold text-[#20164D] m-0">{placeName(location)} count finished</h2>
        <p className="text-sm text-[var(--text-3)] mt-1">Finished by {take.submittedBy}. A manager reviews it and sends the corrections.</p>
        <button type="button" className="btn-secondary w-full mt-3 min-h-[44px]" onClick={() => void send([{ type: 'reopen' }])}>Carry on counting</button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 max-w-xl">
      <div className="card p-4">
        <button type="button" className="text-xs font-semibold text-[var(--text-3)] mb-1" onClick={onExit}>← All counts</button>
        <h2 className="text-base font-extrabold text-[#20164D] m-0">Counting · {placeName(location)}{take.category ? ` · ${take.category}` : ''}</h2>
        <p className="text-xs text-[var(--text-3)] m-0 mt-0.5">
          {progress.checked} of {progress.total} products checked · {saving ? 'saving…' : 'saved'}
        </p>
        <div className="h-1.5 rounded-full bg-gray-200 overflow-hidden mt-2" aria-hidden>
          <div className="h-full bg-[#00AEEF] transition-[width] duration-200" style={{ width: `${pct}%` }} />
        </div>
        <ScanInputRow
          className="mt-3"
          value={code}
          onChange={setCode}
          onSubmit={onScan}
          continuous
          placeholder="Scan or type serial / barcode"
          cameraTitle="Scan stickers"
        />
        {feedback.map(f => (
          <div key={f.id} className="mt-2 rounded-xl border px-3 py-2 text-xs" style={tone[f.tone]} role="status">
            <Fa icon={f.tone === 'ok' ? faCircleCheck : faTriangleExclamation} className="mr-1.5" />
            <b>{f.title}</b><br />{f.detail}
          </div>
        ))}
      </div>

      <div className="flex gap-2 overflow-x-auto">
        <Chip on={filter === 'todo'} onClick={() => setFilter('todo')}>Not counted {countRows.filter(r => !counted(r.productId)).length}</Chip>
        <Chip on={filter === 'counted'} onClick={() => setFilter('counted')}>Counted {countRows.filter(r => counted(r.productId)).length}</Chip>
        <Chip on={filter === 'problems'} onClick={() => setFilter('problems')}>Problems {problems.length + take.unknownCodes.length}</Chip>
      </div>

      {shownRows.slice(0, 150).map(r => {
        const units = unitsOf(r.productId)
        const qty = take.counts[r.productId]
        return (
          <div key={r.productId} className="card p-3">
            <div className="flex justify-between gap-2 items-center">
              <div className="min-w-0">
                <b className="text-sm block">{r.name}</b>
                {!r.serialTracked && <span className="text-xs text-[var(--text-3)]">{qty === undefined ? 'Not counted yet · scan each, or type the total' : 'Barcode · scan each, or type the total'}</span>}
                {r.serialTracked && units.length === 0 && <span className="text-xs text-[var(--text-3)]">Scan each unit’s serial sticker</span>}
              </div>
              {r.serialTracked
                ? <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 shrink-0 ${units.length ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                    {isManager ? `${units.length} of ${r.expected}` : units.length ? `${units.length} scanned` : '—'}
                  </span>
                : (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button type="button" aria-label={`One less ${r.name}`} className="w-8 h-8 rounded-lg border border-[var(--border)] grid place-items-center" onClick={() => void send([{ type: 'set', productId: r.productId, qty: Math.max(0, (qty ?? 0) - 1) }])}><Fa icon={faMinus} /></button>
                    <input
                      aria-label={`Counted ${r.name}`} inputMode="numeric" className="form-input w-14 text-center font-bold px-1"
                      value={qty ?? ''} placeholder="—"
                      onChange={e => {
                        const v = e.target.value.replace(/\D/g, '')
                        void send([{ type: 'set', productId: r.productId, qty: v === '' ? null : Number(v) }])
                      }}
                    />
                    <button type="button" aria-label={`One more ${r.name}`} className="w-8 h-8 rounded-lg border border-[var(--border)] grid place-items-center" onClick={() => void send([{ type: 'add', productId: r.productId, qty: 1 }])}><Fa icon={faPlus} /></button>
                  </div>
                )}
            </div>
            {isManager && !r.serialTracked && <p className="text-[11px] text-[var(--text-3)] m-0 mt-1">Expected {r.expected}</p>}
            {units.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {units.map(u => (
                  <button
                    key={u.serialId} type="button" title="Remove this scan"
                    className="font-mono text-[10.5px] rounded-md px-2 py-0.5 bg-sky-50 text-sky-800"
                    onClick={() => void send([{ type: 'unit_remove', serialId: u.serialId }])}
                  >
                    {u.serial} <Fa icon={faXmark} className="ml-0.5 opacity-60" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })}
      {shownRows.length > 150 && <p className="text-xs text-[var(--text-3)]">Showing 150 of {shownRows.length}. Scan to find the rest.</p>}
      {filter === 'problems' && take.unknownCodes.map(c => (
        <div key={c.code} className="card p-3 flex justify-between items-center gap-2">
          <span className="text-xs"><b>Unknown code</b> <span className="font-mono">{c.code}</span></span>
          <button type="button" aria-label={`Remove ${c.code}`} className="text-[var(--text-3)]" onClick={() => void send([{ type: 'unknown_remove', code: c.code }])}><Fa icon={faXmark} /></button>
        </div>
      ))}
      {filter !== 'problems' && shownRows.length === 0 && (
        <p className="text-sm text-[var(--text-3)] text-center py-6"><Fa icon={faCheck} className="mr-1.5" />{countRows.length === 0 ? 'Nothing is booked here — scan anything you find.' : filter === 'todo' ? 'Everything here has been counted.' : 'Nothing counted yet — start scanning.'}</p>
      )}

      <div className="card p-3 sticky bottom-2">
        <button type="button" className="btn-primary w-full min-h-[44px]" disabled={saving} onClick={() => void finish()}>
          <Fa icon={faClipboardCheck} className="mr-1.5" />Finish and review
        </button>
        <button type="button" className="w-full text-xs font-semibold text-red-700 mt-2" onClick={() => setConfirmDiscard(true)}>Discard this count</button>
      </div>

      {confirmDiscard && <Confirm
        title="Discard this count?"
        message="Everything scanned in this count is thrown away. Stock does not change."
        confirmLabel="Discard"
        onConfirm={() => { setConfirmDiscard(false); void send([{ type: 'discard' }]).then(onExit) }}
        onCancel={() => setConfirmDiscard(false)}
      />}
    </div>
  )
}

function Tile({ label, value, color = 'text-[#20164D]' }: { label: string; value: number; color?: string }) {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-white px-3 py-2">
      <div className="text-xs text-[var(--text-3)]">{label}</div>
      <div className={`text-xl font-extrabold ${color}`}>{value}</div>
    </div>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold ${on ? 'bg-[#20164D] text-white border-[#20164D]' : 'bg-white border-[var(--border)]'}`}>
      {children}
    </button>
  )
}

function Pill({ diff, text }: { diff: number; text: string }) {
  const c = diff < 0 ? 'bg-red-50 text-red-700' : diff > 0 ? 'bg-blue-50 text-blue-700' : 'bg-emerald-50 text-emerald-700'
  return <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 shrink-0 ${c}`}>{text}</span>
}
