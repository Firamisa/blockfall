-- ============================================================================
-- Hydrogen-TSpin 规划器 · Lua 5.3 版
-- ----------------------------------------------------------------------------
-- 本文件是 src/shared/hydrogen-tspin.js（1336 行 ES5 IIFE，纯算法）的**逐行翻译**：
-- 同一套 40×10 位棋盘、同一 BFS/beam 搜索、同一评估权重、同一 tie-break。
-- 不重新设计、不简化、不做“更聪明”的改动。
--
-- 对外契约：
--   BFBOT.hydrogen.plan(state) -> { "left", "right", ..., "hard" }
--   动作词汇只有 left / right / soft / cw / ccw / hold / hard，末尾一定是 hard。
--   与 JS 的 aiHydrogenPlan(state) 完全等价（含异常/不可执行时退回 { "hard" }）。
--
-- 无协程的「按工作单元中断」接口（千星沙箱没有 coroutine 库时用这套）：
--   BFBOT.hydrogen.planBegin(state) -- 根层：buildRoots 的全部工作；true 表示还要继续
--   BFBOT.hydrogen.planStep()       -- 推进一个工作单元（一个落点 / 一次 ps 生成）；
--                                      true = 还没完，false = 算完（已收尾）
--   BFBOT.hydrogen.planResult()     -- 取动作表（中途取只会得到安全的 { "hard" }）
--   BFBOT.hydrogen.layerCount()     -- 返回 层数上限, 已推进层数
--   BFBOT.hydrogen.lastError()      -- 最近一次内部异常（nil = 没有）, 累计异常数
--   plan(state) = planBegin + while planStep() do end + planResult（旧行为逐位不变）
-- 分片粒度（luanode）：planStep p50≈0.4ms / p99≈4.7ms / max≈72ms；planBegin 11~237ms
-- （根层一次算完，是剩下最大的一片）。
--
-- state 格式（0 基，和 JS 读的一致）：
--   state = {
--     board = { [0..39] = { [0..9] = truthy_or_falsy } },
--     cur   = { type = "T", rot = 0, x = 3, y = 20 },
--     next  = { "I", "J", "L", "O", "S" },
--     hold  = "T" or nil,
--     canHold = true,
--     -- 下面这些 JS 也会读，fixtures 里覆盖到：
--     b2b = false, combo = -1, garbage = 0, garbageWaves = {2, 3},
--     opp = { board = {...}, garbage = 0 },
--   }
--
-- 结构：整个实现包在立即执行的匿名函数 ;(function() ... end)() 里
-- （与 bot/quad.lua 一致），常量/函数的 local 活在嵌套函数作用域，拼进主 chunk 时
-- 只增加 0 个顶层 local —— 主 chunk 有 200 个 local 的硬上限。
--
-- 时间分片：搜索的节点/候选边界与归并排序内部都有 BOT_YIELD()，把 plan 放进协程后
-- 每帧只算几毫秒、算不完下一帧接着算（luanode 上分片 p50≈0.4ms / p99≈1.6ms）。
-- 非协程调用（直接 plan(state)）时 isyieldable() 为 false → 立即返回，结果不变。
--
-- SHAPES / 踢墙表在模块内部自带，取值与 src/shared/engine.js 的 BASE_MATRIX /
-- KICK_* 一致（kickTable 默认 srsPlus = true → I 用 KICK_I_PLUS，其余 JLSTZ）。
-- ============================================================================

BFBOT = BFBOT or {}

