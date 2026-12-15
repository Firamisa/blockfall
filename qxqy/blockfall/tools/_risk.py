import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 在 BF 之前插入「场地风险」实现（engine.js bwFieldRisk / gpFieldRed 同口径）
anchor = '_G.BF = {'
assert s.count(anchor) == 1
impl = '''-- ============================================================ 7.9 场地风险（引擎 blockWarn ③）
-- 原版 gpFieldRed(side) → bwFieldRisk(...).topout：
--   ① 当前块从当前位置硬降到最低 → 原地锁定；
--   ② 消掉满行并塌陷；
--   ③ 消了 ≥1 行 → 不吃垃圾、不抬升；0 消行 → 加上「下一块出场前真正会吃到的行数」
--      （backfirePending + playerGarbagePending + playerAtk[0]；抬升把方块顶出也算顶出）；
--   ④ 再看下一块（queue[0]）能不能在标准生成位放下。
local function bwSpawnGarbage()
  if not (versusMode() or soloBackfireMode() or soloNukeMode()) then return 0 end
  local g = math.max(0, backfirePending | 0) + math.max(0, playerGarbagePending | 0)
  if #playerAtk > 0 then g = g + math.max(0, playerAtk[1] | 0) end
  return g
end

function fieldRiskTopout()
  if not (versusMode() or soloBackfireMode() or soloNukeMode()) then return false end
  local g = bwSpawnGarbage()
  -- 0/1 scratch（只关心占用）
  local bd = {}
  for r = 0, TOT - 1 do
    local row, src = {}, board[r + 1]
    for c = 0, COLS - 1 do row[c] = (src and src[c + 1] ~= 0) and 1 or 0 end
    bd[r] = row
  end
  local cleared = 0
  if cur ~= nil then
    local y = cur.y
    while boardFitsOn(bd, cur.type, cur.rot, cur.x, y + 1) do y = y + 1 end
    for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, y)) do
      local c, r = p[1], p[2]
      if r >= 0 and r < TOT and c >= 0 and c < COLS then bd[r][c] = 1 end
    end
    -- 找满行
    local full = {}
    for r = 0, TOT - 1 do
      local ok = true
      for c = 0, COLS - 1 do if bd[r][c] == 0 then ok = false; break end end
      if ok then full[#full + 1] = r end
    end
    cleared = #full
    if cleared > 0 then
      -- 塌陷：把非满行按原顺序从底部重排
      local set = {}
      for _, r in ipairs(full) do set[r] = true end
      local nbd = makeBoard()
      local wr = TOT - 1
      for r = TOT - 1, 0, -1 do
        if not set[r] then
          for c = 0, COLS - 1 do nbd[wr + 1][c + 1] = bd[r][c] end
          wr = wr - 1
        end
      end
      bd = {}
      for r = 0, TOT - 1 do
        local row = {}
        for c = 0, COLS - 1 do row[c] = (nbd[r + 1][c + 1] ~= 0) and 1 or 0 end
        bd[r] = row
      end
    end
  end
  -- 0 消行才吃垃圾：抬 g 行（同一波形整体上移，顶出即 topout）
  if cleared == 0 and g > 0 then
    for c = 0, COLS - 1 do
      for r = 0, g - 1 do
        if bd[r][c] ~= 0 then return true end   -- 抬升把方块顶出
      end
    end
    local nb = {}
    for r = 0, TOT - 1 do
      local row = {}
      local src = r + g
      for c = 0, COLS - 1 do
        if r < g then
          row[c] = 1                            -- 垃圾行（缺口列不影响「能否放下」的判定）
        elseif src < TOT then
          row[c] = bd[src][c]
        else
          row[c] = 0
        end
      end
      nb[r] = row
    end
    bd = nb
  end
  -- 下一块能否在标准生成位放下（up = 0..SPAWN_UP）
  local nt = queue[1]
  if nt == nil then return false end
  return findSpawnSpotOn(bd, nt, 0) == nil
end

''' + anchor
s = s.replace(anchor, impl)

# BF 暴露
anchor2 = '  setBackfire = function(v) backfirePending = math.max(0, math.floor(v or 0)) end,'
assert s.count(anchor2) == 1
s = s.replace(anchor2, anchor2 + '\n  fieldRisk = function() return fieldRiskTopout() end,')
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
