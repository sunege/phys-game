import { useEffect, useRef, useState } from 'react'
import { add, bodyEdgeOffset, closestOnPoly, isAdjustableSlope, length, netForce, oscillationMultiplier, previewForces, scale, slopeAngleDeg, slopeFree, slopePivot, sub, tetherConstraints, vec, type Ball, type FieldWaveform, type ForceKind, type Slope, type Vec2 } from '@/engine'
import { useGame } from '@/state/store'
import {
  BFIELD_ABS_MAX,
  CHARGE_ABS_MAX,
  CONSTANT_FORCE_MAG_MAX,
  EFIELD_ABS_MAX,
  FIELD_FREQ_MAX,
  MASS_MIN,
  resolveEditable,
  ROPE_LEN_MAX,
  ROPE_LEN_MIN,
  SPRING_K_MIN,
  springStretchBounds,
  useProgress,
  velocityRangeFor,
} from '@/state/progress'
import { isToolUnlocked, useToolUnlocked } from '@/state/features'
import { createLoop } from '@/sim/loop'
import {
  CFORCE_LEN_BASE,
  CFORCE_LEN_PER_N,
  CLEAR_BURST_DURATION,
  constantForceSegmentWorld,
  HAZARD_BURST_DURATION,
  ROPE_BREAK_DURATION,
  WALL_SHATTER_DURATION,
  renderWorld,
  springEndWorld,
  type RenderOptions,
} from '@/render/renderer'
import { makeCamera } from '@/render/camera'
import { InspectPanel, type InspectNudge, type InspectRow, type InspectState } from '@/components/InspectPanel'
import {
  effectiveFrame,
  IDENTITY_VIEW,
  panViewBy,
  wheelZoomFactor,
  zoomViewAt,
  type ViewTransform,
} from '@/render/view'
import { FORCE_LABEL, velocityHandleWorld, VEL_WORLD_PER_MS } from '@/render/overlays'
import { OverlayToggles } from '@/components/OverlayToggles'
import { CanvasViewTools } from '@/components/CanvasViewTools'

/** Pixel radius within which a pointer-down grabs an editing handle. */
const GRAB_PX = 14

/** Pixel tolerance for right-clicking a spring/rope line to inspect it. */
const HIT_PX = 8

/** The spring whose coil line is within {@link HIT_PX} of the cursor (left-click
 *  selection), or undefined. The anchor peg is handled separately as a drag handle. */
function springLineAt(world: ReturnType<typeof useGame.getState>['world'], cam: Cam, px: number, py: number) {
  for (const sp of world.springs ?? []) {
    const aw = springEndWorld(sp.a, world)
    const bw = springEndWorld(sp.b, world)
    if (!aw || !bw) continue
    const a = cam.toScreen(aw)
    const b = cam.toScreen(bw)
    if (distToSeg(px, py, a.x, a.y, b.x, b.y) <= HIT_PX) return sp
  }
  return undefined
}

/** The ball the editor acts on: the selected one, falling back to the first. */
function selectedBall(game: ReturnType<typeof useGame.getState>) {
  const { world, selectedBallId } = game
  // No fallback to balls[0]: a null id is a genuine "nothing selected" state
  // (cleared by a background click), so editing handles / grabs go away with it.
  return selectedBallId != null ? world.balls.find((b) => b.id === selectedBallId) : undefined
}

/** Trim trailing zeros from a fixed-decimal number for compact readouts. */
const fmtN = (n: number) => n.toFixed(2).replace(/\.?0+$/, '')

