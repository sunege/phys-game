"""JSON の読み書き。フォーマットは GUI エディタの toJson と揃える (indent=2, 非ASCIIそのまま)。"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any


def load_json(path: str | Path) -> Any:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


# data/*.json は GUI の full-expand ではなく、葉オブジェクトを 1 行にまとめた compact
# スタイルで手入れされている (例: `{ "x": 0, "y": 0.6 }`)。pe edit/import の差分を最小に
# 保つため、その style を再現する printer を使う。幅 WIDTH を超える容器だけ展開する。
WIDTH = 136


def compact_dumps(data: Any, indent: int = 2, width: int = WIDTH) -> str:
    sp = " " * indent

    def scalar(v: Any) -> str:
        return json.dumps(v, ensure_ascii=False)

    def inline(obj: Any) -> str:
        if isinstance(obj, dict):
            if not obj:
                return "{}"
            body = ", ".join(f"{scalar(k)}: {inline(v)}" for k, v in obj.items())
            return "{ " + body + " }"
        if isinstance(obj, list):
            return "[" + ", ".join(inline(v) for v in obj) + "]"
        return scalar(obj)

    def render(obj: Any, level: int, col: int, root: bool = False) -> str:
        if not isinstance(obj, (dict, list)):
            return scalar(obj)
        # Arrays of primitives are kept on one line regardless of width (the
        # curated style does this, e.g. long lockedEditable lists).
        if isinstance(obj, list) and all(not isinstance(v, (dict, list)) for v in obj):
            return inline(obj)
        flat = inline(obj)
        if not root and col + len(flat) <= width:
            return flat
        if not obj:  # empty but root: still inline-ish
            return flat
        pad = sp * (level + 1)
        if isinstance(obj, dict):
            parts = []
            for k, v in obj.items():
                key = scalar(k)
                parts.append(f"{pad}{key}: {render(v, level + 1, len(pad) + len(key) + 2)}")
            return "{\n" + ",\n".join(parts) + "\n" + sp * level + "}"
        parts = [f"{pad}{render(v, level + 1, len(pad))}" for v in obj]
        return "[\n" + ",\n".join(parts) + "\n" + sp * level + "]"

    return render(data, 0, 0, root=True)


def dump_json(path: str | Path, data: Any, width: int = WIDTH) -> None:
    """compact スタイル (既存 data/*.json と同形式) で末尾改行つき保存。"""
    with open(path, "w", encoding="utf-8") as f:
        f.write(compact_dumps(data, width=width) + "\n")


def to_json_str(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False)
