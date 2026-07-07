import { isAdjustableSlope, slopeAngleDeg } from '@/engine'
import type { BallSpec, StageData } from '@/stages'
import type { InspectRow } from '@/components/InspectPanel'
import type { Selection } from './doc'

/**
 * What a right-click in the editor canvas is inspecting: a body (same `kind/index`
 * the left-click selection uses, so the panel and the right-side BodyInspector stay
 * in sync) or `global` = the stage's field parameters (gravity / friction / drag /
 * E / B), which otherwise live only in MetaForm.
 */
export type EditorInspectTarget = NonNullable<Selection> | { kind: 'global' }

/** The body of a right-click inspect popover, before the canvas adds screen anchor
 *  coordinates. `key` is stable per target identity so editing a value re-renders the
 *  rows in place without the panel jumping. */
export interface EditorInspect {
  key: string
  title: string
  rows: InspectRow[]
  note?: string
}

type Static = StageData['statics'][number]

// Coalesce a burst of right-click-popover nudges (a press-and-hold, or rapid clicks)
// into a single undo step, exactly like a canvas drag: the first edit of a gesture is
// a history checkpoint (setDoc), the rest replace it (replaceDoc), and 500 ms idle
// ends the gesture. The timer doubles as the "gesture open" flag. Module scope (each
// editor mounts one canvas) so this transient state is invisible to render — callers
// pass an already arc-resolved doc.
let inspectGestureTimer: number | null = null
export function commitInspectEdit(
  setDoc: (d: StageData) => void,
  replaceDoc: (d: StageData) => void,
  next: StageData,
): void {
  if (inspectGestureTimer === null) setDoc(next)
  else {
    window.clearTimeout(inspectGestureTimer)
    replaceDoc(next)
  }
  inspectGestureTimer = window.setTimeout(() => {
    inspectGestureTimer = null
  }, 500)
}

const fmtN = (n: number): string => (Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '0')

const RAD = Math.PI / 180
const toDeg = (r: number) => Math.round((r / RAD) * 10) / 10

/**
 * A numeric −/+ row. `nudge` is the per-click amount (single click) — `InspectPanel`
 * snaps to that grid (it derives its fine grid as `step / 5`, so we store `step =
 * nudge * 5`). `min`/`max` are generous authoring bounds (they only grey the buttons
 * at a hard limit); `unit` is appended to the readout.
 */
function num(
  label: string,
  value: number,
  nudge: number,
  min: number,
  max: number,
  apply: (v: number) => void,
  opts?: { unit?: string; disabled?: boolean },
): InspectRow {
  return {
    label,
    value: fmtN(value) + (opts?.unit ?? ''),
    control: { kind: 'nudge', value, min, max, step: nudge * 5, disabled: opts?.disabled, apply },
  }
}

/** A small multiple-choice row (booleans / waveform — the non-numeric levers). */
function choice(
  label: string,
  value: string,
  options: { value: string; label: string }[],
  apply: (v: string) => void,
): InspectRow {
  const cur = options.find((o) => o.value === value)
  return { label, value: cur?.label ?? value, control: { kind: 'choice', value, options, apply } }
}

// Wide authoring bounds — the editor (unlike the game) has no progression caps, so
// these just stop the −/+ buttons at the physically meaningful edges.
const COORD = 1e4
const POS = 0.5 // coordinate nudge (matches the 0.5 default snap grid)

/**
 * Build the rows for a right-click inspect popover in the **editor**, writing edits
 * back through `commit` (the same document the right-side BodyInspector edits, so the
 * two panels stay in lock-step). Pure: re-run every render off the latest `doc`, so
 * the `apply` closures always patch current data. Returns null if the target no
 * longer exists (e.g. its body was deleted), which hides the panel.
 *
 * The popover surfaces the commonly-tuned **scalar** levers as quick ±/choice rows;
 * structural edits (ids, anchors, pulleys, arc connections, per-ball locks) stay in
 * the detail panel — the note points there.
 */
export function buildEditorInspect(
  doc: StageData,
  target: EditorInspectTarget,
  commit: (next: StageData) => void,
): EditorInspect | null {
  if (target.kind === 'global') return buildGlobal(doc, commit)
  if (target.kind === 'ball') return buildBall(doc, target.index, commit)
  if (target.kind === 'spring') return buildSpring(doc, target.index, commit)
  if (target.kind === 'rope') return buildRope(doc, target.index, commit)
  if (target.kind === 'constantForce') return buildConstantForce(doc, target.index, commit)
  return buildStatic(doc, target.index, commit)
}

