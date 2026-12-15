import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

start = s.index('  -- 预览：两块 3×3 的格子')
end = s.index('  V.ui.menuCtl, V.ui.setCtl = M, S')

new = '''  -- 预览：按当前布局的 cols×rows 摆**正方形**格子（统一池子，只显示用到的格子）
  V.ui.touchPageSlots = {}
  V.ui.touchPageHot = {}
  V.TP_PREV = { gap = 12, maxCell = 150, top = 236, areaH = 470, left = 440, right = 1480, midGap = 56 }
  for _, blk in ipairs({ "L", "R" }) do
    for r = 0, 2 do
      for c = 0, 2 do
        local key = blk .. ":" .. c .. "," .. r
        local bg = V.RECT(0, 0, 10, 10, "1b2245", 235, false)
        local tx = V.TEXT(0, 0, 10, 10, "", 18, "e8ecff", "Middle", 0)
        local hot = V.hot(0, 0, 10, 10, function()
          V.ui.touchSel = { block = blk, col = c, row = r }
          V.refreshTouchPage()
        end)
        V.ui.touchPageSlots[key] = { bg = bg, tx = tx, block = blk, col = c, row = r }
        V.ui.touchPageHot[key] = hot
        TP[#TP + 1] = bg
        TP[#TP + 1] = tx
        TP[#TP + 1] = hot
      end
    end
  end
  V.ui.touchPageLabelL = V.TEXT(440, 712, 520, 30, "左手块", 16, "8f9ac4", "Middle")
  V.ui.touchPageLabelR = V.TEXT(960, 712, 520, 30, "右手块", 16, "8f9ac4", "Middle")
  TP[#TP + 1] = V.ui.touchPageLabelL
  TP[#TP + 1] = V.ui.touchPageLabelR

  -- 动作选择：9 个块（8 个动作 + 空），点一下赋给当前选中的格子
  TP[#TP + 1] = V.TEXT(440, 760, 80, 44, "动作", 16, "8f9ac4", "Left")
  V.ui.touchActChips = {}
  local actOrder = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold", "" }
  local chipW = 118
  for i, act in ipairs(actOrder) do
    local x = 440 + (i - 1) * (chipW + 8)
    local bg = V.RECT(x, 756, chipW, 52, "1b2245", 235, true)
    local label = (act == "") and "空" or (V.TOUCH_LABEL[act] or act)
    local tx = V.TEXT(x, 756, chipW, 52, label, 16, "8f9ac4", "Middle")
    TP[#TP + 1] = bg
    TP[#TP + 1] = tx
    TP[#TP + 1] = V.hot(x, 756, chipW, 52, function()
      local sel = V.ui.touchSel or { block = "L", col = 0, row = 0 }
      V.touchAssign(sel.block, sel.col, sel.row, act)
    end)
    V.ui.touchActChips[i] = { bg = bg, tx = tx, act = act }
  end

  V.ui.touchApplyTx = V.TEXT(440, 818, 1040, 30, "", 16, "ffd23f", "Middle")
  TP[#TP + 1] = V.ui.touchApplyTx
  -- 返回：纯按钮（触屏页不放键盘提示）
  TP[#TP + 1] = V.RECT(800, 860, 320, 64, "2a3358", 255, true)
  TP[#TP + 1] = V.TEXT(800, 860, 320, 64, "返回", 22, "e8ecff", "Middle")
  TP[#TP + 1] = V.hot(800, 860, 320, 64, function() V.enterSettings() end)
  TP[#TP + 1] = V.TEXT(440, 936, 1040, 28,
    "改动会立即作用到运行时的触屏按钮（本局生效）", 14, "5a6488", "Middle")

'''
s = s[:start] + new + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
