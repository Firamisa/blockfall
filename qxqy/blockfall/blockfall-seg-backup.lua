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



-- ============================================================ 9. view（真机版）
-- 真机实测结论（2026-12-12）：客户端文本框的文字层不渲染（编辑器写入、脚本写入、官方界面控件.gil
-- 示例工程都不出字），但图片控件、背景色、位置/尺寸、按键、实例化全部正常。
-- 因此本文件的所有"文字"改用七段数码管（矩形段）拼出来，只用已验证可用的图片控件。

local IMG_PREFAB = 1073741852     -- 「图片」客户端控件模板索引（真机实测）
local IMG_WHITE = 107016          -- 内置素材：纯色方块，可用 imageColor 任意染色

local SCALE, CELL = 1, 40
local MINI_PITCH = 20
-- view 已在第 3 节声明（local view = { ready = false }），这里直接复用

local function hex2rgb(hex)
  local n = tonumber(hex, 16) or 0xFFFFFF
  return math.floor(n / 65536) % 256, math.floor(n / 256) % 256, n % 256
end
local function col(hex, mul)
  local r, g, b = hex2rgb(hex)
  if mul then
    r, g, b = math.floor(r * mul), math.floor(g * mul), math.floor(b * mul)
  end
  return Color(r, g, b)
end

local function mk(parent, dx, dy, w, h, hex, visible)
  local ok, c = pcall(game.InstantiateClientUIControl, IMG_PREFAB, parent)
  if not ok or c == nil then return nil end
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(dx, dy)
    c:SetSizeDelta(w, h)
    c:SetImage(Enum.ImageSource.StaticReference, IMG_WHITE)
    c.imageType = Enum.ImageType.Stretch
    c.imageColor = col(hex)
    c:SetActive(true)
    c:SetVisible(visible ~= false)
  end)
  return c
end

-- ---------------------------------------------------------------- 七段数码管
-- a 上横 / b 右上竖 / c 右下竖 / d 下横 / e 左下竖 / f 左上竖 / g 中横
local SEGS = {
  ["0"] = "abcdef", ["1"] = "bc",     ["2"] = "abdeg",  ["3"] = "abcdg",
  ["4"] = "bcfg",   ["5"] = "acdfg",  ["6"] = "acdefg", ["7"] = "abc",
  ["8"] = "abcdefg",["9"] = "abcdfg",
  [" "] = "",
}

local DW, DH, DT = 26, 44, 6

local function segGeo(seg)
  local hw, hh, ht = DW / 2, DH / 2, DT / 2
  if seg == "a" then return 0, hh - ht, DW - DT, DT end
  if seg == "d" then return 0, -hh + ht, DW - DT, DT end
  if seg == "g" then return 0, 0, DW - DT, DT end
  if seg == "f" then return -hw + ht, DH / 4, DT, DH / 2 - DT end
  if seg == "b" then return hw - ht, DH / 4, DT, DH / 2 - DT end
  if seg == "e" then return -hw + ht, -DH / 4, DT, DH / 2 - DT end
  if seg == "c" then return hw - ht, -DH / 4, DT, DH / 2 - DT end
  return 0, 0, DT, DT
end

local SEG_LIST = { "a", "b", "c", "d", "e", "f", "g" }

local function buildDigit(parent, cx, cy, hex)
  local d = {}
  for _, seg in ipairs(SEG_LIST) do
    local gx, gy, gw, gh = segGeo(seg)
    d[seg] = mk(parent, cx + gx * SCALE, cy + gy * SCALE, gw * SCALE, gh * SCALE, hex, false)
  end
  return d
end

local function buildNumber(parent, cx, cy, count, hex, pitch)
  local list = {}
  local total = (count - 1) * pitch
  for i = 1, count do
    local x = cx - total / 2 * SCALE + (i - 1) * pitch * SCALE
    list[i] = buildDigit(parent, x, cy, hex)
  end
  return list
end

