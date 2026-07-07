# フェーズ7: 観測体験ツール ＋ ゲーム/進行の拡張

> **✅ A群バッチ実装済み（2026-06-14）**: A-1 コマ送り/スロー/早送り・A-3 ストロボ軌跡・A-4 基準系切替。
> 全て**表示専用**で物理/決定論に非干渉、新メカではないのでデモステージなし。`loop.createLoop` に再生速度ゲッター
> （elapsed×speed、各stepはFIXED_DTのまま）、store `playbackSpeed`/`stepOnce`（tick中核を `advance` に切り出し、
> finalizeゲートを `trial && !logged` に変更＝pausedでも成立）/`strobe`/`referenceFrameId`、`renderer.drawStrobe`
> （等インデックス=等時間のゴースト）、`overlays.drawVelocity/Acceleration(ref)`（相対表示・FBDは地面系）、
> `Controls`（コマ送り＋0.25–2×）、新 `CanvasViewTools`（左下: ストロボ/基準系）。`state/playback.test.ts` で
> loop速度比例/stepOnce決定論/フラグを検証。計**164テスト**/lint/build green。詳細は `CLAUDE.md`。
>
> **✅ A-2 スクラブ＋A-5 測定ツール 実装済み（2026-06-14）＝A群 完了**: いずれも**表示専用**（物理/決定論に非干渉・新メカなしゆえデモステージなし）。
> - **A-2 タイムライン・スクラブ**: 決定論ゆえ記録済み `liveSeries` が厳密なトレース＝再シム不要でゴーストプレビュー。store `scrubIndex`(null=ライブ)/`scrubMax`
>   (=停止時の `liveSeries.length−1`・**stop遷移でのみ更新＝60fps走行中はReact非churn**)/`setScrubIndex`(クランプ)。停止状態(paused/cleared/failed)＋サンプル有りで
>   `TimelineScrubber`(canvas下のスライダー＋t表示＋ライブ復帰)を表示。`renderer.drawScrubGhost`＝スクラブ時刻のボールを破線リングのゴーストで重畳＋
>   その時刻の速度/加速度ベクトル(観測Lv/トグル連動・`overlays.drawVelocityAt/drawAccelerationAt`)。`ExperimentCanvas` が `scrubSample`(Sample→`ScrubPreview`)を `renderWorld` に渡す。
> - **A-5 測定ツール（ものさし）**: store `rulerActive`/`ruler{a,b}`(world座標)/`setRulerActive`(初回ONで camera中心に既定セグメント生成)/`setRuler`。
>   `CanvasViewTools` にトグル、`ExperimentCanvas` が端点をドラッグ(rulerActive時に最優先hit→他ジェスチャは温存)、`renderer.drawRuler`＝端点ディスク＋距離(m)/水平からの角度(°)読み取り。
>   **分度器=ものさしの角度読みで代替、ストップウォッチ=A-2スクラブの t 読みで代替**（専用UIは作らない＝正直なスコープ）。
> - `state/playback.test.ts` に A-2(scrubMax成長/クランプ/pause公開/run・reset・loadStageクリア)＋A-5(既定生成/非activeでも保持/setRuler/loadStageリセット)を追加。計**196テスト**/lint/build green。詳細は `CLAUDE.md`。
>
> **✅ B群バッチ実装済み（2026-06-14）＝B群 完了 → フェーズ7 完了**: B-1〜B-4。**editor は dev専用のまま**（本番バンドルに同梱しない方針を維持）。
> - **B-1 サンドボックス**: store `sandbox`(非永続) + `enterSandbox(id)`。`loadStageInto`(loadStage/enterSandbox/loadSharedStage 共用)が sandbox時に**全観測Lv5＋全レバーON**(`sandboxEditable`・初期位置はpositionRange有る時のみ)、**ゴール到達で progression を書かない**(advanceの clear分岐＝clearStage/recordClearTime/extraGoals を skip)。MapScreen「サンドボックス」ボタン、PlayScreen バナー＋ExtraGoals/コイン非表示、StageSelector が全ステージ選択可。エディタを同梱しない軽量版＝シーン作成は不可(自由実験に特化)。
> - **B-2 ステージ共有**: 純TS `stages/share.ts`(`encodeStageData`=JSON→UTF8→base64url / `decodeStageData`=逆＋`validateStageData` / `stageShareUrl` / `SHARE_PARAM='stage'`・依存追加なし)。エディタ ExportPanel に「共有リンク」ボタン(=ゲーム index.html を指すURL)。`App` が `?stage=` を decode→`loadSharedStage`(**sandbox モードで開く＝未登録stageが progression に触れない**)→ replaceState で param 除去。
> - **B-3 チャレンジ採点（最速クリア）**: progress に `bestTimes:Record<stageId,秒>`(永続)＋`recordClearTime`(最小を保持・新記録で true)。advance の通常 clear で記録＋`lastClear{time,best,isBest}`(非永続)。StageBanner にクリア時間＋🏆最速/新記録、MapScreen ノードに⏱記録。
> - **B-4 予想採点**: 純TS `state/prediction.ts`(`pathDeviation`=各予想点→実測 liveSeries 最近傍距離の平均 / `gradePrediction`=平均ズレ m を★1–5に)。`PredictionScore`(PlayScreen, 停止＋予想路あり時に★＋平均ズレ表示)。**§11レポートは作らない方針は維持**。
> - テスト: `stages/share.test.ts`(往復/URL安全/UTF8/URL生成/不正拒否)＋`state/prediction.test.ts`(ズレ0/一定オフセット/空NaN・★しきい値)＋`state/sandbox.test.ts`(B-1 全レバー解放/mode保持/sandbox clear が progression 不変・B-3 実clearで記録＋新記録＋同記録は非更新・B-2 共有stageが sandbox で開き progression 不変)＋`state/progress.test.ts`(recordClearTime 最小/per-stage/非有限無視)。計**214テスト**/lint/build green。詳細は `CLAUDE.md`。
> **未着手**: なし。**A群（観測体験ツール）・B群（ゲーム/進行拡張）ともに完了＝フェーズ7 完了。**

