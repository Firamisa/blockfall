import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

old = '''  touchSet = function(idx) V.ui.touchDevice = true; V.ui.touchLayout = idx; V.layoutTouch(idx) end,'''
assert s.count(old) == 1

new = '''  touchSet = function(idx) V.ui.touchDevice = true; V.ui.touchLayout = idx; V.layoutTouch(idx) end,
  touchPage = function()
    V.ui.touchSel = { block = "L", col = 0, row = 0 }
    V.ui.touchPreset = V.ui.touchLayout or 1
    V.showScreen("touchpage")
  end,
  touchCycle = function(block, col, row, dir) V.touchCycle(block, col, row, dir) end,
  touchMapAt = function(block, col, row)
    local m = V.touchActive()
    if m == nil or m[block] == nil then return nil end
    return m[block][col .. "," .. row]
  end,
  touchPreset = function(idx)
    V.ui.touchPreset = idx
    V.applyTouchPreset(idx)
    V.refreshTouchPage()
  end,
  touchScreen = function() return V.ui.screen end,'''

s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
