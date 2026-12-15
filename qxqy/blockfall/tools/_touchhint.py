import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

old = '''  V.hintLine(S, 158, {
    { code = "CraftspersonKey36", w = 58 },
    { code = "CraftspersonKey37", w = 58 },
    { text = "选择", tw = 60 },
    { code = "CraftspersonKey38", w = 58 },
    { code = "CraftspersonKey39", w = 58 },
    { text = "调整", tw = 60 },
  }, 40)'''
assert s.count(old) == 1
new = '''  if not (V.ui ~= nil and V.ui.touchDevice) then
    V.hintLine(S, 158, {
      { code = "CraftspersonKey36", w = 58 },
      { code = "CraftspersonKey37", w = 58 },
      { text = "选择", tw = 60 },
      { code = "CraftspersonKey38", w = 58 },
      { code = "CraftspersonKey39", w = 58 },
      { text = "调整", tw = 60 },
    }, 40)
  else
    -- 触屏设备：改成一句人话（不出现任何键名）
    S[#S + 1] = V.TEXT(420, 158, K.DESIGN_W - 840, 44, "点每行右侧的箭头调整", 16, "5a6488", "Middle")
  end'''
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
