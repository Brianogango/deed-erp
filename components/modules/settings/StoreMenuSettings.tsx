'use client'
import { useMemo, useState } from 'react'
import { useApp } from '@/lib/store'
import { Confirm, Field, Input, Select } from '@/components/ui'
import { Fa } from '@/components/icons'
import {
  faArrowDown, faArrowUp, faBars, faBatteryFull, faBuilding, faHeadphones, faMicrochip, faXmark, faChevronDown, faCircleInfo, faCloud, faCompactDisc, faDesktop, faEye, faEyeSlash,
  faHardDrive, faHeadset, faKeyboard, faLaptop, faMemory, faMobileScreenButton, faNetworkWired, faPlug, faPlus, faPrint,
  faScrewdriverWrench, faServer, faShieldHalved, faTags, faTrash, faTriangleExclamation, faTv, faVideo, faWandMagicSparkles, faWifi,
} from '@fortawesome/free-solid-svg-icons'
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import {
  DEFAULT_BAR, MAX_BAR, MAX_DEPARTMENTS, MAX_GROUPS, MAX_NAV_LABEL, STORE_MENU_ICONS, sanitizeStoreMenu, suggestStoreMenu, unassignedCategories,
  type StoreDepartment, type StoreGroup, type StoreMenu, type StoreMenuIcon,
} from '@/lib/commerce/menu'
import { DEFAULT_SUGGEST } from '@/lib/commerce/addons'
import DeedCareSettings from './DeedCareSettings'

const ICONS: Record<StoreMenuIcon, IconDefinition> = {
  laptop: faLaptop, desktop: faDesktop, print: faPrint, video: faVideo, 'network-wired': faNetworkWired, 'compact-disc': faCompactDisc,
  memory: faMemory, headset: faHeadset, 'screwdriver-wrench': faScrewdriverWrench, server: faServer, 'mobile-screen-button': faMobileScreenButton,
  tv: faTv, keyboard: faKeyboard, 'shield-halved': faShieldHalved, cloud: faCloud, plug: faPlug, 'hard-drive': faHardDrive, wifi: faWifi,
  building: faBuilding, tags: faTags, 'battery-full': faBatteryFull, microchip: faMicrochip, headphones: faHeadphones,
}

const same = (a: StoreMenu, b: StoreMenu) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Settings → Online store: the departments in the store's Shop menu.
 * Each department is fed by ERP product categories (laptops, printers, CCTV,
 * software…) or lists services (outsourced IT support, installations).
 * The store reads this through GET /api/public/v1/commerce/menu.
 */
