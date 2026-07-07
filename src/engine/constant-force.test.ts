import { describe, expect, it } from 'vitest'
import { DEFAULT_PARAMS, makeBall, step } from '@/engine/world'
import { constantForceGen, constantForcePotentialEnergy } from '@/engine/forces'
import { vec } from '@/engine/vec'
import type { Ball, ConstantForce, World, WorldParams } from '@/engine/types'

/** A minimal world with the given balls / constant-force devices. Gravity off by
 *  default so a single constant force is the only field force (isolates F=ma). */
const world = (
  balls: Ball[],
  constantForces?: ConstantForce[],
  params: Partial<WorldParams> = {},
): World => ({
  params: { ...DEFAULT_PARAMS, gravityEnabled: false, ...params },
  balls,
  statics: [],
  ...(constantForces ? { constantForces } : {}),
  reachedGoal: false,
  time: 0,
})

const cforce = (body: string, force: { x: number; y: number }, id = 'cf'): ConstantForce => ({
  id,
  type: 'constantForce',
  body,
  force,
})

describe('constant-force tether (定力装置)', () => {
  it('accelerates the targeted body at a = F/m (mass-dependent — the F=ma lesson)', () => {
    const light = world([makeBall('m', vec(0, 0), { mass: 1 })], [cforce('m', vec(6, 0))])
    const heavy = world([makeBall('m', vec(0, 0), { mass: 3 })], [cforce('m', vec(6, 0))])
    step(light)
    step(heavy)
    // After one step v = (F/m)·dt; the heavier body gains a third of the speed.
    expect(light.balls[0].velocity.x).toBeCloseTo(6 / 1 / 60, 9)
    expect(heavy.balls[0].velocity.x).toBeCloseTo(6 / 3 / 60, 9)
    // The recorded acceleration a = F/m varies with mass (gravity would not).
    expect(light.balls[0].acceleration.x).toBeCloseTo(6, 6)
    expect(heavy.balls[0].acceleration.x).toBeCloseTo(2, 6)
  })

  it('pulls in the authored force direction', () => {
    const w = world([makeBall('m', vec(0, 10), { mass: 1 })], [cforce('m', vec(0, -5))])
    step(w)
    expect(w.balls[0].velocity.x).toBeCloseTo(0, 9)
    expect(w.balls[0].velocity.y).toBeCloseTo(-5 / 60, 9)
  })

  it('records a constantForce free-body entry (and only on the targeted ball)', () => {
    const w = world([makeBall('m', vec(0, 0)), makeBall('n', vec(2, 0))], [cforce('m', vec(2, 3))])
    step(w)
    const fm = w.balls[0].appliedForces.find((a) => a.kind === 'constantForce')
    expect(fm?.vector).toMatchObject({ x: 2, y: 3 })
    expect(w.balls[1].appliedForces.some((a) => a.kind === 'constantForce')).toBe(false)
  })

  it('sums multiple devices on the same body, ignores devices on other bodies', () => {
    const w = world([makeBall('m', vec(0, 0))], [cforce('m', vec(2, 0), 'a'), cforce('m', vec(0, 4), 'b'), cforce('x', vec(99, 99), 'c')])
    expect(constantForceGen(w.balls[0], w)).toMatchObject({ x: 2, y: 4 })
  })

  it('records one free-body arrow per device (not the summed force)', () => {
    const w = world([makeBall('m', vec(0, 0))], [cforce('m', vec(2, 0), 'a'), cforce('m', vec(0, 4), 'b'), cforce('x', vec(99, 99), 'c')])
    step(w)
    const arrows = w.balls[0].appliedForces.filter((a) => a.kind === 'constantForce')
    expect(arrows).toHaveLength(2)
    // Each device contributes its own vector — not one combined arrow.
    expect(arrows.map((a) => a.vector)).toEqual(expect.arrayContaining([
      expect.objectContaining({ x: 2, y: 0 }),
      expect.objectContaining({ x: 0, y: 4 }),
    ]))
    // Each arrow still grips a point on the body surface (display-only `at`).
    expect(arrows.every((a) => a.at !== undefined)).toBe(true)
  })

  it('potential energy U = −F·r exactly, 0 when no device targets the ball', () => {
    const w = world([makeBall('m', vec(4, 5))], [cforce('m', vec(2, -3))])
    expect(constantForcePotentialEnergy(w.balls[0], w)).toBeCloseTo(-(2 * 4 + -3 * 5)) // −(8 − 15) = 7
    // A device on another body contributes nothing.
    const w2 = world([makeBall('m', vec(4, 5))], [cforce('m', vec(2, -3), 'a'), cforce('x', vec(9, 9), 'b')])
    expect(constantForcePotentialEnergy(w2.balls[0], w2)).toBeCloseTo(7)
    // No devices at all → 0.
    expect(constantForcePotentialEnergy(makeBall('m', vec(1, 1)), world([makeBall('m')]))).toBe(0)
  })

  it('conserves energy: the integrator holds KE + PE + ½·dt·(F·v) flat (conservative force)', () => {
    // Semi-implicit Euler conserves a *shadow* energy for a constant force — the naive
    // KE+PE drifts by −½·m·a²·dt² per step. The shadow form below is exact, which proves
    // constantForcePotentialEnergy is the right (negative-gradient) potential.
    const F = vec(1.5, -2.5)
    const m = 2
    const dt = 1 / 60
    const w = world([makeBall('m', vec(-3, 4), { mass: m })], [cforce('m', F)])
    const shadow = (): number => {
      const b = w.balls[0]
      const ke = 0.5 * m * (b.velocity.x ** 2 + b.velocity.y ** 2)
      const pe = constantForcePotentialEnergy(b, w)
      return ke + pe + 0.5 * dt * (F.x * b.velocity.x + F.y * b.velocity.y)
    }
    const e0 = shadow()
    for (let i = 0; i < 300; i++) step(w)
    expect(shadow()).toBeCloseTo(e0, 6)
  })

  it('is bit-invariant when no device targets the ball (absent / empty / other body)', () => {
    const mk = (cfs?: ConstantForce[]) =>
      world([makeBall('m', vec(0, 5), { mass: 1 })], cfs, { gravityEnabled: true, gravityG: 1 })
    const absent = mk()
    const empty = mk([])
    const other = mk([cforce('OTHER', vec(99, 99))])
    for (let i = 0; i < 30; i++) {
      step(absent)
      step(empty)
      step(other)
    }
    expect(empty.balls[0].position).toEqual(absent.balls[0].position)
    expect(empty.balls[0].velocity).toEqual(absent.balls[0].velocity)
    expect(other.balls[0].position).toEqual(absent.balls[0].position)
    expect(other.balls[0].velocity).toEqual(absent.balls[0].velocity)
  })
})
