// Pure, testable helpers behind the centralized dashboard and module landing
// behaviour. The dashboard renders in strict priority order (P1 alerts →
// P2 workload → P3 analytics → P4 shortcuts), and every section is gated by
// the matrix below. Data-level security is enforced server-side by the
// role/module/content-filtered store APIs (lib/auth/authorization.ts); these
// helpers independently keep dashboard section gating aligned with that policy.
// Sale-order lists are company-wide for sales reps; commission/rep pickers stay
// self-scoped.

import type { ModuleId, PublicUser, UserRole } from '@/lib/auth/types'
import { isRepairTechActor } from '@/lib/repair/assignable-technicians'
import { userCan } from '@/lib/auth/can'

interface DashboardSections {
  /** Revenue / receivables / payables KPIs and money-denominated analytics. */
  finance: boolean
  /** Lead card with the money received (today, this week, this month — no year) for a sales rep. */
  salesPaidCard: boolean
  /** Sales KPIs and pipeline content. */
  sales: boolean
  /** Full sales analytics (charts) in the P3 disclosure section. */
  salesAnalytics: boolean
  /** Stock health card + inventory KPIs. */
  inventory: boolean
  /** Inventory category overview (P3). Officers live in the module instead. */
  inventoryOverview: boolean
  /** Workshop / repair queue card. */
  workshop: boolean
  /** Purchasing follow-up KPIs. */
  purchasing: boolean
  /** Kilimall marketplace KPIs. */
  kilimall: boolean
  /** Organisation-wide HR/approvals oversight. */
  hrAdmin: boolean
  /** Leave decision queue, aligned with the dedicated server API roles. */
  leaveApprovals: boolean
  /** Monthly repair vs sales revenue split (P3). */
  repairRevenue: boolean
}

export function dashboardSectionsForRole(role: UserRole | string | null | undefined): DashboardSections {
  const r = String(role ?? '')
  const isDirector = r === 'director'
  const isAdmin = r === 'admin_officer'
  const isFinance = r === 'finance_officer'
  const isInventory = r === 'inventory_officer'
  const isKilimall = r === 'kilimall_officer'
  const isSalesRep = r === 'sales_rep'
  const isLead = r === 'technical_lead'
  const isTech = r === 'technician'

  const inventory = isDirector || isAdmin || isFinance || isInventory || isKilimall || isLead
  return {
    finance: isDirector || isFinance,
    sales: isDirector || isAdmin || isFinance || isSalesRep,
    salesAnalytics: isDirector || isAdmin || isFinance || isSalesRep,
    inventory,
    inventoryOverview: inventory && !isInventory && !isKilimall,
    workshop: isDirector || isLead || isTech,
    purchasing: isDirector || isAdmin || isFinance || isInventory,
    kilimall: isDirector || isFinance || isKilimall,
    hrAdmin: isDirector,
    leaveApprovals: userCan({ role: r }, 'approveLeave'),
    repairRevenue: isDirector || isFinance || isLead,
    salesPaidCard: isSalesRep,
  }
}

type DashboardUser = Pick<PublicUser, 'id' | 'role' | 'modules' | 'actsAsTechnician' | 'permissions'>

const DASHBOARD_SECTION_MODULES: Record<keyof DashboardSections, ModuleId> = {
  finance: 'accounting',
  sales: 'sales',
  salesAnalytics: 'sales',
  inventory: 'inventory',
  inventoryOverview: 'inventory',
  workshop: 'repair',
  purchasing: 'purchase',
  kilimall: 'kilimall',
  hrAdmin: 'hr',
  leaveApprovals: 'hr',
  repairRevenue: 'repair',
  salesPaidCard: 'sales',
}

export function hasExplicitModuleGrant(
  user: Pick<PublicUser, 'modules'> | null | undefined,
  module: ModuleId,
): boolean {
  return !!user?.modules?.includes(module)
}

const DASHBOARD_KPI_MODULES: Readonly<Record<string, ModuleId>> = {
  'active-users': 'dashboard',
  revenue: 'accounting',
  outstanding: 'accounting',
  payables: 'accounting',
  'cash-bank': 'accounting',
  'cash-hand': 'accounting',
  payroll: 'hr',
  approvals: 'hr',
  leave: 'hr',
  expenses: 'expenses',
  'my-expenses': 'expenses',
  settlements: 'kilimall',
  pending: 'kilimall',
  dispatched: 'kilimall',
  returns: 'kilimall',
  sales: 'sales',
  'open-orders': 'sales',
  quotes: 'sales',
  orders: 'sales',
  'my-quotes': 'sales',
  'my-orders': 'sales',
  'my-pipeline': 'sales',
  'my-invoiced': 'sales',
  customers: 'contacts',
  'my-customers': 'contacts',
  purchase: 'purchase',
  receipts: 'purchase',
  stock: 'inventory',
  'low-stock': 'inventory',
  skus: 'inventory',
  units: 'inventory',
  transfers: 'inventory',
  repairs: 'repair',
  'repair-revenue': 'repair',
  active: 'repair',
  unassigned: 'repair',
  parts: 'repair',
  qc: 'repair',
  'my-active': 'repair',
  'my-parts': 'repair',
  'my-qc': 'repair',
  'my-ready': 'repair',
  refurb: 'refurbishment',
  outsource: 'outsource',
}

