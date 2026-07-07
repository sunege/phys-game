import { STAGES, stageOrdinals, type EditableKey, type ObservationLevel, type StageDef } from '@/stages'
import { canonicalTeachingStage, DEFAULT_CLEAR_COINS, UPGRADES } from './progress'

/** Levers whose shop purchase unlocks the first time `stageId` is cleared — i.e. the
 *  stage is that lever's canonical teaching stage (derived from `requiredEditables`).
 *  Clearing it lets the player *buy* the lever to carry to other stages; it was
 *  already free here. */
function leversUnlockedForPurchaseBy(stageId: number): EditableKey[] {
  return UPGRADES.filter(
    (u) => u.editable && canonicalTeachingStage(u.editable) === stageId,
  ).map((u) => u.editable!)
}

/**
 * Human-readable summary of what a stage's first clear unlocks, shown in the
 * first-clear notification panel (RewardNotice component). Pure/derived from the
 * stage data + the player's level before the clear, so it stays in sync with the
 * progression chain with no hand-maintained duplicate.
 */
export interface UnlockItem {
  /** What kind of thing was unlocked (drives the icon). */
  kind: 'stage' | 'observation' | 'editable' | 'coins'
  /** Short name, e.g. "重力 G", "観測Lv3「加速度」", "ステージ2「速度の帯」". */
  title: string
  /** One line on what the player can now do. */
  detail: string
}

export interface RewardNotice {
  stageId: number
  /** The cleared stage's theme/title (panel heading). */
  stageTitle: string
  unlocks: UnlockItem[]
}

/** What each observation level lets the player see + which graph axes it adds. */
const OBSERVATION_INFO: Record<ObservationLevel, { name: string; detail: string }> = {
  1: { name: '位置', detail: '位置を観測できる' },
  2: { name: '速度', detail: '速度ベクトルを可視化し、グラフに速度・運動量を追加できる' },
  3: { name: '加速度', detail: '加速度ベクトルを可視化し、グラフに加速度を追加できる' },
  4: { name: '力', detail: '力（自由体図）を可視化し、グラフに力を追加できる' },
  5: { name: 'エネルギー', detail: 'エネルギー（運動・位置・弾性・熱）を可視化し、グラフにエネルギー内訳を追加できる' },
}

/** What each editable lever lets the player adjust. */
const EDITABLE_INFO: Record<EditableKey, { name: string; detail: string }> = {
  gravity: { name: '重力 G', detail: '重力の強さを調整できる' },
  friction: { name: '摩擦 μ', detail: '静止摩擦 μ と動摩擦 μ′ をそれぞれ調整できる' },
  drag: { name: '空気抵抗 b', detail: '空気抵抗の強さを調整できる' },
  mass: { name: '質量 m', detail: 'ボールの質量を調整できる' },
  restitution: { name: '反発係数 e', detail: '跳ね返りの強さを調整できる' },
  charge: { name: '電荷 q', detail: 'ボールの電荷を調整できる' },
  springK: { name: 'バネ定数 k', detail: 'バネの硬さと、自然長からの伸び縮みを調整できる' },
  ropeLength: { name: '糸の長さ L', detail: '糸の長さを調整できる' },
  slopeAngle: { name: '斜面の角度', detail: '可変斜面の角度を、固定端を中心に長さ一定で調整できる' },
  electricField: { name: '電場 E', detail: '一様な電場を調整できる' },
  magneticField: { name: '磁場 B', detail: '一様な磁場を調整できる' },
  fieldZone: { name: '場ゾーン', detail: '矩形領域の電磁場の大きさ・時間変化を調整できる' },
  initialPosition: { name: '初期位置', detail: 'ボールの初期位置を調整できる' },
  initialVelocity: { name: '初速度', detail: 'ボールの初速度を調整できる' },
}

/**
 * Build the unlock summary for clearing `stage` (the live, just-loaded StageDef)
 * for the first time, given the player's observation level *before* the clear.
 * Everything is read from the passed-in stage object — its title, reward
 * observation level and granted levers — so editing the JSON (title / reward /
 * requires) is reflected automatically with no hand-maintained duplicate. Only
 * the *next* stages are looked up in the global registry, since discovering what
 * is gated behind this stage inherently needs the whole set. Lists the
 * newly-unlocked next stage, any observation-level gain, and every newly-editable
 * lever. An empty `unlocks` means there is nothing new to announce (e.g. the
 * final stage).
 */
export function buildRewardNotice(stage: StageDef, beforeLevel: ObservationLevel): RewardNotice {
  const reward = stage.reward
  const unlocks: UnlockItem[] = []

  // Clearing always unlocks the stage(s) gated behind it. Show the chain
  // position (matches the map), not the stable stage id.
  const ordinals = stageOrdinals(STAGES)
  for (const next of STAGES.filter((s) => s.requires === stage.id)) {
    unlocks.push({
      kind: 'stage',
      title: `ステージ${ordinals.get(next.id) ?? next.id}「${next.title}」`,
      detail: '新しいステージに挑戦できる',
    })
  }

  // Observation scope (only when it actually rises above the current level).
  if (reward?.observationLevel && reward.observationLevel > beforeLevel) {
    const info = OBSERVATION_INFO[reward.observationLevel]
    unlocks.push({
      kind: 'observation',
      title: `観測Lv${reward.observationLevel}「${info.name}」`,
      detail: info.detail,
    })
  }

  // Levers this clear makes buyable in the shop (their teaching stage).
  for (const k of leversUnlockedForPurchaseBy(stage.id)) {
    const info = EDITABLE_INFO[k]
    unlocks.push({
      kind: 'editable',
      title: info.name,
      detail: `${info.detail}（ショップで購入し、他のステージにも持ち込めます）`,
    })
  }

  // Coins (every first clear pays something; author-set or the default).
  const coins = reward?.coins ?? DEFAULT_CLEAR_COINS
  if (coins > 0) {
    unlocks.push({
      kind: 'coins',
      title: `＋${coins} コイン`,
      detail: 'ショップでアップグレードや配置オブジェクトに使える',
    })
  }

  return { stageId: stage.id, stageTitle: stage.title, unlocks }
}

/** A single ability a stage's first clear grants, for the compact map-card chips. */
export interface RewardChip {
  kind: 'observation' | 'editable'
  label: string
}

/**
 * The *intrinsic* abilities a stage's first clear unlocks — its observation-level
 * gain and any newly-editable levers — independent of the player's current
 * progress (unlike `buildRewardNotice`, which is relative to the player's level
 * and also lists the next stage + coins). Used on the map's stage cards to preview
 * "clearing this unlocks …". Reuses the same INFO tables, so it stays in sync.
 */
export function stageRewardChips(stage: StageDef): RewardChip[] {
  const reward = stage.reward
  const chips: RewardChip[] = []
  if (reward?.observationLevel) {
    chips.push({
      kind: 'observation',
      label: `観測Lv${reward.observationLevel}「${OBSERVATION_INFO[reward.observationLevel].name}」`,
    })
  }
  for (const k of leversUnlockedForPurchaseBy(stage.id)) {
    chips.push({ kind: 'editable', label: EDITABLE_INFO[k].name })
  }
  return chips
}
