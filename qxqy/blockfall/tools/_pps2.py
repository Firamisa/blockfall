import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 加一个节流判断函数（放在 botTick 之前）
anchor = 'function botTick(dt)'
assert s.count(anchor) == 1
helper = '''-- PPS 控速：出块要等「距上次落锁 ≥ 1000/pps」；其它预设不限制
local function botPpsWaitOk()
  if tune.vsPreset ~= "pps" then return true end
  local pps = math.max(0.2, math.min(8, tonumber(tune.vsPps) or 1.2))
  return (Bot.sinceLockMs or 0) >= (1000 / pps)
end

''' + anchor
s = s.replace(anchor, helper)

# 2) 消行等待结束后进入 spawnWait 的那条路径也要过闸
old = '''  if Bot.spawnWait ~= nil then
    Bot.spawnWait = Bot.spawnWait + dt
    if Bot.spawnWait >= math.max(0, tune.spawnWait) then
      Bot.spawnWait = nil
      botSpawn(nil)
    end
    return
  end'''
new = '''  if Bot.spawnWait ~= nil then
    Bot.spawnWait = Bot.spawnWait + dt
    if Bot.spawnWait >= math.max(0, tune.spawnWait) then
      if not botPpsWaitOk() then return end   -- 出块间隔没到：继续等（消行/出块等待已走完）
      Bot.spawnWait = nil
      botSpawn(nil)
    end
    return
  end'''
assert s.count(old) == 1
s = s.replace(old, new)

# 3) cur == nil 分支用同一个判断
old2 = '''    -- ★ PPS 控速只限制「每块之间的最小间隔」，等价于 engine.js 的「下一块不早于 …」。
    -- 之前把节流放在动作/规划之前，等于每块额外多等 833ms，实际速度只有设定值的一半左右。
    if tune.vsPreset == "pps" then
      local pps = math.max(0.2, math.min(8, tonumber(tune.vsPps) or 1.2))
      if Bot.sinceLockMs < (1000 / pps) then return end
    end'''
new2 = '''    -- ★ PPS 控速只限制「每块之间的最小间隔」，等价于 engine.js 的「下一块不早于 …」。
    -- 之前把节流放在动作/规划之前，等于每块额外多等 1000/pps，实际速度只有设定值的一半。
    if not botPpsWaitOk() then return end'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
