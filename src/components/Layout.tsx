import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { useAuth } from '../context/AuthContext'
import { OfflineIndicator } from './OfflineIndicator'
import { StorageUsageIndicator } from './StorageUsageIndicator'
import { MobileTabBar } from './MobileTabBar'
import { GlobalDictation } from './GlobalDictation'
import { Sidebar } from './Sidebar'
import { BreadcrumbProvider, Breadcrumbs } from './Breadcrumbs'
import { NAV_LINKS } from '../lib/navLinks'
import { GlobalSearchButton, GlobalSearchProvider } from './search/GlobalSearch'
import { AssistantProvider } from './assistant/AssistantProvider'

export function Layout({ children }: { children: ReactNode }) {
  const { session, signOut } = useAuth()
  const location = useLocation()

  // Signed-out (sign-in/sign-up page): no app chrome — the page itself is
  // a full-bleed layout and provides its own branding.
  if (!session) return <>{children}</>

  return (
    <AssistantProvider>
    <BreadcrumbProvider>
    <GlobalSearchProvider>
    <div className="app-shell">
      <header className="app-header">
        <Link to="/" className="brand">
          <img src="/kidneys-logo.png" alt="" />
          Nephron
        </Link>
        <nav className="main-nav">
          {NAV_LINKS.map((link) => {
            const LinkIcon = link.icon
            return (
              <Link
                key={link.to}
                to={link.to}
                className={location.pathname === link.to ? 'nav-link active' : 'nav-link'}
              >
                <LinkIcon />
                {link.label}
              </Link>
            )
          })}
        </nav>
        <GlobalSearchButton />
        <div className="header-actions">
          <OfflineIndicator />
          <StorageUsageIndicator />
          <span className="header-email">{session.user.email}</span>
          <button onClick={() => void signOut()}>Sign out</button>
        </div>
      </header>
      <div className="shell-row">
        <Sidebar />
        <main className="app-main">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              <Breadcrumbs />
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <GlobalDictation />
      {location.pathname !== '/academy/review' && !location.pathname.endsWith('/history') && <MobileTabBar currentPath={location.pathname} />}
    </div>
    </GlobalSearchProvider>
    </BreadcrumbProvider>
    </AssistantProvider>
  )
}