エンジン非依存（または薄い）で、UI/UX・進行の質を上げる施策群。**他フェーズとほぼ独立**で随時着手可。
2部構成（A: 観測体験ツール / B: ゲーム・進行）。各項目は小さいので、必要になったものから個別チケットで。

> outline 粒度。詳細は着手時に確定する。

---

## A. 観測体験ツール

決定論（要件§13）を活かすと、リプレイ記録なしで「任意時刻の再現」ができる点が強み。

### A-1. コマ送り / 一時停止しながら観測 / スロー
- `sim/loop.ts` と `state/store.ts status`（既に 'paused' あり）を使い、**1ステップ進める** `stepOnce()` と
  **再生速度倍率**（accumulator の step 数を間引く/増やす）を追加。
- `Controls` にボタン。物理は `step()` 単位なので決定論を保つ。
- チケット: T7A1 stepOnce ＋ 速度倍率、Controls UI。

### A-2. タイムライン・スクラブ ✅（liveSeries ベースで実装済み 2026-06-14）
- 決定論なので「params＋初期条件から time=T まで再シミュレート」で任意時刻を復元できる
  （リプレイバッファ不要、ただし T が大きいと再計算コスト）。あるいは `liveSeries`（最大3000サンプル）を
  使って軌道上をスクラブ表示。**→ 後者（liveSeries ベースのゴーストプレビュー）で実装。再シムは未使用。**
- チケット: T7A2 シーク UI（liveSeries ベースのプレビュー → 必要なら再シム）。

### A-3. ストロボ軌跡
- `liveSeries` から**等時間間隔**でゴーストを描く（renderer）。等間隔の点が開く＝加速、詰まる＝減速、を
  直感的に見せる。低コスト・高価値。