export function canShowDashboardKpi(
  user: Pick<PublicUser, 'modules'> | null | undefined,
  key: string,
): boolean {
  const module = DASHBOARD_KPI_MODULES[key]
  return !module || hasExplicitModuleGrant(user, module)
}

/**
 * Dashboard visibility is the intersection of role authority and the user's
 * explicit module grants. This is intentionally stricter than navigation's
 * director shortcut: dashboard cards can summarize sensitive records.
 */
export function dashboardSectionsForUser(
  user: DashboardUser | null | undefined,
): DashboardSections {
  const roleSections = dashboardSectionsForRole(user?.role)
  // Acting as a technician brings the workshop section (their own jobs).
  if (user?.actsAsTechnician === true) roleSections.workshop = true
  // Leave decisions follow the person's permissions (HR is a custom role).
  roleSections.leaveApprovals = userCan(user, 'approveLeave')
  return Object.fromEntries(
    (Object.keys(roleSections) as (keyof DashboardSections)[]).map(section => [
      section,
      roleSections[section] && hasExplicitModuleGrant(user, DASHBOARD_SECTION_MODULES[section]),
    ]),
  ) as unknown as DashboardSections
}

export function visibleDashboardSalesOrders<T>(
  user: DashboardUser | null | undefined,
  orders: readonly T[],
): T[] {
  if (!dashboardSectionsForUser(user).sales) return []
  const list = Array.isArray(orders) ? orders : []
  return [...list]
}

export function visibleDashboardRepUsers<T extends { id: string }>(
  user: DashboardUser | null | undefined,
  reps: readonly T[],
): T[] {
  if (!dashboardSectionsForUser(user).salesAnalytics) return []
  if (user && !userCan(user, 'sales.view_all')) return reps.filter(rep => rep.id === user.id)
  return [...reps]
}

export function visibleDashboardRepairs<T extends { assignedTechnicianId?: string; createdByUserId?: string }>(
  user: DashboardUser | null | undefined,
  repairs: readonly T[],
): T[] {
  if (!dashboardSectionsForUser(user).workshop) return []
  const list = Array.isArray(repairs) ? repairs : []
  if (user && isRepairTechActor({ role: String(user.role ?? ''), actsAsTechnician: user.actsAsTechnician })) {
    return list.filter(repair => repair.assignedTechnicianId === user.id || repair.createdByUserId === user.id)
  }
  return [...list]
}

// ── Sales module landing ─────────────────────────────────────────────────────
// The module-level dashboard and Rep Performance moved to the central
// dashboard, After Sales lives in its own module (/aftersales), and CRM lives
// exclusively at /crm (the Sales component redirects the legacy ?tab=crm deep
// link itself). Anything unknown or legacy ('dashboard', 'reps', 'crm', …)
// resolves to the operational order list.

// ── Settings deep links ──────────────────────────────────────────────────────
// Settings selects sections with local state; these aliases let ?tab= deep
// links (e.g. the dashboard's Active Users card) land on the right section.
const SETTINGS_SECTIONS = [
  'general', 'document_layout', 'banks', 'access', 'email', 'crm', 'sales', 'inventory', 'purchase',
  'repair', 'accounting', 'hr_config', 'pos', 'notifications', 'security', 'partner_api', 'store_menu', 'data_cutover', 'audit',
] as const
type SettingsSection = typeof SETTINGS_SECTIONS[number]

const SETTINGS_ALIASES: Record<string, SettingsSection> = {
  users: 'access',
  account: 'general',
  company: 'general',
  documents: 'document_layout',
  document_layouts: 'document_layout',
  hr: 'hr_config',
  smtp: 'email',
  mail: 'email',
  notification: 'notifications',
  alerts: 'notifications',
  env: 'security',
  secrets: 'security',
  environment: 'security',
  store: 'store_menu',
  online_store: 'store_menu',
  shop: 'store_menu',
}

export function resolveSettingsSection(param: string | null | undefined): SettingsSection {
  if (!param) return 'general'
  if ((SETTINGS_SECTIONS as readonly string[]).includes(param)) return param as SettingsSection
  return SETTINGS_ALIASES[param] ?? 'general'
}
