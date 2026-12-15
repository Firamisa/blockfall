import io

# 1) 记录几何，供测试断言
p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()
old = '''  if V.ui.touchPageLabelL ~= nil then
    V.place(V.ui.touchPageLabelL, x0, y0 + blockH + 8, blockW, 28)
  end'''
new = '''  V.ui.touchPageGeo = { s = s, x0 = x0, y0 = y0, blockW = blockW, blockH = blockH,
                        totalW = totalW, cols = cols, rows = rows }
  if V.ui.touchPageLabelL ~= nil then
    V.place(V.ui.touchPageLabelL, x0, y0 + blockH + 8, blockW, 28)
  end'''
assert s.count(old) == 1
s = s.replace(old, new)

anchor = '  keymapData = function() return V.KEYMAP, V.PRESETS end,'
assert s.count(anchor) == 1
s = s.replace(anchor, anchor + '''
  touchPageGeo = function() return V.ui.touchPageGeo, V.TP_PREV end,''')
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)

# 2) 测试：正方形 + 不越界
block = '''-- ---------- 7g. 触屏布局页预览：正方形格子 + 不越出面板 ----------
do
  local bad = {}
  for li = 1, 4 do
    BF.touchPreset(li)
    BF.touchPage()
    local g, P = BF.touchPageGeo()
    if g == nil then
      bad[#bad + 1] = "布局" .. li .. " 无几何"
    else
      -- 正方形：格子边长 s 同时用作宽高；两块加中间间隙必须装进面板内
      if g.s <= 0 then bad[#bad + 1] = "布局" .. li .. " 边长<=0" end
      if g.x0 < 420 then bad[#bad + 1] = string.format("布局%d 左越界 x0=%.0f", li, g.x0) end
      if g.x0 + g.totalW > 1500 then
        bad[#bad + 1] = string.format("布局%d 右越界 %.0f", li, g.x0 + g.totalW)
      end
      if g.y0 < 70 then bad[#bad + 1] = string.format("布局%d 上越界 y0=%.0f", li, g.y0) end
      if g.y0 + g.blockH + 8 + 28 > 1010 then
        bad[#bad + 1] = string.format("布局%d 下越界 %.0f", li, g.y0 + g.blockH + 36)
      end
      -- 两块之间不重叠
      if g.blockW * 2 + P.midGap ~= g.totalW then bad[#bad + 1] = "布局" .. li .. " 宽度不自洽" end
    end
  end
  check("触屏布局页：四套布局的预览格子都是正方形且不越界", #bad == 0, table.concat(bad, "; "))
  BF.touchPreset(1)
  BF.nav("settings")
end

'''
p2 = 'qxqy/blockfall/tests/layout_test.lua'
s2 = io.open(p2, encoding='utf-8', newline='').read()
a = '-- ---------- 8. 设置 → 键位 → 返回 → 返回：必须回到「进来时的界面」 ----------'
assert s2.count(a) == 1
s2 = s2.replace(a, block + a)
io.open(p2, 'w', encoding='utf-8', newline='\n').write(s2)
print('ok')
