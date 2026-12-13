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
  if secNow ~= lastLogSec then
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


-- ============================================================ 9. view
-- 只预定义 3 个模板（客户端控件模板列表里）：图片 / 文本框 / 按钮
-- 模板索引：{真机, 模拟器}。真机导入 GIA 后索引会重排，这里两个都试，谁先成功用谁。
-- 模板索引：候选列表，按顺序试，第一个能实例化的就用。
-- 真机每次重新导入 GIA 都可能重排索引，所以历史值都留着（真机 2026-12-12: img=1073741851 text=1073741852）。
local TPL = {
  img  = { 1073741851, 1073741908, 1073742106 },  -- imageWithoutFill
  text = { 1073741852, 1073741909, 1073742107 },  -- T_Text
  btn  = { 1073741853, 1073742108 },              -- T_Btn
}

local S = 1                    -- 设计分辨率缩放（1280×720 基准）
local CX, CY = 0, 0            -- 画布中心
local CELL = 30
local BOARD_CX, BOARD_CY = 0, 0
local TOUCH = false

local function argb(hex) return tonumber("FF" .. hex, 16) end
local function px(v) return v * S end
-- 注意：anchoredPosition 是「相对锚点(0.5 居中)的偏移」，不是画布绝对坐标
local function ax(dx) return dx * S end
local function ay(dy) return dy * S end

