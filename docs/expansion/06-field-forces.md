# フェーズ6: 場の力（中心力・電荷/磁力・浮力ゾーン）

> **✅ 中心力アトラクタ 実装済み（2026-06-14）**。3案（中心力/クーロン/浮力）から **(a) 中心力に絞って**着手。
> `engine/types.ts` `Attractor{position/gm/softening?}`（StaticBody・衝突しない場の源）、`forces.ts` `attractorGen`
> （F=-gm·m·r/(|r|²+s²)^1.5・Plummer ソフトニング・FORCE_GENERATORS に登録）＋`fieldPotentialEnergy`（中心力PE＝力の厳密な負勾配＝KE+PE保存）。
> `world.ts` が FBD に `attractor` 力を push（表示専用）。`schema.ts` 検証＋clone、`renderer.drawAttractor`（コア＋ハロー＋場リング）、
> overlays に `attractor`(引力)色、`store.tick` の pe に fieldPotentialEnergy 加算。**編集レバー追加なし**（gm は authoring 専用）。
> エディタ「アトラクタ」ツール（newAttractor・点移動・gm/softening 欄）。solver は build に含むだけで自動対応。
> デモ **S14「軌道」**（requires 13・重力off・初速度だけ編集可＝星に激突せず周回し対岸ゴールへ＝逆2乗/向心加速度/軌道のKE+PE保存）。
> 計**156テスト**/lint/build green。詳細は `CLAUDE.md`「今後の拡張ロードマップ」。
>
> **✅ (c) 浮力ゾーン FluidZone 実装済み（2026-06-14）**: 新静的体 `FluidZone{type:'fluid'/position/half/density/drag}`
> （矩形すり抜けの場の源）＋`forces.fluidGen`(FORCE_GENERATORS 登録)＝`buoyancyForce`(F=ρ·πr²·g 上向き＝アルキメデス・
> 質量非依存→m<ρπr² で浮く)＋`fluidDragForce`(-drag·v・dragKindで熱に算入)。`buoyancyPotentialEnergy`(浮力の負勾配・境界連続＝
> KE+PE保存)＝`store.tick` の pe に加算。`ForceKind` に `buoyancy`、`renderer.drawFluid`、FBD色 `--color-vec-buoyancy`、
> エディタ「流体」ツール(newFluid・density/drag 欄)。**編集レバー追加なし**＝既存の質量レバーを load-bearing 化。
> デモ **S15「浮力」**（requires 14・質量だけ編集可＝沈んだおもりを軽くして水面ゴールへ浮かせる＝アルキメデス/密度/終端速度）。
> 計**176テスト**/lint/build green。詳細は `CLAUDE.md`。
>
> **✅ (b) 電荷/クーロン力 実装済み（2026-06-14）＝フェーズ6 完了**: `engine/types.ts` に `Charge{type:'charge'/position/q/softening?}`
> （矩形でない点の場の源）＋`Ball.charge?`（per-body 編集レバー `charge`・固定範囲 ±CHARGE_ABS_MAX=5）＋`ForceKind` に `coulomb`。
> `forces.coulombGen`(FORCE_GENERATORS 登録)＝Σ **F=kₑ·q_ball·q_src·r/(|r|²+s²)^1.5**（逆2乗・Plummerソフトニング・**同符号反発/異符号引力**・kₑ=COULOMB_K=1）
> ＋`chargePotentialEnergy`（力の厳密な負勾配＝KE+PE保存）。`world.ts` が FBD に `coulomb` を push（表示専用）。`schema` 検証＋clone、`renderer.drawCharge`
> （色付きコア ＋赤/−青＋ハロー＋±グリフ）、overlays に `coulomb`(静電気力)色、`store.tick` の pe に chargePotentialEnergy 加算。`metrics`/`EditorPanel`/`StatusPanel`/
> `solver`(CHARGE_GRID)/エディタ「電荷」ツール(newCharge・点移動・q/softening 欄＋ボール電荷欄)。
> **解放=S15 報酬 `addEditable:['charge']`** → デモ **S16「クーロン力」**（requires 15・重力off・電荷だけ編集可＝固定＋電荷の同符号反発でゴールへ。逆符号は引力で電荷=危険に激突）。
> 計**188テスト**/lint/build green。詳細は `CLAUDE.md`「今後の拡張ロードマップ」。
> **フェーズ6（場の力）は中心力 / 浮力 / クーロンの3概念がそろい完了。後続チケット候補なし**（磁力＝速度依存ローレンツ力は依然スコープ外候補）。

