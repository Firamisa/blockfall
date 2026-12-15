import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# ---- 1) refreshTouchPage / 改动作 / 换预设 逻辑，插在 refreshSettings 之前
anchor = 'function V.refreshSettings()'
assert s.count(anchor) == 1
logic = '''-- ============================================================ 触屏按键布局页
V.TOUCH_ACTS = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold", "" }

-- 该动作是否已经在别的格子里用了（同一动作不能占两个格子）
function V.touchActUsed(map, act, exceptBlock, exceptCell)
  if act == "" then return false end
  for _, blk in ipairs({ "L", "R" }) do
    for cell, a in pairs(map[blk] or {}) do
      if a == act and not (blk == exceptBlock and cell == exceptCell) then return true end
    end
  end
  return false
end

-- 把某个格子的动作往后/往前换一个（跳过已被占用的动作）
function V.touchCycle(block, col, row, dir)
  local map = V.touchActive()
  if map == nil then return end
  -- 复制成自定义映射（第一次编辑时从预设拷一份）
  if V.ui.touchCustom == nil then
    local copy = { L = {}, R = {}, cols = map.cols, rows = map.rows, cross = map.cross }
    for _, blk in ipairs({ "L", "R" }) do
      for cell, a in pairs(map[blk] or {}) do copy[blk][cell] = a end
    end
    V.ui.touchCustom = copy
    map = copy
  end
  local key = col .. "," .. row
  local cur = map[block][key] or ""
  local n = #V.TOUCH_ACTS
  local idx = 0
  for i, a in ipairs(V.TOUCH_ACTS) do if a == cur then idx = i end end
  for _ = 1, n do
    idx = ((idx - 1 + dir) % n) + 1
    local cand = V.TOUCH_ACTS[idx]
    if not V.touchActUsed(map, cand, block, key) then
      if cand == "" then map[block][key] = nil else map[block][key] = cand end
      break
    end
  end
  V.layoutTouch(V.ui.touchLayout)
  V.refreshTouchPage()
end

function V.refreshTouchPage()
  local map = V.touchActive()
  if map == nil or V.ui.touchPageSlots == nil then return end
  local sel = V.ui.touchSel or { block = "L", col = 0, row = 0 }
  V.ui.touchSel = sel
  if V.ui.touchPresetTx ~= nil then
    local L = V.TOUCH_LAYOUTS[V.ui.touchLayout or 1]
    local extra = (V.ui.touchCustom ~= nil) and "（已自定义）" or ""
    pcall(function() V.ui.touchPresetTx.text = (L and L.name or "?") .. extra end)
  end
  for key, slot in pairs(V.ui.touchPageSlots) do
    local inGrid = (slot.col < map.cols and slot.row < map.rows)
    local act = inGrid and (map[slot.block] and map[slot.block][slot.col .. "," .. slot.row]) or nil
    local on = (sel.block == slot.block and sel.col == slot.col and sel.row == slot.row)
    pcall(function() slot.bg:SetVisible(inGrid) end)
    pcall(function() slot.tx:SetVisible(inGrid) end)
    if inGrid then
      pcall(function()
        slot.tx.text = act and (V.TOUCH_LABEL[act] or act) or ""
        slot.tx.fontColor = V.col(act and "e8ecff" or "3a4160")
        slot.bg.imageColor = V.col(on and "1b3a4a" or (act and "1b2245" or "101528"))
      end)
    end
  end
  if V.ui.touchApplyTx ~= nil then
    local act = map[sel.block] and map[sel.block][sel.col .. "," .. sel.row]
    pcall(function()
      V.ui.touchApplyTx.text = string.format("当前格子：%s → %s", (sel.block == "L") and "左手块" or "右手块",
        act and (V.TOUCH_LABEL[act] or act) or "（空）")
      V.ui.touchApplyTx.fontColor = V.col("ffd23f")
    end)
  end
end

'''
s = s.replace(anchor, logic + anchor)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
