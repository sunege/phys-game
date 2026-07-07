# フェーズ3: ボール同士の衝突 ＋ 運動量観測

> **✅ 実装済み（2026-06-14）**。T3.1–T3.5 完了。`collision.ts` に `circleVsCircle`＋`resolveBallPair`
> （運動量保存インパルス j=-(1+e)·v_rel/(1/mₐ+1/m_b)・逆質量配分の位置補正・壁と同じ接近速度しきい値ゲート）＋
> `combineRestitution`（平均）、`world.ts step` に worldレベルの i<j ペア解決pass（配列順=決定論, O(n²)）、
> `Sample`+`REALTIME_METRICS` に運動量 px/py/pMag＋系運動量 sysPx/sysPy（Lv2, store.tick で集計）、反発解放=S11報酬
> →S12「衝突」デモ（2球, gravity/friction/drag ロック）、solver 2球対応（しきい値注入の polar で水平launch）。
> 計126テスト/lint/build green。詳細は CLAUDE.md「今後の拡張ロードマップ」。

**目的**: 現状「ボール vs 静的体」のみの衝突に、**動的ボール同士の衝突**を追加する（円vs円、
法線インパルス＋反発＋位置補正で**運動量を厳密保存**）。観測に**運動量 `p=mv`** と**系の運動量**を加える。

**教育的価値**: 運動量保存・弾性/非弾性衝突。フェーズ2の `restitution`/`mass` 編集がここで初めて
load-bearing になる（重い球で軽い球を弾く、反発で跳ね返り方が変わる）。

**依存**: フェーズ2（per-body の `mass`/`restitution` 編集が効くと教育的）。エンジン的には独立に実装可。

---

## 現状の把握（着手前に読む）

- `engine/world.ts step`: ball ごとに ①重力/力 ②移動前接触応答 ③位置積分 ④貫通補正。
  **ball 間の相互作用は無い**（各 ball 独立）。
- `engine/collision.ts`: `circleVsWall`/`circleVsSlope`、`resolveContactVelocity`/`resolvePenetration`、
  `RESTITUTION_SPEED_THRESHOLD=0.5`、`restitutionFor(ball, inwardSpeed)`。
- `state/store.ts tick`: `world.balls[0]` のみを Sample に記録（`liveSeries`）。**観測対象は1球前提**。
- `state/metrics.ts`: `Sample` に `vx,vy,speed,...`。`REALTIME_METRICS`。

---

## 設計

### 円vs円の検出と解決（`engine/collision.ts`）

```ts
// 2球の重なり接触（normal は a→b 方向）。
export function circleVsCircle(a: Ball, b: Ball): { normal: Vec2; penetration: number } | null {
  const d = sub(b.position, a.position)
  const dist = length(d)
  const sum = a.radius + b.radius
  if (dist > sum) return null
  const normal = dist > 1e-9 ? scale(d, 1 / dist) : vec(1, 0)
  return { normal, penetration: sum - dist }
}

// 運動量保存のインパルス解決。combinedRestitution は接近速度が閾値超のときだけ。
export function resolveBallPair(a: Ball, b: Ball, normal: Vec2, penetration: number): void {
  const rel = dot(sub(b.velocity, a.velocity), normal)   // 接近なら <0
  // 位置補正（逆質量で配分、めり込み解消）
  const invA = 1 / a.mass, invB = 1 / b.mass
  const corr = scale(normal, penetration / (invA + invB))
  a.position = sub(a.position, scale(corr, invA))
  b.position = add(b.position, scale(corr, invB))
  if (rel >= 0) return                                   // 離れていく接触は速度操作しない
  const e = rel < -RESTITUTION_SPEED_THRESHOLD ? combine(a.restitution, b.restitution) : 0
  const j = -(1 + e) * rel / (invA + invB)               // スカラーインパルス
  a.velocity = sub(a.velocity, scale(normal, j * invA))
  b.velocity = add(b.velocity, scale(normal, j * invB))
}
```
- **反発の合成** `combine(e1,e2)`: ペア物性。`Math.min(e1,e2)` か平均か `√(e1·e2)`。**平均**を採用案
  （直感的・対称）。選択はコメントに明記。
- **閾値ゲート踏襲**: 接近法線速度 `-rel` が `RESTITUTION_SPEED_THRESHOLD` 超のときだけ反発、未満は
  吸収（無限ジッタ防止）＝壁と同一規則。
