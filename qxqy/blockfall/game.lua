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
  garbageOutline = "cell", -- 垃圾行描边：none=无 / cell=每格（默认）/ wave=每波左右两大块 / row=每行左右各一块
  allMini = false,     -- All-Mini 全旋判定（engine.js tune.allMini，默认关闭；旧存档缺键按关）
  physRes = "1920",    -- 实机像素分辨率（真机渲染宽度）：1280/1600/1920/2560/3440/3840；"auto"=按画布吸附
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
  -- 联机混战同理（engine.js endlessRules：!meleeMode() && ...）：照常 1G、可自动锁定。
  if netMelee then return false end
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
-- 联机混战（千星「联机对战（1v1）」）：视图层在双方都准备并倒计时结束后置 true。
-- 为 true 时规则按混战口径走：重力/锁定照常（不是 0G）、攻击先抵消自己再发出去、
-- 收到的来击走 500ms 待生效队列。
netMelee = false
-- 发送联机攻击的钩子：由视图层赋值为 V.netSendAttack（把剩余攻击发给对手）。
meleeSendAttack = nil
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
    --   cell（每格，默认）：每个垃圾格独立 id → 每格各自一圈描边；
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
      elseif go == "cell" then
        pieceUid = pieceUid + 1
        row[c] = { t = "G", id = pieceUid }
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
  return versusMode() and tune.vsPreset == "pps" and not netMelee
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
  if not (ppsAtkStagedMode() or netMelee) then return end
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

-- All-Mini 的不可移动判定（engine.js isImmobileOn）：旋转后的方块向上 / 下 / 左 / 右都移不动。
-- 只检查四向平移，不检查旋转；越界、墙、地板按实心处理（boardFitsOn 已如此）。
function isImmobileOn(boardRef, type, rot, x, y)
  return (not boardFitsOn(boardRef, type, rot, x - 1, y))
     and (not boardFitsOn(boardRef, type, rot, x + 1, y))
     and (not boardFitsOn(boardRef, type, rot, x, y - 1))
     and (not boardFitsOn(boardRef, type, rot, x, y + 1))
end

-- 玩家 / BOT 共用的 Spin 判定（engine.js detectSpinOn）：
--   1) 最后一步必须是旋转；
--   2) T 块优先走三角规则：≥3 角 → T-Spin / Mini T-Spin（lastKick==4 仍升级为完整）；
--   3) 三角不成立且 All-Mini 开启 → 任意方块（含 T、O）四向不可动 → Mini Spin；
--   4) All-Mini 关闭 → 非 T 块与三角不成立的 T 块都不算 Spin。
function detectSpinOn(boardRef, type, rot, x, y, lastAction, lastKick, allMini)
  if lastAction ~= "rotate" then return { spin = false, mini = false } end
  if type == "T" then
    local cs = tSpinCornersOn(boardRef, rot, x, y)
    if cs.filled >= 3 then
      local mini = (not cs.frontBoth) and lastKick ~= 4
      return { spin = true, mini = mini, kind = mini and "mini-tspin" or "tspin", piece = type }
    end
  end
  if allMini == true and isImmobileOn(boardRef, type, rot, x, y) then
    return { spin = true, mini = true, kind = "mini-spin", piece = type }
  end
  return { spin = false, mini = false }
end

-- Spin 文案与颜色（engine.js spinDisplayText / spinColorOf）：`(MINI) {方块类型}-SPIN`，
-- 颜色跟随造成本次 Spin 的方块（T 固定紫 c05cff；通用 Mini Spin 取实际方块色）。
function spinDisplayText(spin)
  if not spin or not spin.spin then return "" end
  return (spin.mini and "MINI " or "") .. tostring(spin.piece or "T") .. "-SPIN"
end
function spinColorOf(spin)
  if not spin or not spin.spin then return "" end
  return COLOR_HEX[spin.piece] or ""
end

