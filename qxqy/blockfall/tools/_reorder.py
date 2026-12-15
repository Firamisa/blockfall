import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

lines = s.split('\n')
# 找节流块与重力块的行号
thr_i = None
grav_i = None
for i, ln in enumerate(lines):
    if '-- PPS 控速：每块之间的最小间隔' in ln:
        thr_i = i
    if '-- ★ 混战场地规则（PPS 控速）下对手也有重力' in ln:
        grav_i = i
assert thr_i is not None and grav_i is not None, (thr_i, grav_i)

# 重力块：从 grav_i 到 'if Bot.plan == nil then' 之前
plan_i = None
for i in range(grav_i, len(lines)):
    if lines[i].startswith('  if Bot.plan == nil then'):
        plan_i = i
        break
assert plan_i is not None

grav_block = lines[grav_i:plan_i]

# 节流块：4 行（注释 + sinceLockMs + if pps + local pps + if < return + end）
assert lines[thr_i].startswith('  -- PPS 控速')
assert lines[thr_i + 1].strip().startswith('Bot.sinceLockMs')
assert lines[thr_i + 2].strip().startswith('if tune.vsPreset == "pps"')
assert lines[thr_i + 3].strip().startswith('local pps')
assert lines[thr_i + 4].strip().startswith('if Bot.sinceLockMs')
assert lines[thr_i + 5].strip() == 'end'
thr_block = lines[thr_i:thr_i + 6]

assert thr_i < grav_i, (thr_i, grav_i)

new = lines[:thr_i] + grav_block + thr_block + lines[plan_i:]
io.open(p, 'w', encoding='utf-8', newline='\n').write('\n'.join(new))
print('ok', len(lines), '->', len(new))
