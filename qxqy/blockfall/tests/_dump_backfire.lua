-- 临时诊断 2：反噬 0 消行 → 吃下 → 抬起
dofile("qxqy/blockfall/game.lua")
local BF = _G.BF
BF.tune.mode = "backfire"
BF.tune.garbageTrain = false
BF.reset(true)
BF.setCell(12, 0, "J")
for c = 0, 8 do BF.setCell(18, c, "J"); BF.setCell(19, c, "J") end
BF.spawn("O", false, 0)
BF.setCur("O", 0, 8, 38)
BF.hardDrop()
print("A atkQueue=" .. #BF.atkQueue() .. " clearing=" .. tostring(BF.state().clearing))
for i = 1, 30 do BF.update(1 / 30) end
local st = BF.state()
print("B atkQueue=" .. #BF.atkQueue() .. " clearing=" .. tostring(st.clearing) ..
  " cur=" .. (st.cur and st.cur.type or "-") .. " wait=" .. tostring(st.spawnWait))
print("B board rows: " .. #st.board)
BF.spawn("O", false, 0)
BF.setCur("O", 0, 0, 38)
BF.hardDrop()
print("C atkQueue=" .. #BF.atkQueue() .. " pending=" .. BF.pendingRows())
for i = 1, 40 do BF.update(1 / 30) end
print("D pending=" .. BF.pendingRows())
local s = ""
for c = 0, 9 do
  local cell = BF.boardAt(19, c)
  s = s .. ((cell ~= 0) and tostring(cell.t) or ".")
end
print("D 第19行: " .. s)
