import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import {
  getStage,
  STAGES,
  stageOrdinals,
  type Editable,
  type EditableKey,
  type ObservationLevel,
  type Range2,
  type StageDef,
} from '@/stages'
// Progression tunables live in a plain JSON file so they can be inspected and
// edited by external tooling (the `pe` Python CLI) without parsing TypeScript.
// The values here are unchanged — only their home moved. progression-config.json
// is the single source of truth shared by the app and the tooling.
import config from './progression-config.json'

/**
 * Use the browser's localStorage when it actually works, otherwise fall back to
 * an in-memory shim. Some test/runtime environments expose a `localStorage`
 * whose `setItem` throws (e.g. Node's experimental localStorage without a file),
 * so we probe it before trusting it. The shim keeps persist a no-op-but-valid
 * store so progression still works in-session.
 */
function workingStorage(): StateStorage {
  try {
    const ls = typeof window !== 'undefined' ? window.localStorage : undefined
    if (ls) {
      const probe = '__pe_probe__'
      ls.setItem(probe, '1')
      ls.removeItem(probe)
      return ls
    }
  } catch {
    // localStorage unavailable or disabled — fall through to in-memory.
  }
  const mem = new Map<string, string>()
  return {
    getItem: (name) => mem.get(name) ?? null,
    setItem: (name, value) => void mem.set(name, value),
    removeItem: (name) => void mem.delete(name),
  }
}

/**
 * Upgradable upper bounds for editable parameters. Coins (earned from extra
 * goals) raise these in a later phase; for now they hold the requirement's base
 * limits so behaviour is unchanged.
 */
export interface Caps {
  /** Max gravity strength in G (requirement base 2). */
  gravityMax: number
  /** Max friction coefficient μ (requirement base 1). */
  frictionMax: number
  /** Max initial-speed magnitude per axis in m/s (base 8). The editable initial
   * velocity is bounded by ±this on each axis — a player-owned cap, not per-stage. */
  velocityMax: number
  /** Max editable per-ball mass in kg (base 5). Mass is clamped to (0, this]. */
  massMax: number
  /** Max editable spring constant k in N/m (base 20). k is clamped to [SPRING_K_MIN, this]. */
  springKMax: number
}

/** Lower bound for editable mass (kg). Keeps mass > 0 to avoid divide-by-zero
 *  and infinite acceleration. */
export const MASS_MIN = config.fixedBounds.massMin

/** Lower bound for editable spring constant k (N/m). Keeps k > 0 (a real spring). */
export const SPRING_K_MIN = config.fixedBounds.springKMin

/** Editable rope-length bounds L (m). A fixed range (no coin upgrade), like charge:
 *  the rope length is clamped to [ROPE_LEN_MIN, ROPE_LEN_MAX]. Min > 0 keeps it a
 *  real rope. */
export const ROPE_LEN_MIN = config.fixedBounds.ropeLenMin
export const ROPE_LEN_MAX = config.fixedBounds.ropeLenMax

/** Smallest physical spring length (m) when compressing via the stretch lever, so a
 *  spring can never be squashed to zero/negative length. */
export const SPRING_STRETCH_MIN_LEN = 0.1
/** Largest stretch beyond natural length (m) reachable with the stretch lever. */
export const SPRING_STRETCH_MAX = 8

/** Signed-stretch bounds (m) for a spring of natural length `restLength`: it can be
 *  compressed until its length hits {@link SPRING_STRETCH_MIN_LEN} (so the minimum is
 *  negative, never positive) and stretched up to {@link SPRING_STRETCH_MAX}. Shared by
 *  the store clamp and the inspector slider so they agree. A fixed range (no upgrade),
 *  like the rope length. */
export function springStretchBounds(restLength: number): { min: number; max: number } {
  return { min: Math.min(0, SPRING_STRETCH_MIN_LEN - restLength), max: SPRING_STRETCH_MAX }
}

/** Symmetric bound for the editable per-ball charge q. Charge can be either sign
 *  (the lesson is that like signs repel, unlike attract), so it ranges over
 *  [-CHARGE_ABS_MAX, CHARGE_ABS_MAX]. A fixed range (no coin upgrade), like
 *  restitution. */
export const CHARGE_ABS_MAX = config.fixedBounds.chargeAbsMax

/** Symmetric per-axis bound for the editable uniform electric field E (V/m, toy
 *  units). Each component ranges over [-EFIELD_ABS_MAX, EFIELD_ABS_MAX]. Fixed
 *  range (no coin upgrade), like charge. */
export const EFIELD_ABS_MAX = config.fixedBounds.efieldAbsMax

