"""リポジトリ内の重要パスの解決。"""
from __future__ import annotations

from pathlib import Path

# このファイル: tools/petools/paths.py -> parents[2] がリポジトリルート。
REPO = Path(__file__).resolve().parents[2]
TOOLS = REPO / "tools"
DATA_DIR = REPO / "src" / "stages" / "data"
CONFIG_PATH = REPO / "src" / "state" / "progression-config.json"
STAGE_CLI = REPO / "scripts" / "stage-cli.ts"
VITE_NODE = REPO / "node_modules" / ".bin" / "vite-node"


def stage_path_for_id(stage_id: int) -> Path:
    """新規/既定のステージファイル名 (stageN.json)。"""
    return DATA_DIR / f"stage{stage_id}.json"