local function detectSpin()
  if not cur then return { spin = false, mini = false } end
  return detectSpinOn(board, cur.type, cur.rot, cur.x, cur.y, lastAction, lastKick, tune.allMini == true)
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
      -- Mini 家族（Mini T-Spin 与 All-Mini 通用 Mini Spin）：0/1/2/3 行 = 0/0/2/3
      a = (n <= 0) and 0 or ((n == 1) and 0 or ((n == 2) and 2 or 3))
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
            -- kind：tspin / mini-tspin / mini-spin；piece：本次 Spin 的实际方块（视图文案/颜色用）
            kind = spin.spin and (spin.kind or (spin.mini and "mini-tspin" or "tspin")) or nil,
            piece = spin.spin and (spin.piece or (cur and cur.type) or "") or "",
            hard = hard, chain = isB2B, perfect = perfect,
            combo = 0, b2bChain = 0, extraAtk = extraAtk }
  end
  local base, tag = 0, ""
  if spin.spin then
    if spin.mini then
      -- Mini T-Spin / Mini Spin：0/1/2/3 行基础分 100/200/400/800（三行不再与两行同为 400）
      base = (n == 0) and 100 or ((n == 1) and 200 or ((n == 2) and 400 or 800))
      tag = (spin.kind == "mini-spin") and "Mini Spin" or "T-Spin Mini"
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
    elseif netMelee then
      -- 联机混战（对齐 melee.js 的 installAttackHooks）：先抵消自己**已生效**的攻击条，
      -- 再抵消自己**待生效**的来击队列；剩下的打给对手（由视图层发 BF_Atk）。
      local left = cancelAtk(playerAtk, atk)
      if left > 0 then left = cancelStagedAtk(playerAtkStaged, left) end
      if left > 0 and meleeSendAttack ~= nil then meleeSendAttack(left) end
      print(string.format("ATK %d（联机混战，抵消后剩 %d）", atk, left))
    elseif netActive and game ~= nil and game.ServerSignal ~= nil then
      -- 旧版「人数>1 就自动互打」路径（12-12 探针）：现已由显式联机模式取代，
      -- 保留代码仅供研究；detectPlayers 不再把 netActive 置真。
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
    -- 消行信息卡快照（engine.js undo 快照同样携带 lastClear.piece）：撤销 / 重做后 Spin 文案与颜色跟着回来
    lastClearInfo = lastClearInfo and {
      n = lastClearInfo.n, rows = lastClearInfo.rows, spin = lastClearInfo.spin, mini = lastClearInfo.mini,
      kind = lastClearInfo.kind, piece = lastClearInfo.piece, hard = lastClearInfo.hard, chain = lastClearInfo.chain,
      perfect = lastClearInfo.perfect, combo = lastClearInfo.combo, b2bChain = lastClearInfo.b2bChain,
      extraAtk = lastClearInfo.extraAtk,
    } or nil,
    lastClearText = lastClearText,
    b2bShown = b2bShown, b2bChainShown = b2bChainShown,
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
  -- 消行信息卡随快照恢复（含 spin.kind / piece 颜色依据）；换新 seq 让视图按新内容重画并重新计时常显。
  if s.lastClearInfo ~= nil then
    clearInfoSeq = (clearInfoSeq or 0) + 1
    local ci = s.lastClearInfo
    lastClearInfo = {
      seq = clearInfoSeq, n = ci.n, rows = ci.rows, spin = ci.spin, mini = ci.mini, kind = ci.kind, piece = ci.piece,
      hard = ci.hard, chain = ci.chain, perfect = ci.perfect, combo = ci.combo, b2bChain = ci.b2bChain, extraAtk = ci.extraAtk,
    }
  else
    lastClearInfo = nil
  end
  lastClearText = s.lastClearText or ""
  b2bShown, b2bChainShown = s.b2bShown and true or false, s.b2bChainShown or 0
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

-- 玩家按住软降时的单格间隔（engine.js softDropIntervalMs）：封顶 20G，不会比 MIN_FALL_MS 更快。
function softDropIntervalMs()
  local softMs = math.max(0, tonumber(tune.sdf) or 0)
  return math.max(softMs, MIN_FALL_MS)
end
-- 实际生效的单格软降间隔（engine.js softFallIntervalMs）：0G/无限规则用 SDF；
-- 有重力时取自然重力与 SDF 中更快者。仅玩家按住软降时使用；BOT 的动作节拍统一由
-- botActionTickMs / BOT_ACT_MS 决定，不再读这一份（engine.js botActionTickMs 不区分动作）。
function softFallIntervalMs()
  local softIv = softDropIntervalMs()
  if endlessRules() then return softIv end
  return math.min(speedMs(), softIv)
end

-- 任意方块的当前最低行（0 基矩阵行；engine.js fieldLowestRow）。
function fieldLowestRowOn(piece)
  if not piece then return 0 end
  local low = 0
  for _, p in ipairs(occupied(piece.type, piece.rot, piece.x, piece.y)) do
    if p[2] > low then low = p[2] end
  end
  return low
end
-- 只给 BOT 场地表用的共享状态机（engine.js fieldAfterDescend）：
-- 每次成功下移一格（自然重力或 soft）都置 lastAction="fall"、grounded=false；
-- 只有落到新的历史最低行才刷新 lockFloorRow / 补满 lockResets / 清 lockAcc。
function fieldAfterDescendOn(f)
  if not f.cur then return end
  f.lastAction = "fall"
  f.grounded = false
  local low = fieldLowestRowOn(f.cur)
  if low > f.lockFloorRow then
    f.lockFloorRow = low
    f.lockResets = 0
    f.lockAcc = 0
  end
