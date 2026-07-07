import { useEffect, type ReactNode } from 'react'
import { ChevronLeft, Minimize2, Pin, PinOff } from 'lucide-react'
import { Controls } from '@/components/Controls'
import { EditorPanel } from '@/components/EditorPanel'
import { ExperimentCanvas } from '@/components/ExperimentCanvas'
import { ExtraGoalsPanel } from '@/components/ExtraGoalsPanel'
import { ImmersivePlaybackBar } from '@/components/ImmersivePlaybackBar'
import { PredictionScore } from '@/components/PredictionScore'
import { RealtimeChart } from '@/components/RealtimeChart'
import { ResultsChart } from '@/components/ResultsChart'
import { StageBanner } from '@/components/StageBanner'
import { StageHint } from '@/components/StageHint'
import { Button } from '@/components/ui/button'
import { useGame } from '@/state/store'

type Side = 'top' | 'left' | 'right'

// Per-edge class fragments. The panel is parked off-screen (`hidden`) and slid to
// `shown` while the surrounding `group` is hovered — which happens as soon as the
// cursor enters the transparent hot-zone strip pinned at that edge, or the panel
// itself once it is out. `pointer-events-none` on the wrapper keeps the empty area
// transparent to the canvas; only the hot-zone and panel catch the cursor.
//
// The hot-zones are *centred* (the middle half of each edge), not the full edge:
// the canvas keeps its own tool clusters in the corners (overlay toggles top-left,
// view tools bottom-left, view-reset bottom-right), so reaching for a corner no
// longer trips a panel and buries the button. You reveal a panel by aiming at the
// grip in the middle of its edge.
// NOTE: `reveal` and `shown` must be *complete* literal class strings — Tailwind's
// scanner can't see classes assembled from fragments (`group-hover:${x}`), so it
// would never generate them and the slide would silently break.
const SIDE: Record<Side, { wrap: string; hot: string; handle: string; base: string; hidden: string; reveal: string; shown: string }> = {
  left: {
    wrap: 'inset-y-0 left-0',
    hot: 'left-0 top-1/4 bottom-1/4 w-8',
    handle: 'left-1 top-1/2 h-14 w-1.5 -translate-y-1/2',
    base: 'inset-y-0 left-0',
    hidden: '-translate-x-full',
    reveal: 'group-hover:translate-x-0',
    shown: 'translate-x-0',
  },
  right: {
    wrap: 'inset-y-0 right-0',
    hot: 'right-0 top-1/4 bottom-1/4 w-8',
    handle: 'right-1 top-1/2 h-14 w-1.5 -translate-y-1/2',
    base: 'inset-y-0 right-0',
    hidden: 'translate-x-full',
    reveal: 'group-hover:translate-x-0',
    shown: 'translate-x-0',
  },
  top: {
    wrap: 'inset-x-0 top-0',
    hot: 'top-0 left-1/4 right-1/4 h-8',
    handle: 'left-1/2 top-1 h-1.5 w-14 -translate-x-1/2',
    base: 'inset-x-0 top-0',
    hidden: '-translate-y-full',
    reveal: 'group-hover:translate-y-0',
    shown: 'translate-y-0',
  },
}

/** A pin toggle shown in a side panel's header: while pinned, the panel stays
 *  revealed instead of sliding away when the cursor leaves its edge. */
