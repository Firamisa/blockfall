import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) syncTopHints 在 topHint 为 nil（触屏）时安全返回
old = '''function V.syncTopHints()
  if V.ui == nil then return end'''
new = '''function V.syncTopHints()
  if V.ui == nil then return end
  if V.ui.topHint == nil then return end   -- 触屏设备没建顶栏提示'''
assert s.count(old) == 1
s = s.replace(old, new)

# 2) 键位页（keys）在触屏设备上不建，设置页也不放「键位设置」按钮
old2 = '''  V.btnKey(S, 700, 744, 250, 60, "InteractKey", "键位设置", function() V.ui.krow = 1; V.showScreen("keys") end)'''
assert s.count(old2) == 1
new2 = '''  if not (V.ui ~= nil and V.ui.touchDevice) then
    V.btnKey(S, 700, 744, 250, 60, "InteractKey", "键位设置", function() V.ui.krow = 1; V.showScreen("keys") end)
  end'''
s = s.replace(old2, new2)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
