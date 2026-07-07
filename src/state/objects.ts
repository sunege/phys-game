import { UPGRADES, useProgress, type Progress } from './progress'

/**
 * Placeable sandbox objects. The sandbox editor (SandboxEditor) only lets the
 * player add an object type they have unlocked: a handful of scene-structure
 * primitives are free, and the physics-flavoured ones are coin-shop products
 * (the `object-*` upgrades). Ownership of a paid object is exactly membership in
 * `progress.upgrades` — there is no lever auto-grant (objects are shop-only).
 *
 * Gating is on *authoring* (which add buttons are active), never on simulating:
 * a loaded or shared scene runs its existing bodies regardless of what the
 * player owns; they just can't add new locked ones.
 */
export type SandboxObjectKey =
  // Free, always available (Stage 1 needs them; pure scene structure).
  | 'wall'
  | 'slope'
  | 'goal'
  | 'ball'
  | 'hazard'
  | 'waypoint'
  // Coin-shop products (`object-*`).
  | 'breakwall'
  | 'arc'
  | 'polygon'
  | 'spring'
  | 'rope'
  | 'rod'
  | 'pulley'
  | 'charge'
  | 'attractor'
  | 'fluid'
  | 'field'

/** The always-free objects (no shop product). */
export const BASIC_OBJECTS: ReadonlySet<SandboxObjectKey> = new Set<SandboxObjectKey>([
  'wall',
  'slope',
  'goal',
  'ball',
  'hazard',
  'waypoint',
])

/** Shop upgrade id that unlocks a given object (basic objects have none). */
export const objectUpgradeId = (key: SandboxObjectKey) => `object-${key}`

/** Coin price of an object's shop product; 0 for basic / not found. */
export function objectCost(key: SandboxObjectKey): number {
  return UPGRADES.find((u) => u.id === objectUpgradeId(key))?.cost ?? 0
}

/** Imperative ownership check (for non-React callers / tests). */
export function isObjectUnlocked(key: SandboxObjectKey, progress: Progress): boolean {
  return BASIC_OBJECTS.has(key) || progress.upgrades.includes(objectUpgradeId(key))
}

/** Reactive ownership check for components (re-renders on purchase). */
export function useObjectUnlocked(key: SandboxObjectKey): boolean {
  const owns = useProgress((s) => s.upgrades.includes(objectUpgradeId(key)))
  return BASIC_OBJECTS.has(key) || owns
}
