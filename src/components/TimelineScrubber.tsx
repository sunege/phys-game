import { Camera, Lock, Radio } from 'lucide-react'
import { useGame } from '@/state/store'
import { featureCost, useToolUnlocked } from '@/state/features'
import { useToolShop } from '@/state/toolShop'

/**
 * Timeline scrub (A-2): a slider that reviews any recorded moment of a stopped
 * run. Determinism (requirement §13) means the recorded `liveSeries` is an exact
 * trace, so dragging the slider previews the ball (a ghost) at that sample with
 * its velocity/acceleration vectors — no re-simulation, display only.
 *
 * The panel is always rendered so its height is reserved — it used to pop in only
 * when a run stopped, which suddenly shrank the canvas. While there's nothing to
 * review (running, or no recorded run yet) it shows a disabled track with a hint.
 * The slider bound (`scrubMax`) is updated reactively at stop transitions, so the
 * 60fps running path never churns React. The `t` readout is read on demand from
 * the (non-reactive) liveSeries, which is fully populated whenever this renders.
 */
export function TimelineScrubber() {
  const status = useGame((s) => s.status)
  const scrubMax = useGame((s) => s.scrubMax)
  const scrubIndex = useGame((s) => s.scrubIndex)
  const setScrubIndex = useGame((s) => s.setScrubIndex)
  const buyTool = useToolShop((s) => s.buyTool)
  const unlocked = useToolUnlocked('tool-timeline')

  // The timeline is a coin-shop tool: keep the same footprint but show a locked
  // bar (click buys it on the spot) until it's bought.
  if (!unlocked) {
    return (
      <button
        type="button"
        onClick={() => buyTool('tool-timeline')}
        title={`クリックで購入（${featureCost('tool-timeline')} コイン）`}
        className="flex items-center gap-3 rounded-lg border border-dashed bg-card px-4 py-2 text-xs text-muted-foreground/70 transition hover:border-amber-400 hover:text-amber-600"
      >
        <Lock className="size-3.5 shrink-0" />
        <span className="shrink-0 font-medium">タイムライン</span>
        <span className="flex-1 text-left">停止後に記録を時間で見返せます（ショップで解放）</span>
      </button>
    )
  }

  const stopped = status === 'paused' || status === 'failed'
  const active = stopped && scrubMax > 0

  // Inactive: keep the same footprint (no layout shift) but disable everything.
  if (!active) {
    return (
      <div className="flex items-center gap-3 rounded-lg border bg-card px-4 py-2 text-xs opacity-60">
        <span className="shrink-0 font-medium text-muted-foreground">タイムライン</span>
        <input
          type="range"
          min={0}
          max={1}
          value={0}
          disabled
          readOnly
          className="h-1.5 flex-1 cursor-not-allowed accent-indigo-500"
          aria-label="タイムライン（停止すると見返せます）"
        />
        <span className="shrink-0 text-right text-muted-foreground">停止すると記録を見返せます</span>
        <button
          type="button"
          disabled
          className="flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-muted-foreground/50"
        >
          <Radio className="size-3.5" /> ライブ
        </button>
      </div>
    )
  }

  const idx = scrubIndex ?? scrubMax
  const t = useGame.getState().liveSeries[idx]?.t ?? 0
  const tEnd = useGame.getState().liveSeries[scrubMax]?.t ?? 0
  const scrubbing = scrubIndex !== null

  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card px-4 py-2 text-xs">
      <span className="shrink-0 font-medium text-muted-foreground" title="記録した試行を時間で見返す">
        タイムライン
      </span>
      <input
        type="range"
        min={0}
        max={scrubMax}
        step={1}
        value={idx}
        onChange={(e) => setScrubIndex(Number(e.target.value))}
        className="h-1.5 flex-1 cursor-pointer accent-indigo-500"
        aria-label="タイムライン"
      />
      <span className="w-28 shrink-0 text-right tabular-nums text-muted-foreground">
        t = {t.toFixed(2)} / {tEnd.toFixed(2)} s
      </span>
      <button
        type="button"
        onClick={() => useGame.getState().recordSnapshot()}
        title="この瞬間のデータを記録（実験データ → スナップショットに保存）"
        className="flex shrink-0 items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 font-medium text-indigo-600 transition hover:bg-indigo-100"
      >
        <Camera className="size-3.5" /> 記録
      </button>
      <button
        type="button"
        onClick={() => setScrubIndex(null)}
        disabled={!scrubbing}
        title="最新（ライブ）に戻る"
        className={[
          'flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 transition',
          scrubbing
            ? 'text-foreground hover:bg-muted'
            : 'cursor-default text-muted-foreground/50',
        ].join(' ')}
      >
        <Radio className="size-3.5" /> ライブ
      </button>
    </div>
  )
}
