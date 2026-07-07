import { describe, expect, it } from 'vitest'
import { decodeStageData, encodeStageData, SHARE_PARAM, stageShareUrl } from './share'
import type { StageData } from './schema'

/** A minimal but valid stage (passes validateStageData), used for round-tripping. */
function sampleStage(): StageData {
  return {
    id: 42,
    title: '共有テスト',
    theme: 'テスト',
    learningGoal: 'ねらい',
    objective: 'ゴールへ',
    observationLevel: 2,
    lockedEditable: [],
    initialParams: { gravityG: 1, gravityEnabled: true, friction: 0.2 },
    positionRange: { min: { x: -5, y: 1 }, max: { x: 5, y: 7 } },
    camera: { center: { x: 0, y: 3 }, metersWide: 14 },
    balls: [{ id: 'ball', position: { x: 0, y: 5 }, radius: 0.3 }],
    statics: [
      { id: 'floor', type: 'wall', position: { x: 0, y: -0.5 }, half: { x: 8, y: 0.5 } },
      { id: 'goal', type: 'goal', position: { x: 0, y: 0.8 }, half: { x: 1, y: 0.8 } },
    ],
    extraGoals: [],
  }
}

describe('stage sharing (B-2)', () => {
  it('round-trips a stage through encode → decode unchanged', () => {
    const data = sampleStage()
    const decoded = decodeStageData(encodeStageData(data))
    expect(decoded).toEqual(data)
  })

  it('round-trips a field zone (E/B + oscillation) unchanged', () => {
    const data = sampleStage()
    data.statics.push({
      id: 'gap', type: 'field', position: { x: 0, y: 2 }, half: { x: 0.5, y: 3 },
      electricField: { x: 4, y: 0 }, magneticField: 1,
      oscillation: { waveform: 'sine', frequency: 0.5, phase: Math.PI / 4 },
    })
    expect(decodeStageData(encodeStageData(data))).toEqual(data)
  })

  it('produces a URL-safe token (no +, /, = or spaces)', () => {
    const token = encodeStageData(sampleStage())
    expect(token).not.toMatch(/[+/=\s]/)
  })

  it('round-trips non-ASCII titles (UTF-8 safe)', () => {
    const data = { ...sampleStage(), title: '日本語タイトル☆🚀' }
    expect(decodeStageData(encodeStageData(data)).title).toBe('日本語タイトル☆🚀')
  })

  it('builds a share URL carrying the stage param', () => {
    const url = stageShareUrl(sampleStage(), 'https://example.com/')
    expect(url.startsWith(`https://example.com/?${SHARE_PARAM}=`)).toBe(true)
    const token = new URL(url).searchParams.get(SHARE_PARAM)!
    expect(decodeStageData(token).id).toBe(42)
  })

  it('appends with & when the base already has a query', () => {
    const url = stageShareUrl(sampleStage(), 'https://example.com/?foo=1')
    expect(url).toContain('?foo=1&')
    expect(url).toContain(`&${SHARE_PARAM}=`)
  })

  it('rejects malformed tokens and invalid stage data', () => {
    expect(() => decodeStageData('!!!not base64!!!')).toThrow()
    // Valid base64url of JSON that is not a valid stage.
    const bad = encodeStageData({ nope: true } as unknown as StageData)
    expect(() => decodeStageData(bad)).toThrow()
  })
})
