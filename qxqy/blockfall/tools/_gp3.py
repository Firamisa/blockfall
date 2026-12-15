import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

old = '''  -- 垃圾行抬升预览 / 阻挡预警（纯规则数据，view 只负责画）
  setBackfire = function(v) backfirePending = math.max(0, math.floor(v or 0)) end,
  garbagePreview = function()
    local pend = math.max(0, math.floor((playerGarbagePending or 0) + (backfirePending or 0)))
    local h = (stackHeight ~= nil) and (stackHeight() or 0) or 0
    return { pend = pend, h = h, danger = (pend > 0) and ((h + pend) >= GARBAGE_WARN_ROWS) or false }
  end,'''
new = '''  -- 垃圾行抬升预览 / 阻挡预警（engine.js drawGarbagePreview / blockWarn 同口径）
  setBackfire = function(v) backfirePending = math.max(0, math.floor(v or 0)) end,
  garbagePreview = function()
    -- G：backfirePending + playerGarbagePending；都为 0 时退回 playerAtk 最老一波
    local G = math.max(0, math.floor(backfirePending or 0)) + math.max(0, math.floor(playerGarbagePending or 0))
    if G == 0 and #playerAtk > 0 then G = math.max(0, math.floor(playerAtk[1] or 0)) end
    local ys, maxH, clamped = {}, 0, false
    for c = 0, COLS - 1 do
      local top = TOT
      for r = 0, TOT - 1 do
        if board[r + 1][c + 1] ~= 0 then top = r; break end
      end
      local h = TOT - top
      if h > maxH then maxH = h end
      local y = VIS_ROWS - h - G          -- 单位：可见行（负数 = 高于可见顶）
      ys[c] = y
      if y < 0 then clamped = true end
    end
    return { G = G, ys = ys, maxH = maxH, clamped = clamped }
  end,'''
assert s.count(old) == 1
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