-- 立即执行的匿名函数（和 bot/quad.lua 一样）：把上面这一大堆常量的 local 关在
-- 嵌套函数作用域里，拼进主 chunk 时只占 0 个额外 local（主 chunk 有 200 个上限）。
;(function()
  local floor = math.floor

  -- ---------------------------------------------------------------- 基础判断
  -- JS 的 falsy：nil / false / 0。棋盘格在真机上放的是块字母（"T"/"G"/…），
  -- fixtures 里同口径；0 视作空。
  local function isTrue(v)
    if v == nil or v == false then return false end
    if v == 0 then return false end
    return true
  end

  -- JS 的 x | 0（ToInt32）：截断到整数后取低 32 位的有符号值。
  local function toI32(x)
    if type(x) ~= "number" then return 0 end
    if x ~= x then return 0 end
    x = (x < 0) and math.ceil(x) or floor(x)
    local m = x % 4294967296
    if m >= 2147483648 then m = m - 4294967296 end
    return m
  end

  -- ------------------------------------------------ 协作式让出（时间分片）
  -- 千星的规划器必须跑在主更新循环里：把 plan 放进协程，每帧给它几毫秒预算。
  -- 这个函数只在「节点/候选/一层的循环体开头」被调用；非协程调用时
  -- coroutine.isyieldable() 为 false → 立即返回，行为与没有让出点时完全一致。
  -- 计数节流到每 BOT_YIELD_EVERY 个边界才真的检查一次，开销可忽略，
  -- 且不改变任何计算顺序（只插入暂停点，不插入运算）。
  local function BOT_YIELD_NOW()
    if type(coroutine) ~= "table" then return end
    if type(coroutine.isyieldable) ~= "function" then return end
    local okIs, y = pcall(coroutine.isyieldable)
    if okIs and y then coroutine.yield() end
  end
  -- 每 4 个节点/候选边界让出一次：luanode 上一次 yield/resume 只要 ~7µs，
  -- 4 个边界 ≈ p99 < 2ms 的分片；再密就只是白花让出开销。
  local BOT_YIELD_EVERY = 4
  local botYieldTick = 0
  local function BOT_YIELD()
    botYieldTick = botYieldTick + 1
    if botYieldTick < BOT_YIELD_EVERY then return end
    botYieldTick = 0
    BOT_YIELD_NOW()
  end

  -- ------------------------------------------- 引擎常量（hydrogen-tspin.js:30-33）
  -- JS 是 typeof TOT !== "undefined" ? TOT : 40。这里用裸名字读取：拼进主 chunk 后
  -- 会命中 head 里的 local TOT/COLS/BUF/SPAWN_UP（与 bot/quad.lua 同一写法），
  -- 单独 dofile 时它们不存在 → 退回 engine.js 的同一组常量。
  local TOT_R = (type(TOT) == "number") and TOT or 40
  local COLS_C = (type(COLS) == "number") and COLS or 10
  local BUF_R = (type(BUF) == "number") and BUF or 20
  local SPAWN_U = (type(SPAWN_UP) == "number") and SPAWN_UP or 2
  local FULL_ROW = (1 << COLS_C) - 1

  local P_NAMES = { "I", "J", "L", "O", "S", "T", "Z" }
  local P_INDEX = { I = 0, J = 1, L = 2, O = 3, S = 4, T = 5, Z = 6 }
  local T_IDX, O_IDX = 5, 3
  -- hydrogen-tspin.js:40-48，表按 ti（0..6）索引，内层是朝向编号
  local UNIQUE_ROTS = {
    [0] = { 0, 1 },
    [1] = { 0, 1, 2, 3 },
    [2] = { 0, 1, 2, 3 },
    [3] = { 0 },
    [4] = { 0, 1 },
    [5] = { 0, 1, 2, 3 },
    [6] = { 0, 1 },
  }
  local WELL_BON = { [0] = 12, -10, 4, 16, 10, 12, 18, 6, -10, 14 }

  -- Search parameters（hydrogen-tspin.js:52-58） 
  local SEARCH_DEPTH = 6
  local BEAM_BY_D = { [0] = 24, 20, 18, 16, 14, 12 }
  local BEAM_WIDTH = 18
  local ROOT_KEEP = 32
  -- 降档接口（默认值 = 原 JS，差分测试按这个跑；沙箱没有协程时调用方可以降档换不卡顿）
  local function setTuning(t)
    if type(t) ~= "table" then return end
    if t.depth then SEARCH_DEPTH = math.max(2, math.floor(t.depth)) end
    if t.beam then BEAM_WIDTH = math.max(2, math.floor(t.beam)) end
    if t.keep then ROOT_KEEP = math.max(2, math.floor(t.keep)) end
    if t.beamByD ~= nil then
      for d = 0, 6 do if t.beamByD[d] ~= nil then BEAM_BY_D[d] = math.floor(t.beamByD[d]) end end
    end
    print(string.format("HYDROGEN tuning depth=%d beam=%d keep=%d", SEARCH_DEPTH, BEAM_WIDTH, ROOT_KEEP))
  end
  local function getTuning() return SEARCH_DEPTH, BEAM_WIDTH, ROOT_KEEP end
  local CLUTCH_PEN = 180

  -- Evaluation weights（hydrogen-tspin.js:61-78） 
  local W_ATK = 100
  local W_B2B = 115
  local W_COMBO = 34
  local W_HOLD_I = 80
  local W_HOLD_T = 32
  local W_HOLE = 32
  local W_COVER_TOP = 10
  local W_COVER_SQ = 3.5
  local W_HOLE_ROW = 14
  local W_ROW_TRANS = 3.5
  local W_COL_TRANS = 6
  local W_BUMP = 6
  local W_BUMP_SQ = 1.5
  local W_SEC_PIT = 16
  local W_READY = 24
  local W_AVG_H = 2.5
  local W_GARB_ROW = 6
  local HOLE_WELL_BON = 14

  -- 每个 plan() 调用会重置的动态权重（JS 里是 module 级 var） 
  local DYN_THREAT = 0
  local DYN_OPP_PRESS = 0

  -- --------------------------------------------- 预计算 popcount / lowest bit
  local POP11 = {}
  local LOWB10 = { [0] = -1 }
  do
    for i = 0, 2047 do
      local x, c = i, 0
      while x ~= 0 do
        c = c + (x & 1)
        x = x >> 1
      end
      POP11[i] = c
    end
    for j = 1, 1023 do
      if (j & 1) ~= 0 then LOWB10[j] = 0 else LOWB10[j] = LOWB10[j >> 1] + 1 end
    end
  end

  -- --------------------------------------- SHAPES / GEO / KICKS（engine.js 口径）
  local BASE_MATRIX = {
    I = { { 0, 0, 0, 0 }, { 1, 1, 1, 1 }, { 0, 0, 0, 0 }, { 0, 0, 0, 0 } },
    J = { { 1, 0, 0 }, { 1, 1, 1 }, { 0, 0, 0 } },
    L = { { 0, 0, 1 }, { 1, 1, 1 }, { 0, 0, 0 } },
    O = { { 1, 1 }, { 1, 1 } },
    S = { { 0, 1, 1 }, { 1, 1, 0 }, { 0, 0, 0 } },
    T = { { 0, 1, 0 }, { 1, 1, 1 }, { 0, 0, 0 } },
    Z = { { 1, 1, 0 }, { 0, 1, 1 }, { 0, 0, 0 } },
  }
  -- 与 engine.js 逐项一致（y 向下为正）
  local KICK_JLSTZ = {
    ["01"] = { { 0, 0 }, { -1, 0 }, { -1, -1 }, { 0, 2 }, { -1, 2 } },
    ["10"] = { { 0, 0 }, { 1, 0 }, { 1, 1 }, { 0, -2 }, { 1, -2 } },
    ["12"] = { { 0, 0 }, { 1, 0 }, { 1, 1 }, { 0, -2 }, { 1, -2 } },
    ["21"] = { { 0, 0 }, { -1, 0 }, { -1, -1 }, { 0, 2 }, { -1, 2 } },
    ["23"] = { { 0, 0 }, { 1, 0 }, { 1, -1 }, { 0, 2 }, { 1, 2 } },
    ["32"] = { { 0, 0 }, { -1, 0 }, { -1, 1 }, { 0, -2 }, { -1, -2 } },
    ["30"] = { { 0, 0 }, { -1, 0 }, { -1, 1 }, { 0, -2 }, { -1, -2 } },
    ["03"] = { { 0, 0 }, { 1, 0 }, { 1, -1 }, { 0, 2 }, { 1, 2 } },
  }
  local KICK_I_PLUS = {
    ["01"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { -2, 1 }, { 1, -2 } },
    ["12"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { -1, -2 }, { 2, 1 } },
    ["23"] = { { 0, 0 }, { 2, 0 }, { -1, 0 }, { 2, -1 }, { -1, 2 } },
    ["30"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { 1, 2 }, { -2, -1 } },
    ["10"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { -1, 2 }, { 2, -1 } },
    ["21"] = { { 0, 0 }, { -2, 0 }, { 1, 0 }, { -2, -1 }, { 1, 2 } },
    ["32"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { 1, -2 }, { -2, 1 } },
    ["03"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { 2, 1 }, { -1, -2 } },
  }
  local function kickTable(name)
    if name == "I" then return KICK_I_PLUS end
    return KICK_JLSTZ
  end

  local SHAPES = {}
  local GEO, KICKS = {}, {}
  do
    local function rotateMatrix(m)
      local n = #m
      local out = {}
      for r = 1, n do
        out[r] = {}
        for c = 1, n do out[r][c] = m[n - c + 1][r] end
      end
      return out
    end
    for ti = 0, 6 do
      local name = P_NAMES[ti + 1]
      local m = BASE_MATRIX[name]
      local states = {}
      for s = 0, 3 do
        local cells = {}
        for r = 1, #m do
          for c = 1, #m do
            if m[r][c] == 1 then cells[#cells + 1] = { r - 1, c - 1 } end
          end
        end
        states[s] = { cells = cells, size = #m }
        m = rotateMatrix(m)
      end
      SHAPES[name] = states
    end

    -- initGeo（hydrogen-tspin.js:100-152）
    for ti = 0, 6 do
      local name = P_NAMES[ti + 1]
      local rots = {}
      for r = 0, 3 do
        local cells = SHAPES[name][r].cells
        local minC, maxC, minR, maxR = 99, -99, 99, -99
        local drs, dcs = {}, {}
        for i = 1, #cells do
          local cr, cc = cells[i][1], cells[i][2]
          drs[i] = cr
          dcs[i] = cc
          if cc < minC then minC = cc end
          if cc > maxC then maxC = cc end
          if cr < minR then minR = cr end
          if cr > maxR then maxR = cr end
        end
        local rowMap = {}
        local uDr, uMask = {}, {}
        for j = 1, #drs do
          local dr, relC = drs[j], dcs[j] - minC
          local at = rowMap[dr]
          if at == nil then
            at = #uDr + 1
            rowMap[dr] = at
            uDr[at] = dr
            uMask[at] = 1 << relC
          else
            uMask[at] = uMask[at] | (1 << relC)
          end
        end
        rots[r] = {
          drs = drs, dcs = dcs,
          minC = minC, maxC = maxC, minR = minR, maxR = maxR,
          maxAX = COLS_C - 1 - (maxC - minC),
          uDr = uDr, uMask = uMask, uLen = #uDr,
        }
      end
      GEO[ti] = rots

      local kt = kickTable(name)
      local kArr = {}
      for from = 0, 3 do
        local cwTo = (from + 1) & 3
        local ccwTo = (from + 3) & 3
        local cw = kt[tostring(from) .. tostring(cwTo)] or { { 0, 0 } }
        local ccw = kt[tostring(from) .. tostring(ccwTo)] or { { 0, 0 } }
        kArr[from] = { cw, ccw }
      end
      KICKS[ti] = kArr
    end
  end

  -- --------------------------------------- BFS 复用缓冲（hydrogen-tspin.js:154-175）
  local SEEN = {}
  local BFS_STAMP = 1
  local Q_MAX = 4096
  local Q_ROT, Q_X, Q_Y, Q_PAR, Q_ACT, Q_LROT, Q_LKICK = {}, {}, {}, {}, {}, {}, {}

  local function nextStamp()
    BFS_STAMP = BFS_STAMP + 1
    if BFS_STAMP >= 1000000000 then
      SEEN = {}
      BFS_STAMP = 1
    end
    return BFS_STAMP
  end

  -- ------------------------------------------------------- 棋盘转换（:177-203）
  local function toBitboard(board)
    local g = {}
    for r = 0, TOT_R - 1 do
      local row = board[r]
      local m = 0
      for c = 0, COLS_C - 1 do
        if isTrue(row[c]) then m = m | (1 << c) end
      end
      g[r] = m
    end
    return g
  end

  local function toGarbboard(board)
    local gb = {}
    for r = 0, TOT_R - 1 do
      local row = board[r]
      local m = 0
      for c = 0, COLS_C - 1 do
        local cell = row[c]
        if cell == "G" or (isTrue(cell) and type(cell) == "table" and cell.t == "G") then
          m = m | (1 << c)
        end
      end
      gb[r] = m
    end
    return gb
  end

  -- liftGridPhys（:205-223）
  local function liftGridPhys(g, gb, eat)
    if eat <= 0 then return { dead = false, grid = g, garb = gb } end
    if eat >= TOT_R then return { dead = true, grid = g, garb = gb } end
    for r = 0, eat - 1 do
      if g[r] ~= 0 then return { dead = true, grid = g, garb = gb } end
    end
    local lg, lgb = {}, {}
    for r2 = 0, TOT_R - eat - 1 do
      lg[r2] = g[r2 + eat]
      lgb[r2] = gb[r2 + eat]
    end
    for r3 = TOT_R - eat, TOT_R - 1 do
      lg[r3] = FULL_ROW
      lgb[r3] = FULL_ROW
    end
    return { dead = false, grid = lg, garb = lgb }
  end

  local function minOccupiedRow(g)
    for r = 0, TOT_R - 1 do
      if g[r] ~= 0 then return r end
    end
    return TOT_R
  end

  -- fitsBit（:232-243）
  local function fitsBit(g, ti, rot, x, y)
    local gd = GEO[ti][rot]
    local ax = x + gd.minC
    if ax < 0 or ax > gd.maxAX then return false end
    if y + gd.maxR >= TOT_R then return false end
    local uDr, uMask, len = gd.uDr, gd.uMask, gd.uLen
    for i = 1, len do
      local rr = y + uDr[i]
      if rr >= 0 and (g[rr] & (uMask[i] << ax)) ~= 0 then return false end
    end
    return true
  end

  -- spawnPoseBit（:245-262）
  local function spawnPoseBit(g, ti, allowClutch)
    local x0 = (ti == O_IDX) and 4 or 3
    local gd = GEO[ti][0]
    for up = 0, SPAWN_U do
      local y0 = BUF_R - up
      if y0 + gd.maxR < TOT_R and y0 + gd.minR >= 0 and fitsBit(g, ti, 0, x0, y0) then
        return { rot = 0, x = x0, y = y0, ok = true, clutch = false }
      end
    end
    if allowClutch then
      for yc = BUF_R - SPAWN_U - 1, 0, -1 do
        if yc + gd.maxR < TOT_R and yc + gd.minR >= 0 and fitsBit(g, ti, 0, x0, yc) then
          return { rot = 0, x = x0, y = yc, ok = true, clutch = true }
        end
      end
    end
    return { rot = 0, x = x0, y = BUF_R, ok = false, clutch = false }
  end

  -- canSpawnBit（:264-278）
  local function canSpawnBit(g, ti, allowClutch)
    if ti < 0 then return 1 end
    local x0 = (ti == O_IDX) and 4 or 3
    local gd = GEO[ti][0]
    for up = 0, SPAWN_U do
      local y = BUF_R - up
      if y + gd.maxR < TOT_R and y + gd.minR >= 0 and fitsBit(g, ti, 0, x0, y) then return 1 end
    end
    if allowClutch then
      for yc = BUF_R - SPAWN_U - 1, 0, -1 do
        if yc + gd.maxR < TOT_R and yc + gd.minR >= 0 and fitsBit(g, ti, 0, x0, yc) then return 2 end
      end
    end
    return 0
  end

  -- detectSpinBit（:280-294）
  local function detectSpinBit(g, ti, rot, x, y, lastRot, lastKick)
    if ti ~= T_IDX or not lastRot then return 0 end -- 0 = none, 1 = full, 2 = mini
    local cr, cc = y + 1, x + 1
    local c0, c1, c2, c3
    if cc - 1 < 0 or cr - 1 >= TOT_R then
      c0 = 1
    elseif cr - 1 < 0 then
      c0 = 0
    else
      c0 = (g[cr - 1] >> (cc - 1)) & 1
    end
    if cc + 1 >= COLS_C or cr - 1 >= TOT_R then
      c1 = 1
    elseif cr - 1 < 0 then
      c1 = 0
    else
      c1 = (g[cr - 1] >> (cc + 1)) & 1
    end
    if cc - 1 < 0 or cr + 1 >= TOT_R then
      c2 = 1
    elseif cr + 1 < 0 then
      c2 = 0
    else
      c2 = (g[cr + 1] >> (cc - 1)) & 1
    end
    if cc + 1 >= COLS_C or cr + 1 >= TOT_R then
      c3 = 1
    elseif cr + 1 < 0 then
      c3 = 0
    else
      c3 = (g[cr + 1] >> (cc + 1)) & 1
    end
    if c0 + c1 + c2 + c3 < 3 then return 0 end
    local frontBoth
    if rot == 0 then
      frontBoth = (c0 ~= 0 and c1 ~= 0)
    elseif rot == 1 then
      frontBoth = (c1 ~= 0 and c3 ~= 0)
    elseif rot == 2 then
      frontBoth = (c2 ~= 0 and c3 ~= 0)
    else
      frontBoth = (c0 ~= 0 and c2 ~= 0)
    end
    if lastKick == 4 or frontBoth then return 1 end
    return 2
  end

  -- simPlaceBit（:296-323）
  local function simPlaceBit(g, ti, rot, x, y, spinCode)
    local ng = {}
    for r = 0, TOT_R - 1 do ng[r] = g[r] end
    local gd = GEO[ti][rot]
    local ax = x + gd.minC
    local uDr, uMask, len = gd.uDr, gd.uMask, gd.uLen
    local lines = 0
    for i = 1, len do
      local rr = y + uDr[i]
      if rr >= 0 and rr < TOT_R then
        ng[rr] = ng[rr] | (uMask[i] << ax)
        if ng[rr] == FULL_ROW then lines = lines + 1 end
      end
    end
    local perfect = false
    if lines > 0 then
      local w = TOT_R - 1
      local anyLeft = 0
      for r = TOT_R - 1, 0, -1 do
        local val = ng[r]
        if val ~= FULL_ROW then
          ng[w] = val
          w = w - 1
          anyLeft = anyLeft | val
        end
      end
      while w >= 0 do
        ng[w] = 0
        w = w - 1
      end
      perfect = (anyLeft == 0)
    end
    return { grid = ng, lines = lines, spinCode = spinCode, perfect = perfect }
  end

  -- simGarbAfter（:325-345）
  local function simGarbAfter(gOrig, gbOrig, ti, rot, x, y, lines)
    if lines <= 0 then return gbOrig end
    local gd = GEO[ti][rot]
    local ax = x + gd.minC
    local uDr, uMask, len = gd.uDr, gd.uMask, gd.uLen
    local fullMap = {}
    for i = 1, len do
      local rr = y + uDr[i]
      if rr >= 0 and rr < TOT_R and ((gOrig[rr] | (uMask[i] << ax)) == FULL_ROW) then
        fullMap[rr] = true
      end
    end
    local ngb = {}
    local w = TOT_R - 1
    for r = TOT_R - 1, 0, -1 do
      if not fullMap[r] then
        ngb[w] = gbOrig[r]
        w = w - 1
      end
    end
    while w >= 0 do
      ngb[w] = 0
      w = w - 1
    end
    return ngb
  end

  -- 攻击计算（engine.js attackLines / sfxComboAttack 的口径）
  local function sfxComboAttack(combo)
    local n = tonumber(combo)
    if n == nil or n ~= n then n = 1 end
    if n == 0 then n = 1 end -- JS: Number(combo) || 1
    local c = math.max(1, math.min(20, floor(n)))
    if c <= 1 then return 0 end
    if c <= 3 then return 1 end
    if c <= 11 then return 2 end
    return 3
  end

  local SPIN_NONE = { spin = false, mini = false }
  local SPIN_FULL = { spin = true, mini = false }
  local SPIN_MINI = { spin = true, mini = true }

  local ATTACK_BASE = { [0] = 0, [1] = 0, [2] = 1, [3] = 2, [4] = 4 }

  local function attackLines(n, spin, isB2B, perfect, comboAtk)
    local a
    if spin and spin.spin then
      if spin.mini then
        a = (n == 0) and 0 or ((n >= 2) and 1 or 0)
      else
        a = (n == 0) and 0 or ((n == 1) and 2 or ((n == 2) and 4 or 6))
      end
    else
      a = ATTACK_BASE[n] or 0
    end
    if n > 0 and isB2B then a = a + 1 end
    if perfect then a = a + 5 end
    if n > 0 then a = a + math.max(0, comboAtk or 0) end
    return a
  end

  -- attackOfBit（:351-358）
  local function attackOfBit(b2b, combo, lines, spinCode, perfect)
    if lines <= 0 then return 0 end
    local sp
    if spinCode == 1 then
      sp = SPIN_FULL
    elseif spinCode == 2 then
      sp = SPIN_MINI
    else
      sp = SPIN_NONE
    end
    local hard = (lines >= 4) or (spinCode > 0) or perfect
    local isB2B = isTrue(b2b) and hard
    local extra = sfxComboAttack((combo | 0) + 1)
    return attackLines(lines, sp, isB2B, perfect, extra)
  end

  -- 键构造（与 JS 里内联的位运算完全一致；这些键都落在 32 位非负区间）
  local function dropKeyOf(rot, x, y)
    return (rot << 12) | ((x + 4) << 6) | ((y + 4) & 63)
  end

  local function spinKeyOf(rot, x, y, sc)
    return (rot << 13) | ((x + 4) << 7) | (((y + 4) & 63) << 1) | (sc - 1)
  end

  -- ======================================================== 根 BFS（:361-521）
  local function reachSetBit(g, ti, startRot, startX, startY)
    if not fitsBit(g, ti, startRot, startX, startY) then return {} end
    local stamp = nextStamp()
    local isT = (ti == T_IDX)
    local isO = (ti == O_IDX)
    local kicks = KICKS[ti]

    local qHead, qTail = 0, 0
    Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = startRot, startX, startY
    Q_PAR[qTail], Q_ACT[qTail], Q_LROT[qTail], Q_LKICK[qTail] = -1, nil, 0, 0
    qTail = qTail + 1
    local sy0 = startY + 4
    if sy0 >= 0 and sy0 < 64 then
      SEEN[startRot | ((startX + 4) << 2) | (sy0 << 6)] = stamp
    end

    local dropMap, dropKeys = {}, {}
    local spinMap, spinKeys = {}, {}

    -- buildPath（:381-397）
    local function buildPath(idx, stripSoft, tailHard)
      local arr = {}
      local cur = idx
      local skipping = stripSoft
      local softs = 0
      while cur > 0 do
        local a = Q_ACT[cur]
        cur = Q_PAR[cur]
        if skipping and a == "soft" then
          -- 跳过路径末尾连续的 soft
        else
          skipping = false
          if a == "soft" then softs = softs + 1 end
          arr[#arr + 1] = a
        end
      end
      -- arr.reverse()
      local n = #arr
      for i = 1, floor(n / 2) do
        arr[i], arr[n - i + 1] = arr[n - i + 1], arr[i]
      end
      if tailHard then arr[#arr + 1] = "hard" end
      return { plan = arr, softs = softs }
    end

    while qHead < qTail and qTail < 3200 do
      BOT_YIELD()
      local idx = qHead
      qHead = qHead + 1
      local rot, x, y = Q_ROT[idx], Q_X[idx], Q_Y[idx]
      local lrot, lkick = Q_LROT[idx], Q_LKICK[idx]

      local gy = y
      while fitsBit(g, ti, rot, x, gy + 1) do gy = gy + 1 end

      local dBuilt = buildPath(idx, true, true)
      local dPlan = dBuilt.plan
      local dKey = dropKeyOf(rot, x, gy)
      local prevD = dropMap[dKey]
      if prevD == nil or #prevD.plan > #dPlan then
        if prevD == nil then dropKeys[#dropKeys + 1] = dKey end
        dropMap[dKey] = { rot = rot, x = x, y = gy, plan = dPlan, softs = dBuilt.softs,
          spinCode = 0, dropKey = dKey }
      end

      if isT and gy == y and lrot ~= 0 then
        local sc = detectSpinBit(g, ti, rot, x, y, true, lkick)
        if sc > 0 then
          local sBuilt = buildPath(idx, false, true)
          local sPlan = sBuilt.plan
          local sKey = spinKeyOf(rot, x, y, sc)
          local prevS = spinMap[sKey]
          if prevS == nil or #prevS.plan > #sPlan then
            if prevS == nil then spinKeys[#spinKeys + 1] = sKey end
            spinMap[sKey] = {
              rot = rot, x = x, y = y, plan = sPlan, softs = sBuilt.softs, spinCode = sc,
              dropKey = dropKeyOf(rot, x, y),
            }
          end
        end
      end

      if qTail + 5 < Q_MAX then
        if fitsBit(g, ti, rot, x - 1, y) then
          local yl = y + 4
          if yl >= 0 and yl < 64 then
            local kl = rot | ((x + 3) << 2) | (yl << 6)
            if SEEN[kl] ~= stamp then
              SEEN[kl] = stamp
              Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = rot, x - 1, y
              Q_PAR[qTail], Q_ACT[qTail], Q_LROT[qTail], Q_LKICK[qTail] = idx, "left", 0, 0
              qTail = qTail + 1
            end
          end
        end
        if fitsBit(g, ti, rot, x + 1, y) then
          local yr = y + 4
          if yr >= 0 and yr < 64 then
            local kr = rot | ((x + 5) << 2) | (yr << 6)
            if SEEN[kr] ~= stamp then
              SEEN[kr] = stamp
              Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = rot, x + 1, y
              Q_PAR[qTail], Q_ACT[qTail], Q_LROT[qTail], Q_LKICK[qTail] = idx, "right", 0, 0
              qTail = qTail + 1
            end
          end
        end
        if not isO then
          local toCW = (rot + 1) & 3
          local tabCW = kicks[rot][1]
          for i = 1, #tabCW do
            local nx1, ny1 = x + tabCW[i][1], y + tabCW[i][2]
            if fitsBit(g, ti, toCW, nx1, ny1) then
              local ycw = ny1 + 4
              if ycw >= 0 and ycw < 64 then
                local kcw
                if isT then
                  kcw = toCW | ((nx1 + 4) << 2) | (ycw << 6) | (1 << 12) | (i - 1 << 13)
                else
                  kcw = toCW | ((nx1 + 4) << 2) | (ycw << 6)
                end
                if SEEN[kcw] ~= stamp then
                  SEEN[kcw] = stamp
                  Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = toCW, nx1, ny1
                  Q_PAR[qTail], Q_ACT[qTail] = idx, "cw"
                  Q_LROT[qTail], Q_LKICK[qTail] = isT and 1 or 0, i - 1
                  qTail = qTail + 1
                end
              end
              break
            end
          end
          local toCCW = (rot + 3) & 3
          local tabCCW = kicks[rot][2]
          for j = 1, #tabCCW do
            local nx2, ny2 = x + tabCCW[j][1], y + tabCCW[j][2]
            if fitsBit(g, ti, toCCW, nx2, ny2) then
              local yccw = ny2 + 4
              if yccw >= 0 and yccw < 64 then
                local kccw
                if isT then
                  kccw = toCCW | ((nx2 + 4) << 2) | (yccw << 6) | (1 << 12) | (j - 1 << 13)
                else
                  kccw = toCCW | ((nx2 + 4) << 2) | (yccw << 6)
                end
                if SEEN[kccw] ~= stamp then
                  SEEN[kccw] = stamp
                  Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = toCCW, nx2, ny2
                  Q_PAR[qTail], Q_ACT[qTail] = idx, "ccw"
                  Q_LROT[qTail], Q_LKICK[qTail] = isT and 1 or 0, j - 1
                  qTail = qTail + 1
                end
              end
              break
            end
          end
        end
        if fitsBit(g, ti, rot, x, y + 1) then
          local ys = y + 5
          if ys >= 0 and ys < 64 then
            local ks = rot | ((x + 4) << 2) | (ys << 6)
            if SEEN[ks] ~= stamp then
              SEEN[ks] = stamp
              Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = rot, x, y + 1
              Q_PAR[qTail], Q_ACT[qTail], Q_LROT[qTail], Q_LKICK[qTail] = idx, "soft", 0, 0
              qTail = qTail + 1
            end
          end
        end
      end
    end

    -- JS 的 for..in 对整数键按数值升序枚举（OrdinaryOwnPropertyKeys），这里显式排序
    local out = {}
    table.sort(dropKeys)
    for i = 1, #dropKeys do out[#out + 1] = dropMap[dropKeys[i]] end
    table.sort(spinKeys)
    for i = 1, #spinKeys do
      local sm = spinMap[spinKeys[i]]
      sm.hasDrop = (dropMap[sm.dropKey] ~= nil)
      out[#out + 1] = sm
    end
    return out
  end

  -- =============================================== 深层落点生成（:524-769）
  local function deepPlacementsBit(g, ti, allowClutch)
    local out = {}
    local minOcc = minOccupiedRow(g)

    -- 高堆：从 spawnPoseBit 起做真可达 BFS
    if minOcc <= BUF_R + 2 then
      local spH = spawnPoseBit(g, ti, allowClutch)
      if not spH.ok then return out end
      local stampH = nextStamp()
      local qHeadH, qTailH = 0, 0
      local isTH = (ti == T_IDX)
      local isOH = (ti == O_IDX)
      local kicksH = KICKS[ti]
      Q_ROT[qTailH], Q_X[qTailH], Q_Y[qTailH] = spH.rot, spH.x, spH.y
      Q_LROT[qTailH], Q_LKICK[qTailH] = 0, 0
      qTailH = qTailH + 1
      local yh0 = spH.y + 4
      if yh0 >= 0 and yh0 < 64 then
        SEEN[spH.rot | ((spH.x + 4) << 2) | (yh0 << 6)] = stampH
      end

      local dropSeenH = {}
      local spinSeenH, spinKeysH = {}, {}
      local qLimH = isTH and 1500 or 1200
      while qHeadH < qTailH and qTailH < qLimH do
        BOT_YIELD()
        local idxH = qHeadH
        qHeadH = qHeadH + 1
        local rH, xH, yH = Q_ROT[idxH], Q_X[idxH], Q_Y[idxH]
        local lrH, lkH = Q_LROT[idxH], Q_LKICK[idxH]
        local gyH = yH
        while fitsBit(g, ti, rH, xH, gyH + 1) do gyH = gyH + 1 end
        local uRotH
        if isOH then
          uRotH = 0
        elseif ti == 0 or ti == 4 or ti == 6 then
          uRotH = rH & 1
        else
          uRotH = rH
        end
        local dkH = (uRotH << 12) | ((xH + 4) << 6) | ((gyH + 4) & 63)
        if dropSeenH[dkH] == nil then
          dropSeenH[dkH] = true
          out[#out + 1] = { rot = rH, x = xH, y = gyH, spinCode = 0 }
        end
        if isTH and gyH == yH and lrH ~= 0 then
          local scH = detectSpinBit(g, T_IDX, rH, xH, yH, true, lkH)
          if scH > 0 then
            local skH = (rH << 12) | ((xH + 4) << 6) | ((yH + 4) & 63)
            local prev = spinSeenH[skH]
            if prev == nil or scH < prev.spinCode then
              if prev == nil then spinKeysH[#spinKeysH + 1] = skH end
              spinSeenH[skH] = { rot = rH, x = xH, y = yH, spinCode = scH }
            end
          end
        end
        if qTailH + 5 < Q_MAX then
          if fitsBit(g, ti, rH, xH - 1, yH) then
            local yhl = yH + 4
            if yhl >= 0 and yhl < 64 then
              local klH = rH | ((xH + 3) << 2) | (yhl << 6)
              if SEEN[klH] ~= stampH then
                SEEN[klH] = stampH
                Q_ROT[qTailH], Q_X[qTailH], Q_Y[qTailH] = rH, xH - 1, yH
                Q_LROT[qTailH], Q_LKICK[qTailH] = 0, 0
                qTailH = qTailH + 1
              end
            end
          end
          if fitsBit(g, ti, rH, xH + 1, yH) then
            local yhr = yH + 4
            if yhr >= 0 and yhr < 64 then
              local krH = rH | ((xH + 5) << 2) | (yhr << 6)
              if SEEN[krH] ~= stampH then
                SEEN[krH] = stampH
                Q_ROT[qTailH], Q_X[qTailH], Q_Y[qTailH] = rH, xH + 1, yH
                Q_LROT[qTailH], Q_LKICK[qTailH] = 0, 0
                qTailH = qTailH + 1
              end
            end
          end
          if not isOH then
            local toCWH = (rH + 1) & 3
            local tabCWH = kicksH[rH][1]
            for icH = 1, #tabCWH do
              local nx1H, ny1H = xH + tabCWH[icH][1], yH + tabCWH[icH][2]
              if fitsBit(g, ti, toCWH, nx1H, ny1H) then
                local yhcw = ny1H + 4
                if yhcw >= 0 and yhcw < 64 then
                  local kcwH
                  if isTH then
                    kcwH = toCWH | ((nx1H + 4) << 2) | (yhcw << 6) | (1 << 12) | ((icH - 1) << 13)
                  else
                    kcwH = toCWH | ((nx1H + 4) << 2) | (yhcw << 6)
                  end
                  if SEEN[kcwH] ~= stampH then
                    SEEN[kcwH] = stampH
                    Q_ROT[qTailH], Q_X[qTailH], Q_Y[qTailH] = toCWH, nx1H, ny1H
                    Q_LROT[qTailH], Q_LKICK[qTailH] = isTH and 1 or 0, icH - 1
                    qTailH = qTailH + 1
                  end
                end
                break
              end
            end
            local toCCWH = (rH + 3) & 3
            local tabCCWH = kicksH[rH][2]
            for jcH = 1, #tabCCWH do
              local nx2H, ny2H = xH + tabCCWH[jcH][1], yH + tabCCWH[jcH][2]
              if fitsBit(g, ti, toCCWH, nx2H, ny2H) then
                local yhccw = ny2H + 4
                if yhccw >= 0 and yhccw < 64 then
                  local kccwH
                  if isTH then
                    kccwH = toCCWH | ((nx2H + 4) << 2) | (yhccw << 6) | (1 << 12) | ((jcH - 1) << 13)
                  else
                    kccwH = toCCWH | ((nx2H + 4) << 2) | (yhccw << 6)
                  end
                  if SEEN[kccwH] ~= stampH then
                    SEEN[kccwH] = stampH
                    Q_ROT[qTailH], Q_X[qTailH], Q_Y[qTailH] = toCCWH, nx2H, ny2H
                    Q_LROT[qTailH], Q_LKICK[qTailH] = isTH and 1 or 0, jcH - 1
                    qTailH = qTailH + 1
                  end
                end
                break
              end
            end
          end
          if fitsBit(g, ti, rH, xH, yH + 1) then
            local yhs = yH + 5
            if yhs >= 0 and yhs < 64 then
              local ksH = rH | ((xH + 4) << 2) | (yhs << 6)
              if SEEN[ksH] ~= stampH then
                SEEN[ksH] = stampH
                Q_ROT[qTailH], Q_X[qTailH], Q_Y[qTailH] = rH, xH, yH + 1
                Q_LROT[qTailH], Q_LKICK[qTailH] = 0, 0
                qTailH = qTailH + 1
              end
            end
          end
        end
      end
      table.sort(spinKeysH)
      for i = 1, #spinKeysH do out[#out + 1] = spinSeenH[spinKeysH[i]] end
      return out
    end

    -- 低堆：直接枚举各朝向的列位与左右塞入
    local uRots = UNIQUE_ROTS[ti]
    local yStart = minOcc - 4
    if yStart > BUF_R then yStart = BUF_R end
    if yStart < 0 then yStart = 0 end

    for ri = 1, #uRots do
      local rot = uRots[ri]
      local gd = GEO[ti][rot]
      for ax = 0, gd.maxAX do
        BOT_YIELD()
        local x = ax - gd.minC
        if fitsBit(g, ti, rot, x, yStart) then
          local gy = yStart
          while fitsBit(g, ti, rot, x, gy + 1) do gy = gy + 1 end
          out[#out + 1] = { rot = rot, x = x, y = gy, spinCode = 0 }
          if ti ~= O_IDX and ti ~= T_IDX then
            for tx = -1, 1, 2 do
              if fitsBit(g, ti, rot, x + tx, gy) and not fitsBit(g, ti, rot, x + tx, gy - 1) then
                local ty = gy
                while fitsBit(g, ti, rot, x + tx, ty + 1) do ty = ty + 1 end
                out[#out + 1] = { rot = rot, x = x + tx, y = ty, spinCode = 0 }
              end
            end
          end
        end
      end
    end

    -- T 块的 T-Spin 空洞识别（只在能靠“转进去”的位姿里找）
    if ti == T_IDX then
      local stamp = nextStamp()
      local qHead, qTail = 0, 0
      local kicks = KICKS[T_IDX]
      if minOcc > BUF_R + 4 then
        local safeY = minOcc - 4
        for r0 = 0, 3 do
          local gd0 = GEO[T_IDX][r0]
          for ax0 = 0, gd0.maxAX do
            local x0 = ax0 - gd0.minC
            Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = r0, x0, safeY
            Q_LROT[qTail], Q_LKICK[qTail] = 0, 0
            SEEN[r0 | ((x0 + 4) << 2) | ((safeY + 4) << 6)] = stamp
            qTail = qTail + 1
          end
        end
      else
        local sp = spawnPoseBit(g, T_IDX, allowClutch)
        if sp.ok then
          Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = sp.rot, sp.x, sp.y
          Q_LROT[qTail], Q_LKICK[qTail] = 0, 0
          SEEN[sp.rot | ((sp.x + 4) << 2) | ((sp.y + 4) << 6)] = stamp
          qTail = qTail + 1
        end
      end
      local spinSeen, spinKeys = {}, {}
      while qHead < qTail and qTail < 1400 do
        BOT_YIELD()
        local idx = qHead
        qHead = qHead + 1
        local rotT, xT, yT = Q_ROT[idx], Q_X[idx], Q_Y[idx]
        local lr, lk = Q_LROT[idx], Q_LKICK[idx]
        if lr ~= 0 and not fitsBit(g, T_IDX, rotT, xT, yT + 1) then
          local sc = detectSpinBit(g, T_IDX, rotT, xT, yT, true, lk)
          if sc > 0 then
            local sk = (rotT << 12) | ((xT + 4) << 6) | ((yT + 4) & 63)
            local prev = spinSeen[sk]
            if prev == nil or sc < prev.spinCode then
              if prev == nil then spinKeys[#spinKeys + 1] = sk end
              spinSeen[sk] = { rot = rotT, x = xT, y = yT, spinCode = sc }
            end
          end
        end
        if qTail + 5 < Q_MAX then
          if fitsBit(g, T_IDX, rotT, xT - 1, yT) then
            local ytL = yT + 4
            if ytL >= 0 and ytL < 64 then
              local kl = rotT | ((xT + 3) << 2) | (ytL << 6)
              if SEEN[kl] ~= stamp then
                SEEN[kl] = stamp
                Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = rotT, xT - 1, yT
                Q_LROT[qTail], Q_LKICK[qTail] = 0, 0
                qTail = qTail + 1
              end
            end
          end
          if fitsBit(g, T_IDX, rotT, xT + 1, yT) then
            local ytR = yT + 4
            if ytR >= 0 and ytR < 64 then
              local kr = rotT | ((xT + 5) << 2) | (ytR << 6)
              if SEEN[kr] ~= stamp then
                SEEN[kr] = stamp
                Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = rotT, xT + 1, yT
                Q_LROT[qTail], Q_LKICK[qTail] = 0, 0
                qTail = qTail + 1
              end
            end
          end
          local toCW = (rotT + 1) & 3
          local tabCW = kicks[rotT][1]
          for ic = 1, #tabCW do
            local nx1, ny1 = xT + tabCW[ic][1], yT + tabCW[ic][2]
            if fitsBit(g, T_IDX, toCW, nx1, ny1) then
              local ytcw = ny1 + 4
              if ytcw >= 0 and ytcw < 64 then
                local kcw = toCW | ((nx1 + 4) << 2) | (ytcw << 6) | (1 << 12) | ((ic - 1) << 13)
                if SEEN[kcw] ~= stamp then
                  SEEN[kcw] = stamp
                  Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = toCW, nx1, ny1
                  Q_LROT[qTail], Q_LKICK[qTail] = 1, ic - 1
                  qTail = qTail + 1
                end
              end
              break
            end
          end
          local toCCW = (rotT + 3) & 3
          local tabCCW = kicks[rotT][2]
          for jc = 1, #tabCCW do
            local nx2, ny2 = xT + tabCCW[jc][1], yT + tabCCW[jc][2]
            if fitsBit(g, T_IDX, toCCW, nx2, ny2) then
              local ytccw = ny2 + 4
              if ytccw >= 0 and ytccw < 64 then
                local kccw = toCCW | ((nx2 + 4) << 2) | (ytccw << 6) | (1 << 12) | ((jc - 1) << 13)
                if SEEN[kccw] ~= stamp then
                  SEEN[kccw] = stamp
                  Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = toCCW, nx2, ny2
                  Q_LROT[qTail], Q_LKICK[qTail] = 1, jc - 1
                  qTail = qTail + 1
                end
              end
              break
            end
          end
          if fitsBit(g, T_IDX, rotT, xT, yT + 1) then
            local yts = yT + 5
            if yts >= 0 and yts < 64 then
              local ks = rotT | ((xT + 4) << 2) | (yts << 6)
              if SEEN[ks] ~= stamp then
                SEEN[ks] = stamp
                Q_ROT[qTail], Q_X[qTail], Q_Y[qTail] = rotT, xT, yT + 1
                Q_LROT[qTail], Q_LKICK[qTail] = 0, 0
                qTail = qTail + 1
              end
            end
          end
        end
      end
      table.sort(spinKeys)
      for i = 1, #spinKeys do out[#out + 1] = spinSeen[spinKeys[i]] end
    end
    return out
  end

  -- 盘面哈希（:772-778）：JS 的 int32 位运算逐位复刻
  local function hashBoard(g, hold, qi, hasRisen)
    local h = toI32((hold + 2) * 1315423911 + qi * 2654435761 + ((hasRisen and 1 or 0) * 1000003))
    for r = 0, TOT_R - 1 do
      if g[r] ~= 0 then
        h = toI32(toI32(h * 31) ~ (g[r] + (r << 10)))
      end
    end
    return h
  end

  -- ================================================== 盘面评估（:781-1043）
  -- 复用 h（每次调用完整重写 0..COLS_C-1，不外传），减少热路径上的表分配。
  local EB_H = {}
  local function evalBoard(g, risenOffset, b2b, combo, hold, tSoon, garb, iSoon)
    local h = EB_H
    local holes = 0
    local coverTop = 0
    local coverSq = 0
    local colTrans = 0
    local holeRowMaskLo = 0
    local holeRowMaskHi = 0
    local minOcc = TOT_R
    local maxH = 0
    local sumH = 0
    -- minOcc 之上（更小的行号）一定是空行：那些行 occ 恒为 0、topR 仍为 TOT_R、
    -- prev 恒为 0，对下面所有累加量都没有贡献，从 minOcc 开始扫描结果完全一致。
    local scanStart = minOccupiedRow(g)

    for c = 0, COLS_C - 1 do
      local bit = 1 << c
      local topR = TOT_R
      local solidAbove = 0
      local firstHoleD = 0
      local lastHoleD = 0
      local prev = 0
      local colH = 0
      h[c] = 0
      for r = scanStart, TOT_R - 1 do
        local rowv = g[r]
        local occ
        if (rowv & bit) ~= 0 then occ = 1 else occ = 0 end
        if occ == 1 then
          if topR == TOT_R then
            topR = r
            colH = TOT_R - r
            if r < minOcc then minOcc = r end
          end
          solidAbove = solidAbove + 1
          if prev == 0 and r > topR then colTrans = colTrans + 1 end
        elseif topR < TOT_R then
          holes = holes + 1
          if firstHoleD == 0 then firstHoleD = solidAbove end
          if prev == 1 then lastHoleD = solidAbove end
          if prev == 1 then colTrans = colTrans + 1 end
          if r < 20 then
            holeRowMaskLo = holeRowMaskLo | (1 << r)
          else
            holeRowMaskHi = holeRowMaskHi | (1 << (r - 20))
          end
        end
        prev = occ
      end
      if topR < TOT_R and prev == 0 then colTrans = colTrans + 1 end
      h[c] = colH
      if colH > maxH then maxH = colH end
      sumH = sumH + colH
      if lastHoleD > 0 then
        local dt = lastHoleD > 8 and 8 or lastHoleD
        coverTop = coverTop + dt
        coverSq = coverSq + dt * dt
        if lastHoleD > 8 and firstHoleD < lastHoleD then
          local df = firstHoleD > 8 and 8 or firstHoleD
          coverTop = coverTop + df
          coverSq = coverSq + df * df
        end
      end
    end

    local effMaxH = maxH + risenOffset

    -- 垃圾格感知：真实 "G" 行数 + 最上方可开的垃圾洞 
    local garbRows = 0
    local topGHole = -1
    local topGRow = -1
    local topGBand = 0
    for rg = minOcc, TOT_R - 1 do
      local gm = (garb and garb[rg]) or 0
      if gm ~= 0 then
        if gm ~= FULL_ROW then garbRows = garbRows + 1 end
        if topGHole < 0 and gm ~= FULL_ROW and POP11[gm] == 9 then
          topGHole = LOWB10[FULL_ROW ~ gm]
          topGRow = rg
          local rbg = rg
          while rbg < TOT_R and garb[rbg] == gm and topGBand < 6 do
            topGBand = topGBand + 1
            rbg = rbg + 1
          end
        end
      end
    end
    local ghOpen = (topGHole >= 0) and ((TOT_R - h[topGHole]) > topGRow)

    -- 有洞的行数 
    local holeRows = 0
    local hr = holeRowMaskLo
    while hr ~= 0 do
      holeRows = holeRows + (hr & 1)
      hr = hr >> 1
    end
    hr = holeRowMaskHi
    while hr ~= 0 do
      holeRows = holeRows + (hr & 1)
      hr = hr >> 1
    end

    -- 行变换 
    local rowTrans = 0
    for r2 = minOcc, TOT_R - 1 do
      local m2 = ((g[r2] << 1) | 1 | (1 << 11))
      rowTrans = rowTrans + POP11[(m2 ~ (m2 >> 1)) & 2047]
    end

    -- 高度惩罚（19 以上继续连续加重） 
    local heavy = DYN_THREAT >= 7
    local avgWNow = heavy and 5.2 or W_AVG_H
    local hLim = heavy and 10 or 13
    local avgEffH = sumH / 10 + risenOffset
    local s = -avgEffH * avgWNow
    if effMaxH > hLim then
      local d1 = effMaxH - hLim
      s = s - (d1 * 20 + d1 * d1 * 6)
    end
    if effMaxH >= (heavy and 15 or 16) then
      local d2 = effMaxH - (heavy and 14 or 15)
      s = s - (d2 * d2 * 30)
    end
    if effMaxH >= 19 then
      local d19 = effMaxH - 18
      s = s - (d19 * 260 + d19 * d19 * 70)
    end
    local cMax = h[3]
    if h[4] > cMax then cMax = h[4] end
    if h[5] > cMax then cMax = h[5] end
    if h[6] > cMax then cMax = h[6] end
    cMax = cMax + risenOffset
    local cLim = heavy and 13 or 14
    if cMax > cLim then
      local dc = cMax - cLim
      s = s - (dc * dc * 22)
    end
    if cMax >= 19 then
      local dc19 = cMax - 18
      s = s - (dc19 * 360 + dc19 * dc19 * 120)
    end

    -- 洞、盖洞、变换 
    s = s - holes * W_HOLE
    s = s - coverTop * W_COVER_TOP
    s = s - coverSq * W_COVER_SQ
    s = s - holeRows * W_HOLE_ROW
    s = s - rowTrans * W_ROW_TRANS
    s = s - colTrans * W_COL_TRANS

    -- 在最低的 2 个高度列里挑最好的井（+ 可开垃圾洞加成） 
    local minH = 99
    for c0 = 0, COLS_C - 1 do
      if h[c0] < minH then minH = h[c0] end
    end

    local bestW = 6
    local bestWVal = -1e9
    for w = 0, COLS_C - 1 do
      if h[w] <= minH + 2 then
        local wr = TOT_R - 1 - h[w]
        local wBit = FULL_ROW ~ (1 << w)
        local rdy = 0
        while wr >= 0 and g[wr] == wBit and rdy < 4 do
          rdy = rdy + 1
          wr = wr - 1
        end
        local wBon = WELL_BON[w]
        if ghOpen and w == topGHole then
          wBon = (wBon < 6 and 6 or wBon) + HOLE_WELL_BON + (topGBand >= 3 and 6 or 0)
        end
        local wv = wBon + rdy * W_READY - (h[w] - minH) * 14
        if wv > bestWVal then
          bestWVal = wv
          bestW = w
        end
      end
    end

    -- 2D 就绪区评估 + I 可用性 + 可达性 + 深而未就绪的井保护 
    local wrBest = TOT_R - 1 - h[bestW]
    local wMaskBest = FULL_ROW ~ (1 << bestW)
    local ready = 0
    while wrBest >= 0 and g[wrBest] == wMaskBest and ready < 4 do
      ready = ready + 1
      wrBest = wrBest - 1
    end
    local bestBon = WELL_BON[bestW]
    if ghOpen and bestW == topGHole and bestBon < 6 then bestBon = 6 end
    local iMult = (iSoon >= 2) and 26 or ((iSoon == 1) and 24 or 22)
    local rdyPts = ready * iMult
    if ready == 4 and effMaxH < 12 and DYN_THREAT < 6 then
      rdyPts = rdyPts + ((iSoon >= 1) and 20 or 12)
    end
    local nearRdy = 0
    if ready < 4 and effMaxH < 12 then
      local wrLim = TOT_R - 1 - h[bestW] - 4
      if wrLim < 0 then wrLim = 0 end
      local wBitPos = 1 << bestW
      for rnr = wrBest, wrLim + 1, -1 do
        if (g[rnr] & wBitPos) == 0 and POP11[g[rnr]] == 8 then nearRdy = nearRdy + 1 end
      end
    end
    rdyPts = rdyPts + nearRdy * 6
    if effMaxH >= 14 and ready > 0 then
      local blkPeak = 0
      if bestW < 3 then
        for cx = bestW + 1, 3 do
          if h[cx] > blkPeak then blkPeak = h[cx] end
        end
      elseif bestW > 6 then
        for cx2 = 6, bestW - 1 do
          if h[cx2] > blkPeak then blkPeak = h[cx2] end
        end
      end
      if blkPeak >= 18 then rdyPts = rdyPts // 2 end
    end
    local wL = (bestW > 0) and h[bestW - 1] or h[bestW + 1]
    local wR = (bestW < COLS_C - 1) and h[bestW + 1] or h[bestW - 1]
    local wSide = (wL < wR) and wL or wR
    local wDepth = wSide - h[bestW]
    local wMaxOk = (4 > (ready + 2)) and 4 or (ready + 2)
    if wDepth > wMaxOk then s = s - (wDepth - wMaxOk) * 12 end
    local hiGarb = (garbRows >= 6 and effMaxH >= 14) or (garbRows >= 3 and effMaxH >= 15)
    if not ghOpen and hiGarb and rdyPts > 0 then rdyPts = rdyPts // 2 end
    s = s + rdyPts + bestBon

    -- 垃圾下挖梯度（高/重垃圾时先处理最上方洞与行） 
    local gRowW = hiGarb and 14 or W_GARB_ROW
    s = s - garbRows * gRowW
    if topGHole >= 0 and not ghOpen then
      local ghCov = 0
      local ghBit = 1 << topGHole
      for rc = minOcc, topGRow - 1 do
        if (g[rc] & ghBit) ~= 0 then ghCov = ghCov + 1 end
      end
      local covW
      if hiGarb then
        covW = 20
      elseif topGBand >= 2 and garbRows >= 4 then
        covW = 10
      else
        covW = 0
      end
      if covW > 0 then s = s - ghCov * covW end
    end

    -- 起伏（排除 bestW）+ 次级单格深坑 
    local bump, bumpSq, secPits = 0, 0, 0
    local prevCol = -1
    for cb = 0, COLS_C - 1 do
      if cb ~= bestW then
        if prevCol >= 0 then
          local diff = h[cb] - h[prevCol]
          if diff < 0 then diff = -diff end
          if prevCol == bestW - 1 and cb == bestW + 1 then
            bump = bump + diff * 0.5
          else
            bump = bump + diff
            local dc2 = diff > 5 and 5 or diff
            bumpSq = bumpSq + dc2 * dc2
          end
        end
        prevCol = cb
        local lh = (cb > 0) and h[cb - 1] or h[cb + 1]
        local rh = (cb < COLS_C - 1) and h[cb + 1] or h[cb - 1]
        local minSide = (lh < rh) and lh or rh
        local pitD = minSide - h[cb]
        if pitD >= 3 and not (ghOpen and cb == topGHole) then secPits = secPits + (pitD - 2) end
      end
    end
    s = s - (bump * W_BUMP + bumpSq * W_BUMP_SQ + secPits * W_SEC_PIT)

    -- T 快到时、安全高度下的 TSD 空腔识别 
    if tSoon > 0 and DYN_THREAT == 0 and effMaxH < 12 then
      local bestTsd = 0
      local rStart = (minOcc > 2) and minOcc or 2
      for rt = rStart, TOT_R - 2 do
        local rowM, rowB, rowT = g[rt], g[rt + 1], g[rt - 1]
        local cntM, cntB = POP11[rowM], POP11[rowB]
        if cntB >= 7 and cntM >= 5 then
          local readyAll = (cntB == 9 and cntM == 7)
          if readyAll or (effMaxH < 10 and holes <= 1) then
            local hLimR = TOT_R - (rt - 1)
            for ct = 1, COLS_C - 2 do
              if ((rowB >> ct) & 1) == 0 then
                if ((rowB >> (ct - 1)) & 1) ~= 0 and ((rowB >> (ct + 1)) & 1) ~= 0 then
                  if ((rowM >> (ct - 1)) & 7) == 0 then
                    local roof3 = (rowT >> (ct - 1)) & 7
                    local tsdScore = 0
                    if (roof3 == 1 and h[ct] < hLimR and h[ct + 1] < hLimR)
                      or (roof3 == 4 and h[ct] < hLimR and h[ct - 1] < hLimR) then
                      if readyAll then
                        tsdScore = (tSoon >= 2) and 90 or 65
                      else
                        tsdScore = (tSoon >= 2) and 32 or 20
                      end
                    end
                    if tsdScore > bestTsd then bestTsd = tsdScore end
                  end
                end
              end
            end
          end
        end
      end
      s = s + bestTsd
    end

    -- B2B / Combo / Hold 对称叶子估值 
    if isTrue(b2b) then s = s + W_B2B end
    if combo >= 1 then
      local cm = combo
      if cm > 5 then cm = 5 end
      s = s + cm * W_COMBO
    end
    local holdIVal = (DYN_THREAT >= 7) and 36 or W_HOLD_I
    if hold == 0 then
      s = s + ((effMaxH < 14) and holdIVal or 12)
    elseif hold == T_IDX then
      s = s + ((effMaxH < 14) and W_HOLD_T or 8)
    end

    return { score = s, maxH = maxH, avgH = sumH / 10, effMaxH = effMaxH, holes = holes }
  end

  -- 1..3 行消行浪费 I 的惩罚（:1046-1050）
  local function iWastePen(ti, sim, ev)
    if ti ~= 0 or sim.lines <= 0 or sim.lines >= 4 or sim.perfect then return 0 end
    if DYN_THREAT > 0 or ev.effMaxH > 9 or ev.holes > 1 then return 0 end
    if sim.lines == 1 then return -55 end
    if sim.lines == 2 then return -45 end
    return -35
  end

  -- 垃圾波次物理应用 + 抬升盘面评估 + 下一块生成检查（:1053-1116）
  local function stepWavesPhys(gridIn, garbIn, wavesIn, risenIn, lines, atk, nextPiece,
                               b2b, combo, hold, tSoon, iSoon)
    local waves = {}
    if wavesIn and #wavesIn > 0 then
      for i = 1, #wavesIn do waves[i] = wavesIn[i] end
    end
    local risen = risenIn
    local grid = gridIn
    local garb = garbIn
    local stepBonus = 0

    if lines > 0 then
      local rem = atk
      local canceled = 0
      while rem > 0 and #waves > 0 do
        if rem >= waves[1] then
          canceled = canceled + waves[1]
          rem = rem - waves[1]
          table.remove(waves, 1)
        else
          canceled = canceled + rem
          waves[1] = waves[1] - rem
          rem = 0
        end
      end
      local ev0 = evalBoard(grid, 0, b2b, combo, hold, tSoon, garb, iSoon)
      if canceled > 0 and (ev0.effMaxH > 7 or DYN_THREAT >= 7) then
        local cBase = ev0.effMaxH > 7 and (ev0.effMaxH - 7) or 1
        stepBonus = stepBonus + canceled * (cBase * 5 + ((DYN_THREAT >= 7) and 20 or 0))
      end
      if nextPiece >= 0 then
        local spStatus0 = canSpawnBit(grid, nextPiece, true)
        if spStatus0 == 0 then
          return { dead = true, grid = grid, garb = garb, waves = waves, risen = risen,
            bonus = -2000000, ev = ev0 }
        end
        if spStatus0 == 2 then stepBonus = stepBonus - CLUTCH_PEN end
      end
      return { dead = false, grid = grid, garb = garb, waves = waves, risen = risen,
        bonus = stepBonus, ev = ev0 }
    elseif #waves > 0 then
      local eat = waves[1]
      table.remove(waves, 1)
      risen = risen + eat
      local lifted = liftGridPhys(grid, garb, eat)
      if lifted.dead then
        local evDead = evalBoard(grid, eat, b2b, combo, hold, tSoon, garb, iSoon)
        return { dead = true, grid = grid, garb = garb, waves = waves, risen = risen,
          bonus = -2000000, ev = evDead }
      end
      grid = lifted.grid
      garb = lifted.garb
      local evLift = evalBoard(grid, 0, b2b, combo, hold, tSoon, garb, iSoon)
      local heavyE = DYN_THREAT >= 7
      local eatHLim = heavyE and 9 or 12
      local eatAvgW = heavyE and 1.8 or 0.8
      local preAvgH = evLift.avgH - eat
      if preAvgH < 0 then preAvgH = 0 end
      local risk = eat * (preAvgH * eatAvgW +
        (evLift.effMaxH > eatHLim and (evLift.effMaxH - eatHLim) * 12 or 0))
      stepBonus = stepBonus - risk
      if nextPiece >= 0 then
        local spStatus1 = canSpawnBit(grid, nextPiece, false)
        if spStatus1 == 0 then
          return { dead = true, grid = grid, garb = garb, waves = waves, risen = risen,
            bonus = -2000000, ev = evLift }
        end
      end
      return { dead = false, grid = grid, garb = garb, waves = waves, risen = risen,
        bonus = stepBonus, ev = evLift }
    else
      local evSame = evalBoard(grid, 0, b2b, combo, hold, tSoon, garb, iSoon)
      if nextPiece >= 0 then
        local spStatus2 = canSpawnBit(grid, nextPiece, false)
        if spStatus2 == 0 then
          return { dead = true, grid = grid, garb = garb, waves = waves, risen = risen,
            bonus = -2000000, ev = evSame }
        end
      end
      return { dead = false, grid = grid, garb = garb, waves = waves, risen = risen,
        bonus = 0, ev = evSame }
    end
  end

  -- JS 的 sort 稳定：同分时用原始下标做确定性的次关键字。
  -- 等价实现用自写的自底向上归并（每 512 次写入让出一次），而不是 table.sort：
  -- 一层的节点数可能上千，luanode 上 table.sort 处理 2000 个节点要 60~90ms，
  -- 也就是一次卡帧；归并版结果顺序完全相同（同分永远先取左段 = 原始下标小者），
  -- 但可以把排序切成 ~1ms 的片。
  local function stableSortTotalDesc(list)
    local n = #list
    local idx = {}
    for i = 1, n do idx[i] = i end
    local tick = 0
    if n > 1 then
      local dst = {}
      local src = idx
      local width = 1
      while width < n do
        local i = 1
        while i <= n do
          local mid = i + width - 1
          if mid > n then mid = n end
          local hi = i + width * 2 - 1
          if hi > n then hi = n end
          local a, b, k = i, mid + 1, i
          while a <= mid and b <= hi do
            local ia, ib = src[a], src[b]
            -- 同分（!>）时取左段：左段原始下标一定更小 → 与「total 降序 + 下标升序」一致
            if list[ib].total > list[ia].total then
              dst[k] = ib
              b = b + 1
            else
              dst[k] = ia
              a = a + 1
            end
            k = k + 1
            tick = tick + 1
            if tick >= 512 then tick = 0; BOT_YIELD_NOW() end
          end
          while a <= mid do
            dst[k] = src[a]
            a = a + 1; k = k + 1
            tick = tick + 1
            if tick >= 512 then tick = 0; BOT_YIELD_NOW() end
          end
          while b <= hi do
            dst[k] = src[b]
            b = b + 1; k = k + 1
            tick = tick + 1
            if tick >= 512 then tick = 0; BOT_YIELD_NOW() end
          end
          i = hi + 1
        end
        src, dst = dst, src
        width = width * 2
      end
      idx = src
    end
    local out = {}
    for i = 1, n do
      out[i] = list[idx[i]]
      tick = tick + 1
      if tick >= 512 then tick = 0; BOT_YIELD_NOW() end
    end
    return out
  end

  -- ================================================== 主规划器（:1119-1405）
  -- 无协程的「按工作单元中断」状态机（千星沙箱没有 coroutine 库）。
  --   planBegin(state) -- 根层：buildRoots 的全部工作（cur/hold 两套根候选 + 排序 + 去重）
  --   planStep()       -- 推进一个工作单元；true = 还没完，false = 算完（已收尾）
  --   planResult()     -- 取动作表（未 begin / 中途取 → 安全的 { "hard" }）
  --   layerCount()     -- 返回 层数上限, 已推进层数
  --   lastError()      -- 最近一次内部异常（nil = 没有），第二返回值是累计异常数
  -- 工作单元 = 一个父节点（与原 JS 的 for(parent) 循环体一一对应）；该层最后一个
  -- 父节点的那一片顺手做收尾（选前 BEAM、推进层号、全部跑完时收尾）。
  -- plan(state) = planBegin + while planStep() do end + planResult，行为与旧版逐位一致。
  --
  -- ⚠ PLAN 必须声明在所有使用它的函数之前：否则 Lua 解析成全局 nil，每个 step 都在
  -- pcall 里静默报错、全部退化成 { "hard" }，而差分测试仍「看起来跑完了」。
  local PLAN = {
    state = 0,        -- 0 = 空闲/未开始, 1 = 进行中, 2 = 已完成
    d = 1,            -- 当前层号
    dMax = SEARCH_DEPTH - 1,
    li = 1,           -- 当前层里下一个要处理的父节点下标
    layer = nil,      -- 当前 beam 层
    nextLayer = nil,  -- 本层正在累加的下层节点
    stepSeen = nil,   -- 本层的 hash → nextLayer 下标（跨父节点去重）
    roots = nil,      -- 根候选（#layer == 0 时兜底返回 roots[1].plan）
    best = nil,       -- 最终动作表
    nextArr = {},     -- 本次 plan 的 next 索引数组（soonScore 用）
    errs = 0,         -- 累计内部异常数（遥测用）
    lastErr = nil,    -- 最近一次内部异常文本
    layersDone = 0,   -- 已推进的层数
    phase = "gen1",   -- 工作单元类型：gen1 / p1 / gen2 / p2
    parent = nil,     -- 正在处理的父节点
    p1 = nil,         -- 分支 1 的块型
    next1 = -1,       -- 分支 1 之后的下一块
    ps1 = nil,        -- 分支 1 的落点表
    pi = 1,           -- 落点表里下一个下标
    p2 = nil,         -- 分支 2 的块型
    newHold2 = nil,   -- 分支 2 之后 HOLD 里还剩的块
    newQi2 = 0,       -- 分支 2 之后的 next 下标
    next2 = -1,       -- 分支 2 之后的下一块
    ps2 = nil,        -- 分支 2 的落点表
  }
  -- 前向声明（PLAN 之后、所有使用它们的函数之前；漏了就会变成全局 nil 静默报错）
  local advanceParent, stepGen1, stepGen2, stepPi1, stepPi2
  local finishLayer, finalizePlan

  local function soonScore(hP, qFrom, target)
    local nextArr = PLAN.nextArr
    if hP == target or (qFrom < #nextArr and nextArr[qFrom + 1] == target) then return 2 end
    if (qFrom + 1 < #nextArr and nextArr[qFrom + 2] == target)
      or (qFrom + 2 < #nextArr and nextArr[qFrom + 3] == target) then
      return 1
    end
    return 0
  end
  local function beginCore(state)
    if not state or not state.cur or not state.board then
      PLAN.best = { "hard" }
      PLAN.state = 2
      return
    end

    local g0 = toBitboard(state.board)
    local garb0 = toGarbboard(state.board)
    local curType = P_INDEX[state.cur.type]
    if curType == nil then
      PLAN.best = { "hard" }
      PLAN.state = 2
      return
    end
    local holdType = -1
    if isTrue(state.hold) and P_INDEX[state.hold] ~= nil then
      holdType = P_INDEX[state.hold]
    end
    local nextArr = {}
    local rawNext = state.next or {}
    local rawNextLen = #rawNext
    local nCap = rawNextLen < 5 and rawNextLen or 5
    for ni = 1, nCap do
      local nIdx = P_INDEX[rawNext[ni]]
      if nIdx ~= nil then nextArr[#nextArr + 1] = nIdx end
    end
    PLAN.nextArr = nextArr

    local b2b0 = isTrue(state.b2b) and 1 or 0
    local combo0
    if state.combo ~= nil then combo0 = toI32(state.combo) else combo0 = -1 end
    DYN_THREAT = 0
    DYN_OPP_PRESS = 0
    local waves0 = {}
    if state.garbageWaves and #state.garbageWaves > 0 then
      for wi = 1, #state.garbageWaves do
        local wv = toI32(state.garbageWaves[wi])
        if wv > 0 then waves0[#waves0 + 1] = wv end
      end
    elseif toI32(state.garbage or 0) > 0 then
      waves0[#waves0 + 1] = toI32(state.garbage or 0)
    end
    for dwi = 1, #waves0 do DYN_THREAT = DYN_THREAT + waves0[dwi] end
    if state.opp and state.opp.board then
      local oppH = 0
      for or0 = 0, TOT_R - 1 do
        local hasC = false
        for oc0 = 0, COLS_C - 1 do
          if isTrue(state.opp.board[or0][oc0]) then
            hasC = true
            break
          end
        end
        if hasC then
          oppH = TOT_R - or0
          break
        end
      end
      oppH = oppH + toI32(state.opp.garbage or 0)
      if oppH >= 15 then
        DYN_OPP_PRESS = 28
      elseif oppH >= 12 then
        DYN_OPP_PRESS = 14
      end
    end

    -- 根候选：cur + hold 
    local roots = {}
    local reachCur = reachSetBit(g0, curType, toI32(state.cur.rot or 0),
      toI32(state.cur.x or 0), toI32(state.cur.y or 0))
    local nextAfterCur = (#nextArr > 0) and nextArr[1] or -1

    for i = 1, #reachCur do
      BOT_YIELD()
      local rc = reachCur[i]
      local sc0 = rc.spinCode
      local sim = simPlaceBit(g0, curType, rc.rot, rc.x, rc.y, sc0)
      local skip = false
      if sc0 > 0 and sim.lines == 0 and rc.hasDrop then skip = true end
      if not skip and sc0 == 2 and sim.lines == 1 and b2b0 == 0 and rc.hasDrop
        and rc.softs >= 6 and holdType ~= 0 and holdType ~= T_IDX
        and not (#nextArr > 0 and (nextArr[1] == 0 or nextArr[1] == T_IDX))
        and not (#nextArr > 1 and (nextArr[2] == 0 or nextArr[2] == T_IDX)) then
        skip = true
      end
      if not skip then
        local atk = attackOfBit(b2b0, combo0, sim.lines, sim.spinCode, sim.perfect)
        local nb2b
        if sim.lines > 0 then
          nb2b = ((sim.lines >= 4 or sim.spinCode > 0 or sim.perfect) and 1 or 0)
        else
          nb2b = b2b0
        end
        local ncombo = (sim.lines > 0) and (combo0 + 1) or -1
        local ngb0 = simGarbAfter(g0, garb0, curType, rc.rot, rc.x, rc.y, sim.lines)
        local tS0 = soonScore(holdType, 0, T_IDX)
        local iS0 = soonScore(holdType, 0, 0)
        local wRes = stepWavesPhys(sim.grid, ngb0, waves0, 0, sim.lines, atk,
          nextAfterCur, nb2b, ncombo, holdType, tS0, iS0)
        local ev = wRes.ev
        local oppBon = atk * DYN_OPP_PRESS
        local iw0 = iWastePen(curType, sim, ev)
        local totScore = atk * W_ATK + oppBon + ev.score + wRes.bonus + iw0
        roots[#roots + 1] = {
          plan = rc.plan,
          grid = wRes.grid,
          garb = wRes.garb,
          b2b = nb2b,
          combo = ncombo,
          hold = holdType,
          qi = 0,
          waves = wRes.waves,
          risen = wRes.risen,
          clutch = (sim.lines > 0) and 1 or 0,
          dead = wRes.dead,
          cum = atk * W_ATK + oppBon + wRes.bonus + iw0,
          board = ev.score,
          total = totScore,
        }
      end
    end

    if isTrue(state.canHold) then
      local usePiece
      if holdType >= 0 then usePiece = holdType else usePiece = (#nextArr > 0) and nextArr[1] or -1 end
      if usePiece >= 0 and usePiece ~= curType then
        local qShift = (holdType >= 0) and 0 or 1
        local spH = spawnPoseBit(g0, usePiece, false)
        if spH.ok then
          local reachHold = reachSetBit(g0, usePiece, spH.rot, spH.x, spH.y)
          local nextAfterHold = (qShift < #nextArr) and nextArr[qShift + 1] or -1
          for j = 1, #reachHold do
            BOT_YIELD()
            local rh = reachHold[j]
            local scH0 = rh.spinCode
            local simH = simPlaceBit(g0, usePiece, rh.rot, rh.x, rh.y, scH0)
            local skipH = false
            if scH0 > 0 and simH.lines == 0 and rh.hasDrop then skipH = true end
            if not skipH and scH0 == 2 and simH.lines == 1 and b2b0 == 0 and rh.hasDrop
              and rh.softs >= 6 and curType ~= 0 and curType ~= T_IDX
              and not (qShift < #nextArr and (nextArr[qShift + 1] == 0 or nextArr[qShift + 1] == T_IDX)) then
              skipH = true
            end
            if not skipH then
              local atkH = attackOfBit(b2b0, combo0, simH.lines, simH.spinCode, simH.perfect)
              local nb2bH
              if simH.lines > 0 then
                nb2bH = ((simH.lines >= 4 or simH.spinCode > 0 or simH.perfect) and 1 or 0)
              else
                nb2bH = b2b0
              end
              local ncomboH = (simH.lines > 0) and (combo0 + 1) or -1
              local ngbH0 = simGarbAfter(g0, garb0, usePiece, rh.rot, rh.x, rh.y, simH.lines)
              local tSH0 = soonScore(curType, qShift, T_IDX)
              local iSH0 = soonScore(curType, qShift, 0)
              local wResH = stepWavesPhys(simH.grid, ngbH0, waves0, 0, simH.lines, atkH,
                nextAfterHold, nb2bH, ncomboH, curType, tSH0, iSH0)
              local evH = wResH.ev
              local oppBonH = atkH * DYN_OPP_PRESS
              local iwH0 = iWastePen(usePiece, simH, evH)
              local totScoreH = atkH * W_ATK + oppBonH + evH.score + wResH.bonus - 4 + iwH0
              local hPlan = { "hold" }
              for k = 1, #rh.plan do hPlan[#hPlan + 1] = rh.plan[k] end
              roots[#roots + 1] = {
                plan = hPlan,
                grid = wResH.grid,
                garb = wResH.garb,
                b2b = nb2bH,
                combo = ncomboH,
                hold = curType,
                qi = qShift,
                waves = wResH.waves,
                risen = wResH.risen,
                clutch = (simH.lines > 0) and 1 or 0,
                dead = wResH.dead,
                cum = atkH * W_ATK + oppBonH + wResH.bonus - 4 + iwH0,
                board = evH.score,
                total = totScoreH,
              }
            end
          end
        end
      end
    end

    if #roots == 0 then
      PLAN.best = { "hard" }
      PLAN.state = 2
      return
    end
    roots = stableSortTotalDesc(roots)

    -- 保留前 ROOT_KEEP 个唯一状态 
    local layer = {}
    local rootSeen = {}
    for rk = 1, #roots do
      if #layer >= ROOT_KEEP then break end
      local rNode = roots[rk]
      local rHash = hashBoard(rNode.grid, rNode.hold, rNode.qi, rNode.risen > 0)
      if not rootSeen[rHash] then
        rootSeen[rHash] = true
        layer[#layer + 1] = {
          rootPlan = rNode.plan,
          grid = rNode.grid,
          garb = rNode.garb,
          b2b = rNode.b2b,
          combo = rNode.combo,
          hold = rNode.hold,
          qi = rNode.qi,
          waves = rNode.waves,
          risen = rNode.risen,
          clutch = rNode.clutch,
          dead = rNode.dead,
          cum = rNode.cum,
          board = rNode.board,
          total = rNode.total,
        }
      end
    end

    PLAN.roots = roots
    PLAN.layer = layer
    PLAN.d = 1
    PLAN.dMax = SEARCH_DEPTH - 1
    PLAN.li = 1
    PLAN.nextLayer = {}
    PLAN.stepSeen = {}
    PLAN.layersDone = 0
    PLAN.state = 1
    if PLAN.dMax < 1 then finalizePlan() end
  end

  -- ============================ 工作单元：一个候选项一片 ============================
  -- 原 JS 的一个父节点 = gen1（生成 ps1）+ 每个 ps1 落点 + gen2（生成 ps2）+ 每个 ps2 落点。
  -- 每片一个工作单元；落点循环体与原代码逐行一致（只是把循环变量换成了参数）。
  advanceParent = function()
    local li = PLAN.li + 1
    PLAN.li = li
    if li <= #PLAN.layer then
      PLAN.phase = "gen1"
      return true
    end
    return finishLayer()
  end

  -- 父节点的第一片：算出 p1/next1/ps1（或该父节点直接出局）
  stepGen1 = function()
    BOT_YIELD()
    local parent = PLAN.layer[PLAN.li]
    PLAN.parent = parent
    local nextArr = PLAN.nextArr
    local qi = parent.qi
    if parent.dead or qi >= #nextArr then
      PLAN.nextLayer[#PLAN.nextLayer + 1] = parent
      return advanceParent()
    end
    PLAN.p1 = nextArr[qi + 1]
    PLAN.next1 = (qi + 1 < #nextArr) and nextArr[qi + 2] or -1
    PLAN.ps1 = deepPlacementsBit(parent.grid, PLAN.p1, isTrue(parent.clutch))
    PLAN.pi = 1
    PLAN.phase = (#PLAN.ps1 > 0) and "p1" or "gen2"
    return true
  end

  -- 分支 1 的一个落点
  stepPi1 = function(parent, p1, qi, next1, nextLayer, stepSeen, pl1)
        local sim1 = simPlaceBit(parent.grid, p1, pl1.rot, pl1.x, pl1.y, pl1.spinCode)
        if parent.risen > 0 then sim1.perfect = false end
        local atk1 = attackOfBit(parent.b2b, parent.combo, sim1.lines, sim1.spinCode, sim1.perfect)
        local nb1
        if sim1.lines > 0 then
          nb1 = ((sim1.lines >= 4 or sim1.spinCode > 0 or sim1.perfect) and 1 or 0)
        else
          nb1 = parent.b2b
        end
        local nc1 = (sim1.lines > 0) and (parent.combo + 1) or -1
        local ngb1 = simGarbAfter(parent.grid, parent.garb, p1, pl1.rot, pl1.x, pl1.y, sim1.lines)
        local tS1 = soonScore(parent.hold, qi + 1, T_IDX)
        local iS1 = soonScore(parent.hold, qi + 1, 0)
        local w1 = stepWavesPhys(sim1.grid, ngb1, parent.waves, parent.risen, sim1.lines,
          atk1, next1, nb1, nc1, parent.hold, tS1, iS1)
        local ev1 = w1.ev
        local iw1 = iWastePen(p1, sim1, ev1)
        local cum1 = parent.cum + atk1 * W_ATK + w1.bonus + iw1
        local tot1 = cum1 + ev1.score
        local h1 = hashBoard(w1.grid, parent.hold, qi + 1, w1.risen > 0)
        local prev1 = stepSeen[h1]
        if prev1 == nil or nextLayer[prev1].total < tot1 then
          local node1 = {
            rootPlan = parent.rootPlan,
            grid = w1.grid,
            garb = w1.garb,
            b2b = nb1,
            combo = nc1,
            hold = parent.hold,
            qi = qi + 1,
            waves = w1.waves,
            risen = w1.risen,
            clutch = (sim1.lines > 0) and 1 or 0,
            dead = w1.dead,
            cum = cum1,
            board = ev1.score,
            total = tot1,
          }
          if prev1 ~= nil then
            nextLayer[prev1] = node1
          else
            stepSeen[h1] = #nextLayer + 1
            nextLayer[#nextLayer + 1] = node1
          end
        end
  end

  -- 分支 2 的前置：决定 p2 / newHold2 / newQi2 / next2 并生成 ps2
  stepGen2 = function()
    local parent = PLAN.parent
    local qi = parent.qi
    local nextArr = PLAN.nextArr
    local p1 = PLAN.p1
    local ps1 = PLAN.ps1
    local p2 = nil
    if #ps1 > 0 then
      if parent.hold >= 0 then
        p2 = parent.hold
      else
        p2 = (qi + 1 < #nextArr) and nextArr[qi + 2] or -1
      end
    end
    if p2 ~= nil and p2 >= 0 and p2 ~= p1 then
      PLAN.p2 = p2
      PLAN.newHold2 = p1
      if parent.hold >= 0 then PLAN.newQi2 = qi + 1 else PLAN.newQi2 = qi + 2 end
      PLAN.next2 = (PLAN.newQi2 < #nextArr) and nextArr[PLAN.newQi2 + 1] or -1
      PLAN.ps2 = deepPlacementsBit(parent.grid, p2, false)
      PLAN.pi = 1
      -- 原 JS 是 for pi2 = 1, #ps2：空表就一次都不进 → 直接换下一个父节点
      if #PLAN.ps2 == 0 then return advanceParent() end
      PLAN.phase = "p2"
      return true
    end
    return advanceParent()
  end

  -- 分支 2 的一个落点
  stepPi2 = function(parent, p2, newHold2, newQi2, next2, nextLayer, stepSeen, pl2)
        local sim2 = simPlaceBit(parent.grid, p2, pl2.rot, pl2.x, pl2.y, pl2.spinCode)
        if parent.risen > 0 then sim2.perfect = false end
        local atk2 = attackOfBit(parent.b2b, parent.combo, sim2.lines, sim2.spinCode, sim2.perfect)
        local nb2
        if sim2.lines > 0 then
          nb2 = ((sim2.lines >= 4 or sim2.spinCode > 0 or sim2.perfect) and 1 or 0)
        else
          nb2 = parent.b2b
        end
        local nc2 = (sim2.lines > 0) and (parent.combo + 1) or -1
        local ngb2 = simGarbAfter(parent.grid, parent.garb, p2, pl2.rot, pl2.x, pl2.y, sim2.lines)
        local tS2 = soonScore(newHold2, newQi2, T_IDX)
        local iS2 = soonScore(newHold2, newQi2, 0)
        local w2 = stepWavesPhys(sim2.grid, ngb2, parent.waves, parent.risen, sim2.lines,
          atk2, next2, nb2, nc2, newHold2, tS2, iS2)
        local ev2 = w2.ev
        local iw2 = iWastePen(p2, sim2, ev2)
        local cum2 = parent.cum + atk2 * W_ATK + w2.bonus - 4 + iw2
        local tot2 = cum2 + ev2.score
        local h2 = hashBoard(w2.grid, newHold2, newQi2, w2.risen > 0)
        local prev2 = stepSeen[h2]
        if prev2 == nil or nextLayer[prev2].total < tot2 then
          local node2 = {
            rootPlan = parent.rootPlan,
            grid = w2.grid,
            garb = w2.garb,
            b2b = nb2,
            combo = nc2,
            hold = newHold2,
            qi = newQi2,
            waves = w2.waves,
            risen = w2.risen,
            clutch = (sim2.lines > 0) and 1 or 0,
            dead = w2.dead,
            cum = cum2,
            board = ev2.score,
            total = tot2,
          }
          if prev2 ~= nil then
            nextLayer[prev2] = node2
          else
            stepSeen[h2] = #nextLayer + 1
            nextLayer[#nextLayer + 1] = node2
          end
        end
  end

  -- 一层最后一个父节点之后：选前 BEAM、推进层号；没有下一层就收尾。
  -- 返回 true = 还有下一层要跑
  finishLayer = function()
    local d = PLAN.d
    local nextLayer = PLAN.nextLayer
    if #nextLayer == 0 then
      finalizePlan()
      return false
    end
    nextLayer = stableSortTotalDesc(nextLayer)
    local bw = BEAM_BY_D[d] or BEAM_WIDTH
    local newLayer = {}
    local keepN = bw < #nextLayer and bw or #nextLayer
    for i = 1, keepN do newLayer[i] = nextLayer[i] end
    PLAN.layer = newLayer
    PLAN.nextLayer = {}
    PLAN.stepSeen = {}
    PLAN.d = d + 1
    PLAN.li = 1
    PLAN.layersDone = PLAN.layersDone + 1
    PLAN.phase = "gen1"
    if PLAN.d > PLAN.dMax then
      finalizePlan()
      return false
    end
    return true
  end

  -- 推进一个工作单元（gen1 / 一个落点 / gen2 / 一个落点）
  local function stepCore()
    local phase = PLAN.phase
    if phase == "gen1" then
      return stepGen1()
    elseif phase == "p1" then
      stepPi1(PLAN.parent, PLAN.p1, PLAN.parent.qi, PLAN.next1,
        PLAN.nextLayer, PLAN.stepSeen, PLAN.ps1[PLAN.pi])
      PLAN.pi = PLAN.pi + 1
      if PLAN.pi > #PLAN.ps1 then PLAN.phase = "gen2" end
      return true
    elseif phase == "gen2" then
      return stepGen2()
    elseif phase == "p2" then
      stepPi2(PLAN.parent, PLAN.p2, PLAN.newHold2, PLAN.newQi2, PLAN.next2,
        PLAN.nextLayer, PLAN.stepSeen, PLAN.ps2[PLAN.pi])
      PLAN.pi = PLAN.pi + 1
      if PLAN.pi > #PLAN.ps2 then return advanceParent() end
      return true
    end
    return false
  end

  -- 收尾（= JS 里 for 循环之后的那一段，逐行对应）
  finalizePlan = function()
    local layer = PLAN.layer
    if not layer or #layer == 0 then
      local root1 = PLAN.roots and PLAN.roots[1]
      PLAN.best = (root1 and root1.plan) or { "hard" }
    else
      layer = stableSortTotalDesc(layer)
      local bestPlan = layer[1].rootPlan
      if not bestPlan or #bestPlan == 0 then
        PLAN.best = { "hard" }
      else
        if bestPlan[#bestPlan] ~= "hard" then bestPlan[#bestPlan + 1] = "hard" end
        PLAN.best = bestPlan
      end
    end
    PLAN.state = 2
  end

  -- ============================================ 对外 API（无协程，按工作单元中断）
  -- 开局：根层（buildRoots 的全部工作）。返回 true 表示还需要 planStep。
  local function planBegin(state)
    PLAN.state = 0
    PLAN.d, PLAN.dMax = 1, SEARCH_DEPTH - 1
    PLAN.li = 1
    PLAN.layer, PLAN.nextLayer, PLAN.stepSeen = nil, nil, nil
    PLAN.roots, PLAN.best = nil, nil
    PLAN.nextArr = {}
    PLAN.phase = "gen1"
    PLAN.parent, PLAN.p1, PLAN.ps1, PLAN.p2, PLAN.ps2 = nil, nil, nil, nil, nil
    PLAN.pi = 1
    PLAN.layersDone = 0
    PLAN.lastErr = nil
    local ok, err = pcall(beginCore, state)
    if not ok then
      PLAN.errs = PLAN.errs + 1
      PLAN.lastErr = tostring(err)
      PLAN.best = { "hard" }
      PLAN.state = 2
    end
    return PLAN.state == 1
  end

  -- 推进一个工作单元：true = 还没完（下一帧继续），false = 已算完（或没有进行中的 plan）。
  local function planStep()
    if PLAN.state ~= 1 then return false end
    local ok, more = pcall(stepCore)
    if not ok then
      PLAN.errs = PLAN.errs + 1
      PLAN.lastErr = tostring(more)
      PLAN.best = { "hard" }
      PLAN.state = 2
      return false
    end
    return more
  end

  -- 取动作表（只应在 planStep 返回 false 之后调用；中途调用返回安全的 { "hard" }）
  local function planResult()
    if PLAN.state == 2 and PLAN.best then return PLAN.best end
    return { "hard" }
  end

  -- 本次 plan 的层数上限（= 会跑几层），第二个返回值是已推进层数
  local function layerCount()
    return PLAN.dMax, PLAN.layersDone
  end

  -- 最近一次内部异常（nil = 没有），第二个返回值是累计异常数。静默降级排查用。
  local function lastError()
    return PLAN.lastErr, PLAN.errs
  end

  -- 一次算完（等价于旧版行为；异常 / 不可执行 → { "hard" }，和 JS 的 try/catch 一致）
  local function plan(state)
    planBegin(state)
    while planStep() do end
    return planResult()
  end

  BFBOT.hydrogen = {
    plan = plan,
    planBegin = planBegin,
    planStep = planStep,
    planResult = planResult,
    layerCount = layerCount,
    lastError = lastError,
    setTuning = setTuning,
    getTuning = getTuning,
  }
end)()
