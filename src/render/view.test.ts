import { describe, expect, it } from 'vitest'
import type { CameraFrame } from '@/stages'
import { makeCamera } from './camera'
import {
  IDENTITY_VIEW,
  ZOOM_MAX,
  ZOOM_MIN,
  effectiveFrame,
  panViewBy,
  wheelZoomFactor,
  zoomViewAt,
} from './view'

const frame: CameraFrame = { center: { x: 2, y: 3 }, metersWide: 10 }
const W = 800
const H = 600

describe('view transform', () => {
  it('identity leaves the frame unchanged', () => {
    expect(effectiveFrame(frame, IDENTITY_VIEW)).toEqual(frame)
  })

  it('zoom shrinks the visible width; pan shifts the center', () => {
    const ef = effectiveFrame(frame, { zoom: 2, pan: { x: 1, y: -1 } })
    expect(ef.metersWide).toBeCloseTo(5)
    expect(ef.center).toEqual({ x: 3, y: 2 })
  })

  it('zoomViewAt keeps the world point under the cursor fixed', () => {
    const cursor = { x: 600, y: 150 } // off-center, so pan must compensate
    const before = makeCamera(effectiveFrame(frame, IDENTITY_VIEW), W, H).toWorld(cursor)
    const view = zoomViewAt(IDENTITY_VIEW, frame, cursor, W, H, 1.8)
    const after = makeCamera(effectiveFrame(frame, view), W, H).toWorld(cursor)
    expect(view.zoom).toBeCloseTo(1.8)
    expect(after.x).toBeCloseTo(before.x, 6)
    expect(after.y).toBeCloseTo(before.y, 6)
  })

  it('clamps zoom to [ZOOM_MIN, ZOOM_MAX]', () => {
    const c = { x: 400, y: 300 }
    expect(zoomViewAt(IDENTITY_VIEW, frame, c, W, H, 100).zoom).toBe(ZOOM_MAX)
    expect(zoomViewAt(IDENTITY_VIEW, frame, c, W, H, 0.001).zoom).toBe(ZOOM_MIN)
  })

  it('panViewBy moves the center opposite the dragged world delta (grab-style)', () => {
    expect(panViewBy(IDENTITY_VIEW, { x: 1, y: 2 }).pan).toEqual({ x: -1, y: -2 })
  })

  it('wheelZoomFactor zooms in on scroll-up, out on scroll-down, normalized by mode', () => {
    expect(wheelZoomFactor(-100, 0, H)).toBeGreaterThan(1)
    expect(wheelZoomFactor(100, 0, H)).toBeLessThan(1)
    // one line (mode 1) ≈ a comparable factor to several pixels, not negligible
    expect(wheelZoomFactor(-3, 1, H)).toBeGreaterThan(1.05)
  })
})
