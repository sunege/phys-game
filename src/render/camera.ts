import type { Vec2 } from '@/engine'
import type { CameraFrame } from '@/stages'

/**
 * Maps world space (meters, +y up) to screen space (pixels, +y down).
 * Built once per frame from the stage's camera frame and the canvas size.
 */
export interface Camera {
  scale: number // pixels per meter
  toScreen(world: Vec2): Vec2
  /** Inverse of `toScreen`: a canvas pixel coordinate back to world space. */
  toWorld(screen: Vec2): Vec2
  /** Convert a world-space length to pixels. */
  px(meters: number): number
}

export function makeCamera(frame: CameraFrame, widthPx: number, heightPx: number): Camera {
  const scale = widthPx / frame.metersWide
  const cx = frame.center.x
  const cy = frame.center.y
  return {
    scale,
    toScreen(world: Vec2): Vec2 {
      return {
        x: widthPx / 2 + (world.x - cx) * scale,
        y: heightPx / 2 - (world.y - cy) * scale,
      }
    },
    toWorld(screen: Vec2): Vec2 {
      return {
        x: cx + (screen.x - widthPx / 2) / scale,
        y: cy - (screen.y - heightPx / 2) / scale,
      }
    },
    px(meters: number): number {
      return meters * scale
    },
  }
}
