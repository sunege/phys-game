/**
 * Dev-only Vite plugin that bridges the browser editor to the local `tools/pe`
 * Python CLI. It registers `/__pe__/*` endpoints on the dev server and, for each,
 * spawns `python3 tools/pe …` (the launcher re-execs into tools/.venv for rich).
 *
 * Physics/validation stay the single source of truth in TS — `pe` shells out to
 * the `scripts/stage-cli.ts` bridge for those. This plugin is pure orchestration
 * glue: parse request → argv/stdin → spawn pe → relay stdout. It only hooks
 * `configureServer`, so it is a no-op in production builds.
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'

const REPO = fileURLToPath(new URL('..', import.meta.url))
const PE = join(REPO, 'tools', 'pe')

interface PeResult {
  code: number
  stdout: string
  stderr: string
}

function runPe(args: string[], stdin?: string): Promise<PeResult> {
  return new Promise((resolve) => {
    const child = spawn('python3', [PE, ...args], { cwd: REPO })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('error', (e) => resolve({ code: -1, stdout: '', stderr: String(e) }))
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }))
    if (stdin !== undefined) {
      child.stdin.write(stdin)
      child.stdin.end()
    }
  })
}

/** pe --json は 1 行 JSON を出すが、念のため最後にパースできた行を採る。 */
function lastJsonLine(text: string): unknown | null {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i])
    } catch {
      /* keep scanning */
    }
  }
  return null
}

function peHint(r: PeResult): string | undefined {
  if (r.code === -1) return 'python3 が見つかりません。Python と tools/.venv をセットアップしてください。'
  if (/vite-node/.test(r.stderr)) return 'vite-node 不在。リポジトリで `npm install` を実行してください。'
  return undefined
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => resolve(body))
    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, obj: unknown, status = 200): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(obj))
}

/** pe を JSON モードで実行し、結果をそのまま relay する。 */
async function relayJson(res: ServerResponse, args: string[], stdin?: string): Promise<void> {
  const r = await runPe(args, stdin)
  const parsed = lastJsonLine(r.stdout)
  if (parsed) {
    sendJson(res, parsed, 200)
    return
  }
  sendJson(res, { ok: false, errors: [r.stderr.trim() || `pe 実行失敗 (exit ${r.code})`], hint: peHint(r) }, 500)
}

export function pePlugin(): Plugin {
  return {
    name: 'pe-bridge',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__pe__', async (req, res) => {
        // connect strips the mount prefix, so req.url is e.g. '/save'.
        const path = (req.url || '/').split('?')[0]
        const method = req.method || 'GET'
        try {
          if (method === 'GET' && path === '/health') {
            const r = await runPe(['health'])
            const parsed = lastJsonLine(r.stdout) as Record<string, unknown> | null
            sendJson(res, parsed ?? { ok: false, hint: peHint(r) })
            return
          }
          if (method === 'GET' && path === '/config') {
            await relayJson(res, ['config', 'get'])
            return
          }
          if (method === 'GET' && path === '/dashboard.html') {
            const r = await runPe(['dashboard', '--html'])
            if (r.code === 0 && r.stdout.trim()) {
              res.setHeader('Content-Type', 'text/html; charset=utf-8')
              res.end(r.stdout)
            } else {
              res.statusCode = 500
              res.setHeader('Content-Type', 'text/html; charset=utf-8')
              res.end(`<pre style="color:#f87171;padding:16px">ダッシュボード生成に失敗:\n${r.stderr || peHint(r) || ''}</pre>`)
            }
            return
          }
          if (method === 'POST' && path === '/save') {
            const { data } = JSON.parse(await readBody(req))
            await relayJson(res, ['save', '-', '--json'], JSON.stringify(data))
            return
          }
          if (method === 'POST' && path === '/delete') {
            const { id } = JSON.parse(await readBody(req))
            await relayJson(res, ['delete', String(id), '--json'])
            return
          }
          if (method === 'POST' && path === '/solve') {
            const { data } = JSON.parse(await readBody(req))
            await relayJson(res, ['solve', '-', '--json'], JSON.stringify(data))
            return
          }
          if (method === 'POST' && path === '/config') {
            const { config } = JSON.parse(await readBody(req))
            await relayJson(res, ['config', 'set', '-', '--json'], JSON.stringify(config))
            return
          }
          if (method === 'POST' && path === '/meta') {
            const b = JSON.parse(await readBody(req))
            const args = ['edit', String(b.id)]
            if (b.requires !== undefined) args.push('--requires', String(b.requires))
            if (b.rewardObs !== undefined) args.push('--reward-obs', String(b.rewardObs))
            if (b.obs !== undefined) args.push('--obs', String(b.obs))
            if (Array.isArray(b.addEditable)) args.push('--add-editable', ...b.addEditable)
            if (Array.isArray(b.lock)) args.push('--lock', ...b.lock)
            if (Array.isArray(b.required)) args.push('--required', ...b.required)
            if (b.coins && typeof b.coins === 'object') {
              args.push('--coins', ...Object.entries(b.coins).map(([k, v]) => `${k}=${v}`))
            }
            args.push('--json')
            await relayJson(res, args)
            return
          }
          sendJson(res, { ok: false, errors: [`未知の pe エンドポイント: ${method} ${path}`] }, 404)
        } catch (err) {
          sendJson(res, { ok: false, errors: [(err as Error).message] }, 400)
        }
      })
    },
  }
}
