import { describe, expect, it } from 'vitest'
import {
  acuteAngleFromHorizontalDeg,
  collinearLaneOffsets,
  pickLabelPlacement,
  protractorAngleDeg,
  rectOverlapArea,
  segmentIntersectsRect,
  type LabelAnchor,
  type Rect,
  type Seg,
} from './overlays'
import type { AppliedForce } from '@/engine'

describe('acuteAngleFromHorizontalDeg', () => {
  it('is 0 along the horizontal (either sign)', () => {
    expect(acuteAngleFromHorizontalDeg({ x: 1, y: 0 })).toBeCloseTo(0, 10)
    expect(acuteAngleFromHorizontalDeg({ x: -3, y: 0 })).toBeCloseTo(0, 10)
  })

  it('is 90 along the vertical (either sign)', () => {
    expect(acuteAngleFromHorizontalDeg({ x: 0, y: 1 })).toBeCloseTo(90, 10)
    expect(acuteAngleFromHorizontalDeg({ x: 0, y: -2 })).toBeCloseTo(90, 10)
  })

  it('folds every quadrant into the acute 0–90 range', () => {
    expect(acuteAngleFromHorizontalDeg({ x: 1, y: 1 })).toBeCloseTo(45, 10)
    expect(acuteAngleFromHorizontalDeg({ x: -1, y: -1 })).toBeCloseTo(45, 10)
    expect(acuteAngleFromHorizontalDeg({ x: -1, y: 1 })).toBeCloseTo(45, 10)
    // 30°: a 1 : √3 rise.
    expect(acuteAngleFromHorizontalDeg({ x: Math.sqrt(3), y: 1 })).toBeCloseTo(30, 6)
  })
})

describe('protractorAngleDeg', () => {
  const at = (vertex: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) =>
    protractorAngleDeg({ vertex, a, b })

  it('measures a right angle', () => {
    expect(at({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(90, 10)
  })

  it('measures a straight (180°) line', () => {
    expect(at({ x: 0, y: 0 }, { x: -1, y: 0 }, { x: 1, y: 0 })).toBeCloseTo(180, 10)
  })

  it('measures an acute angle and is translation-invariant', () => {
    expect(at({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 })).toBeCloseTo(45, 10)
    // Same shape, shifted: the angle is unchanged.
    expect(at({ x: 5, y: -2 }, { x: 6, y: -2 }, { x: 6, y: -1 })).toBeCloseTo(45, 10)
  })

  it('returns 0 for a degenerate (zero-length) arm', () => {
    expect(at({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBe(0)
  })
})

describe('collinearLaneOffsets', () => {
  const f = (x: number, y: number): AppliedForce => ({ kind: 'gravity', vector: { x, y } })

  it('spreads collinear forces into symmetric lanes (parallel or anti-parallel)', () => {
    // Gravity down + normal up are anti-parallel ⇒ one line of action ⇒ two lanes.
    const off = collinearLaneOffsets([f(0, -9.8), f(0, 4.9)])
    expect(off[0]).toBeCloseTo(-3.5) // -(LANE_SPACING)/2
    expect(off[1]).toBeCloseTo(3.5)
    expect(off[0]).toBe(-off[1]) // symmetric about 0
  })

  it('leaves a non-collinear force alone (perpendicular ⇒ its own lane)', () => {
    // A vertical pair (lanes) plus a horizontal force on its own (offset 0).
    const off = collinearLaneOffsets([f(0, -9.8), f(0, 5), f(3, 0)])
    expect(off[0]).toBe(-off[1]) // the two vertical forces share a group
    expect(off[2]).toBe(0) // the horizontal force is alone
  })

  it('gives a lone force (and zero-length forces) no offset', () => {
    expect(collinearLaneOffsets([f(1, 1)])).toEqual([0])
    expect(collinearLaneOffsets([f(0, 0), f(0, 0)])).toEqual([0, 0]) // zero vectors ignored
  })
})

describe('segmentIntersectsRect', () => {
  const r: Rect = { x: 0, y: 0, w: 10, h: 10 }
  const seg = (x1: number, y1: number, x2: number, y2: number): Seg => ({ x1, y1, x2, y2 })

  it('detects a segment crossing through the rect', () => {
    expect(segmentIntersectsRect(seg(-5, 5, 15, 5), r)).toBe(true) // horizontal sweep
    expect(segmentIntersectsRect(seg(5, -5, 5, 15), r)).toBe(true) // vertical sweep
  })

  it('detects a segment with an endpoint inside the rect', () => {
    expect(segmentIntersectsRect(seg(5, 5, 100, 100), r)).toBe(true)
  })

  it('misses a segment that stays clear of the rect', () => {
    expect(segmentIntersectsRect(seg(-5, -5, -1, 20), r)).toBe(false) // entirely left
    expect(segmentIntersectsRect(seg(0, 20, 10, 20), r)).toBe(false) // entirely below
  })
})

describe('rectOverlapArea', () => {
  it('is the intersection area when the rects overlap', () => {
    expect(rectOverlapArea({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(25)
  })
  it('is 0 for disjoint rects', () => {
    expect(rectOverlapArea({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 })).toBe(0)
  })
})

describe('pickLabelPlacement', () => {
  // Ball centred at (100,100), radius 10 in every direction; a 40×16 readout box.
  const anchor: LabelAnchor = { cx: 100, cy: 100, top: 10, bottom: 10, side: 10 }
  const bw = 40
  const bh = 16
  const pick = (segments: Seg[], placed: Rect[] = []) =>
    pickLabelPlacement(anchor, bw, bh, segments, placed, 400, 300)

  it('keeps the default spot below the body when nothing is in the way', () => {
    const p = pick([])
    expect(p.side).toBe('below')
    expect(p.displaced).toBe(false)
    expect(p.rect.x).toBeCloseTo(100 - bw / 2) // centred under the ball
    expect(p.rect.y).toBeCloseTo(100 + 10 + 4) // just below the shape edge
  })

  it('moves the readout off a downward arrow that would cross the below box', () => {
    // A long downward (screen +y) arrow from the centre passes through the below box.
    const down: Seg = { x1: 100, y1: 100, x2: 100, y2: 180 }
    const p = pick([down])
    expect(p.side).not.toBe('below')
    expect(p.displaced).toBe(true)
    // The chosen box must not intersect the arrow.
    expect(segmentIntersectsRect(down, p.rect)).toBe(false)
  })

  it('falls back to a clear side when both below and above are blocked (rest state)', () => {
    const down: Seg = { x1: 100, y1: 100, x2: 100, y2: 180 } // gravity
    const up: Seg = { x1: 100, y1: 100, x2: 100, y2: 20 } // normal support
    const p = pick([down, up])
    expect(p.side === 'left' || p.side === 'right').toBe(true)
    expect(segmentIntersectsRect(down, p.rect)).toBe(false)
    expect(segmentIntersectsRect(up, p.rect)).toBe(false)
  })

  it('avoids overlapping an already-placed readout', () => {
    // Occupy the default below spot with another box; the new one must move.
    const placed: Rect[] = [{ x: 100 - bw / 2, y: 114, w: bw, h: bh }]
    const p = pick([], placed)
    expect(p.displaced).toBe(true)
    expect(rectOverlapArea(p.rect, placed[0])).toBe(0)
  })
})
