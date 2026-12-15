import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 在攻击条创建之后加「垃圾行抬升预览 + 阻挡预警」控件
anchor = '  K.LEFT_DX = 0   -- 左栏整体偏移（人机对战时 -26，给攻击条让位）'
assert s.count(anchor) == 1
add = anchor + '''

  -- 垃圾行抬升预览：即将在下一块出场前抬起的行，画在场地顶部（暗灰 + 斜纹感）
  view.gbRows = {}
  for i = 1, 6 do
    view.gbRows[i] = V.RECT(K.BOARD_X, K.BOARD_Y + (i - 1) * K.CELL, K.BOARD_W, K.CELL,
      "8a8f9a", 90, false)
  end
  -- 阻挡预警：场地四周的红框（危险时闪）
  view.warnEdge = {}
  do
    local t = 3
    view.warnEdge[1] = V.RECT(K.BOARD_X - t, K.BOARD_Y - t, K.BOARD_W + t * 2, t, "ff4d6a", 235, false)
    view.warnEdge[2] = V.RECT(K.BOARD_X - t, K.BOARD_Y + K.BOARD_H, K.BOARD_W + t * 2, t, "ff4d6a", 235, false)
    view.warnEdge[3] = V.RECT(K.BOARD_X - t, K.BOARD_Y, t, K.BOARD_H, "ff4d6a", 235, false)
    view.warnEdge[4] = V.RECT(K.BOARD_X + K.BOARD_W, K.BOARD_Y, t, K.BOARD_H, "ff4d6a", 235, false)
  end
  -- 提示文字（场地正上方）
  view.gbTip = V.TEXT(K.BOARD_X, K.BOARD_Y - 30, K.BOARD_W, 26, "", 16, "ffd23f", "Middle", 0)
  view.gbLast = nil'''
s = s.replace(anchor, add)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
