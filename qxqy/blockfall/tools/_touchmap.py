import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 用「格子→动作」映射重写 layoutTouch，并加自定义映射支持
old_start = s.index('-- 把当前布局的按钮摆好')
old_end = s.index('-- 对手面板按格子尺寸重摆')
new = '''-- 预设 → 「格子→动作」映射（编辑与摆放都用这个）
function V.touchCellMap(idx)
  local L = V.TOUCH_LAYOUTS[idx or V.ui.touchLayout or 1]
  if L == nil then return nil end
  local out = { L = {}, R = {}, cols = L.cross and 3 or 2, rows = L.cross and 3 or 2,
                cross = L.cross and true or false }
  for act, cell in pairs(L.L) do out.L[cell[1] .. "," .. cell[2]] = act end
  for act, cell in pairs(L.R) do out.R[cell[1] .. "," .. cell[2]] = act end
  return out
end

-- 当前生效的映射：玩家自定义过就用自定义，否则用预设
function V.touchActive()
  if V.ui.touchCustom ~= nil then return V.ui.touchCustom end
  return V.touchCellMap(V.ui.touchLayout or 1)
end

function V.applyTouchPreset(idx)
  V.ui.touchLayout = idx
  V.ui.touchCustom = nil
  V.layoutTouch(idx)
end

-- 把当前映射的按钮摆好（设计坐标 1920×1080；左右各一块贴角，避开棋盘）
function V.layoutTouch(idx)
  local M = V.touchActive()
  if M == nil or V.ui.touch == nil then return end
  local B = V.TOUCH_BTN
  local bw = M.cross and B.crossW or B.w
  local bh = M.cross and B.crossH or B.h
  local gap = M.cross and B.crossGap or B.gap
  local blockW = M.cols * bw + (M.cols - 1) * gap
  local blockH = M.rows * bh + (M.rows - 1) * gap
  local marginX, marginBottom = 56, 64
  local leftX = marginX
  local rightX = K.DESIGN_W - marginX - blockW
  local topY = K.DESIGN_H - marginBottom - blockH
  -- 先全部藏起来
  for _, it in pairs(V.ui.touch) do
    pcall(function() it.bg:SetVisible(false) end)
    pcall(function() it.tx:SetVisible(false) end)
    if it.hit ~= nil then pcall(function() it.hit:SetVisible(false) end) end
  end
  local function place(block, x0)
    for cell, act in pairs(block) do
      local it = V.ui.touch[act]
      if it ~= nil then
        local cc, rr = cell:match("(%d+),(%d+)")
        cc, rr = tonumber(cc), tonumber(rr)
        local x = x0 + cc * (bw + gap)
        local y = topY + rr * (bh + gap)
        V.place(it.bg, x, y, bw, bh)
        V.place(it.tx, x, y, bw, bh)
        pcall(function() it.tx.text = V.TOUCH_LABEL[act] or act end)
        if it.hit ~= nil then
          local l, t, r, b = V.snapRect(x, y, bw, bh)
          pcall(function()
            it.hit:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
            it.hit:SetSizeDelta(r - l, b - t)
          end)
        end
        if V.ui.touchOn then
          pcall(function() it.bg:SetVisible(true) end)
          pcall(function() it.tx:SetVisible(true) end)
          if it.hit ~= nil then pcall(function() it.hit:SetVisible(true) end) end
        end
      end
    end
  end
  place(M.L, leftX)
  place(M.R, rightX)
end

'''
s = s[:old_start] + new + s[old_end:]

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
