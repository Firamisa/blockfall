import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 新增 layoutTouchPreview：按当前布局摆正方形格子（居中、互不越界）
anchor = 'function V.refreshTouchPage()'
assert s.count(anchor) == 1
fn = '''-- 预览区：按当前布局的 cols×rows 摆**正方形**格子，两块水平居中且互不重叠
function V.layoutTouchPreview()
  local map = V.touchActive()
  if map == nil or V.ui.touchPageSlots == nil then return end
  local P = V.TP_PREV
  local cols, rows = map.cols, map.rows
  -- 正方形边长：两块 + 中间间隙必须装进 left..right
  local span = P.right - P.left - P.midGap - 2 * (cols - 1) * P.gap
  local s = math.min(P.maxCell, math.floor(span / (2 * cols)))
  if s < 40 then s = 40 end
  local blockW = cols * s + (cols - 1) * P.gap
  local blockH = rows * s + (rows - 1) * P.gap
  local totalW = blockW * 2 + P.midGap
  local x0 = math.floor((P.left + P.right - totalW) / 2)
  local y0 = P.top + math.floor((P.areaH - blockH) / 2)
  local blocks = { L = x0, R = x0 + blockW + P.midGap }
  for key, slot in pairs(V.ui.touchPageSlots) do
    local used = (slot.col < cols and slot.row < rows)
    local bx = blocks[slot.block]
    if used then
      local x = bx + slot.col * (s + P.gap)
      local y = y0 + slot.row * (s + P.gap)
      V.place(slot.bg, x, y, s, s)
      V.place(slot.tx, x, y, s, s)
      local hot = V.ui.touchPageHot and V.ui.touchPageHot[key]
      if hot ~= nil then
        local l, t, r, b = V.snapRect(x, y, s, s)
        pcall(function()
          hot:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
          hot:SetSizeDelta(r - l, b - t)
          hot:SetVisible(true)
        end)
      end
    else
      pcall(function() slot.bg:SetVisible(false) end)
      pcall(function() slot.tx:SetVisible(false) end)
      local hot = V.ui.touchPageHot and V.ui.touchPageHot[key]
      if hot ~= nil then pcall(function() hot:SetVisible(false) end) end
    end
  end
  if V.ui.touchPageLabelL ~= nil then
    V.place(V.ui.touchPageLabelL, x0, y0 + blockH + 8, blockW, 28)
  end
  if V.ui.touchPageLabelR ~= nil then
    V.place(V.ui.touchPageLabelR, x0 + blockW + P.midGap, y0 + blockH + 8, blockW, 28)
  end
end

''' + anchor
s = s.replace(anchor, fn)

# 2) refreshTouchPage 里调用它（挂在刷新预览的地方之前）
old = '''  for key, slot in pairs(V.ui.touchPageSlots) do
    local inGrid = (slot.col < map.cols and slot.row < map.rows)'''
new = '''  V.layoutTouchPreview()
  for key, slot in pairs(V.ui.touchPageSlots) do
    local inGrid = (slot.col < map.cols and slot.row < map.rows)'''
assert s.count(old) == 1
s = s.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
