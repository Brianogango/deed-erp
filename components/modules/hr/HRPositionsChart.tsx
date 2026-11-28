'use client'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useHrStore } from '@/hooks/useHrStore'
import { addPosition, childrenOf, isWithin, managersFromPositions, movePosition, removePosition, shiftPosition, starterPositions, type OrgPosition } from '@/lib/hr/org-positions'
import { avatarColor } from './HREmployeeProfile'
import HROrgChart from './HROrgChart'

type Toast = (msg: string, type?: 'success' | 'error' | 'info') => void
const initials = (n: string) => n.split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase()
const shortName = (n: string) => { const [a, b] = n.split(/\s+/); return b ? `${a} ${b[0]}.` : a }

/**
 * The company structure as positions, drawn like the paper chart: the top
 * role, the leads in a row, each lead's team stacked beneath. In Edit, drag a
 * box onto another to move it under it, or use the panel to rename, reorder,
 * add, delete and put people in a position.
 */
export default function HRPositionsChart({ canManage, showToast }: { canManage: boolean; showToast: Toast }) {
  const { employees, updateEmployee } = useHrStore()
  const [view, setView] = useState<'positions' | 'lines'>('positions')
  const [list, setList] = useState<OrgPosition[] | null>(null)
  const [savedList, setSavedList] = useState<string>('')
  const [isStarter, setIsStarter] = useState(false)
  const [editing, setEditing] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [addPerson, setAddPerson] = useState('')

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/org-positions', { cache: 'no-store' })
      const d = await r.json()
      const pos: OrgPosition[] = Array.isArray(d.positions) ? d.positions : []
      if (!d.saved || pos.length === 0) { const s = starterPositions(); setList(s); setIsStarter(true); setSavedList('') }
      else { setList(pos); setIsStarter(false); setSavedList(JSON.stringify(pos)) }
    } catch { setList(starterPositions()); setIsStarter(true) }
  }, [])
  useEffect(() => { void load() }, [load])

  const dirty = list !== null && JSON.stringify(list) !== savedList
  const active = useMemo(() => employees.filter(e => e.status !== 'exited'), [employees])
  const empName = (id: string) => active.find(e => e.id === id)?.fullName
  const selected = list?.find(p => p.id === sel) ?? null

  const save = async () => {
    if (!list) return
    setBusy(true)
    try {
      const r = await fetch('/api/org-positions', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ positions: list }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Could not save the chart')
      setList(d.positions); setSavedList(JSON.stringify(d.positions)); setIsStarter(false)
      showToast('Org chart saved', 'success')
    } catch (e) { showToast(e instanceof Error ? e.message : 'Could not save the chart', 'error') }
    finally { setBusy(false) }
  }

  const applyToApprovals = () => {
    if (!list) return
    const m = managersFromPositions(list)
    const changes = [...m.entries()].filter(([id, mgr]) => { const e = active.find(x => x.id === id); return e && (e.managerEmployeeId || '') !== (mgr || '') })
    if (!changes.length) { showToast('Reporting lines already match the chart', 'info'); return }
    if (!window.confirm(`Update who ${changes.length} ${changes.length === 1 ? 'person reports' : 'people report'} to, to match this chart? Leave and attendance approvals follow these lines.`)) return
    for (const [id, mgr] of changes) updateEmployee(id, { managerEmployeeId: mgr || '' })
    showToast(`${changes.length} reporting line${changes.length === 1 ? '' : 's'} updated`, 'success')
  }

  // Fit to screen.
  const boxRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const [dims, setDims] = useState({ boxW: 0, innerW: 0, innerH: 0 })
  useLayoutEffect(() => {
    const box = boxRef.current, inner = innerRef.current
    if (!box || !inner) return
    const measure = () => setDims(d => {
      const n = { boxW: box.clientWidth, innerW: inner.scrollWidth, innerH: inner.scrollHeight }
      return n.boxW === d.boxW && n.innerW === d.innerW && n.innerH === d.innerH ? d : n
    })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box); ro.observe(inner)
    return () => ro.disconnect()
  }, [view, list === null])
  const panelW = editing && sel && typeof window !== 'undefined' && window.innerWidth > 900 ? 300 : 0
  const room = dims.boxW - 24 - panelW
  const scale = dims.innerW > 0 && dims.boxW > 0 ? Math.min(1, room / dims.innerW) : 1

  if (view === 'lines') {
    return (
      <div className="hoc-wrap">
        <div className="hoc-views"><button type="button" onClick={() => setView('positions')}>Positions</button><button type="button" className="on">Reporting lines</button></div>
        <HROrgChart canManage={canManage} />
      </div>
    )
  }
  if (!list) return <section className="hra-card hoc"><p className="hri-muted hri-empty">Loading the chart…</p></section>

  const update = (next: OrgPosition[]) => setList(next)
  const dropOn = (targetId: string | null) => {
    if (!dragId || dragId === targetId) return
    if (targetId && isWithin(list, targetId, dragId)) { showToast('A position cannot go under one of its own team', 'error'); return }
    update(movePosition(list, dragId, targetId))
    setSel(dragId)
  }

  const box = (p: OrgPosition, kind: 'top' | 'lead' | 'item', under?: string) => {
    const people = p.employeeIds.map(id => ({ id, name: empName(id) })).filter(x => x.name) as { id: string; name: string }[]
    return (
      <div
        className={`hoc-box is-${kind}${sel === p.id && editing ? ' is-sel' : ''}${overId === p.id ? ' is-over' : ''}${editing ? ' is-edit' : ''}`}
        draggable={editing}
        onDragStart={e => { setDragId(p.id); e.dataTransfer.effectAllowed = 'move' }}
        onDragEnd={() => { setDragId(null); setOverId(null) }}
        onDragOver={e => { if (dragId && dragId !== p.id) { e.preventDefault(); setOverId(p.id) } }}
        onDragLeave={() => setOverId(o => (o === p.id ? null : o))}
        onDrop={e => { e.preventDefault(); setOverId(null); dropOn(p.id) }}
        onClick={() => editing && setSel(p.id)}
        role={editing ? 'button' : undefined}
        tabIndex={editing ? 0 : undefined}
      >
        <div className="hoc-av">
          {people.length ? people.slice(0, 2).map(x => <span key={x.id} style={{ background: avatarColor(x.name) }}>{initials(x.name)}</span>) : <span className="is-vacant">+</span>}
        </div>
        <div className="hoc-txt">
          <b>{people.length ? people.map(x => shortName(x.name)).join(', ') : p.title}</b>
          <small>{people.length ? p.title : 'Vacant'}{under ? ` · under ${under}` : ''}</small>
        </div>
      </div>
    )
  }

  // A lead's team: stacked under it with elbow lines, deeper levels nested.
  const stack = (parentId: string): React.ReactNode => {
    const kids = childrenOf(list, parentId)
    if (!kids.length) return null
    return (
      <ul className="hoc-stack">
        {kids.map(k => <li key={k.id}>{box(k, 'item')}{stack(k.id)}</li>)}
      </ul>
    )
  }

  const tops = childrenOf(list, null)
  const leads = tops.flatMap(t => childrenOf(list, t.id))

  return (
    <div className="hoc-wrap">
      <div className="hoc-views"><button type="button" className="on">Positions</button><button type="button" onClick={() => setView('lines')}>Reporting lines</button></div>
      <section className="hra-card hoc">
        <div className="hra-ch">
          <b className="hrc-title">Company structure</b>
          <span className="hri-muted">{editing ? 'Drag a box onto another to move it under it · click a box to edit it' : `${list.length} positions · ${list.reduce((t, p) => t + p.employeeIds.length, 0)} people placed`}</span>
          {canManage && (
            <div className="hoc-acts">
              {editing ? (
                <>
                  <button type="button" className="hrb-btn" onClick={() => { update(addPosition(list, 'New position', sel)); }}>+ Position{sel ? ' under selected' : ''}</button>
                  {dirty && <button type="button" className="hrb-btn" onClick={() => { void load(); setSel(null) }}>Discard</button>}
                  <button type="button" className="hrb-btn is-p" disabled={busy || (!dirty && !isStarter)} onClick={() => void save()}>{busy ? 'Saving…' : 'Save chart'}</button>
                  <button type="button" className="hrb-btn" onClick={() => { setEditing(false); setSel(null) }}>Done</button>
                </>
              ) : (
                <>
                  <button type="button" className="hrb-btn" onClick={applyToApprovals} title="Make each person report to the person in the position above theirs">Use for approvals</button>
                  <button type="button" className="hrb-btn is-p" onClick={() => setEditing(true)}>Edit chart</button>
                </>
              )}
            </div>
          )}
        </div>
        {isStarter && <div className="hoc-note">This is a starting point copied from your company chart. Edit it, put people in each position, then <b>Save chart</b>.</div>}

        <div className={`hoc-body${editing && selected ? ' has-panel' : ''}`}>
          <div className="hoc-canvas-box" ref={boxRef} style={scale < 1 ? { height: dims.innerH * scale + 30 } : undefined}>
            <div className="hoc-canvas" ref={innerRef} style={scale < 1 ? { transform: `scale(${scale})`, transformOrigin: 'top left', marginLeft: Math.max(0, (room - dims.innerW * scale) / 2) } : undefined}>
              {tops.length > 0 && (
                <div className="hoc-tree">
                  {/* Partners at the top (e.g. CEO and COO) sit side by side and
                      share the leads below; each lead still reports to one of them. */}
                  <div className={`hoc-top${tops.length > 1 ? ' is-partners' : ''}`}>{tops.map(t => <div key={t.id} className="hoc-partner">{box(t, 'top')}</div>)}</div>
                  {leads.length > 0 && (
                    <div className="hoc-leads">
                      {leads.map(l => <div key={l.id} className="hoc-lead">{box(l, 'lead', new Set(leads.map(x => x.parentId)).size > 1 ? list.find(t => t.id === l.parentId)?.title : undefined)}{stack(l.id)}</div>)}
                    </div>
                  )}
                </div>
              )}
              {editing && dragId && (
                <div className={`hoc-topdrop${overId === '__top' ? ' is-over' : ''}`}
                  onDragOver={e => { e.preventDefault(); setOverId('__top') }} onDragLeave={() => setOverId(null)}
                  onDrop={e => { e.preventDefault(); setOverId(null); dropOn(null) }}>Drop here to make it a top position</div>
              )}
            </div>
          </div>

          {editing && selected && (
            <aside className="hoc-panel">
              <div className="hoc-panel__h"><b>Edit position</b><button type="button" className="hre-dots" aria-label="Close" onClick={() => setSel(null)}>✕</button></div>
              <label>Title<input value={selected.title} onChange={e => update(list.map(p => (p.id === selected.id ? { ...p, title: e.target.value } : p)))} /></label>
              <label>Reports to
                <select value={selected.parentId ?? ''} onChange={e => update(movePosition(list, selected.id, e.target.value || null))}>
                  <option value="">— Top of the chart —</option>
                  {list.filter(p => !isWithin(list, p.id, selected.id)).map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
              </label>
              <div className="hoc-panel__k">People in this position</div>
              <div className="hoc-chips">
                {selected.employeeIds.map(id => (
                  <span key={id}>{empName(id) ?? 'Former employee'}<button type="button" aria-label="Remove" onClick={() => update(list.map(p => (p.id === selected.id ? { ...p, employeeIds: p.employeeIds.filter(x => x !== id) } : p)))}>✕</button></span>
                ))}
                {!selected.employeeIds.length && <em>Vacant</em>}
              </div>
              <select value={addPerson} onChange={e => {
                const id = e.target.value; setAddPerson('')
                if (id) update(list.map(p => (p.id === selected.id ? { ...p, employeeIds: [...new Set([...p.employeeIds, id])] } : p)))
              }}>
                <option value="">+ Add a person…</option>
                {active.filter(e => !selected.employeeIds.includes(e.id)).map(e => {
                  const elsewhere = list.find(p => p.employeeIds.includes(e.id))
                  return <option key={e.id} value={e.id}>{e.fullName}{elsewhere ? ` (also ${elsewhere.title})` : ''}</option>
                })}
              </select>
              <div className="hoc-row2">
                <button type="button" className="hrb-btn" onClick={() => update(shiftPosition(list, selected.id, -1))}>← Earlier</button>
                <button type="button" className="hrb-btn" onClick={() => update(shiftPosition(list, selected.id, 1))}>Later →</button>
              </div>
              <button type="button" className="hrb-btn" onClick={() => { const next = addPosition(list, 'New position', selected.id); update(next); setSel(next[next.length - 1].id) }}>+ Add a position under this</button>
              <button type="button" className="hrb-btn hoc-del" onClick={() => { if (window.confirm(`Delete "${selected.title}"? Anything under it moves up a level.`)) { update(removePosition(list, selected.id)); setSel(null) } }}>Delete position</button>
              <p className="hri-muted">Changes show straight away. Press <b>Save chart</b> to keep them.</p>
            </aside>
          )}
        </div>
      </section>
    </div>
  )
}
