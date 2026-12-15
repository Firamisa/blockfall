-- 描边皮肤回归（对齐 engine.js drawOutlinePiece）：
--   ① 整块纵向 3 段渐变：同一块里「上面的格子比下面的亮」（1.10 → 1.00 → 0.86）
--   ② 外轮廓：只在「隔壁不是同一块」的边上画 2px 内侧描边，颜色 = 块色 × 0.52
--   ③ 上沿内侧一条亮线（白 22%）
--   ④ 幽灵块 / 消行闪白 不参与描边
-- 运行：node <luanode> qxqy/blockfall/tests/skin_test.lua

local PREFAB_IMG = 1073741855

local controls, nextId = {}, 0
local function newControl(prefab)
  nextId = nextId + 1
  local c = { id = nextId, prefabIndex = prefab, active = true, visible = true,
    px = 0, py = 0, w = 0, h = 0, keyFns = {}, cursorFns = {} }
  function c:SetPivot() end
  function c:SetAnchorMin() end
  function c:SetAnchorMax() end
  function c:SetAnchoredPosition(x, y) self.px, self.py = x, y end
  function c:SetSizeDelta(w, h) self.w, self.h = w, h end
  function c:SetImage() end
  function c:SetActive(v) self.active = v end
  function c:SetVisible(v) self.visible = v end
  function c:SetAsFirstSibling() end
  function c:SetAsLastSibling() end
  function c:SetLocalRotation() end
  function c:GetLocalRotation() return 0, 0, 0 end
  function c:AddKeyEventListener(ev, fn) self.keyFns[ev] = fn end
  function c:RemoveKeyEventListener() end
  function c:RemoveAllKeyEventListeners() end
  function c:AddCursorEventListener(ev, fn) self.cursorFns[ev] = fn end
  function c:GetChild() return nil end
  function c:GetChildren() return {} end
  controls[#controls + 1] = c
  return c
end

local root = newControl(1073741846)
_G.printerr = function() end
_G.Color = function(r, g, b, a) return { r = r, g = g, b = b, a = a } end
local KE = {}
for i, n in ipairs({ "KeyboardMoveLeftKeyDown", "KeyboardMoveLeftKeyUp", "KeyboardMoveRightKeyDown",
  "KeyboardMoveRightKeyUp", "KeyboardMoveBackwardKeyDown", "KeyboardMoveBackwardKeyUp",
  "KeyboardMoveForwardKeyDown", "KeyboardMoveForwardKeyUp", "KeyboardJumpKeyDown",
  "KeyboardJumpKeyUp", "KeyboardInteractKeyDown", "KeyboardInteractKeyUp", "KeyboardDropKeyDown",
  "KeyboardDropKeyUp", "KeyboardSprintKeyDown", "KeyboardSprintKeyUp", "KeyboardCraftspersonKey16Down",
  "KeyboardCraftspersonKey18Down", "KeyboardCraftspersonKey19Down", "KeyboardCraftspersonKey20Down",
  "KeyboardCraftspersonKey21Down", "KeyboardCraftspersonKey22Down", "KeyboardCraftspersonKey36Down",
  "KeyboardCraftspersonKey37Down", "KeyboardCraftspersonKey38Down", "KeyboardCraftspersonKey39Down",
  "KeyboardCharacterSkill1KeyDown", "KeyboardCharacterSkill2KeyDown", "KeyboardCharacterSkill3KeyDown" }) do
  KE[n] = i
end
local KB = {}
do
  local names = { "MoveForwardKey", "MoveBackwardKey", "MoveLeftKey", "MoveRightKey",
    "SwitchToWalkOrRunKey", "SprintKey", "JumpKey", "DropKey", "OpenShortcutWheelKey",
    "InteractKey", "NormalAttackKey", "CharacterSkill1Key", "CharacterSkill2Key",
    "CharacterSkill3Key", "CharacterSkill4Key", "None" }
  for i = 1, 43 do names[#names + 1] = "CraftspersonKey" .. i end
  for _, n in ipairs(names) do KB[n] = #KB + 1 end
end
_G.Enum = {
  KeyEventType = KE, ImageSource = { StaticReference = 1 }, ImageType = { Basic = 1, Stretch = 2 },
  TextHorizontalAlignment = { Left = 1, Middle = 2, Right = 3 },
  TextVerticalAlignment = { Top = 1, Middle = 2, Bottom = 3 },
  KeyboardKeyCode = KB, ControllerKeyCode = { None = 1 },
  CursorEventType = { CursorClick = 1, CursorDown = 2, CursorUp = 3 },
  CustomVariableEntityType = { PlayerSelf = 1 },
  Device = { KeyboardAndMouse = 1, Mobile = 2, Controller = 3, MobileController = 4 },
}
_G.CANVAS_W, _G.CANVAS_H = 1920, 1080
_G.game = {
  InstantiateClientUIControl = function(p) return newControl(p) end,
  GetUICanvasSize = function() return _G.CANVAS_W, _G.CANVAS_H end,
  GetClientUIRoots = function() return { root } end,
  GetDevice = function() return nil end,
  GetGlobalCustomVariableValue = function() return nil end,
  ServerSignal = function()
    local s = {}
    s.AddInt = function() return s end
    s.AddString = function() return s end
    s.SendSignal = function() end
    return s
  end,
}
_G.script = { object = root, EnableUpdate = function() end, RegisterServerSignalHandler = function() end }

do
  local ok, err = pcall(dofile, "qxqy/blockfall/blockfall-real.lua")
  if not ok then print("LOAD FAIL: " .. tostring(err)); os.exit(1) end
  local ok2, err2 = pcall(OnStart)
  if not ok2 then print("OnStart FAIL: " .. tostring(err2)); os.exit(1) end
end

local BF = _G.BF
local fails, checks = 0, 0
local function check(name, cond, extra)
  checks = checks + 1
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end

local function hex2rgb(h)
  return tonumber(h:sub(1, 2), 16), tonumber(h:sub(3, 4), 16), tonumber(h:sub(5, 6), 16)
end
local function shade(hex, f)
  local r, g, b = hex2rgb(hex)
  local function c(v)
    local x = math.floor(v * f + 0.5)
    if x < 0 then x = 0 elseif x > 255 then x = 255 end
    return x
  end
  return c(r), c(g), c(b)
end

-- 只统计棋盘区域内的细控件（宽或高 ≤ 3，且不是网格线颜色）
local function rects()
  local out = {}
  for _, c in ipairs(controls) do
    if c.active and c.visible and type(c.imageColor) == "table" then
      out[#out + 1] = {
        x = c.px + _G.CANVAS_W / 2 - c.w / 2,
        y = _G.CANVAS_H / 2 - c.py - c.h / 2,
        w = c.w, h = c.h,
        r = c.imageColor.r, g = c.imageColor.g, b = c.imageColor.b, a = c.imageColor.a or 255,
        c = c,
      }
    end
  end
  return out
end
local function isCell(r)
  return math.abs(r.w - 48) < 0.6 and math.abs(r.h - 48) < 0.6
end
-- 只看棋盘区域（HOLD / NEXT 预览也在画布上，位置在棋盘左右外侧）
local function inBoard(r)
  return r.x >= 719 and r.x + r.w <= 1201 and r.y >= 75 and r.y + r.h <= 1062
end
local function isGrid(r)
  return (r.r == 120 and r.g == 140 and r.b == 200) or (r.r == 46 and r.g == 230 and r.b == 246)
end

-- 盘面：一个 2×2 的 O 块（一格宽 48，行 18/19、列 4/5）+ 一块悬空的当前块不放
local function setupO()
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  BF.setQueue({ "I", "I", "I" })
  BF.setCurRaw("I", 0, 0, 22)          -- 当前块放到左上、不参与这块 O 的分组
  for r = 18, 19 do
    for cc = 4, 5 do BF.setCell(r, cc, "O") end
  end
  BF.tune.ghost = false
  BF.refresh()
end

do
  setupO()
  local rs = rects()
  local cellsN, byRows = 0, {}
  for _, r in ipairs(rs) do
    if isCell(r) and inBoard(r) then
      cellsN = cellsN + 1
      byRows[math.floor(r.y)] = r
    end
  end
  check("描边：盘面上 4 个格子都画出来了", cellsN >= 4, cellsN)

  -- ① 纵向渐变：同一块上面一行比下面一行亮
  local rowTop, rowBot
  for y, r in pairs(byRows) do
    if r.r > 200 and r.b < 120 then           -- O 块是黄色系
      if rowTop == nil or y < rowTop.y then rowTop = r end
      if rowBot == nil or y > rowBot.y then rowBot = r end
    end
  end
  check("描边：找到了 O 块的两行格子", rowTop ~= nil and rowBot ~= nil and rowTop.y ~= rowBot.y)
  if rowTop and rowBot then
  -- 用户 2026-12-14 反馈「块内不要渐变」→ 现在整块纯色（K.OL_GRADIENT = false）
  check("描边：块内是纯色，不做纵向渐变（两行同色）", rowTop.r == rowBot.r,
      string.format("top=%d bot=%d", rowTop.r, rowBot.r))
  end

  -- ② 外轮廓：颜色 = O 色 × 0.52、2px 厚；一个 2×2 块 = 4 段（上/下/左/右）
  local er, eg, eb = shade("ffd93d", 0.52)
  local border = {}
  for _, r in ipairs(rs) do
    if inBoard(r) and r.r == er and r.g == eg and r.b == eb and (r.w <= 3 or r.h <= 3) then
      border[#border + 1] = r
    end
  end
  check("描边：外轮廓段数是 4（2×2 块 = 上/下/左/右各一段）", #border == 4, #border)
  local thickOk = true
  for _, r in ipairs(border) do
    if (r.h <= 3 and math.abs(r.h - 2) > 0.6) or (r.w <= 3 and math.abs(r.w - 2) > 0.6) then thickOk = false end
  end
  check("描边：线宽 2px", thickOk)
  -- 四条边必须紧贴格子边界、厚 2px（用户报过「顶 1px / 底 3px」）
  if #border == 4 then
    local top, bot, left, right
    for _, r in ipairs(border) do
      if r.w > 3 then
        if top == nil or r.y < top.y then top = r end
        if bot == nil or r.y > bot.y then bot = r end
      else
        if left == nil or r.x < left.x then left = r end
        if right == nil or r.x > right.x then right = r end
      end
    end
    -- 格子自己的像素边界（用格子控件算，不能用描边控件算，否则是自证）
    local cellRight, cellBot = -1e9, -1e9
    for _, r in ipairs(rs) do
      if isCell(r) and inBoard(r) then
        if r.x + r.w > cellRight then cellRight = r.x + r.w end
        if r.y + r.h > cellBot then cellBot = r.y + r.h end
      end
    end
    check("描边：上下左右四边都正好 2px",
      top.h == 2 and bot.h == 2 and left.w == 2 and right.w == 2,
      string.format("top=%.0f bot=%.0f left=%.0f right=%.0f", top.h, bot.h, left.w, right.w))
    -- 下沿/右沿跨过边界 1px：把边界上的 1px 网格线一起盖住（否则看着是 3px）
    check("描边：下沿/右沿跨过格子边界 1px（盖住网格线）",
      math.abs((bot.y + bot.h) - (cellBot + 1)) < 0.6
        and math.abs((right.x + right.w) - (cellRight + 1)) < 0.6,
      string.format("cellBot=%.0f botBottom=%.0f cellRight=%.0f rightRight=%.0f",
        cellBot, bot.y + bot.h, cellRight, right.x + right.w))
  end

  -- ③ 上沿亮线：K.OL_TOPHL = false 时应该一条都没有
  local hi = {}
  for _, r in ipairs(rs) do
    if inBoard(r) and r.r == 255 and r.g == 255 and r.b == 255 and r.a == 56
      and math.abs(r.h - 2) < 0.6 then
      hi[#hi + 1] = r
    end
  end
  local hiDbg = {}
  for i = 1, math.min(#hi, 4) do
    hiDbg[#hiDbg + 1] = string.format("(%.0f,%.0f %.0fx%.0f)", hi[i].x, hi[i].y, hi[i].w, hi[i].h)
  end
  check("描边：上沿亮线已关闭（只留外圈描边）", #hi == 0, table.concat(hiDbg, " "))

  -- ④ 幽灵块不描边：打开 ghost 后，幽灵格不该产生新的描边段
  do
    local before = #border
    BF.tune.ghost = true
    BF.setCurRaw("I", 0, 0, 22)
    BF.refresh()
    local n2 = 0
    for _, r in ipairs(rects()) do
      if inBoard(r) and r.r == er and r.g == eg and r.b == eb and (r.w <= 3 or r.h <= 3) then
        n2 = n2 + 1
      end
    end
    check("描边：幽灵块不参与描边（段数不变）", n2 == before, string.format("%d → %d", before, n2))
  end
end

-- ④b 幽灵块（engine.js ghostBlock）：8% 填充 + 1px（设备像素）50% 内描边
do
  BF.setMode("marathon")
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  BF.setQueue({ "T", "T", "T", "T", "T" })
  BF.setCurRaw("I", 0, 0, 22)
  BF.tune.ghost = true
  BF.refresh()
  local fills, fillRects, edges = 0, {}, {}
  for _, r in ipairs(rects()) do
    if inBoard(r) and r.r == 46 and r.g == 230 and r.b == 246 then
      if isCell(r) and r.a == 20 then
        fills = fills + 1
        fillRects[#fillRects + 1] = r
      elseif (r.w <= 2 or r.h <= 2) and r.a == 128 then
        edges[#edges + 1] = r
      end
    end
  end
  check("幽灵块：4 格 8% 填充（alpha 20）", fills == 4, fills)
  check("幽灵块：每格 4 条描边，共 16 条", #edges == 16, #edges)
  local thinOk, longOk = true, true
  for _, r in ipairs(edges) do
    if math.abs(math.min(r.w, r.h) - 1) > 0.01 then thinOk = false end
    if math.abs(math.max(r.w, r.h) - 47) > 0.01 then longOk = false end
  end
  check("幽灵块：描边线宽 1px", thinOk)
  check("幽灵块：描边长度与 strokeRect 内框同几何（47px）", longOk)
  local perCellOk = #fillRects == 4
  for _, cell in ipairs(fillRects) do
    local n = 0
    for _, e in ipairs(edges) do
      if e.x >= cell.x - 0.01 and e.x + e.w <= cell.x + cell.w + 0.01
        and e.y >= cell.y - 0.01 and e.y + e.h <= cell.y + cell.h + 0.01 then
        n = n + 1
      end
    end
    if n ~= 4 then perCellOk = false end
  end
  check("幽灵块：每格四边都在格子内侧 1px", perCellOk)
  -- z 序：描边控件必须在格子之后创建
  local maxCell, minEdge = 0, 1e9
  for idx, c in ipairs(controls) do
    if c.active and c.visible and type(c.imageColor) == "table" then
      local a = c.imageColor.a or 255
      if math.abs(c.w - 48) < 0.6 and math.abs(c.h - 48) < 0.6 and a == 20 then
        if idx > maxCell then maxCell = idx end
      end
      if (c.w <= 2 or c.h <= 2) and c.imageColor.r == 46 and c.imageColor.g == 230
        and c.imageColor.b == 246 and a == 128 then
        if idx < minEdge then minEdge = idx end
      end
    end
  end
  check("幽灵块：描边在格子之后创建（z 序在上）", minEdge > maxCell and maxCell > 0,
    string.format("cell#%d edge#%d", maxCell, minEdge))
  -- 关掉幽灵后填充和描边都必须消失（不留残影）
  BF.tune.ghost = false
  BF.refresh()
  local left = 0
  for _, r in ipairs(rects()) do
    if inBoard(r) and r.r == 46 and r.g == 230 and r.b == 246 then
      -- 顶部生成区渐变带也是 2ee6f6（alpha 20，但宽 480），这里只数幽灵格/细描边
      if (isCell(r) and r.a == 20) or ((r.w <= 2 or r.h <= 2) and r.a == 128) then
        left = left + 1
      end
    end
  end
  check("幽灵块：关掉幽灵后填充和描边都不留残影", left == 0, left)
end

-- ⑤ 空盘面（只剩当前块）：只有当前块自己的 4 段描边 + 1 段亮线
do
  BF.loadBoard(nil)
  BF.setCurRaw("I", 0, 0, 22)
  BF.tune.ghost = false
  BF.refresh()
  local n, hi = 0, 0
  for _, r in ipairs(rects()) do
    if inBoard(r) and (r.w <= 3 or r.h <= 3) and not isGrid(r) then
      if r.r == 255 and r.g == 255 and r.b == 255 and r.a == 56 then
        hi = hi + 1
      else
        n = n + 1
      end
    end
  end
  check("描边：空盘面只剩当前块自己的 4 段描边（亮线已关闭）", n == 4 and hi == 0,
    string.format("border=%d hi=%d", n, hi))
end

-- ⑤b NEXT / HOLD 预览也有描边（原版 drawPieceInBox → drawPieceGroup，同一套皮肤）
do
  BF.setMode("marathon")
  BF.loadBoard(nil)
  BF.setQueue({ "T", "L", "S", "Z", "I", "J", "O", "T" })
  BF.setHoldRaw("O")
  BF.setCanHold(true)
  BF.setCurRaw("I", 0, 3, 22)
  BF.tune.ghost = false
  BF.refresh()
  local function countIn(fn)
    local n = 0
    for _, r in ipairs(rects()) do
      if fn(r) and (r.w <= 3 or r.h <= 3) and not isGrid(r) then
        if not (r.r == 255 and r.g == 255 and r.b == 255) then n = n + 1 end
      end
    end
    return n
  end
  local nNext = countIn(function(r) return r.x > 1200 end)
  local nHold = countIn(function(r) return r.x < 700 end)
  check("描边：NEXT 预览有描边（每格一边，≥ 8 段）", nNext >= 8, nNext)
  check("描边：HOLD 预览有描边（≥ 4 段）", nHold >= 4, nHold)

  -- z 序：描边控件必须比预览格子**后创建**（后创建的盖在上面），否则会被卡片/格子盖住
  local PALETTE = { "2ee6f6", "4b7bff", "ffab3d", "ffd93d", "3ddc84", "c05cff", "ff5c7a", "7c8698" }
  local function isBorderCol(c)
    for _, h in ipairs(PALETTE) do
      local r, g, b = shade(h, 0.52)
      if c.r == r and c.g == g and c.b == b then return true end
    end
    return false
  end
  local function zCheck(fn)
    local maxCell, minEdge = 0, 1e9
    for idx, c in ipairs(controls) do
      if c.active and c.visible and type(c.imageColor) == "table" then
        local x = c.px + _G.CANVAS_W / 2 - c.w / 2
        local y = _G.CANVAS_H / 2 - c.py - c.h / 2
        if fn(x, y) then
          if isCell({ w = c.w, h = c.h }) and maxCell < idx then maxCell = idx end
          if (c.w <= 3 or c.h <= 3) and minEdge > idx
            and isBorderCol({ r = c.imageColor.r, g = c.imageColor.g, b = c.imageColor.b }) then
            minEdge = idx
          end
        end
      end
    end
    return maxCell, minEdge
  end
  local nc, ne = zCheck(function(x) return x > 1200 end)
  local hc, he = zCheck(function(x) return x < 700 end)
  check("描边：NEXT 描边在预览格子之后创建（z 序在上）", ne > nc and nc > 0,
    string.format("cell#%d edge#%d", nc, ne))
  check("描边：HOLD 描边在预览格子之后创建（z 序在上）", he > hc and hc > 0,
    string.format("cell#%d edge#%d", hc, he))

  -- 重开（hold 清空）后，HOLD 的描边必须跟着清掉（用户 2026-12-14：重开时 Hold 描边没清空）
  BF.setHoldRaw(nil)
  BF.refresh()
  local nHold2, leftDbg = 0, ""
  for _, r in ipairs(rects()) do
    if r.x >= 440 and r.x < 700 and r.y > 60 and r.y < 300   -- 只在 HOLD 卡片范围内找
      and (r.w <= 3 or r.h <= 3) and not isGrid(r) then
      if not (r.r == 255 and r.g == 255 and r.b == 255) then
        nHold2 = nHold2 + 1
        leftDbg = string.format("(%.0f,%.0f %.0fx%.0f %d,%d,%d)", r.x, r.y, r.w, r.h, r.r, r.g, r.b)
      end
    end
  end
  check("描边：重开清空 hold 后 HOLD 描边也清空", nHold2 == 0, leftDbg)
end

-- ⑤c 垃圾行：原版每格独立 id → 每格各自一圈描边（不是整片一个大框）
do
  BF.setMode("backfire")
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  BF.setBackfire(2)                 -- 下次出块抬 2 行垃圾
  BF.setPendingRaw(0)
  BF.setAtkRaw({})
  BF.setCurRaw("I", 0, 3, 21)
  BF.update(0.12)
  BF.hardDrop()                     -- 锁定 → 出块时抬垃圾
  BF.update(0.12)
  BF.update(0.12)
  local gr, gg, gb = shade("7c8698", 0.52)
  local nG, cellsG = 0, 0
  for _, r in ipairs(rects()) do
    if inBoard(r) and r.r == gr and r.g == gg and r.b == gb and (r.w <= 3 or r.h <= 3) then
      nG = nG + 1
    end
  end
  for _, r in ipairs(rects()) do
    if isCell(r) and inBoard(r) and math.abs(r.r - 124) < 3 and math.abs(r.g - 134) < 3 then cellsG = cellsG + 1 end
  end
  -- 用户 2026-12-14：「垃圾行描边太多就每波只画左右两大块」→ 一波 2 个外框 ≈ 8 段，
  -- 而逐格会是 cellsG*4（2 行 9 格 = 72 段）
  check("描边：垃圾行按「每波左右两大块」画（远少于逐格）",
    nG >= 4 and nG <= cellsG * 2 and cellsG >= 12,
    string.format("seg=%d cells=%d", nG, cellsG))
end

-- ⑤d 设置项：方块描边开/关
do
  BF.setMode("marathon")
  BF.loadBoard(nil)
  BF.setCurRaw("I", 0, 3, 22)
  BF.tune.garbageOutline = "wave"
  BF.tune.outline = true
  BF.refresh()
  local function countBorders()
    local n = 0
    local PAL = { "2ee6f6", "4b7bff", "ffab3d", "ffd93d", "3ddc84", "c05cff", "ff5c7a", "7c8698" }
    for _, r in ipairs(rects()) do
      if inBoard(r) and (r.w <= 3 or r.h <= 3) then
        for _, h in ipairs(PAL) do
          local pr, pg, pb = shade(h, 0.52)
          if r.r == pr and r.g == pg and r.b == pb then n = n + 1; break end
        end
      end
    end
    return n
  end
  local on = countBorders()
  BF.tune.outline = false
  BF.refresh()
  local off = countBorders()
  BF.tune.outline = true
  BF.refresh()
  check("描边开关：打开时有描边、关闭后没有", on > 0 and off == 0,
    string.format("on=%d off=%d", on, off))
end

-- ⑤e 垃圾行描边设置：无 / 每波 / 每格
do
  local function garbageSegs(mode)
    BF.setMode("backfire")
    BF.nav("playing")
    BF.reset(true)
    BF.loadBoard(nil)
    BF.tune.garbageOutline = mode          -- 必须在抬垃圾之前设，id 是按当时的设置分配的
    BF.setBackfire(2)
    BF.setPendingRaw(0)
    BF.setAtkRaw({})
    BF.setCurRaw("I", 0, 3, 21)
    BF.update(0.12)
    BF.hardDrop()
    BF.update(0.12)
    BF.update(0.12)
    BF.refresh()
    local gr, gg, gb = shade("7c8698", 0.52)
    local n, cells = 0, 0
    for _, r in ipairs(rects()) do
      if inBoard(r) and r.r == gr and r.g == gg and r.b == gb and (r.w <= 3 or r.h <= 3) then
        n = n + 1
      end
      if isCell(r) and inBoard(r) and math.abs(r.r - 124) < 3 and math.abs(r.g - 134) < 3 then
        cells = cells + 1
      end
    end
    return n, cells
  end
  local nNone, cellsN = garbageSegs("none")
  local nWave = garbageSegs("wave")
  local nRow = garbageSegs("row")
  check("垃圾描边设置：无 → 0 段", nNone == 0, nNone)
  check("垃圾描边设置：每波 → 少量段（≤ 格数）", nWave > 0 and nWave <= cellsN, nWave)
  check("垃圾描边设置：每行 → 比每波多（2 行 → 2 倍）", nRow > nWave, string.format("wave=%d row=%d", nWave, nRow))
  BF.tune.garbageOutline = "wave"
  BF.refresh()
end

-- ⑤e2 不在运行时新建控件（每格模式堆得高会卡、而且新建的控件会跑到菜单/遮罩上面）
do
  local before = #controls
  BF.tune.garbageOutline = "row"
  for _ = 1, 6 do
    BF.setMode("backfire")
    BF.nav("playing")
    BF.reset(true)
    BF.loadBoard(nil)
    BF.setBackfire(3)
    BF.setPendingRaw(0)
    BF.setAtkRaw({})
    BF.setCurRaw("I", 0, 3, 21)
    BF.update(0.12)
    BF.hardDrop()
    BF.update(0.12)
    BF.update(0.12)
    BF.refresh()
  end
  check("描边：运行时不新建控件（池子预分配，不卡也不越到菜单上面）", #controls == before,
    string.format("%d → %d", before, #controls))
  BF.tune.garbageOutline = "wave"
  BF.refresh()
end

-- ⑤f 20 行以外的方块（超屏视野）也有描边
do
  BF.setMode("marathon")
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  BF.setCurRaw("I", 0, 3, 19)        -- 横 I 放在矩阵第 19 行 = 可见区上方（rr = -1）
  BF.tune.outline = true
  BF.refresh()
  local above = 0
  for _, r in ipairs(rects()) do
    if (r.w <= 3 or r.h <= 3) and r.y < 76 and not (r.r == 255 and r.g == 255) then
      above = above + 1
    end
  end
  check("描边：20 行以外（超屏）的方块也有描边", above > 0, above)
  BF.setCurRaw("I", 0, 3, 22)
  BF.refresh()
end

-- ⑤g 放置到 20 行以外的固定块也有描边（-2 / -1 行，超屏视野的溢出控件）
do
  BF.setMode("marathon")
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  BF.setCurRaw("I", 0, 3, 22)
  BF.tune.ghost = false
  -- setCell 的 id 固定 999（同 id 同组 → 一个颜色），所以两格用同一种块
  BF.setCell(-1, 3, "J")
  BF.setCell(-2, 4, "J")
  BF.refresh()
  local jr, jg, jb = shade("4b7bff", 0.52)
  local nj = 0
  for _, r in ipairs(rects()) do
    if r.y < 76 and (r.w <= 3 or r.h <= 3) then
      if r.r == jr and r.g == jg and r.b == jb then nj = nj + 1 end
    end
  end
  -- 两个格子各自一圈：上/左/右各 1 段 + 下沿（在 76 以下不计）→ 至少 6 段 y<76
  check("描边：放置到 20 行以外的固定块也有描边（-1 / -2 行）", nj >= 6, nj)
  BF.loadBoard(nil)
  BF.refresh()
end

-- ⑥ 三段渐变端点：整块只有 1 行时统一用中间档（不偏亮也不偏暗）
do
  BF.loadBoard(nil)
  BF.setQueue({ "I", "I" })
  BF.setCurRaw("I", 0, 3, 22)
  BF.tune.ghost = false
  BF.refresh()
  local cnt, same, rgbr = 0, true, nil
  for _, r in ipairs(rects()) do
    if isCell(r) and inBoard(r) then
      cnt = cnt + 1
      local key = r.r .. "," .. r.g .. "," .. r.b
      if rgbr == nil then rgbr = key elseif key ~= rgbr then same = false end
    end
  end
  check("描边：1 行高的块 4 格同色", cnt >= 4 and same, string.format("cells=%d same=%s", cnt, tostring(same)))
end

print(string.format("\n%d 项失败 / %d 项断言", fails, checks))
if fails > 0 then os.exit(1) end
