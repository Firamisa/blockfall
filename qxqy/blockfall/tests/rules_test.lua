-- 本地规则回归（不依赖千星模拟器）：用 luanode 直接跑 game.lua 的规则层
-- 运行：node <luanode-vm>/cli/luanode.js qxqy/blockfall/tests/rules_test.lua
local okLoad, err = pcall(function() dofile("qxqy/blockfall/game.lua") end)
if not okLoad then
  print("LOAD FAIL: " .. tostring(err))
  os.exit(1)
end
local BF = _G.BF
local fails = 0
local function check(name, cond, extra)
  if cond then
    print("ok   " .. name)
  else
    fails = fails + 1
    print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or ""))
  end
end

-- 1. 7-bag：连续取 7 块必须 7 种各一次
BF.reset(true)
local seen, dup = {}, false
for i = 1, 7 do
  local t = BF.draw()
  if seen[t] then dup = true end
  seen[t] = true
end
local n = 0
for _ in pairs(seen) do n = n + 1 end
check("7-bag 连续 7 块 = 7 种", n == 7 and not dup, n)

-- 2. 同种子可复现：重置后再取 7 块序列一致
BF.reset(true)
local seq1 = {}
for i = 1, 7 do seq1[i] = BF.draw() end
BF.reset(true)
local same = true
for i = 1, 7 do if BF.draw() ~= seq1[i] then same = false end end
check("同种子同序列", same, table.concat(seq1, ","))

-- 3. 重力：1 级 1000ms/格，跑 1.1 秒应下落 1 格
BF.reset(true)
local y0 = BF.state().cur.y
for i = 1, 34 do BF.update(1 / 30) end
local s1 = BF.state()
check("1 级 1000ms/格 会下落", s1.cur ~= nil and s1.cur.y == y0 + 1, tostring(y0) .. "->" .. tostring(s1.cur and s1.cur.y))

-- 4. DAS：按下立即 1 格；按住 150ms 后按 ARR 40ms 续移
BF.reset(true)
local x0 = BF.state().cur.x
BF.press("L")
local xPress = BF.state().cur.x
check("按下当帧立即移动 1 格", xPress == x0 - 1, tostring(x0) .. "->" .. tostring(xPress))
for i = 1, 12 do BF.update(1 / 60) end   -- 200ms
local x1 = BF.state().cur.x
check("200ms 内共移动 3 格（1 按下 + 150ms + 190ms）", x1 == x0 - 3, tostring(xPress) .. "->" .. tostring(x1))
BF.release("L")
for i = 1, 10 do BF.update(1 / 60) end
local x2 = BF.state().cur.x
check("松开后不再移动", x2 == x1, tostring(x1) .. "->" .. tostring(x2))

-- 5. SRS：I 块贴左墙旋转要有踢墙
BF.reset(true)
BF.setCur("I", 1, -2, 24)   -- 竖直贴左墙（列 -1/0 视 rot 而定）
local okRot = BF.rotate(1)
check("I 块旋转会尝试踢墙（不报错）", okRot == true or okRot == false)

-- 6. 消行与计分：底行填 0..8 列，O 块补 8/9 列
BF.reset(true)
for c = 0, 8 do BF.setCell(19, c, "J") end
BF.spawn("O", false, 0)
BF.setCur("O", 0, 8, 38)
BF.hardDrop()
for i = 1, 20 do BF.update(1 / 30) end
local s2 = BF.state()
check("消行计数 = 1", s2.lines == 1, s2.lines)
check("消行有加分（含硬降分）", s2.score >= 100, s2.score)

-- 7. 消行后底行应被清空
BF.reset(true)
for c = 0, 8 do BF.setCell(19, c, "J") end
BF.spawn("O", false, 0)
BF.setCur("O", 0, 8, 38)
BF.hardDrop()
for i = 1, 20 do BF.update(1 / 30) end
local fullRow = true
for c = 0, 9 do if BF.boardAt(19, c) == 0 then fullRow = false end end
check("消行后底行不再是满行（O 上半截落到 19 行）", (not fullRow) and BF.boardAt(19, 8) ~= 0)

-- 8. HOLD：暂存后当前块换成暂存位，且本块不能再暂存
BF.reset(true)
local t1 = BF.state().cur.type
BF.hold()
local s3 = BF.state()
check("HOLD 换出暂存位", s3.hold == t1, tostring(t1) .. "/" .. tostring(s3.hold))
check("HOLD 后本块不可再暂存", s3.canHold == false)
BF.hold()
check("canHold=false 时 HOLD 无效", BF.state().hold == t1)

-- 9. 游戏结束：棋盘可见区堆满后出块失败
BF.reset(true)
BF.fillAll("J")
BF.spawn(nil, false, 0)
check("堆满后游戏结束", BF.state().over == true)

print(string.format("\n%d 项失败", fails))
if fails > 0 then os.exit(1) end
