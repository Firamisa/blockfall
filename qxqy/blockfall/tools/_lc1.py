import io
import re

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()
orig = s

# ---------- 1) 删掉 0 引用的 8 个调色常量（旧视图留下的死代码）
dead = '''local C_BG, C_BG2, C_PANEL, C_LINE = "070913", "0d1024", "12172e", "242c4d"
local C_INK, C_DIM, C_ACCENT, C_ACCENT2 = "e8ecff", "8f9ac4", "2ee6f6", "7c5cff"
'''
if dead in s:
    s = s.replace(dead, '')
else:
    # 兜底：按行删
    lines = s.split('\n')
    kept = []
    for ln in lines:
        if ln.startswith('local C_BG, C_BG2') or ln.startswith('local C_INK, C_DIM'):
            continue
        kept.append(ln)
    s = '\n'.join(kept)

# ---------- 2) unpack → table.unpack（省一个顶层 local）
s = s.replace('local unpack = table.unpack or unpack\n', '')
s = re.sub(r'(?<![\w.])unpack\(', 'table.unpack(', s)

# ---------- 3) MAX_FALL 内联
s = s.replace('local MAX_FALL = 20\n', '')
s = s.replace('(1000 / 60) / MAX_FALL', '(1000 / 60) / 20')
s = s.replace('MAX_FALL', '20')   # 其余引用

# ---------- 4) FIELD_ROWS 内联
s = s.replace('local FIELD_ROWS = 40\n', '')
s = s.replace('local BUF = FIELD_ROWS - ROWS', 'local BUF = 40 - ROWS')
s = s.replace('local TOT = FIELD_ROWS', 'local TOT = 40')

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok', len(orig), '->', len(s))
