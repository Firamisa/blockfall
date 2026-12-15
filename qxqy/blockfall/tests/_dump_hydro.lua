dofile("qxqy/blockfall/game.lua")
dofile("qxqy/blockfall/bot/hydrogen.lua")
local BF = _G.BF
BF.tune.mode = "versus"
BF.tune.vsPreset = "pps"
BF.reset(true)
botStart("hydrogen", 12345)
local bot = BF.bot()
for i = 1, 3600 do
  BF.update(1 / 60)
  if i % 300 == 0 then
    print(string.format("t=%4d 帧  pieces=%d lines=%d cur=%s planIdx=%d/%d stepped=%s stepsPerFrame=%s",
      i, bot.pieces, bot.lines, bot.cur and (bot.cur.type .. "@" .. bot.cur.x .. "," .. bot.cur.y) or "-",
      bot.planIdx or 0, bot.plan and #bot.plan or 0, tostring(bot.stepped == true),
      tostring(bot.stepsPerFrame)))
  end
end