function PinToggle({ side, pinned, onToggle }: { side: Side; pinned: boolean; onToggle: (on: boolean) => void }) {
  return (
    <div
      className={`flex shrink-0 items-center border-b bg-muted/40 px-1.5 py-1 ${
        side === 'left' ? 'justify-end' : 'justify-start'
      }`}
    >
      <button
        type="button"
        onClick={() => onToggle(!pinned)}
        title={pinned ? 'ピン留めを解除（マウスを離すと隠れます）' : 'ピン留めして常に表示する'}
        className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition ${
          pinned
            ? 'bg-foreground text-background'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground'
        }`}
      >
        {pinned ? <Pin className="size-3.5" /> : <PinOff className="size-3.5" />}
        {pinned ? '固定中' : '固定'}
      </button>
    </div>
  )
}

/** An edge-anchored panel that hides off the given screen edge and slides in when
 *  the cursor approaches that edge (CSS-only, hover-driven — no per-frame JS).
 *  When `pinned`, it stays revealed regardless of hover. */
function EdgePanel({
  side,
  widthClass,
  pinned,
  onTogglePin,
  children,
}: {
  side: Side
  /** Cross-axis size for left/right panels (top sets its own width via inset). */
  widthClass?: string
  pinned?: boolean
  onTogglePin?: (on: boolean) => void
  children: ReactNode
}) {
  const s = SIDE[side]
  const transform = pinned ? s.shown : `${s.hidden} ${s.reveal}`
  return (
    <div className={`group pointer-events-none absolute z-10 ${s.wrap}`}>
      {/* Transparent trigger strip at the middle of the edge. */}
      <div className={`pointer-events-auto absolute ${s.hot}`} />
      {/* Grip so the player discovers the hidden panel (hidden once pinned out). */}
      {!pinned && (
        <div
          className={`pointer-events-none absolute z-20 rounded-full bg-foreground/20 shadow-sm transition-colors group-hover:bg-foreground/40 ${s.handle}`}
        />
      )}
      {/* The panel body: parked off-screen, slides in on hover (or stays in when pinned). */}
      <div
        className={`pointer-events-auto absolute flex flex-col overflow-hidden border bg-card shadow-2xl transition-transform duration-200 ease-out motion-reduce:transition-none ${s.base} ${transform} ${widthClass ?? ''}`}
      >
        {onTogglePin && <PinToggle side={side} pinned={!!pinned} onToggle={onTogglePin} />}
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  )
}

/**
 * Immersive (fullscreen-within-the-browser) layout: the experiment canvas fills
 * the whole viewport and the panels collapse into the screen edges, each sliding
 * back in when the cursor nears the middle of its edge. A single always-visible
 * video-player-style transport bar (`<ImmersivePlaybackBar/>` — play/pause,
 * frame-step, reset, the timeline scrubber, and a speed pulldown) sits at the
 * bottom centre, and the exit-fullscreen button lives in the top-right corner.
 *
 * Renders the single shared `<ExperimentCanvas/>` — ExperimentView returns either
 * this or the normal grid, never both, so the RAF loop is never duplicated.
 */
export function ImmersiveView() {
  const stageId = useGame((s) => s.stage.id)
  const sandbox = useGame((s) => s.sandbox)
  const setImmersive = useGame((s) => s.setImmersive)
  const goToMap = useGame((s) => s.goToMap)
  const pins = useGame((s) => s.immersivePins)
  const setPin = useGame((s) => s.setImmersivePin)

  // Esc leaves immersive mode (mirrors the exit button).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setImmersive(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setImmersive])

  return (
    // Below the celebration overlays (ExtraGoalToast z-40 / RewardNotice z-50) so
    // a first-clear notice still appears on top.
    <div className="fixed inset-0 z-30 bg-background">
      {/* Full-bleed canvas base layer. */}
      <div className="absolute inset-0">
        <ExperimentCanvas />
      </div>

      {/* Top-left: always-visible back-to-map (mirrors the exit button at top-right).
          Pinned to the corner — outside the top panel's centred hot-zone and above it
          (z-20) — so it's always reachable without revealing the top panel first. */}
      <Button
        variant="outline"
        size="sm"
        onClick={goToMap}
        title="マップに戻る"
        className="pointer-events-auto absolute left-3 top-3 z-20 bg-card/90 shadow-lg backdrop-blur"
      >
        <ChevronLeft className="size-4" /> マップ
      </Button>

      {/* Top-right: exit fullscreen. Pinned to the corner (outside the top
          panel's centred hot-zone) and above it (z-20) so it stays clickable. */}
      <Button
        variant="outline"
        size="sm"
        onClick={() => setImmersive(false)}
        title="全画面を解除 (Esc)"
        className="pointer-events-auto absolute right-3 top-3 z-20 bg-card/90 shadow-lg backdrop-blur"
      >
        <Minimize2 className="size-4" /> 全画面解除
      </Button>

      {/* Top: stage banner + learning-goal hint (back-to-map lives in the top-left
          corner, exit in the top-right; stage switching is done from the map). */}
      <EdgePanel side="top">
        <div className="flex items-center gap-3 px-3 py-2">
          <StageBanner />
          <StageHint className="hidden min-w-0 flex-1 lg:block" />
        </div>
      </EdgePanel>

      {/* Left: live + results charts (pinnable). */}
      <EdgePanel
        side="left"
        widthClass="w-[clamp(220px,22vw,320px)]"
        pinned={pins.left}
        onTogglePin={(on) => setPin('left', on)}
      >
        <div className="flex h-full min-h-0 flex-col gap-3 p-3">
          <RealtimeChart key={`rt-${stageId}`} title="リアルタイム" />
          <ResultsChart key={`res-${stageId}`} title="実験データ" />
        </div>
      </EdgePanel>

      {/* Right: run controls + parameter editor (+ extra goals outside sandbox), pinnable. */}
      <EdgePanel
        side="right"
        widthClass="w-[clamp(240px,24vw,340px)]"
        pinned={pins.right}
        onTogglePin={(on) => setPin('right', on)}
      >
        <div className="flex h-full min-h-0 flex-col gap-3 p-3">
          <div className="rounded-lg border bg-card px-3 py-2.5">
            <Controls />
          </div>
          <div className="min-h-0 flex-1">
            <EditorPanel />
          </div>
          {!sandbox && <ExtraGoalsPanel />}
        </div>
      </EdgePanel>

      {/* Bottom centre: the always-visible video-player-style transport bar
          (timeline + play/pause + frame-step + reset + speed pulldown), with the
          prediction score floating just above it when there's a graded guess. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex flex-col items-center gap-2">
        <PredictionScore />
        <ImmersivePlaybackBar />
      </div>
    </div>
  )
}
