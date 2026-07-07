"""
TS bridge (scripts/stage-cli.ts) の呼び出し。物理エンジン・構造検証・可解性ソルバは
すべて TypeScript 側が真実の源 — ここでは subprocess で呼び、JSON を解析するだけ。

npm の実行バナーが stdout を汚すため、`npm run` ではなく node_modules/.bin/vite-node を
直接起動する。さらに防御的に「最後にパースできた JSON 行」を採用する。
"""
from __future__ import annotations

import json
import subprocess
from typing import Any, Optional

from . import paths


class BridgeError(RuntimeError):
    pass


def _parse_last_json(text: str) -> Optional[dict]:
    for line in reversed([ln for ln in text.splitlines() if ln.strip()]):
        try:
            return json.loads(line)
        except json.JSONDecodeError:
            continue
    return None


def _run(subcmd: str, data: Any) -> dict:
    if not paths.VITE_NODE.exists():
        raise BridgeError(
            "vite-node が見つかりません。リポジトリで `npm install` を実行してください。"
        )
    proc = subprocess.run(
        [str(paths.VITE_NODE), str(paths.STAGE_CLI), "--", subcmd, "-"],
        input=json.dumps(data, ensure_ascii=False),
        capture_output=True,
        text=True,
        cwd=str(paths.REPO),
    )
    result = _parse_last_json(proc.stdout)
    if result is None:
        raise BridgeError(
            f"bridge 出力を解析できません (exit {proc.returncode}).\n"
            f"--- stdout ---\n{proc.stdout.strip()}\n"
            f"--- stderr ---\n{proc.stderr.strip()}"
        )
    return result


def validate(data: Any) -> dict:
    """構造検証。{ok: True, id, title} か {ok: False, errors:[...]} を返す。"""
    return _run("validate", data)


def solve(data: Any) -> dict:
    """可解性スイープ。{ok: True, id, report: SolveReport} を返す (heuristic)。"""
    return _run("solve", data)
