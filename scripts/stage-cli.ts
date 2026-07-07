/**
 * Headless stage CLI — the bridge between the Python `pe` tooling and the
 * project's authoritative TypeScript logic. The physics engine, structural
 * validator, and solvability sweep are deterministic, dependency-free TS and are
 * the single source of truth; the Python side orchestrates but never reimplements
 * them, calling this script via `npm run stage-cli -- <cmd>` instead.
 *
 * Run with vite-node so the `@/` alias and `import.meta.glob` (stage registry)
 * resolve exactly as they do in the app:
 *
 *   npm run stage-cli -- validate <file|->
 *   npm run stage-cli -- solve    <file|->
 *
 * Input is a stage JSON read from a file path or, when the path is omitted or
 * "-", from stdin. Output is a single JSON object on stdout (errors included), so
 * the caller can always JSON.parse the result. Exit code is 0 on success, 1 on a
 * validation/usage error.
 */
import { readFileSync } from 'node:fs'
import { validateStageData, type StageData } from '@/stages'
import { sweepSolvability } from '@/editor/solver'

function readInput(src: string | undefined): string {
  if (!src || src === '-') return readFileSync(0, 'utf8') // fd 0 = stdin
  return readFileSync(src, 'utf8')
}

function emit(obj: unknown): void {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

function fail(msg: string): never {
  emit({ ok: false, errors: [msg] })
  process.exit(1)
}

const [cmd, src] = process.argv.slice(2)

let raw: unknown
try {
  raw = JSON.parse(readInput(src))
} catch (e) {
  fail(`JSON read/parse error: ${(e as Error).message}`)
}

switch (cmd) {
  case 'validate': {
    try {
      const data = validateStageData(raw)
      emit({ ok: true, id: data.id, title: data.title })
    } catch (e) {
      fail((e as Error).message)
    }
    break
  }
  case 'solve': {
    let data: StageData
    try {
      data = validateStageData(raw)
    } catch (e) {
      fail((e as Error).message)
    }
    // sweepSolvability runs the real engine over a coarse grid of the stage's
    // editable levers — a found ✓ is a real clearing run, a ✗ means none in this
    // sampling (heuristic, not a proof). See solver.ts.
    const report = sweepSolvability(data!)
    emit({ ok: true, id: data!.id, report })
    break
  }
  default:
    fail(`unknown command: ${cmd ?? '(none)'} — expected "validate" or "solve"`)
}
