import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 在 buildView 之前就探测设备（不然 V.btnKey / 顶栏键位已经建完了）
old = '''    view.hudCache = {}
    view.edgeOn = {}
    V.buildView(r)'''
new = '''    view.hudCache = {}
    view.edgeOn = {}
    -- ★ 设备类型必须在建控件之前确定：触屏设备上不建任何键盘键位提示
    V.ui = V.ui or {}
    do
      local dev = nil
      pcall(function() dev = game.GetDevice() end)
      local isTouch = (dev ~= nil and Enum ~= nil and Enum.Device ~= nil
        and (dev == Enum.Device.Mobile or dev == Enum.Device.MobileController))
      if K.TOUCH_FORCE ~= nil then isTouch = K.TOUCH_FORCE end
      V.ui.touchDevice = isTouch
      print(string.format("DEVICE %s → 触屏=%s", tostring(dev), isTouch and "yes" or "no"))
    end
    V.buildView(r)'''
assert s.count(old) == 1
s = s.replace(old, new)

# 2) 后面那段重复的探测删掉
old2 = '''  V.buildTouch()
  do
    local dev = nil
    pcall(function() dev = game.GetDevice() end)
    local isTouch = (dev ~= nil and Enum ~= nil and Enum.Device ~= nil
      and (dev == Enum.Device.Mobile or dev == Enum.Device.MobileController))
    if K.TOUCH_FORCE ~= nil then isTouch = K.TOUCH_FORCE end
    V.ui.touchDevice = isTouch
    V.showTouch(isTouch and V.ui.screen == "playing")
    print(string.format("TOUCH device=%s 触屏按钮=%s 布局=%s", tostring(dev),
      isTouch and "on" or "off", (V.TOUCH_LAYOUTS[V.ui.touchLayout or 1] or {}).name or "?"))
  end'''
assert s.count(old2) == 1
new2 = '''  V.buildTouch()
  V.showTouch(V.ui.touchDevice and V.ui.screen == "playing")
  print(string.format("TOUCH 触屏按钮=%s 布局=%s",
    V.ui.touchDevice and "on" or "off",
    (V.TOUCH_LAYOUTS[V.ui.touchLayout or 1] or {}).name or "?"))'''
s = s.replace(old2, new2)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
