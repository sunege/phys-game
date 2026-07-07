import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { pe, type ProgressionConfig, type Upgrade } from './peClient'
import { LEVER_KEYS, LEVER_LABELS } from './labels'
import { NumberField, Select, TextField, Checkbox, Row } from './fields'

/**
 * GUI editor for `src/state/progression-config.json` (the ability-cap store and
 * initial caps/bounds/editables). Reads via `pe config get`, writes via
 * `pe config set` (which validates the whole document before saving). `progress.ts`
 * imports this JSON, so a save updates the running game on reload.
 */
export function StoreEditor({ onBack }: { onBack: () => void }) {
  const [cfg, setCfg] = useState<ProgressionConfig | null>(null)
  const [status, setStatus] = useState<{ kind: 'idle' | 'saving' | 'ok' | 'error'; errors?: string[] }>({
    kind: 'idle',
  })

  useEffect(() => {
    pe.getConfig()
      .then(setCfg)
      .catch(() => setStatus({ kind: 'error', errors: ['設定の読込に失敗しました（dev サーバ / pe を確認）'] }))
  }, [])

  if (!cfg) {
    return (
      <div className="flex h-screen flex-col">
        <Header onBack={onBack} />
        <div className="p-6 text-sm text-muted-foreground">
          {status.kind === 'error' ? status.errors?.join(' / ') : '読込中…'}
        </div>
      </div>
    )
  }

  const capKeys = Object.keys(cfg.initialCaps)
  const boundKeys = Object.keys(cfg.fixedBounds)
  const patch = (next: Partial<ProgressionConfig>) => setCfg({ ...cfg, ...next })

  const setUpgrade = (i: number, u: Upgrade) =>
    patch({ upgrades: cfg.upgrades.map((x, j) => (j === i ? u : x)) })
  const removeUpgrade = (i: number) => patch({ upgrades: cfg.upgrades.filter((_, j) => j !== i) })
  const addUpgrade = () =>
    patch({
      upgrades: [
        ...cfg.upgrades,
        { id: `new-${cfg.upgrades.length + 1}`, label: '新規', cost: 10, cap: capKeys[0], value: 0 },
      ],
    })

  const save = async () => {
    setStatus({ kind: 'saving' })
    const res = await pe.setConfig(cfg)
    setStatus(res.ok ? { kind: 'ok' } : { kind: 'error', errors: res.errors ?? [res.hint ?? '保存に失敗'] })
  }

  const capOptions = capKeys.map((k) => ({ value: k, label: k }))
  const reqOptions = (selfId: string) => [
    { value: '—', label: 'なし' },
    ...cfg.upgrades.filter((u) => u.id !== selfId).map((u) => ({ value: u.id, label: u.id })),
  ]

  return (
    <div className="flex h-screen flex-col">
      <Header onBack={onBack} />
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
        {/* --- 上限ストア (UPGRADES) --- */}
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">能力上限ストア（UPGRADES）</h3>
          {cfg.upgrades.map((u, i) => (
            <div key={i} className="flex flex-col gap-1.5 rounded-lg border bg-card p-3">
              <div className="flex items-center gap-2">
                <TextField value={u.id} onChange={(id) => setUpgrade(i, { ...u, id })} placeholder="id" />
                <TextField value={u.label} onChange={(label) => setUpgrade(i, { ...u, label })} placeholder="ラベル" />
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto text-destructive"
                  onClick={() => removeUpgrade(i)}
                  title="この行を削除"
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
              <TextField
                value={u.description ?? ''}
                onChange={(description) => setUpgrade(i, { ...u, description })}
                placeholder="説明"
                className="w-full"
              />
              <Row label="cost（コイン）">
                <NumberField value={u.cost} step={1} min={0} onChange={(cost) => setUpgrade(i, { ...u, cost })} />
              </Row>
              {u.feature ? (
                // Feature unlock: grants an observation/experience tool, no cap.
                <Row label="feature（解放ツールID）">
                  <TextField
                    value={u.feature}
                    onChange={(feature) => setUpgrade(i, { ...u, feature })}
                    placeholder="tool-…"
                  />
                </Row>
              ) : (
                <>
                  <Row label="cap（対象上限）">
                    <Select value={u.cap ?? ''} options={capOptions} onChange={(cap) => setUpgrade(i, { ...u, cap })} />
                  </Row>
                  <Row label="value（引き上げ後の値）">
                    <NumberField
                      value={u.value ?? 0}
                      step={0.5}
                      onChange={(value) => setUpgrade(i, { ...u, value })}
                    />
                  </Row>
                </>
              )}
              <Row label="requires（前提）">
                <Select
                  value={u.requires ?? '—'}
                  options={reqOptions(u.id)}
                  onChange={(r) => setUpgrade(i, { ...u, requires: r === '—' ? undefined : r })}
                />
              </Row>
            </div>
          ))}
          <Button size="sm" variant="outline" className="self-start" onClick={addUpgrade}>
            ＋ 行を追加
          </Button>
        </section>

        {/* --- クリア既定コイン --- */}
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">クリア既定コイン（defaultClearCoins）</h3>
          <div className="rounded-lg border bg-card p-3">
            <Row label="既定コイン枚数">
              <NumberField
                value={cfg.defaultClearCoins ?? 5}
                step={1}
                min={0}
                onChange={(v) => patch({ defaultClearCoins: Math.max(0, Math.round(v)) })}
              />
            </Row>
            <p className="mt-1 text-xs text-muted-foreground">
              ステージ初回クリアでもらえるコイン。各ステージのクリア報酬で個別に上書きできます（未指定のステージはこの値）。
            </p>
          </div>
        </section>

        {/* --- 初期 caps --- */}
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">初期 caps（プレイヤーの初期上限）</h3>
          <div className="rounded-lg border bg-card p-3">
            {capKeys.map((k) => (
              <Row key={k} label={k}>
                <NumberField
                  value={cfg.initialCaps[k]}
                  step={k.includes('Max') ? 1 : 0.1}
                  onChange={(v) => patch({ initialCaps: { ...cfg.initialCaps, [k]: v } })}
                />
              </Row>
            ))}
          </div>
        </section>

        {/* --- 固定境界 --- */}
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">固定境界（下限/絶対上限）</h3>
          <div className="rounded-lg border bg-card p-3">
            {boundKeys.map((k) => (
              <Row key={k} label={k}>
                <NumberField
                  value={cfg.fixedBounds[k]}
                  step={0.1}
                  onChange={(v) => patch({ fixedBounds: { ...cfg.fixedBounds, [k]: v } })}
                />
              </Row>
            ))}
          </div>
        </section>

        {/* --- 初期 editables --- */}
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">初期 editables（最初から編集できるレバー）</h3>
          <div className="flex flex-wrap gap-x-4 gap-y-2 rounded-lg border bg-card p-3">
            {LEVER_KEYS.map((k) => (
              <Checkbox
                key={k}
                checked={cfg.initialEditables.includes(k)}
                label={LEVER_LABELS[k]}
                onChange={(on) =>
                  patch({
                    initialEditables: on
                      ? [...cfg.initialEditables, k]
                      : cfg.initialEditables.filter((x) => x !== k),
                  })
                }
              />
            ))}
          </div>
        </section>
      </div>

      <footer className="flex items-center gap-3 border-t bg-background px-6 py-3">
        <Button onClick={save} disabled={status.kind === 'saving'}>
          {status.kind === 'saving' ? '保存中…' : '保存'}
        </Button>
        {status.kind === 'ok' && (
          <span className="text-xs text-emerald-600">
            ✓ progression-config.json を保存（`npm test` で検証推奨）
          </span>
        )}
        {status.kind === 'error' && (
          <span className="text-xs text-destructive">✗ {status.errors?.join(' / ')}</span>
        )}
      </footer>
    </div>
  )
}

function Header({ onBack }: { onBack: () => void }) {
  return (
    <header className="flex items-center gap-2 border-b bg-background px-4 py-3">
      <Button size="sm" variant="outline" onClick={onBack}>
        ← 一覧へ
      </Button>
      <span className="text-sm font-semibold">能力上限ストア編集</span>
      <span className="text-xs text-muted-foreground">progression-config.json</span>
    </header>
  )
}
