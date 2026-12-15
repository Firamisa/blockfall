import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) buildKeyHints：触屏设备干脆不建顶栏键位提示
old = '''function V.buildKeyHints(r)
  V.ui.topHint = {}
  for i, h in ipairs(V.TOPHINTS) do'''
new = '''function V.buildKeyHints(r)
  V.ui.topHint = {}
  -- ★ 触屏设备：顶栏那 8 组键盘键位提示毫无意义，直接不建（连控件都省了）
  if V.ui ~= nil and V.ui.touchDevice then
    V.ui.topHint = nil
    print("KEYHINT 顶栏跳过（触屏设备）")
    return
  end
  for i, h in ipairs(V.TOPHINTS) do'''
assert s.count(old) == 1
s = s.replace(old, new)

# 2) syncKeyHints / layoutTopHints 在无 topHint 时要安全返回
old2 = '''function V.layoutTopHints()
  if V.ui == nil or V.ui.topHint == nil then return end'''
assert s.count(old2) == 1

# 3) 菜单里的「选择模式」键盘提示（◀▶ 按键提示 + 文字）与设置页的键位提示：
#    统一用一个开关 V.ui.touchDevice 控制
old3 = '''  V.kh(M, gridX + 16, gridBottom + 168, 58, 42, "CraftspersonKey36")
  V.kh(M, gridX + 82, gridBottom + 168, 58, 42, "CraftspersonKey37")
  M[#M + 1] = V.TEXT(gridX + 152, gridBottom + 168, 120, 42, "选择模式", 16, "5a6488", "Left")'''
assert s.count(old3) == 1
new3 = '''  if not (V.ui ~= nil and V.ui.touchDevice) then
    V.kh(M, gridX + 16, gridBottom + 168, 58, 42, "CraftspersonKey36")
    V.kh(M, gridX + 82, gridBottom + 168, 58, 42, "CraftspersonKey37")
    M[#M + 1] = V.TEXT(gridX + 152, gridBottom + 168, 120, 42, "选择模式", 16, "5a6488", "Left")
  end'''
s = s.replace(old3, new3)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
