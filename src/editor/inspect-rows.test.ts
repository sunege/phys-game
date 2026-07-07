import { describe, expect, it } from 'vitest'
import type { StageData } from '@/stages'
import type { InspectNudge, InspectChoice, InspectRow } from '@/components/InspectPanel'
import { buildEditorInspect, type EditorInspectTarget } from './inspect-rows'

/** A small stage with a ball, a plain wall and a goal — enough to exercise the
 *  editor's right-click row builder for bodies and global field params. */
function baseStage(): StageData {
  return {
    id: 7,
    title: 't',
    theme: 'x',
    learningGoal: 'g',
    objective: 'o',
    observationLevel: 1,
    initialParams: { gravityG: 9.8, gravityEnabled: true, friction: 0.2 },
    camera: { center: { x: 0, y: 0 }, metersWide: 20 },
    balls: [{ id: 'b1', position: { x: 0, y: 2 }, radius: 0.3 }],
    statics: [
      { id: 'w1', type: 'wall', position: { x: 0, y: -1 }, half: { x: 5, y: 0.5 } },
      { id: 'g1', type: 'goal', position: { x: 4, y: 0 }, half: { x: 1, y: 1 } },
    ],
    extraGoals: [],
  }
}

/** Run the builder, capturing whatever it commits, so a row's `apply` can be asserted. */
function build(doc: StageData, target: EditorInspectTarget) {
  let committed: StageData | null = null
  const built = buildEditorInspect(doc, target, (next) => (committed = next))
  if (!built) throw new Error('builder returned null')
  return { built, get: () => committed as StageData | null }
}

function nudge(rows: InspectRow[], label: string): InspectNudge {
  const c = rows.find((r) => r.label === label)?.control
  if (!c || c.kind !== 'nudge') throw new Error(`no nudge row "${label}"`)
  return c
}

function choice(rows: InspectRow[], label: string): InspectChoice {
  const c = rows.find((r) => r.label === label)?.control
  if (!c || c.kind !== 'choice') throw new Error(`no choice row "${label}"`)
  return c
}

describe('buildEditorInspect — editor right-click rows', () => {
  it('keys a body by its id so the panel stays put while editing', () => {
    expect(build(baseStage(), { kind: 'ball', index: 0 }).built.key).toBe('ball:b1')
    expect(build(baseStage(), { kind: 'static', index: 0 }).built.key).toBe('static:w1')
    expect(build(baseStage(), { kind: 'global' }).built.key).toBe('global')
  })

  it('returns null for an out-of-range body (deleted) so the panel hides', () => {
    expect(buildEditorInspect(baseStage(), { kind: 'ball', index: 5 }, () => {})).toBeNull()
  })

  it('ball: a mass nudge commits the new mass on the right ball', () => {
    const { built, get } = build(baseStage(), { kind: 'ball', index: 0 })
    nudge(built.rows, '質量').apply(2.5)
    expect(get()!.balls[0].mass).toBeCloseTo(2.5)
  })

  it('ball: a position-x nudge preserves y', () => {
    const { built, get } = build(baseStage(), { kind: 'ball', index: 0 })
    nudge(built.rows, '位置 x').apply(3)
    expect(get()!.balls[0].position).toEqual({ x: 3, y: 2 })
  })

  it('global: gravity toggle + friction nudge write initialParams', () => {
    const off = build(baseStage(), { kind: 'global' })
    choice(off.built.rows, '重力').apply('off')
    expect(off.get()!.initialParams.gravityEnabled).toBe(false)

    const fr = build(baseStage(), { kind: 'global' })
    nudge(fr.built.rows, '動摩擦 μ′').apply(0.5)
    expect(fr.get()!.initialParams.friction).toBeCloseTo(0.5)

    const st = build(baseStage(), { kind: 'global' })
    nudge(st.built.rows, '静止摩擦 μ').apply(0.7)
    expect(st.get()!.initialParams.staticFriction).toBeCloseTo(0.7)
  })

  it('global: zeroing drag/B clears them to undefined (bit-invariant)', () => {
    const doc = { ...baseStage(), initialParams: { ...baseStage().initialParams, drag: 2 } }
    const { built, get } = build(doc, { kind: 'global' })
    nudge(built.rows, '空気抵抗 b').apply(0)
    expect(get()!.initialParams.drag).toBeUndefined()
  })

  it('goal: optional speed/time rows appear only once the field is set', () => {
    const plain = build(baseStage(), { kind: 'static', index: 1 })
    expect(plain.built.rows.find((r) => r.label === '最低速度 v≥')).toBeUndefined()

    const withMin = baseStage()
    ;(withMin.statics[1] as { minSpeed?: number }).minSpeed = 3
    const { built, get } = build(withMin, { kind: 'static', index: 1 })
    nudge(built.rows, '最低速度 v≥').apply(2.5)
    expect((get()!.statics[1] as { minSpeed?: number }).minSpeed).toBeCloseTo(2.5)
  })
})
