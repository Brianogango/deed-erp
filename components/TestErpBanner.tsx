import { isTestErp } from '@/lib/deed-env'

/**
 * On the test ERP (DEED_ENV=test), a fixed "TEST" ribbon on every page so
 * nobody mistakes it for the live system. Renders nothing on the live ERP.
 * Server component: read at request time, no client code.
 */
export default function TestErpBanner() {
  if (!isTestErp()) return null
  return (
    <div
      role="note"
      aria-label="Test ERP"
      style={{
        position: 'fixed', top: 0, left: '50%', transform: 'translateX(-50%)', zIndex: 2147483000,
        pointerEvents: 'none', padding: '2px 12px', borderRadius: '0 0 8px 8px',
        background: '#B91C1C', color: '#fff', font: '700 11px/1.5 system-ui, sans-serif', letterSpacing: '.08em',
        boxShadow: '0 2px 8px rgba(0,0,0,.25)',
      }}
    >
      TEST ERP · NOT LIVE DATA · MESSAGES TO CUSTOMERS ARE OFF
    </div>
  )
}
