import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

start = s.index('function fieldRiskTopout()')
end = s.index('-- ============================================================ 9. view')

new = '''function fieldRiskTopout()
  if not (versusMode() or soloBackfireMode() or soloNukeMode()) then return false end
  local g = bwSpawnGarbage()
  -- 0/1 scratch（与 board 一样是 1 基：bd[r+1][c+1]，0 表示空 —— boardFitsOn 依赖这个形状）
  local bd = {}
  for r = 0, TOT - 1 do
    local row, src = {}, board[r + 1]
    for c = 0, COLS - 1 do row[c + 1] = (src and src[c + 1] ~= 0) and 1 or 0 end
    bd[r + 1] = row
  end
  local cleared = 0
  if cur ~= nil then
    local y = cur.y
    while boardFitsOn(bd, cur.type, cur.rot, cur.x, y + 1) do y = y + 1 end
    for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, y)) do
      local c, r = p[1], p[2]
      if r >= 0 and r < TOT and c >= 0 and c < COLS then bd[r + 1][c + 1] = 1 end
    end
    local full = {}
    for r = 1, TOT do
      local ok = true
      for c = 1, COLS do if bd[r][c] == 0 then ok = false; break end end
      if ok then full[#full + 1] = r end
    end
    cleared = #full
    if cleared > 0 then
      local set = {}
      for _, r in ipairs(full) do set[r] = true end
      local nbd = makeBoard()
      local wr = TOT
      for r = TOT, 1, -1 do
        if not set[r] then
          for c = 1, COLS do nbd[wr][c] = bd[r][c] end
          wr = wr - 1
        end
      end
      bd = {}
      for r = 1, TOT do
        local row = {}
        for c = 1, COLS do row[c] = (nbd[r][c] ~= 0) and 1 or 0 end
        bd[r] = row
      end
    end
  end
  -- 0 消行才吃垃圾：整体抬 g 行；有方块被顶出 → 直接算顶出
  if cleared == 0 and g > 0 then
    for r = 1, g do
      for c = 1, COLS do if bd[r][c] ~= 0 then return true end end
    end
    local nb = {}
    for r = 1, TOT do
      local row = {}
      for c = 1, COLS do
        if r <= g then row[c] = 1
        else row[c] = bd[r - g][c] end
      end
      nb[r] = row
    end
    bd = nb
  end
  -- 下一块能否在标准生成位放下（up = 0..SPAWN_UP，与引擎 bwSpawnFits 同口径）
  local nt = queue[1]
  if nt == nil then return false end
  return findSpawnSpotOn(bd, nt, 0) == nil
end

'''
s = s[:start] + new + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
