# ステージ作成・修正ガイド

Physics Explorer のステージは **`src/stages/data/stageN.json`（`StageData`）** に書く。
JSON を置くだけで `src/stages/index.ts` の `import.meta.glob('./data/*.json', { eager })` が
自動登録する（コード変更不要）。読み込み時に `validateStageData` が構造を検証し、
`defineStage` が実行時の `StageDef`（`build()` と `extraGoals[].test`）を生成、id 昇順で `STAGES` に並ぶ。

- **正本は JSON**。エンジン／描画はこのデータから世界を毎回 `build()` で生成する（決定論）。
- 型の定義: `src/stages/schema.ts`（`StageData` / バリデータ / `defineStage`）と
  `src/stages/types.ts`（`StageDef` / `Editable` / `StageReward` など）。

作り方は2通り:

1. **GUI エディタ（推奨）** — `npm run editor` で `/editor.html` を開き、視覚的に配置して JSON を書き出す。
   ツールバーで各ボディを追加、ドラッグで移動／リサイズ、`SolverPanel`（▶解を探索）で解の存在を確認、
   `ExportPanel` で整形 JSON をコピー／ダウンロード → `src/stages/data/` に保存。
2. **手書き JSON** — 既存の `stageN.json` をコピーして値を変える。小さな修正はこちらが速い。

> 注意: エディタは dev 専用エントリ（本番バンドル非対象）。ただし `src/` 配下なので tsc / lint / test は掛かる。

---

## 既存ステージの修正手順

### 1. 対象 JSON を編集する

