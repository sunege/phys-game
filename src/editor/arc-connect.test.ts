import { describe, expect, it } from 'vitest'
import type { Arc, StaticBody, Vec2 } from '@/engine'
import { decodeStageData, encodeStageData, validateStageData, type StageData } from '@/stages'
import { connectArcEndpoint, disconnectArcEndpoint, resolveArcConnections } from './doc'
import { pickArcAnchor } from './geometry'

// --- Fixtures --------------------------------------------------------------

/** A floor wall whose top edge is the line y=0 (x ∈ [-5, 5]); corners at (±5, 0). */
const floor: StaticBody = { id: 'floor', type: 'wall', position: { x: 0, y: -0.5 }, half: { x: 5, y: 0.5 } }
/** A narrow floor whose top-right corner sits exactly at the origin (tr = (0,0)). */
const corner0: StaticBody = { id: 'floor', type: 'wall', position: { x: -2, y: -0.5 }, half: { x: 2, y: 0.5 } }
/** A wall whose left edge is x=2; top-left corner at (2,2). */
const vwall: StaticBody = { id: 'vwall', type: 'wall', position: { x: 3, y: 1 }, half: { x: 1, y: 1 } }

function stage(statics: StaticBody[], arc: Arc): { doc: StageData; arcIndex: number } {
  const doc: StageData = {
    id: 1,
    title: 't',
    theme: '',
    learningGoal: '',
    objective: 'o',
    observationLevel: 1,
    initialParams: { gravityG: 1, gravityEnabled: true, friction: 0 },
    camera: { center: { x: 0, y: 2 }, metersWide: 14 },
    balls: [{ id: 'ball', position: { x: 0, y: 5 }, radius: 0.3 }],
    statics: [...statics, arc],
    extraGoals: [],
  }
  return { doc, arcIndex: statics.length }
}

const arcAt = (over: Partial<Arc> = {}): Arc => ({
  id: 'arc',
  type: 'arc',
  position: { x: 0, y: 0 },
  radius: 2,
  startAngle: 0,
  endAngle: Math.PI / 2,
  concave: true,
  ...over,
})

const arcEnd = (a: Arc, which: 'a' | 'b'): Vec2 => {
  const ang = which === 'a' ? a.startAngle : a.endAngle
  return { x: a.position.x + a.radius * Math.cos(ang), y: a.position.y + a.radius * Math.sin(ang) }
}
const near = (a: Vec2, b: Vec2) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-6)
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y
const getArc = (doc: StageData, i: number) => doc.statics[i] as Arc

