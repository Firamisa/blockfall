# -*- coding: utf-8 -*-
"""描边修正（用户 2026-12-14 反馈）：
  ① 局内描边不均匀（顶 1px / 底 3px）→ 把每格先按「画布像素吸附」换算成整数边界，再按整数画
     四条边，保证上下左右都是正好 t 像素；
  ② 垃圾行：原版每个垃圾格都有独立 id（`{ t:"G", id: ++uid }`）→ 每格各自一圈描边。
     移植原来是全垃圾共用一个 id=9999，整片垃圾只有一个大外框。

用法（仓库根目录）：python qxqy/blockfall/tools/_skin_p3.py
"""
import io

V = 'qxqy/blockfall/_real_view.lua'
G = 'qxqy/blockfall/game.lua'

# ---------------------------------------------------------------- 1. olEmit：整数像素边界
s = io.open(V, encoding='utf-8', newline='').read()
OLD = '''function V.olEmit(set, list, stride, ox, oy, cell, hex, t, stE, stT)
  local n = #list
  if n == 0 then return end'''
NEW = '''function V.olEmit(set, list, stride, ox, oy, cell, hex, t, stE, stT)
  local n = #list
  if n == 0 then return end
  -- 先把每格换算成**整数像素边界**（和格子控件同一套 snap）。直接拿小数坐标画时，
  -- 上下两条边会各自取整到不同方向，看起来就是「顶 1px、底 3px」（用户真机反馈）。
  local EL, ET, ER, EB = {}, {}, {}, {}
  for i = 1, n do
    local rr, cc = list[i][1], list[i][2]
    local l, t0, r, b = V.snapRect(ox + cc * cell, oy + rr * cell, cell, cell)
    local k = rr * stride + cc
    EL[k], ET[k], ER[k], EB[k] = l / K.SCALE, t0 / K.SCALE, r / K.SCALE, b / K.SCALE
  end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

OLD = '''      local runs = mergeList(cols)
      for _, seg in ipairs(runs) do
        local c0, c1 = seg[1], seg[2]
        local x = ox + c0 * cell
        local w = (c1 - c0 + 1) * cell
        local y = oy + rr * cell
        if isTop then
          olPut(stE.pool, stE, x, y, w, t, border)
          -- 上沿亮线：压在内侧（y+t），两端各内缩 t（K.OL_TOPHL 关掉就不画）
          if K.OL_TOPHL ~= false and w > t * 2 then
            olPut(stT.pool, stT, x + t, y + t, w - t * 2, t, "ffffff")
          end
        else
          olPut(stE.pool, stE, x, y + cell - t, w, t, border)
        end
      end'''
NEW = '''      local runs = mergeList(cols)
      for _, seg in ipairs(runs) do
        local c0, c1 = seg[1], seg[2]
        local k0, k1 = rr * stride + c0, rr * stride + c1
        local x, x2 = EL[k0], ER[k1]
        local y, y2 = ET[k0], EB[k0]
        local w = x2 - x
        if isTop then
          olPut(stE.pool, stE, x, y, w, t, border)
          -- 上沿亮线：压在内侧（y+t），两端各内缩 t（K.OL_TOPHL 关掉就不画）
          if K.OL_TOPHL ~= false and w > t * 2 then
            olPut(stT.pool, stT, x + t, y + t, w - t * 2, t, "ffffff")
          end
        else
          olPut(stE.pool, stE, x, y2 - t, w, t, border)
        end
      end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

OLD = '''      local runs = mergeList(rows)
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
      end'''
NEW = '''      local runs = mergeList(rows)
      for _, seg in ipairs(runs) do
        local r0, r1 = seg[1], seg[2]
        local k0, k1 = r0 * stride + cc, r1 * stride + cc
        local y, y2 = ET[k0], EB[k1]
        local h = y2 - y
        if isLeft then
          olPut(stE.pool, stE, EL[k0], y, t, h, border)
        else
          olPut(stE.pool, stE, ER[k0] - t, y, t, h, border)
        end
      end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)
io.open(V, 'w', encoding='utf-8', newline='\n').write(s)

# ---------------------------------------------------------------- 2. 垃圾格：每格独立 id
g = io.open(G, encoding='utf-8', newline='').read()
OLD = '''        if (c - 1) == hole then row[c] = 0 else row[c] = { t = "G", id = 9999 } end'''
NEW = '''        -- 原版每个垃圾格都有自己的 id（`{ t:"G", id: ++uid }`）→ 描边皮肤会**逐格**画一圈。
        -- 之前这里统一 id=9999，整片垃圾只会有一个大外框（用户 2026-12-14 反馈）。
        if (c - 1) == hole then
          row[c] = 0
        else
          pieceUid = pieceUid + 1
          row[c] = { t = "G", id = pieceUid }
        end'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)
io.open(G, 'w', encoding='utf-8', newline='\n').write(g)
print('ok: outline snapping + per-cell garbage ids')