end
-- BOT 的一次 soft = 玩家软降一格（engine.js fieldSoftDropAction）：
-- 本帧自然重力已经让本块下移过 → 由那次重力满足，不再追加第二格；否则 dropOne 恰好一格；
-- 成功（或由重力满足）都把重力累加器清零，避免自然重力与软降两条计时叠加。
function fieldSoftDropActionOn(f)
  if not f.cur then return false end
  if f.gravityDroppedTick then f.gravityDroppedTick = false; f.gravityAcc = 0; return true end
  local moved = f.dropOne()
  if moved then f.gravityAcc = 0 end
  return moved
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
  -- 被规则预设挡住：进入 spawnHold，不消耗预输入；对手追平/轮到我方时当帧立即出块（不重走 spawnWait）
  if playerSpawnBlocked() then
    spawnHold = true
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
  plan = nil, planIdx = 1, actAcc = 0, actWaitMs = 0,
  spawnWait = nil, clearing = nil, clearAcc = 0, spawnHold = false, clutchPending = false,
  -- 与玩家侧同一套落块状态机（engine.js makeBotField 的字段；重力累加器沿用历史名 gravityAcc）
  gravityAcc = 0, lockAcc = 0, lockResets = 0, lockFloorRow = 0, grounded = false,
  forcedFall = false, forceLock = false, gravityDroppedTick = false, gravityActive = false,
  lastAction = "spawn", lastKick = 0, seenPieces = 0, actLockMs = 0,
  pending = 0, atkQueue = {},
}
BOT_ACT_MS = 30   -- BOT 所有动作（含 soft）统一的基础节拍（engine.js VS_BOT_TICK_MS / botActionTickMs）
-- BOT 动作间隔（engine.js botActionTickMs）：所有动作（含 soft）统一使用基础节拍，默认 30ms；
-- 不再按动作区分，也不再跟随玩家侧软降间隔 / 自然重力。baseMs 为页面级基础节拍（Web 挖掘页 60ms）。
function botActionTickMs(act, baseMs)
  if type(baseMs) == "number" and baseMs >= 1 then return baseMs end
  return BOT_ACT_MS
