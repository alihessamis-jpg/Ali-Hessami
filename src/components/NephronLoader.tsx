// Looping "kidney at work" loading animation (pure SVG + CSS keyframes in
// index.css, .nl-*): blood flows in through the renal artery and out
// through the vein, the glomerulus beats, filtrate runs down the tubule
// and drops of urine fall from the ureter. Decorative only — the visible
// label carries the meaning, and every loop stops under reduced motion.
//
// `compact` is the small inline version for tabs/panels inside a page;
// the default is the larger, centred page-level loader.

export function NephronLoader({ label = 'Loading…', compact = false }: { label?: string; compact?: boolean }) {
  return (
    <div className={`nl-loader${compact ? ' nl-loader--compact' : ''}`} role="status" aria-live="polite">
      <svg className="nl-svg" viewBox="0 0 120 132" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="nl-kidney-fill" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f6b3bd" />
            <stop offset="100%" stopColor="#c64a5d" />
          </linearGradient>
          <radialGradient id="nl-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#2f63ff" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#2f63ff" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="nl-glom-fill" cx="40%" cy="35%" r="70%">
            <stop offset="0%" stopColor="#ffe3e7" />
            <stop offset="100%" stopColor="#d8455b" />
          </radialGradient>
        </defs>

        <circle className="nl-glow" cx="66" cy="60" r="56" fill="url(#nl-glow)" />

        {/* Renal artery (in) and vein (out) */}
        <path className="nl-vessel-base" d="M4 50 C 20 50, 32 52, 47 56" stroke="#f3c2c9" strokeWidth="6" strokeLinecap="round" />
        <path className="nl-flow nl-flow--artery" d="M4 50 C 20 50, 32 52, 47 56" stroke="#d8334a" strokeWidth="3" strokeLinecap="round" />
        <path className="nl-vessel-base" d="M47 64 C 32 67, 20 70, 4 70" stroke="#c7d6f5" strokeWidth="6" strokeLinecap="round" />
        <path className="nl-flow nl-flow--vein" d="M47 64 C 32 67, 20 70, 4 70" stroke="#3b63c9" strokeWidth="3" strokeLinecap="round" />

        {/* Ureter + falling drop */}
        <path className="nl-vessel-base" d="M47 62 C 34 74, 28 94, 31 116" stroke="#f4e6b0" strokeWidth="5" strokeLinecap="round" />
        <path className="nl-flow nl-flow--urine" d="M47 62 C 34 74, 28 94, 31 116" stroke="#e0b52c" strokeWidth="2.6" strokeLinecap="round" />
        <path className="nl-drop" d="M31 119 C 33.5 122.5, 34.5 124.5, 34.5 126 A 3.5 3.5 0 0 1 27.5 126 C 27.5 124.5, 28.5 122.5, 31 119 Z" fill="#e0b52c" />

        {/* Kidney */}
        <g className="nl-kidney">
          <path
            d="M62 12 C 88 8, 108 30, 106 60 C 104 90, 84 110, 60 108 C 41 106, 31 93, 36 80 C 39 72, 48 69, 48 60 C 48 51, 39 48, 36 40 C 31 26, 42 14, 62 12 Z"
            fill="url(#nl-kidney-fill)"
            stroke="#a8344a"
            strokeWidth="1.6"
          />
          {/* medulla hint */}
          <path
            d="M62 24 C 82 22, 96 38, 95 60 C 94 82, 80 96, 62 96"
            stroke="#fff"
            strokeOpacity="0.35"
            strokeWidth="1.4"
            strokeDasharray="2 4"
            strokeLinecap="round"
          />

          {/* Nephron: Bowman's capsule + glomerulus + tubule */}
          <circle cx="78" cy="36" r="10.5" stroke="#fff" strokeOpacity="0.85" strokeWidth="1.6" />
          <g className="nl-glom">
            <circle cx="78" cy="36" r="7" fill="url(#nl-glom-fill)" />
            <circle cx="75.5" cy="33.5" r="1.8" fill="#fff" opacity="0.7" />
            <circle cx="80.5" cy="38" r="1.4" fill="#fff" opacity="0.55" />
          </g>
          <path
            className="nl-tubule-base"
            d="M78 46.5 C 92 52, 66 58, 80 66 C 94 74, 66 80, 74 88 C 78 92, 66 94, 56 74"
            stroke="#fff"
            strokeOpacity="0.45"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path
            className="nl-flow nl-flow--tubule"
            d="M78 46.5 C 92 52, 66 58, 80 66 C 94 74, 66 80, 74 88 C 78 92, 66 94, 56 74"
            stroke="#ffe7a3"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </g>
      </svg>
      <span className="nl-label">{label}</span>
    </div>
  )
}
