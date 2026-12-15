import io
import re

# 把 build.py 的「顶层 local」自检换成精确计数（按变量名，而不是按 local 行）
p = 'qxqy/blockfall/tools/build.py'
s = io.open(p, encoding='utf-8', newline='').read()

if 'def count_chunk_locals' not in s:
    helper = '''
def count_chunk_locals(text):
    """精确统计主 chunk 的顶层 local 变量个数。

    千星（Lua 5.3）每个函数最多 200 个活跃 local，主 chunk 也算一个函数；
    以前的检查只数「以 local 开头的行」，多变量声明 / local function 会少数，
    结果真机上编译报 `too many local variables`。这里按**变量名**数，
    并把多行函数签名里被误当变量名的参数排除掉。
    """
    import re as _re
    total = 0
    for ln in text.split('\\n'):
        m = _re.match(r'^local\\s+(function\\s+)?', ln)
        if not m:
            continue
        rest = _re.sub(r'^local\\s+(function\\s+)?', '', ln)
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

'''
    anchor = 'MARKER = "-- ============================================================ 9. view"'
    s = s.replace(anchor, helper + anchor)

# 替换旧的检查逻辑（形如：统计 local 行数 < 200）
old_check = re.search(r'\n[^\n]*local[^\n]*<\s*200[^\n]*\n', s)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('helper added')