`src/stages/data/stageN.json` を直接編集する（または `npm run editor` で読み込み→編集→書き出し）。
変更できるフィールドは「[StageData リファレンス](#stagedata-リファレンス)」を参照。

### 2. 物理／解が変わる修正かを見極める

修正が **解の有無・速度帯・初期条件** に影響する場合（座標・`initialParams`・`goal` の速度帯・
`lockedEditable`・ハザード位置・場の強さ など）は、必ずテストを合わせる:

- `src/stages/stages.test.ts` — そのステージの **press-run 失敗＋意図した解の成立**（`simulate(...)`）と
  **複数解（§8）** のケースを、新しい数値に合わせて更新。
- `src/stages/extra-goals.test.ts` — `extraGoals` を変えたら `SOLUTIONS` の解と「通常クリアでは未達成」ケースを更新。
- `src/editor/editor.test.ts` — 実ステージの main solver 検証に id が載っていれば、解が変わると失敗するので確認。

見た目だけの修正（`title` / `theme` / `learningGoal` / `objective` / `camera`）はテスト不要。

### 3. 進行チェーンへの影響を確認

- `requires` / `reward` を変えると解放チェーンがずれる。`src/state/progress.test.ts` の解放チェーン検証に注意。
- `observationLevel` はそのステージで解禁する観測の段階。グラフ軸・オーバーレイの gate に影響。
- `lockedEditable` は「禁止リスト」。学習を絞るために *わざと* ロックするレバーを列挙（許可リストではない）。

### 4. 検証

```bash
npm test        # Vitest（エンジン＋ステージ＋進行の単体テスト）
npm run lint
npm run build   # 型チェック＋本番ビルド
```

物理の前進・解の存在は **単体テストで** 確認する（headless preview では RAF が間引かれ wall-clock では確認不可）。
描画・オーバーレイは `npm run dev` で目視、またはスクリーンショットで確認。

---

## 新しいステージの追加手順

### 1. 設計方針（このプロジェクトの作法）

- **1ステージ＝1能力**。直前に解放した能力（観測 Lv／編集レバー）が次ステージの解の必須要素になるよう設計。
- **press-run は失敗させる**（既定パラメータのまま実行＝クリアにしない）。プレイヤーに観測・編集を促すのが目的。
- **解は一意でない（§8）**。ある程度の窓（速度帯・パラメータ範囲）で複数解が成立するように作る。
- 失敗の作り方: `goal` の `minSpeed`/`maxSpeed`（速度帯外で失敗）、`hazard`（触れたら即失敗）、
  `attractor`/`charge` の `surfaceRadius`（固い表面に到達で失敗）、`waypoint`（未通過ゲートでゴール不成立）。

### 2. JSON を作る

`src/stages/data/stageN.json` を新規作成（`id` は連番）。最小例:

```json
{
  "id": 19,
  "title": "新ステージ名",
  "theme": "扱う物理概念",
  "learningGoal": "プレイヤーに理解させたいこと",
  "objective": "画面に出す1行の目標",
  "observationLevel": 2,
  "lockedEditable": ["drag", "mass"],
  "requires": 18,
  "reward": { "addEditable": ["initialVelocity"] },
  "initialParams": { "gravityG": 1, "gravityEnabled": true, "friction": 0 },
  "positionRange": { "min": { "x": -5, "y": 1 }, "max": { "x": 5, "y": 7 } },
  "camera": { "center": { "x": 0, "y": 3 }, "metersWide": 14 },
  "balls": [{ "id": "ball", "position": { "x": 0, "y": 5 }, "radius": 0.3 }],
  "statics": [
    { "id": "floor", "type": "wall", "position": { "x": 0, "y": -0.5 }, "half": { "x": 8, "y": 0.5 } },
    { "id": "goal", "type": "goal", "position": { "x": 0, "y": 0.8 }, "half": { "x": 1, "y": 0.8 }, "minSpeed": 3, "maxSpeed": 5 }
  ]
}
```

GUI エディタで作る場合は、配置後に `ExportPanel` の JSON を `src/stages/data/stageN.json` として保存するだけ。
`SolverPanel` の「解を探索」で main／extra 目標が ✓（到達可能）になることを先に確認しておくとよい。

### 3. 進行チェーンに接続

- `requires`: クリアの前提となるステージ id。未達なら `StageSelector` がロック表示。
- `reward`: 初回クリアで付与する能力（`observationLevel` 引き上げ／`addEditable` で編集レバー追加）。
  次ステージがこの reward を必須にするのが基本パターン。

### 4. テストを追加（必須）

- **登録数の更新**: `src/stages/stages.test.ts` の
  `it('registers stages 1–N in order', ...)` の配列に新 id を足す。
- **解の存在**: 同ファイルの solvability に、既定で失敗・意図した解で成立するケースを追加（`simulate(...)`）。
  バネステージなら `simulateSpringK(...)`。
- **複数解（§8）**: パラメータ窓で複数成立することを追加。
- **エクストラ目標**（`extraGoals` を付けた場合）: `src/stages/extra-goals.test.ts` の `SOLUTIONS` に解を追加し、
  通常クリアでは未達成になるケースも書く。
- **エディタ solver**（任意）: `src/editor/editor.test.ts` の実ステージ main 検証に id を足すと回帰で守られる。

### 5. 検証

```bash
npm test && npm run lint && npm run build
```

全 green を確認。新ステージは UI（マップ・選択・グラフ軸）に自動追従するので、最後に `npm run dev` で目視。

---

## StageData リファレンス

### トップレベル（`StageData` / `StageDef`）

| フィールド | 型 | 必須 | 説明 |
|---|---|---|---|
| `id` | number | ✓ | 一意。`STAGES` はこの昇順 |
| `title` / `theme` / `learningGoal` / `objective` | string | ✓ | 表示用テキスト |
| `observationLevel` | 1–5 | ✓ | 1=位置 / 2=速度（＋運動量） / 3=加速度 / 4=力 / 5=エネルギー。設計対象の観測段階 |
| `lockedEditable` | EditableKey[] | – | **禁止リスト**。解放済みでもこのステージで隠すレバー |
| `requires` | number | – | 前提ステージ id（クリアで解放） |
| `reward` | StageReward | – | 初回クリア報酬 `{ observationLevel?, addEditable? }` |
| `initialParams` | WorldParams | ✓ | 初期の編集パラメータ（下記） |
| `positionRange` | `{ min, max }` | – | 初期位置の編集レンジ（world m）。**ある時だけ**初期位置編集が有効 |
| `camera` | `{ center: Vec2, metersWide }` | ✓ | 画面のフレーミング（不変。ズーム／パンは別系統） |
| `balls` | BallSpec[] | ✓ | 1個以上 |
| `statics` | StaticBody[] | ✓ | 壁・斜面・ゴール等（空配列可だがゴールは必要） |
| `springs` | Spring[] | – | バネ／コネクタ |
| `ropes` | Rope[] | – | 伸びない糸（張力のみ・`pulleys?` で固定滑車/動滑車） |
| `extraGoals` | ExtraGoalData[] | – | コイン報酬付きボーナス目標 |

> 初速度のレンジはステージに持たせない。プレイヤー所有の `caps.velocityMax`（`velocityRangeFor`）が境界。

### `initialParams`（`WorldParams`）

| キー | 型 | 説明 |
|---|---|---|
| `gravityG` | number | 重力の強さ（×G、G=9.8） |
| `gravityEnabled` | boolean | 重力 ON/OFF |
| `friction` | number | 摩擦係数 μ |
| `drag` | number? | 線形空気抵抗係数 b（F=−b·v、終端速度 v_t=mg/b） |
| `electricField` | Vec2? | 一様電場 E（F=qE） |
| `magneticField` | number? | 一様磁場 Bz（ローレンツ力 q·v×B、KE 保存） |

### `balls`（`BallSpec`）

`{ id?, position, velocity?, radius?, mass?, restitution?, charge? }`
（既定: `id="ball{i}"`, `radius=0.25`, `mass=1`, `restitution=0.3`, `charge=0`）

### `statics`（`StaticBody` ユニオン、`type` で分岐）

| type | 形状フィールド | 固有フィールド | 役割 |
|---|---|---|---|
| `wall` | `position`, `half` | `breakEnergy?` | 壁。`breakEnergy` 設定で運動エネルギー ½m\|v\|² ≥ 閾値で割れてすり抜け |
| `slope` | `a`, `b`（端点） | – | 斜面セグメント |
| `goal` | `position`, `half` | `minSpeed?`, `maxSpeed?` | ゴール（重なり＋速度ウィンドウで成立。帯外は tooFast/tooSlow で失敗） |
| `hazard` | `position`, `half` | – | 触れたら即失敗（すり抜けトリガー） |
| `waypoint` | `position`, `half` | `order?` | 順序付き通過ゲート。全通過までゴール不成立 |
| `attractor` | `position` | `gm`, `surfaceRadius?`, `softening?` | 中心力源（引力）。`surfaceRadius` 設定＝厳密1/r²＋表面到達でクラッシュ。未設定＝Plummer ソフトニング |
| `charge` | `position` | `q`, `surfaceRadius?`, `softening?` | 点電荷源（同符号反発／逆符号引力）。`surfaceRadius` の扱いは attractor と同型 |
| `fluid` | `position`, `half` | `density`, `drag` | 浮力ゾーン（アルキメデス F=ρπr²g＋流体抵抗） |

> `attractor`/`charge` は点の場の源で **衝突しない**（`detect` は null）。`surfaceRadius` を設定したときだけ
> 固い表面になり、旧→新位置のスイープ判定で表面到達＝失敗（`failReason: 'hazard'`）。高速でもトンネルしない。

### `springs`（`Spring`）

`{ id, type: "spring", a: SpringEnd, b: SpringEnd, k, restLength, damping? }`
`SpringEnd` は `{ body: "ballId" }`（ボール）か `{ anchor: Vec2 }`（固定点）。
`body` 参照は実在のボール id でなければバリデータが弾く（dangling ref エラー）。

### `ropes`（`Rope`）

`{ id, type: "rope", a: SpringEnd, b: SpringEnd, length, pulleys?, breakTension? }`
バネと同じ `SpringEnd` を端点に使う**伸びない拘束**（張力のみ・たるみで力ゼロ）。`length`=自然長
（これ以上は伸びない）。`breakTension` を設定すると張力がそれを超えた瞬間に切れる（壊れ壁 `breakEnergy`
と同型・任意）。`body` 参照の dangling ref はバリデータが弾く。エネルギーは溜めない（理想拘束＝仕事ゼロ）。
編集レバーは **`ropeLength`**（per-rope の自然長・固定範囲 `ROPE_LEN_MIN`〜`ROPE_LEN_MAX`）。デモは S19「振り子」。

**滑車**: `pulleys: RopePoint[]`（`RopePoint = Vec2 | { body: ボールid }`）を与えると糸が点列を通る
（経路 `a → pulleys[0] → … → pulleys[last] → b`）。拘束は**全経路長**（各セグメントの合計 ≤ `length`）。

- **固定滑車**（`Vec2`）: 向きを変えるだけで両側に同じ張力（力の利得なし）。両端がボールなら**アトウッドの装置**。
  車輪は2点で（車輪の両接点＝例 `[{x:-0.4,y:8},{x:0.4,y:8}]`）置くと両側の糸が鉛直になり綺麗。デモは S20「滑車」。
- **動滑車**（`{ body }`＝ボール参照）: そのボール自身が滑車になり**荷重を背負う**。両隣の strand が引くので
  荷重は**約2倍の張力**を受け、引き側の**半分の速さ**で動く＝**力学的利得2:1**（仕事の原理：力で得した分を距離で損）。
  引き側が荷重の半分の重さを超えれば持ち上がる。荷重と引き側を**同じ鉛直線に置かない**（ball–ball 衝突で固まる）。
  デモは S21「動滑車」。

`length` は**初期配置で張った状態の全経路長**に合わせる（緩いと開始時に自由落下→ジャーク・滑車糸は rest-snap 非対象）。
`body` 参照（端点・動滑車とも）の dangling ref はバリデータが弾く。

**GUIでの滑車編集**（dev `npm run editor`／サンドボックス編集 共通）:
- **追加（推奨）**: ツールバーの「滑車: 定滑車 / 動滑車」を押す→ロープ上の追加したい位置をクリック。クリックした
  セグメントに挿入されるので経路順が崩れない。**定滑車**は固定点を、**動滑車**は**新しいボール（=荷重）を生成**して
  そのボール参照を挿入する。Esc でキャンセル。
- **選択**: 滑車経由で曲がったロープも**描画されている線をクリックで選択**できる（曲がりに沿ってヒット判定）。
- **移動/切替**: 固定点はキャンバスのグラブリングをドラッグ（または数値フィールド）で移動。インスペクタの各点 Select で
  **固定点⇄動滑車（ボール参照）を切替**。ロープの**端点や滑車をドラッグすると `length` が描画長に追従**（張った状態を維持）。
- インスペクタの「滑車を追加」でも末尾に点を足せる。最後の1個を消すと直結ロープに戻る。

### `extraGoals`（`ExtraGoalData`）

`{ id, label, hint, coins, condition }`。`condition`（`ExtraGoalCondition`）は宣言的:

- `initSpeedAtMost` / `initSpeedAtLeast`（初速の大きさ）
- `gravityAtMost` / `gravityAtLeast`
- `frictionAtMost` / `frictionAtLeast`
- `durationAtMost`（所要時間）
- `and`: `{ kind: "and", of: [...] }`（複数節の論理積）

いずれも `{ kind, value }`。`success`（クリア）は常に暗黙の前提。
条件は **`TrialLog` に記録済みの値だけ** で書く（決定論・テスト可能）。

### `EditableKey`（`lockedEditable` / `reward.addEditable` で使う値）

`gravity` / `friction` / `drag` / `mass` / `restitution` / `charge` / `springK` / `ropeLength` /
`electricField` / `magneticField` / `initialPosition` / `initialVelocity`

代表的な上限・下限（プレイヤー所有 caps、ショップで上昇するものあり）:
重力 2→3→4G・摩擦 1→1.5→2・初速 8→12→16 m/s・質量 ≤5（下限 0.1）・
バネ定数 ≤20（下限 0.5）・抵抗 ≤4・電荷 ±5・電場 ±10/軸・磁場 ±3。

---

## チェックリスト

**修正:**
- [ ] 対象 `stageN.json` を編集
- [ ] 物理／解が変わるなら `stages.test.ts`（解・複数解）を更新
- [ ] `extraGoals` を変えたら `extra-goals.test.ts` を更新
- [ ] `requires`/`reward`/`observationLevel` 変更なら進行系への影響を確認
- [ ] `npm test && npm run lint && npm run build` が green

**追加:**
- [ ] `stageN.json` を作成（press-run 失敗・意図した解あり・複数解）
- [ ] `requires`/`reward` で進行チェーンに接続
- [ ] `stages.test.ts` の登録数配列に id を追加
- [ ] `stages.test.ts` に solvability（失敗＋解）と §8 複数解を追加
- [ ] `extraGoals` があれば `extra-goals.test.ts` に解と未達成ケース
- [ ] （任意）`editor.test.ts` の実ステージ main 検証に id 追加
- [ ] `npm test && npm run lint && npm run build` が green、`npm run dev` で目視
