import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 触屏页的键盘/手柄操作
anchor = '''  if V.ui.screen == "keys" then'''
assert s.count(anchor) == 1
handling = '''  if V.ui.screen == "touchpage" then
    local map = V.touchActive()
    local sel = V.ui.touchSel or { block = "L", col = 0, row = 0 }
    V.ui.touchSel = sel
    local cols = map and map.cols or 2
    local rows = map and map.rows or 2
    if act == "left" then
      sel.col = sel.col - 1
      if sel.col < 0 then
        sel.block = (sel.block == "L") and "R" or "L"
        sel.col = cols - 1
      end
    elseif act == "right" then
      sel.col = sel.col + 1
      if sel.col >= cols then
        sel.block = (sel.block == "L") and "R" or "L"
        sel.col = 0
      end
    elseif act == "cw" then
      sel.row = sel.row - 1; if sel.row < 0 then sel.row = rows - 1 end
    elseif act == "soft" then
      sel.row = sel.row + 1; if sel.row >= rows then sel.row = 0 end
    elseif act == "hard" then
      V.touchCycle(sel.block, sel.col, sel.row, 1)
      return true
    elseif act == "flip" then
      V.touchCycle(sel.block, sel.col, sel.row, -1)
      return true
    elseif act == "hold" then
      V.ui.touchPreset = ((V.ui.touchPreset or 1) % #V.TOUCH_LAYOUTS) + 1
      V.applyTouchPreset(V.ui.touchPreset)
      V.refreshTouchPage()
      return true
    elseif act == "pause" then
      V.enterSettings()
      return true
    end
    V.refreshTouchPage()
    return true
  end
  if V.ui.screen == "keys" then'''
s = s.replace(anchor, handling)

# 2) 设置页加「触屏布局」按钮（左侧空位）
anchor2 = '''  V.btnKey(S, 440, 744, 250, 60, "CraftspersonKey22", "导出默认",'''
assert s.count(anchor2) == 1
s = s.replace(anchor2, '''  V.btnKey(S, 180, 744, 250, 60, "CraftspersonKey21", "触屏布局", function()
    V.ui.touchPreset = V.ui.touchLayout or 1
    V.ui.touchSel = { block = "L", col = 0, row = 0 }
    V.showScreen("touchpage")
  end, "2a3358")
''' + anchor2)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
