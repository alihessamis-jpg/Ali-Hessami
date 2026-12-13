// The app-wide loading animation: the same looping logo reveal as the boot
// splash (dot drops → opens into the badge → kidneys draw → drops run down
// the ureters → folds back into the dot). It reuses the `.sp-*` classes and
// keyframes defined in the <style> block of index.html, which stays in the
// document after the splash itself is removed. Sizing and the reduced-motion
// end state live in index.css (.nl-*).
//
// `compact` is the small inline version for tabs/panels inside a page;
// the default is the larger, centred page-level loader.

const KIDNEY = 'M21 7 C11 7 6 17 6 27 C6 39 12 45 20 45 C26 45 28 41 26 37 C24 34 24 30 26 28 C28 26 28 23 26 21 C24 18 26 15 28 13 C30 9 26 7 21 7 Z'
const KIDNEY_FILL = 'M23 5 C13 5 8 15 8 25 C8 37 14 43 22 43 C28 43 30 39 28 35 C26 32 26 28 28 26 C30 24 30 21 28 19 C26 16 28 13 30 11 C32 7 28 5 23 5 Z'
const LEFT = 'translate(1 3) scale(.82)'
const RIGHT = 'translate(63 9) scale(-.82 .82)'
const URETER_L = 'M22.5 27 C26 28 27 31 27 36 L27 62'
const URETER_R = 'M41.5 33 C38 34 37 37 37 42 L37 64'

export function NephronLoader({ label = 'Loading…', compact = false }: { label?: string; compact?: boolean }) {
  // Inside a tab/panel: skeleton rows in the shape of content, instead of a spinner.
  if (compact) {
    return (
      <div className="sk-wrap" role="status" aria-live="polite" aria-label={label}>
        {[0, 1, 2].map((i) => (
          <div key={i} className="sk-row" style={{ animationDelay: `${i * 0.08}s` }}>
            <span className="sk sk-av" />
            <span className="sk-lines">
              <span className="sk sk-l1" />
              <span className="sk sk-l2" />
            </span>
          </div>
        ))}
      </div>
    )
  }
  return (
    <div className={`nl-loader${compact ? ' nl-loader--compact' : ''}`} role="status" aria-live="polite">
      <div className="nl-badge-box" aria-hidden="true">
        <div className="sp-badge">
          <span className="sp-dot2" />
          <span className="sp-circle">
            <svg className="sp-kidneys" viewBox="0 0 64 64">
              <path className="sp-fill" transform={LEFT} d={KIDNEY_FILL} />
              <path className="sp-fill" transform={RIGHT} d={KIDNEY_FILL} />
              <path className="sp-line" pathLength={1} transform={LEFT} d={KIDNEY} />
              <path className="sp-line" pathLength={1} transform={RIGHT} d={KIDNEY} />
              <path className="sp-line" pathLength={1} d={URETER_L} />
              <path className="sp-line" pathLength={1} d={URETER_R} />
              <path className="sp-flow" pathLength={1} d={URETER_L} />
              <path className="sp-flow" pathLength={1} d={URETER_R} />
            </svg>
          </span>
          <span className="sp-dot" />
        </div>
      </div>
      <span className="nl-label">{label}</span>
    </div>
  )
}
