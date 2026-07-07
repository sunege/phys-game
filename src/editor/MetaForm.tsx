import type { EditableKey, ObservationLevel, Range2, StageData } from '@/stages'
import { STAGES, stageOrdinals } from '@/stages'
import config from '@/state/progression-config.json'
import { Checkbox, NumberField, Row, Section, Select, TextArea, TextField, Vec2Field } from './fields'

/** Coins paid on first clear when a stage's reward doesn't set its own amount
 *  (mirrors DEFAULT_CLEAR_COINS in progress.ts — both read this one JSON value). */
const DEFAULT_CLEAR_COINS = config.defaultClearCoins

const LEVELS: { value: ObservationLevel; label: string }[] = [
  { value: 1, label: '1 位置' },
  { value: 2, label: '2 速度' },
  { value: 3, label: '3 加速度' },
  { value: 4, label: '4 力' },
  { value: 5, label: '5 エネルギー' },
]

const EDITABLES: { key: EditableKey; label: string }[] = [
  { key: 'gravity', label: '重力' },
  { key: 'friction', label: '摩擦' },
  { key: 'drag', label: '空気抵抗' },
  { key: 'mass', label: '質量' },
  { key: 'restitution', label: '反発係数' },
  { key: 'springK', label: 'バネ定数' },
  { key: 'electricField', label: '電場' },
  { key: 'magneticField', label: '磁場' },
  { key: 'initialPosition', label: '初期位置' },
  { key: 'initialVelocity', label: '初速度' },
]

const DEFAULT_RANGE: Range2 = { min: { x: -5, y: 0 }, max: { x: 5, y: 8 } }

/** Initial-velocity component lock options (maps to StageData.velocityLock). */
const VELOCITY_LOCK_OPTIONS: { value: 'none' | 'x' | 'y'; label: string }[] = [
  { value: 'none', label: 'なし（x/y 両方編集可）' },
  { value: 'x', label: 'x成分を禁止（yのみ編集可）' },
  { value: 'y', label: 'y成分を禁止（xのみ編集可）' },
]

/**
 * Stage metadata form. `scope` controls which sections show:
 * - `full` (dev editor): everything, including the progression-chain authoring
 *   fields (クリアに必須のパラメータ, 前提ステージ, クリア報酬).
 * - `sandbox` (in-game sandbox editor): only the parts that make sense when
 *   freely tinkering / authoring a stage to export — meta, lockedEditable,
 *   initial params, camera, initial-position range. The progression fields are
 *   hidden because reward / requires never apply to a sandbox or shared stage.
 */
