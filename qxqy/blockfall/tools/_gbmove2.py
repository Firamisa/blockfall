import io

# 设置项断言移到 layout_test（那里加载了 view）
p = 'qxqy/blockfall/tests/garbage_test.lua'
s = io.open(p, encoding='utf-8', newline='').read()
start = s.index('-- 设置页「反噬上限」单位应为「行」')
end = s.index('print(string.format("\\n%d 项失败", fails))')
s = s[:start] + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)

# layout_test 里加
block = '''-- ---------- 7h. 设置页：反噬上限单位「行」/ 不再有触屏布局行 / 存档说明 ----------
do
  BF.nav("settings")
  local row = BF.settingsRow("bfCap")
  check("设置项：反噬上限行存在", row ~= nil, row)
  local txt = row ~= nil and BF.settingText(row) or nil
  check("设置项：反噬上限单位是「行」（不是「次」）",
    txt ~= nil and txt:find("行") ~= nil and txt:find("次") == nil, tostring(txt))
  check("设置项：设置页不再有触屏布局行（只在独立页面设置）", BF.settingsRow("touchLayout") == nil)
  local found = false
  for _, t in ipairs(BF.textsOn("settings") or {}) do
    if tostring(t):find("Lv.4") ~= nil then found = true end
  end
  check("设置项：存档提示下方有「作者达到奇匠 Lv.4 前…」说明", found)
end

'''
p2 = 'qxqy/blockfall/tests/layout_test.lua'
s2 = io.open(p2, encoding='utf-8', newline='').read()
a = '-- ---------- 8. 设置 → 键位 → 返回 → 返回：必须回到「进来时的界面」 ----------'
assert s2.count(a) == 1
s2 = s2.replace(a, block + a)
io.open(p2, 'w', encoding='utf-8', newline='\n').write(s2)
print('ok')
