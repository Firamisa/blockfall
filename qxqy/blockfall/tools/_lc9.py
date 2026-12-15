import io
import re

# 自检警戒线收紧到 185（文本计数 ≥ 真实活跃数，留 15 个余量）
p = 'qxqy/blockfall/tools/build.py'
s = io.open(p, encoding='utf-8', newline='').read()
s = s.replace('    if n >= 190:\n        fail(f"Lua 主 chunk 顶层 local={n}，太接近 200 上限（千星 preamble 也占额度）")',
              '    if n >= 185:\n        fail(f"Lua 主 chunk 顶层 local={n}，太接近 200 上限（千星 preamble 也占额度）")')
s = s.replace('print(f"  · 顶层 local {n} 个（精确，上限 200，警戒线 190）")',
              'print(f"  · 顶层 local {n} 个（文本计数 ≥ 真实活跃数；上限 200，警戒线 185）")')
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
