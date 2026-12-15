--[[
  方块狂潮 · 千星奇域 2D + Lua 移植（单人模式 P0）
  ============================================================================
  原则（用户 2026-12-12 指示）：**不重写玩法，只搬运**。
  · 规则、常量、判定顺序、函数名照搬 src/shared/engine.js；
  · 配色 / 布局 / 文案照搬 src/pages/player（HOLD 在左、NEXT 在右、HUD 在左下）；
  · 时间用 OnUpdate(dt) 累加（千星没有按键时间戳），其余时序与 engine.js 一致：
    DAS 150 / ARR 40 / SDF 30 / 锁定 500 / 重置 15 / 出块间隔 80 / 消行等待 220 /
    20G 上限 0.8333ms/格 / SRS+ 踢墙 / 7-bag / 计分表 / B2B / Combo / Perfect Clear。

  文件结构（对应 engine.js 的 SECTION）：
    0. 对外测试接口 BF（供本机 luanode/vm 跑规则回归）
    1. constants      engine.js 3-103 行
    2. piece geometry rotateMatrix / SHAPES / occupied
    3. randomizer     7-bag + xorshift32（同种子同序列）
    4. spawn & hold   fitsSpawn / findSpawn / Clutch / spawn / doHold
    5. movement       tryMove / tryRotate / tryRotate180 / touchLockReset
    6. lock & score   lockPiece / collapseRows / applyScore
    7. loop           speedMs / fallInterval / fieldStepFall / DAS-ARR / 主更新
    8. view           控件实例化 + 绘制（配色照搬 player/style.css）
    9. input          按键 → pressShift / tryRotate / hardDrop / doHold
   10. lifecycle      OnStart / OnUpdate
--]]

-- ============================================================ 1. constants
local COLS, ROWS = 10, 20
local BUF = 40 - ROWS          -- 20：首个可见完整行在矩阵中的行号
local TOT = 40
local SPAWN_UP = 2
local MIN_FALL_MS = (1000 / 60) / 20   -- ≈0.8333ms/格 = 20G 上限

local TYPES = { "I", "J", "L", "O", "S", "T", "Z" }
-- engine.js COLOR（#RRGGBB）
local COLOR_HEX = {
  I = "2ee6f6", J = "4b7bff", L = "ffab3d", O = "ffd93d",
  S = "3ddc84", T = "c05cff", Z = "ff5c7a", G = "7c8698",
}
-- player/style.css 调色板
local C_BOARD_BG = "080b18"

local BASE_MATRIX = {
  I = { { 0, 0, 0, 0 }, { 1, 1, 1, 1 }, { 0, 0, 0, 0 }, { 0, 0, 0, 0 } },
  J = { { 1, 0, 0 }, { 1, 1, 1 }, { 0, 0, 0 } },
  L = { { 0, 0, 1 }, { 1, 1, 1 }, { 0, 0, 0 } },
  O = { { 1, 1 }, { 1, 1 } },
  S = { { 0, 1, 1 }, { 1, 1, 0 }, { 0, 0, 0 } },
  T = { { 0, 1, 0 }, { 1, 1, 1 }, { 0, 0, 0 } },
  Z = { { 1, 1, 0 }, { 0, 1, 1 }, { 0, 0, 0 } },
}

-- 踢墙表：x 向右为正，y 向下为正（与 engine.js 逐项一致）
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
local KICK_I = {
  ["01"] = { { 0, 0 }, { -2, 0 }, { 1, 0 }, { -2, 1 }, { 1, -2 } },
  ["10"] = { { 0, 0 }, { 2, 0 }, { -1, 0 }, { 2, -1 }, { -1, 2 } },
  ["12"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { -1, -2 }, { 2, 1 } },
  ["21"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { 1, 2 }, { -2, -1 } },
  ["23"] = { { 0, 0 }, { 2, 0 }, { -1, 0 }, { 2, -1 }, { -1, 2 } },
  ["32"] = { { 0, 0 }, { -2, 0 }, { 1, 0 }, { -2, 1 }, { 1, -2 } },
  ["30"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { 1, 2 }, { -2, -1 } },
  ["03"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { -1, -2 }, { 2, 1 } },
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
local KICK_180 = {
  ["02"] = { { 0, 0 }, { 0, -1 }, { 1, -1 }, { -1, -1 }, { 1, 0 }, { -1, 0 } },
  ["20"] = { { 0, 0 }, { 0, 1 }, { -1, 1 }, { 1, 1 }, { -1, 0 }, { 1, 0 } },
  ["13"] = { { 0, 0 }, { 1, 0 }, { 1, -2 }, { 1, -1 }, { 0, -2 }, { 0, -1 } },
  ["31"] = { { 0, 0 }, { -1, 0 }, { -1, -2 }, { -1, -1 }, { 0, -2 }, { 0, -1 } },
}

-- 手感设置：engine.js DEFAULT_TUNE 里单人马拉松实际会用到的那部分
local tune = {
  das = 150, arr = 40, sdf = 30, lock = 500, resets = 15,
  dcd = 0,               -- DCD 跨块接续延迟（ms），0 = 关闭（engine.js tune.dcd）
  spawnWait = 80, clearWait = 220, srsPlus = true,
  -- 预输入拆成两项：预旋转（cw/ccw）与预暂存（hold），各自 off / click / hold
  preRotate = "click",
  preHold = "click",
  hardGuard = true, hardGuardMs = 50, ghost = true,
  mode = "marathon",   -- marathon / master / practice / backfire / nuke
  garbageTrain = false,-- 垃圾训练（复用 backfire 的单场地语义，但不回弹攻击）
  bfCap = 14,          -- 反噬 / 核弹练习的垃圾上限（8~20，engine.js bfCapLimit）
  -- 显示开关（engine.js DEFAULT_TUNE：默认都是 true，旧存档缺键视为开）
  garbagePreview = true,   -- 垃圾行抬升预览（阶梯虚线）
  blockWarn = true,        -- 方块阻挡预警（生成位 ❌ / HOLD 红框 / 场地红框）
  outline = true,          -- 方块描边皮肤（开关；关掉=纯色平面）
  garbageOutline = "wave", -- 垃圾行描边：none=无 / wave=每波左右两大块 / row=每行左右各一块
  vsPreset = "lead",   -- 人机对战规则预设：lead（领先 2 块）/ pps（PPS 控速）/ alt（玩家先放）
  vsPps = 1.2,         -- pps 预设下对手每秒放下的块数（engine.js versusPps）
}

-- 模式判定（与 engine.js:107-184 同名同义）
local function practiceMode() return tune.mode == "practice" end
local function soloBackfireMode() return tune.mode == "backfire" end
local function soloNukeMode() return tune.mode == "nuke" end
local function garbageTrainMode() return tune.garbageTrain == true and soloBackfireMode() end
-- 练习：无限 HOLD（换出的块可以马上再换）
local function playerPracticeLike() return practiceMode() end
-- 无限规则 = 0G + 不自动锁定 + 重置次数无限（练习 / 反噬 / 核弹；垃圾训练沿用 backfire）
local function versusMode() return tune.mode == "versus" end
local function endlessRules()
  -- PPS 控速 = 混战场地规则（engine.js versusPpsFieldRules）：**不**走 0G/无限锁定，
  -- 而是「1 级重力 1000ms/格 + 锁定 500ms + 重置 15 次」。
  if versusMode() and tune.vsPreset == "pps" then return false end
  return practiceMode() or versusMode() or soloBackfireMode() or soloNukeMode()
end
-- 训练场：开局不显示 3-2-1 倒计时
local function trainingMode()
  return practiceMode() or soloBackfireMode() or soloNukeMode() or garbageTrainMode()
end
local function resetLimit() return endlessRules() and math.huge or math.max(0, tune.resets or 0) end
-- 反噬 / 核弹的垃圾上限（8~20）
local function bfCapLimit()
  local v = math.floor(tonumber(tune.bfCap) or 14)
  if v < 8 then v = 8 end
  if v > 20 then v = 20 end
  return v
end

-- 高阶锁定延迟表（engine.js:200 HIGH_LOCK_MS）：内部 20 级 = M10（491.6）→ 40 级 = M30（91.6），41 级起封顶
local HIGH_LOCK_MS = {
  491.6, 460, 420, 380, 340, 291.6, 280, 260, 250, 220, 191.6,
  190, 180, 170, 160, 141.6, 140, 130, 120, 110, 91.6,
}

-- ============================================================ 2. geometry
local SHAPES = {}
local function rotateMatrix(m)
  local n = #m
  local out = {}
  for r = 1, n do
    out[r] = {}
    for c = 1, n do out[r][c] = m[n - c + 1][r] end
  end
  return out
end
do
  for _, t in ipairs(TYPES) do
    local states, m = {}, BASE_MATRIX[t]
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
    SHAPES[t] = states
  end
end

-- 返回 0 基格坐标 {列, 行}，与 engine.js occupied() 同序
local function occupied(type, rot, x, y)
  local st = SHAPES[type][rot]
  local out = {}
  for _, p in ipairs(st.cells) do out[#out + 1] = { p[2] + x, p[1] + y } end
  return out
end

-- ============================================================ 3. state
local board, bag, queue, queueEnd = nil, {}, {}, {}
local cur, curState, curSpawn = nil, nil, nil
local holdType, canHold = nil, true
local score, lines, level, combo, b2b = 0, 0, 1, -1, false
-- B2B 连续条数：第一条 B2B 记 0（「刚起步」），之后每条 +1（engine.js:1680 b2bChain）
local b2bChain = 0
local tspins = 0
local pieces, pieceUid = 0, 0
local running, paused, over = true, false, false
local gravityAcc, lockAcc, lockResets, lockFloorRow, grounded = 0, 0, 0, 0, false
local clearing, clearAcc = nil, 0
local spawnWait, spawnHold = nil, false
local forceLock, forcedFall, hardDropLock = false, false, false
local lastAutoLockAt = -1e9
local lastAction, lastKick = "", 0
local playMs = 0
-- 攻击 / 垃圾（engine.js 同名字段）：
--   playerAtk            = 待受攻击条，每一波是一个行数（消行时先抵消，0 消行吃下最老一波）
--   playerGarbagePending = 已吃下、等下次出块抬起的垃圾行
--   backfirePending      = 反噬 / 核弹：自己打出的攻击，下一块出块前抬回自己
local playerAtk = {}
-- 对手场地（第 7.8 节才定义，但 7.4 节和 applyScore 都要提前读 Bot.on/Bot.staged）
local Bot
local playerGarbagePending = 0
local backfirePending = 0
-- 每个客户端自己的 token（多人时用来忽略自己发出的攻击）
local myToken = "t" .. tostring(math.random(100000, 999999)) .. tostring(math.floor((playMs + 1) * 7))
-- 是否真的联机（由视图根据检测到的房间人数设置；单人时不发攻击信号）
netActive = false
-- 人机对战结果："win" / "lose" / nil
vsResult = nil
-- 垃圾训练波次（engine.js gtWaves / gtNextAt）
local gtWaves, gtNextAt = 0, 10
-- 已抬起的垃圾行累计次数（视图用它触发「受到垃圾行」音效）
garbageRaiseCount = 0
-- 上一次锁定是否消除了行：只有这时才允许 Clutch 抬升（engine.js:259 clutchPending）
local clutchPending = false
local held = {
  L = { down = false, t = 0, next = 0, blocked = false, charged = false, pending = false, tap = false,
        dcd = 0, dcdT = 0 },
  R = { down = false, t = 0, next = 0, blocked = false, charged = false, pending = false, tap = false,
        dcd = 0, dcdT = 0 },
  active = nil, soft = false,
}
-- view 前向声明：spawn / lock 等规则函数会调用
local view = { ready = false }

local function makeBoard()
  local b = {}
  for r = 1, TOT do
    b[r] = {}
    for c = 1, COLS do b[r][c] = 0 end
  end
  return b
end

local function boardFitsOn(boardRef, type, rot, x, y)
  for _, p in ipairs(occupied(type, rot, x, y)) do
    local c, r = p[1], p[2]
    if c < 0 or c >= COLS or r >= TOT then return false end
    if r >= 0 and boardRef[r + 1][c + 1] ~= 0 then return false end
  end
  return true
end
local function fitsSpawnOn(boardRef, type, rot, x, y)
  if not boardFitsOn(boardRef, type, rot, x, y) then return false end
  for _, p in ipairs(occupied(type, rot, x, y)) do if p[2] < 0 then return false end end
  return true
end
local function fits(type, rot, x, y) return boardFitsOn(board, type, rot, x, y) end
local function kickTable(type)
  if type == "I" then return tune.srsPlus and KICK_I_PLUS or KICK_I end
  return KICK_JLSTZ
end

-- ============================================================ 4. randomizer
local bagSeedIn = 20261212
local bagSeedState = bagSeedIn
local function bagRand()
  if bagSeedState == 0 then return math.random() end
  local x = bagSeedState
  x = (x ~ (x << 13)) & 0xFFFFFFFF
  x = (x ~ (x >> 17)) & 0xFFFFFFFF
  x = (x ~ (x << 5)) & 0xFFFFFFFF
  bagSeedState = x
  return x / 4294967296
end

-- 垃圾行缺口列用**独立**的随机流（engine.js garbRand：xorshift32，种子由局种子异或派生）。
-- 与 bag 共用一条流会让「消行产生的垃圾」改变后续出块顺序，与原版不一致。
local garbSeedState = 0
local function garbSetSeed(s)
  garbSeedState = (((s or 0) ~ 0x9E3779B9) & 0xFFFFFFFF)   -- engine.js:707 同款派生
end
local function garbRand()
  if garbSeedState == 0 then return math.random() end
  local x = garbSeedState
  x = (x ~ (x << 13)) & 0xFFFFFFFF
  x = (x ~ (x >> 17)) & 0xFFFFFFFF
  x = (x ~ (x << 5)) & 0xFFFFFFFF
  garbSeedState = x
  return x / 4294967296
end

local function refill()
  if #bag == 0 then
    bag = { table.unpack(TYPES) }
    for i = #bag, 2, -1 do
      local j = math.floor(bagRand() * i) + 1
      bag[i], bag[j] = bag[j], bag[i]
    end
  end
end
local function ensureQueue()
  while #queue < 6 do
    refill()
    queue[#queue + 1] = table.remove(bag)
    queueEnd[#queueEnd + 1] = (#bag == 0)
  end
end

-- ============================================================ 5. spawn & hold
local function pieceLowestRow()
  if not cur then return 0 end
  local low = 0
  for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, cur.y)) do
    if p[2] > low then low = p[2] end
  end
  return low
end

local function findSpawnSpotOn(boardRef, type, preRot)
  local x0 = (type == "O") and 4 or 3
  for up = 0, SPAWN_UP do
    local y0 = BUF - up
    if preRot and preRot ~= 0 and type ~= "O" then
      local to = (preRot + 4) % 4
      local tbl = kickTable(type)["0" .. tostring(to)]
      for i, k in ipairs(tbl) do
        if fitsSpawnOn(boardRef, type, to, x0 + k[1], y0 + k[2]) then
          return { rot = to, x = x0 + k[1], y = y0 + k[2], kick = i - 1 }
        end
      end
    end
    if fitsSpawnOn(boardRef, type, 0, x0, y0) then return { rot = 0, x = x0, y = y0, kick = 0 } end
  end
  return nil
end
local function findSpawnClutchOn(boardRef, type, preRot)
  local x0 = (type == "O") and 4 or 3
  for y0 = BUF - SPAWN_UP - 1, 0, -1 do
    if preRot and preRot ~= 0 and type ~= "O" then
      local to = (preRot + 4) % 4
      local tbl = kickTable(type)["0" .. tostring(to)]
      for i, k in ipairs(tbl) do
        if fitsSpawnOn(boardRef, type, to, x0 + k[1], y0 + k[2]) then
          return { rot = to, x = x0 + k[1], y = y0 + k[2], kick = i - 1, clutch = true }
        end
      end
    end
    if fitsSpawnOn(boardRef, type, 0, x0, y0) then return { rot = 0, x = x0, y = y0, kick = 0, clutch = true } end
  end
  return nil
end

-- 抬垃圾：底部插入 lines 行、整波同一缺口列；返回是否顶出（照 engine.js riseGarbageRowsOn）
local function riseGarbageRows(lines, hole)
  local topout = false
  local go = tune.garbageOutline
  pieceUid = pieceUid + 2
  local gLeftId, gRightId = pieceUid - 1, pieceUid
  for i = 1, lines do
    local top = board[1]
    for c = 1, COLS do
      if top[c] ~= 0 then topout = true; break end
    end
    table.remove(board, 1)
    local row = {}
    -- 描边皮肤的分组（用户 2026-12-14）：
    --   wave（每波）：一波里洞口左右各一个 id → 整波两个外框；
    --   row（每行）：每一行洞口左右各一个 id → 每行两个外框（玩家能数一行一行）；
    --   none：id = -99，描边皮肤跳过 → 不描边。
    local rowL, rowR = gLeftId, gRightId
    if go == "row" then
      pieceUid = pieceUid + 2
      rowL, rowR = pieceUid - 1, pieceUid
    end
    for c = 1, COLS do
      if (c - 1) == hole then
        row[c] = 0
      elseif go == "none" then
        row[c] = { t = "G", id = -99 }
      else
        row[c] = { t = "G", id = ((c - 1) < hole) and rowL or rowR }
      end
    end
    -- 关键：table.remove 之后 #board 变成 39，新行要接在 **第 40 个位置**。
    -- 以前写成 board[TOT + 1] = row（=41），会在第 40 行留一个 nil，
    -- 之后任何 fits / 渲染读到 board[40] 都会崩（多人抬垃圾一直没真的抬过，所以没暴露）。
    board[#board + 1] = row
  end
  return topout
end

-- 当前堆高（行）：从最上面一行有方块的算起（engine.js:6075 stackHeight）
local function stackHeight()
  for r = 1, TOT do
    for c = 1, COLS do
      if board[r][c] ~= 0 then return TOT - (r - 1) end
    end
  end
  return 0
end

-- 抵消待受攻击（从最老一波开始），返回没抵消掉的部分（engine.js:5173 cancelAtk）
local function cancelAtk(q, atk)
  while atk > 0 and #q > 0 do
    if atk >= q[1] then atk = atk - q[1]; table.remove(q, 1)
    else q[1] = q[1] - atk; atk = 0 end
  end
  return atk
end

-- ============================================================ 7.4 混战规则：500ms 待生效攻击
-- engine.js:5147-5200。PPS 控速 = 混战场地规则（versusPpsFieldRules）：
-- 攻击不会立刻进对手的攻击条，而是先进「待生效队列」，500ms 后才生效；
-- 抵消时先抵消自己**已生效**的，再抵消自己**待生效**的，仍有剩余才进对手的待生效队列。
local playerAtkStaged = {}   -- { rows=行数, at=生效时刻(ms) }
VERSUS_PPS_ATK_DELAY_MS = 500
-- 堆高 + 待抬行数 ≥ 这个值 → 生成区有被占风险（可见 20 行）
GARBAGE_WARN_ROWS = 18

local function ppsAtkStagedMode()
  return versusMode() and tune.vsPreset == "pps"
end

local function stageAtk(q, rows)
  if rows <= 0 then return end
  q[#q + 1] = { rows = rows, at = playMs + VERSUS_PPS_ATK_DELAY_MS }
end

local function cancelStagedAtk(q, atk)
  while atk > 0 and #q > 0 do
    if atk >= q[1].rows then
      atk = atk - q[1].rows
      table.remove(q, 1)
    else
      q[1].rows = q[1].rows - atk
      atk = 0
    end
  end
  return atk
end

-- 到点：待生效 → 真攻击条（先到先生效）
local function matureAtkStaged()
  if not ppsAtkStagedMode() then return end
  while #playerAtkStaged > 0 and playerAtkStaged[1].at <= playMs do
    playerAtk[#playerAtk + 1] = table.remove(playerAtkStaged, 1).rows
  end
  local bs = Bot.staged
  if bs ~= nil then
    while #bs > 0 and bs[1].at <= playMs do
      Bot.atkQueue[#Bot.atkQueue + 1] = table.remove(bs, 1).rows
    end
  end
end

-- 消行结算：own 是自己的攻击条，other 是对手的攻击条
local function resolveAttack(ownQ, ownStaged, otherQ, otherStaged, atk)
  local left = cancelAtk(ownQ, atk)
  if left > 0 then
    if ppsAtkStagedMode() and ownStaged ~= nil and otherStaged ~= nil then
      left = cancelStagedAtk(ownStaged, left)
      if left > 0 then stageAtk(otherStaged, left) end
    else
      otherQ[#otherQ + 1] = left
    end
  end
  return left
end

-- 反噬：先抵消自己的待受攻击，剩下的「发给自己」压回攻击条（engine.js:1605 applyBackfireAttack）
local function applyBackfireAttack(atk)
  local left = math.max(0, math.floor(atk))
  while left > 0 and #playerAtk > 0 do
    local w = math.max(0, playerAtk[1])
    if w <= left then left = left - w; table.remove(playerAtk, 1)
    else playerAtk[1] = w - left; left = 0 end
  end
  if left > 0 then playerAtk[#playerAtk + 1] = left end
end

-- 多人：收到服务端广播的攻击时压进攻击条（0 消行时才会被吃下）
queueAttack = function(n)
  local v = math.max(0, math.floor(tonumber(n) or 0))
  if v > 0 then playerAtk[#playerAtk + 1] = v end
end

-- 垃圾训练：按块数到点就往攻击条里压一波（第 10 块起每 12 块一波，每 6 波 +1 行、封顶 6 行）
local function garbageTrainReset() gtWaves, gtNextAt = 0, 10 end
local function garbageTrainStep()
  if not garbageTrainMode() then return 0 end
  local added = 0
  while pieces >= gtNextAt do
    local rows = math.min(6, 4 + math.floor(gtWaves / 6))
    playerAtk[#playerAtk + 1] = rows
    gtWaves = gtWaves + 1
    added = added + rows
    gtNextAt = gtNextAt + 12
    print(string.format("GT 第 %d 波：%d 行（块 %d）", gtWaves, rows, pieces))
  end
  return added
end

local resolvePreInput, lockPiece, tryMove, tryRotate, applyScore, collapseRows, doHold, preClear, phys
local function refreshView() if view.refresh then view.refresh() end end

--[[ 出块后接续方向键（逐行移植 engine.js:485-520 rearmShift）：
   · 按住不放时蓄力计时是连续的（跨块不清零）：已充满就按 ARR 续移，没充满接着蓄剩下的部分；
   · 只有「松开再按」才会在 pressShift 里把 t 清回 0；
   · blocked / 已充满 / 已到阈值 时把 next 对齐到 t（避免一解除就补跳好几格）；
   · 出块窗口里按下的键（pending）补上那 1 格。 ]]
local function rearmShift()
  local any = nil
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.down then
      any = k
      -- DCD：跨块时已经按住的方向键（pending 是出块窗口里刚按下的，不算）→ 冻结 DAS
      local dcd = math.max(0, tonumber(tune.dcd) or 0)
      if dcd > 0 and not st.pending then
        st.dcd = dcd
        st.dcdT = st.t
      else
        st.dcd, st.dcdT = 0, 0
      end
      if st.blocked or st.charged or st.t >= st.next then
        st.blocked = false
        st.next = st.t
      end
      st.tap = false
    end
  end
  if any ~= nil then
    held.active = (held.active ~= nil and held[held.active].down) and held.active or any
  end
  if held.active ~= nil then
    local st = held[held.active]
    if st ~= nil and st.down and st.pending then
      st.pending = false
      local x0 = cur and cur.x or nil
      tryMove(held.active == "L" and -1 or 1, 0)
      st.tap = (x0 ~= nil and cur ~= nil and cur.x == x0)
    end
  end
end

local function spawn(type, fromHold, preRot)
  -- 出块前结算垃圾（engine.js:1014-1050）。★ 统一规则：Hold 换牌只重新生成块，不触发抬垃圾。
  if not fromHold then
    -- 反噬 / 核弹：上一块打出的攻击在这里变成自己的待抬垃圾
    if backfirePending > 0 then
      playerGarbagePending = playerGarbagePending + backfirePending
      backfirePending = 0
    end
    if garbageTrainMode() then garbageTrainStep() end
    if playerGarbagePending > 0 then
      -- 垃圾训练不设高度上限（要测真实水平，顶死即结束）；只有反噬 / 核弹用 bfCap 保护
      local capMode = (not garbageTrainMode()) and (soloBackfireMode() or soloNukeMode())
      local g = playerGarbagePending
      if capMode then
        local capH = bfCapLimit()
        local hNow = stackHeight()
        g = math.max(0, math.min(playerGarbagePending, capH - hNow))
      end
      if g > 0 then
        playerGarbagePending = playerGarbagePending - g
        local hole = math.floor(garbRand() * COLS)
        local topout = riseGarbageRows(g, hole)
        garbageRaiseCount = garbageRaiseCount + 1
        print(string.format("GARBAGE +%d hole=%d pending=%d", g, hole, playerGarbagePending))
        if topout then
          over = true
          running = false
          if Bot.on then vsResult = "lose" end
          print("GAMEOVER (garbage) score=" .. score)
          if view.setOver then view.setOver(true) end
          refreshView()
          return
        end
      end
    end
  end
  if not type then
    ensureQueue()
    type = table.remove(queue, 1)
    table.remove(queueEnd, 1)
    ensureQueue()
  end
  local spot = findSpawnSpotOn(board, type, preRot)
  -- 标准生成区被堵：只有「上一次锁定消了行」才允许继续向上抬（Clutch），否则顶出
  if not spot and clutchPending then spot = findSpawnClutchOn(board, type, preRot) end
  if not spot then
    over = true
    running = false
    if Bot.on then vsResult = "lose" end
    print("GAMEOVER score=" .. score .. " lines=" .. lines)
    if view.setOver then view.setOver(true) end
    refreshView()
    return
  end
  pieceUid = pieceUid + 1
  cur = { type = type, rot = spot.rot, x = spot.x, y = spot.y, uid = pieceUid }
  curSpawn = { rot = spot.rot, x = spot.x, y = spot.y }
  curState = SHAPES[type][spot.rot]
  grounded = false
  lockAcc = 0
  lockResets = 0
  lockFloorRow = pieceLowestRow()
  gravityAcc = 0
  forcedFall = false
  canHold = not fromHold
  rearmShift()   -- engine.js:485-520 出块后接续方向键（DAS 进度连续，不清零）
  lastAction = "spawn"
  lastKick = spot.kick
  print("SPAWN " .. type .. " x" .. spot.x .. " y" .. spot.y .. " r" .. spot.rot)
  refreshView()
end

doHold = function()
  if not cur or not running or paused or over or clearing
     or (not canHold and not playerPracticeLike()) or forceLock or forcedFall then return end
  local prev = holdType
  holdType = cur.type
  spawn(prev, true)
  -- 练习模式不限 HOLD（换出的块可以立刻再换，engine.js:1090 playerPracticeLike）
  canHold = playerPracticeLike() and true or false
  refreshView()
end

-- ============================================================ 6. movement
local function releaseWallBlock()
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.blocked then st.blocked = false; st.next = st.t end
  end
end

local function touchLockReset()
  if not cur then return true end
  local lim = resetLimit()
  if lockResets < lim then lockAcc = 0; lockResets = lockResets + 1 end
  if lockResets >= lim then
    local steps = 0
    while steps < 20 and pieceLowestRow() <= lockFloorRow and fits(cur.type, cur.rot, cur.x, cur.y + 1) do
      cur.y = cur.y + 1; steps = steps + 1
    end
    gravityAcc = 0
    lockAcc = 0
    if pieceLowestRow() > lockFloorRow then
      forcedFall = false
      lockFloorRow = pieceLowestRow()
      lockResets = 0
      releaseWallBlock()
      return true
    end
    if fits(cur.type, cur.rot, cur.x, cur.y + 1) then forcedFall = true; return true end
    forcedFall = false
    lockAcc = tune.lock
    forceLock = true
    return false
  end
  return true
end

tryMove = function(dx, dy)
  if not cur or clearing then return false end
  if fits(cur.type, cur.rot, cur.x + dx, cur.y + dy) then
    cur.x = cur.x + dx
    cur.y = cur.y + dy
    if dx ~= 0 then
      lastAction = "move"
      releaseWallBlock()
      if not touchLockReset() then return false end
    elseif dy > 0 then
      lastAction = "fall"
      grounded = false
      local low = pieceLowestRow()
      if low > lockFloorRow then
        lockFloorRow = low
        lockResets = 0
        lockAcc = 0
      end
      releaseWallBlock()
    end
    return true
  end
  return false
end

local function rearmAfterRotate()
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.down and st.blocked then
      st.blocked = false
      st.next = st.t + math.max(tune.arr, 1)
    end
  end
end

tryRotate = function(dir)
  if not cur or clearing then return false end
  if cur.type == "O" then
    lastAction = "rotate"; lastKick = 0
    touchLockReset(); rearmAfterRotate(); refreshView()
    return true
  end
  local from = cur.rot
  local to = (from + dir + 4) % 4
  local tbl = kickTable(cur.type)[tostring(from) .. tostring(to)]
  for i, k in ipairs(tbl or {}) do
    if fits(cur.type, to, cur.x + k[1], cur.y + k[2]) then
      cur.x = cur.x + k[1]
      cur.y = cur.y + k[2]
      cur.rot = to
      curState = SHAPES[cur.type][to]
      lastAction = "rotate"; lastKick = i - 1
      touchLockReset(); rearmAfterRotate(); refreshView()
      return true
    end
  end
  return false
end

local function tryRotate180()
  if not cur or clearing then return false end
  if cur.type == "O" then
    lastAction = "rotate"; lastKick = 0; touchLockReset(); rearmAfterRotate(); refreshView(); return true
  end
  local from, to = cur.rot, (cur.rot + 2) % 4
  local tbl = KICK_180[tostring(from) .. tostring(to)] or KICK_180["02"]
  for _, k in ipairs(tbl) do
    if fits(cur.type, to, cur.x + k[1], cur.y + k[2]) then
      cur.x = cur.x + k[1]; cur.y = cur.y + k[2]; cur.rot = to
      curState = SHAPES[cur.type][to]
      lastAction = "rotate"; lastKick = 0
      touchLockReset(); rearmAfterRotate(); refreshView()
      return true
    end
  end
  return false
end

local function ghostY()
  if not cur then return 0 end
  local y = cur.y
  while fits(cur.type, cur.rot, cur.x, y + 1) do y = y + 1 end
  return y
end

local function hardDrop(force)
  if not cur or not running or paused or over or clearing then return end
  -- 防误硬降改成窗口时间：0ms = 关闭（原来还有一个 hardGuard 开关，现在只看时间）
  local hgMs = tonumber(tune.hardGuardMs) or 0
  if not force and hgMs > 0 and (playMs - lastAutoLockAt) < hgMs then return end
  local gy = ghostY()
  local d = gy - cur.y
  if d > 0 then score = score + d * 2; cur.y = gy; lastAction = "drop" end
  hardDropLock = true
  lockPiece()
end

-- ============================================================ 7. lock & score
local function tSpinCornersOn(boardRef, rot, x, y)
  local function cellFilled(r, c)
    if c < 0 or c >= COLS or r >= TOT then return true end
    if r < 0 then return false end
    return boardRef[r + 1][c + 1] ~= 0
  end
  local cr, cc = y + 1, x + 1
  local f00 = cellFilled(cr - 1, cc - 1)
  local f01 = cellFilled(cr - 1, cc + 1)
  local f10 = cellFilled(cr + 1, cc - 1)
  local f11 = cellFilled(cr + 1, cc + 1)
  local filled = 0
  if f00 then filled = filled + 1 end
  if f01 then filled = filled + 1 end
  if f10 then filled = filled + 1 end
  if f11 then filled = filled + 1 end
  local frontBoth
  if rot == 0 then frontBoth = f00 and f01
  elseif rot == 1 then frontBoth = f01 and f11
  elseif rot == 2 then frontBoth = f10 and f11
  else frontBoth = f00 and f10 end
  return { filled = filled, frontBoth = frontBoth }
end

local function detectSpin()
  if not cur or cur.type ~= "T" or lastAction ~= "rotate" then return { spin = false, mini = false } end
  local cs = tSpinCornersOn(board, cur.rot, cur.x, cur.y)
  if cs.filled < 3 then return { spin = false, mini = false } end
  local mini = not cs.frontBoth
  if lastKick == 4 then mini = false end
  return { spin = true, mini = mini }
end

-- Zone Battle 式连击附加攻击表（engine.js:3182 sfxComboAttack）：连击 1→0，2–3→1，4–11→2，12+→3 行
-- 名字里的 sfx 是历史原因（原本只用来定音高），实际是**攻击表**，必须与原版一致。
local function comboAttack(c)
  c = math.floor(tonumber(c) or 1)
  if c < 1 then c = 1 end
  if c > 20 then c = 20 end
  if c <= 1 then return 0 end
  if c <= 3 then return 1 end
  if c <= 11 then return 2 end
  return 3
end

local function attackLines(n, spin, isB2B, perfect, comboAtk)
  local a = 0
  if spin.spin then
    if spin.mini then
      a = (n == 0) and 0 or ((n >= 2) and 1 or 0)
    else
      a = (n == 0) and 0 or ((n == 1) and 2 or ((n == 2) and 4 or 6))
    end
  else
    a = ({ 0, 0, 1, 2, 4 })[n + 1] or 0
  end
  if n > 0 and isB2B then a = a + 1 end
  if perfect then a = a + 5 end
  if n > 0 then a = a + math.max(0, comboAtk or 0) end   -- Combo 附加攻击（0–3 行）
  return a
end

local function isBoardEmpty(exclude)
  local set = {}
  if exclude then for _, r in ipairs(exclude) do set[r] = true end end
  for r = 0, TOT - 1 do
    if not set[r] then
      for c = 0, COLS - 1 do
        if board[r + 1][c + 1] ~= 0 then return false end
      end
    end
  end
  return true
end

local CLEAR_WORD = { "SINGLE", "DOUBLE", "TRIPLE", "QUAD" }

applyScore = function(n, spin, fullRows)
  local lv = level
  if n > 0 then
    lines = lines + n
    if tune.mode == "master" then
      -- 大师：内部等级 20 起（= M10），每 10 行升一档，40（= M30）封顶（engine.js:1622-1624）
      local levelNow = math.min(40, 20 + math.floor(lines / 10))
      if levelNow > level then
        level = levelNow
        print("LEVEL M" .. math.max(10, level - 10))
      end
    elseif tune.mode == "marathon" then
      -- ★ 升级只在马拉松 / 大师里做（engine.js:1619-1625）。
      -- 练习 / 反噬 / 核弹 / 垃圾训练 / 人机对战 的等级恒为 1，速度曲线也不该跟着变
      -- （PPS 控速走的是「1 级 1000ms/格」的混战场地规则，等级一涨速度就错了）。
      local levelNow = math.floor(lines / 10) + 1
      if levelNow > level then level = levelNow; print("LEVEL " .. level) end
    end
  end
  local perfect = n > 0 and isBoardEmpty(fullRows)
  local hard = n >= 4 or (spin.spin and n > 0) or perfect
  local isB2B = n > 0 and hard and b2b
  -- Combo 附加攻击：按「本次消除是第 combo+1 连击」查表，必须在 combo 自增之前算（engine.js:1632）
  local extraAtk = (n > 0) and comboAttack(combo + 1) or 0
  -- 视图用：本次消行的分类（音效与动画需要 n / T-Spin / 是否可续 B2B / 是否已在 B2B 链中）
  -- 只有「消了行 / T-Spin」才更新（engine.js:1679 只在 n>0 或 spin 时重建 lastClear）；
  -- 0 消行的普通落块不能把面板内容清掉，否则原版那种「淡出中途仍在显示」的表现就没了。
  local showInfo = (n > 0 or spin.spin)
  local lci = nil
  if showInfo then
    clearInfoSeq = (clearInfoSeq or 0) + 1
    lci = { seq = clearInfoSeq, n = n, rows = n,
            spin = (spin.spin and true or false),
            mini = (spin.spin and spin.mini) and true or false,
            hard = hard, chain = isB2B, perfect = perfect,
            combo = 0, b2bChain = 0, extraAtk = extraAtk }
  end
  local base, tag = 0, ""
  if spin.spin then
    if spin.mini then
      base = (n == 0) and 100 or ((n == 1) and 200 or 400)
      tag = "T-Spin Mini"
    else
      base = (n == 0) and 400 or ((n == 1) and 800 or ((n == 2) and 1200 or 1600))
      tag = "T-Spin"
    end
    if n > 0 then
      tspins = tspins + 1
      tag = tag .. " " .. (CLEAR_WORD[n] or (n .. " 行"))   -- T-Spin 也要带消行数
    end
  elseif n > 0 then
    base = ({ 0, 100, 300, 500, 800 })[n + 1]
    tag = (CLEAR_WORD[n] or (n .. " 行"))
  end
  local gain = base * lv
  if n > 0 and hard and b2b then gain = math.floor(gain * 1.5 + 0.5) end
  if n > 0 then
    if hard and b2b then tag = "B2B " .. tag end
    b2b = hard
    combo = combo + 1
    if combo > 0 then
      gain = gain + 50 * combo * lv
      tag = tag .. " · Combo ×" .. combo
    end
    if perfect then
      local pc = ({ 0, 1000, 2000, 3000, 8000 })[n + 1]
      gain = gain + pc * lv
      tag = tag .. " · PERFECT CLEAR"
    end
  else
    combo = -1
  end
  -- B2B 链计数 + 消行信息卡要显示的字段（引擎只在 n>0 时更新，0 消行 T-Spin 显示 spin 行）
  if n > 0 then
    if hard then
      b2bChain = isB2B and (b2bChain + 1) or 0
    else
      b2bChain = 0
    end
  end
  if showInfo then
    if n > 0 then
      lci.b2bChain = b2bChain
      lci.combo = (combo > 0) and combo or 0
    else
      lci.b2bChain = 0
      lci.combo = 0
    end
    lastClearInfo = lci
  end
  -- B2B 那条是常驻行（链条断了才消失），视图直接读这两个全局
  b2bShown = b2b and true or false
  b2bChainShown = b2bChain
  if gain > 0 then score = score + gain end
  lastClearText = (n > 0 or spin.spin) and (tag .. "  +" .. gain) or lastClearText
  if n > 0 or spin.spin then
    print(string.format("CLEAR %d %s +%d score=%d lines=%d level=%d", n, tag, gain, score, lines, level))
  end
  -- 攻击结算（engine.js:1693-1766）：单人压力练习不发出去；0 消行吃下最老一波攻击
  local atk = attackLines(n, spin, isB2B, perfect, extraAtk)
  local soloMode = soloBackfireMode() or soloNukeMode()
  if n > 0 and atk > 0 then
    if soloMode then
      if garbageTrainMode() then
        cancelAtk(playerAtk, atk)            -- 垃圾训练：攻击只用来抵消待受垃圾，不回弹
        print(string.format("ATK %d（抵消待受，剩 %d）", atk, #playerAtk))
      elseif soloNukeMode() then
        backfirePending = backfirePending + atk   -- 核弹：攻击直接变成自己的待抬垃圾
        print(string.format("ATK %d → backfirePending=%d", atk, backfirePending))
      else
        applyBackfireAttack(atk)                   -- 反噬：先抵消，剩下的发给自己
        print(string.format("ATK %d（反噬，待受 %d）", atk, backfirePending))
      end
    elseif Bot.on then
      -- 人机对战：先抵消自己的待受攻击，剩下的打给对手（engine.js resolveAttack）
      Bot.staged = Bot.staged or {}
      local left = resolveAttack(playerAtk, playerAtkStaged, Bot.atkQueue, Bot.staged, atk)
      print(string.format("ATK %d（打给对手，剩 %d）%s", atk, left,
        ppsAtkStagedMode() and " [500ms 待生效]" or ""))
    elseif netActive and game ~= nil and game.ServerSignal ~= nil then
      -- 多人：攻击发给服务器（服务器广播给所有客户端，自己按 token 忽略）
      local sig = game.ServerSignal("BF_Atk")
      sig:AddInt(atk)
      sig:AddString(myToken)
      sig:SendSignal()
      print(string.format("ATK %d token=%s", atk, myToken))
    end
  elseif n == 0 and #playerAtk > 0 then
    -- 0 消行：吃下最老一波，下一块出块前抬起
    local g = table.remove(playerAtk, 1)
    playerGarbagePending = playerGarbagePending + g
    print(string.format("EAT %d pending=%d", g, playerGarbagePending))
  end
  refreshView()
end
lastClearText = ""

-- ============================================================ 7.6 撤销 / 重做（练习模式，engine.js:1302+）
-- 每次落块前存一份完整快照；撤销把快照恢复回来（那块以落下前的姿态回到手里），重做再放回去。
-- 只要又落了一块，重做栈就清空。
local MAX_UNDO = 300
local undoStack, redoStack = {}, {}

local function undoReset() undoStack, redoStack = {}, {} end

-- useSpawn：撤销栈记的是「这块还在生成位」的状态（engine.js:1395 snapState(true)），
-- 否则 cur 会停在它落下去的位置，撤销后看起来跟没撤销一样。
local function undoSnapshot(useSpawn)
  local b = {}
  for r = 1, TOT do
    local row, src = {}, board[r]
    for c = 1, COLS do
      local cell = src[c]
      row[c] = (cell ~= 0 and cell ~= nil) and { t = cell.t, id = cell.id } or 0
    end
    b[r] = row
  end
  local cr, cx, cy = nil, nil, nil
  if cur then
    local s = (useSpawn and curSpawn) or cur
    cr, cx, cy = s.rot, s.x, s.y
  end
  return {
    board = b,
    cur = cur and { type = cur.type, rot = cr, x = cx, y = cy, uid = cur.uid } or nil,
    spawn = curSpawn and { rot = curSpawn.rot, x = curSpawn.x, y = curSpawn.y } or nil,
    pieceUid = pieceUid,
    holdType = holdType, canHold = canHold,
    bag = { table.unpack(bag) }, queue = { table.unpack(queue) }, queueEnd = { table.unpack(queueEnd) },
    bagSeedState = bagSeedState,
    score = score, lines = lines, level = level, combo = combo, b2b = b2b,
    b2bChain = b2bChain, pieces = pieces, tspins = tspins,
    gtWaves = gtWaves, gtNextAt = gtNextAt,
    playerAtk = { table.unpack(playerAtk) },
    playerGarbagePending = playerGarbagePending,
    backfirePending = backfirePending,
  }
end

local function undoRestore(s)
  board = s.board
  cur = s.cur
  curState = cur and SHAPES[cur.type][cur.rot] or nil
  -- 生成位也要跟着恢复：撤销后这块要回到「刚出来」的姿态，再按方向键才是从生成位开始
  curSpawn = s.spawn or (cur and { rot = cur.rot, x = cur.x, y = cur.y }) or nil
  if s.pieceUid ~= nil then pieceUid = s.pieceUid end
  holdType, canHold = s.holdType, s.canHold
  bag, queue, queueEnd = { table.unpack(s.bag) }, { table.unpack(s.queue) }, { table.unpack(s.queueEnd) }
  bagSeedState = s.bagSeedState
  score, lines, level = s.score, s.lines, s.level
  combo, b2b, b2bChain = s.combo, s.b2b, s.b2bChain
  pieces, tspins = s.pieces, s.tspins
  gtWaves, gtNextAt = s.gtWaves, s.gtNextAt
  playerAtk, playerGarbagePending, backfirePending = { table.unpack(s.playerAtk) }, s.playerGarbagePending, s.backfirePending
  -- 手牌回到「落下前」：当前块恢复原姿态，重力/锁定计时清零
  clearing, spawnWait, spawnHold = nil, nil, false
  forceLock, forcedFall, hardDropLock = false, false, false
  gravityAcc, lockAcc, lockResets = 0, 0, 0
  lockFloorRow = pieceLowestRow()
  grounded = false
  over, running = false, true
  held.L = { down = false, t = 0, next = 0, blocked = false, charged = false, pending = false, tap = false }
  held.R = { down = false, t = 0, next = 0, blocked = false, charged = false, pending = false, tap = false }
  held.active, held.soft = nil, false
  preClear()
  phys.cw, phys.ccw, phys.hold = false, false, false
  if view.setOver then view.setOver(false) end
  refreshView()
end

undoPush = function()
  if not playerPracticeLike() or over then return end
  undoStack[#undoStack + 1] = undoSnapshot(true)   -- 记「这块还在生成位」
  if #undoStack > MAX_UNDO then table.remove(undoStack, 1) end
  redoStack = {}
end

local function undoAction()
  if not playerPracticeLike() or #undoStack == 0 then return false end
  redoStack[#redoStack + 1] = undoSnapshot(false)
  local s = table.remove(undoStack, #undoStack)
  undoRestore(s)
  if view.actionTip then view.actionTip("撤销") end
  print(string.format("UNDO 剩余 %d 步", #undoStack))
  return true
end

local function redoAction()
  if not playerPracticeLike() or #redoStack == 0 then return false end
  undoStack[#undoStack + 1] = undoSnapshot(false)
  local s = table.remove(redoStack, #redoStack)
  undoRestore(s)
  if view.actionTip then view.actionTip("重做") end
  print(string.format("REDO 剩余 %d 步", #redoStack))
  return true
end

lockPiece = function()
  if not cur then return end
  undoPush()   -- 练习模式：落块前存快照（其他模式是空操作）
  local viaHardDrop = hardDropLock
  hardDropLock = false
  if not viaHardDrop then lastAutoLockAt = playMs end
  local spin = detectSpin()
  for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, cur.y)) do
    local c, r = p[1], p[2]
    if r >= 0 and r < TOT and c >= 0 and c < COLS then
      board[r + 1][c + 1] = { t = cur.type, id = cur.uid }
    end
  end
  local full = {}
  for r = 0, TOT - 1 do
    local s = true
    for c = 0, COLS - 1 do
      if board[r + 1][c + 1] == 0 then s = false; break end
    end
    if s then full[#full + 1] = r end
  end
  clutchPending = (#full > 0)   -- 本次锁定消了行 → 下一次出块/换牌被堵时可以 Clutch 抬升
  clearing = (#full > 0) and full or nil
  clearAcc = 0
  if not clearing then spawnWait = 0 end
  capturePreOnLock()   -- 按键先于窗口发生：此刻仍按住的旋转/暂存键武装为预输入
  applyScore(#full, spin, full)
  pieces = pieces + 1
  print(string.format("LOCK %s x%d y%d r%d 消%d%s%s", cur.type, cur.x, cur.y, cur.rot, #full,
    spin.spin and (spin.mini and " mini" or " T-Spin") or "", viaHardDrop and " 硬降" or ""))
  cur = nil
  if not clearing then combo = -1 end
  refreshView()
end

collapseRows = function()
  local set = {}
  for _, r in ipairs(clearing) do set[r] = true end
  local keep = {}
  for r = 0, TOT - 1 do
    if not set[r] then keep[#keep + 1] = board[r + 1] end
  end
  while #keep < TOT do
    local row = {}
    for c = 1, COLS do row[c] = 0 end
    table.insert(keep, 1, row)
  end
  board = keep
end

-- ============================================================ 8. loop
local function speedMs()
  if endlessRules() then return math.huge end          -- 练习 / 反噬 / 核弹：重力 0（engine.js:2008）
  if tune.mode == "master" then return MIN_FALL_MS end   -- 大师：固定 20G（engine.js:2009）
  local lv = math.max(1, level)
  local f = 0.8 - (lv - 1) * 0.007
  local raw = math.max(0.01, math.max(0.05, f) ^ (lv - 1) * 1000)
  return math.max(MIN_FALL_MS, raw)
end
local function is20GGravity() return speedMs() <= MIN_FALL_MS + 1e-9 end
local function fallInterval()
  local softIv = math.max(math.max(0, tune.sdf), MIN_FALL_MS)
  if not held.soft then return speedMs() end
  return math.min(speedMs(), softIv)
end
-- 锁定延迟：19 级及以前完全用设置值；20 级起每级取「设置值」与「该级 M 档表值」的较小值
-- （engine.js:204-215 lockTableIndex / lockDelayMs）
local function lockDelayMs()
  if endlessRules() then return math.huge end   -- 练习 / 反噬 / 核弹：不自动锁定
  local slider = math.max(0, tune.lock or 0)
  local lv = math.max(1, level)
  if lv < 20 then return slider end
  local idx = math.min(#HIGH_LOCK_MS, lv - 19)
  local tv = HIGH_LOCK_MS[idx]
  if tv == nil then return slider end
  return math.min(slider, tv)
end
local function playerCanFall() return cur ~= nil and not clearing and fits(cur.type, cur.rot, cur.x, cur.y + 1) end

local softCatchUpFrame = false
local function softDropCatchUp()
  if not cur or clearing then return false end
  local g20 = is20GGravity()
  if not held.soft and not g20 then return false end
  if not grounded or not playerCanFall() then return false end
  if g20 then
    local n = 0
    while n < TOT and tryMove(0, 1) do
      if held.soft then score = score + 1 end
      n = n + 1
    end
    gravityAcc = 0
    softCatchUpFrame = true
    grounded = not playerCanFall()
    return true
  end
  local ok = tryMove(0, 1)
  if ok then
    if held.soft then score = score + 1 end
    gravityAcc = 0
    softCatchUpFrame = true
    grounded = false
  end
  return ok
end

local function fieldStepFall(dt, fallMs, lockMs)
  if not cur then return end
  local iv = fallMs
  if not (iv > 0) then return end
  gravityAcc = math.min(gravityAcc, iv)
  gravityAcc = gravityAcc + dt
  local maxSteps = math.max(1, math.ceil(dt / iv) + 2)
  local steps = 0
  while gravityAcc >= iv and steps < maxSteps do
    gravityAcc = gravityAcc - iv
    if not tryMove(0, 1) then gravityAcc = 0; break end
    if held.soft then score = score + 1 end
    steps = steps + 1
  end
  if gravityAcc >= iv and steps >= maxSteps then gravityAcc = 0 end
  grounded = not playerCanFall()
  if grounded then
    gravityAcc = 0
    lockAcc = lockAcc + dt
    if lockAcc >= lockMs then lockPiece() end
  end
end

local function retryTapBuffer()
  if not cur or clearing or forceLock then return end
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    -- 只补「当前生效侧」且仍按住的方向；DAS 已经试过并被挡住的交给 releaseWallBlock
    if (st.dcd or 0) > 0 then
      -- DCD 窗口内不补（和普通横移一样）
    elseif st.down and st.tap and (not st.blocked) and held.active == k then
      local x0 = cur.x
      tryMove(k == "L" and -1 or 1, 0)
      if cur and cur.x ~= x0 then st.tap = false end
    end
  end
end

local function stepHorizontalMoves()
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.down then
      -- DCD 窗口内不移动、不续 ARR（engine.js stepHorizontalMoves 同口径）
      if (st.dcd or 0) > 0 then
        -- skip
      else
      local guard = 0
      while held.active == k and not st.blocked and not forceLock and st.t >= st.next and guard < 30 do
        guard = guard + 1
        if not tryMove(k == "L" and -1 or 1, 0) then st.blocked = true; break end
        st.tap = false
        if tune.arr == 0 then st.next = st.t else st.next = st.next + math.max(tune.arr, 1) end
        softDropCatchUp()
      end
      end
    end
  end
  retryTapBuffer()
end

local function pressShift(side)
  local st = held[side]
  st.down = true
  st.t = 0
  st.next = tune.das
  st.blocked = false
  st.charged = false
  st.dcd, st.dcdT = 0, 0      -- 新按下 = 重新蓄 DAS（不吃上一块的 DCD）
  local other = (side == "L") and held.R or held.L
  other.tap = false
  st.pending = (cur == nil)   -- 场上没有方块（消行 / 出块窗口里按下）：这一格留到出块时补
  held.active = side
  if st.pending then st.tap = false; return end
  local x0 = cur.x
  tryMove(side == "L" and -1 or 1, 0)
  st.tap = (x0 ~= nil and cur ~= nil and cur.x == x0)
end
local function releaseShift(side)
  local st = held[side]
  if not st.down then return end
  st.down = false
  st.pending = false
  st.tap = false
  st.dcd, st.dcdT = 0, 0      -- 松开就取消 DCD 窗口
  if held.active == side then
    local other = (side == "L") and held.R or held.L
    held.active = other.down and (side == "L" and "R" or "L") or nil
  end
end

local function updateHeldClock(dt)
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.down then
      -- DCD 窗口内：DAS 充能冻结在接续瞬间的进度（窗口时间不算进按住时长）
      if (st.dcd or 0) > 0 then
        st.dcd = st.dcd - dt
        if st.dcd < 0 then st.dcd = 0 end
        st.t = st.dcdT or st.t
        st.charged = st.t >= st.next
      else
        st.t = st.t + dt
        if st.t >= st.next then st.charged = true end
      end
    end
  end
end

-- 预输入（engine.js:369-435 / 1096-1113 / 1578）
-- 键盘物理状态：keydown 记、keyup 清（原版 keyPhys）
phys = { cw = false, ccw = false, hold = false }
local pre = { cw = false, ccw = false, lastDir = 0, hold = false }
local function preInWindow() return clearing ~= nil or spawnWait ~= nil or spawnHold end
-- which = "rotate"（cw/ccw）或 "hold"（暂存）；两项独立设置
local function preMode(which)
  local m = (which == "hold") and tune.preHold or tune.preRotate
  if m ~= "off" and m ~= "hold" and m ~= "click" then m = "click" end
  return m
end
preClear = function() pre.cw, pre.ccw, pre.hold, pre.lastDir = false, false, false, 0 end

-- 按下：无论是否窗口内都记录物理状态；窗口内按模式武装（原版 setKeyPhys）
pressPre = function(kind)
  phys[kind] = true
  if over then return false end
  local mode = preMode((kind == "hold") and "hold" or "rotate")
  if mode == "off" then return false end
  if mode == "click" then
    if not preInWindow() and not countdownActive then return false end   -- 倒计时也算窗口
    if kind == "cw" then pre.cw = true; pre.lastDir = 1
    elseif kind == "ccw" then pre.ccw = true; pre.lastDir = -1
    else pre.hold = true end
    return true
  end
  if kind == "cw" then pre.cw = true; pre.lastDir = 1
  elseif kind == "ccw" then pre.ccw = true; pre.lastDir = -1
  else pre.hold = true end
  return preInWindow()
end

releasePre = function(kind)
  phys[kind] = false
  if preMode((kind == "hold") and "hold" or "rotate") ~= "hold" then return end
  if kind == "cw" then pre.cw = false
  elseif kind == "ccw" then pre.ccw = false
  else pre.hold = false end
end

-- 锁定瞬间补捕物理按住状态（engine.js:1578 capturePreOnLock，仅按住型需要）
capturePreOnLock = function()
  if preMode("rotate") == "hold" then
    if phys.cw then pre.cw = true; pre.lastDir = 1 end
    if phys.ccw then pre.ccw = true; pre.lastDir = -1 end
  end
  if preMode("hold") == "hold" and phys.hold then pre.hold = true end
end

-- 人机对战「规则预设」的出块门控（engine.js turnSpawnBlockedFor）：
--   lead = 任一方已放置块数比对手多 2 → 该方延迟出块，等对手追上
--   alt  = 严格轮转，玩家先放
--   pps  = 不按块数停顿（双方各自出块，只有对手的输入被 PPS 限速）
local function playerSpawnBlocked()
  if not Bot.on or tune.vsPreset == "pps" then return false end
  if tune.vsPreset == "lead" then return pieces >= Bot.pieces + 2 end
  if tune.vsPreset == "alt" then return pieces > Bot.pieces end
  return false
end

resolvePreInput = function()
  -- 被规则预设挡住：先不结算预输入，等下一拍重试（视觉上就是「等对手」）
  if playerSpawnBlocked() then
    spawnWait = 0
    return
  end
  local wantHold = pre.hold and preMode("hold") ~= "off"
  local dir = 0
  if preMode("rotate") ~= "off" then
    if pre.cw and pre.ccw then dir = pre.lastDir
    elseif pre.cw then dir = 1
    elseif pre.ccw then dir = -1 end
  end
  preClear()
  if wantHold and queue[1] ~= nil then
    local incoming = table.remove(queue, 1)
    table.remove(queueEnd, 1)
    ensureQueue()
    local prev = holdType
    holdType = incoming
    -- 预暂存 = 「下一块直接取出暂存位那块」：按**正常出块**结算（会抬 pending 垃圾），
    -- 只是出的块换成先前暂存的那块；换出来的块仍不可再暂存（canHold 在 spawn 之后设回 false）。
    -- 用户 2026-12-14：普通暂存与场上方块交换时不抬垃圾（fromHold=true），预暂存要抬。
    spawn(prev, false, dir)
    canHold = playerPracticeLike() and true or false
    return
  end
  spawn(nil, false, dir)
end


-- 这两个给测试接口用（BF.botForceSpawn / botForceLock），其余辅助函数只在下面的 do 块里活着：
-- 主 chunk 的 200 local 额度很紧，BOT 那十几个 local function 必须收进块作用域。
local botSpawn, botLock
do   -- ==== 7.8 对手场地（块作用域：辅助函数在这里面声明，出去就释放）
-- ============================================================ 7.8 对手场地（人机对战）
-- 一块独立的棋盘 + 独立 7-bag + 由 BFBOT 规划器（DeepSeek-Quad / Hydrogen-TSpin）驱动出招。
-- 规则口径与玩家侧一致：同一套 SRS 踢墙 / 消行计分 / 攻击表；0 消行吃下最老一波攻击；
-- 出块前抬起待受垃圾（同样整波同缺口列）；先被顶出的一方输。
Bot = {
  on = false, kind = nil,
  board = nil, cur = nil, curSpawn = nil,
  bag = {}, queue = {}, queueEnd = {}, seedState = 0,
  holdType = nil, canHold = true,
  score = 0, lines = 0, level = 1, combo = -1, b2b = false, b2bChain = 0, pieces = 0, tspins = 0,
  over = false,
  plan = nil, planIdx = 1, actAcc = 0,
  spawnWait = nil, clearing = nil, clearAcc = 0,
  pending = 0, atkQueue = {},
}
BOT_ACT_MS, BOT_SOFT_MS = 30, 20   -- 每步动作节拍（engine.js 对战预设：软降 20ms / 其它 30ms）
-- 规划分片（不依赖时钟）：
-- · 有 planBegin/planStep 的规划器走分层路径：每帧片数由 botTick 的 Bot.stepsPerFrame 决定。
--   Quad 2026-12-15：每片粒度 = 根 BFS ≤96 节点 / 根落点 ≤4 / HOLD 根 BFS / seedLayer /
--   一个 beam 父节点 / 一层排序 / 物化 ≤6 子节点。初始 16 片/帧、自适应上限 20
--   （luanode 单步 p50≈5.3ms，约 12 帧算完一块；真机更快）。Hydrogen 保持 8 片/帧起手。
-- · 下面两个预算只用于「没有 planBegin、退回协程」的规划器路径。
BOT_PLAN_RESUMES_PER_FRAME = 12
BOT_PLAN_BUDGET_MS = 6     -- 有可用时钟时的附加上限（没有 os.clock 时它是摆设）
BOT_STEP_BUDGET_MS = 6     -- 预留；分层路径按片数驱动，不依赖这个毫秒预算

-- 单调时钟（毫秒）；没有 os.clock 时退化成 0（语义上等于不分片）
local function nowMs()
  if os ~= nil and os.clock ~= nil then return os.clock() * 1000 end
  return 0
end

-- 协程可用性：千星的 Lua 沙箱**不一定有 coroutine 库**。
-- 没有就直接同步调用规划器（一帧算完、会有卡顿，但至少能动），
-- 不能用它的话每帧都会抛错 → 表现为「对手出了一块就再也不动」。
local HAS_CO = (type(coroutine) == "table" and type(coroutine.create) == "function"
  and type(coroutine.resume) == "function" and type(coroutine.status) == "function")

-- 没有协程时，规划只能「一帧算完」→ 按实测耗时自动降档（棋力换流畅）。
-- 有 os.clock 就自动测：单次 > SLOW_MS 降一档，< FAST_MS 升一档，来回最多走一遍。
BOT_PLAN_LEVELS = {
  { 6, 24, 32 },   -- 0 2026-12-15 原版强度（动态井 + 六块视野）
  { 4, 12, 20 },
  { 4, 10, 16 },
  { 3, 8, 12 },
  { 3, 6, 8 },
  { 2, 4, 4 },
}
BOT_SLOW_MS, BOT_FAST_MS = 16, 6   -- 一帧 16.7ms：超过一帧就降档

local function applyPlanLevel(kind, lv)
  local t = BOT_PLAN_LEVELS[lv]
  if t == nil then return end
  if kind == "quad" and BFBOT ~= nil and BFBOT.quad ~= nil and BFBOT.quad.setTuning ~= nil then
    BFBOT.quad.setTuning({ depth = t[1], beam = t[2], keep = t[3] })
  elseif kind == "hydrogen" and BFBOT ~= nil and BFBOT.hydrogen ~= nil
      and BFBOT.hydrogen.setTuning ~= nil then
    BFBOT.hydrogen.setTuning({
      depth = math.max(2, t[1]), beam = t[2], keep = t[3],
      beamByD = { t[2] + 6, t[2] + 4, t[2] + 2, t[2], math.max(2, t[2] - 2), math.max(2, t[2] - 4) },
    })
  end
  print(string.format("BOT 降档 %s -> Lv%d depth=%d beam=%d keep=%d",
    tostring(kind), lv, t[1], t[2], t[3]))
end

local function botRand()
  if Bot.seedState == 0 then return math.random() end
  local x = Bot.seedState
  x = (x ~ (x << 13)) & 0xFFFFFFFF
  x = (x ~ (x >> 17)) & 0xFFFFFFFF
  x = (x ~ (x << 5)) & 0xFFFFFFFF
  Bot.seedState = x
  return x / 4294967296
end
local function botRefill()
  if #Bot.bag == 0 then
    Bot.bag = { table.unpack(TYPES) }
    for i = #Bot.bag, 2, -1 do
      local j = math.floor(botRand() * i) + 1
      Bot.bag[i], Bot.bag[j] = Bot.bag[j], Bot.bag[i]
    end
  end
end
local function botEnsureQueue()
  while #Bot.queue < 6 do
    botRefill()
    Bot.queue[#Bot.queue + 1] = table.remove(Bot.bag)
    Bot.queueEnd[#Bot.queueEnd + 1] = (#Bot.bag == 0)
  end
end
local function botFits(type, rot, x, y) return boardFitsOn(Bot.board, type, rot, x, y) end
local function botGhostY()
  local y = Bot.cur.y
  while botFits(Bot.cur.type, Bot.cur.rot, Bot.cur.x, y + 1) do y = y + 1 end
  return y
end

local function botReset(seed)
  Bot.board = makeBoard()
  Bot.bag, Bot.queue, Bot.queueEnd = {}, {}, {}
  -- 对手的随机流由本局种子派生（engine.js:732 botBagState）
  local s = ((seed or 1) ~ 0x517CC1B7) & 0xFFFFFFFF
  if s == 0 then s = 1 end
  Bot.seedState = s
  Bot.cur, Bot.curSpawn = nil, nil
  Bot.holdType, Bot.canHold = nil, true
  Bot.lines, Bot.level = 0, 1
  Bot.combo, Bot.b2b, Bot.b2bChain = -1, false, 0
  Bot.pieces, Bot.tspins = 0, 0
  Bot.spawned = 0   -- 出块计数（只用于格子 id，不显示）
  Bot.lastSpawnMs = nil   -- 新局第一次出块不受 PPS 节流
  Bot.gravityAcc, Bot.lockAcc = 0, 0
  Bot.over = false
  Bot.atkQueue, Bot.pending, Bot.staged = {}, 0, {}   -- 攻击条 / 待抬行 / 混战待生效
  Bot.plan, Bot.planIdx, Bot.actAcc = nil, 1, 0
  Bot.planCo = nil   -- 丢弃上一步未算完的分片计划
  Bot.stepped = nil  -- 丢弃未算完的分层计划
  Bot.spawnWait, Bot.clearing, Bot.clearAcc = nil, nil, 0
  Bot.pending, Bot.atkQueue = 0, {}
  botEnsureQueue()
end

local function botCollapse()
  local set = {}
  for _, r in ipairs(Bot.clearing) do set[r] = true end
  local keep = {}
  for r = 0, TOT - 1 do
    if not set[r] then keep[#keep + 1] = Bot.board[r + 1] end
  end
  while #keep < TOT do
    local row = {}
    for c = 1, COLS do row[c] = 0 end
    table.insert(keep, 1, row)
  end
  Bot.board = keep
end

-- 对手抬垃圾：整波同缺口列；顶出返回 true
local function botRiseGarbage(lines, hole)
  local go = tune.garbageOutline
  pieceUid = pieceUid + 2
  local gLeftId, gRightId = pieceUid - 1, pieceUid
  for i = 1, lines do
    local top = Bot.board[1]
    for c = 1, COLS do
      if top[c] ~= 0 then Bot.over = true; return true end
    end
    table.remove(Bot.board, 1)
    local row = {}
    local rowL, rowR = gLeftId, gRightId
    if go == "row" then
      pieceUid = pieceUid + 2
      rowL, rowR = pieceUid - 1, pieceUid
    end
    for c = 1, COLS do
      if (c - 1) == hole then
        row[c] = 0
      elseif go == "none" then
        row[c] = { t = "G", id = -99 }
      else
        row[c] = { t = "G", id = ((c - 1) < hole) and rowL or rowR }
      end
    end
    Bot.board[#Bot.board + 1] = row
  end
  return false
end

botSpawn = function(type, fromHold)
  -- 规则预设的出块门控（只挡「从队列出新块」，hold 换牌不受限）
  if not fromHold and Bot.on then
    if tune.vsPreset == "lead" and Bot.pieces >= pieces + 2 then return end
    if tune.vsPreset == "alt" and Bot.pieces >= pieces then return end
  end
  if not fromHold and Bot.pending > 0 then
    local g = Bot.pending
    Bot.pending = 0
    if botRiseGarbage(g, math.floor(garbRand() * COLS)) then return end
  end
  botEnsureQueue()
  local t = type
  if not t then
    t = table.remove(Bot.queue, 1)
    table.remove(Bot.queueEnd, 1)
  end
  local spot = findSpawnSpotOn(Bot.board, t, 0)
  if not spot then Bot.over = true; return end
  -- ★ 落块数只统计「已经落下的块」（和玩家侧 pieces 同口径、也和面板显示一致）；
  --   出块计数单独用 Bot.spawned（只用来给格子发唯一 id，不显示）。
  Bot.spawned = (Bot.spawned or 0) + 1
  Bot.lastSpawnMs = Bot.clockMs or 0
  Bot.cur = { type = t, rot = spot.rot, x = spot.x, y = spot.y, uid = Bot.spawned }
  Bot.curSpawn = { rot = spot.rot, x = spot.x, y = spot.y }
  Bot.lastAction, Bot.lastKick = "spawn", spot.kick or 0   -- engine.js:1073
  -- 出块时重置下落 / 锁定累计（和玩家侧 spawn 一致：engine.js spawn 里 gravityAcc/lockAcc 清零）
  Bot.gravityAcc, Bot.lockAcc = 0, 0
  if not fromHold then Bot.canHold = true end
  Bot.plan, Bot.planIdx, Bot.actAcc = nil, 1, 0
  Bot.planCo = nil   -- 丢弃上一步未算完的分片计划
  Bot.stepped = nil  -- 丢弃未算完的分层计划
end

-- 对手消行计分 / 攻击（与玩家同一套表；对手不主动做 T-Spin，按普通消行算）
botLock = function()
  local c0 = Bot.cur
  -- ★ T-Spin 必须在写入方块**之前**判定（engine.js:1559 先 detectSpin 再写盘）：
  -- 否则 T 朝下时它自己的两个上角会被算成"已填"，判定就错了。
  local spin = { spin = false, mini = false }
  if c0.type == "T" and Bot.lastAction == "rotate" then
    local cs = tSpinCornersOn(Bot.board, c0.rot, c0.x, c0.y)
    if cs.filled >= 3 then
      local mini = not cs.frontBoth
      if Bot.lastKick == 4 then mini = false end
      spin = { spin = true, mini = mini }
    end
  end
  Bot.spinLast = spin
  Bot.pieces = Bot.pieces + 1      -- 落块数 = 已落下的块（面板显示的就是这个）
  for _, p in ipairs(occupied(c0.type, c0.rot, c0.x, c0.y)) do
    local c, r = p[1], p[2]
    if r >= 0 and r < TOT and c >= 0 and c < COLS then
      Bot.board[r + 1][c + 1] = { t = c0.type, id = c0.uid }
    end
  end
  local full = {}
  for r = 0, TOT - 1 do
    local s = true
    for c = 0, COLS - 1 do
      if Bot.board[r + 1][c + 1] == 0 then s = false; break end
    end
    if s then full[#full + 1] = r end
  end
  local n = #full
  if n > 0 then Bot.lines = Bot.lines + n end
  -- 全消判定（塌陷后全空）
  local perfect = false
  if n > 0 then
    local set = {}
    for _, r in ipairs(full) do set[r] = true end
    perfect = true
    for r = 0, TOT - 1 do
      if not set[r] then
        for c = 0, COLS - 1 do
          if Bot.board[r + 1][c + 1] ~= 0 then perfect = false; break end
        end
      end
      if not perfect then break end
    end
  end
  local hard = n >= 4 or perfect or (spin.spin and n > 0)
  local isB2B = n > 0 and hard and Bot.b2b
  local extra = (n > 0) and comboAttack(Bot.combo + 1) or 0
  -- ★ 对手**不计分**：原版 BOT 的统计里就没有 score（只有 pieces/lines/atk/taken/maxH/spin），
  -- 而且真要对齐就得连软降/硬降的分数一起算（+1/+2 每格），否则永远对不上 —— 干脆不显示。
  -- 这里只维护攻击/连击链需要的状态。
  if n > 0 then
    Bot.b2b = hard
    Bot.combo = Bot.combo + 1
  else
    Bot.combo = -1
  end
  if n > 0 and hard then
    Bot.b2bChain = isB2B and (Bot.b2bChain + 1) or 0
  elseif n > 0 then
    Bot.b2bChain = 0
  end
  Bot.cur = nil
  Bot.sinceLockMs = 0
  if n > 0 then
    Bot.clearing, Bot.clearAcc = full, 0
  else
    Bot.spawnWait = 0
  end
  -- 攻击：先抵消自己的待受，剩下的打给玩家。
  local atk = attackLines(n, spin, isB2B, perfect, extra)
  if n > 0 and atk > 0 then
    Bot.staged = Bot.staged or {}
    local left = resolveAttack(Bot.atkQueue, Bot.staged, playerAtk, playerAtkStaged, atk)
    print(string.format("BOT ATK %d%s → 玩家待受 %d", left,
      (spin.spin and (spin.mini and " (T-Spin Mini)" or " (T-Spin)") or "")
        .. (ppsAtkStagedMode() and " [500ms 待生效]" or ""), #playerAtk))
  elseif n == 0 and #Bot.atkQueue > 0 then
    local g = table.remove(Bot.atkQueue, 1)
    Bot.pending = Bot.pending + g
    print(string.format("BOT EAT %d pending=%d", g, Bot.pending))
  end
end

-- 给规划器准备 state（0 基，格式与 JS / Lua 规划器一致）
local function botMakeState()
  local st = { board = {}, cur = nil, next = {}, hold = Bot.holdType, canHold = Bot.canHold }
  for r = 0, TOT - 1 do
    local row, src = {}, Bot.board[r + 1]
    for c = 0, COLS - 1 do
      local cell = src[c + 1]
      row[c] = (cell ~= 0 and cell ~= nil) and cell.t or false
    end
    st.board[r] = row
  end
  if Bot.cur then
    st.cur = { type = Bot.cur.type, rot = Bot.cur.rot, x = Bot.cur.x, y = Bot.cur.y }
  end
  for i = 1, 5 do st.next[i] = Bot.queue[i] end
  st.b2b = Bot.b2b
  st.combo = Bot.combo
  return st
end

local function botDo(act)
  local c = Bot.cur
  if c == nil then return end
  if act == "left" then
    if botFits(c.type, c.rot, c.x - 1, c.y) then c.x = c.x - 1; Bot.lastAction = "move" end
  elseif act == "right" then
    if botFits(c.type, c.rot, c.x + 1, c.y) then c.x = c.x + 1; Bot.lastAction = "move" end
  elseif act == "soft" then
    if botFits(c.type, c.rot, c.x, c.y + 1) then c.y = c.y + 1; Bot.lastAction = "move" end
  elseif act == "cw" or act == "ccw" then
    local dir = (act == "cw") and 1 or -1
    local from = c.rot
    local to = (from + dir + 4) % 4
    local tbl = kickTable(c.type)[tostring(from) .. tostring(to)]
    for ki, k in ipairs(tbl or {}) do
      if botFits(c.type, to, c.x + k[1], c.y + k[2]) then
        c.x, c.y, c.rot = c.x + k[1], c.y + k[2], to
        -- T-Spin 判定要用「最后一次动作是旋转」+「第几号踢墙」（engine.js lastAction/lastKick）。
        -- 引擎 BOT 侧 lastKick 是 indexOf 的 0 基结果，所以这里 ki-1（Mini 规则比的是 ==4）。
        Bot.lastAction, Bot.lastKick = "rotate", ki - 1
        break
      end
    end
  elseif act == "hold" then
    if Bot.canHold then
      local prev = Bot.holdType
      Bot.holdType = c.type
      Bot.canHold = false
      Bot.cur = nil
      botSpawn(prev, true)
    end
  elseif act == "hard" then
    -- 和 engine.js 一致：硬降真的移动了才把 lastAction 改成 "drop"
    -- （旋转入位、位移为 0 的硬降保留 "rotate"，T-Spin 才算数）
    local gy = botGhostY()
    if gy ~= c.y then
      c.y = gy
      Bot.lastAction = "drop"
    end
    botLock()
  end
end

-- 对手每帧推进（消行等待 → 出块间隔 → 按节拍执行规划动作）
-- PPS 控速：相邻两次**出块**之间至少 1000/pps 毫秒。
-- 注意必须是「出块→出块」：如果按「落锁→出块」算，BOT 规划+执行动作的时间会叠加在
-- 等待之外，实际速度就掉到设定值的一半（实测 1.2 只有 0.85）。这里 PPS 是**上限**。
local function botPpsWaitOk()
  if tune.vsPreset ~= "pps" then return true end
  local pps = math.max(0.2, math.min(8, tonumber(tune.vsPps) or 1.2))
  local gap = (Bot.clockMs or 0) - (Bot.lastSpawnMs or -1e9)
  return gap >= (1000 / pps)
end

function botTick(dt)
  if not Bot.on or Bot.over or over then return end
  -- 两个时钟：sinceLockMs（距上次落锁）/ clockMs（全局累计，用于出块节拍）
  Bot.sinceLockMs = (Bot.sinceLockMs or 0) + dt
  Bot.clockMs = (Bot.clockMs or 0) + dt
  if Bot.clearing ~= nil then
    Bot.clearAcc = Bot.clearAcc + dt
    if Bot.clearAcc >= tune.clearWait then
      botCollapse()
      Bot.clearing = nil
      Bot.spawnWait = 0
    end
    return
  end
  if Bot.spawnWait ~= nil then
    Bot.spawnWait = Bot.spawnWait + dt
    if Bot.spawnWait >= math.max(0, tune.spawnWait) then
      if not botPpsWaitOk() then return end   -- 出块间隔没到：继续等（消行/出块等待已走完）
      Bot.spawnWait = nil
      botSpawn(nil)
    end
    return
  end
  if Bot.cur == nil then
    -- ★ PPS 控速只限制「每块之间的最小间隔」，等价于 engine.js 的「下一块不早于 …」。
    -- 之前把节流放在动作/规划之前，等于每块额外多等 1000/pps，实际速度只有设定值的一半。
    if not botPpsWaitOk() then return end
    botSpawn(nil)
    return
  end
  -- ★ 混战场地规则（PPS 控速）下对手也有重力：engine.js BotField.gravityOn = versusPpsFieldRules()
  -- 即「1 级重力 1000ms/格 + 锁定 500ms」，对手的块会自己往下掉、落地后自动锁定。
  if not endlessRules() and Bot.cur ~= nil then
    Bot.gravityAcc = (Bot.gravityAcc or 0) + dt
    local iv = speedMs()
    if Bot.gravityAcc >= iv then
      Bot.gravityAcc = 0
      if botFits(Bot.cur.type, Bot.cur.rot, Bot.cur.x, Bot.cur.y + 1) then
        Bot.cur.y = Bot.cur.y + 1
        Bot.lockAcc = 0
        Bot.lastAction = "fall"
      end
    end
    if not botFits(Bot.cur.type, Bot.cur.rot, Bot.cur.x, Bot.cur.y + 1) then
      Bot.lockAcc = (Bot.lockAcc or 0) + dt
      if Bot.lockAcc >= tune.lock then
        botLock()
        return
      end
    else
      Bot.lockAcc = 0
    end
  end
  -- ------------------------------------------------------------------ 规划（时间分片）
  -- 千星只有客户端 Lua（服务端只有节点图），规划器搬不到服务端，只能在这里跑。
  -- 为避免「一次 plan 卡住整帧」，把 plan 放进协程，每帧只给 BOT_PLAN_BUDGET_MS 毫秒预算，
  -- 算不完下一帧继续（规划期间对手那块原地等着，玩家侧完全不受影响）。
  -- 规划器里没有让出点时，第一次 resume 就会跑完 —— 退化成原来的「一帧算完」但不报错。
  if Bot.plan == nil then
    local f = BFBOT and BFBOT[Bot.kind]
    if f ~= nil and f.planBegin ~= nil then
      -- ★ 首选：规划器自带「按层可中断」接口（不依赖协程）。
      -- 每帧推进「自适应片数」：不同规划器单片成本差很多
      -- （quad 一片 = 一个父节点；hydrogen 一片 = 一个落点，片数 1400~5200）。
      -- 按「一块计划用了几帧」自动调：太多帧就加倍，太少就减半。不依赖 os.clock。
      if not Bot.stepped then
        f.planBegin(botMakeState())
        Bot.stepped = true
        Bot.stepFrames = 0        -- 一共推进了多少个分片
        Bot.planFramesUsed = 0    -- 一共占了多少帧（自适应用）
        Bot.stepsPerFrame = Bot.stepsPerFrame or 8
      end
      local done = false
      local nSteps = 0
      local budget = Bot.stepsPerFrame or 8
      -- quad 新搜索（2026-12-15）单片更小但片数更多（约 180 片/块）：
      -- 初值 16 片/帧 ≈ 12 帧算完一块；自适应爬坡上限 20 片，避免一帧塞进几十片。
      local maxBudget = (Bot.kind == "quad") and 20 or 4096
      -- 迟滞：一个计划已经占了很多帧还没算完（首块 / 刚换规划器），本帧临时多给 8 倍，
      -- 否则 hydrogen 这种「一片 = 一个落点、单块 4000 片」的第一块要算上百帧（对手像冻住）。
      if (Bot.planFramesUsed or 0) > 40 then budget = math.min(maxBudget, budget * 8) end
      while nSteps < budget do
        local more = f.planStep()
        nSteps = nSteps + 1
        Bot.stepFrames = (Bot.stepFrames or 0) + 1
        if more == false then done = true; break end
      end
      Bot.planFramesUsed = (Bot.planFramesUsed or 0) + 1
      if done then
        local frames = Bot.planFramesUsed or 1
        if frames > 20 then
          Bot.stepsPerFrame = math.min(maxBudget, budget * 4)   -- 片数极多的规划器（hydrogen）快速爬坡
        elseif frames < 6 and budget > 4 then
          Bot.stepsPerFrame = math.max(4, math.floor(budget / 2))
        end
        Bot.stepped = nil
        local plan = f.planResult()
        if type(plan) ~= "table" or #plan == 0 then plan = { "hard" } end
        Bot.plan, Bot.planIdx = plan, 1
        Bot.planN = (Bot.planN or 0) + 1
        Bot.planMaxFrames = math.max(Bot.planMaxFrames or 0, frames)
        print(string.format("PLAN %s 分层 %d 片 / %d 帧（每帧 %d 片，最慢 %d 帧）",
          tostring(Bot.kind), Bot.stepFrames or 0, frames, budget, Bot.planMaxFrames))
      else
        return
      end
    elseif not HAS_CO then
      -- 没有协程库：直接同步算（一帧算完），保证 BOT 能动
      local f = BFBOT and BFBOT[Bot.kind]
      local plan = nil
      local hasClock = (os ~= nil and os.clock ~= nil)
      local t0 = hasClock and (os.clock() * 1000) or 0
      if f ~= nil then
        local ok, res = pcall(f.plan, botMakeState())
        plan = ok and res or nil
      end
      if hasClock then
        local ms = (os.clock() * 1000) - t0
        Bot.planMsMax = math.max(Bot.planMsMax or 0, ms)
        Bot.planMsSum = (Bot.planMsSum or 0) + ms
        Bot.planN = (Bot.planN or 0) + 1
        print(string.format("PLAN %s 同步 %.1fms (max %.1f / avg %.1f)", tostring(Bot.kind),
          ms, Bot.planMsMax, Bot.planMsSum / Bot.planN))
        -- 自动降档：太慢就降一级，明显有余量就升一级（避免一上来就把棋力砍掉）
        local lv = Bot.planLevel or 0
        if ms > BOT_SLOW_MS and lv < #BOT_PLAN_LEVELS - 1 then
          Bot.planLevel = lv + 1
          applyPlanLevel(Bot.kind, Bot.planLevel)
        elseif ms < BOT_FAST_MS and lv > 0 then
          Bot.planLevel = lv - 1
          applyPlanLevel(Bot.kind, Bot.planLevel)
        end
      end
      if type(plan) ~= "table" or #plan == 0 then plan = { "hard" } end
      Bot.plan, Bot.planIdx = plan, 1
    else
    if Bot.planCo == nil then
      local f = BFBOT and BFBOT[Bot.kind]
      local st = botMakeState()
      Bot.planCo = coroutine.create(function()
        if f == nil then return { "hard" } end
        return f.plan(st)
      end)
      Bot.planCoMs = 0     -- 这块计划累计消耗（所有分片相加）
      Bot.planCoN = 0      -- 分片数
    end
    -- ★ 每帧最多推进 N 个分片 —— **不依赖 os.clock**。
    -- 之前按「时间预算」切，但沙箱里 os.clock 可能不存在/分辨率太粗（返回 0），
    -- 于是 frameMs 永远到不了阈值 → 一帧内把整个计划跑完 → 仍会卡顿。
    -- 分片计数是确定性的：每个分片只处理规划器里的 16 个节点，成本有上界。
    local frameMs, frames = 0, (Bot.planFrames or 0)
    local resumes = 0
    while Bot.planCo ~= nil and coroutine.status(Bot.planCo) ~= "dead" do
      local t0 = nowMs()
      local ok, res = coroutine.resume(Bot.planCo)
      local sliceMs = nowMs() - t0
      Bot.planCoMs = (Bot.planCoMs or 0) + sliceMs
      Bot.planCoN = (Bot.planCoN or 0) + 1
      frameMs = frameMs + sliceMs
      resumes = resumes + 1
      if not ok then
        print("PLAN 协程失败：" .. tostring(res))
        Bot.planCo, Bot.plan = nil, { "hard" }
        Bot.planIdx = 1
        break
      end
      if coroutine.status(Bot.planCo) == "dead" then
        Bot.planCo = nil
        local plan = res
        if type(plan) ~= "table" or #plan == 0 then plan = { "hard" } end
        Bot.plan, Bot.planIdx = plan, 1
        local ms = Bot.planCoMs or 0
        Bot.planMsMax = math.max(Bot.planMsMax or 0, ms)
        Bot.planMsSum = (Bot.planMsSum or 0) + ms
        Bot.planN = (Bot.planN or 0) + 1
        Bot.lastFramePlanMs = frameMs
        print(string.format("PLAN %s 共 %.1fms / %d 片 / %d 帧，本帧 %.1fms (max %.1f / avg %.1f)",
          tostring(Bot.kind), ms, Bot.planCoN or 0, frames + 1, frameMs,
          Bot.planMsMax, Bot.planMsSum / Bot.planN))
        Bot.planFrames = 0
        break
      end
      if resumes >= BOT_PLAN_RESUMES_PER_FRAME then
        Bot.planFrames = frames + 1
        Bot.lastFramePlanMs = frameMs
        return                 -- 本帧分片数用完，下一帧接着算
      end
    end
    Bot.planFrames = frames
    end
  end
  if Bot.plan == nil then return end   -- 还在算（对手原地等待）
  Bot.actAcc = Bot.actAcc + dt
  local plan = Bot.plan   -- 固定这一块的计划：hold 换牌会把它置 nil（新块要重新规划）
  while Bot.cur ~= nil and Bot.plan == plan and Bot.planIdx <= #plan do
    local act = plan[Bot.planIdx]
    local cost = (act == "soft") and BOT_SOFT_MS or BOT_ACT_MS
    if Bot.actAcc < cost then break end
    Bot.actAcc = Bot.actAcc - cost
    Bot.planIdx = Bot.planIdx + 1
    botDo(act)
  end
  -- 规划用完了还没落块：补一次硬降（规划器本来就会以 hard 结尾，这里只是兜底）
  if Bot.cur ~= nil and Bot.plan == plan and Bot.planIdx > #plan then botDo("hard") end
end

function botStart(kind, seed)
  Bot.kind = kind
  Bot.on = (kind ~= nil)
  botReset(seed)
  if kind == "quad" then
    Bot.stepsPerFrame = 16       -- 新 Quad 更小的片 + 更多片数；见上面对 maxBudget 的说明
  elseif kind == "hydrogen" then
    Bot.stepsPerFrame = 8        -- 保持 Hydrogen 原来的起手值
  end
  print(string.format("BOT start kind=%s 协程=%s", tostring(kind),
    HAS_CO and "yes" or "NO（同步模式，会卡顿但能动）"))
  -- 没有协程 = 每次出块都同步算完，真机上会卡一下（高速操作时尤其明显）。
  -- 起手先用中等档（Lv2），之后由实测耗时自动加减档：默认满强度仍保留在 Lv0
  -- （差分测试按 Lv0 的默认参数跑）。
  local f = BFBOT and BFBOT[kind]
  if f ~= nil and f.planBegin ~= nil then
    -- 有分层接口：不需要降档，每帧只推一层
    Bot.planLevel = 0
    if f.setTuning ~= nil then
      if kind == "quad" then
        f.setTuning({ depth = 6, beam = 24, keep = 32 })
      else
        -- 保持 Hydrogen 原有的起手调参，不随 Quad 本轮默认值联动
        f.setTuning({ depth = 5, beam = 18, keep = 24 })
      end
    end
  elseif not HAS_CO then
    Bot.planLevel = 2
    applyPlanLevel(kind, 2)
  else
    Bot.planLevel = 0
  end
end

function botStop()
  Bot.on, Bot.kind = false, nil
  Bot.board = makeBoard()
  Bot.cur, Bot.clearing, Bot.spawnWait = nil, nil, nil
  Bot.plan = nil
end

end   -- ==== 7.8 结束
-- ============================================================ 7.5 倒计时（engine.js:1806-1901）
countdownActive, countdownMs, countdownN, countdownLabel = false, 0, 0, nil
local COUNT_MS = 3000

startGameCountdown = function(label)
  countdownActive = true
  countdownMs = 0
  countdownN = 3
  countdownLabel = label or "准备开始"
  print("COUNTDOWN 3")
end

-- 把倒计时期间按住的横移折算成 DAS 蓄力（最多算到 DAS 满，engine.js:1885）
local function capHeldAtSpawn()
  local das = math.max(0, tune.das)
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.down then
      local charged = math.min(math.max(0, st.t), das)
      st.t = charged
      st.next = math.max(das, charged + math.max(tune.arr, 1))
      st.charged = false
      st.blocked = false
    end
  end
end

-- 倒计时结束时的预输入结算（engine.js:1870-1882）：先出第一块；预暂存则换牌后出，预旋转作用在最终块上
local function spawnFirstWithPre()
  local rotOn = preMode("rotate") ~= "off"
  local dir = 0
  if rotOn then
    if pre.cw and pre.ccw then dir = pre.lastDir
    elseif pre.cw then dir = 1
    elseif pre.ccw then dir = -1 end
  end
  local holdOn = pre.hold and preMode("hold") ~= "off"
  preClear()
  if holdOn then
    spawn(nil, false)
    if cur then doHold() end
    if cur and dir ~= 0 then tryRotate(dir) end
  else
    spawn(nil, false, dir)
  end
end

spawnFirstAfterCountdown = function()
  capHeldAtSpawn()
  if pre.cw or pre.ccw or pre.hold then spawnFirstWithPre() else spawn(nil, false) end
  if not cur and not over then spawn(nil, false) end   -- 防御：别把第一块吞了
  countdownActive = false
  print("COUNTDOWN done")
end

local function reset(spawnFirst)
  board = makeBoard()
  bag, queue, queueEnd = {}, {}, {}
  holdType, canHold = nil, true
  bagSeedState = bagSeedIn
  garbSetSeed(bagSeedIn)
  score, lines, level = 0, 0, 1
  combo, b2b, tspins = -1, false, 0
  b2bChain = 0
  b2bShown, b2bChainShown = false, 0
  pieces = 0
  playMs = 0
  gravityAcc, lockAcc, lockResets, grounded = 0, 0, 0, false
  forceLock, forcedFall = false, false
  clearing, spawnWait, spawnHold = nil, nil, false
  cur, curSpawn = nil, nil
  over, paused, running = false, false, true
  vsResult = nil
  pieceUid = 0
  lastClearText = ""
  lastClearInfo = nil        -- 新局：清掉上一局的消行信息（全消演出也随之隐藏）
  lastAutoLockAt = -1e9   -- 重开后防误硬降不应继承上一局的时刻（engine.js:1795）
  clutchPending = false
  -- 攻击 / 垃圾 / 波次：新局全部清零（engine.js:1790）
  playerAtk, playerGarbagePending, backfirePending = {}, 0, 0
  playerAtkStaged = {}   -- 混战规则的 500ms 待生效队列也要清
  garbageTrainReset()
  undoReset()
  held.L = { down = false, t = 0, next = 0, blocked = false, charged = false, pending = false, tap = false }
  held.R = { down = false, t = 0, next = 0, blocked = false, charged = false, pending = false, tap = false }
  held.active = nil
  preClear()
  phys.cw, phys.ccw, phys.hold = false, false, false
  held.soft = false
  ensureQueue()
  if spawnFirst then spawn(nil, false, 0) end
  if view.setOver then view.setOver(false) end
  refreshView()
end

local DEBUG_KEYS = false   -- 调试键：CraftspersonKey43 = 预铺两行（仅联机自测，正式保持 false）
local DBG = { frame = 0 }
DBG.lastLogSec = -1
local function update(dt)
  -- 千星 OnUpdate(dt) 是「秒」；engine.js 全部按毫秒，这里统一换成毫秒
  dt = (dt or 0) * 1000
  -- engine.js:2148：单帧最多按 100ms 结算。卡顿 / 切后台回来时不会把一大段时间
  -- 一次性灌进重力与 DAS，否则会「一下掉好几格 / 一次滑好几格」。
  if dt > 100 then dt = 100 end
  matureAtkStaged()   -- 混战规则：把到点的 500ms 待生效攻击转成真攻击
  DBG.frame = DBG.frame + 1
  local secNow = math.floor(playMs / 1000)
  if secNow ~= DBG.lastLogSec and playMs < 6000 then
    DBG.lastLogSec = secNow
    print(string.format("TICK %.1fs cur=%s g=%.0f lock=%.0f wait=%s over=%s", playMs / 1000,
      cur and (cur.type .. "@" .. cur.x .. "," .. cur.y) or "-", gravityAcc, lockAcc, tostring(spawnWait), tostring(over)))
  end
  if not running or paused or over then refreshView(); return end
  -- 对手场地：与 engine.js 一致 —— 倒计时期间整个循环在 playMs/tickBot 之前就 return 了
  -- （engine.js:2151 `if(countdownActive){ updateHud(); draw(); drawMini(); return; }`）
  if Bot.on and not countdownActive then
    -- 包一层 pcall：BOT 内部任何异常都不该让对手「悄悄冻住」——
    -- 第一次出错就把原因打进日志（真机上这是唯一能看到的线索）
    local okB, errB = pcall(botTick, dt)
    if not okB and not Bot.errShown then
      Bot.errShown = true
      print("BOT tick 异常：" .. tostring(errB))
    end
    if Bot.over and not over then
      over = true; running = false; vsResult = "win"
      print("VS WIN（对手顶出）")
      if view.setOver then view.setOver(true) end
      refreshView()
      return
    end
  end
  if countdownActive then
    -- 倒计时只推进倒计时本身：playMs 不涨（「用时」不含这 3 秒），对手也不动
    countdownMs = countdownMs + dt
    -- ★ 倒计时里也要蓄 DAS（按住方向键就在充能；原版 updateHeldClock 按时间算，倒计时自然会计入）
    updateHeldClock(dt)
    local n = 3 - math.floor(countdownMs / 1000)
    if n ~= countdownN then countdownN = n end
    if countdownMs >= COUNT_MS then
      countdownActive = false
      spawnFirstAfterCountdown()
    end
    refreshView()
    return
  end
  if forceLock then
    forceLock = false
    if cur and not clearing then lockPiece() end
    return
  end
  playMs = playMs + dt
  if clearing or spawnWait ~= nil or spawnHold then
    if clearing then clearAcc = clearAcc + dt
    elseif spawnWait ~= nil then spawnWait = spawnWait + dt end
    if clearing and clearAcc >= tune.clearWait then
      collapseRows()
      clearing = nil
      resolvePreInput()
    elseif (not clearing) and spawnWait ~= nil and spawnWait >= math.max(0, tune.spawnWait) then
      spawnWait = nil
      resolvePreInput()
    end
    refreshView()
    return
  end
  if not cur then forcedFall = false; refreshView(); return end

  if forcedFall then
    local steps = 0
    while steps < 20 and pieceLowestRow() <= lockFloorRow and fits(cur.type, cur.rot, cur.x, cur.y + 1) do
      cur.y = cur.y + 1; steps = steps + 1
    end
    gravityAcc = 0
    lockAcc = 0
    releaseWallBlock()
    if pieceLowestRow() > lockFloorRow then
      forcedFall = false
      lockFloorRow = pieceLowestRow()
      lockResets = 0
    elseif fits(cur.type, cur.rot, cur.x, cur.y + 1) then
      refreshView(); return
    else
      forcedFall = false
      lockAcc = tune.lock
      forceLock = true
    end
  end

  updateHeldClock(dt)
  softCatchUpFrame = false
  stepHorizontalMoves()
  softDropCatchUp()
  if is20GGravity() then
    local n = 0
    while n < TOT and tryMove(0, 1) do
      if held.soft then score = score + 1 end
      n = n + 1
    end
    gravityAcc = 0
    grounded = not playerCanFall()
    if grounded then
      lockAcc = lockAcc + dt
      if lockAcc >= lockDelayMs() then lockPiece() end
    end
  else
    fieldStepFall(softCatchUpFrame and 0 or dt, fallInterval(), lockDelayMs())
  end
  refreshView()
end


-- ============================================================ 7.9 垃圾行抬升预览 / 方块阻挡预警（只读）
-- 这一整节都是「看」的功能：只读当前状态 + 固定 scratch 盘面，**绝不**改 board/cur/queue，
-- 也不消耗随机数。逐函数对齐 engine.js（同名同义），差分测试见 tests/warn_diff_test.lua：
--   gpPendingLinesLeft / gpPendingLinesBot / gpPreviewModel        （垃圾行抬升预览）
--   bwDangerLevel / bwSpawnSpotFrom / bwSpawnSpotFromLifted       （① 生成位 ❌）
--   bwPredictBoard / bwPredictSpawnSpot                           （① 的「锁定+抬升」预测）
--   bwSpawnGarbageLeft / bwSpawnGarbageBot / bwFieldRisk          （③ 场地红框 / 预览线变红）
--   bwHoldTopout                                                  （② HOLD 卡红框）
BW_DANGER_ROWS = 17      -- engine.js BW_DANGER_ROWS：maxH + G ≥ 17 → 生成位画 ❌
BW_VIS_ROWS = 20.5       -- engine.js VIS_ROWS：场地可见 20.5 行（预览 y 以「行」为单位）
BW_DIAG = false          -- 作者诊断：预警状态翻转时打一行日志（上线关掉）

-- 固定 scratch 盘面（0/1，bd[r][c]，r=1..TOT）：避免每帧新建 40×10 张表。
-- 三个用途互不嵌套（复制 → 预测 / 抬升），可以安全复用。
function bwNewScratch()
  local b = {}
  for r = 1, TOT do
    local row = {}
    for c = 1, COLS do row[c] = 0 end
    b[r] = row
  end
  return b
end
-- 三块可复用的 0/1 假设盘面（用途互不嵌套：场地风险 / 生成位预测 / 出块窗口）
BW_SCR = { bwNewScratch(), bwNewScratch(), bwNewScratch() }

-- board → 0/1 假设盘面（engine.js bwCopyBoard）：只关心「有没有方块」
function bwCopyOn(dst, src)
  for r = 1, TOT do
    local row, s = dst[r], src and src[r]
    for c = 1, COLS do
      local v = s and s[c]
      row[c] = (v ~= nil and v ~= 0) and 1 or 0
    end
  end
  return dst
end

-- 最高列高度（行，engine.js stackHeight）；任意盘面都可用（真实盘面 / 0/1 scratch）
function stackHeightOn(bd)
  if bd == nil then return 0 end
  for r = 1, TOT do
    local row = bd[r]
    if row ~= nil then
      for c = 1, COLS do
        local v = row[c]
        if v ~= nil and v ~= 0 then return TOT - (r - 1) end
      end
    end
  end
  return 0
end

-- 满行列号（1 基）
function bwFullRows(bd)
  local full = {}
  for r = 1, TOT do
    local row = bd[r]
    local ok = (row ~= nil)
    if ok then
      for c = 1, COLS do
        local v = row[c]
        if v == nil or v == 0 then ok = false; break end
      end
    end
    if ok then full[#full + 1] = r end
  end
  return full
end

-- 消掉满行并塌陷（engine.js collapseRows / bwPredictBoard 内的同一语义）
function bwCollapse(bd, full)
  local set = {}
  for i = 1, #full do set[full[i]] = true end
  local nxt, n = {}, 0
  for i = 1, #full do                       -- 顶部补空行
    n = n + 1
    local row = {}
    for c = 1, COLS do row[c] = 0 end
    nxt[n] = row
  end
  for r = 1, TOT do
    if not set[r] then n = n + 1; nxt[n] = bd[r] end
  end
  for r = 1, TOT do bd[r] = nxt[r] end
  return #full
end

-- 抬 g 行把「有方块的行」顶出（engine.js bwLiftTopout）
function bwLiftTopoutOn(bd, g)
  local gg = math.max(0, math.min(TOT, math.floor(tonumber(g) or 0)))
  for r = 1, gg do
    local row = bd and bd[r]
    if row ~= nil then
      for c = 1, COLS do
        local v = row[c]
        if v ~= nil and v ~= 0 then return true end
      end
    end
  end
  return false
end

-- 标准生成位（engine.js bwSpawnSpotFrom）：rot=0 / x0 / y=BUF，被占则逐格向上 SPAWN_UP；
-- 仍放不下 → topout（标记位置封顶在 BUF-SPAWN_UP，和原版一致：Clutch 不移动 ❌）
function bwSpawnSpotOn(bd, t)
  local x0 = (t == "O") and 4 or 3
  if SHAPES[t] == nil then return { x0 = x0, y = BUF, topout = false } end   -- 原版：没有形状 → 不拦
  for up = 0, SPAWN_UP do
    local y = BUF - up
    if boardFitsOn(bd, t, 0, x0, y) then return { x0 = x0, y = y, topout = false } end
  end
  return { x0 = x0, y = math.max(0, BUF - SPAWN_UP), topout = true }
end

-- 抬 g 行后的标准生成位（engine.js bwSpawnSpotFromLifted）：
--   新盘面第 r 行 = 旧盘面第 r+g 行；最底部 g 行是新垃圾（按实心处理）
function bwSpawnSpotLiftedOn(bd, t, g)
  local x0 = (t == "O") and 4 or 3
  local gg = math.max(0, math.floor(tonumber(g) or 0))
  local st = SHAPES[t] and SHAPES[t][0]
  if st == nil then return { x0 = x0, y = math.max(0, BUF - SPAWN_UP), topout = true } end
  local cells = st.cells
  for up = 0, SPAWN_UP do
    local y = BUF - up
    local ok = true
    for i = 1, #cells do
      local p = cells[i]
      local c, r = x0 + p[2], y + p[1]
      if c < 0 or c >= COLS or r < 0 then ok = false; break end
      local src = r + gg
      if src >= TOT then ok = false; break end
      local v = bd[src + 1] and bd[src + 1][c + 1]
      if v ~= nil and v ~= 0 then ok = false; break end
    end
    if ok then return { x0 = x0, y = y, topout = false } end
  end
  return { x0 = x0, y = math.max(0, BUF - SPAWN_UP), topout = true }
end

-- ③ 场地顶出模拟（engine.js bwFieldRisk）：硬降 → 原地锁定 → 消行塌陷 →
--   仅 0 消行时抬 G 行 → 下一块标准生成检查。返回 true = 会顶出。
function fieldRiskOn(bd0, piece, nextType, g)
  if bd0 == nil or piece == nil or nextType == nil then return false end         -- 原版返回 null
  if SHAPES[piece.type] == nil or SHAPES[nextType] == nil then return false end
  local f = bwCopyOn(BW_SCR[1], bd0)
  local y = piece.y
  while boardFitsOn(f, piece.type, piece.rot, piece.x, y + 1) do y = y + 1 end     -- 找最低可落行
  for _, p in ipairs(occupied(piece.type, piece.rot, piece.x, y)) do             -- 原地锁定
    local c, r = p[1], p[2]
    if r >= 0 and r < TOT and c >= 0 and c < COLS then f[r + 1][c + 1] = 1 end
  end
  if #bwFullRows(f) > 0 then return false end       -- 消行 → 不吃垃圾、Clutch 保证出块
  local gg = math.max(0, math.floor(tonumber(g) or 0))
  if gg > 0 and bwLiftTopoutOn(f, gg) then return true end
  local spot
  if gg > 0 then spot = bwSpawnSpotLiftedOn(f, nextType, gg)
  else spot = bwSpawnSpotOn(f, nextType) end
  return spot.topout and true or false
end

-- ① 预测「下一块真正会生成的位置」+ 每格坐标（engine.js bwPredictSpawnSpot）
--   当前块存在：模拟硬降 → 锁定 → 消行塌陷；
--     消行 ≥1 → 不抬垃圾（Clutch 保证出块），在塌陷后的盘面上算标准生成位；
--     0 消行 → 加上「下一块出场前真正会吃到的 G 行」（含抬升顶出判定）。
--   当前块为 nil（出块窗口）：当前盘面 +（有待受 G 先抬升）再算生成位。
function bwPredictSpawnOn(bd, piece, nextType, g)
  if bd == nil or nextType == nil or SHAPES[nextType] == nil then return nil end
  local G = math.max(0, math.floor(tonumber(g) or 0))
  local spawnWindow = (piece == nil) or (SHAPES[piece.type] == nil)
  local spot, cleared, liftedG, liftTopout = nil, 0, 0, false
  if not spawnWindow then
    local f = bwCopyOn(BW_SCR[3], bd)
    local y = piece.y
    while boardFitsOn(f, piece.type, piece.rot, piece.x, y + 1) do y = y + 1 end
    for _, p in ipairs(occupied(piece.type, piece.rot, piece.x, y)) do
      local c, r = p[1], p[2]
      if r >= 0 and r < TOT and c >= 0 and c < COLS then f[r + 1][c + 1] = 1 end
    end
    local full = bwFullRows(f)
    cleared = #full
    if cleared > 0 then
      bwCollapse(f, full)
      spot = bwSpawnSpotOn(f, nextType)
    else
      liftedG = G
      if G > 0 and bwLiftTopoutOn(f, G) then
        liftTopout = true
        spot = { x0 = (nextType == "O") and 4 or 3, y = math.max(0, BUF - SPAWN_UP), topout = true }
      elseif G > 0 then
        spot = bwSpawnSpotLiftedOn(f, nextType, G)
      else
        spot = bwSpawnSpotOn(f, nextType)
      end
    end
  else
    if G > 0 and bwLiftTopoutOn(bd, G) then
      liftTopout, liftedG = true, G
      spot = { x0 = (nextType == "O") and 4 or 3, y = 0, topout = true }
    elseif G > 0 then
      liftedG = G
      spot = bwSpawnSpotLiftedOn(bd, nextType, G)
    else
      spot = bwSpawnSpotOn(bd, nextType)
    end
  end
  local cells = SHAPES[nextType][0].cells
  local out = {}
  for i = 1, #cells do out[i] = { c = spot.x0 + cells[i][2], r = spot.y + cells[i][1] } end
  return {
    x0 = spot.x0, y = spot.y, topout = spot.topout and true or false,
    cells = out, cleared = cleared, liftedG = liftedG, liftTopout = liftTopout,
    spawnWindow = spawnWindow, G = G,
  }
end

-- ② HOLD 顶出（engine.js bwHoldTopout）：换牌不锁定、不吃垃圾、不抬升
--   → 直接在当前盘面查「换出来的块」能否标准生成；Clutch 时一定能生成，不预警。
function bwHoldTopoutOn(bd, holdPiece, q, canHoldNow, clutchNext)
  if bd == nil or not canHoldNow or clutchNext then return false end
  local t = holdPiece or (q and q[1])
  if t == nil or SHAPES[t] == nil then return false end
  return bwSpawnSpotOn(bd, t).topout and true or false
end

-- 垃圾行抬升预览的 G（engine.js gpPendingLinesLeft）：
--   spawn() 里先结算 backfirePending 再结算 playerGarbagePending，两者都在下一块出场前生效，
--   比攻击条最下方的 playerAtk[0] 更早。
function gpPendingLines()
  if not (versusMode() or soloBackfireMode() or soloNukeMode()) then return 0 end
  local pend = math.max(0, math.floor(backfirePending or 0))
             + math.max(0, math.floor(playerGarbagePending or 0))
  if pend > 0 then return pend end
  if #playerAtk > 0 then return math.max(0, math.floor(playerAtk[1] or 0)) end
  return 0
end

-- BOT 侧同口径（engine.js gpPendingLinesBot）
function gpPendingLinesBot()
  if not versusMode() or not Bot.on then return 0 end
  local p = math.max(0, math.floor(Bot.pending or 0))
  if p > 0 then return p end
  if Bot.atkQueue ~= nil and #Bot.atkQueue > 0 then
    return math.max(0, math.floor(Bot.atkQueue[1] or 0))
  end
  return 0
end

-- 预览模型（engine.js gpPreviewModel）：只读盘面 + 这一波行数，
-- 返回每列抬升后的顶部 y（单位「行」：0 = 场地可见顶，负数 = 高于场地顶）
function gpPreviewModelOn(bd, lines)
  local G = math.max(0, math.floor(tonumber(lines) or 0))
  if bd == nil or G <= 0 then return nil end
  local heights, ys, maxH, clamped = {}, {}, 0, false
  for c = 0, COLS - 1 do
    local top = TOT                                  -- 该列最高已锁方块行（0 基）
    for r = 0, TOT - 1 do
      local row = bd[r + 1]
      local v = row and row[c + 1]
      if v ~= nil and v ~= 0 then top = r; break end
    end
    local h = TOT - top                              -- 列高（格）
    heights[c] = h
    if h > maxH then maxH = h end
    local y = BW_VIS_ROWS - h - G                    -- 抬升后顶部（行，可为负）
    ys[c] = y
    if y < 0 then clamped = true end
  end
  return { G = G, heights = heights, ys = ys, maxH = maxH, clamped = clamped }
end

-- ① 的判定阈值（engine.js bwDangerLevel）：maxH + G ≥ 17 → 生成位画 ❌
function bwDangerOn(bd, g)
  local G = math.max(0, math.floor(tonumber(g) or 0))
  local maxH = stackHeightOn(bd)
  return (maxH + G) >= BW_DANGER_ROWS, maxH, G
end

-- engine.js bwSpawnGarbageLeft：0 消行锁定后「下一块出场前真正会抬起」的行数
function playerSpawnGarbage()
  if not (versusMode() or soloBackfireMode() or soloNukeMode()) then return 0 end
  local g = math.max(0, math.floor(backfirePending or 0))
          + math.max(0, math.floor(playerGarbagePending or 0))
  if #playerAtk > 0 then g = g + math.max(0, math.floor(playerAtk[1] or 0)) end
  return g
end

-- 玩家侧三个对外入口（预览线变红 / 场地红框 / HOLD 红框 / 生成位 ❌）
function fieldRiskTopout()
  local r = fieldRiskOn(board, cur, queue[1], playerSpawnGarbage())
  if BW_DIAG and BF_RISK_LAST ~= r then
    BF_RISK_LAST = r
    print(string.format("BW risk=%s h=%d G=%d next=%s", tostring(r),
      stackHeightOn(board), playerSpawnGarbage(), tostring(queue[1])))
  end
  return r
end
function holdTopout() return bwHoldTopoutOn(board, holdType, queue, canHold, clutchPending) end
function playerDanger() return bwDangerOn(board, gpPendingLines()) end
function playerSpawnPred() return bwPredictSpawnOn(board, cur, queue[1], playerSpawnGarbage()) end

-- BOT 侧（engine.js bwSpawnGarbageBot / bwPredictSpawnSpot("bot") / bwUpdateSide("bot")）
function botSpawnGarbage()
  if not versusMode() or not Bot.on then return 0 end
  local g = math.max(0, math.floor(Bot.pending or 0))
  if Bot.atkQueue ~= nil and #Bot.atkQueue > 0 then
    g = g + math.max(0, math.floor(Bot.atkQueue[1] or 0))
  end
  return g
end
function botPendingLines() return gpPendingLinesBot() end
function botFieldRisk() return fieldRiskOn(Bot.board, Bot.cur, Bot.queue[1], botSpawnGarbage()) end
function botDanger() return bwDangerOn(Bot.board, gpPendingLinesBot()) end
function botSpawnPred() return bwPredictSpawnOn(Bot.board, Bot.cur, Bot.queue[1], botSpawnGarbage()) end

-- 7.9 的测试钩子（BF）：规则层的 BF 表在装配切分点之后、不会进真机脚本，
-- 所以这里定义一次，game.lua 和 _real_view.lua 各挂一次，避免两处漂移。
function bfWarnHooks(t)
  t.setBackfire = function(v) backfirePending = math.max(0, math.floor(v or 0)) end
  t.setPendingRaw = function(v) playerGarbagePending = math.max(0, math.floor(v or 0)) end
  t.setAtkRaw = function(list)
    playerAtk = {}
    for i = 1, #(list or {}) do playerAtk[i] = math.max(0, math.floor(list[i] or 0)) end
  end
  t.setHold = function(v) holdType = v; canHold = true end
  t.setHoldRaw = function(v) holdType = v end
  t.setCanHold = function(v) canHold = v and true or false end
  t.setClutch = function(v) clutchPending = v and true or false end
  t.setCurRaw = function(ty, rot, x, y)
    cur = { type = ty, rot = rot, x = x, y = y, uid = 0 }
    curState = SHAPES[ty] and SHAPES[ty][rot] or nil
  end
  t.clearCur = function() cur = nil end
  t.setMode = function(m) tune.mode = m end
  t.setQueue = function(list)
    queue = {}
    for i = 1, #(list or {}) do queue[i] = list[i] end
    local keep = queueEnd or {}
    for i = 1, #queue do keep[i] = true end
    for i = #queue + 1, #keep do keep[i] = nil end
  end
  -- rows = 40 个字符串（每行 10 个字符，# = 有方块；1 = 矩阵第 0 行）
  t.loadBoard = function(rows)
    board = makeBoard()
    for r = 1, TOT do
      local line = rows and rows[r] or ".........."
      for c = 1, COLS do
        if line:sub(c, c) == "#" then board[r][c] = { t = "I", id = 999 } end
      end
    end
  end
  -- 只读模型（预览 / 危险阈值 / 生成位预测）
  t.gpLines = function() return gpPendingLines() end
  t.gpModel = function() return gpPreviewModelOn(board, gpPendingLines()) end
  t.gpModelOn = function(bd, g) return gpPreviewModelOn(bd, g) end
  t.danger = function() return bwDangerOn(board, gpPendingLines()) end
  t.pred = function() return bwPredictSpawnOn(board, cur, queue[1], playerSpawnGarbage()) end
  t.predOn = function(bd, p, nt, g) return bwPredictSpawnOn(bd, p, nt, g) end
  t.riskOn = function(bd, p, nt, g) return fieldRiskOn(bd, p, nt, g) end
  t.holdOn = function(bd, h, q, ch, cl) return bwHoldTopoutOn(bd, h, q, ch, cl) end
  t.fieldRisk = function() return fieldRiskTopout() end
  t.holdRisk = function() return holdTopout() end
  t.playerG = function() return playerSpawnGarbage() end
  -- BOT 侧
  t.botRisk = function() return botFieldRisk() end
  t.botPending = function() return botPendingLines() end
  t.botLines = function() return gpPendingLinesBot() end
  t.botDanger = function() return bwDangerOn(Bot.board, gpPendingLinesBot()) end
  t.botPred = function() return bwPredictSpawnOn(Bot.board, Bot.cur, Bot.queue[1], botSpawnGarbage()) end
  t.botG = function() return botSpawnGarbage() end
  -- 局面装载（差分测试用）：st = { board=, cur=, queue=, hold=, canHold=, pending=, atk= }
  t.botLoad = function(st)
    if st == nil then
      Bot.on = false; Bot.board = nil; Bot.cur = nil
      return
    end
    Bot.on = true
    Bot.board = makeBoard()
    for r = 1, TOT do
      local line = st.board and st.board[r] or ".........."
      for c = 1, COLS do
        if line:sub(c, c) == "#" then Bot.board[r][c] = { t = "I", id = 999 } end
      end
    end
    if st.cur then
      Bot.cur = { type = st.cur.type, rot = st.cur.rot, x = st.cur.x, y = st.cur.y, uid = 1 }
    else
      Bot.cur = nil
    end
    Bot.queue = {}
    for i = 1, #(st.queue or {}) do Bot.queue[i] = st.queue[i] end
    Bot.holdType = st.hold
    Bot.canHold = st.canHold ~= false
    Bot.pending = math.max(0, math.floor(st.pending or 0))
    Bot.atkQueue = {}
    for i = 1, #(st.atk or {}) do Bot.atkQueue[i] = math.max(0, math.floor(st.atk[i] or 0)) end
    Bot.over = false
    Bot.clearing = nil
  end
end


-- ============================================================================
-- DeepSeek-Quad · Lua 5.3 移植版
-- 逐行翻译自 src/shared/deepseek-quad.js（2026-12-15 动态井列 + 六块视野版）。
--
-- 对外契约：
--   BFBOT.quad.plan(state) -> { "left", "right", "soft", "cw", "ccw", "hold", "hard" }
--     一次性算完（同步）；末尾一定是 "hard"；与 JS 的 aiASimplePlan(state) 等价
--     （含异常/不可执行时退回 {"hard"}）。
--
--   可中断的时间分片（千星沙箱没有 coroutine 库，靠它而不是协程；2026-12-15 细化）：
--     BFBOT.quad.planBegin(state)  初始化 + 开始当前块的根 BFS（不再一次算完根层）
--     BFBOT.quad.planStep()        逐片推进：根 BFS（≤96 节点）→ 根落点（≤4）→ HOLD 根 BFS
--                                  → HOLD 落点 → seedLayer → beam 父节点（1 个/片）
--                                  → 层排序（1 片）→ 层物化（≤6 个/片）；true = 还没算完
--     BFBOT.quad.planResult()      取动作表（与 plan(state) 的返回值逐位一致）
--     BFBOT.quad.layerCount()      调试用（旧的层数上界，不再等于实际片数）
--   典型用法：每帧调 planStep() 若干次，返回 false 时收 planResult()。
--   planBegin 会把所有模块级缓冲重置干净，所以中途放弃（换局面/重开）后直接再调
--   planBegin 即可。三个函数内部各有一层 pcall，异常时 planResult() 返回 {"hard"}，
--   与 plan() 的兜底一致 —— 调用方不必自己再包 pcall。
--   BFBOT.quad.setTuning{ depth=, beam=, keep= } / getTuning() 可降档换速度（默认=原 JS 值）。
--
-- state 格式（0 基，和原 JS 读法一致）：
--   board = { [0..39] = { [0..9] = truthy } }, cur = { type, rot, x, y },
--   next = { "I", "J", ... }, hold = "T" or nil, canHold = bool,
--   另外原 JS 还读 state.garbageWaves / state.b2b / state.combo（本模块同样支持）。
--
-- 翻译约定（为了和 JS 逐位一致）：
--   · 位运算用 Lua 5.3 的 & | ~ << >>；JS 的 `^` 是异或，这里一律写 `~`。
--     JS 的 `>>>`（无符号右移）写成 ushr()，因为 Lua 的 >> 对负数会算术右移。
--   · JS 里「数字当布尔用」的地方（0 = 假）全部显式 `~= 0` / 用 truthy()，
--     因为 Lua 里 0 是真。state.board / state.b2b 等外部输入走 truthy()，
--     语义与 JS 的 ToBoolean 一致（0、""、NaN、false、nil 都算假）。
--   · JS 的 `x|0` 取整写成 i32()（截断到 32 位有符号，nil/NaN→0）。
--   · JS 的 undefined 判断 → nil；null 在 Lua 里不存在，按 nil 处理。
--   · 2026-12-15 性能优化用 table.sort 做「一次排序选前 K」（同分按下标升序），
--     与原 JS 重复线性扫描「取最大、首次出现优先」的选择顺序逐位一致。
--   · 所有下标（0 基的那些）保持和 JS 一样的 0 基，只有 Lua 自己的 list
--     （重建出来的动作数组、cells、kick 表项）用 1 基。
--
-- 结构说明：全部实现塞进一个 IIFE，是为了让这块代码在拼进大主 chunk 时
-- 只占 1 个 local（Lua 单个函数有 200 个 local 的硬上限，平铺会吃掉配额）；
-- 对外只暴露 BFBOT.quad 这一张表（plan / planBegin / planStep / planResult /
-- layerCount / setTuning / getTuning），不新增任何全局。
--
-- 2026-12-15 性能（luanode，同一组 4 个状态；详见交接）：
--   · 新版默认 6/24/32（动态井）在优化前→后：整块 p50 1088→913ms、单片 p50 8.0→5.3ms
--     （SWAR 洞深 + 排序选择 + 分片；_bench_quad 的单状态另测为约 1036ms）。
--   · planBegin p50 94.5→0.8ms、最大 142→30ms（首次初始化）；普通片 p99≈16ms。
--   · 200/200 差分逐动作一致（分片/热路径优化不改变任何决策）。
-- ============================================================================
BFBOT = BFBOT or {}
do
  local quadPlan = (function()
    -- ============================================================== 协作式让出（时间分片）
    -- 千星只有客户端 Lua，规划器跑在主更新循环里：一次 plan 会整帧阻塞。
    -- 做法是把 plan 丢进协程，在搜索的「节点边界」每 BOT_TICK_GATE 个节点让出一次，
    -- 调用方按每帧几毫秒的预算决定 resume 几次，算不完下一帧接着算。
    --
    -- 关键约束：非协程调用（直接 plan(state)）时 coroutine.isyieldable() 为 false，
    -- BOT_YIELD 立刻返回，所以行为与同步版本逐位一致 —— 差分测试 200/200 是这条的守卫。
    -- 让出点只放在「一个节点/一条路线/一层」的循环体开头或层结束处，
    -- 绝不在一次推导的中间（simPlace → resolveLock → evalBoard 之间）让出。
    local BOT_TICK_GATE = 16          -- 每 16 个搜索节点让出一次
    local BOT_TICK_N = 0

    local function BOT_YIELD()
      local co = coroutine
      if co == nil or co.isyieldable == nil or co.yield == nil then return end
      -- 兜底：个别宿主环境把 isyieldable 换成会报错的实现
      local ok, can = pcall(co.isyieldable)
      if ok and can then co.yield() end
    end

    local function BOT_TICK()
      BOT_TICK_N = BOT_TICK_N + 1
      if BOT_TICK_N < BOT_TICK_GATE then return end
      BOT_TICK_N = 0
      BOT_YIELD()
    end

    -- ============================================================== 常量
    local TOTR  = (type(TOT) == "number") and TOT or 40
    local COLSN = (type(COLS) == "number") and COLS or 10
    local BUFR  = (type(BUF) == "number") and BUF or 20
    local SPU   = (type(SPAWN_UP) == "number") and SPAWN_UP or 2
    local FULLM = (1 << COLSN) - 1

    local PNAME = { "I", "J", "L", "O", "S", "T", "Z" }
    local PIDX  = { I = 0, J = 1, L = 2, O = 3, S = 4, T = 5, Z = 6 }
    local I_T, O_T = 0, 3

    -- 硬降落点枚举用的旋转集合：O 只有姿态 0；I/S/Z 两种有效姿态
    local ROTN = {
      [0] = { 0, 1 }, [1] = { 0, 1, 2, 3 }, [2] = { 0, 1, 2, 3 }, [3] = { 0 },
      [4] = { 0, 1 }, [5] = { 0, 1, 2, 3 }, [6] = { 0, 1 },
    }

    -- 搜索参数
    -- 默认值 = 原 JS 的值（差分测试按这个跑）。沙箱没有协程时，调用方可以先用
    -- BFBOT.quad.setTuning{ depth=..., beam=..., keep=... } 降档换取不卡顿；
    -- 只要不改，行为与原来逐位一致。
    local DEPTH, BEAM, ROOT_KEEP = 6, 24, 32
    local function setTuning(t)
      if type(t) ~= "table" then return end
      if t.depth then DEPTH = math.max(1, math.floor(t.depth)) end
      if t.beam then BEAM = math.max(1, math.floor(t.beam)) end
      if t.keep then ROOT_KEEP = math.max(1, math.floor(t.keep)) end
      print(string.format("QUAD tuning depth=%d beam=%d keep=%d", DEPTH, BEAM, ROOT_KEEP))
    end
    local function getTuning() return DEPTH, BEAM, ROOT_KEEP end

    -- 评估权重（1 行攻击 = 100）。原 JS 是一串 W_xxx 变量，这里收进一张表：
    -- 只为把 IIFE 里的 local 数压到 Lua 单函数 200 个的上限以内，取值一字不改。
    local W = {
      ATK           = 100,   -- 每 1 行攻击
      B2B           = 115,   -- 保持 B2B 状态
      COMBO         = 34,    -- 连击（封顶 5 级）
      HOLD_I        = 80,    -- HOLD 里有 I（低堆时）
      HOLD_I_HI     = 12,    -- 高堆时 HOLD 里 I 的价值（赶紧用掉）
      READY         = 26,    -- 井列底部连续「只缺本列一格」的行
      READY4        = 16,    -- 四行全就绪且堆不高时的附加
      WELL_BON      = { 12, -10, 4, 16, 10, 12, 18, 6, -10, 14 },
                              -- 动态井列先验（0..9 列）
      PIT_PEN       = 16,    -- 非井列的深坑（>=3）罚分
      HOLE          = 34,    -- 每个洞格
      HDEPTH        = 9,     -- 每个洞上方实心格数（封顶 8）
      HDEPTH2       = 3,     -- 上述值的平方项
      HOLEROW       = 13,    -- 含有洞的行数
      ROWTRANS      = 3.5,   -- 同一行内相邻格占用跳变
      COLTRANS      = 5,     -- 相邻行同一列的占用跳变（不含堆顶轮廓）
      BUMP          = 6,     -- 相邻列高差（井列两侧豁免）
      BUMP2         = 1.5,   -- 高差平方项（封顶 5）
      AVGH          = 2.5,   -- 平均高度
      HIGH_D        = 20,    -- maxH > 13 的部分：线性
      HIGH_D2       = 6,     -- 同上：平方
      HIGH16        = 30,    -- maxH >= 16 的平方项
      HIGH19        = 260,   -- maxH >= 19 的线性项
      HIGH19_2      = 70,    -- maxH >= 19 的平方项
      IWASTE1       = 55,    -- I 打 1 消浪费
      IWASTE2       = 45,    -- I 打 2 消浪费
      IWASTE3       = 35,    -- I 打 3 消浪费
      CANCEL        = 5,     -- （原 JS 定义但从未使用；保留对齐）
      CANCEL_H      = 1,     -- 每行取消奖励再乘「超出 7 的高度」
      CANCEL_THREAT = 20,    -- 待受垃圾 >=7 行（重压）时每行取消的附加奖励
      THREAT_HEAVY  = 7,     -- 重压阈值（待受行数）
      DIG           = 200,   -- 根层：清掉一行「含垃圾的行」额外奖励
      EAT_WITH_G    = 250,   -- 根层：场上已有未清垃圾时再吃一波的额外惩罚
      EAT_AVG       = 0.8,   -- 吃垃圾风险：每行 × 平均高度
      EAT_HL        = 12,    -- 吃垃圾风险：有效高度阈值
      EAT_H         = 12,    -- 吃垃圾风险：超过阈值每行罚分
    }

    local INF = 1e18

    -- ============================================================== JS 语义辅助
    -- JS 的 ToBoolean：nil / false / 0 / "" / NaN 为假，其余为真。
    -- （Lua 里 0 和 "" 都是真，所以外部输入必须过这一层。）
    local function truthy(v)
      if v == nil or v == false then return false end
      local tv = type(v)
      if tv == "number" then
        if v ~= v then return false end          -- NaN
        return v ~= 0
      end
      if tv == "string" then return v ~= "" end
      return true
    end

    -- JS 的 `v | 0`：截断成 32 位有符号整数。nil / 非数字 / NaN -> 0。
    local function i32(v)
      if type(v) ~= "number" then return 0 end
      if v ~= v then return 0 end
      if v >= 0 then v = math.floor(v) else v = math.ceil(v) end
      if v > 4611686018427387904 or v < -4611686018427387904 then return 0 end
      v = v & 0xFFFFFFFF
      if v >= 0x80000000 then return v - 0x100000000 end
      return v
    end

    -- JS 的 `v >>> n`：先按无符号 32 位解释，再右移。
    local function ushr(v, n)
      return (v & 0xFFFFFFFF) >> n
    end

    -- ============================================================== 方块几何
    -- BASE_MATRIX / 旋转 / 踢墙表：与 src/shared/engine.js 完全一致
    -- （照抄 qxqy/blockfall/game.lua 里已经对齐过的那份）。
    -- 这里整个塞进一个嵌套函数，只为省 local 配额（Lua 单函数 200 个 local 的硬上限）。
    local SHAPES, kickTable = (function()
      local BASE_MATRIX = {
        I = { { 0, 0, 0, 0 }, { 1, 1, 1, 1 }, { 0, 0, 0, 0 }, { 0, 0, 0, 0 } },
        J = { { 1, 0, 0 }, { 1, 1, 1 }, { 0, 0, 0 } },
        L = { { 0, 0, 1 }, { 1, 1, 1 }, { 0, 0, 0 } },
        O = { { 1, 1 }, { 1, 1 } },
        S = { { 0, 1, 1 }, { 1, 1, 0 }, { 0, 0, 0 } },
        T = { { 0, 1, 0 }, { 1, 1, 1 }, { 0, 0, 0 } },
        Z = { { 1, 1, 0 }, { 0, 1, 1 }, { 0, 0, 0 } },
      }

      -- engine.js rotateMatrix：out[r][c] = m[n-1-c][r]（0 基）
      local function rotateMatrix(m)
        local n = #m
        local out = {}
        for r = 1, n do
          out[r] = {}
          for c = 1, n do out[r][c] = m[n - c + 1][r] end
        end
        return out
      end

      -- SHAPES[type][rot] = { cells = { {r,c}, ... } (0 基), size = n }
      local SHAPES = {}
      for _, tn in ipairs(PNAME) do
        local states, m = {}, BASE_MATRIX[tn]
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
        SHAPES[tn] = states
      end

      -- 踢墙偏移：x 向右为正，y 向下为正（engine.js 原值）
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
      local KICK_I = {
        ["01"] = { { 0, 0 }, { -2, 0 }, { 1, 0 }, { -2, 1 }, { 1, -2 } },
        ["10"] = { { 0, 0 }, { 2, 0 }, { -1, 0 }, { 2, -1 }, { -1, 2 } },
        ["12"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { -1, -2 }, { 2, 1 } },
        ["21"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { 1, 2 }, { -2, -1 } },
        ["23"] = { { 0, 0 }, { 2, 0 }, { -1, 0 }, { 2, -1 }, { -1, 2 } },
        ["32"] = { { 0, 0 }, { -2, 0 }, { 1, 0 }, { -2, 1 }, { 1, -2 } },
        ["30"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { 1, 2 }, { -2, -1 } },
        ["03"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { -1, -2 }, { 2, 1 } },
      }
      -- engine.js 的 tune.srsPlus 默认 true，所以 I 实际走 KICK_I_PLUS；
      -- game.lua 的 tune.srsPlus 也是 true。两支都留着，取默认那一支。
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
      -- 180° 踢墙：原 quad.js 只做 cw/ccw，从不做 180°，所以这里不被调用；
      -- 保留只为「表和 engine.js 一字不差」这个要求（值和 engine.js:51-56 相同）。
      local KICK_180 = {
        ["02"] = { { 0, 0 }, { 0, -1 }, { 1, -1 }, { -1, -1 }, { 1, 0 }, { -1, 0 } },
        ["20"] = { { 0, 0 }, { 0, 1 }, { -1, 1 }, { 1, 1 }, { -1, 0 }, { 1, 0 } },
        ["13"] = { { 0, 0 }, { 1, 0 }, { 1, -2 }, { 1, -1 }, { 0, -2 }, { 0, -1 } },
        ["31"] = { { 0, 0 }, { -1, 0 }, { -1, -2 }, { -1, -1 }, { 0, -2 }, { 0, -1 } },
      }
      -- engine.js kickTable(type)：I 用 SRS+（srsPlus 默认 true），其余 JLSTZ
      local function kickTable(name)
        if name == "I" then return KICK_I_PLUS end
        return KICK_JLSTZ
      end

      return SHAPES, kickTable
    end)()

    -- ============================================================== 预计算表
    local POP, LOWB, BIT, GAPM = {}, {}, {}, {}
    -- SWAR 列计数增量：每列占 6 bit（10 列共 60 bit，最大行数 40 < 64），
    -- 一次加法就把一行里所有置位列的「上方实心格数」同时 +1。
    local INC = {}
    local GD, KICKT = {}, {}          -- GD[t][rot] / KICKT[t][from*4+to]
    local TABLES_OK = false

    local function initTables()
      if TABLES_OK then return end
      POP[0] = 0
      LOWB[0] = -1
      for i = 1, 1023 do
        POP[i] = POP[i >> 1] + (i & 1)
        LOWB[i] = ((i & 1) ~= 0) and 0 or (LOWB[i >> 1] + 1)
      end
      for i = 0, 1023 do
        local mm, v = i, 0
        while mm ~= 0 do
          local lb = mm & (-mm)
          v = v + (1 << (LOWB[lb] * 6))
          mm = mm ~ lb
        end
        INC[i] = v
      end
      for c = 0, COLSN - 1 do
        BIT[c] = 1 << c
        GAPM[c] = FULLM ~ (1 << c)      -- JS: FULLM ^ (1 << c)
      end
      for t = 0, 6 do
        local name = PNAME[t + 1]
        local rots = {}
        for rot = 0, 3 do
          local cells = SHAPES[name][rot].cells
          local minC, maxC, minR, maxR = 99, -99, 99, -99
          local drs, dcs = {}, {}
          for k = 1, #cells do
            local rr, cc = cells[k][1], cells[k][2]
            drs[#drs + 1] = rr
            dcs[#dcs + 1] = cc
            if cc < minC then minC = cc end
            if cc > maxC then maxC = cc end
            if rr < minR then minR = rr end
            if rr > maxR then maxR = rr end
          end
          -- 按行合并掩码（相对 minC 列），放置时左移到实际列
          local uDr, uMask = {}, {}
          for k = 1, #drs do
            local dr, rel = drs[k], dcs[k] - minC
            local found = -1
            for q = 1, #uDr do
              if uDr[q] == dr then found = q; break end
            end
            if found < 0 then
              uDr[#uDr + 1] = dr
              uMask[#uMask + 1] = 1 << rel
            else
              uMask[found] = uMask[found] | (1 << rel)
            end
          end
          rots[rot] = {
            minC = minC, maxC = maxC, minR = minR, maxR = maxR,
            width = maxC - minC + 1,
            drs = uDr, masks = uMask, cnt = #uDr,
          }
        end
        GD[t] = rots
        -- 踢墙表：字符串键 "从"+"到"
        local kt = kickTable(name)
        local arr = {}
        for from = 0, 3 do
          for d = 0, 1 do
            local to = (from + ((d ~= 0) and 3 or 1)) & 3
            arr[from * 4 + to] = kt[tostring(from) .. tostring(to)] or { { 0, 0 } }
          end
        end
        KICKT[t] = arr
      end
      TABLES_OK = true
    end

    -- ============================================================== 模块级缓冲
    local DROPC, EVALC, EVALH = {}, {}, {}
    local SIMB, ROOTB, TESTB = {}, {}, {}

    -- 根 BFS 队列
    local BFS_MAX = 2200
    local BFS_ROT, BFS_X, BFS_Y = {}, {}, {}
    local BFS_PAR, BFS_ACT = {}, {}
    local BFS_VIS = {}
    local BFS_STAMP, BFS_N, BFS_HEAD = 0, 0, 0
    local ACTNAME = { [0] = "left", [1] = "right", [2] = "soft", [3] = "cw", [4] = "ccw" }

    -- 根 BFS 落点去重
    local PL_VIS = {}
    local PL_STAMP = 0
    local PO_ROT, PO_X, PO_Y, PO_ST = {}, {}, {}, {}
    local PO_N = 0

    -- 棋盘池：每次规划重置，避免每次 new 造成 GC
    local BPOOL, BPOOL_N = {}, 0
    local function boardGet()
      if BPOOL_N < #BPOOL then
        BPOOL_N = BPOOL_N + 1
        return BPOOL[BPOOL_N]
      end
      local b = {}
      BPOOL[#BPOOL + 1] = b
      BPOOL_N = BPOOL_N + 1
      return b
    end

    -- 根候选
    local RSIZE = 192
    local R_SCORE, R_PLAN, R_PACK, R_B2B, R_COMBO = {}, {}, {}, {}, {}
    local R_IDX, R_HOLD, R_ACC, R_BOARD, R_RISE = {}, {}, {}, {}, {}
    local RN = 0

    -- 深层子节点描述（先收集、再排序、最后物化棋盘）
    local CMAX = 4096
    local CD_PAR, CD_ROT, CD_X, CD_Y = {}, {}, {}, {}
    local CD_ACC, CD_PACK, CD_B2B, CD_COMBO = {}, {}, {}, {}
    local CD_IDX, CD_HOLD, CD_SCORE, CD_USED = {}, {}, {}, {}
    local CD_T, CD_RISE = {}, {}
    local CDN = 0

    -- 层节点（原 JS 的 `var LMAX = 64` 只用于 new Array(LMAX)，从不读取，故省略）
    local L_BOARD, L_PACK, L_B2B, L_COMBO = {}, {}, {}, {}
    local L_IDX, L_HOLD, L_ACC, L_ROOT, L_SCORE, L_RISE = {}, {}, {}, {}, {}, {}
    local N_BOARD, N_PACK, N_B2B, N_COMBO = {}, {}, {}, {}
    local N_IDX, N_HOLD, N_ACC, N_ROOT, N_SCORE, N_RISE = {}, {}, {}, {}, {}, {}

    -- 当前规划上下文
    local PCS, NPCS = {}, 0
    local C_RISE = 0
    local BEST_SCORE, BEST_PLAN = -INF, nil
    local FALLBACK_SCORE, FALLBACK_PLAN = -INF, nil
    local SIM_LINES, SIM_ATK, SIM_B2B, SIM_COMBO, SIM_PACK, SIM_ATK_PEN = 0, 0, 0, 0, 0, 0
    local SIM_CANCELED = 0
    local SIM_GLINES = 0
    local GARB_ROWS, GARB_COUNT = {}, 0
    local DROP_MAXH = 0

    -- 搜索上下文（必须在使用它的 simPlace / resolveLock 之前声明，
    -- 否则 Lua 会把这些名字解析成全局变量）
    local C_PACK, C_B2B, C_COMBO, C_ACC = 0, false, -1, 0
    local C_ROOT = -1        -- 深层：根候选下标；根层：-1
    local C_PARENT = -1      -- 深层：父节点下标
    local C_LEAF = false     -- 这一层是否是最后一层
    local CUR_BOARD = nil

    -- ============================================================== 基础位运算工具
    local function masksFromBoard(board, g)
      for r = 0, TOTR - 1 do
        local row = board[r]
        local m = 0
        if row then
          for c = 0, COLSN - 1 do
            if truthy(row[c]) then m = m | BIT[c] end
          end
        end
        g[r] = m
      end
    end

    local function copyBoard(dst, src)
      for r = 0, TOTR - 1 do dst[r] = src[r] end
    end

    -- 垃圾格在页面/模拟器里是字符串 "G"，也兼容 {t="G"}
    local function garbageFromBoard(board, out)
      local any, cnt = 0, 0
      for r = 0, TOTR - 1 do
        local row = board[r]
        local m = 0
        if row then
          for c = 0, COLSN - 1 do
            local cell = row[c]
            if truthy(cell) then
              local isG = false
              if cell == "G" then
                isG = true
              elseif type(cell) == "table" and cell.t == "G" then
                isG = true
              end
              if isG then m = m | BIT[c]; cnt = cnt + 1 end
            end
          end
        end
        out[r] = m
        if m ~= 0 then any = 1 end
      end
      GARB_COUNT = cnt
      return any
    end

    -- 每列最高已填行 -> DROPC；返回 maxH
    local function computeDropTop(g)
      local rem = FULLM
      local maxH = 0
      for c = 0, COLSN - 1 do DROPC[c] = TOTR end
      for r = 0, TOTR - 1 do
        local m = g[r]
        if m ~= 0 then
          local mm = m & rem
          while mm ~= 0 do
            local lb = mm & (-mm)
            local c = LOWB[lb]
            DROPC[c] = r
            mm = mm ~ lb
          end
          rem = rem & (~m)
          if rem == 0 then break end
        end
      end
      for c = 0, COLSN - 1 do
        local h = (DROPC[c] >= TOTR) and 0 or (TOTR - DROPC[c])
        if h > maxH then maxH = h end
      end
      DROP_MAXH = maxH
      return maxH
    end

    -- 从上方自由下落的落点（假设棋盘「每列从底向上连续」时精确；
    -- 有悬空/空洞时调用方再补一次 fits 检查）
    local function dropLanding(t, rot, left)
      local gd = GD[t][rot]
      local drs, masks, cnt = gd.drs, gd.masks, gd.cnt
      local y = TOTR
      for k = 1, cnt do
        local mm = masks[k]
        local mt = TOTR
        while mm ~= 0 do
          local lb = mm & (-mm)
          local c = left + LOWB[lb]
          local tv = DROPC[c]
          if tv < mt then mt = tv end
          mm = mm ~ lb
        end
        local yy = mt - 1 - drs[k]
        if yy < y then y = yy end
      end
      return y
    end

    local function fitsPose(g, t, rot, x, y)
      local gd = GD[t][rot]
      local left = x + gd.minC
      if left < 0 or left + gd.width > COLSN then return false end
      local drs, masks, cnt = gd.drs, gd.masks, gd.cnt
      for k = 1, cnt do
        local rr = y + drs[k]
        if rr >= TOTR then return false end
        if rr >= 0 and (g[rr] & (masks[k] << left)) ~= 0 then return false end
      end
      return true
    end

    local function fitsSpawn(g, t, x, y)
      local gd = GD[t][0]
      local left = x + gd.minC
      if left < 0 or left + gd.width > COLSN then return false end
      local drs, masks, cnt = gd.drs, gd.masks, gd.cnt
      for k = 1, cnt do
        local rr = y + drs[k]
        if rr < 0 or rr >= TOTR then return false end
        if (g[rr] & (masks[k] << left)) ~= 0 then return false end
      end
      return true
    end

    local function spawnY(g, t)
      local x0 = (t == O_T) and 4 or 3
      for up = 0, SPU do
        if fitsSpawn(g, t, x0, BUFR - up) then return BUFR - up end
      end
      return -1
    end

    -- 从当前姿态硬降到落点（用于 BFS 的每个可达状态）
    local function ghostY(g, t, rot, x, y)
      local gd = GD[t][rot]
      local left = x + gd.minC
      if left < 0 or left + gd.width > COLSN then return -999 end
      local y0 = dropLanding(t, rot, left)
      if y0 < -gd.minR then return -999 end
      local yy = (y > y0) and y or y0
      while fitsPose(g, t, rot, x, yy + 1) do yy = yy + 1 end
      if yy + gd.minR < 0 then return -999 end
      if yy + gd.maxR >= TOTR then return -999 end
      return yy
    end

    -- ============================================================== 模拟落子 + 消行
    local function simPlace(g, t, rot, x, y)
      local gd = GD[t][rot]
      local left = x + gd.minC
      local drs, masks, cnt = gd.drs, gd.masks, gd.cnt
      for r = 0, TOTR - 1 do SIMB[r] = g[r] end
      for k = 1, cnt do
        local rr = y + drs[k]
        if rr >= 0 and rr < TOTR then
          SIMB[rr] = SIMB[rr] | (masks[k] << left)
        end
      end
      local lines = 0
      SIM_GLINES = 0
      for k = 1, cnt do
        local r2 = y + drs[k]
        if r2 >= 0 and r2 < TOTR and SIMB[r2] == FULLM then
          lines = lines + 1
          if (GARB_ROWS[r2] or 0) ~= 0 then SIM_GLINES = SIM_GLINES + 1 end
        end
      end
      if lines > 0 then
        local w = TOTR - 1
        for r = TOTR - 1, 0, -1 do
          local v = SIMB[r]
          if v ~= FULLM then
            SIMB[w] = v
            w = w - 1
          end
        end
        while w >= 0 do
          SIMB[w] = 0
          w = w - 1
        end
      end
      SIM_LINES = lines
      return lines
    end

    local ATK_BASE = { [0] = 0, [1] = 0, [2] = 1, [3] = 2, [4] = 4 }

    local function comboAtkOf(c)
      if c <= 1 then return 0 end
      if c <= 3 then return 1 end
      if c <= 11 then return 2 end
      return 3
    end

    local function isPerfect(g)
      for r = 0, TOTR - 1 do
        if g[r] ~= 0 then return false end
      end
      return true
    end

    local function packRows(pack)
      local s, p = 0, pack
      while p > 0 do
        s = s + (p & 15)
        p = ushr(p, 4)
      end
      return s
    end

    local function maxHeightOf(g)
      for r = 0, TOTR - 1 do
        if g[r] ~= 0 then return TOTR - r end
      end
      return 0
    end

    -- 计算这一手的攻击并推进 b2b/combo/待受垃圾队列。
    -- 调用前：C_PACK / C_B2B / C_COMBO 已设好；SIMB 是落完的棋盘，SIM_LINES 是消行数。
    local function resolveLock(pieceT)
      local n, b2bPrev, comboPrev = SIM_LINES, C_B2B, C_COMBO
      -- 视野里已经吃过垃圾（抬升还没实物压入棋盘）→ 不允许判全消
      local perfect = false
      if n > 0 then perfect = (C_RISE == 0) and isPerfect(SIMB) end
      local hard = (n >= 4) or perfect
      local isB2B = (n > 0) and hard and b2bPrev
      local extra = (n > 0) and comboAtkOf(comboPrev + 1) or 0
      local atk = 0
      if n > 0 then
        atk = ATK_BASE[n] or 0
        if isB2B then atk = atk + 1 end
        if perfect then atk = atk + 5 end
        atk = atk + extra
      end
      local pack = C_PACK
      local canceled = 0
      local left = atk
      while left > 0 and pack > 0 do
        local w0 = pack & 15
        if left >= w0 then
          left = left - w0
          canceled = canceled + w0
          pack = ushr(pack, 4)
        else
          pack = (pack & (~15)) | (w0 - left)     -- JS: (pack & ~15) | (w0 - left)
          canceled = canceled + left
          left = 0
        end
      end
      SIM_ATK = atk
      SIM_PACK = pack
      SIM_CANCELED = canceled
      -- 注意：这里不能用 `(n > 0) and hard or b2bPrev` —— hard 是 false 时
      -- Lua 的 and/or 会落到 or 分支，而 JS 的三元是 `n > 0 ? hard : b2bPrev`。
      if n > 0 then
        SIM_B2B = hard
        SIM_COMBO = comboPrev + 1
      else
        SIM_B2B = b2bPrev
        SIM_COMBO = -1
      end
      -- I 浪费惩罚：低压力、干净局面里把 I 拿去消 1~3 行
      if pieceT == I_T and n > 0 and n < 4 then
        local threat = packRows(pack)
        if threat <= 0 and comboPrev <= 1 and maxHeightOf(SIMB) <= 9 then
          if n == 1 then
            SIM_ATK_PEN = W.IWASTE1
          elseif n == 2 then
            SIM_ATK_PEN = W.IWASTE2
          else
            SIM_ATK_PEN = W.IWASTE3
          end
        else
          SIM_ATK_PEN = 0
        end
      else
        SIM_ATK_PEN = 0
      end
      return atk
    end

    -- ============================================================== 局面评估
    local EV_HOLES, EV_MAXH, EV_WELL, EV_READY = 0, 0, -1, 0

    local function evalBoard(g, b2b, combo, holdT, rise)
      -- 热路径（每片调用数百次）：数组/权重先拷到 register 局部变量，避免每行重复
      -- GETUPVAL/GETTABLE。算法与顺序不变，只是减少解释器指令。
      local T, C, FM = TOTR, COLSN, FULLM
      local pop, lowb, bits, gapm, inc = POP, LOWB, BIT, GAPM, INC
      local evalc, evalh = EVALC, EVALH
      local w = W
      local wHole, wHDep, wHDep2, wHRow = w.HOLE, w.HDEPTH, w.HDEPTH2, w.HOLEROW
      local wRowT, wColT, wBump, wBump2, wPitP, wAvg = w.ROWTRANS, w.COLTRANS, w.BUMP, w.BUMP2, w.PIT_PEN, w.AVGH
      local wRdy, wRdy4 = w.READY, w.READY4
      local wB2B, wCombo, wHoldI, wHoldIHi = w.B2B, w.COMBO, w.HOLD_I, w.HOLD_I_HI
      local wHighD, wHighD2, wHigh16, wHigh19, wHigh19_2 = w.HIGH_D, w.HIGH_D2, w.HIGH16, w.HIGH19, w.HIGH19_2

      -- 1) 每列最高已填行
      local rem = FM
      for i = 0, C - 1 do evalc[i] = T end
      for i = 0, T - 1 do
        local m = g[i]
        if m ~= 0 then
          local mm = m & rem
          while mm ~= 0 do
            local lb = mm & (-mm)
            evalc[lowb[lb]] = i
            mm = mm ~ lb
          end
          rem = rem & (~m)
          if rem == 0 then break end
        end
      end
      local maxH, avgH = 0, 0
      for i = 0, C - 1 do
        local h = (evalc[i] >= T) and 0 or (T - evalc[i])
        evalh[i] = h
        avgH = avgH + h
        if h > maxH then maxH = h end
      end
      avgH = avgH / C
      local effMaxH = maxH + rise
      local avgEffH = avgH + rise

      -- 2) 洞 / 洞深 / 含洞行：用 SWAR 打包的每列实心格计数（6 bit/列）替代逐列再扫一遍。
      --    洞深仍是“该洞上方实心格数封顶 8”，与 JS 逐格判定等价。
      local seen, holes, hDepth, hDepth2, holeRows = 0, 0, 0, 0, 0
      local solids = 0
      for i = 0, T - 1 do
        local m = g[i]
        local hd = seen & (~m) & FM
        if hd ~= 0 then
          holes = holes + pop[hd]
          holeRows = holeRows + 1
          local x = hd
          while x ~= 0 do
            local lb = x & (-x)
            local dep = (solids >> (lowb[lb] * 6)) & 63
            if dep > 8 then dep = 8 end
            hDepth = hDepth + dep
            hDepth2 = hDepth2 + dep * dep
            x = x ~ lb
          end
        end
        seen = seen | m
        solids = solids + inc[m]
      end

      -- 3) 行/列跳变（合并为一次从堆顶向下的遍历，顺序与旧版相同）
      local rowTrans, colTrans = 0, 0
      local startRow = T - maxH
      local prev = (maxH > 0) and g[startRow] or 0
      for i = startRow, T - 1 do
        local m = g[i]
        rowTrans = rowTrans + pop[((m ~ (m << 1)) & FM)] + ((m >> (C - 1)) & 1)
        if i > startRow then colTrans = colTrans + pop[m ~ prev] end
        prev = m
      end
      if maxH > 0 then colTrans = colTrans + pop[g[T - 1]] end

      -- 4) 动态井列（与 JS 2026-12-15 版同口径）
      local minH = 99
      for i = 0, C - 1 do
        if evalh[i] < minH then minH = evalh[i] end
      end
      local bestWellScore, bestWell, bestWellRdy = -99999, 0, 0
      local wellBon = w.WELL_BON
      for i = 0, C - 1 do
        if evalh[i] <= minH + 2 then
          local rdy = 0
          local gm = gapm[i]
          local wr = T - 1 - evalh[i]
          while wr >= 0 and g[wr] == gm and rdy < 4 do
            rdy = rdy + 1
            wr = wr - 1
          end
          local wsc = wellBon[i + 1] + rdy * wRdy * ((evalh[i] > 0) and 0.35 or 1)
            - (evalh[i] - minH) * 14
          if wsc > bestWellScore then
            bestWellScore = wsc
            bestWell = i
            bestWellRdy = rdy
          end
        end
      end

      -- 台阶（井列两侧豁免）
      local bump1, bump2 = 0, 0
      for i = 0, C - 2 do
        if i ~= bestWell and i + 1 ~= bestWell then
          local dh = evalh[i] - evalh[i + 1]
          if dh < 0 then dh = -dh end
          bump1 = bump1 + dh
          local d5 = (dh > 5) and 5 or dh
          bump2 = bump2 + d5 * d5
        end
      end

      -- 5) 非井列的深坑罚分
      local pitPen = 0
      for i = 0, C - 1 do
        if i ~= bestWell then
          local lp2 = (i > 0) and evalh[i - 1] or evalh[i + 1]
          local rp2 = (i < C - 1) and evalh[i + 1] or evalh[i - 1]
          local adj2 = (lp2 < rp2) and lp2 or rp2
          local pit2 = adj2 - evalh[i]
          if pit2 >= 3 then pitPen = pitPen + (pit2 - 2) end
        end
      end

      -- 6) 汇总
      local s = 0
      s = s + bestWellScore
      if bestWellRdy >= 4 and effMaxH < 12 then s = s + wRdy4 end
      s = s - (wHole * holes + wHDep * hDepth + wHDep2 * hDepth2 + wHRow * holeRows)
      s = s - (wRowT * rowTrans + wColT * colTrans)
      s = s - (wBump * bump1 + wBump2 * bump2 + wPitP * pitPen)
      s = s - wAvg * avgEffH
      if effMaxH > 13 then
        local d1 = effMaxH - 13
        s = s - (wHighD * d1 + wHighD2 * d1 * d1)
      end
      if effMaxH >= 16 then
        local d2v = effMaxH - 16
        s = s - wHigh16 * d2v * d2v
      end
      if effMaxH >= 19 then
        local d3 = effMaxH - 19
        s = s - (wHigh19 * d3 + wHigh19_2 * d3 * d3)
      end
      if b2b then s = s + wB2B end
      if combo > 1 then s = s + wCombo * ((combo > 5) and 5 or combo) end
      if holdT == I_T then s = s + ((effMaxH < 14) and wHoldI or wHoldIHi) end
      EV_HOLES, EV_MAXH, EV_WELL, EV_READY = holes, maxH, bestWell, bestWellRdy
      return s
    end

    -- 生成位检查（考虑抬升 lift 行：抬升后新行 r 对应原行 r+lift）
    local function canSpawnLift(g, t, lift, clutch)
      local x0 = (t == O_T) and 4 or 3
      local gd = GD[t][0]
      local left = x0 + gd.minC
      if left < 0 or left + gd.width > COLSN then return false end
      local drs, masks, cnt = gd.drs, gd.masks, gd.cnt
      for pass = 0, 1 do
        if not (pass == 1 and not clutch) then
          local y0 = (pass == 0) and (BUFR - SPU) or 0
          local y1 = (pass == 0) and BUFR or (BUFR - SPU - 1)
          for y = y0, y1 do
            local ok = true
            for q = 1, cnt do
              local rr = y + drs[q] + lift
              if rr >= TOTR then
                ok = false
                break                      -- 落到新垃圾行里 = 放不下
              end
              if rr >= 0 and (g[rr] & (masks[q] << left)) ~= 0 then
                ok = false
                break
              end
            end
            if ok then return true end
          end
        end
      end
      return false
    end

    -- ============================================================== 根层 BFS
    local function bfsKey(rot, x, y)
      return ((rot * 13 + (x + 2)) * TOTR + y)
    end

    local function placeKey(rot, left, y)
      return ((rot * COLSN + left) * TOTR + y)
    end

    local function bfsPush(rot, x, y, par, act)
      local key = bfsKey(rot, x, y)
      if BFS_VIS[key] == BFS_STAMP then return end
      if BFS_N >= BFS_MAX then return end
      BFS_VIS[key] = BFS_STAMP
      BFS_ROT[BFS_N] = rot
      BFS_X[BFS_N] = x
      BFS_Y[BFS_N] = y
      BFS_PAR[BFS_N] = par
      BFS_ACT[BFS_N] = act
      BFS_N = BFS_N + 1
    end

    -- 从 (rot0,x0,y0) 出发 BFS 找全部可达落点（去重）。2026-12-15：拆成 Begin +
    -- 分片的 Step，每步最多处理 limit 个队列节点；BFS 顺序/PO_* 结果与旧 rootBfs 相同。
    local function rootBfsBegin(g, t, rot0, x0, y0)
      BFS_STAMP = BFS_STAMP + 1
      BFS_N = 0
      BFS_HEAD = 0
      PL_STAMP = PL_STAMP + 1
      PO_N = 0
      bfsPush(rot0, x0, y0, -1, -1)
    end

    local function rootBfsStep(g, t, limit)
      local head = BFS_HEAD
      local n = 0
      while head < BFS_N and n < limit do
        BOT_TICK()                                  -- 让出点 1：根层 BFS 每弹出一个队列节点
        local rot, x, y = BFS_ROT[head], BFS_X[head], BFS_Y[head]
        local gy = ghostY(g, t, rot, x, y)
        if gy ~= -999 then
          local gd = GD[t][rot]
          local left = x + gd.minC
          local pk = placeKey(rot, left, gy)
          if PL_VIS[pk] ~= PL_STAMP then
            PL_VIS[pk] = PL_STAMP
            if PO_N < 256 then
              PO_ROT[PO_N] = rot
              PO_X[PO_N] = x
              PO_Y[PO_N] = gy
              PO_ST[PO_N] = head
              PO_N = PO_N + 1
            end
          end
        end
        if fitsPose(g, t, rot, x - 1, y) then bfsPush(rot, x - 1, y, head, 0) end
        if fitsPose(g, t, rot, x + 1, y) then bfsPush(rot, x + 1, y, head, 1) end
        if fitsPose(g, t, rot, x, y + 1) then bfsPush(rot, x, y + 1, head, 2) end
        if t ~= O_T then
          local to = (rot + 1) & 3
          local tab = KICKT[t][rot * 4 + to]
          for i = 1, #tab do
            local kx, ky = x + tab[i][1], y + tab[i][2]
            if fitsPose(g, t, to, kx, ky) then
              bfsPush(to, kx, ky, head, 3)
              break
            end
          end
          local to2 = (rot + 3) & 3
          local tab2 = KICKT[t][rot * 4 + to2]
          for j = 1, #tab2 do
            local kx2, ky2 = x + tab2[j][1], y + tab2[j][2]
            if fitsPose(g, t, to2, kx2, ky2) then
              bfsPush(to2, kx2, ky2, head, 4)
              break
            end
          end
        end
        head = head + 1
        n = n + 1
      end
      BFS_HEAD = head
      return head >= BFS_N
    end

    -- 把 BFS 状态链还原成动作数组（不含 hard）
    local PATHBUF = {}
    local function rebuildPath(stateIdx)
      local n, idx = 0, stateIdx
      while idx >= 0 and BFS_PAR[idx] >= 0 and n < 60 do
        PATHBUF[n] = BFS_ACT[idx]
        n = n + 1
        idx = BFS_PAR[idx]
      end
      local out = {}
      for i = n - 1, 0, -1 do
        out[#out + 1] = ACTNAME[PATHBUF[i]]
      end
      return out
    end

    -- ============================================================== 搜索核心
    local function updateBest(score, plan)
      if score > BEST_SCORE then
        BEST_SCORE = score
        BEST_PLAN = plan
      end
    end

    -- 处理一次落子（根层与深层共用）。
    -- 返回 0=死/非法（丢弃）、1=已作为叶节点/失败处理、2=已收集为待展开子节点。
    local function processPlacement(t, rot, x, y, nIdx, nHold, planIn)
      BOT_TICK()                                    -- 让出点 2：每个落子节点（此刻未改任何状态）
      simPlace((C_PARENT >= 0) and L_BOARD[C_PARENT] or CUR_BOARD, t, rot, x, y)
      resolveLock(t)
      local atk2 = SIM_ATK - SIM_ATK_PEN
      local acc2 = C_ACC + atk2
      local b2b2, combo2, pack2 = SIM_B2B, SIM_COMBO, SIM_PACK
      local rise2 = C_RISE
      local planOut = (C_ROOT == -1) and planIn or R_PLAN[C_ROOT]
      if not planOut then planOut = planIn end
      local bonus = 0

      if SIM_LINES == 0 and C_PACK ~= 0 then
        -- 0 消行 → 吃下最老一波：本拍视野里按「下一块出块前抬升 rise 行」建模。
        -- 垃圾行不实物压入（缺口列随机且下一拍才可见；实物压入会高估免费井），
        -- 只把高度偏移、生成位、顶出风险算进去。
        local R = C_PACK & 15
        if R <= 0 then R = 1 end
        rise2 = C_RISE + R
        pack2 = ushr(C_PACK, 4)
        if rise2 >= TOTR then return 0 end                 -- 抬到矩阵顶 = 死
        for rr = 0, rise2 - 1 do
          if (SIMB[rr] or 0) ~= 0 then return 0 end        -- 顶部被挤掉的行有块 = 顶出
        end
        local eMax = DROP_MAXH + C_RISE
        -- 原 JS 这里还有一个 `var eAvg = ...`，之后从未被使用（死代码），故省略。
        local hz = (eMax > W.EAT_HL) and (eMax - W.EAT_HL) or 0
        bonus = bonus - R * (eMax * W.EAT_AVG * 0.5 + hz * W.EAT_H)
        -- 场上已经有没清的垃圾时，再吃一波极易叠成「垃圾千层饼」→ 重罚
        if C_ROOT == -1 and GARB_COUNT > 0 then bonus = bonus - W.EAT_WITH_G end
      end
      -- 下一块生成检查（本手消行才允许 Clutch；吃垃圾的抬升量也要算进去）
      local nt = (nIdx < NPCS) and PCS[nIdx] or -1
      if nt >= 0 and not canSpawnLift(SIMB, nt, rise2, SIM_LINES > 0) then return 0 end

      -- 根层：清掉含垃圾的行 → 挖掘奖励
      if C_ROOT == -1 and SIM_GLINES > 0 then bonus = bonus + SIM_GLINES * W.DIG end
      -- 消行取消掉待受垃圾 → 防御奖励（堆越高、波越大越值）
      if SIM_LINES > 0 and SIM_CANCELED > 0 then
        local threat = packRows(C_PACK)
        local hAbove = (DROP_MAXH > 7) and (DROP_MAXH - 7) or 1
        bonus = bonus + SIM_CANCELED * (hAbove * W.CANCEL_H * 5 +
          ((threat >= W.THREAT_HEAVY) and W.CANCEL_THREAT or 0))
      end
      local sc = acc2 * W.ATK + evalBoard(SIMB, b2b2, combo2, nHold, rise2) + bonus
      if C_LEAF then
        updateBest(sc, planOut)
        return 1
      end
      if C_ROOT == -1 then
        -- 根候选：立刻物化棋盘（根候选数少）
        if RN >= RSIZE then return 1 end
        local bd = boardGet()
        copyBoard(bd, SIMB)
        R_SCORE[RN] = sc
        R_PLAN[RN] = planOut
        R_PACK[RN] = pack2
        R_B2B[RN] = b2b2
        R_COMBO[RN] = combo2
        R_IDX[RN] = nIdx
        R_HOLD[RN] = nHold
        R_ACC[RN] = acc2
        R_BOARD[RN] = bd
        R_RISE[RN] = rise2
        RN = RN + 1
        if sc > FALLBACK_SCORE then
          FALLBACK_SCORE = sc
          FALLBACK_PLAN = planOut
        end
        return 2
      end
      -- 深层子节点描述
      if CDN >= CMAX then return 1 end
      CD_PAR[CDN] = C_PARENT
      CD_ROT[CDN] = rot
      CD_X[CDN] = x
      CD_Y[CDN] = y
      CD_ACC[CDN] = acc2
      CD_PACK[CDN] = pack2
      CD_B2B[CDN] = b2b2
      CD_COMBO[CDN] = combo2
      CD_IDX[CDN] = nIdx
      CD_HOLD[CDN] = nHold
      CD_SCORE[CDN] = sc
      CD_T[CDN] = t
      CD_RISE[CDN] = rise2
      CD_USED[CDN] = false
      CDN = CDN + 1
      return 2
    end

    -- ============================================================== 根层
    -- 根层：当前块 / HOLD 换块。2026-12-15 性能优化：把原来一整块 planBegin 里的
    -- 「所有根落点 processPlacement + HOLD 分支」拆成 ROOT_BATCH 个一组的 planStep 片。
    -- 搜索顺序/评分/tie-break 与旧 buildRoots 逐条一致，只是断点变多，最重一片从根层
    -- 整段（约 80ms luanode）降到一组根落点（约 5~10ms）。
    local ROOT_BATCH = 4
    local ROOT_BFS_BATCH = 96
    local ROOT = {
      stage = 0, pi = 0, count = 0,
      curT = 0, holdT = -1, sw = -1, nIdx2 = 0, canHold = false,
    }

    local function beginRoot(state)
      local cur = state.cur
      local curT = PIDX[cur.type]
      if curT == nil then return false end
      NPCS = 0
      PCS[NPCS] = curT
      NPCS = NPCS + 1
      local nxt = state.next or {}
      local i = 1
      while i <= #nxt and NPCS < 7 do
        local ti = PIDX[nxt[i]]
        if ti ~= nil then
          PCS[NPCS] = ti
          NPCS = NPCS + 1
        end
        i = i + 1
      end
      local holdT = -1
      if state.hold ~= nil and state.hold ~= false then
        local h = PIDX[state.hold]
        if h ~= nil then holdT = h end
      end
      local g = ROOTB
      masksFromBoard(state.board, g)
      garbageFromBoard(state.board, GARB_ROWS)
      local curRot = i32(cur.rot)
      local curX = i32(cur.x)
      local curY = i32(cur.y)
      if curRot < 0 or curRot > 3 then curRot = 0 end
      C_PACK = 0
      local waves = state.garbageWaves or {}
      local wi = 1
      while wi <= #waves and wi <= 8 do
        local wv = i32(waves[wi])
        if wv > 15 then wv = 15 end
        if wv < 0 then wv = 0 end
        C_PACK = i32(C_PACK | (wv << ((wi - 1) * 4)))
        wi = wi + 1
      end
      C_B2B = truthy(state.b2b)
      C_COMBO = (state.combo == nil) and -1 or i32(state.combo)
      C_ACC = 0
      C_ROOT, C_PARENT, C_RISE = -1, -1, 0
      RN = 0
      BEST_SCORE, BEST_PLAN = -INF, nil

      ROOT.curT = curT
      ROOT.holdT = holdT
      ROOT.canHold = (state.canHold == nil) and true or truthy(state.canHold)
      computeDropTop(g)
      rootBfsBegin(g, curT, curRot, curX, curY)
      ROOT.stage = 6
      ROOT.pi = 0
      ROOT.count = 0
      ROOT.sw, ROOT.nIdx2 = -1, -1
      return true
    end

    -- 从根候选里取前 ROOT_KEEP 个物化成第 1 层
    local function seedLayer()
      local m = RN
      local keep = (m < ROOT_KEEP) and m or ROOT_KEEP
      -- 一次性按分数降序排（同分按下标升序）替代 keep×m 的重复线性扫描；
      -- 选择顺序与「每轮扫描取最大、首个优先」完全一致。
      local order = {}
      for i = 0, m - 1 do order[i + 1] = i end
      table.sort(order, function(a, b)
        local sa, sb = R_SCORE[a], R_SCORE[b]
        if sa == sb then return a < b end
        return sa > sb
      end)
      for k = 0, keep - 1 do
        local best = order[k + 1]
        local bestSc = R_SCORE[best]
        L_BOARD[k] = R_BOARD[best]
        L_PACK[k] = R_PACK[best]
        L_B2B[k] = R_B2B[best]
        L_COMBO[k] = R_COMBO[best]
        L_IDX[k] = R_IDX[best]
        L_HOLD[k] = R_HOLD[best]
        L_ACC[k] = R_ACC[best]
        L_SCORE[k] = bestSc
        L_ROOT[k] = best
        L_RISE[k] = R_RISE[best]
      end
      return keep
    end

    -- 分片进度状态。必须声明在 expandNode/finishLayer 之前（它们要读写 PLAN.i / PLAN.d），
    -- 否则 Lua 会把 PLAN 解析成全局 nil。
    -- valid = 有没有一次 planBegin 建过局面。没建过时 planResult() 必须给 {"hard"}，
    --         不能把「上一个局面的结果」当成这一手（那是会下错棋的脏数据）。
    -- i     = 当前层里「下一个要展开的父节点」游标：一层之内会被拆到多次 planStep()。
    -- phase：0 结束 / 1 层 beam（expandNode） / 2 根层分片 / 3 层物化分片 / 4 层排序
    local PLAN = { phase = 0, d = 2, count = 0, i = 0, ret = nil, err = false, valid = false }

    -- 展开一层拆成两半，好让 planStep() 能「一次只处理一个父节点」：
    --   expandNode(i, d)  展开第 i 个父节点的全部落子（rot × left × 正常/换牌三分支）
    --   finishLayer(d)    本层收尾：选前 BEAM 个子节点物化 → 拷进 L_* → 推进层号
    -- 合起来的操作顺序与旧 expandLayer(count, d) 逐条一致（CDN 的编号顺序也没变），
    -- 所以 search 顺序 / 评分 / tie-break 完全不受切片影响。
    local function expandNode(i, d)
      BOT_TICK()                                    -- 让出点 3：每个父节点（现在的最小时间片）
      local isLeaf = (d >= DEPTH)
      local g = L_BOARD[i]
      local idx = L_IDX[i]
      if idx < NPCS then
        local t = PCS[idx]
        computeDropTop(g)
        C_PACK, C_B2B, C_COMBO, C_ACC = L_PACK[i], L_B2B[i], L_COMBO[i], L_ACC[i]
        C_ROOT, C_PARENT, C_LEAF, C_RISE = L_ROOT[i], i, isLeaf, L_RISE[i]
        -- 正常打这块（硬降 + 真实下落补深：可塞进 1 格宽垃圾缺口/屋檐下）
        local rl = ROTN[t]
        for ri = 1, #rl do
          local rot = rl[ri]
          local gd = GD[t][rot]
          local left = 0
          while left + gd.width <= COLSN do
            local y = dropLanding(t, rot, left)
            local okY = (y + gd.minR >= 0)
            if okY then
              while fitsPose(g, t, rot, left - gd.minC, y + 1) do y = y + 1 end
              okY = (y + gd.maxR < TOTR)
            end
            if okY then
              processPlacement(t, rot, left - gd.minC, y, idx + 1, L_HOLD[i], nil)
            end
            left = left + 1
          end
        end
        -- 换牌分支：hold 里有块就打出来；hold 空且当前是 I 时先把 I 存起来
        if L_HOLD[i] >= 0 then
          local sw = L_HOLD[i]
          local swi = ROTN[sw]
          local swHold = t
          for rj = 1, #swi do
            local rot2 = swi[rj]
            local gd2 = GD[sw][rot2]
            local left2 = 0
            while left2 + gd2.width <= COLSN do
              local y2 = dropLanding(sw, rot2, left2)
              local okY2 = (y2 + gd2.minR >= 0)
              if okY2 then
                while fitsPose(g, sw, rot2, left2 - gd2.minC, y2 + 1) do y2 = y2 + 1 end
                okY2 = (y2 + gd2.maxR < TOTR)
              end
              if okY2 then
                processPlacement(sw, rot2, left2 - gd2.minC, y2, idx + 1, swHold, nil)
              end
              left2 = left2 + 1
            end
          end
        elseif t == I_T and idx + 1 < NPCS then
          local nx = PCS[idx + 1]
          local nxi = ROTN[nx]
          for rk = 1, #nxi do
            local rot3 = nxi[rk]
            local gd3 = GD[nx][rot3]
            local left3 = 0
            while left3 + gd3.width <= COLSN do
              local y3 = dropLanding(nx, rot3, left3)
              local okY3 = (y3 + gd3.minR >= 0)
              if okY3 then
                while fitsPose(g, nx, rot3, left3 - gd3.minC, y3 + 1) do y3 = y3 + 1 end
                okY3 = (y3 + gd3.maxR < TOTR)
              end
              if okY3 then
                processPlacement(nx, rot3, left3 - gd3.minC, y3, idx + 2, I_T, nil)
              end
              left3 = left3 + 1
            end
          end
        end
      end
    end

    -- 本层收尾拆成两段，避免「最后一父节点切片」一次做完全部子节点物化：
    --   beginLayerFinish(d)  排序选出 keep 个；无子节点时直接推层
    --   stepMaterialize()    每次物化最多 MAT_BATCH 个子节点，完事后推层
    -- 候选选择顺序/物化编号/拷贝顺序与旧 finishLayer 一致。
    local MAT_BATCH = 6

    local function beginLayerFinish(d)
      local keep = 0
      if d < DEPTH and CDN > 0 then
        keep = (CDN < BEAM) and CDN or BEAM
      end
      if keep > 0 then
        PLAN.matKeep = keep
        PLAN.matNextCount, PLAN.matD = 0, d
        PLAN.phase = 4
        return
      end
      -- 叶子层 / 本层没有子节点：与旧 finishLayer 的 keep=0 分支一致
      BOT_YIELD()
      PLAN.count = 0
      PLAN.d = d + 1
      PLAN.i = 0
      CDN = 0
      PLAN.phase = (PLAN.d <= DEPTH and PLAN.count > 0) and 1 or 0
    end

    -- 排序选择单独一片（luanode 下 table.sort 的耗时并不小，避免和最后父节点叠在一起）
    local function finishSelect()
      local order = {}
      for i = 0, CDN - 1 do order[i + 1] = i end
      table.sort(order, function(a, b)
        local sa, sb = CD_SCORE[a], CD_SCORE[b]
        if sa == sb then return a < b end
        return sa > sb
      end)
      PLAN.order = order
      PLAN.matK = 0
      PLAN.phase = 3
    end

    local function stepMaterialize()
      local k, keep = PLAN.matK, PLAN.matKeep
      local nextCount, d = PLAN.matNextCount, PLAN.matD
      local order = PLAN.order
      local n = 0
      while k < keep and n < MAT_BATCH do
        local best = order[k + 1]
        local bestSc = CD_SCORE[best]
        local par = CD_PAR[best]
        local parBoard = L_BOARD[par]
        -- 物化棋盘：父盘 + 落子 + 消行
        simPlace(parBoard, CD_T[best], CD_ROT[best], CD_X[best], CD_Y[best])
        local nb = boardGet()
        copyBoard(nb, SIMB)
        N_BOARD[nextCount] = nb
        N_PACK[nextCount] = CD_PACK[best]
        N_B2B[nextCount] = CD_B2B[best]
        N_COMBO[nextCount] = CD_COMBO[best]
        N_IDX[nextCount] = CD_IDX[best]
        N_HOLD[nextCount] = CD_HOLD[best]
        N_ACC[nextCount] = CD_ACC[best]
        N_ROOT[nextCount] = L_ROOT[par]
        N_SCORE[nextCount] = bestSc
        N_RISE[nextCount] = CD_RISE[best]
        nextCount = nextCount + 1
        k = k + 1
        n = n + 1
      end
      PLAN.matK, PLAN.matNextCount = k, nextCount
      if k < keep then return end
      -- 把刚物化好的下一层搬进 L_*（旧版在 finishLayer 内一次做完，顺序不变）
      for i = 0, nextCount - 1 do
        L_BOARD[i] = N_BOARD[i]
        L_PACK[i] = N_PACK[i]
        L_B2B[i] = N_B2B[i]
        L_COMBO[i] = N_COMBO[i]
        L_IDX[i] = N_IDX[i]
        L_HOLD[i] = N_HOLD[i]
        L_ACC[i] = N_ACC[i]
        L_ROOT[i] = N_ROOT[i]
        L_SCORE[i] = N_SCORE[i]
        L_RISE[i] = N_RISE[i]
      end
      BOT_YIELD()                                  -- 让出点 4：一层算完
      PLAN.count = nextCount
      PLAN.d = d + 1
      PLAN.i = 0
      CDN = 0                                      -- 下一层从空子节点列表开始（= 旧 expandLayer 开头）
      PLAN.phase = (PLAN.d <= DEPTH and PLAN.count > 0) and 1 or 0
    end

    -- ============================================================== 计划校验
    -- 用与引擎完全一致的规则把计划重放一遍，确保最后确实硬降锁定。
    local function verifyPlan(g0, curT, curRot, curX, curY, holdT, canHold, planTbl)
      local okCall, res = pcall(function()
        local g = TESTB
        copyBoard(g, g0)
        local t, rot, x, y, hold = curT, curRot, curX, curY, holdT
        local canH = truthy(canHold)
        local nxt, nq = {}, 1
        for q = 1, NPCS - 1 do nxt[#nxt + 1] = PCS[q] end
        for a = 1, #planTbl do
          local act = planTbl[a]
          if act == "left" then
            if fitsPose(g, t, rot, x - 1, y) then x = x - 1 end
          elseif act == "right" then
            if fitsPose(g, t, rot, x + 1, y) then x = x + 1 end
          elseif act == "soft" then
            if fitsPose(g, t, rot, x, y + 1) then y = y + 1 end
          elseif act == "cw" or act == "ccw" then
            if t ~= O_T then
              local dir = (act == "cw") and 1 or 3
              local to = (rot + dir) & 3
              local tab = KICKT[t][rot * 4 + to]
              for k = 1, #tab do
                local nx2, ny2 = x + tab[k][1], y + tab[k][2]
                if fitsPose(g, t, to, nx2, ny2) then
                  x, y, rot = nx2, ny2, to
                  break
                end
              end
            end
          elseif act == "hold" then
            if not canH then return false end
            local sw = -1
            if hold >= 0 then
              sw = hold
            elseif nxt[nq] ~= nil then
              sw = nxt[nq]
              nq = nq + 1
            end
            if sw < 0 then return false end
            hold = t
            t = sw
            rot = 0
            local sy = spawnY(g, t)
            if sy < 0 then return false end
            x = (t == O_T) and 4 or 3
            y = sy
            canH = false
          elseif act == "hard" then
            local gy = ghostY(g, t, rot, x, y)
            if gy == -999 then return false end
            simPlace(g, t, rot, x, gy)
            return true
          end
        end
        return false
      end)
      if okCall then return res end
      return false
    end

    -- ============================================================== 主流程（按层可中断）
    -- 千星沙箱没有 coroutine 库（真机日志 `BOT start kind=quad 协程=NO`），所以时间分片
    -- 不能靠协程，改成显式状态机：
    --   planBegin(state)  只做根层初始化 + 当前块的根 BFS（不枚举/评估根落点）
    --   planStep()        先按 ROOT_BATCH 推进根落点（含 HOLD 根），随后每次一个父节点；
    --                     true = 还没算完，false = 算完（含无活可干/出错）
    --   planResult()      取动作表（与旧 computePlan 的返回值逐位一致）
    --   layerCount()      调试用：一次完整 plan 的工作片数上界
    -- `plan(state)` 仍然可用，内部就是 planBegin + while planStep() + planResult，
    -- 所以差分测试跑的依然是同一条层序列、同一份层间状态（不重排、不提前剪枝）。
    -- planBegin 开头把所有模块级缓冲重置干净 → 中途放弃（换局面/重开）后直接再调
    -- planBegin 即可，不会留脏状态。
    local function planBegin(state)
      -- 与旧 computePlan 开头一字不差的复位
      initTables()
      BPOOL_N, RN, CDN = 0, 0, 0
      C_PACK, C_B2B, C_COMBO, C_ACC = 0, false, -1, 0
      C_ROOT, C_PARENT, C_LEAF, C_RISE = -1, -1, false, 0
      BEST_SCORE, BEST_PLAN = -INF, nil
      FALLBACK_SCORE, FALLBACK_PLAN = -INF, nil
      CUR_BOARD = nil
      BOT_TICK_N = 0
      PLAN.phase, PLAN.d, PLAN.count, PLAN.i, PLAN.ret, PLAN.err = 0, 2, 0, 0, nil, false
      PLAN.valid = true
      ROOT.stage = 0
      local okCall, hasRoot = pcall(beginRoot, state)
      if not okCall then
        -- 与旧版一致：任何异常都退化成 {"hard"}
        PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
        return false
      end
      if not hasRoot then
        PLAN.ret = { "hard" }              -- 当前块类型非法，与旧 buildRoots 失败一致
        return false
      end
      -- 根落点 + HOLD 根留给 planStep 分片处理；真正空树在 planStep 里收尾
      PLAN.phase = 2
      return true
    end

    local function planStep()
      if PLAN.phase == 0 then return false end
      -- ⓪ 根层分片：每次推进最多 ROOT_BATCH 个根落点（直接打当前块 / HOLD 换块）。
      --    直接打 → 单独一片做 HOLD 根 BFS → HOLD 根分片 → 单独一片 seedLayer。
      if PLAN.phase == 2 then
        local okRoot = pcall(function()
          -- stage 4：只做 HOLD 根的 BFS 准备（不评估落点，避免与上一批叠帧）
          if ROOT.stage == 4 then
            local sw, nIdx2 = -1, -1
            if ROOT.canHold then
              if ROOT.holdT >= 0 then
                sw = ROOT.holdT
                nIdx2 = 1
              elseif NPCS >= 2 then
                sw = PCS[1]
                nIdx2 = 2
              end
            end
            ROOT.stage = 5
            ROOT.pi, ROOT.count = 0, 0
            if sw >= 0 then
              local sy = spawnY(ROOTB, sw)
              if sy >= 0 then
                local sx = (sw == O_T) and 4 or 3
                computeDropTop(ROOTB)
                rootBfsBegin(ROOTB, sw, 0, sx, sy)
                ROOT.sw, ROOT.nIdx2 = sw, nIdx2
                ROOT.stage = 7
                ROOT.pi = 0
                ROOT.count = 0
              end
            end
            return
          end
          -- stage 6/7：当前块 / HOLD 根的 BFS 分片（每片最多 ROOT_BFS_BATCH 个队列节点）
          if ROOT.stage == 6 or ROOT.stage == 7 then
            local piece = (ROOT.stage == 6) and ROOT.curT or ROOT.sw
            local done = rootBfsStep(ROOTB, piece, ROOT_BFS_BATCH)
            if done then
              if ROOT.stage == 6 then
                ROOT.stage = 1
              else
                ROOT.stage = 2
                if PO_N == 0 then ROOT.stage = 5 end
              end
              ROOT.pi = 0
              ROOT.count = (ROOT.stage == 1 or ROOT.stage == 2) and PO_N or 0
            end
            return
          end
          -- stage 5：只做 seedLayer（排序选出第一层），随后进入 beam 展开
          if ROOT.stage == 5 then
            if DEPTH > 1 and RN > 0 then
              PLAN.count = seedLayer()
              PLAN.d = 2
              PLAN.i = 0
              CDN = 0
              PLAN.phase = 1
            else
              if RN == 0 and BEST_PLAN == nil then PLAN.ret = { "hard" } end
              PLAN.phase = 0
            end
            ROOT.stage = 0
            return
          end
          local n = 0
          while ROOT.pi < ROOT.count and n < ROOT_BATCH do
            local pi = ROOT.pi
            ROOT.pi = pi + 1
            if ROOT.stage == 1 then
              local path = rebuildPath(PO_ST[pi])
              path[#path + 1] = "hard"
              C_PARENT, CUR_BOARD, C_LEAF = -1, ROOTB, (DEPTH <= 1)
              processPlacement(ROOT.curT, PO_ROT[pi], PO_X[pi], PO_Y[pi], 1, ROOT.holdT, path)
            else
              local p2 = rebuildPath(PO_ST[pi])
              p2[#p2 + 1] = "hard"
              table.insert(p2, 1, "hold")
              C_PARENT, CUR_BOARD, C_LEAF = -1, ROOTB, (DEPTH <= 1)
              processPlacement(ROOT.sw, PO_ROT[pi], PO_X[pi], PO_Y[pi], ROOT.nIdx2, ROOT.curT, p2)
            end
            n = n + 1
          end
          if ROOT.pi >= ROOT.count and ROOT.stage == 1 then
            ROOT.stage = 4
            ROOT.pi, ROOT.count = 0, 0
          elseif ROOT.pi >= ROOT.count and ROOT.stage == 2 then
            ROOT.stage = 5
            ROOT.pi, ROOT.count = 0, 0
          end
        end)
        if not okRoot then
          PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
          return false
        end
        return PLAN.phase ~= 0
      end
      -- ④ 本层排序：单独一片（避免和最后父节点/物化叠成一帧）
      if PLAN.phase == 4 then
        if not pcall(finishSelect) then
          PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
          return false
        end
        return PLAN.phase ~= 0
      end
      -- ③ 本层物化：每片最多 MAT_BATCH 个子节点（把“层收尾”从最后一父节点里分出来）
      if PLAN.phase == 3 then
        if not pcall(stepMaterialize) then
          PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
          return false
        end
        return PLAN.phase ~= 0
      end
      -- ① 逐父节点展开：一次 planStep 只做一个父节点（最小时间片）
      if PLAN.i < PLAN.count then
        local i = PLAN.i
        if not pcall(expandNode, i, PLAN.d) then
          PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
          return false
        end
        PLAN.i = i + 1
        if PLAN.i < PLAN.count then return true end   -- 还有父节点 → 本片到此为止
      end
      -- ② 收尾：排序选出 keep 个 → 进入 phase 3 分批物化；叶子/空层直接推层
      if not pcall(beginLayerFinish, PLAN.d) then
        PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
        return false
      end
      return PLAN.phase ~= 0
    end

    local function planResult()
      if not PLAN.valid then return { "hard" } end
      if PLAN.err then return { "hard" } end
      if PLAN.ret then return PLAN.ret end
      if BEST_PLAN and #BEST_PLAN > 0 then return BEST_PLAN end
      if FALLBACK_PLAN and #FALLBACK_PLAN > 0 then return FALLBACK_PLAN end
      return { "hard" }
    end

    -- beam 的层数（含根层的上界；仅调试用）。2026-12-15 起根落点、父节点、子节点物化
    -- 都各自分片，实际 planStep 调用次数会更多，不能拿这个值当帧数/片数。
    local function layerCount() return 1 + ((DEPTH > 1) and (DEPTH - 1) or 0) end

    local function computePlan(state)
      planBegin(state)
      while planStep() do end
      return planResult()
    end

    -- ============================================================== 对外入口
    -- 等价于 JS 的 aiASimplePlan(state)
    local function plan(state)
      if state == nil or state.cur == nil or state.board == nil then return { "hard" } end
      local planTbl
      local okCall, res = pcall(computePlan, state)
      if okCall then planTbl = res else planTbl = { "hard" } end
      if planTbl == nil or #planTbl == 0 then planTbl = { "hard" } end
      if planTbl[#planTbl] ~= "hard" then planTbl[#planTbl + 1] = "hard" end
      -- 可执行性校验：不可执行就退回硬降（一定合法）
      local okVerify, vres = pcall(function()
        initTables()
        local g = TESTB
        masksFromBoard(state.board, g)
        local curT = PIDX[state.cur.type]
        if curT == nil then return nil end        -- JS: return ["hard"]
        local holdT = -1
        if state.hold ~= nil and state.hold ~= false then
          local h = PIDX[state.hold]
          if h ~= nil then holdT = h end
        end
        NPCS = 0
        PCS[NPCS] = curT
        NPCS = NPCS + 1
        local nxt = state.next or {}
        local i = 1
        while i <= #nxt and NPCS < 7 do
          local ti = PIDX[nxt[i]]
          if ti ~= nil then
            PCS[NPCS] = ti
            NPCS = NPCS + 1
          end
          i = i + 1
        end
        local canHold = (state.canHold == nil) and true or truthy(state.canHold)
        return verifyPlan(g, curT, i32(state.cur.rot), i32(state.cur.x), i32(state.cur.y),
          holdT, canHold, planTbl)
      end)
      if not okVerify then return { "hard" } end
      if vres == nil or vres == false then return { "hard" } end
      return planTbl
    end

    return {
      plan       = plan,        -- 一次性算完（同步；行为与老版本逐位一致）
      planBegin  = planBegin,   -- 时间分片：建根层 + 第 1 层，返回 true = 还有层要算
      planStep   = planStep,    -- 时间分片：推进一层，返回 true = 还没算完
      planResult = planResult,  -- 时间分片：取动作表
      layerCount = layerCount,  -- 调试：一次完整 plan 的工作片数上界
      setTuning  = setTuning,
      getTuning  = getTuning,
    }
  end)()

  BFBOT.quad = quadPlan
end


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


-- ============================================================ 9. view（真机版·原版 1920×1080 全屏布局为标准）
-- 标准 = 原版网页在 1920×1080 全屏下的样子。布局按 engine.js 的公式重算：
--   cell = min( floor((availW-2*20-2*12)/18), floor((availH-8)/20.5) )，取偶数
--   1920×1080 → availW=1888, availH=995 → cellW=101, cellH=48 → cell=48
--   棋盘 480×984 @ (720,76.5)；侧栏 212；左栏 x=496，右栏 x=1212；内容区 71..1066
--   HOLD 卡 212×138 @ (496,71)，画布 216×96；NEXT 卡 212×642 @ (1212,71)，画布 216×600（5 槽，步进 120）
--   HUD 卡 212×197 贴底 y=869；消行信息 y=219
-- 千星限制下的近似：无渐变 → 分段色带；无块级裁剪 → 每格纯色 + 上沿亮线；矩形无圆角

local PF = { img = 1073741852 }
PF.txt = 1073741850
PF.white = 100001   -- 纯白矩形（基础形状）；107016 是「底板-彩色」自带明暗

-- 全部布局常量收进表 K（Lua 主 chunk 局部变量上限 200，含千星 preamble）
local K = {}
local V = {}
K.DESIGN_W, K.DESIGN_H = 1920, 1080
K.TOPBAR_H = 59
K.PAD_X, K.PAD_T, K.PAD_B = 16, 12, 14
K.SIDE_PAD, K.STAGE_GAP = 20, 12
K.AVAIL_W = K.DESIGN_W - 2 * K.PAD_X
K.AVAIL_H = (K.DESIGN_H - K.TOPBAR_H) - K.PAD_T - K.PAD_B
K.CELL = math.min(math.floor((K.AVAIL_W - 2 * K.SIDE_PAD - 2 * K.STAGE_GAP) / 18),
  math.floor((K.AVAIL_H - 8) / 20.5))
if K.CELL % 2 == 1 then K.CELL = K.CELL - 1 end
if K.CELL < 8 then K.CELL = 8 end
K.SIDE_W = K.CELL * 4 + K.SIDE_PAD
K.BOARD_W, K.BOARD_H = K.CELL * 10, K.CELL * 20.5
K.STAGE_W = K.SIDE_W * 2 + K.STAGE_GAP * 2 + K.BOARD_W
K.COL_X = K.PAD_X + (K.AVAIL_W - K.STAGE_W) / 2
K.BOARD_X = K.COL_X + K.SIDE_W + K.STAGE_GAP
K.RIGHT_X = K.BOARD_X + K.BOARD_W + K.STAGE_GAP
K.CONTENT_TOP = K.TOPBAR_H + K.PAD_T
K.CONTENT_BOTTOM = K.DESIGN_H - K.PAD_B
K.BOARD_Y = K.CONTENT_TOP + (K.AVAIL_H - K.BOARD_H) / 2
K.ROW0_Y = K.BOARD_Y + K.CELL * 0.5
K.HOLD_W = K.SIDE_W
K.HOLD_CANVAS_W, K.HOLD_CANVAS_H = K.CELL * 4.5, K.CELL * 2
K.SLOT_GAP = K.CELL * 0.5
K.SLOT_PITCH = K.CELL * 2 + K.SLOT_GAP
K.PANEL_PAD_TOP = 32
K.HOLD_H = K.PANEL_PAD_TOP + K.HOLD_CANVAS_H + 10
K.HOLD_X, K.HOLD_Y = K.COL_X, K.CONTENT_TOP
K.HOLD_CX = K.COL_X + (K.HOLD_W - K.HOLD_CANVAS_W) / 2
K.HOLD_CY = K.HOLD_Y + K.PANEL_PAD_TOP
K.CLEAR_X, K.CLEAR_Y = K.COL_X, K.CONTENT_TOP + K.HOLD_H + 10
K.CLEAR_W = K.SIDE_W
K.HUD_W, K.HUD_H = K.SIDE_W, 218      -- 八行（多一行「胜场」）
K.HUD_X = K.COL_X
K.HUD_Y = K.CONTENT_BOTTOM - K.HUD_H
K.NEXT_W = K.SIDE_W
K.NEXT_CANVAS_W, K.NEXT_CANVAS_H = K.CELL * 4.5, 5 * K.SLOT_PITCH
K.NEXT_H = K.PANEL_PAD_TOP + K.NEXT_CANVAS_H + 10
K.NEXT_X, K.NEXT_Y = K.RIGHT_X, K.CONTENT_TOP
K.NEXT_CX = K.RIGHT_X + (K.NEXT_W - K.NEXT_CANVAS_W) / 2
K.NEXT_CY = K.NEXT_Y + K.PANEL_PAD_TOP
K.NEXT_SLOTS = 5
K.SCALE = 1
K.HALF_W, K.HALF_H = K.DESIGN_W / 2, K.DESIGN_H / 2
K.SKIN = "outline"
K.GHOST_ALPHA = 20      -- engine.js ghostBlock 的 8% 填充（0.08 × 255 ≈ 20）
K.GHOST_LINE_ALPHA = 128 -- engine.js ghostBlock 的 50% 描边
K.GHOST_EDGE_POOL = 16  -- 幽灵最多 4 格 × 每格 4 条内描边
K.KEYHINT_PREFAB = 1073741856   -- 「按键提示」客户端控件模板
K.CURSOR_PREFAB = 1073741854     -- 「光标检测区域」客户端控件模板（点击热区）
-- 音效资产索引：在服务器节点图「玩家播放单次2D音效」的音效资产索引里选，选完能看到数字，填这里；0 = 静音
K.SFX = {
  lock = 30067,   -- 通用魔物_脚步声_G_02
  hard = 30068,   -- 通用魔物_脚步声_G_03
  clear = 40062,      -- 普通消行
  clearB2B = 40039,   -- 可续 B2B 的消行（叠加层）
  clearB2B2 = 40047,  -- 已经在 B2B 链中时的叠加音
  garbage = 40034,    -- 受到垃圾行
  level = 50926,  -- 提示性UI_重_提示_01
  over = 50922,   -- 提示性UI_重_页面关闭_01
}
-- 每个事件默认的半音偏移（正=高、负=低），speed = 2^(半音/12)
K.SFX_SEMIS = { lock = 0, hard = 0, clear = 0, level = 0, over = 0 }   -- 不使用音高，全部原速
-- 高阶锁定延迟表（engine.js HIGH_LOCK_MS）：内部 20 级 = M10 起逐级收紧，41 级起封顶 M30
K.HIGH_LOCK = { 491.6, 460, 420, 380, 340, 291.6, 280, 260, 250, 220, 191.6,
  190, 180, 170, 160, 141.6, 140, 130, 120, 110, 91.6 }
-- 触屏按钮（移动端横屏）：与键盘完全同一套动作映射（V.doAction / V.endAction），
-- 所以 DAS/ARR、锁定重置、预输入、防误硬降、暂停忽略操作 全部自动一致。
-- 布局来自用户 2026-12-14 的规格（十字键 / 网格左手移动 / 网格右手移动 / 作者专用）。
V.TOUCH_LAYOUTS = {
  -- 十字键：左块 = 硬降/左移/右移/软降；右块 = 180°/暂存/顺旋/逆旋
  { name = "十字键", cross = true,
    L = { hard = { 1, 0 }, left = { 0, 1 }, right = { 2, 1 }, soft = { 1, 2 } },
    R = { flip = { 1, 0 }, hold = { 0, 1 }, cw = { 2, 1 }, ccw = { 1, 2 } } },
  -- 网格（左手移动）
  { name = "左手移动", cross = false,
    L = { left = { 0, 0 }, right = { 1, 0 }, hold = { 0, 1 }, soft = { 1, 1 } },
    R = { ccw = { 0, 0 }, cw = { 1, 0 }, hard = { 0, 1 }, flip = { 1, 1 } } },
  -- 网格（右手移动）
  { name = "右手移动", cross = false,
    L = { ccw = { 0, 0 }, cw = { 1, 0 }, flip = { 0, 1 }, hard = { 1, 1 } },
    R = { left = { 0, 0 }, right = { 1, 0 }, soft = { 0, 1 }, hold = { 1, 1 } } },
  -- 作者专用
  { name = "作者专用", cross = false,
    L = { ccw = { 0, 0 }, cw = { 1, 0 }, flip = { 0, 1 }, hard = { 1, 1 } },
    R = { soft = { 0, 0 }, hold = { 1, 0 }, left = { 0, 1 }, right = { 1, 1 } } },
}

-- 触屏按钮上的文字（不写死键名，写动作）
V.TOUCH_LABEL = {
  left = "◀", right = "▶", soft = "▼ 软降", hard = "⤓ 硬降",
  cw = "↻ 顺旋", ccw = "↺ 逆旋", flip = "180°", hold = "暂存",
}

K.root = nil

-- ============================================================ 作者侧固化默认手感（不依赖局内存档）
-- 千星只有「局内存档」能给玩家级持久化，而它要奇匠 Lv.4；客户端 Lua 没有任何本地存储接口。
-- 所以在 Lv.4 之前，作者可以用这条通道把**当前调好的参数锁进脚本**：
--   设置页点「导出默认」→ 日志里会打出一行 `BF_SAVED = {...}` → 把它贴到下面这行 → 重装配发布。
-- 没有局内存档时，loadSettings 会先用它当默认值（玩家仍可在本局内继续调，只是不跨局保留）。
K.SAVED_TUNE = nil
-- 例：K.SAVED_TUNE = { das = 150, arr = 40, sdf = 30, lock = 500, resets = 15, spawnWait = 80,
--                     clearWait = 220, ghost = true, hardGuard = true, preset = 1, preMode = "click", bfCap = 14 }

function V.hex2rgb(hex)
  local n = tonumber(hex, 16) or 0xFFFFFF
  return math.floor(n / 65536) % 256, math.floor(n / 256) % 256, n % 256
end
function V.col(hex, a)
  local r, g, b = V.hex2rgb(hex)
  return Color(r, g, b, a or 255)
end

function V.logErr(msg)
  if printerr ~= nil then printerr(msg) else print("ERR " .. tostring(msg)) end
end

-- 设计坐标（左上原点）→ 实际像素，并按整数像素对齐边缘，避免半像素接缝
-- 每局重新播种：规则层的 7-bag 用 xorshift32 + 固定种子，不重播则每局序列完全相同
function V.reseed()
  local t = 0
  if os ~= nil and os.time ~= nil then t = tonumber(os.time()) or 0 end
  local c = 0
  if os ~= nil and os.clock ~= nil then c = math.floor(((tonumber(os.clock()) or 0) % 1) * 100000) end
  local r = 0
  if math.random ~= nil then r = math.random(1, 1000000) end
  local seed = (t * 7919 + c * 131 + r * 17) % 4294967295
  if seed <= 0 then seed = 2463534242 end
  bagSeedIn = seed
  bagSeedState = seed
  if garbSetSeed then garbSetSeed(seed) end   -- 垃圾行缺口列的独立随机流
  print("RESEED " .. tostring(seed))
end

function V.snapRect(x, y, w, h)
  local l = math.floor(x * K.SCALE + 0.5)
  local t = math.floor(y * K.SCALE + 0.5)
  local r = math.floor((x + w) * K.SCALE + 0.5)
  local b = math.floor((y + h) * K.SCALE + 0.5)
  if r - l < 1 then r = l + 1 end
  if b - t < 1 then b = t + 1 end
  return l, t, r, b
end

function V.OFFX(px) return px - K.HALF_W * K.SCALE end
function V.OFFY(py) return K.HALF_H * K.SCALE - py end

function V.RECT(x, y, w, h, hex, a, visible)
  local ok, c = pcall(game.InstantiateClientUIControl, PF.img, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    c:SetImage(Enum.ImageSource.StaticReference, PF.white)
    c.imageType = Enum.ImageType.Stretch
    c.imageColor = V.col(hex, a)
    c:SetActive(true)
    c:SetVisible(visible ~= false)
  end)
  return c
end

-- 用指定图片资源（不是纯白矩形）摆一个图标；用于方块阻挡预警的 ❌（用户给的 ID 110052）
K.IMG_CROSS = 110052
function V.ICON(x, y, w, h, assetId, hex, a, visible)
  local ok, c = pcall(game.InstantiateClientUIControl, PF.img, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    c:SetImage(Enum.ImageSource.StaticReference, assetId)
    c.imageType = Enum.ImageType.Stretch
    c.imageColor = V.col(hex or "ffffff", a or 255)
    c:SetActive(true)
    c:SetVisible(visible ~= false)
  end)
  return c
end

function V.GLOW(cx, cy, d, hex, a)
  local ok, c = pcall(game.InstantiateClientUIControl, PF.img, K.root)
  if not ok or c == nil then return nil end
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX(cx * K.SCALE), V.OFFY(cy * K.SCALE))
    c:SetSizeDelta(d * K.SCALE, d * K.SCALE)
    c:SetImage(Enum.ImageSource.StaticReference, 100002)
    c.imageType = Enum.ImageType.Stretch
    c.imageColor = V.col(hex, a)
    c:SetActive(true)
    c:SetVisible(true)
    c:SetAsFirstSibling()
  end)
  return c
end

-- 字号只接受离散值。写 11 / 13 / 15 这类值，控件会创建成功但**完全不渲染**。
-- 真机实测（2026-12-13 第二次）：**10 / 12 / 14 也全都不渲染**，16 号起才正常 ——
-- 编辑器下拉框里能选到 10/12/14，但运行时下限是 16。所以这里吸附后再夹到 K.MIN_FONT。
-- 设计稿字号按 1920×1080 的 CSS px 给出，先按画布缩放再吸附到最近档位。
K.FONT_STEPS = { 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 36, 48, 72, 96, 128, 256, 512 }
K.MIN_FONT = 16
function V.fs(px)
  local want = (px or 14) * (K.SCALE or 1)
  local best, bd = K.FONT_STEPS[1], math.huge
  for i = 1, #K.FONT_STEPS do
    local d = math.abs(K.FONT_STEPS[i] - want)
    if d < bd - 1e-9 then best, bd = K.FONT_STEPS[i], d end
  end
  if best < K.MIN_FONT then best = K.MIN_FONT end
  return best
end

function V.TEXT(x, y, w, h, str, size, hex, align, a)
  local ok, c = pcall(game.InstantiateClientUIControl, PF.txt, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  local fs = V.fs(size)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    -- 文本框高度必须 ≥ fontSize*1.45+4，否则 visibleLineCount=0（整行不渲染）
    c:SetSizeDelta(r - l, math.max(b - t, math.ceil(fs * 1.45 + 4)))
    c.adaptiveFontSize = false
    c.enableOutline = false
    c.fontSize = fs
    c.fontColor = V.col(hex or "e8ecff", a)
    c.text = str or ""
    c.horizontalAlignment = Enum.TextHorizontalAlignment[align or "Left"]
    c.verticalAlignment = Enum.TextVerticalAlignment.Middle
    c:SetActive(true)
    c:SetVisible(true)
  end)
  return c
end

function V.setText(c, str, hex, a)
  if c == nil then return end
  pcall(function()
    c.text = str
    if hex then c.fontColor = V.col(hex, a) end
  end)
end

-- ---------------------------------------------------------------- 状态

-- 按键提示：显示玩家在千星设置里实际绑定的键（按键提示控件会自动按当前设备渲染）
K.HINTS = {
  { act = "left",  label = "左移", k = "MoveLeftKey" },
  { act = "right", label = "右移", k = "MoveRightKey" },
  { act = "soft",  label = "软降", k = "MoveBackwardKey" },
  { act = "cw",    label = "顺旋", k = "CraftspersonKey36" },
  { act = "hard",  label = "硬降", k = "JumpKey", c = "JumpKey" },
  { act = "hold",  label = "暂存", k = "InteractKey", c = "InteractKey" },
}

-- 找「按键提示」原型：先按名字 keyhint，再按字段特征扫一遍
function V.findKeyHintProto(r)
  local ok, c = pcall(function() return r:GetChild("keyhint") end)
  if ok and c ~= nil then return c end
  local okk, kids = pcall(function() return r:GetChildren() end)
  if not okk or kids == nil then return nil end
  for i = 1, #kids do
    local k = kids[i]
    local ok1, kk = pcall(function() return k.keyboardKeyCode end)
    if ok1 and kk ~= nil then return k end
    local ok2, ck = pcall(function() return k.controllerKeyCode end)
    if ok2 and ck ~= nil then return k end
  end
  return nil
end


-- 顶栏按键提示：8 个动作，全部用官方「按键提示」控件显示真实绑定
-- （不允许把按键名写成文字 —— 玩家改键 / 换设备后文字就是错的）
-- 标签写成能直接看懂的完整叫法：不开设置、不看帮助的玩家瞄一眼顶栏就知道怎么操作。
V.TOPHINTS = {
  -- lw = 标签框宽度。实测：文本框左右各有约 5px 内边距，可用宽度 ≈ lw − 10，
  -- 所以「2 个汉字 = 32px」要 56 的框；「180°旋」约 65px 要 88 的框。
  { act = "left",  label = "左移",    lw = 56 },
  { act = "right", label = "右移",    lw = 56 },
  { act = "ccw",   label = "逆旋",    lw = 56 },
  { act = "cw",    label = "顺旋",    lw = 56 },
  { act = "flip",  label = "180°旋",  lw = 88 },
  { act = "soft",  label = "软降",    lw = 56 },
  { act = "hard",  label = "硬降",    lw = 56 },
  { act = "hold",  label = "暂存",    lw = 56 },
}

-- 按键提示控件的宽度随键名变化（Space / 右Shift 明显更宽），写死 x 步进会重叠。
-- 这里按「该键名显示的字数」估宽，再从右往左整体排布：换预设 / 改键后重新排一次。
K.TOPHINT_Y, K.TOPHINT_H = 10, 38
-- 标签框宽度必须给够：真机上 16 号中文单字在**宽度 22** 的框里会被判「放不下」而整行不渲染
-- （实测能显示的文字框最窄是 86；顶栏那 8 个 22 宽的中文标签一个字都不显示，
--   而同一批控件里高 42 的 DOUBLE 能显示 → 问题在宽度，不在高度）。
-- 现在标签是「左移 / 180°旋 / 暂存」这类 2~4 字说法，最长的 180°旋 约 51px → 留到 72。
-- 默认标签框宽（每项也可以用 TOPHINTS[i].lw 单独指定）
K.TOPHINT_LABEL_W, K.TOPHINT_GAP = 56, 12
K.TOPHINT_RIGHT = K.DESIGN_W - 16
K.TOPHINT_BASE_W = 58          -- 单字符键帽的基准宽度
K.TOPHINT_CHAR_W = 12          -- 每多一个字加宽多少
K.KEY_TEXT_LEN = {
  MoveLeftKey = 1, MoveRightKey = 1, MoveForwardKey = 1, MoveBackwardKey = 1,
  JumpKey = 5,          -- Space
  SprintKey = 6,        -- 鼠标右键 / 右 Shift 之类较长的键名
  InteractKey = 1, DropKey = 1,
  CharacterSkill1Key = 1, CharacterSkill2Key = 1, CharacterSkill3Key = 1,
}
function V.keyHintW(code)
  local n = 1
  if code ~= nil then n = K.KEY_TEXT_LEN[code] or 1 end
  if n < 1 then n = 1 end
  return K.TOPHINT_BASE_W + (n - 1) * K.TOPHINT_CHAR_W
end

-- 重新摆放某个控件（设计坐标）
function V.place(ctl, x, y, w, h)
  if ctl == nil then return end
  local l, t, r, b = V.snapRect(x, y, w, h)
  local hh = b - t
  -- 文本框高度必须 ≥ fontSize*1.45+4（否则整行不渲染）；改过字号的控件要按当前字号重算
  local okfs, fs = pcall(function() return ctl.fontSize end)
  if okfs and type(fs) == "number" then
    local need = math.ceil(fs * 1.45 + 4)
    if hh < need then hh = need end
  end
  pcall(function()
    ctl:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    ctl:SetSizeDelta(r - l, hh)
  end)
end

-- 「设计像素直出」：不吸附画布像素，按设计坐标 × SCALE 直接给位置/尺寸。
-- 用于描边 / 预览虚线：画布 1600×900 时吸附会把线落到 1.2px 网格上 → 屏幕上 2~3px 抖动。
function V.placeRaw(ctl, x, y, w, h)
  if ctl == nil then return end
  local D = K.SCALE
  local cx, cy = (x + w / 2) * D, (y + h / 2) * D
  pcall(function()
    ctl:SetAnchoredPosition(V.OFFX(cx), V.OFFY(cy))
    ctl:SetSizeDelta(math.max(1, w * D), math.max(1, h * D))
  end)
end

-- 生成一个按键提示控件
function V.codeForAct(act)
  for _, k in ipairs(V.KEYMAP) do
    if k.act == act then return k.binds[1] end
  end
  if act == "pause" then return "CraftspersonKey18" end   -- 暂停键固定 P（不进键位表）
  return nil
end

function V.kh(list, x, y, w, h, codeName, act)
  local ok, c = pcall(game.InstantiateClientUIControl, K.KEYHINT_PREFAB, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    if codeName ~= nil and Enum.KeyboardKeyCode[codeName] ~= nil then
      c.keyboardKeyCode = Enum.KeyboardKeyCode[codeName]
    end
    c:SetActive(true)
    c:SetVisible(true)
  end)
  if list ~= nil then list[#list + 1] = c end
  if act ~= nil then
    V.ui.dynHint = V.ui.dynHint or {}
    V.ui.dynHint[#V.ui.dynHint + 1] = { c = c, act = act }
  end
  return c
end

function V.syncTopHints()
  if V.ui == nil then return end
  if V.ui.topHint == nil then return end   -- 触屏设备没建顶栏提示
  -- 手柄设备（且不是触屏）：提示控件显示**手柄图标**；否则显示键位
  local padHints = (V.ui ~= nil and V.ui.padDevice == true and V.ui.touchDevice ~= true)
  local function setHint(ctl, act)
    if ctl == nil then return end
    if padHints then
      local pc = V.padCodeForAct(act)
      if pc ~= nil and Enum.ControllerKeyCode ~= nil and Enum.ControllerKeyCode[pc] ~= nil then
        pcall(function() ctl.controllerKeyCode = Enum.ControllerKeyCode[pc] end)
        return
      end
    end
    local code = V.codeForAct(act)
    if code ~= nil and Enum.KeyboardKeyCode[code] ~= nil then
      pcall(function() ctl.keyboardKeyCode = Enum.KeyboardKeyCode[code] end)
    end
  end
  if V.ui.dynHint ~= nil then
    for i = 1, #V.ui.dynHint do
      local d = V.ui.dynHint[i]
      setHint(d.c, d.act)
    end
  end
  if V.ui.topHint == nil then return end
  for i, h in ipairs(V.TOPHINTS) do
    local g = V.ui.topHint[i]
    if g ~= nil then setHint(g.cap, h.act) end
  end
  -- 重开待确认提示里的那个键也跟着走
  if view.hintCtl ~= nil and view.hintCtl[2] ~= nil then
    setHint(view.hintCtl[2], "restart")
  end
end

-- 按当前键位重新排布顶栏 8 组提示（换预设 / 手动改键后都要调一次）
function V.layoutTopHints()
  if V.ui == nil or V.ui.topHint == nil then return end
  local widths, lws, total = {}, {}, 0
  for i, h in ipairs(V.TOPHINTS) do
    local w = V.keyHintW(V.codeForAct(h.act))
    widths[i] = w
    lws[i] = h.lw or K.TOPHINT_LABEL_W
    total = total + w + 8 + lws[i] + K.TOPHINT_GAP
  end
  total = total - K.TOPHINT_GAP
  local x = K.TOPHINT_RIGHT - total
  for i, h in ipairs(V.TOPHINTS) do
    local g = V.ui.topHint[i]
    if g ~= nil then
      V.place(g.cap, x, K.TOPHINT_Y, widths[i], K.TOPHINT_H)
      V.place(g.label, x + widths[i] + 8, K.TOPHINT_Y, lws[i], K.TOPHINT_H)
      x = x + widths[i] + 8 + lws[i] + K.TOPHINT_GAP
    end
  end
end

function V.buildKeyHints(r)
  V.ui.topHint = {}
  -- ★ 触屏设备：顶栏那 8 组键盘键位提示毫无意义，直接不建（连控件都省了）
  if V.ui ~= nil and V.ui.touchDevice then
    V.ui.topHint = nil
    print("KEYHINT 顶栏跳过（触屏设备）")
    return
  end
  for i, h in ipairs(V.TOPHINTS) do
    local cap = V.kh(nil, 0, K.TOPHINT_Y, K.TOPHINT_BASE_W, K.TOPHINT_H)
    local label = V.TEXT(0, K.TOPHINT_Y, h.lw or K.TOPHINT_LABEL_W, K.TOPHINT_H,
      h.label, 15, "8f9ac4", "Left")
    V.ui.topHint[i] = { cap = cap, label = label, act = h.act }
  end
  V.syncTopHints()
  V.layoutTopHints()
  print("KEYHINT 顶栏 " .. #V.TOPHINTS .. " 个（动态排布）")
end

function V.buildView(r)
  K.root = r
  local cw, ch = game.GetUICanvasSize()
  if not cw or cw <= 1 then cw = 1600 end
  if not ch or ch <= 1 then ch = 900 end
  K.SCALE = math.min(cw / K.DESIGN_W, ch / K.DESIGN_H)
  if K.SCALE <= 0 then K.SCALE = 1 end
  print(string.format("VIEW build canvas=%.0fx%.0f scale=%.3f cell=%.1f board=%.0fx%.0f@(%.0f,%.0f)",
    cw, ch, K.SCALE, K.CELL * K.SCALE, K.BOARD_W * K.SCALE, K.BOARD_H * K.SCALE, K.BOARD_X * K.SCALE, K.BOARD_Y * K.SCALE))

  -- 模板可用性自检：真机 4 个模板（图片 / 文本框 / 按键提示 / 光标检测区域）缺任何一个，
  -- 对应控件全部返回 nil → 界面静默变空白。日志里先看到哪一行是 MISSING 就能定位。
  do
    local ids = { PF.img, PF.txt, K.KEYHINT_PREFAB, K.CURSOR_PREFAB }
    local names = { "IMG", "TXT", "KEYHINT", "CURSOR" }
    for i = 1, #ids do
      local ok, c = pcall(game.InstantiateClientUIControl, ids[i], r)
      local good = ok and c ~= nil
      print(string.format("PREFAB %s(%d) %s", names[i], ids[i], good and "ok" or "MISSING"))
      if good then
        pcall(function()
          c.name = "__probe"        -- 自检用的探针控件：隐藏，且不参与布局检查
          c:SetActive(false)
          c:SetVisible(false)
        end)
      end
    end
  end

  view.ready = false
  view.cells, view.cellShown, view.cellKey = {}, {}, {}
  view.miniOn = {}
  view.miniHold, view.miniNext = {}, {}
  view.lastScore, view.lastLevel, view.lastLines = -1, -1, -1
  view.lastHold, view.lastNext, view.lastClearKey = "\0", "\0", ""
  view.overlayText = ""
  view.clearT = 99
  view.clearA = nil
  view.clearInfo = { spin = nil, word = nil, b2b = false, combo = -1 }

  -- 页面背景 + 两个径向光斑
  V.RECT(0, 0, K.DESIGN_W, K.DESIGN_H, "070913")
  V.GLOW(230, -108, 1650, "1b2450", 96)
  V.GLOW(2016, 216, 1350, "2a1350", 80)

  -- 顶栏
  V.RECT(0, 0, K.DESIGN_W, K.TOPBAR_H, "070913", 184)
  V.RECT(0, K.TOPBAR_H - 1, K.DESIGN_W, 1, "242c4d")
  V.TEXT(16, 12, 200, 28, "方块狂潮", 19, "2ee6f6", "Left")
  V.TEXT(150, 16, 140, 20, "BLOCKFALL", 11, "8f9ac4", "Left")

  -- 棋盘
  V.RECT(K.BOARD_X - 1, K.BOARD_Y - 1, K.BOARD_W + 2, K.BOARD_H + 2, "242c4d")
  V.RECT(K.BOARD_X, K.BOARD_Y, K.BOARD_W, K.BOARD_H, "080b18")   -- 原版 #board 底色
  for i = 1, 9 do
    V.RECT(K.BOARD_X + i * K.CELL, K.BOARD_Y, 1, K.BOARD_H, "788cc8", 26)
  end
  for k = 0, 19 do
    V.RECT(K.BOARD_X, K.ROW0_Y + k * K.CELL, K.BOARD_W, 1, "788cc8", 26)
  end
  -- 顶部生成区 2.5 格：5 段 alpha 递减 + 底边 hair
  local bandH = K.CELL / 2
  local alphas = { 32, 29, 26, 23, 20 }
  for i = 1, 5 do
    V.RECT(K.BOARD_X, K.BOARD_Y + (i - 1) * bandH, K.BOARD_W, bandH, "2ee6f6", alphas[i])
  end
  V.RECT(K.BOARD_X, K.BOARD_Y + K.CELL * 2.5 - 1, K.BOARD_W, 1, "2ee6f6", 56)

  -- 棋盘格
  for rr = 0, 19 do
    for cc = 0, 9 do
      local ctl = V.RECT(K.BOARD_X + cc * K.CELL, K.ROW0_Y + rr * K.CELL, K.CELL, K.CELL, "0c1024", nil, false)
      view.cells[rr * 10 + cc + 1] = ctl
      view.cellShown[rr * 10 + cc + 1] = false
    end
  end
  -- ---------------------------------------------------------------- 描边皮肤控件池
  -- engine.js drawOutlinePiece：外轮廓 2px 内侧描边 + 上沿亮线；池子按需显示，
  -- 线段经过「连续段合并」所以实际用量远小于格子数（一块平铺四连方 = 4 段）。
  K.OUTLINE = true
  K.OL_LINE = 2          -- round(dpr*1.5)，dpr=1 → 2
  -- 用户 2026-12-14 反馈「看着不像」：块内先不做渐变，只留外圈描边（都是开关，改一行就能恢复）
  K.OL_GRADIENT = false  -- 整块 3 段纵向渐变（1.10 → 1.00 → 0.86）
  K.OL_TOPHL = false     -- 上沿内侧的白色亮线
  -- 棋盘描边段（含当前块）。垃圾行「每格」= 每格 4 段，堆高时最多 200 格 → 800 段，
  -- 所以这里预分配 520（全建在给菜单/结算遮罩**之前**，z 序永远在它们下面）。
  K.OL_EDGE_POOL = 520
  K.OL_TOP_POOL = 110    -- 棋盘上沿亮线段
  K.OL_MINI_EDGE = 84    -- NEXT/HOLD 描边段
  K.OL_MINI_TOP = 24
  view.olEdge, view.olTop = {}, {}
  for i = 1, K.OL_EDGE_POOL do
    view.olEdge[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 4, 2, "000000", 255, false)
  end
  for i = 1, K.OL_TOP_POOL do
    view.olTop[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 4, 2, "FFFFFF", 56, false)
  end
  view.olEdgeN, view.olTopN, view.olKey = 0, 0, ""
  -- ⚠ 预览的描边池必须建在 HOLD / NEXT 卡片**之后**（见下面「bagLine」那段），
  -- 否则会被卡片背景盖住 —— 用户真机反馈「NEXT / HOLD 看不到描边」就是这个原因。

  -- 场地上方两行（原版「超屏视野」默认开启）：矩阵 BUF-1 上半 + BUF-2 整行，
  -- 画在棋盘底外面，背景透明，只显示越顶的方块 / 幽灵
  local halfH = K.CELL * 0.5
  view.cellInHalf, view.cellUpHalf, view.cellUp = {}, {}, {}
  for cc = 0, 9 do
    view.cellInHalf[cc + 1] = V.RECT(K.BOARD_X + cc * K.CELL, K.BOARD_Y, K.CELL, halfH, "0c1024", nil, false)
  end
  for cc = 0, 9 do
    view.cellUpHalf[cc + 1] = V.RECT(K.BOARD_X + cc * K.CELL, K.BOARD_Y - halfH, K.CELL, halfH, "0c1024", nil, false)
    view.cellUp[cc + 1] = V.RECT(K.BOARD_X + cc * K.CELL, K.BOARD_Y - halfH - K.CELL, K.CELL, K.CELL, "0c1024", nil, false)
  end
  view.midKey, view.upKey = {}, {}

  -- 幽灵块描边池（engine.js ghostBlock）：1px 50% 内描边 + 8% 填充。
  -- 固定 16 段（最多 4 格 × 4 条边），预分配建在棋盘格 / 溢出格之后，不运行时新建。
  view.ghostEdge = {}
  for i = 1, K.GHOST_EDGE_POOL do
    view.ghostEdge[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 2, 1, "000000", 255, false)
  end
  view.ghostEdgeN = 0

  view.edge = {}
  if K.SKIN == "outline" then
    for i = 1, 200 do
      view.edge[i] = V.RECT(0, 0, K.CELL, 2, "ffffff", 56, false)
    end
  end

  -- 左栏（HOLD / 消行卡 / 本局状态）统一登记，人机对战时整体左移给攻击条让位。
  -- 原版是给场地包一层 `padding-left:14px` 把战场整体右移，这里等价地左移左栏。
  view.leftItems = {}
  local function L(c, x, y, w, h)
    if c ~= nil then view.leftItems[#view.leftItems + 1] = { c = c, x = x, y = y, w = w, h = h } end
    return c
  end
  local function Lr(x, y, w, h, hex, a, vis) return L(V.RECT(x, y, w, h, hex, a, vis), x, y, w, h) end
  local function Lt(x, y, w, h, str, size, hex, align, a)
    return L(V.TEXT(x, y, w, h, str, size, hex, align, a), x, y, w, h)
  end

  -- HOLD 卡
  Lr(K.HOLD_X - 1, K.HOLD_Y - 1, K.HOLD_W + 2, K.HOLD_H + 2, "242c4d")   -- 卡片 1px 描边
  Lr(K.HOLD_X, K.HOLD_Y, K.HOLD_W, K.HOLD_H, "12172e")
  Lt(K.HOLD_X + 10, K.HOLD_Y + 10, K.HOLD_W - 20, 15, "HOLD", 11, "8f9ac4", "Left")
  for i = 1, 16 do
    local rr, cc = math.floor((i - 1) / 4), (i - 1) % 4
    view.miniHold[i] = Lr(K.HOLD_CX + cc * K.CELL, K.HOLD_CY + rr * K.CELL, K.CELL, K.CELL, "12172e", nil, false)
  end

  -- 消行信息（从上到下：T-Spin / 行数 / B2B / Combo，靠右对齐）
  -- 原版：#clrSpin 15px #ff6fb5 字距3 / #clrLines 27px ink 字距1 / #clrB2b 18px #ffd23f /
  --      #clrCombo 是「22px 数字 + 12px COMBO」混排。千星文本框只有一种字号 → Combo 拆两个控件。
  view.tSpin = Lt(K.CLEAR_X, K.CLEAR_Y + 3, K.CLEAR_W - 4, 20, "", 15, "ff6fb5", "Right")
  view.tWord = Lt(K.CLEAR_X, K.CLEAR_Y + 25, K.CLEAR_W - 4, 34, "", 27, "e8ecff", "Right")
  view.tB2B = Lt(K.CLEAR_X, K.CLEAR_Y + 61, K.CLEAR_W - 4, 24, "", 18, "ffd23f", "Right")
  -- Combo 用**一个**控件写「N COMBO」：原版是「22px 数字 + 12px COMBO」混排，
  -- 但千星文本框只有一种字号，拆成两个控件时既拼不齐（不知道字宽）又容易被截断
  -- （实测框宽 64 只显示得下 `COM`）。单控件右对齐最稳。
  view.tCombo = Lt(K.CLEAR_X, K.CLEAR_Y + 87, K.CLEAR_W - 4, 30, "", 16, "e8ecff", "Right")

  -- 全消演出（engine.js:3132）：场地正中弹「ALL / CLEAR」两行大字（font-size = cell*2.15、
  -- line-height .92、白色），常显 1.3 秒后 0.5 秒淡出。原版是把 CLEAR 词留在消行卡里、
  -- 这里**不往消行词后面拼 PC**。
  K.ALLCLEAR_FONT = K.CELL * 2.15
  K.ALLCLEAR_GAP = K.ALLCLEAR_FONT * 0.92
  local acCy = K.BOARD_Y + K.BOARD_H / 2
  view.acA = V.TEXT(K.BOARD_X, acCy - K.ALLCLEAR_GAP - K.ALLCLEAR_FONT / 2,
    K.BOARD_W, K.ALLCLEAR_FONT, "ALL", K.ALLCLEAR_FONT, "ffffff", "Middle", 0)
  view.acB = V.TEXT(K.BOARD_X, acCy - K.ALLCLEAR_FONT / 2,
    K.BOARD_W, K.ALLCLEAR_FONT, "CLEAR", K.ALLCLEAR_FONT, "ffffff", "Middle", 0)
  view.acT = nil
  view.acAlpha = nil

  -- 本局状态卡
  Lr(K.HUD_X - 1, K.HUD_Y - 1, K.HUD_W + 2, K.HUD_H + 2, "242c4d")
  Lr(K.HUD_X, K.HUD_Y, K.HUD_W, K.HUD_H, "12172e")
  -- 字号下限 16（见 V.fs），所以标题 / 八行的行距按 16 号重排：
  -- 标题 6..34，八行从 36 起、步进 21 → 最后一行 183..207，卡高 218 放得下
  Lt(K.HUD_X + 10, K.HUD_Y + 6, K.HUD_W - 20, 18, "本局状态", 12, "8f9ac4", "Left")
  local rows = { "模式", "得分", "消行", "等级", "速度", "PPS", "用时", "胜场" }
  view.hudVal = {}
  for i, name in ipairs(rows) do
    local y = K.HUD_Y + 36 + (i - 1) * 21
    -- 值框给满卡片内宽（196）：16 号的 "1000ms/格" 实测约 103px，框宽 112 时
    -- 扣掉左右各 5px 内边距只剩 102px，正好差 1px 把「格」切掉。
    -- 标签是 2 个汉字（32px），70 够用。
    Lt(K.HUD_X + 10, y, 70, 24, name, 14, "e8ecff", "Left")
    view.hudVal[i] = Lt(K.HUD_X + 8, y, K.HUD_W - 16, 24, "", 14, "2ee6f6", "Right")
  end

  -- NEXT 卡
  V.RECT(K.NEXT_X - 1, K.NEXT_Y - 1, K.NEXT_W + 2, K.NEXT_H + 2, "242c4d")
  V.RECT(K.NEXT_X, K.NEXT_Y, K.NEXT_W, K.NEXT_H, "12172e")
  V.TEXT(K.NEXT_X + 10, K.NEXT_Y + 10, K.NEXT_W - 20, 15, "NEXT", 11, "8f9ac4", "Left")
  for slot = 1, 5 do
    local sy = K.NEXT_CY + (slot - 1) * K.SLOT_PITCH
    for i = 1, 16 do
      local rr, cc = math.floor((i - 1) / 4), (i - 1) % 4
      view.miniNext[(slot - 1) * 16 + i] = V.RECT(K.NEXT_CX + cc * K.CELL, sy + rr * K.CELL, K.CELL, K.CELL, "12172e", nil, false)
    end
  end
  view.bagLine = {}
  for i = 1, 4 do
    view.bagLine[i] = V.RECT(K.NEXT_CX, K.NEXT_CY + i * K.SLOT_PITCH - K.SLOT_GAP / 2, K.NEXT_CANVAS_W, 1, "8f9ac4", 140, false)
  end

  -- 预览（HOLD / NEXT）的描边池：**建在卡片之后**，才不会被卡片背景压住
  view.olMe, view.olMt = {}, {}
  for i = 1, K.OL_MINI_EDGE do view.olMe[i] = V.RECT(0, 0, 4, 2, "000000", 255, false) end
  for i = 1, K.OL_MINI_TOP do view.olMt[i] = V.RECT(0, 0, 4, 2, "FFFFFF", 56, false) end
  view.olMeN, view.olMtN = 0, 0

  -- 对手场地（人机对战）：放在右栏之外的空区，10×20 小棋盘 + 标题 / 数据行。
  -- 不参与玩家侧布局，所以不会影响单人模式的任何坐标。
  K.BOT_CELL = 40
  K.BOT_W, K.BOT_H = K.BOT_CELL * 10, K.BOT_CELL * 20
  K.BOT_X = 1480
  K.BOT_Y = 96
  V.ui.botCtl = {}
  local BC = V.ui.botCtl
  BC[#BC + 1] = V.RECT(K.BOT_X - 6, K.BOT_Y - 38, K.BOT_W + 12, K.BOT_H + 38 + 44, "242c4d")
  BC[#BC + 1] = V.RECT(K.BOT_X - 5, K.BOT_Y - 37, K.BOT_W + 10, K.BOT_H + 38 + 42, "12172e")
  BC[#BC + 1] = V.RECT(K.BOT_X, K.BOT_Y, K.BOT_W, K.BOT_H, "080b18")
  view.botLabel = V.TEXT(K.BOT_X, K.BOT_Y - 32, K.BOT_W, 26, "对手", 16, "8f9ac4", "Left")
  view.botInfo = V.TEXT(K.BOT_X, K.BOT_Y + K.BOT_H + 10, K.BOT_W, 24, "", 16, "2ee6f6", "Left")
  BC[#BC + 1] = view.botLabel
  BC[#BC + 1] = view.botInfo
  view.botCells, view.botKey = {}, {}
  for r = 0, 19 do
    for c = 0, 9 do
      local ctl = V.RECT(K.BOT_X + c * K.BOT_CELL, K.BOT_Y + r * K.BOT_CELL,
        K.BOT_CELL, K.BOT_CELL, "080b18", nil, false)
      view.botCells[r * 10 + c + 1] = ctl
      BC[#BC + 1] = ctl
    end
  end
  V.showBotPanel(false)

  -- 对手攻击条（engine.js botAtkBar）：贴在对手场地左侧，口同玩家条
  K.BOT_ATK_W = 14
  K.BOT_ATK_X = K.BOT_X - 20
  view.botAtkBg = V.RECT(K.BOT_ATK_X, K.BOT_Y, K.BOT_ATK_W, K.BOT_H, "ffffff", 13, false)
  view.botAtkWave, view.botAtkKey = {}, {}
  for i = 1, 24 do
    view.botAtkWave[i] = V.RECT(K.BOT_ATK_X, K.BOT_Y, K.BOT_ATK_W, 1, "ff5c7a", 217, false)
  end
  V.ui.botCtl[#V.ui.botCtl + 1] = view.botAtkBg   -- 跟着对手面板一起隐藏

  -- 攻击条（人机对战 / 反噬 / 核弹）：贴在场地左边缘外侧，从场地底边往上按「每行 = 1 格」堆，
  -- 奇数波 #ff5c7a / 偶数波 #ff965a、顶部留 1px 分隔（engine.js drawAtkBar 同口径）。
  K.ATK_W = 16
  K.ATK_X = K.BOARD_X - 26
  -- 攻击条底板：整条场地高度、5% 白（engine.js drawAtkBar 的 fillStyle rgba(255,255,255,.05)）
  view.atkBg = V.RECT(K.ATK_X, K.BOARD_Y, K.ATK_W, K.BOARD_H, "ffffff", 13, false)
  view.atkWave = {}
  for i = 1, 24 do
    view.atkWave[i] = V.RECT(K.ATK_X, K.BOARD_Y, K.ATK_W, 1, "ff5c7a", 217, false)
  end
  view.atkSig = nil
  K.LEFT_DX = 0   -- 左栏整体偏移（人机对战时 -26，给攻击条让位）

  -- 垃圾行抬升预览（engine.js drawGarbagePreview）：按「抬升后每列顶部」画阶梯虚线。
  -- 千星画不了矢量虚线，用「每列 5 段水平短划 + 列间竖向短划」近似（短划 = 空隙等长）。
  view.gpSeg = {}
  -- 横向段数由「格宽 / 8px」算（48px 格 → 6 段，和原版 4/4 完全一致）；
  -- 竖向给一个**总预算** 240 段（≈30 行 4/4，通常够一到两个高落差列铺满；
  -- 预算用完只拉大间隔，不拉长短划 —— 短划永远 4px）
  K.GP_VBUDGET = 240
  K.GP_HSEG = math.max(1, math.floor(K.CELL / 8 + 0.001))
  K.GP_COLOR = "80848c"    -- engine.js GP_COLOR  rgb(128,132,140)
  K.GP_WARN = "eb465a"     -- engine.js GP_WARN_COLOR  rgb(235,70,90)
  for i = 1, COLS * K.GP_HSEG + K.GP_VBUDGET do
    view.gpSeg[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 4, 2, K.GP_COLOR, 235, false)
  end
  -- 方块阻挡预警（engine.js blockWarn ①）：maxH + G ≥ 17 时在「预测生成位」每格画 ❌。
  -- 用**两条旋转 45° 的细矩形**画（千星控件支持 SetLocalRotation），
  -- 和原版 bwStrokeX 一样是两条对角线（线宽 = 10% 格宽、端点内缩 20%），比叉图资源更可控。
  -- 每格 2 条，一块 4 格 → 8 个控件；对手面板同样 8 个。
  K.BW_X_LINE = 0.10     -- 线宽 = 10% 格宽（engine.js bwStyleX）
  K.BW_X_INSET = 0.20    -- 端点内缩 = 20% 格宽（engine.js bwStrokeX 的 pad）
  view.bwCell = V.bwCrossPool()
  -- 场地 / HOLD / 对手场地的红色外发光（engine.js 是 box-shadow，这里用 3 层描边近似：
  -- 近处浓、远处淡，观感接近原版 0 0 22px 6px / 0 0 46px 16px 的两层光晕）
  K.BW_GLOW = { { 3, 235 }, { 9, 120 }, { 16, 55 } }
  view.warnEdge = V.bwGlowPool()
  view.holdWarn = V.bwGlowPool()
  view.botWarn = V.bwGlowPool()
  -- 对手面板的垃圾预览线（engine.js 对右场地同样调用 drawGarbagePreview）：
  -- 面板格子小，横向 3 段、竖向最多 4 段就够
  view.botGpSeg = {}
  K.BOT_GP_HSEG = math.max(1, math.floor(K.BOT_CELL / 8 + 0.001))   -- 40px → 5 段
  K.BOT_GP_VBUDGET = 96                                             -- 面板小，≈12 行 4/4
  for i = 1, COLS * K.BOT_GP_HSEG + K.BOT_GP_VBUDGET do
    view.botGpSeg[i] = V.RECT(K.BOT_X, K.BOT_Y, 4, 2, K.GP_COLOR, 235, false)
  end
  view.botCross = V.bwCrossPool()
  view.gpLast = nil
  view.bwLast = nil
  K.BW_DANGER_ROWS = 17         -- engine.js BW_DANGER_ROWS
  K.FIELD_TOP_ROW = BUF - 0.5   -- 场地顶对应的矩阵行（可见区 20.5 行 = 20 + 半格缓冲）
  -- ❌ 的线宽 / 端点内缩见上面的 K.BW_X_LINE / K.BW_X_INSET（原版口径）：
  -- 48px 格 → 线宽 5px、每条对角线长 (48-2*10)*1.414 ≈ 39.6px，两条拼成一个 ❌。

  -- 重开待确认提示（原版是场地顶部 14% 处的 toast：「再按一次 R 重开本局（2 秒内）」）
  -- 键名用「按键提示」控件显示，不写死文字
  do
    -- 字号下限 16（见 V.fs）+ 文本框左右各约 5px 内边距：
    -- 「再按一次」需 ~76、「重开本局（2 秒内）」需 ~159，各留余量
    local w1, w2, w3, gap = 88, 58, 180, 8
    local total = w1 + gap + w2 + gap + w3
    local x = K.BOARD_X + (K.BOARD_W - total) / 2
    local y = K.BOARD_Y + K.BOARD_H * 0.06
    view.hintCtl = {}
    view.hintCtl[1] = V.TEXT(x, y, w1, 44, "再按一次", 16, "e8ecff", "Left")
    view.hintCtl[2] = V.kh(nil, x + w1 + gap, y, w2, 44, V.codeForAct("restart"))
    view.hintCtl[3] = V.TEXT(x + w1 + gap + w2 + gap, y, w3, 44, "重开本局（2 秒内）", 16, "e8ecff", "Left")
    for i = 1, #view.hintCtl do
      if view.hintCtl[i] ~= nil then pcall(function() view.hintCtl[i]:SetVisible(false) end) end
    end
    view.hintOn = false
  end

  -- 操作反馈（撤销 / 重做）：场地中上方闪一行字，600ms 后消失。
  -- 撤销后这一块会回到生成位，但光看棋盘容易以为「没反应」，所以给一个明确提示。
  view.actionTipCtl = V.TEXT(K.BOARD_X, K.BOARD_Y + K.BOARD_H * 0.16, K.BOARD_W, 40,
    "", 22, "2ee6f6", "Middle", 0)
  view.actionTipT = 0
  view.actionTip = function(text)
    if view.actionTipCtl == nil then return end
    V.setText(view.actionTipCtl, text, "2ee6f6", 255)
    view.actionTipT = 0.6
  end

  V.buildKeyHints(r)
  -- 预警 / 预览控件提到最上层：原版这些东西画在「盖住顶栏」的场地画布上，
  -- 千星里靠 z 序等价 —— 顶栏按键提示是后建的，不抬的话会把场地上方的 ❌ 盖住。
  V.raiseWarn()

  view.ready = true
  print(string.format("VIEW ready cells=%d edge=%d hold=%d next=%d",
    #view.cells, #(view.edge or {}), #view.miniHold, #view.miniNext))
end

-- ---------------------------------------------------------------- 格子渲染
function V.hideMini(list)
  for i = 1, #list do
    local c = list[i]
    if c and view.miniOn[c] then
      pcall(function() c:SetVisible(false) end)
      view.miniOn[c] = false
    end
  end
end

function V.renderMini(list, ptype, bx, by, bw, bh, alpha, slot)
  V.hideMini(list)
  -- 先清掉这个 slot 上一帧的描边（重开局时 ptype 会变成 nil，早退就漏清 → 残留上一局的框）
  if slot ~= nil and view.olMe ~= nil then
    local eb, tb = (slot - 1) * 14, (slot - 1) * 4
    for i = eb + 1, eb + 14 do
      local c = view.olMe[i]
      if c ~= nil then pcall(function() c:SetVisible(false) end) end
    end
    for i = tb + 1, tb + 4 do
      local c = view.olMt[i]
      if c ~= nil then pcall(function() c:SetVisible(false) end) end
    end
  end
  if not ptype then return end
  local st = SHAPES[ptype] and SHAPES[ptype][0]
  if not st then return end
  local minr, maxr, minc, maxc = 99, -99, 99, -99
  for _, p in ipairs(st.cells) do
    if p[1] < minr then minr = p[1] end
    if p[1] > maxr then maxr = p[1] end
    if p[2] < minc then minc = p[2] end
    if p[2] > maxc then maxc = p[2] end
  end
  local pw = (maxc - minc + 1) * K.CELL
  local ph = (maxr - minr + 1) * K.CELL
  local ox = bx + (bw - pw) / 2
  local oy = by + (bh - ph) / 2
  local hex = COLOR_HEX[ptype] or COLOR_HEX.G
  for _, p in ipairs(st.cells) do
    local rr, cc = p[1] - minr, p[2] - minc
    local ctl = list[rr * 4 + cc + 1]
    if ctl then
      local l, t, r, b = V.snapRect(ox + cc * K.CELL, oy + rr * K.CELL, K.CELL, K.CELL)
      pcall(function()
        ctl:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
        ctl:SetSizeDelta(r - l, b - t)
        ctl.imageColor = V.col(hex, alpha)
        ctl:SetVisible(true)
      end)
      view.miniOn[ctl] = true
    end
  end
  -- 描边皮肤：预览块也画外轮廓 + 上沿亮线（每个 slot 用固定的一段池子）
    if K.OUTLINE ~= false and tune.outline ~= false and slot ~= nil then
    local cells2, set2 = {}, {}
    for _, p in ipairs(st.cells) do
      local rr, cc = p[1] - minr, p[2] - minc
      cells2[#cells2 + 1] = { rr, cc }
      set2[rr * 4 + cc] = true
    end
    local eb, tb = (slot - 1) * 14, (slot - 1) * 4
    -- 预览描边跟着格子一起变暗（HOLD 不可用时 alpha=89；以前描边恒 255，用户反馈「没变暗」）
    local stE = { pool = view.olMe, n = eb, cap = eb + 14, alpha = alpha }
    local stT = { pool = view.olMt, n = tb, cap = tb + 4, alpha = 56 }
    V.olEmit(set2, cells2, 4, ox, oy, K.CELL, hex, K.OL_LINE, stE, stT, true)
    for i = stE.n + 1, eb + 14 do
      local c = view.olMe[i]
      if c ~= nil then pcall(function() c:SetVisible(false) end) end
    end
    for i = stT.n + 1, tb + 4 do
      local c = view.olMt[i]
      if c ~= nil then pcall(function() c:SetVisible(false) end) end
    end
  end
end

function V.miniSlice(list, slot)
  local out = {}
  for i = 1, 16 do out[i] = list[(slot - 1) * 16 + i] end
  return out
end

-- ---------------------------------------------------------------- 描边皮肤（engine.js drawOutlinePiece）
-- 颜色明暗：原版 shadeHex(hex, f) —— 每个通道乘 f 再夹到 0..255
function V.shadeHex(hex, f)
  local r = tonumber(hex:sub(1, 2), 16) or 0
  local g = tonumber(hex:sub(3, 4), 16) or 0
  local b = tonumber(hex:sub(5, 6), 16) or 0
  local function c(v)
    local x = math.floor(v * f + 0.5)
    if x < 0 then x = 0 elseif x > 255 then x = 255 end
    return x
  end
  return string.format("%02x%02x%02x", c(r), c(g), c(b))
end

-- 把一个「连续段」画成一条描边（h=true 横段 / false 竖段）
local function olPut(pool, st, x, y, w, h, hex)
  st.n = st.n + 1
  if st.n > st.cap then return end
  local ctl = pool[st.n]
  if ctl == nil then return end
  V.place(ctl, x, y, math.max(1, w), math.max(1, h))
  pcall(function()
    ctl.imageColor = V.col(hex, st.alpha or 255)
    ctl:SetVisible(true)
  end)
end

-- 把一组格子（set[k]=true, k=rr*stride+cc；list={{rr,cc},...}）的**外轮廓**拆成
-- 合并后的横段/竖段，写进 stE（描边）与 stT（上沿亮线）。
-- ox/oy = 第 0 行/第 0 列的左上角设计坐标；cell = 格宽；t = 线宽
function V.olEmit(set, list, stride, ox, oy, cell, hex, t, stE, stT, inside)
  local n = #list
  if n == 0 then return end
  -- ★ 全部用**设计坐标**（1920×1080 的 1:1 屏幕像素）算，再用 V.placeRaw 直接交出去，
  --   不吸附画布像素（画布 1600×900 时吸附会让 2px 线在屏幕上变成 2~3px 抖动）。
  local td = t or K.OL_LINE
  local EL, ET, ER, EB = {}, {}, {}, {}
  for i = 1, n do
    local rr, cc = list[i][1], list[i][2]
    local k = rr * stride + cc
    EL[k] = ox + cc * cell
    ET[k] = oy + rr * cell
    ER[k] = ox + (cc + 1) * cell
    EB[k] = oy + (rr + 1) * cell
  end
  local function put(x, y, w, h, hex2, alpha)
    local st = (hex2 ~= nil) and stT or stE
    local pool = (hex2 ~= nil) and stT.pool or stE.pool
    st.n = st.n + 1
    if st.n > st.cap then
      if st.grow then
        local c = V.RECT(0, 0, 4, 2, "000000", 255, false)
        if c ~= nil then
          pool[#pool + 1] = c
          st.cap = #pool
        end
      end
      if st.n > st.cap then return end
    end
    local ctl = pool[st.n]
    if ctl == nil then return end
    V.placeRaw(ctl, x, y, math.max(1, w), math.max(1, h))
    pcall(function()
      ctl.imageColor = V.col(hex2 or st.hex, alpha or st.alpha or 255)
      ctl:SetVisible(true)
    end)
  end
  stE.hex = V.shadeHex(hex, 0.52)
  local topR, botR, leftC, rightC = {}, {}, {}, {}
  for i = 1, n do
    local rr, cc = list[i][1], list[i][2]
    if not set[(rr - 1) * stride + cc] then
      topR[rr] = topR[rr] or {}; local a = topR[rr]; a[#a + 1] = cc
    end
    if not set[(rr + 1) * stride + cc] then
      botR[rr] = botR[rr] or {}; local a = botR[rr]; a[#a + 1] = cc
    end
    if not set[rr * stride + (cc - 1)] then
      leftC[cc] = leftC[cc] or {}; local a = leftC[cc]; a[#a + 1] = rr
    end
    if not set[rr * stride + (cc + 1)] then
      rightC[cc] = rightC[cc] or {}; local a = rightC[cc]; a[#a + 1] = rr
    end
  end
  local function mergeList(a)
    table.sort(a)
    local out = {}
    local i = 1
    while i <= #a do
      local st0, v = a[i], a[i]
      while i + 1 <= #a and a[i + 1] == v + 1 do i = i + 1; v = a[i] end
      out[#out + 1] = { st0, v }
      i = i + 1
    end
    return out
  end
  local straddle = (inside and 0 or 1)
  local function hRun(mapR, isTop)
    for rr, cols in pairs(mapR) do
      local runs = mergeList(cols)
      for _, seg in ipairs(runs) do
        local c0, c1 = seg[1], seg[2]
        local k0, k1 = rr * stride + c0, rr * stride + c1
        local x, x2 = EL[k0], ER[k1]
        local y, y2 = ET[k0], EB[k0]
        local w = x2 - x
        if isTop then
          put(x, y, w, td, nil, nil)
          if K.OL_TOPHL ~= false and w > td * 2 then
            put(x + td, y + td, w - td * 2, td, "ffffff", 56)
          end
        else
          put(x, y2 - td + straddle, w, td, nil, nil)
        end
      end
    end
  end
  local function vRun(mapC, isLeft)
    for cc, rows in pairs(mapC) do
      local runs = mergeList(rows)
      for _, seg in ipairs(runs) do
        local r0, r1 = seg[1], seg[2]
        local k0, k1 = r0 * stride + cc, r1 * stride + cc
        local y, y2 = ET[k0], EB[k1]
        local h = y2 - y
        if isLeft then
          put(EL[k0], y, td, h, nil, nil)
        else
          put(ER[k0] - td + straddle, y, td, h, nil, nil)
        end
      end
    end
  end
  hRun(topR, true)
  hRun(botR, false)
  vRun(leftC, true)
  vRun(rightC, false)
end

-- 棋盘描边：按 cd.id 分组（固定块一块四连方一组；当前块 -2 单独一组），
-- 顺便把每格按「在组包围盒里的行位置」染成 3 段渐变的某一档。
function V.syncOutline(wantHex, wantAlpha, wantPiece)
  -- 不再按需增长（运行时 InstantiateClientUIControl 很慢，而且新控件会排到菜单/结算遮罩之后）
  local stE = { pool = view.olEdge, n = 0, cap = K.OL_EDGE_POOL }
  local stT = { pool = view.olTop, n = 0, cap = K.OL_TOP_POOL, alpha = 56 }
  if K.OUTLINE ~= false and tune.outline ~= false then
    local groups, order = {}, {}
    for i = 1, 200 do
      local pc = wantPiece[i]
      if pc ~= nil and pc ~= -3 and pc ~= -1 and pc ~= -99 and wantAlpha[i] == 255 then
        local g = groups[pc]
        if g == nil then
          g = { cells = {}, n = 0, minR = 99, maxR = -1, hex = wantHex[i] }
          groups[pc] = g
          order[#order + 1] = g
        end
        local rr = (i - 1) // 10
        local cc = (i - 1) % 10
        g.n = g.n + 1
        g.cells[g.n] = { rr, cc }
        if rr < g.minR then g.minR = rr end
        if rr > g.maxR then g.maxR = rr end
      end
    end
    -- ★ 场地上方（超屏视野，矩阵 BUF-2 / BUF-1）：这些格子不在 wantHex 里，但当前块经过时
    -- 会被画在「20 行之外」的溢出控件上 —— 也要进描边组，否则上面那截没有描边（用户反馈）
    -- ① 固定块（放置到 20 行以外）：按 cell.id 分组，和可见区同口径
    for rr = -2, -1 do
      local row = board[BUF + rr + 1]
      if row ~= nil then
        for cc = 0, 9 do
          local cell = row[cc + 1]
          if cell ~= 0 and cell ~= nil then
            local id = cell.id or 0
            if id ~= -99 then
              local g = groups[id]
              if g == nil then
                g = { cells = {}, n = 0, minR = 99, maxR = -1,
                      hex = COLOR_HEX[cell.t] or COLOR_HEX.G }
                groups[id] = g
                order[#order + 1] = g
              end
              g.n = g.n + 1
              g.cells[g.n] = { rr, cc }
              if rr < g.minR then g.minR = rr end
              if rr > g.maxR then g.maxR = rr end
            end
          end
        end
      end
    end
    -- ② 当前块（掉落中）在 20 行以外的部分
    if cur ~= nil then
      local g2 = groups[-2]
      if g2 == nil then
        g2 = { cells = {}, n = 0, minR = 99, maxR = -1, hex = COLOR_HEX[cur.type] or COLOR_HEX.G }
        groups[-2] = g2
        order[#order + 1] = g2
      end
      for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, cur.y)) do
        local cc, r = p[1], p[2]
        if r < BUF and r >= BUF - 2 and cc >= 0 and cc < 10 then
          g2.n = g2.n + 1
          g2.cells[g2.n] = { r - BUF, cc }
        end
      end
    end
    for _, g in ipairs(order) do
      local span = math.max(1, g.maxR - g.minR)
      local hex0 = g.hex
      local set = {}
      for i = 1, g.n do set[g.cells[i][1] * 10 + g.cells[i][2]] = true end
      -- ① 纵向 3 段渐变：按格中心在包围盒里的位置取档（K.OL_GRADIENT 关掉就保持纯色）
      if K.OL_GRADIENT then
        for i = 1, g.n do
          local rr, cc = g.cells[i][1], g.cells[i][2]
          if rr >= 0 then                       -- 溢出格没有 wantHex，不染色（描边照画）
            local k = (rr - g.minR) / span
            local f
            if k <= 0.45 then
              f = 1.10 + (1.00 - 1.10) * (k / 0.45)
            else
              f = 1.00 + (0.86 - 1.00) * ((k - 0.45) / 0.55)
            end
            wantHex[rr * 10 + cc + 1] = V.shadeHex(hex0, f)
          end
        end
      end
      -- ②③ 外轮廓描边 + 上沿亮线
      V.olEmit(set, g.cells, 10, K.BOARD_X, K.ROW0_Y, K.CELL, hex0, K.OL_LINE, stE, stT)
    end
  end
  -- 数量变少时把多出来的隐藏掉（增量：只扫「上一帧用到、这一帧没用」的一段）
  for i = stE.n + 1, view.olEdgeN do
    local c = view.olEdge[i]
    if c ~= nil then pcall(function() c:SetVisible(false) end) end
  end
  for i = stT.n + 1, view.olTopN do
    local c = view.olTop[i]
    if c ~= nil then pcall(function() c:SetVisible(false) end) end
  end
  view.olEdgeN, view.olTopN = math.min(stE.n, stE.cap), math.min(stT.n, stT.cap)
end

-- 幽灵块描边（engine.js ghostBlock）：每格四边各一条 1px（设备像素）50% 线，
-- 线心内缩半像素、贴着格子内侧 —— 与 canvas strokeRect(g+dpr, h+dpr, w-2dpr, h-2dpr) 同几何。
-- cells = { { rr, cc }, ... }，rr 可以是 -2 / -1（超屏视野的两行）。固定池，不运行时新建。
function V.syncGhostEdges(cells)
  local used = 0
  local D = K.SCALE or 1
  local lw = 1 / D
  local half = 0.5 / D
  local hex = (cur ~= nil and COLOR_HEX[cur.type]) or COLOR_HEX.I
  local function put(x, y, w, h)
    used = used + 1
    local ctl = view.ghostEdge ~= nil and view.ghostEdge[used] or nil
    if ctl == nil then return end
    V.placeRaw(ctl, x, y, math.max(lw, w), math.max(lw, h))
    pcall(function()
      ctl.imageColor = V.col(hex, K.GHOST_LINE_ALPHA)
      ctl:SetVisible(true)
    end)
  end
  if cells ~= nil then
    for i = 1, #cells do
      local rr, cc = cells[i][1], cells[i][2]
      local x = K.BOARD_X + cc * K.CELL + half
      local y = K.ROW0_Y + rr * K.CELL + half
      local len = K.CELL - 2 * half
      put(x, y, len, lw)                      -- 上
      put(x, y + len - lw, len, lw)           -- 下
      put(x, y, lw, len)                      -- 左
      put(x + len - lw, y, lw, len)           -- 右
    end
  end
  for i = used + 1, view.ghostEdgeN or 0 do
    local ctl = view.ghostEdge[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end
  view.ghostEdgeN = math.min(used, K.GHOST_EDGE_POOL)
end

-- ---------------------------------------------------------------- refresh

-- 对手面板：显示 / 隐藏（人机对战才显示）
-- 左栏整体左移（人机对战时给攻击条让位）：所有左栏控件按登记的设计坐标重新摆一次
function V.shiftLeft(dx)
  if view.leftItems == nil then return end
  K.LEFT_DX = dx or 0
  for i = 1, #view.leftItems do
    local it = view.leftItems[i]
    V.place(it.c, it.x + K.LEFT_DX, it.y, it.w, it.h)
  end
  -- HOLD 迷你格是逐帧重摆的，要让它跟着偏移
  if view.lastHold ~= nil then view.lastHold = nil end   -- 强制下一帧重画
end

function V.showBotPanel(on)
  local list = V.ui and V.ui.botCtl
  if list == nil then return end
  for i = 1, #list do
    local c = list[i]
    if c ~= nil then pcall(function() c:SetVisible(on and true or false) end) end
  end
  V.ui.botShown = on and true or false
  if view.botAtkKey ~= nil then view.botAtkKey.sig = nil end   -- 重开/重进时强制重画
end

-- 垃圾行抬升预览 + 方块阻挡预警
-- 判定全部来自 game.lua 第 7.9 节（与 engine.js 逐字段差分：tests/warn_diff_test.lua），
-- 这里只负责「把结果摆到控件上」。两个功能各有独立开关（engine.js DEFAULT_TUNE 同义）：
--   tune.garbagePreview → 阶梯虚线；tune.blockWarn → 生成位 ❌ / HOLD 红框 / 场地红框。
K.VIS_ROWS = 20.5

-- 「行」→ 设计像素：0 = 场地可见顶（矩阵行 19.5），负数 = 场地顶之上
function V.gpY(rowY) return K.BOARD_Y + (rowY or 0) * K.CELL end

-- 红发光控件池：每层 4 条边（上 / 下 / 左 / 右）
function V.bwGlowPool()
  local pool = {}
  for _, g in ipairs(K.BW_GLOW) do
    local t = g[1]
    pool[#pool + 1] = V.RECT(0, 0, 10, t, "ff4056", g[2], false)
    pool[#pool + 1] = V.RECT(0, 0, 10, t, "ff4056", g[2], false)
    pool[#pool + 1] = V.RECT(0, 0, t, 10, "ff4056", g[2], false)
    pool[#pool + 1] = V.RECT(0, 0, t, 10, "ff4056", g[2], false)
  end
  return pool
end

-- 把发光池摆到矩形外面（不放里面：原版是 box-shadow，只往外扩）
function V.placeGlow(pool, x, y, w, h)
  if pool == nil or K.BW_GLOW == nil then return end
  local i = 1
  for _, g in ipairs(K.BW_GLOW) do
    local t = g[1]
    V.place(pool[i], x - t, y - t, w + t * 2, t)
    V.place(pool[i + 1], x - t, y + h, w + t * 2, t)
    V.place(pool[i + 2], x - t, y, t, h)
    V.place(pool[i + 3], x + w, y, t, h)
    i = i + 4
  end
end

function V.showGlow(pool, on)
  if pool == nil then return end
  for i = 1, #pool do
    local c = pool[i]
    if c ~= nil then pcall(function() c:SetVisible(on and true or false) end) end
  end
end

-- ---------------------------------------------------------------- ❌（两条对角线）
-- engine.js bwStrokeX / bwStyleX：每格两条对角线，线宽 = 10% 格宽、端点内缩 20% 格宽。
-- 千星控件可以用 SetLocalRotation 旋转，所以不再用「叉图资源」（那个带透明边，看起来偏小）。
-- 一块 4 格 → 8 个控件（每格 2 条）。
function V.bwCrossPool()
  local pool = {}
  for i = 1, 8 do
    local c = V.RECT(0, 0, 10, 4, "ff4056", 235, false)
    if c ~= nil then
      -- 交替 +45 / -45：第 1、2 条 = 一格的「\」和「/」
      pcall(function() c:SetLocalRotation(0, 0, (i % 2 == 1) and 45 or -45) end)
    end
    pool[i] = c
  end
  return pool
end

-- 在一格里摆 ❌：pool 从 base+1 开始用 2 个控件，返回新的 base
function V.placeCross(pool, base, cell, left, top, hex, alpha)
  if pool == nil then return base end
  local inset = math.floor(cell * K.BW_X_INSET + 0.5)
  local len = (cell - inset * 2) * 1.4142          -- 两条对角线的长度
  local w = math.max(2, math.floor(cell * K.BW_X_LINE + 0.5))
  local cx, cy = left + cell / 2, top + cell / 2
  for k = 0, 1 do
    local ctl = pool[base + 1 + k]
    if ctl ~= nil then
      V.place(ctl, cx - len / 2, cy - w / 2, len, w)
      pcall(function()
        ctl.imageColor = V.col(hex or "ff4056", alpha or 235)
        ctl:SetLocalRotation(0, 0, (k == 0) and 45 or -45)
        ctl:SetVisible(true)
      end)
    end
  end
  return base + 2
end

-- 把预警 / 预览控件提到最上层（等价于原版「场地画布盖在顶栏上面」的层级）
function V.raiseWarn()
    local pools = { view.gpSeg, view.botGpSeg, view.bwCell, view.botCross,
                    view.warnEdge, view.holdWarn, view.botWarn,
                    -- 描边池要在所有卡片/HOLD/NEXT 面板之后创建才压得住，否则预览的描边会被卡片盖掉
                    view.olEdge, view.olTop, view.olMe, view.olMt }
  for i = 1, #pools do
    local pool = pools[i]
    if pool ~= nil then
      for j = 1, #pool do
        local c = pool[j]
        if c ~= nil then pcall(function() c:SetAsLastSibling() end) end
      end
    end
  end
end

-- ---------------------------------------------------------------- 垃圾行抬升预览
-- 阶梯虚线（engine.js drawGarbagePreview / gpFillSteps）：在 (x0, yTop) 起、cell 大小的场地里，
-- 按每列「抬升后的顶部」画水平短划 + 列间竖向短划。返回占用了多少个控件。
--   rows : 该场地的可见行数（玩家 20.5 / 对手面板 20，面板没有半格缓冲）
--   vbudget : 竖向短划**总预算**：跨得高的列先按 4/4 铺满，预算用完才拉大间隔（短划始终 4px）
-- 对齐原版：线宽 1px、短划 4px + 空隙 4px（与格宽无关，按格子左/上边逐格起算，
-- 所以「垂直时每格都单独绘制」）。画得下就画到场地外（只夹画布上边界 0）。
K.GP_DASH_PX = 4      -- engine.js GP_DASH_CSS
K.GP_LINE_PX = 1      -- engine.js GP_LINE_CSS
function V.gpSteps(pool, x0, yTop, cell, rows, m, hex, vbudget)
  if pool == nil or m == nil then return 0 end
  local idx = 0
  local td = K.GP_LINE_PX                 -- 1 设计px = 屏幕 1px（V.placeRaw 直出，不吸附画布像素）
  local dash, period = K.GP_DASH_PX, K.GP_DASH_PX * 2
  local nH = math.max(1, math.floor(cell / period + 0.001))   -- 一格能放几段（48px → 6 段）
  local function put(x, y, w, h)
    idx = idx + 1
    local ctl = pool[idx]
    if ctl ~= nil then
      V.placeRaw(ctl, math.floor(x + 0.5), math.floor(y + 0.5),
        math.max(1, math.floor(w + 0.5)), math.max(1, math.floor(h + 0.5)))
      pcall(function() ctl.imageColor = V.col(hex, 235); ctl:SetVisible(true) end)
    end
  end
  local ys = {}
  for c = 0, COLS - 1 do
    local y = yTop + (rows - (m.heights[c] or 0) - m.G) * cell
    ys[c] = math.max(0, y)
  end
  -- 水平：从每格左边起 4px 短划 + 4px 空隙，逐格重新起算（原版 gpFillDashH 同口径）
  for c = 0, COLS - 1 do
    local y, x = ys[c], x0 + c * cell
    for k = 0, nH - 1 do put(x + k * period, y, dash, td) end
  end
  -- 竖向：从高的一列顶部往下按 4/4 排（= 原版 gpFillDashV）；总预算用完只增大间隔，短划始终 4px
  local vleft = math.max(0, math.floor(vbudget or 0))
  for c = 0, COLS - 2 do
    local y0, y1 = ys[c], ys[c + 1]
    if math.abs(y1 - y0) >= 1 then
      local top, bot = math.min(y0, y1), math.max(y0, y1)
      local h = bot - top
      local want = math.max(1, math.floor(h / period + 0.001))
      local n = math.min(want, vleft)
      vleft = vleft - n
      local step = h / n
      local dl = math.min(dash, step * 0.5)
      local bx = x0 + (c + 1) * cell          -- 正好落在两列之间的网格线上
      for k = 0, n - 1 do
        local ya = top + k * step
        put(bx, ya, td, math.min(dl, bot - ya))
      end
    end
  end
  return idx
end

-- 隐藏池子里第 from+1 个之后的控件（上一帧画得多、这一帧画得少）
function V.hideSegs(pool, from)
  if pool == nil then return end
  for i = from + 1, #pool do
    local ctl = pool[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end
end

-- 对齐 engine.js：drawGarbagePreview（模型 gpPreviewModel、变红 gpFieldRed）
-- 左右两场地各画一条：玩家 G=gpPendingLines()，对手 G=gpPendingLinesBot()
function V.syncGarbagePreview()
  if view.gpSeg == nil then return end
  -- 不按 paused / over 隐藏：原版是「画布停止重画 → 冻结在最后一帧」，
  -- 这里保持控件原样，遮罩层盖在上面，观感一致
  local on = (tune.garbagePreview ~= false)
    and (versusMode() or soloBackfireMode() or soloNukeMode())
  local m = on and gpPreviewModelOn(board, gpPendingLines()) or nil
  -- 变红规则 = 方块阻挡预警的场地红框规则（不是「折线超出可见顶」）
  local red = (m ~= nil) and fieldRiskTopout() and true or false
  -- 对手场地（只在人机对战且对手面板可见时）
  local showBot = on and Bot.on and versusMode() and Bot.board ~= nil
  local bm = showBot and gpPreviewModelOn(Bot.board, gpPendingLinesBot()) or nil
  local bred = (bm ~= nil) and botFieldRisk() and true or false
  -- ★ key 必须含「每列列高」：否则「盘面变了但 G / clamped / red 都没变」时不重画，
  --   虚线会停在旧位置（以前就是这样，换块后线不跟着走）。对手线同理。
  local key = "off"
  if m ~= nil or bm ~= nil then
    key = table.concat({
      m and string.format("%d|%s|%s|%s", m.G, tostring(m.clamped), tostring(red),
        table.concat(m.heights, ",")) or "-",
      bm and string.format("%d|%s|%s", bm.G, tostring(bred), table.concat(bm.heights, ",")) or "-",
    }, "#")
  end
  if view.gpLast == key then return end
  view.gpLast = key

  -- 玩家：可见 20.5 行；堆太高时线照原版画到场地顶上方
  local n = V.gpSteps(view.gpSeg, K.BOARD_X, K.BOARD_Y, K.CELL, BW_VIS_ROWS, m,
    red and K.GP_WARN or K.GP_COLOR, K.GP_VBUDGET)
  V.hideSegs(view.gpSeg, n)
  -- 对手：面板只有 20 行、没有半格缓冲
  local bc = K.BOT_CELL_CUR or K.BOT_CELL
  local bxx = K.BOT_X + K.BOT_W - bc * 10
  local bn = V.gpSteps(view.botGpSeg, bxx, K.BOT_Y, bc, 20, bm,
    bred and K.GP_WARN or K.GP_COLOR, K.BOT_GP_VBUDGET)
  V.hideSegs(view.botGpSeg, bn)
end

-- ---------------------------------------------------------------- 方块阻挡预警
-- 对齐 engine.js bwUpdateSide / bwDrawSpawnX：
--   ① 生成位 ❌：maxH + G ≥ 17 → 在「预测生成位」每格画 ❌（含当前块锁定 / 消行 / 抬垃圾）
--   ② HOLD 卡红框：换牌会顶出
--   ③ 场地红框：当前块硬降锁定后下一块会顶出
--   对手场地（人机对战）同样有 ①③。
function V.syncBlockWarn()
  if view.bwCell == nil then return end
  local on = (tune.blockWarn ~= false)
  -- ① 玩家生成位
  local danger = on and playerDanger() or false
  local pred = danger and playerSpawnPred() or nil
  -- ②③ 玩家 HOLD / 场地
  local holdWarn = on and holdTopout() and true or false
  local fieldWarn = on and fieldRiskTopout() and true or false
  -- 对手场地
  local showBot = on and Bot.on and versusMode() and Bot.board ~= nil
  local botRisk, bpred = false, nil
  if showBot then
    botRisk = botFieldRisk() and true or false
    if botDanger() then bpred = botSpawnPred() end
  end
  -- 缓存 key：包含预测的每一格（同一 x0/y 换块时图标位置会变）
  local function cellSig(p)
    if p == nil then return "-" end
    local t = {}
    for i = 1, #p.cells do t[#t + 1] = p.cells[i].c .. "," .. p.cells[i].r end
    return (p.x0 or 0) .. ":" .. (p.y or 0) .. ":" .. table.concat(t, ";")
  end
  local key = table.concat({
    tostring(pred ~= nil), tostring(holdWarn), tostring(fieldWarn),
    tostring(showBot), tostring(botRisk), tostring(bpred ~= nil),
    cellSig(pred), cellSig(bpred),
  }, "|")
  if view.bwLast == key then return end
  view.bwLast = key

  -- ① 玩家 ❌：整格画在「预测生成位」上，**允许超出场地顶**（和原版一样画在场地上方）。
  --   只做屏幕边界保护（y < 0 时贴着画布顶），不再裁成半格。
  local used = 0
  for i = 1, 4 do
    local q = pred and pred.cells[i] or nil
    if q ~= nil then
      local x = K.BOARD_X + q.c * K.CELL
      local y = math.max(0, V.gpY(q.r - K.FIELD_TOP_ROW))
      used = V.placeCross(view.bwCell, used, K.CELL, x, y)
    end
  end
  for i = used + 1, #(view.bwCell or {}) do
    local ctl = view.bwCell[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end
  -- ② HOLD 卡红框（跟着左栏偏移）
  local hx = K.HOLD_X - 1 + (K.LEFT_DX or 0)
  local hy = K.HOLD_Y - 1
  V.placeGlow(view.holdWarn, hx, hy, K.HOLD_W + 2, K.HOLD_H + 2)
  V.showGlow(view.holdWarn, holdWarn)
  -- ③ 场地红框
  V.placeGlow(view.warnEdge, K.BOARD_X, K.BOARD_Y, K.BOARD_W, K.BOARD_H)
  V.showGlow(view.warnEdge, fieldWarn)

  -- 对手场地：红框 + ❌（格子尺寸在触屏布局下会变小，统一用 BOT_CELL_CUR）
  local bc = K.BOT_CELL_CUR or K.BOT_CELL
  local bx = K.BOT_X + K.BOT_W - bc * 10
  V.placeGlow(view.botWarn, bx, K.BOT_Y, bc * 10, bc * 20)
  V.showGlow(view.botWarn, showBot and botRisk)
  local bused = 0
  for i = 1, 4 do
    local q = bpred and bpred.cells[i] or nil
    if q ~= nil then
      local x = bx + q.c * bc
      -- 同样允许画到对手面板上方（原版右场地的 ❌ 也画在画布溢出区）
      local y = math.max(0, K.BOT_Y + (q.r - BUF) * bc)
      bused = V.placeCross(view.botCross, bused, bc, x, y)
    end
  end
  for i = bused + 1, #(view.botCross or {}) do
    local ctl = view.botCross[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end
end

-- 攻击条：每波 = 行数 × 格高，从场地底边往上堆；只在这些模式显示
function V.syncAtkBar()
  if view.atkWave == nil then return end
  local show = Bot.on or soloBackfireMode() or soloNukeMode()
  local waves, alphas = {}, {}
  if show then
    for i = 1, #playerAtk do waves[#waves + 1] = playerAtk[i]; alphas[#alphas + 1] = 217 end
    local tail = (playerGarbagePending or 0) + (backfirePending or 0)
    if tail > 0 then waves[#waves + 1] = tail; alphas[#alphas + 1] = 217 end
    -- 混战规则（PPS 控速）：500ms 待生效的攻击画在最后、半透明（engine.js drawAtkBar alphas）
    if ppsAtkStagedMode() then
      for i = 1, #playerAtkStaged do
        waves[#waves + 1] = playerAtkStaged[i].rows
        alphas[#alphas + 1] = 110
      end
    end
  end
  local sig = table.concat(waves, ",") .. "#" .. table.concat(alphas, ",") .. (show and "|1" or "|0")
  if view.atkSig == sig then return end
  view.atkSig = sig
  if view.atkBg ~= nil then
    pcall(function() view.atkBg:SetVisible(show) end)
  end
  local bottom = K.BOARD_Y + K.BOARD_H
  local cum = 0
  for i = 1, #view.atkWave do
    local ctl = view.atkWave[i]
    local rows = waves[i]
    if ctl ~= nil then
      if rows ~= nil and rows > 0 then
        local yTop = bottom - (cum + rows) * K.CELL
        local yBot = bottom - cum * K.CELL
        V.place(ctl, K.ATK_X, yTop + 1, K.ATK_W, math.max(2, yBot - yTop - 1))
        pcall(function()
          ctl.imageColor = V.col((i % 2 == 1) and "ff5c7a" or "ff965a", alphas[i] or 217)
          ctl:SetVisible(true)
        end)
        cum = cum + rows
      else
        pcall(function() ctl:SetVisible(false) end)
      end
    end
  end
end

-- 每帧把对手棋盘画到小面板上（只改变化的格子）
function V.syncBotPanel()
  if not Bot.on or view.botCells == nil or V.ui.botShown ~= true then return end
  local curSet = {}
  if Bot.cur then
    for _, p in ipairs(occupied(Bot.cur.type, Bot.cur.rot, Bot.cur.x, Bot.cur.y)) do
      if p[2] >= BUF and p[2] < TOT and p[1] >= 0 and p[1] < 10 then
        curSet[(p[2] - BUF) * 10 + p[1] + 1] = true
      end
    end
  end
  local clearSet = {}
  if Bot.clearing then
    local ph = math.floor((Bot.clearAcc or 0) / 55) % 3
    local fh = (ph == 0) and "FFFFFF" or ((ph == 1) and "D6F2FF" or "7FA6C8")
    for _, r in ipairs(Bot.clearing) do
      local rr = r - BUF
      if rr >= 0 and rr < 20 then clearSet[rr] = fh end
    end
  end
  for r = 0, 19 do
    local row = Bot.board[r + BUF + 1]
    local flash = clearSet[r]
    for c = 0, 9 do
      local i = r * 10 + c + 1
      local hex = nil
      if flash then
        hex = flash
      else
        local cell = row and row[c + 1]
        if cell ~= 0 and cell ~= nil then hex = COLOR_HEX[cell.t] or COLOR_HEX.G end
        if curSet[i] then hex = COLOR_HEX[Bot.cur.type] end
      end
      local k = hex or "-"
      if view.botKey[i] ~= k then
        view.botKey[i] = k
        local ctl = view.botCells[i]
        if ctl ~= nil then
          if hex == nil then
            pcall(function() ctl:SetVisible(false) end)
          else
            pcall(function()
              ctl.imageColor = V.col(hex)
              ctl:SetVisible(true)
            end)
          end
        end
      end
    end
  end
  -- 对手的攻击条：Bot.atkQueue（玩家打过去的，还没吃）+ Bot.pending（已吃下待抬）
  if view.botAtkWave ~= nil then
    local waves = {}
    for i = 1, #Bot.atkQueue do waves[#waves + 1] = Bot.atkQueue[i] end
    if (Bot.pending or 0) > 0 then waves[#waves + 1] = Bot.pending end
    local stagedFrom
    if ppsAtkStagedMode() and Bot.staged ~= nil then
      stagedFrom = #waves + 1
      for i = 1, #Bot.staged do waves[#waves + 1] = Bot.staged[i].rows end
    end
    local sig = table.concat(waves, ",")
    if view.botAtkKey.sig ~= sig then
      view.botAtkKey.sig = sig
      local bottom = K.BOT_Y + (K.BOT_CELL_CUR or K.BOT_CELL) * 20
      local cum = 0
      for i = 1, #view.botAtkWave do
        local ctl = view.botAtkWave[i]
        local rows = waves[i]
        if ctl ~= nil then
          if rows ~= nil and rows > 0 then
            local bc = K.BOT_CELL_CUR or K.BOT_CELL
            local yTop = bottom - (cum + rows) * bc
            local yBot = bottom - cum * bc
            V.place(ctl, K.BOT_ATK_X, yTop + 1, K.BOT_ATK_W, math.max(2, yBot - yTop - 1))
            pcall(function()
              ctl.imageColor = V.col((i % 2 == 1) and "ff5c7a" or "ff965a",
                (stagedFrom ~= nil and i >= stagedFrom) and 110 or 217)
              ctl:SetVisible(true)
            end)
            cum = cum + rows
          else
            pcall(function() ctl:SetVisible(false) end)
          end
        end
      end
    end
  end
  -- 对手不计分（原版 BOT 统计里就没有 score：要算对得连软降/硬降的分数一起算）
  local info = string.format("落块 %d · 消行 %d", Bot.pieces, Bot.lines)
  if view.botInfoText ~= info then
    view.botInfoText = info
    V.setText(view.botInfo, info, "2ee6f6")
  end
end

view.refresh = function()
  if not view.ready then return end

  local wantHex, wantAlpha, wantPiece = {}, {}, {}
  local ghostDraw = {}
  for rr = 0, 19 do
    local row = board[rr + BUF + 1]
    if row then
      for cc = 0, 9 do
        local cell = row[cc + 1]
        if cell ~= 0 and cell ~= nil then
          local i = rr * 10 + cc + 1
          wantHex[i] = COLOR_HEX[cell.t] or COLOR_HEX.G
          wantAlpha[i] = 255
          wantPiece[i] = cell.id or 0
        end
      end
    end
  end

  -- 消行闪光：等待清行的这段时间把待消的行整行闪烁（不然看起来像卡住）
  if clearing ~= nil and #clearing > 0 then
    local ph = math.floor((clearAcc or 0) / 55) % 3
    local fh = (ph == 0) and "FFFFFF" or ((ph == 1) and "D6F2FF" or "7FA6C8")
    for _, r in ipairs(clearing) do
      local rr = r - BUF
      if rr >= 0 and rr < 20 then
        for cc = 0, 9 do
          local i = rr * 10 + cc + 1
          wantHex[i] = fh
          wantAlpha[i] = 255
          wantPiece[i] = -3
        end
      end
    end
  end

  if cur then
    if tune.ghost then
      local gy = ghostY()
      if gy and gy ~= cur.y then
        for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, gy)) do
          local cc, r = p[1], p[2]
          if r >= BUF and r < TOT and cc >= 0 and cc < 10 then
            local i = (r - BUF) * 10 + cc + 1
            if wantHex[i] == nil then
              wantHex[i] = COLOR_HEX[cur.type]
              wantAlpha[i] = K.GHOST_ALPHA
              wantPiece[i] = -1
            end
          end
        end
      end
    end
    for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, cur.y)) do
      local cc, r = p[1], p[2]
      if r >= BUF and r < TOT and cc >= 0 and cc < 10 then
        local i = (r - BUF) * 10 + cc + 1
        wantHex[i] = COLOR_HEX[cur.type]
        wantAlpha[i] = 255
        wantPiece[i] = -2
      end
    end
    -- 真正显示出来的幽灵格（没被当前块 / 棋盘盖住）；稍后给它们画 1px 描边
    for i = 1, 200 do
      if wantPiece[i] == -1 then
        ghostDraw[#ghostDraw + 1] = { math.floor((i - 1) / 10), (i - 1) % 10 }
      end
    end
  end

  -- 描边皮肤：着色 + 外轮廓/上沿亮线（在下面写 cell 颜色之前调用，颜色才会生效）
  V.syncOutline(wantHex, wantAlpha, wantPiece)

  if view.edge then
    for i = 1, 200 do
      local e = view.edge[i]
      if e and view.edgeOn[i] ~= false then
        view.edgeOn[i] = false
        pcall(function() e:SetVisible(false) end)
      end
    end
  end

  for i = 1, 200 do
    local ctl = view.cells[i]
    if ctl then
      local hex = wantHex[i]
      if hex == nil then
        if view.cellShown[i] then
          pcall(function() ctl:SetVisible(false) end)
          view.cellShown[i] = false
        end
      else
        if not view.cellShown[i] then
          pcall(function() ctl:SetVisible(true) end)
          view.cellShown[i] = true
        end
        local key = hex .. ":" .. tostring(wantAlpha[i])
        if view.cellKey[i] ~= key then
          view.cellKey[i] = key
          pcall(function() ctl.imageColor = V.col(hex, wantAlpha[i]) end)
        end
      end
    end
  end

  -- 上沿亮线：暂时关闭（排查"每格明暗变化导致整体偏暗"）
  if false and view.edge then
    for i = 1, 200 do
      local e = view.edge[i]
      if e then
        local hex = wantHex[i]
        local show = false
        if hex ~= nil and wantAlpha[i] >= 200 then
          local up = i - 10
          if i <= 10 then
            show = true
          elseif wantHex[up] ~= hex or wantPiece[up] ~= wantPiece[i] then
            show = true
          end
        end
        if view.edgeOn[i] ~= show then
          view.edgeOn[i] = show
          pcall(function() e:SetVisible(show) end)
          if show then
            local rr = math.floor((i - 1) / 10)
            local cc = (i - 1) % 10
            local l, t, r, b = V.snapRect(K.BOARD_X + cc * K.CELL, K.ROW0_Y + rr * K.CELL, K.CELL, 2)
            pcall(function()
              e:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
              e:SetSizeDelta(r - l, math.max(1, b - t))
            end)
          end
        end
      end
    end
  end

  -- 顶部溢出两行（矩阵 BUF-2 / BUF-1）
  do
    local upHex, upA, midHex, midA = {}, {}, {}, {}
    for rr = BUF - 2, BUF - 1 do
      local row = board[rr + 1]
      for cc = 0, 9 do
        local cell = row and row[cc + 1]
        if cell ~= 0 and cell ~= nil then
          local hx = COLOR_HEX[cell.t] or COLOR_HEX.G
          if rr == BUF - 1 then midHex[cc + 1] = hx; midA[cc + 1] = 255
          else upHex[cc + 1] = hx; upA[cc + 1] = 255 end
        end
      end
    end
    if cur then
      local function mark(list, alpha, onlyIfEmpty)
        for _, p in ipairs(list) do
          local cc, r = p[1], p[2]
          if (r == BUF - 2 or r == BUF - 1) and cc >= 0 and cc < 10 then
            local hx = COLOR_HEX[cur.type]
            if r == BUF - 1 then
              if not onlyIfEmpty or midHex[cc + 1] == nil then midHex[cc + 1] = hx; midA[cc + 1] = alpha end
            else
              if not onlyIfEmpty or upHex[cc + 1] == nil then upHex[cc + 1] = hx; upA[cc + 1] = alpha end
            end
          end
        end
      end
      if tune.ghost then
        local gy = ghostY()
        if gy and gy ~= cur.y then mark(occupied(cur.type, cur.rot, cur.x, gy), K.GHOST_ALPHA, true) end
      end
      mark(occupied(cur.type, cur.rot, cur.x, cur.y), 255, false)
    end
    -- 超屏两行的幽灵也纳入 1px 描边（只收真正留下 8% 填充的格子）
    for cc = 1, 10 do
      if upHex[cc] ~= nil and upA[cc] == K.GHOST_ALPHA then
        ghostDraw[#ghostDraw + 1] = { -2, cc - 1 }
      end
      if midHex[cc] ~= nil and midA[cc] == K.GHOST_ALPHA then
        ghostDraw[#ghostDraw + 1] = { -1, cc - 1 }
      end
    end
    for cc = 1, 10 do
      local hx, a = midHex[cc], midA[cc]
      local c1, c2 = view.cellInHalf[cc], view.cellUpHalf[cc]
      local key = tostring(hx) .. ":" .. tostring(a)
      if view.midKey[cc] ~= key then
        view.midKey[cc] = key
        for _, ctl in ipairs({ c1, c2 }) do
          if ctl then
            if hx == nil then
              pcall(function() ctl:SetVisible(false) end)
            else
              pcall(function()
                ctl.imageColor = V.col(hx, a)
                ctl:SetVisible(true)
              end)
            end
          end
        end
      end
      local hx2, a2 = upHex[cc], upA[cc]
      local c3 = view.cellUp[cc]
      local key2 = tostring(hx2) .. ":" .. tostring(a2)
      if view.upKey[cc] ~= key2 then
        view.upKey[cc] = key2
        if c3 then
          if hx2 == nil then
            pcall(function() c3:SetVisible(false) end)
          else
            pcall(function()
              c3.imageColor = V.col(hx2, a2)
              c3:SetVisible(true)
            end)
          end
        end
      end
    end
  end

  -- 幽灵块：8% 填充已写进格 / 溢出格；这里补上独立的 1px 50% 内描边
  V.syncGhostEdges(ghostDraw)

  -- HOLD
  local holdKey = tostring(holdType) .. (canHold and "1" or "0")
  if view.lastHold ~= holdKey then
    view.lastHold = holdKey
    V.renderMini(view.miniHold, holdType, K.HOLD_CX + (K.LEFT_DX or 0), K.HOLD_CY,
      K.HOLD_CANVAS_W, K.HOLD_CANVAS_H,
      canHold and 255 or 89, 1)
  end

  -- NEXT + 7-bag 分隔线
  local parts = {}
  for i = 1, 5 do parts[i] = tostring(queue[i]) end
  local nextKey = table.concat(parts, ",") ..
    "|" .. tostring(queueEnd[1]) .. tostring(queueEnd[2]) .. tostring(queueEnd[3]) .. tostring(queueEnd[4])
  if view.lastNext ~= nextKey then
    view.lastNext = nextKey
    for slot = 1, 5 do
    V.renderMini(V.miniSlice(view.miniNext, slot), queue[slot],
      K.NEXT_CX, K.NEXT_CY + (slot - 1) * K.SLOT_PITCH, K.NEXT_CANVAS_W, K.CELL * 2, 255, slot + 1)
    end
    for i = 1, 4 do
      local line = view.bagLine[i]
      if line then
        local on = queueEnd[i] and true or false
        pcall(function() line:SetVisible(on) end)
      end
    end
  end

  -- 消行信息：规则层在「消了行 / T-Spin」时重建 lastClearInfo（含 seq），这里按 seq 变化重新计时常显
  local ci = lastClearInfo
  local ciKey = "nil"
  if ci ~= nil then
    ciKey = table.concat({ tostring(ci.seq), tostring(ci.rows), tostring(ci.spin),
      tostring(ci.mini), tostring(ci.combo), tostring(ci.b2bChain),
      tostring(ci.perfect) }, "|")
  end
  if ciKey ~= view.lastClearKey then
    view.lastClearKey = ciKey
    if ci ~= nil then view.clearT = 0 end
    view.clearInfo = ci
  end

  -- HUD 7 行
  -- 重力文案（engine.js gravityText）：无限规则（练习/反噬/核弹/1v1）直接显示 0G；
  -- 否则 1G 以上用 G、19 级起由 20G 封顶统一显示 20G，不到 1G 才写 ms/格。
  local speedText
  do
    if endlessRules() then
      speedText = "0G"
    else
      local ms = speedMs()
      local g = 16.6667 / ms
      if g >= 20 then
        speedText = "20G"
      elseif g >= 1 then
        speedText = string.format("%.2fG", g)
      else
        speedText = string.format("%dms/格", math.floor(ms + 0.5))
      end
    end
  end
  local secs = math.floor(playMs / 1000)
  local timeText
  if secs >= 3600 then
    timeText = string.format("%d:%02d:%02d", secs // 3600, (secs % 3600) // 60, secs % 60)
  else
    timeText = string.format("%d:%02d", secs // 60, secs % 60)
  end
  local pps = (playMs > 500) and (pieces / (playMs / 1000)) or 0
  -- 模式文案（engine.js:3858 同口径）
  local modeText
  if tune.mode == "master" then modeText = "大师"
  elseif tune.mode == "practice" then modeText = "练习"
  elseif tune.mode == "nuke" then modeText = "核弹练习"
  elseif tune.mode == "backfire" then
    modeText = garbageTrainMode() and ("垃圾训练 波" .. tostring(gtWaves or 0)) or "反噬练习"
  elseif tune.mode == "versus" then modeText = "人机对战"
  else modeText = "马拉松" end
  local lvDisp = (tune.mode == "master") and ("M" .. tostring(math.max(10, level - 10))) or tostring(level)
  local vals = {
    modeText, tostring(score), tostring(lines), lvDisp, speedText,
    string.format("%.2f", pps), timeText,
    -- 胜场：本关内「玩完一局」的次数（结算永远是胜利，胜场只在游戏内区分玩家）
    tostring(V.ui.wins or 0),
  }
  for i = 1, #view.hudVal do
    if view.hudCache[i] ~= vals[i] then
      view.hudCache[i] = vals[i]
      V.setText(view.hudVal[i], vals[i])
    end
  end
end

-- 一局结束：本地遮罩 + **只记录胜场**（V.settleRecord；真正的结算要玩家按「结算并结束」）
-- 胜场：本关内「玩完一局」就 +1（不管谁先顶出），结算永远按胜利 →
-- 想区分玩家就看这个数（结算信号第 6 个参数）
view.setOver = function(isOver)
  view.over = isOver and true or false
  if isOver then
    V.ui.wins = (V.ui.wins or 0) + 1
    V.settleRecord()           -- 只记录胜场，不结束关卡（结算要玩家手动点按钮）
  else
    -- 新一局（reset 会调 setOver(false)）→ 允许再记录 / 再结算一次
    V.ui.recordedSeq, V.ui.settleReq = nil, nil
  end
end

view.tick = function(dt)
  if not view.ready then return end
  -- 事件音（侦测状态变化，不改规则层）
  if view.sfxPieces ~= pieces then
    if view.sfxPieces ~= nil and pieces > view.sfxPieces then V.sfx("lock") end
    view.sfxPieces = pieces
  end
  if view.sfxLevel ~= level then
    if view.sfxLevel ~= nil and level > view.sfxLevel then V.sfx("level") end
    view.sfxLevel = level
  end
  if lastClearInfo ~= nil and lastClearInfo.seq ~= view.sfxClearSeq then
    view.sfxClearSeq = lastClearInfo.seq
    local ci = lastClearInfo
    if ci.n > 0 then                       -- T-Spin 空转（0 行）不播音效
      if ci.hard then
        V.sfx("clearB2B")                  -- 可续 B2B 的消行
        if ci.chain then V.sfx("clearB2B2") end   -- 已在 B2B 链中，叠加 40047
      else
        V.sfx("clear")                     -- 普通消行：只播 40062
      end
    end
  end
  if garbageRaiseCount ~= nil and view.sfxGarbage ~= garbageRaiseCount then
    view.sfxGarbage = garbageRaiseCount
    if garbageRaiseCount > 0 then V.sfx("garbage") end
  end
  if over and not view.sfxOver then
    view.sfxOver = true
    V.sfx("over")
  elseif not over then
    view.sfxOver = false
  end   -- 大师/高阶锁定延迟随等级收紧
  local d = dt or 0

  if clearing ~= nil then view.refresh() end   -- 消行闪光需要逐帧刷新

  -- 消行卡：常显 1.0s + 淡出 2.0s（engine.js CLEAR_HOLD_MS / CLEAR_FADE_MS 同值）
  view.clearT = (view.clearT or 99) + d
  local a = 0
  if view.clearT < 1.0 then a = 255
  elseif view.clearT < 3.0 then a = math.floor(255 * (1 - (view.clearT - 1.0) / 2.0)) end
  local ci = view.clearInfo or {}
  local spinTx = ""
  if a > 0 and ci.spin then spinTx = ci.mini and "MINI T-SPIN" or "T-SPIN" end
  local wordTx = ""
  if a > 0 and ci.rows and ci.rows > 0 then
    wordTx = CLEAR_WORD[ci.rows] or (ci.rows .. " LINES")
  end
  local comboNum = ""
  if a > 0 and ci.combo and ci.combo > 0 then comboNum = tostring(ci.combo) .. " COMBO" end
  -- B2B 常驻行：只要当前 B2B 链还在就一直显示「B2B ×N」，不参与淡出
  local b2bTx = ""
  if b2bShown and (b2bChainShown or 0) >= 1 then b2bTx = "B2B ×" .. b2bChainShown end
  -- 内容变化也要立刻刷新（连续消行时 alpha 一直是 255，只比 alpha 会漏更新）
  local contentKey = spinTx .. "|" .. wordTx .. "|" .. comboNum .. "|" .. b2bTx
  if view.clearA ~= a or view.clearKey ~= contentKey then
    view.clearA = a
    view.clearKey = contentKey
    V.setText(view.tSpin, spinTx, "ff6fb5", a)
    V.setText(view.tWord, wordTx, "e8ecff", a)
    V.setText(view.tB2B, b2bTx, "ffd23f", 255)
    V.setText(view.tCombo, comboNum, "e8ecff", a)
  end

  -- 全消演出：每次「全消」重新计时；1.3s 常显 + 0.5s 淡出（engine.js:showAllClear）
  local ciAc = lastClearInfo
  if ciAc == nil then
    view.acSeq = nil
  elseif ciAc.seq ~= view.acSeq then
    view.acSeq = ciAc.seq
    if ciAc.perfect then view.acT = 0 end
  end
  local acA = 0
  if view.acT ~= nil then
    view.acT = view.acT + d
    if view.acT < 1.3 then
      acA = 255
    elseif view.acT < 1.8 then
      acA = math.floor(255 * (1 - (view.acT - 1.3) / 0.5))
    else
      view.acT = nil
      acA = 0
    end
  end
  if view.acAlpha ~= acA then
    view.acAlpha = acA
    if view.acA then pcall(function() view.acA.fontColor = V.col("ffffff", acA) end) end
    if view.acB then pcall(function() view.acB.fontColor = V.col("ffffff", acA) end) end
  end

  -- 重开待确认提示（自动在 2 秒后消失，与确认窗口一致）
  if V.ui.restartHint ~= nil and V.ui.restartHint > 0 then
    V.ui.restartHint = V.ui.restartHint - (dt or 0)
  end

  -- 重开待确认提示（2 秒后自动消失，与确认窗口一致）
  local showHint = (V.ui.restartHint ~= nil and V.ui.restartHint > 0
                    and not countdownActive and not over)
  if view.hintOn ~= showHint then
    view.hintOn = showHint
    local hc = view.hintCtl or {}
    for i = 1, #hc do
      local c = hc[i]
      if c ~= nil then pcall(function() c:SetVisible(showHint) end) end
    end
  end
  -- 菜单上的临时提示（例如 BOT 还没装配）
  if V.ui.tip ~= nil and V.ui.tip > 0 then
    V.ui.tip = V.ui.tip - d
    if V.ui.tip <= 0 and V.ui.menuTip ~= nil then V.setText(V.ui.menuTip, "") end
  end
  -- 撤销 / 重做的短暂反馈
  if view.actionTipT ~= nil and view.actionTipT > 0 then
    view.actionTipT = view.actionTipT - d
    if view.actionTipT <= 0 and view.actionTipCtl ~= nil then
      V.setText(view.actionTipCtl, "", "2ee6f6", 0)
    end
  end
  -- 设置页「导出默认」的结果（8 秒后清掉，方便截图）
  if V.ui.tipExport ~= nil and V.ui.tipExport > 0 then
    V.ui.tipExport = V.ui.tipExport - d
    if V.ui.tipExport <= 0 and V.ui.exportTx ~= nil then V.setText(V.ui.exportTx, "") end
  end
  -- 对手场地
  if Bot.on then V.syncBotPanel() end
  V.syncAtkBar()
  V.syncGarbagePreview()
  V.syncBlockWarn()
  V.syncOverlay()
end

-- ============================================================ 15. 遮罩（暂停 / 结算 / 倒计时）
-- 对齐原版 #overlay：贴在**场地矩形**上（不是全屏），背景 rgba(6,8,18,.78)；
-- 标题 26px / 字距 3、正文 13px 暗色居中、主按钮强调色渐变；倒计时模式背景透明、
-- 标题 56px 强调色、正文隐藏。暂停正文里的暂停键一律用「按键提示」控件显示。
V.BEST = { marathon = 0, master = 0 }   -- 本会话内最高分（局内存档到位后再持久化）
V.gameSeq = 0

function V.fmtTime(ms)
  local secs = math.floor((ms or 0) / 1000)
  if secs >= 3600 then
    return string.format("%d:%02d:%02d", secs // 3600, (secs % 3600) // 60, secs % 60)
  end
  return string.format("%d:%02d", secs // 60, secs % 60)
end

function V.buildOverlay()
  local BX, BY, BW, BH = K.BOARD_X, K.BOARD_Y, K.BOARD_W, K.BOARD_H
  local O = {}
  V.ui.ovCtl = O
  O.bg = V.RECT(BX, BY, BW, BH, "060812", 199)
  O.title = V.TEXT(BX, BY + BH * 0.34, BW, 52, "", 26, "e8ecff", "Middle")
  -- 正文要多行：宽度留足（结算那行长分数 + 多个中文标签约 350px）
  O.text = V.TEXT(BX + 8, BY + BH * 0.34 + 52, BW - 16, 150, "", 13, "8f9ac4", "Middle")
  -- 暂停正文：「按 [暂停键] 继续」居中一行，按键提示用控件
  local rowY = BY + BH * 0.34 + 56
  -- 文字框宽度不要小于 ~60：真机上过窄的框（22）会把整行判成放不下而不渲染
  local w1, w2, w3, gap = 64, 58, 64, 10
  local total = w1 + gap + w2 + gap + w3
  local x = BX + (BW - total) / 2
  O.pressPre = V.TEXT(x, rowY, w1, 44, "按", 16, "8f9ac4", "Left")
  O.pressKey = V.kh(nil, x + w1 + gap, rowY, w2, 44, "CraftspersonKey18")
  O.pressPost = V.TEXT(x + w1 + gap + w2 + gap, rowY, w3, 44, "继续", 16, "8f9ac4", "Left")
  -- 两个按钮：[继续 / 再来一局] + [结算并结束]
  -- 主按钮：强调色渐变（上 #2ee6f6 / 下 #1b9ecb）+ 深色文字
  local bw, bh, gap2 = 140, 46, 22
  local bx, by = BX + (BW - (bw * 2 + gap2)) / 2, BY + BH * 0.63
  -- 主按钮：更亮的纯色（用户 2026-12-14：不要上下双色渐变）
  O.btnA = V.RECT(bx, by, bw, bh, "2ee6f6")
  O.btnTx = V.TEXT(bx, by, bw, bh, "", 18, "04121b", "Middle")
  O.btnHot = V.hot(bx, by, bw, bh, function() V.overlayAction() end)
  -- 次按钮：深色底 + 强调色文字 → 手动结算（服务端「结算关卡」，会结束整局）
  local sx = bx + bw + gap2
  -- 次按钮：纯色底（用户 2026-12-14：不要双色渐变），和顶栏「菜单/设置/暂停」同一套
  -- 文字放同一个框里居中，不要再加 y 偏移（之前 +5 导致文字没居中）
  O.sBtnA = V.RECT(sx, by, bw, bh, "1b2245")
  O.sBtnTx = V.TEXT(sx, by, bw, bh, "结算并结束", 15, "e8ecff", "Middle")
  O.sBtnHot = V.hot(sx, by, bw, bh, function() V.settleNow() end)
  O.all = { O.bg, O.title, O.text, O.pressPre, O.pressKey, O.pressPost,
            O.btnA, O.btnTx, O.btnHot,
            O.sBtnA, O.sBtnTx, O.sBtnHot }
  for i = 1, #O.all do
    if O.all[i] ~= nil then pcall(function() O.all[i]:SetVisible(false) end) end
  end
end

function V.overlayAction()
  if over then
    V.startGame()
  elseif paused then
    paused = false
    V.clearHeld()
  end
end

-- 暂停 / 继续：清空按住状态，避免恢复后「自己往左走」「软降卡住」（engine.js:clearInputState）
function V.clearHeld()
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    st.down, st.t, st.next = false, 0, 0
    st.blocked, st.charged, st.pending, st.tap = false, false, false, false
    st.dcd, st.dcdT = 0, 0
  end
  held.active, held.soft = nil, false
  if preClear then preClear() end
  if phys ~= nil then phys.cw, phys.ccw, phys.hold = false, false, false end
end

function V.togglePause()
  if countdownActive or not running or over then return end
  paused = not paused
  if paused then V.clearHeld() end
  print("PAUSE " .. tostring(paused))
end

-- 每帧同步遮罩状态；内容只在 key 变化时重写（避免每帧写文本）
function V.syncOverlay()
  local O = V.ui.ovCtl
  if O == nil then return end
  local mode = nil
  if over then mode = "over"
  elseif paused then mode = "pause"
  elseif countdownActive then mode = "countdown" end
  local key = tostring(mode)
  if mode == "countdown" then
    key = key .. ":" .. tostring(countdownN) .. ":" .. tostring(countdownLabel)
  elseif mode == "over" then
    key = table.concat({ key, tostring(V.gameSeq), tostring(score), tostring(lines),
      tostring(level), tostring(pieces), tostring(tspins) }, ":")
  end
  if key == V.ovKey then return end
  V.ovKey = key

  local function vis(c, v) if c ~= nil then pcall(function() c:SetVisible(v) end) end end
  local on = (mode ~= nil)
  local isCd = (mode == "countdown")
  local isPause = (mode == "pause")
  vis(O.bg, on and not isCd)
  vis(O.title, on)
  vis(O.text, on and not isPause and not isCd)
  vis(O.pressPre, isPause)
  vis(O.pressKey, isPause)
  vis(O.pressPost, isPause)
  vis(O.btnA, on and not isCd)
  vis(O.btnTx, on and not isCd)
  vis(O.btnHot, on and not isCd)
  vis(O.sBtnA, on and not isCd)
  vis(O.sBtnTx, on and not isCd)
  vis(O.sBtnHot, on and not isCd)
  if not on then return end

  local BX, BY, BW, BH = K.BOARD_X, K.BOARD_Y, K.BOARD_W, K.BOARD_H
  if isCd then
    -- 倒计时：场地正中一个大数字（56px / 强调色），正文隐藏
    -- 先改字号再摆位：V.place 会按当前字号补足文本框高度
    if O.title ~= nil then pcall(function() O.title.fontSize = V.fs(56) end) end
    V.place(O.title, BX, BY + BH / 2 - 30, BW, 96)
    V.setText(O.title, tostring(countdownN), "2ee6f6")
    return
  end
  if O.title ~= nil then pcall(function() O.title.fontSize = V.fs(26) end) end
  V.place(O.title, BX, BY + BH * 0.34, BW, 52)
  if isPause then
    V.setText(O.title, "已暂停", "e8ecff")
    local code = V.codeForAct("pause")
    if code ~= nil and O.pressKey ~= nil and Enum.KeyboardKeyCode[code] ~= nil then
      pcall(function() O.pressKey.keyboardKeyCode = Enum.KeyboardKeyCode[code] end)
    end
    V.setText(O.btnTx, "继续")
    return
  end
  -- 结算（只有马拉松 / 大师计入本会话最高分，engine.js:1964-1973 同口径）
  local lvTxt = (tune.mode == "master") and ("M" .. tostring(math.max(10, level - 10))) or tostring(level)
  local pps = (playMs > 500) and (pieces / (playMs / 1000)) or 0
  local ranked = (tune.mode == "marathon" or tune.mode == "master")
  local record = false
  if ranked then
    local bestKey = (tune.mode == "master") and "master" or "marathon"
    local bestNow = V.BEST[bestKey] or 0
    record = score > bestNow
    if record then V.BEST[bestKey] = score end
  end
  V.setText(O.title, "本局结束", "e8ecff")
  local body = string.format("得分 %d · 消行 %d · 等级 %s\nT-Spin %d 次 · 落块 %d\n用时 %s · PPS %.2f",
    score, lines, lvTxt, tspins, pieces, V.fmtTime(playMs), pps)
  if record then body = body .. "\n★ 本会话新纪录" end
  if not ranked then body = body .. "\n（本模式不计入记录）" end
  if vsResult ~= nil then
    -- 人机对战：胜负 + 双方数据（engine.js finishVersus）
    V.setText(O.title, (vsResult == "win") and "你赢了" or "你输了", "e8ecff")
    body = string.format("你：得分 %d · 消行 %d · 落块 %d\n对手：落块 %d · 消行 %d\n%s",
      score, lines, pieces, Bot.pieces, Bot.lines,
      (vsResult == "win") and "对手被顶出" or "你的场地被顶出")
  end
  -- 现在没有玩家级持久化：必须在玩家最可能误以为成绩被保存的地方说清楚
  body = body .. "\n（本局成绩不会保存）"
  V.setText(O.text, body, "8f9ac4")
  V.setText(O.btnTx, "再来一局")
end

-- ============================================================ 10. input
K.BINDS = {
  { down = "KeyboardCraftspersonKey38Down", up = "KeyboardCraftspersonKey38Up", act = "left" },
  { down = "KeyboardMoveLeftKeyDown", up = "KeyboardMoveLeftKeyUp", act = "left" },
  { down = "KeyboardCraftspersonKey39Down", up = "KeyboardCraftspersonKey39Up", act = "right" },
  { down = "KeyboardMoveRightKeyDown", up = "KeyboardMoveRightKeyUp", act = "right" },
  { down = "KeyboardCraftspersonKey37Down", up = "KeyboardCraftspersonKey37Up", act = "soft" },
  { down = "KeyboardMoveBackwardKeyDown", up = "KeyboardMoveBackwardKeyUp", act = "soft" },
  { down = "KeyboardCraftspersonKey36Down", act = "cw" },
  { down = "KeyboardCraftspersonKey12Down", act = "cw" },
  { down = "KeyboardDropKeyDown", act = "ccw" },
  { down = "KeyboardCraftspersonKey13Down", act = "flip" },
  { down = "KeyboardJumpKeyDown", act = "hard" },
  { down = "KeyboardInteractKeyDown", act = "hold" },
  { down = "KeyboardCraftspersonKey18Down", act = "pause" },
  { down = "KeyboardCraftspersonKey22Down", act = "restart" },
}

-- ============================================================ 13. 主菜单 & 设置
V.ui = { screen = "menu", sel = 1, row = 1, mode = "marathon", lockSlider = 500, preset = 1 }
V.MODES = {
  { id = "marathon", name = "马拉松模式", desc = "标准重力曲线，随消行升级" },
  { id = "master", name = "大师模式", desc = "全程 20G，从 M10 开始" },
  { id = "practice", name = "练习模式", desc = "0G 不自动锁定 · 可撤销重做" },
  { id = "backfire", name = "反噬练习", desc = "打出的攻击回到自己场上" },
  { id = "nuke", name = "核弹练习", desc = "攻击直接变成自己的垃圾" },
  { id = "garbage", name = "垃圾训练", desc = "固定波次垃圾 · 无高度上限" },
  { id = "bot_quad", name = "人机对战（困难）", desc = "DeepSeek-Quad · 稳定四消" },
  { id = "bot_hydrogen", name = "人机对战（地狱）", desc = "Hydrogen-TSpin · 强挖垃圾" },
}
V.FRAME_MS = 1000 / 60
V.ROWS = {
  { key = "das", label = "DAS 首次重复", minf = 0, maxf = 18 },
  { key = "arr", label = "ARR 横移间隔", minf = 0, maxf = 6 },
  { key = "sdf", label = "软降间隔", minf = 0, maxf = 6 },
  -- 锁定延迟 / 移动重置上限：按用户要求不再给玩家调（固定用默认值，随规则/等级变化）
  { key = "dcd", label = "跨块接续延迟", minf = 0, maxf = 12 },
  { key = "spawnWait", label = "出块间隔", minf = 0, maxf = 18 },
  { key = "clearWait", label = "消行延迟", minf = 0, maxf = 30 },
  { key = "ghost", label = "幽灵落点", bool = true },
  { key = "hardGuardMs", label = "防误硬降窗口", minf = 0, maxf = 12 },
  { key = "garbagePreview", label = "垃圾行抬升预览", bool = true },
  { key = "blockWarn", label = "方块阻挡预警", bool = true },
  { key = "preRotate", label = "预旋转", opts = { "关闭", "点击", "按住" } },
  { key = "preHold", label = "预暂存", opts = { "关闭", "点击", "按住" } },
  { key = "outline", label = "方块描边", bool = true },
  { key = "garbageOutline", label = "垃圾行描边", opts = { "无", "每波", "每行" },
    values = { "none", "wave", "row" } },
  { key = "bfCap", label = "反噬上限", count = true, min = 8, max = 20, unit = "行" },
}

-- 键位预设（顺序对齐 V.KEYMAP：left/right/soft/cw/ccw/flip/hard/hold）
-- 顺序对齐 V.KEYMAP：左移/右移/逆时针旋转/顺时针旋转/180°旋转/软降/硬降/暂存
V.PRESETS = {
  { name = "左手移动",
    map = {
      { "MoveLeftKey" },                                    -- 左移 A
      { "MoveRightKey" },                                   -- 右移 D
      { "CraftspersonKey19", "CraftspersonKey38" },         -- 逆时针 J / ←
      { "CraftspersonKey20", "CraftspersonKey39" },         -- 顺时针 K / →
      { "CraftspersonKey16", "CraftspersonKey36" },         -- 180 I / ↑
      { "MoveBackwardKey" },                                -- 软降 S
      { "JumpKey", "MoveForwardKey" },                      -- 硬降 空格 / W
      { "CraftspersonKey21", "SprintKey" },                 -- 暂存 L / Shift
      { "CharacterSkill3Key" },                             -- 重开 R
    } },
  { name = "右手移动",
    map = {
      { "CraftspersonKey38", "CraftspersonKey19" },         -- 左移 ← / J
      { "CraftspersonKey39", "CraftspersonKey21" },         -- 右移 → / L
      { "MoveLeftKey" },                                    -- 逆时针 A
      { "MoveBackwardKey" },                                -- 顺时针 S
      { "CharacterSkill2Key" },                             -- 180 Q
      { "CraftspersonKey37", "CraftspersonKey20" },         -- 软降 ↓ / K
      { "JumpKey", "CraftspersonKey36" },                   -- 硬降 空格 / ↑
      { "MoveRightKey" },                                   -- 暂存 D
      { "CharacterSkill3Key" },                             -- 重开 R
    } },
  { name = "作者专用",
    map = {
      { "CraftspersonKey19" },                              -- 左移 J
      { "CraftspersonKey21" },                              -- 右移 L
      { "MoveLeftKey" },                                    -- 逆时针 A
      { "MoveBackwardKey" },                                -- 顺时针 S
      { "InteractKey" },                                    -- 180 F
      { "CraftspersonKey20" },                              -- 软降 K
      { "JumpKey" },                                        -- 硬降 空格
      { "MoveRightKey" },                                   -- 暂存 D
      { "CharacterSkill1Key" },                              -- 重开 E（技能1）
    } },
}

-- 键位页每个键格的取值与可见性统一在这里算；顺带控制「鼠标右键可由左Shift触发」说明行
function V.syncKeyHints()
  if V.ui.keyHint == nil then return end
  local on = (V.ui.screen == "keys")
  local usesRightClick = false
  for _, k in ipairs(V.KEYMAP) do
    for bi = 1, #k.binds do
      if k.binds[bi] == "SprintKey" then usesRightClick = true end
    end
  end
  if V.ui.shiftNote ~= nil then
    pcall(function() V.ui.shiftNote:SetVisible(on and usesRightClick) end)
  end
  for i, k in ipairs(V.KEYMAP) do
    local row = V.ui.keyHint[i]
    if row ~= nil then
      for slot = 1, 2 do
        local c = row[slot]
        if c ~= nil then
          local code = k.binds[slot]
          local has = (code ~= nil and Enum.KeyboardKeyCode[code] ~= nil)
          pcall(function()
            if has then c.keyboardKeyCode = Enum.KeyboardKeyCode[code] end
            c:SetVisible(on and has)
          end)
        end
      end
    end
  end
end

function V.applyPreset(idx)
  local p = V.PRESETS[idx]
  if p == nil then return end
  V.ui.preset = idx
  for i, k in ipairs(V.KEYMAP) do
    local want = p.map[i]
    if want ~= nil then
      k.binds = {}
      for j = 1, #want do k.binds[j] = want[j] end
      -- 按键提示的取值/可见性统一交给 V.syncKeyHints()
    end
  end
  V.ui.bindMode = "menu"
  V.menuBind()
  V.syncTopHints()
  V.layoutTopHints()
  V.syncKeyHints()
  if V.ui.presetTx then pcall(function() V.ui.presetTx.text = "预设：" .. p.name end) end
  print("PRESET " .. p.name)
  V.saveSettings()
end

-- 每个动作可绑 1~2 个键（binds）；cands 是手动换键时 binds[1] 的候选池
V.KEYMAP = {
  -- 候选列表规则：
  --   ① 第 1 个是默认值；
  --   ② **必须**包含三个预设里该动作可能用到的所有键（否则玩家切了预设后
  --      在键位页轮换就找不回来）—— 由 layout_test 的「候选覆盖预设」用例守着；
  --   ③ 除用户明确指定的键之外不要自行添加。
  { act = "left",  label = "左移",        binds = { "MoveLeftKey" },
    cands = { "MoveLeftKey", "CraftspersonKey38", "CraftspersonKey19" } },
  { act = "right", label = "右移",        binds = { "MoveRightKey" },
    cands = { "MoveRightKey", "CraftspersonKey39", "CraftspersonKey21" } },
  { act = "ccw",   label = "逆时针旋转",  binds = { "CraftspersonKey19" },
    cands = { "CraftspersonKey19", "CraftspersonKey12", "CraftspersonKey38", "MoveLeftKey" } },
  { act = "cw",    label = "顺时针旋转",  binds = { "CraftspersonKey20" },
    cands = { "CraftspersonKey20", "DropKey", "CraftspersonKey36", "CraftspersonKey39",
              "MoveBackwardKey" } },
  { act = "flip",  label = "180°旋转",    binds = { "CraftspersonKey16" },
    cands = { "CraftspersonKey16", "MoveLeftKey", "CraftspersonKey36", "CharacterSkill2Key",
              "CraftspersonKey15", "InteractKey" } },
  { act = "soft",  label = "软降",        binds = { "MoveBackwardKey" },
    cands = { "MoveBackwardKey", "CraftspersonKey37", "CraftspersonKey20" } },
  { act = "hard",  label = "硬降",        binds = { "JumpKey" },
    cands = { "JumpKey", "MoveForwardKey", "CraftspersonKey36" } },
  { act = "hold",  label = "暂存",        binds = { "CraftspersonKey21" },
    cands = { "CraftspersonKey21", "CraftspersonKey22", "SprintKey", "MoveRightKey",
              "CraftspersonKey41" } },
  { act = "restart", label = "重开",      binds = { "CharacterSkill3Key" },
    -- 注：千星键位枚举里**没有 F1~F4**（只有 F5~F10），所以用 F5 顶替
    cands = { "CharacterSkill3Key", "CharacterSkill1Key", "CraftspersonKey23" } },
  -- 撤销 / 重做只在练习模式生效（原版是 Ctrl+Z / Ctrl+Y，千星没有组合键 → 用单键）
  { act = "undo",  label = "撤销",        binds = { "CraftspersonKey12" },
    cands = { "CraftspersonKey12", "CraftspersonKey42" } },   -- Z / Backspace
  { act = "redo",  label = "重做",        binds = { "CraftspersonKey13" },
    cands = { "CraftspersonKey13" } },
}

function V.hot(x, y, w, h, fn)
  local ok, c = pcall(game.InstantiateClientUIControl, K.CURSOR_PREFAB, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    c.raycastTarget = true
    c:SetActive(true)
    c:SetVisible(true)
    c:AddCursorEventListener(Enum.CursorEventType.CursorClick, fn)
  end)
  return c
end

-- ---------------------------------------------------------------- 触屏按钮（移动端横屏）
-- 一个按钮 = 图标 + 文字 + 按/抬监听；按下调 V.doAction(act)、抬起调 V.endAction(act)，
-- 与键盘**完全同一条路径**（所以 DAS/ARR、锁定重置、预输入、防误硬降都自动一致）。
-- 触屏按钮**必须是正方形**（用户 2026-12-14 要求）：w = h、crossW = crossH。
-- 网格 2×2 用 150、十字键 3×3 用 120（3×3 块更大，再大就会顶到右下角的对手面板）。
V.TOUCH_BTN = { w = 150, h = 150, gap = 12, crossW = 120, crossH = 120, crossGap = 8 }
V.ui = V.ui or {}

function V.buildTouch()
  local B = V.TOUCH_BTN
  V.ui.touch = {}
  local list = V.ui.touch
  local acts = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold" }
  for _, act in ipairs(acts) do
    local bg = V.RECT(0, 0, B.w, B.h, "1b2245", 200, false)
    local tx = V.TEXT(0, 0, B.w, B.h, V.TOUCH_LABEL[act] or act, 18, "e8ecff", "Middle", 0)
    local hit = nil
    local ok, c = pcall(game.InstantiateClientUIControl, K.CURSOR_PREFAB, K.root)
    if ok and c ~= nil then
      hit = c
      pcall(function()
        c:SetPivot(0.5, 0.5)
        c:SetAnchorMin(0.5, 0.5)
        c:SetAnchorMax(0.5, 0.5)
        c.raycastTarget = true
        c:SetActive(true)
        c:SetVisible(false)
        c:AddCursorEventListener(Enum.CursorEventType.CursorDown, function()
          if not V.ui.touchOn then return end
          pcall(function() bg.imageColor = V.col("2ee6f6", 200) end)
          V.doAction(act)
        end)
        c:AddCursorEventListener(Enum.CursorEventType.CursorUp, function()
          if not V.ui.touchOn then return end
          pcall(function() bg.imageColor = V.col("1b2245", 200) end)
          V.endAction(act)
        end)
      end)
    end
    list[act] = { bg = bg, tx = tx, hit = hit }
  end
end

-- 预设 → 「格子→动作」映射（编辑与摆放都用这个）
function V.touchCellMap(idx)
  local L = V.TOUCH_LAYOUTS[idx or V.ui.touchLayout or 1]
  if L == nil then return nil end
  local out = { L = {}, R = {}, cols = L.cross and 3 or 2, rows = L.cross and 3 or 2,
                cross = L.cross and true or false }
  for act, cell in pairs(L.L) do out.L[cell[1] .. "," .. cell[2]] = act end
  for act, cell in pairs(L.R) do out.R[cell[1] .. "," .. cell[2]] = act end
  return out
end

-- 当前生效的映射：玩家自定义过就用自定义，否则用预设
function V.touchActive()
  if V.ui.touchCustom ~= nil then return V.ui.touchCustom end
  return V.touchCellMap(V.ui.touchLayout or 1)
end

function V.applyTouchPreset(idx)
  V.ui.touchLayout = idx
  V.ui.touchCustom = nil
  V.layoutTouch(idx)
end

-- 运行时触屏按钮的几何：**预览页必须用同一份**，否则「设置里看到的」和「手上按到的」不一致
function V.touchGeo(map)
  local B = V.TOUCH_BTN
  local cross = map ~= nil and map.cross == true
  local bw = cross and B.crossW or B.w
  local bh = cross and B.crossH or B.h
  local gap = cross and B.crossGap or B.gap
  local cols = map and map.cols or 2
  local rows = map and map.rows or 2
  local blockW = cols * bw + (cols - 1) * gap
  local blockH = rows * bh + (rows - 1) * gap
  local marginX, marginBottom = 56, 64
  local topY = K.DESIGN_H - marginBottom - blockH
  return {
    bw = bw, bh = bh, gap = gap, cols = cols, rows = rows,
    blockW = blockW, blockH = blockH, topY = topY,
    leftX = marginX, rightX = K.DESIGN_W - marginX - blockW,
    bottom = K.DESIGN_H - marginBottom,
  }
end

-- 把当前映射的按钮摆好（设计坐标 1920×1080；左右各一块贴角，避开棋盘）
function V.layoutTouch(idx)
  local M = V.touchActive()
  if M == nil or V.ui.touch == nil then return end
  local g = V.touchGeo(M)
  local bw, bh, gap = g.bw, g.bh, g.gap
  local leftX, rightX, topY = g.leftX, g.rightX, g.topY
  -- 先全部藏起来
  for _, it in pairs(V.ui.touch) do
    pcall(function() it.bg:SetVisible(false) end)
    pcall(function() it.tx:SetVisible(false) end)
    if it.hit ~= nil then pcall(function() it.hit:SetVisible(false) end) end
  end
  local function place(block, x0)
    for cell, act in pairs(block) do
      local it = V.ui.touch[act]
      if it ~= nil then
        local cc, rr = cell:match("(%d+),(%d+)")
        cc, rr = tonumber(cc), tonumber(rr)
        local x = x0 + cc * (bw + gap)
        local y = topY + rr * (bh + gap)
        V.place(it.bg, x, y, bw, bh)
        V.place(it.tx, x, y, bw, bh)
        pcall(function() it.tx.text = V.TOUCH_LABEL[act] or act end)
        if it.hit ~= nil then
          local l, t, r, b = V.snapRect(x, y, bw, bh)
          pcall(function()
            it.hit:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
            it.hit:SetSizeDelta(r - l, b - t)
          end)
        end
        if V.ui.touchOn then
          pcall(function() it.bg:SetVisible(true) end)
          pcall(function() it.tx:SetVisible(true) end)
          if it.hit ~= nil then pcall(function() it.hit:SetVisible(true) end) end
        end
      end
    end
  end
  place(M.L, leftX)
  place(M.R, rightX)
end

function V.showTouch(on)
  V.ui.touchOn = on and true or false
  V.layoutTouch(V.ui.touchLayout)
  -- 触屏时右下角要放按钮：对手面板缩到 cell 26（原 40），整体右对齐
  if V.layoutBotPanel ~= nil then V.layoutBotPanel(on and 26 or K.BOT_CELL) end
end

-- 对手面板按格子尺寸重摆（触屏模式缩小，给右下角的按钮让位）
function V.layoutBotPanel(cell)
  if view.botCells == nil then return end
  cell = cell or K.BOT_CELL
  K.BOT_CELL_CUR = cell
  local right = K.BOT_X + K.BOT_W
  local x = right - cell * 10
  for r = 0, 19 do
    for c = 0, 9 do
      local ctl = view.botCells[r * 10 + c + 1]
      if ctl ~= nil then V.place(ctl, x + c * cell, K.BOT_Y + r * cell, cell, cell) end
    end
  end
  if view.botAtkBg ~= nil then V.place(view.botAtkBg, x - 20, K.BOT_Y, 14, cell * 20) end
  if view.botLabel ~= nil then V.place(view.botLabel, x, K.BOT_Y - 32, cell * 10, 26) end
  if view.botInfo ~= nil then V.place(view.botInfo, x, K.BOT_Y + cell * 20 + 10, cell * 10, 24) end
end

-- 按键提示 + 点击热区（点图标等同按该键）
function V.khBtn(list, x, y, w, h, act, codeName)
  local c = V.kh(list, x, y, w, h, codeName)
  if list ~= nil then
    list[#list + 1] = V.hot(x, y, w, h, function() V.doAction(act) end)
  end
  return c
end

-- 「按键提示 + 文字」合并成一块点击区域
function V.hintRow(list, x, y, codeName, label, act, chipW, h, labelW)
  chipW = chipW or 58
  h = h or 38
  labelW = labelW or 96
  local c = V.kh(list, x, y, chipW, h, codeName)
  if list ~= nil then
    list[#list + 1] = V.TEXT(x + chipW + 8, y, labelW, h, label, 16, "8f9ac4", "Left")
    list[#list + 1] = V.hot(x - 6, y - 4, chipW + 8 + labelW + 12, h + 8, function() V.doAction(act) end)
  end
  return c
end

-- 只读提示行：按键提示 + 文字，自动居中（不可点）
function V.hintLine(list, y, items, h)
  h = h or 40
  local gap = 28
  local total = gap * (#items - 1)
  for i = 1, #items do
    local it = items[i]
    total = total + (it.code and (it.w or 58) or (it.tw or 60))
  end
  local x = (K.DESIGN_W - total) / 2
  for i = 1, #items do
    local it = items[i]
    if it.code then
      V.kh(list, x, y, it.w or 58, h, it.code)
      x = x + (it.w or 58)
    else
      list[#list + 1] = V.TEXT(x, y, it.tw or 60, h, it.text, 18, "5a6488", "Left")
      x = x + (it.tw or 60)
    end
    x = x + gap
  end
end

-- 带按键提示的按钮：底板 + [按键提示] + 文字 + 整块热区（内容居中）
function V.btnKey(list, x, y, w, h, codeName, label, fn, hex)
  if list == nil then return end
  -- ★ 触屏设备上不显示任何键盘键位：直接画成普通按钮
  if V.ui ~= nil and V.ui.touchDevice then
    list[#list + 1] = V.RECT(x, y, w, h, hex or "2a3358", 255, true)
    list[#list + 1] = V.TEXT(x, y, w, h, label, 22, "e8ecff", "Middle")
    list[#list + 1] = V.hot(x, y, w, h, fn)
    return
  end
  list[#list + 1] = V.RECT(x, y, w, h, hex or "2a3358", 255, true)
  local chipW = 62
  local _, cnt = label:gsub("[^\128-\191]", "")   -- UTF-8 码点数（中文按 1 个算）
  local labelW = cnt * 26 + 8
  local contentW = chipW + 16 + labelW
  local sx = x + math.max(12, (w - contentW) / 2)
  V.kh(list, sx, y + (h - 46) / 2, chipW, 46, codeName)
  list[#list + 1] = V.TEXT(sx + chipW + 16, y, labelW, h, label, 24, "e8ecff", "Left")
  list[#list + 1] = V.hot(x, y, w, h, fn)
end

-- 普通按钮：底板 + 文字 + 点击热区
function V.btn(list, x, y, w, h, label, fn, hex)
  if list == nil then return end
  list[#list + 1] = V.RECT(x, y, w, h, hex or "1b2245", 255, true)
  list[#list + 1] = V.TEXT(x, y, w, h, label, 22, "e8ecff", "Middle")
  list[#list + 1] = V.hot(x, y, w, h, fn)
end

-- 播放客户端 2D 音效（原速，不变调）；未填 ID 或接口不可用时静默跳过
function V.sfx(kind, _semis)
  local id = (K.SFX and K.SFX[kind]) or 0
  if type(id) ~= "number" or id <= 0 then return end
  if game == nil or game.PlayAudio2D == nil then return end
  pcall(game.PlayAudio2D, id)
end

-- 设置页的「返回」目标：从游戏里进设置要回游戏，从主菜单进要回主菜单。
-- 不能用 V.ui.prev —— 它会被「设置 → 键位 → 返回设置」这一跳覆盖成 "keys"，
-- 回设置后再按返回就掉回主菜单了（2026-12-13 真机反馈）。
function V.enterSettings()
  local cur = V.ui.screen
  if cur == "playing" or cur == "menu" then V.ui.back = cur end
  V.showScreen("settings")
end

function V.leaveSettings()
  V.showScreen(V.ui.back or "menu")
end

-- ============================================================ 15b. 房间人数自动识别
-- 千星的**客户端 Lua** 没有「在场玩家数」接口（节点图里有「获取在场所有玩家实体列表」）。
-- 所以做法是：让服务器节点图在开局时把人数写进一个全局自定义变量（`BF_Players`），
-- 客户端读它；读不到就按单人处理（1 人）。这样就不需要玩家先选「单人 / 多人」。
-- 节点图（3 个节点，服务器）：关卡开始时 → 获取在场玩家实体列表 → 列表长度
--                              → 设置全局自定义变量 BF_Players = 长度
V.playerCount = 1

function V.detectPlayers()
  V.playerCount = 1
  if game == nil or game.GetGlobalCustomVariableValue == nil then
    print("PLAYERS 无读取接口 → 按单人处理")
    netActive = false
    return 1
  end
  local CVE = Enum.CustomVariableEntityType
  local names = { "BF_Players", "BF_PlayerCount" }
  for i = 1, #names do
    local ok, v = pcall(game.GetGlobalCustomVariableValue, CVE.PlayerSelf, names[i])
    local n = ok and V.pickInt(v) or nil
    if n ~= nil and n >= 1 then
      V.playerCount = math.floor(n)
      netActive = (V.playerCount > 1)
      print(string.format("PLAYERS %d（来自 %s）联机=%s", V.playerCount, names[i], tostring(netActive)))
      return V.playerCount
    end
  end
  print("PLAYERS 未配置（单人 / 未建节点图）→ 按单人处理")
  netActive = false
  return 1
end

function V.showScreen(name)
  if V.ui.screen ~= name then V.ui.prev = V.ui.screen end
  V.ui.screen = name
  local function setVis(list, on)
    for i = 1, #list do
      local c = list[i]
      if c then pcall(function() c:SetVisible(on) end) end
    end
  end
  setVis(V.ui.menuCtl, name == "menu")
  setVis(V.ui.setCtl, name == "settings")
  if V.ui.keysCtl then setVis(V.ui.keysCtl, name == "keys") end
  if V.ui.touchPageCtl then setVis(V.ui.touchPageCtl, name == "touchpage") end
  if V.ui.mask then pcall(function() V.ui.mask:SetVisible(name ~= "playing") end) end
  if V.syncKeyHints ~= nil then V.syncKeyHints() end
  -- 触屏按钮只在「游戏」界面出现（菜单/设置里会盖住 UI）
  if V.ui.touchDevice ~= nil then V.showTouch(V.ui.touchDevice and name == "playing") end
  if name == "menu" then V.refreshMenu() end
  if name == "settings" then V.refreshSettings() end
  if name == "touchpage" then V.refreshTouchPage() end
  -- 只在「游戏 ↔ 菜单」真正切换时重建监听，避免每次切屏都重绑
  local want = (name == "playing") and "game" or "menu"
  if V.ui.bindMode ~= want then
    V.ui.bindMode = want
    if want == "game" then V.rebind() else V.menuBind() end
  end
end

function V.refreshMenu()
  for i, _ in ipairs(V.MODES) do
    local on = (V.ui.sel == i)
    local bg = V.ui.modeBg[i]
    local tx = V.ui.modeTx[i]
    if bg then pcall(function() bg.imageColor = V.col(on and "1b3a4a" or "12172e") end) end
    if tx then pcall(function() tx.fontColor = V.col(on and "2ee6f6" or "8f9ac4") end) end
  end
  V.refreshVsOptions()
end

-- 人机对战调节行：只在选中 BOT 模式时显示；chip 高亮当前规则预设
function V.refreshVsOptions()
  local VS = V.ui and V.ui.vsCtl
  if VS == nil then return end
  local def = V.MODES[V.ui.sel or 1]
  local isBot = def ~= nil and (def.id == "bot_quad" or def.id == "bot_hydrogen")
  for i = 1, #VS do
    local c = VS[i]
    if c ~= nil then pcall(function() c:SetVisible(isBot) end) end
  end
  if not isBot then return end
  for _, ch in ipairs(V.ui.vsChips or {}) do
    local on = (tune.vsPreset == ch.id)
    if ch.bg ~= nil then pcall(function() ch.bg.imageColor = V.col(on and "1b3a4a" or "1b2245") end) end
    if ch.tx ~= nil then pcall(function() ch.tx.fontColor = V.col(on and "2ee6f6" or "8f9ac4") end) end
  end
  if V.ui.vsPpsTx ~= nil then
    pcall(function() V.ui.vsPpsTx.text = string.format("%.1f", tune.vsPps or 1.2) end)
    pcall(function()
      V.ui.vsPpsTx.fontColor = V.col((tune.vsPreset == "pps") and "e8ecff" or "5a6488")
    end)
  end
end

function V.framesOf(ms) return math.floor((ms or 0) / V.FRAME_MS + 0.5) end

-- 锁定延迟的高阶收紧（20 级起取 min(滑块, M 档表)）现在由规则层 lockDelayMs() 直接算，
-- 视图不再改写 tune.lock —— 否则设置里的滑块值会被运行时的封顶值覆盖掉。

-- ============================================================ 触屏按键布局页
V.TOUCH_ACTS = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold", "" }

-- 该动作是否已经在别的格子里用了（同一动作不能占两个格子）
function V.touchActUsed(map, act, exceptBlock, exceptCell)
  if act == "" then return false end
  for _, blk in ipairs({ "L", "R" }) do
    for cell, a in pairs(map[blk] or {}) do
      if a == act and not (blk == exceptBlock and cell == exceptCell) then return true end
    end
  end
  return false
end

-- 把指定动作指派给某格子：动作已被别的格子占用时，两个格子互换
function V.touchAssign(block, col, row, act)
  local map = V.touchActive()
  if map == nil then return end
  if V.ui.touchCustom == nil then
    local copy = { L = {}, R = {}, cols = map.cols, rows = map.rows, cross = map.cross }
    for _, blk in ipairs({ "L", "R" }) do
      for cell, a in pairs(map[blk] or {}) do copy[blk][cell] = a end
    end
    V.ui.touchCustom = copy
    map = copy
  end
  local key = col .. "," .. row
  local old = map[block][key]
  if act == "" then
    map[block][key] = nil
  else
    -- 该动作现在在哪一格？
    local fromBlock, fromKey = nil, nil
    for _, blk in ipairs({ "L", "R" }) do
      for cell, a in pairs(map[blk] or {}) do
        if a == act and not (blk == block and cell == key) then
          fromBlock, fromKey = blk, cell
        end
      end
    end
    if fromBlock ~= nil then
      -- 互换：对方拿到原来的动作（可能是空）
      if old == nil then map[fromBlock][fromKey] = nil else map[fromBlock][fromKey] = old end
    end
    map[block][key] = act
  end
  V.layoutTouch(V.ui.touchLayout)
  V.refreshTouchPage()
end

-- 把某个格子的动作往后/往前换一个（跳过已被占用的动作）
function V.touchCycle(block, col, row, dir)
  local map = V.touchActive()
  if map == nil then return end
  -- 复制成自定义映射（第一次编辑时从预设拷一份）
  if V.ui.touchCustom == nil then
    local copy = { L = {}, R = {}, cols = map.cols, rows = map.rows, cross = map.cross }
    for _, blk in ipairs({ "L", "R" }) do
      for cell, a in pairs(map[blk] or {}) do copy[blk][cell] = a end
    end
    V.ui.touchCustom = copy
    map = copy
  end
  local key = col .. "," .. row
  local cur = map[block][key] or ""
  local n = #V.TOUCH_ACTS
  local idx = 0
  for i, a in ipairs(V.TOUCH_ACTS) do if a == cur then idx = i end end
  for _ = 1, n do
    idx = ((idx - 1 + dir) % n) + 1
    local cand = V.TOUCH_ACTS[idx]
    if not V.touchActUsed(map, cand, block, key) then
      if cand == "" then map[block][key] = nil else map[block][key] = cand end
      break
    end
  end
  V.layoutTouch(V.ui.touchLayout)
  V.refreshTouchPage()
end

-- 预览区：**直接摆到运行时按钮的位置上**（见 V.touchGeo），不再单独居中/缩放。
-- 这样「设置里看到的格子」就是「手上按到的格子」：位置、大小、左右贴角完全一致。
function V.layoutTouchPreview()
  local map = V.touchActive()
  if map == nil or V.ui.touchPageSlots == nil then return end
  local g = V.touchGeo(map)
  local cols, rows = g.cols, g.rows
  local blocks = { L = g.leftX, R = g.rightX }
  for key, slot in pairs(V.ui.touchPageSlots) do
    local used = (slot.col < cols and slot.row < rows)
    local bx = blocks[slot.block]
    if used then
      local x = bx + slot.col * (g.bw + g.gap)
      local y = g.topY + slot.row * (g.bh + g.gap)
      V.place(slot.bg, x, y, g.bw, g.bh)
      V.place(slot.tx, x, y, g.bw, g.bh)
      local hot = V.ui.touchPageHot and V.ui.touchPageHot[key]
      if hot ~= nil then
        local l, t, r, b = V.snapRect(x, y, g.bw, g.bh)
        pcall(function()
          hot:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
          hot:SetSizeDelta(r - l, b - t)
          hot:SetVisible(true)
        end)
      end
    else
      pcall(function() slot.bg:SetVisible(false) end)
      pcall(function() slot.tx:SetVisible(false) end)
      local hot = V.ui.touchPageHot and V.ui.touchPageHot[key]
      if hot ~= nil then pcall(function() hot:SetVisible(false) end) end
    end
  end
  V.ui.touchPageGeo = g
  -- 两块的名字贴在各自上方（运行时那块的位置）
  if V.ui.touchPageLabelL ~= nil then
    V.place(V.ui.touchPageLabelL, g.leftX, g.topY - 34, g.blockW, 28)
  end
  if V.ui.touchPageLabelR ~= nil then
    V.place(V.ui.touchPageLabelR, g.rightX, g.topY - 34, g.blockW, 28)
  end
end

function V.refreshTouchPage()
  local map = V.touchActive()
  if map == nil or V.ui.touchPageSlots == nil then return end
  local sel = V.ui.touchSel or { block = "L", col = 0, row = 0 }
  V.ui.touchSel = sel
  if V.ui.touchPresetTx ~= nil then
    local L = V.TOUCH_LAYOUTS[V.ui.touchLayout or 1]
    local extra = (V.ui.touchCustom ~= nil) and "（已自定义）" or ""
    pcall(function() V.ui.touchPresetTx.text = (L and L.name or "?") .. extra end)
  end
  V.layoutTouchPreview()
  for key, slot in pairs(V.ui.touchPageSlots) do
    local inGrid = (slot.col < map.cols and slot.row < map.rows)
    local act = inGrid and (map[slot.block] and map[slot.block][slot.col .. "," .. slot.row]) or nil
    local on = (sel.block == slot.block and sel.col == slot.col and sel.row == slot.row)
    pcall(function() slot.bg:SetVisible(inGrid) end)
    pcall(function() slot.tx:SetVisible(inGrid) end)
    if inGrid then
      pcall(function()
        slot.tx.text = act and (V.TOUCH_LABEL[act] or act) or ""
        slot.tx.fontColor = V.col(act and "e8ecff" or "3a4160")
        slot.bg.imageColor = V.col(on and "1b3a4a" or (act and "1b2245" or "101528"))
      end)
    end
  end
  -- 预设 chip 高亮
  for i, chip in ipairs(V.ui.touchPresetChips or {}) do
    local on = (V.ui.touchLayout == i)
    pcall(function() chip.bg.imageColor = V.col(on and "1b3a4a" or "1b2245") end)
    pcall(function() chip.tx.fontColor = V.col(on and "2ee6f6" or "8f9ac4") end)
  end
  -- 动作 chip 高亮（当前格子正在用的那个 + 已被占用的置灰）
  local curAct = map[sel.block] and map[sel.block][sel.col .. "," .. sel.row]
  for _, chip in ipairs(V.ui.touchActChips or {}) do
    local isCur = (chip.act == (curAct or ""))
    local used = (chip.act ~= "") and V.touchActUsed(map, chip.act, nil, nil)
    pcall(function()
      chip.bg.imageColor = V.col(isCur and "1b3a4a" or "1b2245")
      chip.tx.fontColor = V.col(isCur and "2ee6f6" or (used and "5a6488" or "8f9ac4"))
    end)
  end
  if V.ui.touchApplyTx ~= nil then
    local act = map[sel.block] and map[sel.block][sel.col .. "," .. sel.row]
    pcall(function()
      V.ui.touchApplyTx.text = string.format("当前格子：%s → %s", (sel.block == "L") and "左手块" or "右手块",
        act and (V.TOUCH_LABEL[act] or act) or "（空）")
      V.ui.touchApplyTx.fontColor = V.col("ffd23f")
    end)
  end
end

function V.refreshSettings()
  for i, r in ipairs(V.ROWS) do
    local v = V.ui.rowVal[i]
    if v then
      local val
      if r.touchSel then
        local L = V.TOUCH_LAYOUTS[V.ui.touchLayout or 1]
        val = L and L.name or "?"
      elseif r.opts then
        -- r.values 给出「存进 tune 的值 → 下标」；没给就用 preMode 的老三档
        local vals = r.values or ({ "off", "click", "hold" })
        local idx = 1
        for k = 1, #vals do
          if tune[r.key] == vals[k] then idx = k end
        end
        val = r.opts[idx] or "?"
      elseif r.bool then
        val = tune[r.key] and "开" or "关"
      elseif r.count then
        val = tostring(tune[r.key] or 0) .. " " .. (r.unit or "次")
      else
        local src = (r.key == "lock") and (V.ui.lockSlider or tune.lock) or tune[r.key]
        local f = V.framesOf(src)
        if (r.key == "dcd" or r.key == "hardGuardMs") and (tonumber(tune[r.key]) or 0) <= 0 then
          val = "关闭（0ms）"
        else
          val = string.format("%d 帧 · %dms", f, math.floor(f * V.FRAME_MS + 0.5))
        end
      end
      pcall(function() v.text = val end)
      local on = (V.ui.row == i)
      pcall(function() v.fontColor = V.col(on and "2ee6f6" or "e8ecff") end)
    end
  end
end

-- ============================================================ 13.5 奇域结算（关卡结算）
-- 官方规则（查官方文档，见 docs/交接/HANDOFF-20261214-奇域结算.md）：
--   · 关卡结算**只能由服务端节点图触发**：先给每个玩家「设置玩家结算成功状态」（未定/胜利/失败），
--     可选「设置玩家结算排名数值」「设置玩家结算计分板展示数据」，最后「结算关卡」——后者会**立刻
--     结束整局**，并把结果交给外围系统（排行榜 / 竞技段位）；
--   · 结算界面样式、是否启用游戏内排名、排名数值比较方向，都在【关卡设置 → 结算】里配；
--   · 客户端 Lua 没有结算接口，只能发信号 → 本脚本发 `BF_Settle`，节点图照文档 §2 连即可。
-- 结算分两步（用户 2026-12-14 要求「先只记录胜场，退出/手动才结算」）：
--   · 每局结束：只发「记录胜场」（参数1 = 0），**不结束关卡**；
--   · 玩家按「结算并结束」：发「立刻结算」（参数1 = 1）→ 服务端遍历玩家设胜利 + 结算关卡。
-- 信号定义不用改，还是 BF_Settle 的 6 个整数，只是参数1 从「结果」变成「动作」。
K.SETTLE_KIND_RECORD = 0   -- 只记录胜场（每局结束自动发）
K.SETTLE_KIND_NOW = 1      -- 立刻结算（手动按钮）

-- 载荷：{动作, 分数, 消行, 等级, 用时秒, 胜场}（发送与测试共用，纯读）
function V.settlePayload(kind)
  return {
    kind or K.SETTLE_KIND_RECORD, math.floor(score or 0), math.floor(lines or 0),
    math.floor(level or 1), math.floor((playMs or 0) / 1000),
    math.floor(V.ui.wins or 0),
  }
end

local function sendSettle(kind)
  local p = V.settlePayload(kind)
  local ok = pcall(function()
    local sig = game.ServerSignal("BF_Settle")
    for i = 1, #p do sig:AddInt(p[i]) end
    sig:SendSignal()
  end)
  print(string.format("SETTLE send kind=%d %s | %s", kind, tostring(ok), table.concat(p, ",")))
  return ok
end

-- 每局结束：只记录胜场（一局一次）
function V.settleRecord()
  if V.ui.recordedSeq == V.gameSeq then return false end
  V.ui.recordedSeq = V.gameSeq
  return sendSettle(K.SETTLE_KIND_RECORD)
end

-- 手动结算：暂停 / 本局结束面板上的「结算并结束」（一局一次）
function V.settleNow()
  if V.ui.settleReq == V.gameSeq then return false end
  V.ui.settleReq = V.gameSeq
  print("SETTLE manual request")
  return sendSettle(K.SETTLE_KIND_NOW)
end

-- ============================================================ 14. 局内存档（设置持久化）
-- 读取：客户端可直接读玩家实体上的自定义变量（局内存档变量），读档在实体创建前完成
-- 写入：客户端不能写，需要发信号给服务器节点图「设置自定义变量」
-- 需要奇匠 Lv.4 解锁局内存档；未配置时这里全部静默跳过，不影响游戏
V.SAVE_VARS = {
  "BF_das", "BF_arr", "BF_sdf", "BF_lock", "BF_resets",
  "BF_spawn", "BF_clear", "BF_ghost", "BF_guard", "BF_preset", "BF_pre", "BF_bfcap",
}

-- 预输入方式在存档里用 1/2/3 表示 关闭 / 点击 / 按住
V.PRE_ORDER = { "off", "click", "hold" }
function V.preIdx(which)
  local m = ((which == "hold") and tune.preHold or tune.preRotate) or "click"
  for i = 1, #V.PRE_ORDER do if V.PRE_ORDER[i] == m then return i end end
  return 2
end

function V.savePayload()
  return {
    V.framesOf(tune.das), V.framesOf(tune.arr), V.framesOf(tune.sdf),
    V.framesOf(V.ui.lockSlider or tune.lock), math.floor(tune.resets or 0),
    V.framesOf(tune.spawnWait), V.framesOf(tune.clearWait),
    tune.ghost and 1 or 0, ((tonumber(tune.hardGuardMs) or 0) > 0) and 1 or 0, V.ui.preset or 1,
    V.preIdx("rotate"), math.floor(tune.bfCap or 14),
  }
end

function V.saveSettings()
  -- 本版没有启用局内存档（要奇匠 Lv.4）：不要发空信号，也不要把状态写成「已写入」
  if not V.SAVE_ENABLED then
    V.showSaveOff()
    return false
  end
  local p = V.savePayload()
  local ok = pcall(function()
    local sig = game.ServerSignal("BF_SetSave")
    for i = 1, #p do sig:AddInt(p[i]) end
    sig:SendSignal()
  end)
  -- 存档状态直接显示在设置页底部：真机上「存了没有」一眼可见
  V.setSaveStatus(ok and ("已写入 " .. #p .. " 项（本玩家）") or "写入失败：信号不可用", ok)
  print("SAVE send " .. tostring(ok) .. " | " .. table.concat(p, ","))
end

-- 存档状态行（设置页底部）：未配置 / 已读取 N 项 / 已写入
V.DIAG = false   -- 作者诊断信息（含「奇匠 Lv.4」这类玩家看不懂的字样）：上线前关掉
V.SAVE_ENABLED = false   -- 本版未接入局内存档（等奇匠 Lv.4）；启用时改 true
V.SAVE_OFF_TEXT = "设置仅本局有效，退出关卡后恢复默认"
V.saveStatus = V.SAVE_OFF_TEXT
function V.setSaveStatus(text, good)
  V.saveStatus = "存档：" .. text
  if V.ui ~= nil and V.ui.saveStatusTx ~= nil then
    V.setText(V.ui.saveStatusTx, V.saveStatus, good and "2ee6f6" or "ffd23f")
  end
end
function V.showSaveOff()
  V.saveStatus = V.SAVE_OFF_TEXT
  if V.ui ~= nil and V.ui.saveStatusTx ~= nil then
    V.setText(V.ui.saveStatusTx, V.saveStatus, "ffd23f")
  end
end

-- 取一个整数值：兼容「整数」/「单字段结构体」/「按名取字段」几种返回形态
function V.pickInt(v, field)
  if type(v) == "number" then return v end
  if type(v) == "table" then
    if field ~= nil and type(v[field]) == "number" then return v[field] end
    if type(v.v) == "number" then return v.v end
    if type(v[1]) == "number" then return v[1] end
  end
  return nil
end

V.SAVE_FIELDS = { "das", "arr", "sdf", "lock", "resets", "spawn", "clear", "ghost", "guard", "preset", "pre", "bfcap" }

-- 作者侧固化：把 K.SAVED_TUNE 里的值套到 tune 上（没有局内存档时的默认值）
function V.applySavedTune()
  local s = K.SAVED_TUNE
  if type(s) ~= "table" then return false end
  if s.das then tune.das = s.das end
  if s.arr then tune.arr = s.arr end
  if s.sdf then tune.sdf = s.sdf end
  if s.lock then tune.lock = s.lock; V.ui.lockSlider = s.lock end
  if s.resets then tune.resets = s.resets end
  if s.spawnWait then tune.spawnWait = s.spawnWait end
  if s.clearWait then tune.clearWait = s.clearWait end
  if s.ghost ~= nil then tune.ghost = s.ghost and true or false end
  if s.hardGuard ~= nil then
    tune.hardGuard = s.hardGuard and true or false
    if not tune.hardGuard then tune.hardGuardMs = 0 end     -- 旧存档里「关」= 窗口 0ms
  end
  if s.hardGuardMs then tune.hardGuardMs = s.hardGuardMs end
  if s.preRotate then tune.preRotate = s.preRotate end
  if s.preHold then tune.preHold = s.preHold end
  if s.preMode then          -- 旧存档只有一个预输入开关：两项都继承
    tune.preRotate, tune.preHold = s.preMode, s.preMode
    tune.preMode = nil
  end
  if s.bfCap then tune.bfCap = s.bfCap end
  if s.preset and V.PRESETS[s.preset] ~= nil then V.ui.preset = s.preset end
  V.applyPreset(V.ui.preset or 1)
  V.refreshSettings()
  print("SAVE 使用作者固化默认值 K.SAVED_TUNE")
  return true
end

-- 导出当前手感为一行 Lua，贴回 K.SAVED_TUNE 即可固化（不依赖局内存档）
function V.exportTune()
  local t = string.format(
    "K.SAVED_TUNE = { das = %d, arr = %d, sdf = %d, lock = %d, resets = %d, spawnWait = %d, " ..
    "clearWait = %d, ghost = %s, hardGuardMs = %d, preset = %d, preRotate = \"%s\", preHold = \"%s\", bfCap = %d }",
    V.framesOf(tune.das), V.framesOf(tune.arr), V.framesOf(tune.sdf),
    V.framesOf(V.ui.lockSlider or tune.lock), math.floor(tune.resets or 0),
    V.framesOf(tune.spawnWait), V.framesOf(tune.clearWait),
    tune.ghost and "true" or "false", math.floor(tonumber(tune.hardGuardMs) or 0),
    V.ui.preset or 1, tune.preRotate or "click", tune.preHold or "click",
    math.floor(tune.bfCap or 14))
  print("SAVE 导出：" .. t)
  if V.ui.exportTx ~= nil then
    V.setText(V.ui.exportTx, t, "2ee6f6")
    V.ui.tipExport = 8.0
  end
  return t
end

function V.loadSettings()
  V.applySavedTune()
  if not V.SAVE_ENABLED then
    V.showSaveOff()
    V.applyPreset(V.ui.preset or 1)
    return
  end
  if game.GetGlobalCustomVariableValue == nil then
    print("SAVE 无读取接口，跳过")
    V.applyPreset(V.ui.preset or 1)   -- 没存档也要应用默认预设
    return
  end
  local CVE = Enum.CustomVariableEntityType
  local got = {}

  -- 方案 A：一个结构体变量 BF_Settings，字段名 das/arr/...（推荐）
  local okA, whole = pcall(game.GetGlobalCustomVariableValue, CVE.PlayerSelf, "BF_Settings")
  if okA and type(whole) == "table" then
    for i, f in ipairs(V.SAVE_FIELDS) do got[i] = V.pickInt(whole, f) end
    print("SAVE 读到 BF_Settings（结构体）字段数=" .. tostring(#got))
  else
    -- 方案 B：10 个独立变量 BF_das / BF_arr / ...
    for i, name in ipairs(V.SAVE_VARS) do
      local ok, v = pcall(game.GetGlobalCustomVariableValue, CVE.PlayerSelf, name)
      if ok then got[i] = V.pickInt(v) end
    end
  end

  local n = 0
  for i = 1, #V.SAVE_FIELDS do if got[i] ~= nil then n = n + 1 end end
  if n == 0 then
    print("SAVE 无存档（未配置局内存档 / 首次进入 / 未到 Lv.4），使用默认值")
    if V.DIAG then
      V.setSaveStatus("未配置（需要局内存档 · 奇匠 Lv.4）→ 用默认值", false)
    else
      V.setSaveStatus("未启用（本局设置不会保留到下次进入）", false)
    end
    V.applyPreset(V.ui.preset or 1)   -- 没存档也要应用默认预设
    return
  end
  V.setSaveStatus(string.format("已读取 %d 项（本玩家）", n), true)

  local function applyF(idx, key, target)
    local v = got[idx]
    if v ~= nil and v > 0 then
      if target == "lock" then V.ui.lockSlider = v * V.FRAME_MS
      else tune[key] = v * V.FRAME_MS end
    end
  end
  applyF(1, "das"); applyF(2, "arr"); applyF(3, "sdf")
  applyF(4, nil, "lock")
  if got[5] ~= nil then tune.resets = math.max(0, math.floor(got[5])) end
  applyF(6, "spawnWait"); applyF(7, "clearWait")
  if got[8] ~= nil then tune.ghost = (got[8] ~= 0) end
  if got[9] ~= nil then
    tune.hardGuard = (got[9] ~= 0)
    tune.hardGuardMs = tune.hardGuard and 50 or 0        -- 节点图只存开/关 → 映射成 50ms / 0ms
  end
  if got[10] ~= nil and got[10] >= 1 and got[10] <= #V.PRESETS then
    V.ui.preset = math.floor(got[10])
    V.applyPreset(V.ui.preset)
  end
  if got[11] ~= nil and got[11] >= 1 and got[11] <= #V.PRE_ORDER then
    local pm = V.PRE_ORDER[math.floor(got[11])]
    tune.preRotate, tune.preHold = pm, pm
  end
  if got[12] ~= nil and got[12] >= 8 and got[12] <= 20 then
    tune.bfCap = math.floor(got[12])
  end
  print(string.format("SAVE 已载入 das=%s arr=%s sdf=%s lock=%s resets=%s spawn=%s clear=%s ghost=%s guard=%s preset=%s pre=%s",
    tostring(got[1]), tostring(got[2]), tostring(got[3]), tostring(got[4]), tostring(got[5]),
    tostring(got[6]), tostring(got[7]), tostring(got[8]), tostring(got[9]), tostring(got[10]),
    tostring(tune.preMode)))
  if V.refreshSettings then V.refreshSettings() end
end

function V.adjust(dir)
  local r = V.ROWS[V.ui.row]
  if r == nil then return end
  if r.bool then
    tune[r.key] = not tune[r.key]
  elseif r.touchSel then
    local n = #V.TOUCH_LAYOUTS
    local cur = V.ui.touchLayout or 1
    cur = cur + dir
    if cur < 1 then cur = n end
    if cur > n then cur = 1 end
    V.ui.touchLayout = cur
    V.layoutTouch(cur)
  elseif r.opts then
    -- r.values 给了「显示名 → 存进 tune 的值」映射；没给就沿用 preMode 的三档
    local vals = r.values or ({ "off", "click", "hold" })
    local cur = 1
    for k, name in ipairs(r.opts) do
      if tune[r.key] == vals[k] then cur = k end
    end
    cur = cur + dir
    if cur < 1 then cur = #r.opts end
    if cur > #r.opts then cur = 1 end
    tune[r.key] = vals[cur]
  elseif r.count then
    local v = (tune[r.key] or 0) + dir
    if v < r.min then v = r.min end
    if v > r.max then v = r.max end
    tune[r.key] = v
  else
    local cur = (r.key == "lock") and (V.ui.lockSlider or tune.lock) or tune[r.key]
    local f = V.framesOf(cur) + dir
    if f < r.minf then f = r.minf end
    if f > r.maxf then f = r.maxf end
    if r.key == "lock" then
      V.ui.lockSlider = f * V.FRAME_MS
      tune.lock = V.ui.lockSlider        -- 滑块值就是设置值；高阶收紧由 lockDelayMs() 运行时取 min
    else
      tune[r.key] = f * V.FRAME_MS
    end
  end
  V.refreshSettings()
  print(string.format("TUNE %s = %s", r.key, tostring(tune[r.key])))
  V.saveSettings()
end

function V.keyAdjust(dir)
  local i = V.ui.krow or 1
  local k = V.KEYMAP[i]
  if k == nil then return end
  local cur = k.binds[1]
  local n = #k.cands
  local pos = 1
  for j = 1, n do
    if k.cands[j] == cur then pos = j break end
  end
  pos = ((pos - 1 + dir) % n) + 1
  k.binds[1] = k.cands[pos]
  local c = nil
  if V.ui.keyHint ~= nil and V.ui.keyHint[i] ~= nil then c = V.ui.keyHint[i][1] end
  if c then pcall(function() c.keyboardKeyCode = Enum.KeyboardKeyCode[k.binds[1]] end) end
  V.ui.bindMode = "menu"
  V.menuBind()
  V.syncTopHints()
  V.layoutTopHints()
  V.syncKeyHints()
  print("KEY " .. k.act .. " -> " .. k.binds[1])
end

function V.startGame()
  local def = V.MODES[V.ui.sel or 1]
  V.ui.mode = def.id                      -- 鼠标点卡片只改 sel，这里统一推导 mode
  -- 菜单 id → 规则层 mode：垃圾训练复用 backfire 的场地语义；两个 BOT 模式走对人战
  tune.garbageTrain = (def.id == "garbage")
  if def.id == "garbage" then
    tune.mode = "backfire"
  elseif def.id == "bot_quad" or def.id == "bot_hydrogen" then
    tune.mode = "versus"
  else
    tune.mode = def.id
  end
  V.botKind = (def.id == "bot_quad") and "quad" or ((def.id == "bot_hydrogen") and "hydrogen" or nil)
  V.gameSeq = (V.gameSeq or 0) + 1
  V.ui.restartAt, V.ui.restartHint = nil, 0
  V.reseed()
  reset(false)                            -- 先出空场地，第一块留到倒计时结束
  if tune.mode == "master" then level = 20 end   -- 大师：内部 20 级 = M10（engine.js:1786）
  if V.botKind ~= nil and (BFBOT == nil or BFBOT[V.botKind] == nil) then
    -- BOT 还没装配进来（移植中）：不要假装开了对局
    print("BOT 不可用：" .. tostring(V.botKind))
    V.ui.mode = "marathon"; tune.mode = "marathon"; tune.garbageTrain = false
    V.ui.sel = 1
    V.botKind = nil
    if V.ui.menuTip ~= nil then
      V.setText(V.ui.menuTip, "这个 BOT 还没装配进千星版本", "ff5c7a")
      V.ui.tip = 3.0
    end
    V.showScreen("menu")
    return
  end
  -- 对手场地：开局重置 / 非对战模式关掉
  if V.botKind ~= nil then
    botStart(V.botKind, bagSeedIn)
    if view.botLabel ~= nil then
      V.setText(view.botLabel, (V.botKind == "quad") and "对手 · 困难（DeepSeek-Quad）"
        or "对手 · 地狱（Hydrogen-TSpin）", "8f9ac4")
    end
    print("BOT start kind=" .. tostring(V.botKind))
  else
    botStop()
  end
  V.showBotPanel(V.botKind ~= nil)
  -- 有攻击条的模式（人机对战 / 反噬练习 / 核弹练习）左栏都要让位，不只是对战
  local atkShown = (V.botKind ~= nil) or soloBackfireMode() or soloNukeMode()
  V.shiftLeft(atkShown and -26 or 0)
  view.botKey = {}                             -- 重开时强制整块对手棋盘重画
  if trainingMode() then
    -- 训练场（练习 / 反噬 / 核弹 / 垃圾训练）开局不显示 3-2-1 倒计时（engine.js:1807）
    countdownActive = false
    spawnFirstAfterCountdown()
  else
    startGameCountdown(def.name)
  end
  V.showScreen("playing")
  print("START mode=" .. tostring(V.ui.mode) .. " bot=" .. tostring(V.botKind))
end

function V.buildUI()
  V.ui.menuCtl, V.ui.setCtl = {}, {}
  V.ui.dynHint = {}
  V.ui.modeBg, V.ui.modeTx, V.ui.rowVal = {}, {}, {}
  local M = V.ui.menuCtl
  local S = V.ui.setCtl

  -- 顶栏按钮：游戏中用鼠标点开菜单/设置
  V.ui.hudCtl = {}
  local HC = V.ui.hudCtl
  local function topBtn(x, w, label, fn)
    HC[#HC + 1] = V.RECT(x, 10, w, 38, "1b2245", 255, true)
    HC[#HC + 1] = V.TEXT(x, 12, w, 34, label, 16, "e8ecff", "Middle")
    HC[#HC + 1] = V.hot(x, 10, w, 38, fn)
  end
  -- 顶栏左半：品牌之后放「菜单 / 设置 / 暂停」；右半整段留给 8 组按键提示
  -- （动态排布，见 V.layoutTopHints；最左只到 x≈654，不会压到按钮）
  topBtn(300, 92, "菜单", function() V.showScreen("menu") end)
  topBtn(400, 92, "设置", function() V.enterSettings() end)
  topBtn(500, 92, "暂停", function() V.togglePause() end)

  V.buildOverlay()   -- 暂停 / 结算 / 倒计时遮罩（必须建在菜单遮罩之前，才不会盖在菜单上）
  V.ui.mask = V.RECT(0, 0, K.DESIGN_W, K.DESIGN_H, "070913", 228, true)

  M[#M + 1] = V.TEXT(0, 96, K.DESIGN_W, 76, "方块狂潮", 64, "2ee6f6", "Middle")
  M[#M + 1] = V.TEXT(0, 168, K.DESIGN_W, 30, "BLOCKFALL", 20, "8f9ac4", "Middle")
  M[#M + 1] = V.TEXT(0, 204, K.DESIGN_W, 28,
    "SRS 旋转 · 7-bag 随机 · 幽灵落点 · Lock Delay · T-Spin · B2B · Perfect Clear", 16, "8f9ac4", "Middle")
  V.ui.menuTip = V.TEXT(0, 232, K.DESIGN_W, 26, "", 16, "ff5c7a", "Middle")
  M[#M + 1] = V.ui.menuTip

  -- 8 种模式：2 列 × 4 行卡片（单人 6 种 + 两种 BOT 对手）
  K.MENU_COLS = 2
  K.MENU_CARD_W, K.MENU_CARD_H = 400, 84
  K.MENU_GAP_X, K.MENU_GAP_Y = 20, 12
  local gridW = K.MENU_COLS * K.MENU_CARD_W + (K.MENU_COLS - 1) * K.MENU_GAP_X
  local gridX = (K.DESIGN_W - gridW) / 2
  for i, m in ipairs(V.MODES) do
    local col = (i - 1) % K.MENU_COLS
    local row = math.floor((i - 1) / K.MENU_COLS)
    local x = gridX + col * (K.MENU_CARD_W + K.MENU_GAP_X)
    local y = 258 + row * (K.MENU_CARD_H + K.MENU_GAP_Y)
    V.ui.modeBg[i] = V.RECT(x, y, K.MENU_CARD_W, K.MENU_CARD_H, "12172e", 255, true)
    M[#M + 1] = V.ui.modeBg[i]
    M[#M + 1] = V.TEXT(x + 18, y + 10, K.MENU_CARD_W - 36, 38, m.name, 24, "8f9ac4", "Left")
    V.ui.modeTx[i] = M[#M]
    M[#M + 1] = V.TEXT(x + 18, y + 48, K.MENU_CARD_W - 36, 26, m.desc, 16, "5a6488", "Left")
    local idx = i
    M[#M + 1] = V.hot(x, y, K.MENU_CARD_W, K.MENU_CARD_H, function()
      V.ui.sel = idx
      V.refreshMenu()
    end)
  end

  local gridBottom = 258 + 3 * (K.MENU_CARD_H + K.MENU_GAP_Y) + K.MENU_CARD_H

  -- 人机对战调节（只在选中 BOT 模式时显示）：规则预设 + 对手速度
  V.ui.vsCtl, V.ui.vsChips = {}, {}
  local VS = V.ui.vsCtl
  local vy = gridBottom + 12
  local LAY = K.LABELS or {}
  VS[#VS + 1] = V.TEXT(gridX, vy, 64, 46, "规则", 16, "8f9ac4", "Left")
  local vsPresets = { { id = "lead", name = "领先 2 块" }, { id = "pps", name = "PPS 控速" }, { id = "alt", name = "玩家先放" } }
  for i, p in ipairs(vsPresets) do
    local x = gridX + 66 + (i - 1) * 126
    local bg = V.RECT(x, vy, 120, 46, "1b2245", 255, true)
    local tx = V.TEXT(x, vy, 120, 46, p.name, 16, "8f9ac4", "Middle")
    local hot = V.hot(x, vy, 120, 46, function()
      tune.vsPreset = p.id
      V.refreshVsOptions()
    end)
    VS[#VS + 1] = bg; VS[#VS + 1] = tx; VS[#VS + 1] = hot
    V.ui.vsChips[i] = { bg = bg, tx = tx, id = p.id }
  end
  VS[#VS + 1] = V.TEXT(gridX + 470, vy, 96, 46, "对手速度", 16, "8f9ac4", "Left")
  local decBg = V.RECT(gridX + 570, vy, 44, 46, "2a3358", 255, true)
  local decTx = V.TEXT(gridX + 570, vy, 44, 46, "◀", 22, "2ee6f6", "Middle")
  local ppsTx = V.TEXT(gridX + 616, vy, 76, 46, "1.2", 16, "e8ecff", "Middle")
  local incBg = V.RECT(gridX + 692, vy, 44, 46, "2a3358", 255, true)
  local incTx = V.TEXT(gridX + 692, vy, 44, 46, "▶", 22, "2ee6f6", "Middle")
  local unitTx = V.TEXT(gridX + 744, vy, 76, 46, "块/秒", 16, "8f9ac4", "Left")
  local decHot = V.hot(gridX + 570, vy, 44, 46, function()
    tune.vsPps = math.max(0.2, math.floor(((tune.vsPps or 1.2) - 0.1) * 10 + 0.5) / 10)
    V.refreshVsOptions()
  end)
  local incHot = V.hot(gridX + 692, vy, 44, 46, function()
    tune.vsPps = math.min(8, math.floor(((tune.vsPps or 1.2) + 0.1) * 10 + 0.5) / 10)
    V.refreshVsOptions()
  end)
  VS[#VS + 1] = decBg; VS[#VS + 1] = decTx; VS[#VS + 1] = ppsTx
  VS[#VS + 1] = incBg; VS[#VS + 1] = incTx; VS[#VS + 1] = unitTx
  VS[#VS + 1] = decHot; VS[#VS + 1] = incHot
  V.ui.vsPpsTx = ppsTx
  -- ★ 这些控件也必须进菜单控件列表，否则切换屏幕时不会被隐藏（会一直浮在游戏画面上）
  for i = 1, #VS do M[#M + 1] = VS[i] end

  V.btnKey(M, gridX, gridBottom + 72, gridW, 80, "JumpKey", "开始游戏",
    function() V.startGame() end, "1f6f86")
  if not (V.ui ~= nil and V.ui.touchDevice) then
    V.kh(M, gridX + 16, gridBottom + 168, 58, 42, "CraftspersonKey36")
    V.kh(M, gridX + 82, gridBottom + 168, 58, 42, "CraftspersonKey37")
    M[#M + 1] = V.TEXT(gridX + 152, gridBottom + 168, 120, 42, "选择模式", 16, "5a6488", "Left")
  end
  V.btnKey(M, gridX + gridW - 220, gridBottom + 164, 220, 56, "CraftspersonKey18", "设置",
    function() V.enterSettings() end, "2a3358")
  V.refreshVsOptions()

  S[#S + 1] = V.RECT(420, 90, K.DESIGN_W - 840, K.DESIGN_H - 180, "12172e", 255, true)
  S[#S + 1] = V.TEXT(0, 110, K.DESIGN_W, 44, "设置 · 手感参数", 32, "e8ecff", "Middle")
  if not (V.ui ~= nil and V.ui.touchDevice) then
    V.hintLine(S, 158, {
      { code = "CraftspersonKey36", w = 58 },
      { code = "CraftspersonKey37", w = 58 },
      { text = "选择", tw = 60 },
      { code = "CraftspersonKey38", w = 58 },
      { code = "CraftspersonKey39", w = 58 },
      { text = "调整", tw = 60 },
    }, 40)
  else
    -- 触屏设备：改成一句人话（不出现任何键名）
    S[#S + 1] = V.TEXT(420, 158, K.DESIGN_W - 840, 44, "点每行右侧的箭头调整", 16, "5a6488", "Middle")
  end
  -- 设备相关入口：同一个位置只放一个 —— 触屏设备给「触屏布局」，键鼠设备给「键位设置」。
  -- （触屏设备上不放键盘提示，所以这里用纯按钮；键鼠设备保留键位提示）
  if V.ui ~= nil and V.ui.touchDevice then
    S[#S + 1] = V.RECT(700, 884, 250, 56, "2a3358", 255, true)
    S[#S + 1] = V.TEXT(700, 884, 250, 56, "触屏布局", 20, "e8ecff", "Middle")
    S[#S + 1] = V.hot(700, 884, 250, 56, function()
      V.ui.touchPreset = V.ui.touchLayout or 1
      V.ui.touchSel = { block = "L", col = 0, row = 0 }
      V.showScreen("touchpage")
    end)
  else
    V.btnKey(S, 700, 884, 250, 56, "InteractKey", "键位设置", function()
      V.ui.krow = 1
      V.showScreen("keys")
    end)
  end
  -- 「导出默认」暂时隐藏（用户 2026-12-14 要求）：功能还在，作者可用 BF.exportTune() 取那一行。
  -- 要恢复界面就把下面三行取消注释，并去掉上面按钮的 700 位置冲突。
  -- S[#S + 1] = V.RECT(440, 744, 250, 60, "2a3358", 255, true)
  -- S[#S + 1] = V.TEXT(440, 744, 250, 60, "导出默认", 20, "e8ecff", "Middle")
  -- S[#S + 1] = V.hot(440, 744, 250, 60, function() V.exportTune() end)
  -- 存档状态：让「每名玩家的设置有没有真的存下来」在真机上一眼可见
  V.ui.saveStatusTx = V.TEXT(420, 946, K.DESIGN_W - 840, 24, V.saveStatus or "", 16, "ffd23f", "Middle")
  S[#S + 1] = V.ui.saveStatusTx
  V.btnKey(S, 980, 884, 240, 56, "JumpKey", "返回", function()
    V.leaveSettings()
  end)
  for i, r in ipairs(V.ROWS) do
    -- 15 行：行距 44（按钮 38 高、文字和按钮同一条中线），行块 200..858，底部按钮 884
    local y = 200 + (i - 1) * 44
    S[#S + 1] = V.TEXT(560, y, 430, 42, r.label, 24, "8f9ac4", "Left")
    V.ui.rowVal[i] = V.TEXT(1000, y, 200, 42, "", 24, "e8ecff", "Right")
    S[#S + 1] = V.ui.rowVal[i]
    -- 按钮 54×38：在行内垂直居中（y+2 .. y+40，中心 y+21 = 文字中心），行距 46 不会叠
    S[#S + 1] = V.RECT(1224, y + 2, 54, 38, "2a3358", 255, true)
    S[#S + 1] = V.RECT(1286, y + 2, 54, 38, "2a3358", 255, true)
    -- 文字框给到 64 宽、以 54 宽的按钮为中心（32 = 64/2，按钮中心 1251 / 1313）：
    -- 真机上过窄的文字框整行不渲染，所以框比底板宽一点，文字仍然居中
    S[#S + 1] = V.TEXT(1219, y + 2, 64, 38, "◀", 26, "2ee6f6", "Middle")
    S[#S + 1] = V.TEXT(1281, y + 2, 64, 38, "▶", 26, "2ee6f6", "Middle")
    local idx = i
    S[#S + 1] = V.hot(1219, y, 64, 44, function() V.ui.row = idx; V.adjust(-1) end)
    S[#S + 1] = V.hot(1281, y, 64, 44, function() V.ui.row = idx; V.adjust(1) end)
  end
  S[#S + 1] = V.hot(660, 88, 600, 44, function() V.ui.krow = 1; V.showScreen("keys") end)

  -- ---- 键位页 ----
  local KS = {}
  V.ui.keysCtl = KS
  V.ui.keyHint = {}
  KS[#KS + 1] = V.RECT(420, 90, K.DESIGN_W - 840, K.DESIGN_H - 180, "12172e", 255, true)
  KS[#KS + 1] = V.TEXT(0, 110, K.DESIGN_W, 44, "设置 · 键位", 32, "e8ecff", "Middle")
  V.hintLine(KS, 158, {
    { code = "CraftspersonKey36", w = 58 },
    { code = "CraftspersonKey37", w = 58 },
    { text = "选择", tw = 60 },
    { code = "CraftspersonKey38", w = 58 },
    { code = "CraftspersonKey39", w = 58 },
    { text = "换键", tw = 60 },
  }, 40)
  V.btnKey(KS, 700, 790, 250, 56, "InteractKey", "切换预设", function()
    local cur = V.ui.preset or 1
    V.applyPreset((cur % #V.PRESETS) + 1)
  end)
  V.btnKey(KS, 980, 790, 240, 56, "JumpKey", "返回", function() V.showScreen("settings") end, "2a3358")
  -- 鼠标右键（SprintKey）实际也能由左 Shift 触发；按键提示控件显示不出左 Shift，只能硬编码文字
  V.ui.shiftNote = V.TEXT(0, 856, K.DESIGN_W, 32,
    "千星奇域默认键位下，鼠标右键可由左Shift触发", 18, "5a6488", "Middle")
  KS[#KS + 1] = V.ui.shiftNote
  -- 预设切换行
  KS[#KS + 1] = V.RECT(740, 206, 440, 50, "2a3358", 255, true)
  V.ui.presetTx = V.TEXT(740, 206, 440, 50, "预设：" .. V.PRESETS[V.ui.preset or 1].name, 24, "2ee6f6", "Middle")
  KS[#KS + 1] = V.ui.presetTx
  KS[#KS + 1] = V.hot(740, 204, 440, 54, function()
    local cur = V.ui.preset or 1
    V.applyPreset((cur % #V.PRESETS) + 1)
  end)
  for i, k in ipairs(V.KEYMAP) do
    local y = 262 + (i - 1) * 46   -- 11 行（含撤销/重做）压到 262..722，给底部按钮（790）和说明（856）让位
    KS[#KS + 1] = V.TEXT(600, y, 330, 46, k.label, 24, "8f9ac4", "Left")
    V.ui.keyHint[i] = {}
    for slot = 1, 2 do
      local x = 960 + (slot - 1) * 78
      local ok, c = pcall(game.InstantiateClientUIControl, K.KEYHINT_PREFAB, K.root)
      if ok and c ~= nil then
        local l, t, r2, b2 = V.snapRect(x, y, 72, 44)
        local code = k.binds[slot]
        pcall(function()
          c:SetPivot(0.5, 0.5)
          c:SetAnchorMin(0.5, 0.5)
          c:SetAnchorMax(0.5, 0.5)
          c:SetAnchoredPosition(V.OFFX((l + r2) / 2), V.OFFY((t + b2) / 2))
          c:SetSizeDelta(r2 - l, b2 - t)
          if code ~= nil and Enum.KeyboardKeyCode[code] ~= nil then
            c.keyboardKeyCode = Enum.KeyboardKeyCode[code]
          end
          c:SetActive(true)
          c:SetVisible(false)
        end)
        V.ui.keyHint[i][slot] = c
        KS[#KS + 1] = c
      end
    end
    -- 行距 46：按钮 54×38（y+2 .. y+40，中心 y+21 与文字同心中）
    KS[#KS + 1] = V.RECT(1136, y + 2, 54, 38, "2a3358", 255, true)
    KS[#KS + 1] = V.RECT(1198, y + 2, 54, 38, "2a3358", 255, true)
    KS[#KS + 1] = V.TEXT(1131, y + 2, 64, 38, "◀", 26, "2ee6f6", "Middle")
    KS[#KS + 1] = V.TEXT(1193, y + 2, 64, 38, "▶", 26, "2ee6f6", "Middle")
    local idx = i
    KS[#KS + 1] = V.hot(1131, y, 64, 44, function() V.ui.krow = idx; V.keyAdjust(-1) end)
    KS[#KS + 1] = V.hot(1193, y, 64, 44, function() V.ui.krow = idx; V.keyAdjust(1) end)
  end
  KS[#KS + 1] = V.hot(420, 90, K.DESIGN_W - 840, 60, function() V.showScreen("settings") end)


  -- ---------------------------------------------------------------- 触屏按键布局页
  -- 独立一页：切预设 / 选格子 / 改该格子的动作 / 可视化预览
  -- ★ 预览直接画在**运行时按钮的位置**上（左右下角、正方形、同样的格距），见 V.touchGeo
  -- ★ 背景**半透明**：编辑时要能看见背后的场地 / 对手面板，才能判断按钮位置对不对
  --   （用户 2026-12-14 要求）。所有编辑控件收进顶部一块面板，下半屏留空。
  local TP = {}
  V.ui.touchPageCtl = TP
  -- 这两个值决定「编辑时能看见多少场地」：dim 越小越透，panel 越矮遮挡越少
  V.TOUCH_PAGE = { dim = 80, panel = { 240, 52, 1440, 336 }, panelAlpha = 205 }
  TP[#TP + 1] = V.RECT(0, 0, K.DESIGN_W, K.DESIGN_H, "06080f", V.TOUCH_PAGE.dim, true)
  TP[#TP + 1] = V.RECT(V.TOUCH_PAGE.panel[1], V.TOUCH_PAGE.panel[2],
    V.TOUCH_PAGE.panel[3], V.TOUCH_PAGE.panel[4], "0b1022", V.TOUCH_PAGE.panelAlpha, true)
  TP[#TP + 1] = V.TEXT(0, 66, K.DESIGN_W, 44, "设置 · 触屏按键布局", 28, "e8ecff", "Middle")
  TP[#TP + 1] = V.TEXT(0, 112, K.DESIGN_W, 30, "点格子选中，再点下面的动作；改动立即生效", 16, "8f9ac4", "Middle")

  -- 预设：4 个可点的块（触屏页不用键盘提示）
  TP[#TP + 1] = V.TEXT(280, 156, 80, 30, "预设", 16, "8f9ac4", "Left")
  V.ui.touchPresetChips = {}
  local prevW, prevGap = 168, 10
  for i = 1, #V.TOUCH_LAYOUTS do
    local x = 370 + (i - 1) * (prevW + prevGap)
    local bg = V.RECT(x, 152, prevW, 52, "1b2245", 235, true)
    local tx = V.TEXT(x, 152, prevW, 52, V.TOUCH_LAYOUTS[i].name, 16, "8f9ac4", "Middle")
    TP[#TP + 1] = bg
    TP[#TP + 1] = tx
    TP[#TP + 1] = V.hot(x, 152, prevW, 52, function()
      V.ui.touchPreset = i
      V.applyTouchPreset(i)
      V.refreshTouchPage()
    end)
    V.ui.touchPresetChips[i] = { bg = bg, tx = tx }
  end

  -- 预览格子池：位置/大小由 V.touchGeo（= 运行时几何）决定，这里只建池子
  V.ui.touchPageSlots = {}
  V.ui.touchPageHot = {}
  for _, blk in ipairs({ "L", "R" }) do
    for r = 0, 2 do
      for c = 0, 2 do
        local key = blk .. ":" .. c .. "," .. r
        local bg = V.RECT(0, 0, 10, 10, "1b2245", 235, false)
        local tx = V.TEXT(0, 0, 10, 10, "", 18, "e8ecff", "Middle", 0)
        local hot = V.hot(0, 0, 10, 10, function()
          V.ui.touchSel = { block = blk, col = c, row = r }
          V.refreshTouchPage()
        end)
        V.ui.touchPageSlots[key] = { bg = bg, tx = tx, block = blk, col = c, row = r }
        V.ui.touchPageHot[key] = hot
        TP[#TP + 1] = bg
        TP[#TP + 1] = tx
        TP[#TP + 1] = hot
      end
    end
  end
  V.ui.touchPageLabelL = V.TEXT(56, 630, 300, 30, "左手块", 16, "8f9ac4", "Left")
  V.ui.touchPageLabelR = V.TEXT(1564, 630, 300, 30, "右手块", 16, "8f9ac4", "Right")
  TP[#TP + 1] = V.ui.touchPageLabelL
  TP[#TP + 1] = V.ui.touchPageLabelR

  -- 动作选择：9 个块（8 个动作 + 空），点一下赋给当前选中的格子
  V.ui.touchActChips = {}
  local actOrder = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold", "" }
  local chipW = 118
  local actW = #actOrder * chipW + (#actOrder - 1) * 8
  local actX = 370
  TP[#TP + 1] = V.TEXT(280, 224, 96, 30, "动作", 16, "8f9ac4", "Left")
  for i, act in ipairs(actOrder) do
    local x = actX + (i - 1) * (chipW + 8)
    local bg = V.RECT(x, 220, chipW, 52, "1b2245", 235, true)
    local label = (act == "") and "空" or (V.TOUCH_LABEL[act] or act)
    local tx = V.TEXT(x, 220, chipW, 52, label, 16, "8f9ac4", "Middle")
    TP[#TP + 1] = bg
    TP[#TP + 1] = tx
    TP[#TP + 1] = V.hot(x, 220, chipW, 52, function()
      local sel = V.ui.touchSel or { block = "L", col = 0, row = 0 }
      V.touchAssign(sel.block, sel.col, sel.row, act)
    end)
    V.ui.touchActChips[i] = { bg = bg, tx = tx, act = act }
  end

  V.ui.touchApplyTx = V.TEXT(280, 282, 1360, 30, "", 16, "ffd23f", "Middle")
  TP[#TP + 1] = V.ui.touchApplyTx
  TP[#TP + 1] = V.TEXT(280, 322, 1360, 28,
    "改动会立即作用到运行时的触屏按钮（本局生效）", 14, "5a6488", "Middle")
  -- 返回：纯按钮，放在顶部面板右上角（不占下半屏，避免挡住场地）
  TP[#TP + 1] = V.RECT(1540, 66, 110, 60, "2a3358", 255, true)
  TP[#TP + 1] = V.TEXT(1540, 66, 110, 60, "返回", 20, "e8ecff", "Middle")
  TP[#TP + 1] = V.hot(1540, 66, 110, 60, function() V.enterSettings() end)

  V.ui.menuCtl, V.ui.setCtl = M, S
  -- 触屏按钮（移动端才显示）：先建好，按设备类型决定是否显示
  V.buildTouch()
  V.showTouch(V.ui.touchDevice and V.ui.screen == "playing")
  print(string.format("TOUCH 触屏按钮=%s 布局=%s",
    V.ui.touchDevice and "on" or "off",
    (V.TOUCH_LAYOUTS[V.ui.touchLayout or 1] or {}).name or "?"))
  V.syncTopHints()
  V.showScreen("menu")
  print(string.format("UI ready menu=%d settings=%d", #M, #S))
end

function V.uiAction(act)
  if V.ui.screen == "settings" then
    if act == "cw" then V.ui.row = math.max(1, V.ui.row - 1); V.refreshSettings()
    elseif act == "soft" then V.ui.row = math.min(#V.ROWS, V.ui.row + 1); V.refreshSettings()
    elseif act == "left" then V.adjust(-1)
    elseif act == "right" then V.adjust(1)
    elseif act == "hold" then V.ui.krow = 1; V.showScreen("keys")
    elseif act == "hard" or act == "pause" then
      V.leaveSettings()
    end
    return true
  end
  if V.ui.screen == "touchpage" then
    local map = V.touchActive()
    local sel = V.ui.touchSel or { block = "L", col = 0, row = 0 }
    V.ui.touchSel = sel
    local cols = map and map.cols or 2
    local rows = map and map.rows or 2
    if act == "left" then
      sel.col = sel.col - 1
      if sel.col < 0 then
        sel.block = (sel.block == "L") and "R" or "L"
        sel.col = cols - 1
      end
    elseif act == "right" then
      sel.col = sel.col + 1
      if sel.col >= cols then
        sel.block = (sel.block == "L") and "R" or "L"
        sel.col = 0
      end
    elseif act == "cw" then
      sel.row = sel.row - 1; if sel.row < 0 then sel.row = rows - 1 end
    elseif act == "soft" then
      sel.row = sel.row + 1; if sel.row >= rows then sel.row = 0 end
    elseif act == "hard" then
      V.touchCycle(sel.block, sel.col, sel.row, 1)
      return true
    elseif act == "flip" then
      V.touchCycle(sel.block, sel.col, sel.row, -1)
      return true
    elseif act == "hold" then
      V.ui.touchPreset = ((V.ui.touchPreset or 1) % #V.TOUCH_LAYOUTS) + 1
      V.applyTouchPreset(V.ui.touchPreset)
      V.refreshTouchPage()
      return true
    elseif act == "pause" then
      V.enterSettings()
      return true
    end
    V.refreshTouchPage()
    return true
  end
  if V.ui.screen == "keys" then
    if act == "cw" then V.ui.krow = math.max(1, (V.ui.krow or 1) - 1)
    elseif act == "soft" then V.ui.krow = math.min(#V.KEYMAP, (V.ui.krow or 1) + 1)
    elseif act == "left" then V.keyAdjust(-1)
    elseif act == "right" then V.keyAdjust(1)
    elseif act == "hold" then
      local cur = V.ui.preset or 1
      V.applyPreset((cur % #V.PRESETS) + 1)
    elseif act == "hard" or act == "pause" then V.enterSettings() end
    return true
  end
  if V.ui.screen == "menu" then
    if act == "cw" then V.ui.sel = math.max(1, V.ui.sel - 1); V.refreshMenu()
    elseif act == "soft" then V.ui.sel = math.min(#V.MODES, V.ui.sel + 1); V.refreshMenu()
    elseif act == "hard" then
      V.ui.mode = V.MODES[V.ui.sel].id
      V.startGame()
    elseif act == "hold" or act == "pause" then V.enterSettings() end
    return true
  end
  return false
end

-- 重开防误触（engine.js:7840-7885）：对局中需 2 秒内连按两次；未开局/已结束直接重开
function V.requestRestart()
  local live = (cur ~= nil and running and not over)
  if not live then V.startGame(); print("RESTART (not live)"); return end
  local now = playMs
  if V.ui.restartAt ~= nil and (now - V.ui.restartAt) < 2000 then
    V.ui.restartAt = nil
    V.ui.restartHint = 0
    V.startGame()
    print("RESTART (confirmed)")
  else
    V.ui.restartAt = now
    V.ui.restartHint = 2.0
    print("RESTART armed: 2 秒内再按一次")
  end
end

function V.doAction(act)
  if V.uiAction(act) then return true end
  -- 暂停 / 已结束时只保留「继续 / 重开」，其余操作全部忽略（engine.js:7433 同口径），
  -- 否则暂停中还能左右移动 / 消行，恢复后与暂停前不一致。
  if paused or over then
    if act == "pause" then V.togglePause()
    elseif act == "restart" then V.requestRestart() end
    return true
  end
  if act == "left" then pressShift("L")
  elseif act == "right" then pressShift("R")
  elseif act == "cw" then
    pressPre("cw"); tryRotate(1)
  elseif act == "ccw" then
    pressPre("ccw"); tryRotate(-1)
  elseif act == "flip" then tryRotate180()
  elseif act == "hard" then hardDrop(false)
  elseif act == "hold" then
    pressPre("hold"); doHold()
  elseif act == "soft" then held.soft = true
  elseif act == "pause" then V.togglePause()
  elseif act == "restart" then V.requestRestart()
  elseif act == "undo" then undoAction()
  elseif act == "redo" then redoAction()
  end
  refreshView()
  return true
end

function V.endAction(act)
  if act == "left" then releaseShift("L")
  elseif act == "right" then releaseShift("R")
  elseif act == "soft" then held.soft = false
  elseif act == "cw" or act == "ccw" or act == "hold" then releasePre(act) end
  return true
end

-- 菜单/设置/键位页：固定用方向键 + 空格 + F + P（不随预设变化）
V.MENU_KEYS = {
  { ev = "KeyboardCraftspersonKey36Down", act = "cw" },
  { ev = "KeyboardCraftspersonKey37Down", act = "soft" },
  { ev = "KeyboardCraftspersonKey38Down", act = "left" },
  { ev = "KeyboardCraftspersonKey39Down", act = "right" },
  { ev = "KeyboardJumpKeyDown", act = "hard" },
  { ev = "KeyboardInteractKeyDown", act = "hold" },
  { ev = "KeyboardCraftspersonKey18Down", act = "pause" },
}

function V.menuBind()
  local r = K.root
  if r == nil then return end
  pcall(function() r:RemoveAllKeyEventListeners() end)
  local n = 0
  for _, b in ipairs(V.MENU_KEYS) do
    local ev = Enum.KeyEventType[b.ev]
    if ev then
      pcall(function() r:AddKeyEventListener(ev, function() return V.doAction(b.act) end) end)
      n = n + 1
    end
  end
  print("INPUT menu-bind " .. n .. "/" .. #V.MENU_KEYS)
  if V.ui ~= nil and V.ui.padDevice then
    local pn = V.bindPad(r, V.PAD_MENU)
    print("INPUT menu-pad " .. pn .. "/" .. #V.PAD_MENU)
  end
end

-- ---------------------------------------------------------------- 手柄（通用布局）
-- 千星只给**一套**物理手柄键位（Enum.ControllerKeyCode 是固定映射），拿不到品牌/布局，
-- 所以按「物理方位」对位触屏的「十字键」预设（用户 2026-12-14 要求）：
--   左手块（十字键）：上=硬降 下=软降 左=左移 右=右移
--   右手块（ABXY）  ：Y(上)=180° X(左)=暂存 B(右)=顺旋 A(下)=逆旋
--   肩键            ：RB=暂停 LT=重开（重开仍要 2 秒内两次）
V.PAD_MAP = {
  { ev = "ControllerCharacterSkill3Key", act = "hard" },    -- 十字键上
  { ev = "ControllerCraftspersonKey2",   act = "soft" },    -- 十字键下
  { ev = "ControllerCraftspersonKey1",   act = "left" },    -- 十字键左
  { ev = "ControllerCharacterSkill4Key", act = "right" },   -- 十字键右
  { ev = "ControllerCharacterSkill2Key", act = "flip" },    -- Y（上）
  { ev = "ControllerInteractKey",        act = "hold" },    -- X（左）
  { ev = "ControllerNormalAttackKey",    act = "cw" },      -- B（右）
  { ev = "ControllerJumpKey",            act = "ccw" },     -- A（下）
  { ev = "ControllerSprintKey",          act = "pause" },   -- RB
  { ev = "ControllerCraftspersonKey3",   act = "restart" }, -- LT
}
-- 菜单/设置页里的手柄映射（方向选择 + 确认/返回）
V.PAD_MENU = {
  { ev = "ControllerCharacterSkill3Key", act = "cw" },      -- 上
  { ev = "ControllerCraftspersonKey2",   act = "soft" },    -- 下
  { ev = "ControllerCraftspersonKey1",   act = "left" },    -- 左
  { ev = "ControllerCharacterSkill4Key", act = "right" },   -- 右
  { ev = "ControllerJumpKey",            act = "hard" },    -- A：确认 / 开始
  { ev = "ControllerNormalAttackKey",    act = "pause" },   -- B：返回 / 暂停
  { ev = "ControllerInteractKey",        act = "hold" },    -- X：设置
}
-- 顶栏提示用的手柄图标（同一个动作对应的 ControllerKeyCode）
V.PAD_HINT = {
  left = "CraftspersonKey1", right = "CharacterSkill4Key",
  hard = "CharacterSkill3Key", soft = "CraftspersonKey2",
  flip = "CharacterSkill2Key", hold = "InteractKey",
  cw = "NormalAttackKey", ccw = "JumpKey",
  pause = "SprintKey", restart = "CraftspersonKey3",
}
function V.padCodeForAct(act) return V.PAD_HINT[act] end

-- 绑一组手柄按键（Down → doAction / Up → endAction，与键鼠、触屏同一条路径）
function V.bindPad(r, list)
  if r == nil or Enum == nil or Enum.KeyEventType == nil then return 0 end
  local n = 0
  for _, b in ipairs(list or V.PAD_MAP) do
    local d = Enum.KeyEventType[b.ev .. "Down"]
    local u = Enum.KeyEventType[b.ev .. "Up"]
    if d ~= nil then
      pcall(function() r:AddKeyEventListener(d, function() return V.doAction(b.act) end) end)
      n = n + 1
    end
    if u ~= nil then
      pcall(function() r:AddKeyEventListener(u, function() return V.endAction(b.act) end) end)
    end
  end
  return n
end

function V.rebind()
  local r = K.root
  if r == nil then return end
  pcall(function() r:RemoveAllKeyEventListeners() end)
  local n = 0
  local used = {}
  for _, k in ipairs(V.KEYMAP) do
    for bi = 1, #k.binds do
      local nm = k.binds[bi]
      local evName = "Keyboard" .. nm
      local downEv = Enum.KeyEventType[evName .. "Down"]
      local upEv = Enum.KeyEventType[evName .. "Up"]
      if downEv == nil then
        print("WARN 无效键位: " .. tostring(nm))
      elseif used[evName] then
        print("WARN 键位冲突已跳过: " .. nm .. " (" .. k.act .. ")")
      else
        used[evName] = true
        pcall(function()
          r:AddKeyEventListener(downEv, function() return V.doAction(k.act) end)
        end)
        n = n + 1
        if upEv then
          pcall(function()
            r:AddKeyEventListener(upEv, function() return V.endAction(k.act) end)
          end)
        end
      end
    end
  end
  pcall(function()
    r:AddKeyEventListener(Enum.KeyEventType["KeyboardCraftspersonKey18Down"], function() return V.doAction("pause") end)
    r:AddKeyEventListener(Enum.KeyEventType["KeyboardCraftspersonKey22Down"], function() return V.doAction("restart") end)
  end)
  print(string.format("INPUT rebind %d/%d", n, #V.KEYMAP))
  if V.ui ~= nil and V.ui.padDevice then
    local pn = V.bindPad(r, V.PAD_MAP)
    print(string.format("INPUT pad %d/%d（通用手柄，照触屏「十字键」）", pn, #V.PAD_MAP))
  end
end

-- ============================================================ 11. lifecycle
local DBG = { n = 0, acc = 0, next = 0 }
local updOn = false
local function tryEnableUpdate()
  if updOn or script == nil then return end
  local ok = pcall(function() script:EnableUpdate(true) end)
  if ok then updOn = true; print("ENABLE UPDATE ok") else print("ENABLE UPDATE 失败") end
end

function OnStart()
  print("BlockFall-real OnStart")
  -- 构建标记：真机日志里一眼看出跑的是哪一版（改了脚本先看这一行）
  print("BF BUILD 20261215-quad-a")
  tryEnableUpdate()
  local r = script and script.object or nil
  if r == nil then
    local roots = game.GetClientUIRoots()
    r = roots and roots[1] or nil
  end
  if r == nil then
    V.logErr("no client ui K.root")
    return
  end
  local cw, ch = game.GetUICanvasSize()
  pcall(function()
    r:SetPivot(0.5, 0.5)
    r:SetAnchorMin(0.5, 0.5)
    r:SetAnchorMax(0.5, 0.5)
    r:SetAnchoredPosition(0, 0)
    r:SetSizeDelta(cw, ch)
    r:SetActive(true)
    r:SetVisible(true)
  end)
  print(string.format("ROOT name=%s id=%s prefab=%s",
    tostring(r.name), tostring(r.id), tostring(r.prefabIndex)))

  local ok, err = pcall(function()
    if math.randomseed ~= nil and os ~= nil and os.time ~= nil then
      pcall(function() math.randomseed(os.time()) end)
    end
    V.reseed()
    board = makeBoard()
    ensureQueue()
    view.hudCache = {}
    view.edgeOn = {}
    -- ★ 设备类型必须在建控件之前确定：触屏设备上不建任何键盘键位提示
    V.ui = V.ui or {}
    do
      local dev = nil
      pcall(function() dev = game.GetDevice() end)
      -- 触屏：只有纯触屏（Mobile）。移动端手柄（MobileController）按**手柄**那套适配走
      -- （用户 2026-12-14 要求：与手柄相同适配）→ 不显示触屏按钮、顶栏用手柄图标。
      local isTouch = (dev ~= nil and Enum ~= nil and Enum.Device ~= nil
        and dev == Enum.Device.Mobile)
      -- 手柄：主机手柄 / 移动端手柄。官方只有一套通用物理布局。
      local isPad = (dev ~= nil and Enum ~= nil and Enum.Device ~= nil
        and (dev == Enum.Device.Controller or dev == Enum.Device.MobileController))
      if K.TOUCH_FORCE ~= nil then isTouch = K.TOUCH_FORCE end
      if rawget(_G, "BF_TOUCH_FORCE") ~= nil then isTouch = rawget(_G, "BF_TOUCH_FORCE") end   -- 测试钩子
      if rawget(_G, "BF_PAD_FORCE") ~= nil then isPad = rawget(_G, "BF_PAD_FORCE") == true end  -- 测试钩子
      V.ui.touchDevice = isTouch
      V.ui.padDevice = isPad
      print(string.format("DEVICE %s → 触屏=%s 手柄=%s", tostring(dev),
        isTouch and "yes" or "no", isPad and "yes" or "no"))
    end
    V.buildView(r)
    pcall(function() r.showCursor = true end)
    V.buildUI()
    V.loadSettings()
    if script and script.RegisterServerSignalHandler then
      script:RegisterServerSignalHandler("BF_Hit", function(name, params)
        local rows = params and params[1]
        local token = params and params[2]
        if token ~= myToken then
          local n = math.max(0, math.floor(tonumber(rows) or 0))
          queueAttack(n)   -- 进攻击条：0 消行时吃下最老一波（engine.js 同口径）
          print(string.format("HIT %d", n))
        end
      end)
    end
    reset(true)
    V.detectPlayers()   -- 自动识别房间人数（需要服务器把人数写进全局自定义变量）
  end)
  if not ok then V.logErr("INIT 失败: " .. tostring(err)) end
  print(string.format("READY over=%s cells=%d", tostring(over), #(view.cells or {})))
end

function OnUpdate(dt)
  tryEnableUpdate()
  local ok, err
  if V.ui ~= nil and V.ui.screen ~= "playing" then ok = true
  else ok, err = pcall(update, dt) end
  if not ok then print("UPDATE 错误: " .. tostring(err)) end
  -- 诊断：前 6 帧逐帧，之后每 0.5 秒一条，最多 34 条
  local d = dt or 0
  DBG.acc = DBG.acc + d
  local fire = false
  if DBG.n < 6 then fire = true
  elseif DBG.acc >= DBG.next + 0.5 then fire = true; DBG.next = DBG.acc end
  if fire and DBG.n < 34 then
    DBG.n = DBG.n + 1
    print(string.format("DIAG #%d dt=%.3f L=%s t=%.0f next=%.0f act=%s soft=%s wait=%s cur=%s over=%s",
      DBG.n, d, tostring(held.L.down), held.L.t, held.L.next, tostring(held.active),
      tostring(held.soft), tostring(spawnWait),
      cur and (cur.type .. "@" .. cur.x .. "," .. cur.y) or "-", tostring(over)))
  end
  if view.tick then
    local ok2, err2 = pcall(view.tick, dt)
    if not ok2 then print("VIEWTICK 错误: " .. tostring(err2)) end
  end
end

-- 逐帧更新必须在 OnStart（OnInit 之后）里开启，见下

-- ============================================================ 12. 测试接口
BFX = {
  tune = tune,
  reset = reset,
  update = update,
  press = pressShift,
  release = releaseShift,
  rotate = tryRotate,
  hardDrop = hardDrop,
  hold = doHold,
  refresh = refreshView,
  startGame = function() V.startGame() end,
  preset = function(i) V.applyPreset(i) end,
  keymap = function()
    local t = {}
    for i, k in ipairs(V.KEYMAP) do t[i] = k.act .. "=" .. table.concat(k.binds, "/") end
    return table.concat(t, " ")
  end,
  ui = function() return V.ui.screen end,
  selectMode = function(i) V.ui.sel = i; V.refreshMenu() end,
  nav = function(name) V.showScreen(name) end,
  queueAttack = queueAttack,
  atkQueue = function() return { table.unpack(playerAtk) } end,
  pendingRows = function() return playerGarbagePending end,
  backfirePending = function() return backfirePending end,
  gtWaves = function() return gtWaves end,
  undo = function() return undoAction() end,
  redo = function() return redoAction() end,
  -- 视图层预警：直接跑一次两个同步（测试用，不走 OnUpdate 以免牵动 BOT 规划）
  syncWarn = function()
    V.syncGarbagePreview()
    V.syncBlockWarn()
  end,
  undoDepth = function() return #undoStack, #redoStack end,
  atkBar = function() return view.atkBg, view.atkWave, view.botAtkBg, view.botAtkWave end,
  -- 触屏相关（移动端）：布局表 / 当前按钮矩形
  touchLayouts = function() return V.TOUCH_LAYOUTS end,
  touchInfo = function()
    local out = { idx = V.ui.touchLayout or 1, device = V.ui.touchDevice, on = V.ui.touchOn }
    return out
  end,
  -- 强制触屏 + 指定布局，并把运行时按钮**显示出来**（测试要核对它们的真实位置）
  touchSet = function(idx)
    V.ui.touchDevice = true
    V.ui.touchLayout = idx
    V.showTouch(true)
  end,
  touchPage = function()
    V.ui.touchSel = { block = "L", col = 0, row = 0 }
    V.ui.touchPreset = V.ui.touchLayout or 1
    V.showScreen("touchpage")
  end,
  touchCycle = function(block, col, row, dir) V.touchCycle(block, col, row, dir) end,
  touchAssign = function(block, col, row, act) V.touchAssign(block, col, row, act) end,
  -- 触屏页里绝不该出现「键盘按键提示」控件（用户明确要求过）
  -- 触屏模式断言用：各类键位提示控件的数量 / 某屏上的文字
  -- 键位表原始数据（测试用）：候选列表 + 三个预设
  keymapData = function() return V.KEYMAP, V.PRESETS end,
  -- 触屏布局页：返回（页面预览几何, 运行时按钮几何）—— 两者必须完全一致
  touchPageGeo = function() return V.ui.touchPageGeo, V.touchGeo(V.touchActive()) end,
  touchGeo = function() return V.touchGeo(V.touchActive()) end,
  -- 奇域结算（测试/作者手动触发）
  settle = function() return V.settleNow() end,
  settleRecord = function() return V.settleRecord() end,
  settlePayload = function(kind) return V.settlePayload(kind) end,
  wins = function() return V.ui.wins or 0 end,
  -- 手柄：设备类型 / 映射表（测试用）
  deviceInfo = function()
    return { touch = V.ui.touchDevice == true, pad = V.ui.padDevice == true, screen = V.ui.screen }
  end,
  padMap = function() return V.PAD_MAP, V.PAD_MENU, V.PAD_HINT end,
  touchPageStyle = function() return V.TOUCH_PAGE end,
  -- 「导出默认」按钮已隐藏，作者/测试仍可调这个把当前手感打成一行 Lua
  exportTune = function() return V.exportTune() end,
  settingText = function(i)
    local v = V.ui.rowVal and V.ui.rowVal[i]
    return v ~= nil and v.text or nil
  end,
  settingsRow = function(key)
    for i, r in ipairs(V.ROWS) do if r.key == key then return i end end
    return nil
  end,
  topHintCount = function() return (V.ui.topHint ~= nil) and #V.ui.topHint or 0 end,
  keyHintCount = function(which)
    local lists = { menu = V.ui.menuCtl, settings = V.ui.setCtl, keys = V.ui.keysCtl,
                    touchpage = V.ui.touchPageCtl }
    local function countIn(list)
      local n = 0
      if list == nil then return 0 end
      for i = 1, #list do
        local c = list[i]
        if c ~= nil and c.prefab == K.KEYHINT_PREFAB then n = n + 1 end
      end
      return n
    end
    if which == nil then
      local n = 0
      for _, l in pairs(lists) do n = n + countIn(l) end
      return n
    end
    return countIn(lists[which])
  end,
  textsOn = function(which)
    local list = ({ menu = V.ui.menuCtl, settings = V.ui.setCtl, keys = V.ui.keysCtl,
                    touchpage = V.ui.touchPageCtl })[which]
    local out = {}
    if list == nil then return out end
    for i = 1, #list do
      local c = list[i]
      if c ~= nil and type(c.text) == "string" then out[#out + 1] = c.text end
    end
    return out
  end,
  touchButtonCount = function()
    local n = 0
    for _ in pairs(V.ui.touch or {}) do n = n + 1 end
    return n
  end,
  touchPageHasKeyHint = function()
    local list = V.ui.touchPageCtl
    if list == nil then return false end
    for i = 1, #list do
      local c = list[i]
      if c ~= nil and c.prefab == K.KEYHINT_PREFAB then return true end
    end
    return false
  end,
  touchMapAt = function(block, col, row)
    local m = V.touchActive()
    if m == nil or m[block] == nil then return nil end
    return m[block][col .. "," .. row]
  end,
  touchPreset = function(idx)
    V.ui.touchPreset = idx
    V.applyTouchPreset(idx)
    V.refreshTouchPage()
  end,
  touchScreen = function() return V.ui.screen end,
  enterSettings = function() V.enterSettings() end,
  leaveSettings = function() V.leaveSettings() end,
  pause = function() V.togglePause() end,
  overlayKey = function() return V.ovKey end,
  act = function(a) return V.doAction(a) end,
  endAct = function(a) return V.endAction(a) end,
  spawn = spawn,
  setCell = function(r, c, t) board[r + BUF + 1][c + 1] = { t = t or "I", id = 999 } end,
  setCur = function(type, rot, x, y)
    if cur then cur.type, cur.rot, cur.x, cur.y = type, rot, x, y; curState = SHAPES[type][rot] end
  end,
  fillAll = function(t)
    for r = 0, TOT - 1 do
      for c = 0, COLS - 1 do board[r + 1][c + 1] = { t = t or "J", id = 999 } end
    end
  end,
  state = function()
    return {
      score = score, lines = lines, level = level, combo = combo, b2b = b2b,
      over = over, paused = paused, hold = holdType,
      canHold = canHold,
      cur = cur and { type = cur.type, rot = cur.rot, x = cur.x, y = cur.y } or nil,
      queue = { table.unpack(queue) },
      board = board,
      held = {
        L = { down = held.L.down, t = held.L.t, next = held.L.next, blocked = held.L.blocked,
              charged = held.L.charged, pending = held.L.pending },
        R = { down = held.R.down, t = held.R.t, next = held.R.next, blocked = held.R.blocked,
              charged = held.R.charged, pending = held.R.pending },
        active = held.active, soft = held.soft,
      },
    }
  end,
  -- ---- 触屏 / 键盘「同一条路径」差分测试钩子 ----
  -- 触屏侧：直接触发按钮控件上注册的 CursorDown/CursorUp 监听（= 玩家手指按下/抬起那条真实路径）
  touchFire = function(act, which)
    local it = V.ui.touch and V.ui.touch[act]
    if it == nil or it.hit == nil then return false end
    local ev = (which == "up") and Enum.CursorEventType.CursorUp or Enum.CursorEventType.CursorDown
    local fns = it.hit.cursorFns
    local fn = fns and fns[ev]
    if fn == nil then return false end
    local ok = pcall(fn)
    return ok
  end,
  -- 键盘侧：触发根控件上注册的按键监听（= 玩家按键那条真实路径）
  keyFire = function(name)
    local ev = Enum and Enum.KeyEventType and Enum.KeyEventType[name]
    if ev == nil then return false end
    local fns = K.root and K.root.keyFns
    local fn = fns and fns[ev]
    if fn == nil then return false end
    local ok = pcall(fn)
    return ok
  end,
  keyBound = function(name)
    local ev = Enum and Enum.KeyEventType and Enum.KeyEventType[name]
    if ev == nil then return false end
    local fns = K.root and K.root.keyFns
    return fns ~= nil and fns[ev] ~= nil
  end,
}

-- 规则层（game.lua 第 12 节）已经挂了一批 BF 钩子；这里**合并**而不是覆盖，
-- 否则装配成 blockfall-real.lua 后，规则层那些钩子（fieldRisk / pred / setCell …）会凭空消失。
BFM = _G.BF or {}
for k, v in pairs(BFX) do BFM[k] = v end
_G.BF = BFM
BFX = nil
BFM = nil
bfWarnHooks(_G.BF)   -- 垃圾预览 / 阻挡预警的只读模型（7.9 节，定义一次两处共用）
