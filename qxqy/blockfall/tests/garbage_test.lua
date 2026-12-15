-- 垃圾行抬升预览 / 阻挡预警：手写用例（值都对着 engine.js 的口径写）
-- 更彻底的逐字段比对在 tests/warn_diff_test.lua（181 条原版夹具）。
dofile("qxqy/blockfall/game.lua")
local BF = _G.BF
local fails = 0
local function check(name, cond, extra)
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end

BF.tune.mode = "backfire"
BF.reset(true)

-- ① 预览的 G：backfire + pending；都为 0 才退回攻击条最老一波
BF.setBackfire(5)
BF.setPendingRaw(0)
BF.setAtkRaw({})
check("预览：G = 5（反噬待抬）", BF.gpLines() == 5, BF.gpLines())

BF.setPendingRaw(3)
check("预览：backfire + pending 相加", BF.gpLines() == 8, BF.gpLines())

BF.setBackfire(0); BF.setPendingRaw(0); BF.setAtkRaw({ 4, 2 })
check("预览：没有待抬时退回攻击条第一波", BF.gpLines() == 4, BF.gpLines())

BF.setAtkRaw({})
check("预览：什么都没有 → G=0（不画）", BF.gpLines() == 0, BF.gpLines())

-- 马拉松 / 大师模式：原版 gpPendingLinesLeft 直接返回 0（没有预览）
BF.tune.mode = "marathon"
BF.setBackfire(5)
check("预览：马拉松模式不预览", BF.gpLines() == 0, BF.gpLines())
BF.tune.mode = "backfire"

-- ② 预览模型：y 以「行」为单位（0 = 场地可见顶），可见区 20.5 行
BF.reset(true)
BF.setBackfire(5)
local m = BF.gpModel()
check("模型：空场地抬 5 行 → 顶部在 15.5 行", m and m.ys[0] == 15.5, m and m.ys[0])
check("模型：每列都带 heights", m and m.heights[0] == 0, m and m.heights[0])
check("模型：未超出可见顶 → clamped=false", m and m.clamped == false, m and tostring(m.clamped))

BF.setBackfire(21)
m = BF.gpModel()
check("模型：抬 21 行 → 超出可见顶（clamped）", m and m.clamped == true, m and tostring(m.clamped))

BF.setBackfire(0)
check("模型：G=0 时不返回模型", BF.gpModel() == nil)

-- ③ 危险阈值：maxH + G ≥ 17（① 生成位 ❌ 的开关）
BF.reset(true)
BF.setBackfire(0)
check("危险：空场地 + 无垃圾 → 不危险", BF.danger() == false)

local function column(rows, cols)
  for _, r in ipairs(rows) do
    for _, c in ipairs(cols) do BF.setCell(r, c, "I") end
  end
end

BF.reset(true)
column({ 14, 15, 16, 17, 18, 19 }, { 0, 1, 2, 3, 4, 5, 6, 7, 8 })   -- 6 行、留第 9 列
BF.setBackfire(0)
check("危险：堆 6 行 + 0 垃圾 → 不危险", BF.danger() == false)
BF.setBackfire(11)
check("危险：堆 6 行 + 11 行垃圾 = 17 → 危险", BF.danger() == true, BF.gpLines())

-- ④ 生成位预测：抬垃圾把堆顶推进生成区时，位置要跟着上移（原版 bwPredictSpawnSpot）
--    堆 16 行（可见行 4..19，留第 9 列）→ 堆顶在矩阵行 24
BF.reset(true)
column({ 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19 },
  { 0, 1, 2, 3, 4, 5, 6, 7, 8 })
BF.setQueue({ "O", "T", "L" })
BF.clearCur()
BF.setBackfire(0)
local p0 = BF.pred()
check("预测：出块窗口 → 生成位在可见第 0 行", p0 and p0.y == 20, p0 and p0.y)
BF.setBackfire(3)
local p3 = BF.pred()
check("预测：抬 3 行后生成位上移 1 格（19）", p3 and p3.y == 19, p3 and p3.y)

-- ⑤ 场地风险（= 预览线变红 / ③ 场地红框）：当前块硬降锁定 + 吃这波垃圾后下一块放不下
BF.setCurRaw("O", 0, 4, 20)
BF.setBackfire(0)
check("风险：同盘面 + 0 垃圾 → 不危险", BF.fieldRisk() == false)
BF.setBackfire(20)
check("风险：20 行垃圾 → 危险（抬升把方块顶出）", BF.fieldRisk() == true)

-- ⑥ 开关存在且默认开（engine.js DEFAULT_TUNE 同义）
check("开关：垃圾行预览默认开", BF.tune.garbagePreview == true)
check("开关：阻挡预警默认开", BF.tune.blockWarn == true)

print(string.format("\n%d 项失败", fails))
if fails > 0 then os.exit(1) end