/** Symmetric bound for the editable uniform magnetic field B_z (T, toy units).
 *  Either sign (it sets which way a charge curves). Fixed range, like charge. */
export const BFIELD_ABS_MAX = config.fixedBounds.bfieldAbsMax

/** Upper bound for an editable field-zone oscillation frequency (Hz, simulated
 *  time). 0 = a constant (DC) field. Fixed range, like charge. */
export const FIELD_FREQ_MAX = config.fixedBounds.fieldFreqMax

/** Upper bound for an editable constant-force tether ("定力装置") magnitude (N). The
 *  magnitude is clamped to [0, this]. A fixed range, *not* a player-owned cap: whether
 *  the device is editable at all is the author's per-scene flag (`lockMagnitude` /
 *  `lockDirection`), independent of the player's acquired abilities. */
export const CONSTANT_FORCE_MAG_MAX = 50

/** Coins awarded for a first stage clear when the stage's reward doesn't set its
 *  own `coins`. Keeps every stage paying something the first time it is solved,
 *  feeding the shop (incl. the new placeable-object products). */
export const DEFAULT_CLEAR_COINS = config.defaultClearCoins

/** Every editable lever (the full set the debug unlock grants). Mirrors the
 *  validator's EDITABLE_KEYS — keep in sync if a lever is added. */
const ALL_EDITABLE_KEYS: EditableKey[] = [
  'gravity',
  'friction',
  'drag',
  'mass',
  'restitution',
  'charge',
  'springK',
  'ropeLength',
  'slopeAngle',
  'electricField',
  'magneticField',
  'fieldZone',
  'initialPosition',
  'initialVelocity',
]

/** Symmetric initial-velocity bounds derived from the player's velocity cap. */
export function velocityRangeFor(caps: Caps): Range2 {
  const m = caps.velocityMax
  return { min: { x: -m, y: -m }, max: { x: m, y: m } }
}

/** A coin-purchasable shop product (progression Phase D). Two kinds:
 *  - cap upgrade: raises an editable parameter cap (`cap` + `value`).
 *  - feature unlock: grants an observation/experience tool (`feature`, no cap).
 *  Ownership of either is just membership in `progress.upgrades`. */
export interface Upgrade {
  id: string
  label: string
  description: string
  /** Coin cost. */
  cost: number
  /** Cap upgrade: which cap it raises, and to what value (applied on purchase). */
  cap?: keyof Caps
  value?: number
  /** Feature unlock: the observation/experience tool id this grants (no cap). */
  feature?: string
  /** Object unlock: the sandbox placeable-object key this grants (no cap). Like
   *  `feature`, ownership is just membership in `progress.upgrades`. */
  object?: string
  /** Lever unlock (① always-applicable category): the editable lever this purchase
   *  grants, added to `progress.editables` (the levers are no longer auto-granted by
   *  clearing — they are bought here). Required levers stay free in their own stage
   *  via `requiredEditables`, so a purchase only matters on *other* stages. The
   *  product becomes buyable once a stage that *teaches* this lever is cleared — that
   *  gate is derived from the live stage data (`requiredEditables`) by
   *  {@link leverPurchasable}, not hard-coded, so moving a lever's teaching stage in
   *  JSON automatically moves where it appears in the shop. */
  editable?: EditableKey
  /** Prerequisite upgrade id, so tiers are bought in order. */
  requires?: string
}

/** Stages that *teach* a lever = stages whose intended solution requires it
 *  (`requiredEditables`). Read from the live stage registry, so adding/removing
 *  stages or editing a stage's requiredEditables changes this with no config edit. */
export function teachingStagesFor(lever: EditableKey): number[] {
  return STAGES.filter((s) => s.requiredEditables?.includes(lever)).map((s) => s.id)
}

/** Whether a lever's shop product is buyable yet: the player has cleared at least one
 *  stage that teaches it (so they met it free in a lesson first). Fully data-driven. */
export function leverPurchasable(lever: EditableKey, clearedStages: number[]): boolean {
  return teachingStagesFor(lever).some((id) => clearedStages.includes(id))
}

/** Map position used to order stages for display (computed once from the registry). */
const STAGE_ORDINAL = stageOrdinals(STAGES)

/** A single representative teaching stage for a lever — the earliest in map order —
 *  used in unlock hints and first-clear notices. `undefined` when no stage teaches it
 *  yet (an un-anchored lever; the chain test flags this). */
export function canonicalTeachingStage(lever: EditableKey): number | undefined {
  const ids = teachingStagesFor(lever)
  if (ids.length === 0) return undefined
  return ids.reduce((best, id) =>
    (STAGE_ORDINAL.get(id) ?? id) < (STAGE_ORDINAL.get(best) ?? best) ? id : best,
  )
}

