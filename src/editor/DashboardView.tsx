import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { pe } from './peClient'

/**
 * Progression dashboard: embeds the rich-rendered HTML from `pe dashboard --html`
 * in an iframe. Bumping `nonce` reloads the iframe (re-fetches the latest data).
 */
export function DashboardView({ onBack }: { onBack: () => void }) {
  const [nonce, setNonce] = useState(0)
  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center gap-2 border-b bg-background px-4 py-3">
        <Button size="sm" variant="outline" onClick={onBack}>
          ← 一覧へ
        </Button>
        <span className="text-sm font-semibold">進行ダッシュボード</span>
        <span className="text-xs text-muted-foreground">解放ツリー / コイン経済 / 上限ストア / インバリアント</span>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => setNonce((n) => n + 1)}>
          再取得
        </Button>
      </header>
      <iframe
        key={nonce}
        title="progression-dashboard"
        src={`${pe.dashboardUrl()}?t=${nonce}`}
        className="min-h-0 flex-1 border-0 bg-white"
      />
    </div>
  )
}