function buildGlobal(doc: StageData, commit: (next: StageData) => void): EditorInspect {
  const ip = doc.initialParams
  const setIP = (patch: Partial<typeof ip>) =>
    commit({ ...doc, initialParams: { ...ip, ...patch } })
  const e = ip.electricField ?? { x: 0, y: 0 }
  // E/B/drag collapse to undefined at zero, mirroring MetaForm (keeps existing
  // stages bit-identical — an all-zero field is simply absent).
  const setE = (next: { x: number; y: number }) =>
    setIP({ electricField: next.x || next.y ? next : undefined })
  const rows: InspectRow[] = [
    choice('重力', ip.gravityEnabled ? 'on' : 'off', [
      { value: 'on', label: 'ON' },
      { value: 'off', label: 'OFF' },
    ], (v) => setIP({ gravityEnabled: v === 'on' })),
    num('重力 G', ip.gravityG, POS, -100, 100, (gravityG) => setIP({ gravityG }), {
      disabled: !ip.gravityEnabled,
    }),
    num('静止摩擦 μ', ip.staticFriction ?? ip.friction, 0.05, 0, 5, (staticFriction) =>
      setIP({ staticFriction }),
    ),
    num('動摩擦 μ′', ip.friction, 0.05, 0, 5, (friction) => setIP({ friction })),
    num('空気抵抗 b', ip.drag ?? 0, 0.1, 0, 100, (drag) => setIP({ drag: drag || undefined })),
    num('電場 Ex', e.x, 0.5, -1000, 1000, (x) => setE({ x, y: e.y })),
    num('電場 Ey', e.y, 0.5, -1000, 1000, (y) => setE({ x: e.x, y })),
    num('磁場 Bz', ip.magneticField ?? 0, 0.5, -1000, 1000, (b) =>
      setIP({ magneticField: b || undefined }),
    ),
  ]
  return { key: 'global', title: '場（背景）', rows, note: '詳しい設定は右の「ステージ設定」へ。' }
}

function buildBall(doc: StageData, i: number, commit: (next: StageData) => void): EditorInspect | null {
  const ball = doc.balls[i]
  if (!ball) return null
  const setBall = (patch: Partial<BallSpec>) => {
    const balls = doc.balls.slice()
    balls[i] = { ...ball, ...patch }
    commit({ ...doc, balls })
  }
  const isPoly = !!(ball.shape && ball.shape.length >= 3)
  const vel = ball.velocity ?? { x: 0, y: 0 }
  const rows: InspectRow[] = [
    num('位置 x', ball.position.x, POS, -COORD, COORD, (x) =>
      setBall({ position: { x, y: ball.position.y } }),
    ),
    num('位置 y', ball.position.y, POS, -COORD, COORD, (y) =>
      setBall({ position: { x: ball.position.x, y } }),
    ),
  ]
  if (!isPoly) rows.push(num('半径', ball.radius ?? 0.25, 0.1, 0.05, 100, (radius) => setBall({ radius })))
  rows.push(
    num('質量', ball.mass ?? 1, 0.5, 0.01, 1000, (mass) => setBall({ mass })),
    num('反発', ball.restitution ?? 0.3, 0.05, 0, 1, (restitution) => setBall({ restitution })),
    num('摩擦 μ', ball.friction ?? doc.initialParams.friction, 0.05, 0, 5, (friction) =>
      setBall({ friction }),
    ),
    num('電荷 q', ball.charge ?? 0, 0.5, -1000, 1000, (charge) => setBall({ charge })),
    num('初速度 vx', vel.x, 0.5, -COORD, COORD, (x) => setBall({ velocity: { x, y: vel.y } })),
    num('初速度 vy', vel.y, 0.5, -COORD, COORD, (y) => setBall({ velocity: { x: vel.x, y } })),
  )
  return { key: `ball:${ball.id ?? i}`, title: `ボール: ${ball.id ?? i}`, rows }
}

