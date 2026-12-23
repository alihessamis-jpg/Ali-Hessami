import { useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { useAuth } from '../context/AuthContext'
import { HeroScene } from '../components/hero/HeroScene'

const reveal = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0 },
}

export function LoginPage() {
  const { session, signIn, signUp } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [showPw, setShowPw] = useState(false)
  // a Persian keyboard left on types ۱۲۳ / فارسی letters into the password
  const nonLatinPw = /[^\x20-\x7E]/.test(password)

  if (session) return <Navigate to="/" replace />

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      if (mode === 'sign-in') {
        await signIn(email.trim(), password)
      } else {
        await signUp(email.trim(), password)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Something went wrong'
      setError(
        /invalid login credentials/i.test(msg)
          ? 'ایمیل یا رمز درست نیست. رمز را دستی تایپ کن (کیبورد انگلیسی، بدون حرف بزرگِ خودکار) و با دکمهٔ «نمایش» چکش کن.'
          : msg,
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-glow g1" />
      <div className="login-glow g2" />
      <div className="login-wrap">
        <div className="login-vis">
          <HeroScene scene="kidney" page="login" className="hero-scene" />
        </div>

        <motion.div className="login-side" initial="hidden" animate="show" transition={{ staggerChildren: 0.1, delayChildren: 0.05 }}>
          <motion.div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} variants={reveal} transition={{ duration: 0.35 }}>
            <motion.div className="login-brand" variants={reveal} transition={{ duration: 0.35 }}>
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#9CC2FF" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 3C5 3 3 7 3 11s2 9 6 9c2.5 0 3-2.5 2-4.5-.6-1.4-.6-2.8 0-4 1-2 2.5-3 2.5-5S12 3 9 3z" />
              </svg>
              NEPHRON
            </motion.div>
            <motion.h1 variants={reveal} transition={{ duration: 0.35 }}>
              Your nephrology residency, in one place.
            </motion.h1>
            <motion.p className="login-lead" variants={reveal} transition={{ duration: 0.35 }}>
              Patients, case log, study and research — synced.
            </motion.p>
          </motion.div>

          <motion.form className="login-form" onSubmit={(e) => void handleSubmit(e)} variants={reveal} transition={{ duration: 0.4 }}>
            <label htmlFor="login-email">
              Email
              <input
                id="login-email"
                type="email"
                placeholder="you@example.com"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            <label htmlFor="login-password">
              Password
              <span style={{ position: 'relative', display: 'block' }}>
              <input
                id="login-password"
                type={showPw ? 'text' : 'password'}
                placeholder="••••••••"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                style={{ paddingInlineEnd: 76 }}
              />
              <button
                type="button"
                className="login-forgot"
                onClick={() => setShowPw((v) => !v)}
                style={{ position: 'absolute', insetInlineEnd: 8, top: '50%', transform: 'translateY(-50%)', minHeight: 44, padding: '0 10px' }}
                aria-label={showPw ? 'Hide password' : 'Show password'}
              >
                {showPw ? 'پنهان' : 'نمایش'}
              </button>
              </span>
            </label>
            {nonLatinPw && (
              <p className="form-error" dir="rtl">
                رمز حروف یا عدد فارسی دارد — کیبورد را انگلیسی کن.
              </p>
            )}
            {error && <p className="form-error" dir="auto">{error}</p>}
            <button type="submit" className="login-go" disabled={submitting}>
              {submitting ? 'Please wait…' : mode === 'sign-in' ? 'Sign in' : 'Create account'}
            </button>
            <button type="button" className="login-forgot" onClick={() => setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in')}>
              {mode === 'sign-in' ? 'Need an account? Sign up' : 'Have an account? Sign in'}
            </button>
          </motion.form>

          <motion.div className="login-footer-signature" variants={reveal} transition={{ duration: 0.35 }}>
            <strong>Ali Hesami</strong>
            Pediatric Nephrology
          </motion.div>
        </motion.div>
      </div>
    </div>
  )
}
