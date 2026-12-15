import io

# build.py 的 TICK 替换规则跟着改（源里现在是 DBG.lastLogSec）
p = 'qxqy/blockfall/tools/build.py'
s = io.open(p, encoding='utf-8', newline='').read()
s = s.replace('TICK_OLD = "  if secNow ~= lastLogSec then"',
              'TICK_OLD = "  if secNow ~= DBG.lastLogSec then"')
s = s.replace('TICK_NEW = "  if secNow ~= lastLogSec and playMs < 6000 then"',
              'TICK_NEW = "  if secNow ~= DBG.lastLogSec and playMs < 6000 then"')
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