- チケット: T7A3 renderer にストロボ描画＋トグル。

### A-4. 基準系の切り替え
- 表示する速度/加速度ベクトルから「選んだボディの速度」を差し引いて描く（相対運動）。物理は不変、
  **表示のみ**。renderer/overlays に `referenceVelocity` を渡す。
- チケット: T7A4 基準系セレクタ（地面系/ボディ系）。

### A-5. 測定ツール（定規・分度器・ストップウォッチ）✅（ものさしで実装済み 2026-06-14）
- プレイヤーが canvas に配置して距離/角度/時間を測る道具。world 座標で2点間距離など。
- **→ ものさし（2端点の距離 m ＋水平からの角度 °）で実装。分度器は角度読みで、ストップウォッチは A-2 の t 読みで代替。**
- チケット: T7A5 測定オーバーレイ（配置・読み取り）。

---

## B. ゲーム・進行の拡張

### B-1. サンドボックスモード ✅（軽量版で実装済み 2026-06-14）
- `editor/` は既に完成しているので、**ゴール無しの自由制作/実験**モードをゲーム内に出す
  （`view` に 'sandbox' を追加 or editor を本番ビルドに条件付き同梱）。要件・本番バンドル方針
  （editor は現状 build input 外）と整合を取ること。
- **→ 本番バンドル方針を維持**＝editor は同梱せず、store `sandbox` フラグで全レバー解放＋全観測Lv＋goal で
  progression を書かない「自由実験」モードとして実装。シーン作成（ボディ配置）は editor(dev) のまま。
- チケット: T7B1 サンドボックス導線。

### B-2. ステージ共有 ✅（URL エンコード共有で実装済み 2026-06-14）
- `ExportPanel` の JSON 出力を使い、**URL エンコード共有 / ギャラリー**。`validateStageData` で取込検証は既存。
- **→ URLエンコード共有を実装**（`stages/share.ts` で base64url・依存追加なし）。エディタに「共有リンク」、
  ゲームは `?stage=` を読んで sandbox で開く。ギャラリーは未実装（共有リンク1本で足りる＝正直なスコープ）。
- チケット: T7B2 共有用エンコード＋取込フロー。

### B-3. チャレンジ採点（効率）✅（最速クリア記録で実装済み 2026-06-14）
- 既存の `extraGoals`/`TrialLog`/コイン基盤に乗せて、「最小エネルギー」「最速」「最小調整回数」などの
  スコア化。`ExtraGoalCondition` を拡張するか、別のスコア軸を `TrialLog` から計算。
- **→ 最速クリア時間（per-stage の永続記録 `bestTimes`）を実装**。コインは付けず純粋な記録/バッジ
  （leaderboard はローカルから＝doc 通り）。エネルギー/調整回数は未採用（最速が最も普遍的＝正直なスコープ）。
- チケット: T7B3 スコア指標＋表示（leaderboard はローカルから）。

### B-4. 予想モードの採点強化 ✅（pathDeviation の星採点で実装済み 2026-06-14）
- 既存 §9 予想（`predictedPath` vs `actualPath`、`pathDeviation`）を**スコア/フィードバック**に昇格。
  予想曲線と実測のズレを定量表示・段階評価。
- **→ `state/prediction.ts`（`pathDeviation`/`gradePrediction`）＋`PredictionScore`** で実装（★1–5＋平均ズレ m）。
- チケット: T7B4 予想スコアリング。

---

## 注意 / スコープ
- A 群は基本「表示のみ」で物理・決定論に触れない＝安全。再シム系（A-2）はコストに注意（上限 step）。
- B 群は進行システム（memory `progression-system-plan`）の延長。永続化は **progress のみ**の原則を厳守
  （world/liveSeries は絶対に永続化しない）。
- レポート機能（要件§11）はユーザーが不要と判断済み＝ここでも作らない。
