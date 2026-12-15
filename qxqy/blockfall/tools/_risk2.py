import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 把 7.9 场地风险整段从「9. view 之后」搬到「9. view 之前」（否则装配时被截掉）
start = s.index('-- ============================================================ 7.9 场地风险')
end = s.index('_G.BF = {')
block = s[start:end]
s = s[:start] + s[end:]

marker = '-- ============================================================ 9. view'
assert s.count(marker) == 1
s = s.replace(marker, block + marker)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('moved')
