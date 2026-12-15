import io

p = 'qxqy/blockfall/tools/build.py'
s = io.open(p, encoding='utf-8', newline='').read()

old = '''def count_top_level_locals(src: str) -> int:
    """粗略统计主 chunk 顶层 local 数量（含 local X = 与 local function）。

    不算缩进行（函数体里的 local 属于内层函数作用域，不占主 chunk 额度）。
    """
    n = 0
    for ln in src.split("\\n"):
        if ln.startswith("local "):
            n += 1
    return n'''

new = '''def count_top_level_locals(src: str) -> int:
    """**按变量名**精确统计主 chunk 顶层 local 个数。

    ⚠ 2026-12-14 教训：以前只数「以 local 开头的行」，`local a, b, c = ...` 只算 1 个、
    `local function f(` 也被少数，结果自检通过、**真机编译报 too many local variables**。
    千星是 Lua 5.3：每个函数（主 chunk 也算）最多 200 个**活跃** local。
    """
    n = 0
    for ln in src.split("\\n"):
        m = re.match(r"^local\\s+(function\\s+)?", ln)
        if not m:
            continue
        rest = re.sub(r"^local\\s+(function\\s+)?", "", ln)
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
    return n'''

assert s.count(old) == 1
s = s.replace(old, new)

old2 = '''    n = count_top_level_locals(src)
    if n >= 200:
        fail(f"Lua 主 chunk 顶层 local={n}，已触达 200 上限（千星 preamble 还占额度）")
    print(f"  · 顶层 local 约 {n} 个（上限 200）")'''
new2 = '''    n = count_top_level_locals(src)
    if n >= 190:
        fail(f"Lua 主 chunk 顶层 local={n}，太接近 200 上限（千星 preamble 也占额度）")
    print(f"  · 顶层 local {n} 个（精确，上限 200，警戒线 190）")'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
