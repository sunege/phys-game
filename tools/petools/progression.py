"""
進行データ(stage*.json + progression-config.json)から、解放DAG・コイン経済・レバー解放順・
観測Lvチェーンを構築し、progression-chain.test.ts のインバリアントを Python で軽量ミラーする。

これは at-a-glance 用。権威ある検証は `pe check`(= vitest) が担う。
"""
from __future__ import annotations

from typing import Any, Optional

# resolveEditable の形 (EditableKey) を反映。types.ts と手動同期 (表示用ツールなので可)。
LEVER_KEYS = [
    "gravity", "friction", "drag", "mass", "restitution", "charge",
    "springK", "ropeLength", "slopeAngle", "electricField", "magneticField", "fieldZone",
    "initialPosition", "initialVelocity",
]

LEVER_LABELS = {
    "gravity": "重力", "friction": "摩擦", "drag": "空気抵抗", "mass": "質量",
    "restitution": "反発", "charge": "電荷", "springK": "バネ定数", "ropeLength": "糸の長さ",
    "slopeAngle": "斜面の角度",
    "electricField": "電場", "magneticField": "磁場", "fieldZone": "場ゾーン",
    "initialPosition": "初期位置", "initialVelocity": "初速度",
}

# ② per-object レバー: 対応オブジェクトが無いと無意味ゆえ解放ゲート不要 = デフォルト編集可(initialEditables)・非売。
PER_OBJECT_LEVERS = ["springK", "ropeLength", "slopeAngle", "fieldZone"]

# progression-config に defaultClearCoins が無い場合の保険 (state/progress.ts と一致)。
DEFAULT_CLEAR_COINS_FALLBACK = 5

OBS_LABELS = {1: "位置", 2: "速度", 3: "加速度", 4: "力", 5: "エネルギー"}
BASE_OBSERVATION_LEVEL = 1


def unlock_order(stages: list[dict]) -> list[dict]:
    """requires によるトポロジカル順。グラフが壊れていれば部分順 (未到達を呼び出し側が検出)。"""
    cleared: set[int] = set()
    order: list[dict] = []
    advanced = True
    while len(order) < len(stages) and advanced:
        advanced = False
        for s in stages:
            sid = s.get("id")
            if sid in cleared:
                continue
            req = s.get("requires")
            if req is None or req in cleared:
                order.append(s)
                cleared.add(sid)
                advanced = True
    return order


def children_map(stages: list[dict]) -> dict[Optional[int], list[dict]]:
    """requires -> 子ステージ列 (None キー = ルート)。"""
    out: dict[Optional[int], list[dict]] = {}
    for s in sorted(stages, key=lambda s: s.get("id", 0)):
        out.setdefault(s.get("requires"), []).append(s)
    return out


def coin_economy(stages: list[dict]) -> dict:
    """各ステージのエクストラ目標と総獲得可能コイン。"""
    rows = []
    total = 0
    for s in sorted(stages, key=lambda s: s.get("id", 0)):
        goals = s.get("extraGoals") or []
        if not goals:
            continue
        subtotal = sum(int(g.get("coins", 0)) for g in goals)
        total += subtotal
        rows.append({
            "id": s.get("id"), "title": s.get("title"),
            "goals": [{"id": g.get("id"), "label": g.get("label"),
                       "coins": g.get("coins", 0),
                       "cond": describe_condition(g.get("condition", {}))} for g in goals],
            "subtotal": subtotal,
        })
    return {"rows": rows, "total": total}


def lever_products(config: dict) -> dict[str, dict]:
    """editable を持つショップ商品 (①購入レバー) を lever -> product で。"""
    return {u["editable"]: u for u in config.get("upgrades", []) if u.get("editable")}


def teaching_stages_for(lever: str, stages: list[dict]) -> list[int]:
    """そのレバーを requiredEditables に持つステージ id (= そのレバーを教えるステージ)。
    解禁ステージはここから動的導出する (state/progress.ts の teachingStagesFor と対応)。"""
    return [s.get("id") for s in stages if lever in (s.get("requiredEditables") or [])]


def canonical_teaching_stage(lever: str, stages: list[dict],
                             order: Optional[list[dict]] = None) -> Optional[int]:
    """解禁を告知/表示する代表ステージ = 解放順で最早の教えるステージ (近似: unlock_order 位置)。"""
    order = order if order is not None else unlock_order(stages)
    pos = {s.get("id"): i for i, s in enumerate(order)}
    ts = teaching_stages_for(lever, stages)
    if not ts:
        return None
    return min(ts, key=lambda sid: pos.get(sid, 10 ** 9))


