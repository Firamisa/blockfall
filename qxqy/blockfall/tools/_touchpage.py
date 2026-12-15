import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

anchor = '''  V.ui.menuCtl, V.ui.setCtl = M, S
  -- 触屏按钮（移动端才显示）：先建好，按设备类型决定是否显示'''
assert s.count(anchor) == 1

page = '''  -- ---------------------------------------------------------------- 触屏按键布局页
  -- 独立一页：切预设 / 选格子 / 改该格子的动作 / 可视化预览（预览就是运行时那套按钮，位置一致）
  local TP = {}
  V.ui.touchPageCtl = TP
  TP[#TP + 1] = V.RECT(0, 0, K.DESIGN_W, K.DESIGN_H, "06080f", 235, true)   -- 挡住底层
  TP[#TP + 1] = V.RECT(420, 70, K.DESIGN_W - 840, K.DESIGN_H - 140, "12172e", 255, true)
  TP[#TP + 1] = V.TEXT(0, 92, K.DESIGN_W, 44, "设置 · 触屏按键布局", 28, "e8ecff", "Middle")
  -- 预设行
  TP[#TP + 1] = V.TEXT(560, 152, 120, 40, "预设", 18, "8f9ac4", "Left")
  V.ui.touchPresetTx = V.TEXT(700, 152, 320, 40, "", 18, "2ee6f6", "Left")
  TP[#TP + 1] = V.ui.touchPresetTx
  TP[#TP + 1] = V.hot(560, 148, 480, 48, function()
    V.ui.touchPreset = ((V.ui.touchPreset or 1) % #V.TOUCH_LAYOUTS) + 1
    V.ui.touchCustom = nil
    V.applyTouchPreset(V.ui.touchPreset)
    V.refreshTouchPage()
  end)
  -- 说明
  TP[#TP + 1] = V.TEXT(480, 200, 960, 30,
    "← → ↑ ↓ 选格子 · 空格 换动作 · 暂存(或 H) 换预设 · Esc 返回", 14, "5a6488", "Middle")
  -- 预览：两块 2x2（十字键是 3x3）占位，按运行时同样的相对位置摆
  V.ui.touchPageSlots = {}
  local PX, PY = 620, 250
  local PW, PH, PG = 150, 110, 14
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
  makeBlock("L", 560)
  makeBlock("R", 1120)
  TP[#TP + 1] = V.TEXT(560, PY + 380, 460, 30, "左手块", 16, "8f9ac4", "Middle")
  TP[#TP + 1] = V.TEXT(1120, PY + 380, 460, 30, "右手块", 16, "8f9ac4", "Middle")
  -- 底部按钮：应用 / 返回
  V.ui.touchApplyTx = V.TEXT(560, 700, 460, 34, "", 16, "ffd23f", "Middle")
  TP[#TP + 1] = V.ui.touchApplyTx
  V.btnKey(TP, 700, 760, 250, 64, "JumpKey", "返回", function() V.enterSettings() end)
  TP[#TP + 1] = V.TEXT(700, 838, 520, 30,
    "改动会立即作用到运行时的触屏按钮（本局生效）", 14, "5a6488", "Middle")

  V.ui.menuCtl, V.ui.setCtl = M, S
  -- 触屏按钮（移动端才显示）：先建好，按设备类型决定是否显示'''

s = s.replace(anchor, page)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
