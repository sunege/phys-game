import { useEffect, useRef } from 'react'
import { add, arcSpan, bodyEdgeOffset, clone, closestOnPoly, isConvexPolygon, step, sub, type Arc, type ArcConnection, type Ball, type Rope, type Spring, type SpringEnd, type Vec2 } from '@/engine'
import { observationFromLevel, type Range2, type StageData } from '@/stages'
import { makeCamera, type Camera } from '@/render/camera'
import {
  effectiveFrame,
  panViewBy,
  wheelZoomFactor,
  zoomViewAt,
  type ViewTransform,
} from '@/render/view'
import { CFORCE_LEN_BASE, CFORCE_LEN_PER_N, constantForceSegmentWorld, renderWorld } from '@/render/renderer'
import { drawAngleFromHorizontal, type Protractor } from '@/render/overlays'
import { createLoop } from '@/sim/loop'
import { InspectPanel, type InspectState } from '@/components/InspectPanel'
import type { EditorInspectTarget } from './inspect-rows'
import type { World } from '@/engine'
import {
  buildWorld,
  endAttachWorld,
  moveRopePulley,
  nearestRopeSegment,
  resolveArcConnections,
  retautRope,
  retautRopesForBall,
  setConnectorAttach,
  type Selection,
} from './doc'
import { dist, distToArc, distToPolygon, distToSegment, pickArcAnchor, pointInPolygon, pointInRect, rectFromCorners, snapTo, wallCornerPos, wallEdgeLine } from './geometry'

/** Pixel radius within which a pointer-down grabs a handle. */
const GRAB_PX = 14
const SEL = '#6366f1'

/** Hit-test a live (test-run) ball against a screen point — a circle by its radius,
 *  a polygon by its drawn outline — mirroring the game canvas's body picking so the
 *  ▶ test run selects bodies the same way the play screen does. */
function liveBallHit(b: Ball, cam: Camera, sx: number, sy: number, slopPx = 6): boolean {
  if (b.shape && b.shape.length >= 3) {
    const verts = b.shape.map((v) => cam.toScreen({ x: b.position.x + v.x, y: b.position.y + v.y }))
    const r = closestOnPoly(verts, { x: sx, y: sy })
    return r.inside || r.dist <= slopPx
  }
  const s = cam.toScreen(b.position)
  return Math.hypot(sx - s.x, sy - s.y) <= Math.max(cam.px(b.radius) + 6, GRAB_PX)
}

/** Which kind of pulley the "add pulley" tool is currently waiting to place. */
export type PendingPulley = 'fixed' | 'movable' | null

interface Props {
  doc: StageData
  selection: Selection
  snap: number
  testing: boolean
  /** Draw per-ball trajectory trails while test-running (default true). */
  showTrajectory?: boolean
  /** When set, the next click on a rope places a pulley instead of selecting. */
  pendingPulley: PendingPulley
  /** When set, the next click on a wall/slope attaches this arc end (tangent
   *  connection) instead of selecting. */
  pendingConnect?: { end: 'a' | 'b' } | null
  /** When true, the polygon tool is armed: clicks drop vertices and clicking the
   *  first vertex (≥3 placed) closes the outline into a movable convex polygon. */
  polygonTool?: boolean
  /** A polygon was closed: the world-space vertices clicked (centroid/offsets are
   *  derived by the caller). */
  onAddPolygon?: (worldVerts: Vec2[]) => void
  /** Active measurement tool (its drags take priority over editing). */
  measureTool?: 'none' | 'ruler' | 'protractor'
  /** Ruler segment in world coords (shown/edited when measureTool === 'ruler'). */
  ruler?: { a: Vec2; b: Vec2 } | null
  /** Protractor in world coords (shown/edited when measureTool === 'protractor'). */
  protractor?: Protractor | null
  /** Update the ruler from a drag. */
  onRulerChange?: (r: { a: Vec2; b: Vec2 }) => void
  /** Update the protractor from a drag. */
  onProtractorChange?: (p: Protractor) => void
  onSelect: (s: Selection) => void
  /** `history` true on the first frame of a drag (commit), false for live frames. */
  onChange: (next: StageData, history: boolean) => void
  /** A rope was clicked while the pulley tool is armed: add a pulley at `seg`. */
  onPlacePulley: (ropeIndex: number, seg: number, point: Vec2) => void
  /** Armed pulley tool clicked empty space — cancel it. */
  onCancelPulley: () => void
  /** A wall/slope anchor was picked while the connect tool is armed. */
  onPickConnect?: (conn: ArcConnection) => void
  /** Armed connect tool clicked empty space — cancel it. */
  onCancelConnect?: () => void
  /** Right-click inspect popover (built by the app from the doc), rendered over the
   *  canvas. Null = closed. */
  inspect?: InspectState | null
  /** A right-click hit `target` (a body, or `global` on empty background); `anchor`
   *  is where to open the popover, in canvas-relative pixels. */
  onInspect?: (
    target: EditorInspectTarget,
    anchor: { x: number; y: number; flip: boolean; rectH: number },
  ) => void
  /** Dismiss the inspect popover (× button / a left-click elsewhere). */
  onCloseInspect?: () => void
}

type Drag =
  | { mode: 'move-ball'; index: number; off: Vec2 }
  | { mode: 'move-poly-vertex'; index: number; vertex: number; off: Vec2 }
  | { mode: 'move-rect'; index: number; off: Vec2 }
  | { mode: 'resize-rect'; index: number; fixed: Vec2 }
  | { mode: 'resize-range'; fixed: Vec2 }
  | { mode: 'move-slope'; index: number; offA: Vec2; offB: Vec2 }
  | { mode: 'slope-a'; index: number }
  | { mode: 'slope-b'; index: number }
  | { mode: 'spring-a'; index: number }
  | { mode: 'spring-b'; index: number }
  | { mode: 'rope-a'; index: number }
  | { mode: 'rope-b'; index: number }
  | { mode: 'rope-pulley'; index: number; pulley: number }
  | { mode: 'cforce-tip'; index: number }
  // Arc endpoint handles: drag the start/end point around the (fixed-radius) circle to
  // set its angle. `arc-start` drives `startAngle`, `arc-end` drives `endAngle`.
  | { mode: 'arc-start'; index: number }
  | { mode: 'arc-end'; index: number }

/**
 * Editor canvas. Renders the edited stage every frame from `doc` (the source of
 * truth) and lets the user drag bodies/handles. In test mode it builds a live
 * world from the doc and steps it, drawing the trajectory — no editing.
 */
