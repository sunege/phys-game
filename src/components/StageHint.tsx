import { useGame } from '@/state/store'

/**
 * The learning-goal hint (💡) that used to sit under the canvas. It now lives in
 * the toolbar so the canvas gets that vertical space back. Truncates to share the
 * header row; the full text is in the title tooltip. While predicting it switches
 * to the predict-mode instruction.
 */
export function StageHint({ className }: { className?: string }) {
  const learningGoal = useGame((s) => s.stage.learningGoal)
  const predicting = useGame((s) => s.predicting)
  const text = predicting ? '✏️ キャンバスに予想軌道を描いてから実行' : `💡 ${learningGoal}`
  return (
    <p
      title={text}
      className={`min-w-0 truncate rounded-md border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground ${className ?? ''}`}
    >
      {text}
    </p>
  )
}