function buildSpring(doc: StageData, i: number, commit: (next: StageData) => void): EditorInspect | null {
  const sp = doc.springs?.[i]
  if (!sp) return null
  const set = (patch: Partial<typeof sp>) => {
    const springs = (doc.springs ?? []).slice()
    springs[i] = { ...sp, ...patch }
    commit({ ...doc, springs })
  }
  const rows: InspectRow[] = [
    num('バネ定数 k', sp.k, 0.5, 0, 1e4, (k) => set({ k })),
    num('自然長', sp.restLength, 0.1, 0, 200, (restLength) => set({ restLength })),
  ]
  // Anchor-slide (the 伸び s lever) is only meaningful for a spring with a fixed end.
  if ('anchor' in sp.a || 'anchor' in sp.b)
    rows.push(
      choice('アンカー操作', sp.lockStretch ? 'off' : 'on', [
        { value: 'on', label: '可' },
        { value: 'off', label: '不可' },
      ], (v) => set({ lockStretch: v === 'off' ? true : undefined })),
    )
  if (sp.damping !== undefined)
    rows.push(num('減衰', sp.damping, 0.1, 0, 1000, (damping) => set({ damping })))
  return { key: `spring:${sp.id}`, title: `バネ: ${sp.id}`, rows, note: '端点の付け替えは右の詳細パネルへ。' }
}

function buildRope(doc: StageData, i: number, commit: (next: StageData) => void): EditorInspect | null {
  const r = doc.ropes?.[i]
  if (!r) return null
  const set = (patch: Partial<typeof r>) => {
    const ropes = (doc.ropes ?? []).slice()
    ropes[i] = { ...r, ...patch }
    commit({ ...doc, ropes })
  }
  const rows: InspectRow[] = [
    choice('種類', r.rigid ? 'rod' : 'rope', [
      { value: 'rope', label: 'ロープ' },
      { value: 'rod', label: '棒(剛体)' },
    ], (v) => set({ rigid: v === 'rod' ? true : undefined })),
    num('長さ L', r.length, 0.25, 0, 200, (length) => set({ length })),
  ]
  if (r.breakTension !== undefined)
    rows.push(num('破断張力', r.breakTension, 1, 0, 1e5, (breakTension) => set({ breakTension }), { unit: ' N' }))
  return {
    key: `rope:${r.id}`,
    title: `${r.rigid ? '棒' : 'ロープ'}: ${r.id}`,
    rows,
    note: '端点・滑車の編集は右の詳細パネルへ。',
  }
}

function buildConstantForce(doc: StageData, i: number, commit: (next: StageData) => void): EditorInspect | null {
  const cf = doc.constantForces?.[i]
  if (!cf) return null
  const set = (patch: Partial<typeof cf>) => {
    const cforces = (doc.constantForces ?? []).slice()
    cforces[i] = { ...cf, ...patch }
    commit({ ...doc, constantForces: cforces })
  }
  const mag = Math.hypot(cf.force.x, cf.force.y)
  const ang = Math.atan2(cf.force.y, cf.force.x) // radians
  const ballIds = doc.balls.map((b, j) => b.id ?? `ball${j}`)
  const rows: InspectRow[] = [
    choice('対象ボディ', cf.body, ballIds.map((id) => ({ value: id, label: id })), (body) => set({ body })),
    num('大きさ F', mag, 1, 0, 1e4, (m) => set({ force: { x: m * Math.cos(ang), y: m * Math.sin(ang) } }), { unit: ' N' }),
    num('向き θ', toDeg(ang), 5, -360, 360, (deg) => set({ force: { x: mag * Math.cos(deg * RAD), y: mag * Math.sin(deg * RAD) } }), { unit: '°' }),
    // Per-scene editability — the author's choice, independent of the player's abilities.
    choice('大きさ編集', cf.lockMagnitude ? 'off' : 'on', [
      { value: 'on', label: '可' },
      { value: 'off', label: '禁止' },
    ], (v) => set({ lockMagnitude: v === 'off' ? true : undefined })),
    choice('向き編集', cf.lockDirection ? 'off' : 'on', [
      { value: 'on', label: '可' },
      { value: 'off', label: '禁止' },
    ], (v) => set({ lockDirection: v === 'off' ? true : undefined })),
  ]
  return {
    key: `constantForce:${cf.id}`,
    title: `定力装置: ${cf.id}`,
    rows,
    note: '物体に紐をつけ一定の力で引き続ける装置。力が一定なので加速度 a=F/m は質量で変わります。',
  }
}

