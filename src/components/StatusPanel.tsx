import { useEffect } from 'react'
import { Eye, Lock, SlidersHorizontal, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { REALTIME_METRICS } from '@/state/metrics'
import {
  type Caps,
  BFIELD_ABS_MAX,
  CHARGE_ABS_MAX,
  EFIELD_ABS_MAX,
  MASS_MIN,
  ROPE_LEN_MAX,
  ROPE_LEN_MIN,
  SPRING_K_MIN,
  useProgress,
} from '@/state/progress'
import type { EditableKey, ObservationLevel } from '@/stages'

/**
 * Player status overlay, opened from the map's observation badge. Summarises the
 * abilities the player owns: the physical quantities they can observe (gated by
 * the cumulative observation level, §5) and the parameters they can edit with
 * their current bounds. Read-only — it reflects `useProgress`, never mutates it.
 */

/** The five observation tiers, each unlocked at its level (§5, cumulative). */
const OBSERVATION_CATEGORIES: { level: ObservationLevel; label: string }[] = [
  { level: 1, label: '位置' },
  { level: 2, label: '速度' },
  { level: 3, label: '加速度' },
  { level: 4, label: '力' },
  { level: 5, label: 'エネルギー' },
]

/** Editable levers. gravity/friction have global caps; pos/vel ranges are per-stage. */
const PARAMS: {
  key: EditableKey
  label: string
  bounds?: (caps: Caps) => { min: string; max: string }
  note?: string
}[] = [
  { key: 'gravity', label: '重力', bounds: (c) => ({ min: '0 G', max: `${c.gravityMax} G` }) },
  { key: 'friction', label: '摩擦 μ（静止・動 μ′）', bounds: (c) => ({ min: '0', max: `${c.frictionMax}` }) },
  { key: 'drag', label: '空気抵抗 b', bounds: () => ({ min: '0', max: '4' }) },
  { key: 'mass', label: '質量', bounds: (c) => ({ min: `${MASS_MIN} kg`, max: `${c.massMax} kg` }) },
  { key: 'restitution', label: '反発係数', bounds: () => ({ min: '0', max: '1' }) },
  { key: 'charge', label: '電荷 q', bounds: () => ({ min: `-${CHARGE_ABS_MAX}`, max: `${CHARGE_ABS_MAX}` }) },
  { key: 'springK', label: 'バネ定数 k', bounds: (c) => ({ min: `${SPRING_K_MIN} N/m`, max: `${c.springKMax} N/m` }) },
  { key: 'ropeLength', label: '糸の長さ L', bounds: () => ({ min: `${ROPE_LEN_MIN} m`, max: `${ROPE_LEN_MAX} m` }) },
  { key: 'slopeAngle', label: '斜面の角度', note: '可変斜面の○印をドラッグ、または右パネルで傾きを調整（範囲はステージごと）' },
  { key: 'electricField', label: '電場 E', bounds: () => ({ min: `-${EFIELD_ABS_MAX} V/m`, max: `${EFIELD_ABS_MAX} V/m` }) },
  { key: 'magneticField', label: '磁場 B', bounds: () => ({ min: `-${BFIELD_ABS_MAX} T`, max: `${BFIELD_ABS_MAX} T` }) },
  { key: 'fieldZone', label: '場ゾーン', note: '矩形をクリックして場の大きさ・時間変化を調整' },
  { key: 'initialPosition', label: '初期位置', note: '範囲はステージごとに設定' },
  {
    key: 'initialVelocity',
    label: '初速度',
    bounds: (c) => ({ min: `-${c.velocityMax} m/s`, max: `${c.velocityMax} m/s` }),
  },
]

// The 't' axis is always available, not an "observed" quantity, so it's omitted.
const quantitiesAt = (lv: ObservationLevel) =>
  REALTIME_METRICS.filter((m) => m.minLevel === lv && m.key !== 't').map((m) => m.label)

export function StatusPanel({ onClose }: { onClose: () => void }) {
  const level = useProgress((s) => s.observationLevel)
  const editables = useProgress((s) => s.editables)
  const caps = useProgress((s) => s.caps)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b px-6 py-4">
          <h2 className="text-lg font-semibold">ステータス</h2>
          <Button variant="ghost" size="sm" onClick={onClose} title="閉じる">
            <X className="size-4" />
          </Button>
        </header>

        <div className="flex flex-col gap-8 overflow-y-auto px-6 py-5">
          <section className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Eye className="size-4 text-sky-500" />
              <h3 className="text-sm font-semibold">観測可能な物理量</h3>
              <span className="text-xs text-muted-foreground">観測 Lv {level}/5</span>
            </div>
            <ul className="flex flex-col gap-2">
              {OBSERVATION_CATEGORIES.map((cat) => {
                const unlocked = level >= cat.level
                return (
                  <li
                    key={cat.level}
                    className={[
                      'flex items-center justify-between gap-3 rounded-lg border px-3 py-2',
                      unlocked ? 'bg-card' : 'bg-muted/40 opacity-70',
                    ].join(' ')}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={[
                          'flex size-6 items-center justify-center rounded-full text-xs font-semibold',
                          unlocked ? 'bg-sky-100 text-sky-700' : 'bg-muted text-muted-foreground',
                        ].join(' ')}
                      >
                        {unlocked ? cat.level : <Lock className="size-3" />}
                      </span>
                      <span className="text-sm font-medium">{cat.label}</span>
                    </div>
                    <span className="text-right text-xs text-muted-foreground">
                      {unlocked ? quantitiesAt(cat.level).join(' ・ ') : `Lv${cat.level} で解放`}
                    </span>
                  </li>
                )
              })}
            </ul>
          </section>

          <section className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="size-4 text-emerald-500" />
              <h3 className="text-sm font-semibold">編集できるパラメータ</h3>
            </div>
            <ul className="flex flex-col gap-2">
              {PARAMS.map((p) => {
                const unlocked = editables.includes(p.key)
                const bounds = unlocked && p.bounds ? p.bounds(caps) : null
                return (
                  <li
                    key={p.key}
                    className={[
                      'flex items-center justify-between gap-3 rounded-lg border px-3 py-2',
                      unlocked ? 'bg-card' : 'bg-muted/40 opacity-70',
                    ].join(' ')}
                  >
                    <div className="flex items-center gap-2">
                      {!unlocked && <Lock className="size-3 text-muted-foreground" />}
                      <span className="text-sm font-medium">{p.label}</span>
                    </div>
                    {!unlocked ? (
                      <span className="text-xs text-muted-foreground">未解放</span>
                    ) : bounds ? (
                      <span className="font-mono text-xs text-muted-foreground">
                        下限 {bounds.min} ／ 上限 {bounds.max}
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">{p.note}</span>
                    )}
                  </li>
                )
              })}
            </ul>
            <p className="text-xs text-muted-foreground">
              上限はコインのアップグレードで広がります。
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