local function setDigits(list, value)
  local s = tostring(math.floor(math.max(0, value or 0)))
  local n = #list
  for i = 1, n do
    local pos = #s - (n - i)
    local ch = (pos >= 1 and pos <= #s) and s:sub(pos, pos) or " "
    local pat = SEGS[ch] or ""
    local d = list[i]
    if d then
      for _, seg in ipairs(SEG_LIST) do
        local c = d[seg]
        if c then
          local on = pat:find(seg, 1, true) ~= nil
          pcall(function() c:SetVisible(on) end)
        end
      end
    end
  end
end

-- ---------------------------------------------------------------- 布局
local function cellXY(r, c)
  return (c - 4.5) * CELL * SCALE, (9.5 - r) * CELL * SCALE
end

local function buildView(root)
  local cw, ch = game.GetUICanvasSize()
  if not cw or cw <= 1 then cw = 1600 end
  if not ch or ch <= 1 then ch = 900 end
  SCALE = math.min(cw / 1600, ch / 900)
  if SCALE <= 0 then SCALE = 1 end
  CELL = math.floor(40 * SCALE)
  MINI_PITCH = math.floor(20 * SCALE)
  print(string.format("VIEW build canvas=%.0fx%.0f scale=%.3f cell=%d", cw, ch, SCALE, CELL))

  view.ready = false
  view.cells, view.cellShown, view.cellHex = {}, {}, {}
  view.miniHold, view.miniNext = {}, {}
  view.miniOn = {}
  view.lastScore, view.lastLevel, view.lastLines = -1, -1, -1
  view.lastHold, view.lastNext = "\0", "\0\0\0"
  view.overT = 0

  -- 背景（先建，位于最底层）
  view.bg = mk(root, 0, 0, cw, ch, C_BG)

  local boardW = CELL * 10 + math.floor(6 * SCALE)
  local boardH = CELL * 20 + math.floor(6 * SCALE)
  view.boardBg = mk(root, 0, 0, boardW, boardH, C_BOARD_BG)

  -- 左侧面板：HOLD + 分数/等级/行数
  local px = -320 * SCALE
  view.holdBg = mk(root, px, 330 * SCALE, 200 * SCALE, 110 * SCALE, C_PANEL)
  view.scoreBg = mk(root, px, 120 * SCALE, 200 * SCALE, 150 * SCALE, C_PANEL)
  view.linesBg = mk(root, px, -80 * SCALE, 200 * SCALE, 150 * SCALE, C_PANEL)

  -- 右侧面板：NEXT ×3
  local nx = 320 * SCALE
  view.nextBg = {}
  for i = 1, 3 do
    view.nextBg[i] = mk(root, nx, (330 - (i - 1) * 130) * SCALE, 180 * SCALE, 120 * SCALE, C_PANEL)
  end

  -- 棋盘格
  for r = 0, 19 do
    for c = 0, 9 do
      local x, y = cellXY(r, c)
      local ctl = mk(root, x, y, CELL - 1, CELL - 1, C_BOARD_BG, false)
      view.cells[r * 10 + c + 1] = ctl
      view.cellShown[r * 10 + c + 1] = false
    end
  end

  -- HOLD 小格 4×4
  for i = 1, 16 do
    local r, c = math.floor((i - 1) / 4), (i - 1) % 4
    local ctl = mk(root, px + (c - 1.5) * MINI_PITCH, 340 * SCALE + (1.5 - r) * MINI_PITCH,
      MINI_PITCH - 2, MINI_PITCH - 2, C_PANEL, false)
    view.miniHold[i] = ctl
  end

  -- NEXT 小格 3 组 × 4×4
  for slot = 1, 3 do
    for i = 1, 16 do
      local r, c = math.floor((i - 1) / 4), (i - 1) % 4
      local cx = nx + (c - 1.5) * MINI_PITCH
      local cy = (330 - (slot - 1) * 130) * SCALE + (1.5 - r) * MINI_PITCH
      local ctl = mk(root, cx, cy, MINI_PITCH - 2, MINI_PITCH - 2, C_PANEL, false)
      view.miniNext[(slot - 1) * 16 + i] = ctl
    end
  end

  -- 数字：分数 6 位、等级 2 位、行数 3 位
  view.dScore = buildNumber(root, px, 130 * SCALE, 6, C_ACCENT, 30)
  view.dLevel = buildNumber(root, px, -60 * SCALE, 2, C_ACCENT2, 34)
  view.dLines = buildNumber(root, px, -105 * SCALE, 3, "3ddc84", 30)

  -- 三个小色条当标签（分数=青 / 等级=紫 / 行数=绿）
  mk(root, px - 78 * SCALE, 180 * SCALE, 8 * SCALE, 26 * SCALE, C_ACCENT)
  mk(root, px - 78 * SCALE, -20 * SCALE, 8 * SCALE, 26 * SCALE, C_ACCENT2)
  mk(root, px - 78 * SCALE, -170 * SCALE, 8 * SCALE, 26 * SCALE, "3ddc84")

  view.ready = true
  print(string.format("VIEW ready cells=%d holdMini=%d nextMini=%d",
    #view.cells, #view.miniHold, #view.miniNext))
end

-- ---------------------------------------------------------------- 小格渲染
local function hideAll(list)
  for i = 1, #list do
    local c = list[i]
    if c and view.miniOn[c] then
      pcall(function() c:SetVisible(false) end)
      view.miniOn[c] = false
    end
  end
end

local function renderMini(list, ptype, cx, cy, hex)
  hideAll(list)
  if not ptype then return end
  local st = SHAPES[ptype] and SHAPES[ptype][0]
  if not st then return end
  for _, p in ipairs(st.cells) do
    local r, c = p[1], p[2]
    local idx = r * 4 + c + 1
    local ctl = list[idx]
    if ctl then
      pcall(function()
        ctl:SetAnchoredPosition(cx + (c - 1.5) * MINI_PITCH, cy + (1.5 - r) * MINI_PITCH)
        ctl.imageColor = col(hex)
        ctl:SetVisible(true)
      end)
      view.miniOn[ctl] = true
    end
  end
end

local function miniList(list, slot)
  local out = {}
  for i = 1, 16 do out[i] = list[(slot - 1) * 16 + i] end
  return out
end

-- ---------------------------------------------------------------- refresh
local GHOST_HEX = "39415e"

view.refresh = function()
  if not view.ready then return end
  local want = {}
  for r = 0, 19 do
    local row = board[r + BUF + 1]
    if row then
      for c = 0, 9 do
        local cell = row[c + 1]
        if cell ~= 0 and cell ~= nil then
          want[r * 10 + c + 1] = COLOR_HEX[cell.t] or COLOR_HEX.G
        end
      end
    end
  end

  if cur and not over then
    if tune.ghost then
      local gy = ghostY()
      if gy and gy ~= cur.y then
        for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, gy)) do
          local c, rr = p[1], p[2]
          if rr >= BUF and rr < TOT and c >= 0 and c < 10 then
            local i = (rr - BUF) * 10 + c + 1
            if want[i] == nil then want[i] = GHOST_HEX end
          end
        end
      end
    end
    for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, cur.y)) do
      local c, rr = p[1], p[2]
      if rr >= BUF and rr < TOT and c >= 0 and c < 10 then
        want[(rr - BUF) * 10 + c + 1] = COLOR_HEX[cur.type]
      end
    end
  end

  for i = 1, 200 do
    local ctl = view.cells[i]
    if ctl then
      local hex = want[i]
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
        if view.cellHex[i] ~= hex then
          pcall(function() ctl.imageColor = col(hex) end)
          view.cellHex[i] = hex
        end
      end
    end
  end

  if view.lastHold ~= tostring(holdType) then
    view.lastHold = tostring(holdType)
    renderMini(view.miniHold, holdType, -320 * SCALE, 340 * SCALE, COLOR_HEX[holdType or "I"])
  end

  local n1, n2, n3 = queue[1], queue[2], queue[3]
  local key = tostring(n1) .. tostring(n2) .. tostring(n3)
  if view.lastNext ~= key then
    view.lastNext = key
    local nx = 320 * SCALE
    local t = { n1, n2, n3 }
    for slot = 1, 3 do
      renderMini(miniList(view.miniNext, slot), t[slot], nx, (330 - (slot - 1) * 130) * SCALE,
        COLOR_HEX[t[slot] or "I"])
    end
  end

  if view.lastScore ~= score then view.lastScore = score; setDigits(view.dScore, score) end
  if view.lastLevel ~= level then view.lastLevel = level; setDigits(view.dLevel, level) end
  if view.lastLines ~= lines then view.lastLines = lines; setDigits(view.dLines, lines) end
