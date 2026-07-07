# フェーズ8: 編集レバーのショップ購入化 ＋ 経済設計

2026-06-28 にユーザーと方針合意。**コインの動機づけが弱い**（現状コインの用途＝cap上限/再生速度/
サンドボックス配置オブジェクトはどれも本番プレイに触れない）という診断に対し、**編集レバーの獲得を
ステージ報酬の自動解禁からショップ購入へ移す**ピボット。教育性を壊さないための鍵は
**「クリアに必須のレバーはそのステージで無条件編集可（無償）」** ＝ メイン目標は購入状況に関係なく
常に解ける。購入レバーは**エクストラ目標・別解・グリッチ解き**のための持ち込み専用になる。

関連: 進行システムは memory `progression-system-plan`、サンドボックス進行連動は `sandbox-progression-plan`、
ショップ/cap機構は `state/progress.ts`＋`state/progression-config.json`、pe ツールは memory `pe-tooling`。

---

## 設計原則（着手前に読む）

0. **レバーは3カテゴリに分類して扱う（2026-06-28 確定）**。すべての編集レバーを同じ「解放」機構に乗せない：
   - **① always-applicable（経済圏＝購入対象）**: どのステージでも効くレバー＝重力以外の global/per-body
     （friction / drag / mass / charge / **restitution** / initialVelocity / electricField / magneticField）。
     "教えるステージ" の `requiredEditables` で無償体験 → クリア後にショップ購入して他ステージへ持ち込む。
     **per-body レバーは mass/charge と同型にアンカー必須**（後述 restitution の宿題はこれ）。
   - **② per-object（デフォルト編集可＝経済圏外）**: 対応オブジェクトが存在しないと意味を持たないレバー
     （**springK / ropeLength / fieldZone**）。バネが無ければバネ定数レバーは使い道が無い＝**解放ゲートにする意味が無い**。
     よって `initialEditables` に含めて**最初から編集可**とし、ゲートは「ステージに対象オブジェクトがあるか」＋
     `lockedEditable` のみ。**バネの伸び**は別レバーでなく `Spring.lockStretch`（作者がシーン毎に固定）で制御済み＝既にこの方針。
     cap上限（`springKMax`）の購入はカテゴリと独立に存続。
   - **③ 重力制御 / god-tool**: 重力の大きさレバーも①と同じ shop 商品（`lever-gravity`）。解禁ステージは
     「重力を required に持つステージ」から動的導出されるので、作者がその required ステージを終盤に置けば
     重力解禁も終盤になる（現状は S7 のみが required ＝ S7 クリアで解禁）。**重力0/OFF/反転と、流体/点電荷/
     電磁場/定力/引力源の本番注入**は god-tool（Phase 3・高額）。min G>0・`gravityEnabled` 固定の clamp は Phase 3。
   - initialPosition は初期所有（カテゴリ外＝購入対象でない）。
   - **購入解禁ステージは config に持たず `requiredEditables` から動的導出**（`teachingStagesFor`/`leverPurchasable`/
     `canonicalTeachingStage`）。ステージ構成を変えれば解禁位置も自動追従＝config 編集不要。
1. **必須レバーは無償**: `StageDef.requiredEditables`（34枚中24枚で宣言済み）に載るレバーは、
   そのステージでは所有有無に関わらず `editable`。可解性が購入から独立して保証される
   ＝ 進行チェーンは「ステージ開放」だけを担い「レバー獲得を時系列で運ぶ」責務から解放される。
2. **各レバーは"教えるステージ"で必ず一度は無償体験**: あるレバー L の教えるステージ＝`requiredEditables`
   に L を含む最も早いステージ。学習者は概念を無償で触ってから、再利用のために買う。
   → 教育ツールとして「概念を課金ゲートに隠す」問題を回避。
3. **購入解禁は"教えた後"にgate**: L を買えるのは、L の教えるステージをクリア後。
   「**学ぶ（無償）→ 買う → 過去/他ステージに持ち込んで壊す**」のループ。
