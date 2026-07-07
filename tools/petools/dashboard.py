"""rich でダッシュボードを描画 (rich 不在時はプレーンテキストにフォールバック)。"""
from __future__ import annotations

from typing import Any, Optional

from . import progression as prog
from . import paths

try:
    from rich.console import Console
    from rich.tree import Tree
    from rich.table import Table
    from rich.panel import Panel
    from rich import box
    _HAS_RICH = True
except ImportError:  # pragma: no cover - フォールバック経路
    _HAS_RICH = False


def _reward_text(stage: dict) -> str:
    # 編集レバーの解放は報酬ではなくショップ購入へ移行したので、報酬は観測Lv上昇のみ表示。
    r = stage.get("reward") or {}
    return f"観測Lv→{r['observationLevel']}" if r.get("observationLevel") else ""


def _node_label(stage: dict) -> str:
    sid = stage.get("id")
    title = stage.get("title", "")
    obs = stage.get("observationLevel", 1)
    reward = _reward_text(stage)
    locked = stage.get("lockedEditable") or []
    bits = [f"[bold]S{sid}[/bold] {title}", f"[dim]観Lv{obs}[/dim]"]
    if reward:
        bits.append(f"[green]{reward}[/green]")
    if locked:
        bits.append(f"[red]🔒{len(locked)}[/red]")
    return "  ".join(bits)


def render(stages: list[dict], config: dict) -> None:
    if _HAS_RICH:
        _render_rich(stages, config, Console())
    else:
        _render_plain(stages, config)


def render_html(stages: list[dict], config: dict) -> str:
    """ダッシュボードを自己完結 HTML 文字列で返す (GUI の iframe 埋め込み用)。"""
    if not _HAS_RICH:
        import html
        import io
        buf = io.StringIO()
        _print = print
        try:
            import builtins
            builtins.print = lambda *a, **k: _print(*a, file=buf)  # type: ignore[assignment]
            _render_plain(stages, config)
        finally:
            builtins.print = _print  # type: ignore[assignment]
        body = html.escape(buf.getvalue())
        return ("<!doctype html><meta charset=utf-8>"
                "<body style='background:#0b0f17;color:#e2e8f0;margin:0'>"
                f"<pre style='padding:16px;font-size:12px;white-space:pre-wrap'>{body}</pre>"
                "<p style='color:#fbbf24;padding:0 16px'>rich 未インストール: "
                "<code>tools/.venv</code> を作成すると整形版になります。</p></body>")
    import io
    # file=StringIO so recording captures the output without echoing it to stdout.
    console = Console(record=True, width=120, file=io.StringIO())
    _render_rich(stages, config, console)
    return console.export_html(inline_styles=True)


