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
local unpack = table.unpack or unpack
local COLS, ROWS = 10, 20
local FIELD_ROWS = 40
local BUF = FIELD_ROWS - ROWS          -- 20：首个可见完整行在矩阵中的行号
local TOT = FIELD_ROWS
local SPAWN_UP = 2
local MAX_FALL = 20
local MIN_FALL_MS = (1000 / 60) / MAX_FALL   -- ≈0.8333ms/格 = 20G 上限

local TYPES = { "I", "J", "L", "O", "S", "T", "Z" }
-- engine.js COLOR（#RRGGBB）
local COLOR_HEX = {
  I = "2ee6f6", J = "4b7bff", L = "ffab3d", O = "ffd93d",
  S = "3ddc84", T = "c05cff", Z = "ff5c7a", G = "7c8698",
}
-- player/style.css 调色板
local C_BG, C_BG2, C_PANEL, C_LINE = "070913", "0d1024", "12172e", "242c4d"
local C_INK, C_DIM, C_ACCENT, C_ACCENT2 = "e8ecff", "8f9ac4", "2ee6f6", "c05cff"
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
  spawnWait = 80, clearWait = 220, srsPlus = true,
  hardGuard = true, hardGuardMs = 50, ghost = true,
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
-- 多人：待受垃圾行 + 每个客户端自己的 token（用来忽略自己发出的攻击）
local pendingGarbage = 0
local myToken = "t" .. tostring(math.random(100000, 999999)) .. tostring(math.floor((playMs + 1) * 7))
local held = {
  L = { down = false, t = 0, next = 0, blocked = false, charged = false, tap = false },
  R = { down = false, t = 0, next = 0, blocked = false, charged = false, tap = false },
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
local function refill()
  if #bag == 0 then
    bag = { unpack(TYPES) }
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
  for i = 1, lines do
    local top = board[1]
    for c = 1, COLS do
      if top[c] ~= 0 then topout = true; break end
    end
    table.remove(board, 1)
    local row = {}
    for c = 1, COLS do
      if (c - 1) == hole then row[c] = 0 else row[c] = { t = "G", id = 9999 } end
    end
    board[TOT + 1] = row
  end
  return topout
end

local resolvePreInput, lockPiece, tryMove, tryRotate, applyScore, collapseRows, doHold
local function refreshView() if view.refresh then view.refresh() end end

local function spawn(type, fromHold, preRot)
  if pendingGarbage > 0 then
    local hole = math.floor(bagRand() * COLS)
    local topout = riseGarbageRows(pendingGarbage, hole)
    print(string.format("GARBAGE +%d hole=%d", pendingGarbage, hole))
    pendingGarbage = 0
    if topout then
      over = true
      running = false
      print("GAMEOVER (garbage) score=" .. score)
      refreshView()
      return
    end
  end
  if not type then
    ensureQueue()
    type = table.remove(queue, 1)
    table.remove(queueEnd, 1)
    ensureQueue()
  end
  local spot = findSpawnSpotOn(board, type, preRot) or findSpawnClutchOn(board, type, preRot)
  if not spot then
    over = true
    running = false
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
  lastAction = "spawn"
  lastKick = spot.kick
  print("SPAWN " .. type .. " x" .. spot.x .. " y" .. spot.y .. " r" .. spot.rot)
  refreshView()
end

doHold = function()
  if not cur or not running or paused or over or clearing or (not canHold) or forceLock or forcedFall then return end
  local prev = holdType
  holdType = cur.type
  spawn(prev, true)
  canHold = false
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
  local lim = tune.resets
  if lockResets < lim then lockAcc = 0; lockResets = lockResets + 1 end
  if lockResets >= lim then
    local steps = 0
    while steps < MAX_FALL and pieceLowestRow() <= lockFloorRow and fits(cur.type, cur.rot, cur.x, cur.y + 1) do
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
  if not force and tune.hardGuard and (playMs - lastAutoLockAt) < tune.hardGuardMs then return end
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

-- engine.js attackLines：Combo 附加攻击（sfxComboAttack）暂按 0，其余逐项一致
local function attackLines(n, spin, isB2B, perfect)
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
    local levelNow = math.floor(lines / 10) + 1
    if levelNow > level then level = levelNow; print("LEVEL " .. level) end
  end
  local perfect = n > 0 and isBoardEmpty(fullRows)
  local hard = n >= 4 or (spin.spin and n > 0) or perfect
  local isB2B = n > 0 and hard and b2b
  local base, tag = 0, ""
  if spin.spin then
    if spin.mini then
      base = (n == 0) and 100 or ((n == 1) and 200 or 400)
      tag = "T-Spin Mini"
    else
      base = (n == 0) and 400 or ((n == 1) and 800 or ((n == 2) and 1200 or 1600))
      tag = "T-Spin"
    end
    if n > 0 then tspins = tspins + 1 end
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
  if gain > 0 then score = score + gain end
  lastClearText = (n > 0 or spin.spin) and (tag .. "  +" .. gain) or lastClearText
  if n > 0 or spin.spin then
    print(string.format("CLEAR %d %s +%d score=%d lines=%d level=%d", n, tag, gain, score, lines, level))
  end
  -- 多人：消行 → 攻击发给服务器（服务器广播给所有客户端，自己按 token 忽略）
  local atk = attackLines(n, spin, isB2B, perfect)
  if atk > 0 then
    local sig = game.ServerSignal("BF_Atk")
    sig:AddInt(atk)
    sig:AddString(myToken)
    sig:SendSignal()
    print(string.format("ATK %d token=%s", atk, myToken))
  end
  refreshView()
end
lastClearText = ""

lockPiece = function()
  if not cur then return end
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
  clearing = (#full > 0) and full or nil
  clearAcc = 0
  if not clearing then spawnWait = 0 end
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
local function lockDelayMs() return tune.lock end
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
  if not cur or clearing then return end
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.down and st.tap then
      local x0 = cur.x
      tryMove(k == "L" and -1 or 1, 0)
      if cur.x ~= x0 then st.tap = false end
    end
  end
end

local function stepHorizontalMoves()
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.down then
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
  retryTapBuffer()
end

local function pressShift(side)
  local st = held[side]
  st.down = true
  st.t = 0
  st.next = tune.das
  st.blocked = false
  st.charged = false
  local other = (side == "L") and held.R or held.L
  other.tap = false
  held.active = side
  if not cur then return end
  local x0 = cur.x
  tryMove(side == "L" and -1 or 1, 0)
  st.tap = (cur ~= nil and cur.x == x0)
end
local function releaseShift(side)
  local st = held[side]
  if not st.down then return end
  st.down = false
  st.tap = false
  if held.active == side then
    local other = (side == "L") and held.R or held.L
    held.active = other.down and (side == "L" and "R" or "L") or nil
  end
end

local function updateHeldClock(dt)
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.down then
      st.t = st.t + dt
      if st.t >= st.next then st.charged = true end
    end
  end
end

resolvePreInput = function()
  spawn(nil, false, 0)
end

local function reset(spawnFirst)
  board = makeBoard()
  bag, queue, queueEnd = {}, {}, {}
  holdType, canHold = nil, true
  bagSeedState = bagSeedIn
  score, lines, level = 0, 0, 1
  combo, b2b, tspins = -1, false, 0
  pieces = 0
  playMs = 0
  gravityAcc, lockAcc, lockResets, grounded = 0, 0, 0, false
  forceLock, forcedFall = false, false
  clearing, spawnWait, spawnHold = nil, nil, false
  cur, curSpawn = nil, nil
  over, paused, running = false, false, true
  pieceUid = 0
  lastClearText = ""
  held.L = { down = false, t = 0, next = 0, blocked = false, charged = false, tap = false }
  held.R = { down = false, t = 0, next = 0, blocked = false, charged = false, tap = false }
  held.active = nil
  held.soft = false
  ensureQueue()
  if spawnFirst then spawn(nil, false, 0) end
  if view.setOver then view.setOver(false) end
  refreshView()
end

local DEBUG_KEYS = false   -- 调试键：CraftspersonKey43 = 预铺两行（仅联机自测，正式保持 false）
local dbgFrame = 0
local lastLogSec = -1
local function update(dt)
  -- 千星 OnUpdate(dt) 是「秒」；engine.js 全部按毫秒，这里统一换成毫秒
  dt = (dt or 0) * 1000
  dbgFrame = dbgFrame + 1
  local secNow = math.floor(playMs / 1000)
  if secNow ~= lastLogSec and playMs < 6000 then
    lastLogSec = secNow
    print(string.format("TICK %.1fs cur=%s g=%.0f lock=%.0f wait=%s over=%s", playMs / 1000,
      cur and (cur.type .. "@" .. cur.x .. "," .. cur.y) or "-", gravityAcc, lockAcc, tostring(spawnWait), tostring(over)))
  end
  if not running or paused or over then refreshView(); return end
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
    while steps < MAX_FALL and pieceLowestRow() <= lockFloorRow and fits(cur.type, cur.rot, cur.x, cur.y + 1) do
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



-- ============================================================ 9. view（真机版·原版 1920×1080 全屏布局为标准）
-- 标准 = 原版网页在 1920×1080 全屏下的样子。布局按 engine.js 的公式重算：
--   cell = min( floor((availW-2*20-2*12)/18), floor((availH-8)/20.5) )，取偶数
--   1920×1080 → availW=1888, availH=995 → cellW=101, cellH=48 → cell=48
--   棋盘 480×984 @ (720,76.5)；侧栏 212；左栏 x=496，右栏 x=1212；内容区 71..1066
--   HOLD 卡 212×138 @ (496,71)，画布 216×96；NEXT 卡 212×642 @ (1212,71)，画布 216×600（5 槽，步进 120）
--   HUD 卡 212×197 贴底 y=869；消行信息 y=219
-- 千星限制下的近似：无渐变 → 分段色带；无块级裁剪 → 每格纯色 + 上沿亮线；矩形无圆角

local IMG_PREFAB = 1073741852
local TXT_PREFAB = 1073741850
local IMG_WHITE = 107016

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
K.HUD_W, K.HUD_H = K.SIDE_W, 197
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
K.GHOST_ALPHA = 40
K.KEYHINT_PREFAB = 1073741856   -- 「按键提示」客户端控件模板
K.root = nil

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
  local ok, c = pcall(game.InstantiateClientUIControl, IMG_PREFAB, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    c:SetImage(Enum.ImageSource.StaticReference, IMG_WHITE)
    c.imageType = Enum.ImageType.Stretch
    c.imageColor = V.col(hex, a)
    c:SetActive(true)
    c:SetVisible(visible ~= false)
  end)
  return c
end

function V.GLOW(cx, cy, d, hex, a)
  local ok, c = pcall(game.InstantiateClientUIControl, IMG_PREFAB, K.root)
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

function V.TEXT(x, y, w, h, str, size, hex, align, a)
  local ok, c = pcall(game.InstantiateClientUIControl, TXT_PREFAB, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, math.max(b - t, math.floor(size * K.SCALE * 1.5 + 6)))
    c.adaptiveFontSize = false
    c.minimumFontSize = 8
    c.enableOutline = false
    c.fontSize = math.max(8, math.floor(size * K.SCALE + 0.5))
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
-- view 已在第 3 节声明（local view = { ready = false }），直接复用
K.SKIN = "outline"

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

K.KEYHINT_PREFAB = 1073741856   -- 「按键提示」客户端控件模板（玩家实际绑定键）

function V.buildKeyHints(r)
  view.keyHint = {}
  -- 编辑器里若已放了一个示例实例，先隐藏，避免重复显示
  local proto = V.findKeyHintProto(r)
  if proto ~= nil then pcall(function() proto:SetVisible(false) end) end

  local idx = K.KEYHINT_PREFAB
  local okT, testC = pcall(game.InstantiateClientUIControl, idx, r)
  if okT and testC ~= nil then
    pcall(game.DestroyClientUIControl, testC)
  else
    local okp, pidx = (proto ~= nil) and pcall(function() return proto.prefabIndex end) or false, nil
    if okp then idx = pidx end
    print("KEYHINT 用预置索引失败，回退 proto=" .. tostring(idx))
  end
  print("KEYHINT prefab=" .. tostring(idx))
  for i, h in ipairs(K.HINTS) do
    local ok, c = pcall(game.InstantiateClientUIControl, idx, r)
    if ok and c ~= nil then
      local x = 1170 + (i - 1) * 116
      local l, t, rr, b = V.snapRect(x, 10, 62, 38)
      pcall(function()
        c:SetPivot(0.5, 0.5)
        c:SetAnchorMin(0.5, 0.5)
        c:SetAnchorMax(0.5, 0.5)
        c:SetAnchoredPosition(V.OFFX((l + rr) / 2), V.OFFY((t + b) / 2))
        c:SetSizeDelta(rr - l, b - t)
        c.keyboardKeyCode = Enum.KeyboardKeyCode[h.k]
        if h.c then c.controllerKeyCode = Enum.ControllerKeyCode[h.c] end
        c:SetActive(true)
        c:SetVisible(true)
      end)
      view.keyHint[i] = c
    end
  end
  for i, h in ipairs(K.HINTS) do
    V.TEXT(1170 + (i - 1) * 116 + 66, 10, 48, 38, h.label, 13, "8f9ac4", "Left")
  end
  print("KEYHINT 已创建 " .. tostring(#view.keyHint) .. " 个")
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
  V.RECT(K.BOARD_X, K.BOARD_Y, K.BOARD_W, K.BOARD_H, "080b18")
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
      local ctl = V.RECT(K.BOARD_X + cc * K.CELL, K.ROW0_Y + rr * K.CELL, K.CELL, K.CELL, "080b18", nil, false)
      view.cells[rr * 10 + cc + 1] = ctl
      view.cellShown[rr * 10 + cc + 1] = false
    end
  end
  -- 场地上方两行（原版「超屏视野」默认开启）：矩阵 BUF-1 上半 + BUF-2 整行，
  -- 画在棋盘底外面，背景透明，只显示越顶的方块 / 幽灵
  local halfH = K.CELL * 0.5
  view.cellInHalf, view.cellUpHalf, view.cellUp = {}, {}, {}
  for cc = 0, 9 do
    view.cellInHalf[cc + 1] = V.RECT(K.BOARD_X + cc * K.CELL, K.BOARD_Y, K.CELL, halfH, "080b18", nil, false)
  end
  for cc = 0, 9 do
    view.cellUpHalf[cc + 1] = V.RECT(K.BOARD_X + cc * K.CELL, K.BOARD_Y - halfH, K.CELL, halfH, "080b18", nil, false)
    view.cellUp[cc + 1] = V.RECT(K.BOARD_X + cc * K.CELL, K.BOARD_Y - halfH - K.CELL, K.CELL, K.CELL, "080b18", nil, false)
  end
  view.midKey, view.upKey = {}, {}

  view.edge = {}
  if K.SKIN == "outline" then
    for i = 1, 200 do
      view.edge[i] = V.RECT(0, 0, K.CELL, 2, "ffffff", 56, false)
    end
  end

  -- HOLD 卡
  V.RECT(K.HOLD_X, K.HOLD_Y, K.HOLD_W, K.HOLD_H, "12172e")
  V.TEXT(K.HOLD_X + 10, K.HOLD_Y + 10, K.HOLD_W - 20, 15, "HOLD", 11, "8f9ac4", "Left")
  for i = 1, 16 do
    local rr, cc = math.floor((i - 1) / 4), (i - 1) % 4
    view.miniHold[i] = V.RECT(K.HOLD_CX + cc * K.CELL, K.HOLD_CY + rr * K.CELL, K.CELL, K.CELL, "12172e", nil, false)
  end

  -- 消行信息（右对齐）
  view.tSpin = V.TEXT(K.CLEAR_X, K.CLEAR_Y + 3, K.CLEAR_W - 4, 20, "", 15, "ff6fb5", "Right")
  view.tWord = V.TEXT(K.CLEAR_X, K.CLEAR_Y + 25, K.CLEAR_W - 4, 34, "", 27, "e8ecff", "Right")
  view.tB2B = V.TEXT(K.CLEAR_X, K.CLEAR_Y + 61, K.CLEAR_W - 4, 24, "", 18, "ffd23f", "Right")
  view.tCombo = V.TEXT(K.CLEAR_X, K.CLEAR_Y + 87, K.CLEAR_W - 4, 30, "", 22, "e8ecff", "Right")

  -- 本局状态卡
  V.RECT(K.HUD_X, K.HUD_Y, K.HUD_W, K.HUD_H, "12172e")
  V.TEXT(K.HUD_X + 10, K.HUD_Y + 10, K.HUD_W - 20, 15, "本局状态", 11, "8f9ac4", "Left")
  local rows = { "模式", "得分", "消行", "等级", "速度", "PPS", "用时" }
  view.hudVal = {}
  for i, name in ipairs(rows) do
    local y = K.HUD_Y + 32 + (i - 1) * 21
    V.TEXT(K.HUD_X + 10, y, 70, 17, name, 12, "8f9ac4", "Left")
    view.hudVal[i] = V.TEXT(K.HUD_X + K.HUD_W - 80, y, 70, 17, "", 14, "e8ecff", "Right")
  end

  -- NEXT 卡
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

  view.overlay = V.TEXT(K.BOARD_X, K.BOARD_Y + K.BOARD_H / 2 - 30, K.BOARD_W, 60, "", 40, "ff5c7a", "Middle")

  V.buildKeyHints(r)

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

function V.renderMini(list, ptype, bx, by, bw, bh, alpha)
  V.hideMini(list)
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
end

function V.miniSlice(list, slot)
  local out = {}
  for i = 1, 16 do out[i] = list[(slot - 1) * 16 + i] end
  return out
end

-- ---------------------------------------------------------------- refresh
K.GHOST_ALPHA = 40

view.refresh = function()
  if not view.ready then return end

  local wantHex, wantAlpha, wantPiece = {}, {}, {}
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
        wantAlpha[i] = grounded and 235 or 255
        wantPiece[i] = -2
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

  -- 上沿亮线：同一块上方没有同块格时才出现
  if view.edge then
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

  -- HOLD
  local holdKey = tostring(holdType) .. (canHold and "1" or "0")
  if view.lastHold ~= holdKey then
    view.lastHold = holdKey
    V.renderMini(view.miniHold, holdType, K.HOLD_CX, K.HOLD_CY, K.HOLD_CANVAS_W, K.HOLD_CANVAS_H,
      canHold and 255 or 89)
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
        K.NEXT_CX, K.NEXT_CY + (slot - 1) * K.SLOT_PITCH, K.NEXT_CANVAS_W, K.CELL * 2, 255)
    end
    for i = 1, 4 do
      local line = view.bagLine[i]
      if line then
        local on = queueEnd[i] and true or false
        pcall(function() line:SetVisible(on) end)
      end
    end
  end

  -- 消行信息（只读解析 lastClearText，不改规则层）
  if lastClearText ~= view.lastClearKey then
    view.lastClearKey = lastClearText
    view.clearT = 0
    local spin, word = nil, nil
    if lastClearText ~= "" then
      if lastClearText:find("T-Spin Mini", 1, true) then spin = "MINI T-SPIN"
      elseif lastClearText:find("T-Spin", 1, true) then spin = "T-SPIN" end
      for _, w in ipairs({ "QUAD", "TRIPLE", "DOUBLE", "SINGLE" }) do
        if lastClearText:find(w, 1, true) then word = w break end
      end
      if lastClearText:find("PERFECT CLEAR", 1, true) then word = (word or "") .. " PC" end
    end
    view.clearInfo = { spin = spin, word = word, b2b = b2b and true or false, combo = combo }
  end

  -- HUD 7 行
  local speedText
  do
    local lv = math.max(1, level)
    local f = 0.8 - (lv - 1) * 0.007
    local raw = math.max(0.01, math.max(0.05, f) ^ (lv - 1) * 1000)
    local ms = math.max(MIN_FALL_MS, raw)
    if ms <= MIN_FALL_MS + 1e-9 then speedText = "20G"
    else speedText = string.format("%dms/格", math.floor(ms + 0.5)) end
  end
  local secs = math.floor(playMs / 1000)
  local timeText
  if secs >= 3600 then
    timeText = string.format("%d:%02d:%02d", secs // 3600, (secs % 3600) // 60, secs % 60)
  else
    timeText = string.format("%d:%02d", secs // 60, secs % 60)
  end
  local pps = (playMs > 500) and (pieces / (playMs / 1000)) or 0
  local vals = {
    "马拉松", tostring(score), tostring(lines), tostring(level), speedText,
    string.format("%.2f", pps), timeText,
  }
  for i = 1, 7 do
    if view.hudCache[i] ~= vals[i] then
      view.hudCache[i] = vals[i]
      V.setText(view.hudVal[i], vals[i])
    end
  end
end

view.setOver = function(isOver) view.over = isOver and true or false end

view.tick = function(dt)
  if not view.ready then return end
  local d = dt or 0

  view.clearT = (view.clearT or 99) + d
  local a = 0
  if view.clearT < 1.0 then a = 255
  elseif view.clearT < 3.0 then a = math.floor(255 * (1 - (view.clearT - 1.0) / 2.0)) end
  if view.clearA ~= a then
    view.clearA = a
    local ci = view.clearInfo or {}
    V.setText(view.tSpin, (a > 0 and ci.spin) and ci.spin or "", "ff6fb5", a)
    V.setText(view.tWord, (a > 0 and ci.word) and ci.word or "", "e8ecff", a)
    V.setText(view.tB2B, ci.b2b and "B2B" or "", "ffd23f", 255)
    local comboStr = ""
    if a > 0 and ci.combo and ci.combo > 0 then comboStr = ci.combo .. " COMBO" end
    V.setText(view.tCombo, comboStr, "e8ecff", a)
  end

  local s = ""
  if over then s = "GAME OVER   " .. tostring(score)
  elseif paused then s = "暂停 PAUSED" end
  if view.overlayText ~= s then
    view.overlayText = s
    V.setText(view.overlay, s)
  end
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

function V.doAction(act)
  if act == "left" then pressShift("L")
  elseif act == "right" then pressShift("R")
  elseif act == "cw" then tryRotate(1)
  elseif act == "ccw" then tryRotate(-1)
  elseif act == "flip" then tryRotate180()
  elseif act == "hard" then hardDrop(false)
  elseif act == "hold" then doHold()
  elseif act == "soft" then held.soft = true
  elseif act == "pause" then paused = not paused; print("PAUSE " .. tostring(paused))
  elseif act == "restart" then reset(true); print("RESTART")
  end
  refreshView()
  return true
end

function V.endAction(act)
  if act == "left" then releaseShift("L")
  elseif act == "right" then releaseShift("R")
  elseif act == "soft" then held.soft = false
  end
  return true
end

function V.bindInput(r)
  local n = 0
  for _, b in ipairs(K.BINDS) do
    local downEv = Enum.KeyEventType[b.down]
    if downEv then
      local ok = pcall(function()
        r:AddKeyEventListener(downEv, function() return V.doAction(b.act) end)
      end)
      if ok then n = n + 1 end
    else
      print("WARN 无此按键枚举: " .. b.down)
    end
    if b.up then
      local upEv = Enum.KeyEventType[b.up]
      if upEv then
        pcall(function()
          r:AddKeyEventListener(upEv, function() return V.endAction(b.act) end)
        end)
      end
    end
  end
  print(string.format("INPUT bound %d/%d", n, #K.BINDS))
end

-- ============================================================ 11. lifecycle
function OnStart()
  print("BlockFall-real OnStart")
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
    board = makeBoard()
    ensureQueue()
    view.hudCache = {}
    view.edgeOn = {}
    V.buildView(r)
    V.bindInput(r)
    if script and script.RegisterServerSignalHandler then
      script:RegisterServerSignalHandler("BF_Hit", function(name, params)
        local rows = params and params[1]
        local token = params and params[2]
        if token ~= myToken then
          local n = math.max(0, math.floor(tonumber(rows) or 0))
          pendingGarbage = pendingGarbage + n
        end
      end)
    end
    reset(true)
  end)
  if not ok then V.logErr("INIT 失败: " .. tostring(err)) end
  print(string.format("READY over=%s cells=%d", tostring(over), #(view.cells or {})))
end

local diagN, diagAcc, diagNext = 0, 0, 0
function OnUpdate(dt)
  local ok, err = pcall(update, dt)
  if not ok then print("UPDATE 错误: " .. tostring(err)) end
  -- 诊断：前 6 帧逐帧，之后每 0.5 秒一条，最多 34 条
  local d = dt or 0
  diagAcc = diagAcc + d
  local fire = false
  if diagN < 6 then fire = true
  elseif diagAcc >= diagNext + 0.5 then fire = true; diagNext = diagAcc end
  if fire and diagN < 34 then
    diagN = diagN + 1
    print(string.format("DIAG #%d dt=%.3f L=%s t=%.0f next=%.0f act=%s soft=%s wait=%s cur=%s over=%s",
      diagN, d, tostring(held.L.down), held.L.t, held.L.next, tostring(held.active),
      tostring(held.soft), tostring(spawnWait),
      cur and (cur.type .. "@" .. cur.x .. "," .. cur.y) or "-", tostring(over)))
  end
  if view.tick then
    local ok2, err2 = pcall(view.tick, dt)
    if not ok2 then print("VIEWTICK 错误: " .. tostring(err2)) end
  end
end

if script and script.EnableUpdate then script:EnableUpdate(true) end

-- ============================================================ 12. 测试接口
_G.BF = {
  tune = tune,
  reset = reset,
  update = update,
  press = pressShift,
  release = releaseShift,
  rotate = tryRotate,
  hardDrop = hardDrop,
  hold = doHold,
  refresh = refreshView,
  state = function()
    return {
      score = score, lines = lines, level = level, combo = combo, b2b = b2b,
      over = over, paused = paused, hold = holdType,
      cur = cur and { type = cur.type, rot = cur.rot, x = cur.x, y = cur.y } or nil,
      queue = { unpack(queue) },
      board = board,
    }
  end,
}
