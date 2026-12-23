// Thesis hero (LUS/IVC-guided dry weight in pediatric HD): a slowly turning
// 3D wire-frame chest with the 12 lung-ultrasound zones scanned one by one,
// the probe's live B-mode fan (pleural line, A-lines, B-lines by zone score)
// and a breathing IVC with calipers. Plain canvas 2D with a hand-rolled
// perspective projection -- no WebGL -- so it rides the shared hero loop.

type Ctx = CanvasRenderingContext2D
type V3 = [number, number, number]

// Fixed demo scores for R1-R6, L1-L6 (0 = A-lines ... 3 = white lung).
export const DEMO_SCORES = [0, 1, 2, 1, 0, 3, 1, 0, 2, 1, 0, 1]
// Zone positions on the chest: angle around the body axis (front = 0) and height.
const ZONE_ANGLES = [0.42, 1.35, 2.35] // anterior, lateral, posterior (rad)
const ZONE_ROWS = [-0.42, 0.3] // upper, lower
export const SCAN_SECONDS = 1.7
export const SCORE_COLORS = ['#59D49A', '#F2D45A', '#F2A04A', '#FF6B7A']

function rand(seed: number) {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

// Soft glow only: the scene sits in its own stage box on the hero's navy.
function background(c: Ctx, w: number, h: number) {
  const g = c.createRadialGradient(w * 0.35, h * 0.5, 4, w * 0.35, h * 0.5, Math.min(w * 0.35, h * 0.5))
  g.addColorStop(0, 'rgba(40,90,190,0.35)')
  g.addColorStop(1, 'rgba(40,90,190,0)')
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
}

function zoneList(): { side: 1 | -1; theta: number; v: number; label: string }[] {
  const out: { side: 1 | -1; theta: number; v: number; label: string }[] = []
  ;([1, -1] as const).forEach((side) => {
    let n = 1
    for (const v of ZONE_ROWS) {
      for (const a of ZONE_ANGLES) {
        out.push({ side, theta: side * a, v, label: `${side === 1 ? 'R' : 'L'}${n++}` })
      }
    }
  })
  return out
}
const ZONES = zoneList()
export const ZONE_LABELS = ZONES.map((z) => z.label)

// Shared scan clock: the 3D lungs and the 2D B-mode panel stay in step.
export function scanState(t: number) {
  const cycle = ZONES.length * SCAN_SECONDS + 2.5
  const tc = t % cycle
  const active = Math.min(ZONES.length - 1, Math.floor(tc / SCAN_SECONDS))
  return { active, scanning: tc < ZONES.length * SCAN_SECONDS, frac: (tc % SCAN_SECONDS) / SCAN_SECONDS }
}

export function lusScene(c: Ctx, w: number, h: number, t: number) {
  background(c, w, h)
  const R = Math.min(w * 0.16, h * 0.28)
  const cx = w * 0.2
  const cy = h * 0.5
  const yaw = 0.55 * Math.sin(t * 0.32)
  const breath = Math.sin((t * Math.PI * 2) / 4.2) // ~14/min

  const project = ([x, y, z]: V3): [number, number, number] => {
    const xr = x * Math.cos(yaw) + z * Math.sin(yaw)
    const zr = -x * Math.sin(yaw) + z * Math.cos(yaw)
    const s = 1 / (1 - zr * 0.22)
    return [cx + xr * R * s, cy + y * R * s, zr]
  }
  // chest: ellipsoid x 1, y 1.3, z 0.62, breathing a little
  const sx = 1 + breath * 0.025
  const surf = (theta: number, v: number): V3 => {
    const rho = Math.sqrt(Math.max(0, 1 - v * v))
    return [Math.sin(theta) * rho * sx, v * 1.3, Math.cos(theta) * rho * 0.62 * sx]
  }

  // -- wire frame (back half first, dim) --
  c.lineWidth = 1
  for (let k = -4; k <= 4; k++) {
    const v = k / 5
    c.beginPath()
    for (let i = 0; i <= 48; i++) {
      const [px, py, pz] = project(surf((i / 48) * Math.PI * 2, v))
      c.strokeStyle = `rgba(150,195,255,${pz > 0 ? 0.28 : 0.08})`
      if (i === 0) c.moveTo(px, py)
      else c.lineTo(px, py)
    }
    c.stroke()
  }
  for (let m = 0; m < 12; m++) {
    const th = (m / 12) * Math.PI * 2
    const mid = project(surf(th, 0))
    c.strokeStyle = `rgba(150,195,255,${mid[2] > 0 ? 0.22 : 0.06})`
    c.beginPath()
    for (let i = 0; i <= 24; i++) {
      const [px, py] = project(surf(th, -0.96 + (i / 24) * 1.92))
      if (i === 0) c.moveTo(px, py)
      else c.lineTo(px, py)
    }
    c.stroke()
  }

  // -- lungs: translucent lobes just under the surface --
  ;([1, -1] as const).forEach((side) => {
    c.beginPath()
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2
      const theta = side * (1.1 + 0.75 * Math.cos(a))
      const v = -0.15 + 0.62 * Math.sin(a) + 0.06 * breath
      const p = surf(theta, v)
      const [px, py] = project([p[0] * 0.86, p[1], p[2] * 0.86])
      if (i === 0) c.moveTo(px, py)
      else c.lineTo(px, py)
    }
    c.closePath()
    c.fillStyle = 'rgba(255,140,170,0.13)'
    c.strokeStyle = 'rgba(255,170,190,0.35)'
    c.fill()
    c.stroke()
  })

  // -- zones and scan sequence --
  const { active, scanning, frac } = scanState(t)
  let probeAt: [number, number] | null = null
  let activeScore = 0
  let activeLabel = ''
  const drawn = ZONES.map((z, i) => ({ z, i, p: project(surf(z.theta, z.v)) })).sort((a, b) => a.p[2] - b.p[2])
  for (const { z, i, p } of drawn) {
    const [px, py, pz] = p
    const front = pz > -0.05
    const done = !scanning || i < active || (i === active && frac > 0.55)
    const r = R * 0.075 * (front ? 1 : 0.7)
    c.beginPath()
    c.arc(px, py, r, 0, Math.PI * 2)
    c.fillStyle = done ? SCORE_COLORS[DEMO_SCORES[i]] : 'rgba(200,220,255,0.25)'
    c.globalAlpha = front ? 0.95 : 0.35
    c.fill()
    c.globalAlpha = 1
    if (scanning && i === active) {
      probeAt = [px, py]
      activeScore = DEMO_SCORES[i]
      activeLabel = z.label
      for (let k = 0; k < 2; k++) {
        const f = (frac + k * 0.5) % 1
        c.strokeStyle = `rgba(127,212,255,${0.8 * (1 - f)})`
        c.lineWidth = 2
        c.beginPath()
        c.arc(px, py, r + f * R * 0.3, 0, Math.PI * 2)
        c.stroke()
      }
    }
  }
  if (!scanning) {
    const total = DEMO_SCORES.reduce((a, b) => a + b, 0)
    c.fillStyle = 'rgba(220,235,255,0.9)'
    c.font = `600 ${Math.max(10, R * 0.16)}px "Plus Jakarta Sans", sans-serif`
    c.textAlign = 'center'
    c.fillText(`LUS ${total}/36`, cx, cy + R * 1.62)
  }

  drawFan(c, w * 0.64, h * 0.07, Math.min(h * 0.6, w * 0.3), t, scanning, activeScore, activeLabel, probeAt, h)
  drawIvc(c, w * 0.5, w * 0.92, h * 0.9, h, breath)
}

