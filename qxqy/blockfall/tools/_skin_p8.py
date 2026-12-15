# -*- coding: utf-8 -*-
"""描边 / 预览虚线改用「设计像素直出」（V.placeRaw）：真机画布 1600×900（SCALE=0.833）、
屏幕 1920×1080 —— 之前 snapRect 把坐标吸附到 1600×900 的整数像素，画面上每条线就落在
1.2px 网格上，2 设计px 变成 2.4 物理px → 一会儿 2px 一会儿 3px（用户看到的抖动）。

现在：描边 / 虚线不再吸附到画布像素，直接按设计坐标 × SCALE 交位置/尺寸给控件，
屏幕上就是精确的设计像素（1 设计px = 1 屏幕px，1920×1080 下）。

用法（仓库根目录）：python qxqy/blockfall/tools/_skin_p8.py
"""
import io

P = 'qxqy/blockfall/_real_view.lua'
s = io.open(P, encoding='utf-8', newline='').read()

# ---------------------------------------------------------------- 1. V.placeRaw
OLD = '''  -- 用指定图片资源（不是纯白矩形）摆一个图标；用于方块阻挡预警的 ❌（用户给的 ID 110052）'''
NEW = '''  -- 「设计像素直出」：不吸附画布像素，按设计坐标 × SCALE 直接给位置/尺寸。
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

  -- 用指定图片资源（不是纯白矩形）摆一个图标；用于方块阻挡预警的 ❌（用户给的 ID 110052）'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# ---------------------------------------------------------------- 2. olEmit 回到设计坐标 + placeRaw
start = s.index('function V.olEmit(')
end = s.index('-- 棋盘描边：按 cd.id 分组', start)
new_fn = '''function V.olEmit(set, list, stride, ox, oy, cell, hex, t, stE, stT, inside)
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

'''
s = s[:start] + new_fn + s[end:]
io.open(P, 'w', encoding='utf-8', newline='\n').write(s)
print('ok: outline + preview lines use raw design pixels')
