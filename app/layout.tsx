import './globals.css'
import '@/components/modules/odoo-record-designs.css'
import '@/components/erp/mobile-operational.css'
import '@/components/erp/mobile-chrome.css'
import '@/components/erp/overlay-stacking.css'
import '@/components/erp/inventory-stock-row-alignment.css'
import '@/components/erp/horizon-table-alignment.css'
import '@/components/contacts/contacts-ui-pilot.css'
import '@/components/contacts/contacts-alignment-fix.css'
import '@/components/contacts/contacts-financial-hierarchy.css'
import '@/components/erp/repair-workflow-header.css'
import '@/components/erp/list-rows.css'
import '@/components/erp/outsource.css'
import '@/components/erp/refurb-delete.css'
import '@/components/erp/push-nudge.css'
import '@/components/erp/passkeys.css'
import '@/components/erp/contact-merge.css'
import '@/components/erp/cheques.css'
import '@/components/erp/attendance.css'
import '@/components/erp/phone-fit.css'
import '@/components/erp/motion.css'
import type { Metadata, Viewport } from 'next'
import SwRegister from '@/components/SwRegister'
import ClientStoreShapeGuard from '@/components/ClientStoreShapeGuard'
import VersionDriftBanner from '@/components/layout/VersionDriftBanner'
import { getServerBuildId } from '@/lib/app-version'
import { isTestEnv } from '@/lib/env/app-env'
import { robotoFlex, openSans, dmMono } from './fonts'

export const metadata: Metadata = {
  title: 'Deed ERP',
  description: 'Deed Technologies — Enterprise Resource Planning',
  manifest: '/manifest.json',
  applicationName: 'Deed ERP',
  appleWebApp: {
    capable: true,
    title: 'Deed ERP',
    statusBarStyle: 'default',
  },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon-32x32.png', type: 'image/png', sizes: '32x32' },
      { url: '/icon-16x16.png', type: 'image/png', sizes: '16x16' },
    ],
    apple: '/icon-apple-touch.png',
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Paint edge to edge; env(safe-area-inset-*) then pads chrome away from the notch / home indicator.
  viewportFit: 'cover',
  // The software keyboard resizes the layout viewport (Android), as it does on iOS.
  interactiveWidget: 'resizes-content',
  // Matches the colour at the very top of the screen (the topbar), per colour scheme.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0B1220' },
  ],
}

const htmlClassName = `${robotoFlex.variable} ${openSans.variable} ${dmMono.variable}`
const bodyClassName = 'bg-bg text-t1 antialiased overflow-hidden selection:bg-navy-500 selection:text-white'

/**
 * Root layout is a stable html/body shell only. Authenticated chrome lives in
 * `app/(app)/layout.tsx` so login / track / portal do not remount AppShell,
 * and module navigations only swap `{children}`.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={htmlClassName}>
      <body className={bodyClassName} data-build={getServerBuildId()}>
        <ClientStoreShapeGuard />
        <SwRegister />
        {children}
        <VersionDriftBanner />
        {/* The test copy (erp-test) says so on every page, so nobody mistakes it for the live ERP. */}
        {isTestEnv() ? (
          <div
            role="status"
            aria-label="Test environment"
            style={{
              position: 'fixed', left: '50%', bottom: 8, transform: 'translateX(-50%)', zIndex: 2147483000,
              pointerEvents: 'none', background: 'var(--warning)', color: '#fff', borderRadius: 999,
              padding: '4px 14px', fontSize: 11, fontWeight: 800, letterSpacing: '0.06em', boxShadow: '0 2px 8px rgba(0,0,0,.18)',
            }}
          >
            TEST ENVIRONMENT — not the live ERP
          </div>
        ) : null}
      </body>
    </html>
  )
}
