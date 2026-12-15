import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 顶部累计 sinceLockMs（所有阶段都要走时钟）
old1 = '''function botTick(dt)
  if not Bot.on or Bot.over or over then return end
  if Bot.clearing ~= nil then'''
new1 = '''function botTick(dt)
  if not Bot.on or Bot.over or over then return end
  -- 出块节拍时钟：从落锁开始累计，所有阶段（消行等待 / 出块等待 / 规划 / 动作）都在走
  Bot.sinceLockMs = (Bot.sinceLockMs or 0) + dt
  if Bot.clearing ~= nil then'''
assert s.count(old1) == 1
s = s.replace(old1, new1)

# 2) PPS 节流只挡「出块」，且放在 cur == nil 的分支里
old2 = '''  if Bot.cur == nil then
    botSpawn(nil)
    return
  end'''
new2 = '''  if Bot.cur == nil then
    -- ★ PPS 控速只限制「每块之间的最小间隔」，等价于 engine.js 的「下一块不早于 …」。
    -- 之前把节流放在动作/规划之前，等于每块额外多等 833ms，实际速度只有设定值的一半左右。
    if tune.vsPreset == "pps" then
      local pps = math.max(0.2, math.min(8, tonumber(tune.vsPps) or 1.2))
      if Bot.sinceLockMs < (1000 / pps) then return end
    end
    botSpawn(nil)
    return
  end'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

# 3) 删掉原来在规划前的那段节流
old3 = '''  -- PPS 控速：每块之间的最小间隔 = 1000 / 目标块每秒（engine.js versusPps 同义）
  Bot.sinceLockMs = (Bot.sinceLockMs or 0) + dt
  if tune.vsPreset == "pps" then
    local pps = math.max(0.2, math.min(8, tonumber(tune.vsPps) or 1.2))
    if Bot.sinceLockMs < (1000 / pps) then return end
  end
'''
assert s.count(old3) == 1
s = s.replace(old3, '')

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
