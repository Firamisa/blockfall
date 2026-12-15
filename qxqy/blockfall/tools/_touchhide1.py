import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) V.btnKey：触屏设备上退化成普通按钮（不放键盘提示，也不写键名）
old = '''function V.btnKey(list, x, y, w, h, codeName, label, fn, hex)
  if list == nil then return end
  list[#list + 1] = V.RECT(x, y, w, h, hex or "2a3358", 255, true)'''
new = '''function V.btnKey(list, x, y, w, h, codeName, label, fn, hex)
  if list == nil then return end
  -- ★ 触屏设备上不显示任何键盘键位：直接画成普通按钮
  if V.ui ~= nil and V.ui.touchDevice then
    list[#list + 1] = V.RECT(x, y, w, h, hex or "2a3358", 255, true)
    list[#list + 1] = V.TEXT(x, y, w, h, label, 22, "e8ecff", "Middle")
    list[#list + 1] = V.hot(x, y, w, h, fn)
    return
  end
  list[#list + 1] = V.RECT(x, y, w, h, hex or "2a3358", 255, true)'''
assert s.count(old) == 1
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
