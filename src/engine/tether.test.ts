import { describe, expect, it } from 'vitest'
import { constrainToTethers, tetherConstraints } from '@/engine/collision'
import { makeBall, DEFAULT_PARAMS } from '@/engine/world'
import { length, sub, vec } from '@/engine/vec'
import type { Rope, World } from '@/engine/types'

const world = (balls: World['balls'], ropes?: Rope[]): World => ({
  params: { ...DEFAULT_PARAMS },
  balls,
  statics: [],
  ...(ropes ? { ropes } : {}),
  reachedGoal: false,
  time: 0,
})

describe('tetherConstraints / constrainToTethers', () => {
  it('returns nothing for an untethered ball (no-op projection)', () => {
    const w = world([makeBall('m', vec(2, 3))])
    expect(tetherConstraints(w, 'm')).toEqual([])
    const p = vec(99, -99)
    expect(constrainToTethers(w, 'm', p)).toBe(p) // same point, free placement
  })

  it('a tension rope confines the centre to the reachable disk around the anchor', () => {
    const rope: Rope = { id: 'r', type: 'rope', a: { anchor: vec(0, 5) }, b: { body: 'm' }, length: 3 }
    const w = world([makeBall('m', vec(0, 2))], [rope])
    const [c] = tetherConstraints(w, 'm')
    expect(c).toEqual({ origin: vec(0, 5), radius: 3, rigid: false })

    // Inside the disk: untouched.
    const inside = vec(1, 4)
    expect(constrainToTethers(w, 'm', inside)).toBe(inside)
    // Outside: pulled back onto the boundary (distance == length, direction kept).
    const out = constrainToTethers(w, 'm', vec(0, -10))
    expect(length(sub(out, vec(0, 5)))).toBeCloseTo(3, 9)
    expect(out.x).toBeCloseTo(0, 9)
    expect(out.y).toBeCloseTo(2, 9) // straight down from the anchor
  })

  it('a rigid rod pins the centre to its circle (both too-far and too-close snap)', () => {
    const rod: Rope = { id: 'r', type: 'rope', a: { anchor: vec(0, 0) }, b: { body: 'm' }, length: 4, rigid: true }
    const w = world([makeBall('m', vec(4, 0))], [rod])
    expect(tetherConstraints(w, 'm')[0].rigid).toBe(true)

    const far = constrainToTethers(w, 'm', vec(10, 0))
    expect(length(far)).toBeCloseTo(4, 9)
    const near = constrainToTethers(w, 'm', vec(1, 0)) // inside the circle → pushed out
    expect(length(near)).toBeCloseTo(4, 9)
  })

  it('uses the other ball position as the origin for a ball↔ball tether', () => {
    const w = world([makeBall('a', vec(0, 0)), makeBall('b', vec(6, 0))], [
      { id: 'r', type: 'rope', a: { body: 'a' }, b: { body: 'b' }, length: 2 },
    ])
    const [c] = tetherConstraints(w, 'a')
    expect(c.origin).toEqual(vec(6, 0)) // ball b's current position
    const out = constrainToTethers(w, 'a', vec(0, 0))
    expect(length(sub(out, vec(6, 0)))).toBeCloseTo(2, 9)
  })

  it('shifts the origin by the attach offset so the attach point honours the length', () => {
    const w = world([makeBall('m', vec(0, 0))], [
      { id: 'r', type: 'rope', a: { anchor: vec(0, 10) }, b: { body: 'm', at: vec(1, 0) }, length: 5, rigid: true },
    ])
    const [c] = tetherConstraints(w, 'm')
    expect(c.origin).toEqual(vec(-1, 10)) // anchor − attach offset
  })

  it('skips pulley ropes (path-length constraint, not a simple disk)', () => {
    const w = world([makeBall('m', vec(0, 0))], [
      { id: 'r', type: 'rope', a: { anchor: vec(0, 5) }, b: { body: 'm' }, length: 3, pulleys: [vec(1, 5)] },
    ])
    expect(tetherConstraints(w, 'm')).toEqual([])
    const p = vec(50, 50)
    expect(constrainToTethers(w, 'm', p)).toBe(p)
  })

  it('ignores a broken rope', () => {
    const w = world([makeBall('m', vec(0, 0))], [
      { id: 'r', type: 'rope', a: { anchor: vec(0, 5) }, b: { body: 'm' }, length: 3, broken: true },
    ])
    expect(tetherConstraints(w, 'm')).toEqual([])
  })
})
