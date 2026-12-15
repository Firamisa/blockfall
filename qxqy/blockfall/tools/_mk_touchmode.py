import io

# 1) 加测试钩子：_G.BF_TOUCH_FORCE 可强制触屏
p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()
old = '      if K.TOUCH_FORCE ~= nil then isTouch = K.TOUCH_FORCE end'
new = ('      if K.TOUCH_FORCE ~= nil then isTouch = K.TOUCH_FORCE end\n'
       '      if rawget(_G, "BF_TOUCH_FORCE") ~= nil then isTouch = rawget(_G, "BF_TOUCH_FORCE") end   -- 测试钩子')
assert s.count(old) == 1
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)

# 2) 用 layout_test 的 mock 前导段落生成 touchmode_test
src = io.open('qxqy/blockfall/tests/layout_test.lua', encoding='utf-8', newline='').read().split('\n')
preamble = src[:122]
tail = '''
-- ===== 触屏模式断言 =====
local fails = 0
local function check(name, cond, extra)
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end

check("触屏模式：设备识别为触屏", BF.touchInfo().device == true, tostring(BF.touchInfo().device))
check("触屏模式：顶栏没有键位提示控件", BF.topHintCount() == 0, BF.topHintCount())
check("触屏模式：全 UI 里没有键盘按键提示控件", BF.keyHintCount() == 0, BF.keyHintCount())
check("触屏模式：设置页也没有", BF.keyHintCount("settings") == 0, BF.keyHintCount("settings"))
check("触屏模式：菜单里的「选择模式」提示也没了", (function()
  for _, t in ipairs(BF.textsOn("menu") or {}) do
    if t == "选择模式" then return false end
  end
  return true
end)())
check("触屏模式：触屏按钮已建好（8 个动作）", BF.touchButtonCount() == 8, BF.touchButtonCount())

print(string.format("\\n%d 项失败", fails))
if fails > 0 then os.exit(1) end
'''
io.open('qxqy/blockfall/tests/touchmode_test.lua', 'w', encoding='utf-8', newline='\n').write(
    '\n'.join(['-- 触屏模式回归：强制 BF_TOUCH_FORCE=true 后重跑 OnStart，确认全套 UI 里没有键盘按键提示',
               'BF_TOUCH_FORCE = true', ''] + preamble + [tail]))
print('ok')
