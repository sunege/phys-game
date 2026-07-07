import { describe, expect, it } from 'vitest'
import { vec } from '@/engine'
import type { TrialLog } from '@/state/log'
import { defineStage, evalCondition, validateStageData } from './schema'

const trial = (over: Partial<TrialLog> = {}): TrialLog => ({
  id: 1,
  stageId: 9,
  params: { gravityG: 1, gravityEnabled: true, friction: 0 },
  success: true,
  posX: 0,
  posY: 0,
  dispX: 0,
  dispY: 0,
  maxSpeed: 0,
  initX: 0,
  initY: 0,
  initVx: 0,
  initVy: 0,
  mass: 1,
  duration: 0,
  hitHazard: false,
  dirty: false,
  ...over,
})

const stage = defineStage({
  id: 9,
  title: 't',
  theme: 't',
  learningGoal: '',
  objective: '',
  observationLevel: 1,
  initialParams: { gravityG: 1, gravityEnabled: true, friction: 0 },
  camera: { center: vec(0, 0), metersWide: 10 },
  balls: [{ position: vec(1, 2), velocity: vec(3, 0), radius: 0.4, restitution: 0.5 }],
  statics: [{ id: 'g', type: 'goal', position: vec(0, 0), half: vec(1, 1) }],
  extraGoals: [
    { id: 'k', label: '', hint: '', coins: 5, condition: { kind: 'initSpeedAtLeast', value: 3 } },
  ],
})

describe('defineStage', () => {
  it('instantiates the ball spec', () => {
    const { balls } = stage.build()
    expect(balls[0].position).toEqual({ x: 1, y: 2 })
    expect(balls[0].velocity).toEqual({ x: 3, y: 0 })
    expect(balls[0].radius).toBe(0.4)
    expect(balls[0].restitution).toBe(0.5)
  })

  it('returns independent bodies on each build (no shared mutation)', () => {
    const a = stage.build()
    a.balls[0].position.x = 999
    const goalA = a.statics[0]
    if (goalA.type === 'goal') goalA.position.x = 999
    const b = stage.build()
    expect(b.balls[0].position.x).toBe(1)
    const goalB = b.statics[0]
    expect(goalB.type === 'goal' && goalB.position.x).toBe(0)
  })

  it('maps the extra-goal condition to a test (success required)', () => {
    const goal = stage.extraGoals?.[0]
    if (!goal) throw new Error('missing extra goal')
    expect(goal.test(trial({ initVx: 4 }))).toBe(true)
    expect(goal.test(trial({ initVx: 2 }))).toBe(false)
    expect(goal.test(trial({ initVx: 4, success: false }))).toBe(false)
  })

  it('folds per-ball locks into lockedEditablePerBall keyed by resolved id', () => {
    const s = defineStage({
      id: 9,
      title: 't',
      theme: 't',
      learningGoal: '',
      objective: '',
      observationLevel: 1,
      initialParams: { gravityG: 1, gravityEnabled: true, friction: 0 },
      camera: { center: vec(0, 0), metersWide: 10 },
      balls: [
        { id: 'cue', position: vec(0, 0) },
        // No explicit id ⇒ default `ball1`.
        { position: vec(1, 0), lockedEditable: ['mass', 'initialPosition'] },
      ],
      statics: [{ id: 'g', type: 'goal', position: vec(0, 0), half: vec(1, 1) }],
    })
    expect(s.lockedEditablePerBall).toEqual({ ball1: ['mass', 'initialPosition'] })
  })

  it('omits lockedEditablePerBall entirely when no ball declares a lock', () => {
    expect(stage.lockedEditablePerBall).toBeUndefined()
  })
})

