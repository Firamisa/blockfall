-- 无协程沙箱回归：千星这类沙箱可能没有 coroutine 库。
-- 本用例把 coroutine 置空后加载规则层，确认 BOT 会退回「同步规划」并且仍然能动，
-- 而不是每帧抛错、对手冻在生成位。
_G.coroutine = nil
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
botStart("quad", 4242)
local bot = BF.bot()
local guard = 0
while bot.pieces < 3 and guard < 3000 do
  BF.update(1 / 60)
  guard = guard + 1
end
check("无协程：BOT 仍然出块（同步回退）", bot.pieces >= 3, bot.pieces .. " / guard=" .. guard)
check("无协程：BOT 棋盘正常", bot.board ~= nil and #bot.board == 40)

-- 再打一会儿，确认它会消行/发攻击
local g2 = 0
while #BF.atkQueue() == 0 and g2 < 4000 do BF.update(1 / 60); g2 = g2 + 1 end
check("无协程：BOT 能打出攻击", #BF.atkQueue() >= 1, #BF.atkQueue())

print(string.format("\n%d 项失败", fails))
if fails > 0 then os.exit(1) end
