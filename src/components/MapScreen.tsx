import { useEffect, useState } from 'react'
import { Coins, Eye, FlaskConical, Play, RotateCcw, Star, Store } from 'lucide-react'
import { KebabMenu, MenuItem } from '@/components/ui/kebab-menu'
import { Pill } from '@/components/ui/pill'
import { ShopPanel } from '@/components/ShopPanel'
import { StageMap } from '@/components/StageMap'
import { StatusPanel } from '@/components/StatusPanel'
import { stageRewardChips } from '@/state/reward-notice'
import { STAGES, displayOrder, mainStageIds } from '@/stages'
import { useGame } from '@/state/store'
import { useProgress } from '@/state/progress'

/**
 * Stage-select map (progression Phase B). Stages are laid out in `displayOrder`
 * (explicit `order`, falling back to the `requires` chain — not numeric id) as a
 * responsive wrapping grid, so the list grows downward however many stages exist.
 *
 * The screen leads with "what to do next": a slim header band of pills, a thin
 * overall progress bar, then a つづきから hero card spotlighting the first
 * uncleared unlocked stage. The grid below renders each stage at one of three
 * visual weights (see StageCard) so cleared/locked stages recede. The shop and
 * the status overlay open from header pills; reset hides in the ⋯ menu.
 */
