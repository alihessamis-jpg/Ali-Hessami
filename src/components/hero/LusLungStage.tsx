import { useEffect, useRef } from 'react'
import type { BufferGeometry, Material, Mesh, Object3D, WebGLRenderer } from 'three'
import { useMotionAllowed } from '../heroArt/kit'
import { DEMO_SCORES, SCORE_COLORS, scanState } from './lusScene'

// Thesis hero: a real 3D lung model turning slowly, with the 12 LUS zones
// (R1-R6, L1-L6: anterior / lateral / posterior x upper / lower) pinned to
// its surface and scanned one by one -- each zone lights up in its score
// colour, in step with the 2D B-mode panel beside it (shared scanState).
//
// Model: "Lung Segmentation" by ShruthiR (Sketchfab), CC BY 4.0 --
// simplified and meshopt-compressed to ~300 KB (public/models/lungs.glb),
// fetched only on this page and cached by the service worker. `three` is a
// dynamic import. Without WebGL (or if the model fails) `onFail` lets the
// page fall back to the 2D canvas scene.

const MODEL_URL = '/models/lungs.glb'

type ThreeModule = typeof import('three')

// Zone directions around each lung: angle from straight ahead (rad) and
// height (fraction of half-height, + = up). Anterior, lateral, posterior.
const ZONE_ANGLES = [0.35, 1.45, 2.55]
const ZONE_ROWS = [0.32, -0.28]

export function LusLungStage({ className, onFail }: { className?: string; onFail?: () => void }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const motionAllowed = useMotionAllowed()
  const failRef = useRef(onFail)
  failRef.current = onFail

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    let cancelled = false
    let dispose: (() => void) | null = null
    Promise.all([
      import('three'),
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import('three/examples/jsm/libs/meshopt_decoder.module.js'),
    ])
      .then(([THREE, gltf, meshopt]) => {
        if (cancelled || !wrapRef.current) return
        dispose = mount(THREE, gltf.GLTFLoader, meshopt.MeshoptDecoder, wrapRef.current, motionAllowed, () => failRef.current?.())
      })
      .catch(() => failRef.current?.())
    return () => {
      cancelled = true
      dispose?.()
    }
  }, [motionAllowed])

  return <div ref={wrapRef} className={className} aria-hidden="true" />
}

