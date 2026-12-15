import io
import re

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) TYPES 内联（3 处）
s = s.replace('local TYPES = { "I", "J", "L", "O", "S", "T", "Z" }\n', '')
s = s.replace('ipairs(TYPES)', 'ipairs({ "I", "J", "L", "O", "S", "T", "Z" })')

# 2) SPAWN_UP 内联（顶层常量 → 直接写字面 2）
s = s.replace('local SPAWN_UP = 2\n', '')
s = re.sub(r'\bSPAWN_UP\b', '2', s)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
