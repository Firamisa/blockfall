import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# (a) 反噬上限单位改成「行」
old = '''  { key = "bfCap", label = "反噬上限", count = true, min = 8, max = 20 },
  { key = "touchLayout", label = "触屏布局", touchSel = true },'''
new = '''  { key = "bfCap", label = "反噬上限", count = true, min = 8, max = 20, unit = "行" },'''
assert s.count(old) == 1
s = s.replace(old, new)

# (b) refreshSettings 用行自带的单位
old2 = '''      elseif r.count then
        val = tostring(tune[r.key] or 0) .. " 次"'''
new2 = '''      elseif r.count then
        val = tostring(tune[r.key] or 0) .. " " .. (r.unit or "次")'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

# (c) 存档提示下方加一句说明
old3 = '''  V.ui.saveStatusTx = V.TEXT(420, 816, K.DESIGN_W - 840, 26, V.saveStatus or "", 16, "ffd23f", "Middle")
  S[#S + 1] = V.ui.saveStatusTx'''
new3 = '''  V.ui.saveStatusTx = V.TEXT(420, 808, K.DESIGN_W - 840, 26, V.saveStatus or "", 16, "ffd23f", "Middle")
  S[#S + 1] = V.ui.saveStatusTx
  S[#S + 1] = V.TEXT(420, 838, K.DESIGN_W - 840, 26,
    "作者达到奇匠 Lv.4 前，设置暂不能跨局保留", 14, "5a6488", "Middle")'''
assert s.count(old3) == 1
s = s.replace(old3, new3)

# (b2) 设置行改成 11 行后的排布（少了触屏布局那行，间距还原成 44 也放得下）
old4 = '''    local y = 206 + (i - 1) * 42   -- 12 行（含反噬上限 / 触屏布局）压到 206..668，按钮在 744'''
new4 = '''    local y = 210 + (i - 1) * 44   -- 11 行（含反噬上限）压到 210..650，按钮在 744'''
assert s.count(old4) == 1
s = s.replace(old4, new4)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
