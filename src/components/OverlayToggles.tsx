import { Grid3x3 } from 'lucide-react'
import { useGame, type ForceView, type OverlayKey } from '@/state/store'
import { useToolUnlocked } from '@/state/features'
import { LockedToolChip } from '@/components/LockedToolChip'

const TRAJ_DOT = (
  <span
    className="size-2.5 rounded-full"
    style={{ backgroundColor: 'transparent', border: '1.5px solid #0ea5e9' }}
  />
)

/**
 * Floating toggle chips (top-left of the experiment canvas) to show/hide each
 * observation vector overlay. Only chips for overlays the player has unlocked
 * (by observation level) are shown, so the canvas stays uncluttered as more
 * vectors become available. Toggling flips `overlayVisible` in the store, which
 * the render loop reads each frame.
 */
const ITEMS: { key: OverlayKey; label: string; cssVar: string }[] = [
  { key: 'velocity', label: '速度', cssVar: '--color-vec-velocity' },
  { key: 'acceleration', label: '加速度', cssVar: '--color-vec-acceleration' },
  { key: 'force', label: '力', cssVar: '--color-vec-force' },
]

const FORCE_VIEWS: { value: ForceView; label: string }[] = [
  { value: 'components', label: '個別' },
  { value: 'resultant', label: '合力' },
]

/** Shared chip look (on = solid, off = dimmed + struck-through). */
const chipClass = (on: boolean) =>
  [
    'flex items-center gap-1 rounded-md border px-2 py-1 text-xs shadow-sm transition',
    on ? 'bg-card/90 text-foreground' : 'bg-card/70 text-muted-foreground line-through',
  ].join(' ')

/** Small category caption that prefixes each row. */
const ROW_LABEL = 'shrink-0 select-none pr-0.5 text-[10px] font-medium text-muted-foreground/70'

export function OverlayToggles() {
  const observation = useGame((s) => s.observation)
  const overlayVisible = useGame((s) => s.overlayVisible)
  const setOverlayVisible = useGame((s) => s.setOverlayVisible)
  const forceView = useGame((s) => s.forceView)
  const setForceView = useGame((s) => s.setForceView)
  // In immersive (fullscreen) mode an always-visible 「マップ」 button is pinned to the
  // top-left corner, so drop these chips below it to avoid overlapping. The normal grid
  // layout has the back button elsewhere, so keep them at the top there.
  const immersive = useGame((s) => s.immersive)

  const available = ITEMS.filter(
    (it) =>
      (it.key === 'velocity' && observation.velocity) ||
      (it.key === 'acceleration' && observation.acceleration) ||
      (it.key === 'force' && observation.force),
  )

  // The component/resultant switch only makes sense while the force overlay is on.
  const showForceView = observation.force && overlayVisible.force

  // The trajectory trail is a coin-shop tool (not an observation level); show its
  // toggle once bought, otherwise a locked chip.
  const trajUnlocked = useToolUnlocked('tool-trajectory')
  const trajOn = overlayVisible.trajectory

  // The background coordinate grid is a basic display preference (not a coin-shop
  // tool), always available so the player can declutter the canvas.
  const gridVisible = useGame((s) => s.gridVisible)
  const setGridVisible = useGame((s) => s.setGridVisible)

  return (
    // Two category rows keep the cluster narrow so its right edge never reaches
    // the top-centre time HUD on small canvases: 観測 (vector overlays + the
    // force-view switch) on top, 表示 (trajectory / grid display tools) below.
    <div
      className={`absolute left-2 flex flex-col gap-1 ${immersive ? 'top-14' : 'top-2'}`}
    >
      {available.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className={ROW_LABEL}>観測</span>
          {available.map((it) => {
            const on = overlayVisible[it.key]
            return (
              <button
                key={it.key}
                type="button"
                onClick={() => setOverlayVisible(it.key, !on)}
                title={`${it.label}ベクトルの表示`}
                className={chipClass(on)}
              >
                <span
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: on ? `var(${it.cssVar})` : 'transparent', border: `1.5px solid var(${it.cssVar})` }}
                />
                {it.label}
              </button>
            )
          })}

          {showForceView && (
            <div
              className="flex items-center overflow-hidden rounded-md border bg-card/90 text-xs shadow-sm"
              title="力ベクトルの表示を切り替え（個別の力 / 合力）"
            >
              {FORCE_VIEWS.map((v) => {
                const active = forceView === v.value
                return (
                  <button
                    key={v.value}
                    type="button"
                    onClick={() => setForceView(v.value)}
                    className={[
                      'px-2 py-1 transition',
                      active ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                    ].join(' ')}
                  >
                    {v.label}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1">
        <span className={ROW_LABEL}>表示</span>
        {trajUnlocked ? (
          <button
            type="button"
            onClick={() => setOverlayVisible('trajectory', !trajOn)}
            title="各質点の軌跡の表示"
            className={chipClass(trajOn)}
          >
            <span
              className="size-2.5 rounded-full"
              style={{ backgroundColor: trajOn ? '#0ea5e9' : 'transparent', border: '1.5px solid #0ea5e9' }}
            />
            軌跡
          </button>
        ) : (
          <LockedToolChip feature="tool-trajectory" label="軌跡" icon={TRAJ_DOT} />
        )}

        <button
          type="button"
          onClick={() => setGridVisible(!gridVisible)}
          title="背景の座標グリッドの表示"
          className={chipClass(gridVisible)}
        >
          <Grid3x3 className="size-3.5" />
          座標
        </button>
      </div>
    </div>
  )
}
