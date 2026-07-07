"""progression-config.json と stage 進行メタの編集。"""
from __future__ import annotations

from typing import Any, Optional

from . import bridge, model, paths, registry
from .progression import LEVER_KEYS


# --------------------------------------------------------------- config I/O
# progression-config.json は upgrade オブジェクトを 1 行で読みたいので、stage の
# data よりも広い inline 予算で保存する (全 leaf オブジェクトが inline に収まる)。
CONFIG_WIDTH = 200


def load_config() -> dict:
    return model.load_json(paths.CONFIG_PATH)


def save_config(cfg: dict) -> None:
    model.dump_json(paths.CONFIG_PATH, cfg, width=CONFIG_WIDTH)


# progression-config の upgrade は4種: 識別フィールドちょうど1つで形が決まる。
#   cap 上限   : cap(既知) + value(数値)
#   feature 解放: feature(文字列)
#   object 解放: object(文字列)
#   lever 解放 : editable(既知のレバー)   ← 今回追加。cap/value は持たない。
_UPGRADE_KINDS = ("cap", "feature", "object", "editable")


def _validate_upgrade(u: dict, allowed_caps: set) -> list[str]:
    """1つの upgrade の妥当性チェック。種別は識別フィールドで判定する。"""
    errs: list[str] = []
    uid = u.get("id", "?")
    for f in ("id", "label", "cost"):
        if f not in u:
            errs.append(f"upgrade {uid!r} に必須フィールド {f!r} がありません")
    if "cost" in u and not isinstance(u.get("cost"), (int, float)):
        errs.append(f"upgrade {uid!r} の cost が数値ではありません")

    kinds = [k for k in _UPGRADE_KINDS if k in u]
    if not kinds:
        errs.append(f"upgrade {uid!r} は cap/feature/object/editable のいずれかが必要です")
    elif len(kinds) > 1:
        errs.append(f"upgrade {uid!r} は cap/feature/object/editable のうち1つだけにしてください (現在: {kinds})")

    if "cap" in u:
        if u.get("cap") not in allowed_caps:
            errs.append(f"upgrade {uid!r} の cap {u.get('cap')!r} が未知 (有効: {sorted(allowed_caps)})")
        if not isinstance(u.get("value"), (int, float)):
            errs.append(f"upgrade {uid!r} の value が数値ではありません")
    if "feature" in u and not isinstance(u.get("feature"), str):
        errs.append(f"upgrade {uid!r} の feature が文字列ではありません")
    if "object" in u and not isinstance(u.get("object"), str):
        errs.append(f"upgrade {uid!r} の object が文字列ではありません")
    if "editable" in u and u.get("editable") not in LEVER_KEYS:
        errs.append(f"upgrade {uid!r} の editable {u.get('editable')!r} が未知のレバー (有効: {LEVER_KEYS})")
    if "godTool" in u and not isinstance(u.get("godTool"), bool):
        errs.append(f"upgrade {uid!r} の godTool は真偽値で指定してください")
    return errs


def validate_config(cfg: dict) -> list[str]:
    """GUI から渡された設定全体の妥当性チェック。エラー文字列のリストを返す (空=OK)。

    既知の cap/bounds キー集合は *現在ディスク上の* config から導出し (構造を不変に保つ)、
    レバーキーは progression.LEVER_KEYS と照合する。
    """
    errs: list[str] = []
    if not isinstance(cfg, dict):
        return ["設定がオブジェクトではありません"]
    current = load_config()
    allowed_caps = set(current.get("initialCaps", {}))
    allowed_bounds = set(current.get("fixedBounds", {}))

    for k in cfg.get("initialEditables", []) or []:
        if k not in LEVER_KEYS:
            errs.append(f"未知のレバー initialEditables: {k!r}")
    for k in (cfg.get("initialCaps") or {}):
        if k not in allowed_caps:
            errs.append(f"未知の cap: {k!r} (有効: {sorted(allowed_caps)})")
    for k in (cfg.get("fixedBounds") or {}):
        if k not in allowed_bounds:
            errs.append(f"未知の境界: {k!r} (有効: {sorted(allowed_bounds)})")

    dcc = cfg.get("defaultClearCoins")
    if dcc is not None and (not isinstance(dcc, (int, float)) or dcc < 0):
        errs.append("defaultClearCoins は 0 以上の数値で指定してください")

    ids: set = set()
    for u in cfg.get("upgrades", []) or []:
        errs.extend(_validate_upgrade(u, allowed_caps))
        ids.add(u.get("id"))
    for u in cfg.get("upgrades", []) or []:
        req = u.get("requires")
        if req not in (None, "", "—") and req not in ids:
            errs.append(f"upgrade {u.get('id')!r} の requires {req!r} が実在しません")
    return errs