def lever_release_map(stages: list[dict], config: dict) -> list[dict]:
    """レバー解放マップ: 各レバーの分類 / 教えるステージ / 購入解禁ステージ / 価格 / 整合警告。
    解禁は requiredEditables から動的導出 (config に解禁ステージはハードコードしない)。"""
    base = set(config.get("initialEditables", []))
    products = lever_products(config)
    order = unlock_order(stages)
    rows: list[dict] = []
    for k in LEVER_KEYS:
        is_base = k in base
        prod = products.get(k)
        warn = ""
        if prod is not None:
            category = "購入(god-tool)" if prod.get("godTool") else "①購入"
            teach = canonical_teaching_stage(k, stages, order)
            cost = prod.get("cost")
            if teach is None:
                warn = "教えるステージ無し(アンカー漏れ)"
            if is_base:
                warn = (warn + " base重複").strip()
        elif is_base:
            category = "②デフォルト" if k in PER_OBJECT_LEVERS else "初期所有"
            teach, cost = None, None
        else:
            category, teach, cost = "—", None, None
            warn = "未配線(base/商品どちらにも無い)"
        rows.append({
            "key": k, "label": LEVER_LABELS.get(k, k), "category": category,
            "teach": teach, "cost": cost, "warn": warn,
        })
    return rows


def shop_total_cost(config: dict) -> int:
    return sum(int(u.get("cost", 0)) for u in config.get("upgrades", []))


def upgrade_category(u: dict) -> str:
    if u.get("godTool"):
        return "god-tool"
    if u.get("editable"):
        return "レバー"
    if u.get("cap"):
        return "上限cap"
    if u.get("feature"):
        return "ツール"
    if u.get("object"):
        return "配置object"
    return "その他"


def default_clear_coins(config: dict) -> int:
    return int(config.get("defaultClearCoins", DEFAULT_CLEAR_COINS_FALLBACK))


def clear_coins_for(stage: dict, config: dict) -> int:
    """初回クリア報酬コイン (reward.coins 指定 or defaultClearCoins)。"""
    r = stage.get("reward") or {}
    return int(r["coins"]) if r.get("coins") is not None else default_clear_coins(config)


def economy(stages: list[dict], config: dict) -> dict:
    """供給(クリア+エクストラ) vs 需要(種別別) と、解放順に沿った累積コイン曲線。
    供給はステージ数に自動連動、需要は config 手入力。god-tool は別集計(仮価格・終盤で確定)。"""
    order = unlock_order(stages)  # プレイヤーの旅路順 (近似)
    clear = sum(clear_coins_for(s, config) for s in stages)
    extra = coin_economy(stages)["total"]
    supply = clear + extra

    demand: dict[str, int] = {}
    for u in config.get("upgrades", []):
        demand[upgrade_category(u)] = demand.get(upgrade_category(u), 0) + int(u.get("cost", 0))
    demand_total = sum(demand.values())
    god = demand.get("god-tool", 0)
    demand_real = demand_total - god  # god-tool は仮価格なので余剰計算から分離

    cum: list[dict] = []
    running = 0
    for s in order:
        running += clear_coins_for(s, config)
        running += sum(int(g.get("coins", 0)) for g in (s.get("extraGoals") or []))
        cum.append({"id": s.get("id"), "title": s.get("title"), "cumulative": running})

    return {
        "clear": clear, "extra": extra, "supply": supply,
        "demand": demand, "demand_total": demand_total,
        "demand_real": demand_real, "god_tool": god,
        "surplus_real": supply - demand_real, "surplus_total": supply - demand_total,
        "cumulative": cum,
    }


