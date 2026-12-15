import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 在 view.refresh 里同步（放在 syncAtkBar 调用旁边）
anchor = '''  V.syncAtkBar()'''
assert s.count(anchor) == 1
s = s.replace(anchor, anchor + '''
  V.syncGarbagePreview()''')

# 新增函数（放在 V.syncAtkBar 定义之前）
anchor2 = '''-- 攻击条：每波 = 行数 × 格高，从场地底边往上堆；只在这些模式显示'''
assert s.count(anchor2) == 1
fn = '''-- 垃圾行抬升预览 + 阻挡预警：
--   · 下一块出场前会抬起的行数 = 已吃下的待抬行 + 反噬待抬行（这两者在 spawn 时一起抬）
--   · 这些行画在场地顶部，醒目地表示「马上要长上来多少」
--   · 如果「当前堆高 + 待抬行数」已经顶到生成区，就红框告警（接下来很可能直接被顶死）
K.GARBAGE_WARN_ROWS = 18   -- 堆高 + 待抬 ≥ 18 行 → 生成区有被占风险（可见 20 行）
function V.syncGarbagePreview()
  if view.gbRows == nil then return end
  local pend = math.max(0, math.floor((playerGarbagePending or 0) + (backfirePending or 0)))
  local h = 0
  if stackHeight ~= nil then h = stackHeight() or 0 end
  local danger = (pend > 0) and ((h + pend) >= K.GARBAGE_WARN_ROWS) or false
  local sig = pend .. "|" .. h .. "|" .. tostring(danger) .. "|" .. tostring(over)
  if view.gbLast == sig then return end
  view.gbLast = sig
  local show = (pend > 0) and not over
  for i = 1, #view.gbRows do
    local ctl = view.gbRows[i]
    if ctl ~= nil then
      if show and i <= math.min(pend, #view.gbRows) then
        pcall(function()
          ctl.imageColor = V.col(danger and "ff6b6b" or "8a8f9a", danger and 130 or 90)
          ctl:SetVisible(true)
        end)
      else
        pcall(function() ctl:SetVisible(false) end)
      end
    end
  end
  -- 超出 6 行的用文字补足行数
  local txt = ""
  if show then
    txt = string.format("▲ %d 行待抬", pend)
    if pend > #view.gbRows then txt = txt .. "（超出部分不显示）" end
    if danger then txt = string.format("危险：%d 行待抬 + 堆高 %d → 将被顶出", pend, h) end
  end
  if view.gbTip ~= nil then
    local col = "ffd23f"
    if danger then col = "ff4d6a" end
    V.setText(view.gbTip, txt, col, show and 255 or 0)
  end
  for i = 1, #view.warnEdge do
    pcall(function() view.warnEdge[i]:SetVisible(danger) end)
  end
end

''' + anchor2
s = s.replace(anchor2, fn)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