export default function StoreMenuSettings() {
  const { products, companySettings, updateCompanySettings, showToast } = useApp()

  // Categories in use, with how many products (and services) each holds.
  const categories = useMemo(() => {
    const m = new Map<string, { name: string; products: number; services: number }>()
    for (const p of products) {
      const name = (p.category || '').trim()
      if (!name) continue
      const row = m.get(name.toLowerCase()) ?? { name, products: 0, services: 0 }
      if (p.productKind === 'service') row.services++
      else row.products++
      m.set(name.toLowerCase(), row)
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [products])
  const categoryNames = useMemo(() => categories.map(c => c.name), [categories])

  const saved = useMemo<StoreMenu>(
    () => (companySettings.storeMenu ? sanitizeStoreMenu(companySettings.storeMenu) : suggestStoreMenu(categoryNames)),
    [companySettings.storeMenu, categoryNames],
  )
  const [draft, setDraft] = useState<StoreMenu | null>(null)
  const menu = draft ?? saved
  const dirty = draft !== null && !same(draft, saved)
  const [open, setOpen] = useState<string | null>(null)
  const [removeTarget, setRemoveTarget] = useState<StoreDepartment | null>(null)
  const [confirmSuggest, setConfirmSuggest] = useState(false)

  const setDepartments = (fn: (d: StoreDepartment[]) => StoreDepartment[]) => setDraft({ ...menu, departments: fn(menu.departments) })
  const patch = (id: string, p: Partial<StoreDepartment>) => setDepartments(ds => ds.map(d => (d.id === id ? { ...d, ...p } : d)))
  const move = (i: number, by: number) => setDepartments(ds => {
    const next = [...ds]; const j = i + by
    if (j < 0 || j >= next.length) return ds
    ;[next[i], next[j]] = [next[j], next[i]]
    return next
  })
  const lc = (x: string) => x.toLowerCase()
  /** Where a category sits now: department and group. */
  const ownerOf = (cat: string) => {
    for (const d of menu.departments) for (const g of d.groups) if (g.categories.some(c => lc(c) === lc(cat))) return { d, g }
    return undefined
  }
  const withGroups = (d: StoreDepartment, groups: StoreGroup[]): StoreDepartment => ({ ...d, groups, categories: groups.flatMap(g => g.categories) })
  const patchGroup = (deptId: string, gi: number, p: Partial<StoreGroup>) =>
    setDepartments(ds => ds.map(d => (d.id === deptId ? withGroups(d, d.groups.map((g, k) => (k === gi ? { ...g, ...p } : g))) : d)))
  const moveGroup = (deptId: string, gi: number, by: number) => setDepartments(ds => ds.map(d => {
    if (d.id !== deptId) return d
    const next = [...d.groups]; const j = gi + by
    if (j < 0 || j >= next.length) return d
    ;[next[gi], next[j]] = [next[j], next[gi]]
    return withGroups(d, next)
  }))
  const addGroup = (deptId: string) => setDepartments(ds => ds.map(d => (d.id === deptId ? withGroups(d, [...d.groups, { label: 'New group', categories: [] }]) : d)))
  const removeGroup = (deptId: string, gi: number) => setDepartments(ds => ds.map(d => (d.id === deptId ? withGroups(d, d.groups.filter((_, k) => k !== gi)) : d)))
  /** Tick a category into a group. A category lives in one place: ticking it here takes it out of anywhere else. */
  const toggleCategory = (deptId: string, gi: number, cat: string) => {
    const here = menu.departments.find(d => d.id === deptId)?.groups[gi]?.categories.some(c => lc(c) === lc(cat))
    setDepartments(ds => ds.map(d => withGroups(d, d.groups.map((g, k) => {
      const without = g.categories.filter(c => lc(c) !== lc(cat))
      return d.id === deptId && k === gi && !here ? { ...g, categories: [...without, cat] } : { ...g, categories: without }
    }))))
  }
  const allGroupLabels = useMemo(() => [...new Set(menu.departments.filter(d => d.kind === 'products').flatMap(d => d.groups.map(g => g.label)))], [menu])
  const suggestionsFor = (g: StoreGroup) => g.suggest ?? DEFAULT_SUGGEST[g.label] ?? []
  const toggleSuggest = (deptId: string, gi: number, g: StoreGroup, label: string) => {
    const cur = suggestionsFor(g)
    patchGroup(deptId, gi, { suggest: cur.includes(label) ? cur.filter(x => x !== label) : [...cur, label].slice(0, 6) })
  }
  const addDepartment = () => {
    const id = `department-${Date.now().toString(36)}`
    setDepartments(ds => [...ds, { id, label: 'New department', icon: 'tags', kind: 'products', visible: true, groups: [{ label: 'New group', categories: [] }], categories: [] }])
    setOpen(id)
  }
  const save = () => {
    const clean = sanitizeStoreMenu(menu)
    updateCompanySettings({ storeMenu: clean })
    setDraft(null)
    showToast('Store menu saved. The online store picks it up within a minute.')
  }

  const unassigned = unassignedCategories(menu, categoryNames)
  const countFor = (dept: StoreDepartment) => dept.groups.flatMap(g => g.categories).reduce((n, c) => {
    const row = categories.find(x => x.name.toLowerCase() === c.toLowerCase())
    return n + (row ? (dept.kind === 'services' ? row.services + row.products : row.products) : 0)
  }, 0)
  const visible = menu.departments.filter(d => d.visible)
  const barCount = menu.barCount ?? DEFAULT_BAR

  return (
    <div>
      <div className="settings-section-card bg-white rounded-2xl border border-gray-100 shadow-sm mb-4 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center px-4 sm:px-5 py-3 border-b border-gray-50 gap-2">
          <p className="text-[10.5px] font-bold text-gray-400 uppercase tracking-widest">Online store · Shop menu</p>
          <div className="flex items-center gap-2">
            {dirty && <button className="btn-outline text-[11px]" onClick={() => setDraft(null)}>Discard</button>}
            <button className="btn-primary text-[11px]" onClick={save} disabled={!dirty}>Save menu</button>
          </div>
        </div>
        <div className="px-4 sm:px-5 py-3">
          <div className="rounded-xl p-3 mb-3 flex gap-2.5 items-start bg-gray-50 border border-gray-200">
            <Fa icon={faCircleInfo} style={{ fontSize: 12, marginTop: 2 }} className="text-gray-500" />
            <p className="text-[11.5px] leading-relaxed text-gray-600 m-0">
              These departments make up the Shop menu on the online store, in this order. Put each product category in a department:
              laptops, printers, CCTV, software, and so on. Use a <b>services</b> department for work you sell rather than stock,
              such as outsourced IT support or installations; customers request a quote. A product department with nothing in stock stays hidden until it has stock.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <p className="text-[10.5px] font-bold text-gray-400 uppercase tracking-widest m-0">Header bar on the store</p>
            <label className="text-[11px] font-semibold text-gray-600 inline-flex items-center gap-2">
              Departments in the bar
              <select className="border border-gray-200 rounded-lg px-2 py-1 text-[11.5px] bg-white" value={barCount}
                onChange={e => setDraft({ ...menu, barCount: Number(e.target.value) })}>
                {Array.from({ length: MAX_BAR + 1 }, (_, k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5 mb-1.5">
            {visible.length === 0 && <span className="text-[11.5px] text-gray-400 italic">No visible departments. The Shop menu will be empty.</span>}
            {visible.length > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold px-2.5 py-1.5 rounded-lg" style={{ background: "var(--brand-navy, #20164D)", color: "#fff" }}>
                <Fa icon={faBars} style={{ fontSize: 11 }} />All categories
              </span>
            )}
            {visible.slice(0, barCount).map(d => (
              <span key={d.id} className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold px-2.5 py-1.5 rounded-lg bg-gray-50 border border-gray-200 text-gray-700">
                <Fa icon={ICONS[d.icon]} style={{ fontSize: 11 }} className="text-sky-600" />{d.navLabel || d.label}
              </span>
            ))}
          </div>
          <p className="text-[10.5px] text-gray-400 mb-3">
            {visible.length > barCount
              ? <>Under All categories only: {visible.slice(barCount).map(d => d.label).join(', ')}. </>
              : null}
            Deals, Lipa Pole Pole and Trade-in sit at the right of the bar. On phones every department is in the menu button. A department with nothing in stock is skipped.
          </p>

          {unassigned.length > 0 && (
            <div className="rounded-xl p-3 mb-3 flex gap-2.5 items-start" style={{ background: 'var(--warning-bg)', border: '1px solid color-mix(in srgb, var(--warning) 28%, transparent)' }}>
              <Fa icon={faTriangleExclamation} style={{ fontSize: 12, marginTop: 2, color: 'var(--warning-text)' }} />
              <p className="text-[11.5px] leading-relaxed m-0" style={{ color: 'var(--warning-text)' }}>
                {unassigned.length} categor{unassigned.length === 1 ? 'y is' : 'ies are'} in no department, so the store cannot show {unassigned.length === 1 ? 'it' : 'them'}: <b>{unassigned.join(', ')}</b>.
                Open a department below and tick {unassigned.length === 1 ? 'it' : 'them'}.
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="settings-section-card bg-white rounded-2xl border border-gray-100 shadow-sm mb-4 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center px-4 sm:px-5 py-3 border-b border-gray-50 gap-2">
          <p className="text-[10.5px] font-bold text-gray-400 uppercase tracking-widest">Departments · {menu.departments.length} of {MAX_DEPARTMENTS}</p>
          <div className="flex items-center gap-2">
            <button className="btn-outline text-[11px]" onClick={() => setConfirmSuggest(true)} title="Start again from the standard departments, matching categories by name">
              <Fa icon={faWandMagicSparkles} style={{ fontSize: 10, marginRight: 4 }} />Suggest from categories
            </button>
            <button className="btn-outline text-[11px]" onClick={addDepartment} disabled={menu.departments.length >= MAX_DEPARTMENTS}>
              <Fa icon={faPlus} style={{ fontSize: 10, marginRight: 4 }} />Add department
            </button>
          </div>
        </div>
        <div className="px-2 sm:px-3 py-2">
          {menu.departments.length === 0 && <p className="text-[11.5px] text-gray-400 py-4 px-2 italic">No departments yet. Add one, or let the ERP suggest them from your categories.</p>}
          {menu.departments.map((d, i) => {
            const isOpen = open === d.id
            const n = countFor(d)
            return (
              <div key={d.id} className={`rounded-xl mb-1.5 border ${isOpen ? 'border-gray-200 bg-gray-50/60' : 'border-transparent'}`}>
                <div className="flex items-center gap-2 px-2 py-2">
                  <div className="flex flex-col">
                    <button className="w-6 h-5 text-gray-400 hover:text-gray-700 disabled:opacity-30" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${d.label} up`}><Fa icon={faArrowUp} style={{ fontSize: 10 }} /></button>
                    <button className="w-6 h-5 text-gray-400 hover:text-gray-700 disabled:opacity-30" onClick={() => move(i, 1)} disabled={i === menu.departments.length - 1} aria-label={`Move ${d.label} down`}><Fa icon={faArrowDown} style={{ fontSize: 10 }} /></button>
                  </div>
                  <span className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: 'var(--info-bg)', color: 'var(--info-text)' }}><Fa icon={ICONS[d.icon]} style={{ fontSize: 14 }} /></span>
                  <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(isOpen ? null : d.id)} aria-expanded={isOpen}>
                    <p className={`text-[12.5px] font-semibold leading-tight truncate ${d.visible ? 'text-gray-800' : 'text-gray-400'}`}>{d.label}</p>
                    <p className="text-[10.5px] text-gray-400 mt-0.5 truncate">
                      {d.kind === 'services' ? 'Services · ' : ''}{d.categories.length ? `${d.categories.length} categor${d.categories.length === 1 ? 'y' : 'ies'} · ${n} item${n === 1 ? '' : 's'}` : 'No categories yet'}
                    </p>
                  </button>
                  <button
                    onClick={() => patch(d.id, { visible: !d.visible })}
                    aria-pressed={d.visible}
                    className={`text-[10.5px] px-2.5 py-1.5 rounded-lg border font-semibold inline-flex items-center gap-1.5 ${d.visible ? 'border-emerald-100 bg-emerald-50 text-emerald-700' : 'border-gray-200 bg-gray-100 text-gray-500'}`}
                  >
                    <Fa icon={d.visible ? faEye : faEyeSlash} style={{ fontSize: 10 }} />{d.visible ? 'Shown' : 'Hidden'}
                  </button>
                  <button className="w-8 h-8 text-gray-400" onClick={() => setOpen(isOpen ? null : d.id)} aria-label={isOpen ? 'Collapse' : 'Edit department'}>
                    <Fa icon={faChevronDown} style={{ fontSize: 11, transform: isOpen ? 'rotate(180deg)' : undefined, transition: 'transform 200ms' }} />
                  </button>
                </div>

                {isOpen && (
                  <div className="px-3 pb-3 pt-1 border-t border-gray-100">
                    <div className="grid sm:grid-cols-2 gap-x-3">
                      <Field label="Name in the menu"><Input value={d.label} onChange={v => patch(d.id, { label: v })} maxLength={40} /></Field>
                      <Field label="Type">
                        <Select value={d.kind} onChange={v => patch(d.id, { kind: v === 'services' ? 'services' : 'products' })}
                          options={[{ value: 'products', label: 'Products: sold from stock' }, { value: 'services', label: 'Services: customers request a quote' }]} />
                      </Field>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-x-3">
                      <Field label="Short name for the header bar (optional)" hint={`e.g. Printers for Printers & scanners · up to ${MAX_NAV_LABEL} letters`}>
                        <Input value={d.navLabel ?? ''} onChange={v => patch(d.id, { navLabel: v })} maxLength={MAX_NAV_LABEL} placeholder={d.label} />
                      </Field>
                      <Field label="One line under the name (optional)" hint="e.g. Supply, installation and support">
                        <Input value={d.blurb ?? ''} onChange={v => patch(d.id, { blurb: v })} maxLength={90} />
                      </Field>
                    </div>
                    <p className="text-[11px] font-semibold text-gray-600 mb-1.5">Icon</p>
                    <div className="flex flex-wrap gap-1.5 mb-3">
                      {STORE_MENU_ICONS.map(ic => (
                        <button key={ic} onClick={() => patch(d.id, { icon: ic })} aria-label={ic} aria-pressed={d.icon === ic}
                          className={`w-9 h-9 rounded-lg border flex items-center justify-center ${d.icon === ic ? 'border-sky-600 bg-sky-50 text-sky-700' : 'border-gray-200 bg-white text-gray-500 hover:border-gray-400'}`}>
                          <Fa icon={ICONS[ic]} style={{ fontSize: 13 }} />
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-[11px] font-semibold text-gray-600 m-0">Groups and their links · {d.groups.length} of {MAX_GROUPS}</p>
                      <button className="text-[11px] font-semibold text-gray-700 inline-flex items-center gap-1 disabled:opacity-40" onClick={() => addGroup(d.id)} disabled={d.groups.length >= MAX_GROUPS}>
                        <Fa icon={faPlus} style={{ fontSize: 9 }} />Add group
                      </button>
                    </div>
                    <p className="text-[10.5px] text-gray-400 mb-2">Each group is a heading in the Shop menu; the categories ticked under it become its links. A group whose only category has its own name shows as a heading alone.</p>
                    {d.groups.map((g, gi) => (
                      <div key={gi} className="rounded-xl border border-gray-200 bg-white p-3 mb-2">
                        <div className="flex items-center gap-2 mb-2">
                          <div className="flex flex-col">
                            <button className="w-5 h-4 text-gray-400 hover:text-gray-700 disabled:opacity-30" onClick={() => moveGroup(d.id, gi, -1)} disabled={gi === 0} aria-label={`Move ${g.label} up`}><Fa icon={faArrowUp} style={{ fontSize: 9 }} /></button>
                            <button className="w-5 h-4 text-gray-400 hover:text-gray-700 disabled:opacity-30" onClick={() => moveGroup(d.id, gi, 1)} disabled={gi === d.groups.length - 1} aria-label={`Move ${g.label} down`}><Fa icon={faArrowDown} style={{ fontSize: 9 }} /></button>
                          </div>
                          <div className="flex-1"><Input value={g.label} onChange={v => patchGroup(d.id, gi, { label: v })} maxLength={40} placeholder="Group heading, e.g. Laptops" /></div>
                          <button className="w-8 h-8 text-gray-400 hover:text-red-600" onClick={() => removeGroup(d.id, gi)} aria-label={`Remove group ${g.label}`}><Fa icon={faXmark} style={{ fontSize: 12 }} /></button>
                        </div>
                        {categories.length === 0 ? <p className="text-[11px] text-gray-400 italic mb-1">No product categories in the ERP yet.</p> : (
                          <div className="flex flex-wrap gap-1.5">
                            {categories.map(c => {
                              const mine = g.categories.some(x => lc(x) === lc(c.name))
                              const where = !mine ? ownerOf(c.name) : undefined
                              const count = d.kind === 'services' ? c.services + c.products : c.products
                              return (
                                <button key={c.name} onClick={() => toggleCategory(d.id, gi, c.name)} aria-pressed={mine}
                                  title={where ? `Now under ${where.d.label} › ${where.g.label}; ticking moves it here` : undefined}
                                  className={`text-[11px] px-2.5 py-1.5 rounded-lg border font-semibold inline-flex items-center gap-1.5 ${mine ? 'border-sky-600 bg-sky-50 text-sky-800' : where ? 'border-gray-200 bg-white text-gray-400' : 'border-gray-300 bg-white text-gray-700'}`}>
                                  {c.name}<span className="font-normal opacity-70">{count}</span>{where && <span className="font-normal opacity-70">· {where.g.label}</span>}
                                </button>
                              )
                            })}
                          </div>
                        )}
                        {d.kind === 'products' && (
                          <div className="mt-2.5">
                            <p className="text-[10.5px] font-semibold text-gray-500 mb-1">Suggest add-ons from{g.suggest ? '' : ' (default)'}</p>
                            <div className="flex flex-wrap gap-1">
                              {allGroupLabels.filter(l => l !== g.label).map(l => {
                                const on = suggestionsFor(g).includes(l)
                                return (
                                  <button key={l} onClick={() => toggleSuggest(d.id, gi, g, l)} aria-pressed={on}
                                    className={`text-[10.5px] px-2 py-1 rounded-md border ${on ? 'border-sky-600 bg-sky-50 text-sky-800 font-semibold' : 'border-gray-200 bg-white text-gray-500'}`}>{l}</button>
                                )
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                    {d.kind === 'services' && (
                      <p className="text-[11px] text-gray-500 mb-3">
                        Services come from products whose kind is <b>Service</b> in these categories, e.g. “Network installation” or “Monthly IT support”. Each shows its price, or “Request a quote” when the price is 0.
                      </p>
                    )}
                    <button className="text-[11px] font-semibold text-red-600 inline-flex items-center gap-1.5" onClick={() => setRemoveTarget(d)}>
                      <Fa icon={faTrash} style={{ fontSize: 10 }} />Remove department
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <DeedCareSettings />

      {removeTarget && (
        <Confirm
          title={`Remove ${removeTarget.label}?`}
          message="Its groups and categories go back to unassigned. Products are not touched. Nothing changes on the store until you save the menu."
          confirmLabel="Remove"
          onConfirm={() => { setDepartments(ds => ds.filter(x => x.id !== removeTarget.id)); setRemoveTarget(null) }}
          onCancel={() => setRemoveTarget(null)}
        />
      )}
      {confirmSuggest && (
        <Confirm
          title="Start from the suggested departments?"
          message="This replaces the departments below with the standard set (Laptops, Desktops & monitors, Printers & scanners, CCTV & security, Networking, Software, Parts & accessories, UPS & power backups, IT services) with their groups, and places each category by its name. Nothing changes on the store until you save the menu."
          confirmLabel="Use suggestions"
          confirmColor="bg-emerald-600 hover:bg-emerald-700"
          onConfirm={() => { setDraft(suggestStoreMenu(categoryNames)); setConfirmSuggest(false) }}
          onCancel={() => setConfirmSuggest(false)}
        />
      )}
    </div>
  )
}