export function EditorCanvas(props: Props) {
  const { testing } = props
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stateRef = useRef<Props>(props)

  const dragRef = useRef<Drag | null>(null)
  // Measurement-tool drag (ruler endpoint / protractor part), priority over editing.
  const measureDragRef = useRef<
    { tool: 'ruler'; part: 'a' | 'b' } | { tool: 'protractor'; part: 'a' | 'b' | 'vertex' } | null
  >(null)
  const committedRef = useRef(false)
  // Vertices placed so far while the polygon tool is armed (world coords).
  const polyRef = useRef<Vec2[]>([])
  const worldRef = useRef<World | null>(null)
  // Per-ball trajectory trails recorded while test-running (index parallel to balls).
  const pathsRef = useRef<Vec2[][]>([])
  // View transform (zoom/pan) layered on the doc's default camera frame.
  const viewRef = useRef<ViewTransform>({ zoom: 1, pan: { x: 0, y: 0 } })
  const panRef = useRef<{ pointerId: number; last: Vec2 } | null>(null)

  // Keep the latest props readable from the imperative loop / pointer handlers.
  // Updating the ref in an effect (not during render) satisfies the hooks rules.
  useEffect(() => {
    stateRef.current = props
  })

  // Drop any in-progress polygon vertices when the tool is disarmed (Esc / closed).
  useEffect(() => {
    if (!props.polygonTool) polyRef.current = []
  }, [props.polygonTool])

  // Build / tear down the test world when entering / leaving test mode.
  useEffect(() => {
    if (testing) {
      worldRef.current = buildWorld(stateRef.current.doc)
      pathsRef.current = worldRef.current.balls.map(() => [])
    } else {
      worldRef.current = null
      pathsRef.current = []
    }
  }, [testing])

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

    const loop = createLoop(
      () => {
        const st = stateRef.current
        if (st.testing && worldRef.current) {
          step(worldRef.current)
          worldRef.current.balls.forEach((b, i) => {
            const trail = pathsRef.current[i] ?? (pathsRef.current[i] = [])
            trail.push(clone(b.position))
            if (trail.length > 1500) trail.shift()
          })
        }
      },
      () => {
        const st = stateRef.current
        const observation = observationFromLevel(st.doc.observationLevel)
        const frame = effectiveFrame(st.doc.camera, viewRef.current)
        const cam = makeCamera(frame, canvas.clientWidth, canvas.clientHeight)
        if (st.testing && worldRef.current) {
          // A ball selected during the run is highlighted (ring shows with >1 ball,
          // as on the play screen); the index maps into the live world's balls.
          const sel = st.selection
          const selBallId =
            sel?.kind === 'ball' ? (worldRef.current.balls[sel.index]?.id ?? null) : null
          renderWorld(ctx, worldRef.current, {
            frame,
            observation,
            trails: pathsRef.current,
            showTrajectory: st.showTrajectory ?? true,
            selectedBallId: selBallId,
          })
        } else {
          const sel = st.selection
          const selSpringId = sel?.kind === 'spring' ? (st.doc.springs?.[sel.index]?.id ?? null) : null
          const selRopeId = sel?.kind === 'rope' ? (st.doc.ropes?.[sel.index]?.id ?? null) : null
          const selCForceId =
            sel?.kind === 'constantForce' ? (st.doc.constantForces?.[sel.index]?.id ?? null) : null
          const world = buildWorld(st.doc)
          renderWorld(ctx, world, {
            frame,
            observation,
            placementRange: st.doc.positionRange,
            selectedSpringId: selSpringId,
            selectedRopeId: selRopeId,
            selectedConstantForceId: selCForceId,
            ruler: st.measureTool === 'ruler' ? (st.ruler ?? undefined) : undefined,
            protractor: st.measureTool === 'protractor' ? (st.protractor ?? undefined) : undefined,
          })
          drawOverlay(ctx, cam, st.doc, st.selection)
          // Constant-force device selected: a grab dot on the puller tip (drag to set
          // force), plus — while dragging it — the angle from horizontal (as the
          // velocity-vector drag shows).
          if (sel?.kind === 'constantForce') {
            const cf = world.constantForces?.[sel.index]
            const seg = cf ? constantForceSegmentWorld(world, cf) : null
            if (seg && cf) {
              handleDot(ctx, cam.toScreen(seg.end))
              if (dragRef.current?.mode === 'cforce-tip')
                drawAngleFromHorizontal(ctx, cam, seg.start, cf.force)
            }
          }
          if (st.doc.positionRange) drawRangeHandles(ctx, cam, st.doc.positionRange)
          if (st.pendingConnect) drawConnectTargets(ctx, cam, st.doc, st.selection, st.pendingConnect)
          if (st.polygonTool) drawPolygonDraft(ctx, cam, polyRef.current)
        }
      },
    )
    loop.start()

    const camOf = (rect: DOMRect): Camera =>
      makeCamera(effectiveFrame(stateRef.current.doc.camera, viewRef.current), rect.width, rect.height)
    const toWorld = (e: PointerEvent): { world: Vec2; screen: Vec2; cam: Camera } => {
      const rect = canvas.getBoundingClientRect()
      const cam = camOf(rect)
      const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      return { world: cam.toWorld(screen), screen, cam }
    }

    const startPan = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      panRef.current = { pointerId: e.pointerId, last: { x: e.clientX - rect.left, y: e.clientY - rect.top } }
      canvas.setPointerCapture(e.pointerId)
    }

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      const st = stateRef.current
      // Any left interaction on the canvas dismisses an open right-click popover
      // (clicks inside the popover stop propagation, so they never reach here).
      if (st.inspect) st.onCloseInspect?.()
      // During a test run there's nothing to edit, but a click still selects the
      // ball under the cursor (highlight only) and a background click clears the
      // selection — the same gesture as the play screen. A drag still pans the view.
      if (st.testing) {
        const w = worldRef.current
        if (w) {
          const { screen, cam } = toWorld(e)
          const idx = w.balls.findIndex((b) => liveBallHit(b, cam, screen.x, screen.y))
          if (idx >= 0) {
            const cur = st.selection
            if (!(cur?.kind === 'ball' && cur.index === idx)) st.onSelect({ kind: 'ball', index: idx })
            return // a body click selects without panning the view
          }
          if (st.selection) st.onSelect(null)
        }
        startPan(e)
        return
      }

      // Polygon tool armed: each click drops a vertex; clicking the first vertex
      // (≥3 placed) closes the outline. Takes priority over every editing gesture.
      if (st.polygonTool) {
        const { world: pRaw, screen, cam } = toWorld(e)
        const verts = polyRef.current
        if (verts.length >= 3) {
          const first = cam.toScreen(verts[0])
          if (Math.hypot(first.x - screen.x, first.y - screen.y) <= GRAB_PX) {
            if (isConvexPolygon(verts)) {
              st.onAddPolygon?.(verts.slice())
              polyRef.current = []
            } else {
              window.alert('凸多角形のみ対応しています。へこみのない形で描き直してください。')
              polyRef.current = []
            }
            return
          }
        }
        verts.push(snapTo(pRaw, st.snap))
        return
      }

      // Measurement tools take top priority while active so editing gestures stay
      // available everywhere else (ruler endpoints, then protractor arms/vertex).
      if (st.measureTool === 'ruler' && st.ruler) {
        const { screen, cam } = toWorld(e)
        for (const part of ['a', 'b'] as const) {
          const sp = cam.toScreen(st.ruler[part])
          if (Math.hypot(sp.x - screen.x, sp.y - screen.y) <= GRAB_PX) {
            measureDragRef.current = { tool: 'ruler', part }
            canvas.setPointerCapture(e.pointerId)
            return
          }
        }
      }
      if (st.measureTool === 'protractor' && st.protractor) {
        const { screen, cam } = toWorld(e)
        for (const part of ['a', 'b', 'vertex'] as const) {
          const sp = cam.toScreen(st.protractor[part])
          if (Math.hypot(sp.x - screen.x, sp.y - screen.y) <= GRAB_PX) {
            measureDragRef.current = { tool: 'protractor', part }
            canvas.setPointerCapture(e.pointerId)
            return
          }
        }
      }

      // Pulley tool armed: the next click on a rope adds a pulley at that segment
      // (a fixed point, or a new ball that the rope routes over = movable pulley).
      // Missing the ropes cancels the tool.
      if (st.pendingPulley) {
        const { world: pRaw, cam } = toWorld(e)
        const hit = nearestRopeSegment(st.doc, pRaw, GRAB_PX / cam.scale + 0.2)
        if (hit) st.onPlacePulley(hit.index, hit.seg, snapTo(pRaw, st.snap))
        else st.onCancelPulley()
        return
      }
      // Connect tool armed: the next click picks a wall/slope tangent anchor for
      // the chosen arc end. Missing the walls/slopes cancels the tool.
      if (st.pendingConnect) {
        const { world: pRaw, cam } = toWorld(e)
        const conn = pickArcAnchor(st.doc.statics, pRaw, GRAB_PX / cam.scale + 0.25)
        if (conn) st.onPickConnect?.(conn)
        else st.onCancelConnect?.()
        return
      }
      const { world: pRaw, screen, cam } = toWorld(e)

      // 1. Sub-handles of the selected body. Slope = two endpoints; rect bodies =
      //    four resize corners (dragging one pins its diagonal opposite, growing
      //    the rect from that fixed corner); point / curve sources (attractor /
      //    charge / arc) = move only, no resize handle.
      const sel = st.selection
      if (sel && sel.kind === 'static') {
        const s = st.doc.statics[sel.index]
        if (s) {
          const hs: { point: Vec2; drag: Drag }[] = []
          if (s.type === 'slope') {
            hs.push({ point: s.a, drag: { mode: 'slope-a', index: sel.index } })
            hs.push({ point: s.b, drag: { mode: 'slope-b', index: sel.index } })
          } else if (s.type === 'arc') {
            // Endpoint angle handles — only for ends *not* tangent-connected (a connected
            // end's angle is driven by the solver; it shows a green connect dot instead).
            if (!s.connect?.a) hs.push({ point: arcEndpointWorld(s, 'a'), drag: { mode: 'arc-start', index: sel.index } })
            if (!s.connect?.b) hs.push({ point: arcEndpointWorld(s, 'b'), drag: { mode: 'arc-end', index: sel.index } })
          } else if (s.type !== 'attractor' && s.type !== 'charge') {
            for (const sx of [-1, 1] as const)
              for (const sy of [-1, 1] as const)
                hs.push({
                  point: { x: s.position.x + sx * s.half.x, y: s.position.y + sy * s.half.y },
                  drag: {
                    mode: 'resize-rect',
                    index: sel.index,
                    fixed: { x: s.position.x - sx * s.half.x, y: s.position.y - sy * s.half.y },
                  },
                })
          }
          for (const h of hs) {
            const sp = cam.toScreen(h.point)
            if (Math.hypot(sp.x - screen.x, sp.y - screen.y) <= GRAB_PX) {
              dragRef.current = h.drag
              committedRef.current = false
              canvas.setPointerCapture(e.pointerId)
              return
            }
          }
        }
      }

      // 1a. Vertex handles of the selected polygon body — grab a vertex mark to snap
      //     *that point* onto the grid (the whole body translates rigidly to suit). A
      //     plain circle ball has none; drag its body to move/snap its centre instead.
      if (sel && sel.kind === 'ball') {
        const b = st.doc.balls[sel.index]
        if (b?.shape && b.shape.length >= 3) {
          for (let vi = 0; vi < b.shape.length; vi++) {
            const wv = add(b.position, b.shape[vi])
            const sp = cam.toScreen(wv)
            if (Math.hypot(sp.x - screen.x, sp.y - screen.y) <= GRAB_PX) {
              dragRef.current = { mode: 'move-poly-vertex', index: sel.index, vertex: vi, off: sub(wv, pRaw) }
              committedRef.current = false
              canvas.setPointerCapture(e.pointerId)
              return
            }
          }
        }
      }

      // 1b. Anchor endpoint handles of the selected spring.
      if (sel && sel.kind === 'spring') {
        const sp = st.doc.springs?.[sel.index]
        if (sp) {
          for (const [role, end] of [['a', sp.a] as const, ['b', sp.b] as const]) {
            if (!('anchor' in end)) continue
            const sp2 = cam.toScreen(end.anchor)
            if (Math.hypot(sp2.x - screen.x, sp2.y - screen.y) <= GRAB_PX) {
              dragRef.current = { mode: role === 'a' ? 'spring-a' : 'spring-b', index: sel.index }
              committedRef.current = false
              canvas.setPointerCapture(e.pointerId)
              return
            }
          }
        }
      }

      // 1c. Anchor endpoint handles + pulley points of the selected rope.
      if (sel && sel.kind === 'rope') {
        const r = st.doc.ropes?.[sel.index]
        if (r) {
          for (const [role, end] of [['a', r.a] as const, ['b', r.b] as const]) {
            if (!('anchor' in end)) continue
            const sp2 = cam.toScreen(end.anchor)
            if (Math.hypot(sp2.x - screen.x, sp2.y - screen.y) <= GRAB_PX) {
              dragRef.current = { mode: role === 'a' ? 'rope-a' : 'rope-b', index: sel.index }
              committedRef.current = false
              canvas.setPointerCapture(e.pointerId)
              return
            }
          }
          // Fixed pulley points the rope routes over (a movable pulley is a ball —
          // drag the ball itself, not a pulley handle).
          const pulleys = r.pulleys ?? []
          for (let pi = 0; pi < pulleys.length; pi++) {
            const pt = pulleys[pi]
            if ('body' in pt) continue
            const sp2 = cam.toScreen(pt)
            if (Math.hypot(sp2.x - screen.x, sp2.y - screen.y) <= GRAB_PX) {
              dragRef.current = { mode: 'rope-pulley', index: sel.index, pulley: pi }
              committedRef.current = false
              canvas.setPointerCapture(e.pointerId)
              return
            }
          }
        }
      }

      // 1c3. Puller-tip handle of the selected constant-force device — drag it to set
      //      the force vector (distance = magnitude, angle = direction).
      if (sel && sel.kind === 'constantForce') {
        const world = buildWorld(st.doc)
        const cf = world.constantForces?.[sel.index]
        const seg = cf ? constantForceSegmentWorld(world, cf) : null
        if (seg) {
          const sp = cam.toScreen(seg.end)
          if (Math.hypot(sp.x - screen.x, sp.y - screen.y) <= GRAB_PX) {
            dragRef.current = { mode: 'cforce-tip', index: sel.index }
            committedRef.current = false
            canvas.setPointerCapture(e.pointerId)
            return
          }
        }
      }

      // 1c2. Attach-point markers on a polygon tied to the selected spring/rope:
      //      click a vertex / edge midpoint to attach the connector there, or the
      //      centroid to reset to the centre. A single click commits (no drag).
      if (sel && (sel.kind === 'spring' || sel.kind === 'rope')) {
        for (const t of connectorAttachTargets(st.doc, sel)) {
          const sp = cam.toScreen(t.world)
          if (Math.hypot(sp.x - screen.x, sp.y - screen.y) <= GRAB_PX) {
            const next = setConnectorAttach(st.doc, sel.kind, sel.index, t.end, t.at)
            st.onChange(resolveArcConnections(next), true)
            return
          }
        }
      }

      // 1d. Placement-range corner handles — drag a vertex to resize the spawn
      //     region, pinning the diagonal opposite corner. No selection needed (the
      //     range is meta, not a body); its handles are always live when set.
      if (st.doc.positionRange) {
        for (const h of rangeCornerHandles(st.doc.positionRange)) {
          const sp = cam.toScreen(h.point)
          if (Math.hypot(sp.x - screen.x, sp.y - screen.y) <= GRAB_PX) {
            dragRef.current = { mode: 'resize-range', fixed: h.fixed }
            committedRef.current = false
            canvas.setPointerCapture(e.pointerId)
            return
          }
        }
      }

      // 2. Hit-test bodies → select and start a move. Empty background → deselect and pan.
      const hit = hitTest(st.doc, pRaw, cam.scale)
      if (!hit) {
        st.onSelect(null)
        startPan(e)
        return
      }
      st.onSelect(hit)
      if (hit.kind === 'ball') {
        dragRef.current = { mode: 'move-ball', index: hit.index, off: sub(st.doc.balls[hit.index].position, pRaw) }
      } else if (hit.kind === 'static') {
        const s = st.doc.statics[hit.index]
        if (s.type === 'slope') {
          dragRef.current = { mode: 'move-slope', index: hit.index, offA: sub(s.a, pRaw), offB: sub(s.b, pRaw) }
        } else {
          dragRef.current = { mode: 'move-rect', index: hit.index, off: sub(s.position, pRaw) }
        }
      } else {
        // Spring / rope: select only — its anchor endpoints have their own drag
        // handles, and a body-tethered end follows the ball, so no whole-move.
        return
      }
      committedRef.current = false
      canvas.setPointerCapture(e.pointerId)
    }

    const onMove = (e: PointerEvent) => {
      // Measurement-tool drag: an arm end follows the cursor; the protractor vertex
      // translates the whole instrument.
      const mdrag = measureDragRef.current
      if (mdrag) {
        const st = stateRef.current
        const w = toWorld(e).world
        if (mdrag.tool === 'ruler' && st.ruler && st.onRulerChange) {
          st.onRulerChange({ ...st.ruler, [mdrag.part]: w })
        } else if (mdrag.tool === 'protractor' && st.protractor && st.onProtractorChange) {
          const p = st.protractor
          if (mdrag.part === 'vertex') {
            const d = sub(w, p.vertex)
            st.onProtractorChange({ vertex: w, a: add(p.a, d), b: add(p.b, d) })
          } else {
            st.onProtractorChange({ ...p, [mdrag.part]: w })
          }
        }
        return
      }
      // Background-drag panning: shift the view by the world distance the cursor moved.
      const pan = panRef.current
      if (pan) {
        const rect = canvas.getBoundingClientRect()
        const now = { x: e.clientX - rect.left, y: e.clientY - rect.top }
        const cam = camOf(rect)
        viewRef.current = panViewBy(viewRef.current, sub(cam.toWorld(now), cam.toWorld(pan.last)))
        pan.last = now
        return
      }
      const drag = dragRef.current
      if (!drag) return
      const st = stateRef.current
      const next = applyDrag(st.doc, drag, toWorld(e).world, st.snap)
      if (!next) return
      // Re-solve any connected arcs so they stay tangent as their host (or a
      // slide-connected arc's free end) moves — live, every frame.
      st.onChange(resolveArcConnections(next), !committedRef.current)
      committedRef.current = true
    }

    const onUp = (e: PointerEvent) => {
      dragRef.current = null
      measureDragRef.current = null
      panRef.current = null
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
    }

    // Mouse-wheel zoom, anchored at the cursor.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const cursor = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      const factor = wheelZoomFactor(e.deltaY, e.deltaMode, rect.height)
      viewRef.current = zoomViewAt(viewRef.current, stateRef.current.doc.camera, cursor, rect.width, rect.height, factor)
    }

    // Right-click: open the inspect/edit popover for the body under the cursor (it is
    // also selected, so the right-side detail panel follows), or for the field params
    // on empty background. Suppressed during a test run (nothing to edit then).
    const onContext = (e: MouseEvent) => {
      e.preventDefault()
      const st = stateRef.current
      if (st.testing || !st.onInspect) return
      const rect = canvas.getBoundingClientRect()
      const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      const cam = camOf(rect)
      const anchor = { x: screen.x, y: screen.y, flip: screen.x > rect.width * 0.6, rectH: rect.height }
      const hit = hitTest(st.doc, cam.toWorld(screen), cam.scale)
      if (hit) {
        st.onSelect(hit)
        st.onInspect(hit, anchor)
      } else {
        st.onInspect({ kind: 'global' }, anchor)
      }
    }

    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('contextmenu', onContext)
    return () => {
      loop.stop()
      ro.disconnect()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('contextmenu', onContext)
    }
  }, [])

  return (
    <div className="relative h-full w-full">
      <canvas
        ref={canvasRef}
        className="h-full w-full rounded-lg border bg-card"
        style={{ cursor: testing ? 'default' : 'crosshair', touchAction: 'none' }}
      />
      {!testing && props.inspect && (
        <InspectPanel data={props.inspect} onClose={() => props.onCloseInspect?.()} />
      )}
      <button
        type="button"
        onClick={() => (viewRef.current = { zoom: 1, pan: { x: 0, y: 0 } })}
        className="absolute right-2 top-2 rounded-md border bg-card/90 px-2 py-1 text-xs text-muted-foreground shadow-sm hover:bg-card"
        title="ホイールで拡大縮小・背景を左ドラッグで移動・クリックで表示を初期化"
      >
        ⤢ 表示リセット
      </button>
    </div>
  )
}

