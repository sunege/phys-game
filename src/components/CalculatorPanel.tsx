import { useRef, useState } from 'react'
import { Calculator, Check, Copy, Eraser, X } from 'lucide-react'
import { evaluate } from '@/lib/calc'
import { useGame } from '@/state/store'
import { Button } from '@/components/ui/button'

/** Quick-insert chips. `insert` is dropped at the caret; functions open a paren
 *  so the player just types the argument next. */
const HELPERS: { label: string; insert: string }[] = [
  { label: '(', insert: '(' },
  { label: ')', insert: ')' },
  { label: '√', insert: 'sqrt(' },
  { label: 'x²', insert: '^2' },
  { label: '^', insert: '^' },
  { label: 'π', insert: 'pi' },
  { label: 'sin', insert: 'sin(' },
  { label: 'cos', insert: 'cos(' },
  { label: 'tan', insert: 'tan(' },
]

/** Display form: trim trailing zeros, cap to ~10 significant digits so a long
 *  float can't overflow the row. */
const fmtDisplay = (n: number) => Number(n.toPrecision(10)).toString()
/** Clipboard form: keep more precision so a pasted value stays accurate. */
const fmtCopy = (n: number) => Number(n.toPrecision(12)).toString()

/**
 * A floating calculator scratchpad (toggled from {@link Controls}). Type an
 * expression like `(3+sqrt(2))/3`, read the live result, and copy it to paste
 * into a parameter field — or type the expression straight into the field (the
 * parameter inputs share the same {@link evaluate}). Trig is in degrees.
 *
 * Rendered as a `fixed` overlay so it never disturbs the 3-column experiment grid.
 */
export function CalculatorPanel() {
  const setOpen = useGame((s) => s.setCalculatorOpen)
  const history = useGame((s) => s.calcHistory)
  const addHistory = useGame((s) => s.addCalcHistory)
  const clearHistory = useGame((s) => s.clearCalcHistory)

  const [expr, setExpr] = useState('')
  const [copied, setCopied] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const trimmed = expr.trim()
  const result = trimmed ? evaluate(expr) : null

  const insert = (text: string) => {
    const el = inputRef.current
    if (!el) {
      setExpr(expr + text)
      return
    }
    const start = el.selectionStart ?? expr.length
    const end = el.selectionEnd ?? expr.length
    setExpr(expr.slice(0, start) + text + expr.slice(end))
    // Restore the caret just past the inserted text on the next frame (after the
    // controlled value re-renders).
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + text.length
      el.setSelectionRange(pos, pos)
    })
  }

  const commitHistory = () => {
    if (result?.ok) addHistory({ expr: trimmed, value: result.value })
  }

  const copy = async () => {
    if (!result?.ok) return
    await navigator.clipboard.writeText(fmtCopy(result.value))
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-72 flex-col gap-2 rounded-lg border bg-card p-3 text-card-foreground shadow-xl">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Calculator className="size-4" /> 電卓
        </span>
        <button
          type="button"
          onClick={() => setOpen(false)}
          title="閉じる"
          className="rounded p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>

      <input
        ref={inputRef}
        type="text"
        autoFocus
        value={expr}
        onChange={(e) => setExpr(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commitHistory()
        }}
        placeholder="(3+sqrt(2))/3"
        spellCheck={false}
        className="w-full rounded border bg-background px-2 py-1.5 font-mono text-sm outline-none focus:border-ring"
      />

      {/* Live result (or error). The copy button mirrors the ExportPanel pattern:
          writeText + a 1.2s "コピーしました" confirmation. */}
      <div className="flex min-h-7 items-center justify-between gap-2">
        {result == null ? (
          <span className="text-xs text-muted-foreground">式を入力</span>
        ) : result.ok ? (
          <span className="truncate font-mono text-sm tabular-nums" title={fmtCopy(result.value)}>
            = {fmtDisplay(result.value)}
          </span>
        ) : (
          <span className="truncate text-xs text-rose-600" title={result.error}>
            {result.error}
          </span>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={!result?.ok}
          onClick={copy}
          className="shrink-0"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? 'コピー済' : 'コピー'}
        </Button>
      </div>

      {/* Quick-insert chips. */}
      <div className="flex flex-wrap gap-1">
        {HELPERS.map((h) => (
          <button
            key={h.label}
            type="button"
            onClick={() => insert(h.insert)}
            className="rounded border bg-background px-2 py-0.5 font-mono text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            {h.label}
          </button>
        ))}
      </div>

      {history.length > 0 && (
        <div className="flex flex-col gap-1 border-t pt-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">履歴</span>
            <button
              type="button"
              onClick={clearHistory}
              title="履歴を消す"
              className="flex items-center gap-1 text-xs text-muted-foreground transition hover:text-foreground"
            >
              <Eraser className="size-3" /> 消去
            </button>
          </div>
          <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto">
            {history.map((h, i) => (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => {
                    setExpr(h.expr)
                    inputRef.current?.focus()
                  }}
                  title="クリックで式を復元"
                  className="flex w-full items-baseline justify-between gap-2 rounded px-1 py-0.5 text-left font-mono text-xs transition hover:bg-muted"
                >
                  <span className="truncate text-muted-foreground">{h.expr}</span>
                  <span className="shrink-0 tabular-nums">{fmtDisplay(h.value)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