4. **god-tool（シーン改変）は別トラック**: 流体/点電荷/電磁場/定力/引力源/重力0 を本番ステージに
   注入する破壊的能力。高額・終盤シンク。エンジン/描画は sandbox で完成済み、新規は
   「採点ランへの実行前注入UI・改変ランのbest-time除外」。**Phase 3 に分離**。
5. **経済は"設定"でなく"監視"**: 供給（コイン収入）はステージ数に自動連動して増えるので、
   絶対価格を手で詰めるのは徒労。pe ダッシュボードに収支レポートを常設し、不変条件として眺める。
   絶対価格を本当に詰めるのは god-tool（総供給依存の唯一のシンク）だけ＝最終段階。
6. **役割分担（2026-06-28 合意）**: **ステージ構成・学習内容・テーマ・解の設計は作者（ユーザ）に一任**。
   Claude はステージ JSON の中身/学習意図を勝手に変えない（整ったら作者がレビュー依頼）。Claude の担当は
   **(a) ゲーム方向性変更の実装**＋**(b) ステージ制作と経済圏把握を助けるツール群**。狙いは
   **「ステージを作っていけば経済指標と解放レバー整合が"自動"でチェックされる"」** こと：
   - **自動インバリアントテスト**（`progression-chain.test.ts` 拡張）＝ステージ編集で勝手に走り、整合崩れを赤で知らせる。
   - **pe ダッシュボードの収支レポート＋レバー解放マップ**＝視覚的に把握。
   どちらも「作者に curriculum を決めさせる材料」を出すだけで、curriculum 自体は決めない。

## 現状の把握

- `state/progress.ts`: `editables: EditableKey[]`（プレイヤー所有レバー集合・persist）。
  `resolveEditableStatus` が per-lever に `editable | locked | hidden` を返す（`locked`=未所有だが禁止でない
  ＝ パネルに「解放」ヒント付きで無効表示）。`buyUpgrade` は `cap | feature | object` の3種別を処理。
  `reward.addEditable` がクリアでレバーを自動付与（**今回これを廃止し購入へ移す**）。
- `state/progression-config.json`: `initialEditables:["initialPosition"]`、`upgrades[]`（cap/feature/object）。
- `stages/data/*.json`: レバー導入チェーン（reward.addEditable）と利用ステージ（requiredEditables）。
- 既存の `object-*` 商品（fluid/charge/field/attractor/...）は **sandbox 配置専用**。Phase 3 で本番注入と関係づける。

### レバー → 教えるステージ（requiredEditables 由来・gate のアンカー）

| レバー | カテゴリ | 教えるステージ(最早 required) | 現 reward.addEditable |
|---|---|---|---|
| initialVelocity | ①購入 | S2 速度 | S1 |
| friction | ①購入 | S4 滑走 | — |
| drag | ①購入 | S10 終端速度 | S9 |
| mass | ①購入 | S11 重さと終端速度 | S10 |
| charge | ①購入 | S16 クーロン力 | S15 |
| electricField | ①購入 | S17 一様電場 | S16 |
| magneticField | ①購入 | S18 一様磁場 | S17 |
| restitution | ①購入 | **アンカー未設定Δ** | S11 |
| springK | ②デフォルト | （不要・対象=バネ） | S12（廃止し常時編集可へ） |
| ropeLength | ②デフォルト | （不要・対象=ロープ） | S18（廃止し常時編集可へ） |
| fieldZone | ②デフォルト | （不要・対象=場ゾーン） | — |
| gravity | ③重力(①商品) | S7（required・終盤化は作者がrequiredを移動） | （基礎能力でもS1でもない） |
| initialPosition | 初期所有 | （初期所有・購入対象外） | — |