/** Upgrade catalog. Tiers chain via `requires`; buying raises the cap value.
 *  Sourced from progression-config.json (edited via the `pe shop` tooling). */
export const UPGRADES: Upgrade[] = config.upgrades as Upgrade[]

/** Which editable lever each cap belongs to. A cap upgrade is only meaningful
 *  once its parameter is actually editable, so the shop hides a cap product until
 *  the player has unlocked the matching lever (e.g. don't offer "gravity 3G"
 *  before gravity itself is editable). */
export const CAP_LEVER: Record<keyof Caps, EditableKey> = {
  gravityMax: 'gravity',
  frictionMax: 'friction',
  velocityMax: 'initialVelocity',
  massMax: 'mass',
  springKMax: 'springK',
}

/**
 * Player-owned, persisted progression (requirement: abilities are acquired and
 * kept across stages, not reset on revisit). Observation is a cumulative level
 * (§5); editing capabilities accumulate as a set; coins/caps drive upgrades.
 */
export interface Progress {
  clearedStages: number[]
  /** Completed extra goals, keyed `${stageId}:${goalId}` (used from phase C). */
  extraGoalsDone: string[]
  observationLevel: ObservationLevel
  editables: EditableKey[]
  coins: number
  caps: Caps
  /** Purchased upgrade ids (progression Phase D). */
  upgrades: string[]
  /**
   * Best (fastest) clear time per stage in seconds, keyed by stage id
   * (challenge scoring, phase 7 B-3). A local "leaderboard" — only the player's
   * own records, persisted with the rest of progress.
   */
  bestTimes: Record<number, number>
}

export const INITIAL_PROGRESS: Progress = {
  clearedStages: [],
  extraGoalsDone: [],
  observationLevel: 1,
  // The player starts able only to place the ball (Stage 1 is a pure
  // observe-and-drop puzzle). Gravity control is *earned* by clearing Stage 1,
  // then put to use in Stage 2 (速度の帯). Every other lever is unlocked later
  // down the chain too — see each stage's reward.
  editables: config.initialEditables as EditableKey[],
  coins: 0,
  caps: { ...config.initialCaps },
  upgrades: [],
  bestTimes: {},
}

/**
 * Bring a persisted {@link Progress} up to date: guarantee the free
 * default-editable levers (`initialEditables` = initialPosition + the ② per-object
 * levers springK/ropeLength/slopeAngle/fieldZone) are owned. These are never sold
 * in the shop and are gated only by the stage's `lockedEditable` + object presence,
 * so every player must own them. A player whose progress was persisted *before* a
 * new per-object lever (e.g. `slopeAngle`) was added to `initialEditables` would
 * otherwise be missing it forever — making that object un-editable in the campaign
 * even though the sandbox/dev editor (which force-unlock everything) can still edit
 * it. Used as the persist `migrate` step.
 */
export function migrateProgress(p: Progress): Progress {
  return {
    ...p,
    editables: uniq([...(p.editables ?? []), ...(config.initialEditables as EditableKey[])]),
  }
}

interface ProgressStore extends Progress {
  /** Record a stage clear and apply its first-clear reward (idempotent). */
  clearStage: (stageId: number) => void
  /** Mark an extra goal done and award its coins (once per `${stageId}:${goalId}`).
   *  Returns true if this call newly awarded it (false if already done). */
  completeExtraGoal: (key: string, coins: number) => boolean
  /** Buy an upgrade: spend coins and apply it (no-op if owned/locked/poor).
   *  Returns true if the purchase went through (so the UI can confirm it). */
  buyUpgrade: (id: string) => boolean
  /** Record a clear time (s); keeps the fastest. Returns true if it's a new best. */
  recordClearTime: (stageId: number, seconds: number) => boolean
  /** Whether a stage's prerequisite has been cleared. */
  isUnlocked: (stageId: number) => boolean
  /** Debug unlock (typed "debug" on the map): grant every stage, the max
   *  observation level, every editable lever, all upgrades and maxed caps. */
  unlockAllDebug: () => void
  /** Wipe all progress back to the start (dev / "reset save"). */
  reset: () => void
}

const uniq = <T,>(arr: T[]): T[] => [...new Set(arr)]