local function inst(slot, parent)
  local list = TPL[slot]
  if not list then return nil end
  for _, idx in ipairs(list) do
    local ok, c = pcall(game.InstantiateClientUIControl, idx, parent)
    if ok and c then return c end
  end
  local parts = {}
  for _, v in ipairs(list) do parts[#parts + 1] = tostring(v) end
  print("TEMPLATE NIL: " .. slot .. " 候选索引都失败（" .. table.concat(parts, " / ") .. "）")
  return nil
end

local function anchorCenter(c)
  c.anchorMinX = 0.5; c.anchorMaxX = 0.5
  c.anchorMinY = 0.5; c.anchorMaxY = 0.5
  c.pivotX = 0.5; c.pivotY = 0.5
  return c
end

--- 绝对定位（相对画布中心，设计像素）
local function place(c, dx, dy, w, h)
  anchorCenter(c)
  c.sizeDeltaX = math.max(1, math.floor(px(w)))
  c.sizeDeltaY = math.max(1, math.floor(px(h)))
  c.anchoredPositionX = math.floor(ax(dx))
  c.anchoredPositionY = math.floor(ay(dy))
  return c
end

--- 相对父级中心的定位（像素）
local function placeLocal(c, lx, ly, w, h)
  anchorCenter(c)
  c.sizeDeltaX = math.max(1, math.floor(w))
  c.sizeDeltaY = math.max(1, math.floor(h))
  c.anchoredPositionX = math.floor(lx)
  c.anchoredPositionY = math.floor(ly)
  return c
end

local function rect(parent, dx, dy, w, h, colorHex, alpha)
  local c = inst("img", parent)
  if not c then return nil end
  c:SetImage("StaticReference", 100001)   -- 100001 = rect 图元（纯色矩形）
  place(c, dx, dy, w, h)
  local a = alpha or 0xFF
  c.imageColor = a * 0x1000000 + tonumber(colorHex, 16)
  return c
end

local function label(parent, dx, dy, w, h, text, size, colorHex, align)
  local c = inst("text", parent)
  if not c then return nil end
  place(c, dx, dy, w, h)
  c.text = text or ""
  c.fontSize = math.max(10, math.floor((size or 16) * S))
  c.minimumFontSize = 10
  c.fontColor = argb(colorHex or C_INK)
  c.horizontalAlignment = align or "Left"
  c.verticalAlignment = "Middle"
  c.enableOutline = false
  return c
end

--- 触摸按钮：按下/松开分别驱动 DAS 与一次性动作
local function button(parent, dx, dy, w, h, text, onDown, onUp, onClick)
  local b = inst("btn", parent)
  if not b then return nil end
  place(b, dx, dy, w, h)
  b.interactable = true
  local caption = inst(TPL_TEXT, b)
  if caption then
    placeLocal(caption, 0, 0, px(w), px(h))
    caption.text = text or ""
    caption.fontSize = math.max(10, math.floor(16 * S))
    caption.fontColor = argb(C_INK)
    caption.horizontalAlignment = "Middle"
    caption.verticalAlignment = "Middle"
    caption.enableOutline = false
  end
  b:AddCursorEventListener("CursorDown", function() if onDown then onDown() end end)
  b:AddCursorEventListener("CursorUp", function() if onUp then onUp() end end)
  b:AddCursorEventListener("CursorClick", function() if onClick then onClick() end end)
  return b
end

local function buildView(root)
  local cw, ch = game.GetUICanvasSize()
  CX, CY = cw / 2, ch / 2
  S = math.min(cw / 1280, ch / 720)
  TOUCH = ch <= 760
  CELL = math.floor((TOUCH and 26 or 30) * S)
  if CELL < 8 then CELL = 8 end

  -- 根容器：服务端模板里是 1600×900 居中面板，这里拉成全屏
  root.anchorMinX = 0; root.anchorMaxX = 1
  root.anchorMinY = 0; root.anchorMaxY = 1
  root.sizeDeltaX = 0; root.sizeDeltaY = 0
  root.anchoredPositionX = 0; root.anchoredPositionY = 0

  view.cells = {}
  view.root = root

  local boardW, boardH = CELL * 10, CELL * 20
  BOARD_CX, BOARD_CY = 0, (TOUCH and 30 or 0)
  local halfW, halfH = boardW / 2 / S, boardH / 2 / S
  local boardCXd, boardCYd = BOARD_CX / S, BOARD_CY / S

  -- 背景层（先建 = 在下层；试玩渲染按创建顺序叠放，后建的在上面）
  view.bg = rect(root, 0, 0, cw / S, ch / S, C_BG)
  view.boardBg = rect(root, boardCXd, boardCYd, boardW / S + 6, boardH / S + 6, C_BOARD_BG)
  for r = 1, 19 do
    rect(root, boardCXd, boardCYd - halfH + r * (CELL / S), boardW / S, 1 / S, C_LINE)
  end
  for c = 1, 9 do
    rect(root, boardCXd - halfW + c * (CELL / S), boardCYd, 1 / S, boardH / S, C_LINE)
  end

  -- 单元格（先建 = 显示在上层）
  for r = 0, 19 do
    for c = 0, 9 do
      local x = boardCXd - halfW + (c + 0.5) * (CELL / S)
      local y = boardCYd + halfH - (r + 0.5) * (CELL / S)
      local cellC = rect(root, x, y, (CELL - 1) / S, (CELL - 1) / S, C_BOARD_BG)
      cellC:SetVisible(false)
      view.cells[r * 10 + c + 1] = cellC
    end
  end

  -- 左列：HOLD + 状态
  local holdX = boardCXd - halfW - 95
  local holdY = boardCYd + halfH - 45
  view.holdBg = rect(root, holdX, holdY, 140, 64, C_PANEL)
  view.holdLabel = label(root, holdX, holdY + 38, 140, 22, "HOLD", 12, C_DIM, "Middle")
  view.miniHold = {}
  for i = 1, 4 do
    local c = rect(root, holdX, holdY, 18, 18, C_PANEL)
    c:SetVisible(false)
    view.miniHold[i] = c
  end

  view.hudLines = {}
  local rows = { "得分", "消行", "等级", "速度", "用时" }
  for i, name in ipairs(rows) do
    view.hudLines[i] = label(root, holdX, holdY - 40 - (i - 1) * 26, 140, 26, name .. " 0", 13, C_INK, "Middle")
  end
  view.clearText = label(root, holdX, holdY - 175, 140, 26, "", 13, "ffd23f", "Middle")

  -- 右列：NEXT
  local nextX = boardCXd + halfW + 95
  local nextTop = boardCYd + halfH - 45
  view.nextBg = rect(root, nextX, nextTop - 145, 140, 380, C_PANEL)
  view.nextLabel = label(root, nextX, nextTop + 38, 140, 22, "NEXT", 12, C_DIM, "Middle")
  view.miniNext = {}
  for slot = 0, 4 do
    for i = 1, 4 do
      local c = rect(root, nextX, nextTop - 40 - slot * 72, 18, 18, C_PANEL)
      c:SetVisible(false)
      view.miniNext[slot * 4 + i] = c
    end
  end

  -- 结束遮罩
  view.overText = label(root, 0, 0, 420, 80, "", 26, C_INK, "Middle")
  view.overText:SetVisible(false)

  -- 触摸按钮（手机）
  view.buttons = {}
  if TOUCH then
    local by = -ch / 2 / S + 46
    local bw, bh = 82, 46
    local xs = { -300, -205, -110, 0, 105, 210, 300 }
    local defs = {
      { "←", function() pressShift("L") end, function() releaseShift("L") end },
      { "→", function() pressShift("R") end, function() releaseShift("R") end },
      { "↓", function() held.soft = true end, function() held.soft = false end },
      { "转", nil, nil, function() tryRotate(1) end },
      { "落", nil, nil, function() hardDrop(false) end },
      { "H", nil, nil, function() doHold() end },
      { "R", nil, nil, function() reset(true) end },
    }
    for i, d in ipairs(defs) do
      local b = button(root, xs[i], by, bw, bh, d[1], d[2], d[3], d[4])
      if not b then break end
      view.buttons[i] = b
    end
    if #view.buttons == 0 then print("WARN: 按钮模板不可用，跳过触摸按钮（键盘仍可用）") end
  end



  view.ready = true
end

-- 迷你预览：按 7-bag 的实际形状居中摆放（和 engine.js drawMini 的观感一致）
local function layoutMini(list, baseX, baseY, type)
  for i = 1, #list do list[i]:SetVisible(false) end
  if not type then return end
  local cells = SHAPES[type][0].cells
  local minR, maxR, minC, maxC = 99, -99, 99, -99
  for _, p in ipairs(cells) do
    if p[1] < minR then minR = p[1] end
    if p[1] > maxR then maxR = p[1] end
    if p[2] < minC then minC = p[2] end
    if p[2] > maxC then maxC = p[2] end
  end
  local step = (CELL / S) * 0.72
  for i, p in ipairs(cells) do
    local ctrl = list[i]
    if ctrl then
      local dx = (p[2] - (minC + maxC) / 2) * step
      local dy = ((minR + maxR) / 2 - p[1]) * step
      anchorCenter(ctrl)
      ctrl.sizeDeltaX = math.max(1, math.floor(step))
      ctrl.sizeDeltaY = math.max(1, math.floor(step))
      ctrl.anchoredPositionX = math.floor(ax(baseX + dx))
      ctrl.anchoredPositionY = math.floor(ay(baseY + dy))
      ctrl.imageColor = argb(COLOR_HEX[type])
      ctrl:SetVisible(true)
    end
  end
end

view.refresh = function()
  if not view.ready then return end
  local bufTop = BUF
  for r = 0, 19 do
    for c = 0, 9 do
      local cellData = board and board[bufTop + r + 1] and board[bufTop + r + 1][c + 1]
      local ctrl = view.cells[r * 10 + c + 1]
      if cellData and cellData ~= 0 then
        ctrl:SetVisible(true)
        ctrl.imageColor = argb(COLOR_HEX[cellData.t] or "ffffff")
      else
        ctrl:SetVisible(false)
      end
    end
  end
  if cur then
    local gy = ghostY()
    for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, gy)) do
      local c, r = p[1], p[2] - bufTop
      if r >= 0 and r < 20 and c >= 0 and c < 10 then
        local ctrl = view.cells[r * 10 + c + 1]
        if not ctrl.visible then
          ctrl:SetVisible(true)
          ctrl.imageColor = 0x332EE6F6
        end
      end
    end
    for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, cur.y)) do
      local c, r = p[1], p[2] - bufTop
      if r >= 0 and r < 20 and c >= 0 and c < 10 then
        local ctrl = view.cells[r * 10 + c + 1]
        ctrl:SetVisible(true)
        ctrl.imageColor = argb(COLOR_HEX[cur.type])
      end
    end
  end
  layoutMini(view.miniHold, -235, 250, holdType)
  for slot = 0, 4 do
    local t = queue[slot + 1]
    local sub = {}
    for i = 1, 4 do sub[i] = view.miniNext[slot * 4 + i] end
    layoutMini(sub, 235, 250 - slot * 72, t)
  end
  if view.hudLines then
    local secs = math.floor(playMs / 1000)
    local tstr = string.format("%d:%02d", math.floor(secs / 60), secs % 60)
    local texts = {
      string.format("得分 %d", score),
      string.format("消行 %d", lines),
      string.format("等级 %d", level),
      (function() local g = 16.6667 / speedMs(); if g >= 20 then return "速度 20G" elseif g >= 1 then return string.format("速度 %.2fG", g) else return string.format("速度 %.0fms/格", speedMs()) end end)(),
      string.format("用时 %s", tstr),
    }
    for i, t in ipairs(texts) do
      if view.hudLines[i] then view.hudLines[i].text = t end
    end
  end
  if view.clearText then view.clearText.text = lastClearText end
