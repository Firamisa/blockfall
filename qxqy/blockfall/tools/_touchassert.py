import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

anchor = '''  touchCycle = function(block, col, row, dir) V.touchCycle(block, col, row, dir) end,'''
assert s.count(anchor) == 1
new = anchor + '''
  touchAssign = function(block, col, row, act) V.touchAssign(block, col, row, act) end,
  -- 触屏页里绝不该出现「键盘按键提示」控件（用户明确要求过）
  touchPageHasKeyHint = function()
    local list = V.ui.touchPageCtl
    if list == nil then return false end
    for i = 1, #list do
      local c = list[i]
      if c ~= nil and c.prefab == K.KEYHINT_PREFAB then return true end
    end
    return false
  end,'''
s = s.replace(anchor, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