> **Δ restitution の宿題（mechanism は mass/charge と既に同型）**: `restitution` は per-ball レバーで
> EDITABLE_KEYS/resolveEditableStatus/GOAL_METRICS 等に配線済み＝**機構は mass/charge と完全に同じ**。
> 欠けているのは「どのステージの `requiredEditables` に載せるか（=無償で教えるか／購入解禁の起点にするか）」だけ。
> これは**学習設計＝作者の領分**。整合テスト（T8.5）が「①カテゴリでアンカー無し」を赤で知らせるので、
> 作者がそれを見てステージを1つ指定する。既存設計では S12「衝突」が反発デモなので S12 が自然な候補。
> （Claude は curriculum を勝手に決めないが、テストが「決めてください」と促す。）
>
> **gravity（重力制御）の方針確定（2026-06-28）**: 重力の制御は身近でないので、ある程度力学に触れた後＝
> **終盤寄りに解禁**（基礎能力でも S1 報酬でもない・解禁ステージは設計中）。さらに **重力0/OFF は
> ステージ破壊につながるためチート能力（god-tool）扱い**（Phase 3 T8.13）＝通常の重力レバーは 0/OFF を
> 許さない（min G > 0・`gravityEnabled` は固定）。god-tool 側でのみ重力を 0/反転にできる。

---

## Phase 1 — レバー購入化 ＋ 必須無償（小・低リスク・コア）

**完了の定義**: ① always-applicable レバーがショップ購入対象になり、必須レバーは各ステージで無償、
② per-object レバーはデフォルト編集可、どの購入状況でもメイン目標が必ず解ける。`reward.addEditable` は廃止。
解放レバー整合が自動テスト（T8.5）で守られる。

### T8.1 必須レバーのステージ内無償化
- **Scope**: `resolveEditableStatus`（progress.ts:382）で `requiredEditables` を `editable` に素通し。
  `sandbox` 時は従来通り（全所有レバー露出）。data 不変。
- **変更**: `state === 'editable'` 判定を `has(k) || requiredFree(k)` に。`requiredFree` は
  `!sandbox && stage.requiredEditables?.includes(k)`。
- **Accept**: 未所有でも `requiredEditables` のレバーが `editable`。それ以外の未所有レバーは `locked` のまま。
  vitest: 所有 `['initialPosition']` のみで S16 をロードし `charge` が editable。
- **依存**: なし。**粒度**: 数行＋テスト。

### T8.2 `editable` 種別のショップ商品スキーマ
- **Scope**: `Upgrade` に `editable?: EditableKey` と `unlockStage?: number` を追加。`buyUpgrade` で
  `editable` 種別は `editables` に push（cap/feature/object と同型）。`unlockStage` 未クリアの商品は
  購入不可＋ShopPanel非表示（cap が `CAP_LEVER` 未解放で隠れるのと同じガード）。
- **Accept**: `buyUpgrade` が lever 商品で `editables` を伸ばす。`unlockStage` 前は false を返す。
- **依存**: なし（T8.3 のデータが乗る器）。**粒度**: progress.ts のみ・小。

### T8.3 reward.addEditable 廃止 ＋ レバーをカテゴリ別に再配置（データ移行）
- **Scope**: 全 `stageN.json` から `reward.addEditable` を除去（observationLevel/coins は残す）。レバーを
  設計原則0の3カテゴリへ振り分けてデータ化：
  - **① always-applicable** → `progression-config.json` の `upgrades` に lever 商品を追加（`editable` +
    `unlockStage`=教えるステージ）。価格は仮置き（Phase 2 で確定）。
  - **② per-object（springK / ropeLength / fieldZone）** → `initialEditables` に追加して**最初から編集可**。
    ショップ lever 商品は作らない（経済圏外）。cap 商品（`springKMax`）は存続。
  - **③ gravity** → 商品化するが `unlockStage` は終盤・0/OFF不可（min G>0・gravityEnabled固定）は T8.2 の clamp で。
- **Accept**: 起動直後 `editables=['initialPosition','springK','ropeLength','fieldZone']`。①は教えるステージで無償・
  クリア後に購入可。②はオブジェクトがあれば常時編集可（`lockedEditable` で作者が個別封鎖可）。既存ステージの
  build 出力は bit 不変（reward から addEditable が消えるだけ）。
- **依存**: T8.1, T8.2。**粒度**: データ中心・中。

