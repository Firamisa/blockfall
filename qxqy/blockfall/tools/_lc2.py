import io
import re

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# ---------- 5) DBG 表：把 dbgFrame / lastLogSec 合并成一张表（-2）
s = s.replace('local dbgFrame = 0', 'local DBG = { frame = 0 }')
s = s.replace('local lastLogSec = -1', 'DBG.lastLogSec = -1')
s = s.replace('dbgFrame = dbgFrame + 1', 'DBG.frame = DBG.frame + 1')
s = s.replace('if secNow ~= lastLogSec then', 'if secNow ~= DBG.lastLogSec then')
s = s.replace('lastLogSec = secNow', 'DBG.lastLogSec = secNow')

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
