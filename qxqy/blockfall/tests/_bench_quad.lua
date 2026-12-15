-- 量一下：降档到底能省多少（判断卡顿是「深层 beam」还是「根层」造成的）
dofile("qxqy/blockfall/bot/quad.lua")
local B = BFBOT.quad

local function makeState()
  local board = {}
  for r = 0, 39 do
    board[r] = {}
    for c = 0, 9 do board[r][c] = nil end
  end
  -- 底部 4 行随机堆（固定伪随机，可复现）
  local seed = 12345
  local function rnd()
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  end
  for r = 36, 39 do
    for c = 0, 9 do
      if rnd() < 0.55 then board[r][c] = "G" end
    end
  end
  return {
    board = board,
    cur = { type = "T", rot = 0, x = 3, y = 20 },
    next = { "I", "O", "S", "Z", "J" },
    hold = nil, canHold = true, b2b = false, combo = -1,
    garbageWaves = {}, garbage = 0,
  }
end

local function bench(label, t, n)
  B.setTuning(t)
  local st = makeState()
  local t0 = os.clock()
  for i = 1, n do
    st.cur.type = ({ "T", "I", "L", "S" })[(i % 4) + 1]
    B.plan(st)
  end
  local ms = (os.clock() - t0) * 1000 / n
  print(string.format("%-28s %8.1f ms/plan", label, ms))
end

bench("默认 6/24/32（2026-12-15）", { depth = 6, beam = 24, keep = 32 }, 3)
bench("旧默认 5/18/24", { depth = 5, beam = 18, keep = 24 }, 3)
bench("降档 4/12/20", { depth = 4, beam = 12, keep = 20 }, 3)
bench("降档 4/10/16", { depth = 4, beam = 10, keep = 16 }, 3)
bench("降档 3/6/8", { depth = 3, beam = 6, keep = 8 }, 3)
bench("降档 2/4/4", { depth = 2, beam = 4, keep = 4 }, 3)
