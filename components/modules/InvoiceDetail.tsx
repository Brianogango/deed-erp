'use client'

import { bankChoiceLabel } from '@/lib/finance/bank-choice-label'
import JobTrail from '@/components/erp/JobTrail'
import { paidRiderBooksText } from '@/lib/delivery/rider-direct-pay'
import { DocumentWarranties } from '@/components/aftersales/DocumentWarranties'
import { ExchangeSwapCard } from '@/components/aftersales/ExchangeSwapCard'
import { exchangeRefOf, type ExchangeDocumentView } from '@/lib/after-sales/exchange-document'
import { CustomerPaidRiderModal } from '@/components/delivery/CustomerPaidRiderModal'
import type { DeliveryJob } from '@/lib/store'
import { addChequeToRegister, chequeDirectionForDoc, chequeLinkedType } from '@/lib/cheques/cheque-link'
import { useState, useEffect, useRef } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import {
  faPencil,
  faMoneyBillWave,
  faArrowUp,
  faArrowDown,
  faPlus,
  faTruck,
  faCalendarDay,
  faUser,
  faFileInvoice,
  faCheck,
  faChevronDown,
} from '@fortawesome/free-solid-svg-icons'
import { useFinanceStore, useDeliveryStore, fmtKes, fmtDate } from '@/lib/store'
import { canCancelOrResetInvoice, canApplyCustomerCredit } from '@/lib/finance-controls'
import { financePaymentPreview } from '@/lib/finance-payment-preview'
import { suggestedWithholding, WITHHOLDING_KINDS } from '@/lib/accounting/withholding'
import { WithholdingFields, NO_WITHHOLDING, type WithholdingEntry } from '@/components/finance/WithholdingFields'
import { invoiceDocState, invoicePaymentStatus, isInvoiceOverdue, invoiceDueRelativeLabel, invoiceDueDateNeedsAlert, displayDocRef, creditNoteStatusLabel, INVOICE_DOC_STATE_LABELS, PAYMENT_STATUS_LABELS } from '@/lib/odoo-sales-flow'
import { Modal, Field, Input, Select, Confirm, ModuleSkeleton, useMounted } from '@/components/ui'
import { Breadcrumbs, PrimaryActionButton, RecordHeader, RecordPager, SecondaryActionMenu, StatusBadge } from '@/components/erp'
import Chatter from '@/components/erp/Chatter'
import DocumentCheques from '@/components/finance/DocumentCheques'
import { Fa } from '@/components/icons'
import { OutboundReleasePanel, OrcStatusBadge } from './OutboundReleasePanel'
import { downloadInvoicePdf, invoicePdfBase64 } from './invoice-pdf'
import { findRepairForInvoice, repairDeviceHeading } from '@/lib/repair-invoice-device-section'
import PaymentDetailsPicker from '@/components/payment/PaymentDetailsPicker'
import { paymentDetailRows } from '@/lib/contacts/payment-details'
import { accountChoiceRequired, paymentBank, reconciledStatementLine } from '@/lib/finance/payment-bank'
import DocumentEmailSendHistory from '@/components/email/DocumentEmailSendHistory'
import { ScheduleInvoiceDeliveryModal } from './ScheduleInvoiceDeliveryModal'
import { InvoiceCreditNoteModal } from '@/components/finance/InvoiceCreditNoteModal'
import { canScheduleInvoiceDelivery, findInvoiceDeliveryJob } from '@/lib/invoice-delivery-job'
import { financeInvoiceListPath, financeInvoicePath, parseFinanceListPage } from '@/lib/finance-invoice'
import { isVendorCreditNote, vendorCreditSummary } from '@/lib/finance/vendor-credit-note'
import type { HistoryEvent } from '@/lib/finance/invoice-history'
import {
  alignPaymentDetailsToTax,
  documentHasVat,
  normalizeDocumentPaymentDetails,
  paymentDetailsEqual,
} from '@/lib/document-payment-details'
import { fetchMpesaStatus, sendMpesaStk, waitForMpesaStk } from '@/lib/mpesa/client'
import { normalizeMpesaPhone } from '@/lib/mpesa/phone'
import { moneyInputValue } from '@/lib/intl-cache'
import { userCan } from '@/lib/auth/can'


const fmtHistoryTime = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Nairobi' })
}

