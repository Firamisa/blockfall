import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

start = s.index('  local TP = {}')
end = s.index('  V.ui.menuCtl, V.ui.setCtl = M, S')
new = '''  local TP = {}
  V.ui.touchPageCtl = TP
  TP[#TP + 1] = V.RECT(0, 0, K.DESIGN_W, K.DESIGN_H, "06080f", 235, true)   -- 挡住底层
  TP[#TP + 1] = V.RECT(420, 70, K.DESIGN_W - 840, K.DESIGN_H - 140, "12172e", 255, true)
  TP[#TP + 1] = V.TEXT(0, 88, K.DESIGN_W, 44, "设置 · 触屏按键布局", 28, "e8ecff", "Middle")
  TP[#TP + 1] = V.TEXT(0, 134, K.DESIGN_W, 30, "点格子选中，再点下面的动作；改动立即生效", 16, "5a6488", "Middle")

  -- 预设：4 个可点的块（触屏页不用键盘提示）
  TP[#TP + 1] = V.TEXT(440, 180, 80, 44, "预设", 16, "8f9ac4", "Left")
  V.ui.touchPresetChips = {}
  local prevW, prevGap = 168, 10
  for i = 1, #V.TOUCH_LAYOUTS do
    local x = 520 + (i - 1) * (prevW + prevGap)
    local bg = V.RECT(x, 176, prevW, 52, "1b2245", 235, true)
    local tx = V.TEXT(x, 176, prevW, 52, V.TOUCH_LAYOUTS[i].name, 16, "8f9ac4", "Middle")
    TP[#TP + 1] = bg
    TP[#TP + 1] = tx
    TP[#TP + 1] = V.hot(x, 176, prevW, 52, function()
      V.ui.touchPreset = i
      V.applyTouchPreset(i)
      V.refreshTouchPage()
    end)
    V.ui.touchPresetChips[i] = { bg = bg, tx = tx }
  end

  -- 预览：两块 3×3 的格子（网格布局只用左上 2×2，其余格子隐藏）
  V.ui.touchPageSlots = {}
  local PY = 250
  local PW, PH, PG = 150, 108, 12
  local function makeBlock(name, ox)
    for r = 0, 2 do
      for c = 0, 2 do
        local bg = V.RECT(ox + c * (PW + PG), PY + r * (PH + PG), PW, PH, "1b2245", 235, true)
        local tx = V.TEXT(ox + c * (PW + PG), PY + r * (PH + PG), PW, PH, "", 18, "e8ecff", "Middle")
        local key = name .. ":" .. c .. "," .. r
        V.ui.touchPageSlots[key] = { bg = bg, tx = tx, block = name, col = c, row = r }
        TP[#TP + 1] = bg
        TP[#TP + 1] = tx
        TP[#TP + 1] = V.hot(ox + c * (PW + PG), PY + r * (PH + PG), PW, PH, function()
          V.ui.touchSel = { block = name, col = c, row = r }
          V.refreshTouchPage()
        end)
      end
    end
  end
  makeBlock("L", 520)
  makeBlock("R", 1080)
  TP[#TP + 1] = V.TEXT(520, PY + 372, 474, 28, "左手块", 16, "8f9ac4", "Middle")
  TP[#TP + 1] = V.TEXT(1080, PY + 372, 474, 28, "右手块", 16, "8f9ac4", "Middle")

  -- 动作选择：9 个块（8 个动作 + 空），点一下赋给当前选中的格子
  TP[#TP + 1] = V.TEXT(440, 656, 80, 44, "动作", 16, "8f9ac4", "Left")
  V.ui.touchActChips = {}
  local actOrder = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold", "" }
  local chipW = 118
  for i, act in ipairs(actOrder) do
    local x = 440 + (i - 1) * (chipW + 8)
    local bg = V.RECT(x, 652, chipW, 52, "1b2245", 235, true)
    local label = (act == "") and "空" or (V.TOUCH_LABEL[act] or act)
    local tx = V.TEXT(x, 652, chipW, 52, label, 16, "8f9ac4", "Middle")
    TP[#TP + 1] = bg
    TP[#TP + 1] = tx
    TP[#TP + 1] = V.hot(x, 652, chipW, 52, function()
      local sel = V.ui.touchSel or { block = "L", col = 0, row = 0 }
      V.touchAssign(sel.block, sel.col, sel.row, act)
    end)
    V.ui.touchActChips[i] = { bg = bg, tx = tx, act = act }
  end

  V.ui.touchApplyTx = V.TEXT(440, 716, 1040, 30, "", 16, "ffd23f", "Middle")
  TP[#TP + 1] = V.ui.touchApplyTx
  -- 返回：纯按钮（触屏页不放键盘提示）
  TP[#TP + 1] = V.RECT(800, 772, 320, 68, "2a3358", 255, true)
  TP[#TP + 1] = V.TEXT(800, 772, 320, 68, "返回", 22, "e8ecff", "Middle")
  TP[#TP + 1] = V.hot(800, 772, 320, 68, function() V.enterSettings() end)
  TP[#TP + 1] = V.TEXT(440, 856, 1040, 28,
    "改动会立即作用到运行时的触屏按钮（本局生效）", 14, "5a6488", "Middle")

'''
s = s[:start] + new + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
