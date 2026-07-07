import { describe, expect, it } from 'vitest'
import { gradePrediction, pathDeviation } from './prediction'

describe('pathDeviation (B-4)', () => {
  it('is zero when the predicted points lie on the actual path', () => {
    const actual = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ]
    const predicted = [
      { x: 0, y: 0 },
      { x: 2, y: 2 },
    ]
    expect(pathDeviation(predicted, actual)).toBeCloseTo(0, 10)
  })

  it('equals the constant offset when the guess is shifted uniformly', () => {
    const actual = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ]
    // Each predicted point sits 0.5 above its nearest actual point.
    const predicted = [
      { x: 0, y: 0.5 },
      { x: 1, y: 0.5 },
      { x: 2, y: 0.5 },
    ]
    expect(pathDeviation(predicted, actual)).toBeCloseTo(0.5, 10)
  })

  it('returns NaN when either path is empty', () => {
    expect(pathDeviation([], [{ x: 0, y: 0 }])).toBeNaN()
    expect(pathDeviation([{ x: 0, y: 0 }], [])).toBeNaN()
  })
})

describe('gradePrediction (B-4)', () => {
  it('gives more stars for closer guesses', () => {
    expect(gradePrediction(0.1).stars).toBe(5)
    expect(gradePrediction(0.4).stars).toBe(4)
    expect(gradePrediction(0.8).stars).toBe(3)
    expect(gradePrediction(1.5).stars).toBe(2)
    expect(gradePrediction(5).stars).toBe(1)
  })

  it('returns 0 stars for a non-finite deviation', () => {
    expect(gradePrediction(NaN).stars).toBe(0)
    expect(gradePrediction(Infinity).stars).toBe(0)
  })
})
