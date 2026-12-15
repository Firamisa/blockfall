import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 加一个「按图片资源 id 摆图标」的辅助函数（用于 ❌）
anchor = 'function V.GLOW(cx, cy, d, hex, a)'
assert s.count(anchor) == 1
helper = '''-- 用指定图片资源（不是纯白矩形）摆一个图标；用于方块阻挡预警的 ❌（用户给的 ID 110052）
K.IMG_CROSS = 110052
function V.ICON(x, y, w, h, assetId, hex, a, visible)
  local ok, c = pcall(game.InstantiateClientUIControl, PF.img, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    c:SetImage(Enum.ImageSource.StaticReference, assetId)
    c.imageType = Enum.ImageType.Stretch
    c.imageColor = V.col(hex or "ffffff", a or 255)
    c:SetActive(true)
    c:SetVisible(visible ~= false)
  end)
  return c
end

''' + anchor
s = s.replace(anchor, helper)

# 2) 危险标记改成真正的 ❌（110052），红色
old = '''  view.bwCell = {}
  for i = 1, 4 do
    view.bwCell[i] = V.RECT(K.BOARD_X, K.BOARD_Y, K.CELL, K.CELL, "ff4056", 90, false)
  end'''
new = '''  view.bwCell = {}
  for i = 1, 4 do
    view.bwCell[i] = V.ICON(K.BOARD_X, K.BOARD_Y, K.CELL, K.CELL, K.IMG_CROSS, "ff4056", 235, false)
  end'''
assert s.count(old) == 1
s = s.replace(old, new)

# 3) 摆 ❌ 时把尺寸缩到 0.86 格并居中
old2 = '''            V.place(ctl, K.BOARD_X + cc * K.CELL, K.BOARD_Y + rr * K.CELL, K.CELL, K.CELL)
            pcall(function() ctl.imageColor = V.col("ff4056", 90); ctl:SetVisible(true) end)'''
new2 = '''            local pad = K.CELL * 0.07
            V.place(ctl, K.BOARD_X + cc * K.CELL + pad, K.ROW0_Y + rr * K.CELL + pad,
              K.CELL - pad * 2, K.CELL - pad * 2)
            pcall(function() ctl.imageColor = V.col("ff4056", 235); ctl:SetVisible(true) end)'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
