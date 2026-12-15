import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# ---------- 1) 控件：虚线阶梯（10 横 + 9 竖）+ 生成位危险块，去掉提示文字与整行预览
start = s.index('  -- 垃圾行抬升预览：即将在下一块出场前抬起的行')
end = s.index('  -- 提示文字（场地正上方）')
end2 = s.index('view.gbLast = nil', end) + len('view.gbLast = nil')

new_ctrl = '''  -- 垃圾行抬升预览（engine.js drawGarbagePreview）：按「抬升后每列顶部」画阶梯折线
  -- 千星画不了斜线/虚线，这里用「每列 2 段水平短划 + 列间竖直连接」近似虚线阶梯。
  view.gpSeg = {}
  for i = 1, 10 * 2 + 9 do
    view.gpSeg[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 4, 2, "80848c", 235, false)
  end
  -- 方块阻挡预警（engine.js blockWarn ①）：maxH + G ≥ 17 时在预测生成位画红块
  -- （千星没法画 ❌ 对角线，用半透明红块 + 红边代替）
  view.bwCell = {}
  for i = 1, 4 do
    view.bwCell[i] = V.RECT(K.BOARD_X, K.BOARD_Y, K.CELL, K.CELL, "ff4056", 90, false)
  end
  -- 场地红框（blockWarn ③ 的近似：发动机是 box-shadow 外发光）
  view.warnEdge = {}
  do
    local t = 3
    view.warnEdge[1] = V.RECT(K.BOARD_X - t, K.BOARD_Y - t, K.BOARD_W + t * 2, t, "ff4056", 235, false)
    view.warnEdge[2] = V.RECT(K.BOARD_X - t, K.BOARD_Y + K.BOARD_H, K.BOARD_W + t * 2, t, "ff4056", 235, false)
    view.warnEdge[3] = V.RECT(K.BOARD_X - t, K.BOARD_Y, t, K.BOARD_H, "ff4056", 235, false)
    view.warnEdge[4] = V.RECT(K.BOARD_X + K.BOARD_W, K.BOARD_Y, t, K.BOARD_H, "ff4056", 235, false)
  end
  view.gpLast = nil
  K.BW_DANGER_ROWS = 17     -- engine.js BW_DANGER_ROWS'''
s = s[:start] + new_ctrl + s[end2:]

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
