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
print("spawned after " .. g .. " frames, cur=" .. (b.cur and (b.cur.type .. "@" .. b.cur.y) or "-"))
for i = 1, 70 do
  BF.update(1 / 60)
  if i % 10 == 0 then
    print(string.format("f=%d y=%s gravAcc=%s level=%s preset=%s lockAcc=%s stepped=%s",
      i, tostring(b.cur and b.cur.y), tostring(b.gravityAcc), tostring(BF.state().level),
      tostring(BF.tune.vsPreset), tostring(b.lockAcc), tostring(b.stepped)))
  end
end