describe('arc tangent connections — solver', () => {
  it('single pin: the end lands on the vertex, radius preserved, tangent to the edge', () => {
    // Pin start end to the floor top-right corner (0,0); tangent = the top edge.
    const arc = arcAt({ position: { x: 0, y: 2 }, connect: { a: { host: 'floor', edge: 'top', pin: 'tr' } } })
    const { doc, arcIndex } = stage([corner0], arc)
    const solved = getArc(resolveArcConnections(doc), arcIndex)
    expect(solved.radius).toBeCloseTo(2, 9) // radius preserved
    near(arcEnd(solved, 'a'), { x: 0, y: 0 }) // start endpoint sits on the corner
    // Centre is directly above the contact ⇒ the radius is ⟂ to the horizontal edge.
    expect(Math.abs(solved.position.x - 0)).toBeLessThan(1e-6)
  })

  it('pin+pin with equal radii resolves to the unique circle', () => {
    const arc = arcAt({
      position: { x: 0, y: 2 },
      connect: { a: { host: 'floor', edge: 'top', pin: 'tr' }, b: { host: 'vwall', edge: 'left', pin: 'tl' } },
    })
    const { doc, arcIndex } = stage([corner0, vwall], arc)
    const solved = getArc(resolveArcConnections(doc), arcIndex)
    near(solved.position, { x: 0, y: 2 })
    expect(solved.radius).toBeCloseTo(2, 9)
    near(arcEnd(solved, 'a'), { x: 0, y: 0 }) // floor corner
    near(arcEnd(solved, 'b'), { x: 2, y: 2 }) // wall corner
  })

  it('pin+pin with mismatched radii is impossible (接続できません)', () => {
    // Taller wall ⇒ its corner is at (2,3); the two pin radii (3 vs 2) disagree.
    const tall: StaticBody = { id: 'vwall', type: 'wall', position: { x: 3, y: 1.5 }, half: { x: 1, y: 1.5 } }
    const arc = arcAt({ position: { x: 0, y: 2 }, connect: { a: { host: 'floor', edge: 'top', pin: 'tr' } } })
    const { doc, arcIndex } = stage([corner0, tall], arc)
    const resolved = resolveArcConnections(doc) // settle the first pin
    const out = connectArcEndpoint(resolved, arcIndex, 'b', { host: 'vwall', edge: 'left', pin: 'tl' })
    expect(out).toBeNull()
  })

  it('pin+slide resolves: both ends tangent, radius derived', () => {
    const arc = arcAt({
      position: { x: 0, y: 2 },
      connect: { a: { host: 'vwall', edge: 'left', pin: 'tl' }, b: { host: 'floor', edge: 'top' } },
    })
    const { doc, arcIndex } = stage([floor, vwall], arc)
    const solved = getArc(resolveArcConnections(doc), arcIndex)
    near(solved.position, { x: 0, y: 2 })
    expect(solved.radius).toBeCloseTo(2, 6)
    near(arcEnd(solved, 'a'), { x: 2, y: 2 }) // pinned at the wall corner
    near(arcEnd(solved, 'b'), { x: 0, y: 0 }) // slid onto the floor, below the centre
  })

  it('slide+slide fillet: centre sits radius away from both edges', () => {
    const arc = arcAt({ position: { x: 1, y: 1 }, radius: 1, connect: { a: { host: 'floor', edge: 'top' }, b: { host: 'vwall', edge: 'left' } } })
    const { doc, arcIndex } = stage([floor, vwall], arc)
    const solved = getArc(resolveArcConnections(doc), arcIndex)
    near(solved.position, { x: 1, y: 1 }) // distance 1 from y=0 and x=2
    expect(solved.radius).toBeCloseTo(1, 9) // radius is the lever here
    near(arcEnd(solved, 'a'), { x: 1, y: 0 })
    near(arcEnd(solved, 'b'), { x: 2, y: 1 })
  })

  it('every contact is tangent: (centre − contact) ⟂ edge direction', () => {
    const arc = arcAt({
      position: { x: 0, y: 2 },
      connect: { a: { host: 'vwall', edge: 'left', pin: 'tl' }, b: { host: 'floor', edge: 'top' } },
    })
    const { doc, arcIndex } = stage([floor, vwall], arc)
    const s = getArc(resolveArcConnections(doc), arcIndex)
    const eaContact = arcEnd(s, 'a')
    const ebContact = arcEnd(s, 'b')
    const radialA = { x: eaContact.x - s.position.x, y: eaContact.y - s.position.y }
    const radialB = { x: ebContact.x - s.position.x, y: ebContact.y - s.position.y }
    expect(Math.abs(dot(radialA, { x: 0, y: 1 }))).toBeLessThan(1e-6) // ⟂ wall-left dir (0,1)
    expect(Math.abs(dot(radialB, { x: 1, y: 0 }))).toBeLessThan(1e-6) // ⟂ floor-top dir (1,0)
  })

  it('is idempotent: resolve∘resolve == resolve', () => {
    const arc = arcAt({
      position: { x: 0, y: 2 },
      connect: { a: { host: 'floor', edge: 'top', pin: 'tr' }, b: { host: 'vwall', edge: 'left', pin: 'tl' } },
    })
    const { doc } = stage([corner0, vwall], arc)
    const once = resolveArcConnections(doc)
    const twice = resolveArcConnections(once)
    expect(twice).toEqual(once)
    expect(twice).toBe(once) // no change ⇒ same reference
  })

  it('connect/disconnect: attaching then removing leaves a plain arc', () => {
    const arc = arcAt({ position: { x: 0, y: 2 } })
    const { doc, arcIndex } = stage([corner0], arc)
    const attached = connectArcEndpoint(doc, arcIndex, 'a', { host: 'floor', edge: 'top', pin: 'tr' })
    expect(attached).not.toBeNull()
    expect(getArc(attached as StageData, arcIndex).connect?.a).toBeTruthy()
    const detached = disconnectArcEndpoint(attached as StageData, arcIndex, 'a')
    expect(getArc(detached, arcIndex).connect).toBeUndefined()
  })
})

describe('pickArcAnchor', () => {
  it('picks a wall corner as a pin (tangent = the approached edge)', () => {
    const got = pickArcAnchor([floor], { x: 5, y: 0 }, 0.3)
    expect(got).toEqual({ host: 'floor', edge: 'top', pin: 'tr' })
  })

  it('picks a wall edge midpoint as a slide (no pin)', () => {
    const got = pickArcAnchor([floor], { x: 0, y: 0.05 }, 0.3)
    expect(got).toEqual({ host: 'floor', edge: 'top' })
  })

  it('picks a slope endpoint as a pin and the segment as a slide', () => {
    const slope: StaticBody = { id: 'sl', type: 'slope', a: { x: -2, y: 0 }, b: { x: 2, y: 4 } }
    expect(pickArcAnchor([slope], { x: -2, y: 0 }, 0.3)).toEqual({ host: 'sl', edge: 'slope', pin: 'a' })
    expect(pickArcAnchor([slope], { x: 0, y: 2 }, 0.3)).toEqual({ host: 'sl', edge: 'slope' })
  })

  it('returns null when nothing is within reach', () => {
    expect(pickArcAnchor([floor], { x: 0, y: 5 }, 0.3)).toBeNull()
  })
})

describe('schema: arc connect metadata round-trips', () => {
  it('validates and survives encode/decode', () => {
    const arc = arcAt({
      connect: { a: { host: 'floor', edge: 'top', pin: 'tr' }, b: { host: 'vwall', edge: 'left' } },
    })
    const { doc, arcIndex } = stage([corner0, vwall], arc)
    expect(() => validateStageData(doc)).not.toThrow()
    const round = decodeStageData(encodeStageData(doc))
    expect((round.statics[arcIndex] as Arc).connect).toEqual(arc.connect)
  })

  it('rejects a malformed connection edge', () => {
    const arc = arcAt({ connect: { a: { host: 'floor', edge: 'diagonal' as 'top' } } })
    const { doc } = stage([corner0], arc)
    expect(() => validateStageData(doc)).toThrow()
  })
})
