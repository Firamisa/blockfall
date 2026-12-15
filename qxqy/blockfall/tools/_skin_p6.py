# -*- coding: utf-8 -*-
"""描边按「设备像素」算，修「NEXT/HOLD 上/右 3px」：
  真机画布不是 1920 宽时 K.SCALE != 1：2 设计px 会被乘成 2.67 设备px，snapRect 之后
  有的边 3px、有的边 2px。改成整条描边在**设备像素**里算（tDev = round(OL_LINE*SCALE)），
  再换算回设计坐标交给 V.place —— 每条边都正好 tDev 像素、上下左右一致。

用法（仓库根目录）：python qxqy/blockfall/tools/_skin_p6.py
"""
import io

P = 'qxqy/blockfall/_real_view.lua'
s = io.open(P, encoding='utf-8', newline='').read()

start = s.index('function V.olEmit(')
end = s.index('-- 棋盘描边：按 cd.id 分组', start)
old = s[start:end]

new = '''function V.olEmit(set, list, stride, ox, oy, cell, hex, t, stE, stT, inside)
  local n = #list
  if n == 0 then return end
  -- ★ 全程用**设备像素**算：真机画布不是 1920 宽时 K.SCALE ~= 1，2 设计px 会被乘成 2.67 设备px，
  --   上下两条边取整到不同方向 → 看着就是「上 3px / 下 2px」（用户真机反馈）。这里直接按
  --   设备像素算描边厚度 tDev，再把结果除回设计坐标交给 V.place。
  local D = K.SCALE
  local tDev = math.max(1, math.floor((t or 2) * D + 0.5))
  local EL, ET, ER, EB = {}, {}, {}, {}
  for i = 1, n do
    local rr, cc = list[i][1], list[i][2]
    local l, t0, r, b = V.snapRect(ox + cc * cell, oy + rr * cell, cell, cell)
    local k = rr * stride + cc
    EL[k], ET[k], ER[k], EB[k] = l, t0, r, b
  end
  local function put(x, y, w, h, hex2, alpha)
    local st = (hex2 ~= nil) and stT or stE
    local pool = (hex2 ~= nil) and stT.pool or stE.pool
    st.n = st.n + 1
    if st.n > st.cap then return end
    local ctl = pool[st.n]
    if ctl == nil then return end
    V.place(ctl, x / D, y / D, math.max(1, w) / D, math.max(1, h) / D)
    pcall(function()
      ctl.imageColor = V.col(hex2 or (st.hex), alpha or st.alpha or 255)
      ctl:SetVisible(true)
    end)
  end
  local stE2 = stE
  stE2.hex = V.shadeHex(hex, 0.52)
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
  local straddle = (inside and 0 or 1)      -- 棋盘的下沿/右沿跨边界 1 设备px（盖住网格线）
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
          put(x, y, w, tDev, nil, nil)
          if K.OL_TOPHL ~= false and w > tDev * 2 then
            put(x + tDev, y + tDev, w - tDev * 2, tDev, "ffffff", 56)
          end
        else
          put(x, y2 - tDev + straddle, w, tDev, nil, nil)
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
          put(EL[k0], y, tDev, h, nil, nil)
        else
          put(ER[k0] - tDev + straddle, y, tDev, h, nil, nil)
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
s = s[:start] + new + s[end:]
io.open(P, 'w', encoding='utf-8', newline='\n').write(s)
print('ok: olEmit device-pixel math')