export function MetaForm({
  doc,
  onChange,
  scope = 'full',
}: {
  doc: StageData
  onChange: (next: StageData) => void
  scope?: 'full' | 'sandbox'
}) {
  const set = (patch: Partial<StageData>) => onChange({ ...doc, ...patch })
  // Display numbers for the prerequisite dropdown labels ("N. title").
  const ordinals = stageOrdinals()
  const locked = doc.lockedEditable ?? []
  const isLocked = (key: EditableKey) => locked.includes(key)
  const toggleLock = (key: EditableKey, on: boolean) => {
    const next = on ? [...locked, key] : locked.filter((k) => k !== key)
    set({ lockedEditable: next.length ? next : undefined })
  }
  const required = doc.requiredEditables ?? []
  const isRequired = (key: EditableKey) => required.includes(key)
  const toggleRequired = (key: EditableKey, on: boolean) => {
    const next = on ? [...required, key] : required.filter((k) => k !== key)
    set({ requiredEditables: next.length ? next : undefined })
  }

  return (
    <div className="flex flex-col gap-4">
      <Section title="基本">
        <Row label="id">
          <NumberField value={doc.id} step={1} onChange={(id) => set({ id })} />
        </Row>
        <Row label="タイトル">
          <TextField value={doc.title} onChange={(title) => set({ title })} />
        </Row>
        <Row label="テーマ">
          <TextField value={doc.theme} onChange={(theme) => set({ theme })} />
        </Row>
        <Row label="目標 (一文)">
          <TextField value={doc.objective} onChange={(objective) => set({ objective })} />
        </Row>
        <div className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">学習ゴール</span>
          <TextArea value={doc.learningGoal} onChange={(learningGoal) => set({ learningGoal })} />
        </div>
        <Row label="観測レベル">
          <Select
            value={doc.observationLevel}
            options={LEVELS}
            onChange={(observationLevel) => set({ observationLevel })}
          />
        </Row>
      </Section>

      <Section title="編集不可パラメータ">
        <p className="text-xs text-muted-foreground">
          チェックした項目はこのステージでは編集できません（プレイヤーが習得済みでも禁止）。
          未チェックの項目は習得していれば編集できます。
        </p>
        <div className="grid grid-cols-2 gap-1">
          {EDITABLES.map(({ key, label }) => (
            <Checkbox
              key={key}
              label={label}
              checked={isLocked(key)}
              onChange={(on) => toggleLock(key, on)}
            />
          ))}
        </div>
        {/* When initial velocity is not fully locked, optionally freeze just one
            component (x or y) so the player can only aim along the free axis. */}
        {!isLocked('initialVelocity') && (
          <Row label="初速度の成分ロック">
            <Select
              value={doc.velocityLock ?? 'none'}
              options={VELOCITY_LOCK_OPTIONS}
              onChange={(v) => set({ velocityLock: v === 'none' ? undefined : v })}
            />
          </Row>
        )}
      </Section>

      {scope === 'full' && (
        <Section title="クリアに必須のパラメータ">
          <p className="text-xs text-muted-foreground">
            意図した解法が編集を必要とするレバー（手動でクリア確認したものを宣言）。
            進行テストが「このステージ到達時点で習得済みか」を検証します。編集不可とは重複させないこと。
          </p>
          <div className="grid grid-cols-2 gap-1">
            {EDITABLES.map(({ key, label }) => (
              <Checkbox
                key={key}
                label={label}
                checked={isRequired(key)}
                onChange={(on) => toggleRequired(key, on)}
              />
            ))}
          </div>
        </Section>
      )}

      <Section title="初期パラメータ">
        <Row label="重力 G">
          <NumberField
            value={doc.initialParams.gravityG}
            onChange={(gravityG) => set({ initialParams: { ...doc.initialParams, gravityG } })}
          />
        </Row>
        <Row label="重力 ON">
          <Checkbox
            label=""
            checked={doc.initialParams.gravityEnabled}
            onChange={(gravityEnabled) => set({ initialParams: { ...doc.initialParams, gravityEnabled } })}
          />
        </Row>
        <Row label="動摩擦 μ′">
          <NumberField
            value={doc.initialParams.friction}
            onChange={(friction) => set({ initialParams: { ...doc.initialParams, friction } })}
          />
        </Row>
        <Row label="静止摩擦 μ">
          <NumberField
            value={doc.initialParams.staticFriction ?? doc.initialParams.friction}
            onChange={(staticFriction) =>
              set({ initialParams: { ...doc.initialParams, staticFriction } })
            }
          />
        </Row>
        <Row label="空気抵抗 b">
          <NumberField
            value={doc.initialParams.drag ?? 0}
            onChange={(drag) =>
              set({ initialParams: { ...doc.initialParams, drag: drag || undefined } })
            }
          />
        </Row>
        <Row label="電場 E (x, y)">
          <Vec2Field
            value={doc.initialParams.electricField ?? { x: 0, y: 0 }}
            onChange={(e) =>
              set({
                initialParams: {
                  ...doc.initialParams,
                  electricField: e.x || e.y ? e : undefined,
                },
              })
            }
          />
        </Row>
        <Row label="磁場 Bz">
          <NumberField
            value={doc.initialParams.magneticField ?? 0}
            onChange={(b) =>
              set({ initialParams: { ...doc.initialParams, magneticField: b || undefined } })
            }
          />
        </Row>
      </Section>

      <Section title="カメラ">
        <Row label="中心 (x, y)">
          <Vec2Field value={doc.camera.center} onChange={(center) => set({ camera: { ...doc.camera, center } })} />
        </Row>
        <Row label="表示幅 (m)">
          <NumberField
            value={doc.camera.metersWide}
            step={1}
            onChange={(metersWide) => set({ camera: { ...doc.camera, metersWide } })}
          />
        </Row>
      </Section>

      {!isLocked('initialPosition') && (
        <Section title="初期位置">
          <Checkbox
            label="編集可能にする（範囲を設定）"
            checked={doc.positionRange !== undefined}
            onChange={(on) => set({ positionRange: on ? (doc.positionRange ?? DEFAULT_RANGE) : undefined })}
          />
          {doc.positionRange && (
            <RangeEditor value={doc.positionRange} onChange={(positionRange) => set({ positionRange })} />
          )}
          <p className="text-xs text-muted-foreground">
            範囲は薄い青で表示されます。初速度の上限はプレイヤーのアップグレード（ショップ）で決まり、
            ステージごとの設定はありません。
          </p>
        </Section>
      )}

      {scope === 'full' && (
        <Section title="進行 (任意)">
          <Row label="前提ステージ">
            <Select
              value={doc.requires ?? -1}
              options={[
                { value: -1, label: 'なし（ルート）' },
                ...STAGES.filter((s) => s.id !== doc.id).map((s) => ({
                  value: s.id,
                  label: `${ordinals.get(s.id) ?? s.id}. ${s.title || `S${s.id}`}`,
                })),
              ]}
              onChange={(v) => set({ requires: v === -1 ? undefined : v })}
            />
          </Row>
          <p className="text-xs text-muted-foreground">
            このステージの解放に必要なステージ。同じ前提を複数ステージに設定すれば 1 つの
            クリアで複数が解放されます（表示順は別途「並べ替え」で調整）。
          </p>
          <RewardEditor doc={doc} onChange={onChange} />
        </Section>
      )}
    </div>
  )
}

