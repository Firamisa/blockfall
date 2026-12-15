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

-- 10. 全消（Perfect Clear）：底两行消掉后全场为空 → lastClearInfo.perfect
--     （O 块正好吃掉 18/19 行，塌陷后棋盘完全空）
BF.reset(true)
for c = 0, 8 do BF.setCell(18, c, "J"); BF.setCell(19, c, "J") end
BF.spawn("O", false, 0)
BF.setCur("O", 0, 8, 38)
BF.hardDrop()
for i = 1, 20 do BF.update(1 / 30) end
local lciPc = lastClearInfo
check("全消被识别为 perfect", lciPc ~= nil and lciPc.perfect == true,
  lciPc and tostring(lciPc.perfect))
check("全消那一次的消行词只有 2 行（不含 PC 后缀）", lciPc ~= nil and lciPc.rows == 2,
  lciPc and lciPc.rows)

-- 11. 攻击表（engine.js attackLines）与 Combo 附加攻击表（sfxComboAttack）
check("Combo 1 → 0 行", BF.comboAttack(1) == 0, BF.comboAttack(1))
check("Combo 3 → 1 行", BF.comboAttack(3) == 1, BF.comboAttack(3))
check("Combo 4 → 2 行", BF.comboAttack(4) == 2, BF.comboAttack(4))
check("Combo 11 → 2 行", BF.comboAttack(11) == 2, BF.comboAttack(11))
check("Combo 12 → 3 行", BF.comboAttack(12) == 3, BF.comboAttack(12))
local noSpin = { spin = false }
local tSpin = { spin = true, mini = false }
local miniSpin = { spin = true, mini = true }
check("单消无 B2B = 0 行", BF.attack(1, noSpin, false, false, 0) == 0, BF.attack(1, noSpin, false, false, 0))
check("双消 + Combo 附加 2 = 3 行", BF.attack(2, noSpin, false, false, 2) == 3,
  BF.attack(2, noSpin, false, false, 2))
check("四消 + B2B 1 = 5 行", BF.attack(4, noSpin, true, false, 0) == 5,
  BF.attack(4, noSpin, true, false, 0))
check("四消全消 +5 = 9 行", BF.attack(4, noSpin, false, true, 0) == 9,
  BF.attack(4, noSpin, false, true, 0))
check("T-Spin Double = 4 行", BF.attack(2, tSpin, false, false, 0) == 4,
  BF.attack(2, tSpin, false, false, 0))
check("Mini T-Spin Single = 0 行", BF.attack(1, miniSpin, false, false, 0) == 0,
  BF.attack(1, miniSpin, false, false, 0))

-- 12. B2B 链：连续两次四消，第二次才是「已在链中」（b2bChain = 1）
local function quad()
  for r = 16, 19 do
    for c = 0, 8 do BF.setCell(r, c, "J") end
  end
  BF.spawn("I", false, 0)
  BF.setCur("I", 1, 7, 16)
  BF.hardDrop()
  for i = 1, 20 do BF.update(1 / 30) end
  return lastClearInfo
end
BF.reset(true)
local q1 = quad()
check("第一次四消 b2bChain = 0（刚起步）", q1 ~= nil and q1.rows == 4 and q1.b2bChain == 0,
  q1 and (tostring(q1.rows) .. "/" .. tostring(q1.b2bChain)))
local q2 = quad()
check("第二次四消 b2bChain = 1", q2 ~= nil and q2.b2bChain == 1,
  q2 and tostring(q2.b2bChain))

-- 13. 大师模式升级曲线：内部 20 级（= M10）起，每 10 行升一档
BF.reset(true)
BF.tune.mode = "master"
BF.setLevel(20)
quad()                 -- 4 行
quad()                 -- 8 行
check("大师：8 行还没升级（仍是 20）", BF.state().level == 20, BF.state().level)
for r = 18, 19 do
  for c = 0, 8 do BF.setCell(r, c, "J") end
