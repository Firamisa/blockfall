-- ============================================================================
-- Hydrogen-TSpin 差分测试（Lua 5.3 翻译版 vs 原 JS 的期望结果）
-- ----------------------------------------------------------------------------
-- 数据：qxqy/blockfall/tests/fixtures/hydrogen_fixtures.lua
--       （由 qxqy/blockfall/tools/hydrogen_fixtures.mjs 用原 JS aiHydrogenPlan 生成）
-- 运行：<node> <luanode-vm>/cli/luanode.js qxqy/blockfall/tests/hydrogen_test.lua
--       可选第一个参数：只跑前 N 条（调试用）
-- ============================================================================

local function dirOf(p)
  if not p then return nil end
  local d = p:match("^(.*)[/\\][^/\\]*$")
  return d
end

local here = dirOf(arg and arg[0])

local function tryLoad(rel, fromHere)
  local candidates = {}
  candidates[#candidates + 1] = rel
  if here then candidates[#candidates + 1] = here .. "/" .. fromHere end
  for _, p in ipairs(candidates) do
    local f = loadfile(p)
    if f then return f, p end
  end
  return nil, candidates[1]
end

local modFn, modPath = tryLoad("qxqy/blockfall/bot/hydrogen.lua", "../bot/hydrogen.lua")
if not modFn then
  print("LOAD FAIL: 找不到 " .. tostring(modPath))
  os.exit(1)
end
local okMod, errMod = pcall(modFn)
if not okMod then
  print("LOAD FAIL: " .. tostring(errMod))
  os.exit(1)
end
if type(BFBOT) ~= "table" or type(BFBOT.hydrogen) ~= "table" or
   type(BFBOT.hydrogen.plan) ~= "function" then
  print("LOAD FAIL: BFBOT.hydrogen.plan 不可用")
  os.exit(1)
end

local fixFn, fixPath = tryLoad("qxqy/blockfall/tests/fixtures/hydrogen_fixtures.lua",
  "fixtures/hydrogen_fixtures.lua")
if not fixFn then
  print("LOAD FAIL: 找不到 " .. tostring(fixPath))
  os.exit(1)
end
local okFix, fixtures = pcall(fixFn)
if not okFix then
  print("LOAD FAIL: " .. tostring(fixtures))
  os.exit(1)
end
if type(fixtures) ~= "table" then
  print("LOAD FAIL: fixtures 不是表")
  os.exit(1)
end

local limit = tonumber(arg and arg[1]) or #fixtures
if limit > #fixtures then limit = #fixtures end

local plan = BFBOT.hydrogen.plan
local total, pass = 0, 0
local mismatches = {}

local t0 = os.clock()
for i = 1, limit do
  local f = fixtures[i]
  total = total + 1
  local got = plan(f.state)
  local exp = f.plan
  local same = (type(got) == "table") and (#got == #exp)
  if same then
    for k = 1, #exp do
      if got[k] ~= exp[k] then
        same = false
        break
      end
    end
  end
  if same then
    pass = pass + 1
  else
    mismatches[#mismatches + 1] = { idx = i, exp = exp, got = got }
  end
end
local elapsed = os.clock() - t0

local function fmt(list)
  if type(list) ~= "table" then return tostring(list) end
  return "{" .. table.concat(list, ", ") .. "}"
end

if #mismatches > 0 then
  print("MISMATCH " .. #mismatches .. "/" .. total)
  local shown = #mismatches < 20 and #mismatches or 20
  for k = 1, shown do
    local m = mismatches[k]
    print(string.format("#%d  expected %s  got %s", m.idx, fmt(m.exp), fmt(m.got)))
  end
  if #mismatches > shown then
    print("... 还有 " .. (#mismatches - shown) .. " 条不一致")
  end
  print(string.format("HYDROGEN %d/%d MATCH  (%.2fs)", pass, total, elapsed))
  os.exit(1)
end

print(string.format("HYDROGEN %d/%d MATCH  (%.2fs)", pass, total, elapsed))