end

view.setOver = function(isOver)
  if not view.ready then return end
  if view.overText then
    view.overText:SetVisible(isOver)
    view.overText.text = isOver and ("GAME OVER  " .. score .. " 分 / " .. lines .. " 行") or ""
  end
end

-- ============================================================ 10. input
local KEY_DOWN = {
  CraftspersonKey38 = "left",
  MoveLeftKey = "left",
  CraftspersonKey39 = "right",
  MoveRightKey = "right",
  CraftspersonKey36 = "cw",
  CharacterSkill3Key = "cw",
  CraftspersonKey12 = "ccw",
  DropKey = "ccw",
  CraftspersonKey13 = "flip",
  CraftspersonKey37 = "soft",
  MoveBackwardKey = "soft",
  JumpKey = "hard",
  InteractKey = "hold",
  CraftspersonKey18 = "pause",
  CraftspersonKey22 = "restart",
  CraftspersonKey43 = "testRows",
}
local HOLD_ACTIONS = { left = true, right = true, soft = true }

local function doAction(act)
  if act == "left" then pressShift("L")
  elseif act == "right" then pressShift("R")
  elseif act == "cw" then tryRotate(1)
  elseif act == "ccw" then tryRotate(-1)
  elseif act == "flip" then tryRotate180()
  elseif act == "hard" then hardDrop(false)
  elseif act == "hold" then doHold()
  elseif act == "pause" then paused = not paused
  elseif act == "restart" then reset(true)
  elseif act == "testRows" and DEBUG_KEYS then
    -- 联机自测：铺满底部两行（留第 9 列），并把当前块换成 O 放到第 8/9 列 → 硬降即双消
    for c = 0, 8 do
      board[TOT - 1][c + 1] = { t = "J", id = 900 }
      board[TOT][c + 1] = { t = "J", id = 900 }
    end
    if cur then cur.type, cur.rot, cur.x, cur.y = "I", 1, 7, 36; curState = SHAPES["I"][1] end
    print("DEBUG rows seeded")
  end
  refreshView()
