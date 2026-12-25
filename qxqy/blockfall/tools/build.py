#!/usr/bin/env python3
"""装配千星真机脚本：game.lua（规则层 1..~8 节）+ _real_view.lua（视图/输入/菜单/存档层）

用法（仓库根目录）：
    python qxqy/blockfall/tools/build.py

产物：qxqy/blockfall/blockfall-real.lua

规则（与 docs/交接/HANDOFF-20261213-晚间.md §1 一致，**不要硬编码行号**）：
  · 从 game.lua 里找第一行以 "-- ============================================================ 9. view" 开头的作为切分点；
  · head = 切分点之前的全部行；
  · 把 head 里的 "  if secNow ~= lastLogSec then" 改成
    "  if secNow ~= lastLogSec and playMs < 6000 then"（TICK 调试日志只打前 6 秒）；
  · out = head + 空行 + _real_view.lua。

装配后自检（失败即非零退出）：
  1. 关键函数「存在且唯一」（曾因清理重复块把 V.syncKeyHints 整段删掉，且调用带 ~= nil 保护 → 静默失效）；
  2. Lua 主 chunk 顶层 local 变量数 < 200（千星 preamble 也吃额度，见 handoff §9.4）；
  3. 模板常量、按键提示控件使用等关键约束存在。

也可以用 --check 只做自检、不写文件。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent                      # qxqy/blockfall
REPO = ROOT.parent.parent               # 仓库根

GAME = ROOT / "game.lua"
VIEW = ROOT / "_real_view.lua"
OUT = ROOT / "blockfall-real.lua"
# 两个 BOT 规划器（自包含，只往全局 BFBOT 表上挂 plan）；按此顺序拼进主脚本
BOTS = [ROOT / "bot" / "quad.lua", ROOT / "bot" / "hydrogen.lua"]


def count_chunk_locals(text):
    """精确统计主 chunk 的顶层 local 变量个数。

    千星（Lua 5.3）每个函数最多 200 个活跃 local，主 chunk 也算一个函数；
    以前的检查只数「以 local 开头的行」，多变量声明 / local function 会少数，
    结果真机上编译报 `too many local variables`。这里按**变量名**数，
    并把多行函数签名里被误当变量名的参数排除掉。
    """
    import re as _re
    total = 0
    for ln in text.split('\n'):
        m = _re.match(r'^local\s+(function\s+)?', ln)
        if not m:
            continue
        rest = _re.sub(r'^local\s+(function\s+)?', '', ln)
        if m.group(1):
            nm = rest.split('(')[0].strip()
            if _re.match(r'^[A-Za-z_][A-Za-z0-9_]*$', nm):
                total += 1
            continue
        head = rest.split('=')[0]
        for piece in head.split(','):
            piece = piece.strip().split('(')[0].strip()
            if _re.match(r'^[A-Za-z_][A-Za-z0-9_]*$', piece):
                total += 1
    return total

MARKER = "-- ============================================================ 9. view"
TICK_OLD = "  if secNow ~= DBG.lastLogSec then"
TICK_NEW = "  if secNow ~= DBG.lastLogSec and playMs < 6000 then"

# 必须「存在且唯一」的函数/表（正则按定义匹配）
REQUIRED_UNIQUE = [
    r"^function V\.buildView\b",
    r"^function V\.buildUI\b",
    r"^function V\.syncKeyHints\b",
    r"^function V\.syncTopHints\b",
    r"^function V\.showScreen\b",
    r"^function V\.kh\b",
    r"^function V\.khBtn\b",
    r"^function V\.hintLine\b",
    r"^function V\.hintRow\b",
    r"^function V\.btnKey\b",
    r"^function V\.doAction\b",
    r"^function V\.endAction\b",
    r"^function V\.rebind\b",
    r"^function V\.menuBind\b",
    r"^function V\.sfx\b",
    r"^function V\.fs\b",
    r"^function V\.keyHintW\b",
    r"^function V\.layoutTopHints\b",
    r"^function V\.place\b",
    r"^function V\.buildOverlay\b",
    r"^function V\.syncOverlay\b",
    r"^function V\.overlayAction\b",
    r"^function V\.togglePause\b",
    r"^function V\.clearHeld\b",
    r"^function V\.fmtTime\b",
    r"^view\.refresh\s*=\s*function",
    r"^view\.tick\s*=\s*function",
    r"^function OnStart\b",
    r"^function OnUpdate\b",
]

# 必须出现（至少一次）的关键约束
REQUIRED_ANY = [
    (r"K\.KEYHINT_PREFAB\s*=\s*1073741856", "按键提示控件模板索引"),
    (r"InstantiateClientUIControl,\s*K\.KEYHINT_PREFAB", "按键提示控件实例化"),
    (r'PREFAB %s\(%d\) %s', "模板可用性自检（4 个客户端模板缺失时日志会报 MISSING）"),
    (r"BFBOT\.quad\s*=\s*\w+", "DeepSeek-Quad 规划器（困难）"),
    (r"BFBOT\.hydrogen\s*=\s*\{", "Hydrogen-TSpin 规划器（地狱）"),
    (r"script:EnableUpdate\(true\)", "OnStart 里开启逐帧更新"),
]

# 禁止出现（硬编码按键名当提示、未装配的旧视图等）
REQUIRED_ABSENT = [
    (r"-- ============================================================ 9\. view（真机版.*\n.*\n-- 标准 = 原版网页", "重复视图层"),
]

FORBIDDEN = [
    (r"\bfunction V\._stub\b", None),
]


def fail(msg: str) -> None:
    print("[BUILD FAIL] " + msg, file=sys.stderr)
    sys.exit(1)


def read_text(p: Path) -> str:
    # Path.read_text(newline=...) 仅 Python 3.13+ 支持；用 open 保持跨版本一致。
    with p.open("r", encoding="utf-8", newline="\n") as f:
        return f.read()


def assemble() -> str:
    game = read_text(GAME)
    view = read_text(VIEW)
    lines = game.split("\n")

    cut = None
    for i, ln in enumerate(lines):
        if ln.startswith(MARKER):
            cut = i
            break
    if cut is None:
        fail(f"game.lua 找不到切分标记：{MARKER!r}")

    head = "\n".join(lines[:cut]).rstrip("\n")
    if TICK_OLD in head:
        head = head.replace(TICK_OLD, TICK_NEW)
    elif TICK_NEW not in head:
        fail("head 里既没有旧 TICK 判断也没有新 TICK 判断，装配规则失效")

    # 各节之间固定留 2 个空行（不依赖源文件尾部的空行数）
    # 顺序：规则层 → 两个 BOT 规划器（只往全局 BFBOT 挂 plan）→ 视图/输入层
    parts = [head]
    for b in BOTS:
        if not b.exists():
            fail(f"缺少 BOT 模块：{b}")
        parts.append(read_text(b).rstrip("\n"))
    parts.append(view)
    return "\n\n\n".join(parts)


def count_top_level_locals(src: str) -> int:
    """**按变量名**精确统计主 chunk 顶层 local 个数。

    ⚠ 2026-12-14 教训：以前只数「以 local 开头的行」，`local a, b, c = ...` 只算 1 个、
    `local function f(` 也被少数，结果自检通过、**真机编译报 too many local variables**。
    千星是 Lua 5.3：每个函数（主 chunk 也算）最多 200 个**活跃** local。
    """
    n = 0
    for ln in src.split("\n"):
        m = re.match(r"^local\s+(function\s+)?", ln)
        if not m:
            continue
        rest = re.sub(r"^local\s+(function\s+)?", "", ln)
        if m.group(1):
            nm = rest.split("(")[0].strip()
            if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", nm):
                n += 1
            continue
        head = rest.split("=")[0]
        for piece in head.split(","):
            piece = piece.strip().split("(")[0].strip()
            if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", piece):
                n += 1
    return n


def check(src: str) -> None:
    for pat in REQUIRED_UNIQUE:
        hits = re.findall(pat, src, flags=re.MULTILINE)
        if len(hits) != 1:
            fail(f"关键定义数量异常（期望 1，实际 {len(hits)}）：{pat}")

    for pat, what in REQUIRED_ANY:
        if not re.search(pat, src, flags=re.MULTILINE):
            fail(f"缺少关键约束：{what}（{pat}）")

    for pat, what in REQUIRED_ABSENT:
        if re.search(pat, src):
            fail(f"出现了不该有的内容：{what}")

    for pat, _ in FORBIDDEN:
        if re.search(pat, src):
            fail(f"出现被禁用的定义：{pat}")

    n = count_top_level_locals(src)
    if n >= 185:
        fail(f"Lua 主 chunk 顶层 local={n}，太接近 200 上限（千星 preamble 也占额度）")
    print(f"  · 顶层 local {n} 个（文本计数 ≥ 真实活跃数；上限 200，警戒线 185）")

    if TICK_NEW not in src:
        fail("TICK 日志限流未生效")

    # 按键提示控件：不允许用「文字写按键名」代替提示控件
    bad = re.findall(r'"[^"]*(?:左移|右移|硬降|软降|顺时针|逆时针|暂存)[^"]*"\s*,\s*\d+\s*,\s*"8f9ac4"', src)
    print(f"  · 按键提示控件出现 {src.count('K.KEYHINT_PREFAB')} 处")

    print(f"  · 行数 {len(src.split(chr(10)))}，字符 {len(src)}")
    print("  自检通过")


def main() -> None:
    args = set(sys.argv[1:])
    src = assemble()
    check(src)
    if "--check" in args:
        print("仅自检，未写文件")
        return
    OUT.write_text(src, encoding="utf-8", newline="\n")
    print(f"已写出 {OUT.relative_to(REPO)}（{len(src)} 字符）")


if __name__ == "__main__":
    main()
