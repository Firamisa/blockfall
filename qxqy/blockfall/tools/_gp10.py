import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 关键 bug：刷新 key 没包含 red → 危险解除后红框不会消失
old = '''  local key = m and (tostring(m.G) .. "|" .. tostring(m.clamped) .. "|" .. tostring(dangerSpawn)) or "off"'''
new = '''  -- ★ key 必须包含 red：否则「危险解除」时状态没变化（G/clamped/danger 都没变）→ 红框一直留着
  local key = m and (tostring(m.G) .. "|" .. tostring(m.clamped) .. "|" .. tostring(dangerSpawn)
    .. "|" .. tostring(red)) or "off"'''
assert s.count(old) == 1
s = s.replace(old, new)

# 2) 竖向短划按格子对齐：每个跨过的格子画一段（占该格上半，线与空隙等长）
old2 = '''    local bx = K.BOARD_X + (c + 1) * K.CELL - lineW / 2
    -- 竖向：以「短划 = 空隙 = eighths」铺满 top..bot，最多 K.GP_VSEG 段
    local span = bot - top
    local n = 0
    local y = top + eighths * 0.5
    while y + eighths <= bot + 0.5 and n < K.GP_VSEG do
      put(bx, y, lineW, eighths)
      y = y + eighths * 2
      n = n + 1
    end'''
new2 = '''    local bx = K.BOARD_X + (c + 1) * K.CELL - lineW / 2
    -- 竖向：按**格子对齐**——每个跨过的格子画一段（占该格上半，短划 = 空隙 = CELL/2）
    local kStart = math.max(0, math.floor((top - K.ROW0_Y) / K.CELL + 0.999))
    local kEnd = math.min(19, math.floor((bot - K.ROW0_Y) / K.CELL))
    local n = 0
    for k = kStart, kEnd do
      if n >= K.GP_VSEG then break end
      local cy = K.ROW0_Y + k * K.CELL
      local dTop = math.max(cy, top)
      local dBot = math.min(cy + K.CELL * 0.5, bot)
      if dBot - dTop >= 2 then
        put(bx, dTop, lineW, dBot - dTop)
        n = n + 1
      end
    end'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

# 3) 竖向池子按「每个边界最多跨 8 格」分配
s = s.replace('  K.GP_VSEG = 6            -- 竖向每个边界最多 6 段', '  K.GP_VSEG = 8            -- 竖向每个边界最多 8 段（跨 8 格）')

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