### T8.3b restitution アンカーの作者宣言（学習設計＝作者領分）
- **Scope**: restitution は①カテゴリだがアンカー未設定。**作者がどのステージで無償体験させるかを決め**、
  そのステージの `requiredEditables` に `restitution` を追加（既存設計では S12「衝突」が反発デモ＝自然な候補）。
  Claude はステージ内容を勝手に変えないので、これは作者タスク。T8.5 のテストが未アンカーを赤で促す。
- **Accept**: restitution が①の整合チェックを通る（教えるステージが1つ定まる）。
- **依存**: T8.5（促し）。**粒度**: 作者のデータ編集・極小。

### T8.4 `locked` 状態UIを購入導線化
- **Scope**: EditorPanel/StatusPanel の `locked` レバー表示を「解放（進行で習得）」→
  「ショップで購入（●N コイン）」＋ MapのShopへ誘導。`unlockStage` 未クリアなら「ステージX クリアで解禁」。
- **Accept**: 未所有・未必須レバーがパネルに価格付きで見える（"これ使えたらな" 導線）。所有/必須は通常編集。
- **依存**: T8.2, T8.3。**粒度**: UI・小〜中（既存 `locked` 表示の文言/リンク差し替え）。

### T8.5 解放レバー整合の自動インバリアントテスト（作者の自動チェック①）
- **Scope**: `progression-chain.test.ts` の「到達時点でレバー習得済み」不変条件を撤廃し、**レバー分類の整合を
  データ駆動で常時検証**するテストへ置換。ステージ/configを編集すると自動で走り、崩れを赤で知らせる。検証項目：
  1. 各ステージの `requiredEditables` は（所有 `['initialPosition']` のみでも）無償で `editable` になる（可解性）。
  2. **① always-applicable レバーは各ちょうど1つの "教えるステージ"（requiredEditables アンカー）を持つ**
     （0個＝restitution 状態を赤に／複数＝曖昧を警告）。
  3. ① レバーはいずれかの lever 商品で購入可能、かつ商品の `unlockStage` は **その商品が売るレバーを実際に
     requiredEditables に持つ実在ステージ**を指す。
  4. **② per-object レバーは `initialEditables` に含まれ、lever 商品を持たない**（経済圏外）。
  5. ③ gravity は基礎能力でない（initialEditables に無い）・通常レバーの値域に 0/OFF を含まない。
  6. `requiredEditables` ∩ `lockedEditable` = ∅（schema 既存検証の二重化）。
- **Accept**: 並べ替え/報酬付替で編集不要なまま緑。アンカー漏れ等は対象レバー名を明示して赤。
- **依存**: T8.1–T8.3。**粒度**: テスト・中。**作者が curriculum を決める材料を出す中核**。

---

## Phase 2 — 経済の可視化と価格付け（中・god-tool は仮値）

**完了の定義**: pe ダッシュボードで収支が一目で分かり、レバー価格がローカル供給基準で設定され、
報酬がルーブリック化され、god-tool は仮値で登録済み（最終調整は Phase 3）。

### T8.6 収支レポート＋レバー解放マップをダッシュボードに常設（作者の自動チェック②）✅実装(2026-06-28)
> `tools/petools/progression.py`＋`dashboard.py` を新モデルへ更新（`pe dashboard` / GUI iframe の `--html`）。
> 追加: **レバー解放マップ**（分類/教えるS/価格/警告＝解禁は `requiredEditables` から動的導出）・**経済サマリ**
> （供給=クリア195+エクストラ101=296 vs 需要=種別別・god-tool分離・余剰）・**累積コイン曲線**（解放順）・
> インバリアント9項目を新モデルへ（base∩購入排他/全レバー到達/per-objデフォルト非売/購入レバーにアンカー/必須無償）。
> **初回所見: 余剰 −49（需要345>供給296・仮レバー価格98込み）＝T8.7/T8.8 の価格調整材料**（or 適度な希少性として許容）。

