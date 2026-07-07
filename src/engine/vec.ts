/**
 * 2D vector helpers.
 *
 * Coordinate convention (world space): +x is right, +y is UP — the natural
 * physics convention. Gravity therefore points in -y. The renderer is the only
 * place that flips y to screen space, so learners see velocity/force vectors
 * with intuitive signs (falling = negative vy).
 */
export interface Vec2 {
  x: number
  y: number
}

export const vec = (x = 0, y = 0): Vec2 => ({ x, y })

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y })
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y })
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s })
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y
export const lengthSq = (a: Vec2): number => a.x * a.x + a.y * a.y
export const length = (a: Vec2): number => Math.hypot(a.x, a.y)

export const normalize = (a: Vec2): Vec2 => {
  const len = length(a)
  return len === 0 ? vec(0, 0) : { x: a.x / len, y: a.y / len }
}

/** Perpendicular (rotate 90° counter-clockwise). */
export const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x })

export const clone = (a: Vec2): Vec2 => ({ x: a.x, y: a.y })
