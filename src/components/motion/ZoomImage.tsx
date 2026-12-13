import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useId, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'

/**
 * A thumbnail that grows smoothly into a full-screen view on tap (shared
 * layout animation), and shrinks back on tap / Esc / the close button.
 */
export function ZoomImage({ src, alt, style, originalHref }: { src: string; alt: string; style?: CSSProperties; originalHref?: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open])

  return (
    <>
      <button type="button" className="zi-thumb" onClick={() => setOpen(true)} aria-label={`بزرگ‌نمایی ${alt}`}>
        <motion.img layoutId={`zi-${id}`} src={src} alt={alt} loading="lazy" style={{ ...style, opacity: open ? 0 : 1 }} />
      </button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              className="zi-overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25 }}
              onClick={() => setOpen(false)}
              role="dialog"
              aria-modal="true"
              aria-label={alt}
            >
              <motion.img
                layoutId={`zi-${id}`}
                src={src}
                alt={alt}
                className="zi-full"
                transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              />
              <div className="zi-bar" onClick={(e) => e.stopPropagation()}>
                {originalHref && (
                  <a href={originalHref} target="_blank" rel="noreferrer" className="zi-btn">
                    فایل اصلی
                  </a>
                )}
                <button type="button" className="zi-btn" onClick={() => setOpen(false)}>
                  بستن ✕
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  )
}
