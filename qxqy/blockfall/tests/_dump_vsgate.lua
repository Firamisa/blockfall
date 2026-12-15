dofile("qxqy/blockfall/game.lua")
pcall(dofile, "qxqy/blockfall/bot/quad.lua")
local BF = _G.BF
local Bot = BF.bot()
BF.tune.mode = "versus"
BF.reset(true)
print("vsPreset=" .. tostring(BF.tune.vsPreset) .. " playerPieces=" .. BF.state().pieces)
botStart("quad", 12345)
for i = 1, 300 do
  BF.update(1 / 60)
  if i % 60 == 0 then
    print(string.format("t=%d bot.pieces=%d player.pieces=%d bot.lines=%d atkQ=%d",
      i, Bot.pieces, BF.state().pieces, Bot.lines, #BF.atkQueue()))
  end
end
print("final bot.pieces=" .. Bot.pieces .. " atkQueue=" .. #BF.atkQueue() ..
  " pending=" .. BF.pendingRows())
