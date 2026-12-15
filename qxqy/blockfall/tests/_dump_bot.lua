-- 对手场地（人机对战）冒烟：检查 BOT 会出块 / 消行 / 打攻击，玩家顶出时判负
dofile("qxqy/blockfall/game.lua")
dofile("qxqy/blockfall/bot/quad.lua")
dofile("qxqy/blockfall/bot/hydrogen.lua")
local BF = _G.BF
local Bot = BF.bot()

print("BFBOT.quad = " .. tostring(BFBOT and BFBOT.quad ~= nil) ..
  " BFBOT.hydrogen = " .. tostring(BFBOT and BFBOT.hydrogen ~= nil))

local kind = arg and arg[1] or "quad"
local ok, err = pcall(function()
  BF.tune.mode = "versus"
  BF.reset(true)
  botStart(kind, 12345)
  print("bot on=" .. tostring(Bot.on) .. " kind=" .. tostring(Bot.kind))
  local frames = 0
  for i = 1, 900 do
    BF.update(1 / 60)
    frames = frames + 1
    if Bot.over or BF.state().over then break end
  end
  print(string.format("frames=%d botPieces=%d botLines=%d botScore=%d botOver=%s playerOver=%s vs=%s",
    frames, Bot.pieces, Bot.lines, Bot.score, tostring(Bot.over), tostring(BF.state().over), tostring(vsResult)))
  print("玩家待受攻击条 = " .. #BF.atkQueue() .. " 波")
  for r = 0, 19 do
    local s = ""
    for c = 0, 9 do
      local cell = Bot.board[r + 20 + 1][c + 1]
      s = s .. ((cell ~= 0) and tostring(cell.t) or ".")
    end
    if r >= 14 then print("BOT " .. string.format("%2d %s", r, s)) end
  end
end)
print("ok=" .. tostring(ok) .. " err=" .. tostring(err))
