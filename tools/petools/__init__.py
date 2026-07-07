"""
pe — Physics Explorer のステージ/進行オーケストレーションツール。

ジオメトリ作成は GUI エディタを温存しつつ、検証・可解性チェック・登録・進行メタ編集・
ダッシュボード・能力上限ストア調整を集約する。物理/構造検証は TypeScript の bridge
(`scripts/stage-cli.ts`) に委譲し、進行データ(stage*.json / progression-config.json)は
このツールが直接 read/write する。
"""
