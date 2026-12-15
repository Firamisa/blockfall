import io
import re
import sys

path = sys.argv[1] if len(sys.argv) > 1 else 'qxqy/blockfall/blockfall-real.lua'
src = io.open(path, encoding='utf-8', newline='').read()

# 粗略去掉注释与字符串（足够做作用域统计）
out = []
i = 0
n = len(src)
while i < n:
    ch = src[i]
    if ch == '-' and src.startswith('--', i):
        if src.startswith('--[[', i):
            j = src.find(']]', i)
            i = (j + 2) if j != -1 else n
            continue
        j = src.find('\n', i)
        i = j if j != -1 else n
        continue
    if ch in '"\'':
        q = ch
        i += 1
        while i < n:
            if src[i] == '\\':
                i += 2
                continue
            if src[i] == q:
                i += 1
                break
            i += 1
        out.append(' ')
        continue
    if ch == '[' and src.startswith('[[', i):
        j = src.find(']]', i)
        i = (j + 2) if j != -1 else n
        out.append(' ')
        continue
    out.append(ch)
    i += 1
code = ''.join(out)

# 统计：块深度 + 每个函数的活跃 local 数
depth = 0
live = [0]                 # 每个函数一层的活跃 local 计数
decls = []                 # 每个块里声明了几个 local
func_stack = []            # 每个函数外层的块声明栈
block_decl = [0]
max_live = 0
max_at = 0
line_no = 1
header = None

tok_re = re.compile(r'\b(function|do|then|elseif|else|for|while|repeat|until|end|local)\b|,')
pos = 0
for m in tok_re.finditer(code):
    tok = m.group(1) or m.group(0)
    seg = code[pos:m.start()]
    line_no += seg.count('\n')
    pos = m.start()
    if tok == 'function':
        live.append(0)
        block_decl.append(0)
        func_stack.append(len(block_decl) - 1)
        depth += 1
    elif tok in ('do', 'then', 'repeat', 'for', 'while'):
        block_decl.append(0)
        depth += 1
    elif tok in ('elseif', 'else'):
        # 结束当前 if 分支的局部作用域
        live[-1] -= block_decl.pop()
        block_decl.append(0)
    elif tok in ('end', 'until'):
        live[-1] -= block_decl.pop()
        depth -= 1
        if depth < 0:
            depth = 0
    elif tok == 'local':
        # 取到 '=' 或换行之间的名字
        tail = code[m.end():m.end() + 200]
        tail = tail.split('=')[0].split('\n')[0]
        names = [x.strip() for x in tail.split(',')]
        cnt = 0
        for nm in names:
            if re.match(r'^[A-Za-z_][A-Za-z0-9_]*$', nm):
                cnt += 1
        if cnt == 0:
            cnt = 1
        live[-1] += cnt
        block_decl[-1] += cnt
        if live[-1] > max_live:
            max_live = live[-1]
            max_at = line_no

print('file:', path)
print('max live locals (main chunk + per function 最大值) =', max_live)
print('at line ~', max_at)
print('main chunk live at EOF =', live[0])