export const useProgress = create<ProgressStore>()(
  persist(
    (set, get) => ({
      ...INITIAL_PROGRESS,

      clearStage(stageId) {
        const p = get()
        if (p.clearedStages.includes(stageId)) return // reward applies once
        const reward = getStage(stageId).reward
        const next: Partial<Progress> = {
          clearedStages: [...p.clearedStages, stageId],
          // First clear pays coins (author-set or the default), feeding the shop.
          coins: p.coins + (reward?.coins ?? DEFAULT_CLEAR_COINS),
        }
        if (reward?.observationLevel) {
          next.observationLevel = Math.max(
            p.observationLevel,
            reward.observationLevel,
          ) as ObservationLevel
        }
        // Editable levers are no longer auto-granted by clearing — they are bought in
        // the shop (buyable once a stage teaching the lever is cleared; see
        // `leverPurchasable`). Required levers stay free in their own stage via
        // `requiredEditables`.
        set(next)
      },

      completeExtraGoal(key, coins) {
        const p = get()
        if (p.extraGoalsDone.includes(key)) return false // award once
        set({ extraGoalsDone: [...p.extraGoalsDone, key], coins: p.coins + coins })
        return true
      },

      buyUpgrade(id) {
        const up = UPGRADES.find((u) => u.id === id)
        if (!up) return false
        const p = get()
        if (p.upgrades.includes(id)) return false // already owned
        if (up.requires && !p.upgrades.includes(up.requires)) return false // tier locked
        // Lever products are gated behind clearing a stage that teaches the lever
        // (derived from requiredEditables): you meet it free in its lesson before you
        // can buy it to carry elsewhere.
        if (up.editable && !leverPurchasable(up.editable, p.clearedStages)) return false
        if (p.coins < up.cost) return false // can't afford
        const next: Partial<Progress> = {
          coins: p.coins - up.cost,
          upgrades: [...p.upgrades, id],
        }
        // Cap upgrades raise a parameter limit; lever unlocks add an editable lever;
        // feature/object unlocks only record ownership (membership in `upgrades`).
        if (up.cap) next.caps = { ...p.caps, [up.cap]: up.value! }
        if (up.editable) next.editables = uniq([...p.editables, up.editable])
        set(next)
        return true
      },

      recordClearTime(stageId, seconds) {
        if (!Number.isFinite(seconds)) return false
        const prev = get().bestTimes[stageId]
        if (prev != null && prev <= seconds) return false // not an improvement
        set({ bestTimes: { ...get().bestTimes, [stageId]: seconds } })
        return true
      },

      isUnlocked(stageId) {
        const { requires } = getStage(stageId)
        return requires == null || get().clearedStages.includes(requires)
      },

      unlockAllDebug() {
        const p = get()
        // Max each cap to the highest tier the shop sells for it (a fully-upgraded
        // account), keeping anything already higher.
        const caps = { ...p.caps }
        for (const u of UPGRADES) {
          if (u.cap && u.value != null) caps[u.cap] = Math.max(caps[u.cap], u.value)
        }
        set({
          clearedStages: uniq([...p.clearedStages, ...STAGES.map((s) => s.id)]),
          observationLevel: 5,
          editables: [...ALL_EDITABLE_KEYS],
          coins: Math.max(p.coins, 9999),
          caps,
          upgrades: uniq([...p.upgrades, ...UPGRADES.map((u) => u.id)]),
        })
      },

      reset() {
        set({ ...INITIAL_PROGRESS })
      },
    }),
    {
      name: 'physics-explorer-progress',
      version: 2,
      storage: createJSONStorage(workingStorage),
      // Ensure the free default-editable levers are always present (see
      // {@link migrateProgress}).
      migrate: (persisted, _version): Progress => migrateProgress(persisted as Progress),
      // Persist only the data — never any live/ephemeral state.
      partialize: (s): Progress => ({
        clearedStages: s.clearedStages,
        extraGoalsDone: s.extraGoalsDone,
        observationLevel: s.observationLevel,
        editables: s.editables,
        coins: s.coins,
        caps: s.caps,
        upgrades: s.upgrades,
        bestTimes: s.bestTimes,
      }),
    },
  ),
)

/**
 * Per-lever availability shown in the editor panel:
 * - `'editable'`: the player owns the lever and the stage allows it → live control.
 * - `'locked'`: not yet unlocked (the player hasn't earned the lever) but the
 *   stage does not forbid it → the panel shows it disabled with a "解放" hint, so
 *   the player can see what stage progression will hand them.
 * - `'hidden'`: the author forbids it for this scene (`lockedEditable` / per-ball
 *   lock) or it simply doesn't apply here (e.g. no placement range for the initial
 *   position) → omitted from the panel entirely.
 */
export type EditableState = 'editable' | 'locked' | 'hidden'

