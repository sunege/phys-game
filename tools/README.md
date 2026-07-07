# `pe` — ステージ/進行オーケストレーションツール

ジオメトリ作成は GUI エディタ (`npm run editor`) を温存しつつ、それ以外を集約する Python CLI:

- **取り込み/登録** — GUI エクスポート JSON や共有リンクのトークンを検証して `src/stages/data/` へ配置
- **検証/可解性** — 構造検証とソルバ(実エンジン)を TS bridge 経由で実行
- **進行メタ編集** — `requires` / `reward` / 観測Lv / `lockedEditable` / `requiredEditables` / コインを GUI 無しで更新
- **ダッシュボード** — 解放ツリー・コイン経済・能力上限ストア・進行インバリアントを rich で一覧
- **能力上限ストア調整** — `progression-config.json` の upgrades / 初期 caps / 固定境界を編集

**GUI からも使える**: `npm run editor` のエディタにこれらが統合されている（下記「GUI（エディタ統合）」）。
ブラウザ ↔ `pe` の橋渡しは Vite dev プラグイン (`scripts/vite-plugin-pe.ts`) が `/__pe__/*` で行う。

## 仕組み (どこが真実の源か)

物理エンジン・`validateStageData`・`sweepSolvability` は決定論的な TypeScript で**単一の真実の源**。
`pe` はそれらを再実装せず、`scripts/stage-cli.ts`(headless bridge, vite-node 実行)を subprocess で
呼ぶ。解放ツリー/コイン/メタ編集は素の JSON 操作なので Python が直接 read/write する(node 起動不要)。

```
GUI editor ──export/共有token──► pe import ──► [TS bridge] validate ──► src/stages/data/stageN.json
pe edit ─(進行メタ)──┐
pe dashboard/shop/caps├─► JSON を直接 read/write
                     │     ・src/stages/data/*.json
                     │     ・src/state/progression-config.json  ← 上限ストア/初期値 (progress.ts が import)
pe check ──► npm の vitest (進行チェーン/ステージ解/エクストラ目標 = 権威ある検証)
```

## セットアップ

```bash
npm install                              # vite-node を含む (bridge 実行に必要)
python3 -m venv tools/.venv
tools/.venv/bin/pip install -r tools/requirements.txt   # rich
```

`tools/pe` ランチャーは `tools/.venv` があれば自動でそちらの python に切り替えて実行する
(システム python から呼んでもダッシュボードの rich 描画が効く)。rich 不在時はプレーンテキストに
フォールバックする。

## 使い方

```bash
python3 tools/pe list                    # 登録ステージ一覧
python3 tools/pe dashboard               # 解放ツリー/コイン/上限ストア/インバリアント

# 取り込み (GUI エクスポート or 共有トークン)
python3 tools/pe import ~/Downloads/stage22.json --solve     # 自動採番して登録 + 可解性確認
python3 tools/pe import --token <base64url> --id 22          # 共有リンクのトークンから

python3 tools/pe validate 13             # 構造検証 (id か JSON ファイル)
python3 tools/pe solve 14                # 可解性スイープ (heuristic)

# 進行メタ編集 (保存前に必ず検証。失敗時は書かない)
python3 tools/pe edit 8 --requires 7 --reward-obs 4 --required initialVelocity
python3 tools/pe edit 1 --add-editable gravity --coins gentle=6
python3 tools/pe edit 9 --lock gravity friction          # lockedEditable を置換
python3 tools/pe edit 9 --requires none                  # 前提を解除

# 能力上限ストア / 初期値 (progression-config.json)
python3 tools/pe shop list
python3 tools/pe shop set gravity-3g cost=8
python3 tools/pe shop add id=mass-8 label="質量 8" cost=15 cap=massMax value=8
python3 tools/pe shop remove velocity-16
python3 tools/pe caps set velocityMax=12 gravityMax=3
python3 tools/pe bounds set chargeAbsMax=6 ropeLenMax=10

python3 tools/pe check                    # 権威ある検証 (vitest)。--solve で全ステージ可解性も
```

GUI ブリッジが使う機械可読サブコマンド（通常は直接叩かない）:

```bash
echo '<StageData JSON>' | tools/pe save - --json     # 検証して data/ に保存 (doc.id か自動採番)
tools/pe solve - --json < stage.json                 # 可解性スイープを JSON で
tools/pe edit 8 --obs 3 --json                       # 進行メタ編集を JSON で
tools/pe dashboard --html                            # rich ダッシュボードを HTML で (iframe 用)
tools/pe config get                                  # progression-config.json を JSON で
echo '<config JSON>' | tools/pe config set - --json  # 設定全体を検証して保存
tools/pe health                                      # rich / vite-node の有無を JSON で
```

## GUI（エディタ統合）

`npm run editor` を起動すると **ゲーム風のステージ一覧グリッド**が出る:

- **ステージのカードをクリック** → そのステージの編集モード（ジオメトリ/メタ編集は従来どおり）。
- **「＋ 新規ステージ」** → 空ステージ（id は自動で次番号）。
- 編集中の **「更新」ボタン** → バックグラウンドで `pe save` が走り `src/stages/data/` に保存。
  保存に成功すると Vite の HMR でゲーム/一覧が即更新される（手作業の JSON 配置は不要）。
- **「ダッシュボード」** → `pe dashboard --html` を iframe 表示（解放ツリー/コイン/上限ストア/インバリアント）。
- **「ストア編集」** → `progression-config.json` をフォームで編集し `pe config set` で保存。

仕組み: ブラウザの `fetch('/__pe__/…')` → Vite dev プラグイン (`scripts/vite-plugin-pe.ts`) が
`python3 tools/pe …` を spawn → 結果を返す。**dev 専用**（本番ビルドには含まれない）。
`tools/.venv` 未セットアップ時はグリッド上部に案内バナーが出る（保存/ダッシュボードは無効）。

## 新ステージを作る流れ

**GUI 推奨**: `npm run editor` → 「＋ 新規ステージ」→ ジオメトリ/メタを編集 → 「更新」で保存（下記 1–2 を置換）。
CLI で進める場合:

1. `npm run editor` でジオメトリを配置し、JSON をエクスポート(または「共有リンク」をコピー)。
2. `python3 tools/pe import <file|--token …> --solve` で検証・可解性確認しつつ `src/stages/data/` へ登録。
3. `python3 tools/pe edit <id> …` で進行メタ(requires/reward/観測Lv/ロック/必須レバー/コイン)を調整。
4. `python3 tools/pe dashboard` で解放チェーン・コイン経済・インバリアントを確認。
5. **手でクリア確認** したら、その解が使うレバーを `--required` に宣言。
6. `python3 tools/pe check` で vitest(進行チェーン)を緑にする。
   ※ 個別ステージの解テスト(`stages.test.ts` / `extra-goals.test.ts`)の追記は従来どおり手動。

## 注意

- ステージ JSON / config の保存は、既存 `data/*.json` の compact スタイルを再現する printer を使う
  (`pe edit` の差分を最小化)。手書きの不揃いな整形だった一部ファイルは初回編集時に正規化される。
- `pe check` が権威。ダッシュボードのインバリアント表示は素早い目視用の軽量ミラー。
- `tools/.venv` は環境固有。リポジトリ管理から外したい場合は ignore してよい。
