-- ============================================================================
-- quad_test.lua · DeepSeek-Quad Lua 移植的差分测试
-- ----------------------------------------------------------------------------
-- 用法（仓库根目录）：
--   <node.exe> <luanode.js> qxqy/blockfall/tests/quad_test.lua
--
-- 逻辑：dofile 载入 BFBOT.quad.plan，再 dofile 载入夹具
-- （qxqy/blockfall/tools/quad_fixtures.mjs 生成的 200 条 {state,plan}），
-- 逐条比较 plan(f.state) 与 f.plan：长度相同、每个元素相同。
-- 全过打印 `QUAD 200/200 MATCH`；有失败打印前 20 条差异并 os.exit(1)。
-- ============================================================================
dofile("qxqy/blockfall/bot/quad.lua")
local fixtures = dofile("qxqy/blockfall/tests/fixtures/quad_fixtures.lua")

if type(BFBOT) ~= "table" or type(BFBOT.quad) ~= "table"
  or type(BFBOT.quad.plan) ~= "function" then
  print("FAIL: BFBOT.quad.plan 未定义")
  os.exit(1)
end
if type(fixtures) ~= "table" then
  print("FAIL: 夹具载入失败")
  os.exit(1)
end

-- ---------------------------------------------------------------- 摘要工具
local function seqStr(t)
  if type(t) ~= "table" then return tostring(t) end
  local out = {}
  for i = 1, #t do out[#out + 1] = tostring(t[i]) end
  return "{" .. table.concat(out, ",") .. "}"
end

local function sameSeq(a, b)
  if type(a) ~= "table" or type(b) ~= "table" then return false end
  if #a ~= #b then return false end
  for i = 1, #a do
    if a[i] ~= b[i] then return false end
  end
  return true
end

local function colHeightHint(state)
  -- 只用来在失败信息里给个人类可读的摘要（不参与比较）
  local board = state.board or {}
  local heights = {}
  for c = 0, 9 do
    local h = 0
    for r = 0, 39 do
      local row = board[r]
      if row and row[c] then h = 39 - r + 1; break end
    end
    heights[#heights + 1] = h
  end
  return "[" .. table.concat(heights, ",") .. "]"
end

local function stateSummary(state)
  local cur = state.cur or {}
  local nxt = {}
  for i = 1, #(state.next or {}) do nxt[#nxt + 1] = tostring(state.next[i]) end
  return string.format("cur=%s r%d x%d y%d hold=%s canHold=%s next=%s waves=%s b2b=%s combo=%s heights=%s",
    tostring(cur.type), tonumber(cur.rot) or -1, tonumber(cur.x) or 0, tonumber(cur.y) or 0,
    tostring(state.hold), tostring(state.canHold),
    "{" .. table.concat(nxt, ",") .. "}",
    state.garbageWaves and ("{" .. table.concat(state.garbageWaves, ",") .. "}") or "nil",
    tostring(state.b2b), tostring(state.combo), colHeightHint(state))
end

-- ---------------------------------------------------------------- 逐条比较
local total = #fixtures
local pass = 0
local fails = 0
local shown = 0

for i = 1, total do
  local f = fixtures[i]
  local okCall, got = pcall(BFBOT.quad.plan, f.state)
  local ok = okCall and sameSeq(got, f.plan)
  if ok then
    pass = pass + 1
  else
    fails = fails + 1
    if shown < 20 then
      shown = shown + 1
      print(string.format("MISMATCH #%d", i))
      print("  state: " .. stateSummary(f.state))
      if okCall then
        print("  expect: " .. seqStr(f.plan))
        print("  actual: " .. seqStr(got))
      else
        print("  expect: " .. seqStr(f.plan))
        print("  actual: ERROR " .. tostring(got))
      end
    end
  end
end

print(string.format("QUAD %d/%d %s", pass, total, (fails == 0) and "MATCH" or "MISMATCH"))
if fails > 0 then
  print(string.format("failed cases: %d (shown: %d)", fails, shown))
  os.exit(1)
end