// --- Pure helpers ----------------------------------------------------------

/** World endpoints of a spring/rope (anchor points / referenced body attach points
 *  — a polygon vertex/edge tie is honoured via `endAttachWorld`). */
function connectorEndsWorld(doc: StageData, c: Spring | Rope): [Vec2, Vec2] | null {
  const a = endAttachWorld(doc, c.a)
  const b = endAttachWorld(doc, c.b)
  return a && b ? [a, b] : null
}

/**
 * Attach-point markers for the polygon(s) connected to the selected spring/rope:
 * one per vertex and per edge midpoint, plus the centroid (= clear the tie). Each
 * carries the end it belongs to, the body-frame offset to store (`at`, null at the
 * centroid), its world position, a kind for styling, and whether it is the end's
 * current attachment. Empty unless a body end references a polygon.
 */
function connectorAttachTargets(
  doc: StageData,
  sel: Selection,
): { end: 'a' | 'b'; at: Vec2 | null; world: Vec2; kind: 'vertex' | 'edge' | 'centre'; current: boolean }[] {
  if (!sel) return []
  const conn = sel.kind === 'spring' ? doc.springs?.[sel.index] : sel.kind === 'rope' ? doc.ropes?.[sel.index] : null
  if (!conn) return []
  const eqAt = (x: Vec2 | null, y: Vec2 | null) =>
    (x === null && y === null) || (!!x && !!y && Math.abs(x.x - y.x) < 1e-6 && Math.abs(x.y - y.y) < 1e-6)
  const out: ReturnType<typeof connectorAttachTargets> = []
  for (const end of ['a', 'b'] as const) {
    const e = end === 'a' ? conn.a : conn.b
    if (!('body' in e)) continue
    const ball = doc.balls.find((b, i) => (b.id ?? `ball${i}`) === e.body)
    const verts = ball?.shape
    if (!ball || !verts || verts.length < 3) continue
    const cur = e.at ?? null
    const push = (at: Vec2 | null, kind: 'vertex' | 'edge' | 'centre') =>
      out.push({ end, at, world: at ? add(ball.position, at) : { ...ball.position }, kind, current: eqAt(cur, at) })
    for (const v of verts) push({ ...v }, 'vertex')
    for (let i = 0; i < verts.length; i++) {
      const w = verts[(i + 1) % verts.length]
      push({ x: (verts[i].x + w.x) / 2, y: (verts[i].y + w.y) / 2 }, 'edge')
    }
    push(null, 'centre')
  }
  return out
}

