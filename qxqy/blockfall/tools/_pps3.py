import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 节流改成「出块到出块」的间隔（PPS 是上限，不是额外等待）
old = '''-- PPS 控速：出块要等「距上次落锁 ≥ 1000/pps」；其它预设不限制
local function botPpsWaitOk()
  if tune.vsPreset ~= "pps" then return true end
  local pps = math.max(0.2, math.min(8, tonumber(tune.vsPps) or 1.2))
  return (Bot.sinceLockMs or 0) >= (1000 / pps)
end'''
new = '''-- PPS 控速：相邻两次**出块**之间至少 1000/pps 毫秒。
-- 注意必须是「出块→出块」：如果按「落锁→出块」算，BOT 规划+执行动作的时间会叠加在
-- 等待之外，实际速度就掉到设定值的一半（实测 1.2 只有 0.85）。这里 PPS 是**上限**。
local function botPpsWaitOk()
  if tune.vsPreset ~= "pps" then return true end
  local pps = math.max(0.2, math.min(8, tonumber(tune.vsPps) or 1.2))
  local gap = (Bot.clockMs or 0) - (Bot.lastSpawnMs or -1e9)
  return gap >= (1000 / pps)
end'''
assert s.count(old) == 1
s = s.replace(old, new)

# 2) 顶部加时钟（在 sinceLockMs 累计那一行旁边）
old2 = '''  -- 出块节拍时钟：从落锁开始累计，所有阶段（消行等待 / 出块等待 / 规划 / 动作）都在走
  Bot.sinceLockMs = (Bot.sinceLockMs or 0) + dt'''
new2 = '''  -- 两个时钟：sinceLockMs（距上次落锁）/ clockMs（全局累计，用于出块节拍）
  Bot.sinceLockMs = (Bot.sinceLockMs or 0) + dt
  Bot.clockMs = (Bot.clockMs or 0) + dt'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

# 3) 出块成功时记下时刻
old3 = '''  Bot.spawned = (Bot.spawned or 0) + 1'''
new3 = '''  Bot.spawned = (Bot.spawned or 0) + 1
  Bot.lastSpawnMs = Bot.clockMs or 0'''
assert s.count(old3) == 1
s = s.replace(old3, new3)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
