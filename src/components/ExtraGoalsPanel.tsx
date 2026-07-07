import { CheckCircle2, Circle, Coins, Star } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useGame } from '@/state/store'
import { useProgress } from '@/state/progress'

/**
 * Optional bonus objectives for the current stage (progression Phase C). Each is
 * evaluated against finished runs in the store; completing one (once) awards
 * coins. Renders nothing for stages without extra goals.
 */
export function ExtraGoalsPanel() {
  const stage = useGame((s) => s.stage)
  const flash = useGame((s) => s.extraGoalFlash)
  const done = useProgress((s) => s.extraGoalsDone)
  const goals = stage.extraGoals ?? []
  if (goals.length === 0) return null

  // Ids just completed this run get a one-shot highlight (shares its lifetime
  // with the toast — both read extraGoalFlash, which auto-clears, #3).
  const flashed = new Set(flash?.goals.map((g) => g.id))

  return (
    <Card className="max-h-[42%] shrink-0 overflow-y-auto">
      <CardHeader className="px-3 pb-1.5 pt-2.5">
        <CardTitle className="flex items-center gap-1.5 text-xs">
          <Star className="size-3.5 text-amber-500" /> エクストラ目標
          <span className="font-normal tabular-nums text-muted-foreground">
            {goals.filter((g) => done.includes(`${stage.id}:${g.id}`)).length}/{goals.length}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 px-3 pb-2.5">
        {goals.map((g) => {
          const isDone = done.includes(`${stage.id}:${g.id}`)
          const isFlashed = flashed.has(g.id)
          return (
            <div
              key={g.id}
              className={`flex items-start gap-2 rounded-md ${isFlashed ? 'goal-flash' : ''}`}
            >
              {isDone ? (
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-green-600" />
              ) : (
                <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  <span className={isDone ? 'text-green-700' : ''}>{g.label}</span>
                  <span className="flex items-center gap-0.5 text-xs font-normal text-amber-600">
                    <Coins className="size-3" /> {g.coins}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">{g.hint}</p>
              </div>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
