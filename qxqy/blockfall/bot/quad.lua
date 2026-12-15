-- ============================================================================
-- DeepSeek-Quad · Lua 5.3 移植版
-- 逐行翻译自 src/shared/deepseek-quad.js（2026-12-15 动态井列 + 六块视野版）。
--
-- 对外契约：
--   BFBOT.quad.plan(state) -> { "left", "right", "soft", "cw", "ccw", "hold", "hard" }
--     一次性算完（同步）；末尾一定是 "hard"；与 JS 的 aiASimplePlan(state) 等价
--     （含异常/不可执行时退回 {"hard"}）。
--
--   可中断的时间分片（千星沙箱没有 coroutine 库，靠它而不是协程；2026-12-15 细化）：
--     BFBOT.quad.planBegin(state)  初始化 + 开始当前块的根 BFS（不再一次算完根层）
--     BFBOT.quad.planStep()        逐片推进：根 BFS（≤96 节点）→ 根落点（≤4）→ HOLD 根 BFS
--                                  → HOLD 落点 → seedLayer → beam 父节点（1 个/片）
--                                  → 层排序（1 片）→ 层物化（≤6 个/片）；true = 还没算完
--     BFBOT.quad.planResult()      取动作表（与 plan(state) 的返回值逐位一致）
--     BFBOT.quad.layerCount()      调试用（旧的层数上界，不再等于实际片数）
--   典型用法：每帧调 planStep() 若干次，返回 false 时收 planResult()。
--   planBegin 会把所有模块级缓冲重置干净，所以中途放弃（换局面/重开）后直接再调
--   planBegin 即可。三个函数内部各有一层 pcall，异常时 planResult() 返回 {"hard"}，
--   与 plan() 的兜底一致 —— 调用方不必自己再包 pcall。
--   BFBOT.quad.setTuning{ depth=, beam=, keep= } / getTuning() 可降档换速度（默认=原 JS 值）。
--
-- state 格式（0 基，和原 JS 读法一致）：
--   board = { [0..39] = { [0..9] = truthy } }, cur = { type, rot, x, y },
--   next = { "I", "J", ... }, hold = "T" or nil, canHold = bool,
--   另外原 JS 还读 state.garbageWaves / state.b2b / state.combo（本模块同样支持）。
--
-- 翻译约定（为了和 JS 逐位一致）：
--   · 位运算用 Lua 5.3 的 & | ~ << >>；JS 的 `^` 是异或，这里一律写 `~`。
--     JS 的 `>>>`（无符号右移）写成 ushr()，因为 Lua 的 >> 对负数会算术右移。
--   · JS 里「数字当布尔用」的地方（0 = 假）全部显式 `~= 0` / 用 truthy()，
--     因为 Lua 里 0 是真。state.board / state.b2b 等外部输入走 truthy()，
--     语义与 JS 的 ToBoolean 一致（0、""、NaN、false、nil 都算假）。
--   · JS 的 `x|0` 取整写成 i32()（截断到 32 位有符号，nil/NaN→0）。
--   · JS 的 undefined 判断 → nil；null 在 Lua 里不存在，按 nil 处理。
--   · 2026-12-15 性能优化用 table.sort 做「一次排序选前 K」（同分按下标升序），
--     与原 JS 重复线性扫描「取最大、首次出现优先」的选择顺序逐位一致。
--   · 所有下标（0 基的那些）保持和 JS 一样的 0 基，只有 Lua 自己的 list
--     （重建出来的动作数组、cells、kick 表项）用 1 基。
--
-- 结构说明：全部实现塞进一个 IIFE，是为了让这块代码在拼进大主 chunk 时
-- 只占 1 个 local（Lua 单个函数有 200 个 local 的硬上限，平铺会吃掉配额）；
-- 对外只暴露 BFBOT.quad 这一张表（plan / planBegin / planStep / planResult /
-- layerCount / setTuning / getTuning），不新增任何全局。
--
-- 2026-12-15 性能（luanode，同一组 4 个状态；详见交接）：
--   · 新版默认 6/24/32（动态井）在优化前→后：整块 p50 1088→913ms、单片 p50 8.0→5.3ms
--     （SWAR 洞深 + 排序选择 + 分片；_bench_quad 的单状态另测为约 1036ms）。
--   · planBegin p50 94.5→0.8ms、最大 142→30ms（首次初始化）；普通片 p99≈16ms。
--   · 200/200 差分逐动作一致（分片/热路径优化不改变任何决策）。
-- ============================================================================
BFBOT = BFBOT or {}
do
  local quadPlan = (function()
    -- ============================================================== 协作式让出（时间分片）
    -- 千星只有客户端 Lua，规划器跑在主更新循环里：一次 plan 会整帧阻塞。
    -- 做法是把 plan 丢进协程，在搜索的「节点边界」每 BOT_TICK_GATE 个节点让出一次，
    -- 调用方按每帧几毫秒的预算决定 resume 几次，算不完下一帧接着算。
    --
    -- 关键约束：非协程调用（直接 plan(state)）时 coroutine.isyieldable() 为 false，
    -- BOT_YIELD 立刻返回，所以行为与同步版本逐位一致 —— 差分测试 200/200 是这条的守卫。
    -- 让出点只放在「一个节点/一条路线/一层」的循环体开头或层结束处，
    -- 绝不在一次推导的中间（simPlace → resolveLock → evalBoard 之间）让出。
    local BOT_TICK_GATE = 16          -- 每 16 个搜索节点让出一次
    local BOT_TICK_N = 0

    local function BOT_YIELD()
      local co = coroutine
      if co == nil or co.isyieldable == nil or co.yield == nil then return end
      -- 兜底：个别宿主环境把 isyieldable 换成会报错的实现
      local ok, can = pcall(co.isyieldable)
      if ok and can then co.yield() end
    end

    local function BOT_TICK()
      BOT_TICK_N = BOT_TICK_N + 1
      if BOT_TICK_N < BOT_TICK_GATE then return end
      BOT_TICK_N = 0
      BOT_YIELD()
    end

    -- ============================================================== 常量
    local TOTR  = (type(TOT) == "number") and TOT or 40
    local COLSN = (type(COLS) == "number") and COLS or 10
    local BUFR  = (type(BUF) == "number") and BUF or 20
    local SPU   = (type(SPAWN_UP) == "number") and SPAWN_UP or 2
    local FULLM = (1 << COLSN) - 1

    local PNAME = { "I", "J", "L", "O", "S", "T", "Z" }
    local PIDX  = { I = 0, J = 1, L = 2, O = 3, S = 4, T = 5, Z = 6 }
    local I_T, O_T = 0, 3

    -- 硬降落点枚举用的旋转集合：O 只有姿态 0；I/S/Z 两种有效姿态
    local ROTN = {
      [0] = { 0, 1 }, [1] = { 0, 1, 2, 3 }, [2] = { 0, 1, 2, 3 }, [3] = { 0 },
      [4] = { 0, 1 }, [5] = { 0, 1, 2, 3 }, [6] = { 0, 1 },
    }

    -- 搜索参数
    -- 默认值 = 原 JS 的值（差分测试按这个跑）。沙箱没有协程时，调用方可以先用
    -- BFBOT.quad.setTuning{ depth=..., beam=..., keep=... } 降档换取不卡顿；
    -- 只要不改，行为与原来逐位一致。
    local DEPTH, BEAM, ROOT_KEEP = 6, 24, 32
    local function setTuning(t)
      if type(t) ~= "table" then return end
      if t.depth then DEPTH = math.max(1, math.floor(t.depth)) end
      if t.beam then BEAM = math.max(1, math.floor(t.beam)) end
      if t.keep then ROOT_KEEP = math.max(1, math.floor(t.keep)) end
      print(string.format("QUAD tuning depth=%d beam=%d keep=%d", DEPTH, BEAM, ROOT_KEEP))
    end
    local function getTuning() return DEPTH, BEAM, ROOT_KEEP end

    -- 评估权重（1 行攻击 = 100）。原 JS 是一串 W_xxx 变量，这里收进一张表：
    -- 只为把 IIFE 里的 local 数压到 Lua 单函数 200 个的上限以内，取值一字不改。
    local W = {
      ATK           = 100,   -- 每 1 行攻击
      B2B           = 115,   -- 保持 B2B 状态
      COMBO         = 34,    -- 连击（封顶 5 级）
      HOLD_I        = 80,    -- HOLD 里有 I（低堆时）
      HOLD_I_HI     = 12,    -- 高堆时 HOLD 里 I 的价值（赶紧用掉）
      READY         = 26,    -- 井列底部连续「只缺本列一格」的行
      READY4        = 16,    -- 四行全就绪且堆不高时的附加
      WELL_BON      = { 12, -10, 4, 16, 10, 12, 18, 6, -10, 14 },
                              -- 动态井列先验（0..9 列）
      PIT_PEN       = 16,    -- 非井列的深坑（>=3）罚分
      HOLE          = 34,    -- 每个洞格
      HDEPTH        = 9,     -- 每个洞上方实心格数（封顶 8）
      HDEPTH2       = 3,     -- 上述值的平方项
      HOLEROW       = 13,    -- 含有洞的行数
      ROWTRANS      = 3.5,   -- 同一行内相邻格占用跳变
      COLTRANS      = 5,     -- 相邻行同一列的占用跳变（不含堆顶轮廓）
      BUMP          = 6,     -- 相邻列高差（井列两侧豁免）
      BUMP2         = 1.5,   -- 高差平方项（封顶 5）
      AVGH          = 2.5,   -- 平均高度
      HIGH_D        = 20,    -- maxH > 13 的部分：线性
      HIGH_D2       = 6,     -- 同上：平方
      HIGH16        = 30,    -- maxH >= 16 的平方项
      HIGH19        = 260,   -- maxH >= 19 的线性项
      HIGH19_2      = 70,    -- maxH >= 19 的平方项
      IWASTE1       = 55,    -- I 打 1 消浪费
      IWASTE2       = 45,    -- I 打 2 消浪费
      IWASTE3       = 35,    -- I 打 3 消浪费
      CANCEL        = 5,     -- （原 JS 定义但从未使用；保留对齐）
      CANCEL_H      = 1,     -- 每行取消奖励再乘「超出 7 的高度」
      CANCEL_THREAT = 20,    -- 待受垃圾 >=7 行（重压）时每行取消的附加奖励
      THREAT_HEAVY  = 7,     -- 重压阈值（待受行数）
      DIG           = 200,   -- 根层：清掉一行「含垃圾的行」额外奖励
      EAT_WITH_G    = 250,   -- 根层：场上已有未清垃圾时再吃一波的额外惩罚
      EAT_AVG       = 0.8,   -- 吃垃圾风险：每行 × 平均高度
      EAT_HL        = 12,    -- 吃垃圾风险：有效高度阈值
      EAT_H         = 12,    -- 吃垃圾风险：超过阈值每行罚分
    }

    local INF = 1e18

    -- ============================================================== JS 语义辅助
    -- JS 的 ToBoolean：nil / false / 0 / "" / NaN 为假，其余为真。
    -- （Lua 里 0 和 "" 都是真，所以外部输入必须过这一层。）
    local function truthy(v)
      if v == nil or v == false then return false end
      local tv = type(v)
      if tv == "number" then
        if v ~= v then return false end          -- NaN
        return v ~= 0
      end
      if tv == "string" then return v ~= "" end
      return true
    end

    -- JS 的 `v | 0`：截断成 32 位有符号整数。nil / 非数字 / NaN -> 0。
    local function i32(v)
      if type(v) ~= "number" then return 0 end
      if v ~= v then return 0 end
      if v >= 0 then v = math.floor(v) else v = math.ceil(v) end
      if v > 4611686018427387904 or v < -4611686018427387904 then return 0 end
      v = v & 0xFFFFFFFF
      if v >= 0x80000000 then return v - 0x100000000 end
      return v
    end

    -- JS 的 `v >>> n`：先按无符号 32 位解释，再右移。
    local function ushr(v, n)
      return (v & 0xFFFFFFFF) >> n
    end

    -- ============================================================== 方块几何
    -- BASE_MATRIX / 旋转 / 踢墙表：与 src/shared/engine.js 完全一致
    -- （照抄 qxqy/blockfall/game.lua 里已经对齐过的那份）。
    -- 这里整个塞进一个嵌套函数，只为省 local 配额（Lua 单函数 200 个 local 的硬上限）。
    local SHAPES, kickTable = (function()
      local BASE_MATRIX = {
        I = { { 0, 0, 0, 0 }, { 1, 1, 1, 1 }, { 0, 0, 0, 0 }, { 0, 0, 0, 0 } },
        J = { { 1, 0, 0 }, { 1, 1, 1 }, { 0, 0, 0 } },
        L = { { 0, 0, 1 }, { 1, 1, 1 }, { 0, 0, 0 } },
        O = { { 1, 1 }, { 1, 1 } },
        S = { { 0, 1, 1 }, { 1, 1, 0 }, { 0, 0, 0 } },
        T = { { 0, 1, 0 }, { 1, 1, 1 }, { 0, 0, 0 } },
        Z = { { 1, 1, 0 }, { 0, 1, 1 }, { 0, 0, 0 } },
      }

      -- engine.js rotateMatrix：out[r][c] = m[n-1-c][r]（0 基）
      local function rotateMatrix(m)
        local n = #m
        local out = {}
        for r = 1, n do
          out[r] = {}
          for c = 1, n do out[r][c] = m[n - c + 1][r] end
        end
        return out
      end

      -- SHAPES[type][rot] = { cells = { {r,c}, ... } (0 基), size = n }
      local SHAPES = {}
      for _, tn in ipairs(PNAME) do
        local states, m = {}, BASE_MATRIX[tn]
        for s = 0, 3 do
          local cells = {}
          for r = 1, #m do
            for c = 1, #m do
              if m[r][c] == 1 then cells[#cells + 1] = { r - 1, c - 1 } end
            end
          end
          states[s] = { cells = cells, size = #m }
          m = rotateMatrix(m)
        end
        SHAPES[tn] = states
      end

      -- 踢墙偏移：x 向右为正，y 向下为正（engine.js 原值）
      local KICK_JLSTZ = {
        ["01"] = { { 0, 0 }, { -1, 0 }, { -1, -1 }, { 0, 2 }, { -1, 2 } },
        ["10"] = { { 0, 0 }, { 1, 0 }, { 1, 1 }, { 0, -2 }, { 1, -2 } },
        ["12"] = { { 0, 0 }, { 1, 0 }, { 1, 1 }, { 0, -2 }, { 1, -2 } },
        ["21"] = { { 0, 0 }, { -1, 0 }, { -1, -1 }, { 0, 2 }, { -1, 2 } },
        ["23"] = { { 0, 0 }, { 1, 0 }, { 1, -1 }, { 0, 2 }, { 1, 2 } },
        ["32"] = { { 0, 0 }, { -1, 0 }, { -1, 1 }, { 0, -2 }, { -1, -2 } },
        ["30"] = { { 0, 0 }, { -1, 0 }, { -1, 1 }, { 0, -2 }, { -1, -2 } },
        ["03"] = { { 0, 0 }, { 1, 0 }, { 1, -1 }, { 0, 2 }, { 1, 2 } },
      }
      local KICK_I = {
        ["01"] = { { 0, 0 }, { -2, 0 }, { 1, 0 }, { -2, 1 }, { 1, -2 } },
        ["10"] = { { 0, 0 }, { 2, 0 }, { -1, 0 }, { 2, -1 }, { -1, 2 } },
        ["12"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { -1, -2 }, { 2, 1 } },
        ["21"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { 1, 2 }, { -2, -1 } },
        ["23"] = { { 0, 0 }, { 2, 0 }, { -1, 0 }, { 2, -1 }, { -1, 2 } },
        ["32"] = { { 0, 0 }, { -2, 0 }, { 1, 0 }, { -2, 1 }, { 1, -2 } },
        ["30"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { 1, 2 }, { -2, -1 } },
        ["03"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { -1, -2 }, { 2, 1 } },
      }
      -- engine.js 的 tune.srsPlus 默认 true，所以 I 实际走 KICK_I_PLUS；
      -- game.lua 的 tune.srsPlus 也是 true。两支都留着，取默认那一支。
      local KICK_I_PLUS = {
        ["01"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { -2, 1 }, { 1, -2 } },
        ["12"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { -1, -2 }, { 2, 1 } },
        ["23"] = { { 0, 0 }, { 2, 0 }, { -1, 0 }, { 2, -1 }, { -1, 2 } },
        ["30"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { 1, 2 }, { -2, -1 } },
        ["10"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { -1, 2 }, { 2, -1 } },
        ["21"] = { { 0, 0 }, { -2, 0 }, { 1, 0 }, { -2, -1 }, { 1, 2 } },
        ["32"] = { { 0, 0 }, { 1, 0 }, { -2, 0 }, { 1, -2 }, { -2, 1 } },
        ["03"] = { { 0, 0 }, { -1, 0 }, { 2, 0 }, { 2, 1 }, { -1, -2 } },
      }
      -- 180° 踢墙：原 quad.js 只做 cw/ccw，从不做 180°，所以这里不被调用；
      -- 保留只为「表和 engine.js 一字不差」这个要求（值和 engine.js:51-56 相同）。
      local KICK_180 = {
        ["02"] = { { 0, 0 }, { 0, -1 }, { 1, -1 }, { -1, -1 }, { 1, 0 }, { -1, 0 } },
        ["20"] = { { 0, 0 }, { 0, 1 }, { -1, 1 }, { 1, 1 }, { -1, 0 }, { 1, 0 } },
        ["13"] = { { 0, 0 }, { 1, 0 }, { 1, -2 }, { 1, -1 }, { 0, -2 }, { 0, -1 } },
        ["31"] = { { 0, 0 }, { -1, 0 }, { -1, -2 }, { -1, -1 }, { 0, -2 }, { 0, -1 } },
      }
      -- engine.js kickTable(type)：I 用 SRS+（srsPlus 默认 true），其余 JLSTZ
      local function kickTable(name)
        if name == "I" then return KICK_I_PLUS end
        return KICK_JLSTZ
      end

      return SHAPES, kickTable
    end)()

    -- ============================================================== 预计算表
    local POP, LOWB, BIT, GAPM = {}, {}, {}, {}
    -- SWAR 列计数增量：每列占 6 bit（10 列共 60 bit，最大行数 40 < 64），
    -- 一次加法就把一行里所有置位列的「上方实心格数」同时 +1。
    local INC = {}
    local GD, KICKT = {}, {}          -- GD[t][rot] / KICKT[t][from*4+to]
    local TABLES_OK = false

    local function initTables()
      if TABLES_OK then return end
      POP[0] = 0
      LOWB[0] = -1
      for i = 1, 1023 do
        POP[i] = POP[i >> 1] + (i & 1)
        LOWB[i] = ((i & 1) ~= 0) and 0 or (LOWB[i >> 1] + 1)
      end
      for i = 0, 1023 do
        local mm, v = i, 0
        while mm ~= 0 do
          local lb = mm & (-mm)
          v = v + (1 << (LOWB[lb] * 6))
          mm = mm ~ lb
        end
        INC[i] = v
      end
      for c = 0, COLSN - 1 do
        BIT[c] = 1 << c
        GAPM[c] = FULLM ~ (1 << c)      -- JS: FULLM ^ (1 << c)
      end
      for t = 0, 6 do
        local name = PNAME[t + 1]
        local rots = {}
        for rot = 0, 3 do
          local cells = SHAPES[name][rot].cells
          local minC, maxC, minR, maxR = 99, -99, 99, -99
          local drs, dcs = {}, {}
          for k = 1, #cells do
            local rr, cc = cells[k][1], cells[k][2]
            drs[#drs + 1] = rr
            dcs[#dcs + 1] = cc
            if cc < minC then minC = cc end
            if cc > maxC then maxC = cc end
            if rr < minR then minR = rr end
            if rr > maxR then maxR = rr end
          end
          -- 按行合并掩码（相对 minC 列），放置时左移到实际列
          local uDr, uMask = {}, {}
          for k = 1, #drs do
            local dr, rel = drs[k], dcs[k] - minC
            local found = -1
            for q = 1, #uDr do
              if uDr[q] == dr then found = q; break end
            end
            if found < 0 then
              uDr[#uDr + 1] = dr
              uMask[#uMask + 1] = 1 << rel
            else
              uMask[found] = uMask[found] | (1 << rel)
            end
          end
          rots[rot] = {
            minC = minC, maxC = maxC, minR = minR, maxR = maxR,
            width = maxC - minC + 1,
            drs = uDr, masks = uMask, cnt = #uDr,
          }
        end
        GD[t] = rots
        -- 踢墙表：字符串键 "从"+"到"
        local kt = kickTable(name)
        local arr = {}
        for from = 0, 3 do
          for d = 0, 1 do
            local to = (from + ((d ~= 0) and 3 or 1)) & 3
            arr[from * 4 + to] = kt[tostring(from) .. tostring(to)] or { { 0, 0 } }
          end
        end
        KICKT[t] = arr
      end
      TABLES_OK = true
    end

    -- ============================================================== 模块级缓冲
    local DROPC, EVALC, EVALH = {}, {}, {}
    local SIMB, ROOTB, TESTB = {}, {}, {}

    -- 根 BFS 队列
    local BFS_MAX = 2200
    local BFS_ROT, BFS_X, BFS_Y = {}, {}, {}
    local BFS_PAR, BFS_ACT = {}, {}
    local BFS_VIS = {}
    local BFS_STAMP, BFS_N, BFS_HEAD = 0, 0, 0
    local ACTNAME = { [0] = "left", [1] = "right", [2] = "soft", [3] = "cw", [4] = "ccw" }

    -- 根 BFS 落点去重
    local PL_VIS = {}
    local PL_STAMP = 0
    local PO_ROT, PO_X, PO_Y, PO_ST = {}, {}, {}, {}
    local PO_N = 0

    -- 棋盘池：每次规划重置，避免每次 new 造成 GC
    local BPOOL, BPOOL_N = {}, 0
    local function boardGet()
      if BPOOL_N < #BPOOL then
        BPOOL_N = BPOOL_N + 1
        return BPOOL[BPOOL_N]
      end
      local b = {}
      BPOOL[#BPOOL + 1] = b
      BPOOL_N = BPOOL_N + 1
      return b
    end

    -- 根候选
    local RSIZE = 192
    local R_SCORE, R_PLAN, R_PACK, R_B2B, R_COMBO = {}, {}, {}, {}, {}
    local R_IDX, R_HOLD, R_ACC, R_BOARD, R_RISE = {}, {}, {}, {}, {}
    local RN = 0

    -- 深层子节点描述（先收集、再排序、最后物化棋盘）
    local CMAX = 4096
    local CD_PAR, CD_ROT, CD_X, CD_Y = {}, {}, {}, {}
    local CD_ACC, CD_PACK, CD_B2B, CD_COMBO = {}, {}, {}, {}
    local CD_IDX, CD_HOLD, CD_SCORE, CD_USED = {}, {}, {}, {}
    local CD_T, CD_RISE = {}, {}
    local CDN = 0

    -- 层节点（原 JS 的 `var LMAX = 64` 只用于 new Array(LMAX)，从不读取，故省略）
    local L_BOARD, L_PACK, L_B2B, L_COMBO = {}, {}, {}, {}
    local L_IDX, L_HOLD, L_ACC, L_ROOT, L_SCORE, L_RISE = {}, {}, {}, {}, {}, {}
    local N_BOARD, N_PACK, N_B2B, N_COMBO = {}, {}, {}, {}
    local N_IDX, N_HOLD, N_ACC, N_ROOT, N_SCORE, N_RISE = {}, {}, {}, {}, {}, {}

    -- 当前规划上下文
    local PCS, NPCS = {}, 0
    local C_RISE = 0
    local BEST_SCORE, BEST_PLAN = -INF, nil
    local FALLBACK_SCORE, FALLBACK_PLAN = -INF, nil
    local SIM_LINES, SIM_ATK, SIM_B2B, SIM_COMBO, SIM_PACK, SIM_ATK_PEN = 0, 0, 0, 0, 0, 0
    local SIM_CANCELED = 0
    local SIM_GLINES = 0
    local GARB_ROWS, GARB_COUNT = {}, 0
    local DROP_MAXH = 0

    -- 搜索上下文（必须在使用它的 simPlace / resolveLock 之前声明，
    -- 否则 Lua 会把这些名字解析成全局变量）
    local C_PACK, C_B2B, C_COMBO, C_ACC = 0, false, -1, 0
    local C_ROOT = -1        -- 深层：根候选下标；根层：-1
    local C_PARENT = -1      -- 深层：父节点下标
    local C_LEAF = false     -- 这一层是否是最后一层
    local CUR_BOARD = nil

    -- ============================================================== 基础位运算工具
    local function masksFromBoard(board, g)
      for r = 0, TOTR - 1 do
        local row = board[r]
        local m = 0
        if row then
          for c = 0, COLSN - 1 do
            if truthy(row[c]) then m = m | BIT[c] end
          end
        end
        g[r] = m
      end
    end

    local function copyBoard(dst, src)
      for r = 0, TOTR - 1 do dst[r] = src[r] end
    end

    -- 垃圾格在页面/模拟器里是字符串 "G"，也兼容 {t="G"}
    local function garbageFromBoard(board, out)
      local any, cnt = 0, 0
      for r = 0, TOTR - 1 do
        local row = board[r]
        local m = 0
        if row then
          for c = 0, COLSN - 1 do
            local cell = row[c]
            if truthy(cell) then
              local isG = false
              if cell == "G" then
                isG = true
              elseif type(cell) == "table" and cell.t == "G" then
                isG = true
              end
              if isG then m = m | BIT[c]; cnt = cnt + 1 end
            end
          end
        end
        out[r] = m
        if m ~= 0 then any = 1 end
      end
      GARB_COUNT = cnt
      return any
    end

    -- 每列最高已填行 -> DROPC；返回 maxH
    local function computeDropTop(g)
      local rem = FULLM
      local maxH = 0
      for c = 0, COLSN - 1 do DROPC[c] = TOTR end
      for r = 0, TOTR - 1 do
        local m = g[r]
        if m ~= 0 then
          local mm = m & rem
          while mm ~= 0 do
            local lb = mm & (-mm)
            local c = LOWB[lb]
            DROPC[c] = r
            mm = mm ~ lb
          end
          rem = rem & (~m)
          if rem == 0 then break end
        end
      end
      for c = 0, COLSN - 1 do
        local h = (DROPC[c] >= TOTR) and 0 or (TOTR - DROPC[c])
        if h > maxH then maxH = h end
      end
      DROP_MAXH = maxH
      return maxH
    end

    -- 从上方自由下落的落点（假设棋盘「每列从底向上连续」时精确；
    -- 有悬空/空洞时调用方再补一次 fits 检查）
    local function dropLanding(t, rot, left)
      local gd = GD[t][rot]
      local drs, masks, cnt = gd.drs, gd.masks, gd.cnt
      local y = TOTR
      for k = 1, cnt do
        local mm = masks[k]
        local mt = TOTR
        while mm ~= 0 do
          local lb = mm & (-mm)
          local c = left + LOWB[lb]
          local tv = DROPC[c]
          if tv < mt then mt = tv end
          mm = mm ~ lb
        end
        local yy = mt - 1 - drs[k]
        if yy < y then y = yy end
      end
      return y
    end

    local function fitsPose(g, t, rot, x, y)
      local gd = GD[t][rot]
      local left = x + gd.minC
      if left < 0 or left + gd.width > COLSN then return false end
      local drs, masks, cnt = gd.drs, gd.masks, gd.cnt
      for k = 1, cnt do
        local rr = y + drs[k]
        if rr >= TOTR then return false end
        if rr >= 0 and (g[rr] & (masks[k] << left)) ~= 0 then return false end
      end
      return true
    end

    local function fitsSpawn(g, t, x, y)
      local gd = GD[t][0]
      local left = x + gd.minC
      if left < 0 or left + gd.width > COLSN then return false end
      local drs, masks, cnt = gd.drs, gd.masks, gd.cnt
      for k = 1, cnt do
        local rr = y + drs[k]
        if rr < 0 or rr >= TOTR then return false end
        if (g[rr] & (masks[k] << left)) ~= 0 then return false end
      end
      return true
    end

    local function spawnY(g, t)
      local x0 = (t == O_T) and 4 or 3
      for up = 0, SPU do
        if fitsSpawn(g, t, x0, BUFR - up) then return BUFR - up end
      end
      return -1
    end

    -- 从当前姿态硬降到落点（用于 BFS 的每个可达状态）
    local function ghostY(g, t, rot, x, y)
      local gd = GD[t][rot]
      local left = x + gd.minC
      if left < 0 or left + gd.width > COLSN then return -999 end
      local y0 = dropLanding(t, rot, left)
      if y0 < -gd.minR then return -999 end
      local yy = (y > y0) and y or y0
      while fitsPose(g, t, rot, x, yy + 1) do yy = yy + 1 end
      if yy + gd.minR < 0 then return -999 end
      if yy + gd.maxR >= TOTR then return -999 end
      return yy
    end

    -- ============================================================== 模拟落子 + 消行
    local function simPlace(g, t, rot, x, y)
      local gd = GD[t][rot]
      local left = x + gd.minC
      local drs, masks, cnt = gd.drs, gd.masks, gd.cnt
      for r = 0, TOTR - 1 do SIMB[r] = g[r] end
      for k = 1, cnt do
        local rr = y + drs[k]
        if rr >= 0 and rr < TOTR then
          SIMB[rr] = SIMB[rr] | (masks[k] << left)
        end
      end
      local lines = 0
      SIM_GLINES = 0
      for k = 1, cnt do
        local r2 = y + drs[k]
        if r2 >= 0 and r2 < TOTR and SIMB[r2] == FULLM then
          lines = lines + 1
          if (GARB_ROWS[r2] or 0) ~= 0 then SIM_GLINES = SIM_GLINES + 1 end
        end
      end
      if lines > 0 then
        local w = TOTR - 1
        for r = TOTR - 1, 0, -1 do
          local v = SIMB[r]
          if v ~= FULLM then
            SIMB[w] = v
            w = w - 1
          end
        end
        while w >= 0 do
          SIMB[w] = 0
          w = w - 1
        end
      end
      SIM_LINES = lines
      return lines
    end

    local ATK_BASE = { [0] = 0, [1] = 0, [2] = 1, [3] = 2, [4] = 4 }

    local function comboAtkOf(c)
      if c <= 1 then return 0 end
      if c <= 3 then return 1 end
      if c <= 11 then return 2 end
      return 3
    end

    local function isPerfect(g)
      for r = 0, TOTR - 1 do
        if g[r] ~= 0 then return false end
      end
      return true
    end

    local function packRows(pack)
      local s, p = 0, pack
      while p > 0 do
        s = s + (p & 15)
        p = ushr(p, 4)
      end
      return s
    end

    local function maxHeightOf(g)
      for r = 0, TOTR - 1 do
        if g[r] ~= 0 then return TOTR - r end
      end
      return 0
    end

    -- 计算这一手的攻击并推进 b2b/combo/待受垃圾队列。
    -- 调用前：C_PACK / C_B2B / C_COMBO 已设好；SIMB 是落完的棋盘，SIM_LINES 是消行数。
    local function resolveLock(pieceT)
      local n, b2bPrev, comboPrev = SIM_LINES, C_B2B, C_COMBO
      -- 视野里已经吃过垃圾（抬升还没实物压入棋盘）→ 不允许判全消
      local perfect = false
      if n > 0 then perfect = (C_RISE == 0) and isPerfect(SIMB) end
      local hard = (n >= 4) or perfect
      local isB2B = (n > 0) and hard and b2bPrev
      local extra = (n > 0) and comboAtkOf(comboPrev + 1) or 0
      local atk = 0
      if n > 0 then
        atk = ATK_BASE[n] or 0
        if isB2B then atk = atk + 1 end
        if perfect then atk = atk + 5 end
        atk = atk + extra
      end
      local pack = C_PACK
      local canceled = 0
      local left = atk
      while left > 0 and pack > 0 do
        local w0 = pack & 15
        if left >= w0 then
          left = left - w0
          canceled = canceled + w0
          pack = ushr(pack, 4)
        else
          pack = (pack & (~15)) | (w0 - left)     -- JS: (pack & ~15) | (w0 - left)
          canceled = canceled + left
          left = 0
        end
      end
      SIM_ATK = atk
      SIM_PACK = pack
      SIM_CANCELED = canceled
      -- 注意：这里不能用 `(n > 0) and hard or b2bPrev` —— hard 是 false 时
      -- Lua 的 and/or 会落到 or 分支，而 JS 的三元是 `n > 0 ? hard : b2bPrev`。
      if n > 0 then
        SIM_B2B = hard
        SIM_COMBO = comboPrev + 1
      else
        SIM_B2B = b2bPrev
        SIM_COMBO = -1
      end
      -- I 浪费惩罚：低压力、干净局面里把 I 拿去消 1~3 行
      if pieceT == I_T and n > 0 and n < 4 then
        local threat = packRows(pack)
        if threat <= 0 and comboPrev <= 1 and maxHeightOf(SIMB) <= 9 then
          if n == 1 then
            SIM_ATK_PEN = W.IWASTE1
          elseif n == 2 then
            SIM_ATK_PEN = W.IWASTE2
          else
            SIM_ATK_PEN = W.IWASTE3
          end
        else
          SIM_ATK_PEN = 0
        end
      else
        SIM_ATK_PEN = 0
      end
      return atk
    end

    -- ============================================================== 局面评估
    local EV_HOLES, EV_MAXH, EV_WELL, EV_READY = 0, 0, -1, 0

    local function evalBoard(g, b2b, combo, holdT, rise)
      -- 热路径（每片调用数百次）：数组/权重先拷到 register 局部变量，避免每行重复
      -- GETUPVAL/GETTABLE。算法与顺序不变，只是减少解释器指令。
      local T, C, FM = TOTR, COLSN, FULLM
      local pop, lowb, bits, gapm, inc = POP, LOWB, BIT, GAPM, INC
      local evalc, evalh = EVALC, EVALH
      local w = W
      local wHole, wHDep, wHDep2, wHRow = w.HOLE, w.HDEPTH, w.HDEPTH2, w.HOLEROW
      local wRowT, wColT, wBump, wBump2, wPitP, wAvg = w.ROWTRANS, w.COLTRANS, w.BUMP, w.BUMP2, w.PIT_PEN, w.AVGH
      local wRdy, wRdy4 = w.READY, w.READY4
      local wB2B, wCombo, wHoldI, wHoldIHi = w.B2B, w.COMBO, w.HOLD_I, w.HOLD_I_HI
      local wHighD, wHighD2, wHigh16, wHigh19, wHigh19_2 = w.HIGH_D, w.HIGH_D2, w.HIGH16, w.HIGH19, w.HIGH19_2

      -- 1) 每列最高已填行
      local rem = FM
      for i = 0, C - 1 do evalc[i] = T end
      for i = 0, T - 1 do
        local m = g[i]
        if m ~= 0 then
          local mm = m & rem
          while mm ~= 0 do
            local lb = mm & (-mm)
            evalc[lowb[lb]] = i
            mm = mm ~ lb
          end
          rem = rem & (~m)
          if rem == 0 then break end
        end
      end
      local maxH, avgH = 0, 0
      for i = 0, C - 1 do
        local h = (evalc[i] >= T) and 0 or (T - evalc[i])
        evalh[i] = h
        avgH = avgH + h
        if h > maxH then maxH = h end
      end
      avgH = avgH / C
      local effMaxH = maxH + rise
      local avgEffH = avgH + rise

      -- 2) 洞 / 洞深 / 含洞行：用 SWAR 打包的每列实心格计数（6 bit/列）替代逐列再扫一遍。
      --    洞深仍是“该洞上方实心格数封顶 8”，与 JS 逐格判定等价。
      local seen, holes, hDepth, hDepth2, holeRows = 0, 0, 0, 0, 0
      local solids = 0
      for i = 0, T - 1 do
        local m = g[i]
        local hd = seen & (~m) & FM
        if hd ~= 0 then
          holes = holes + pop[hd]
          holeRows = holeRows + 1
          local x = hd
          while x ~= 0 do
            local lb = x & (-x)
            local dep = (solids >> (lowb[lb] * 6)) & 63
            if dep > 8 then dep = 8 end
            hDepth = hDepth + dep
            hDepth2 = hDepth2 + dep * dep
            x = x ~ lb
          end
        end
        seen = seen | m
        solids = solids + inc[m]
      end

      -- 3) 行/列跳变（合并为一次从堆顶向下的遍历，顺序与旧版相同）
      local rowTrans, colTrans = 0, 0
      local startRow = T - maxH
      local prev = (maxH > 0) and g[startRow] or 0
      for i = startRow, T - 1 do
        local m = g[i]
        rowTrans = rowTrans + pop[((m ~ (m << 1)) & FM)] + ((m >> (C - 1)) & 1)
        if i > startRow then colTrans = colTrans + pop[m ~ prev] end
        prev = m
      end
      if maxH > 0 then colTrans = colTrans + pop[g[T - 1]] end

      -- 4) 动态井列（与 JS 2026-12-15 版同口径）
      local minH = 99
      for i = 0, C - 1 do
        if evalh[i] < minH then minH = evalh[i] end
      end
      local bestWellScore, bestWell, bestWellRdy = -99999, 0, 0
      local wellBon = w.WELL_BON
      for i = 0, C - 1 do
        if evalh[i] <= minH + 2 then
          local rdy = 0
          local gm = gapm[i]
          local wr = T - 1 - evalh[i]
          while wr >= 0 and g[wr] == gm and rdy < 4 do
            rdy = rdy + 1
            wr = wr - 1
          end
          local wsc = wellBon[i + 1] + rdy * wRdy * ((evalh[i] > 0) and 0.35 or 1)
            - (evalh[i] - minH) * 14
          if wsc > bestWellScore then
            bestWellScore = wsc
            bestWell = i
            bestWellRdy = rdy
          end
        end
      end

      -- 台阶（井列两侧豁免）
      local bump1, bump2 = 0, 0
      for i = 0, C - 2 do
        if i ~= bestWell and i + 1 ~= bestWell then
          local dh = evalh[i] - evalh[i + 1]
          if dh < 0 then dh = -dh end
          bump1 = bump1 + dh
          local d5 = (dh > 5) and 5 or dh
          bump2 = bump2 + d5 * d5
        end
      end

      -- 5) 非井列的深坑罚分
      local pitPen = 0
      for i = 0, C - 1 do
        if i ~= bestWell then
          local lp2 = (i > 0) and evalh[i - 1] or evalh[i + 1]
          local rp2 = (i < C - 1) and evalh[i + 1] or evalh[i - 1]
          local adj2 = (lp2 < rp2) and lp2 or rp2
          local pit2 = adj2 - evalh[i]
          if pit2 >= 3 then pitPen = pitPen + (pit2 - 2) end
        end
      end

      -- 6) 汇总
      local s = 0
      s = s + bestWellScore
      if bestWellRdy >= 4 and effMaxH < 12 then s = s + wRdy4 end
      s = s - (wHole * holes + wHDep * hDepth + wHDep2 * hDepth2 + wHRow * holeRows)
      s = s - (wRowT * rowTrans + wColT * colTrans)
      s = s - (wBump * bump1 + wBump2 * bump2 + wPitP * pitPen)
      s = s - wAvg * avgEffH
      if effMaxH > 13 then
        local d1 = effMaxH - 13
        s = s - (wHighD * d1 + wHighD2 * d1 * d1)
      end
      if effMaxH >= 16 then
        local d2v = effMaxH - 16
        s = s - wHigh16 * d2v * d2v
      end
      if effMaxH >= 19 then
        local d3 = effMaxH - 19
        s = s - (wHigh19 * d3 + wHigh19_2 * d3 * d3)
      end
      if b2b then s = s + wB2B end
      if combo > 1 then s = s + wCombo * ((combo > 5) and 5 or combo) end
      if holdT == I_T then s = s + ((effMaxH < 14) and wHoldI or wHoldIHi) end
      EV_HOLES, EV_MAXH, EV_WELL, EV_READY = holes, maxH, bestWell, bestWellRdy
      return s
    end

    -- 生成位检查（考虑抬升 lift 行：抬升后新行 r 对应原行 r+lift）
    local function canSpawnLift(g, t, lift, clutch)
      local x0 = (t == O_T) and 4 or 3
      local gd = GD[t][0]
      local left = x0 + gd.minC
      if left < 0 or left + gd.width > COLSN then return false end
      local drs, masks, cnt = gd.drs, gd.masks, gd.cnt
      for pass = 0, 1 do
        if not (pass == 1 and not clutch) then
          local y0 = (pass == 0) and (BUFR - SPU) or 0
          local y1 = (pass == 0) and BUFR or (BUFR - SPU - 1)
          for y = y0, y1 do
            local ok = true
            for q = 1, cnt do
              local rr = y + drs[q] + lift
              if rr >= TOTR then
                ok = false
                break                      -- 落到新垃圾行里 = 放不下
              end
              if rr >= 0 and (g[rr] & (masks[q] << left)) ~= 0 then
                ok = false
                break
              end
            end
            if ok then return true end
          end
        end
      end
      return false
    end

    -- ============================================================== 根层 BFS
    local function bfsKey(rot, x, y)
      return ((rot * 13 + (x + 2)) * TOTR + y)
    end

    local function placeKey(rot, left, y)
      return ((rot * COLSN + left) * TOTR + y)
    end

    local function bfsPush(rot, x, y, par, act)
      local key = bfsKey(rot, x, y)
      if BFS_VIS[key] == BFS_STAMP then return end
      if BFS_N >= BFS_MAX then return end
      BFS_VIS[key] = BFS_STAMP
      BFS_ROT[BFS_N] = rot
      BFS_X[BFS_N] = x
      BFS_Y[BFS_N] = y
      BFS_PAR[BFS_N] = par
      BFS_ACT[BFS_N] = act
      BFS_N = BFS_N + 1
    end

    -- 从 (rot0,x0,y0) 出发 BFS 找全部可达落点（去重）。2026-12-15：拆成 Begin +
    -- 分片的 Step，每步最多处理 limit 个队列节点；BFS 顺序/PO_* 结果与旧 rootBfs 相同。
    local function rootBfsBegin(g, t, rot0, x0, y0)
      BFS_STAMP = BFS_STAMP + 1
      BFS_N = 0
      BFS_HEAD = 0
      PL_STAMP = PL_STAMP + 1
      PO_N = 0
      bfsPush(rot0, x0, y0, -1, -1)
    end

    local function rootBfsStep(g, t, limit)
      local head = BFS_HEAD
      local n = 0
      while head < BFS_N and n < limit do
        BOT_TICK()                                  -- 让出点 1：根层 BFS 每弹出一个队列节点
        local rot, x, y = BFS_ROT[head], BFS_X[head], BFS_Y[head]
        local gy = ghostY(g, t, rot, x, y)
        if gy ~= -999 then
          local gd = GD[t][rot]
          local left = x + gd.minC
          local pk = placeKey(rot, left, gy)
          if PL_VIS[pk] ~= PL_STAMP then
            PL_VIS[pk] = PL_STAMP
            if PO_N < 256 then
              PO_ROT[PO_N] = rot
              PO_X[PO_N] = x
              PO_Y[PO_N] = gy
              PO_ST[PO_N] = head
              PO_N = PO_N + 1
            end
          end
        end
        if fitsPose(g, t, rot, x - 1, y) then bfsPush(rot, x - 1, y, head, 0) end
        if fitsPose(g, t, rot, x + 1, y) then bfsPush(rot, x + 1, y, head, 1) end
        if fitsPose(g, t, rot, x, y + 1) then bfsPush(rot, x, y + 1, head, 2) end
        if t ~= O_T then
          local to = (rot + 1) & 3
          local tab = KICKT[t][rot * 4 + to]
          for i = 1, #tab do
            local kx, ky = x + tab[i][1], y + tab[i][2]
            if fitsPose(g, t, to, kx, ky) then
              bfsPush(to, kx, ky, head, 3)
              break
            end
          end
          local to2 = (rot + 3) & 3
          local tab2 = KICKT[t][rot * 4 + to2]
          for j = 1, #tab2 do
            local kx2, ky2 = x + tab2[j][1], y + tab2[j][2]
            if fitsPose(g, t, to2, kx2, ky2) then
              bfsPush(to2, kx2, ky2, head, 4)
              break
            end
          end
        end
        head = head + 1
        n = n + 1
      end
      BFS_HEAD = head
      return head >= BFS_N
    end

    -- 把 BFS 状态链还原成动作数组（不含 hard）
    local PATHBUF = {}
    local function rebuildPath(stateIdx)
      local n, idx = 0, stateIdx
      while idx >= 0 and BFS_PAR[idx] >= 0 and n < 60 do
        PATHBUF[n] = BFS_ACT[idx]
        n = n + 1
        idx = BFS_PAR[idx]
      end
      local out = {}
      for i = n - 1, 0, -1 do
        out[#out + 1] = ACTNAME[PATHBUF[i]]
      end
      return out
    end

    -- ============================================================== 搜索核心
    local function updateBest(score, plan)
      if score > BEST_SCORE then
        BEST_SCORE = score
        BEST_PLAN = plan
      end
    end

    -- 处理一次落子（根层与深层共用）。
    -- 返回 0=死/非法（丢弃）、1=已作为叶节点/失败处理、2=已收集为待展开子节点。
    local function processPlacement(t, rot, x, y, nIdx, nHold, planIn)
      BOT_TICK()                                    -- 让出点 2：每个落子节点（此刻未改任何状态）
      simPlace((C_PARENT >= 0) and L_BOARD[C_PARENT] or CUR_BOARD, t, rot, x, y)
      resolveLock(t)
      local atk2 = SIM_ATK - SIM_ATK_PEN
      local acc2 = C_ACC + atk2
      local b2b2, combo2, pack2 = SIM_B2B, SIM_COMBO, SIM_PACK
      local rise2 = C_RISE
      local planOut = (C_ROOT == -1) and planIn or R_PLAN[C_ROOT]
      if not planOut then planOut = planIn end
      local bonus = 0

      if SIM_LINES == 0 and C_PACK ~= 0 then
        -- 0 消行 → 吃下最老一波：本拍视野里按「下一块出块前抬升 rise 行」建模。
        -- 垃圾行不实物压入（缺口列随机且下一拍才可见；实物压入会高估免费井），
        -- 只把高度偏移、生成位、顶出风险算进去。
        local R = C_PACK & 15
        if R <= 0 then R = 1 end
        rise2 = C_RISE + R
        pack2 = ushr(C_PACK, 4)
        if rise2 >= TOTR then return 0 end                 -- 抬到矩阵顶 = 死
        for rr = 0, rise2 - 1 do
          if (SIMB[rr] or 0) ~= 0 then return 0 end        -- 顶部被挤掉的行有块 = 顶出
        end
        local eMax = DROP_MAXH + C_RISE
        -- 原 JS 这里还有一个 `var eAvg = ...`，之后从未被使用（死代码），故省略。
        local hz = (eMax > W.EAT_HL) and (eMax - W.EAT_HL) or 0
        bonus = bonus - R * (eMax * W.EAT_AVG * 0.5 + hz * W.EAT_H)
        -- 场上已经有没清的垃圾时，再吃一波极易叠成「垃圾千层饼」→ 重罚
        if C_ROOT == -1 and GARB_COUNT > 0 then bonus = bonus - W.EAT_WITH_G end
      end
      -- 下一块生成检查（本手消行才允许 Clutch；吃垃圾的抬升量也要算进去）
      local nt = (nIdx < NPCS) and PCS[nIdx] or -1
      if nt >= 0 and not canSpawnLift(SIMB, nt, rise2, SIM_LINES > 0) then return 0 end

      -- 根层：清掉含垃圾的行 → 挖掘奖励
      if C_ROOT == -1 and SIM_GLINES > 0 then bonus = bonus + SIM_GLINES * W.DIG end
      -- 消行取消掉待受垃圾 → 防御奖励（堆越高、波越大越值）
      if SIM_LINES > 0 and SIM_CANCELED > 0 then
        local threat = packRows(C_PACK)
        local hAbove = (DROP_MAXH > 7) and (DROP_MAXH - 7) or 1
        bonus = bonus + SIM_CANCELED * (hAbove * W.CANCEL_H * 5 +
          ((threat >= W.THREAT_HEAVY) and W.CANCEL_THREAT or 0))
      end
      local sc = acc2 * W.ATK + evalBoard(SIMB, b2b2, combo2, nHold, rise2) + bonus
      if C_LEAF then
        updateBest(sc, planOut)
        return 1
      end
      if C_ROOT == -1 then
        -- 根候选：立刻物化棋盘（根候选数少）
        if RN >= RSIZE then return 1 end
        local bd = boardGet()
        copyBoard(bd, SIMB)
        R_SCORE[RN] = sc
        R_PLAN[RN] = planOut
        R_PACK[RN] = pack2
        R_B2B[RN] = b2b2
        R_COMBO[RN] = combo2
        R_IDX[RN] = nIdx
        R_HOLD[RN] = nHold
        R_ACC[RN] = acc2
        R_BOARD[RN] = bd
        R_RISE[RN] = rise2
        RN = RN + 1
        if sc > FALLBACK_SCORE then
          FALLBACK_SCORE = sc
          FALLBACK_PLAN = planOut
        end
        return 2
      end
      -- 深层子节点描述
      if CDN >= CMAX then return 1 end
      CD_PAR[CDN] = C_PARENT
      CD_ROT[CDN] = rot
      CD_X[CDN] = x
      CD_Y[CDN] = y
      CD_ACC[CDN] = acc2
      CD_PACK[CDN] = pack2
      CD_B2B[CDN] = b2b2
      CD_COMBO[CDN] = combo2
      CD_IDX[CDN] = nIdx
      CD_HOLD[CDN] = nHold
      CD_SCORE[CDN] = sc
      CD_T[CDN] = t
      CD_RISE[CDN] = rise2
      CD_USED[CDN] = false
      CDN = CDN + 1
      return 2
    end

    -- ============================================================== 根层
    -- 根层：当前块 / HOLD 换块。2026-12-15 性能优化：把原来一整块 planBegin 里的
    -- 「所有根落点 processPlacement + HOLD 分支」拆成 ROOT_BATCH 个一组的 planStep 片。
    -- 搜索顺序/评分/tie-break 与旧 buildRoots 逐条一致，只是断点变多，最重一片从根层
    -- 整段（约 80ms luanode）降到一组根落点（约 5~10ms）。
    local ROOT_BATCH = 4
    local ROOT_BFS_BATCH = 96
    local ROOT = {
      stage = 0, pi = 0, count = 0,
      curT = 0, holdT = -1, sw = -1, nIdx2 = 0, canHold = false,
    }

    local function beginRoot(state)
      local cur = state.cur
      local curT = PIDX[cur.type]
      if curT == nil then return false end
      NPCS = 0
      PCS[NPCS] = curT
      NPCS = NPCS + 1
      local nxt = state.next or {}
      local i = 1
      while i <= #nxt and NPCS < 7 do
        local ti = PIDX[nxt[i]]
        if ti ~= nil then
          PCS[NPCS] = ti
          NPCS = NPCS + 1
        end
        i = i + 1
      end
      local holdT = -1
      if state.hold ~= nil and state.hold ~= false then
        local h = PIDX[state.hold]
        if h ~= nil then holdT = h end
      end
      local g = ROOTB
      masksFromBoard(state.board, g)
      garbageFromBoard(state.board, GARB_ROWS)
      local curRot = i32(cur.rot)
      local curX = i32(cur.x)
      local curY = i32(cur.y)
      if curRot < 0 or curRot > 3 then curRot = 0 end
      C_PACK = 0
      local waves = state.garbageWaves or {}
      local wi = 1
      while wi <= #waves and wi <= 8 do
        local wv = i32(waves[wi])
        if wv > 15 then wv = 15 end
        if wv < 0 then wv = 0 end
        C_PACK = i32(C_PACK | (wv << ((wi - 1) * 4)))
        wi = wi + 1
      end
      C_B2B = truthy(state.b2b)
      C_COMBO = (state.combo == nil) and -1 or i32(state.combo)
      C_ACC = 0
      C_ROOT, C_PARENT, C_RISE = -1, -1, 0
      RN = 0
      BEST_SCORE, BEST_PLAN = -INF, nil

      ROOT.curT = curT
      ROOT.holdT = holdT
      ROOT.canHold = (state.canHold == nil) and true or truthy(state.canHold)
      computeDropTop(g)
      rootBfsBegin(g, curT, curRot, curX, curY)
      ROOT.stage = 6
      ROOT.pi = 0
      ROOT.count = 0
      ROOT.sw, ROOT.nIdx2 = -1, -1
      return true
    end

    -- 从根候选里取前 ROOT_KEEP 个物化成第 1 层
    local function seedLayer()
      local m = RN
      local keep = (m < ROOT_KEEP) and m or ROOT_KEEP
      -- 一次性按分数降序排（同分按下标升序）替代 keep×m 的重复线性扫描；
      -- 选择顺序与「每轮扫描取最大、首个优先」完全一致。
      local order = {}
      for i = 0, m - 1 do order[i + 1] = i end
      table.sort(order, function(a, b)
        local sa, sb = R_SCORE[a], R_SCORE[b]
        if sa == sb then return a < b end
        return sa > sb
      end)
      for k = 0, keep - 1 do
        local best = order[k + 1]
        local bestSc = R_SCORE[best]
        L_BOARD[k] = R_BOARD[best]
        L_PACK[k] = R_PACK[best]
        L_B2B[k] = R_B2B[best]
        L_COMBO[k] = R_COMBO[best]
        L_IDX[k] = R_IDX[best]
        L_HOLD[k] = R_HOLD[best]
        L_ACC[k] = R_ACC[best]
        L_SCORE[k] = bestSc
        L_ROOT[k] = best
        L_RISE[k] = R_RISE[best]
      end
      return keep
    end

    -- 分片进度状态。必须声明在 expandNode/finishLayer 之前（它们要读写 PLAN.i / PLAN.d），
    -- 否则 Lua 会把 PLAN 解析成全局 nil。
    -- valid = 有没有一次 planBegin 建过局面。没建过时 planResult() 必须给 {"hard"}，
    --         不能把「上一个局面的结果」当成这一手（那是会下错棋的脏数据）。
    -- i     = 当前层里「下一个要展开的父节点」游标：一层之内会被拆到多次 planStep()。
    -- phase：0 结束 / 1 层 beam（expandNode） / 2 根层分片 / 3 层物化分片 / 4 层排序
    local PLAN = { phase = 0, d = 2, count = 0, i = 0, ret = nil, err = false, valid = false }

    -- 展开一层拆成两半，好让 planStep() 能「一次只处理一个父节点」：
    --   expandNode(i, d)  展开第 i 个父节点的全部落子（rot × left × 正常/换牌三分支）
    --   finishLayer(d)    本层收尾：选前 BEAM 个子节点物化 → 拷进 L_* → 推进层号
    -- 合起来的操作顺序与旧 expandLayer(count, d) 逐条一致（CDN 的编号顺序也没变），
    -- 所以 search 顺序 / 评分 / tie-break 完全不受切片影响。
    local function expandNode(i, d)
      BOT_TICK()                                    -- 让出点 3：每个父节点（现在的最小时间片）
      local isLeaf = (d >= DEPTH)
      local g = L_BOARD[i]
      local idx = L_IDX[i]
      if idx < NPCS then
        local t = PCS[idx]
        computeDropTop(g)
        C_PACK, C_B2B, C_COMBO, C_ACC = L_PACK[i], L_B2B[i], L_COMBO[i], L_ACC[i]
        C_ROOT, C_PARENT, C_LEAF, C_RISE = L_ROOT[i], i, isLeaf, L_RISE[i]
        -- 正常打这块（硬降 + 真实下落补深：可塞进 1 格宽垃圾缺口/屋檐下）
        local rl = ROTN[t]
        for ri = 1, #rl do
          local rot = rl[ri]
          local gd = GD[t][rot]
          local left = 0
          while left + gd.width <= COLSN do
            local y = dropLanding(t, rot, left)
            local okY = (y + gd.minR >= 0)
            if okY then
              while fitsPose(g, t, rot, left - gd.minC, y + 1) do y = y + 1 end
              okY = (y + gd.maxR < TOTR)
            end
            if okY then
              processPlacement(t, rot, left - gd.minC, y, idx + 1, L_HOLD[i], nil)
            end
            left = left + 1
          end
        end
        -- 换牌分支：hold 里有块就打出来；hold 空且当前是 I 时先把 I 存起来
        if L_HOLD[i] >= 0 then
          local sw = L_HOLD[i]
          local swi = ROTN[sw]
          local swHold = t
          for rj = 1, #swi do
            local rot2 = swi[rj]
            local gd2 = GD[sw][rot2]
            local left2 = 0
            while left2 + gd2.width <= COLSN do
              local y2 = dropLanding(sw, rot2, left2)
              local okY2 = (y2 + gd2.minR >= 0)
              if okY2 then
                while fitsPose(g, sw, rot2, left2 - gd2.minC, y2 + 1) do y2 = y2 + 1 end
                okY2 = (y2 + gd2.maxR < TOTR)
              end
              if okY2 then
                processPlacement(sw, rot2, left2 - gd2.minC, y2, idx + 1, swHold, nil)
              end
              left2 = left2 + 1
            end
          end
        elseif t == I_T and idx + 1 < NPCS then
          local nx = PCS[idx + 1]
          local nxi = ROTN[nx]
          for rk = 1, #nxi do
            local rot3 = nxi[rk]
            local gd3 = GD[nx][rot3]
            local left3 = 0
            while left3 + gd3.width <= COLSN do
              local y3 = dropLanding(nx, rot3, left3)
              local okY3 = (y3 + gd3.minR >= 0)
              if okY3 then
                while fitsPose(g, nx, rot3, left3 - gd3.minC, y3 + 1) do y3 = y3 + 1 end
                okY3 = (y3 + gd3.maxR < TOTR)
              end
              if okY3 then
                processPlacement(nx, rot3, left3 - gd3.minC, y3, idx + 2, I_T, nil)
              end
              left3 = left3 + 1
            end
          end
        end
      end
    end

    -- 本层收尾拆成两段，避免「最后一父节点切片」一次做完全部子节点物化：
    --   beginLayerFinish(d)  排序选出 keep 个；无子节点时直接推层
    --   stepMaterialize()    每次物化最多 MAT_BATCH 个子节点，完事后推层
    -- 候选选择顺序/物化编号/拷贝顺序与旧 finishLayer 一致。
    local MAT_BATCH = 6

    local function beginLayerFinish(d)
      local keep = 0
      if d < DEPTH and CDN > 0 then
        keep = (CDN < BEAM) and CDN or BEAM
      end
      if keep > 0 then
        PLAN.matKeep = keep
        PLAN.matNextCount, PLAN.matD = 0, d
        PLAN.phase = 4
        return
      end
      -- 叶子层 / 本层没有子节点：与旧 finishLayer 的 keep=0 分支一致
      BOT_YIELD()
      PLAN.count = 0
      PLAN.d = d + 1
      PLAN.i = 0
      CDN = 0
      PLAN.phase = (PLAN.d <= DEPTH and PLAN.count > 0) and 1 or 0
    end

    -- 排序选择单独一片（luanode 下 table.sort 的耗时并不小，避免和最后父节点叠在一起）
    local function finishSelect()
      local order = {}
      for i = 0, CDN - 1 do order[i + 1] = i end
      table.sort(order, function(a, b)
        local sa, sb = CD_SCORE[a], CD_SCORE[b]
        if sa == sb then return a < b end
        return sa > sb
      end)
      PLAN.order = order
      PLAN.matK = 0
      PLAN.phase = 3
    end

    local function stepMaterialize()
      local k, keep = PLAN.matK, PLAN.matKeep
      local nextCount, d = PLAN.matNextCount, PLAN.matD
      local order = PLAN.order
      local n = 0
      while k < keep and n < MAT_BATCH do
        local best = order[k + 1]
        local bestSc = CD_SCORE[best]
        local par = CD_PAR[best]
        local parBoard = L_BOARD[par]
        -- 物化棋盘：父盘 + 落子 + 消行
        simPlace(parBoard, CD_T[best], CD_ROT[best], CD_X[best], CD_Y[best])
        local nb = boardGet()
        copyBoard(nb, SIMB)
        N_BOARD[nextCount] = nb
        N_PACK[nextCount] = CD_PACK[best]
        N_B2B[nextCount] = CD_B2B[best]
        N_COMBO[nextCount] = CD_COMBO[best]
        N_IDX[nextCount] = CD_IDX[best]
        N_HOLD[nextCount] = CD_HOLD[best]
        N_ACC[nextCount] = CD_ACC[best]
        N_ROOT[nextCount] = L_ROOT[par]
        N_SCORE[nextCount] = bestSc
        N_RISE[nextCount] = CD_RISE[best]
        nextCount = nextCount + 1
        k = k + 1
        n = n + 1
      end
      PLAN.matK, PLAN.matNextCount = k, nextCount
      if k < keep then return end
      -- 把刚物化好的下一层搬进 L_*（旧版在 finishLayer 内一次做完，顺序不变）
      for i = 0, nextCount - 1 do
        L_BOARD[i] = N_BOARD[i]
        L_PACK[i] = N_PACK[i]
        L_B2B[i] = N_B2B[i]
        L_COMBO[i] = N_COMBO[i]
        L_IDX[i] = N_IDX[i]
        L_HOLD[i] = N_HOLD[i]
        L_ACC[i] = N_ACC[i]
        L_ROOT[i] = N_ROOT[i]
        L_SCORE[i] = N_SCORE[i]
        L_RISE[i] = N_RISE[i]
      end
      BOT_YIELD()                                  -- 让出点 4：一层算完
      PLAN.count = nextCount
      PLAN.d = d + 1
      PLAN.i = 0
      CDN = 0                                      -- 下一层从空子节点列表开始（= 旧 expandLayer 开头）
      PLAN.phase = (PLAN.d <= DEPTH and PLAN.count > 0) and 1 or 0
    end

    -- ============================================================== 计划校验
    -- 用与引擎完全一致的规则把计划重放一遍，确保最后确实硬降锁定。
    local function verifyPlan(g0, curT, curRot, curX, curY, holdT, canHold, planTbl)
      local okCall, res = pcall(function()
        local g = TESTB
        copyBoard(g, g0)
        local t, rot, x, y, hold = curT, curRot, curX, curY, holdT
        local canH = truthy(canHold)
        local nxt, nq = {}, 1
        for q = 1, NPCS - 1 do nxt[#nxt + 1] = PCS[q] end
        for a = 1, #planTbl do
          local act = planTbl[a]
          if act == "left" then
            if fitsPose(g, t, rot, x - 1, y) then x = x - 1 end
          elseif act == "right" then
            if fitsPose(g, t, rot, x + 1, y) then x = x + 1 end
          elseif act == "soft" then
            if fitsPose(g, t, rot, x, y + 1) then y = y + 1 end
          elseif act == "cw" or act == "ccw" then
            if t ~= O_T then
              local dir = (act == "cw") and 1 or 3
              local to = (rot + dir) & 3
              local tab = KICKT[t][rot * 4 + to]
              for k = 1, #tab do
                local nx2, ny2 = x + tab[k][1], y + tab[k][2]
                if fitsPose(g, t, to, nx2, ny2) then
                  x, y, rot = nx2, ny2, to
                  break
                end
              end
            end
          elseif act == "hold" then
            if not canH then return false end
            local sw = -1
            if hold >= 0 then
              sw = hold
            elseif nxt[nq] ~= nil then
              sw = nxt[nq]
              nq = nq + 1
            end
            if sw < 0 then return false end
            hold = t
            t = sw
            rot = 0
            local sy = spawnY(g, t)
            if sy < 0 then return false end
            x = (t == O_T) and 4 or 3
            y = sy
            canH = false
          elseif act == "hard" then
            local gy = ghostY(g, t, rot, x, y)
            if gy == -999 then return false end
            simPlace(g, t, rot, x, gy)
            return true
          end
        end
        return false
      end)
      if okCall then return res end
      return false
    end

    -- ============================================================== 主流程（按层可中断）
    -- 千星沙箱没有 coroutine 库（真机日志 `BOT start kind=quad 协程=NO`），所以时间分片
    -- 不能靠协程，改成显式状态机：
    --   planBegin(state)  只做根层初始化 + 当前块的根 BFS（不枚举/评估根落点）
    --   planStep()        先按 ROOT_BATCH 推进根落点（含 HOLD 根），随后每次一个父节点；
    --                     true = 还没算完，false = 算完（含无活可干/出错）
    --   planResult()      取动作表（与旧 computePlan 的返回值逐位一致）
    --   layerCount()      调试用：一次完整 plan 的工作片数上界
    -- `plan(state)` 仍然可用，内部就是 planBegin + while planStep() + planResult，
    -- 所以差分测试跑的依然是同一条层序列、同一份层间状态（不重排、不提前剪枝）。
    -- planBegin 开头把所有模块级缓冲重置干净 → 中途放弃（换局面/重开）后直接再调
    -- planBegin 即可，不会留脏状态。
    local function planBegin(state)
      -- 与旧 computePlan 开头一字不差的复位
      initTables()
      BPOOL_N, RN, CDN = 0, 0, 0
      C_PACK, C_B2B, C_COMBO, C_ACC = 0, false, -1, 0
      C_ROOT, C_PARENT, C_LEAF, C_RISE = -1, -1, false, 0
      BEST_SCORE, BEST_PLAN = -INF, nil
      FALLBACK_SCORE, FALLBACK_PLAN = -INF, nil
      CUR_BOARD = nil
      BOT_TICK_N = 0
      PLAN.phase, PLAN.d, PLAN.count, PLAN.i, PLAN.ret, PLAN.err = 0, 2, 0, 0, nil, false
      PLAN.valid = true
      ROOT.stage = 0
      local okCall, hasRoot = pcall(beginRoot, state)
      if not okCall then
        -- 与旧版一致：任何异常都退化成 {"hard"}
        PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
        return false
      end
      if not hasRoot then
        PLAN.ret = { "hard" }              -- 当前块类型非法，与旧 buildRoots 失败一致
        return false
      end
      -- 根落点 + HOLD 根留给 planStep 分片处理；真正空树在 planStep 里收尾
      PLAN.phase = 2
      return true
    end

    local function planStep()
      if PLAN.phase == 0 then return false end
      -- ⓪ 根层分片：每次推进最多 ROOT_BATCH 个根落点（直接打当前块 / HOLD 换块）。
      --    直接打 → 单独一片做 HOLD 根 BFS → HOLD 根分片 → 单独一片 seedLayer。
      if PLAN.phase == 2 then
        local okRoot = pcall(function()
          -- stage 4：只做 HOLD 根的 BFS 准备（不评估落点，避免与上一批叠帧）
          if ROOT.stage == 4 then
            local sw, nIdx2 = -1, -1
            if ROOT.canHold then
              if ROOT.holdT >= 0 then
                sw = ROOT.holdT
                nIdx2 = 1
              elseif NPCS >= 2 then
                sw = PCS[1]
                nIdx2 = 2
              end
            end
            ROOT.stage = 5
            ROOT.pi, ROOT.count = 0, 0
            if sw >= 0 then
              local sy = spawnY(ROOTB, sw)
              if sy >= 0 then
                local sx = (sw == O_T) and 4 or 3
                computeDropTop(ROOTB)
                rootBfsBegin(ROOTB, sw, 0, sx, sy)
                ROOT.sw, ROOT.nIdx2 = sw, nIdx2
                ROOT.stage = 7
                ROOT.pi = 0
                ROOT.count = 0
              end
            end
            return
          end
          -- stage 6/7：当前块 / HOLD 根的 BFS 分片（每片最多 ROOT_BFS_BATCH 个队列节点）
          if ROOT.stage == 6 or ROOT.stage == 7 then
            local piece = (ROOT.stage == 6) and ROOT.curT or ROOT.sw
            local done = rootBfsStep(ROOTB, piece, ROOT_BFS_BATCH)
            if done then
              if ROOT.stage == 6 then
                ROOT.stage = 1
              else
                ROOT.stage = 2
                if PO_N == 0 then ROOT.stage = 5 end
              end
              ROOT.pi = 0
              ROOT.count = (ROOT.stage == 1 or ROOT.stage == 2) and PO_N or 0
            end
            return
          end
          -- stage 5：只做 seedLayer（排序选出第一层），随后进入 beam 展开
          if ROOT.stage == 5 then
            if DEPTH > 1 and RN > 0 then
              PLAN.count = seedLayer()
              PLAN.d = 2
              PLAN.i = 0
              CDN = 0
              PLAN.phase = 1
            else
              if RN == 0 and BEST_PLAN == nil then PLAN.ret = { "hard" } end
              PLAN.phase = 0
            end
            ROOT.stage = 0
            return
          end
          local n = 0
          while ROOT.pi < ROOT.count and n < ROOT_BATCH do
            local pi = ROOT.pi
            ROOT.pi = pi + 1
            if ROOT.stage == 1 then
              local path = rebuildPath(PO_ST[pi])
              path[#path + 1] = "hard"
              C_PARENT, CUR_BOARD, C_LEAF = -1, ROOTB, (DEPTH <= 1)
              processPlacement(ROOT.curT, PO_ROT[pi], PO_X[pi], PO_Y[pi], 1, ROOT.holdT, path)
            else
              local p2 = rebuildPath(PO_ST[pi])
              p2[#p2 + 1] = "hard"
              table.insert(p2, 1, "hold")
              C_PARENT, CUR_BOARD, C_LEAF = -1, ROOTB, (DEPTH <= 1)
              processPlacement(ROOT.sw, PO_ROT[pi], PO_X[pi], PO_Y[pi], ROOT.nIdx2, ROOT.curT, p2)
            end
            n = n + 1
          end
          if ROOT.pi >= ROOT.count and ROOT.stage == 1 then
            ROOT.stage = 4
            ROOT.pi, ROOT.count = 0, 0
          elseif ROOT.pi >= ROOT.count and ROOT.stage == 2 then
            ROOT.stage = 5
            ROOT.pi, ROOT.count = 0, 0
          end
        end)
        if not okRoot then
          PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
          return false
        end
        return PLAN.phase ~= 0
      end
      -- ④ 本层排序：单独一片（避免和最后父节点/物化叠成一帧）
      if PLAN.phase == 4 then
        if not pcall(finishSelect) then
          PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
          return false
        end
        return PLAN.phase ~= 0
      end
      -- ③ 本层物化：每片最多 MAT_BATCH 个子节点（把“层收尾”从最后一父节点里分出来）
      if PLAN.phase == 3 then
        if not pcall(stepMaterialize) then
          PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
          return false
        end
        return PLAN.phase ~= 0
      end
      -- ① 逐父节点展开：一次 planStep 只做一个父节点（最小时间片）
      if PLAN.i < PLAN.count then
        local i = PLAN.i
        if not pcall(expandNode, i, PLAN.d) then
          PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
          return false
        end
        PLAN.i = i + 1
        if PLAN.i < PLAN.count then return true end   -- 还有父节点 → 本片到此为止
      end
      -- ② 收尾：排序选出 keep 个 → 进入 phase 3 分批物化；叶子/空层直接推层
      if not pcall(beginLayerFinish, PLAN.d) then
        PLAN.phase, PLAN.err, PLAN.ret = 0, true, { "hard" }
        return false
      end
      return PLAN.phase ~= 0
    end

    local function planResult()
      if not PLAN.valid then return { "hard" } end
      if PLAN.err then return { "hard" } end
      if PLAN.ret then return PLAN.ret end
      if BEST_PLAN and #BEST_PLAN > 0 then return BEST_PLAN end
      if FALLBACK_PLAN and #FALLBACK_PLAN > 0 then return FALLBACK_PLAN end
      return { "hard" }
    end

    -- beam 的层数（含根层的上界；仅调试用）。2026-12-15 起根落点、父节点、子节点物化
    -- 都各自分片，实际 planStep 调用次数会更多，不能拿这个值当帧数/片数。
    local function layerCount() return 1 + ((DEPTH > 1) and (DEPTH - 1) or 0) end

    local function computePlan(state)
      planBegin(state)
      while planStep() do end
      return planResult()
    end

    -- ============================================================== 对外入口
    -- 等价于 JS 的 aiASimplePlan(state)
    local function plan(state)
      if state == nil or state.cur == nil or state.board == nil then return { "hard" } end
      local planTbl
      local okCall, res = pcall(computePlan, state)
      if okCall then planTbl = res else planTbl = { "hard" } end
      if planTbl == nil or #planTbl == 0 then planTbl = { "hard" } end
      if planTbl[#planTbl] ~= "hard" then planTbl[#planTbl + 1] = "hard" end
      -- 可执行性校验：不可执行就退回硬降（一定合法）
      local okVerify, vres = pcall(function()
        initTables()
        local g = TESTB
        masksFromBoard(state.board, g)
        local curT = PIDX[state.cur.type]
        if curT == nil then return nil end        -- JS: return ["hard"]
        local holdT = -1
        if state.hold ~= nil and state.hold ~= false then
          local h = PIDX[state.hold]
          if h ~= nil then holdT = h end
        end
        NPCS = 0
        PCS[NPCS] = curT
        NPCS = NPCS + 1
        local nxt = state.next or {}
        local i = 1
        while i <= #nxt and NPCS < 7 do
          local ti = PIDX[nxt[i]]
          if ti ~= nil then
            PCS[NPCS] = ti
            NPCS = NPCS + 1
          end
          i = i + 1
        end
        local canHold = (state.canHold == nil) and true or truthy(state.canHold)
        return verifyPlan(g, curT, i32(state.cur.rot), i32(state.cur.x), i32(state.cur.y),
          holdT, canHold, planTbl)
      end)
      if not okVerify then return { "hard" } end
      if vres == nil or vres == false then return { "hard" } end
      return planTbl
    end

    return {
      plan       = plan,        -- 一次性算完（同步；行为与老版本逐位一致）
      planBegin  = planBegin,   -- 时间分片：建根层 + 第 1 层，返回 true = 还有层要算
      planStep   = planStep,    -- 时间分片：推进一层，返回 true = 还没算完
      planResult = planResult,  -- 时间分片：取动作表
      layerCount = layerCount,  -- 调试：一次完整 plan 的工作片数上界
      setTuning  = setTuning,
      getTuning  = getTuning,
    }
  end)()

  BFBOT.quad = quadPlan
end
