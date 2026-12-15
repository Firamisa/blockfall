-- 垃圾行抬升预览 / 方块阻挡预警：与 engine.js 的**逐字段差分**回归
-- 夹具由 `qxqy/blockfall/tools/warn_fixtures.mjs` 生成（原版函数逐字提取，现场算期望值）。
--
-- 跑法（仓库根目录）：
--   <node> <luanode.js> qxqy/blockfall/tests/warn_diff_test.lua
--
-- 比对字段（全部来自 engine.js 同名函数）：
--   gpPendingLinesLeft → BF.gpLines          预览 G
--   gpPreviewModel     → BF.gpModel          每列抬升后顶部 y（行）/ clamped
--   bwDangerLevel      → BF.danger           maxH + G ≥ 17（① 生成位 ❌ 的开关）
--   bwPredictSpawnSpot → BF.pred             预测生成位（含硬降锁定/消行/抬升）
--   bwFieldRisk        → BF.fieldRisk        ③ 场地红框（同时决定预览线变红）
--   bwHoldTopout       → BF.holdRisk         ② HOLD 卡红框
--   bot 侧：gpPendingLinesBot / bwDangerLevel / bwPredictSpawnSpot / bwFieldRisk
dofile("qxqy/blockfall/game.lua")
local BF = _G.BF
local F = dofile("qxqy/blockfall/tests/fixtures/warn_fixtures.lua")

local fails, checks = 0, 0
local MAXSHOW = 40           -- 最多打印多少条失败明细

local function fail(msg)
  fails = fails + 1
  if fails <= MAXSHOW then print("FAIL " .. msg) end
end

local function eq(name, got, want)
  checks = checks + 1
  if got ~= want then fail(string.format("%s: got %s, want %s", name, tostring(got), tostring(want))) end
end

local function eqNum(name, got, want)
  checks = checks + 1
  if want == nil then
    if got ~= nil then fail(string.format("%s: got %s, want nil", name, tostring(got))) end
    return
  end
  if got == nil or math.abs(got - want) > 1e-6 then
    fail(string.format("%s: got %s, want %s", name, tostring(got), tostring(want)))
  end
end

local function eqCells(name, got, want)
  checks = checks + 1
  if want == nil then
    if got ~= nil then fail(name .. ": got cells, want nil") end
    return
  end
  if got == nil or #got ~= #want then
    fail(string.format("%s: cell count %s, want %d", name, tostring(got and #got), #want))
    return
  end
  for i = 1, #want do
    local gc = got[i].c or got[i][1]
    local gr = got[i].r or got[i][2]
    if gc ~= want[i][1] or gr ~= want[i][2] then
      fail(string.format("%s: cell[%d] = (%s,%s), want (%d,%d)", name, i,
        tostring(gc), tostring(gr), want[i][1], want[i][2]))
      return
    end
  end
end

local function eqPred(name, got, want)
  checks = checks + 1
  if want == nil then
    if got ~= nil then fail(name .. ": got a prediction, want nil") end
    return
  end
  if got == nil then fail(name .. ": got nil, want a prediction") return end
  eq(name .. ".x0", got.x0, want.x0)
  eq(name .. ".y", got.y, want.y)
  eq(name .. ".topout", got.topout and true or false, want.topout)
  eq(name .. ".cleared", got.cleared, want.cleared)
  eq(name .. ".liftedG", got.liftedG, want.liftedG)
  eq(name .. ".liftTopout", got.liftTopout and true or false, want.liftTopout)
  eq(name .. ".spawnWindow", got.spawnWindow and true or false, want.spawnWindow)
  eqCells(name .. ".cells", got.cells, want.cells)
end

for _, f in ipairs(F) do
  local e = f.expect
  local nm = f.name

  BF.setMode(f.mode)
  BF.loadBoard(f.board)
  BF.setQueue(f.queue)
  if f.cur then BF.setCurRaw(f.cur.type, f.cur.rot, f.cur.x, f.cur.y) else BF.clearCur() end
  BF.setHoldRaw(f.hold)
  BF.setCanHold(f.canHold)
  BF.setClutch(f.clutch)
  BF.setBackfire(f.backfire)
  BF.setPendingRaw(f.pending)
  BF.setAtkRaw(f.atk)
  BF.botLoad(f.bot)

  -- ① 预览的 G
  eq(nm .. " gpG", BF.gpLines(), e.gpG)

  -- ② 预览模型
  local m = BF.gpModel()
  if e.gpYs == nil then
    checks = checks + 1
    if m ~= nil then fail(nm .. " gpModel: got a model, want nil") end
  else
    checks = checks + 1
    if m == nil then
      fail(nm .. " gpModel: got nil, want a model")
    else
      for c = 0, 9 do eqNum(string.format("%s gpYs[%d]", nm, c), m.ys[c], e.gpYs[c + 1]) end
      eq(nm .. " gpClamped", m.clamped and true or false, e.gpClamped)
      eq(nm .. " gpMaxH", m.maxH, e.maxH)
    end
  end

  -- ③ 危险阈值（① 的开关）
  local danger, maxH = BF.danger()
  eq(nm .. " danger", danger and true or false, e.danger)
  eq(nm .. " maxH", maxH, e.maxH)

  -- ④ 生成位预测
  eqPred(nm .. " pred", BF.pred(), e.pred)

  -- ⑤ 场地风险（= 预览线变红）
  eq(nm .. " fieldTopout", BF.fieldRisk() and true or false, e.fieldTopout)
  -- engine.js gpFieldRed：模式门控 + bwFieldRisk；预览线只在有 G 时画，两者等价
  local modeOK = (f.mode == "versus") or (f.mode == "backfire") or (f.mode == "nuke")
  eq(nm .. " gpRed", (modeOK and BF.fieldRisk()) and true or false, e.gpRed)

  -- ⑥ HOLD 风险
  eq(nm .. " holdTopout", BF.holdRisk() and true or false, e.holdTopout)

  -- ⑦ BOT 侧
  eq(nm .. " botG", BF.botLines(), e.botG)
  local bd, bmh = BF.botDanger()
  eq(nm .. " botDanger", bd and true or false, e.botDanger == true)
  eq(nm .. " botMaxH", bmh, e.botMaxH or 0)
  eqPred(nm .. " botPred", BF.botPred(), e.botPred)
  eq(nm .. " botFieldTopout", BF.botRisk() and true or false, e.botFieldTopout)
end

print(string.format("\n差分：%d 条夹具 / %d 项断言 / %d 项失败", #F, checks, fails))
if fails > 0 then os.exit(1) end