end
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
  Bot.lastSpawnMs = nil   -- 历史字段（PPS 已改为平均输入锁，保留不计）
  Bot.gravityAcc, Bot.lockAcc, Bot.lockResets = 0, 0, 0
  Bot.lockFloorRow, Bot.grounded = 0, false
  Bot.forcedFall, Bot.forceLock = false, false
  Bot.gravityDroppedTick, Bot.gravityActive = false, false
  Bot.lastAction, Bot.lastKick = "spawn", 0
  Bot.actWaitMs, Bot.seenPieces, Bot.actLockMs, Bot.clockMs = 0, 0, 0, 0
  Bot.over = false
  Bot.atkQueue, Bot.pending, Bot.staged = {}, 0, {}   -- 攻击条 / 待抬行 / 混战待生效
  Bot.plan, Bot.planIdx, Bot.actAcc = nil, 1, 0
  Bot.planCo = nil   -- 丢弃上一步未算完的分片计划
  Bot.stepped = nil  -- 丢弃未算完的分层计划
  Bot.spawnWait, Bot.clearing, Bot.clearAcc = nil, nil, 0
  Bot.spawnHold, Bot.clutchPending = false, false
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
      elseif go == "cell" then
        pieceUid = pieceUid + 1
        row[c] = { t = "G", id = pieceUid }
      else
        row[c] = { t = "G", id = ((c - 1) < hole) and rowL or rowR }
      end
    end
    Bot.board[#Bot.board + 1] = row
  end
  return false
end

-- 规则预设的出块门控（engine.js turnSpawnBlockedFor("B")；只挡 BOT 从队列出新块）：
--   lead = BOT 已锁块数比玩家多 ≥2 → 延迟出块；alt = 只在自己的回合出块（玩家已锁块数 > BOT）。
Bot.turnBlocked = function()
  if not Bot.on or tune.vsPreset == "pps" then return false end
  if tune.vsPreset == "lead" then return (Bot.pieces - pieces) >= 2 end
  if tune.vsPreset == "alt" then return Bot.pieces >= pieces end
  return false
end
-- 下移一格：与玩家 tryMove(0,1) / fieldAfterDescend 同口径（置 fall、抬到新最低行才补满重置）。
Bot.dropOne = function()
  local c = Bot.cur
  if not c then return false end
  if not botFits(c.type, c.rot, c.x, c.y + 1) then return false end
  c.y = c.y + 1
  fieldAfterDescendOn(Bot)
  if Bot.gravityActive then Bot.gravityDroppedTick = true end   -- 本帧自然重力已经消耗了软降额度
  return true
end
Bot.drop = function() return fieldSoftDropActionOn(Bot) end
-- 成功的横移 / 旋转消耗一次锁定重置并清 lockAcc；耗尽时按最高重力在当前列逐格下压
-- （一帧最多 20 格、不穿模）；落到新的最低行补满重置，完全堵住写 forceLock 等下次 update 开头原地锁。
Bot.exhaustLockReset = function(lockMs)
  if not Bot.cur or Bot.clearing then return true end
  local c = Bot.cur
  local steps = 0
  while steps < 20 and fieldLowestRowOn(c) <= Bot.lockFloorRow and botFits(c.type, c.rot, c.x, c.y + 1) do
    c.y = c.y + 1; steps = steps + 1
  end
  Bot.gravityAcc = 0
  Bot.lockAcc = 0
  local low = fieldLowestRowOn(c)
  if low > Bot.lockFloorRow then
    Bot.forcedFall = false
    Bot.lockFloorRow = low
    Bot.lockResets = 0
    return true
  end
  if botFits(c.type, c.rot, c.x, c.y + 1) then Bot.forcedFall = true; return true end
  Bot.forcedFall = false
  Bot.lockAcc = lockMs or lockDelayMs()
  Bot.forceLock = true
  return false
end
Bot.touchLockReset = function(lockMs)
  if not Bot.cur then return true end
  local lim = resetLimit()
  if Bot.lockResets < lim then Bot.lockAcc = 0; Bot.lockResets = Bot.lockResets + 1 end
  if Bot.lockResets >= lim then return Bot.exhaustLockReset(lockMs) end
  return true
end
-- 成功旋转（±1 为 SRS/SRS+，dir==2/-2 为 KICK_180 六段；O 块原地成功且姿态不变）。
-- 与玩家 tryRotate / tryRotate180 / engine fieldTryRotate 共用同一批踢墙表。
Bot.rotate = function(dir)
  local c = Bot.cur
  if not c or Bot.clearing then return false end
  local lockMs = lockDelayMs()
  if c.type == "O" then
    Bot.lastAction, Bot.lastKick = "rotate", 0
    Bot.touchLockReset(lockMs)
    return true
  end
  local turn180 = (dir == 2 or dir == -2 or dir == 180)
  local from = c.rot
  local to = turn180 and ((from + 2) % 4) or ((from + dir + 4) % 4)
  local tbl
  if turn180 then tbl = KICK_180[tostring(from) .. tostring(to)] or KICK_180["02"]
  else tbl = kickTable(c.type)[tostring(from) .. tostring(to)] end
  for i, k in ipairs(tbl or {}) do
    if botFits(c.type, to, c.x + k[1], c.y + k[2]) then
      c.x, c.y, c.rot = c.x + k[1], c.y + k[2], to
      Bot.lastAction = "rotate"
      Bot.lastKick = turn180 and 0 or (i - 1)
      Bot.touchLockReset(lockMs)
      return true
    end
  end
  return false
end

botSpawn = function(type, fromHold)
  -- 规则预设的出块门控：只挡「从队列出新块」；被挡进入 spawnHold，解除当帧立即出块（不重走出块间隔）。
  if not fromHold and type == nil and Bot.turnBlocked() then Bot.spawnHold = true; return end
  Bot.spawnHold = false
  if not fromHold and Bot.pending > 0 then
    local g = Bot.pending
    Bot.pending = 0
    if botRiseGarbage(g, math.floor(garbRand() * COLS)) then return end
    if Bot.over then return end
  end
  botEnsureQueue()
  local t = type
  if not t then
    t = table.remove(Bot.queue, 1)
    table.remove(Bot.queueEnd, 1)
  end
  local spot = findSpawnSpotOn(Bot.board, t, 0)
  -- 与玩家侧同口径：clutchPending 表示上一次锁定消了行，Hold 换出的块生成区被堵时同样可以继续上抬。
  if not spot and Bot.clutchPending then spot = findSpawnClutchOn(Bot.board, t, 0) end
  if not spot then Bot.over = true; Bot.cur = nil; return end
  -- ★ 落块数只统计「已经落下的块」（和玩家侧 pieces 同口径、也和面板显示一致）；
  --   出块计数单独用 Bot.spawned（只用来给格子发唯一 id，不显示）。
  Bot.spawned = (Bot.spawned or 0) + 1
  Bot.lastSpawnMs = Bot.clockMs or 0
  Bot.cur = { type = t, rot = spot.rot, x = spot.x, y = spot.y, uid = Bot.spawned }
  Bot.curSpawn = { rot = spot.rot, x = spot.x, y = spot.y }
  Bot.lastAction, Bot.lastKick = "spawn", spot.kick or 0
  -- 出块时重置整块落块状态（engine fieldResetLockState）：重力/锁定累计、重置次数、最低行、
  -- 贴地/强制下落/待原地锁定全部清零；动作冷却 actWaitMs 不因出块清零（与 engine vsBotTickAt 一致）。
  Bot.gravityAcc, Bot.lockAcc, Bot.lockResets = 0, 0, 0
  Bot.lockFloorRow = fieldLowestRowOn(Bot.cur)
  Bot.grounded, Bot.forcedFall, Bot.forceLock = false, false, false
  Bot.gravityDroppedTick = false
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
  -- 与玩家 detectSpin() 共用同一份 detectSpinOn：T 三角优先 → All-Mini 不可动回退。
  local spin = detectSpinOn(Bot.board, c0.type, c0.rot, c0.x, c0.y, Bot.lastAction, Bot.lastKick, tune.allMini == true)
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
  Bot.grounded, Bot.forcedFall, Bot.forceLock, Bot.gravityDroppedTick = false, false, false, false
  -- clutchPending 只在锁定时按本次是否消行刷新；消行后到下一次锁定前，正常出块与 Hold 换牌被堵都可 Clutch。
  Bot.clutchPending = (n > 0)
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
      (spin.spin and (" (" .. spinDisplayText(spin) .. ")") or "")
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
  if act == "left" or act == "right" then
    local dx = (act == "left") and -1 or 1
    if botFits(c.type, c.rot, c.x + dx, c.y) then
      c.x = c.x + dx
      Bot.lastAction = "move"
      Bot.touchLockReset(lockDelayMs())   -- 成功横移消耗一次重置；耗尽转强制下压/原地锁定
    end
  elseif act == "soft" then
    -- 与玩家按住软降一格同义：走 fieldSoftDropActionOn（不叠加自然重力、不置 move）
    Bot.drop()
  elseif act == "cw" or act == "ccw" then
    Bot.rotate((act == "cw") and 1 or -1)
  elseif act == "180" or act == "flip" then
    -- BOT 与玩家 flip 共用 KICK_180 六段踢墙；成功 lastKick 固定 0、消耗一次锁定重置。
    Bot.rotate(2)
  elseif act == "hold" then
    if Bot.canHold then
      local prev = Bot.holdType
      Bot.holdType = c.type
      Bot.canHold = false
      Bot.cur = nil
      botSpawn(prev, true)   -- Hold 换牌只重新生成块（可 Clutch），不抬垃圾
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

Bot.doAction = botDo   -- 测试/诊断出口：与 botTick 执行单步动作同一函数
-- 对手每帧推进（消行等待 → 出块间隔 → 按节拍执行规划动作）
-- PPS 控速：相邻两次**出块**之间至少 1000/pps 毫秒。
-- 注意必须是「出块→出块」：如果按「落锁→出块」算，BOT 规划+执行动作的时间会叠加在
-- 等待之外，实际速度就掉到设定值的一半（实测 1.2 只有 0.85）。这里 PPS 是**上限**。
-- 对手场地每帧推进（移植 engine.js makeBotField F.update，与玩家主循环同一套共享规则）：
--   开头处理 forceLock（重置耗尽且下方完全堵住 → 原地锁定）；
--   消行 220ms 动画 → 塌陷 → 进入 spawnWait → 满 80ms → 被 lead/alt 挡则 spawnHold，否则出块；
--   spawnHold 解除当帧立即出块、不重走出块间隔；
--   强制下落每帧最多 20 格，落到新最低补满重置，还需继续才提前结束本帧；
--   PPS/混战 1G：与玩家同一份 fieldStepFall（同一 gravityAcc/lockAcc、同一速度与锁定延迟）。
Bot.update = function(dt)
  if not Bot.on or Bot.over then return end
  Bot.gravityDroppedTick = false
  if Bot.forceLock then
    Bot.forceLock = false
    if Bot.cur and not Bot.clearing then botLock() end
    return
  end
  if Bot.clearing ~= nil then
    Bot.clearAcc = Bot.clearAcc + dt
    if Bot.clearAcc >= tune.clearWait then
      botCollapse()
      Bot.clearing, Bot.clearAcc, Bot.spawnWait = nil, 0, 0
    end
    return
  end
  if Bot.spawnWait ~= nil then
    Bot.spawnWait = Bot.spawnWait + dt
    if Bot.spawnWait >= math.max(0, tune.spawnWait) then
      Bot.spawnWait = nil
      if Bot.turnBlocked() then Bot.spawnHold = true else botSpawn(nil) end
    end
    return
  end
  if Bot.spawnHold then
    if not Bot.turnBlocked() then Bot.spawnHold = false; botSpawn(nil) end
    return
  end
  -- 空场（开局 / 上一块已锁定且窗口走完）：直接出下一块；被 lead/alt 挡则进 spawnHold。
  if Bot.cur == nil then
    if Bot.turnBlocked() then Bot.spawnHold = true else botSpawn(nil) end
    return
  end
  if Bot.forcedFall and Bot.cur then
    local c = Bot.cur
    local steps = 0
    while steps < 20 and fieldLowestRowOn(c) <= Bot.lockFloorRow and botFits(c.type, c.rot, c.x, c.y + 1) do
      c.y = c.y + 1; steps = steps + 1
    end
    Bot.gravityAcc = 0
    Bot.lockAcc = 0
    local low = fieldLowestRowOn(c)
    if low > Bot.lockFloorRow then
      Bot.forcedFall = false
      Bot.lockFloorRow = low
      Bot.lockResets = 0
    elseif botFits(c.type, c.rot, c.x, c.y + 1) then
      Bot.forcedFall = true
      return
    else
      Bot.forcedFall = false
      Bot.lockAcc = lockDelayMs()
      Bot.forceLock = true
    end
  end
  -- PPS / 混战规则下对手也有重力（lead/alt 的 0G 无限锁定不进入）：与玩家共用同一套下落与锁定参数。
  if (not endlessRules()) and Bot.cur ~= nil then
    local iv, lockMs = speedMs(), lockDelayMs()
    if iv > 0 and iv < math.huge then
      Bot.gravityActive = true
      Bot.gravityAcc = math.min(Bot.gravityAcc, iv)
      Bot.gravityAcc = Bot.gravityAcc + dt
      local maxSteps = math.max(1, math.ceil(dt / iv) + 2)
      local steps = 0
      while Bot.gravityAcc >= iv and steps < maxSteps do
        Bot.gravityAcc = Bot.gravityAcc - iv
        if not Bot.dropOne() then Bot.gravityAcc = 0; break end
        steps = steps + 1
      end
      if Bot.gravityAcc >= iv and steps >= maxSteps then Bot.gravityAcc = 0 end
      Bot.grounded = not (Bot.cur ~= nil and botFits(Bot.cur.type, Bot.cur.rot, Bot.cur.x, Bot.cur.y + 1))
      if Bot.grounded then
        Bot.gravityAcc = 0
        Bot.lockAcc = Bot.lockAcc + dt
        if Bot.lockAcc >= lockMs then botLock() end
      end
      Bot.gravityActive = false
    end
  end
end

function botTick(dt)
  if not Bot.on or Bot.over or over then return end
  -- sinceLockMs / clockMs 仅为历史统计保留；规则时钟统一读 playMs（与玩家同帧同一时刻）。
  Bot.sinceLockMs = (Bot.sinceLockMs or 0) + dt
  Bot.clockMs = (Bot.clockMs or 0) + dt
  Bot.update(dt)
  if Bot.over or over then return end
  -- PPS 平均输入锁（engine.js versusBotPpsLocked）：每落下一块按「本局已锁块数 / 活动秒」对比目标 PPS，
  -- 超速只推后下一次输入解锁时刻；冻结的只是动作，重力 / 出块 / 成熟 / 锁定照常。
  if Bot.pieces ~= Bot.seenPieces then
    Bot.seenPieces = Bot.pieces
    local pps = math.max(0.2, math.min(8, tonumber(tune.vsPps) or 1.2))
    local sec = math.max(0.001, playMs / 1000)
    if Bot.seenPieces / sec > pps then
      Bot.actLockMs = playMs + math.max(0, (Bot.seenPieces / pps - sec) * 1000)
    end
  end
  if tune.vsPreset == "pps" and playMs < (Bot.actLockMs or 0) then return end
  if Bot.cur == nil then return end
  if tune.vsPreset == "lead" and Bot.pieces - pieces >= 2 then return end
  -- 每帧最多执行一个动作（engine tickBot：先按动作冷却倒计时；到点才出手）。
  Bot.actWaitMs = (Bot.actWaitMs or 0) - dt
  if Bot.actWaitMs > 0 then return end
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
  -- 每帧最多执行一个动作（engine tickBot）：计划按顺序逐条应用；旧计划在换块 / hold 换牌后已由
  -- botSpawn 置 nil，本帧不会拿旧动作或兜底硬降去操作新块。
  local act = nil
  if Bot.planIdx <= #Bot.plan then
    act = Bot.plan[Bot.planIdx]
    Bot.planIdx = Bot.planIdx + 1
  else
    act = "hard"   -- 规划用完了还没落块：兜底硬降（规划器本来就会以 hard 结尾）
  end
  Bot.actAcc = 0
  botDo(act)
  -- 动作节拍（engine.js botActionTickMs）：所有动作（含 soft）统一基础节拍 30ms，
  -- 不再跟随玩家 SDF / 自然重力（旧实现 soft 读 softFallIntervalMs()）。
  Bot.actWaitMs = botActionTickMs(act)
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
  -- engine.js：单帧最多按 100ms 结算。卡顿 / 切后台回来时不会把一大段时间
  -- 一次性灌进重力与 DAS，否则会「一下掉好几格 / 一次滑好几格」。
  if dt > 100 then dt = 100 end
  DBG.frame = DBG.frame + 1
  local secNow = math.floor(playMs / 1000)
  if secNow ~= DBG.lastLogSec then
    DBG.lastLogSec = secNow
    print(string.format("TICK %.1fs cur=%s g=%.0f lock=%.0f wait=%s over=%s", playMs / 1000,
      cur and (cur.type .. "@" .. cur.x .. "," .. cur.y) or "-", gravityAcc, lockAcc, tostring(spawnWait), tostring(over)))
  end
  if not running or paused or over then refreshView(); return end
  -- 倒计时：只推进倒计时本身与 DAS 充能；playMs 不涨（用时不含这 3 秒），对手也不动。
  if countdownActive then
    countdownMs = countdownMs + dt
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
  -- 与 engine.js loop 一致：每帧先玩家（A）后 BOT（B），所有提前 return 的帧也要让对手推进。
  local function frameBot()
    if not Bot.on then return end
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
    end
  end
  -- 重置耗尽且无法下压：本帧开头原地锁定（玩家与 BOT 同规则；Web 在此分支不推进 playMs）。
  if forceLock then
    forceLock = false
    if cur and not clearing then lockPiece() end
    frameBot()
    refreshView()
    return
  end
  -- 统一活动时钟：本帧玩家与 BOT 的所有操作 / 到期结算看到同一个 playMs（不再 BOT 先用上一帧时间）。
  playMs = playMs + dt
  -- 到点即结算：玩家与 BOT 的所有 at <= playMs 的待生效波搬入各自真攻击条（同一截止时刻）。
  matureAtkStaged()
  -- 出块窗口（玩家与 BOT 同一顺序）：消行动画 clearWait → 塌陷并进入 spawnWait → 满 spawnWait →
  -- 被 lead/alt 挡住则 spawnHold，否则出块/预结算。消行后也必须等完整 spawnWait，不再塌陷当帧立即出块。
  if clearing or spawnWait ~= nil or spawnHold then
    if clearing then
      clearAcc = clearAcc + dt
      if clearAcc >= tune.clearWait then
        collapseRows()
        clearing, clearAcc, spawnWait = nil, 0, 0
      end
    elseif spawnWait ~= nil then
      spawnWait = spawnWait + dt
      if spawnWait >= math.max(0, tune.spawnWait) then
        spawnWait = nil
        if playerSpawnBlocked() then spawnHold = true else resolvePreInput() end
      end
    elseif spawnHold then
      if not playerSpawnBlocked() then spawnHold = false; resolvePreInput() end
    end
    frameBot()
    refreshView()
    return
  end
  if not cur then forcedFall = false; frameBot(); refreshView(); return end

  -- 强制下落（与 BOT fieldStepForcedFall 同规则）：一帧最多 20 格；落到新最低补满重置，
  -- 仍需继续才提前结束本帧；完全堵住写 forceLock 并由下一次 update 开头原地锁定。
  if forcedFall then
    local steps = 0
    while steps < 20 and pieceLowestRow() <= lockFloorRow and fits(cur.type, cur.rot, cur.x, cur.y + 1) do
      cur.y = cur.y + 1; steps = steps + 1
    end
    gravityAcc, lockAcc = 0, 0
    releaseWallBlock()
    local low = pieceLowestRow()
    if low > lockFloorRow then
      forcedFall = false
      lockFloorRow = low
      lockResets = 0
    elseif fits(cur.type, cur.rot, cur.x, cur.y + 1) then
      forcedFall = true
      frameBot()
      refreshView(); return
    else
      forcedFall = false
      lockAcc = lockDelayMs()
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
  frameBot()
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

-- ============================================================ 9. view
-- 旧视图层（原 game.lua 第 9~11 节，约 440 行）已删除：
--   · 真机版视图 / 输入 / 菜单在 _real_view.lua，由 tools/build.py 装配在这个标记之后；
--   · 删掉后主 chunk 的顶层 local 才有余量（Lua 单函数 200 个上限）。
-- 这一行本身是装配脚本的切分标记，不要改名。

-- ============================================================ 12. 测试接口
_G.BF = {
  tune = tune,
  reset = reset,
  update = update,
  press = pressShift,
  release = releaseShift,
  rotate = tryRotate,
  rotate180 = tryRotate180,
  hardDrop = hardDrop,
  hold = doHold,
  spawn = spawn,
  -- 纯函数（回归用）：攻击表 / Combo 附加攻击表 / 直接改等级
  attack = attackLines,
  comboAttack = comboAttack,
  -- 计分入口（回归用：直接喂消行数 + spin 对象核对计分表 / lastClearInfo）
  applyScore = applyScore,
  -- 共享 Spin 规则 / 软降节拍 / 文案颜色（engine.js 同名纯函数）
  isImmobileOn = isImmobileOn,
  detectSpinOn = detectSpinOn,
  spinDisplayText = spinDisplayText,
  spinColorOf = spinColorOf,
  softDropIntervalMs = softDropIntervalMs,
  softFallIntervalMs = softFallIntervalMs,
  botActionTickMs = botActionTickMs,
  setLevel = function(v) level = v end,
  raiseGarbage = function(n)
    playerGarbagePending = playerGarbagePending + math.max(1, math.floor(n or 1))
    spawn(nil, false, 0)
  end,
  queueAttack = queueAttack,
  bot = function() return Bot end,
  -- 测试用：清空对手棋盘 / 填一行 / 直接摆块并落锁（用来验证 T-Spin 计分与攻击）
  botResetBoard = function(keepStreak) Bot.board = makeBoard(); Bot.lines, Bot.level = 0, 1
    if not keepStreak then Bot.b2b, Bot.combo, Bot.b2bChain = false, -1, 0 end end,
  botFill = function(r, cols)
    local row = Bot.board[r + 1]   -- r 是 0 基绝对行号（BUF 已包含在内）
    for c = 0, COLS - 1 do
      if cols == nil or cols[c] then row[c + 1] = { t = "G", id = 900 } end
    end
  end,
  botFitsPub = function(t, rot, x, y) return boardFitsOn(Bot.board, t, rot, x, y) end,
  botForceSpawn = function() botSpawn(nil); return Bot.pieces, Bot.gravityAcc, Bot.lockAcc end,
  botForceLock = function(t, rot, x, y, act, kick)
    Bot.cur = { type = t, rot = rot, x = x, y = y, uid = 1 }
    Bot.lastAction, Bot.lastKick = act or "rotate", kick or 0
    local atkBefore = #playerAtk
    botLock()
    return Bot.lines, (#playerAtk > atkBefore) and playerAtk[#playerAtk] or 0, Bot.spinLast
  end,
  -- 混战规则（500ms 待生效）测试用
  atkClear = function()
    for i = #playerAtk, 1, -1 do playerAtk[i] = nil end
    playerAtkStaged = {}
    Bot.atkQueue, Bot.staged, Bot.pending = {}, {}, 0
  end,
  forcePlayerAttack = function(rows)
    Bot.staged = Bot.staged or {}
    return resolveAttack(playerAtk, playerAtkStaged, Bot.atkQueue, Bot.staged, math.floor(rows))
  end,
  stagedRows = function(which)
    local q = (which == "bot") and (Bot.staged or {}) or playerAtkStaged
    local t = 0
    for i = 1, #q do t = t + q[i].rows end
    return t
  end,
  atkQueue = function() return { table.unpack(playerAtk) } end,
  pendingRows = function() return playerGarbagePending end,
  backfirePending = function() return backfirePending end,
  gtWaves = function() return gtWaves end,
  undo = function() return undoAction() end,
  redo = function() return redoAction() end,
  undoDepth = function() return #undoStack, #redoStack end,
  state = function()
    return {
      score = score, lines = lines, level = level, combo = combo, b2b = b2b,
      pieces = pieces, over = over, running = running, paused = paused,
      hold = holdType, canHold = canHold,
      cur = cur and { type = cur.type, rot = cur.rot, x = cur.x, y = cur.y } or nil,
      queue = { table.unpack(queue) },
      board = board,
      clearing = clearing,
      ms = playMs,
      lockAcc = lockAcc, lockResets = lockResets, gravityAcc = gravityAcc,
      spawnWait = spawnWait,
    }
  end,
  -- 可见行索引：r=0 是可见区最上一行（矩阵行 BUF），r=19 是最底行（矩阵行 TOT-1）
  boardAt = function(r, c) return board[r + BUF + 1][c + 1] end,
  setCell = function(r, c, t) board[r + BUF + 1][c + 1] = { t = t or "I", id = 999 } end,
  clearCell = function(r, c) board[r + BUF + 1][c + 1] = 0 end,
  setCur = function(type, rot, x, y)
    if cur then cur.type, cur.rot, cur.x, cur.y = type, rot, x, y; curState = SHAPES[type][rot] end
  end,
  fillAll = function(t)
    for r = 0, TOT - 1 do
      for c = 0, COLS - 1 do board[r + 1][c + 1] = { t = t or "J", id = 999 } end
    end
  end,
  held = function()
    return {
      L = { down = held.L.down, t = held.L.t, next = held.L.next, blocked = held.L.blocked, tap = held.L.tap },
      R = { down = held.R.down, t = held.R.t, next = held.R.next, blocked = held.R.blocked, tap = held.R.tap },
      active = held.active, soft = held.soft,
    }
  end,
  draw = function()
    ensureQueue()
    local t = table.remove(queue, 1)
    table.remove(queueEnd, 1)
    ensureQueue()
    return t
  end,
  dump = function()
    for r = 0, 19 do
      local s = ""
      for c = 0, 9 do
        local cell = board[r + BUF + 1][c + 1]
        s = s .. ((cell ~= 0 and (cell.t or "?")) or ".")
      end
      print(string.format("%2d %s", r, s))
    end
  end,
  shapes = SHAPES,
  occupied = occupied,
}

bfWarnHooks(_G.BF)
