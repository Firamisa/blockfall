import io

# 1) 规则层 BF 加两个 hook（垃圾预览不需要 view）
p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()
anchor = '  bot = function() return Bot end,'
assert s.count(anchor) == 1
s = s.replace(anchor, anchor + '''
  -- 垃圾行抬升预览 / 阻挡预警（纯规则数据，view 只负责画）
  setBackfire = function(v) backfirePending = math.max(0, math.floor(v or 0)) end,
  garbagePreview = function()
    local pend = math.max(0, math.floor((playerGarbagePending or 0) + (backfirePending or 0)))
    local h = (stackHeight ~= nil) and (stackHeight() or 0) or 0
    return { pend = pend, h = h, danger = (pend > 0) and ((h + pend) >= GARBAGE_WARN_ROWS) or false }
  end,''')
# 规则层需要一个常量（view 里也读 K.GARBAGE_WARN_ROWS，两边同值）
anchor2 = 'VERSUS_PPS_ATK_DELAY_MS = 500'
assert s.count(anchor2) == 1
s = s.replace(anchor2, anchor2 + '\n-- 堆高 + 待抬行数 ≥ 这个值 → 生成区有被占风险（可见 20 行）\nGARBAGE_WARN_ROWS = 18')
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)

# 2) view 里的同名 hook 去掉（避免和规则层重名），只保留 settingText/settingsRow
p2 = 'qxqy/blockfall/_real_view.lua'
s2 = io.open(p2, encoding='utf-8', newline='').read()
old = '''  -- 垃圾行抬升预览 / 阻挡预警（测试用）
  setBackfire = function(v) backfirePending = math.max(0, math.floor(v or 0)) end,
  garbagePreview = function()
    local pend = math.max(0, math.floor((playerGarbagePending or 0) + (backfirePending or 0)))
    local h = (stackHeight ~= nil) and (stackHeight() or 0) or 0
    return { pend = pend, h = h, danger = (pend > 0) and ((h + pend) >= K.GARBAGE_WARN_ROWS) or false }
  end,
'''
assert s2.count(old) == 1
s2 = s2.replace(old, '')
io.open(p2, 'w', encoding='utf-8', newline='\n').write(s2)
print('ok')
