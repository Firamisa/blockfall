# -*- coding: utf-8 -*-
"""两处修正（用户 2026-12-14）：
 ① 垃圾行「每格」描边：棋盘描边池按需增长（原来固定 240 段，每格模式段数会超 → 缺边）；
 ② 垃圾行抬升预览虚线（含 BOT 面板）：按**设备像素**画 1px 线，避免 SCALE != 1 时 1~2px 抖动。

用法（仓库根目录）：python qxqy/blockfall/tools/_skin_p7.py
"""
import io

P = 'qxqy/blockfall/_real_view.lua'
s = io.open(P, encoding='utf-8', newline='').read()

# ---------------------------------------------------------------- ① 池子按需增长
OLD = '''  local function put(x, y, w, h, hex2, alpha)
    local st = (hex2 ~= nil) and stT or stE
    local pool = (hex2 ~= nil) and stT.pool or stE.pool
    st.n = st.n + 1
    if st.n > st.cap then return end
    local ctl = pool[st.n]
    if ctl == nil then return end'''
NEW = '''  local function put(x, y, w, h, hex2, alpha)
    local st = (hex2 ~= nil) and stT or stE
    local pool = (hex2 ~= nil) and stT.pool or stE.pool
    st.n = st.n + 1
    if st.n > st.cap then
      -- 垃圾行「每格」描边段数会超过固定池（240 段）：按需增长，缺多少补多少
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
    if ctl == nil then return end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 棋盘池打开 grow（预览 slot 池保持固定）
OLD = '''  local stE = { pool = view.olEdge, n = 0, cap = K.OL_EDGE_POOL }'''
NEW = '''  local stE = { pool = view.olEdge, n = 0, cap = K.OL_EDGE_POOL, grow = true }'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# ---------------------------------------------------------------- ② 预览虚线按设备像素
OLD = '''  local idx = 0
  local lineW = K.GP_LINE_PX
  local dash, period = K.GP_DASH_PX, K.GP_DASH_PX * 2
  local nH = math.max(1, math.floor(cell / period + 0.001))   -- 一格能放几段（48px → 6 段）
  local function put(x, y, w, h)
    idx = idx + 1
    local ctl = pool[idx]
    if ctl ~= nil then
      -- ⚠ 两个坑：
      --   ① 不能 math.max(2, …)：会把 1px 的线撑成 2px；
      --   ② 不能自己 math.floor / 减半像素：`V.place` 内部按画布像素吸附（和网格线同一个
      --      算法），自己再向下取整就会整体偏 1px（用户看到的「向左上偏 1px」）。
      --      直接把「网格线坐标」原样交给 V.place，虚线才会正好压在网格线上。
      V.place(ctl, x, y, math.max(1, w), math.max(1, h))
      pcall(function() ctl.imageColor = V.col(hex, 235); ctl:SetVisible(true) end)
    end
  end'''
NEW = '''  local idx = 0
  local D = K.SCALE
  local lineW = K.GP_LINE_PX
  -- 线宽换算成**设备像素**：SCALE != 1 时 1 设计px 会取整成 1 或 2 设备px → 虚线 1~2px 抖动
  local tDev = math.max(1, math.floor(K.GP_LINE_PX * D + 0.5))
  local dash, period = K.GP_DASH_PX, K.GP_DASH_PX * 2
  local nH = math.max(1, math.floor(cell / period + 0.001))   -- 一格能放几段（48px → 6 段）
  -- 线段一律先算成设备像素整数再 /D 交给 V.place：厚度恒为 tDev，相邻段不会 1/2px 跳
  local function putDev(l, t, r, b)
    idx = idx + 1
    local ctl = pool[idx]
    if ctl ~= nil then
      V.place(ctl, l / D, t / D, math.max(1, r - l) / D, math.max(1, b - t) / D)
      pcall(function() ctl.imageColor = V.col(hex, 235); ctl:SetVisible(true) end)
    end
  end
  local function put(x, y, w, h)
    local l = math.floor(x * D + 0.5)
    local t = math.floor(y * D + 0.5)
    local r = math.floor((x + w) * D + 0.5)
    local b = t + tDev
    putDev(l, t, math.max(l + 1, r), b)
  end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 竖向短划：宽度也用 tDev（原来是 1 设计px，会被取整成 1/2 设备px）
OLD = '''      local bx = x0 + (c + 1) * cell          -- 正好落在两列之间的网格线上
      for k = 0, n - 1 do
        local ya = top + k * step
        put(bx, ya, lineW, math.min(dl, bot - ya))
      end'''
NEW = '''      local bx = x0 + (c + 1) * cell          -- 正好落在两列之间的网格线上
      for k = 0, n - 1 do
        local ya = top + k * step
        local l = math.floor(bx * D + 0.5)
        local t = math.floor(ya * D + 0.5)
        local b = math.floor((ya + math.min(dl, bot - ya)) * D + 0.5)
        putDev(l, t, l + tDev, math.max(t + 1, b))
      end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 水平短划：y 用网格线坐标（put 里已经按设备像素算厚度）
io.open(P, 'w', encoding='utf-8', newline='\n').write(s)
print('ok: outline pool grow + preview dash device-pixel')