/**
 * Resolve the panel state of every editable lever for a stage given player
 * progress. The richer form of {@link resolveEditable}: it distinguishes "not yet
 * unlocked" (`'locked'`, shown disabled with an unlock hint) from "forbidden
 * here" (`'hidden'`, omitted). The boolean projection
 * (`state === 'editable'`) is what {@link resolveEditable} returns for the edit
 * guards.
 *
 * Editing abilities are player-owned and permanent (like the observation level):
 * a lever is unlocked once the player has earned it — on every stage, cleared or
 * not. A stage may still *lock* specific levers via `lockedEditable` to focus its
 * lesson (e.g. Stage 4 hides gravity for a pure friction puzzle). Initial
 * position additionally requires the stage to declare its placement range
 * (position is inherently spatial/per-stage); initial velocity is bounded by a
 * player-owned cap (`velocityRangeFor`), so it needs no per-stage range.
 *
 * `selectedBallId` applies that ball's per-ball lock (`lockedEditablePerBall`) to
 * the per-body levers, so editing a different ball can expose or hide its own
 * setup controls. `sandbox` ignores the stage's author locks entirely (the
 * sandbox exposes every lever you own — there is no lesson to focus).
 */
export function resolveEditableStatus(
  stage: StageDef,
  progress: Pick<Progress, 'editables'>,
  selectedBallId?: string | null,
  sandbox = false,
): Record<EditableKey, EditableState> {
  const has = (k: EditableKey) => progress.editables.includes(k)
  const locked = new Set<EditableKey>(sandbox ? [] : (stage.lockedEditable ?? []))
  const ballLocked = new Set<EditableKey>(
    !sandbox && selectedBallId ? (stage.lockedEditablePerBall?.[selectedBallId] ?? []) : [],
  )
  // A lever the stage's intended solution needs (`requiredEditables`) is editable for
  // free on *this* stage, whether or not the player has bought it — so the main goal is
  // always solvable regardless of the shop. Validation forbids a required lever from
  // also being locked, so this never collides with `locked`. Sandbox owns everything.
  const requiredFree = (k: EditableKey) =>
    !sandbox && (stage.requiredEditables?.includes(k) ?? false)
  // `applicable` is false when the lever cannot act on this stage regardless of
  // unlock (e.g. no placement range), so it reads as 'hidden', never 'locked'.
  const state = (k: EditableKey, applicable = true): EditableState => {
    if (!applicable || locked.has(k) || ballLocked.has(k)) return 'hidden'
    return has(k) || requiredFree(k) ? 'editable' : 'locked'
  }
  return {
    gravity: state('gravity'),
    friction: state('friction'),
    drag: state('drag'),
    // Per-body levers: no per-stage precondition (they apply to any ball, like
    // initial velocity — player-owned, available on every stage once unlocked).
    mass: state('mass'),
    restitution: state('restitution'),
    charge: state('charge'),
    springK: state('springK'),
    ropeLength: state('ropeLength'),
    // Adjustable slope is a per-object lever (like springK/ropeLength): the slope's
    // own author meta (pivot + angle range) is the gate, no per-stage precondition.
    slopeAngle: state('slopeAngle'),
    // Uniform fields are global params (like gravity/drag), player-owned once
    // unlocked; no per-stage precondition beyond the stage's own lock list.
    electricField: state('electricField'),
    magneticField: state('magneticField'),
    // Field-zone editing is a per-zone lever (like springK/ropeLength): no
    // per-stage precondition beyond the stage's own lock list; a click picks the
    // zone, the panel edits it.
    fieldZone: state('fieldZone'),
    initialPosition: state('initialPosition', !!stage.positionRange),
    initialVelocity: state('initialVelocity'),
  }
}

/**
 * Resolve which editor controls are *actively editable* for a stage given player
 * progress — the boolean projection of {@link resolveEditableStatus} used by the
 * edit-action guards (a lever is on iff its state is `'editable'`).
 */
export function resolveEditable(
  stage: StageDef,
  progress: Progress,
  selectedBallId?: string | null,
): Editable {
  const st = resolveEditableStatus(stage, progress, selectedBallId)
  const on = (k: EditableKey) => st[k] === 'editable'
  return {
    gravity: on('gravity'),
    friction: on('friction'),
    drag: on('drag'),
    mass: on('mass'),
    restitution: on('restitution'),
    charge: on('charge'),
    springK: on('springK'),
    ropeLength: on('ropeLength'),
    slopeAngle: on('slopeAngle'),
    electricField: on('electricField'),
    magneticField: on('magneticField'),
    fieldZone: on('fieldZone'),
    initialPosition: on('initialPosition'),
    initialVelocity: on('initialVelocity'),
  }
}
