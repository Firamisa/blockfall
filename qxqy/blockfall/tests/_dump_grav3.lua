dofile("qxqy/blockfall/game.lua")
dofile("qxqy/blockfall/bot/quad.lua")
local BF = _G.BF
BF.tune.mode = "versus"
BF.tune.vsPreset = "pps"
BF.reset(true)
botStart("quad", 7)
local b = BF.bot()
local g = 0
while b.cur == nil and g < 300 do BF.update(1 / 60); g = g + 1 end
for i = 1, 80 do
  BF.update(1 / 60)
  if i % 5 == 0 then
    print(string.format("f=%2d pieces=%d uid=%s y=%s gAcc=%.0f stepped=%s planIdx=%d",
      i, b.pieces, tostring(b.cur and b.cur.uid), tostring(b.cur and b.cur.y),
      b.gravityAcc or -1, tostring(b.stepped == true), b.planIdx or -1))
  end
end
