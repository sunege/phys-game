import type { Vec2 } from '@/engine'

/**
 * Prediction scoring (phase 7 B-4). The player draws a predicted path before a
 * run (requirement §9); the recorded `liveSeries` is the exact actual path
 * (determinism, §13). We grade the guess by how far, on average, each predicted
 * point sits from the actual trajectory. Pure + display-only — never feeds the
 * simulation. The actual path is sampled densely (60/s), so nearest-point
 * distance is a faithful proxy for distance-to-curve.
 */

/** Squared distance, avoiding sqrt in the inner loop. */
function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx
  const dy = ay - by
  return dx * dx + dy * dy
}

/**
 * Mean distance (m) from each predicted point to the nearest actual sample.
 * Returns NaN when either path is empty (nothing to compare).
 */
export function pathDeviation(predicted: Vec2[], actual: { x: number; y: number }[]): number {
  if (predicted.length === 0 || actual.length === 0) return NaN
  let sum = 0
  for (const p of predicted) {
    let best = Infinity
    for (const a of actual) {
      const d2 = dist2(p.x, p.y, a.x, a.y)
      if (d2 < best) best = d2
    }
    sum += Math.sqrt(best)
  }
  return sum / predicted.length
}

export interface PredictionGrade {
  /** 1–5 stars (higher = closer guess). */
  stars: number
  /** Short Japanese label for the grade. */
  label: string
}

/** Distance thresholds (m) for star ratings; first match wins (best → worst). */
const GRADE_THRESHOLDS: { max: number; stars: number; label: string }[] = [
  { max: 0.25, stars: 5, label: 'ほぼ完璧！' },
  { max: 0.5, stars: 4, label: 'とても近い' },
  { max: 1, stars: 3, label: 'いい線' },
  { max: 2, stars: 2, label: 'おしい' },
]

/** Grade a mean deviation (m) into stars + a label. */
export function gradePrediction(deviation: number): PredictionGrade {
  if (!Number.isFinite(deviation)) return { stars: 0, label: '—' }
  const hit = GRADE_THRESHOLDS.find((g) => deviation <= g.max)
  return hit ? { stars: hit.stars, label: hit.label } : { stars: 1, label: 'もう一回！' }
}