end
local function endAction(act)
  if act == "left" then releaseShift("L")
  elseif act == "right" then releaseShift("R")
  elseif act == "soft" then held.soft = false end
end

local function bindInput(root)
  for name, act in pairs(KEY_DOWN) do
    local aliases = { name, "Keyboard" .. name, "Controller" .. name }
    for _, ev in ipairs(aliases) do
      root:AddKeyEventListener(ev, function() doAction(act) end)
      if HOLD_ACTIONS[act] then
        root:AddKeyEventListener(ev .. "Up", function() endAction(act) end)
      end
    end
  end
end

-- ============================================================ 11. lifecycle
function OnStart()
  print("BlockFall OnStart")
  local roots = game.GetClientUIRoots()
  if not roots or #roots == 0 then printerr("no ui root"); return end
  -- 优先用「没有子控件的容器」当作画布（真机上官方容器通常为空），
  -- 避免挂到导入的示例容器上（它的子树在真机不渲染）。
  -- 选「子控件最少」的那个根（新加的客户端模板实例通常是空的），
  -- 避免选中导入的服务端容器（它有 11 个示例子控件、真机不渲染）。
  local root = roots[1]
  local best = math.huge
  for _, r in ipairs(roots) do
    local n = #r:GetChildren()
    if n < best then best = n; root = r end
  end
  root:SetActive(true)
  root:SetVisible(true)
  print(string.format("ROOTS=%d picked=%s(kind=%s, children=%d)", #roots, tostring(root.name), tostring(root.kind), #root:GetChildren()))
  print(string.format("ROOT name=%s kind=%s Id=%s children=%d", tostring(root.name), tostring(root.kind), tostring(root.Id), #root:GetChildren()))
  local sample = root:GetChildren()
  if sample then
    for i = 1, #sample do sample[i]:SetVisible(false) end
  end
  board = makeBoard()
  ensureQueue()
  buildView(root)
  bindInput(root)
  if script and script.RegisterServerSignalHandler then
    -- 千星回调签名：fn(signalName, params[])；params 是信号参数数组
    script:RegisterServerSignalHandler("BF_Hit", function(name, params)
      local rows = params and params[1]
      local token = params and params[2]
      if token ~= myToken then
        local n = math.max(0, math.floor(tonumber(rows) or 0))
        pendingGarbage = pendingGarbage + n
        print(string.format("HIT +%d pending=%d", n, pendingGarbage))
      end
    end)
  end
  reset(true)
  print(string.format("VIEW cells=%d hud=%s hold=%s next=%s btn=%s children=%d",
    #view.cells,
    tostring(view.hudLines and #view.hudLines),
    tostring(view.holdBg ~= nil),
    tostring(view.nextBg ~= nil),
    tostring(view.buttons and #view.buttons),
    #root:GetChildren()))
  local cw, ch = game.GetUICanvasSize()
  print(string.format("READY canvas=%dx%d scale=%.3f cell=%d touch=%s", cw, ch, S, CELL, tostring(TOUCH)))
end

function OnUpdate(dt)
  update(dt)
end

-- 千星要求脚本显式开启 OnUpdate（默认 updateEnabled=false）
if script and script.EnableUpdate then script:EnableUpdate(true) end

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
  state = function()
    return {
      score = score, lines = lines, level = level, combo = combo, b2b = b2b,
      pieces = pieces, over = over, running = running, paused = paused,
      hold = holdType, canHold = canHold,
      cur = cur and { type = cur.type, rot = cur.rot, x = cur.x, y = cur.y } or nil,
      queue = { unpack(queue) },
      board = board,
      clearing = clearing,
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
