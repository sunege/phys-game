import { Camera, Lock, Pause, Play, Radio, RotateCcw, StepForward } from 'lucide-react'
import { useGame } from '@/state/store'
import { useProgress } from '@/state/progress'
import { featureCost, speedFeature, useToolUnlocked } from '@/state/features'
import { useToolShop } from '@/state/toolShop'

/** Playback rates offered by the speed pulldown (1× free; the rest are shop tools). */
const SPEEDS = [0.25, 0.5, 1, 2, 4] as const

const TRANSPORT_BTN =
  'flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40'

/**
 * Immersive transport bar (fullscreen mode): a single thin video-player-style
 * dock that merges what used to be a separate playback dock + pop-up timeline.
 * Left to right: play/pause, frame-step, reset, the timeline scrubber (the wide
 * middle), and a speed pulldown. Frame-step / non-1× speeds / the timeline are
 * coin-shop tools, so a locked control routes to an in-place purchase (matching
 * Controls + TimelineScrubber) instead of acting.
 *
 * Display-only timeline: determinism (§13) means `liveSeries` is an exact trace,
 * so dragging the slider previews a recorded moment without re-simulating. The
 * `t` readout is read on demand from the (non-reactive) liveSeries, gated to
 * re-render on the reactive scrubIndex so the 60fps running path never churns.
 */
export function ImmersivePlaybackBar() {
  const status = useGame((s) => s.status)
  const predicting = useGame((s) => s.predicting)
  const playbackSpeed = useGame((s) => s.playbackSpeed)
  const run = useGame((s) => s.run)
  const pause = useGame((s) => s.pause)
  const reset = useGame((s) => s.reset)
  const stepOnce = useGame((s) => s.stepOnce)
  const setPlaybackSpeed = useGame((s) => s.setPlaybackSpeed)
  const scrubMax = useGame((s) => s.scrubMax)
  const scrubIndex = useGame((s) => s.scrubIndex)
  const setScrubIndex = useGame((s) => s.setScrubIndex)

  const sandbox = useGame((s) => s.sandbox)
  const owned = useProgress((s) => s.upgrades)
  const buyTool = useToolShop((s) => s.buyTool)
  const stepUnlocked = useToolUnlocked('tool-step')
  const timelineUnlocked = useToolUnlocked('tool-timeline')
  const speedUnlocked = (mult: number) => {
    const f = speedFeature(mult)
    return f == null || sandbox || owned.includes(f)
  }

  const running = status === 'running'
  const stopped = status === 'paused' || status === 'failed'
  const scrubActive = timelineUnlocked && stopped && scrubMax > 0

  const idx = scrubIndex ?? scrubMax
  const t = scrubActive ? (useGame.getState().liveSeries[idx]?.t ?? 0) : 0
  const tEnd = scrubActive ? (useGame.getState().liveSeries[scrubMax]?.t ?? 0) : 0
  const scrubbing = scrubIndex !== null

  return (
    <div className="pointer-events-auto flex w-[min(52rem,94vw)] items-center gap-2 rounded-full border bg-card/95 px-3 py-1.5 shadow-2xl backdrop-blur">
      {/* Play / pause — the primary affordance. */}
      {running ? (
        <button
          type="button"
          onClick={pause}
          title="一時停止"
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground transition hover:bg-secondary/80"
        >
          <Pause className="size-4" />
        </button>
      ) : (
        <button
          type="button"
          onClick={run}
          title={status === 'paused' ? '再開' : '実行'}
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition hover:bg-primary/90"
        >
          <Play className="size-4" />
        </button>
      )}

      {/* Frame-step (1/60 s) — locked until bought. */}
      {stepUnlocked ? (
        <button
          type="button"
          onClick={stepOnce}
          disabled={running || predicting}
          title="コマ送り（1/60秒）"
          className={TRANSPORT_BTN}
        >
          <StepForward className="size-4" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => buyTool('tool-step')}
          title={`コマ送り（クリックで購入・${featureCost('tool-step')} コイン）`}
          className={`${TRANSPORT_BTN} hover:text-amber-600`}
        >
          <Lock className="size-3.5" />
        </button>
      )}

      {/* Reset. */}
      <button type="button" onClick={reset} title="リセット" className={TRANSPORT_BTN}>
        <RotateCcw className="size-4" />
      </button>

      <span className="mx-0.5 h-5 w-px shrink-0 bg-border" />

      {/* Timeline — the wide middle. Locked shows a buy strip; otherwise the
          scrubber goes live once a run has stopped. */}
      {!timelineUnlocked ? (
        <button
          type="button"
          onClick={() => buyTool('tool-timeline')}
          title={`クリックで購入（${featureCost('tool-timeline')} コイン）`}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-dashed px-3 py-1 text-xs text-muted-foreground/70 transition hover:border-amber-400 hover:text-amber-600"
        >
          <Lock className="size-3.5 shrink-0" />
          <span className="truncate">タイムライン — 停止後に記録を見返せます（ショップで解放）</span>
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <input
            type="range"
            min={0}
            max={scrubActive ? scrubMax : 1}
            step={1}
            value={scrubActive ? idx : 0}
            disabled={!scrubActive}
            onChange={(e) => setScrubIndex(Number(e.target.value))}
            className={`h-1.5 min-w-0 flex-1 accent-indigo-500 ${
              scrubActive ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'
            }`}
            aria-label="タイムライン"
          />
          {scrubActive ? (
            <>
              <span className="w-24 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                {t.toFixed(2)} / {tEnd.toFixed(2)} s
              </span>
              <button
                type="button"
                onClick={() => useGame.getState().recordSnapshot()}
                title="この瞬間のデータを記録（実験データ → スナップショットに保存）"
                className="flex size-7 shrink-0 items-center justify-center rounded-full text-indigo-600 transition hover:bg-indigo-50"
              >
                <Camera className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => setScrubIndex(null)}
                disabled={!scrubbing}
                title="最新（ライブ）に戻る"
                className={`flex size-7 shrink-0 items-center justify-center rounded-full transition ${
                  scrubbing
                    ? 'text-foreground hover:bg-muted'
                    : 'cursor-default text-muted-foreground/40'
                }`}
              >
                <Radio className="size-4" />
              </button>
            </>
          ) : (
            <span className="shrink-0 text-right text-xs text-muted-foreground/70">
              {running ? '実行中…' : '停止後に見返せます'}
            </span>
          )}
        </div>
      )}

      <span className="mx-0.5 h-5 w-px shrink-0 bg-border" />

      {/* Speed pulldown (display only — every step is still 1/60 s). Picking a
          locked rate routes to the shop and the selection reverts. */}
      <label className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title="再生速度">
        <span className="hidden sm:inline">倍速</span>
        <select
          value={playbackSpeed}
          onChange={(e) => {
            const next = Number(e.target.value)
            if (speedUnlocked(next)) {
              setPlaybackSpeed(next)
            } else {
              const f = speedFeature(next)
              if (f) buyTool(f)
            }
          }}
          className="cursor-pointer rounded-md border bg-card px-1.5 py-1 text-xs text-foreground"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {speedUnlocked(s) ? `${s}×` : `🔒 ${s}×`}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