def describe_condition(cond: dict) -> str:
    """ExtraGoalCondition を日本語テキストに。"""
    if not isinstance(cond, dict):
        return str(cond)
    kind = cond.get("kind")
    simple = {
        "initSpeedAtMost": "初速 ≤ {value}",
        "initSpeedAtLeast": "初速 ≥ {value}",
        "gravityAtMost": "重力 ≤ {value}",
        "gravityAtLeast": "重力 ≥ {value}",
        "frictionAtMost": "摩擦 ≤ {value}",
        "frictionAtLeast": "摩擦 ≥ {value}",
        "durationAtMost": "所要 ≤ {value}s",
        "durationAtLeast": "所要 ≥ {value}s",
    }
    if kind in simple:
        return simple[kind].format(value=cond.get("value"))
    if kind == "range":
        m = LEVER_LABELS.get(cond.get("metric"), cond.get("metric"))
        lo, hi = cond.get("min"), cond.get("max")
        if lo is not None and hi is not None:
            return f"{lo} ≤ {m} ≤ {hi}"
        if lo is not None:
            return f"{m} ≥ {lo}"
        if hi is not None:
            return f"{m} ≤ {hi}"
        return f"{m} (範囲)"
    if kind == "and":
        return " かつ ".join(describe_condition(c) for c in cond.get("of", []))
    return str(kind)


def invariants(stages: list[dict], config: dict) -> list[dict]:
    """progression-chain.test.ts の軽量ミラー。[{name, ok, detail}]。"""
    results: list[dict] = []

    def add(name: str, ok: bool, detail: str = ""):
        results.append({"name": name, "ok": ok, "detail": detail})

    ids = [s.get("id") for s in stages]
    add("ステージidが一意", len(set(ids)) == len(ids) and len(ids) > 0,
        "" if len(set(ids)) == len(ids) else f"重複: {[i for i in ids if ids.count(i) > 1]}")

    idset = set(ids)
    dangling = [s.get("id") for s in stages
                if s.get("requires") is not None and s.get("requires") not in idset]
    add("requires が実在", not dangling, f"未解決: {dangling}" if dangling else "")

    order = unlock_order(stages)
    reachable = {s.get("id") for s in order}
    unreachable = [i for i in ids if i not in reachable]
    add("DAG非循環・全到達", not unreachable, f"未到達(循環/dangling): {unreachable}" if unreachable else "")

    base = set(config.get("initialEditables", []))
    products = lever_products(config)
    product_keys = set(products)

    # base と購入レバーは排他 (デフォルト所有か購入かのどちらか)。
    overlap = sorted(base & product_keys)
    add("base と購入レバーが排他", not overlap,
        f"重複: {[LEVER_LABELS.get(k, k) for k in overlap]}" if overlap else "")

    # 全レバーが base か購入のどちらかで到達できる。
    missing = [k for k in LEVER_KEYS if k not in base and k not in product_keys]
    add("全レバーが base/購入で到達", not missing,
        f"未配線: {[LEVER_LABELS.get(k, k) for k in missing]}" if missing else "")

    # ② per-object レバーはデフォルト編集可 (initialEditables) かつ非売。
    po_bad = [k for k in PER_OBJECT_LEVERS if k not in base or k in product_keys]
    add("per-objectレバーはデフォルト・非売", not po_bad,
        f"違反: {[LEVER_LABELS.get(k, k) for k in po_bad]}" if po_bad else "")

    # 購入レバーは requiredEditables アンカー(教えるステージ)を持つ。
    # これが restitution のアンカー漏れ等を赤で知らせる check。
    no_anchor = [k for k in product_keys if not teaching_stages_for(k, stages)]
    add("購入レバーに教えるステージ(アンカー)", not no_anchor,
        f"アンカー漏れ: {[LEVER_LABELS.get(k, k) for k in no_anchor]}" if no_anchor else "")

    # 必須レバー(requiredEditables) は同じステージで lock されない (= 必ず無償で編集可)。
    req_lock = []
    for s in stages:
        locked = set(s.get("lockedEditable") or [])
        for k in (s.get("requiredEditables") or []):
            if k in locked:
                req_lock.append(f"S{s.get('id')}:{LEVER_LABELS.get(k, k)}")
    add("必須レバーは無償 (required ∩ locked = 空)", not req_lock,
        f"衝突: {req_lock}" if req_lock else "")

    top = BASE_OBSERVATION_LEVEL
    bad_obs = []
    for s in stages:
        lv = (s.get("reward") or {}).get("observationLevel")
        if lv is not None:
            if lv < 1 or lv > 5:
                bad_obs.append((s.get("id"), lv))
            top = max(top, lv)
    add("観測Lv報酬が1–5・最終的にLv5到達", not bad_obs and top == 5,
        f"範囲外:{bad_obs} 最大:{top}" if (bad_obs or top != 5) else "")

    return results
