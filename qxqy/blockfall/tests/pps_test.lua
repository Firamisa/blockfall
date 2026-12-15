-- PPS 控速节拍回归：设定的块/秒要能在「真实的模拟时间」里达到
--   以前节流挡在「动作/规划之前」，每块额外多等 1000/pps，实际只有设定值的一半。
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
BF.tune.vsPps = 1.2
BF.reset(true)
botStart("quad", 2024)
local bot = BF.bot()

-- 跑 20 秒模拟时间，看 BOT 到底放了多少块
local secs = 20
local frames = secs * 60
local t0 = os.clock()
for i = 1, frames do BF.update(1 / 60) end
local need = 1.2 * secs
print(string.format("20s 内 BOT 落块 %d（目标 %.0f 块，1.2 块/秒）", bot.pieces, need))
check("PPS 控速：20 秒内落块数达到设定速度的 80% 以上", bot.pieces >= need * 0.8, bot.pieces)
check("PPS 控速：也不会超过设定速度太多", bot.pieces <= need * 1.3, bot.pieces)
botStop()

-- 对照：PPS 调高（3.0）应当明显更快
BF.reset(true)
BF.tune.vsPps = 3.0
botStart("quad", 77)
local bot2 = BF.bot()
for i = 1, 10 * 60 do BF.update(1 / 60) end
print(string.format("10s 内 BOT 落块 %d（目标 30 块，3.0 块/秒）", bot2.pieces))
check("PPS 3.0：10 秒内明显快于 1.2 的档位", bot2.pieces >= 30 * 0.6, bot2.pieces)
botStop()

print(string.format("\n%d 项失败", fails))
if fails > 0 then os.exit(1) end
