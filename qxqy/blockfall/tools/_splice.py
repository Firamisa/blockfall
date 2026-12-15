import io

block = io.open('qxqy/blockfall/tools/_touchblock.lua', encoding='utf-8', newline='').read()
p = 'qxqy/blockfall/tests/layout_test.lua'
s = io.open(p, encoding='utf-8', newline='').read()
anchor = '-- ---------- 8. 设置 → 键位 → 返回 → 返回：必须回到「进来时的界面」 ----------'
assert s.count(anchor) == 1
s = s.replace(anchor, block + anchor)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