function buildStatic(doc: StageData, i: number, commit: (next: StageData) => void): EditorInspect | null {
  const s = doc.statics[i]
  if (!s) return null
  const setS = (body: Static) => {
    const statics = doc.statics.slice()
    statics[i] = body
    commit({ ...doc, statics })
  }
  const key = `static:${s.id ?? i}`

  if (s.type === 'slope') {
    const rows: InspectRow[] = [
      num('端a x', s.a.x, POS, -COORD, COORD, (x) => setS({ ...s, a: { x, y: s.a.y } })),
      num('端a y', s.a.y, POS, -COORD, COORD, (y) => setS({ ...s, a: { x: s.a.x, y } })),
      num('端b x', s.b.x, POS, -COORD, COORD, (x) => setS({ ...s, b: { x, y: s.b.y } })),
      num('端b y', s.b.y, POS, -COORD, COORD, (y) => setS({ ...s, b: { x: s.b.x, y } })),
    ]
    // Read-only summary for a player-adjustable slope (the angle is edited via the
    // ○ handle / right panel, not raw a/b, so these stay informational here).
    if (isAdjustableSlope(s)) {
      rows.push(
        { label: '角度可変', value: `はい（アンカー＝端${s.pivot ?? 'a'}）` },
        { label: '現在の角度', value: `${Math.round(slopeAngleDeg(s))}°` },
        { label: '可変範囲', value: `${Math.round(s.minAngleDeg ?? 0)}°〜${Math.round(s.maxAngleDeg ?? 0)}°` },
      )
    }
    return { key, title: `斜面: ${s.id}`, rows }
  }

  if (s.type === 'attractor') {
    const rows: InspectRow[] = [
      ...posRows(s.position, (position) => setS({ ...s, position })),
      num('引力 gm', s.gm, 1, -1e5, 1e5, (gm) => setS({ ...s, gm })),
    ]
    if (s.surfaceRadius !== undefined)
      rows.push(num('表面半径', s.surfaceRadius, 0.1, 0, 100, (surfaceRadius) => setS({ ...s, surfaceRadius })))
    if (s.softening !== undefined)
      rows.push(num('ソフトニング', s.softening, 0.1, 0, 100, (softening) => setS({ ...s, softening })))
    return { key, title: `アトラクタ: ${s.id}`, rows }
  }

  if (s.type === 'charge') {
    const rows: InspectRow[] = [
      ...posRows(s.position, (position) => setS({ ...s, position })),
      num('電荷 q', s.q, 0.5, -1000, 1000, (q) => setS({ ...s, q })),
    ]
    if (s.surfaceRadius !== undefined)
      rows.push(num('表面半径', s.surfaceRadius, 0.1, 0, 100, (surfaceRadius) => setS({ ...s, surfaceRadius })))
    if (s.softening !== undefined)
      rows.push(num('ソフトニング', s.softening, 0.1, 0, 100, (softening) => setS({ ...s, softening })))
    return { key, title: `電荷: ${s.id}`, rows }
  }

  if (s.type === 'fluid') {
    return {
      key,
      title: `流体: ${s.id}`,
      rows: [
        ...posRows(s.position, (position) => setS({ ...s, position })),
        ...halfRows(s.half, (half) => setS({ ...s, half })),
        num('密度 ρ', s.density, 0.5, 0, 1000, (density) => setS({ ...s, density })),
        num('抵抗', s.drag, 0.5, 0, 1000, (drag) => setS({ ...s, drag })),
      ],
    }
  }

  if (s.type === 'field') {
    const e = s.electricField ?? { x: 0, y: 0 }
    const setE = (next: { x: number; y: number }) =>
      setS({ ...s, electricField: next.x || next.y ? next : undefined })
    const osc = s.oscillation
    const wave = osc ? osc.waveform : 'none'
    const rows: InspectRow[] = [
      ...posRows(s.position, (position) => setS({ ...s, position })),
      ...halfRows(s.half, (half) => setS({ ...s, half })),
      num('電場 Ex', e.x, 0.5, -1000, 1000, (x) => setE({ x, y: e.y })),
      num('電場 Ey', e.y, 0.5, -1000, 1000, (y) => setE({ x: e.x, y })),
      num('磁場 Bz', s.magneticField ?? 0, 0.5, -1000, 1000, (b) =>
        setS({ ...s, magneticField: b || undefined }),
      ),
      choice('時間変化', wave, [
        { value: 'none', label: '一定' },
        { value: 'sine', label: '正弦波' },
        { value: 'square', label: '矩形波' },
      ], (w) =>
        setS({
          ...s,
          oscillation:
            w === 'none'
              ? undefined
              : { waveform: w as 'sine' | 'square', frequency: osc?.frequency ?? 1, phase: osc?.phase ?? 0 },
        }),
      ),
    ]
    if (osc) {
      rows.push(
        num('周波数 f', osc.frequency, 0.1, 0, 100, (frequency) => setS({ ...s, oscillation: { ...osc, frequency } }), { unit: ' Hz' }),
        num('初期位相', toDeg(osc.phase), 5, -360, 360, (d) => setS({ ...s, oscillation: { ...osc, phase: d * RAD } }), { unit: '°' }),
      )
    }
    return { key, title: `電磁場ゾーン: ${s.id}`, rows }
  }

  if (s.type === 'arc') {
    const conn = s.connect ?? {}
    const isPin = (c?: { pin?: unknown }) => c != null && c.pin !== undefined
    // Radius is derived (locked) when both ends are connected and at least one pinned.
    const radiusLocked = !!(conn.a && conn.b) && (isPin(conn.a) || isPin(conn.b))
    const rows: InspectRow[] = [...posRows(s.position, (position) => setS({ ...s, position }))]
    if (!radiusLocked)
      rows.push(num('半径', s.radius, 0.1, 0.05, 200, (radius) => setS({ ...s, radius })))
    rows.push(
      num('開始角', toDeg(s.startAngle), 5, -720, 720, (d) => setS({ ...s, startAngle: d * RAD }), { unit: '°' }),
      num('終了角', toDeg(s.endAngle), 5, -720, 720, (d) => setS({ ...s, endAngle: d * RAD }), { unit: '°' }),
      choice('面', s.concave ? 'concave' : 'convex', [
        { value: 'convex', label: '凸(丘)' },
        { value: 'concave', label: '凹(谷)' },
      ], (v) => setS({ ...s, concave: v === 'concave' ? true : undefined })),
    )
    return {
      key,
      title: `円弧: ${s.id}`,
      rows,
      note: radiusLocked
        ? '半径は接続から自動。接続の編集は右の詳細パネルへ。'
        : '壁/斜面への接続は右の詳細パネルへ。',
    }
  }

  // wall | goal | hazard | waypoint — all rectangles.
  const rows: InspectRow[] = [
    ...posRows(s.position, (position) => setS({ ...s, position })),
    ...halfRows(s.half, (half) => setS({ ...s, half })),
  ]
  let title = '壁'
  if (s.type === 'goal') {
    title = 'ゴール'
    if (s.maxSpeed !== undefined)
      rows.push(num('最高速度 v≤', s.maxSpeed, 0.1, 0, 1000, (maxSpeed) => setS({ ...s, maxSpeed })))
    if (s.minSpeed !== undefined)
      rows.push(num('最低速度 v≥', s.minSpeed, 0.1, 0, 1000, (minSpeed) => setS({ ...s, minSpeed })))
    if (s.maxTime !== undefined)
      rows.push(num('制限時間 t≤', s.maxTime, 0.5, 0, 1000, (maxTime) => setS({ ...s, maxTime }), { unit: ' s' }))
    if (s.minTime !== undefined)
      rows.push(num('最早到達 t≥', s.minTime, 0.5, 0, 1000, (minTime) => setS({ ...s, minTime }), { unit: ' s' }))
  } else if (s.type === 'hazard') {
    title = 'ハザード'
  } else if (s.type === 'waypoint') {
    title = 'ウェイポイント'
    if (s.order !== undefined)
      rows.push(num('通過順', s.order, 1, 0, 99, (order) => setS({ ...s, order })))
  } else if (s.breakEnergy != null) {
    title = '壊れる壁'
    rows.push(num('破壊エネルギー', s.breakEnergy, 1, 0, 1e5, (breakEnergy) => setS({ ...s, breakEnergy }), { unit: ' J' }))
  }
  return { key, title: `${title}: ${s.id}`, rows }
}

/** Two ±-rows for a position-like vector (center / position). */
function posRows(p: { x: number; y: number }, apply: (v: { x: number; y: number }) => void): InspectRow[] {
  return [
    num('位置 x', p.x, POS, -COORD, COORD, (x) => apply({ x, y: p.y })),
    num('位置 y', p.y, POS, -COORD, COORD, (y) => apply({ x: p.x, y })),
  ]
}

/** Two ±-rows for a half-size vector (rectangular bodies). */
function halfRows(h: { x: number; y: number }, apply: (v: { x: number; y: number }) => void): InspectRow[] {
  return [
    num('半サイズ x', h.x, 0.25, 0.05, COORD, (x) => apply({ x, y: h.y })),
    num('半サイズ y', h.y, 0.25, 0.05, COORD, (y) => apply({ x: h.x, y })),
  ]
}
