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
-- 直接问：这块在 y+1 能不能放
local ok1 = BF.botFitsPub(b.cur.type, b.cur.rot, b.cur.x, b.cur.y + 1)
print("cur=" .. b.cur.type .. " rot=" .. b.cur.rot .. " x=" .. b.cur.x .. " y=" .. b.cur.y ..
  " fits(y+1)=" .. tostring(ok1) .. " boardRows=" .. #b.board)
-- 打印第 20..24 行的占用
for r = 19, 24 do
  local s = ""
  for c = 0, 9 do
    local cell = b.board[r + 1] and b.board[r + 1][c + 1]
    s = s .. ((cell ~= nil and cell ~= false and cell ~= 0) and "X" or ".")
  end
  print("row " .. r .. " " .. s)
end