function hitTest(doc: StageData, p: Vec2, scale: number): Selection {
  const slop = GRAB_PX / scale
  // Constant-force devices need their world built (the string geometry depends on the
  // live ball positions); do it once and reuse for both the high-priority puller-glyph
  // check (here) and the low-priority string check (below).
  const cforces = doc.constantForces ?? []
  const cfWorld = cforces.length ? buildWorld(doc) : null
  // The puller glyph (string's far end) is the device's dedicated grab handle, so it
  // wins over the body the string sprouts from — otherwise the ball sitting under the
  // string's start steals the click and a *different* object gets selected.
  if (cfWorld) {
    for (let i = cforces.length - 1; i >= 0; i--) {
      const cf = cfWorld.constantForces?.[i]
      const seg = cf ? constantForceSegmentWorld(cfWorld, cf) : null
      if (seg && dist(p, seg.end) <= slop) return { kind: 'constantForce', index: i }
    }
  }
  for (let i = 0; i < doc.balls.length; i++) {
    const b = doc.balls[i]
    if (b.shape && b.shape.length >= 3) {
      // Polygon: hit its actual outline (inside or within grab range of an edge),
      // not the bounding circle, so clicks beside the shape don't select it.
      const verts = b.shape.map((v) => add(b.position, v))
      if (pointInPolygon(verts, p) || distToPolygon(verts, p) <= slop) return { kind: 'ball', index: i }
    } else if (dist(p, b.position) <= (b.radius ?? 0.25) + slop) {
      return { kind: 'ball', index: i }
    }
  }
  for (let i = doc.statics.length - 1; i >= 0; i--) {
    const s = doc.statics[i]
    if (s.type === 'slope') {
      if (distToSegment(p, s.a, s.b) <= slop + 0.1) return { kind: 'static', index: i }
    } else if (s.type === 'attractor' || s.type === 'charge') {
      if (dist(p, s.position) <= 0.4 + slop) return { kind: 'static', index: i }
    } else if (s.type === 'arc') {
      if (distToArc(p, s.position, s.radius, s.startAngle, s.endAngle) <= slop + 0.1)
        return { kind: 'static', index: i }
    } else if (pointInRect(p, s.position, s.half, slop)) {
      return { kind: 'static', index: i }
    }
  }
  // Springs / ropes last (lowest priority — bodies on top win the click).
  const springs = doc.springs ?? []
  for (let i = springs.length - 1; i >= 0; i--) {
    const ends = connectorEndsWorld(doc, springs[i])
    if (ends && distToSegment(p, ends[0], ends[1]) <= slop) return { kind: 'spring', index: i }
  }
  // Ropes hit-test against their *drawn* polyline (a → pulleys → b) so a rope
  // routed over pulleys is selectable by clicking the bent line, not the chord.
  const rope = nearestRopeSegment(doc, p, slop)
  if (rope) return { kind: 'rope', index: rope.index }
  // Constant-force strings (lowest priority along the line — the puller end was already
  // checked with high priority above). Same geometry the renderer draws, so the click
  // target matches what's on screen.
  if (cfWorld) {
    for (let i = cforces.length - 1; i >= 0; i--) {
      const cf = cfWorld.constantForces?.[i]
      const seg = cf ? constantForceSegmentWorld(cfWorld, cf) : null
      if (seg && distToSegment(p, seg.start, seg.end) <= slop) return { kind: 'constantForce', index: i }
    }
  }
  return null
}