- インパルス式 `j=-(1+e)·rel/(1/mA+1/mB)` は運動量保存を厳密に満たす（教育的に検証テスト容易）。

### step への組み込み（`engine/world.ts`）

- 既存の per-ball ①〜④の**後**に、**world レベルのペア解決パス**を1つ追加:
  ```ts
  for (let i = 0; i < world.balls.length; i++)
    for (let j = i + 1; j < world.balls.length; j++) {
      const c = circleVsCircle(world.balls[i], world.balls[j])
      if (c) resolveBallPair(world.balls[i], world.balls[j], c.normal, c.penetration)
    }
  ```
- **順序固定**（i<j、配列順）＝決定論。
- ボール数が少ない前提なので O(n²) で十分。多数（>~50）になったら空間グリッド（broad-phase）を
  別チケットで。今は不要（YAGNI）。
- 接触力を FBD（フェーズ4）に出すなら、ここで `ball.appliedForces` 等に接触インパルス/dt を記録。

### 観測: 運動量（`state/metrics.ts` / `store.ts`）

- `Sample` に `px,py,pMag`（観測対象球の `m·v`）と、**系の運動量** `sysPx,sysPy`（全ボール合計）を追加。
  - `store.tick` の `series.push` で算出（ball と world.balls から）。`sysPx = Σ m·vx`。
- `REALTIME_METRICS` に `px/py/pMag`（`minLevel:2`＝速度の中）と `sysPx/sysPy`（同）を登録。
  **衝突前後で sysP が一定**＝保存則を realtime グラフで観測できる（このフェーズの load-bearing 観測）。
- 観測**レベル**は増やさない（運動量は Lv2「速度」内の派生量という整理）。

### 編集（フェーズ2連携）
- `mass`/`restitution` を編集して衝突結果を変える。複数ボールなのでクリック選択（フェーズ2 T2.3/2.4）が
  効く。solver の mass/restitution 掃引（T2.6）も衝突ステージで意味を持つ。

---

## チケット分割

### T3.1 — circleVsCircle ＋ resolveBallPair（純TS）
- `collision.ts` に検出/解決を追加。`combine` の方針をコメント明記。
- **AC**: `world.test.ts` に**運動量保存テスト**（衝突前後で `Σm·v` 一致）、**弾性(e=1)で速度交換**
  （等質量正面衝突で速度が入れ替わる）、**非弾性(e=0)で合体的に減速**。

### T3.2 — step にペア解決パスを追加
- world レベルの i<j ループ。既存の per-ball 挙動を壊さない（静的体ありの単球ステージは数値不変）。
- **AC**: 既存 `stages.test.ts` 全 green。2球シナリオが期待通り。

### T3.3 — 運動量メトリクス
- `Sample` 拡張、`store.tick` 算出、`REALTIME_METRICS` に運動量/系運動量を登録。
- **AC**: `metrics.test.ts` 更新。realtime で系運動量が衝突をまたいで一定（テストで数値確認）。

### T3.4 — 衝突デモステージ
- `stageN.json`: 例「自分の球を当てて的球をゴールへ運ぶ」。重い的/軽い的、反発でルートが変わる。
  press-run 失敗、初速＋（mass/restitution）解の存在を `stages.test.ts` に追加。
- 複数 `balls[]` を初めて本格使用するステージ。`buildWorld`/override（フェーズ2 T2.1）が全ボール対応
  済みであること。

### T3.5 — エディタ/solver 確認
- エディタで複数ボールを置いてテスト実行（衝突が動く）。solver が複数ボールでも main 解を見つける
  （`editor.test.ts` に2球ステージの main 解検証を足す）。

---

## スコープ外 / 注意
- **積み重ね/安定スタック**（多数球が静止して積もる）は逐次インパルスの反復が要るが、本フェーズの
  ステージ設計では避ける（疎な衝突のみ）。必要になったら反復回数パラメータを別途。
- ボール vs 斜面/壁 と ボール同士が同フレームで競合する密な状況は、現状の「per-ball→pair」の
  順序で十分（疎な前提）。密集ステージは作らない。
- 回転は無し（摩擦による回転・スピンは扱わない＝回転剛体スコープ外の方針通り）。
- 観測レベルは増やさない。系運動量の可視化が主目的。