function RangeEditor({ value, onChange }: { value: Range2; onChange: (v: Range2) => void }) {
  return (
    <>
      <Row label="min (x, y)">
        <Vec2Field value={value.min} onChange={(min) => onChange({ ...value, min })} />
      </Row>
      <Row label="max (x, y)">
        <Vec2Field value={value.max} onChange={(max) => onChange({ ...value, max })} />
      </Row>
    </>
  )
}

function RewardEditor({ doc, onChange }: { doc: StageData; onChange: (next: StageData) => void }) {
  const reward = doc.reward
  const set = (patch: Partial<StageData>) => onChange({ ...doc, ...patch })

  return (
    <div className="flex flex-col gap-1">
      <Checkbox
        label="クリア報酬"
        checked={reward !== undefined}
        onChange={(on) => set({ reward: on ? (reward ?? {}) : undefined })}
      />
      {reward && (
        <div className="flex flex-col gap-1 border-l pl-2">
          <Row label="観測レベル↑">
            <Select
              value={reward.observationLevel ?? 0}
              options={[
                { value: 0, label: 'なし' },
                ...LEVELS.map((l) => ({ value: l.value as number, label: l.label })),
              ]}
              onChange={(v) =>
                set({
                  reward: { ...reward, observationLevel: v === 0 ? undefined : (v as ObservationLevel) },
                })
              }
            />
          </Row>
          <p className="text-xs text-muted-foreground">
            編集レバーの解放は報酬ではなくショップ購入に移行しました。どのレバーをこのステージで無償で
            教えるかは「クリアに必須の編集」（requiredEditables）で指定します（購入解禁はそのステージのクリア後）。
          </p>
          {/* Initial-clear coins. Unchecked = inherit the global default
              (DEFAULT_CLEAR_COINS); checking it pins an explicit per-stage amount. */}
          <Checkbox
            label="コイン枚数を指定"
            checked={reward.coins !== undefined}
            onChange={(on) =>
              set({ reward: { ...reward, coins: on ? DEFAULT_CLEAR_COINS : undefined } })
            }
          />
          {reward.coins !== undefined ? (
            <Row label="コイン（クリア報酬）">
              <NumberField
                value={reward.coins}
                step={1}
                min={0}
                onChange={(v) => set({ reward: { ...reward, coins: Math.max(0, Math.round(v)) } })}
              />
            </Row>
          ) : (
            <span className="text-xs text-muted-foreground">
              未指定なら既定 {DEFAULT_CLEAR_COINS} 枚（クリア既定コイン）
            </span>
          )}
        </div>
      )}
    </div>
  )
}
