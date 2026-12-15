# -*- coding: utf-8 -*-
"""描边皮肤第 2 步：NEXT / HOLD 迷你预览也用同一套描边 + 上沿亮线。

V.renderMini 增加 slot 参数（1=HOLD, 2..6=NEXT），每个 slot 用固定的一段控件池：
  K.OL_MINI_EDGE = 84 → 每 slot 14 段；K.OL_MINI_TOP = 24 → 每 slot 4 段

用法（仓库根目录）：python qxqy/blockfall/tools/_skin_p2.py
"""
import io

P = 'qxqy/blockfall/_real_view.lua'
s = io.open(P, encoding='utf-8', newline='').read()

# ---------------------------------------------------------------- 1. renderMini 签名 + 描边
OLD = 'function V.renderMini(list, ptype, bx, by, bw, bh, alpha)'
NEW = 'function V.renderMini(list, ptype, bx, by, bw, bh, alpha, slot)'
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

OLD = '''        view.miniOn[ctl] = true
      end
    end
  end'''
NEW = '''        view.miniOn[ctl] = true
      end
    end
    -- 描边皮肤：预览块也画外轮廓 + 上沿亮线（每个 slot 用固定的一段池子）
    if K.OUTLINE ~= false and slot ~= nil then
      local cells2, set2 = {}, {}
      for _, p in ipairs(st.cells) do
        local rr, cc = p[1] - minr, p[2] - minc
        cells2[#cells2 + 1] = { rr, cc }
        set2[rr * 4 + cc] = true
      end
      local eb, tb = (slot - 1) * 14, (slot - 1) * 4
      local stE = { pool = view.olMe, n = eb, cap = eb + 14 }
      local stT = { pool = view.olMt, n = tb, cap = tb + 4, alpha = 56 }
      V.olEmit(set2, cells2, 4, ox, oy, K.CELL, hex, K.OL_LINE, stE, stT)
      for i = stE.n + 1, eb + 14 do
        local c = view.olMe[i]
        if c ~= nil then pcall(function() c:SetVisible(false) end) end
      end
      for i = stT.n + 1, tb + 4 do
        local c = view.olMt[i]
        if c ~= nil then pcall(function() c:SetVisible(false) end) end
      end
    end
  end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# ---------------------------------------------------------------- 2. 调用点传 slot
OLD = '    V.renderMini(view.miniHold, holdType, K.HOLD_CX + (K.LEFT_DX or 0), K.HOLD_CY,'
NEW = '    V.renderMini(view.miniHold, holdType, K.HOLD_CX + (K.LEFT_DX or 0), K.HOLD_CY,'
assert s.count(OLD) == 1
# hold 的调用参数在下一行，直接把整段替换
import re
m = re.search(r'V\.renderMini\(view\.miniHold[^\n]*\n[^\n]*\n', s)
assert m, 'hold call not found'
holdCall = m.group(0)
newHold = holdCall.rstrip('\n')
if not newHold.rstrip().endswith('1)'):
    newHold = newHold.rstrip()[:-1] + ', 1)' if newHold.rstrip().endswith(')') else newHold
s = s.replace(holdCall, newHold + '\n')

m2 = re.search(r'V\.renderMini\(V\.miniSlice\(view\.miniNext, slot\), queue\[slot\],[^\n]*\n[^\n]*\n', s)
assert m2, 'next call not found'
nextCall = m2.group(0)
newNext = nextCall.rstrip('\n')
newNext = newNext.rstrip()[:-1] + ', slot + 1)'
s = s.replace(nextCall, newNext + '\n')

io.open(P, 'w', encoding='utf-8', newline='\n').write(s)
print('ok: mini preview outline')
print('--- hold call ---')
print(newHold)
print('--- next call ---')
print(newNext)
