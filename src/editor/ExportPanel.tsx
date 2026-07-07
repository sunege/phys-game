import { useState } from 'react'
import { stageShareUrl, validateStageData, type StageData } from '@/stages'
import { Button } from '@/components/ui/button'
import { Section } from './fields'
import { toJson } from './doc'

export function ExportPanel({
  doc,
  onImport,
}: {
  doc: StageData
  onImport: (data: StageData) => void
}) {
  const json = toJson(doc)
  const [importText, setImportText] = useState('')
  const [importError, setImportError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [linkCopied, setLinkCopied] = useState(false)

  // Live validity of the current document (what export would write).
  let valid: { ok: true } | { ok: false; message: string }
  try {
    validateStageData(JSON.parse(json))
    valid = { ok: true }
  } catch (err) {
    valid = { ok: false, message: (err as Error).message }
  }

  const download = () => {
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `stage${doc.id}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const copy = async () => {
    await navigator.clipboard.writeText(json)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  // Share link points at the game (index.html); the editor lives at editor.html
  // in the same directory, so strip the trailing file name to get the game base.
  const copyShareLink = async () => {
    const base = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}`
    await navigator.clipboard.writeText(stageShareUrl(doc, base))
    setLinkCopied(true)
    setTimeout(() => setLinkCopied(false), 1200)
  }

  const doImport = () => {
    try {
      const data = validateStageData(JSON.parse(importText))
      onImport(data)
      setImportError(null)
      setImportText('')
    } catch (err) {
      setImportError((err as Error).message)
    }
  }

  return (
    <Section title="入出力 (JSON)">
      <div
        className={`rounded border px-2 py-1 text-xs ${
          valid.ok ? 'border-green-500 text-green-700' : 'border-red-500 text-red-600'
        }`}
      >
        {valid.ok ? '✓ 出力できます (src/stages/data/ に置くと自動登録)' : `✗ ${valid.message}`}
      </div>

      <pre className="max-h-48 overflow-auto rounded border bg-muted p-2 text-[11px] leading-tight">
        {json}
      </pre>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={copy}>
          {copied ? 'コピーしました' : 'コピー'}
        </Button>
        <Button size="sm" variant="outline" disabled={!valid.ok} onClick={download}>
          ダウンロード
        </Button>
        <Button size="sm" variant="outline" disabled={!valid.ok} onClick={copyShareLink}>
          {linkCopied ? 'リンクをコピーしました' : '共有リンク'}
        </Button>
      </div>

      <div className="mt-2 flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">JSON を貼り付けて読み込み</span>
        <textarea
          value={importText}
          rows={3}
          placeholder='{ "id": 1, ... }'
          onChange={(e) => setImportText(e.target.value)}
          className="w-full rounded border bg-background px-2 py-1 font-mono text-[11px]"
        />
        {importError && <span className="text-xs text-red-600">{importError}</span>}
        <Button size="sm" variant="secondary" disabled={!importText.trim()} onClick={doImport}>
          読み込み (現在の編集を置換)
        </Button>
      </div>
    </Section>
  )
}