// B-mode fan for the zone being scanned: pleural line, A-lines (score 0),
// B-lines (1-2) or white lung (3). Optional dashed cable to the probe spot.
export function drawFan(
  c: Ctx,
  fx: number,
  fy: number,
  fr: number,
  t: number,
  scanning: boolean,
  activeScore: number,
  activeLabel: string,
  probeAt: [number, number] | null,
  h: number
) {
  // -- ultrasound fan --
  const half = 0.6
  const ang0 = Math.PI / 2 - half
  const ang1 = Math.PI / 2 + half
  c.save()
  c.beginPath()
  c.moveTo(fx, fy)
  c.arc(fx, fy, fr, ang0, ang1)
  c.closePath()
  c.fillStyle = '#030a18'
  c.fill()
  c.strokeStyle = 'rgba(127,212,255,0.35)'
  c.lineWidth = 1
  c.stroke()
  c.clip()
  // speckle
  const rs = rand(7 + Math.floor(t * 8))
  for (let i = 0; i < 160; i++) {
    const a = ang0 + rs() * (ang1 - ang0)
    const d = fr * (0.08 + rs() * 0.92)
    c.fillStyle = `rgba(200,215,235,${0.05 + rs() * 0.12})`
    c.fillRect(fx + Math.cos(a) * d, fy + Math.sin(a) * d, 1.6, 1.6)
  }
  const pleura = fr * 0.3
  const slide = Math.sin(t * 2.4) * 0.015
  // pleural line
  c.strokeStyle = 'rgba(235,245,255,0.95)'
  c.lineWidth = 2.4
  c.beginPath()
  c.arc(fx, fy, pleura, ang0 + 0.05, ang1 - 0.05)
  c.stroke()
  const score = scanning ? activeScore : 0
  if (score === 0) {
    for (const k of [2, 3]) {
      c.strokeStyle = `rgba(200,220,245,${0.45 / k})`
      c.lineWidth = 1.6
      c.beginPath()
      c.arc(fx, fy, pleura * k, ang0 + 0.08, ang1 - 0.08)
      c.stroke()
    }
  } else if (score < 3) {
    const n = score === 1 ? 2 : 5
    for (let k = 0; k < n; k++) {
      const a = ang0 + 0.15 + ((ang1 - ang0 - 0.3) * (k + 0.5)) / n + slide
      const flick = 0.75 + 0.25 * Math.sin(t * 6 + k * 1.7)
      const grad = c.createLinearGradient(fx + Math.cos(a) * pleura, fy + Math.sin(a) * pleura, fx + Math.cos(a) * fr, fy + Math.sin(a) * fr)
      grad.addColorStop(0, `rgba(240,248,255,${0.9 * flick})`)
      grad.addColorStop(1, 'rgba(240,248,255,0.05)')
      c.strokeStyle = grad
      c.lineWidth = score === 1 ? 2.2 : 3.4
      c.beginPath()
      c.moveTo(fx + Math.cos(a) * pleura, fy + Math.sin(a) * pleura)
      c.lineTo(fx + Math.cos(a) * fr, fy + Math.sin(a) * fr)
      c.stroke()
    }
  } else {
    const grad = c.createRadialGradient(fx, fy, pleura, fx, fy, fr)
    grad.addColorStop(0, 'rgba(235,245,255,0.7)')
    grad.addColorStop(1, 'rgba(235,245,255,0.12)')
    c.fillStyle = grad
    c.beginPath()
    c.arc(fx, fy, fr, ang0, ang1)
    c.arc(fx, fy, pleura, ang1, ang0, true)
    c.closePath()
    c.fill()
  }
  c.restore()
  // probe head at the apex + cable to the chest zone
  c.fillStyle = '#cfe0ff'
  c.beginPath()
  c.roundRect(fx - fr * 0.09, fy - fr * 0.07, fr * 0.18, fr * 0.07, 3)
  c.fill()
  if (probeAt) {
    c.strokeStyle = 'rgba(207,224,255,0.35)'
    c.lineWidth = 1.5
    c.setLineDash([4, 4])
    c.beginPath()
    c.moveTo(fx, fy - fr * 0.07)
    c.quadraticCurveTo((fx + probeAt[0]) / 2, Math.min(fy, probeAt[1]) - h * 0.08, probeAt[0], probeAt[1])
    c.stroke()
    c.setLineDash([])
  }
  const fs = Math.max(10, fr * 0.075)
  c.font = `600 ${fs}px "Plus Jakarta Sans", sans-serif`
  c.textAlign = 'center'
  c.fillStyle = 'rgba(220,235,255,0.9)'
  c.fillText(
    scanning ? `${activeLabel} · ${score === 0 ? 'A-lines' : score === 3 ? 'white lung' : `B-lines ×${score === 1 ? 2 : 5}`}` : '12 zones',
    fx,
    fy + fr + fs * 1.3
  )

}