end

view.setOver = function(isOver)
  if not view.ready then return end
  view.over = isOver and true or false
  view.overT = 0
end

-- 结算闪烁：棋盘底板在红色/深色之间跳，用来替代无法渲染的文字提示
view.tick = function(dt)
  if not view.ready then return end
  if view.over then
    view.overT = view.overT + (dt or 0)
    local on = (math.floor(view.overT / 0.35) % 2) == 0
    if view.boardBg then
      pcall(function() view.boardBg.imageColor = col(on and "8a1f2e" or C_BOARD_BG) end)
    end
    if on then
      setDigits(view.dScore, score)
    else
      setDigits(view.dScore, 0)
    end
  end
end

-- ============================================================ 10. input（真机 Enum.KeyEventType）
local BINDS = {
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

local function doAction(act)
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

local function endAction(act)
  if act == "left" then releaseShift("L")
  elseif act == "right" then releaseShift("R")
  elseif act == "soft" then held.soft = false
  end
  return true
end

local function bindInput(root)
  local n = 0
  for _, b in ipairs(BINDS) do
    local downEv = Enum.KeyEventType[b.down]
    if downEv then
      local ok = pcall(function()
        root:AddKeyEventListener(downEv, function() return doAction(b.act) end)
      end)
      if ok then n = n + 1 end
    else
      print("WARN 无此按键枚举: " .. b.down)
    end
    if b.up then
      local upEv = Enum.KeyEventType[b.up]
      if upEv then
        pcall(function()
          root:AddKeyEventListener(upEv, function() return endAction(b.act) end)
        end)
      end
    end
  end
  print(string.format("INPUT bound %d/%d", n, #BINDS))
end

-- ============================================================ 11. lifecycle
function OnStart()
  print("BlockFall-real OnStart")
  local root = script and script.object or nil
  if root == nil then
    local roots = game.GetClientUIRoots()
    root = roots and roots[1] or nil
  end
  if root == nil then
    printerr("no client ui root")
    return
  end
  local cw, ch = game.GetUICanvasSize()
  pcall(function()
    root:SetPivot(0.5, 0.5)
    root:SetAnchorMin(0.5, 0.5)
    root:SetAnchorMax(0.5, 0.5)
    root:SetAnchoredPosition(0, 0)
    root:SetSizeDelta(cw, ch)
    root:SetActive(true)
    root:SetVisible(true)
  end)
  print(string.format("ROOT name=%s id=%s prefab=%s", tostring(root.name), tostring(root.id), tostring(root.prefabIndex)))

  local ok, err = pcall(function()
    board = makeBoard()
    ensureQueue()
    buildView(root)
    bindInput(root)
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
  if not ok then
    printerr("INIT 失败: " .. tostring(err))
  end
  print(string.format("READY over=%s cells=%d", tostring(over), #(view.cells or {})))
end

function OnUpdate(dt)
  local ok, err = pcall(update, dt)
  if not ok then print("UPDATE 错误: " .. tostring(err)) end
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