export default function InvoiceDetail() {
  const mounted = useMounted()
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const searchParams = useSearchParams()
  const listPage = parseFinanceListPage(searchParams.get('listPage') ?? searchParams.get('page'))
  const listSearch = searchParams.get('listQ') ?? ''
  const listFilter = searchParams.get('listFilter') ?? 'all'
  const listScroll = Math.max(0, Math.floor(Number(searchParams.get('listScroll')) || 0))
  const goToDocumentList = (type?: string | null) => {
    const params = typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : searchParams
    const livePage = parseFinanceListPage(params.get('listPage') ?? params.get('page'))
    const path = financeInvoiceListPath(type, {
      page: livePage,
      search: params.get('listQ') ?? '',
      filter: params.get('listFilter') ?? 'all',
      scroll: Math.max(0, Math.floor(Number(params.get('listScroll')) || 0)),
    })
    router.push(path)
  }
  const {
    invoices,
    contacts,
    saleOrders,
    bankAccounts,
    bankStatementLines,
    companySettings,
    outboundReleases,
    initRelease,
    serials,
    registerPayment,
    reverseInvoicePayment,
    setInvoicePaymentBlocked,
    resetInvoiceToDraft,
    restoreCancelledInvoice,
    cancelInvoice,
    applyCustomerCreditToInvoice,
    getCustomerCreditBalance,
    customerCredits,
    deleteInvoice,
    postInvoice,
    updateInvoice,
    moveInvoiceLine,
    addInvoiceSection,
    showToast,
    users,
    currentUserId,
    getDocumentPaymentDetails,
    setDocumentPaymentDetails,
    scheduleInvoiceDelivery,
    repairs,
  } = useFinanceStore()

  const { deliveryJobs, riders, recordCustomerPaidRider } = useDeliveryStore()

  const currentUser = users.find(u => u.id === currentUserId)
  const canManageFinance = userCan(currentUser, 'postFinancial')
  const canManageFullFinance = userCan(currentUser, 'accounting.manage')
  const canCancelOrReset = canCancelOrResetInvoice(currentUser?.role)
  const canApplyCredit = canApplyCustomerCredit(currentUser?.role)
  const invoice = invoices.find(i => i.id === id)

  // The device a repair invoice was for, shown above its lines as on the PDF.
  // Found from the repairs this page has, else asked of the server: the
  // Finance pages do not load the repair list.
  const localDeviceHeading = (() => {
    if (!invoice || invoice.type !== 'customer_invoice') return ''
    const so = saleOrders.find(o => o.id === invoice.saleOrderId)
    const repair = findRepairForInvoice(invoice, repairs, so?.repairId)
    return repair ? repairDeviceHeading(repair) : ''
  })()
  const [serverDeviceHeading, setServerDeviceHeading] = useState('')
  const invoiceIsCustomer = invoice?.type === 'customer_invoice'
  useEffect(() => {
    setServerDeviceHeading('')
    if (!id || !invoiceIsCustomer || localDeviceHeading) return
    const controller = new AbortController()
    fetch(`/api/invoices/${encodeURIComponent(id)}/repair-device`, { signal: controller.signal, cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then((body: { heading?: string | null } | null) => { if (body?.heading) setServerDeviceHeading(body.heading) })
      .catch(() => {})
    return () => controller.abort()
  }, [id, invoiceIsCustomer, localDeviceHeading])
  const deviceHeading = localDeviceHeading || serverDeviceHeading

  // An invoice for an exchange's balance: the machines handed back and given.
  const exchangeRef = invoice && invoiceIsCustomer ? exchangeRefOf(invoice) : null
  const [exchangeView, setExchangeView] = useState<(ExchangeDocumentView & { replacesLines: boolean }) | null>(null)
  useEffect(() => {
    setExchangeView(null)
    if (!id || !exchangeRef) return
    const controller = new AbortController()
    fetch(`/api/invoices/${encodeURIComponent(id)}/exchange`, { signal: controller.signal, cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then((body: { exchange?: (ExchangeDocumentView & { replacesLines: boolean }) | null } | null) => { if (body?.exchange) setExchangeView(body.exchange) })
      .catch(() => {})
    return () => controller.abort()
  }, [id, exchangeRef])
  // The ± rows stand in for the single balance line, except while a draft is being edited.
  const showExchangeRows = !!exchangeView?.replacesLines && !(invoice?.status === 'draft' && canManageFinance)
  // Lines that already carry headings (a combined repair invoice, or ones
  // Finance added) keep their own; the device heading is not added on top.
  const showDeviceHeading = !!deviceHeading && !(invoice?.lines ?? []).some(l => l.lineType === 'section')

  const [showPayModal, setShowPayModal] = useState(false)
  const [changingBankId, setChangingBankId] = useState<string | null>(null)
  const [newBankId, setNewBankId] = useState('')
  const [bankChangeReason, setBankChangeReason] = useState('')
  const [bankChangeBusy, setBankChangeBusy] = useState(false)
  const [showCreditNote, setShowCreditNote] = useState(false)
  const [reversingPaymentId, setReversingPaymentId] = useState<string | null>(null)
  const [reversalReason, setReversalReason] = useState('')
  const [reversalBusy, setReversalBusy] = useState(false)
  // Payments the server holds for this invoice. One recorded by M-Pesa, the
  // Payments screen or another route may be missing from invoice.payments;
  // it is listed (and can be reversed) all the same.
  const [serverPayments, setServerPayments] = useState<Array<{ id: string; amount: string | number; paymentMethod: string; reference: string | null; paidAt: string }>>([])
  const [payAmount, setPayAmount] = useState('')
  /** More than is due: keep the extra as credit (default) or record only the balance (the extra was handed back). */
  const [keepExcess, setKeepExcess] = useState(true)
  const [payMethod, setPayMethod] = useState('')
  // Paying by cheque: the cheque details, so it goes into the cheque register too.
  const [chequeNumber, setChequeNumber] = useState('')
  const [chequeBank, setChequeBank] = useState('')
  const [chequeDate, setChequeDate] = useState('')
  const [payBankAccountId, setPayBankAccountId] = useState('')
  const [payReference, setPayReference] = useState('')
  // Tax the customer withheld and paid to KRA (they hand over a certificate).
  const [wht, setWht] = useState<WithholdingEntry>(NO_WITHHOLDING)
  const [payDate, setPayDate] = useState('')
  const [payPhone, setPayPhone] = useState('')
  const [darajaReady, setDarajaReady] = useState(false)
  const [stkBusy, setStkBusy] = useState(false)
  const [stkStatus, setStkStatus] = useState('')
  const [showDelete, setShowDelete] = useState(false)
  const [showCancel, setShowCancel] = useState(false)
  const [showResetDraft, setShowResetDraft] = useState(false)
  const [showRestore, setShowRestore] = useState(false)
  const [showOrc, setShowOrc] = useState(false)
  const [showDeliveryModal, setShowDeliveryModal] = useState(false)
  const [sendingInvoice, setSendingInvoice] = useState(false)
  const [showSendModal, setShowSendModal] = useState(false)
  const [sendTo, setSendTo] = useState('')
  const [sendCc, setSendCc] = useState('')
  const [sendMessage, setSendMessage] = useState('')
  const [emailHistoryKey, setEmailHistoryKey] = useState(0)
  const [hydratingLines, setHydratingLines] = useState(false)
  const [lookupReady, setLookupReady] = useState(false)
  const [detailTab, setDetailTab] = useState<'payments' | 'notes' | 'activity' | 'instructions'>('payments')
  // The audit trail (who did what, when) from the server.
  const historyKey = invoice ? `${invoice.id}:${invoice.status}:${invoice.total}:${invoice.amountPaid}:${(invoice.voidedPayments || []).length}:${emailHistoryKey}` : ''
  const [auditTrail, setAuditTrail] = useState<HistoryEvent[] | null>(null)
  useEffect(() => {
    if (!historyKey || detailTab !== 'activity') return
    const invoiceId = historyKey.split(':')[0]
    let cancelled = false
    fetch(`/api/invoices/${invoiceId}/history`, { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then(body => { if (!cancelled) setAuditTrail(Array.isArray(body?.events) ? body.events : []) })
      .catch(() => { if (!cancelled) setAuditTrail([]) })
    return () => { cancelled = true }
  }, [historyKey, detailTab])
  const hydrateAttempted = useRef<string | null>(null)

  // Wait briefly for store hydration before declaring the invoice missing —
  // a hard refresh can render before deed_invoices is loaded.
  useEffect(() => {
    if (invoice) {
      setLookupReady(true)
      return
    }
    setLookupReady(false)
    const t = window.setTimeout(() => setLookupReady(true), 2000)
    return () => window.clearTimeout(t)
  }, [invoice, id])

  // Heal empty-line drafts from Prisma (e.g. SO→invoice shell overwrite).
  useEffect(() => {
    if (!invoice?.id) return
    if ((invoice.lines || []).length > 0) {
      hydrateAttempted.current = null
      return
    }
    if (hydrateAttempted.current === invoice.id) return
    hydrateAttempted.current = invoice.id
    let cancelled = false
    setHydratingLines(true)
    ;(async () => {
      try {
        const res = await fetch(`/api/invoices/${invoice.id}`)
        if (!res.ok || cancelled) return
        const data = await res.json() as {
          items?: Array<{
            id?: string; description?: string | null; qty?: number; unitPrice?: number
            taxRate?: number; discountPct?: number; lineSubtotal?: number; productId?: string | null
          }>
          subtotal?: number; taxAmount?: number; totalAmount?: number
        }
        const items = Array.isArray(data.items) ? data.items : []
        if (cancelled || items.length === 0) return
        updateInvoice(invoice.id, {
          lines: items.map((item, idx) => {
            const discountPct = Math.min(100, Math.max(0, Number(item.discountPct) || 0))
            const qty = Number(item.qty) || 0
            const unitPrice = Number(item.unitPrice) || 0
            const isSection = !item.productId && qty === 0 && unitPrice === 0
            if (isSection) {
              return {
                id: item.id ?? `line-${idx}`,
                lineType: 'section' as const,
                description: item.description ?? '',
                qty: 0,
                unitPrice: 0,
                taxRate: 0,
                subtotal: 0,
              }
            }
            return {
              id: item.id ?? `line-${idx}`,
              lineType: 'item' as const,
              description: item.description ?? '',
              qty,
              unitPrice,
              taxRate: Number(item.taxRate) || 0,
              ...(discountPct > 0 ? { discountPct } : {}),
              subtotal: Number(item.lineSubtotal) || Math.round(qty * unitPrice * (1 - discountPct / 100)),
              ...(item.productId ? { productId: item.productId } : {}),
            }
          }),
          ...(Number(data.subtotal) ? { subtotal: Number(data.subtotal) } : {}),
          ...(data.taxAmount != null ? { taxTotal: Number(data.taxAmount) || 0 } : {}),
          ...(Number(data.totalAmount) ? { total: Number(data.totalAmount) } : {}),
        })
      } catch {
        // best-effort heal
      } finally {
        if (!cancelled) setHydratingLines(false)
      }
    })()
    return () => { cancelled = true }
  }, [invoice?.id, invoice?.lines?.length, updateInvoice])


  // Keep payment bank aligned: VAT → NCBA; non-VAT → ABSA / I&M
  useEffect(() => {
    if (!invoice || invoice.type !== 'customer_invoice') return
    const current = normalizeDocumentPaymentDetails(getDocumentPaymentDetails(invoice.id))
    const next = alignPaymentDetailsToTax(current, documentHasVat(invoice), bankAccounts)
    if (!paymentDetailsEqual(current, next)) {
      setDocumentPaymentDetails(invoice.id, next)
    }
  }, [
    invoice?.id,
    invoice?.type,
    invoice?.taxTotal,
    invoice?.lines,
    bankAccounts,
    getDocumentPaymentDetails,
    setDocumentPaymentDetails,
  ])

  useEffect(() => {
    void fetchMpesaStatus()
      .then(s => setDarajaReady(s.configured))
      .catch(() => setDarajaReady(false))
  }, [])

  useEffect(() => {
    if (!showPayModal) return
    const contact = contacts.find(c => c.id === invoice?.partnerId)
    const phone = contact?.mobile || contact?.phone || ''
    if (phone) setPayPhone(phone)
  }, [showPayModal, contacts, invoice?.partnerId])

  const [paidRiderJob, setPaidRiderJob] = useState<DeliveryJob | null>(null)
  // Credit with a bill's supplier from paying earlier bills by more than they owed.
  const [supplierCredit, setSupplierCredit] = useState(0)
  const supplierCreditBillId = invoice && invoice.type === 'vendor_bill' && invoiceDocState(invoice.status) === 'posted'
    && Number(invoice.total) > Number(invoice.amountPaid ?? 0) ? invoice.id : null
  useEffect(() => {
    if (!supplierCreditBillId) { setSupplierCredit(0); return }
    let alive = true
    fetch(`/api/invoices/${supplierCreditBillId}/apply-advance`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive) setSupplierCredit(Number(d?.supplierCredit) || 0) })
      .catch(() => {})
    return () => { alive = false }
  }, [supplierCreditBillId])
  if (!mounted) return <ModuleSkeleton />

  if (!invoice && !lookupReady) return <ModuleSkeleton />

  if (!invoice) {
    return (
      <div className="mod-page">
        <RecordHeader
          title="Invoice not found"
          onBack={() => goToDocumentList('customer_invoice')}
          backLabel="Back to invoices"
        />
        <div className="mod-body p-12 text-center text-[var(--text-3)] text-sm">Invoice not found.</div>
      </div>
    )
  }

  const docLabel = invoice.type === 'customer_invoice' ? 'Invoice' : 'Bill'
  const documentListPath = financeInvoiceListPath(invoice.type, {
    page: listPage,
    search: listSearch,
    filter: listFilter,
    scroll: listScroll,
  })
  // A cancelled invoice is owed nothing: anything paid on it became the
  // customer's store credit. It used to show the unpaid part as "Balance due".
  const isCancelledDoc = String(invoice.status) === 'cancelled'
  const balance = isCancelledDoc ? 0 : Math.max(0, invoice.total - invoice.amountPaid)
  const pct = invoice.total > 0 ? Math.min(100, (invoice.amountPaid / invoice.total) * 100) : 0
  /** Some of it is paid, but not all: the only state where a breakdown says anything. */
  const partPaid = invoice.amountPaid > 0 && balance > 0
  // Odoo semantics: document state + separately computed payment status.
  const docState = invoiceDocState(invoice.status)
  const payState = invoicePaymentStatus(invoice)
  // A supplier credit note (negative total) is applied to bills, never paid.
  const isCreditNote = isVendorCreditNote(invoice)
  const credit = isCreditNote ? vendorCreditSummary(invoice, invoices) : null
  const payStateLabel = isCreditNote ? creditNoteStatusLabel(payState) : PAYMENT_STATUS_LABELS[payState]
  const overdue = !isCreditNote && isInvoiceOverdue(invoice)
  const badgeStatus = payState === 'paid' ? 'active' : payState === 'blocked' || docState === 'cancelled' ? 'cancelled' : payState === 'partially_paid' || payState === 'in_payment' ? 'warning' : 'pending'
  const existingOrc = outboundReleases?.find(r => r.invoiceId === invoice.id && r.status !== 'voided')
  const serialLines = (invoice.lines || []).filter(l => l.productId)
  const activeBanks = bankAccounts.filter(a => a.active)
  const partnerEmail = contacts.find(c => c.id === invoice.partnerId)?.email
  const partnerContact = contacts.find(c => c.id === invoice.partnerId)
  const availableCredit = invoice.type === 'customer_invoice' ? getCustomerCreditBalance(invoice.partnerId) : 0
  const linkedDeliveryJob = findInvoiceDeliveryJob(deliveryJobs, invoice)
  const showScheduleDelivery = canScheduleInvoiceDelivery(invoice, linkedDeliveryJob)
  const companyPickup = [companySettings.name, companySettings.address, companySettings.city].filter(Boolean).join(', ')
  // Finance does not load the sale-order list: the invoice carries its sale
  // order's id and number (saleOrderRef, from the server).
  const linkedSaleOrder: { id: string; ref?: string } | undefined = saleOrders.find((order: any) => (
    order.id === (invoice as any).saleOrderId
    || order.id === (invoice as any).salesOrderId
    || order.ref === (invoice as any).saleOrderRef
    || order.ref === (invoice as any).salesOrderRef
    || order.ref === (invoice as any).sourceRef
  )) ?? ((invoice as any).saleOrderId ? { id: String((invoice as any).saleOrderId), ref: (invoice as any).saleOrderRef } : undefined)
  const invoicePaidKey = invoice ? `${invoice.id}:${invoice.amountPaid}:${(invoice.voidedPayments || []).length}` : ''
  useEffect(() => {
    if (!invoicePaidKey || !canManageFullFinance) return
    const invoiceId = invoicePaidKey.split(':')[0]
    let cancelled = false
    fetch(`/api/invoices/${invoiceId}/payments`, { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : []))
      .then(rows => { if (!cancelled && Array.isArray(rows)) setServerPayments(rows) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [invoicePaidKey, canManageFullFinance])

  const shownPayments = invoice ? [
    ...(invoice.payments || []),
    ...serverPayments
      .filter(sp => !(invoice.payments || []).some(p => p.id === sp.id) && !(invoice.voidedPayments || []).some(p => p.id === sp.id))
      .map(sp => ({
        id: sp.id,
        amount: Number(sp.amount) || 0,
        method: String(sp.paymentMethod || 'payment'),
        date: String(sp.paidAt),
        reference: sp.reference || undefined,
        recordedBy: 'Recorded on server',
      })),
  ] : []

  const focusDetailTab = (nextTab: 'payments' | 'notes' | 'activity' | 'instructions') => {
    setDetailTab(nextTab)
    window.requestAnimationFrame(() => {
      document.getElementById('invoice-supporting-details')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }
  // Only what this document actually has. Six tiles reading Payments 0,
  // Delivery 0, Credit Notes 0 told the reader nothing and took a full band of
  // the page; the customer is named in the header already.
  const invoiceSmartButtons = ([
    {
      key: 'payments',
      label: 'Payments',
      value: String((invoice.payments || []).length),
      onClick: () => focusDetailTab('payments'),
      hint: (invoice.payments || []).length > 0 ? 'View receipt and payment allocations' : 'No payments recorded yet',
    },
    {
      key: 'sales-order',
      label: 'Sales Order',
      value: linkedSaleOrder ? '1' : '0',
      onClick: linkedSaleOrder ? () => router.push(`/sales?id=${encodeURIComponent(linkedSaleOrder.id)}`) : undefined,
      disabled: !linkedSaleOrder,
      hint: linkedSaleOrder ? `Open ${linkedSaleOrder.ref || 'linked sales order'}` : 'No sales order is linked to this document',
    },
    {
      key: 'delivery',
      label: 'Delivery',
      value: linkedDeliveryJob ? '1' : '0',
      onClick: linkedDeliveryJob ? () => router.push('/delivery') : undefined,
      disabled: !linkedDeliveryJob,
      hint: linkedDeliveryJob ? 'Open Delivery to review the linked job' : 'No delivery is linked to this document',
    },
    {
      key: 'credit-notes',
      label: 'Credit Notes',
      value: '0',
      disabled: true,
      hint: 'No credit notes are linked to this document',
    },
    {
      key: 'activities',
      label: 'History',
      value: 'View',
      onClick: () => focusDetailTab('activity'),
      hint: 'View document history and internal activity',
    },
  ] as Array<{ key: string; label: string; value: string; onClick?: () => void; disabled?: boolean; hint: string }>)
    .filter(item => item.value !== '0')

  const documentHistory = [
    {
      id: 'created',
      date: invoice.date,
      title: `${docLabel} created`,
      detail: `${invoice.partnerName} · ${fmtKes(invoice.total)}`,
    },
    ...(docState !== 'draft'
      ? [{
          id: 'confirmed',
          date: invoice.date,
          title: `${docLabel} confirmed`,
          detail: 'Accounting entry posted',
        }]
      : []),
    ...(invoice.payments || []).map(payment => ({
      id: payment.id,
      date: payment.date,
      title: invoice.type === 'customer_invoice' ? 'Customer receipt recorded' : 'Vendor payment recorded',
      detail: `${fmtKes(payment.amount)} · ${payment.method.replace('_', ' ')}${payment.reference ? ` · ${payment.reference}` : ''}`,
    })),
    ...(docState === 'cancelled'
      ? [{
          id: 'cancelled',
          date: invoice.date,
          title: `${docLabel} cancelled`,
          detail: 'No further payments can be recorded',
        }]
      : []),
  ].sort((a, b) => String(b.date).localeCompare(String(a.date)))

  const handlePayment = async () => {
    if (balance <= 0) { showToast(`${docLabel} is already fully settled`, 'info'); return }
    const missing: string[] = []
    if (!payDate) missing.push(invoice.type === 'customer_invoice' ? 'Receipt date' : 'Payment date')
    const receiving = Number(payAmount) > 0
    if (!receiving && withheld <= 0) missing.push('Amount (greater than 0)')
    if (receiving && !payMethod) missing.push(invoice.type === 'customer_invoice' ? 'Receipt method' : 'Payment method')
    if (withheld > 0 && !wht.certificate.trim()) missing.push('Withholding certificate number')
    const byCheque = payMethod === 'cheque' && !!chequeDirectionForDoc(invoice.type)
    if (byCheque && !chequeNumber.trim()) missing.push('Cheque number')
    if (missing.length) { showToast(`Required: ${missing.join(', ')}`, 'error'); return }
    if (payMethod === 'bank_transfer' && !payBankAccountId) { showToast('Select a bank account for bank transfer payments', 'error'); return }
    // Two M-Pesa (or cash) accounts: say which, or reconciliation cannot tell.
    if (!payBankAccountId && accountChoiceRequired(payMethod, activeBanks)) {
      showToast(`You have more than one ${payMethod === 'mpesa' ? 'M-Pesa' : 'cash'} account — pick the one the money went through`, 'error'); return
    }
    const applied = financePaymentPreview(payAmount, balance).applied
    const reference = payReference.trim() || (byCheque ? `Cheque ${chequeNumber.trim()}` : payReference)
    // A post-dated cheque pays on its own date (lib/cheques/cheque-schedule.server.ts):
    // it goes into the register now and the document is reduced on that day.
    const nairobiToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date())
    if (receiving && byCheque && chequeDate && chequeDate > nairobiToday) {
      if (!payBankAccountId) { showToast('Pick the bank account the cheque goes through', 'error'); return }
      const direction = chequeDirectionForDoc(invoice.type)!
      const ourBank = activeBanks.find(b => b.id === payBankAccountId)
      try {
        const res = await fetch('/api/cheques', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            direction,
            chequeNumber: chequeNumber.trim(),
            bankName: direction === 'given' ? (ourBank?.bankName || ourBank?.name || chequeBank.trim()) : chequeBank.trim(),
            partyName: invoice.partnerName,
            amount: applied,
            chequeDate,
            receivedDate: payDate || nairobiToday,
            linkedType: chequeLinkedType(invoice.type),
            linkedRef: invoice.ref,
            scheduleInvoiceId: invoice.id,
            bankAccountId: payBankAccountId,
          }),
        })
        const d = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(d.error || 'Could not add the cheque')
        showToast(`Cheque ${chequeNumber.trim()} added — it pays ${displayDocRef(invoice.ref)} on ${chequeDate}`, 'success')
        setShowPayModal(false)
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not add the cheque', 'error')
      }
      return
    }
    const excess = financePaymentPreview(payAmount, balance).isOverpayment && keepExcess
    const paid = receiving
      ? await registerPayment(invoice.id, excess ? Number(payAmount) : applied, payMethod, payBankAccountId || undefined, reference, payDate, excess ? { excess: 'credit' } : undefined)
      : true
    if (paid && withheld > 0 && wht.kind) {
      const recorded = await registerPayment(invoice.id, withheld, wht.kind, undefined, wht.certificate.trim(), payDate)
      if (!recorded && receiving) showToast(`The receipt was recorded, but not the ${WITHHOLDING_KINDS[wht.kind].label.toLowerCase()} — record it again with amount received 0`, 'error')
      if (!recorded && !receiving) return
    }
    if (paid && receiving && byCheque) {
      // The same cheque goes into the cheque register, linked to this document,
      // so nobody types it in a second time.
      const direction = chequeDirectionForDoc(invoice.type)!
      const ourBank = activeBanks.find(b => b.id === payBankAccountId)
      const result = await addChequeToRegister({
        direction,
        chequeNumber: chequeNumber.trim(),
        bankName: direction === 'given' ? (ourBank?.bankName || ourBank?.name || chequeBank.trim()) : chequeBank.trim(),
        partyName: invoice.partnerName,
        // The register holds the amount written on the cheque.
        amount: excess ? Number(payAmount) : applied,
        chequeDate: chequeDate || payDate,
        receivedDate: payDate,
        linkedType: chequeLinkedType(invoice.type),
        linkedRef: invoice.ref,
      })
      if (result.ok) showToast(`Cheque ${chequeNumber.trim()} added to the cheque register`, 'success')
      else if (result.duplicate) showToast(`Cheque ${chequeNumber.trim()} was already in the cheque register`, 'info')
      else showToast(`Payment recorded, but the cheque was not added to the register: ${result.error}`, 'error')
    }
    if (!paid) return
    setShowPayModal(false)
    focusDetailTab('payments')
    setPayAmount('')
    setPayReference('')
    setPayDate('')
    setPayMethod('')
    setChequeNumber('')
    setChequeBank('')
    setChequeDate('')
    setStkStatus('')
    setWht(NO_WITHHOLDING)
  }

  const handleSendStk = async () => {
    if (!invoice || invoice.type !== 'customer_invoice') return
    const amount = Number(payAmount)
    if (!amount || amount <= 0) { showToast('Enter the amount to collect', 'error'); return }
    if (!payDate) { showToast('Required: Receipt date', 'error'); return }
    const phone = normalizeMpesaPhone(payPhone)
    if (!phone) { showToast('Enter a valid M-Pesa number (07XX …)', 'error'); return }
    setStkBusy(true)
    setStkStatus('Sending M-Pesa prompt…')
    try {
      const pushed = await sendMpesaStk({
        phone,
        amount: Math.min(amount, balance),
        accountReference: displayDocRef(invoice.ref),
        transactionDesc: 'Invoice',
        source: 'invoice',
        invoiceId: invoice.id,
      })
      setStkStatus(pushed.customerMessage || 'Ask the customer to enter their PIN')
      const settled = await waitForMpesaStk(pushed.checkoutRequestId)
      if (settled.status !== 'success') {
        showToast(settled.resultDesc || 'M-Pesa prompt was not completed', 'error')
        setStkStatus(settled.resultDesc || 'Not completed')
        return
      }
      const receipt = settled.mpesaReceipt || settled.checkoutRequestId
      setPayReference(receipt)
      registerPayment(invoice.id, amount > balance && keepExcess ? amount : Math.min(amount, balance), 'mpesa', payBankAccountId || undefined, receipt, payDate, amount > balance && keepExcess ? { excess: 'credit' } : undefined)
      setShowPayModal(false)
      setPayAmount('')
      setPayReference('')
      setPayDate('')
      setPayMethod('')
      setStkStatus('')
      showToast(`M-Pesa ${receipt} recorded`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'M-Pesa prompt failed', 'error')
      setStkStatus('')
    } finally {
      setStkBusy(false)
    }
  }

  const handlePrepareRelease = () => {
    if (existingOrc) { setShowOrc(true); return }
    const invSerials = (invoice.lines || [])
      .filter(l => l.productId)
      .flatMap(l => {
        const srl = serials?.filter(s => s.productId === l.productId && (s.status === 'assigned' || s.status === 'available')) || []
        return srl.slice(0, l.qty).map(s => ({ serialNumberId: s.id, expectedSerial: s.serial || s.barcode || s.id }))
      })
    initRelease({
      invoiceId: invoice.id,
      clientId: invoice.partnerId || '',
      clientName: invoice.partnerName,
      sourceRef: invoice.ref,
      sourceType: 'invoice',
      serials: invSerials.length ? invSerials : [{ serialNumberId: invoice.id, expectedSerial: `INV-${invoice.ref}` }],
    })
    setShowOrc(true)
  }

  const openSendInvoiceModal = () => {
    setSendTo(partnerEmail || '')
    setSendCc('')
    setSendMessage(`Please find ${docLabel.toLowerCase()} ${invoice.ref} attached.`)
    setShowSendModal(true)
  }

  const handleSendInvoice = async () => {
    if (sendingInvoice) return
    if (!sendTo.trim()) {
      showToast('Enter the recipient email address before sending.', 'error')
      return
    }
    setSendingInvoice(true)
    try {
      // Attach the same Odoo-style PDF the download button produces.
      let attachment: { pdfBase64: string; pdfFilename: string } | undefined
      try {
        attachment = await invoicePdfBase64(
          invoice,
          saleOrders,
          contacts,
          companySettings,
          bankAccounts,
          getDocumentPaymentDetails(invoice.id),
          repairs,
        )
      } catch { /* the email still sends without the attachment */ }
      const res = await fetch(`/api/invoices/${invoice.id}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: sendTo.trim(),
          cc: sendCc.trim() || undefined,
          message: sendMessage.trim() || undefined,
          ...(attachment ?? {}),
        }),
      })
      const body = await res.json().catch(() => ({}))
      setEmailHistoryKey(k => k + 1)
      if (!res.ok || body?.success === false) throw new Error(body?.error || 'Email could not be sent')
      const ccNote = Array.isArray(body?.cc) && body.cc.length ? ` (Cc ${body.cc.join(', ')})` : ''
      showToast(`${docLabel} emailed to ${body.to || sendTo}${ccNote}`, 'success')
      setShowSendModal(false)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Email could not be sent', 'error')
    } finally {
      setSendingInvoice(false)
    }
  }

  const handleDownloadInvoice = async () => {
    // Downloads are real PDFs (Odoo-style layout), never HTML files.
    try {
      await downloadInvoicePdf(
        invoice,
        saleOrders,
        contacts,
        companySettings,
        bankAccounts,
        getDocumentPaymentDetails(invoice.id),
        repairs,
      )
    } catch {
      showToast('PDF generation failed', 'error')
    }
  }

  const paymentPreview = financePaymentPreview(payAmount, balance)
  const paying = paymentPreview.applied
  const withheld = wht.kind ? Math.max(0, Math.min(Number(wht.amount) || 0, balance - paying)) : 0
  const willFullyPay = paymentPreview.fullySettles || (withheld > 0 && paying + withheld >= balance - 0.009)
  const overpay = paymentPreview.isOverpayment
  const invoiceIsVat = documentHasVat(invoice)
  const titleRef = invoice.ref.startsWith('DRAFT/') ? displayDocRef(invoice.ref) : invoice.ref
  const partnerCountry = partnerContact?.country || 'Kenya'
  const dueDaysLabel = invoiceDueRelativeLabel(invoice)
  const dueDateAlert = invoiceDueDateNeedsAlert(invoice)
  const journeyNotice = !canManageFinance
    ? {
        title: 'View-only access.',
        message: `You can review this ${docLabel.toLowerCase()} and its history, but only Finance, Administration or a Director can confirm, edit or record payments.`,
      }
    : docState === 'cancelled'
      ? {
          title: `${docLabel} cancelled.`,
          message: 'No further payments can be recorded. Use History to review what happened.',
        }
      : payState === 'blocked'
        ? {
            title: 'Payment is blocked.',
            message: 'Release the payment block from More actions before recording a payment.',
          }
        : docState === 'posted' && payState === 'paid'
          ? {
              title: `${docLabel} fully settled.`,
              message: 'Open Payments to review the recorded allocation or History to review the document journey.',
            }
          : null

  // The credit note this document raised when it was cancelled, if any — named
  // in the restore confirmation so nobody is surprised by it being voided.
  const creditFromThisInvoice = (customerCredits ?? []).find(
    // A credit from overpaying this invoice is the customer's money, not a credit note on it.
    (c: { sourceInvoiceId?: string; status?: string; sourceType?: string }) => c.sourceInvoiceId === invoice.id && c.status !== 'void' && c.sourceType !== 'overpayment',
  )

  // A bill on an order paid before delivery: use the advance on it
  // (normally done when the bill is confirmed; this catches a later advance).
  // With supplier credit: also what we overpaid this supplier on earlier bills.
  const applyAdvance = async (includeSupplierCredit = false) => {
    try {
      const r = await fetch(`/api/invoices/${invoice.id}/apply-advance`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ includeSupplierCredit }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || d.message || 'Could not apply the advance')
      showToast(Number(d.applied) > 0
        ? `${fmtKes(Number(d.applied))} paid from ${includeSupplierCredit ? 'the supplier credit' : 'the advance'}`
        : includeSupplierCredit ? 'No supplier credit left to use' : 'No advance left on this order to use', Number(d.applied) > 0 ? 'success' : 'info')
      if (includeSupplierCredit) setSupplierCredit(c => Math.max(0, c - Number(d.applied || 0)))
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not apply the advance', 'error')
    }
  }
  const billOwes = invoice.type === 'vendor_bill' && invoiceDocState(invoice.status) === 'posted' && Number(invoice.total) > Number(invoice.amountPaid ?? 0)
  const moreActions = [
    {
      id: 'apply-supplier-credit',
      label: `Apply supplier credit (${fmtKes(Math.min(supplierCredit, Math.max(0, Number(invoice.total) - Number(invoice.amountPaid ?? 0))))})`,
      onClick: () => { void applyAdvance(true) },
      hidden: !canManageFinance || !billOwes || supplierCredit <= 0,
    },
    {
      id: 'apply-advance',
      label: 'Apply advance payment',
      onClick: () => { void applyAdvance() },
      hidden: !canManageFinance || !(invoice.type === 'vendor_bill' && invoice.purchaseOrderId && invoiceDocState(invoice.status) === 'posted'
        && Number(invoice.total) > Number(invoice.amountPaid ?? 0)),
    },
    {
      id: 'download',
      label: `Download ${docLabel}`,
      onClick: () => { void handleDownloadInvoice() },
    },
    {
      id: 'email',
      label: sendingInvoice ? 'Sending…' : `Email ${docLabel}`,
      onClick: openSendInvoiceModal,
      disabled: sendingInvoice,
      hidden: !(invoice.type === 'customer_invoice' && invoice.status !== 'draft'),
    },
    {
      id: 'block',
      label: invoice.paymentBlocked ? 'Release payment block' : 'Block payment (dispute)',
      onClick: () => setInvoicePaymentBlocked(invoice.id, !invoice.paymentBlocked),
      hidden: !(docState === 'posted' && payState !== 'paid' && canManageFullFinance && !isCreditNote),
    },
    {
      id: 'credit-note',
      label: 'Credit note (work not done / overcharge)',
      onClick: () => setShowCreditNote(true),
      hidden: !(invoice.type === 'customer_invoice' && docState === 'posted' && userCan(currentUser, 'invoices.credit_note')),
    },
    {
      id: 'reset',
      label: 'Reset to Draft',
      onClick: () => setShowResetDraft(true),
      hidden: !(invoice.status !== 'draft' && invoice.status !== 'cancelled' && invoice.amountPaid <= 0 && canCancelOrReset),
    },
    {
      id: 'restore',
      label: `Restore ${docLabel.toLowerCase()}`,
      onClick: () => setShowRestore(true),
      hidden: !(invoice.status === 'cancelled' && canCancelOrReset),
    },
    {
      id: 'cancel',
      label: `Cancel ${docLabel}`,
      onClick: () => setShowCancel(true),
      danger: true,
      hidden: !(invoice.status !== 'draft' && invoice.status !== 'cancelled' && canCancelOrReset),
    },
    {
      id: 'release',
      label: existingOrc ? 'View release' : 'Prepare release',
      onClick: handlePrepareRelease,
      hidden: !(docState === 'posted' && invoice.type === 'customer_invoice' && serialLines.length > 0 && existingOrc?.status !== 'released'),
    },
    {
      id: 'delivery',
      label: 'Schedule delivery',
      onClick: () => setShowDeliveryModal(true),
      hidden: !(showScheduleDelivery && canManageFinance),
    },
    {
      id: 'credit',
      label: `Apply credit (${fmtKes(Math.min(availableCredit, balance))})`,
      onClick: () => applyCustomerCreditToInvoice(invoice.id),
      hidden: !(invoice.type === 'customer_invoice' && balance > 0 && availableCredit > 0 && invoice.status !== 'draft' && invoice.status !== 'cancelled' && canApplyCredit),
    },
    {
      id: 'edit',
      label: 'Edit',
      onClick: () => router.push(`/finance?tab=${invoice.type === 'customer_invoice' ? 'invoices' : 'bills'}&edit=${invoice.id}`),
      hidden: !(invoice.status === 'draft' && canManageFinance),
    },
    {
      id: 'delete',
      label: 'Delete',
      onClick: () => setShowDelete(true),
      danger: true,
      hidden: !(invoice.status === 'draft' && canManageFinance),
    },
    {
      id: 'confirm',
      label: `Confirm ${docLabel}`,
      onClick: () => postInvoice(invoice.id),
      hidden: !(invoice.status === 'draft' && canManageFinance),
    },
  ]

  return (
    <div className="mod-page invoice-detail finance-workspace finance-invoice-detail">
      <div className="invoice-detail__chrome">
        <div className="flex items-center justify-between gap-3">
          <Breadcrumbs
            items={[
              { label: invoice.type === 'customer_invoice' ? 'Invoices' : 'Bills', onClick: () => goToDocumentList(invoice.type) },
              { label: titleRef },
            ]}
          />
          {/* Step through the list this was opened from; Back still returns to that list. */}
          <RecordPager
            currentId={invoice.id}
            onOpen={next => router.replace(financeInvoicePath(next, { listPage, listSearch, listFilter, listScroll }))}
          />
        </div>

        {invoice.type === 'customer_invoice' && (
          <div className="mb-2"><JobTrail start={{ kind: 'invoice', id: invoice.id }} showNext={false} /></div>
        )}
        <div className="invoice-detail__header">
          <div className="invoice-detail__header-main">
            <div className="invoice-detail__title-row">
              <div className="invoice-detail__identity">
                <h1 className="invoice-detail__title">{invoice.type === 'customer_invoice' ? 'Customer invoice' : isCreditNote ? 'Supplier credit note' : 'Vendor bill'}</h1>
                <p className="invoice-detail__ref">{titleRef}</p>
              </div>
              {docState === 'posted' && (
                <StatusBadge status="active" label={INVOICE_DOC_STATE_LABELS[docState]} />
              )}
              {docState === 'draft' && (
                <StatusBadge status="draft" label={INVOICE_DOC_STATE_LABELS[docState]} />
              )}
              {docState === 'cancelled' && (
                <StatusBadge status="cancelled" label={INVOICE_DOC_STATE_LABELS[docState]} />
              )}
              {/* One chip for where the money stands. "Not paid" next to
                  "Overdue" said the same thing twice. */}
              {docState === 'posted' && (
                overdue
                  ? <StatusBadge status="cancelled" label="Overdue" />
                  : <StatusBadge status={badgeStatus as string} label={payStateLabel} />
              )}
              {exchangeRef && <span className="xsw-chip">Exchange</span>}
            </div>
            <p className="invoice-detail__customer">{invoice.partnerName}</p>
            {invoice.type === 'customer_invoice' && availableCredit > 0 && (
              <p className="invoice-detail__country">Store credit {fmtKes(availableCredit)} — apply from More actions</p>
            )}
            <p className="invoice-detail__country invoice-detail__country--place">{partnerCountry}</p>
            <div className="invoice-detail__dates">
              <span className="invoice-detail__date-item">
                <Fa icon={faCalendarDay} aria-hidden="true" />
                <span>Invoice Date: <strong>{fmtDate(invoice.date)}</strong></span>
              </span>
              <span className={`invoice-detail__date-item ${dueDateAlert ? 'is-alert' : ''}`}>
                <Fa icon={faCalendarDay} aria-hidden="true" />
                <span>
                  Due Date: <strong>{fmtDate(invoice.dueDate)}</strong>
                  {dueDaysLabel ? <em> ({dueDaysLabel})</em> : null}
                </span>
              </span>
            </div>
          </div>

          <div className="invoice-detail__header-actions">
            {docState === 'draft' && canManageFinance && (
              <>
                <PrimaryActionButton
                  icon={<Fa icon={faCheck} />}
                  onClick={() => postInvoice(invoice.id)}
                  hideLabelOnMobile={false}
                >
                  Confirm {docLabel}
                </PrimaryActionButton>
                <PrimaryActionButton
                  icon={<Fa icon={faPencil} />}
                  variant="secondary"
                  onClick={() => router.push(`${documentListPath}&edit=${encodeURIComponent(invoice.id)}`)}
                  hideLabelOnMobile={false}
                >
                  Edit
                </PrimaryActionButton>
              </>
            )}
            {docState === 'posted' && payState !== 'paid' && payState !== 'blocked' && canManageFinance && !isCreditNote && (
              <PrimaryActionButton
                icon={<Fa icon={faMoneyBillWave} />}
                onClick={() => { setPayAmount(moneyInputValue(balance)); setShowPayModal(true) }}
                hideLabelOnMobile={false}
              >
                {invoice.type === 'customer_invoice' ? 'Record receipt' : 'Record payment'}
              </PrimaryActionButton>
            )}
            <SecondaryActionMenu actions={moreActions} label="More actions" ariaLabel="More actions" />
          </div>
        </div>

        {journeyNotice && (
          <div className={`invoice-detail__notice rounded-xl border border-[var(--border-lt)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-3)] ${payState === 'paid' ? 'is-settled' : ''}`} role="note">
            <strong className="text-[var(--text-1)]">{journeyNotice.title}</strong>{' '}
            {journeyNotice.message}
          </div>
        )}

        <div className="invoice-detail__smart-row" aria-label="Related invoice records">
          {invoiceSmartButtons.map(item => (
            <button
              key={item.key}
              type="button"
              className="invoice-detail__smart-button"
              onClick={item.onClick}
              disabled={item.disabled}
              title={item.hint}
              aria-label={`${item.label}: ${item.value}. ${item.hint}`}
            >
              <span>{item.label}</span>
              <strong>{item.value}</strong>
            </button>
          ))}
        </div>
      </div>

      <div className="mod-body invoice-detail__body">
        {credit ? (
        <section className={`invoice-detail__summary ${credit.remaining > 0 ? 'has-balance' : 'is-settled'}`} aria-label="Credit note summary">
          <div className="invoice-detail__summary-primary">
            <div className="invoice-detail__summary-label-row">
              <p className="invoice-detail__summary-label">{credit.remaining > 0 ? 'Credit still owed to us' : 'Credit note total'}</p>
              <span className={`invoice-detail__summary-status ${credit.remaining > 0 ? 'is-due' : 'is-paid'}`}>{payStateLabel}</span>
            </div>
            <p className="invoice-detail__summary-amount">{fmtKes(credit.remaining > 0 ? credit.remaining : credit.amount)}</p>
            <p className="invoice-detail__summary-context">
              {credit.applied > 0
                ? `${fmtKes(credit.applied)} taken off ${credit.usedOn.length ? credit.usedOn.map(u => u.billRef).join(', ') : 'this supplier\'s bills'}`
                : 'Not used yet'}
              {credit.remaining > 0 ? ` · ${invoice.partnerName} owes us ${fmtKes(credit.remaining)}: get a refund or use it on their next bill` : ' · nothing more to do'}
            </p>
          </div>

          {credit.applied > 0 && credit.remaining > 0 && (
          <dl className="invoice-detail__summary-stats">
            <div>
              <dt>Credit</dt>
              <dd>{fmtKes(credit.amount)}</dd>
            </div>
            <div>
              <dt>Applied</dt>
              <dd>{fmtKes(credit.applied)}</dd>
            </div>
            <div>
              <dt>Remaining</dt>
              <dd>{fmtKes(credit.remaining)}</dd>
            </div>
          </dl>
          )}

          {credit.applied > 0 && credit.remaining > 0 && (
          <div className="invoice-detail__summary-progress" aria-label={`${credit.amount > 0 ? Math.round((credit.applied / credit.amount) * 100) : 0}% applied`}>
            <div className="invoice-detail__summary-progress-copy">
              <span>Applied</span>
              <strong>{credit.amount > 0 ? Math.round((credit.applied / credit.amount) * 100) : 0}%</strong>
            </div>
            <div className="invoice-detail__summary-track" aria-hidden="true">
              <span style={{ width: `${credit.amount > 0 ? Math.min(100, (credit.applied / credit.amount) * 100) : 0}%` }} />
            </div>
          </div>
          )}
        </section>
        ) : (
        <section className={`invoice-detail__summary ${balance > 0 ? 'has-balance' : 'is-settled'}`} aria-label="Invoice financial summary">
          <div className="invoice-detail__summary-primary">
            <div className="invoice-detail__summary-label-row">
              <p className="invoice-detail__summary-label">{balance > 0 ? 'Balance due' : 'Invoice total'}</p>
            </div>
            <p className="invoice-detail__summary-amount">{fmtKes(balance > 0 ? balance : invoice.total)}</p>
            <p className="invoice-detail__summary-context">
              {balance > 0
                ? `Due ${fmtDate(invoice.dueDate)}${dueDaysLabel ? ` · ${dueDaysLabel}` : ''}`
                : isCancelledDoc
                  ? `Cancelled · nothing owed${invoice.amountPaid > 0 ? ` · ${fmtKes(invoice.amountPaid)} paid moved to store credit` : ''}`
                  : `Paid in full · ${fmtKes(invoice.amountPaid)} received`}
            </p>
          </div>

          {/* The breakdown only says something while a payment is part way
              through. On an untouched invoice it read "Invoice total 4,800"
              under a headline of "Balance due 4,800", then "Received 0" and a
              bar at 0% — four ways of saying nothing has been paid. */}
          {partPaid && (
            <>
              <dl className="invoice-detail__summary-stats">
                <div>
                  <dt>Invoice total</dt>
                  <dd>{fmtKes(invoice.total)}</dd>
                </div>
                <div>
                  <dt>Received</dt>
                  <dd>{fmtKes(invoice.amountPaid)}</dd>
                </div>
              </dl>

              <div className="invoice-detail__summary-progress" aria-label={`${Math.round(pct)}% paid`}>
                <div className="invoice-detail__summary-progress-copy">
                  <span>Payment progress</span>
                  <strong>{Math.round(pct)}%</strong>
                </div>
                <div className="invoice-detail__summary-track" aria-hidden="true">
                  <span style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
                </div>
              </div>
            </>
          )}
        </section>
        )}

        {exchangeView && (
          <ExchangeSwapCard
            view={exchangeView}
            aside={<>Exchange <b>{exchangeView.ref}</b>{exchangeView.originalSORef ? ` · original sale ${exchangeView.originalSORef}` : ''}</>}
          />
        )}

        <section className="invoice-detail__card" aria-label="Line items">
          <div className="invoice-detail__card-head">
            <h2 className="invoice-detail__card-title">Line Items</h2>
            {invoice.status === 'draft' && canManageFinance && (
              <div className="invoice-detail__card-tools">
                <button type="button" className="invoice-detail__text-btn" onClick={() => addInvoiceSection(invoice.id)}>
                  <Fa icon={faPlus} className="text-[10px]" /> Add a section
                </button>
                <button
                  type="button"
                  className="invoice-detail__text-btn invoice-detail__text-btn--accent"
                  onClick={() => router.push(`${documentListPath}&edit=${encodeURIComponent(invoice.id)}`)}
                >
                  <Fa icon={faPencil} className="text-[10px]" /> Edit lines
                </button>
              </div>
            )}
          </div>

          {(invoice.lines || []).length > 0 || (invoice.status === 'draft' && canManageFinance) ? (
            <div className="invoice-detail__table-wrap">
              <table data-no-responsive className="invoice-detail__table">
                <thead>
                  <tr>
                    <th className="is-num">#</th>
                    <th>Description</th>
                    <th className="is-num">Qty</th>
                    <th className="is-num">Unit price</th>
                    <th className="is-num">Discount</th>
                    <th className="is-num">Tax</th>
                    <th className="is-num">Subtotal</th>
                    {invoice.status === 'draft' && canManageFinance && <th />}
                  </tr>
                </thead>
                <tbody>
                  {showDeviceHeading && (
                    <tr className="invoice-detail__section-row">
                      <td className="is-num" />
                      <td colSpan={invoice.status === 'draft' && canManageFinance ? 7 : 6}>
                        <span className="font-bold">{deviceHeading}</span>
                      </td>
                    </tr>
                  )}
                  {showExchangeRows && exchangeView!.rows.map((row, idx) => (
                    <tr key={`exc-${idx}`} className="invoice-detail__item-row">
                      <td className="is-num" data-col="index">{idx + 1}</td>
                      <td data-col="description">
                        <span className="invoice-detail__line-desc">
                          <span className={`xsw-tag xsw-tag--${row.kind}`}>{row.kind === 'given' ? 'GIVEN' : 'RETURNED'}</span>
                          {row.description.replace(/^(Given|Returned): /, '')}{row.serial ? ` · SN ${row.serial}` : ''}
                        </span>
                      </td>
                      <td className="is-num" data-col="qty">{row.qty}</td>
                      <td className={`is-num${row.unitPrice < 0 ? ' xsw-neg' : ''}`} data-col="price">{fmtKes(row.unitPrice)}</td>
                      <td className="is-num" data-col="discount" data-zero="1">0%</td>
                      <td className="is-num" data-col="tax">0%</td>
                      <td className={`is-num is-strong${row.subtotal < 0 ? ' xsw-neg' : ''}`} data-col="amount">{fmtKes(row.subtotal)}</td>
                    </tr>
                  ))}
                  {!showExchangeRows && (invoice.lines || []).map((line, idx) => {
                    const canReorder = invoice.status === 'draft' && canManageFinance
                    const moveButtons = canReorder ? (
                      <div className="flex items-center justify-end gap-0.5">
                        <button
                          type="button"
                          onClick={() => moveInvoiceLine(invoice.id, line.id, -1)}
                          disabled={idx === 0}
                          aria-label="Move line up"
                          className="icon-btn disabled:opacity-30 disabled:cursor-not-allowed"
                        >
                          <Fa icon={faArrowUp} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveInvoiceLine(invoice.id, line.id, 1)}
                          disabled={idx === (invoice.lines || []).length - 1}
                          aria-label="Move line down"
                          className="icon-btn disabled:opacity-30 disabled:cursor-not-allowed"
                        >
                          <Fa icon={faArrowDown} aria-hidden="true" />
                        </button>
                      </div>
                    ) : null
                    if (line.lineType === 'section') {
                      return (
                        <tr key={line.id || idx} className="invoice-detail__section-row">
                          <td className="is-num">{idx + 1}</td>
                          <td colSpan={5}>
                            {canReorder ? (
                              <input
                                aria-label="Section title"
                                className="form-input text-xs w-full font-bold"
                                value={line.description || ''}
                                placeholder="Section title"
                                onChange={e => {
                                  const title = e.target.value
                                  const lines = (invoice.lines || []).map(l =>
                                    l.id === line.id ? { ...l, description: title } : l,
                                  )
                                  updateInvoice(invoice.id, { lines })
                                }}
                              />
                            ) : (
                              <span className="font-bold">{line.description}</span>
                            )}
                          </td>
                          <td />
                          {canReorder && <td>{moveButtons}</td>}
                        </tr>
                      )
                    }
                    const rawDesc = (line.description || '').trim()
                    const desc = /^delivery charge$/i.test(rawDesc)
                      ? 'Rider delivery'
                      : (rawDesc || '—')
                    return (
                      <tr key={line.id || idx} className="invoice-detail__item-row">
                        <td className="is-num" data-col="index">{idx + 1}</td>
                        <td data-col="description"><span className="invoice-detail__line-desc">{desc}</span></td>
                        <td className="is-num" data-col="qty">{line.qty}</td>
                        <td className="is-num" data-col="price">{fmtKes(line.unitPrice)}</td>
                        <td className="is-num" data-col="discount" data-zero={(line.discountPct ?? 0) > 0 ? undefined : '1'}>{(line.discountPct ?? 0) > 0 ? `${line.discountPct}%` : '0%'}</td>
                        <td className="is-num" data-col="tax">{(line.taxRate ?? 0) > 0 ? `${line.taxRate}%` : '0%'}</td>
                        <td className="is-num is-strong" data-col="amount">{fmtKes(line.subtotal)}</td>
                        {canReorder && <td data-col="actions">{moveButtons}</td>}
                      </tr>
                    )
                  })}
                  {(invoice.lines || []).length === 0 && (
                    <tr>
                      <td colSpan={8} className="invoice-detail__empty-cell">No line items yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="invoice-detail__empty">
              {hydratingLines ? 'Loading line items…' : 'No line items on this invoice.'}
            </p>
          )}

          <div className="invoice-detail__totals">
            {showExchangeRows && (
              <>
                <div className="invoice-detail__totals-row">
                  <span>Value of machines given</span>
                  <span>{fmtKes(exchangeView!.givenTotal)}</span>
                </div>
                <div className="invoice-detail__totals-row">
                  <span>Less machines returned</span>
                  <span className="xsw-neg">− {fmtKes(exchangeView!.returnedTotal)}</span>
                </div>
              </>
            )}
            <div className="invoice-detail__totals-row">
              <span>Subtotal</span>
              <span>{fmtKes(invoice.subtotal)}</span>
            </div>
            <div className="invoice-detail__totals-row">
              <span>Tax ({invoiceIsVat ? `${companySettings.vatRate}%` : '0%'})</span>
              <span>{fmtKes(invoice.taxTotal || 0)}</span>
            </div>
            <div className="invoice-detail__totals-row is-grand">
              <span>Total</span>
              <span>{fmtKes(invoice.total)}</span>
            </div>
          </div>
        </section>

        <details className="invoice-detail__supporting">
          <summary className="invoice-detail__supporting-toggle">
            <span>
              <strong>Supporting details</strong>
              <small>Customer addresses, delivery and accounting setup</small>
            </span>
            <Fa icon={faChevronDown} aria-hidden="true" />
          </summary>
          <section className="invoice-detail__info-grid" aria-label="Invoice information">
          <article className="invoice-detail__info-card">
            <header className="invoice-detail__info-head">
              <span className="invoice-detail__info-icon invoice-detail__info-icon--blue" aria-hidden="true">
                <Fa icon={faUser} />
              </span>
              <h3>Customer &amp; Addresses</h3>
              {invoice.status === 'draft' && canManageFinance && (
                <button
                  type="button"
                  className="invoice-detail__icon-edit"
                  aria-label="Edit customer addresses"
                  onClick={() => router.push(`${documentListPath}&edit=${encodeURIComponent(invoice.id)}`)}
                >
                  <Fa icon={faPencil} />
                </button>
              )}
            </header>
            <p className="invoice-detail__info-strong">{invoice.partnerName}</p>
            <div className="invoice-detail__info-block">
              <p className="invoice-detail__label">Invoice address</p>
              <p className="invoice-detail__address">{invoice.invoiceAddress || partnerCountry || '—'}</p>
            </div>
            <div className="invoice-detail__info-block">
              <p className="invoice-detail__label">Delivery address</p>
              <p className="invoice-detail__address">{invoice.deliveryAddress || invoice.invoiceAddress || partnerCountry || '—'}</p>
            </div>
          </article>

          <article className="invoice-detail__info-card">
            <header className="invoice-detail__info-head">
              <span className="invoice-detail__info-icon invoice-detail__info-icon--green" aria-hidden="true">
                <Fa icon={faTruck} />
              </span>
              <h3>Delivery</h3>
              {linkedDeliveryJob && (
                <span className="invoice-detail__chip">{linkedDeliveryJob.status.replace('_', ' ')}</span>
              )}
            </header>
            {linkedDeliveryJob ? (
              <>
                <p className="invoice-detail__info-strong">{linkedDeliveryJob.ref}</p>
                <p className="invoice-detail__info-muted">
                  {linkedDeliveryJob.riderName || 'Rider TBD'}
                </p>
                <p className="invoice-detail__info-muted">{fmtDate(linkedDeliveryJob.scheduledDate)}</p>
                <p className="invoice-detail__info-muted">
                  Rider fee: {fmtKes(linkedDeliveryJob.riderFee)}
                  {linkedDeliveryJob.deliveryFee ? ` · Charge: ${fmtKes(linkedDeliveryJob.deliveryFee)}` : ''}
                </p>
                {linkedDeliveryJob.customerPaidRider ? (
                  <p className="invoice-detail__info-muted">
                    Customer paid the rider {fmtKes(linkedDeliveryJob.customerPaidRider.amount)} directly — {paidRiderBooksText(linkedDeliveryJob.customerPaidRider)}
                  </p>
                ) : null}
                {linkedDeliveryJob.customerPaidRider?.pending ? (
                  <button type="button" className="invoice-detail__link-btn" onClick={() => void recordCustomerPaidRider(linkedDeliveryJob.id, { amount: linkedDeliveryJob.customerPaidRider!.amount, method: linkedDeliveryJob.customerPaidRider!.method })}>
                    Take it off the invoice now
                  </button>
                ) : linkedDeliveryJob.customerPaidRider ? null : linkedDeliveryJob.riderId && !['cancelled', 'failed'].includes(linkedDeliveryJob.status) ? (
                  <button type="button" className="invoice-detail__link-btn" onClick={() => setPaidRiderJob(linkedDeliveryJob)}>
                    Customer paid the rider directly?
                  </button>
                ) : null}
                <button
                  type="button"
                  className="invoice-detail__link-btn"
                  onClick={() => router.push('/delivery')}
                >
                  View delivery
                </button>
              </>
            ) : showScheduleDelivery && canManageFinance ? (
              <>
                <p className="invoice-detail__info-muted">
                  {invoice.deliveryJobId
                    ? 'Previous rider delivery was cancelled. Schedule a new one.'
                    : 'No rider delivery scheduled.'}
                </p>
                <button
                  type="button"
                  className="invoice-detail__link-btn"
                  onClick={() => setShowDeliveryModal(true)}
                >
                  Schedule delivery
                </button>
              </>
            ) : invoice.deliveryJobId ? (
              <p className="invoice-detail__info-muted">Delivery job linked — loading details…</p>
            ) : (
              <p className="invoice-detail__info-muted">No delivery job linked.</p>
            )}
          </article>

          {invoice.type === 'customer_invoice' && <DocumentWarranties invoiceId={invoice.id} />}

          <article className="invoice-detail__info-card">
            <header className="invoice-detail__info-head">
              <span className="invoice-detail__info-icon invoice-detail__info-icon--navy" aria-hidden="true">
                <Fa icon={faFileInvoice} />
              </span>
              <h3>Invoice Details</h3>
            </header>
            <dl className="invoice-detail__dl">
              {invoice.customerPoNumber && <div><dt>Customer PO</dt><dd>{invoice.customerPoNumber}</dd></div>}
              <div className="invoice-detail__dl-secondary"><dt>Payments</dt><dd>{(invoice.payments || []).length}</dd></div>
              <div className="invoice-detail__dl-secondary"><dt>Journal</dt><dd>{invoice.type === 'customer_invoice' ? 'Customer Invoices' : 'Vendor Bills'}</dd></div>
              <div><dt>Tax</dt><dd>{invoiceIsVat ? `VAT ${companySettings.vatRate}%` : 'Non-VAT'}</dd></div>
              <div className="invoice-detail__dl-secondary"><dt>Company</dt><dd>{companySettings.name}</dd></div>
              <div className="invoice-detail__dl-secondary"><dt>Currency</dt><dd>{companySettings.currency || 'KES'}</dd></div>
            </dl>
            {existingOrc && (
              <div className="mt-2">
                <OrcStatusBadge release={existingOrc} onClick={() => setShowOrc(true)} />
              </div>
            )}
            {existingOrc?.status === 'released' && (
              <p className="invoice-detail__released-inline"><Fa icon={faCheck} /> Released</p>
            )}
          </article>
          </section>
        </details>

        {/* Cheques on this document: photos, dates, and post-dated ones still to pay. */}
        {(invoice.type === 'customer_invoice' || invoice.type === 'vendor_bill') && invoice.status !== 'draft' && (
          <DocumentCheques invoiceId={invoice.id} docRef={invoice.ref} />
        )}

        <section id="invoice-supporting-details" className="invoice-detail__tabs-card" aria-label="Notes payments and activity">
          <div className="invoice-detail__tabs" role="tablist">
            {([
              ['payments', 'Payments'],
              ['notes', `Notes`],
              ['activity', 'History & activity'],
              ['instructions', invoice.type === 'vendor_bill' ? 'Vendor payment details' : 'Payment instructions'],
            ] as const).filter(([id]) => id !== 'instructions' || invoice.type === 'customer_invoice' || invoice.type === 'vendor_bill').map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={detailTab === id}
                className={`invoice-detail__tab ${detailTab === id ? 'is-active' : ''}`}
                onClick={() => setDetailTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="invoice-detail__tab-panel" role="tabpanel">
            {detailTab === 'notes' && (
              <div className="invoice-detail__tab-stack">
                <p className="invoice-detail__info-muted">
                  {invoice.notes?.trim() || `No notes yet. Add ${invoice.type === 'customer_invoice' ? 'customer-facing' : 'vendor bill'} notes while editing this ${docLabel.toLowerCase()}.`}
                </p>
                {invoice.type === 'customer_invoice' && (
                  <DocumentEmailSendHistory
                    documentId={invoice.id}
                    documentType="invoice"
                    refreshKey={emailHistoryKey}
                    title="Invoice email history"
                  />
                )}
              </div>
            )}

            {detailTab === 'payments' && credit && (
              credit.usedOn.length > 0 ? (
                <div className="invoice-detail__pay-list">
                  {credit.usedOn.map(use => (
                    <div key={use.billRef} className="invoice-detail__pay-row">
                      <div>
                        <p className="invoice-detail__pay-method">Applied to bill</p>
                        <p className="invoice-detail__pay-meta">
                          {use.billId
                            ? <button type="button" className="underline-offset-2 hover:underline" style={{ color: 'var(--navy)' }} onClick={() => router.push(financeInvoicePath(use.billId!))}>{use.billRef}</button>
                            : use.billRef}
                        </p>
                      </div>
                      <span className="invoice-detail__pay-amount">{use.amount > 0 ? fmtKes(use.amount) : ''}</span>
                    </div>
                  ))}
                  {credit.remaining > 0 && (
                    <p className="invoice-detail__info-muted">{fmtKes(credit.remaining)} not used yet: {invoice.partnerName} owes us this.</p>
                  )}
                </div>
              ) : (
                <p className="invoice-detail__info-muted">
                  {credit.applied > 0
                    ? `${fmtKes(credit.applied)} of this credit has been used.`
                    : `Not used yet. ${invoice.partnerName} owes us ${fmtKes(credit.remaining)}: ask for a refund, or agree to use it against their next bill.`}
                </p>
              )
            )}
            {detailTab === 'payments' && !credit && (
              shownPayments.length > 0 || (invoice.voidedPayments || []).length > 0 ? (
                <div className="invoice-detail__pay-list">
                  {shownPayments.map(pay => (
                    <div key={pay.id}>
                      <div className="invoice-detail__pay-row">
                        <div>
                          <p className="invoice-detail__pay-method">{pay.method.replace('_', ' ')}</p>
                          <p className="invoice-detail__pay-meta">
                            {fmtDate(pay.date)} · {pay.recordedBy}{pay.reference ? ` · ${pay.reference}` : ''}
                          </p>
                          {(() => {
                            // Which account the money went through, for reconciliation.
                            const bank = paymentBank(pay, bankAccounts)
                            if (!bank) return null
                            const line = reconciledStatementLine(bankStatementLines ?? [], invoice.id, String(pay.id))
                            return (
                              <p className="invoice-detail__pay-meta">
                                <span className="font-semibold text-[var(--text-2)]">{bank.label}</span>
                                {bank.isDefault && <span title="No account was chosen on this payment; the books used the default for its method"> (default)</span>}
                                {line
                                  ? <span className="ml-1.5 font-semibold text-emerald-700">· Reconciled ✓{line.date ? ` (statement ${fmtDate(line.date)})` : ''}</span>
                                  : canManageFullFinance && changingBankId !== pay.id && (
                                    <button type="button" className="ml-1.5 text-[11px] font-semibold text-[var(--primary-dark)] underline-offset-2 hover:underline"
                                      onClick={() => { setChangingBankId(String(pay.id)); setNewBankId(''); setBankChangeReason('') }}>
                                      Change bank
                                    </button>
                                  )}
                                {(pay as { bankChanges?: Array<{ at: string; by: string }> }).bankChanges?.length
                                  ? <span className="ml-1.5" title={(pay as { bankChanges?: Array<{ at: string; by: string; reason?: string }> }).bankChanges!.map(c => `${fmtDate(c.at)} ${c.by}: ${c.reason ?? ''}`).join('\n')}>· bank changed</span>
                                  : null}
                              </p>
                            )
                          })()}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="invoice-detail__pay-amount">{fmtKes(pay.amount)}</span>
                          {canManageFullFinance && reversingPaymentId !== pay.id && (
                            <button
                              type="button"
                              className="btn-secondary px-2.5 py-1 text-[11px]"
                              onClick={() => { setReversingPaymentId(pay.id); setReversalReason('') }}
                            >
                              Reverse
                            </button>
                          )}
                        </div>
                      </div>
                      {changingBankId === pay.id && (() => {
                        const current = paymentBank(pay, bankAccounts)
                        const choices = bankAccounts.filter(b => b.active && b.id !== current?.id)
                        return (
                          <div className="mb-3 space-y-2 rounded-lg border border-[var(--border-lt)] bg-[var(--bg-surface)] p-3 text-xs">
                            <p>Move this {fmtKes(pay.amount)} payment from <b>{current?.label}</b> to the account it really went through. The books move it between the two accounts; the cashbook follows.</p>
                            <select className="form-input w-full text-xs" aria-label="Bank account" value={newBankId} onChange={e => setNewBankId(e.target.value)}>
                              <option value="">Select account…</option>
                              {choices.map(b => <option key={b.id} value={b.id}>{paymentBank({ method: pay.method, bankAccountId: b.id }, bankAccounts)?.label}</option>)}
                            </select>
                            <input className="form-input w-full text-xs" aria-label="Reason for changing the bank" placeholder="Why? e.g. Paid into Equity, recorded as NCBA"
                              value={bankChangeReason} onChange={e => setBankChangeReason(e.target.value)} />
                            <div className="flex justify-end gap-2">
                              <button type="button" className="btn-secondary px-3 py-1 text-[11px]" disabled={bankChangeBusy} onClick={() => setChangingBankId(null)}>Keep as is</button>
                              <button type="button" className="btn-primary px-3 py-1 text-[11px]" disabled={bankChangeBusy || !newBankId || bankChangeReason.trim().length < 3}
                                onClick={async () => {
                                  setBankChangeBusy(true)
                                  try {
                                    const res = await fetch(`/api/invoices/${encodeURIComponent(invoice.id)}/payments/${encodeURIComponent(String(pay.id))}/bank`, {
                                      method: 'POST', headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ bankAccountId: newBankId, reason: bankChangeReason.trim() }),
                                    })
                                    const data = await res.json().catch(() => ({})) as { error?: string; change?: { toName?: string } }
                                    if (!res.ok) throw new Error(data.error || 'Could not change the bank')
                                    showToast(`Payment moved to ${data.change?.toName ?? 'the new account'}`, 'success')
                                    setChangingBankId(null)
                                  } catch (e) {
                                    showToast(e instanceof Error ? e.message : 'Could not change the bank', 'error')
                                  } finally {
                                    setBankChangeBusy(false)
                                  }
                                }}>
                                {bankChangeBusy ? 'Moving…' : 'Move payment'}
                              </button>
                            </div>
                          </div>
                        )
                      })()}
                      {reversingPaymentId === pay.id && (
                        <div className="mb-3 space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                          <p>
                            Reverse this {fmtKes(pay.amount)} payment? The invoice will owe it again and the receipt is taken off
                            the books. Then register the amount actually received.
                          </p>
                          <textarea
                            className="form-input w-full text-xs"
                            rows={2}
                            aria-label="Reason for reversal"
                            placeholder="Why? e.g. Registered 42,000 — customer paid 15,000"
                            value={reversalReason}
                            onChange={e => setReversalReason(e.target.value)}
                          />
                          <div className="flex justify-end gap-2">
                            <button type="button" className="btn-secondary px-3 py-1 text-[11px]" disabled={reversalBusy} onClick={() => setReversingPaymentId(null)}>
                              Keep payment
                            </button>
                            <button
                              type="button"
                              className="btn-primary px-3 py-1 text-[11px]"
                              disabled={reversalBusy || reversalReason.trim().length < 3}
                              onClick={async () => {
                                setReversalBusy(true)
                                const ok = await reverseInvoicePayment(invoice.id, pay.id, reversalReason.trim())
                                setReversalBusy(false)
                                if (ok) setReversingPaymentId(null)
                              }}
                            >
                              {reversalBusy ? 'Reversing…' : 'Reverse payment'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                  {(invoice.voidedPayments || []).length > 0 && (
                    <div className="mt-3">
                      <p className="invoice-detail__info-muted">Reversed payments</p>
                      {(invoice.voidedPayments || []).map(pay => (
                        <div key={pay.id} className="invoice-detail__pay-row opacity-70">
                          <div>
                            <p className="invoice-detail__pay-method">{(pay.method || 'payment').replace('_', ' ')} · reversed</p>
                            <p className="invoice-detail__pay-meta">
                              {fmtDate(pay.date)} · reversed {pay.reversedAt ? fmtDate(pay.reversedAt) : ''}{pay.reversedBy ? ` by ${pay.reversedBy}` : ''}
                              {pay.reversalReason ? ` — ${pay.reversalReason}` : ''}
                            </p>
                          </div>
                          <span className="invoice-detail__pay-amount line-through">{fmtKes(pay.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className="invoice-detail__info-muted">
                  {invoice.type === 'customer_invoice'
                    ? 'No customer receipts recorded yet. Use Record receipt when payment arrives.'
                    : 'No vendor payments recorded yet. Use Record payment when the supplier is paid.'}
                </p>
              )
            )}

            {detailTab === 'instructions' && invoice.type === 'customer_invoice' && (
              <PaymentDetailsPicker
                className="invoice-detail__pay-settings"
                value={getDocumentPaymentDetails(invoice.id)}
                onChange={next => setDocumentPaymentDetails(invoice.id, next)}
                bankAccounts={bankAccounts}
                isVat={invoiceIsVat}
                readOnly={docState === 'cancelled' || !canManageFinance}
                defaultOpen
                label="Payment instructions printed on this invoice"
              />
            )}

            {detailTab === 'instructions' && invoice.type === 'vendor_bill' && (() => {
              // Where to pay this supplier: kept on the vendor's contact, as on its page.
              const rows = partnerContact ? paymentDetailRows(partnerContact) : []
              return (
                <div className="invoice-detail__tab-stack">
                  {rows.length > 0 ? (
                    <dl className="grid gap-1 text-[12px]" style={{ gridTemplateColumns: 'minmax(100px, 30%) minmax(0, 1fr)' }}>
                      {rows.map(r => (
                        <div key={r.label} className="contents">
                          <dt className="text-[var(--text-3)]">{r.label}</dt>
                          <dd className={r.mono ? 'font-mono font-semibold' : 'font-semibold'}>{r.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="invoice-detail__info-muted">No payment details on {invoice.partnerName || 'this vendor'} yet.</p>
                  )}
                  {invoice.partnerId && (
                    <a className="text-[11px] font-semibold text-[var(--primary-dark)]" href={`/contacts?id=${encodeURIComponent(invoice.partnerId)}`}>
                      {rows.length > 0 ? 'Change them on the vendor' : 'Add them on the vendor'} →
                    </a>
                  )}
                </div>
              )
            })()}

            {detailTab === 'activity' && (
              <div className="invoice-detail__tab-stack">
                {auditTrail && auditTrail.length > 0 ? (
                  <ol className="invoice-history" aria-label="Document history">
                    {auditTrail.map(event => (
                      <li key={event.id} className={`invoice-history__item is-${event.tone || 'neutral'}`}>
                        <div className="invoice-history__head">
                          <p className="invoice-history__title">{event.title}</p>
                          <time className="invoice-history__when" dateTime={event.at}>{fmtHistoryTime(event.at)}</time>
                        </div>
                        <p className="invoice-history__by">{event.by ? `By ${event.by}` : 'By the system'}{event.detail ? ` · ${event.detail}` : ''}</p>
                        {event.changes && event.changes.length > 0 && (
                          <ul className="invoice-history__changes">
                            {event.changes.map(change => (
                              <li key={change.field}>
                                <span>{change.label}</span>
                                <s>{change.from}</s>
                                <i aria-hidden="true">→</i>
                                <b>{change.to}</b>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div className="invoice-detail__pay-list" aria-label="Document history">
                    {auditTrail === null && <p className="invoice-detail__info-muted">Loading history…</p>}
                    {documentHistory.map(event => (
                      <div key={event.id} className="invoice-detail__pay-row">
                        <div>
                          <p className="invoice-detail__pay-method">{event.title}</p>
                          <p className="invoice-detail__pay-meta">{fmtDate(event.date)} · {event.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <Chatter
                  model="invoice"
                  recordId={invoice.id}
                  staffName={currentUser?.name || 'Staff'}
                  title="Internal notes & follow-ups"
                  compact
                />
              </div>
            )}
          </div>
        </section>
      </div>

      {showSendModal && (
        <Modal title={`Email ${docLabel} ${displayDocRef(invoice.ref)}`} onClose={() => setShowSendModal(false)} width={520}>
          <div className="flex flex-col gap-4">
            <Field label="Recipient Email *">
              <Input value={sendTo} onChange={setSendTo} placeholder="customer@example.com" />
            </Field>
            <Field label="Cc (optional)">
              <Input value={sendCc} onChange={setSendCc} placeholder="colleague@deed.co.ke, accounts@client.com" />
            </Field>
            <Field label="Message (optional)">
              <textarea
                className="form-input text-xs min-h-[90px]"
                value={sendMessage}
                onChange={e => setSendMessage(e.target.value)}
                placeholder="Note included above the invoice summary…"
              />
            </Field>
            <p className="text-[10px] text-[var(--text-4)]">The invoice PDF is attached automatically when available.</p>
            <DocumentEmailSendHistory
              documentId={invoice.id}
              documentType="invoice"
              refreshKey={emailHistoryKey}
              title="Previous sends"
            />
            <div className="flex gap-2 justify-end pt-2 border-t border-[var(--border-lt)]">
              <button className="btn-outline text-xs" onClick={() => setShowSendModal(false)}>Cancel</button>
              <button
                className="btn-primary text-xs"
                disabled={!sendTo.trim() || sendingInvoice}
                onClick={() => void handleSendInvoice()}
              >
                {sendingInvoice ? 'Sending…' : 'Send'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {paidRiderJob && <CustomerPaidRiderModal job={paidRiderJob} onClose={() => setPaidRiderJob(null)} />}

      {showDeliveryModal && (
        <ScheduleInvoiceDeliveryModal
          invoice={invoice}
          riders={riders}
          companyPickup={companyPickup}
          contactPhone={partnerContact?.phone || partnerContact?.mobile}
          onClose={() => setShowDeliveryModal(false)}
          onConfirm={async opts => {
            const job = await scheduleInvoiceDelivery(invoice.id, opts)
            if (job) setShowDeliveryModal(false)
          }}
        />
      )}

      {/* ── Register Payment modal ─────────────────────────────────────────── */}
      {showCreditNote && (
        <InvoiceCreditNoteModal
          invoiceId={invoice.id}
          invoiceRef={displayDocRef(invoice.ref)}
          partnerName={invoice.partnerName}
          balance={balance}
          onClose={() => setShowCreditNote(false)}
          onDone={result => {
            setShowCreditNote(false)
            showToast(result.customerCredit > 0
              ? `Credit note ${result.ref} issued. ${fmtKes(result.customerCredit)} is now ${invoice.partnerName}'s credit — refund it from Customer credits or keep it for their next purchase.`
              : `Credit note ${result.ref} issued for ${fmtKes(result.amount)}.`, 'success')
          }}
        />
      )}

      {showPayModal && (
        <Modal title={invoice.type === 'customer_invoice' ? 'Record customer receipt' : 'Record vendor payment'} onClose={() => setShowPayModal(false)} width={460}>
          <div className="pay-form flex flex-col gap-4">
            {/* Who and how much, in one line each. */}
            <div className="pay-form__summary flex items-start justify-between gap-3 rounded-xl border border-[var(--border-lt)] bg-[var(--bg-surface)] p-3">
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-[var(--text-1)]">{invoice.partnerName}</p>
                <p className="text-[11px] text-[var(--text-3)]">{displayDocRef(invoice.ref)}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[11px] text-[var(--text-3)]">Balance due</p>
                <p className="text-[13px] font-bold font-mono invoice-detail__amount--due">{fmtKes(balance)}</p>
              </div>
            </div>

            {/* Paying a supplier: where the money goes, from the vendor's contact. */}
            {invoice.type === 'vendor_bill' && partnerContact && paymentDetailRows(partnerContact).length > 0 && (
              <div className="rounded-xl border border-[var(--border-lt)] px-3 py-2 text-[11px]">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-3)]">Pay to</p>
                {paymentDetailRows(partnerContact).map(r => (
                  <p key={r.label} className="flex justify-between gap-3">
                    <span className="text-[var(--text-3)]">{r.label}</span>
                    <span className={r.mono ? 'font-mono font-semibold' : 'font-semibold'}>{r.value}</span>
                  </p>
                ))}
              </div>
            )}

            <Field label={invoice.type === 'customer_invoice' ? 'Receipt date *' : 'Payment date *'}>
              <Input type="date" value={payDate} onChange={setPayDate} />
            </Field>

            <Field label={`${invoice.type === 'customer_invoice' ? 'Amount received' : 'Amount paid'} (due ${fmtKes(balance)})`}>
              <Input type="number" value={payAmount} onChange={setPayAmount} placeholder="0.00" />
              {/* One line: what is left once this is recorded. */}
              {overpay ? (
                <div className="mt-2 flex flex-col gap-1.5 rounded-lg px-3 py-2 text-[11px]" style={{ background: 'var(--warning-bg)', color: 'var(--warning-text)' }} role="radiogroup" aria-label="The extra amount">
                  <p className="m-0 font-semibold">
                    {fmtKes(Number(payAmount) - balance)} more than is due. {fmtKes(balance)} settles this {docLabel.toLowerCase()}; the extra:
                  </p>
                  <label className="flex items-start gap-2">
                    <input type="radio" name="excess" checked={keepExcess} onChange={() => setKeepExcess(true)} />
                    <span>
                      <b>Keep {fmtKes(Number(payAmount) - balance)} as credit for {invoice.partnerName || (invoice.type === 'vendor_bill' ? 'the supplier' : 'the customer')}</b>
                      {invoice.type === 'vendor_bill'
                        ? ' — used on their next bill (Apply supplier credit)'
                        : ' — used on their next invoice (Apply credit), or refunded'}
                    </span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input type="radio" name="excess" checked={!keepExcess} onChange={() => setKeepExcess(false)} />
                    <span>Record only {fmtKes(balance)} — the extra was {invoice.type === 'vendor_bill' ? 'returned to us' : 'given back as change'}</span>
                  </label>
                </div>
              ) : (paying + withheld) > 0 && (
                <p className={`mt-1 text-[11px] font-semibold ${balance - paying - withheld <= 0 ? 'text-emerald-600' : 'text-[var(--text-3)]'}`} aria-live="polite">
                  {balance - paying - withheld <= 0
                    ? `✓ Clears the ${docLabel.toLowerCase()}`
                    : `${fmtKes(balance - paying - withheld)} left after this`}
                  {withheld > 0 ? ` · incl. ${fmtKes(withheld)} withheld` : ''}
                </p>
              )}
            </Field>

            {invoice.type === 'customer_invoice' && (
              <WithholdingFields
                value={wht}
                onChange={setWht}
                suggest={kind => suggestedWithholding(kind, { ...invoice, amountPaid: invoice.amountPaid + paying })}
                hint="Leave the amount received empty if only the certificate came in."
              />
            )}

            <Field label={invoice.type === 'customer_invoice' ? 'Received by *' : 'Paid by *'}>
              {/* One tap instead of opening a list. */}
              <div className="pay-form__methods flex flex-wrap gap-2" role="radiogroup" aria-label="Payment method">
                {[
                  { value: 'mpesa', label: 'M-Pesa' },
                  { value: 'bank_transfer', label: 'Bank' },
                  { value: 'cash', label: 'Cash' },
                  { value: 'card', label: 'Card' },
                  { value: 'cheque', label: 'Cheque' },
                ].map(m => (
                  <button
                    key={m.value}
                    type="button"
                    role="radio"
                    aria-checked={payMethod === m.value}
                    onClick={() => setPayMethod(m.value)}
                    className={`min-h-[40px] rounded-lg border px-3.5 text-[13px] font-semibold transition-colors ${payMethod === m.value
                      ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--navy)]'
                      : 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-2)]'}`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </Field>

            {activeBanks.length > 0 && (
              <Field label={`${invoice.type === 'customer_invoice' ? 'Bank / cash account received into' : 'Bank / cash account paid from'}${payMethod === 'bank_transfer' || accountChoiceRequired(payMethod, activeBanks) ? ' *' : ''}`}>
                <Select
                  value={payBankAccountId}
                  onChange={setPayBankAccountId}
                  options={[
                    { value: '', label: 'Select account…' },
                    ...activeBanks.map(b => ({ value: b.id, label: bankChoiceLabel(b) })),
                  ]}
                />
              </Field>
            )}

            {payMethod === 'cheque' && chequeDirectionForDoc(invoice.type) && (
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--border-lt)] p-3">
                <p className="col-span-2 text-[11px] text-[var(--text-3)]">
                  {invoice.type === 'customer_invoice'
                    ? `Goes into the cheque register as received from ${invoice.partnerName}, for ${displayDocRef(invoice.ref)}.`
                    : `Goes into the cheque register as given to ${invoice.partnerName}, for ${displayDocRef(invoice.ref)}.`}
                </p>
                <Field label="Cheque number *">
                  <Input value={chequeNumber} onChange={setChequeNumber} placeholder="e.g. 000123" />
                </Field>
                <Field label="Date on the cheque">
                  <Input type="date" value={chequeDate} onChange={setChequeDate} />
                </Field>
                {invoice.type === 'customer_invoice' && (
                  <div className="col-span-2">
                    <Field label="Customer's bank">
                      <Input value={chequeBank} onChange={setChequeBank} placeholder="e.g. Equity Bank" />
                    </Field>
                  </div>
                )}
              </div>
            )}

            <Field label="Reference (optional)">
              <Input
                value={payReference}
                onChange={setPayReference}
                placeholder={payMethod === 'cheque' ? 'Optional — the cheque number is used if left empty' : 'M-Pesa code, receipt no., cheque no...'}
              />
            </Field>

            {payMethod === 'mpesa' && darajaReady && invoice.type === 'customer_invoice' && (
              <Field label="M-Pesa number">
                <Input value={payPhone} onChange={setPayPhone} placeholder="07XX XXX XXX" />
                {stkStatus && <p className="text-[11px] text-[var(--text-3)] mt-1">{stkStatus}</p>}
              </Field>
            )}

            <div className="pay-form__actions flex flex-wrap justify-end gap-2 pt-2">
              <button className="btn-outline" onClick={() => setShowPayModal(false)}>Cancel</button>
              {payMethod === 'mpesa' && darajaReady && invoice.type === 'customer_invoice' && (
                <button
                  className="btn-outline disabled:opacity-40"
                  disabled={!payAmount || Number(payAmount) <= 0 || balance <= 0 || stkBusy}
                  onClick={() => { void handleSendStk() }}
                >
                  {stkBusy ? 'Waiting for PIN…' : 'Send M-Pesa prompt'}
                </button>
              )}
              <button
                className="btn-primary disabled:opacity-40"
                disabled={(Number(payAmount) <= 0 && withheld <= 0) || balance <= 0 || stkBusy}
                onClick={() => { void handlePayment() }}
              >
                {invoice.type === 'customer_invoice' ? (willFullyPay || overpay ? 'Confirm full receipt' : 'Record partial receipt') : (willFullyPay || overpay ? 'Confirm full payment' : 'Record partial payment')}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Delete confirmation (draft) */}
      {showDelete && (
        <Confirm
          message={`Delete this ${docLabel.toLowerCase()}? This cannot be undone.`}
          confirmLabel="Delete"
          confirmColor="bg-red-600 hover:bg-red-700"
          onConfirm={() => { deleteInvoice(invoice.id); router.push(documentListPath) }}
          onCancel={() => setShowDelete(false)}
        />
      )}

      {/* Cancel confirmation (posted) */}
      {showCancel && (
        <Confirm
          message={invoice.type === 'customer_invoice' && invoice.amountPaid > 0
            ? `Cancel this paid invoice? A credit note for ${fmtKes(Math.min(invoice.amountPaid, invoice.total))} will be created on ${invoice.partnerName}'s account for future purchases.`
            : `Cancel this ${docLabel.toLowerCase()}? It will be marked as cancelled and no further payments can be registered.`}
          confirmLabel={`Cancel ${docLabel}`}
          confirmColor="bg-orange-600 hover:bg-orange-700"
          onConfirm={() => {
            cancelInvoice(invoice.id)
            setShowCancel(false)
          }}
          onCancel={() => setShowCancel(false)}
        />
      )}

      {/* Reset confirmation */}
      {showResetDraft && (
        <Confirm
          message={`Reset this ${docLabel.toLowerCase()} to draft so it can be edited and saved? Any posting journals will be reversed.`}
          confirmLabel="Reset to Draft"
          confirmColor="bg-amber-600 hover:bg-amber-700"
          onConfirm={() => {
            resetInvoiceToDraft(invoice.id)
            setShowResetDraft(false)
          }}
          onCancel={() => setShowResetDraft(false)}
        />
      )}

      {/* Restore from cancelled */}
      {showRestore && (
        <Confirm
          message={`Bring this cancelled ${docLabel.toLowerCase()} back as a draft? It returns out of the books — check it, then confirm it to post it again.${
            creditFromThisInvoice ? ` Credit note ${creditFromThisInvoice.ref} will be voided with it.` : ''
          }`}
          confirmLabel={`Restore ${docLabel.toLowerCase()}`}
          confirmColor="bg-emerald-600 hover:bg-emerald-700"
          onConfirm={() => {
            restoreCancelledInvoice(invoice.id)
            setShowRestore(false)
          }}
          onCancel={() => setShowRestore(false)}
        />
      )}

      {/* Outbound Release Panel */}
      {showOrc && existingOrc && (
        <OutboundReleasePanel release={existingOrc} onClose={() => setShowOrc(false)} />
      )}
    </div>
  )
}