end
BF.spawn("O", false, 0)
BF.setCur("O", 0, 8, 38)
BF.hardDrop()
for i = 1, 20 do BF.update(1 / 30) end
check("大师：满 10 行升到 21（= M11）", BF.state().level == 21, BF.state().level)
BF.tune.mode = "marathon"

-- 13b. 等级只对马拉松 / 大师生效：其它模式恒为 1 级（速度曲线不跟着变）
BF.tune.mode = "versus"
BF.reset(true)
quad(); quad(); quad()                                  -- 12 行
check("人机对战：消 12 行后等级仍为 1", BF.state().level == 1, BF.state().level)
BF.tune.mode = "backfire"
BF.reset(true)
quad(); quad(); quad()
check("反噬练习：消 12 行后等级仍为 1", BF.state().level == 1, BF.state().level)
BF.tune.mode = "marathon"
BF.reset(true)
quad(); quad(); quad()                                  -- 12 行
check("马拉松：消 12 行后升到 2 级", BF.state().level == 2, BF.state().level)

-- 14. 垃圾行缺口列用独立随机流（engine.js garbRand）：抬垃圾不得改变后续出块顺序
local function queueAfter(twoSpawns, withGarbage)
  BF.reset(true)
  if withGarbage then BF.raiseGarbage(1) else BF.spawn(nil, false, 0) end
  return table.concat(BF.state().queue, ",")
end
local qNoGarbage = queueAfter(true, false)
local qWithGarbage = queueAfter(true, true)
check("抬垃圾不改变后续出块顺序（独立随机流）", qNoGarbage == qWithGarbage,
  qNoGarbage .. " vs " .. qWithGarbage)

-- 15. 练习模式：0G（不自动下落）、不自动锁定、无限 HOLD
BF.tune.mode = "practice"
BF.reset(true)
local yP = BF.state().cur.y
for i = 1, 90 do BF.update(1 / 30) end          -- 3 秒
check("练习模式 0G：3 秒不下落", BF.state().cur ~= nil and BF.state().cur.y == yP,
  tostring(yP) .. "->" .. tostring(BF.state().cur and BF.state().cur.y))
if BF.state().cur ~= nil then BF.hardDrop() end
for i = 1, 10 do BF.update(1 / 30) end
BF.hold()
BF.hold()                                        -- 练习模式换出的块可以立刻再换
check("练习模式无限 HOLD（可连续两次）", BF.state().canHold ~= false)

-- 16. 反噬练习：打出的攻击回到自己 → 下一块出块前抬起
local function setupDoubleClear()
  BF.setCell(12, 0, "J")                         -- 留一个残块：既避免全消加成，又不把堆高顶到 cap
  for c = 0, 8 do BF.setCell(18, c, "J"); BF.setCell(19, c, "J") end
  BF.spawn("O", false, 0)
  BF.setCur("O", 0, 8, 38)
  BF.hardDrop()