# ---------------------------------------------------------------- rich path
def _render_rich(stages: list[dict], config: dict, console: "Console") -> None:
    console.print()
    console.rule("[bold cyan]Physics Explorer — 進行ダッシュボード")

    # --- 解放ツリー (DAG) ---
    children = prog.children_map(stages)

    def attach(parent_tree, stage):
        node = parent_tree.add(_node_label(stage))
        for child in children.get(stage.get("id"), []):
            attach(node, child)

    tree = Tree("[bold]解放ツリー (requires)")
    for root in children.get(None, []):
        attach(tree, root)
    console.print(Panel(tree, title=f"ステージ {len(stages)} 枚", border_style="cyan"))

    # --- レバー解放マップ (分類/教えるS/価格/警告) ---
    rows = prog.lever_release_map(stages, config)
    lt = Table(title="レバー解放マップ (解禁は requiredEditables から動的導出)",
               box=box.SIMPLE, header_style="bold")
    lt.add_column("レバー")
    lt.add_column("分類")
    lt.add_column("教えるS", justify="right")
    lt.add_column("価格", justify="right", style="yellow")
    lt.add_column("警告", style="red")
    for r in rows:
        teach = f"S{r['teach']}" if r["teach"] is not None else "—"
        cost = str(r["cost"]) if r["cost"] is not None else "—"
        lt.add_row(r["label"], r["category"], teach, cost, r["warn"])
    console.print(lt)

    # --- 経済サマリ (供給 vs 需要) ---
    e = prog.economy(stages, config)
    et = Table(box=box.SIMPLE, show_header=False)
    et.add_column("k", style="dim")
    et.add_column("v")
    et.add_row("供給", f"{e['supply']}  (クリア {e['clear']} + エクストラ {e['extra']})")
    et.add_row("需要(god-tool除く)", f"{e['demand_real']}  "
               + ", ".join(f"{k}={v}" for k, v in e["demand"].items() if k != "god-tool"))
    et.add_row("god-tool(仮価格)", str(e["god_tool"]))
    surplus_style = "green" if e["surplus_real"] >= 0 else "red"
    et.add_row("余剰(god-tool除く)", f"[{surplus_style}]{e['surplus_real']}[/{surplus_style}]")
    console.print(Panel(et, title="経済サマリ — 供給はステージ追加で自動増・需要は手入力 (god-tool は終盤で確定)",
                        border_style="yellow"))

    # --- 累積コイン曲線 (解放順) ---
    cum = e["cumulative"]
    cumt = Table(title="累積コイン曲線 (解放順: そのステージまでに稼げる上限)",
                 box=box.SIMPLE, header_style="bold")
    cumt.add_column("S", justify="right")
    cumt.add_column("ステージ")
    cumt.add_column("累積", justify="right", style="yellow")
    for c in cum:
        cumt.add_row(str(c["id"]), c["title"], str(c["cumulative"]))
    console.print(cumt)

    # --- コイン経済 (エクストラ目標の内訳) ---
    econ = prog.coin_economy(stages)
    ct = Table(title=f"エクストラ目標の内訳 (合計 {econ['total']} コイン)", box=box.SIMPLE, header_style="bold")
    ct.add_column("S", justify="right")
    ct.add_column("目標")
    ct.add_column("条件")
    ct.add_column("コイン", justify="right", style="yellow")
    for row in econ["rows"]:
        for i, g in enumerate(row["goals"]):
            ct.add_row(str(row["id"]) if i == 0 else "", g["label"], g["cond"], str(g["coins"]))
    console.print(ct)

    # --- ショップ全商品 (種別別) ---
    st = Table(title=f"ショップ全商品 (全購入 {prog.shop_total_cost(config)} コイン / 供給 {e['supply']})",
               box=box.SIMPLE, header_style="bold")
    st.add_column("id")
    st.add_column("種別")
    st.add_column("ラベル")
    st.add_column("cost", justify="right", style="yellow")
    st.add_column("前提")
    for u in config.get("upgrades", []):
        st.add_row(u.get("id", ""), prog.upgrade_category(u), u.get("label", ""),
                   str(u.get("cost", "")), u.get("requires", "—"))
    console.print(st)

    # 初期 caps / 固定境界
    caps = config.get("initialCaps", {})
    bounds = config.get("fixedBounds", {})
    meta = Table(box=box.SIMPLE, show_header=False)
    meta.add_column("k", style="dim")
    meta.add_column("v")
    meta.add_row("初期 caps", ", ".join(f"{k}={v}" for k, v in caps.items()))
    meta.add_row("固定境界", ", ".join(f"{k}={v}" for k, v in bounds.items()))
    meta.add_row("初期 editables", ", ".join(config.get("initialEditables", [])))
    console.print(Panel(meta, title="初期値 / 固定境界", border_style="dim"))

    # --- インバリアント ---
    inv = prog.invariants(stages, config)
    it = Table(box=box.SIMPLE, header_style="bold")
    it.add_column(" ")
    it.add_column("チェック")
    it.add_column("詳細", style="dim")
    for r in inv:
        mark = "[green]✓[/green]" if r["ok"] else "[red]✗[/red]"
        it.add_row(mark, r["name"], r["detail"])
    all_ok = all(r["ok"] for r in inv)
    console.print(Panel(it, title="進行インバリアント (権威は `pe check`)",
                        border_style="green" if all_ok else "red"))
    console.print()


# ------------------------------------------------------------- plain path
def _render_plain(stages: list[dict], config: dict) -> None:
    print("\n=== Physics Explorer — 進行ダッシュボード (plain) ===")
    print("(rich 未インストール: `tools/.venv` を使うか `pip install rich`)\n")

    children = prog.children_map(stages)

    def walk(stage, depth):
        indent = "  " * depth
        print(f"{indent}S{stage.get('id')} {stage.get('title')} "
              f"[観Lv{stage.get('observationLevel')}] {_reward_text(stage)}")
        for c in children.get(stage.get("id"), []):
            walk(c, depth + 1)

    print("-- 解放ツリー --")
    for root in children.get(None, []):
        walk(root, 0)

    print("\n-- レバー解放マップ (解禁は requiredEditables から動的導出) --")
    for r in prog.lever_release_map(stages, config):
        teach = f"S{r['teach']}" if r["teach"] is not None else "—"
        cost = f"{r['cost']}c" if r["cost"] is not None else "—"
        warn = f"  ⚠ {r['warn']}" if r["warn"] else ""
        print(f"  {r['label']:8} {r['category']:10} 教={teach:>4} {cost:>5}{warn}")

    e = prog.economy(stages, config)
    print(f"\n-- 経済サマリ --")
    print(f"  供給 {e['supply']} (クリア {e['clear']} + エクストラ {e['extra']})")
    print(f"  需要(god-tool除く) {e['demand_real']}  "
          + ", ".join(f"{k}={v}" for k, v in e["demand"].items() if k != "god-tool"))
    print(f"  god-tool(仮) {e['god_tool']} / 余剰(god-tool除く) {e['surplus_real']}")

    print("\n-- 累積コイン曲線 (解放順) --")
    print("  " + "  ".join(f"S{c['id']}={c['cumulative']}" for c in e["cumulative"]))

    econ = prog.coin_economy(stages)
    print(f"\n-- エクストラ目標の内訳 (合計 {econ['total']}) --")
    for row in econ["rows"]:
        for g in row["goals"]:
            print(f"  S{row['id']}: {g['label']} [{g['cond']}] = {g['coins']}")

    print(f"\n-- ショップ全商品 (全購入 {prog.shop_total_cost(config)} / 供給 {e['supply']}) --")
    for u in config.get("upgrades", []):
        print(f"  {u.get('id'):20} {prog.upgrade_category(u):10} {u.get('cost'):>3}c"
              f"  前提={u.get('requires', '—')}")

    print("\n-- インバリアント --")
    for r in prog.invariants(stages, config):
        print(f"  {'OK ' if r['ok'] else 'NG '} {r['name']} {r['detail']}")
    print()