describe('validateStageData', () => {
  const valid = {
    id: 1,
    title: 't',
    theme: 't',
    learningGoal: '',
    objective: '',
    observationLevel: 1,
    lockedEditable: ['gravity'],
    initialParams: { gravityG: 1, gravityEnabled: true, friction: 0 },
    camera: { center: { x: 0, y: 0 }, metersWide: 10 },
    balls: [{ position: { x: 0, y: 0 } }],
    statics: [{ id: 'g', type: 'goal', position: { x: 0, y: 0 }, half: { x: 1, y: 1 } }],
  }

  it('accepts a well-formed stage and returns it', () => {
    expect(() => validateStageData(valid)).not.toThrow()
    expect(validateStageData(valid)).toBe(valid)
  })

  it('accepts a per-ball lockedEditable and rejects unknown / global keys', () => {
    expect(() =>
      validateStageData({ ...valid, balls: [{ position: { x: 0, y: 0 }, lockedEditable: ['mass', 'charge'] }] }),
    ).not.toThrow()
    // Unknown key.
    expect(() =>
      validateStageData({ ...valid, balls: [{ position: { x: 0, y: 0 }, lockedEditable: ['nope'] }] }),
    ).toThrow(/lockedEditable/)
    // A global lever (gravity) is not a per-ball key.
    expect(() =>
      validateStageData({ ...valid, balls: [{ position: { x: 0, y: 0 }, lockedEditable: ['gravity'] }] }),
    ).toThrow(/per-ball key/)
    // Must be an array.
    expect(() =>
      validateStageData({ ...valid, balls: [{ position: { x: 0, y: 0 }, lockedEditable: 'mass' }] }),
    ).toThrow(/lockedEditable/)
  })

  it('accepts a hazard static and a goal speed window', () => {
    const statics = [
      { id: 'g', type: 'goal', position: { x: 0, y: 0 }, half: { x: 1, y: 1 }, minSpeed: 2, maxSpeed: 5 },
      { id: 'h', type: 'hazard', position: { x: 3, y: 1 }, half: { x: 0.5, y: 0.5 } },
    ]
    expect(() => validateStageData({ ...valid, statics })).not.toThrow()
  })

  it('accepts a goal arrival-time window and rejects a non-numeric bound', () => {
    const statics = [
      { id: 'g', type: 'goal', position: { x: 0, y: 0 }, half: { x: 1, y: 1 }, minTime: 2, maxTime: 6 },
    ]
    expect(() => validateStageData({ ...valid, statics })).not.toThrow()
    expect(() =>
      validateStageData({
        ...valid,
        statics: [{ id: 'g', type: 'goal', position: { x: 0, y: 0 }, half: { x: 1, y: 1 }, maxTime: 'soon' }],
      }),
    ).toThrow(/maxTime/)
  })

  it('accepts an optional display `order` and rejects a non-numeric one', () => {
    expect(() => validateStageData({ ...valid, order: 3 })).not.toThrow()
    expect(() => validateStageData({ ...valid, order: -1.5 })).not.toThrow()
    expect(() => validateStageData({ ...valid, order: 'first' })).toThrow(/order/)
  })

  it('accepts requiredEditables (open levers) and rejects unknown / locked / position-without-range', () => {
    // `valid` locks gravity and has no positionRange.
    expect(() => validateStageData({ ...valid, requiredEditables: ['friction'] })).not.toThrow()
    expect(() => validateStageData({ ...valid, requiredEditables: ['nope'] })).toThrow(/requiredEditables/)
    // A required lever may not also be locked (the stage would forbid its own solution).
    expect(() => validateStageData({ ...valid, requiredEditables: ['gravity'] })).toThrow(/lockedEditable/)
    // initialPosition is inert without a placement range.
    expect(() => validateStageData({ ...valid, requiredEditables: ['initialPosition'] })).toThrow(/positionRange/)
    expect(() =>
      validateStageData({
        ...valid,
        requiredEditables: ['initialPosition'],
        positionRange: { min: { x: -1, y: 0 }, max: { x: 1, y: 2 } },
      }),
    ).not.toThrow()
  })

  it('accepts the duration-at-least and parameter-range extra goals', () => {
    const extraGoals = [
      { id: 'a', label: '', hint: '', coins: 1, condition: { kind: 'durationAtLeast', value: 4 } },
      { id: 'b', label: '', hint: '', coins: 1, condition: { kind: 'range', metric: 'mass', min: 2, max: 5 } },
      { id: 'c', label: '', hint: '', coins: 1, condition: { kind: 'range', metric: 'charge', max: 3 } },
    ]
    expect(() => validateStageData({ ...valid, extraGoals })).not.toThrow()
  })

  it('rejects a range with an unknown metric or no bounds', () => {
    const bad = (condition: unknown) =>
      validateStageData({ ...valid, extraGoals: [{ id: 'k', label: '', hint: '', coins: 1, condition }] })
    expect(() => bad({ kind: 'range', metric: 'wat', min: 1 })).toThrow(/metric/)
    expect(() => bad({ kind: 'range', metric: 'mass' })).toThrow(/min.*max|min\/max/)
    expect(() => bad({ kind: 'range', metric: 'mass', min: 'lo' })).toThrow(/min/)
  })

  it('accepts a waypoint gate and a breakable wall', () => {
    const statics = [
      { id: 'gate', type: 'waypoint', position: { x: 0, y: 2 }, half: { x: 0.6, y: 1 }, order: 1 },
      { id: 'brick', type: 'wall', position: { x: 2, y: 1 }, half: { x: 0.4, y: 1.5 }, breakEnergy: 20 },
      { id: 'g', type: 'goal', position: { x: 4, y: 0.6 }, half: { x: 1, y: 0.7 } },
    ]
    expect(() => validateStageData({ ...valid, statics })).not.toThrow()
  })

  it('accepts an attractor (point central-force source)', () => {
    const statics = [
      { id: 'star', type: 'attractor', position: { x: 0, y: 0 }, gm: 36, softening: 0.6 },
      { id: 'g', type: 'goal', position: { x: 4, y: 0 }, half: { x: 1, y: 1 } },
    ]
    expect(() => validateStageData({ ...valid, statics })).not.toThrow()
    // softening is optional.
    const noSoft = [{ id: 'star', type: 'attractor', position: { x: 0, y: 0 }, gm: 20 }]
    expect(() => validateStageData({ ...valid, statics: noSoft })).not.toThrow()
  })

  it('accepts a circular arc and rejects malformed ones', () => {
    const arc = {
      id: 'a', type: 'arc', position: { x: 0, y: 0 }, radius: 2,
      startAngle: 0, endAngle: Math.PI, concave: true,
    }
    expect(() => validateStageData({ ...valid, statics: [...valid.statics, arc] })).not.toThrow()
    // concave is optional.
    const { concave: _c, ...noConcave } = arc
    void _c
    expect(() => validateStageData({ ...valid, statics: [noConcave] })).not.toThrow()
    // radius / angles are required and numeric.
    expect(() =>
      validateStageData({ ...valid, statics: [{ id: 'a', type: 'arc', position: { x: 0, y: 0 }, startAngle: 0, endAngle: 1 }] }),
    ).toThrow(/arc needs numeric radius/)
    expect(() =>
      validateStageData({ ...valid, statics: [{ id: 'a', type: 'arc', position: { x: 0, y: 0 }, radius: 2, startAngle: 0 }] }),
    ).toThrow(/arc needs numeric startAngle\/endAngle/)
    expect(() =>
      validateStageData({
        ...valid,
        statics: [{ id: 'a', type: 'arc', position: { x: 0, y: 0 }, radius: 2, startAngle: 0, endAngle: 1, concave: 'yes' }],
      }),
    ).toThrow(/arc concave must be a boolean/)
  })

  it('rejects an attractor with a non-numeric gm or softening', () => {
    expect(() =>
      validateStageData({ ...valid, statics: [{ id: 'star', type: 'attractor', position: { x: 0, y: 0 }, gm: 'strong' }] }),
    ).toThrow(/attractor needs numeric gm/)
    expect(() =>
      validateStageData({
        ...valid,
        statics: [{ id: 'star', type: 'attractor', position: { x: 0, y: 0 }, gm: 10, softening: 'soft' }],
      }),
    ).toThrow(/attractor softening must be a number/)
  })

  it('accepts a point charge (electrostatic source)', () => {
    const statics = [
      { id: 'src', type: 'charge', position: { x: -4, y: 0 }, q: 20, softening: 0.5 },
      { id: 'g', type: 'goal', position: { x: 4, y: 0 }, half: { x: 1, y: 1 } },
    ]
    expect(() => validateStageData({ ...valid, statics })).not.toThrow()
    // softening is optional, and q may be negative.
    const noSoft = [{ id: 'src', type: 'charge', position: { x: 0, y: 0 }, q: -8 }]
    expect(() => validateStageData({ ...valid, statics: noSoft })).not.toThrow()
    // a solid-surface charge (exact 1/r² + crash) is accepted too.
    const solid = [{ id: 'src', type: 'charge', position: { x: 0, y: 0 }, q: 20, surfaceRadius: 0.7 }]
    expect(() => validateStageData({ ...valid, statics: solid })).not.toThrow()
  })

  it('rejects a charge with a non-numeric q, softening, or surfaceRadius, and a missing position', () => {
    expect(() =>
      validateStageData({ ...valid, statics: [{ id: 'src', type: 'charge', position: { x: 0, y: 0 }, q: 'strong' }] }),
    ).toThrow(/charge needs numeric q/)
    expect(() =>
      validateStageData({
        ...valid,
        statics: [{ id: 'src', type: 'charge', position: { x: 0, y: 0 }, q: 5, softening: 'soft' }],
      }),
    ).toThrow(/charge softening must be a number/)
    expect(() =>
      validateStageData({
        ...valid,
        statics: [{ id: 'src', type: 'charge', position: { x: 0, y: 0 }, q: 5, surfaceRadius: 'big' }],
      }),
    ).toThrow(/charge surfaceRadius must be a number/)
    expect(() =>
      validateStageData({ ...valid, statics: [{ id: 'src', type: 'charge', q: 5 }] }),
    ).toThrow(/charge needs position/)
  })

  it('accepts uniform electric/magnetic field params', () => {
    expect(() =>
      validateStageData({
        ...valid,
        initialParams: { gravityG: 1, gravityEnabled: false, friction: 0, electricField: { x: 2, y: -3 }, magneticField: 1.5 },
      }),
    ).not.toThrow()
  })

  it('rejects a non-Vec2 electric field or non-numeric magnetic field', () => {
    expect(() =>
      validateStageData({ ...valid, initialParams: { gravityG: 1, gravityEnabled: true, friction: 0, electricField: 5 } }),
    ).toThrow(/electricField must be a Vec2/)
    expect(() =>
      validateStageData({ ...valid, initialParams: { gravityG: 1, gravityEnabled: true, friction: 0, magneticField: 'strong' } }),
    ).toThrow(/magneticField must be a number/)
  })

  it('accepts a fluid zone (buoyancy + drag region)', () => {
    const statics = [
      { id: 'pool', type: 'fluid', position: { x: 0, y: 3 }, half: { x: 2, y: 3 }, density: 6, drag: 2 },
      { id: 'g', type: 'goal', position: { x: 0, y: 6 }, half: { x: 1, y: 0.6 } },
    ]
    expect(() => validateStageData({ ...valid, statics })).not.toThrow()
  })

  it('rejects a fluid zone with non-numeric density/drag or missing extents', () => {
    expect(() =>
      validateStageData({
        ...valid,
        statics: [{ id: 'pool', type: 'fluid', position: { x: 0, y: 0 }, half: { x: 2, y: 2 }, density: 'thick', drag: 2 }],
      }),
    ).toThrow(/fluid needs numeric density\/drag/)
    expect(() =>
      validateStageData({ ...valid, statics: [{ id: 'pool', type: 'fluid', position: { x: 0, y: 0 }, density: 6, drag: 2 }] }),
    ).toThrow(/fluid needs position\/half/)
  })

  it('accepts a field zone (constant and time-varying)', () => {
    const constant = [
      { id: 'dee', type: 'field', position: { x: 0, y: 0 }, half: { x: 2, y: 2 }, magneticField: 1 },
      ...valid.statics,
    ]
    expect(() => validateStageData({ ...valid, statics: constant })).not.toThrow()
    const oscillating = [
      {
        id: 'gap', type: 'field', position: { x: 0, y: 0 }, half: { x: 0.4, y: 2 },
        electricField: { x: 3, y: 0 },
        oscillation: { waveform: 'square', frequency: 0.16, phase: 0 },
      },
      ...valid.statics,
    ]
    expect(() => validateStageData({ ...valid, statics: oscillating })).not.toThrow()
  })

  it('rejects a field zone with bad extents, field type, or oscillation', () => {
    expect(() =>
      validateStageData({ ...valid, statics: [{ id: 'z', type: 'field', position: { x: 0, y: 0 }, magneticField: 1 }] }),
    ).toThrow(/field needs position\/half/)
    expect(() =>
      validateStageData({
        ...valid,
        statics: [{ id: 'z', type: 'field', position: { x: 0, y: 0 }, half: { x: 1, y: 1 }, magneticField: 'strong' }],
      }),
    ).toThrow(/field magneticField must be a number/)
    expect(() =>
      validateStageData({
        ...valid,
        statics: [
          { id: 'z', type: 'field', position: { x: 0, y: 0 }, half: { x: 1, y: 1 }, electricField: { x: 1, y: 0 }, oscillation: { waveform: 'triangle', frequency: 1, phase: 0 } },
        ],
      }),
    ).toThrow(/oscillation waveform must be/)
    expect(() =>
      validateStageData({
        ...valid,
        statics: [
          { id: 'z', type: 'field', position: { x: 0, y: 0 }, half: { x: 1, y: 1 }, magneticField: 1, oscillation: { waveform: 'sine', frequency: 'fast', phase: 0 } },
        ],
      }),
    ).toThrow(/oscillation needs numeric frequency\/phase/)
  })

  it('rejects a non-numeric goal speed bound and a malformed hazard', () => {
    expect(() =>
      validateStageData({
        ...valid,
        statics: [{ id: 'g', type: 'goal', position: { x: 0, y: 0 }, half: { x: 1, y: 1 }, minSpeed: 'fast' }],
      }),
    ).toThrow(/minSpeed/)
    expect(() =>
      validateStageData({ ...valid, statics: [{ id: 'h', type: 'hazard', position: { x: 0, y: 0 } }] }),
    ).toThrow(/hazard needs position\/half/)
  })

  it('rejects a non-numeric breakEnergy / waypoint order and a malformed waypoint', () => {
    expect(() =>
      validateStageData({
        ...valid,
        statics: [{ id: 'b', type: 'wall', position: { x: 0, y: 0 }, half: { x: 1, y: 1 }, breakEnergy: 'lots' }],
      }),
    ).toThrow(/breakEnergy/)
    expect(() =>
      validateStageData({
        ...valid,
        statics: [{ id: 'w', type: 'waypoint', position: { x: 0, y: 0 }, half: { x: 1, y: 1 }, order: 'first' }],
      }),
    ).toThrow(/order/)
    expect(() =>
      validateStageData({ ...valid, statics: [{ id: 'w', type: 'waypoint', position: { x: 0, y: 0 } }] }),
    ).toThrow(/waypoint needs position\/half/)
  })

  it('accepts springs (ball↔anchor and ball↔ball) with valid endpoints', () => {
    const springs = [
      { id: 's1', type: 'spring', a: { anchor: { x: 0, y: 3 } }, b: { body: 'm' }, k: 4, restLength: 2 },
      { id: 's2', type: 'spring', a: { body: 'm' }, b: { body: 'n' }, k: 6, restLength: 1, damping: 0.5 },
    ]
    const balls = [
      { id: 'm', position: { x: 1, y: 3 } },
      { id: 'n', position: { x: 3, y: 3 } },
    ]
    expect(() => validateStageData({ ...valid, balls, springs })).not.toThrow()
  })

  it('rejects a spring with a dangling body reference or non-numeric k', () => {
    const balls = [{ id: 'm', position: { x: 1, y: 3 } }]
    expect(() =>
      validateStageData({
        ...valid,
        balls,
        springs: [{ id: 's', type: 'spring', a: { body: 'ghost' }, b: { anchor: { x: 0, y: 0 } }, k: 4, restLength: 1 }],
      }),
    ).toThrow(/not a ball id/)
    expect(() =>
      validateStageData({
        ...valid,
        balls,
        springs: [{ id: 's', type: 'spring', a: { body: 'm' }, b: { anchor: { x: 0, y: 0 } }, k: 'stiff', restLength: 1 }],
      }),
    ).toThrow(/k\/restLength/)
    expect(() =>
      validateStageData({
        ...valid,
        balls,
        springs: [{ id: 's', type: 'spring', a: { body: 'm' }, b: {}, k: 4, restLength: 1 }],
      }),
    ).toThrow(/needs "body" or "anchor"/)
  })

  it('accepts ropes (ball↔anchor) with valid endpoints, length and optional breakTension', () => {
    const balls = [{ id: 'bob', position: { x: 0, y: 2 } }]
    const ropes = [
      { id: 'r1', type: 'rope', a: { anchor: { x: 0, y: 5 } }, b: { body: 'bob' }, length: 3 },
      { id: 'r2', type: 'rope', a: { anchor: { x: 0, y: 5 } }, b: { body: 'bob' }, length: 3, breakTension: 20 },
    ]
    expect(() => validateStageData({ ...valid, balls, ropes })).not.toThrow()
  })

  it('accepts a rope routed over fixed pulleys (pulleys: Vec2[])', () => {
    const balls = [
      { id: 'a', position: { x: -0.4, y: 5 } },
      { id: 'b', position: { x: 0.4, y: 3 } },
    ]
    const ropes = [
      {
        id: 'r',
        type: 'rope',
        a: { body: 'a' },
        b: { body: 'b' },
        length: 9,
        pulleys: [{ x: -0.4, y: 8 }, { x: 0.4, y: 8 }],
      },
    ]
    expect(() => validateStageData({ ...valid, balls, ropes })).not.toThrow()
  })

  it('accepts a rope routed over a movable pulley (a { body } ball reference)', () => {
    const balls = [
      { id: 'load', position: { x: 0, y: 3 } },
      { id: 'effort', position: { x: 0.7, y: 7 } },
    ]
    const ropes = [
      {
        id: 'r',
        type: 'rope',
        a: { anchor: { x: -0.7, y: 9 } },
        b: { body: 'effort' },
        length: 14,
        pulleys: [{ body: 'load' }, { x: 0.7, y: 9 }],
      },
    ]
    expect(() => validateStageData({ ...valid, balls, ropes })).not.toThrow()
  })

  it('rejects a movable pulley whose body reference is dangling', () => {
    const balls = [{ id: 'effort', position: { x: 0.7, y: 7 } }]
    expect(() =>
      validateStageData({
        ...valid,
        balls,
        ropes: [
          {
            id: 'r',
            type: 'rope',
            a: { anchor: { x: -0.7, y: 9 } },
            b: { body: 'effort' },
            length: 14,
            pulleys: [{ body: 'ghost' }, { x: 0.7, y: 9 }],
          },
        ],
      }),
    ).toThrow(/not a ball id/)
  })

  it('rejects a rope whose pulleys are not an array of Vec2', () => {
    const balls = [{ id: 'bob', position: { x: 0, y: 2 } }]
    expect(() =>
      validateStageData({
        ...valid,
        balls,
        ropes: [{ id: 'r', type: 'rope', a: { anchor: { x: 0, y: 5 } }, b: { body: 'bob' }, length: 3, pulleys: { x: 0, y: 8 } }],
      }),
    ).toThrow(/pulleys must be an array/)
    expect(() =>
      validateStageData({
        ...valid,
        balls,
        ropes: [{ id: 'r', type: 'rope', a: { anchor: { x: 0, y: 5 } }, b: { body: 'bob' }, length: 3, pulleys: [{ x: 0 }] }],
      }),
    ).toThrow(/pulleys\[0\] must be a Vec2/)
  })

  it('rejects a rope with a dangling body ref, non-numeric length/breakTension, or wrong type', () => {
    const balls = [{ id: 'bob', position: { x: 0, y: 2 } }]
    expect(() =>
      validateStageData({
        ...valid,
        balls,
        ropes: [{ id: 'r', type: 'rope', a: { body: 'ghost' }, b: { anchor: { x: 0, y: 0 } }, length: 3 }],
      }),
    ).toThrow(/not a ball id/)
    expect(() =>
      validateStageData({
        ...valid,
        balls,
        ropes: [{ id: 'r', type: 'rope', a: { body: 'bob' }, b: { anchor: { x: 0, y: 0 } }, length: 'long' }],
      }),
    ).toThrow(/numeric length/)
    expect(() =>
      validateStageData({
        ...valid,
        balls,
        ropes: [{ id: 'r', type: 'rope', a: { body: 'bob' }, b: { anchor: { x: 0, y: 0 } }, length: 3, breakTension: 'lots' }],
      }),
    ).toThrow(/breakTension/)
    expect(() =>
      validateStageData({
        ...valid,
        balls,
        ropes: [{ id: 'r', type: 'spring', a: { body: 'bob' }, b: { anchor: { x: 0, y: 0 } }, length: 3 }],
      }),
    ).toThrow(/type "rope"/)
  })

  it('rejects malformed stages with a helpful message', () => {
    expect(() => validateStageData({ ...valid, id: 'x' })).toThrow(/id/)
    expect(() => validateStageData({ ...valid, observationLevel: 9 })).toThrow(/observationLevel/)
    expect(() => validateStageData({ ...valid, balls: [] })).toThrow(/balls/)
    expect(() => validateStageData({ ...valid, statics: [{ id: 's', type: 'blob' }] })).toThrow(
      /unknown type/,
    )
    expect(() =>
      validateStageData({
        ...valid,
        extraGoals: [{ id: 'k', label: '', hint: '', coins: 1, condition: { kind: 'nope', value: 1 } }],
      }),
    ).toThrow(/unknown condition/)
    expect(() => validateStageData({ ...valid, lockedEditable: ['spin'] })).toThrow(/lockedEditable/)
  })
})