// Breathing IVC with calipers between x0 and x1 at height iy.
export function drawIvc(c: Ctx, ix0: number, ix1: number, iy: number, h: number, breath: number) {
  // -- IVC with calipers (breathing) --
  const dia = h * (0.04 + 0.016 * breath)
  const tg = c.createLinearGradient(0, iy - dia, 0, iy + dia)
  tg.addColorStop(0, 'rgba(120,160,255,0.15)')
  tg.addColorStop(0.5, 'rgba(120,160,255,0.45)')
  tg.addColorStop(1, 'rgba(120,160,255,0.15)')
  c.fillStyle = tg
  c.beginPath()
  c.moveTo(ix0, iy - dia * 0.8)
  c.bezierCurveTo(ix0 + (ix1 - ix0) * 0.4, iy - dia * 1.1, ix0 + (ix1 - ix0) * 0.6, iy - dia, ix1, iy - dia * 0.9)
  c.lineTo(ix1, iy + dia * 0.9)
  c.bezierCurveTo(ix0 + (ix1 - ix0) * 0.6, iy + dia, ix0 + (ix1 - ix0) * 0.4, iy + dia * 1.1, ix0, iy + dia * 0.8)
  c.closePath()
  c.fill()
  c.strokeStyle = 'rgba(170,200,255,0.6)'
  c.lineWidth = 1.2
  c.stroke()
  const kx = ix0 + (ix1 - ix0) * 0.62
  c.strokeStyle = '#F2B65A'
  c.lineWidth = 1.6
  c.beginPath()
  c.moveTo(kx, iy - dia)
  c.lineTo(kx, iy + dia)
  c.moveTo(kx - 4, iy - dia)
  c.lineTo(kx + 4, iy - dia)
  c.moveTo(kx - 4, iy + dia)
  c.lineTo(kx + 4, iy + dia)
  c.stroke()
  c.fillStyle = 'rgba(220,235,255,0.85)'
  c.font = `600 ${Math.max(9, h * 0.045)}px "Plus Jakarta Sans", sans-serif`
  c.textAlign = 'right'
  c.fillText('IVC', ix0 - 6, iy + 4)
}

// Right-hand panel next to the WebGL lungs: the fan and the IVC only.
export function lusPanelScene(c: Ctx, w: number, h: number, t: number) {
  const { active, scanning } = scanState(t)
  const breath = Math.sin((t * Math.PI * 2) / 4.2)
  drawFan(c, w * 0.52, h * 0.06, Math.min(h * 0.58, w * 0.46), t, scanning, DEMO_SCORES[active], ZONE_LABELS[active], null, h)
  drawIvc(c, w * 0.2, w * 0.92, h * 0.9, h, breath)
}
