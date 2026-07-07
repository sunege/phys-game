import { beforeEach, describe, expect, it } from 'vitest'
import { UPGRADES, useProgress } from './progress'
import {
  BASIC_OBJECTS,
  isObjectUnlocked,
  objectCost,
  objectUpgradeId,
  type SandboxObjectKey,
} from './objects'

/** Every gated (non-basic) placeable object. */
const GATED: SandboxObjectKey[] = [
  'breakwall',
  'arc',
  'polygon',
  'spring',
  'rope',
  'rod',
  'pulley',
  'charge',
  'attractor',
  'fluid',
  'field',
]

describe('sandbox placeable-object gating', () => {
  beforeEach(() => useProgress.getState().reset())

  it('basic objects are always available, free, and have no shop product', () => {
    for (const key of BASIC_OBJECTS) {
      expect(isObjectUnlocked(key, useProgress.getState())).toBe(true)
      expect(objectCost(key)).toBe(0)
      expect(UPGRADES.some((u) => u.id === objectUpgradeId(key))).toBe(false)
    }
  })

  it('gated objects are locked until their shop product is owned (no lever auto-grant)', () => {
    for (const key of GATED) {
      // Locked on a fresh save, even though levers like `charge` exist separately.
      expect(isObjectUnlocked(key, useProgress.getState())).toBe(false)
      // Each gated object is a real, priced shop product (reachable).
      const product = UPGRADES.find((u) => u.id === objectUpgradeId(key))
      expect(product).toBeTruthy()
      expect(objectCost(key)).toBeGreaterThan(0)
    }
  })

  it('buying the product unlocks exactly that object', () => {
    useProgress.setState({ coins: 999 })
    expect(useProgress.getState().buyUpgrade(objectUpgradeId('charge'))).toBe(true)
    expect(isObjectUnlocked('charge', useProgress.getState())).toBe(true)
    // A different object stays locked.
    expect(isObjectUnlocked('field', useProgress.getState())).toBe(false)
  })

  it('the debug unlock grants every object', () => {
    useProgress.getState().unlockAllDebug()
    for (const key of GATED) {
      expect(isObjectUnlocked(key, useProgress.getState())).toBe(true)
    }
  })
})