- **Scope**: 「ステージ追加で勝手に増える供給 vs 手で決める需要」を観測可能にする。pe ダッシュボード
  （`scripts/vite-plugin-pe.ts` 配下のダッシュboardiframe / tools/pe）に2パネル追加：
  - **経済パネル**: 供給=初回クリア合計・エクストラ合計・**累積コイン曲線（ステージ進行に沿って何コイン稼げるか）**／
    需要=種別別（cap/feature/object/lever/god-tool）総額・god-tool は「仮」として分離表示／余剰／
    「ステージNまでに、そこまでに解禁されるレバーを何%買えるか」の可達性指標。
  - **レバー解放マップ**: 全レバー × カテゴリ × 教えるステージ × 購入解禁ステージ × 価格を一覧化し、
    T8.5 の整合違反（アンカー漏れ＝restitution 等・per-object なのに商品化・unlockStage 不整合）を**警告色で可視化**。
    ＝作者が「次に作るステージでどのレバーを教えるべきか」を一目で判断する材料。
- **Accept**: ステージJSON/configを変えるとレポートが再計算される。現値（供給≈296/需要≈247）が出る。
  レバー解放マップで未アンカー①レバーが警告表示される。
- **依存**: Phase 1（lever商品が存在）。**粒度**: ツール・中。**ユーザ重視項目（経済圏把握ツールの中核）**。

### T8.7 報酬ルーブリックの明文化と適用
- **Scope**: エクストラ報酬を階層化し、この doc に明記。既存エクストラ目標を階層へ正規化（過去ステージの
  再調整不要に）。**正規化＝学習設計ゆえ作者の領分**（Claude は値を勝手に変えない）。
- **ルーブリック（推奨ガイドライン・2026-06-28）**:
  | 段階 | コイン | 目安 |
  |---|---|---|
  | 軽 | **5** | 無償レバーの範囲で少し工夫すれば届く |
  | 中 | **8** | 1レバー購入＋丁寧な調整で届く |
  | 難 | **10** | 複数レバー/別解の工夫が要る |
  | グランド | **15** | god-tool 級・破壊的解き（Phase 3 想定） |
  現状の分布は 5/6/8/10（≒この階層に近い）。新ステージはこの段階から選ぶと供給寄与が予測可能になり、
  ダッシュボードの累積コイン曲線が素直に伸びる。
- **Accept**: 新ステージの供給寄与が予測可能。値が階層から外れていないかをダッシュボードで点検可。
- **依存**: T8.6（点検手段）。**粒度**: データ＋ドキュメント・小。

### T8.8 レバー価格をローカル供給基準で確定　→ **据え置き・監視継続（2026-06-28 決定）**
- **Scope**: T8.6 の累積コイン曲線を使い、各レバー価格を「教えるステージまでに稼げるコイン」基準で設定。
  序盤レバーはステージ増加に不感（後ろに足しても序盤供給は不変）なので**ここで確定して良い**。
- **決定**: いまは**仮価格のまま据え置き**。ダッシュボードでステージを足しながら累積曲線/余剰（現 −49）を監視し、
  ステージがある程度固まってから確定する。-49 は「全部は買えない」適度な希少性として許容範囲。
- **依存**: T8.6, T8.7。**粒度**: データ・小。

### T8.9 god-tool 商品を仮値で登録　→ **Phase 3 まで保留（2026-06-28 決定）**
- **Scope**: 流体/点電荷/電磁場/定力/引力源/重力0 を god-tool 商品としてカタログに登録。
- **決定**: **Phase 3（本番注入UI）まで保留**。注入機能が無いと買っても効果が無い＝死にボタンになるため。
  ダッシュボードは既に god-tool カテゴリを別集計（現 0）しているので、Phase 3 で機能とセットで追加する。
- **依存**: Phase 3。**粒度**: データ・小。

### T8.10 エクストラ目標に "助けになるツール" ヒント（任意・設計補助）
- **Scope**: `ExtraGoalData` に任意の `suggests?: (EditableKey|toolId)[]` を追加し、UI が
  「このツールがあると届く」を示す（`requiredEditables` の鏡映）。"デフォルト不可能・購入で届く" 目標が
  当て物にならないように。
- **Accept**: ヒント付きエクストラで、必要ツールが示唆される。未指定は従来通り。
- **依存**: なし（Phase 1 と独立だが価値は購入導線が動いてから）。**粒度**: 小。

