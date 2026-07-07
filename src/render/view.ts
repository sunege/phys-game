import type { Vec2 } from '@/engine'
import type { CameraFrame } from '@/stages'
import { makeCamera } from './camera'

/**
 * A user-controlled view transform layered on top of a stage's default camera
 * frame: zoom (mouse wheel) and pan (right-drag). Identity == the stage default,
 * so "reset view" is simply `IDENTITY_VIEW`. Kept separate from the stage's
 * stored camera so navigating the view never mutates stage data.
 */
export interface ViewTransform {
  /** Scale multiplier on the default frame (2 = twice as zoomed in). */
  zoom: number
  /** World-space offset added to the default frame center. */
  pan: Vec2
}

export const IDENTITY_VIEW: ViewTransform = { zoom: 1, pan: { x: 0, y: 0 } }

export const ZOOM_MIN = 0.2
export const ZOOM_MAX = 8

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** The camera frame to actually render with, after applying the view transform. */
export function effectiveFrame(frame: CameraFrame, view: ViewTransform): CameraFrame {
  return {
    center: { x: frame.center.x + view.pan.x, y: frame.center.y + view.pan.y },
    metersWide: frame.metersWide / view.zoom,
  }
}

/**
 * Multiply the zoom by `factor`, keeping the world point under `cursor` (canvas
 * pixels) fixed on screen — the standard zoom-to-cursor behavior. Pan is shifted
 * to compensate for the scale change. Zoom is clamped to [ZOOM_MIN, ZOOM_MAX]
 * (at a limit the cursor point still stays put since the scale stops changing).
 */
export function zoomViewAt(
  view: ViewTransform,
  frame: CameraFrame,
  cursor: Vec2,
  widthPx: number,
  heightPx: number,
  factor: number,
): ViewTransform {
  const zoom = clamp(view.zoom * factor, ZOOM_MIN, ZOOM_MAX)
  const before = makeCamera(effectiveFrame(frame, view), widthPx, heightPx).toWorld(cursor)
  const zoomed: ViewTransform = { zoom, pan: view.pan }
  const after = makeCamera(effectiveFrame(frame, zoomed), widthPx, heightPx).toWorld(cursor)
  return { zoom, pan: { x: view.pan.x + before.x - after.x, y: view.pan.y + before.y - after.y } }
}

/**
 * Pan by a world-space drag delta — the world vector the cursor moved over while
 * dragging. The center moves opposite the drag so content tracks the cursor
 * (grab-and-move), which is the natural panning feel.
 */
export function panViewBy(view: ViewTransform, dWorld: Vec2): ViewTransform {
  return { zoom: view.zoom, pan: { x: view.pan.x - dWorld.x, y: view.pan.y - dWorld.y } }
}

/**
 * Convert a wheel event's delta to a multiplicative zoom factor, normalized
 * across deltaMode (pixels / lines / pages) so a notch feels the same anywhere.
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number, heightPx: number): number {
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? heightPx : 1
  return Math.exp(-deltaY * unit * 0.0015)
}
