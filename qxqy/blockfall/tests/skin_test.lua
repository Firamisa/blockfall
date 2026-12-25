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

-- ------------------------------------------------------------ 新双层描边测试工具
local PALETTE = { "2ee6f6", "4b7bff", "ffab3d", "ffd93d", "3ddc84", "c05cff", "ff5c7a", "7c8698" }
local function near(a, b, tol) return math.abs(a - b) <= (tol or 0.01) end
local function hitRGB(h, r, g, b, a)
  return h ~= nil and h.r == r and h.g == g and h.b == b and (a == nil or h.a == a)
end
local function hitHex(h, hex, a)
  local r, g, b = hex2rgb(hex)
  return hitRGB(h, r, g, b, a)
end
local function topAt(px, py)
  local hit = nil
  for idx, c in ipairs(controls) do
    if c.active and c.visible and type(c.imageColor) == "table" then
      local x = c.px + _G.CANVAS_W / 2 - c.w / 2
      local y = _G.CANVAS_H / 2 - c.py - c.h / 2
      if px >= x and px < x + c.w and py >= y and py < y + c.h then
        local col = c.imageColor
        hit = { idx = idx, c = c, x = x, y = y, w = c.w, h = c.h,
          r = col.r, g = col.g, b = col.b, a = col.a or 255 }
      end
    end
  end
  return hit
