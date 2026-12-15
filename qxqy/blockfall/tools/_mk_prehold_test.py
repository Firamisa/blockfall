# -*- coding: utf-8 -*-
"""生成 tests/prehold_test.lua：预暂存（出块窗口内按暂存）要按「正常出块」结算，抬起 pending 垃圾。

用法：python qxqy/blockfall/tools/_mk_prehold_test.py
"""
import io

src = 'qxqy/blockfall/tests/settle_test.lua'
dst = 'qxqy/blockfall/tests/prehold_test.lua'
s = io.open(src, encoding='utf-8').read()
head = s[:s.index('local BF = _G.BF')]

body = r'''local BF = _G.BF
local fails, checks = 0, 0
local function check(name, cond, extra)
  checks = checks + 1
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end

local function garbageCells()
  local n = 0
  for r = 1, 40 do
    local row = BF.state().board[r]
    if row then
      for c = 1, 10 do
        local cell = row[c]
        if type(cell) == "table" and cell.t == "G" then n = n + 1 end
      end
    end
  end
  return n
end

-- 场景：人机对战，暂存位里有 T；打 1 行攻击 → 硬降一块（消 0）→ EAT 1 → pending=1
-- → 在出块窗口里按暂存（预暂存）→ 下一次出块应把 pending 1 行抬起来，且出的是 T
do
  BF.setMode("versus")
  BF.nav("playing")
  BF.tune.preHold = "click"
  BF.tune.preRotate = "click"
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  BF.tune.ghost = false
  BF.setQueue({ "I", "O", "L", "J", "S", "Z" })
  BF.setHoldRaw("T")
  BF.setCanHold(true)
  BF.setAtkRaw({})
  BF.queueAttack(1)
  BF.update(0.12)
  BF.hardDrop()                    -- 消 0 → EAT 1 → pending=1；spawnWait=0
  local afterLock = garbageCells()
  check("预暂存：锁定时还没抬垃圾（pending=1 等出块）", afterLock == 0, afterLock)

  BF.update(0.01)                  -- 出块窗口 80ms 还没走完
  BF.keyFire("KeyboardCraftspersonKey21Down")   -- 暂存键（点击型预暂存）
  BF.update(0.1)                   -- 过 80ms → resolvePreInput → 预暂存分支
  BF.update(0.1)

  local st = BF.state()
  local g = garbageCells()
  check("预暂存：换牌出块时把 pending 的 1 行抬起来了（9 格垃圾）", g == 9, g)
  check("预暂存：出的是暂存位里的 T", st.cur and st.cur.type == "T", st.cur and st.cur.type)
  check("预暂存：换出的块不能再暂存（canHold=false）", st.canHold == false, tostring(st.canHold))
  check("预暂存：被换出去的队列块进了暂存位", st.hold ~= nil and st.hold ~= "T", tostring(st.hold))
end

-- 普通暂存（与场上块交换）仍然不抬垃圾：pending=1 时按暂存，只换牌不抬
do
  BF.setMode("versus")
  BF.nav("playing")
  BF.tune.preHold = "off"
  BF.reset(true)
  BF.loadBoard(nil)
  BF.tune.ghost = false
  BF.setQueue({ "I", "O", "L", "J", "S", "Z" })
  BF.setHoldRaw("T")
  BF.setCanHold(true)
  BF.setAtkRaw({})
  BF.setPendingRaw(1)              -- 直接塞 1 行待抬垃圾（模拟已吃下的）
  BF.update(0.12)
  BF.keyFire("KeyboardCraftspersonKey21Down")   -- 普通暂存：换出 T
  BF.update(0.05)
  local st = BF.state()
  local g = garbageCells()
  check("普通暂存：与场上方块交换不抬垃圾", g == 0, g)
  check("普通暂存：换出的块是 T", st.cur and st.cur.type == "T", st.cur and st.cur.type)
  check("普通暂存：换出的块不能再暂存", st.canHold == false, tostring(st.canHold))
end

print(string.format("\n%d 项失败 / %d 项断言", fails, checks))
if fails > 0 then os.exit(1) end
'''

io.open(dst, 'w', encoding='utf-8', newline='\n').write(head + body)
print('wrote ' + dst)
