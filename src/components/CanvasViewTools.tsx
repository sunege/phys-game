import { useMemo } from 'react'
import { Aperture, Ruler, Triangle } from 'lucide-react'
import { useGame } from '@/state/store'
import { useToolUnlocked } from '@/state/features'
import { LockedToolChip } from '@/components/LockedToolChip'
import { bodyLabel } from '@/render/renderer'

/**
 * Observation-experience tools floating at the bottom-left of the canvas
 * (clear of the vector toggles top-left and the view-reset top-right). All are
 * display-only and never touch the physics:
 *  - Strobe (A-3): drop equally-time-spaced ghosts along the trajectory.
 *  - Ruler (A-5): place a measurement segment to read distance / angle.
 *  - Reference frame (A-4 / #7): view from a chosen ball — the camera follows
 *    it and the rest of the scene shows its velocity relative to that ball.
 *    Offered whenever the velocity scope is unlocked, even with a single ball
 *    (the surrounding scenery still streams past). Needs the velocity scope.
 */
export function CanvasViewTools() {
  const stage = useGame((s) => s.stage)
  const observation = useGame((s) => s.observation)
  const strobe = useGame((s) => s.strobe)
  const setStrobe = useGame((s) => s.setStrobe)
  const rulerActive = useGame((s) => s.rulerActive)
  const setRulerActive = useGame((s) => s.setRulerActive)
  const protractorActive = useGame((s) => s.protractorActive)
  const setProtractorActive = useGame((s) => s.setProtractorActive)
  const referenceFrameId = useGame((s) => s.referenceFrameId)
  const setReferenceFrame = useGame((s) => s.setReferenceFrame)

  // Each tool is a coin-shop product: show the toggle once bought, else a locked
  // chip (sandbox unlocks all). The reference-frame selector additionally needs
  // the velocity observation scope.
  const strobeUnlocked = useToolUnlocked('tool-strobe')
  const rulerUnlocked = useToolUnlocked('tool-ruler')
  const protractorUnlocked = useToolUnlocked('tool-protractor')
  const referenceUnlocked = useToolUnlocked('tool-reference')

  // Bodies are stable per stage; derive them from the (reactive) stage def rather
  // than the live world (which is mutated in place and not selectable).
  const balls = useMemo(() => stage.build().balls, [stage])
  const showReference = observation.velocity && balls.length > 0

  // Lifted above the transport dock (normal view) / immersive transport bar,
  // both of which occupy the canvas bottom edge.
  return (
    <div className="absolute bottom-[4.5rem] left-2 flex flex-wrap items-center gap-1.5">
      {strobeUnlocked ? (
        <button
          type="button"
          onClick={() => setStrobe(!strobe)}
          title="一定時間ごとの残像で速さの変化を見る"
          className={[
            'flex items-center gap-1 rounded-md border px-2 py-1 text-xs shadow-sm transition',
            strobe ? 'bg-card/90 text-foreground' : 'bg-card/70 text-muted-foreground line-through',
          ].join(' ')}
        >
          <Aperture className="size-3.5" />
          ストロボ
        </button>
      ) : (
        <LockedToolChip feature="tool-strobe" label="ストロボ" icon={<Aperture className="size-3.5" />} />
      )}

      {rulerUnlocked ? (
        <button
          type="button"
          onClick={() => setRulerActive(!rulerActive)}
          title="ものさしを置いて距離・角度を測る（端点をドラッグ）"
          className={[
            'flex items-center gap-1 rounded-md border px-2 py-1 text-xs shadow-sm transition',
            rulerActive ? 'bg-card/90 text-foreground' : 'bg-card/70 text-muted-foreground line-through',
          ].join(' ')}
        >
          <Ruler className="size-3.5" />
          ものさし
        </button>
      ) : (
        <LockedToolChip feature="tool-ruler" label="ものさし" icon={<Ruler className="size-3.5" />} />
      )}

      {protractorUnlocked ? (
        <button
          type="button"
          onClick={() => setProtractorActive(!protractorActive)}
          title="分度器で角度を測る（端点で角度・頂点で移動）"
          className={[
            'flex items-center gap-1 rounded-md border px-2 py-1 text-xs shadow-sm transition',
            protractorActive
              ? 'bg-card/90 text-foreground'
              : 'bg-card/70 text-muted-foreground line-through',
          ].join(' ')}
        >
          <Triangle className="size-3.5" />
          分度器
        </button>
      ) : (
        <LockedToolChip feature="tool-protractor" label="分度器" icon={<Triangle className="size-3.5" />} />
      )}

      {showReference &&
        (referenceUnlocked ? (
        <label
          className="flex items-center gap-1 rounded-md border bg-card/90 px-2 py-1 text-xs text-foreground shadow-sm"
          title="速度・加速度を選んだ物体から見た相対運動で表示"
        >
          基準系
          <select
            value={referenceFrameId ?? ''}
            onChange={(e) => setReferenceFrame(e.target.value || null)}
            className="rounded bg-transparent text-xs outline-none"
          >
            <option value="">地面</option>
            {/* Friendly labels (ボールN / 多角形N) instead of the raw stage ids
                (cue/target など) — the index matches each body's trail colour. */}
            {balls.map((b, i) => (
              <option key={b.id ?? i} value={b.id}>
                {bodyLabel(balls, i)}
              </option>
            ))}
          </select>
        </label>
        ) : (
          <LockedToolChip feature="tool-reference" label="基準系" />
        ))}
    </div>
  )
}