def config_set(cfg: dict) -> list[str]:
    """検証 → 通れば保存。エラーリストを返す (空=保存済み)。"""
    errs = validate_config(cfg)
    if not errs:
        save_config(cfg)
    return errs


def _coerce(val: str) -> Any:
    """文字列 -> int/float/str。"""
    try:
        return int(val)
    except ValueError:
        pass
    try:
        return float(val)
    except ValueError:
        return val


def parse_kv(pairs: list[str]) -> dict:
    out: dict[str, Any] = {}
    for p in pairs:
        if "=" not in p:
            raise ValueError(f"key=value 形式で指定してください: {p!r}")
        k, v = p.split("=", 1)
        out[k.strip()] = _coerce(v.strip())
    return out


# --------------------------------------------------------------- shop
def shop_set(cfg: dict, up_id: str, fields: dict) -> None:
    for u in cfg.setdefault("upgrades", []):
        if u.get("id") == up_id:
            u.update(fields)
            return
    raise ValueError(f"upgrade '{up_id}' が見つかりません")


def shop_add(cfg: dict, fields: dict) -> None:
    # Four product shapes, by discriminant (id/label/cost always required):
    #   cap 上限(cap+value) / feature 解放(feature) / object 解放(object) / lever 解放(editable)。
    present = [k for k in _UPGRADE_KINDS if k in fields]
    if len(present) != 1:
        raise ValueError(
            f"商品は cap/feature/object/editable のいずれか1つが必要です (現在: {present})"
        )
    required = {"id", "label", "cost"} | ({"cap", "value"} if "cap" in fields else set())
    missing = required - set(fields)
    if missing:
        raise ValueError(f"不足フィールド: {sorted(missing)} (必須: {sorted(required)})")
    cfg.setdefault("upgrades", []).append(fields)


def shop_remove(cfg: dict, up_id: str) -> None:
    ups = cfg.setdefault("upgrades", [])
    cfg["upgrades"] = [u for u in ups if u.get("id") != up_id]
    if len(cfg["upgrades"]) == len(ups):
        raise ValueError(f"upgrade '{up_id}' が見つかりません")


# --------------------------------------------------------------- caps / bounds
def caps_set(cfg: dict, kv: dict) -> None:
    caps = cfg.setdefault("initialCaps", {})
    for k, v in kv.items():
        if k not in caps:
            raise ValueError(f"未知の cap '{k}' (有効: {sorted(caps)})")
        caps[k] = v


def bounds_set(cfg: dict, kv: dict) -> None:
    bounds = cfg.setdefault("fixedBounds", {})
    for k, v in kv.items():
        if k not in bounds:
            raise ValueError(f"未知の境界 '{k}' (有効: {sorted(bounds)})")
        bounds[k] = v


# --------------------------------------------------------------- stage meta
def edit_stage(
    stage_id: int,
    *,
    requires: Optional[str] = None,
    reward_obs: Optional[int] = None,
    add_editable: Optional[list[str]] = None,
    lock: Optional[list[str]] = None,
    required: Optional[list[str]] = None,
    obs: Optional[int] = None,
    coins: Optional[dict[str, int]] = None,
) -> dict:
    """ステージ JSON の進行メタを書き換え → bridge.validate。{ok, errors?} を返す。"""
    found = registry.find_stage(stage_id)
    if not found:
        raise ValueError(f"ステージ {stage_id} が見つかりません")
    data, path = found["data"], found["path"]

    if requires is not None:
        if requires.lower() in ("none", "null", "-"):
            data.pop("requires", None)
        else:
            data["requires"] = int(requires)

    if obs is not None:
        data["observationLevel"] = obs

    if reward_obs is not None or add_editable is not None:
        reward = data.setdefault("reward", {})
        if reward_obs is not None:
            reward["observationLevel"] = reward_obs
        if add_editable is not None:
            _check_levers(add_editable)
            reward["addEditable"] = add_editable

    if lock is not None:
        _check_levers(lock)
        data["lockedEditable"] = lock

    if required is not None:
        _check_levers(required)
        data["requiredEditables"] = required

    if coins:
        goals = data.get("extraGoals") or []
        for gid, amount in coins.items():
            g = next((g for g in goals if g.get("id") == gid), None)
            if g is None:
                raise ValueError(f"S{stage_id} にエクストラ目標 '{gid}' がありません")
            g["coins"] = amount

    res = bridge.validate(data)
    if res.get("ok"):
        model.dump_json(path, data)
    return res


def _check_levers(keys: list[str]) -> None:
    bad = [k for k in keys if k not in LEVER_KEYS]
    if bad:
        raise ValueError(f"未知のレバー: {bad} (有効: {LEVER_KEYS})")