/** Shortest distance from point (px,py) to the segment (ax,ay)→(bx,by), in px. */
function distToSeg(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-9) return Math.hypot(px - ax, py - ay)
  let t = ((px - ax) * dx + (py - ay) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

type Cam = ReturnType<typeof makeCamera>

/** Does a screen-space pointer (px, py) hit this body's *visible* shape? A polygon
 *  body is tested against its actual outline (plus a small edge slop in px), so the
 *  click/select area matches what's drawn rather than the large bounding circle —
 *  e.g. dragging a small ball's velocity handle above a wide rectangle no longer
 *  selects the rectangle. A circular ball keeps its bounding-radius grab (min
 *  GRAB_PX so a tiny ball stays grabbable). */
function bodyHit(b: Ball, cam: Cam, px: number, py: number, slopPx = 6): boolean {
  if (b.shape && b.shape.length >= 3) {
    const verts = b.shape.map((v) => cam.toScreen({ x: b.position.x + v.x, y: b.position.y + v.y }))
    const r = closestOnPoly(verts, { x: px, y: py })
    return r.inside || r.dist <= slopPx
  }
  const s = cam.toScreen(b.position)
  return Math.hypot(px - s.x, py - s.y) <= Math.max(cam.px(b.radius) + 6, GRAB_PX)
}

/** Air-drag slider upper bound (N·s/m). Kept in sync with EditorPanel's DRAG_MAX. */
const FIELD_DRAG_MAX = 4

/**
 * Build one inspector row. An editable lever the player owns gets an inline numeric
 * +/- control; a lever they don't own (but with the read-only 状態パネル tool) shows
 * as a plain readout; otherwise the row is omitted (null, filtered by the caller).
 * This is the single rule that decouples editing from the inspect tool: owned levers
 * are always editable, the tool only adds the read-only physics readouts.
 */
function leverRow(
  label: string,
  value: string,
  editable: boolean,
  unlocked: boolean,
  nudge: Omit<InspectNudge, 'kind'>,
): InspectRow | null {
  if (editable) return { label, value, control: { kind: 'nudge', ...nudge } }
  if (unlocked) return { label, value }
  return null
}

/** A read-only readout row, shown only when the inspect tool (状態パネル) is owned. */
function infoRow(label: string, value: string, unlocked: boolean): InspectRow | null {
  return unlocked ? { label, value } : null
}

/**
 * Classify a click on the canvas into an inspect target's key — a ball, a spring,
 * a rope, an attractor/charge/fluid source, or (on empty background) `'field'`.
 * Identity only: the rows themselves come from `inspectForKey`, so the popover can
 * be re-derived from the live world as parameters change.
 */
function classifyInspect(game: ReturnType<typeof useGame.getState>, cam: Cam, px: number, py: number): string {
  const world = game.world

  // Balls: a polygon by its outline, a circle by its grab radius. Among the hits,
  // pick the nearest centre (so a small ball over a wide block still wins).
  let hit: (typeof world.balls)[number] | undefined
  let hitD = Infinity
  for (const b of world.balls) {
    if (!bodyHit(b, cam, px, py)) continue
    const s = cam.toScreen(b.position)
    const d = Math.hypot(px - s.x, py - s.y)
    if (d < hitD) {
      hit = b
      hitD = d
    }
  }
  if (hit) return `ball:${hit.id}`

  // Springs.
  for (const sp of world.springs ?? []) {
    const aw = springEndWorld(sp.a, world)
    const bw = springEndWorld(sp.b, world)
    if (!aw || !bw) continue
    const a = cam.toScreen(aw)
    const b = cam.toScreen(bw)
    if (distToSeg(px, py, a.x, a.y, b.x, b.y) <= HIT_PX) return `spring:${sp.id}`
  }

  // Ropes (skip snapped ones — they aren't drawn).
  for (const r of world.ropes ?? []) {
    if (r.broken) continue
    const aw = springEndWorld(r.a, world)
    const bw = springEndWorld(r.b, world)
    if (!aw || !bw) continue
    const pts: Vec2[] = [aw]
    let ok = true
    for (const p of r.pulleys ?? []) {
      const w = 'body' in p ? world.balls.find((bb) => bb.id === p.body)?.position : p
      if (!w) {
        ok = false
        break
      }
      pts.push(w)
    }
    if (!ok) continue
    pts.push(bw)
    const screen = pts.map((p) => cam.toScreen(p))
    for (let i = 0; i < screen.length - 1; i++) {
      if (distToSeg(px, py, screen[i].x, screen[i].y, screen[i + 1].x, screen[i + 1].y) <= HIT_PX)
        return `rope:${r.id}`
    }
  }

  // Constant-force devices (the string from the body to the puller glyph).
  for (const cf of world.constantForces ?? []) {
    const seg = constantForceSegmentWorld(world, cf)
    if (!seg) continue
    const a = cam.toScreen(seg.start)
    const b = cam.toScreen(seg.end)
    if (distToSeg(px, py, a.x, a.y, b.x, b.y) <= HIT_PX) return `constantforce:${cf.id}`
  }

  // Adjustable slopes (the angle is editable from the popover). Fixed slopes have
  // nothing to edit, so they fall through to the field/background like before.
  for (const s of world.statics) {
    if (s.type !== 'slope' || !isAdjustableSlope(s)) continue
    const a = cam.toScreen(s.a)
    const b = cam.toScreen(s.b)
    if (distToSeg(px, py, a.x, a.y, b.x, b.y) <= HIT_PX) return `slope:${s.id}`
  }

  // Attractor / charge field sources.
  for (const s of world.statics) {
    if (s.type !== 'attractor' && s.type !== 'charge') continue
    const sc = cam.toScreen(s.position)
    const coreR = s.surfaceRadius ?? (s.type === 'attractor' ? 0.35 : 0.32)
    if (Math.hypot(px - sc.x, py - sc.y) > Math.max(cam.px(coreR) + 6, GRAB_PX)) continue
    return `${s.type}:${s.id}`
  }

  // Fluid zones (inside a pool).
  const w = cam.toWorld({ x: px, y: py })
  for (const s of world.statics) {
    if (s.type !== 'fluid') continue
    if (Math.abs(w.x - s.position.x) > s.half.x || Math.abs(w.y - s.position.y) > s.half.y) continue
    return `fluid:${s.id}`
  }

  // Field zones (inside a rectangular E/B region).
  for (const s of world.statics) {
    if (s.type !== 'field') continue
    if (Math.abs(w.x - s.position.x) > s.half.x || Math.abs(w.y - s.position.y) > s.half.y) continue
    return `fieldzone:${s.id}`
  }

  // Empty background → the field state.
  return 'field'
}

/**
 * Build the inspector popover for a known target `key`, reading every value from
 * the live world so editing a parameter (mass, initial velocity, the field…)
 * updates the panel in place. Every target pins to `fx`/`fy` (the original click
 * point, carried across live refreshes), so the popover stays put even when an edit
 * moves the ball. Sources (attractor / charge) anchor to their own position, but
 * they never move. Returns null if the target no longer exists (e.g. a rope that has
 * since snapped) so the caller closes.
 */
function inspectForKey(
  game: ReturnType<typeof useGame.getState>,
  cam: Cam,
  key: string,
  fx: number,
  fy: number,
  rectW: number,
  rectH: number,
): InspectState | null {
  const world = game.world
  const place = (
    sx: number,
    sy: number,
    title: string,
    rows: InspectRow[],
    note?: string,
  ): InspectState => ({
    key,
    stageId: game.stage.id,
    title,
    rows,
    ...(note ? { note } : {}),
    x: sx,
    // Raw click point; the panel itself clamps the top edge (with its measured height)
    // so the whole popover stays on-screen and then stays put as rows are added below.
    y: sy,
    flip: sx > rectW * 0.6,
    rectH,
  })

  const ci = key.indexOf(':')
  const kind = ci < 0 ? key : key.slice(0, ci)
  const id = ci < 0 ? '' : key.slice(ci + 1)

  // Editing context. Per-object levers are owned + unlocked-by-stage (`editable`)
  // and idle-only (the world rebuilds at idle). The read-only physics readouts need
  // the 状態パネル (tool-inspect) tool. `caps` bound the editable ranges.
  const progress = useProgress.getState()
  const caps = progress.caps
  const unlocked = isToolUnlocked('tool-inspect')
  const idle = game.status === 'idle'
  const onlyNull = (r: InspectRow | null): r is InspectRow => r !== null

  if (kind === 'ball') {
    const hit = world.balls.find((b) => b.id === id)
    if (!hit) return null
    const title = world.balls.length > 1 ? `ボール (${hit.id})` : 'ボール'
    // Editability can vary per ball (lockedEditablePerBall); resolve for *this* ball.
    // Sandbox editability is constant across balls, so reuse game.editable there.
    const ed = game.sandbox ? game.editable : resolveEditable(game.stage, progress, hit.id)
    const velLock = game.stage.velocityLock
    const posRange = game.stage.positionRange
    // The edit closures select this ball first (so the existing setters, which act on
    // selectedBallId, target the right ball), then apply — read state fresh each call.
    const select = () => useGame.getState().setSelectedBall(hit.id)
    const rows: (InspectRow | null)[] = [
      leverRow('質量', `${fmtN(hit.mass)} kg`, ed.mass, unlocked, {
        value: hit.mass,
        min: MASS_MIN,
        max: caps.massMax,
        step: 0.1,
        disabled: !idle,
        apply: (v) => {
          select()
          useGame.getState().setMass(v)
        },
      }),
      infoRow('半径', `${fmtN(hit.radius)} m`, unlocked),
      leverRow('反発係数', fmtN(hit.restitution), ed.restitution, unlocked, {
        value: hit.restitution,
        min: 0,
        max: 1,
        step: 0.05,
        disabled: !idle,
        apply: (v) => {
          select()
          useGame.getState().setRestitution(v)
        },
      }),
    ]
    // Charge: an editable lever, or read-only only when the ball actually carries one.
    if (ed.charge)
      rows.push({
        label: '電荷',
        value: fmtN(hit.charge ?? 0),
        control: {
          kind: 'nudge',
          value: hit.charge ?? 0,
          min: -CHARGE_ABS_MAX,
          max: CHARGE_ABS_MAX,
          step: 0.5,
          disabled: !idle,
          apply: (v) => {
            select()
            useGame.getState().setCharge(v)
          },
        },
      })
    else if (unlocked && hit.charge != null) rows.push({ label: '電荷', value: fmtN(hit.charge) })
    // Initial velocity / position, per free component (skip a velocityLock'd axis;
    // position only when the stage allows it). Each apply preserves the other axis.
    if (ed.initialVelocity) {
      const vr = velocityRangeFor(caps)
      if (velLock !== 'x')
        rows.push({
          label: '初速度 vx',
          value: `${fmtN(hit.velocity.x)} m/s`,
          control: {
            kind: 'nudge',
            value: hit.velocity.x,
            min: vr.min.x,
            max: vr.max.x,
            step: 0.5,
            disabled: !idle,
            apply: (v) => {
              select()
              useGame.getState().setInitialVelocity({ x: v, y: hit.velocity.y })
            },
          },
        })
      if (velLock !== 'y')
        rows.push({
          label: '初速度 vy',
          value: `${fmtN(hit.velocity.y)} m/s`,
          control: {
            kind: 'nudge',
            value: hit.velocity.y,
            min: vr.min.y,
            max: vr.max.y,
            step: 0.5,
            disabled: !idle,
            apply: (v) => {
              select()
              useGame.getState().setInitialVelocity({ x: hit.velocity.x, y: v })
            },
          },
        })
    }
    if (ed.initialPosition && posRange) {
      rows.push({
        label: '初期位置 x',
        value: `${fmtN(hit.position.x)} m`,
        control: {
          kind: 'nudge',
          value: hit.position.x,
          min: posRange.min.x,
          max: posRange.max.x,
          step: 0.25,
          disabled: !idle,
          apply: (v) => {
            select()
            useGame.getState().setInitialPosition({ x: v, y: hit.position.y })
          },
        },
      })
      rows.push({
        label: '初期位置 y',
        value: `${fmtN(hit.position.y)} m`,
        control: {
          kind: 'nudge',
          value: hit.position.y,
          min: posRange.min.y,
          max: posRange.max.y,
          step: 0.25,
          disabled: !idle,
          apply: (v) => {
            select()
            useGame.getState().setInitialPosition({ x: hit.position.x, y: v })
          },
        },
      })
    }
    // Read-only physics introspection (the 状態パネル tool). `appliedForces` is kept
    // fresh by previewForces at idle, so these magnitudes respond to edits live.
    if (unlocked) {
      const byKind = new Map<ForceKind, Vec2>()
      for (const fr of hit.appliedForces) byKind.set(fr.kind, add(byKind.get(fr.kind) ?? vec(0, 0), fr.vector))
      for (const [k, v] of byKind) rows.push({ label: FORCE_LABEL[k], value: `${fmtN(length(v))} N` })
      rows.push({ label: '合力', value: `${fmtN(length(netForce(hit)))} N` })
      rows.push({ label: '加速度', value: `${fmtN(length(hit.acceleration))} m/s²` })
    }
    // Per-object display toggle — always available (even without the 状態パネル
    // tool) so distractor objects can be quieted. One switch hides the label and
    // all overlay vectors together; the live override wins over the author flag.
    const shown = game.ballDisplay[hit.id] ?? !hit.hideAnnotations
    rows.push({
      label: '情報表示',
      value: shown ? '表示' : '非表示',
      control: {
        kind: 'choice',
        value: shown ? 'show' : 'hide',
        options: [
          { value: 'show', label: '表示' },
          { value: 'hide', label: '非表示' },
        ],
        apply: (v) => useGame.getState().setBallDisplay(hit.id, v === 'show'),
      },
    })
    // Anchor at the original click point (fx/fy), not the live ball position, so
    // editing the initial position (which moves the ball) doesn't drag the panel
    // along — the popover stays put in both axes for the whole session.
    return place(fx, fy, title, rows.filter(onlyNull))
  }

  if (kind === 'spring') {
    const sp = (world.springs ?? []).find((x) => x.id === id)
    if (!sp) return null
    // Current stretch (len − restLength): the anchor-slide lever's value, shown live.
    const aw = springEndWorld(sp.a, world)
    const bw = springEndWorld(sp.b, world)
    const curStretch = aw && bw ? length(sub(bw, aw)) - sp.restLength : 0
    const stretchBounds = springStretchBounds(sp.restLength)
    // The stretch lever slides a *fixed anchor* along the axis, so it only applies to
    // ball↔anchor springs (a ball↔ball spring has no anchor to move) the author hasn't pinned.
    const canStretch = ('anchor' in sp.a || 'anchor' in sp.b) && !sp.lockStretch
    const rows = [
      leverRow('バネ定数 k', `${fmtN(sp.k)} N/m`, game.editable.springK, unlocked, {
        value: sp.k,
        min: SPRING_K_MIN,
        max: caps.springKMax,
        step: 0.5,
        disabled: !idle,
        apply: (v) => {
          useGame.getState().setSelectedSpring(sp.id)
          useGame.getState().setSpringK(v)
        },
      }),
      canStretch
        ? leverRow('伸び s', `${curStretch >= 0 ? '+' : ''}${fmtN(curStretch)} m`, game.editable.springK, unlocked, {
            value: curStretch,
            min: stretchBounds.min,
            max: stretchBounds.max,
            step: 0.1,
            disabled: !idle,
            apply: (v) => {
              useGame.getState().setSelectedSpring(sp.id)
              useGame.getState().setSpringStretch(v)
            },
          })
        : null,
      infoRow('自然長', `${fmtN(sp.restLength)} m`, unlocked),
      sp.damping ? infoRow('減衰', `${fmtN(sp.damping)} N·s/m`, unlocked) : null,
    ].filter(onlyNull)
    return place(fx, fy, 'バネ', rows)
  }

  if (kind === 'rope') {
    const r = (world.ropes ?? []).find((x) => x.id === id)
    if (!r || r.broken) return null
    const rows = [
      leverRow('長さ L', `${fmtN(r.length)} m`, game.editable.ropeLength, unlocked, {
        value: r.length,
        min: ROPE_LEN_MIN,
        max: ROPE_LEN_MAX,
        step: 0.1,
        disabled: !idle,
        apply: (v) => {
          useGame.getState().setSelectedRope(r.id)
          useGame.getState().setRopeLength(v)
        },
      }),
      infoRow('破断張力', r.breakTension != null ? `${fmtN(r.breakTension)} N` : '∞（切れない）', unlocked),
      r.pulleys && r.pulleys.length > 0 ? infoRow('滑車', `${r.pulleys.length} 個`, unlocked) : null,
    ].filter(onlyNull)
    return place(fx, fy, '糸（ロープ）', rows)
  }

  if (kind === 'attractor' || kind === 'charge') {
    const s = world.statics.find((x) => x.id === id)
    if (!s) return null
    // Field sources have no editable lever — they're read-only, so they only show
    // with the 状態パネル (tool-inspect) tool.
    if (!unlocked) return null
    // Attractor / charge sources describe what kind of source they are and what
    // force they produce — the scaled raw numbers (gm, q) alone don't convey that.
    if (s.type === 'attractor') {
      const sc = cam.toScreen(s.position)
      const rows: InspectRow[] = [{ label: '強さ gm', value: fmtN(s.gm) }]
      if (s.surfaceRadius != null) rows.push({ label: '表面半径', value: `${fmtN(s.surfaceRadius)} m` })
      const note =
        '中心に向かって物体を引きつける引力源です。近いほど強く引かれます（距離の2乗に反比例）。' +
        '惑星や星のような重力源で、横向きの初速を与えると周回（軌道）させられます。' +
        (s.surfaceRadius != null ? '表面（円）に触れるとクラッシュします。' : '')
      return place(sc.x, sc.y, '引力源', rows, note)
    }
    if (s.type === 'charge') {
      const sc = cam.toScreen(s.position)
      const positive = s.q >= 0
      const rows: InspectRow[] = [{ label: '電荷 q', value: fmtN(s.q) }]
      if (s.surfaceRadius != null) rows.push({ label: '表面半径', value: `${fmtN(s.surfaceRadius)} m` })
      const note =
        `${positive ? '正(+)' : '負(−)'}の電気を帯びた固定の点電荷です。` +
        '同じ符号の電荷とは反発し、逆符号の電荷とは引き合います（クーロン力・距離の2乗に反比例）。' +
        'ボールの電荷を編集すると引力／斥力を切り替えられます。' +
        (s.surfaceRadius != null ? '表面（円）に触れるとクラッシュします。' : '')
      return place(sc.x, sc.y, positive ? '点電荷 (＋)' : '点電荷 (－)', rows, note)
    }
    return null
  }

  if (kind === 'fluid') {
    const s = world.statics.find((x) => x.id === id)
    if (!s || s.type !== 'fluid') return null
    // No editable lever — read-only, so it needs the 状態パネル tool.
    if (!unlocked) return null
    const rows: InspectRow[] = [
      { label: '密度 ρ', value: `${fmtN(s.density)} kg/m³` },
      { label: '抵抗 b', value: `${fmtN(s.drag)} N·s/m` },
      { label: '水面', value: `y = ${fmtN(s.position.y + s.half.y)} m` },
    ]
    return place(fx, fy, '流体', rows)
  }

  if (kind === 'constantforce') {
    const cf = (world.constantForces ?? []).find((x) => x.id === id)
    if (!cf) return null
    // Editing is gated by the device's *author* flags (not the player's progression):
    // an unlocked axis always shows a slider; a locked one shows a readout (with the
    // inspect tool) or is hidden.
    const mag = Math.hypot(cf.force.x, cf.force.y)
    const angleDeg = (Math.atan2(cf.force.y, cf.force.x) * 180) / Math.PI
    const ball = world.balls.find((b) => b.id === cf.body)
    const select = () => useGame.getState().setSelectedConstantForce(cf.id)
    const rows = [
      leverRow('力の大きさ F', `${fmtN(mag)} N`, !cf.lockMagnitude, unlocked, {
        value: mag,
        min: 0,
        max: CONSTANT_FORCE_MAG_MAX,
        step: 1,
        disabled: !idle,
        apply: (v) => {
          select()
          useGame.getState().setConstantForceParam({ magnitude: v })
        },
      }),
      leverRow('向き θ', `${fmtN(angleDeg)}°`, !cf.lockDirection, unlocked, {
        value: angleDeg,
        min: -180,
        max: 180,
        step: 5,
        disabled: !idle,
        apply: (deg) => {
          select()
          useGame.getState().setConstantForceParam({ angle: (deg * Math.PI) / 180 })
        },
      }),
      ball ? infoRow('加速度 a=F/m', `${fmtN(mag / ball.mass)} m/s²`, unlocked) : null,
    ].filter(onlyNull)
    const note =
      '物体を一定の力で引き続ける装置（定力装置）です。力が一定なので、質量が大きいほど加速度 a=F/m は小さくなります。' +
      (cf.lockMagnitude && cf.lockDirection
        ? 'このシーンでは大きさ・向きとも固定です。'
        : cf.lockMagnitude
          ? 'このシーンでは向きだけ変えられます。'
          : cf.lockDirection
            ? 'このシーンでは大きさだけ変えられます。'
            : '大きさ・向きを編集できます。')
    return place(fx, fy, '定力装置', rows, note)
  }

  if (kind === 'slope') {
    const s = world.statics.find((x) => x.id === id)
    if (!s || s.type !== 'slope' || !isAdjustableSlope(s)) return null
    const lo = Math.min(s.minAngleDeg ?? 0, s.maxAngleDeg ?? 0)
    const hi = Math.max(s.minAngleDeg ?? 0, s.maxAngleDeg ?? 0)
    const deg = slopeAngleDeg(s)
    // Edits act on selectedSlopeId, so select this slope first (like the other cases).
    const select = () => useGame.getState().setSelectedSlope(s.id)
    const rows = [
      leverRow('角度 θ', `${fmtN(deg)}°`, game.editable.slopeAngle, unlocked, {
        value: deg,
        min: lo,
        max: hi,
        step: 1,
        disabled: !idle,
        apply: (v) => {
          select()
          useGame.getState().setSlopeAngle(v)
        },
      }),
      infoRow('アンカー（固定端）', `端${s.pivot ?? 'a'}`, unlocked),
      infoRow('可変範囲', `${Math.round(lo)}°〜${Math.round(hi)}°`, unlocked),
    ].filter(onlyNull)
    return place(fx, fy, '可変斜面', rows, '固定端（アンカー）を中心に、長さそのままで傾きを変えられます。')
  }

  if (kind === 'fieldzone') {
    const s = world.statics.find((x) => x.id === id)
    if (!s || s.type !== 'field') return null
    const ed = game.editable.fieldZone
    const select = () => useGame.getState().setSelectedFieldZone(s.id)
    // E magnitude from the live (overridden) field. `hasE` also stays true once the
    // zone has an eMag override — even an override of 0 zeroes the world vector, but
    // buildWorld restores the authored direction when E is raised again.
    const eMag = s.electricField ? length(s.electricField) : 0
    const hasE = eMag > 1e-9 || game.fieldZoneOverrides[s.id]?.eMag != null
    const waveform = s.oscillation?.waveform ?? 'none'
    const waveName = waveform === 'square' ? '矩形波' : waveform === 'sine' ? '正弦波' : 'なし'
    const rows: (InspectRow | null)[] = []
    if (hasE)
      rows.push(
        leverRow('電場の強さ E', `${fmtN(eMag)} V/m`, ed, unlocked, {
          value: eMag,
          min: 0,
          max: EFIELD_ABS_MAX,
          step: 0.5,
          disabled: !idle,
          apply: (v) => {
            select()
            useGame.getState().setFieldZoneParam({ eMag: v })
          },
        }),
      )
    rows.push(
      leverRow('磁場 Bz', `${fmtN(s.magneticField ?? 0)} T`, ed, unlocked, {
        value: s.magneticField ?? 0,
        min: -BFIELD_ABS_MAX,
        max: BFIELD_ABS_MAX,
        step: 0.25,
        disabled: !idle,
        apply: (v) => {
          select()
          useGame.getState().setFieldZoneParam({ b: v })
        },
      }),
    )
    // Waveform: a choice control when editable, else a read-only name with the tool.
    if (ed)
      rows.push({
        label: '時間変化',
        value: waveName,
        control: {
          kind: 'choice',
          value: waveform,
          options: [
            { value: 'none', label: 'なし' },
            { value: 'sine', label: '正弦' },
            { value: 'square', label: '矩形' },
          ],
          disabled: !idle,
          apply: (w) => {
            select()
            useGame.getState().setFieldZoneParam({ waveform: w as 'none' | FieldWaveform })
          },
        },
      })
    else if (unlocked) rows.push({ label: '時間変化', value: waveName })
    if (s.oscillation) {
      rows.push(
        leverRow('周波数 f', `${fmtN(s.oscillation.frequency)} Hz`, ed, unlocked, {
          value: s.oscillation.frequency,
          min: 0,
          max: FIELD_FREQ_MAX,
          step: 0.1,
          disabled: !idle,
          apply: (v) => {
            select()
            useGame.getState().setFieldZoneParam({ frequency: v })
          },
        }),
      )
      rows.push(
        leverRow('初期位相', `${fmtN((s.oscillation.phase * 180) / Math.PI)}°`, ed, unlocked, {
          value: (s.oscillation.phase * 180) / Math.PI,
          min: 0,
          max: 360,
          step: 5,
          disabled: !idle,
          apply: (deg) => {
            select()
            useGame.getState().setFieldZoneParam({ phase: (deg * Math.PI) / 180 })
          },
        }),
      )
      if (unlocked)
        rows.push({ label: '現在の倍率', value: fmtN(oscillationMultiplier(s.oscillation, world.time)) })
    }
    const note = !unlocked
      ? undefined
      : s.oscillation
        ? `この矩形領域内だけにはたらく電磁場です。場は${waveName}で時間変化し、倍率が±に振れる（向きが反転する）ので、戻ってきた荷電粒子を繰り返し加速できます（サイクロトロンのギャップ）。`
        : 'この矩形領域内だけにE（力 q·E）とB（ローレンツ力で旋回）をあたえる場です。一定（時間変化なし）。荷電ボールだけが影響を受けます。'
    return place(fx, fy, s.oscillation ? '電磁場ゾーン（振動）' : '電磁場ゾーン', rows.filter(onlyNull), note)
  }

  // Field state (empty-background click). The global field levers can be edited right
  // here too (in addition to the editor panel); they apply while running/paused, so
  // there's no idle-only disable. Read-only readouts still need the 状態パネル tool.
  const p = world.params
  const ed = game.editable
  const fieldOut: (InspectRow | null)[] = []
  if (ed.gravity) {
    // Gravity is an ON/OFF toggle (choice) plus a strength nudge (greyed when off).
    fieldOut.push({
      label: '重力',
      value: p.gravityEnabled ? 'ON' : 'OFF',
      control: {
        kind: 'choice',
        value: p.gravityEnabled ? 'on' : 'off',
        options: [
          { value: 'on', label: 'ON' },
          { value: 'off', label: 'OFF' },
        ],
        apply: (w) => useGame.getState().toggleGravity(w === 'on'),
      },
    })
    fieldOut.push({
      label: '重力 強度',
      value: `${fmtN(p.gravityG)} G`,
      control: {
        kind: 'nudge',
        value: p.gravityG,
        min: 0,
        max: caps.gravityMax,
        step: 0.05,
        disabled: !p.gravityEnabled,
        apply: (v) => useGame.getState().setGravityG(v),
      },
    })
  } else if (unlocked) {
    fieldOut.push({ label: '重力', value: p.gravityEnabled ? `${fmtN(p.gravityG)} G` : 'OFF' })
  }
  fieldOut.push(
    leverRow('摩擦 μ', fmtN(p.friction), ed.friction, unlocked, {
      value: p.friction,
      min: 0,
      max: caps.frictionMax,
      step: 0.05,
      apply: (v) => useGame.getState().setFriction(v),
    }),
  )
  fieldOut.push(
    leverRow('空気抵抗 b', fmtN(p.drag ?? 0), ed.drag, unlocked, {
      value: p.drag ?? 0,
      min: 0,
      max: FIELD_DRAG_MAX,
      step: 0.05,
      apply: (v) => useGame.getState().setDrag(v),
    }),
  )
  // Uniform E is a vector — one nudge row per component (preserving the other axis).
  const eField = { x: p.electricField?.x ?? 0, y: p.electricField?.y ?? 0 }
  if (ed.electricField) {
    fieldOut.push({
      label: '電場 Ex',
      value: `${fmtN(eField.x)} V/m`,
      control: {
        kind: 'nudge',
        value: eField.x,
        min: -EFIELD_ABS_MAX,
        max: EFIELD_ABS_MAX,
        step: 0.5,
        apply: (v) => useGame.getState().setElectricField({ x: v, y: eField.y }),
      },
    })
    fieldOut.push({
      label: '電場 Ey',
      value: `${fmtN(eField.y)} V/m`,
      control: {
        kind: 'nudge',
        value: eField.y,
        min: -EFIELD_ABS_MAX,
        max: EFIELD_ABS_MAX,
        step: 0.5,
        apply: (v) => useGame.getState().setElectricField({ x: eField.x, y: v }),
      },
    })
  } else if (unlocked && (eField.x !== 0 || eField.y !== 0)) {
    fieldOut.push({ label: '電場 E', value: `(${fmtN(eField.x)}, ${fmtN(eField.y)})` })
  }
  if (ed.magneticField) {
    fieldOut.push({
      label: '磁場 Bz',
      value: `${fmtN(p.magneticField ?? 0)} T`,
      control: {
        kind: 'nudge',
        value: p.magneticField ?? 0,
        min: -BFIELD_ABS_MAX,
        max: BFIELD_ABS_MAX,
        step: 0.1,
        apply: (v) => useGame.getState().setMagneticField(v),
      },
    })
  } else if (unlocked && p.magneticField) {
    fieldOut.push({ label: '磁場 Bz', value: fmtN(p.magneticField) })
  }
  return place(fx, fy, '場の状態', fieldOut.filter(onlyNull))
}

/**
 * Classify the click then build the popover for that target. Anchors balls/sources
 * beside their object and the rest at the click point. The click always lands on an
 * existing target (or the field), so this never returns null in practice.
 */
function buildInspect(
  game: ReturnType<typeof useGame.getState>,
  cam: Cam,
  px: number,
  py: number,
  rectW: number,
  rectH: number,
): InspectState {
  const key = classifyInspect(game, cam, px, py)
  return (
    inspectForKey(game, cam, key, px, py, rectW, rectH) ??
    inspectForKey(game, cam, 'field', px, py, rectW, rectH)!
  )
}

/** A cheap string fingerprint of what the inspector currently displays, so the
 *  live refresh only pushes to React when the shown content (or anchor) changes. */
function inspectSignature(s: InspectState): string {
  return (
    `${s.key}|${s.title}|${s.note ?? ''}|${Math.round(s.x)}|${Math.round(s.y)}|${s.flip}|${Math.round(s.rectH)}|` +
    // Include each control's disabled flag (and choice selection) so a lock-state
    // change repaints even when the displayed value text is unchanged.
    s.rows
      .map((r) => {
        const c = r.control
        const tag = c ? (c.disabled ? 'd1' : 'd0') + (c.kind === 'choice' ? `#${c.value}` : '') : ''
        return `${r.label}=${r.value}${tag}`
      })
      .join(';')
  )
}

/**
 * Central experiment area. Owns the render/step loop and paints the live world
 * imperatively (bypassing React re-renders for 60fps work). Stepping only
 * happens while status is 'running'; rendering happens every frame so the idle
 * scene and edits are always visible.
 *
 * Pointer interaction has two mutually-exclusive modes:
 *  - Predict mode (status idle): drags draw the predicted trajectory.
 *  - Setup mode (status idle, not predicting): drag the ball to set the initial
 *    position, or the velocity arrow tip to set the initial velocity. A pinned
 *    readout follows the cursor so the player sees the value being set.
 */
export function ExperimentCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)
  const dragRef = useRef<{ kind: 'position' | 'velocity'; pointerId: number } | null>(null)
  // Dragging a spring's fixed anchor along its axis to set the stretch (②). The axis
  // and reference end are captured at grab time so the slide stays purely 1-D.
  const springDragRef = useRef<{
    springId: string
    pointerId: number
    other: Vec2
    axis: Vec2
    restLength: number
  } | null>(null)
  // Which ruler endpoint is being dragged (A-5 measurement tool).
  const rulerDragRef = useRef<{ end: 'a' | 'b'; pointerId: number } | null>(null)
  // Which protractor part is being dragged (arm end aims it; vertex moves it).
  const protractorDragRef = useRef<{ part: 'a' | 'b' | 'vertex'; pointerId: number } | null>(null)
  // Dragging a constant-force device's puller tip to set its force vector (magnitude +
  // direction, capped at 50 N by the store). The selected device's id is captured at grab.
  const cforceDragRef = useRef<{ id: string; pointerId: number } | null>(null)
  // Dragging an adjustable slope's free end around its fixed pivot to set the angle.
  const slopeDragRef = useRef<{ id: string; pointerId: number } | null>(null)
  // View transform (zoom/pan) layered on the stage's default camera frame.
  const viewRef = useRef<ViewTransform>({ ...IDENTITY_VIEW })
  const panRef = useRef<{ pointerId: number; last: Vec2 } | null>(null)
  // Right-click-to-inspect (#6): a popover describing the clicked object / field.
  // A ref mirrors the state so the imperative loop can force-close it on run start.
  const [inspect, setInspect] = useState<InspectState | null>(null)
  const inspectRef = useRef<InspectState | null>(null)

  // Reset the view whenever a new stage loads (its default frame takes over).
  const stageId = useGame((s) => s.stage.id)
  useEffect(() => {
    viewRef.current = { zoom: 1, pan: { x: 0, y: 0 } }
  }, [stageId])

  // While paused (一時停止中のみ), the keyboard ← / → scrub the timeline one recorded
  // sample at a time, and any mouse click/drag blurs the touched control. The blur
  // is what lets the arrows reliably reach the timeline: a button/slider/select the
  // player just touched keeps focus and would otherwise swallow ←/→. Both are gated
  // to the paused state and the timeline tool being owned, so they never interfere
  // with a running sim or a stage where scrubbing isn't unlocked. Reads state via
  // getState so the listeners mount once (no churn on every status/scrub change).
  useEffect(() => {
    const isTextEntry = (el: Element | null): boolean => {
      if (!el) return false
      if ((el as HTMLElement).isContentEditable) return true
      if (el.tagName === 'TEXTAREA') return true
      return (
        el.tagName === 'INPUT' &&
        /^(text|number|search|email|url|tel|password)$/i.test((el as HTMLInputElement).type)
      )
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      const s = useGame.getState()
      if (s.status !== 'paused' || s.scrubMax <= 0 || !isToolUnlocked('tool-timeline')) return
      if (isTextEntry(document.activeElement)) return // never hijack text editing
      e.preventDefault() // also cancels a focused range/select consuming the arrow
      const cur = s.scrubIndex ?? s.scrubMax
      s.setScrubIndex(cur + (e.key === 'ArrowRight' ? 1 : -1)) // setScrubIndex clamps
    }
    const onPointerUp = () => {
      if (useGame.getState().status !== 'paused') return
      const el = document.activeElement as HTMLElement | null
      // Drop focus once the interaction is committed (pointerup fires after a click
      // or slider drag, and onClick handlers don't need focus, so nothing is lost).
      // Leave <select> alone — blurring it would close its just-opened native menu;
      // the arrow handler's preventDefault already keeps ←/→ on the timeline there.
      if (el && el !== document.body && el.tagName !== 'SELECT' && !isTextEntry(el)) el.blur()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerup', onPointerUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerup', onPointerUp)
    }
  }, [])

  // The inspector is a snapshot for one stage, shown only while stopped: hide it
  // once the stage changes or a run starts (derived — needs no effect to clear).
  const status = useGame((s) => s.status)
  const visibleInspect =
    inspect && inspect.stageId === stageId && status !== 'running' ? inspect : null
  // Right-click opens the inspector: editing owned levers is always available, while
  // the read-only state readout needs the 状態パネル tool. Hint when either applies.
  const inspectUnlocked = useToolUnlocked('tool-inspect')
  const editable = useGame((s) => s.editable)
  // Any lever editable via right-click: per-object (on the object) or global (on the
  // background) — both are now editable in the inspector popover.
  const canEditByRightClick =
    editable.mass ||
    editable.restitution ||
    editable.charge ||
    editable.springK ||
    editable.ropeLength ||
    editable.fieldZone ||
    editable.initialVelocity ||
    editable.initialPosition ||
    editable.gravity ||
    editable.friction ||
    editable.drag ||
    editable.electricField ||
    editable.magneticField

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const fit = () => {
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.round(canvas.clientWidth * dpr)
      canvas.height = Math.round(canvas.clientHeight * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(canvas)

    // --- Camera frame (#7 follow + #2 smoothing) -------------------------
    // In a ball reference frame the camera centres on that ball; otherwise the
    // stage's default frame. Only the centre ever changes — metersWide is always
    // the stage default (zoom/pan from the view transform layers on top).
    //
    // Idle vs. run: during a run the camera tracks the ball's *live* position
    // (continuous follow). While idle it centres on the ball *as it was when the
    // frame was selected* and then holds — switching the frame still moves the
    // camera (the request), but it must not chase the live position, or a setup
    // drag of that ball would feed back through the cursor→world mapping and run
    // away. The idle→run handover is itself an eased transition.
    //
    // Smoothing (#2): the centre tracks the target exactly while following the
    // same body (zero steady-state lag), but a *transition* (frame switch — even
    // at idle — or the idle→run handover) is eased: the jump is absorbed into an
    // offset that decays to zero with time-constant CAMERA_TAU, so the camera
    // glides instead of snapping.
    const CAMERA_TAU = 0.25 // s
    type Game = ReturnType<typeof useGame.getState>
    // The live centre the camera wants: the reference ball's current position,
    // or the stage centre in the ground frame.
    const liveCenterOf = (game: Game): Vec2 => {
      if (!game.referenceFrameId) return game.stage.camera.center
      const ref = game.world.balls.find((b) => b.id === game.referenceFrameId)
      return ref ? ref.position : game.stage.camera.center
    }
    // Follow identity, including the run/idle phase so that entering a frame (at
    // idle, on switch) and the idle→run handover are both eased transitions.
    const followKeyOf = (game: Game) =>
      game.referenceFrameId
        ? `${game.referenceFrameId}:${game.status === 'idle' ? 'idle' : 'run'}`
        : 'ground'

    // Easing state, advanced once per render frame; reader below shares the
    // result so hit-testing matches what's drawn mid-transition.
    let renderCenter: Vec2 | null = null
    let jumpOffset: Vec2 = { x: 0, y: 0 }
    let lastTs = performance.now()
    let prevFollowKey = ''
    let stageKey = -1
    // Held ball centre while idle in a ball frame (captured on switch), so the
    // camera doesn't chase a ball being dragged. Null during a run / ground frame.
    let idleSnapshot: Vec2 | null = null

    const isIdleFrame = (game: Game) => game.status === 'idle' && !!game.referenceFrameId
    // The centre to ease toward this frame: the fixed snapshot while idle in a
    // ball frame, the live centre otherwise.
    const targetCenterOf = (game: Game): Vec2 =>
      isIdleFrame(game) ? (idleSnapshot ?? liveCenterOf(game)) : liveCenterOf(game)

    const stepCameraCenter = (game: Game, now: number): Vec2 => {
      const key = followKeyOf(game)
      // Snap on first frame or stage change (don't ease from a stale centre).
      if (renderCenter == null || stageKey !== game.stage.id) {
        stageKey = game.stage.id
        prevFollowKey = key
        jumpOffset = { x: 0, y: 0 }
        lastTs = now
        idleSnapshot = isIdleFrame(game) ? { ...liveCenterOf(game) } : null
        renderCenter = { ...targetCenterOf(game) }
        return renderCenter
      }
      // A follow transition (frame switch — including at idle — or the idle→run
      // handover): snapshot the ball for an idle frame, then keep the rendered
      // centre continuous by absorbing the jump into the decaying offset.
      if (key !== prevFollowKey) {
        idleSnapshot = isIdleFrame(game) ? { ...liveCenterOf(game) } : null
        const t = targetCenterOf(game)
        jumpOffset = { x: renderCenter.x - t.x, y: renderCenter.y - t.y }
        prevFollowKey = key
      }
      const target = targetCenterOf(game)
      const dt = Math.max(0, (now - lastTs) / 1000)
      lastTs = now
      const decay = Math.exp(-dt / CAMERA_TAU)
      jumpOffset = { x: jumpOffset.x * decay, y: jumpOffset.y * decay }
      if (Math.abs(jumpOffset.x) < 1e-4 && Math.abs(jumpOffset.y) < 1e-4) {
        jumpOffset = { x: 0, y: 0 }
      }
      renderCenter = { x: target.x + jumpOffset.x, y: target.y + jumpOffset.y }
      return renderCenter
    }

    const frameWith = (game: Game, center: Vec2) =>
      effectiveFrame({ center, metersWide: game.stage.camera.metersWide }, viewRef.current)
    // Read-only frame for hit-testing (uses the last eased centre; no easing step).
    const frameRead = (game: Game) => frameWith(game, renderCenter ?? targetCenterOf(game))

    // Fingerprint of the inspector's last-pushed content; the live refresh diffs
    // against it so it only calls setInspect when the shown numbers change.
    let lastInspectSig = ''

    const loop = createLoop(
      () => {
        const game = useGame.getState()
        if (game.status === 'running') game.tick()
      },
      () => {
        const game = useGame.getState()
        // Force-close the inspector once the run is underway (#6).
        if (game.status === 'running' && inspectRef.current) {
          inspectRef.current = null
          lastInspectSig = ''
          setInspect(null)
        }
        // Before the run, populate each ball's free-body / acceleration vectors for
        // the current setup pose so they respond to parameter, position and
        // velocity edits live, before pressing run (#1, #2). The first real step
        // overwrites these display fields, so determinism is unaffected. Also run it
        // while a ball's inspector is open so its force / net / acceleration rows
        // stay current even with those overlays toggled off.
        if (
          game.status === 'idle' &&
          (game.observation.force ||
            game.observation.acceleration ||
            inspectRef.current?.key.startsWith('ball:'))
        ) {
          previewForces(game.world)
        }
        const editing = game.status === 'idle' && !game.predicting
        const ball = selectedBall(game)

        // Pinned coordinate/velocity readout while a handle is being dragged.
        let dragHint: RenderOptions['dragHint'] = null
        // Angle of the initial-velocity vs. horizontal while aiming the launch.
        let velocityAngle: RenderOptions['velocityAngle']
        const drag = dragRef.current
        if (drag && ball) {
          if (drag.kind === 'position') {
            dragHint = {
              world: ball.position,
              text: `(${ball.position.x.toFixed(2)}, ${ball.position.y.toFixed(2)}) m`,
            }
          } else {
            dragHint = {
              world: velocityHandleWorld(ball.position, ball.velocity),
              text: `初速 (${ball.velocity.x.toFixed(1)}, ${ball.velocity.y.toFixed(1)}) m/s`,
            }
            velocityAngle = { origin: ball.position, vector: ball.velocity }
          }
        }
        // While sliding a spring anchor, pin a readout of the resulting stretch at the peg.
        const sdrag = springDragRef.current
        if (sdrag) {
          const sp = (game.world.springs ?? []).find((x) => x.id === sdrag.springId)
          const end = sp ? ('anchor' in sp.a ? 'a' : 'anchor' in sp.b ? 'b' : null) : null
          const aw = sp ? springEndWorld(sp.a, game.world) : null
          const bw = sp ? springEndWorld(sp.b, game.world) : null
          const anchorW = sp && end ? springEndWorld(sp[end], game.world) : null
          if (sp && aw && bw && anchorW) {
            const s = length(sub(bw, aw)) - sp.restLength
            dragHint = { world: anchorW, text: `伸び ${s >= 0 ? '+' : ''}${s.toFixed(2)} m` }
          }
        }
        // While dragging a constant-force device's tip, show the angle from horizontal
        // (as the velocity-vector drag does), anchored at the string's body end.
        const cfdrag = cforceDragRef.current
        if (cfdrag) {
          const cf = (game.world.constantForces ?? []).find((c) => c.id === cfdrag.id)
          const seg = cf ? constantForceSegmentWorld(game.world, cf) : null
          if (cf && seg) velocityAngle = { origin: seg.start, vector: cf.force }
        }

        // Reference frame (A-4): subtract the chosen body's velocity/acceleration
        // from the kinematic overlays so motion is shown relative to it.
        const refBall = game.referenceFrameId
          ? game.world.balls.find((b) => b.id === game.referenceFrameId)
          : undefined

        // Timeline scrub (A-2): preview every ball at the scrub index, each with
        // its recorded velocity/acceleration/force vectors (#4, #5).
        let scrubSamples: RenderOptions['scrubSamples']
        if (game.scrubIndex != null) {
          const idx = game.scrubIndex
          const all = game.liveSeriesAll
          const out: NonNullable<RenderOptions['scrubSamples']> = []
          for (let i = 0; i < all.length; i++) {
            const s = all[i][idx]
            if (s)
              out.push({
                position: { x: s.x, y: s.y },
                velocity: { x: s.vx, y: s.vy },
                acceleration: { x: s.ax, y: s.ay },
                forces: s.forces,
                t: s.t,
              })
          }
          if (out.length) scrubSamples = out
        }

        // Clear-celebration burst: a brief flourish at the spot the run cleared.
        // The run is not stopped on a clear, so this just marks the moment.
        let clearBurst: RenderOptions['clearBurst']
        if (game.clearEffect) {
          const age = (performance.now() - game.clearEffect.at) / 1000
          if (age <= CLEAR_BURST_DURATION) clearBurst = { age, origin: game.clearEffect.origin }
        }

        // Failure / break flourishes (#4 hazard explosion, #5 rope dangle, #6 wall
        // shatter): turn each stored effect's wall-clock timestamp into an age and
        // drop the faded ones.
        const nowMs = performance.now()
        let failBurst: RenderOptions['failBurst']
        if (game.failEffect) {
          const age = (nowMs - game.failEffect.at) / 1000
          if (age <= HAZARD_BURST_DURATION) failBurst = { age, origin: game.failEffect.origin }
        }
        const ropeBreaks = game.ropeBreakEffects
          .map((e) => ({ id: e.id, age: (nowMs - e.at) / 1000 }))
          .filter((e) => e.age <= ROPE_BREAK_DURATION)
        const wallBreaks = game.wallBreakEffects
          .map((e) => ({ age: (nowMs - e.at) / 1000, origin: e.origin, dir: e.dir }))
          .filter((e) => e.age <= WALL_SHATTER_DURATION)

        renderWorld(ctx, game.world, {
          frame: frameWith(game, stepCameraCenter(game, performance.now())),
          observation: game.observation,
          overlays: game.overlayVisible,
          ballDisplay: game.ballDisplay,
          forceView: game.forceView,
          actualPath: game.liveSeries,
          trails: game.liveTrails,
          // Tools are coin-shop products: gate the actual render too (not just the
          // toggle chip) so a default-on flag like the trajectory trail can't draw
          // before it's bought. Sandbox unlocks all.
          showTrajectory: game.overlayVisible.trajectory && isToolUnlocked('tool-trajectory'),
          showGrid: game.gridVisible,
          strobe: game.strobe && isToolUnlocked('tool-strobe'),
          referenceVelocity: refBall?.velocity,
          referenceAcceleration: refBall?.acceleration,
          scrubSamples,
          clearBurst,
          failBurst,
          ropeBreaks: ropeBreaks.length ? ropeBreaks : undefined,
          wallBreaks: wallBreaks.length ? wallBreaks : undefined,
          ruler:
            game.rulerActive && isToolUnlocked('tool-ruler') ? (game.ruler ?? undefined) : undefined,
          protractor:
            game.protractorActive && isToolUnlocked('tool-protractor')
              ? (game.protractor ?? undefined)
              : undefined,
          velocityAngle,
          predictedPath: game.predictedPath,
          // Placement affordances follow the selection: with no ball selected
          // (background click) there is nothing to place, so the range/handles hide.
          placementRange:
            editing && game.editable.initialPosition && game.selectedBallId
              ? game.stage.positionRange
              : undefined,
          // Reachable region of a tethered ball's centre (rope disk / rod circle),
          // so the player sees where the distance constraint lets it be placed.
          placementTethers:
            editing && game.editable.initialPosition && game.selectedBallId
              ? tetherConstraints(game.world, game.selectedBallId)
              : undefined,
          editingPosition: editing && game.editable.initialPosition,
          // Initial-velocity editing is only offered in the ground frame (#7):
          // aiming a launch vector inside a moving frame would be confusing.
          editingVelocity:
            editing &&
            game.editable.initialVelocity &&
            game.observation.velocity &&
            game.referenceFrameId == null,
          dragHint,
          selectedBallId: game.selectedBallId,
          // Highlight the field zone the player has clicked to edit (fieldZone lever).
          selectedFieldZoneId: game.editable.fieldZone ? game.selectedFieldZoneId : null,
          // Highlight the constant-force device the player has clicked to edit (定力装置)
          // — only while it's the active panel target, so the highlight + tip handle
          // clear when another object is selected.
          selectedConstantForceId:
            game.selectedKind === 'constantForce' ? game.selectedConstantForceId : null,
          // Highlight the left-click-selected spring (thicker/brighter coil).
          selectedSpringId: game.selectedKind === 'spring' ? game.selectedSpringId : null,
          // Highlight the selected adjustable slope; the ○ free-end grab handle shows
          // only when the player owns the slopeAngle lever (the angle readout always does).
          selectedSlopeId: game.selectedKind === 'slope' ? game.selectedSlopeId : null,
          slopeAngleEditable: game.editable.slopeAngle,
          // Mass + initial-speed labels on each ball before the run starts.
          setupLabels: game.status === 'idle',
          // Push the force legend below the floating exit-fullscreen button.
          immersive: game.immersive,
        })

        // Keep the right-click inspector's numbers live: re-derive its rows from the
        // current world each frame so editing a parameter (mass / initial velocity /
        // the field…) updates the open panel in place, instead of staying frozen at
        // the snapshot taken when it was opened. Only push to React when the shown
        // content actually changes (signature diff) to avoid per-frame setState; the
        // panel auto-closes if its target is gone (e.g. a rope that snapped).
        const cur = inspectRef.current
        if (cur && game.status !== 'running') {
          const cam = makeCamera(frameRead(game), canvas.clientWidth, canvas.clientHeight)
          const next = inspectForKey(
            game,
            cam,
            cur.key,
            cur.x,
            cur.y,
            canvas.clientWidth,
            canvas.clientHeight,
          )
          if (!next) {
            inspectRef.current = null
            lastInspectSig = ''
            setInspect(null)
          } else {
            const sig = inspectSignature(next)
            if (sig !== lastInspectSig) {
              lastInspectSig = sig
              inspectRef.current = next
              setInspect(next)
            }
          }
        }
      },
      () => useGame.getState().playbackSpeed,
    )
    loop.start()

    // --- Pointer geometry -------------------------------------------------
    const cursorOf = (e: PointerEvent | WheelEvent, rect: DOMRect): Vec2 => ({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    })
    const camOf = (rect: DOMRect) =>
      makeCamera(frameRead(useGame.getState()), rect.width, rect.height)
    const toWorld = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      return camOf(rect).toWorld(cursorOf(e, rect))
    }
    const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by)
    const startPan = (e: PointerEvent) => {
      panRef.current = { pointerId: e.pointerId, last: cursorOf(e, canvas.getBoundingClientRect()) }
      canvas.setPointerCapture(e.pointerId)
    }

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      const game = useGame.getState()
      // A left-click anywhere on the canvas (i.e. outside the popover, which is a
      // separate element) dismisses the inspector (#6).
      if (inspectRef.current) {
        inspectRef.current = null
        lastInspectSig = ''
        setInspect(null)
      }

      // Ruler endpoints (A-5) take top priority while the tool is active, so the
      // ball-edit / pan gestures stay available everywhere else on the canvas.
      if (game.rulerActive && game.ruler) {
        const rect = canvas.getBoundingClientRect()
        const cam = camOf(rect)
        const px = e.clientX - rect.left
        const py = e.clientY - rect.top
        for (const end of ['a', 'b'] as const) {
          const sp = cam.toScreen(game.ruler[end])
          if (dist(px, py, sp.x, sp.y) <= GRAB_PX) {
            rulerDragRef.current = { end, pointerId: e.pointerId }
            canvas.setPointerCapture(e.pointerId)
            return
          }
        }
      }

      // Protractor parts (arms then vertex) take the next priority while active.
      if (game.protractorActive && game.protractor) {
        const rect = canvas.getBoundingClientRect()
        const cam = camOf(rect)
        const px = e.clientX - rect.left
        const py = e.clientY - rect.top
        for (const part of ['a', 'b', 'vertex'] as const) {
          const sp = cam.toScreen(game.protractor[part])
          if (dist(px, py, sp.x, sp.y) <= GRAB_PX) {
            protractorDragRef.current = { part, pointerId: e.pointerId }
            canvas.setPointerCapture(e.pointerId)
            return
          }
        }
      }

      // Predict mode: left-drag draws the predicted path.
      if (game.predicting) {
        drawingRef.current = true
        game.clearPrediction()
        game.addPredictionPoint(toWorld(e))
        canvas.setPointerCapture(e.pointerId)
        return
      }

      // Setup mode (idle): grab an initial-condition handle if the pointer is on one.
      if (game.status === 'idle') {
        const rect = canvas.getBoundingClientRect()
        const cam = camOf(rect)
        const px = e.clientX - rect.left
        const py = e.clientY - rect.top

        // The selected ball's velocity handle wins over (re)selecting a body, so
        // dragging that small marker is never hijacked by a body (e.g. a wide block)
        // the marker happens to sit over. Only grabbable in the ground frame (#7).
        const selected = selectedBall(game)
        if (
          selected &&
          game.editable.initialVelocity &&
          game.observation.velocity &&
          game.referenceFrameId == null
        ) {
          const hs = cam.toScreen(velocityHandleWorld(selected.position, selected.velocity))
          if (dist(px, py, hs.x, hs.y) <= GRAB_PX) {
            dragRef.current = { kind: 'velocity', pointerId: e.pointerId }
            canvas.setPointerCapture(e.pointerId)
            return
          }
        }

        // A spring's fixed anchor (peg) can be grabbed and slid along the spring axis
        // to set the stretch (②) — gated by the spring-editing lever. Checked before
        // body selection so a peg sitting over a block still grabs.
        if (game.editable.springK) {
          let grabbed = false
          for (const sp of game.world.springs ?? []) {
            if (sp.lockStretch) continue // author pinned this anchor
            const end = 'anchor' in sp.a ? 'a' : 'anchor' in sp.b ? 'b' : null
            if (!end) continue
            const anchorW = springEndWorld(sp[end], game.world)
            const otherW = springEndWorld(end === 'a' ? sp.b : sp.a, game.world)
            if (!anchorW || !otherW) continue
            const as = cam.toScreen(anchorW)
            if (dist(px, py, as.x, as.y) > GRAB_PX) continue
            const d = sub(anchorW, otherW)
            const dl = length(d)
            springDragRef.current = {
              springId: sp.id,
              pointerId: e.pointerId,
              other: otherW,
              axis: dl > 1e-6 ? scale(d, 1 / dl) : vec(1, 0),
              restLength: sp.restLength,
            }
            game.selectSpring(sp.id) // also switches the panel to spring mode + highlights
            canvas.setPointerCapture(e.pointerId)
            grabbed = true
            break
          }
          if (grabbed) return
        }

        // The selected constant-force device's puller tip — drag to set its force
        // vector (distance = magnitude, angle = direction), within the 50 N cap. Author-
        // gated (not progression): only grabbable when at least one axis is unlocked.
        // Checked before body selection so the tip isn't hijacked by a body behind it.
        const selCf = game.selectedConstantForceId
          ? (game.world.constantForces ?? []).find((c) => c.id === game.selectedConstantForceId)
          : undefined
        if (selCf && (!selCf.lockMagnitude || !selCf.lockDirection)) {
          const seg = constantForceSegmentWorld(game.world, selCf)
          if (seg) {
            const ts = cam.toScreen(seg.end)
            if (dist(px, py, ts.x, ts.y) <= GRAB_PX) {
              cforceDragRef.current = { id: selCf.id, pointerId: e.pointerId }
              game.setSelectedConstantForce(selCf.id)
              canvas.setPointerCapture(e.pointerId)
              return
            }
          }
        }

        // An adjustable slope's free end (the ○ handle) — drag it around the fixed
        // pivot to set the angle (length stays constant). Gated by the slopeAngle lever
        // and checked before body selection so the handle isn't hijacked by a body.
        if (game.editable.slopeAngle) {
          let grabbed = false
          for (const s of game.world.statics) {
            if (s.type !== 'slope' || !isAdjustableSlope(s)) continue
            const fs = cam.toScreen(slopeFree(s))
            if (dist(px, py, fs.x, fs.y) > GRAB_PX) continue
            slopeDragRef.current = { id: s.id, pointerId: e.pointerId }
            game.selectSlope(s.id) // switches the panel to slope mode + highlights
            canvas.setPointerCapture(e.pointerId)
            grabbed = true
            break
          }
          if (grabbed) return
        }

        // Otherwise a click directly on a body selects it (the editor/handle target).
        // A polygon is matched by its drawn outline, not the bounding circle, so a
        // click near (but outside) a wide block does not grab it. A click that misses
        // every body clears the selection (the deselect gesture) — panning still works
        // on a drag; a plain background click just lets go of the selected ball.
        const hit = game.world.balls.find((b) => bodyHit(b, cam, px, py))
        if (hit) {
          if (hit.id !== game.selectedBallId) game.setSelectedBall(hit.id)
        } else {
          // No ball under the cursor: clicking a spring's coil line selects that spring
          // (panel → spring mode); clicking empty space returns to the background field.
          const sp = game.editable.springK ? springLineAt(game.world, cam, px, py) : undefined
          if (sp) game.selectSpring(sp.id)
          else if (game.selectedBallId != null || game.selectedKind !== 'field') game.setSelectedBall(null)
        }

        const ball = selectedBall(useGame.getState())
        if (ball) {
          if (game.editable.initialPosition) {
            if (bodyHit(ball, cam, px, py)) {
              dragRef.current = { kind: 'position', pointerId: e.pointerId }
              canvas.setPointerCapture(e.pointerId)
              return
            }
          }
        }

        // Click inside a field zone selects it for editing (the fieldZone lever).
        // Selection is non-destructive, so we still fall through to pan/drag below.
        if (game.editable.fieldZone) {
          const w = toWorld(e)
          const zone = game.world.statics.find(
            (s) => s.type === 'field' && Math.abs(w.x - s.position.x) <= s.half.x && Math.abs(w.y - s.position.y) <= s.half.y,
          )
          if (zone && zone.id !== game.selectedFieldZoneId) game.setSelectedFieldZone(zone.id)
        }

        // Click on a constant-force device's string selects it for editing (定力装置).
        // No progression gate — selectability is independent of the player's abilities.
        const cfHit = (game.world.constantForces ?? []).find((cf) => {
          const seg = constantForceSegmentWorld(game.world, cf)
          if (!seg) return false
          const a = cam.toScreen(seg.start)
          const b = cam.toScreen(seg.end)
          return distToSeg(px, py, a.x, a.y, b.x, b.y) <= HIT_PX
        })
        // Always (re)select on a hit: setSelectedConstantForce no-ops only when this
        // device is *already* the active panel target, so this also switches the panel
        // back to it after another object had been selected.
        if (cfHit) game.setSelectedConstantForce(cfHit.id)

        // Click on an adjustable slope's line selects it for editing (panel → slope
        // mode). Gated by the slopeAngle lever; non-destructive, so we fall through.
        if (game.editable.slopeAngle) {
          const slopeHit = game.world.statics.find((s) => {
            if (s.type !== 'slope' || !isAdjustableSlope(s)) return false
            const a = cam.toScreen(s.a)
            const b = cam.toScreen(s.b)
            return distToSeg(px, py, a.x, a.y, b.x, b.y) <= HIT_PX
          })
          if (slopeHit && (game.selectedKind !== 'slope' || slopeHit.id !== game.selectedSlopeId))
            game.selectSlope(slopeHit.id)
        }
      }

      // Empty background (or while running): left-drag pans the view.
      startPan(e)
    }

    const onMove = (e: PointerEvent) => {
      // Ruler endpoint drag (A-5): move the grabbed end to the cursor.
      const rdrag = rulerDragRef.current
      if (rdrag) {
        const game = useGame.getState()
        if (game.ruler) game.setRuler({ ...game.ruler, [rdrag.end]: toWorld(e) })
        return
      }
      // Protractor drag: an arm end follows the cursor (free aim); the vertex
      // translates the whole instrument (arms move with it).
      const pdrag = protractorDragRef.current
      if (pdrag) {
        const game = useGame.getState()
        const p = game.protractor
        if (p) {
          const w = toWorld(e)
          if (pdrag.part === 'vertex') {
            const d = sub(w, p.vertex)
            game.setProtractor({ vertex: w, a: add(p.a, d), b: add(p.b, d) })
          } else {
            game.setProtractor({ ...p, [pdrag.part]: w })
          }
        }
        return
      }
      // Spring-anchor drag (②): project the cursor onto the captured spring axis and
      // turn the signed distance from the reference end into a stretch.
      const sdrag = springDragRef.current
      if (sdrag) {
        const game = useGame.getState()
        const w = toWorld(e)
        const t = (w.x - sdrag.other.x) * sdrag.axis.x + (w.y - sdrag.other.y) * sdrag.axis.y
        game.setSelectedSpring(sdrag.springId)
        game.setSpringStretch(t - sdrag.restLength)
        return
      }
      // Constant-force tip drag: the cursor sets the pull vector — direction =
      // (cursor − body centre)̂, magnitude = how far the tip is dragged out (inverting
      // the string-length encoding so the puller tracks the cursor). The store clamps
      // the magnitude to the 50 N cap and honours the device's author lock flags.
      const cfdrag = cforceDragRef.current
      if (cfdrag) {
        const game = useGame.getState()
        const cf = (game.world.constantForces ?? []).find((c) => c.id === cfdrag.id)
        const ball = cf ? game.world.balls.find((b) => b.id === cf.body) : undefined
        if (cf && ball) {
          const w = toWorld(e)
          const vx = w.x - ball.position.x
          const vy = w.y - ball.position.y
          const d = Math.hypot(vx, vy)
          if (d > 1e-6) {
            const off = bodyEdgeOffset(ball, { x: vx, y: vy })
            const mag = (d - Math.hypot(off.x, off.y) - CFORCE_LEN_BASE) / CFORCE_LEN_PER_N
            game.setSelectedConstantForce(cf.id)
            game.setConstantForceParam({ magnitude: mag, angle: Math.atan2(vy, vx) })
          }
        }
        return
      }
      // Adjustable-slope free-end drag: the angle from the fixed pivot to the cursor
      // sets the slope's tilt (the store clamps it to the authored range and keeps the
      // length constant by rewriting the free end).
      const sldrag = slopeDragRef.current
      if (sldrag) {
        const game = useGame.getState()
        const s = game.world.statics.find((x) => x.id === sldrag.id && x.type === 'slope') as
          | Slope
          | undefined
        if (s) {
          const pivot = slopePivot(s)
          const w = toWorld(e)
          const deg = (Math.atan2(w.y - pivot.y, w.x - pivot.x) * 180) / Math.PI
          game.setSelectedSlope(s.id)
          game.setSlopeAngle(deg)
        }
        return
      }
      // Background-drag panning: shift the view by the world distance the cursor moved.
      const pan = panRef.current
      if (pan) {
        const rect = canvas.getBoundingClientRect()
        const now = cursorOf(e, rect)
        const cam = camOf(rect)
        viewRef.current = panViewBy(viewRef.current, sub(cam.toWorld(now), cam.toWorld(pan.last)))
        pan.last = now
        return
      }
      if (drawingRef.current) {
        useGame.getState().addPredictionPoint(toWorld(e))
        return
      }
      const drag = dragRef.current
      if (!drag) return
      const game = useGame.getState()
      const ball = selectedBall(game)
      if (!ball) return
      const world = toWorld(e)
      if (drag.kind === 'position') {
        game.setInitialPosition(world)
      } else {
        // Cursor offset from the ball maps to velocity (inverse of the arrow scale).
        game.setInitialVelocity(scale(sub(world, ball.position), 1 / VEL_WORLD_PER_MS))
      }
    }

    const onUp = (e: PointerEvent) => {
      drawingRef.current = false
      dragRef.current = null
      springDragRef.current = null
      rulerDragRef.current = null
      protractorDragRef.current = null
      cforceDragRef.current = null
      slopeDragRef.current = null
      panRef.current = null
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
    }

    // Right-click opens the inspector popover for whatever is under the cursor —
    // a ball / spring / rope, or the field state on empty background (#6). Disabled
    // while a run is underway. preventDefault suppresses the native context menu.
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault()
      const game = useGame.getState()
      if (game.status === 'running') return
      // Refresh the setup pose's forces so the ball inspector's force / net /
      // acceleration rows are current at idle (#3); a stopped run keeps its values.
      if (game.status === 'idle') previewForces(game.world)
      const rect = canvas.getBoundingClientRect()
      const built = buildInspect(
        game,
        camOf(rect),
        e.clientX - rect.left,
        e.clientY - rect.top,
        rect.width,
        rect.height,
      )
      // Editing is always available for owned levers; the read-only physics readout
      // needs the 状態パネル tool. If neither applies (no editable lever here and the
      // tool isn't owned), the popover has nothing to show, so don't open it.
      if (built.rows.length === 0 && !built.note) return
      inspectRef.current = built
      lastInspectSig = inspectSignature(built)
      setInspect(built)
    }

    // Mouse-wheel zoom, anchored at the cursor.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const factor = wheelZoomFactor(e.deltaY, e.deltaMode, rect.height)
      viewRef.current = zoomViewAt(
        viewRef.current,
        useGame.getState().stage.camera,
        cursorOf(e, rect),
        rect.width,
        rect.height,
        factor,
      )
    }

    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('contextmenu', onContextMenu)

    return () => {
      loop.stop()
      ro.disconnect()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('contextmenu', onContextMenu)
    }
  }, [])

  const predicting = useGame((s) => s.predicting)
  const canSetup = useGame(
    (s) => s.status === 'idle' && (s.editable.initialPosition || s.editable.initialVelocity),
  )
  const cursor = predicting ? 'crosshair' : canSetup ? 'move' : 'default'

  return (
    <div className="relative h-full w-full">
      <canvas
        ref={canvasRef}
        className="h-full w-full rounded-lg border bg-card"
        style={{ cursor, touchAction: 'none' }}
      />
      <OverlayToggles />
      <CanvasViewTools />
      <InspectPanel
        data={visibleInspect}
        onClose={() => {
          inspectRef.current = null
          setInspect(null)
        }}
      />
      {/* Bottom-right so it never overlaps the force legend (top-right). Lifted
          above the transport dock (normal view) / immersive transport bar, both
          of which occupy the canvas bottom edge. */}
      <div className="absolute bottom-[4.5rem] right-2 flex flex-col items-end gap-1">
        {(inspectUnlocked || canEditByRightClick) && (
          <span className="rounded bg-card/80 px-2 py-0.5 text-[11px] text-muted-foreground shadow-sm">
            {inspectUnlocked
              ? canEditByRightClick
                ? 'オブジェクトや背景を右クリックで状態確認・パラメータ編集ができます'
                : 'オブジェクトや背景を右クリックで状態を確認できます'
              : 'オブジェクトや背景を右クリックでパラメータを編集できます'}
          </span>
        )}
        <button
          type="button"
          onClick={() => (viewRef.current = { zoom: 1, pan: { x: 0, y: 0 } })}
          className="rounded-md border bg-card/90 px-2 py-1 text-xs text-muted-foreground shadow-sm hover:bg-card"
          title="ホイールで拡大縮小・背景を左ドラッグで移動・クリックで表示を初期化"
        >
          ⤢ 表示リセット
        </button>
      </div>
    </div>
  )
}
