"""ステージ JSON の列挙/読込/保存・採番・共有トークン復号・取り込み。"""
from __future__ import annotations

import base64
import json
import sys
from pathlib import Path
from typing import Any, Optional

from . import bridge, model, paths


def list_stages() -> list[dict]:
    """[{path, data}] を id 昇順で返す。壊れた JSON はスキップ。"""
    out: list[dict] = []
    for p in sorted(paths.DATA_DIR.glob("*.json")):
        try:
            data = model.load_json(p)
        except Exception:
            continue
        out.append({"path": p, "data": data})
    out.sort(key=lambda s: s["data"].get("id", 0))
    return out


def stage_datas() -> list[dict]:
    return [s["data"] for s in list_stages()]


def find_stage(stage_id: int) -> Optional[dict]:
    for s in list_stages():
        if s["data"].get("id") == stage_id:
            return s
    return None


def next_id() -> int:
    ids = [s["data"].get("id", 0) for s in list_stages()]
    return (max(ids) + 1) if ids else 1


def decode_token(token: str) -> dict:
    """share.ts と同形式 (base64url -> utf8 -> JSON)。?stage=... URL も受ける。"""
    token = token.strip()
    if "stage=" in token:
        token = token.split("stage=", 1)[1].split("&", 1)[0]
    pad = "=" * (-len(token) % 4)
    raw = base64.urlsafe_b64decode(token + pad)
    return json.loads(raw.decode("utf-8"))


def load_source(source: Optional[str], token: Optional[str]) -> dict:
    if token:
        return decode_token(token)
    if source == "-":  # stdin (GUI ブリッジが doc を流し込む経路)
        return json.loads(sys.stdin.read())
    if source:
        return model.load_json(source)
    raise ValueError("ステージのソース (ファイルパス または --token) を指定してください")


def delete_stage(stage_id: int) -> dict:
    """ステージ JSON を削除し、チェーンを修復して結果サマリを返す。

    挿入の逆操作: 削除対象を前提にしていた後続 (`requires == stage_id`) は、
    削除対象の前提 (`data.requires`、無ければルート化) へ付け替える。これで
    `prev → 対象 → next` が `prev → next` に繋ぎ直り、ぶら下がり requires が残らない。
    """
    target = find_stage(stage_id)
    if not target:
        return {"ok": False, "errors": [f"ステージ {stage_id} が見つかりません"]}
    new_req = target["data"].get("requires")  # 削除対象の前提 (None ならルート)

    repointed: list[int] = []
    for s in list_stages():
        d = s["data"]
        if d.get("id") == stage_id or d.get("requires") != stage_id:
            continue
        if new_req is None:
            d.pop("requires", None)
        else:
            d["requires"] = new_req
        model.dump_json(s["path"], d)
        repointed.append(d.get("id"))

    target["path"].unlink()
    return {
        "ok": True,
        "id": stage_id,
        "title": target["data"].get("title"),
        "path": str(target["path"]),
        "repointed": repointed,
        "requires": new_req,
    }


def import_stage(
    source: Optional[str],
    token: Optional[str],
    id_override: Optional[int],
    solve: bool,
) -> dict:
    """検証 → 採番 → src/stages/data/ へ保存。結果サマリの dict を返す。"""
    data = load_source(source, token)
    if id_override is not None:
        data["id"] = id_override
    elif "id" not in data or not isinstance(data.get("id"), int):
        data["id"] = next_id()

    res = bridge.validate(data)
    if not res.get("ok"):
        return {"ok": False, "stage": "validate", "errors": res.get("errors", [])}

    existing = find_stage(data["id"])
    dest = existing["path"] if existing else paths.stage_path_for_id(data["id"])
    model.dump_json(dest, data)

    summary: dict[str, Any] = {
        "ok": True,
        "id": data["id"],
        "title": data.get("title"),
        "path": str(dest),
        "overwrote": existing is not None,
    }
    if solve:
        summary["solve"] = bridge.solve(data).get("report")
    return summary