**目的**: 距離や領域に依存する力を導入する。(a) **中心力**（逆2乗の引力＝軌道）、(b) **電荷/クーロン力**
（同符号は反発・異符号は引力）、(c) **浮力ゾーン**（流体領域での浮力＋抵抗）。いずれもフェーズ1の
力生成器に乗る。

**教育的価値**: 逆2乗則・万有引力/軌道、場と力、浮力（アルキメデス）。

**依存**: フェーズ1（力生成器）必須。電荷編集はフェーズ2。**やや実験的＝着手時に教育狙いを1つに絞る**
（全部入れず、まず中心力 or 浮力のどちらか）。

> 本フェーズは他より柔軟。下記は実装の骨子＋チケットの粒度。詳細は着手時に確定する（outline）。

---

## 現状の把握（着手前に読む）
- 力生成器 `ForceGenerator=(ball, world)=>Vec2` と `FORCE_GENERATORS`（フェーズ1）。
- 静的体は矩形/線分。**「点アトラクタ」「領域ゾーン」は新ボディ種別**（レシピ②の対象）。
- `Ball` に `charge` は無い（フェーズ2の per-body 編集で追加するならそこに乗せる）。

## 設計（骨子）

### (a) 中心力アトラクタ
- 新静的体 `Attractor { type:'attractor', position, gm, softening? }`。
- 生成器: `F = -gm·m·r̂ / (|r|² + softening²)`（`r = ball - attractor`）。softening で原点特異点回避。
- 教育: 接線方向初速で**周回軌道**。観測は速度/加速度（向心加速度が中心を向く）。
- ステージ: 中心の周りを回してゲート通過、など。

### (b) 電荷/クーロン力
- `Ball.charge?: number`（per-body 編集レバー `'charge'`、フェーズ2の器に追加）。
- 帯電静的体 `Charge { type:'charge', position, q }` または 一様電場 `params.field?: Vec2`。
- 生成器: ボール↔帯電体で `F = ke·q1·q2·r̂/|r|²`（同符号反発）。一様場なら `F=q·E`。
- ステージ: 反発で危険を避ける／引力で引き寄せる。

### (c) 浮力ゾーン（流体領域）
- 新静的体 `FluidZone { type:'fluid', position, half, density, drag }`（矩形領域・すり抜けトリガー）。
- ボールがゾーン内なら: 浮力 `F_up = density·volume·g`（2Dなので volume∝πr²）＋ ゾーン抵抗（drag）。
- 教育: 密度差で浮く/沈む、終端速度。`density` や `mass` で挙動が変わる。
- 既存 `ballOverlapsRect`（collision.ts）を流用して内外判定。

### 共通
- どれも**生成器1個＋（必要なら）新静的体1種**。レシピ②＋④の合わせ技。
- スキーマ/エディタ/renderer は他の静的体と同パターン（factory・ツールバー・draw・validate）。
- 決定論: 距離計算は配列順固定。特異点は softening で回避。

## チケット分割（中心力を例に。他2つも同型）
- **T6.1**: `Attractor` 型 ＋ 生成器 ＋ `world.test.ts`（円軌道が一定半径近傍・向心加速度が中心向き）。
- **T6.2**: スキーマ検証 ＋ `defineStage`/clone ＋ `schema.test.ts`。
- **T6.3**: renderer（アトラクタ描画＋任意で場の矢印グリッド）。
- **T6.4**: エディタ factory／ツールバー／インスペクタ（gm/softening 欄）。
- **T6.5**: solver 確認（初速掃引で周回→ゲート/ゴール到達の main 解）。
- **T6.6**: デモステージ ＋ `stages.test.ts`。
- 電荷版はさらに `Ball.charge` 編集レバー（フェーズ2連携）。浮力版は `FluidZone`＋密度。

## スコープ外 / 注意
- 多体重力（N体で全ボールが互いに引き合う）は O(n²) で可能だが安定性/カオスで難。まずは
  **固定アトラクタ**に限定。
- 磁力（速度に依存するローレンツ力 `F=qv×B`）は2Dだと面白いが軌道が回転的になり直感が難しい。
  電荷（静電）を優先し、磁力は後回し候補。
- 本フェーズは「全部入り」を狙わない。**1概念=1ステージ**の既存方針通り、まず1つを load-bearing に。
