import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 新增 touchAssign（直接把某动作指派给某格子；已占用则交换）
anchor = '''-- 把某个格子的动作往后/往前换一个（跳过已被占用的动作）'''
assert s.count(anchor) == 1
logic = '''-- 把指定动作指派给某格子：动作已被别的格子占用时，两个格子互换
function V.touchAssign(block, col, row, act)
  local map = V.touchActive()
  if map == nil then return end
  if V.ui.touchCustom == nil then
    local copy = { L = {}, R = {}, cols = map.cols, rows = map.rows, cross = map.cross }
    for _, blk in ipairs({ "L", "R" }) do
      for cell, a in pairs(map[blk] or {}) do copy[blk][cell] = a end
    end
    V.ui.touchCustom = copy
    map = copy
  end
  local key = col .. "," .. row
  local old = map[block][key]
  if act == "" then
    map[block][key] = nil
  else
    -- 该动作现在在哪一格？
    local fromBlock, fromKey = nil, nil
    for _, blk in ipairs({ "L", "R" }) do
      for cell, a in pairs(map[blk] or {}) do
        if a == act and not (blk == block and cell == key) then
          fromBlock, fromKey = blk, cell
        end
      end
    end
    if fromBlock ~= nil then
      -- 互换：对方拿到原来的动作（可能是空）
      if old == nil then map[fromBlock][fromKey] = nil else map[fromBlock][fromKey] = old end
    end
    map[block][key] = act
  end
  V.layoutTouch(V.ui.touchLayout)
  V.refreshTouchPage()
end

''' + anchor
s = s.replace(anchor, logic)

# 2) refreshTouchPage 里补：预设 chip 高亮 + 动作 chip 高亮
old2 = '''  if V.ui.touchApplyTx ~= nil then'''
new2 = '''  -- 预设 chip 高亮
  for i, chip in ipairs(V.ui.touchPresetChips or {}) do
    local on = (V.ui.touchLayout == i)
    pcall(function() chip.bg.imageColor = V.col(on and "1b3a4a" or "1b2245") end)
    pcall(function() chip.tx.fontColor = V.col(on and "2ee6f6" or "8f9ac4") end)
  end
  -- 动作 chip 高亮（当前格子正在用的那个 + 已被占用的置灰）
  local curAct = map[sel.block] and map[sel.block][sel.col .. "," .. sel.row]
  for _, chip in ipairs(V.ui.touchActChips or {}) do
    local isCur = (chip.act == (curAct or ""))
    local used = (chip.act ~= "") and V.touchActUsed(map, chip.act, nil, nil)
    pcall(function()
      chip.bg.imageColor = V.col(isCur and "1b3a4a" or "1b2245")
      chip.tx.fontColor = V.col(isCur and "2ee6f6" or (used and "5a6488" or "8f9ac4"))
    end)
  end
  if V.ui.touchApplyTx ~= nil then'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