describe('evalCondition', () => {
  it('treats gravity-off as 0 G', () => {
    const off = trial({ params: { gravityG: 1, gravityEnabled: false, friction: 0 } })
    const on = trial({ params: { gravityG: 1, gravityEnabled: true, friction: 0 } })
    expect(evalCondition({ kind: 'gravityAtMost', value: 0.4 }, off)).toBe(true)
    expect(evalCondition({ kind: 'gravityAtMost', value: 0.4 }, on)).toBe(false)
  })

  it('checks durationAtLeast (所要時間 ≥)', () => {
    expect(evalCondition({ kind: 'durationAtLeast', value: 4 }, trial({ duration: 5 }))).toBe(true)
    expect(evalCondition({ kind: 'durationAtLeast', value: 4 }, trial({ duration: 3 }))).toBe(false)
  })

  it('range bounds an editable parameter by min and/or max', () => {
    const between = { kind: 'range', metric: 'mass', min: 2, max: 5 } as const
    expect(evalCondition(between, trial({ mass: 3 }))).toBe(true)
    expect(evalCondition(between, trial({ mass: 1 }))).toBe(false) // below min
    expect(evalCondition(between, trial({ mass: 9 }))).toBe(false) // above max
    // One-sided range (only max); an absent lever reads as 0.
    const capCharge = { kind: 'range', metric: 'charge', max: 2 } as const
    expect(evalCondition(capCharge, trial({ charge: 5 }))).toBe(false)
    expect(evalCondition(capCharge, trial({}))).toBe(true) // neutral ball ⇒ charge 0 ≤ 2
  })

  it('"and" requires every sub-condition', () => {
    const cond = evalCondition.bind(null, {
      kind: 'and',
      of: [
        { kind: 'initSpeedAtLeast', value: 3 },
        { kind: 'frictionAtMost', value: 0.2 },
      ],
    })
    expect(cond(trial({ initVx: 4, params: { gravityG: 1, gravityEnabled: true, friction: 0.1 } }))).toBe(true)
    expect(cond(trial({ initVx: 4, params: { gravityG: 1, gravityEnabled: true, friction: 0.5 } }))).toBe(false)
  })
})
