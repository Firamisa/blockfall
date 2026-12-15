import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

old = '''  local ys = {}
  local maxH = 0
  local clamped = false
  for c = 0, COLS - 1 do
    local top = TOT
    for r = 0, TOT - 1 do
      if board[r + 1][c + 1] ~= 0 then top = r; break end
    end
    local h = TOT - top
    if h > maxH then maxH = h end
    local y = K.BOARD_Y + (K.VIS_ROWS - h - G) * K.CELL
    ys[c] = y
    if y < K.BOARD_Y then clamped = true end
  end
  return { G = G, ys = ys, maxH = maxH, clamped = clamped }'''
new = '''  local heights, maxH, clamped = {}, 0, false
  for c = 0, COLS - 1 do
    local top = TOT
    for r = 0, TOT - 1 do
      if board[r + 1][c + 1] ~= 0 then top = r; break end
    end
    local h = TOT - top
    heights[c] = h
    if h > maxH then maxH = h end
    -- 抬升后堆顶在第 (h + G) 行（从底往上数）
    if (h + G) > K.BOARD_H / K.CELL then clamped = true end
  end
  return { G = G, heights = heights, maxH = maxH, clamped = clamped }'''
assert s.count(old) == 1
s = s.replace(old, new)

# 规则层 hook 也带上 heights（测试用）
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)

p2 = 'qxqy/blockfall/game.lua'
s2 = io.open(p2, encoding='utf-8', newline='').read()
old2 = '''    local ys, maxH, clamped = {}, 0, false
    for c = 0, COLS - 1 do
      local top = TOT
      for r = 0, TOT - 1 do
        if board[r + 1][c + 1] ~= 0 then top = r; break end
      end
      local h = TOT - top
      if h > maxH then maxH = h end
      local y = ROWS - h - G          -- 单位：可见行（ROWS=20，负数 = 高于可见顶）
      ys[c] = y
      if y < 0 then clamped = true end
    end
    return { G = G, ys = ys, maxH = maxH, clamped = clamped }'''
new2 = '''    local heights, ys, maxH, clamped = {}, {}, 0, false
    for c = 0, COLS - 1 do
      local top = TOT
      for r = 0, TOT - 1 do
        if board[r + 1][c + 1] ~= 0 then top = r; break end
      end
      local h = TOT - top
      heights[c] = h
      if h > maxH then maxH = h end
      local y = ROWS - h - G          -- 单位：可见行（负数 = 高于可见顶）
      ys[c] = y
      if y < 0 then clamped = true end
    end
    return { G = G, heights = heights, ys = ys, maxH = maxH, clamped = clamped }'''
assert s2.count(old2) == 1
s2 = s2.replace(old2, new2)
io.open(p2, 'w', encoding='utf-8', newline='\n').write(s2)
print('ok')
