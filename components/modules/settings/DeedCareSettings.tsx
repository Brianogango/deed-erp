'use client'
import { useMemo, useState } from 'react'
import { useApp } from '@/lib/store'
import { Input, Select, Textarea } from '@/components/ui'
import { Fa } from '@/components/icons'
import { faArrowDown, faArrowUp, faPlus, faShieldHalved, faXmark } from '@fortawesome/free-solid-svg-icons'
import { DEFAULT_CARE, MAX_PLANS, carePrice, sanitizeCare, type CarePlan, type CareSettings } from '@/lib/commerce/care'

const EXAMPLES = [15000, 50000, 100000]
const kes = (n: number) => `KES ${n.toLocaleString('en-KE')}`

/**
 * Settings → Online store → Deed Care+: warranty-extension plans offered on
 * product pages, each priced as a percentage of the item's price.
 */
export default function DeedCareSettings() {
  const { companySettings, updateCompanySettings, showToast } = useApp()
  const saved = useMemo<CareSettings>(() => sanitizeCare(companySettings.deedCare ?? null), [companySettings.deedCare])
  const [draft, setDraft] = useState<CareSettings | null>(null)
  const care = draft ?? saved
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved)
  const set = (fn: (c: CareSettings) => CareSettings) => setDraft(fn(care))
  const patch = (i: number, p: Partial<CarePlan>) => set(c => ({ ...c, plans: c.plans.map((x, k) => (k === i ? { ...x, ...p } : x)) }))
  const move = (i: number, by: number) => set(c => {
    const plans = [...c.plans]; const j = i + by
    if (j < 0 || j >= plans.length) return c
    ;[plans[i], plans[j]] = [plans[j], plans[i]]
    return { ...c, plans }
  })
  const add = () => set(c => ({ ...c, plans: [...c.plans, { id: `plan-${Date.now().toString(36)}`, name: 'Deed Care+ New plan', ratePercent: 5, extraMonths: 12, perks: [], appliesTo: 'refurbished', active: true }] }))
  const save = () => {
    const clean = sanitizeCare(care)
    updateCompanySettings({ deedCare: clean })
    setDraft(null)
    showToast(`Deed Care+ saved: ${clean.plans.filter(p => p.active).length} active plan${clean.plans.filter(p => p.active).length === 1 ? '' : 's'}.`)
  }

  return (
    <div className="settings-section-card bg-white rounded-2xl border border-gray-100 shadow-sm mb-4 overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center px-4 sm:px-5 py-3 border-b border-gray-50 gap-2">
        <p className="text-[10.5px] font-bold text-gray-400 uppercase tracking-widest inline-flex items-center gap-2"><Fa icon={faShieldHalved} style={{ fontSize: 11 }} />Deed Care+ · {care.plans.length} of {MAX_PLANS} plans</p>
        <div className="flex items-center gap-2">
          <label className="text-[11px] font-semibold text-gray-600 inline-flex items-center gap-1.5 mr-1">
            <input type="checkbox" checked={care.enabled} onChange={e => set(c => ({ ...c, enabled: e.target.checked }))} />Offer on the store
          </label>
          <button className="btn-outline text-[11px]" onClick={() => setDraft(DEFAULT_CARE)}>Reset to defaults</button>
          {dirty && <button className="btn-outline text-[11px]" onClick={() => setDraft(null)}>Discard</button>}
          <button className="btn-primary text-[11px]" onClick={save} disabled={!dirty}>Save plans</button>
        </div>
      </div>
      <div className="px-4 sm:px-5 py-3">
        <p className="text-[11.5px] leading-relaxed text-gray-600 mb-3">
          Each plan adds months on top of the item’s own warranty (6 months on Deed refurbished units) and is priced as a percentage of the item’s price, rounded to the nearest KES 10. A minimum covers bundles with physical extras.
        </p>
        {care.plans.map((p, i) => (
          <div key={p.id} className={`rounded-xl border p-3 mb-2 ${p.active ? 'border-gray-200' : 'border-gray-100 opacity-70'}`}>
            <div className="flex items-center gap-2 mb-2">
              <div className="flex flex-col">
                <button className="w-5 h-4 text-gray-400 hover:text-gray-700 disabled:opacity-30" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${p.name} up`}><Fa icon={faArrowUp} style={{ fontSize: 9 }} /></button>
                <button className="w-5 h-4 text-gray-400 hover:text-gray-700 disabled:opacity-30" onClick={() => move(i, 1)} disabled={i === care.plans.length - 1} aria-label={`Move ${p.name} down`}><Fa icon={faArrowDown} style={{ fontSize: 9 }} /></button>
              </div>
              <div className="flex-1"><Input value={p.name} onChange={v => patch(i, { name: v })} maxLength={60} /></div>
              <label className="text-[11px] font-semibold text-gray-600 inline-flex items-center gap-1.5"><input type="checkbox" checked={p.active} onChange={e => patch(i, { active: e.target.checked })} />Active</label>
              <button className="w-8 h-8 text-gray-400 hover:text-red-600" onClick={() => set(c => ({ ...c, plans: c.plans.filter((_, k) => k !== i) }))} aria-label={`Remove ${p.name}`}><Fa icon={faXmark} style={{ fontSize: 12 }} /></button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
              <label className="text-[10.5px] font-semibold text-gray-500">Price, % of item<Input type="number" step="0.5" min="0.1" value={String(p.ratePercent)} onChange={v => patch(i, { ratePercent: Number(v) })} /></label>
              <label className="text-[10.5px] font-semibold text-gray-500">Extra months<Input type="number" min="1" value={String(p.extraMonths)} onChange={v => patch(i, { extraMonths: Number(v) })} /></label>
              <label className="text-[10.5px] font-semibold text-gray-500">Minimum (KES)<Input type="number" min="0" value={p.minPrice ? String(p.minPrice) : ''} onChange={v => patch(i, { minPrice: Number(v) || undefined })} placeholder="none" /></label>
              <label className="text-[10.5px] font-semibold text-gray-500">Offered on<Select value={p.appliesTo} onChange={v => patch(i, { appliesTo: v as CarePlan['appliesTo'] })}
                options={[{ value: 'refurbished', label: 'Refurbished' }, { value: 'new', label: 'New' }, { value: 'all', label: 'All items' }]} /></label>
            </div>
            <label className="text-[10.5px] font-semibold text-gray-500 block">What it includes, one per line
              <Textarea value={p.perks.join('\n')} onChange={v => patch(i, { perks: v.split('\n') })} rows={Math.max(2, p.perks.length)} placeholder="Priority repair at our Nairobi service centre" />
            </label>
            <p className="text-[10.5px] text-gray-500 mt-1.5">
              Customers pay: {EXAMPLES.map(n => `${kes(carePrice(p, n))} on a ${kes(n)} item`).join(' · ')}
            </p>
          </div>
        ))}
        <button className="btn-outline text-[11px] inline-flex items-center gap-1.5" onClick={add} disabled={care.plans.length >= MAX_PLANS}>
          <Fa icon={faPlus} style={{ fontSize: 10 }} />Add plan
        </button>
      </div>
    </div>
  )
}
