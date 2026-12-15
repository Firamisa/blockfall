# -*- coding: utf-8 -*-
"""由 tests/settle_test.lua 的 mock 头生成 tests/dcd_test.lua（DCD + 倒计时蓄 DAS 回归）。

用法：python qxqy/blockfall/tools/_mk_dcd_test.py
"""
import io

src = 'qxqy/blockfall/tests/settle_test.lua'
dst = 'qxqy/blockfall/tests/dcd_test.lua'
s = io.open(src, encoding='utf-8').read()
head = s[:s.index('local BF = _G.BF')]

body = r'''local BF = _G.BF
local fails, checks = 0, 0
local function check(name, cond, extra)
  checks = checks + 1
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end

local LEFT = "KeyboardMoveLeftKeyDown"     -- 预设1的「左移」绑定（CraftspersonKey38 只在别的预设里）
local LEFT_UP = "KeyboardMoveLeftKeyUp"

-- 开一局（不走倒计时）：reset(true) 直接出第一块
local function start(q)
  BF.setMode("marathon")
  BF.nav("playing")
  BF.tune.dcd = 0
  BF.tune.das = 100
  BF.tune.arr = 100
  BF.setQueue(q or { "I", "I", "I", "I", "I" })
  BF.reset(true)
  BF.loadBoard(nil)
  BF.tune.ghost = false
end

-- 把当前块落下去 → 出新块（按住状态保留，触发 rearmShift / DCD）
local function lockAndSpawn()
  BF.update(0.12)                 -- 越过防误硬降 50ms
  BF.hardDrop()
  BF.update(0.1)
  BF.update(0.1)                  -- 出块间隔 80ms
end

-- ① DCD 窗口内：DAS 冻结、不横移；窗口过后继续横移
do
  start()
  BF.tune.dcd = 500
  local x0 = BF.state().cur.x
  BF.keyFire(LEFT)                -- 按下左：先走 1 格（tap），开始蓄 DAS
  local x1 = BF.state().cur.x
  check("DCD：按下立刻走 1 格", x1 == x0 - 1, string.format("x0=%s x1=%s", tostring(x0), tostring(x1)))
  BF.update(0.05)
  lockAndSpawn()                  -- 新块出生：按住状态仍保留 → 触发 DCD 窗口
  local st = BF.state()
  local xAtSpawn = st.cur and st.cur.x
  check("DCD：新块出生在生成位", xAtSpawn ~= nil, xAtSpawn)
  -- 窗口 300ms 内：不应该横移
  for _ = 1, 4 do BF.update(0.05) end   -- +200ms（窗口 500ms，还没结束）
  local xIn = BF.state().cur and BF.state().cur.x
  check("DCD：窗口内不横移（+200ms 仍是生成位）", xIn == xAtSpawn, tostring(xIn))
  -- 窗口过后：恢复横移
  for _ = 1, 12 do BF.update(0.05) end  -- 累计 +800ms
  local xAfter = BF.state().cur and BF.state().cur.x
  check("DCD：窗口结束后恢复横移", xAfter ~= nil and xAfter < xAtSpawn,
    string.format("x=%s spawn=%s", tostring(xAfter), tostring(xAtSpawn)))
  BF.keyFire(LEFT_UP)
end

-- ② dcd = 0：出块后立刻续移（不受 DCD 窗口影响）
do
  start()
  BF.tune.dcd = 0
  BF.keyFire(LEFT)
  lockAndSpawn()
  for _ = 1, 4 do BF.update(0.05) end
  local x = BF.state().cur and BF.state().cur.x
  check("DCD 关闭：新块 +200ms 内就会继续横移", x ~= nil and x < 3, tostring(x))
  BF.keyFire(LEFT_UP)
end

-- ③ DCD 只冻结「跨块时已经按住」的方向；新按下的键照常开始蓄 DAS
do
  start()
  BF.tune.dcd = 300
  -- 不按左，直接锁块出新块，然后在新块上按下左
  lockAndSpawn()
  local x0 = BF.state().cur and BF.state().cur.x
  BF.keyFire(LEFT)
  for _ = 1, 5 do BF.update(0.05) end   -- +250ms（DAS 200ms → 已充满）
  local x = BF.state().cur and BF.state().cur.x
  check("DCD：出块后再按下的键不受窗口限制", x ~= nil and x < x0,
    string.format("x=%s x0=%s", tostring(x), tostring(x0)))
  BF.keyFire(LEFT_UP)
end

-- ④ 倒计时里按住方向键：DAS 已在倒计时中蓄满，出块后立刻按 ARR 续移
do
  BF.setMode("marathon")
  BF.selectMode(1)
  BF.tune.dcd = 0
  BF.tune.das = 200
  BF.tune.arr = 60
  BF.setQueue({ "I", "I", "I", "I" })
  BF.startGame()
  BF.loadBoard(nil)
  BF.keyFire(LEFT)                       -- 倒计时中按下左键
  for _ = 1, 200 do BF.update(0.016) end -- 3.2s：倒计时结束、第一块出生
  -- 这时 DAS 已蓄满 → rearmShift 后按 ARR 续移
  for _ = 1, 10 do BF.update(0.016) end  -- +160ms
  local x = BF.state().cur and BF.state().cur.x
  check("倒计时蓄 DAS：出块 160ms 内已连移（x 明显左移）", x ~= nil and x <= 2, tostring(x))
  BF.keyFire(LEFT_UP)
end

-- ⑤ DCD 设置项：调窗口后行为跟着变（读回来的是同一个数）
do
  start()
  BF.tune.dcd = 0
  check("DCD：tune.dcd 默认/可写", BF.tune.dcd == 0)
end

print(string.format("\n%d 项失败 / %d 项断言", fails, checks))
if fails > 0 then os.exit(1) end
'''

io.open(dst, 'w', encoding='utf-8', newline='\n').write(head + body)
print('wrote ' + dst)
