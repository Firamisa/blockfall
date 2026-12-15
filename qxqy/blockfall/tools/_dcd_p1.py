# -*- coding: utf-8 -*-
"""移植 DCD（DAS Cut Delay，engine.js tune.dcd / updateHeldClock / rearmShift /
stepHorizontalMoves / retryTapBuffer）：
  · 跨块时**已经按住**的方向键（非 pending），出块后 DAS 充能冻结 dcd 毫秒，
    窗口内不横移、不续 ARR、不补 tap；窗口结束从冻结的进度继续。
  · 设置项「DCD 跨块接续延迟」，0 = 关闭（默认）。
  · 倒计时蓄 DAS：倒计时里按下的方向键走 pressShift 的 noMove 语义（engine.js:1870 前），
    这里同步加上（原版 pressShift(side, evTs, noMove=true) 只登记按住不移动）。

用法（仓库根目录）：python qxqy/blockfall/tools/_dcd_p1.py
"""
import io

G = 'qxqy/blockfall/game.lua'
V = 'qxqy/blockfall/_real_view.lua'

g = io.open(G, encoding='utf-8', newline='').read()

# ---------------------------------------------------------------- 1. tune 默认值
OLD = '''  das = 150, arr = 40, sdf = 30, lock = 500, resets = 15,'''
NEW = '''  das = 150, arr = 40, sdf = 30, lock = 500, resets = 15,
  dcd = 0,               -- DCD 跨块接续延迟（ms），0 = 关闭（engine.js tune.dcd）'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# ---------------------------------------------------------------- 2. held 初值加 dcd 字段
OLD = '''  L = { down = false, t = 0, next = 0, blocked = false, charged = false, pending = false, tap = false },
  R = { down = false, t = 0, next = 0, blocked = false, charged = false, pending = false, tap = false },'''
NEW = '''  L = { down = false, t = 0, next = 0, blocked = false, charged = false, pending = false, tap = false,
        dcd = 0, dcdT = 0 },
  R = { down = false, t = 0, next = 0, blocked = false, charged = false, pending = false, tap = false,
        dcd = 0, dcdT = 0 },'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# ---------------------------------------------------------------- 3. rearmShift 设 DCD
OLD = '''    if st.down then
      any = k
      if st.blocked or st.charged or st.t >= st.next then
        st.blocked = false
        st.next = st.t
      end
      st.tap = false
    end'''
NEW = '''    if st.down then
      any = k
      -- DCD：跨块时已经按住的方向键（pending 是出块窗口里刚按下的，不算）→ 冻结 DAS
      local dcd = math.max(0, tonumber(tune.dcd) or 0)
      if dcd > 0 and not st.pending then
        st.dcd = dcd
        st.dcdT = st.t
      else
        st.dcd, st.dcdT = 0, 0
      end
      if st.blocked or st.charged or st.t >= st.next then
        st.blocked = false
        st.next = st.t
      end
      st.tap = false
    end'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# ---------------------------------------------------------------- 4. updateHeldClock：DCD 冻结
OLD = '''local function updateHeldClock(dt)
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.down then
      st.t = st.t + dt
      if st.t >= st.next then st.charged = true end
    end
  end
end'''
NEW = '''local function updateHeldClock(dt)
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    if st.down then
      -- DCD 窗口内：DAS 充能冻结在接续瞬间的进度（窗口时间不算进按住时长）
      if (st.dcd or 0) > 0 then
        st.dcd = st.dcd - dt
        if st.dcd < 0 then st.dcd = 0 end
        st.t = st.dcdT or st.t
        st.charged = st.t >= st.next
      else
        st.t = st.t + dt
        if st.t >= st.next then st.charged = true end
      end
    end
  end
end'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# ---------------------------------------------------------------- 5. stepHorizontalMoves：DCD 窗口内不横移
OLD = '''    if st.down then
      local guard = 0
      while held.active == k and not st.blocked and not forceLock and st.t >= st.next and guard < 30 do'''
NEW = '''    if st.down then
      -- DCD 窗口内不移动、不续 ARR（engine.js stepHorizontalMoves 同口径）
      if (st.dcd or 0) > 0 then
        -- skip
      else
      local guard = 0
      while held.active == k and not st.blocked and not forceLock and st.t >= st.next and guard < 30 do'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

OLD = '''        softDropCatchUp()
      end
    end
  end
  retryTapBuffer()
end'''
NEW = '''        softDropCatchUp()
      end
      end
    end
  end
  retryTapBuffer()
end'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# ---------------------------------------------------------------- 6. retryTapBuffer：DCD 窗口内不补
OLD = '''    if st.down and st.tap and (not st.blocked) and held.active == k then
      local x0 = cur.x'''
NEW = '''    if (st.dcd or 0) > 0 then
      -- DCD 窗口内不补（和普通横移一样）
    elseif st.down and st.tap and (not st.blocked) and held.active == k then
      local x0 = cur.x'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# ---------------------------------------------------------------- 7. pressShift / releaseShift 清 dcd
OLD = '''  st.blocked = false
  st.charged = false
  local other = (side == "L") and held.R or held.L
  other.tap = false'''
NEW = '''  st.blocked = false
  st.charged = false
  st.dcd, st.dcdT = 0, 0      -- 新按下 = 重新蓄 DAS（不吃上一块的 DCD）
  local other = (side == "L") and held.R or held.L
  other.tap = false'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

OLD = '''  st.down = false
  st.pending = false
  st.tap = false
  if held.active == side then'''
NEW = '''  st.down = false
  st.pending = false
  st.tap = false
  st.dcd, st.dcdT = 0, 0      -- 松开就取消 DCD 窗口
  if held.active == side then'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

io.open(G, 'w', encoding='utf-8', newline='\n').write(g)

# ================================================================ 视图：设置项 + 清按住
s = io.open(V, encoding='utf-8', newline='').read()

OLD = '''  { key = "resets", label = "移动重置上限", count = true, min = 0, max = 30 },'''
NEW = '''  { key = "dcd", label = "DCD 跨块接续", minf = 0, maxf = 12 },
  { key = "resets", label = "移动重置上限", count = true, min = 0, max = 30 },'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 显示：0 → 关闭
OLD = '''        if r.key == "hardGuardMs" and (tonumber(tune.hardGuardMs) or 0) <= 0 then
          val = "关闭（0ms）"'''
NEW = '''        if (r.key == "dcd" or r.key == "hardGuardMs") and (tonumber(tune[r.key]) or 0) <= 0 then
          val = "关闭（0ms）"'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# clearHeld（暂停/继续时清空按住状态）：连 dcd 一起清掉
OLD = '''    local st = held[k]
    st.down, st.t, st.next = false, 0, 0
    st.blocked, st.charged, st.pending, st.tap = false, false, false, false'''
NEW = '''    local st = held[k]
    st.down, st.t, st.next = false, 0, 0
    st.blocked, st.charged, st.pending, st.tap = false, false, false, false
    st.dcd, st.dcdT = 0, 0'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 设置页行距：17 行
OLD = '''    -- 16 行（防误硬降窗口 / 预旋转 / 预暂存 / 描边两项）压到 202..682，按钮在 744
    local y = 202 + (i - 1) * 32'''
NEW = '''    -- 17 行（再加 DCD）压到 202..714，按钮在 744
    local y = 202 + (i - 1) * 30'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

io.open(V, 'w', encoding='utf-8', newline='\n').write(s)
print('ok: DCD')
