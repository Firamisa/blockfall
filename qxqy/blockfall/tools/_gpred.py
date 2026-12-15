import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 红色规则改成原版 gpFieldRed：用 fieldRiskTopout()（不是 clamped、不是 maxH+G）
old = '''  local dangerSpawn = false
  if m ~= nil and (m.maxH + m.G) >= K.BW_DANGER_ROWS then dangerSpawn = true end
  local red = (m ~= nil) and (m.clamped or dangerSpawn) or false'''
new = '''  local dangerSpawn = false
  if m ~= nil and (m.maxH + m.G) >= K.BW_DANGER_ROWS then dangerSpawn = true end
  -- ★ 变红规则对齐 engine.js gpFieldRed()：不是「折线超出可见顶」，而是
  --   「当前块硬降锁定 + 吃这一波垃圾后，下一块放不下」——由 fieldRiskTopout() 算。
  local red = false
  if m ~= nil and fieldRiskTopout ~= nil then red = fieldRiskTopout() and true or false end'''
assert s.count(old) == 1
s = s.replace(old, new)

# 2) 阶梯线对齐到格子网格：水平段铺满整格（不留内缩），竖线居中在列边界并两端各延 1px
old2 = '''  for c = 0, COLS - 1 do
    local y = m and m.ys[c] or K.BOARD_Y
    local x = K.BOARD_X + c * K.CELL
    local dash = math.max(4, math.floor(K.CELL * 0.42))
    put(x + 2, y - 1, dash, 2)                       -- 左短划
    put(x + K.CELL - dash - 2, y - 1, dash, 2)       -- 右短划
  end
  for c = 0, COLS - 2 do
    local y0 = m and m.ys[c] or K.BOARD_Y
    local y1 = m and m.ys[c + 1] or K.BOARD_Y
    local top, bot = math.min(y0, y1), math.max(y0, y1)
    put(K.BOARD_X + (c + 1) * K.CELL - 1, top, 2, math.max(2, bot - top))
  end'''
new2 = '''  -- 水平段：每格画 2 段短划，左右边缘各对齐到格子边界（不内缩，避免看着错位）
  for c = 0, COLS - 1 do
    local y = (m and m.ys[c] or K.BOARD_Y) - 1          -- 2px 线以 y 为中心
    local x = K.BOARD_X + c * K.CELL
    local dash = math.max(4, math.floor((K.CELL - 2) / 2))
    put(x, y, dash, 2)                                  -- 贴左边界
    put(x + K.CELL - dash, y, dash, 2)                  -- 贴右边界
  end
  -- 竖线：居中在列边界（x-1），上下各延 1px 与水平段接缝对齐
  for c = 0, COLS - 2 do
    local y0 = m and m.ys[c] or K.BOARD_Y
    local y1 = m and m.ys[c + 1] or K.BOARD_Y
    local top, bot = math.min(y0, y1), math.max(y0, y1)
    put(K.BOARD_X + (c + 1) * K.CELL - 1, top + 1, 2, math.max(2, bot - top))
  end'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