function withBall(doc: StageData, index: number, ball: StageData['balls'][number]): StageData {
  const balls = doc.balls.slice()
  balls[index] = ball
  return { ...doc, balls }
}

function withStatic(doc: StageData, index: number, body: StageData['statics'][number]): StageData {
  const statics = doc.statics.slice()
  statics[index] = body
  return { ...doc, statics }
}

/** World position of an arc endpoint: `a` = the `startAngle` end, `b` = the `endAngle`
 *  end (matching `Arc.connect.a` / `.b`). */
function arcEndpointWorld(s: Arc, end: 'a' | 'b'): Vec2 {
  const ang = end === 'a' ? s.startAngle : s.endAngle
  return { x: s.position.x + s.radius * Math.cos(ang), y: s.position.y + s.radius * Math.sin(ang) }
}

function applyDrag(doc: StageData, drag: Drag, raw: Vec2, snap: number): StageData | null {
  switch (drag.mode) {
    case 'move-ball': {
      const ball = doc.balls[drag.index]
      // Snap the body's `position` to the grid. For a polygon that is its centroid
      // (the geometric centre all its vectors originate from), so dragging the whole
      // shape snaps the centroid onto the grid (drag.off = position − grab point).
      const pos = snapTo(add(raw, drag.off), snap)
      const next = withBall(doc, drag.index, { ...ball, position: pos })
      // Editor aid: keep ropes attached to this ball (endpoint or movable pulley)
      // taut as drawn. (The running game leaves length fixed → slack allowed.)
      return retautRopesForBall(next, ball.id ?? `ball${drag.index}`)
    }
    case 'move-poly-vertex': {
      const ball = doc.balls[drag.index]
      if (!ball.shape || !ball.shape[drag.vertex]) return null
      // Snap the dragged vertex onto the grid; the body translates so that vertex
      // lands there (the other vertices follow rigidly).
      const target = snapTo(add(raw, drag.off), snap)
      const pos = sub(target, ball.shape[drag.vertex])
      const next = withBall(doc, drag.index, { ...ball, position: pos })
      return retautRopesForBall(next, ball.id ?? `ball${drag.index}`)
    }
    case 'move-rect': {
      const s = doc.statics[drag.index]
      if (s.type === 'slope') return null
      return withStatic(doc, drag.index, { ...s, position: snapTo(add(raw, drag.off), snap) })
    }
    case 'resize-rect': {
      const s = doc.statics[drag.index]
      if (s.type === 'slope' || s.type === 'attractor' || s.type === 'charge' || s.type === 'arc') return null
      const { position, half } = rectFromCorners(drag.fixed, snapTo(raw, snap), 0.1)
      return withStatic(doc, drag.index, { ...s, position, half })
    }
    case 'resize-range': {
      if (!doc.positionRange) return null
      const { position, half } = rectFromCorners(drag.fixed, snapTo(raw, snap), 0.1)
      const positionRange: Range2 = {
        min: { x: position.x - half.x, y: position.y - half.y },
        max: { x: position.x + half.x, y: position.y + half.y },
      }
      return { ...doc, positionRange }
    }
    case 'move-slope': {
      const s = doc.statics[drag.index]
      if (s.type !== 'slope') return null
      return withStatic(doc, drag.index, {
        ...s,
        a: snapTo(add(raw, drag.offA), snap),
        b: snapTo(add(raw, drag.offB), snap),
      })
    }
    case 'slope-a': {
      const s = doc.statics[drag.index]
      if (s.type !== 'slope') return null
      return withStatic(doc, drag.index, { ...s, a: snapTo(raw, snap) })
    }
    case 'slope-b': {
      const s = doc.statics[drag.index]
      if (s.type !== 'slope') return null
      return withStatic(doc, drag.index, { ...s, b: snapTo(raw, snap) })
    }
    case 'spring-a':
    case 'spring-b': {
      const sp = doc.springs?.[drag.index]
      if (!sp) return null
      const end = drag.mode === 'spring-a' ? sp.a : sp.b
      if (!('anchor' in end)) return null // only anchor ends drag; body ends follow the ball
      const moved: SpringEnd = { anchor: snapTo(raw, snap) }
      const springs = (doc.springs ?? []).slice()
      springs[drag.index] = drag.mode === 'spring-a' ? { ...sp, a: moved } : { ...sp, b: moved }
      return { ...doc, springs }
    }
    case 'rope-a':
    case 'rope-b': {
      const r = doc.ropes?.[drag.index]
      if (!r) return null
      const end = drag.mode === 'rope-a' ? r.a : r.b
      if (!('anchor' in end)) return null // only anchor ends drag; body ends follow the ball
      const moved: SpringEnd = { anchor: snapTo(raw, snap) }
      const ropes = (doc.ropes ?? []).slice()
      // Keep the constraint length following the drawing (taut as drawn).
      ropes[drag.index] = retautRope(doc, drag.mode === 'rope-a' ? { ...r, a: moved } : { ...r, b: moved })
      return { ...doc, ropes }
    }
    case 'rope-pulley': {
      const r = doc.ropes?.[drag.index]
      if (!r) return null
      const ropes = (doc.ropes ?? []).slice()
      ropes[drag.index] = retautRope(doc, moveRopePulley(r, drag.pulley, snapTo(raw, snap)))
      return { ...doc, ropes }
    }
    case 'cforce-tip': {
      // Build a live world so the attach point is read off the actual body (centre,
      // and the surface offset along the pull). The cursor sets the pull vector:
      // direction = (cursor − centre)̂, magnitude = how far the tip is dragged out
      // (inverting the string-length encoding, so the puller tracks the cursor).
      const cf = doc.constantForces?.[drag.index]
      if (!cf) return null
      const world = buildWorld(doc)
      const ball = world.balls.find((b) => b.id === cf.body)
      if (!ball) return null
      const vx = raw.x - ball.position.x
      const vy = raw.y - ball.position.y
      const d = Math.hypot(vx, vy)
      if (d < 1e-6) return null
      const ux = vx / d
      const uy = vy / d
      const off = bodyEdgeOffset(ball, { x: vx, y: vy })
      const offLen = Math.hypot(off.x, off.y)
      const mag = Math.min(1e4, Math.max(0.5, (d - offLen - CFORCE_LEN_BASE) / CFORCE_LEN_PER_N))
      const cforces = (doc.constantForces ?? []).slice()
      cforces[drag.index] = { ...cf, force: { x: ux * mag, y: uy * mag } }
      return { ...doc, constantForces: cforces }
    }
    case 'arc-start':
    case 'arc-end': {
      // Drag the endpoint around the circle: the radius stays fixed (edit it in the
      // inspector); only the angle follows the cursor. The arc still sweeps CCW from
      // startAngle to endAngle (see `arcSpan`), so the dragged end fills toward the other.
      const s = doc.statics[drag.index]
      if (s.type !== 'arc') return null
      const ang = Math.atan2(raw.y - s.position.y, raw.x - s.position.x)
      return withStatic(doc, drag.index, drag.mode === 'arc-start' ? { ...s, startAngle: ang } : { ...s, endAngle: ang })
    }
  }
}

