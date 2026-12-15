import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 控件池：每列 4 段短划（10 列 = 40）+ 9 条竖向连接 = 49
old = '''  view.gpSeg = {}
  for i = 1, 10 * 2 + 9 do
    view.gpSeg[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 4, 2, "80848c", 235, false)
  end'''
new = '''  view.gpSeg = {}
  K.GP_DASH_N = 4          -- 每格 4 段短划（线与空隙等长）
  for i = 1, COLS * K.GP_DASH_N + (COLS - 1) do
    view.gpSeg[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 4, 2, "80848c", 235, false)
  end'''
assert s.count(old) == 1
s = s.replace(old, new)

# 2) 重写绘制：从场地底边往上算（场地是 20.5 行，从顶算会差半格）
start = s.index('  -- 阶梯虚线：每列 2 段短划 + 列间竖直连接')
end = s.index('  -- 生成位危险块（预测生成位')
new_draw = '''  -- 阶梯虚线：每格 4 段短划（短划长度 = 空隙长度），列间用竖向短划连接。
  -- ★ y 从**场地底边**往上算：(h + G) 行 => 新堆顶的上边缘。
  --   场地是 20.5 行（K.BOARD_H），按「20 行」从顶算会差半格，看起来像画在行的中间。
  local lineW = 3
  local hex = red and "eb465a" or "80848c"
  local idx = 0
  local function put(x, y, w, h)
    idx = idx + 1
    local ctl = view.gpSeg[idx]
    if ctl ~= nil then
      if m ~= nil then
        V.place(ctl, x, y, w, h)
        pcall(function() ctl.imageColor = V.col(hex, 235); ctl:SetVisible(true) end)
      else
        pcall(function() ctl:SetVisible(false) end)
      end
    end
  end
  local nDash = K.GP_DASH_N
  local slot = K.CELL / (nDash * 2 - 1)      -- 短划与空隙等长：nDash 段划 + (nDash-1) 个空隙
  for c = 0, COLS - 1 do
    local yTop = m and (K.BOARD_Y + K.BOARD_H - ((m.heights[c] or 0) + m.G) * K.CELL) or K.BOARD_Y
    local x = K.BOARD_X + c * K.CELL
    for k = 0, nDash - 1 do
      put(x + k * slot * 2, yTop - math.floor(lineW / 2), slot, lineW)
    end
  end
  for c = 0, COLS - 2 do
    local y0 = m and (K.BOARD_Y + K.BOARD_H - ((m.heights[c] or 0) + m.G) * K.CELL) or K.BOARD_Y
    local y1 = m and (K.BOARD_Y + K.BOARD_H - ((m.heights[c + 1] or 0) + m.G) * K.CELL) or K.BOARD_Y
    local top, bot = math.min(y0, y1), math.max(y0, y1)
    local bx = K.BOARD_X + (c + 1) * K.CELL - math.floor(lineW / 2)
    -- 竖向也用短划（等长空隙），段数按高度自适应，最多 8 段
    local span = bot - top
    if span <= lineW then
      put(bx, top, lineW, math.max(lineW, span))
    else
      local segs = math.min(8, math.max(1, math.floor(span / (lineW * 2))))
      local segH = span / (segs * 2 - 1)
      for k = 0, segs - 1 do
        put(bx, top + k * segH * 2, lineW, math.max(lineW, segH))
      end
    end
  end
  for i = idx + 1, #view.gpSeg do
    local ctl = view.gpSeg[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end

'''
s = s[:start] + new_draw + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
