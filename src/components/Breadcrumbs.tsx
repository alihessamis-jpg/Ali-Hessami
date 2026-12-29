import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { breadcrumbsFor } from '../lib/breadcrumbs'

type Titled = { path: string; title: string } | null
const Ctx = createContext<{ titled: Titled; setTitled: (t: Titled) => void }>({ titled: null, setTitled: () => {} })

export function BreadcrumbProvider({ children }: { children: ReactNode }) {
  const [titled, setTitled] = useState<Titled>(null)
  return <Ctx.Provider value={{ titled, setTitled }}>{children}</Ctx.Provider>
}

/** A page names its dynamic crumb, e.g. the patient's name. */
export function useBreadcrumbTitle(title: string | null | undefined) {
  const { setTitled } = useContext(Ctx)
  const { pathname } = useLocation()
  useEffect(() => {
    setTitled(title ? { path: pathname, title } : null)
  }, [title, pathname, setTitled])
}

export function Breadcrumbs() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { titled } = useContext(Ctx)
  // Only a title set by the page now on screen counts (not a stale one).
  const crumbs = breadcrumbsFor(pathname, titled && titled.path === pathname ? titled.title : null)
  if (crumbs.length === 0) return null
  const parent = crumbs[crumbs.length - 2]?.to ?? '/'

  function back() {
    // Opened straight from a link (no in-app history) → go up one level.
    if (window.history.state && typeof window.history.state.idx === 'number' && window.history.state.idx > 0) navigate(-1)
    else navigate(parent)
  }

  return (
    <div className="bc-bar" dir="rtl">
      <button type="button" className="bc-back" onClick={back} aria-label="بازگشت">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
        <span>بازگشت</span>
      </button>
      <nav className="bc-trail" aria-label="مسیر صفحه">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1
          return (
            <span key={c.to} className="bc-item">
              {i > 0 && <span className="bc-sep" aria-hidden="true">‹</span>}
              {last ? (
                <span className="bc-cur" aria-current="page" dir="auto">{c.label}</span>
              ) : (
                <Link to={c.to} dir="auto">{c.label}</Link>
              )}
            </span>
          )
        })}
      </nav>
    </div>
  )
}
