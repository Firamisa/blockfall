-- HOLD 预警 / BOT 侧预警 回归（engine.js blockWarn ② 与 bot 侧同口径）
dofile("qxqy/blockfall/game.lua")
dofile("qxqy/blockfall/bot/quad.lua")
local BF = _G.BF
local fails = 0
local function check(name, cond, extra)
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end

BF.tune.mode = "versus"
BF.tune.vsPreset = "pps"
BF.reset(true)

-- 空地：换牌当然放得下 → 不告警
check("HOLD 预警：空场地不告警", BF.holdRisk() == false)

-- 堆到「连向上 2 格的生成位都放不下」才算顶出：可见区 0..15 + 上方缓冲 -3..-1
for r = -3, 15 do
  for c = 0, 8 do BF.setCell(r, c, "I") end
end
check("HOLD 预警：堆到顶部时告警", BF.holdRisk() == true, tostring(BF.holdRisk()))

-- 有 hold 块时看的是 hold 里的块；canHold=false 时不告警
BF.setHold("I")
local withHold = BF.holdRisk()
check("HOLD 预警：canHold=false 时不告警", (function()
  BF.setCanHold(false)
  local r = BF.holdRisk()
  BF.setCanHold(true)
  return r == false
end)(), tostring(withHold))

-- BOT 侧：待抬行数与风险（用非混战预设，攻击直接进攻击条）
BF.tune.vsPreset = "lead"
BF.reset(true)
botStart("quad", 99)
check("BOT 预警：开局不危险", BF.botRisk() == false, tostring(BF.botRisk()))
check("BOT 预警：待抬行数初值 0", BF.botPending() == 0, BF.botPending())
-- 给 BOT 压一堆垃圾 → 待抬 > 0
for i = 1, 12 do BF.forcePlayerAttack(3) end
check("BOT 预警：压了垃圾后待抬 > 0", BF.botPending() > 0, BF.botPending())
botStop()

print(string.format("\n%d 项失败", fails))
if fails > 0 then os.exit(1) end
