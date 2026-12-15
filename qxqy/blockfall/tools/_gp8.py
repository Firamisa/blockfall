import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 控件池：横向每格 5 段；竖向每个边界最多 6 段
old = '''  K.GP_VSEG = 3            -- 竖向连接最多 3 段（控件池要按最坏情况分配，否则会被截断）
  for i = 1, COLS * K.GP_DASH_N + (COLS - 1) * K.GP_VSEG do'''
new = '''  K.GP_DASH_N = 5          -- 横向每格 5 段短划（"- - - - -"）
  K.GP_VSEG = 6            -- 竖向每个边界最多 6 段
  for i = 1, COLS * K.GP_DASH_N + (COLS - 1) * K.GP_VSEG do'''
assert s.count(old) == 1
s = s.replace(old, new)
s = s.replace('''  K.GP_DASH_N = 4          -- 每格 4 段短划（线与空隙等长）
''', '')

# 2) 重写绘制：横向 5 段/格；竖向按短划长度等距铺（不再一根拉到底）
start = s.index('  local lineW = 3\n  local hex = red and "eb465a" or "80848c"')
end = s.index('  -- 生成位危险块（预测生成位')
new_draw = '''  local lineW = 2
  local hex = red and "eb465a" or "80848c"
  local idx = 0
  local function put(x, y, w, h)
    idx = idx + 1
    local ctl = view.gpSeg[idx]
    if ctl ~= nil then
      if m ~= nil then
        V.place(ctl, math.floor(x), math.floor(y), math.max(2, math.floor(w)), math.max(2, math.floor(h)))
        pcall(function() ctl.imageColor = V.col(hex, 235); ctl:SetVisible(true) end)
      else
        pcall(function() ctl:SetVisible(false) end)
      end
    end
  end
  local nDash = K.GP_DASH_N
  local slot = K.CELL / (nDash * 2 - 1)      -- 短划 = 空隙 = slot
  local eighths = K.CELL / 9                 -- 竖向短划长度（与横向同量级）
  -- 每列顶部（行边界）：从可见区第 0 行的上边缘算
  local function colTop(c)
    if m == nil then return K.ROW0_Y end
    return K.ROW0_Y + (20 - ((m.heights[c] or 0) + m.G)) * K.CELL
  end
  for c = 0, COLS - 1 do
    local y = colTop(c)
    local x = K.BOARD_X + c * K.CELL
    for k = 0, nDash - 1 do
      put(x + k * slot * 2, y - lineW / 2, slot, lineW)
    end
  end
  for c = 0, COLS - 2 do
    local y0, y1 = colTop(c), colTop(c + 1)
    local top, bot = math.min(y0, y1), math.max(y0, y1)
    local bx = K.BOARD_X + (c + 1) * K.CELL - lineW / 2
    -- 竖向：以「短划 = 空隙 = eighths」铺满 top..bot，最多 K.GP_VSEG 段
    local span = bot - top
    local n = 0
    local y = top + eighths * 0.5
    while y + eighths <= bot + 0.5 and n < K.GP_VSEG do
      put(bx, y, lineW, eighths)
      y = y + eighths * 2
      n = n + 1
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
