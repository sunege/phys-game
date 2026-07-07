"""pe コマンドのエントリ (argparse)。"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from typing import Any, Optional

from . import bridge, dashboard, paths, registry, tunables
from . import progression as prog


# --------------------------------------------------------------- helpers
def _emit(obj: Any) -> None:
    """GUI ブリッジ向けに結果を 1 行 JSON で stdout に出す。"""
    print(json.dumps(obj, ensure_ascii=False))


def _resolve_target(target: str) -> dict:
    """stage id / JSON ファイルパス / '-'(stdin) からステージデータを得る。"""
    if target == "-":
        return json.loads(sys.stdin.read())
    p = Path(target)
    if p.exists():
        from . import model
        return model.load_json(p)
    if target.isdigit():
        found = registry.find_stage(int(target))
        if not found:
            raise SystemExit(f"ステージ {target} が見つかりません")
        return found["data"]
    raise SystemExit(f"ターゲット '{target}' はファイルでも stage id でもありません")


def _print_solve(report: dict) -> None:
    print(f"  combos={report.get('combos')} truncated={report.get('truncated')}")
    for t in report.get("targets", []):
        mark = "✓" if t.get("solved") else "✗"
        print(f"  {mark} {t.get('label')} (該当 {t.get('count')} 通り)")
        if not t.get("solved"):
            print("     ↑ この粗いサンプリングでは解が見つかりませんでした (解が狭い可能性)")


# --------------------------------------------------------------- commands
def cmd_list(args) -> int:
    for s in registry.list_stages():
        d = s["data"]
        req = d.get("requires", "—")
        reward = d.get("reward") or {}
        rbits = []
        if reward.get("observationLevel"):
            rbits.append(f"観Lv→{reward['observationLevel']}")
        rbits += [f"+{k}" for k in reward.get("addEditable", []) or []]
        print(f"S{d.get('id'):<3} {d.get('title', ''):<10} req={req!s:<4} "
              f"観Lv{d.get('observationLevel')}  {' '.join(rbits)}")
    return 0


def cmd_dashboard(args) -> int:
    stages = registry.stage_datas()
    config = tunables.load_config()
    if getattr(args, "html", False):
        sys.stdout.write(dashboard.render_html(stages, config))
        return 0
    dashboard.render(stages, config)
    return 0


def cmd_health(args) -> int:
    """pe が起動できたか + rich / vite-node の有無を JSON で返す (GUI 用)。"""
    _emit({"ok": True, "rich": dashboard._HAS_RICH, "viteNode": paths.VITE_NODE.exists()})
    return 0


def cmd_save(args) -> int:
    """StageData(stdin/ファイル) を検証して data/ へ保存。--json で機械可読出力。"""
    res = registry.import_stage(args.source or "-", None, args.id, args.solve)
    if args.json:
        _emit(res)
        return 0 if res.get("ok") else 1
    if not res.get("ok"):
        print(f"✗ 保存失敗 ({res.get('stage')}):")
        for e in res.get("errors", []):
            print(f"  - {e}")
        return 1
    verb = "上書き" if res.get("overwrote") else "新規作成"
    print(f"✓ {verb}  S{res['id']} {res.get('title')}  → {res['path']}")
    if res.get("solve"):
        print("可解性:")
        _print_solve(res["solve"])
    return 0


def cmd_delete(args) -> int:
    """ステージ JSON を削除し、後続の requires をチェーン修復。--json で機械可読。"""
    res = registry.delete_stage(args.id)
    if getattr(args, "json", False):
        _emit(res)
        return 0 if res.get("ok") else 1
    if not res.get("ok"):
        print("✗ 削除失敗:")
        for e in res.get("errors", []):
            print(f"  - {e}")
        return 1
    print(f"✓ 削除  S{res['id']} {res.get('title')}  → {res['path']}")
    if res.get("repointed"):
        tail = "ルート化" if res.get("requires") is None else f"S{res['requires']}"
        print(f"  前提を再接続: {res['repointed']} → {tail}")
    return 0


def cmd_config(args) -> int:
    if args.action == "get":
        _emit(tunables.load_config())
        return 0
    raw = sys.stdin.read() if args.source in (None, "-") else Path(args.source).read_text("utf-8")
    cfg = json.loads(raw)
    errs = tunables.config_set(cfg)
    if args.json:
        _emit({"ok": not errs, "errors": errs})
    elif errs:
        print("✗ 設定エラー (保存しませんでした):")
        for e in errs:
            print(f"  - {e}")
    else:
        print("✓ progression-config.json を保存")
    return 0 if not errs else 1


def cmd_validate(args) -> int:
    res = bridge.validate(_resolve_target(args.target))
    if res.get("ok"):
        print(f"✓ OK  S{res.get('id')} {res.get('title')}")
        return 0
    print("✗ 検証エラー:")
    for e in res.get("errors", []):
        print(f"  - {e}")
    return 1


def cmd_solve(args) -> int:
    res = bridge.solve(_resolve_target(args.target))
    if getattr(args, "json", False):
        _emit(res)
        return 0 if res.get("ok") else 1
    if not res.get("ok"):
        print("✗ 検証エラー:")
        for e in res.get("errors", []):
            print(f"  - {e}")
        return 1
    print(f"可解性スイープ S{res.get('id')}:")
    _print_solve(res.get("report", {}))
    return 0


def cmd_import(args) -> int:
    res = registry.import_stage(args.source, args.token, args.id, args.solve)
    if not res.get("ok"):
        print(f"✗ 取り込み失敗 ({res.get('stage')}):")
        for e in res.get("errors", []):
            print(f"  - {e}")
        return 1
    verb = "上書き" if res.get("overwrote") else "新規作成"
    print(f"✓ {verb}  S{res['id']} {res.get('title')}  → {res['path']}")
    if res.get("solve"):
        print("可解性:")
        _print_solve(res["solve"])
    return 0


def cmd_edit(args) -> int:
    coins = tunables.parse_kv(args.coins) if args.coins else None
    res = tunables.edit_stage(
        args.id,
        requires=args.requires,
        reward_obs=args.reward_obs,
        add_editable=args.add_editable,
        lock=args.lock,
        required=args.required,
        obs=args.obs,
        coins=coins,
    )
    if getattr(args, "json", False):
        _emit(res)
        return 0 if res.get("ok") else 1
    if res.get("ok"):
        print(f"✓ 更新 S{args.id} を保存・検証OK")
        return 0
    print("✗ 検証エラー (保存しませんでした):")
    for e in res.get("errors", []):
        print(f"  - {e}")
    return 1


def cmd_shop(args) -> int:
    cfg = tunables.load_config()
    if args.action == "list":
        for u in cfg.get("upgrades", []):
            print(f"  {u.get('id'):14} {u.get('cost'):>3}c  {u.get('cap')}→{u.get('value')}"
                  f"  前提={u.get('requires', '—')}  {u.get('label', '')}")
        return 0
    if args.action == "set":
        up_id, kv = args.rest[0], tunables.parse_kv(args.rest[1:])
        tunables.shop_set(cfg, up_id, kv)
    elif args.action == "add":
        tunables.shop_add(cfg, tunables.parse_kv(args.rest))
    elif args.action == "remove":
        tunables.shop_remove(cfg, args.rest[0])
    tunables.save_config(cfg)
    print(f"✓ progression-config.json を更新 (shop {args.action})")
    return 0


def cmd_caps(args) -> int:
    cfg = tunables.load_config()
    tunables.caps_set(cfg, tunables.parse_kv(args.rest))
    tunables.save_config(cfg)
    print("✓ 初期 caps を更新")
    return 0


def cmd_bounds(args) -> int:
    cfg = tunables.load_config()
    tunables.bounds_set(cfg, tunables.parse_kv(args.rest))
    tunables.save_config(cfg)
    print("✓ 固定境界を更新")
    return 0


def cmd_check(args) -> int:
    vitest = paths.REPO / "node_modules" / ".bin" / "vitest"
    files = [
        "src/state/progression-chain.test.ts",
        "src/stages/stages.test.ts",
        "src/stages/extra-goals.test.ts",
    ]
    print("→ vitest run (進行チェーン / ステージ解 / エクストラ目標)…")
    proc = subprocess.run([str(vitest), "run", *files], cwd=str(paths.REPO))
    code = proc.returncode

    if args.solve:
        print("\n→ 全ステージの可解性スイープ…")
        for s in registry.stage_datas():
            res = bridge.solve(s)
            report = res.get("report", {})
            main = next((t for t in report.get("targets", []) if t.get("id") == "main"), None)
            ok = main and main.get("solved")
            print(f"  {'✓' if ok else '✗'} S{s.get('id')} {s.get('title')}")
            if not ok:
                code = 1
    return code


# --------------------------------------------------------------- parser
def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="pe", description="Physics Explorer ステージ/進行ツール")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("list", help="登録ステージ一覧").set_defaults(func=cmd_list)

    db = sub.add_parser("dashboard", help="解放ツリー/コイン/上限ストア/検証を表示")
    db.add_argument("--html", action="store_true", help="rich HTML を stdout に出力 (GUI 埋め込み用)")
    db.set_defaults(func=cmd_dashboard)

    sub.add_parser("health", help="pe が動くか / rich・vite-node の有無 (JSON)").set_defaults(func=cmd_health)

    v = sub.add_parser("validate", help="構造検証 (TS bridge)")
    v.add_argument("target", help="stage id / JSON ファイル / '-'(stdin)")
    v.set_defaults(func=cmd_validate)

    s = sub.add_parser("solve", help="可解性スイープ (TS bridge)")
    s.add_argument("target", help="stage id / JSON ファイル / '-'(stdin)")
    s.add_argument("--json", action="store_true", help="結果を JSON で出力")
    s.set_defaults(func=cmd_solve)

    sv = sub.add_parser("save", help="StageData を検証して data/ へ保存 (stdin/ファイル)")
    sv.add_argument("source", nargs="?", help="JSON ファイル (省略時は stdin '-')")
    sv.add_argument("--id", type=int, help="ステージ id を明示 (省略時は doc.id か自動採番)")
    sv.add_argument("--solve", action="store_true", help="保存後に可解性を確認")
    sv.add_argument("--json", action="store_true", help="結果を JSON で出力")
    sv.set_defaults(func=cmd_save)

    dl = sub.add_parser("delete", help="ステージを削除しチェーン(requires)を修復")
    dl.add_argument("id", type=int)
    dl.add_argument("--json", action="store_true", help="結果を JSON で出力")
    dl.set_defaults(func=cmd_delete)

    cf = sub.add_parser("config", help="progression-config.json 全体を読/書")
    cf.add_argument("action", choices=["get", "set"])
    cf.add_argument("source", nargs="?", help="set: JSON ファイル (省略時は stdin '-')")
    cf.add_argument("--json", action="store_true", help="結果を JSON で出力")
    cf.set_defaults(func=cmd_config)

    im = sub.add_parser("import", help="GUI エクスポート/共有トークンを取り込み登録")
    im.add_argument("source", nargs="?", help="JSON ファイル (--token 指定時は省略)")
    im.add_argument("--token", help="共有リンクの base64url トークン")
    im.add_argument("--id", type=int, help="ステージ id を明示 (省略時は自動採番/維持)")
    im.add_argument("--solve", action="store_true", help="取り込み後に可解性を確認")
    im.set_defaults(func=cmd_import)

    e = sub.add_parser("edit", help="ステージの進行メタを編集")
    e.add_argument("id", type=int)
    e.add_argument("--requires", help="前提ステージ id (none で解除)")
    e.add_argument("--reward-obs", type=int, dest="reward_obs", help="報酬: 観測Lv")
    e.add_argument("--add-editable", nargs="*", dest="add_editable", help="報酬: 解放レバー (置換)")
    e.add_argument("--lock", nargs="*", help="lockedEditable (置換)")
    e.add_argument("--required", nargs="*", help="requiredEditables (置換)")
    e.add_argument("--obs", type=int, help="このステージの観測Lv")
    e.add_argument("--coins", nargs="*", help="エクストラ目標コイン goalId=N")
    e.add_argument("--json", action="store_true", help="結果を JSON で出力")
    e.set_defaults(func=cmd_edit)

    sh = sub.add_parser("shop", help="能力上限ストア(UPGRADES)を編集")
    sh.add_argument("action", choices=["list", "set", "add", "remove"])
    sh.add_argument("rest", nargs="*", help="set: <id> k=v…  add: k=v…  remove: <id>")
    sh.set_defaults(func=cmd_shop)

    c = sub.add_parser("caps", help="初期 caps を編集")
    c.add_argument("action", choices=["set"])
    c.add_argument("rest", nargs="*", help="例: gravityMax=3 velocityMax=12")
    c.set_defaults(func=cmd_caps)

    b = sub.add_parser("bounds", help="固定境界を編集")
    b.add_argument("action", choices=["set"])
    b.add_argument("rest", nargs="*", help="例: chargeAbsMax=6 ropeLenMax=10")
    b.set_defaults(func=cmd_bounds)

    ch = sub.add_parser("check", help="権威ある検証 (vitest)")
    ch.add_argument("--solve", action="store_true", help="全ステージの可解性も確認")
    ch.set_defaults(func=cmd_check)

    return p


def main(argv: Optional[list[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except (bridge.BridgeError, ValueError) as e:
        print(f"エラー: {e}", file=sys.stderr)
        return 2