function mount(
  THREE: ThreeModule,
  GLTFLoader: typeof import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader,
  MeshoptDecoder: typeof import('three/examples/jsm/libs/meshopt_decoder.module.js').MeshoptDecoder,
  container: HTMLElement,
  motionAllowed: boolean,
  fail: () => void
): () => void {
  let renderer: WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  } catch {
    fail()
    return () => {}
  }
  const geometries: BufferGeometry[] = []
  const materials: Material[] = []
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  renderer.setClearColor(0x000000, 0)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.domElement.style.display = 'block'
  container.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50)
  camera.position.set(0, 0.15, 5.2)
  camera.lookAt(0, 0, 0)
  scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x1a2550, 1.1))
  const key = new THREE.DirectionalLight(0xffffff, 1.9)
  key.position.set(2.5, 3, 4)
  scene.add(key)
  const rim = new THREE.DirectionalLight(0x7fd4ff, 1.6)
  rim.position.set(-3, 1, -3)
  scene.add(rim)

  const turn = new THREE.Group() // slow continuous turn
  scene.add(turn)

  // zone markers: a dot + a pulsing halo each
  const dotGeo = new THREE.SphereGeometry(0.055, 16, 12)
  const haloGeo = new THREE.RingGeometry(0.07, 0.095, 32)
  geometries.push(dotGeo, haloGeo)
  const markers: { dot: Mesh; halo: Mesh; dotMat: InstanceType<ThreeModule['MeshBasicMaterial']>; haloMat: InstanceType<ThreeModule['MeshBasicMaterial']> }[] = []
  const idle = new THREE.Color(0x9fb8e8)

  let ready = false
  let disposed = false
  const loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)
  loader.load(
    MODEL_URL,
    (gltf) => {
      if (disposed) return
      const model: Object3D = gltf.scene
      const box = new THREE.Box3().setFromObject(model)
      const size = box.getSize(new THREE.Vector3())
      const center = box.getCenter(new THREE.Vector3())
      model.position.sub(center)
      const holder = new THREE.Group()
      holder.add(model)
      const s = 2 / Math.max(size.y, size.x * 0.8)
      holder.scale.setScalar(s)
      const lungMat = new THREE.MeshPhysicalMaterial({
        color: 0xf2a3b3,
        roughness: 0.42,
        metalness: 0,
        clearcoat: 0.5,
        clearcoatRoughness: 0.35,
        sheen: 0.8,
        sheenColor: new THREE.Color(0xffd0dc),
        emissive: 0x3a0f1d,
      })
      materials.push(lungMat)
      const meshes: Mesh[] = []
      model.traverse((o) => {
        const m = o as Mesh
        if (!m.isMesh) return
        ;(m.material as Material).dispose()
        m.material = lungMat
        geometries.push(m.geometry)
        meshes.push(m)
      })
      turn.add(holder)
      holder.updateMatrixWorld(true)

      // Pin the 12 zones on the surface: per lung, cast rays from outside
      // toward that lung's own centre line at the zone's angle and height.
      const world = new THREE.Box3().setFromObject(holder)
      const wsize = world.getSize(new THREE.Vector3())
      const ray = new THREE.Raycaster()
      ;([-1, 1] as const).forEach((side) => {
        // patient's right lung is on the viewer's left (side -1) when facing us
        const cx = side * wsize.x * 0.25
        for (const v of ZONE_ROWS) {
          for (const a of ZONE_ANGLES) {
            const dir = new THREE.Vector3(side * Math.sin(a), 0, Math.cos(a))
            const y = v * wsize.y * 0.5
            const origin = new THREE.Vector3(cx, y, 0).addScaledVector(dir, 4)
            ray.set(origin, dir.clone().negate())
            const hit = ray.intersectObjects(meshes, false)[0]
            const p = hit ? hit.point : new THREE.Vector3(cx, y, 0).addScaledVector(dir, wsize.z * 0.4)
            const n = hit?.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : dir
            const dotMat = new THREE.MeshBasicMaterial({ color: idle, transparent: true, opacity: 0.9, depthTest: true })
            const haloMat = new THREE.MeshBasicMaterial({ color: 0x7fd4ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
            materials.push(dotMat, haloMat)
            const dot = new THREE.Mesh(dotGeo, dotMat)
            const halo = new THREE.Mesh(haloGeo, haloMat)
            dot.position.copy(p).addScaledVector(n, 0.02)
            halo.position.copy(p).addScaledVector(n, 0.03)
            halo.lookAt(halo.position.clone().add(n))
            turn.add(dot, halo)
            markers.push({ dot, halo, dotMat, haloMat })
          }
        }
      })
      // ZONES order in lusScene: R1-R6 then L1-L6 (anterior, lateral,
      // posterior; upper row then lower) -- same nesting as above.
      ready = true
      resize()
      if (!motionAllowed) step(2)
    },
    undefined,
    () => fail()
  )

  function resize() {
    const w = container.clientWidth || 1
    const h = container.clientHeight || 1
    renderer.setSize(w, h, false)
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    camera.aspect = w / h
    // keep the lungs filling the box on narrow (tall) stages too
    camera.position.z = w / h < 0.9 ? 5.2 / Math.max(0.55, w / h / 0.9) : 5.2
    camera.updateProjectionMatrix()
  }

  function step(t: number) {
    if (!ready) return
    turn.rotation.y = motionAllowed ? t * 0.32 : 0.5
    turn.position.y = Math.sin((t * Math.PI * 2) / 4.2) * 0.02 // breathing
    turn.scale.setScalar(1 + Math.sin((t * Math.PI * 2) / 4.2) * 0.012)
    const { active, scanning, frac } = scanState(t)
    markers.forEach((m, i) => {
      const done = !scanning || i < active || (i === active && frac > 0.55)
      m.dotMat.color.set(done ? SCORE_COLORS[DEMO_SCORES[i]] : idle)
      const on = scanning && i === active
      const pulse = on ? (frac * 2) % 1 : 0
      m.halo.scale.setScalar(on ? 1 + pulse * 1.6 : 1)
      m.haloMat.opacity = on ? 0.9 * (1 - pulse) : 0
      m.dot.scale.setScalar(on ? 1.35 : 1)
    })
    renderer.render(scene, camera)
  }

  const ro = new ResizeObserver(() => resize())
  ro.observe(container)
  resize()
  let visible = true
  const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting))
  io.observe(container)
  let raf: number | null = null
  const frame = (now: number) => {
    if (visible && !document.hidden) step(now / 1000)
    raf = requestAnimationFrame(frame)
  }
  if (motionAllowed) raf = requestAnimationFrame(frame)

  return () => {
    disposed = true
    if (raf != null) cancelAnimationFrame(raf)
    ro.disconnect()
    io.disconnect()
    geometries.forEach((g) => g.dispose())
    materials.forEach((m) => m.dispose())
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement.remove()
  }
}
