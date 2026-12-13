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
