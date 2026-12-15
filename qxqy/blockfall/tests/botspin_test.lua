-- 对手（BOT）规则回归：T-Spin 判定 / 混战 500ms 待生效攻击 / 统计 / PPS 重力
dofile("qxqy/blockfall/game.lua")
dofile("qxqy/blockfall/bot/quad.lua")
local BF = _G.BF
local fails = 0
local function check(name, cond, extra)
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end

BF.tune.mode = "versus"
BF.tune.vsPreset = "lead"   -- 先按「非混战」验 T-Spin 与统计；混战在最后单独测

-- T 的 rot2 形状 = 「第 y+1 行占 x..x+2、第 y+2 行占 x+1」，
-- 摆在 (3,37) → 占 (38,3)(38,4)(38,5) + (39,4)，清第 38、39 两行。
-- 标准 TSD 槽：第 37 行 x / x+2 两侧有墙（只能转进去 → 才算 T-Spin）。
local function fillExcept(row, except)
  local cols = {}
  for c = 0, 9 do cols[c] = (except[c] == nil) end
  BF.botFill(row, cols)
end
local function setupTSD()
  BF.botResetBoard(true)
  BF.botFill(37, { [3] = true, [5] = true })
  fillExcept(38, { [3] = 1, [4] = 1, [5] = 1 })
  fillExcept(39, { [4] = 1 })
end

-- 1. T-Spin Double
BF.botResetBoard()
setupTSD()
local lines1, atk1, spin1 = BF.botForceLock("T", 2, 3, 37, "rotate", 0)
check("对手 T-Spin：判定成立", spin1 ~= nil and spin1.spin == true, spin1 and tostring(spin1.spin))
check("对手 T-Spin Double：不是 Mini", spin1 ~= nil and spin1.mini == false, spin1 and tostring(spin1.mini))
check("对手 T-Spin Double：攻击 4 行（普通双消只有 1）", atk1 == 4, atk1)
check("对手统计：只统计消行数（不计分）", lines1 == 2, lines1)

-- 2. 同样形状但最后动作是移动 → 不算 T-Spin
BF.botResetBoard()
setupTSD()
local lines2, atk2, spin2 = BF.botForceLock("T", 2, 3, 37, "move", 0)
check("对照：最后动作是移动 → 不算 T-Spin", spin2 ~= nil and spin2.spin == false)
check("对照：普通双消攻击 1 行", atk2 == 1, atk2)

-- 3. T-Spin Single
BF.botResetBoard()
BF.botFill(37, { [3] = true, [5] = true })
fillExcept(39, { [4] = 1 })
local lines3, atk3 = BF.botForceLock("T", 2, 3, 37, "rotate", 0)
check("T-Spin Single：攻击 2 行", atk3 == 2, atk3)

-- 4. 混战规则（PPS 控速）：攻击先进 500ms 待生效队列
BF.tune.vsPreset = "pps"
BF.tune.mode = "versus"
BF.reset(true)
BF.atkClear()
BF.forcePlayerAttack(4)
local bot = BF.bot()
check("混战：攻击不立刻进对手攻击条", #bot.atkQueue == 0, #bot.atkQueue)
check("混战：对手待生效队列有 4 行", BF.stagedRows("bot") == 4, BF.stagedRows("bot"))
for i = 1, 20 do BF.update(1 / 60) end      -- ≈0.33 秒
check("混战：不到 500ms 仍未生效", #bot.atkQueue == 0 and BF.stagedRows("bot") == 4,
  "#" .. #bot.atkQueue .. " staged=" .. BF.stagedRows("bot"))
for i = 1, 20 do BF.update(1 / 60) end      -- 累计 ≈0.67 秒
check("混战：500ms 后转成真攻击", #bot.atkQueue == 1 and BF.stagedRows("bot") == 0,
  "#" .. #bot.atkQueue .. " staged=" .. BF.stagedRows("bot"))

-- 5. 非混战规则：攻击立刻进对方攻击条
BF.tune.vsPreset = "lead"
BF.reset(true)
BF.atkClear()
BF.forcePlayerAttack(4)
check("非混战：攻击立刻进对手攻击条", #BF.bot().atkQueue == 1, #BF.bot().atkQueue)
check("非混战：没有待生效队列", BF.stagedRows("bot") == 0, BF.stagedRows("bot"))

-- 6. PPS 控速 = 混战场地规则：对手也有重力（1 级 1000ms/格）
BF.tune.vsPreset = "pps"
BF.tune.mode = "versus"
BF.reset(true)
botStart("quad", 7)
local bb = BF.bot()
local g = 0
while bb.cur == nil and g < 300 do BF.update(1 / 60); g = g + 1 end
-- 直接把重力累计推到临界前：3 帧内应该掉一格（此时规划还没算完，不会有动作干扰）
bb.gravityAcc = 1000 - 1
local yG0 = bb.cur and bb.cur.y or -1
for i = 1, 3 do BF.update(1 / 60) end
check("PPS 混战：对手的块会被重力往下推", bb.cur ~= nil and bb.cur.y == yG0 + 1,
  tostring(yG0) .. "->" .. tostring(bb.cur and bb.cur.y))
botStop()

-- 7. 落块数只统计「已落下」的块；出块时重力/锁定累计必须归零
BF.tune.vsPreset = "pps"
BF.tune.mode = "versus"
BF.reset(true)
botStart("quad", 11)
local b7 = BF.bot()
local g7 = 0
while b7.cur == nil and g7 < 300 do BF.update(1 / 60); g7 = g7 + 1 end
check("落块数：只是出块（还没落下）→ 0", b7.pieces == 0, b7.pieces)
b7.gravityAcc, b7.lockAcc = 800, 400
local p7, ga7, la7 = BF.botForceSpawn()
check("出块时：落块数不变", p7 == 0, p7)
check("出块时：重力累计归零", ga7 == 0, ga7)
check("出块时：锁定累计归零", la7 == 0, la7)
botStop()

print(string.format("\n%d 项失败", fails))
if fails > 0 then os.exit(1) end
