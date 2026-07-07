import { describe, expect, it } from 'vitest'
import {
  clampSlopeAngleDeg,
  isAdjustableSlope,
  setSlopeAngleDeg,
  slopeAngleDeg,
  slopeFree,
  slopeLength,
  slopePivot,
} from './slope'
import type { Slope } from './types'

/** A fixed (non-adjustable) horizontal slope from (0,0) to (4,0). */
const fixed = (): Slope => ({ id: 's', type: 'slope', a: { x: 0, y: 0 }, b: { x: 4, y: 0 } })

/** Adjustable variant: pivot at end `a`, range 0–60°. */
const adjustable = (): Slope => ({ ...fixed(), pivot: 'a', minAngleDeg: 0, maxAngleDeg: 60 })

describe('adjustable slope geometry', () => {
  it('is adjustable only when pivot + min + max are all set', () => {
    expect(isAdjustableSlope(fixed())).toBe(false)
    expect(isAdjustableSlope({ ...fixed(), pivot: 'a' })).toBe(false)
    expect(isAdjustableSlope({ ...fixed(), pivot: 'a', minAngleDeg: 0 })).toBe(false)
    expect(isAdjustableSlope(adjustable())).toBe(true)
  })

  it('pivot/free follow the pivot end', () => {
    const a = adjustable()
    expect(slopePivot(a)).toEqual({ x: 0, y: 0 })
    expect(slopeFree(a)).toEqual({ x: 4, y: 0 })
    const b: Slope = { ...a, pivot: 'b' }
    expect(slopePivot(b)).toEqual({ x: 4, y: 0 })
    expect(slopeFree(b)).toEqual({ x: 0, y: 0 })
  })

  it('reports the pivot→free angle from horizontal', () => {
    expect(slopeAngleDeg(adjustable())).toBeCloseTo(0)
    // pivot b → free a points along −x ⇒ 180°.
    expect(slopeAngleDeg({ ...adjustable(), pivot: 'b' })).toBeCloseTo(180)
  })

  it('setSlopeAngleDeg swings the free end at constant length, pinning the pivot', () => {
    const s = adjustable()
    const L = slopeLength(s)
    setSlopeAngleDeg(s, 30)
    // Pivot a stays put; length preserved; new angle is 30°.
    expect(s.a).toEqual({ x: 0, y: 0 })
    expect(slopeLength(s)).toBeCloseTo(L)
    expect(slopeAngleDeg(s)).toBeCloseTo(30)
    expect(s.b.x).toBeCloseTo(L * Math.cos(Math.PI / 6))
    expect(s.b.y).toBeCloseTo(L * Math.sin(Math.PI / 6))
  })

  it('clamps the target angle to the authored range', () => {
    expect(clampSlopeAngleDeg(adjustable(), 90)).toBe(60)
    expect(clampSlopeAngleDeg(adjustable(), -30)).toBe(0)
    const s = adjustable()
    setSlopeAngleDeg(s, 90) // beyond max 60 ⇒ clamped
    expect(slopeAngleDeg(s)).toBeCloseTo(60)
  })

  it('pins end b and moves a when pivot is b', () => {
    const s: Slope = { ...adjustable(), pivot: 'b', minAngleDeg: 90, maxAngleDeg: 180 }
    const L = slopeLength(s)
    setSlopeAngleDeg(s, 180)
    expect(s.b).toEqual({ x: 4, y: 0 }) // pivot b unmoved
    expect(s.a.x).toBeCloseTo(4 - L) // free end a swung to point along −x
    expect(s.a.y).toBeCloseTo(0)
    expect(slopeLength(s)).toBeCloseTo(L)
  })

  it('is a no-op on a fixed slope', () => {
    const s = fixed()
    setSlopeAngleDeg(s, 45)
    expect(s.a).toEqual({ x: 0, y: 0 })
    expect(s.b).toEqual({ x: 4, y: 0 })
  })
})