end
local function boardBases(hex, filter)
  local out = {}
  local r0, g0, b0 = shade(hex, 0.52)
  for _, r in ipairs(rects()) do
    if r.r == r0 and r.g == g0 and r.b == b0 and r.a == 255
      and near(r.w, 49) and near(r.h, 49) and (filter == nil or filter(r)) then
      out[#out + 1] = r
    end
  end
  return out
end
local function miniBases(hex, filter)
  local out = {}
  local r0, g0, b0 = shade(hex, 0.52)
  for _, r in ipairs(rects()) do
    if r.r == r0 and r.g == g0 and r.b == b0 and r.a == 255
      and near(r.w, 48) and near(r.h, 48) and (filter == nil or filter(r)) then
      out[#out + 1] = r
    end
  end
  return out
end
local function allBases(filter)
  local out = {}
  for _, hex in ipairs(PALETTE) do
    for _, r in ipairs(boardBases(hex, filter)) do out[#out + 1] = r end
  end
  return out
end
local function allMiniBases(filter)
  local out = {}
  for _, hex in ipairs(PALETTE) do
    for _, r in ipairs(miniBases(hex, filter)) do out[#out + 1] = r end
  end
  return out
end
local function fills(hex, alpha, filter)
  local out = {}
  local r0, g0, b0 = hex2rgb(hex)
  for _, r in ipairs(rects()) do
    if r.r == r0 and r.g == g0 and r.b == b0 and r.a == alpha
      and r.w >= 35 and r.h >= 35 and r.w <= 48.5 and r.h <= 48.5
      and (filter == nil or filter(r)) then
      out[#out + 1] = r
    end
  end
  return out
end
local function minXY(list)
  local x, y = 1e9, 1e9
  for _, r in ipairs(list) do
    if r.x < x then x = r.x end
    if r.y < y then y = r.y end
  end
  return x, y
end
local function maxIndex(list)
  local n = 0
  for _, r in ipairs(list) do if r.c.id > n then n = r.c.id end end
  return n
end
local function minIndex(list)
  local n = 1e9
  for _, r in ipairs(list) do if r.c.id < n then n = r.c.id end end
  return n
end
local function trimmedFills(filter)
  local n = 0
  for _, hex in ipairs(PALETTE) do
    for _, r in ipairs(fills(hex, 255, filter)) do
      if r.w < 47.9 or r.h < 47.9 then n = n + 1 end
    end
  end
  return n
end

-- 先核对预分配预算：桌面 1920 的 mock 完整构建后 4161 个控件（旧描边方案 4847；
-- 双层描边 4153，2026-12-23 设置页新增「实机像素分辨率」一行 +8）。
do
check("控件预算：桌面布局 4161 个控件（旧描边方案同口径 4847；双层描边 + 新设置行）", #controls == 4161, #controls)
  local oldBlackThin = 0
  for _, c in ipairs(controls) do
    if type(c.imageColor) == "table" then
      local col = c.imageColor
      if col.r == 0 and col.g == 0 and col.b == 0 and (c.w <= 4 or c.h <= 4) then
        oldBlackThin = oldBlackThin + 1
      end
    end
  end
  check("旧方案 520 段棋盘池 / 84 段预览池 / 110+24 亮线池已移除", oldBlackThin == 0, oldBlackThin)
  check("垃圾行描边：默认档为「每格」(cell)", BF.tune.garbageOutline == "cell",
    tostring(BF.tune.garbageOutline))
  BF.nav("settings")
  local grayRow = BF.settingsRow("garbageOutline")
  local grayTx = grayRow ~= nil and BF.settingText(grayRow) or nil
  check("设置页：垃圾行描边默认显示「每格」", grayTx == "每格", tostring(grayTx))
  BF.nav("menu")
end

-- ⑪ 一组 O 块：底层 4 个 49×49 描边方块，上层 4 个纯色格，外露边 2px
do
  setupO()
  local basesO = boardBases("ffd93d", inBoard)
  local fillsO = fills("ffd93d", 255, inBoard)
  check("O 块：底层 4 个描边正方形", #basesO == 4, #basesO)
  check("O 块：上层 4 个纯色格（几何缩放但颜色不变）", #fillsO == 4, #fillsO)
  local x0, y0 = minXY(basesO)
  local br, bg, bb = shade("ffd93d", 0.52)
  local function edge(px, py) return hitRGB(topAt(px, py), br, bg, bb, 255) end
  local function col(px, py) return hitHex(topAt(px, py), "ffd93d", 255) end
  check("外露左/上沿各 2px 描边，第三像素回到纯色",
    edge(x0 + 0.5, y0 + 20) and edge(x0 + 1.5, y0 + 20) and col(x0 + 2.5, y0 + 20)
    and edge(x0 + 20, y0 + 0.5) and edge(x0 + 20, y0 + 1.5) and col(x0 + 20, y0 + 2.5))
  check("外露右/下沿各 2px 描边（含跨边界的 1px），回退后回到纯色",
    edge(x0 + 95.5, y0 + 20) and edge(x0 + 96.5, y0 + 20) and col(x0 + 94.5, y0 + 20)
    and edge(x0 + 20, y0 + 95.5) and edge(x0 + 20, y0 + 96.5) and col(x0 + 20, y0 + 94.5))
  check("同组内部没有四宫格线（横/纵格缝仍是纯色）",
    col(x0 + 48.5, y0 + 20) and col(x0 + 20, y0 + 48.5))
  check("底层索引全部早于上层纯色格（后创建在上，纯色盖住描边内部）",
    maxIndex(basesO) < minIndex(fillsO), string.format("base#%d fill#%d", minIndex(fillsO), maxIndex(basesO)))
end

-- 幽灵不画描边底层：原来的 8% 填充 + 16 条 1px 描边保持不变
do
  BF.tune.ghost = false
  BF.refresh()
  local before = #boardBases("2ee6f6")
  BF.tune.ghost = true
  BF.refresh()
  local after = #boardBases("2ee6f6")
  check("幽灵不增加描边底层（当前 I 仍为 4 个底层）", before == 4 and after == 4,
    string.format("%d → %d", before, after))
  BF.tune.ghost = false
  BF.refresh()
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
  local thinOk, longOk, hCount, vCount = true, true, 0, 0
  for _, r in ipairs(edges) do
    if math.abs(math.min(r.w, r.h) - 1) > 0.01 then thinOk = false end
    local mx = math.max(r.w, r.h)
    if math.abs(mx - 48) <= 0.01 then hCount = hCount + 1
    elseif math.abs(mx - 46) <= 0.01 then vCount = vCount + 1
    else longOk = false end
  end
  check("幽灵块：描边线宽 1px", thinOk)
  check("幽灵块：上下边整格宽 48px、左右边 46px（避开上下边角，不叠半透明）",
    longOk and hCount == 8 and vCount == 8, string.format("h=%d v=%d", hCount, vCount))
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


-- 空盘面：仅当前 I，4 个底层正方形
do
  BF.loadBoard(nil)
  BF.setCurRaw("I", 0, 0, 22)
  BF.tune.ghost = false
  BF.refresh()
  local ib = boardBases("2ee6f6", inBoard)
  local ic = fills("2ee6f6", 255, inBoard)
  check("空盘面：当前 I 为 4 个底层 + 4 个上层纯色格", #ib == 4 and #ic == 4,
    string.format("base=%d fill=%d", #ib, #ic))
  local x0, y0 = minXY(ib)
  local br, bg, bb = shade("2ee6f6", 0.52)
  check("空盘面：当前块顶边也由底层露出 2px",
    hitRGB(topAt(x0 + 10, y0 + 0.5), br, bg, bb, 255)
    and hitRGB(topAt(x0 + 10, y0 + 1.5), br, bg, bb, 255)
    and hitHex(topAt(x0 + 10, y0 + 2.5), "2ee6f6", 255))
end

-- 相邻但属于不同组的同色 O：必须保留组间边界；同组内部仍无缝
do
  BF.loadBoard(nil)
  BF.setCurRaw("I", 0, 0, 22)
  BF.tune.ghost = false
  for r = 18, 19 do
    for c = 0, 1 do BF.setCell(r, c, "O"); BF.boardAt(r, c).id = 101 end
    for c = 2, 3 do BF.setCell(r, c, "O"); BF.boardAt(r, c).id = 102 end
  end
  BF.refresh()
  local ob = boardBases("ffd93d", inBoard)
  check("两个相邻同色 O 组：各自 4 个底层（共 8）", #ob == 8, #ob)
  local x0, y0 = minXY(ob)
  local br, bg, bb = shade("ffd93d", 0.52)
  check("不同组之间的边界保留描边像素", hitRGB(topAt(x0 + 96.5, y0 + 20), br, bg, bb, 255),
    "缺少组间描边")
  check("组内格缝仍为纯色（不是每格独立四边框）", hitHex(topAt(x0 + 48.5, y0 + 20), "ffd93d", 255))
  BF.loadBoard(nil)
  BF.refresh()
end

-- HOLD / NEXT：每块 4 个 48×48 描边底层（预览无跨边界 1px），上层格在轮廓处缩进
do
  local holdFilter = function(r) return r.x >= 440 and r.x < 700 and r.y > 60 and r.y < 300 end
  local nextFilter = function(r) return r.x > 1200 and r.y > 60 and r.y < 1000 end
  BF.setMode("marathon")
  BF.loadBoard(nil)
  BF.setQueue({ "T", "L", "S", "Z", "I", "J", "O", "T" })
  BF.setHoldRaw("O")
  BF.setCanHold(true)
  BF.setCurRaw("I", 0, 3, 22)
  BF.tune.ghost = false
  BF.refresh()
  local hb = miniBases("ffd93d", holdFilter)
  local hf = fills("ffd93d", 255, holdFilter)
  check("HOLD O：4 个底层正方形 + 4 个上层纯色格", #hb == 4 and #hf == 4,
    string.format("base=%d fill=%d", #hb, #hf))
  local x0, y0 = minXY(hb)
  local br, bg, bb = shade("ffd93d", 0.52)
  local function edge(px, py) return hitRGB(topAt(px, py), br, bg, bb, 255) end
  local function col(px, py) return hitHex(topAt(px, py), "ffd93d", 255) end
  check("HOLD 预览四边各 2px 内描边，同组内部无缝",
    edge(x0 + 0.5, y0 + 20) and col(x0 + 2.5, y0 + 20)
    and edge(x0 + 95.5, y0 + 20) and col(x0 + 93.5, y0 + 20)
    and edge(x0 + 20, y0 + 0.5) and col(x0 + 20, y0 + 2.5)
    and edge(x0 + 20, y0 + 95.5) and col(x0 + 20, y0 + 93.5)
    and col(x0 + 48.5, y0 + 20))
  local nb = allMiniBases(nextFilter)
  check("NEXT 五个槽：每槽 4 个底层，共 20 个", #nb == 20, #nb)
  local tb = miniBases("c05cff", nextFilter)
  check("NEXT 首槽 T：4 个底层", #tb == 4, #tb)
  local tx0, ty0 = minXY(tb)
  local tbr, tbg, tbb = shade("c05cff", 0.52)
  check("NEXT 的 T 块：中心上格仍是 2px 顶边，上层缩进不破坏轮廓",
    hitRGB(topAt(tx0 + 48 + 20, ty0 + 0.5), tbr, tbg, tbb, 255)
    and hitHex(topAt(tx0 + 48 + 20, ty0 + 2.5), "c05cff", 255))
  check("预览 z 序：底座在纯色格之前创建",
    maxIndex(hb) < minIndex(hf) and maxIndex(tb) < minIndex(fills("c05cff", 255, nextFilter)),
    string.format("HOLD base#%d fill#%d", maxIndex(hb), minIndex(hf)))

  -- HOLD 清空后底座也必须跟着隐藏
  BF.setHoldRaw(nil)
  BF.refresh()
  local leftBases = allMiniBases(holdFilter)
  local leftFills = 0
  for _, hex in ipairs(PALETTE) do leftFills = leftFills + #fills(hex, 255, holdFilter) end
  check("重开清空 HOLD 后，底层描边方块与纯色格都不残留",
    #leftBases == 0 and leftFills == 0, string.format("base=%d fill=%d", #leftBases, leftFills))
end

-- 垃圾行：cell=每格独立四边框（默认）；wave 跨行/横向同组无缝；row 只在行间露边
local function setupGarbage(mode)
  BF.setMode("backfire")
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  BF.tune.garbageOutline = mode
  BF.setBackfire(2)
  BF.setPendingRaw(0)
  BF.setAtkRaw({})
  BF.setCurRaw("I", 0, 3, 21)
  BF.update(0.12)
  BF.hardDrop()
  BF.update(0.12)
  BF.update(0.12)
  BF.refresh()
end
local function garbageBoundaryPixel(bs)
  local ys = {}
  for _, r in ipairs(bs) do ys[math.floor(r.y + 0.5)] = true end
  local keys = {}
  for y in pairs(ys) do keys[#keys + 1] = y end
  table.sort(keys)
  local topY = keys[1]
  for _, r in ipairs(bs) do
    if near(r.y, topY) then
      for _, r2 in ipairs(bs) do
        if near(r2.x, r.x) and near(r2.y, topY + 48) then
          return topAt(r.x + 10, topY + 48.5)
        end
      end
    end
  end
end
local function garbageColumnBoundaryPixel(bs)
  local ys = {}
  for _, r in ipairs(bs) do ys[math.floor(r.y + 0.5)] = true end
  local keys = {}
  for y in pairs(ys) do keys[#keys + 1] = y end
  table.sort(keys)
  local topY = keys[1]
  for _, r in ipairs(bs) do
    if near(r.y, topY) then
      for _, r2 in ipairs(bs) do
        if near(r2.y, r.y) and near(r2.x, r.x + 48) then
          return topAt(r.x + 48.5, r.y + 10)
        end
      end
    end
  end
end
local function garbageData(mode)
  setupGarbage(mode)
  local bs = boardBases("7c8698", inBoard)
  local fs = fills("7c8698", 255, inBoard)
  -- 必须在当前 mode 的画面还没被下一个 mode 覆盖前采样
  return bs, fs, garbageBoundaryPixel(bs), garbageColumnBoundaryPixel(bs)
end
do
  local bNone, fNone = garbageData("none")
  local bCell, fCell, hCell, vCell = garbageData("cell")
  local bWave, fWave, hWave, vWave = garbageData("wave")
  local bRow, fRow, hRow, vRow = garbageData("row")
  check("垃圾描边「无」：0 个底层，纯色格仍存在", #bNone == 0 and #fNone >= 12,
    string.format("base=%d fill=%d", #bNone, #fNone))
  check("垃圾描边「每格」：每格 1 个独立底层", #bCell == #fCell and #bCell >= 12,
    string.format("base=%d fill=%d", #bCell, #fCell))
  check("垃圾描边「每波」：每格 1 个底层", #bWave == #fWave and #bWave >= 12,
    string.format("base=%d fill=%d", #bWave, #fWave))
  check("垃圾描边「每行」：同样是每格 1 个底层", #bRow == #fRow and #bRow >= 12,
    string.format("base=%d fill=%d", #bRow, #fRow))
  check("垃圾行「每格」：行缝露出描边", hCell ~= nil and not hitRGB(hCell, 124, 134, 152, 255))
  check("垃圾行「每格」：横向相邻格之间也露出描边",
    vCell ~= nil and not hitRGB(vCell, 124, 134, 152, 255))
  check("垃圾行「每波」：同组跨行不露描边（行缝仍是垃圾灰）",
    hitRGB(hWave, 124, 134, 152, 255))
  check("垃圾行「每波」：同组横向相邻格之间不露描边",
    hitRGB(vWave, 124, 134, 152, 255))
  check("垃圾行「每行」：行组边界露出描边",
    hRow ~= nil and not hitRGB(hRow, 124, 134, 152, 255))
  check("垃圾行「每行」：同排横向相邻格之间不露描边",
    hitRGB(vRow, 124, 134, 152, 255))
  BF.tune.garbageOutline = "cell"
  BF.refresh()
end

-- 设置项：关掉方块描边后底座全部隐藏，上层恢复完整 48×48 纯色格
do
  BF.setMode("marathon")
  BF.loadBoard(nil)
  BF.setCurRaw("I", 0, 3, 22)
  BF.tune.garbageOutline = "cell"
  BF.tune.outline = true
  BF.refresh()
  local onBases = #allBases(inBoard)
  local onTrim = trimmedFills(inBoard)
  BF.tune.outline = false
  BF.refresh()
  local offBases = #allBases(inBoard)
  local offTrim = trimmedFills(inBoard)
  BF.tune.outline = true
  BF.refresh()
  check("描边开关：打开时有底层、关闭后底层全部隐藏", onBases > 0 and offBases == 0,
    string.format("on=%d off=%d", onBases, offBases))
  check("描边开关：关闭后上层格恢复完整矩形（不再裁边）", onTrim > 0 and offTrim == 0,
    string.format("onTrim=%d offTrim=%d", onTrim, offTrim))
end

-- 不在运行时新建控件（池子建在菜单/遮罩之前）
do
  local before = #controls
  BF.tune.garbageOutline = "cell"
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
  BF.tune.garbageOutline = "cell"
  BF.refresh()
end

-- 每格极端满场：22 行（可见 20 + 超屏 2）×10 列 = 220 个底层，恰好打满池子但不新建
do
  local before = #controls
  BF.setMode("backfire")
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  BF.tune.garbageOutline = "cell"
  BF.tune.outline = true
  BF.setCurRaw("I", 0, 0, 22)
  local bd = BF.state().board
  local id = 50000
  for r = 1, #bd do
    for c = 1, 10 do
      id = id + 1
      bd[r][c] = { t = "G", id = id }
    end
  end
  BF.refresh()
  local all = #allBases()
  local vis = #allBases(inBoard)
  check("垃圾每格极端满场：220 个描边底层恰好用满预分配池", all == 220 and vis == 200,
    string.format("all=%d visible=%d", all, vis))
  check("垃圾每格极端满场：仍不新建任何控件", #controls == before,
    string.format("%d → %d", before, #controls))
  BF.loadBoard(nil)
  BF.refresh()
end

-- 超屏两行：当前 I 完整落在 -1 行，底层和缩进的半格上层都在棋盘顶上方
do
  BF.setMode("marathon")
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  -- I 的形状格在 4×4 包围盒第 2 行：cur.y=18 → 矩阵行 19（rr=-1，棋盘顶上方）
  BF.setCurRaw("I", 0, 3, 18)
  BF.tune.outline = true
  BF.tune.ghost = false
  BF.refresh()
  local ib = boardBases("2ee6f6", function(r) return r.y < 76 end)
  check("超屏当前块：4 个描边底层在棋盘顶上方", #ib == 4, #ib)
  local x0, y0 = minXY(ib)
  local br, bg, bb = shade("2ee6f6", 0.52)
  check("超屏当前块：顶边仍由底层露 2px、上层半格参与缩进",
    hitRGB(topAt(x0 + 10, y0 + 0.5), br, bg, bb, 255)
    and hitRGB(topAt(x0 + 10, y0 + 1.5), br, bg, bb, 255)
    and hitHex(topAt(x0 + 10, y0 + 2.5), "2ee6f6", 255))
  BF.setCurRaw("I", 0, 3, 22)
  BF.refresh()
end

-- 超屏两行的固定块：每个固定格也有自己的底层
do
  BF.setMode("marathon")
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  BF.setCurRaw("I", 0, 3, 22)
  BF.tune.ghost = false
  BF.setCell(-1, 3, "J")
  BF.setCell(-2, 4, "J")
  BF.refresh()
  local jb = boardBases("4b7bff")
  check("放置到 20 行以外的固定块也有底层描边（-1 / -2 行每格 1 个）", #jb == 2, #jb)
  BF.loadBoard(nil)
  BF.refresh()
end

-- 1 行高的块：4 格同色（上层几何按外露边缩进，颜色不因此改变）
do
  BF.loadBoard(nil)
  BF.setQueue({ "I", "I" })
  BF.setCurRaw("I", 0, 3, 22)
  BF.tune.ghost = false
  BF.refresh()
  local fs = fills("2ee6f6", 255, inBoard)
  local same = #fs == 4
  for i = 2, #fs do
    if fs[i].r ~= fs[1].r or fs[i].g ~= fs[1].g or fs[i].b ~= fs[1].b then same = false end
  end
  check("1 行高的块：4 格同色（裁边不改变 RGB）", same, #fs)
end

print(string.format("\n%d 项失败 / %d 项断言", fails, checks))
if fails > 0 then os.exit(1) end
