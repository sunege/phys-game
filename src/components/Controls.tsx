import { Calculator, Lock, Pause, PencilLine, Play, RotateCcw, StepForward } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useGame } from '@/state/store'
import { useProgress } from '@/state/progress'
import { speedFeature, useToolUnlocked } from '@/state/features'
import { useToolShop } from '@/state/toolShop'

/** Playback rates offered by the speed selector (1 = realtime, always free; the
 *  rest are coin-shop products). */
const SPEEDS = [0.25, 0.5, 1, 2, 4] as const

export function Controls() {
  const status = useGame((s) => s.status)
  const predicting = useGame((s) => s.predicting)
  const playbackSpeed = useGame((s) => s.playbackSpeed)
  const run = useGame((s) => s.run)
  const pause = useGame((s) => s.pause)
  const reset = useGame((s) => s.reset)
  const stepOnce = useGame((s) => s.stepOnce)
  const setPlaybackSpeed = useGame((s) => s.setPlaybackSpeed)
  const togglePredict = useGame((s) => s.togglePredict)
  const calculatorOpen = useGame((s) => s.calculatorOpen)
  const setCalculatorOpen = useGame((s) => s.setCalculatorOpen)
  // Locked controls (frame-step, non-1× speeds) buy themselves on the spot.
  const buyTool = useToolShop((s) => s.buyTool)

  // Frame-step and the non-1× playback rates are coin-shop tools. A locked
  // control routes to the shop instead of acting (sandbox unlocks all).
  const sandbox = useGame((s) => s.sandbox)
  const owned = useProgress((s) => s.upgrades)
  const stepUnlocked = useToolUnlocked('tool-step')
  const speedUnlocked = (mult: number) => {
    const f = speedFeature(mult)
    return f == null || sandbox || owned.includes(f)
  }

  const running = status === 'running'

  return (
    <div className="flex flex-wrap items-center gap-2">
      {running ? (
        <Button size="sm" onClick={pause} variant="secondary">
          <Pause className="size-4" /> 一時停止
        </Button>
      ) : (
        <Button size="sm" onClick={run}>
          <Play className="size-4" /> {status === 'paused' ? '再開' : '実行'}
        </Button>
      )}
      {/* Frame-step: advance one fixed step while stopped (idle/paused/done). */}
      {stepUnlocked ? (
        <Button
          size="sm"
          onClick={stepOnce}
          variant="outline"
          disabled={running || predicting}
          title="1ステップ（1/60秒）だけ進める"
        >
          <StepForward className="size-4" /> コマ送り
        </Button>
      ) : (
        <Button
          size="sm"
          onClick={() => buyTool('tool-step')}
          variant="outline"
          className="border-dashed text-muted-foreground/70 hover:text-amber-600"
          title="クリックで購入できます"
        >
          <Lock className="size-3.5" /> コマ送り
        </Button>
      )}
      <Button size="sm" onClick={reset} variant="outline">
        <RotateCcw className="size-4" /> リセット
      </Button>

      {/* Playback speed (display only — every step is still 1/60 s). 1× is free;
          the other rates are shop tools (locked ones route to the shop). */}
      <div className="flex items-center overflow-hidden rounded-md border" title="再生速度">
        {SPEEDS.map((s) => {
          const unlocked = speedUnlocked(s)
          const feat = speedFeature(s)
          return (
            <button
              key={s}
              type="button"
              onClick={() => (unlocked ? setPlaybackSpeed(s) : feat && buyTool(feat))}
              title={unlocked ? `再生速度 ${s}×` : `${s}× をクリックで購入`}
              className={[
                'flex items-center gap-0.5 px-2 py-1 text-xs transition',
                !unlocked
                  ? 'bg-card text-muted-foreground/60 hover:text-amber-600'
                  : playbackSpeed === s
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-card text-muted-foreground hover:bg-muted',
              ].join(' ')}
            >
              {!unlocked && <Lock className="size-3" />}
              {s}×
            </button>
          )
        })}
      </div>

      <Button
        size="sm"
        onClick={() => togglePredict(!predicting)}
        variant={predicting ? 'default' : 'outline'}
        title="実行前に軌道を予想して描く"
      >
        <PencilLine className="size-4" /> 予想
      </Button>

      <Button
        size="sm"
        onClick={() => setCalculatorOpen(!calculatorOpen)}
        variant={calculatorOpen ? 'default' : 'outline'}
        title="電卓を開く（数式を計算してパラメータにコピー）"
      >
        <Calculator className="size-4" /> 電卓
      </Button>
    </div>
  )
}
