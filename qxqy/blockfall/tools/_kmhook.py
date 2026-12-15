import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

anchor = '''  topHintCount = function()'''
assert s.count(anchor) == 1
hooks = '''  keymap = function() return V.KEYMAP, V.PRESETS end,
''' + anchor
s = s.replace(anchor, hooks)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
