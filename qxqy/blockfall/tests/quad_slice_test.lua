-- ============================================================================
-- quad_slice_test.lua · 千星 Quad 分片接口一致性（2026-12-15）
-- ----------------------------------------------------------------------------
-- 用法（仓库根目录）：
--   <node.exe> <luanode.js> qxqy/blockfall/tests/quad_slice_test.lua
--
-- 验证外部按帧驱动的 planBegin -> planStep -> planResult 与一次性 plan(state)
-- 返回同一份动作表（取前 24 个夹具，含回退 hard 的局面）；分片改写不得让外部
-- 步进路径出偏差。全过打印 QUAD-SLICE 24/24 MATCH。
-- ============================================================================
dofile("qxqy/blockfall/bot/quad.lua")
local B = BFBOT.quad
local fixtures = dofile("qxqy/blockfall/tests/fixtures/quad_fixtures.lua")
local N = math.min(24, #fixtures)
local pass = 0

local function sameSeq(a, b)
  if type(a) ~= "table" or type(b) ~= "table" or #a ~= #b then return false end
  for i = 1, #a do if a[i] ~= b[i] then return false end end
  return true
end

for i = 1, N do
  local f = fixtures[i]
  local okB, more = pcall(B.planBegin, f.state)
  local steps = 0
  if okB then
    while more == true do
      local okS, m2 = pcall(B.planStep)
      if not okS then more = nil; break end
      more = m2
      steps = steps + 1
      if steps > 5000 then more = nil; break end
    end
  end
  local got = B.planResult()
  local expected = B.plan(f.state)
  if okB and more == false and sameSeq(got, expected) and sameSeq(got, f.plan) then
    pass = pass + 1
  else
    print(string.format("MISMATCH #%d steps=%s more=%s", i, tostring(steps), tostring(more)))
    print("  fixture: " .. tostring(table.concat(f.plan, ",")))
    print("  slice  : " .. tostring(type(got) == "table" and table.concat(got, ",") or tostring(got)))
    print("  plan   : " .. tostring(table.concat(expected, ",")))
  end
end
print(string.format("QUAD-SLICE %d/%d %s", pass, N, (pass == N) and "MATCH" or "MISMATCH"))
if pass ~= N then os.exit(1) end