---

## Phase 3 — god-tool: 本番ステージへの注入（大・終盤）

**完了の定義**: 購入した god-tool を採点される本番ランに実行前配置でき、改変ランは best-time から
除外され、god-tool 価格が最終供給に対して調整済み。

### T8.11 本番プレイでのオブジェクト配置UI
- **Scope**: PlayScreen に「実行前にオブジェクトを配置する」モードを追加（SandboxEditor の配置UIを再利用）。
  per-stage の配置状態・リセット・実行で確定。所有 god-tool のみ配置可（progression-gate）。
- **Accept**: 所有者がステージに流体/電荷等を置いて実行→ world に注入されて物理が走る。リセットで原状復帰。
- **依存**: Phase 2（god-tool購入が成立）。**粒度**: 大（UI＋store の per-stage 注入状態）。

### T8.12 改変ランのマーキングと best-time 除外
- **Scope**: 注入オブジェクトがあるランに "modified" マークを付け、`bestTimes`/ローカルLB から除外。
  既存の `dirty`（実行中パラメータ変更した試行をグラフ蓄積から除外）パターンを流用。
- **Accept**: god-tool 使用ランは最速記録に計上されない。通常ランは従来通り計上。
- **依存**: T8.11。**粒度**: 中。

### T8.13 シーン全体改変トグル（重力0 など）
- **Scope**: 配置物でなくシーン全体を変えるミューテータ（重力0/重力反転等）を購入トグルとして実装。
- **Accept**: 所有トグルで本番のグローバルparamを実行前に上書き（改変ラン扱い）。
- **依存**: T8.11, T8.12。**粒度**: 中。

### T8.14 god-tool 価格の最終調整
- **Scope**: T8.6 ダッシュボードでステージ数がほぼ固まった時点の総供給を見て、god-tool を
  「最終供給の何%」基準で本調整（インフレ＝余剰を吸う役）。`provisional` フラグを外す。
- **Accept**: 全クリア時の余剰が意図した範囲（god-tool が終盤の主要シンクとして機能）。
- **依存**: Phase 3 ＋ ステージがほぼ確定。**粒度**: データ・小。**最終段階で実施**。

---

## 推奨実装順と粒度まとめ

```
Phase 1 (コア・小):  T8.1(必須無償) → T8.2(商品スキーマ) → T8.3(カテゴリ別再配置/per-objectデフォルト化)
                     → T8.5(整合テスト) → T8.4(購入UI) ・ T8.3b(restitutionアンカー=作者)
Phase 2 (経済・中):  T8.6(ダッシュ=収支+解放マップ) → T8.7(ルーブリック) → T8.8(レバー価格) → T8.9(god-tool仮値) ・ T8.10(任意)
Phase 3 (god-tool・大/終盤): T8.11(注入UI) → T8.12(改変ラン除外) → T8.13(全体改変/重力0) → T8.14(価格確定)
```

- **「自動チェック」が作者の制作を支える背骨**: T8.5（整合テスト＝勝手に走る）＋ T8.6（収支＋解放マップ）で、
  **ステージを作るほど経済指標とレバー整合が自動点検される**。作者は curriculum を決め、ツールが破綻を知らせる。
- **Phase 1 を先に独立リリース**: 「コインでレバーを買う」体験が成立し、可解性保証はむしろ強化。
  T8.5 を T8.4 より前に置くと、データ移行（T8.3）の取りこぼしをテストが先に拾える。
- **Phase 2 はステージ制作と並行**: 価格は監視（ダッシュボード）し、序盤レバーのみ確定。god-tool は仮値。
- **Phase 3 は god-tool 機能本体＋最終価格**: ステージがある程度固まってから。価格確定(T8.14)は最後。
- 各チケットは bit 不変則を守る（新機能は「無ければ従来通り」）。ステージ赤テストは作者編集中は無視可。
- **役割分担**: ステージ構成/学習内容は作者所有（Claude は中身を勝手に変えない）。Claude=実装＋ツール。
