import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

anchor = '''  touchPageHasKeyHint = function()'''
assert s.count(anchor) == 1
hooks = '''  -- 触屏模式断言用：各类键位提示控件的数量 / 某屏上的文字
  topHintCount = function() return (V.ui.topHint ~= nil) and #V.ui.topHint or 0 end,
  keyHintCount = function(which)
    local lists = { menu = V.ui.menuCtl, settings = V.ui.setCtl, keys = V.ui.keysCtl,
                    touchpage = V.ui.touchPageCtl }
    local function countIn(list)
      local n = 0
      if list == nil then return 0 end
      for i = 1, #list do
        local c = list[i]
        if c ~= nil and c.prefab == K.KEYHINT_PREFAB then n = n + 1 end
      end
      return n
    end
    if which == nil then
      local n = 0
      for _, l in pairs(lists) do n = n + countIn(l) end
      return n
    end
    return countIn(lists[which])
  end,
  textsOn = function(which)
    local list = ({ menu = V.ui.menuCtl, settings = V.ui.setCtl, keys = V.ui.keysCtl,
                    touchpage = V.ui.touchPageCtl })[which]
    local out = {}
    if list == nil then return out end
    for i = 1, #list do
      local c = list[i]
      if c ~= nil and type(c.text) == "string" then out[#out + 1] = c.text end
    end
    return out
  end,
  touchButtonCount = function()
    local n = 0
    for _ in pairs(V.ui.touch or {}) do n = n + 1 end
    return n
  end,
''' + anchor
s = s.replace(anchor, hooks)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
