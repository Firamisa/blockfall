import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 行坐标必须用 ROW0_Y（= BOARD_Y + 0.5 格）。
#    场地画的是 20.5 行：ROW0_Y 起 20 行是可见区，BOARD_Y 到 ROW0_Y 之间那半行是最上面那半格。
#    之前按 BOARD_H(20.5) 从底边算 → 半格偏差。
s = s.replace('''    local yTop = m and (K.BOARD_Y + K.BOARD_H - ((m.heights[c] or 0) + m.G) * K.CELL) or K.BOARD_Y''',
              '''    local yTop = m and (K.ROW0_Y + (20 - ((m.heights[c] or 0) + m.G)) * K.CELL) or K.BOARD_Y''')
s = s.replace('''    local y0 = m and (K.BOARD_Y + K.BOARD_H - ((m.heights[c] or 0) + m.G) * K.CELL) or K.BOARD_Y
    local y1 = m and (K.BOARD_Y + K.BOARD_H - ((m.heights[c + 1] or 0) + m.G) * K.CELL) or K.BOARD_Y''',
              '''    local y0 = m and (K.ROW0_Y + (20 - ((m.heights[c] or 0) + m.G)) * K.CELL) or K.BOARD_Y
    local y1 = m and (K.ROW0_Y + (20 - ((m.heights[c + 1] or 0) + m.G)) * K.CELL) or K.BOARD_Y''')

# 2) 竖线短划的控件池要够：每列 4 段 + 每个边界最多 3 段
s = s.replace('''  for i = 1, COLS * K.GP_DASH_N + (COLS - 1) do''',
              '''  K.GP_VSEG = 3            -- 竖向连接最多 3 段（控件池要按最坏情况分配，否则会被截断）
  for i = 1, COLS * K.GP_DASH_N + (COLS - 1) * K.GP_VSEG do''')
s = s.replace('''      local segs = math.min(8, math.max(1, math.floor(span / (lineW * 2))))''',
              '''      local segs = math.min(K.GP_VSEG, math.max(1, math.floor(span / (lineW * 2))))''')

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