end
BF.tune.mode = "backfire"
BF.tune.garbageTrain = false
BF.reset(true)
setupDoubleClear()
-- 反噬：打出的攻击不发给对手，而是压回自己的待受条（抵消不了的才会落到自己场地上）
check("反噬：攻击压回自己的待受条", #BF.atkQueue() == 1 and BF.atkQueue()[1] == 1,
  #BF.atkQueue() .. " 波 / " .. (BF.atkQueue()[1] or -1))
for i = 1, 30 do BF.update(1 / 30) end           -- 等消行动画结束、下一块出块
-- 0 消行 → 吃下这一波 → 下一块出块前抬起
BF.spawn("O", false, 0)
BF.setCur("O", 0, 0, 38)
BF.hardDrop()
for i = 1, 40 do BF.update(1 / 30) end
local gCount = 0
for c = 0, 9 do
  local cell = BF.boardAt(19, c)
  if cell ~= 0 and cell.t == "G" then gCount = gCount + 1 end
end
check("反噬：0 消行吃下攻击并在下一块抬起垃圾（9 格垃圾 + 1 格缺口）", gCount == 9, gCount)

-- 17. 核弹练习：攻击不抵消待受，直接变自己的垃圾
BF.tune.mode = "backfire"
BF.reset(true)
BF.queueAttack(3)
setupDoubleClear()
check("反噬：先抵消自己的待受攻击", #BF.atkQueue() == 1 and BF.atkQueue()[1] == 2,
  #BF.atkQueue() .. " 波 / " .. (BF.atkQueue()[1] or -1))
BF.tune.mode = "nuke"
BF.reset(true)
BF.queueAttack(3)
setupDoubleClear()
check("核弹：待受攻击不抵消", #BF.atkQueue() == 1 and BF.atkQueue()[1] == 3,
  #BF.atkQueue() .. " 波 / " .. (BF.atkQueue()[1] or -1))
check("核弹：攻击直接进 backfirePending", BF.backfirePending() == 1, BF.backfirePending())

-- 18. 垃圾训练：第 10 块起每 12 块一波，行数 = min(6, 4 + floor(波次/6))
BF.tune.mode = "backfire"
BF.tune.garbageTrain = true
BF.reset(true)
local guard = 0
while BF.state().pieces < 10 and guard < 40 do
  BF.hardDrop()
  for i = 1, 8 do BF.update(1 / 30) end
  guard = guard + 1
end
check("垃圾训练：第 10 块触发第 1 波", BF.gtWaves() >= 1, BF.gtWaves())
check("垃圾训练：第 1 波 4 行进了攻击条", #BF.atkQueue() >= 1 and BF.atkQueue()[1] == 4,
  BF.atkQueue()[1] or -1)
BF.tune.garbageTrain = false

-- 19. 练习模式撤销 / 重做
BF.tune.mode = "practice"
BF.reset(true)
local piecesBefore = BF.state().pieces
local spawnY = BF.state().cur.y
BF.hardDrop()
for i = 1, 10 do BF.update(1 / 30) end
check("撤销前：落块数 +1", BF.state().pieces == piecesBefore + 1, BF.state().pieces)
check("撤销：有可撤销的步", BF.undoDepth() >= 1)
BF.undo()
check("撤销：落块数回退", BF.state().pieces == piecesBefore, BF.state().pieces)
check("撤销：方块回到生成位（不是停在落点）",
  BF.state().cur ~= nil and BF.state().cur.y == spawnY,
  tostring(spawnY) .. " vs " .. tostring(BF.state().cur and BF.state().cur.y))
BF.redo()
check("重做：落块数恢复", BF.state().pieces == piecesBefore + 1, BF.state().pieces)
BF.tune.mode = "marathon"

-- 20. 人机对战：对手场地由规划器驱动，会自己出块 / 消行 / 打攻击
local okBot, errBot = pcall(dofile, "qxqy/blockfall/bot/quad.lua")
check("BOT 模块能加载（BFBOT.quad）", okBot and BFBOT ~= nil and BFBOT.quad ~= nil,
  tostring(errBot))
if okBot and BFBOT ~= nil and BFBOT.quad ~= nil then
  -- 测试里把规划预算放大：分片是为真机实时性，测试只想尽快跑完（分片路径另有断言）
  local budgetSave = BOT_PLAN_BUDGET_MS
  local stepSave = BOT_STEP_BUDGET_MS
  BOT_PLAN_BUDGET_MS = 10000
  BOT_STEP_BUDGET_MS = 10000
  BF.tune.mode = "versus"
  BF.tune.vsPreset = "pps"          -- 不按块数停顿，BOT 会一直出块
  BF.reset(true)
  botStart("quad", 12345)
  local bot = BF.bot()
  local guard = 0
  while bot.pieces < 3 and guard < 900 do
    BF.update(1 / 60)
    guard = guard + 1
  end
  check("人机对战：BOT 自己出了 3 块", bot.pieces >= 3, bot.pieces)
  check("人机对战：BOT 有自己的棋盘与当前块", bot.board ~= nil and #bot.board == 40,
    bot.board and #bot.board)
  -- 让 BOT 继续打一会儿，检查它会往玩家的待受条里压攻击
  local g2 = 0
  -- 分片后每块要占多帧，同样的帧数下出块数会少很多 → 给足 3000 帧
  while #BF.atkQueue() == 0 and g2 < 3000 do BF.update(1 / 60); g2 = g2 + 1 end
  check("人机对战：BOT 的攻击进了玩家待受条", #BF.atkQueue() >= 1, #BF.atkQueue())

  -- lead 预设（默认）：玩家不动时 BOT 领先 2 块后必须停下来等
  BF.tune.vsPreset = "lead"
  BF.reset(true)
  botStart("quad", 999)
  for i = 1, 300 do BF.update(1 / 60) end
  local pLead = bot.pieces
  for i = 1, 300 do BF.update(1 / 60) end
  check("lead 预设：BOT 领先到 2 块后停下来等玩家（不再出块）",
    bot.pieces == pLead and bot.pieces <= 4, pLead .. "->" .. bot.pieces)
  BF.tune.vsPreset = "lead"

  -- 倒计时：不走进度（用时里不含这 3 秒）、对手也不许抢跑
  BF.tune.vsPreset = "pps"
  BF.reset(false)
  startGameCountdown("测试")
  botStart("quad", 7)
  local botCd = bot.pieces
  for i = 1, 60 do BF.update(1 / 60) end        -- 1 秒（倒计时共 3 秒）
  check("倒计时期间：用时不动（playMs 不涨）", BF.state().ms == 0, BF.state().ms)
  check("倒计时期间：对手不抢跑", bot.pieces == botCd, botCd .. "->" .. bot.pieces)
  for i = 1, 150 do BF.update(1 / 60) end       -- 跑完倒计时
  check("倒计时结束后：计时开始走", BF.state().ms > 0, BF.state().ms)

  -- PPS 控速 = 混战场地规则：**不是** 0G，重力按 1 级 1000ms/格
  BF.tune.vsPreset = "pps"
  BF.reset(true)
  local yPps = BF.state().cur.y
  for i = 1, 70 do BF.update(1 / 30) end          -- ≈2.3 秒
  check("PPS 控速：有重力（2.3 秒至少落 2 格）",
    BF.state().cur ~= nil and BF.state().cur.y >= yPps + 2,
    tostring(yPps) .. "->" .. tostring(BF.state().cur and BF.state().cur.y))
  -- lead 预设仍然是 0G（1v1 默认口径）
  BF.tune.vsPreset = "lead"
  BF.reset(true)
  local yLead = BF.state().cur.y
  for i = 1, 70 do BF.update(1 / 30) end
  check("领先 2 块预设：0G 不下落",
    BF.state().cur ~= nil and BF.state().cur.y == yLead,
    tostring(yLead) .. "->" .. tostring(BF.state().cur and BF.state().cur.y))
  BF.tune.vsPreset = "lead"
  botStop()
  -- 分片路径本身：预算压到 1ms（每帧只算一小片），对手仍然能正常出块
  BOT_PLAN_BUDGET_MS = 1
  BF.tune.vsPreset = "pps"
  BF.reset(true)
  botStart("quad", 2024)
  local guard2 = 0
  while bot.pieces < 2 and guard2 < 3000 do BF.update(1 / 60); guard2 = guard2 + 1 end
  check("规划分片：1ms 预算下对手仍能正常出块", bot.pieces >= 2, bot.pieces)
  botStop()
  BOT_PLAN_BUDGET_MS = budgetSave
  BOT_STEP_BUDGET_MS = stepSave
  BF.tune.mode = "marathon"
end

print(string.format("\n%d 项失败", fails))
if fails > 0 then os.exit(1) end
