import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

anchor = '  touchPageGeo = function() return V.ui.touchPageGeo, V.TP_PREV end,'
assert s.count(anchor) == 1
s = s.replace(anchor, anchor + '''
  -- 垃圾行抬升预览 / 阻挡预警（测试用）
  setBackfire = function(v) backfirePending = math.max(0, math.floor(v or 0)) end,
  garbagePreview = function()
    local pend = math.max(0, math.floor((playerGarbagePending or 0) + (backfirePending or 0)))
    local h = (stackHeight ~= nil) and (stackHeight() or 0) or 0
    return { pend = pend, h = h, danger = (pend > 0) and ((h + pend) >= K.GARBAGE_WARN_ROWS) or false }
  end,
  settingText = function(i)
    local v = V.ui.rowVal and V.ui.rowVal[i]
    return v ~= nil and v.text or nil
  end,
  settingsRow = function(key)
    for i, r in ipairs(V.ROWS) do if r.key == key then return i end end
    return nil
  end,''')
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