export function MapScreen() {
  const enterStage = useGame((s) => s.enterStage)
  const enterSandbox = useGame((s) => s.enterSandbox)
  const cleared = useProgress((s) => s.clearedStages)
  const goalsDone = useProgress((s) => s.extraGoalsDone)
  const bestTimes = useProgress((s) => s.bestTimes)
  const coins = useProgress((s) => s.coins)
  const level = useProgress((s) => s.observationLevel)
  const reset = useProgress((s) => s.reset)
  const unlockAllDebug = useProgress((s) => s.unlockAllDebug)
  const [showStatus, setShowStatus] = useState(false)
  const [showShop, setShowShop] = useState(false)
  const [debugFlash, setDebugFlash] = useState(false)

  // Simple debug unlock: type "debug" anywhere on the map to grant every stage
  // and ability (a non-toggling one-way unlock; the reset button undoes it). A
  // rolling 5-char buffer matches the sequence.
  useEffect(() => {
    let buf = ''
    const onKey = (e: KeyboardEvent) => {
      if (e.key.length !== 1) return // ignore modifier / control keys
      buf = (buf + e.key.toLowerCase()).slice(-5)
      if (buf === 'debug') {
        buf = ''
        unlockAllDebug()
        setDebugFlash(true)
        window.setTimeout(() => setDebugFlash(false), 2500)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [unlockAllDebug])

  const total = STAGES.length
  const clearedCount = cleared.filter((id) => STAGES.some((s) => s.id === id)).length
  // Stages that gate progression (a prerequisite for some other stage) are "main";
  // the rest are "sub" side stages (メイン chip on active cards, see StageCard).
  const mainIds = mainStageIds(STAGES)
  const isUnlocked = (requires?: number) => requires == null || cleared.includes(requires)
  const doneCount = (stageId: number) =>
    goalsDone.filter((k) => k.startsWith(`${stageId}:`)).length

  const ordered = displayOrder(STAGES)
  // The つづきから target: first stage (in display order) you can play but
  // haven't cleared. Undefined once everything is cleared → no hero.
  const nextIndex = ordered.findIndex((s) => isUnlocked(s.requires) && !cleared.includes(s.id))
  const next = nextIndex >= 0 ? ordered[nextIndex] : undefined
  const nextChips = next ? stageRewardChips(next) : []
  // Stage id → display number, shared by the hero, the map nodes and the
  // "Stage N をクリアで解放" hints so all three agree.
  const numbers = new Map(ordered.map((s, i) => [s.id, i + 1]))

  return (
    <div className="flex h-full flex-col gap-4 bg-muted/30 p-6">
      {debugFlash && (
        <div className="toast-in fixed left-1/2 top-4 z-50 -translate-x-1/2 rounded-lg border border-violet-400 bg-violet-600 px-4 py-2 text-sm font-medium text-white shadow-lg">
          🛠 デバッグモード：全ステージ・全能力を解放しました
        </div>
      )}

      {/* Slim header band: title + progress readout left, ability/economy pills right. */}
      <header className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-baseline gap-3">
            <h1 className="shrink-0 text-xl font-semibold">ステージマップ</h1>
            <span className="text-xs tabular-nums text-muted-foreground">
              クリア {clearedCount}/{total}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Pill
              onClick={() => setShowStatus(true)}
              title="観測できる量・編集できるパラメータの一覧を開く"
            >
              <Eye className="size-3.5 text-sky-500" /> 観測 Lv{level}/5
            </Pill>
            <Pill title="コイン（エクストラ目標とステージクリアで手に入ります）">
              <Coins className="size-3.5 text-amber-500" />
              <span className="tabular-nums text-foreground">{coins}</span>
            </Pill>
            <Pill onClick={() => setShowShop(true)} title="コインでレバー・ツール・上限を買う">
              <Store className="size-3.5" /> ショップ
            </Pill>
            <Pill onClick={() => enterSandbox()} title="自分で配置して実験できます">
              <FlaskConical className="size-3.5 text-violet-500" /> サンドボックス
            </Pill>
            <KebabMenu>
              <MenuItem
                danger
                icon={<RotateCcw className="size-4" />}
                onClick={() => {
                  if (window.confirm('進行データをすべてリセットします。よろしいですか？')) reset()
                }}
              >
                進行をリセット
              </MenuItem>
            </KebabMenu>
          </div>
        </div>
        {/* Thin overall progress bar under the header band. */}
        <div className="h-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-green-500 transition-all"
            style={{ width: `${total ? (clearedCount / total) * 100 : 0}%` }}
          />
        </div>
      </header>

      {/* つづきから hero: the single next thing to do, spotlighted (fixed above
          the pannable map so it's always in reach). */}
      {next && (
          <button
            type="button"
            onClick={() => enterStage(next.id)}
            className="mb-4 flex w-full items-center gap-5 rounded-xl border border-primary/50 bg-card p-4 text-left transition hover:bg-primary/5 hover:shadow-md"
          >
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-primary/80">
                {clearedCount === 0 ? 'ここからスタート' : 'つづきから'} — Stage {nextIndex + 1}
              </div>
              <div className="mt-0.5 truncate text-lg font-semibold">{next.theme}</div>
              <p className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">
                {next.learningGoal}
              </p>
              {(nextChips.length > 0 || (next.extraGoals?.length ?? 0) > 0) && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {nextChips.map((c, i) => (
                    <span
                      key={i}
                      className="flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700"
                    >
                      クリアで: {c.label}
                    </span>
                  ))}
                  {(next.extraGoals?.length ?? 0) > 0 && (
                    <span className="flex items-center gap-1 rounded-md bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                      <Star className="size-3 text-amber-500" /> {doneCount(next.id)}/
                      {next.extraGoals?.length}
                    </span>
                  )}
                </div>
              )}
            </div>
            <span className="flex shrink-0 items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground">
              <Play className="size-4" /> はじめる
            </span>
          </button>
        )}

      {/* The node map: stages connected along their requires edges (skill-tree
          style), pannable by scrolling both axes. Legend floats over the corner. */}
      <div className="relative min-h-0 flex-1">
        <div className="h-full overflow-auto rounded-xl border bg-card/40">
          <StageMap
            stages={ordered}
            numbers={numbers}
            mainIds={mainIds}
            cleared={cleared}
            nextId={next?.id}
            doneCount={doneCount}
            bestTimes={bestTimes}
            onSelect={enterStage}
          />
        </div>
        <div className="pointer-events-none absolute bottom-4 left-2 flex items-center gap-3 rounded-full border bg-card/90 px-3 py-1.5 text-[11px] text-muted-foreground shadow-sm">
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-indigo-400" />メイン
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-slate-300" />サブ
          </span>
          <span className="flex items-center gap-1">
            <svg width="18" height="6" aria-hidden="true">
              <line x1="0" y1="3" x2="18" y2="3" stroke="#22c55e" strokeWidth="2" />
            </svg>
            クリア済みの道
          </span>
        </div>
      </div>

      <ShopPanel open={showShop} onClose={() => setShowShop(false)} />
      {showStatus && <StatusPanel onClose={() => setShowStatus(false)} />}
    </div>
  )
}