function drawOverlay(ctx: CanvasRenderingContext2D, cam: Camera, doc: StageData, sel: Selection): void {
  if (!sel) return
  ctx.save()
  ctx.strokeStyle = SEL
  ctx.lineWidth = 2
  ctx.setLineDash([4, 3])
  if (sel.kind === 'ball') {
    const b = doc.balls[sel.index]
    if (b) {
      if (b.shape && b.shape.length >= 3) {
        // Selected polygon: trace its own outline with a dashed ring (no bounding
        // circle) so selection is obvious and hugs the shape. Each vertex also gets a
        // draggable dot (drag one to snap that vertex onto the grid).
        const verts = b.shape.map((v) => add(b.position, v))
        ctx.beginPath()
        verts.forEach((w, k) => {
          const s = cam.toScreen(w)
          if (k === 0) ctx.moveTo(s.x, s.y)
          else ctx.lineTo(s.x, s.y)
        })
        ctx.closePath()
        ctx.stroke()
        ctx.setLineDash([])
        for (const w of verts) handleDot(ctx, cam.toScreen(w))
      } else {
        const c = cam.toScreen(b.position)
        ctx.beginPath()
        ctx.arc(c.x, c.y, cam.px(b.radius ?? 0.25) + 5, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
  } else if (sel.kind === 'spring') {
    const sp = doc.springs?.[sel.index]
    if (sp) {
      ctx.setLineDash([])
      for (const end of [sp.a, sp.b]) {
        if ('anchor' in end) handleDot(ctx, cam.toScreen(end.anchor))
      }
      drawConnectorAttachTargets(ctx, cam, doc, sel)
    }
  } else if (sel.kind === 'rope') {
    const r = doc.ropes?.[sel.index]
    if (r) {
      ctx.setLineDash([])
      for (const end of [r.a, r.b]) {
        if ('anchor' in end) handleDot(ctx, cam.toScreen(end.anchor))
      }
      // Fixed pulley points get a grab ring around the rendered wheel (a movable
      // pulley is a ball, handled as a body).
      for (const pw of r.pulleys ?? []) if (!('body' in pw)) handleRing(ctx, cam.toScreen(pw))
      drawConnectorAttachTargets(ctx, cam, doc, sel)
    }
  } else if (sel.kind === 'constantForce') {
    // The device is highlighted by the renderer (brighter string) and its tip handle
    // / drag angle are drawn in the render loop where the live world is available — so
    // there is nothing to add here. (Crucially, *don't* fall through to the static
    // branch below: sel.index would index into statics and ring the wrong body.)
  } else {
    const s = doc.statics[sel.index]
    if (s && s.type === 'slope') {
      const a = cam.toScreen(s.a)
      const b = cam.toScreen(s.b)
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
      ctx.setLineDash([])
      handleDot(ctx, a)
      handleDot(ctx, b)
      // Angle the slope makes with the horizontal (0–90°), at its lower endpoint so
      // the baseline + arc read naturally.
      const low = s.a.y <= s.b.y ? s.a : s.b
      const high = s.a.y <= s.b.y ? s.b : s.a
      drawAngleFromHorizontal(ctx, cam, low, sub(high, low))
    } else if (s && (s.type === 'attractor' || s.type === 'charge')) {
      // A point source — ring it (no resize handle).
      const c = cam.toScreen(s.position)
      ctx.beginPath()
      ctx.arc(c.x, c.y, cam.px(0.35) + 6, 0, Math.PI * 2)
      ctx.stroke()
    } else if (s && s.type === 'arc') {
      // Trace the arc, and dot its centre (the move target).
      const span = arcSpan(s.startAngle, s.endAngle)
      const steps = Math.max(8, Math.ceil((span / (Math.PI * 2)) * 96))
      ctx.beginPath()
      for (let i = 0; i <= steps; i++) {
        const a = s.startAngle + (span * i) / steps
        const p = cam.toScreen({ x: s.position.x + s.radius * Math.cos(a), y: s.position.y + s.radius * Math.sin(a) })
        if (i === 0) ctx.moveTo(p.x, p.y)
        else ctx.lineTo(p.x, p.y)
      }
      ctx.stroke()
      ctx.setLineDash([])
      handleDot(ctx, cam.toScreen(s.position))
      // Endpoints: a green dot when tangent-connected (its angle is solver-driven),
      // otherwise a draggable handle — drag it around the circle to set the start/end
      // angle (radius stays fixed; edit that in the inspector).
      const ep = (ang: number) => cam.toScreen({ x: s.position.x + s.radius * Math.cos(ang), y: s.position.y + s.radius * Math.sin(ang) })
      if (s.connect?.a) connectDot(ctx, ep(s.startAngle))
      else handleDot(ctx, ep(s.startAngle))
      if (s.connect?.b) connectDot(ctx, ep(s.endAngle))
      else handleDot(ctx, ep(s.endAngle))
    } else if (s) {
      const tl = cam.toScreen({ x: s.position.x - s.half.x, y: s.position.y + s.half.y })
      ctx.strokeRect(tl.x, tl.y, cam.px(s.half.x * 2), cam.px(s.half.y * 2))
      ctx.setLineDash([])
      for (const sx of [-1, 1] as const)
        for (const sy of [-1, 1] as const)
          handleDot(ctx, cam.toScreen({ x: s.position.x + sx * s.half.x, y: s.position.y + sy * s.half.y }))
    }
  }
  ctx.restore()
}

function handleDot(ctx: CanvasRenderingContext2D, p: Vec2): void {
  ctx.save()
  ctx.beginPath()
  ctx.arc(p.x, p.y, 5, 0, Math.PI * 2)
  ctx.fillStyle = SEL
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#fff'
  ctx.stroke()
  ctx.restore()
}

/** A green filled dot marking an arc endpoint that is tangent-connected to a host. */
function connectDot(ctx: CanvasRenderingContext2D, p: Vec2): void {
  ctx.save()
  ctx.beginPath()
  ctx.arc(p.x, p.y, 5, 0, Math.PI * 2)
  ctx.fillStyle = '#22c55e'
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#fff'
  ctx.stroke()
  ctx.restore()
}

/** Draw the attach-point candidates for the polygon(s) tied to the selected
 *  spring/rope: vertices as dots, edge midpoints as squares, the centroid as a ring
 *  (= reset to centre). The end's current attachment is filled green; the rest are
 *  amber so the player can see where they can re-tie the connector. */
function drawConnectorAttachTargets(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  doc: StageData,
  sel: Selection,
): void {
  ctx.save()
  ctx.setLineDash([])
  ctx.lineWidth = 2
  for (const t of connectorAttachTargets(doc, sel)) {
    const p = cam.toScreen(t.world)
    ctx.fillStyle = t.current ? '#22c55e' : 'rgba(255,255,255,0.9)'
    ctx.strokeStyle = t.current ? '#16a34a' : '#f59e0b'
    if (t.kind === 'edge') {
      ctx.beginPath()
      ctx.rect(p.x - 5, p.y - 5, 10, 10)
      ctx.fill()
      ctx.stroke()
    } else if (t.kind === 'centre') {
      ctx.beginPath()
      ctx.arc(p.x, p.y, 6, 0, Math.PI * 2)
      ctx.stroke()
    } else {
      ctx.beginPath()
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }
  ctx.restore()
}

/** While the connect tool is armed, show every clickable anchor so the author can aim:
 *  wall corners / slope endpoints as green rings (pin targets), and the edges/segments
 *  between them as green lines with a square at the midpoint (slide targets — click
 *  anywhere along one). It also flags *which* arc endpoint the next click attaches —
 *  the armed end (A = start, B = end) gets a bold orange, lettered marker so start vs
 *  end is never ambiguous. */
function drawConnectTargets(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  doc: StageData,
  sel: Selection,
  pending: { end: 'a' | 'b' },
): void {
  ctx.save()
  ctx.setLineDash([])
  const GREEN = '#22c55e'
  for (const s of doc.statics) {
    if (s.type === 'wall') {
      // Each edge slides; draw its full extent + a midpoint square. `wallEdgeLine`'s
      // `A` is the edge midpoint and `d` its along-direction.
      for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
        const { A, d } = wallEdgeLine(s, edge)
        const half = edge === 'top' || edge === 'bottom' ? s.half.x : s.half.y
        connectEdge(ctx, cam.toScreen({ x: A.x - d.x * half, y: A.y - d.y * half }), cam.toScreen({ x: A.x + d.x * half, y: A.y + d.y * half }), GREEN)
        connectSquare(ctx, cam.toScreen(A), GREEN)
      }
      for (const corner of ['tl', 'tr', 'bl', 'br'] as const) connectRing(ctx, cam.toScreen(wallCornerPos(s, corner)), GREEN)
    } else if (s.type === 'slope') {
      connectEdge(ctx, cam.toScreen(s.a), cam.toScreen(s.b), GREEN)
      connectSquare(ctx, cam.toScreen({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }), GREEN)
      for (const v of [s.a, s.b]) connectRing(ctx, cam.toScreen(v), GREEN)
    }
  }
  // Highlight the arc endpoint being connected, so its start/end identity is obvious.
  if (sel?.kind === 'static') {
    const arc = doc.statics[sel.index]
    if (arc?.type === 'arc') drawConnectingEndpoint(ctx, cam.toScreen(arcEndpointWorld(arc, pending.end)), pending.end)
  }
  ctx.restore()
}

/** Green ring marking a pin target (wall corner / slope endpoint). */
function connectRing(ctx: CanvasRenderingContext2D, p: Vec2, color: string): void {
  ctx.lineWidth = 2
  ctx.strokeStyle = color
  ctx.beginPath()
  ctx.arc(p.x, p.y, 7, 0, Math.PI * 2)
  ctx.stroke()
}

/** Faint green line along a slide-attachable edge / slope, showing its clickable extent. */
function connectEdge(ctx: CanvasRenderingContext2D, a: Vec2, b: Vec2, color: string): void {
  ctx.save()
  ctx.lineWidth = 2
  ctx.strokeStyle = color
  ctx.globalAlpha = 0.45
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()
  ctx.restore()
}

/** Green square at an edge midpoint — the slide-attach marker (squares = edges, matching
 *  the connector attach-point UI; rings = pinnable corners). */
function connectSquare(ctx: CanvasRenderingContext2D, p: Vec2, color: string): void {
  ctx.lineWidth = 2
  ctx.strokeStyle = color
  ctx.fillStyle = 'rgba(255,255,255,0.9)'
  ctx.beginPath()
  ctx.rect(p.x - 5, p.y - 5, 10, 10)
  ctx.fill()
  ctx.stroke()
}

/** Bold lettered marker (orange) on the arc endpoint the connect tool will attach, so the
 *  author can see whether end A (start) or B (end) is armed. */
function drawConnectingEndpoint(ctx: CanvasRenderingContext2D, p: Vec2, end: 'a' | 'b'): void {
  ctx.save()
  ctx.beginPath()
  ctx.arc(p.x, p.y, 9, 0, Math.PI * 2)
  ctx.fillStyle = '#f97316'
  ctx.fill()
  ctx.lineWidth = 2.5
  ctx.strokeStyle = '#fff'
  ctx.stroke()
  ctx.fillStyle = '#fff'
  ctx.font = 'bold 11px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(end === 'a' ? 'A' : 'B', p.x, p.y)
  ctx.restore()
}

/** Draw the in-progress polygon outline (placed vertices + connecting lines) while
 *  the polygon tool is armed. The first vertex is larger and green — the close
 *  target the user clicks to finish the outline. */
function drawPolygonDraft(ctx: CanvasRenderingContext2D, cam: Camera, pts: Vec2[]): void {
  if (pts.length === 0) return
  ctx.save()
  ctx.strokeStyle = SEL
  ctx.lineWidth = 2
  ctx.setLineDash([])
  ctx.beginPath()
  pts.forEach((p, i) => {
    const s = cam.toScreen(p)
    if (i === 0) ctx.moveTo(s.x, s.y)
    else ctx.lineTo(s.x, s.y)
  })
  ctx.stroke()
  pts.forEach((p, i) => {
    const s = cam.toScreen(p)
    ctx.beginPath()
    ctx.arc(s.x, s.y, i === 0 ? 6 : 4, 0, Math.PI * 2)
    ctx.fillStyle = i === 0 ? '#22c55e' : SEL
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#fff'
    ctx.stroke()
  })
  ctx.restore()
}

/** A hollow grab ring (for pulley points — leaves the rendered wheel visible). */
function handleRing(ctx: CanvasRenderingContext2D, p: Vec2): void {
  ctx.save()
  ctx.beginPath()
  ctx.arc(p.x, p.y, 9, 0, Math.PI * 2)
  ctx.lineWidth = 2.5
  ctx.strokeStyle = SEL
  ctx.stroke()
  ctx.restore()
}

/**
 * The placement range's four corner grab-handles: each corner `point` paired with
 * the diagonal opposite `fixed` corner that stays pinned while it is dragged.
 */
function rangeCornerHandles(r: Range2): { point: Vec2; fixed: Vec2 }[] {
  return [
    { point: { x: r.min.x, y: r.min.y }, fixed: { x: r.max.x, y: r.max.y } },
    { point: { x: r.max.x, y: r.min.y }, fixed: { x: r.min.x, y: r.max.y } },
    { point: { x: r.min.x, y: r.max.y }, fixed: { x: r.max.x, y: r.min.y } },
    { point: { x: r.max.x, y: r.max.y }, fixed: { x: r.min.x, y: r.min.y } },
  ]
}

/** Draw grab dots on the placement range's four corners (sky-blue to match it). */
function drawRangeHandles(ctx: CanvasRenderingContext2D, cam: Camera, r: Range2): void {
  for (const h of rangeCornerHandles(r)) {
    const p = cam.toScreen(h.point)
    ctx.save()
    ctx.beginPath()
    ctx.arc(p.x, p.y, 5, 0, Math.PI * 2)
    ctx.fillStyle = '#0ea5e9'
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    ctx.restore()
  }
}
