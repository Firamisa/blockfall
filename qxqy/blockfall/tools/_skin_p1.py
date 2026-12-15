# -*- coding: utf-8 -*-
"""方块描边皮肤（对齐 engine.js drawOutlinePiece）：
  ① 整块纵向 3 段渐变（1.10 / 1.00 / 0.86）
  ② 外轮廓 2px 内侧实心描边（只在「隔壁不是同一块」的边上画）
  ③ 上沿内侧一条亮线 rgba(255,255,255,.22)
固定块按 cd.id 分组（原版同口径），当前块单独一组；NEXT / HOLD 也用同一套。

用法（仓库根目录）：python qxqy/blockfall/tools/_skin_p1.py
"""
import io

P = 'qxqy/blockfall/_real_view.lua'
s = io.open(P, encoding='utf-8', newline='').read()

# ---------------------------------------------------------------- 1. 常量 + 控件池
OLD = '''  -- 场地上方两行（原版「超屏视野」默认开启）：矩阵 BUF-1 上半 + BUF-2 整行，'''
NEW = '''  -- ---------------------------------------------------------------- 描边皮肤控件池
  -- engine.js drawOutlinePiece：外轮廓 2px 内侧描边 + 上沿亮线；池子按需显示，
  -- 线段经过「连续段合并」所以实际用量远小于格子数（一块平铺四连方 = 4 段）。
  K.OUTLINE = true
  K.OL_LINE = 2          -- round(dpr*1.5)，dpr=1 → 2
  K.OL_EDGE_POOL = 240   -- 棋盘描边段（含当前块）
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
  view.olMe, view.olMt = {}, {}
  for i = 1, K.OL_MINI_EDGE do view.olMe[i] = V.RECT(0, 0, 4, 2, "000000", 255, false) end
  for i = 1, K.OL_MINI_TOP do view.olMt[i] = V.RECT(0, 0, 4, 2, "FFFFFF", 56, false) end
  view.olMeN, view.olMtN = 0, 0

  -- 场地上方两行（原版「超屏视野」默认开启）：矩阵 BUF-1 上半 + BUF-2 整行，'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# ---------------------------------------------------------------- 2. 描边核心函数
ANCHOR = '''-- ---------------------------------------------------------------- refresh
K.GHOST_ALPHA = 40'''
NEW2 = '''-- ---------------------------------------------------------------- 描边皮肤（engine.js drawOutlinePiece）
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
function V.olEmit(set, list, stride, ox, oy, cell, hex, t, stE, stT)
  local n = #list
  if n == 0 then return end
  -- 按边收集：top[r] = {c...}, bot[r] = {...}, left[c] = {r...}, right[c] = {...}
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
  local border = V.shadeHex(hex, 0.52)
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
  local function hRun(mapR, isTop)
    for rr, cols in pairs(mapR) do
      local runs = mergeList(cols)
      for _, seg in ipairs(runs) do
        local c0, c1 = seg[1], seg[2]
        local x = ox + c0 * cell
        local w = (c1 - c0 + 1) * cell
        local y = oy + rr * cell
        if isTop then
          olPut(stE.pool, stE, x, y, w, t, border)
          -- 上沿亮线：压在内侧（y+t），两端各内缩 t
          if w > t * 2 then olPut(stT.pool, stT, x + t, y + t, w - t * 2, t, "ffffff") end
        else
          olPut(stE.pool, stE, x, y + cell - t, w, t, border)
        end
      end
    end
  end
  local function vRun(mapC, isLeft)
    for cc, rows in pairs(mapC) do
      local runs = mergeList(rows)
      for _, seg in ipairs(runs) do
        local r0, r1 = seg[1], seg[2]
        local y = oy + r0 * cell
        local h = (r1 - r0 + 1) * cell
        local x = ox + cc * cell
        if isLeft then
          olPut(stE.pool, stE, x, y, t, h, border)
        else
          olPut(stE.pool, stE, x + cell - t, y, t, h, border)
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
  local stE = { pool = view.olEdge, n = 0, cap = K.OL_EDGE_POOL }
  local stT = { pool = view.olTop, n = 0, cap = K.OL_TOP_POOL, alpha = 56 }
  if K.OUTLINE ~= false then
    local groups, order = {}, {}
    for i = 1, 200 do
      local pc = wantPiece[i]
      if pc ~= nil and pc ~= -3 and pc ~= -1 and wantAlpha[i] == 255 then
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
    for _, g in ipairs(order) do
      local span = math.max(1, g.maxR - g.minR)
      local hex0 = g.hex
      local set = {}
      for i = 1, g.n do set[g.cells[i][1] * 10 + g.cells[i][2]] = true end
      -- ① 纵向 3 段渐变：按格中心在包围盒里的位置取档
      for i = 1, g.n do
        local rr, cc = g.cells[i][1], g.cells[i][2]
        local k = (rr - g.minR) / span
        local f
        if k <= 0.45 then
          f = 1.10 + (1.00 - 1.10) * (k / 0.45)
        else
          f = 1.00 + (0.86 - 1.00) * ((k - 0.45) / 0.55)
        end
        wantHex[rr * 10 + cc + 1] = V.shadeHex(hex0, f)
      end
      -- ②③ 外轮廓描边 + 上沿亮线
      V.olEmit(set, g.cells, 10, K.BOARD_X, K.ROW0_Y, K.CELL, hex0, K.OL_LINE, stE, stT)
    end
  end
  -- 只在签名变化时摆控件；数量变少时把多出来的隐藏（增量，不扫全池）
  local key = {}
  for i = 1, math.min(stE.n, stE.cap * 1) do key[#key + 1] = i end
  key = tostring(stE.n) .. "/" .. tostring(stT.n) .. "/" .. tostring(V.gameSeq)
  if key ~= view.olKey then
    view.olKey = key
  end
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

-- ---------------------------------------------------------------- refresh
K.GHOST_ALPHA = 40'''
assert s.count(ANCHOR) == 1
s = s.replace(ANCHOR, NEW2)

# ---------------------------------------------------------------- 3. refresh 里调用
OLD = '''  if view.edge then
    for i = 1, 200 do
      local e = view.edge[i]
      if e and view.edgeOn[i] ~= false then
        view.edgeOn[i] = false
        pcall(function() e:SetVisible(false) end)
      end
    end
  end'''
NEW3 = '''  -- 描边皮肤：着色 + 外轮廓/上沿亮线（在下面写 cell 颜色之前调用，颜色才会生效）
  V.syncOutline(wantHex, wantAlpha, wantPiece)

  if view.edge then
    for i = 1, 200 do
      local e = view.edge[i]
      if e and view.edgeOn[i] ~= false then
        view.edgeOn[i] = false
        pcall(function() e:SetVisible(false) end)
      end
    end
  end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW3)

io.open(P, 'w', encoding='utf-8', newline='\n').write(s)
print('ok: outline skin (board layer)')
