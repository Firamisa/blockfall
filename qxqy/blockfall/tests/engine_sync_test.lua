-- 千星规则层同步回归（对齐 2026-12-19/20/21 Web engine.js）：
--   A. All-Mini 判定（T 三角优先 / 不可动规则 / allMini 默认关）与 Spin 文案颜色
--   B. Mini 攻击表 0/0/2/3、计分 100/200/400/800、kind/piece
--   C. 玩家与 BOT 共用消行后 clearWait 220 → spawnWait 80 窗口、spawnHold
--   D. BOT 重力/软降（同帧只一格、lastAction=fall）、15 次锁定重置与强制下落/原地锁定、180° 旋转
--   E. 同一活动时钟下 PPS 500ms staged 到点即结算（玩家/BOT 两个方向）
--   F. BOT 动作节拍：所有动作（含 soft）统一基础节拍 30ms，不读玩家 SDF / 自然重力（12-21）
-- 运行：node _debug/luanode-pkg/cli/luanode.js qxqy/blockfall/tests/engine_sync_test.lua
dofile("qxqy/blockfall/game.lua")
local BF = _G.BF
local fails, total = 0, 0
local function check(name, cond, extra)
  total = total + 1
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end
local function near(a, b, eps) return math.abs((a or 0) - b) <= (eps or 1e-6) end
local function blank()
  local b = {}
  for r = 1, 40 do b[r] = {}; for c = 1, 10 do b[r][c] = 0 end end
  return b
end

-- ============================================================ A. 纯判定
check("tune.allMini 默认关闭", BF.tune.allMini == false, tostring(BF.tune.allMini))

do
  -- 棋盘上只剩该方块自己的 4 格为空：旋转后向上/下/左/右都移不动
  local function surrounded(type, rot, x, y)
    local b = blank()
    for r = 1, 40 do for c = 1, 10 do b[r][c] = 1 end end
    for _, p in ipairs(BF.occupied(type, rot, x, y)) do
      if p[2] >= 0 and p[2] < 40 and p[1] >= 0 and p[1] < 10 then b[p[2] + 1][p[1] + 1] = 0 end
    end
    return b
  end
  for _, t in ipairs({ "I", "J", "L", "O", "S", "Z" }) do
    local b = surrounded(t, 0, 3, 19)
    local on = BF.detectSpinOn(b, t, 0, 3, 19, "rotate", 0, true)
    local off = BF.detectSpinOn(b, t, 0, 3, 19, "rotate", 0, false)
    local moved = BF.detectSpinOn(b, t, 0, 3, 19, "move", 0, true)
    check("All-Mini 开启：" .. t .. " 四向不可动且最后一步旋转 → Mini Spin",
      on.spin == true and on.mini == true and on.kind == "mini-spin" and on.piece == t, on.kind)
    check("All-Mini 关闭：" .. t .. " 同样的盘面不算 Spin", off.spin == false and off.mini == false)
    check("All-Mini 开启：" .. t .. " 最后一步不是旋转不算 Spin（move/下落/hard 同口径）", moved.spin == false)
  end
  local empty = blank()
  check("空场 O 块并非不可动 → All-Mini 开启也不误判", BF.isImmobileOn(empty, "O", 0, 4, 20) == false)
  -- T：四角围住时仍优先三角规则（完整 T-Spin），不会被通用规则抢成 Mini Spin
  local bt = surrounded("T", 0, 3, 19)
  local tt = BF.detectSpinOn(bt, "T", 0, 3, 19, "rotate", 0, true)
  check("T 块三角成立优先：kind=tspin、mini=false（不落到通用 mini-spin）",
    tt.spin == true and tt.mini == false and tt.kind == "tspin" and tt.piece == "T", tt.kind)
  -- T 三角不成立、但四向不可动：All-Mini 回退为通用 Mini Spin（kind=mini-spin，文案仍 MINI T-SPIN）
  local tf = blank()
  -- T 朝上 rot0 在 (3,20)：占据 (20,4)(21,3)(21,4)(21,5)；只围住四向而不填三角角位
  local function fill(r, c) tf[r + 1][c + 1] = 1 end
  fill(21, 2); fill(21, 6)          -- 左右被挡（同行的两侧）
  fill(19, 4)                       -- 向上被挡
  fill(22, 3); fill(22, 4); fill(22, 5) -- 向下被挡；三角四角 (20,3)(20,5)(22,3)(22,5) 里只有 1 个被占
  local tfall = BF.detectSpinOn(tf, "T", 0, 3, 20, "rotate", 0, true)
  local tfallOff = BF.detectSpinOn(tf, "T", 0, 3, 20, "rotate", 0, false)
  check("T 三角不成立 + All-Mini：四向不可动回退为通用 Mini Spin（kind=mini-spin, piece=T）",
    tfall.spin == true and tfall.mini == true and tfall.kind == "mini-spin" and tfall.piece == "T",
    tostring(tfall.spin) .. "/" .. tostring(tfall.kind))
  check("T 三角不成立 + All-Mini 关闭：不算 Spin", tfallOff.spin == false)
end

-- 文案 / 颜色（engine.js spinDisplayText / spinColorOf）
check("文案：完整 T-Spin = T-SPIN", BF.spinDisplayText({ spin = true, mini = false, piece = "T" }) == "T-SPIN")
check("文案：三角 Mini T-Spin = MINI T-SPIN", BF.spinDisplayText({ spin = true, mini = true, piece = "T", kind = "mini-tspin" }) == "MINI T-SPIN")
check("文案：通用 Mini L/O/I Spin = MINI L-SPIN / MINI O-SPIN / MINI I-SPIN",
  BF.spinDisplayText({ spin = true, mini = true, piece = "L" }) == "MINI L-SPIN"
  and BF.spinDisplayText({ spin = true, mini = true, piece = "O" }) == "MINI O-SPIN"
  and BF.spinDisplayText({ spin = true, mini = true, piece = "I" }) == "MINI I-SPIN")
check("文案：无 Spin 为空串", BF.spinDisplayText({ spin = false, mini = false }) == "" and BF.spinColorOf({ spin = false }) == "")
check("颜色：跟随实际方块（L ffab3d / O ffd93d / I 2ee6f6 / T c05cff）",
  BF.spinColorOf({ spin = true, mini = true, piece = "L" }) == "ffab3d"
  and BF.spinColorOf({ spin = true, mini = true, piece = "O" }) == "ffd93d"
  and BF.spinColorOf({ spin = true, mini = true, piece = "I" }) == "2ee6f6"
  and BF.spinColorOf({ spin = true, mini = false, piece = "T" }) == "c05cff")

-- ============================================================ B. 攻击表 / 计分
do
  local mini = { spin = true, mini = true }
  local full = { spin = true, mini = false }
  local none = { spin = false }
  check("Mini Spin 0/1/2/3 行攻击 = 0/0/2/3",
    BF.attack(0, mini, false, false, 0) == 0 and BF.attack(1, mini, false, false, 0) == 0
    and BF.attack(2, mini, false, false, 0) == 2 and BF.attack(3, mini, false, false, 0) == 3)
  check("Mini Double 续 B2B +1 = 3；Mini Triple 续 B2B +1 = 4",
    BF.attack(2, mini, true, false, 0) == 3 and BF.attack(3, mini, true, false, 0) == 4)
  check("Mini Triple + Combo 附加 2 = 5", BF.attack(3, mini, false, false, 2) == 5)
  check("完整 T-Spin / 普通消行攻击表未变（2/4/6；普通 0/1/2/4）",
    BF.attack(1, full, false, false, 0) == 2 and BF.attack(2, full, false, false, 0) == 4
    and BF.attack(3, full, false, false, 0) == 6 and BF.attack(2, none, false, false, 0) == 1
    and BF.attack(3, none, false, false, 0) == 2 and BF.attack(4, none, false, false, 0) == 4)
end

do
  -- applyScore 是全局函数（规则层入口）；放一块残砖避免误触 Perfect Clear
  BF.tune.mode = "marathon"
  BF.reset(true)
  BF.setCell(0, 0, "J")
  BF.applyScore(3, { spin = true, mini = true, kind = "mini-spin", piece = "L" }, nil)
  local ci = lastClearInfo
  check("计分：Mini Spin Triple 基础分 800（旧 400）", BF.state().score == 800, BF.state().score)
  check("lastClearInfo 带 kind=mini-spin / piece=L / rows=3 / hard=true",
    ci ~= nil and ci.rows == 3 and ci.spin == true and ci.mini == true and ci.kind == "mini-spin"
    and ci.piece == "L" and ci.hard == true and ci.perfect == false,
    ci and (tostring(ci.rows) .. "/" .. tostring(ci.kind) .. "/" .. tostring(ci.piece)))
  check("视图可直接用纯函数得到 MINI L-SPIN 与 L 色 ffab3d",
    BF.spinDisplayText(ci) == "MINI L-SPIN" and BF.spinColorOf(ci) == "ffab3d")
  local before = BF.state().score
  BF.applyScore(2, { spin = true, mini = true, kind = "mini-tspin", piece = "T" }, nil)
  check("Mini T-Spin Double 基础分仍 400；B2B 续上 ×1.5=600，Combo 1 再 +50 → 650",
    BF.state().score - before == 650, BF.state().score - before)
  check("Mini T-Spin 文案 MINI T-SPIN / 颜色 T 紫 c05cff",
    lastClearInfo ~= nil and BF.spinDisplayText(lastClearInfo) == "MINI T-SPIN"
    and BF.spinColorOf(lastClearInfo) == "c05cff")
  -- 新开一局后普通 Single（隔离上一手的 B2B / Combo 加成）
  BF.reset(true)
  BF.setCell(0, 0, "J")
  BF.applyScore(1, { spin = false }, nil)
  check("普通 Single：+100 且 lastClearInfo 不再带 Spin（视图清空文案与颜色）",
    BF.state().score == 100 and lastClearInfo ~= nil and lastClearInfo.spin == false
    and lastClearInfo.piece == "" and BF.spinDisplayText(lastClearInfo) == "",
    tostring(BF.state().score) .. "/" .. tostring(lastClearInfo and lastClearInfo.piece))
end

-- ============================================================ B2. 玩家实际落块：All-Mini 对 O 块生效
do
  local function fillMiniO()
    -- 可见行 17（矩阵 37）cols4,5 挡住上移；可见行18/19（38/39）除 cols4,5 外填满：
    -- O 落 (4,38) 填满两行，且左/右/上/下四向都移不动。
    BF.setCell(12, 0, "J")
    BF.setCell(17, 4, "J"); BF.setCell(17, 5, "J")
    for _, r in ipairs({ 18, 19 }) do
      for c = 0, 9 do if c ~= 4 and c ~= 5 then BF.setCell(r, c, "J") end end
    end
  end
  BF.tune.mode = "practice"                   -- 练习模式：落块前会压撤销快照
  BF.tune.allMini = false
  BF.reset(true)
  fillMiniO()
  BF.spawn("O", false, 0)
  BF.setCur("O", 0, 4, 38)
  BF.rotate(1)
  BF.hardDrop()
  local off = lastClearInfo
  local scoreOff = BF.state().score
  check("玩家 All-Mini 关闭：O 块封死旋转只算普通双消（spin=false, rows=2, +300）",
    off ~= nil and off.spin == false and off.rows == 2 and scoreOff == 300,
    off and (tostring(off.spin) .. "/" .. tostring(off.rows) .. "/" .. tostring(scoreOff)))

  BF.tune.allMini = true
  BF.reset(true)
  fillMiniO()
  BF.spawn("O", false, 0)
  BF.setCur("O", 0, 4, 38)
  BF.rotate(1)
  BF.hardDrop()
  local on = lastClearInfo
  local scoreOn = BF.state().score
  check("玩家 All-Mini 开启：旋转后四向封死的 O → Mini O-Spin Double（kind=mini-spin, piece=O, +400）",
    on ~= nil and on.spin == true and on.mini == true and on.kind == "mini-spin" and on.piece == "O"
    and on.rows == 2 and on.hard == true and scoreOn == 400,
    on and (tostring(on.spin) .. "/" .. tostring(on.kind) .. "/" .. tostring(on.piece) .. "/" .. tostring(scoreOn)))
  -- 撤销 / 重做：快照带上消行信息（含 kind / piece），重做回来文案与颜色依据仍在
  check("练习撤销可用", BF.undo() == true)
  check("撤销回落到上一张消行信息卡（此前为 nil）", lastClearInfo == nil, tostring(lastClearInfo))
  check("练习重做可用", BF.redo() == true)
  check("重做后 Mini O-Spin 信息卡恢复：kind/piece 仍在，文案 MINI O-SPIN + O 色 ffd93d",
    lastClearInfo ~= nil and lastClearInfo.kind == "mini-spin" and lastClearInfo.piece == "O"
    and BF.spinDisplayText(lastClearInfo) == "MINI O-SPIN" and BF.spinColorOf(lastClearInfo) == "ffd93d",
    lastClearInfo and (tostring(lastClearInfo.kind) .. "/" .. tostring(lastClearInfo.piece) .. "/" .. tostring(lastClearInfo.seq)))
  BF.tune.allMini = false
end

-- ============================================================ C. 消行后窗口：玩家 clearWait 220 → spawnWait 80
do
  BF.tune.mode = "practice"
  BF.tune.allMini = false
  BF.reset(true)
  BF.setCell(12, 0, "J")                      -- 残砖避免全消
  for c = 0, 8 do BF.setCell(18, c, "J"); BF.setCell(19, c, "J") end
  BF.spawn("O", false, 0)
  BF.setCur("O", 0, 8, 38)
  BF.hardDrop()
  local st0 = BF.state()
  check("玩家双消锁定：进入消行动画（clearing 非空、cur=nil、尚未出下一块）",
    st0.clearing ~= nil and st0.cur == nil and st0.pieces == 1)
  local spawnedAt, animAt21, afterCollapse = nil, nil, nil
  for f = 1, 40 do
    BF.update(0.01)                           -- 每帧精确 10ms
    local s = BF.state()
    if f == 21 then animAt21 = { clearing = s.clearing ~= nil, cur = s.cur } end
    if f == 22 then afterCollapse = { clearing = s.clearing, cur = s.cur, wait = s.spawnWait } end
    if s.cur ~= nil then spawnedAt = f; break end
  end
  check("玩家：第 21 帧（210ms）仍在消行动画，没有提前出块", animAt21 ~= nil and animAt21.clearing == true and animAt21.cur == nil)
  check("玩家：第 22 帧（220ms）塌陷完成，进入 spawnWait=0 且本帧不出块",
    afterCollapse ~= nil and afterCollapse.clearing == nil and afterCollapse.cur == nil and afterCollapse.wait == 0,
    afterCollapse and tostring(afterCollapse.wait))
  check("玩家：消行后等完整 spawnWait=80ms → 第 30 帧（300ms）才出下一块（旧实现 220ms 立即出）", spawnedAt == 30, spawnedAt)
end

-- ============================================================ D1. BOT 消行后同一窗口
local function fillBotDouble()
  BF.botResetBoard()
  for _, r in ipairs({ 38, 39 }) do
    local cols = {}
    for c = 0, 9 do if c ~= 4 and c ~= 5 then cols[c] = true end end
    BF.botFill(r, cols)
  end
end
do
  BF.tune.mode = "versus"
  BF.tune.vsPreset = "pps"
  BF.tune.allMini = false
  BF.reset(true)
  BF.atkClear()
  botStart("quad", 31)
  local b = BF.bot()
  fillBotDouble()
  local lines = BF.botForceLock("O", 0, 4, 38, "rotate", 0)
  check("BOT 双消锁定：lines=2、进入 clearing、cur=nil、落块数+1",
    lines == 2 and b.clearing ~= nil and b.cur == nil and b.pieces == 1)
  local spawnedAt, at21, at22 = nil, nil, nil
  for f = 1, 40 do
    b.update(10)
    if f == 21 then at21 = { clearing = b.clearing ~= nil, cur = b.cur } end
    if f == 22 then at22 = { clearing = b.clearing, cur = b.cur, wait = b.spawnWait } end
    if b.cur ~= nil then spawnedAt = f; break end
  end
  check("BOT：210ms 仍在消行动画", at21 ~= nil and at21.clearing == true and at21.cur == nil)
  check("BOT：220ms 塌陷并进入 spawnWait=0，本帧不出块", at22 ~= nil and at22.clearing == nil and at22.cur == nil and at22.wait == 0)
  check("BOT：PPS 下同样等完整 80ms → 第 30 帧（300ms）出下一块（不再额外按 PPS 间隔卡出块）", spawnedAt == 30, spawnedAt)
  botStop()
end

-- ============================================================ D2. BOT 重力/软降同源
do
  BF.tune.mode = "versus"
  BF.tune.vsPreset = "pps"
  BF.tune.vsPps = 1.2
  BF.tune.allMini = false
  BF.reset(true)
  botStart("quad", 41)
  local b = BF.bot()
  b.update(16.67)                             -- 空场：先出第一块
  check("BOT.update 空场会自动出第一块", b.cur ~= nil)
  local y0 = b.cur.y
  b.gravityAcc, b.lockAcc, b.lockResets = 990, 0, 0
  b.grounded, b.forcedFall, b.forceLock = false, false, false
  b.lastAction, b.lastKick = "rotate", 0
  b.update(16.67)                             -- 自然重力到点：落 1 格
  check("BOT 自然重力：lastAction 置 fall（旋转后自然落一格取消 Spin）、y+1、锁定额度未被自然下落消耗",
    b.cur ~= nil and b.cur.y == y0 + 1 and b.lastAction == "fall" and b.lockResets == 0 and b.lockFloorRow == y0 + 1 + 1,
    tostring(b.cur and b.cur.y) .. "/" .. tostring(b.lastAction))
  local moved = b.drop()                      -- 同一帧再执行 soft：由刚发生的重力满足，不再追加第二格
  check("BOT soft 与自然重力同帧只落 1 格：drop() 返回 true 但 y 仍为 y0+1、gravityAcc 清 0",
    moved == true and b.cur.y == y0 + 1 and b.gravityAcc == 0, tostring(moved) .. "/" .. tostring(b.cur and b.cur.y))
  b.update(16.67)                             -- 下一帧重力未到点
  check("下一帧重力未到点：不下落", b.cur.y == y0 + 1, b.cur.y)
  moved = b.drop()                            -- 显式 soft 恰好下落一格
  check("BOT 显式 soft：恰好一格、lastAction=fall、成功后 gravityAcc=0",
    moved == true and b.cur.y == y0 + 2 and b.lastAction == "fall" and b.gravityAcc == 0,
    tostring(moved) .. "/" .. tostring(b.cur and b.cur.y) .. "/" .. tostring(b.lastAction))
  check("玩家软降单格间隔（保留给玩家）：PPS/0G 默认 30ms（旧 BOT_SOFT_MS=20 已废弃）",
    near(BF.softDropIntervalMs(), 30, 1e-9) and near(BF.softFallIntervalMs(), 30, 1e-9),
    tostring(BF.softDropIntervalMs()) .. "/" .. tostring(BF.softFallIntervalMs()))
  botStop()
end

-- ============================================================ D3. BOT 动作节拍：所有动作（含 soft）统一 30ms（engine.js botActionTickMs）
do
  BF.tune.mode = "versus"
  BF.tune.vsPreset = "lead"                   -- 0G：只看动作节拍，不受重力影响
  BF.tune.sdf = 8                             -- 玩家 SDF 调小：旧实现会连带缩短 BOT soft 冷却
  BF.reset(true)
  botStart("quad", 43)
  local b = BF.bot()
  b.update(16.67)
  check("BOT 测试局面已出块", b.cur ~= nil)
  check("botActionTickMs：所有动作（含 soft）统一基础节拍 30ms，不读 softFallIntervalMs()",
    BF.botActionTickMs("soft") == 30 and BF.botActionTickMs("hard") == 30
    and BF.botActionTickMs("soft", 60) == 60 and BF.botActionTickMs("hard", 60) == 60,
    tostring(BF.botActionTickMs("soft")) .. "/" .. tostring(BF.botActionTickMs("soft", 60)))
  b.plan = { "soft", "soft", "soft", "soft", "hard" }
  b.planIdx, b.actWaitMs, b.gravityAcc = 1, 0, 0
  local y0 = b.cur.y
  botTick(1000 / 60)
  local y1 = b.cur.y
  check("第 1 帧：到点执行 1 个 soft → 下移 1 格；动作冷却 = BOT_ACT_MS = 30ms（SDF=8 也不缩短）",
    y1 == y0 + 1 and near(b.actWaitMs, 30, 1e-9), tostring(y1 - y0) .. "/" .. tostring(b.actWaitMs))
  botTick(1000 / 60)
  check("第 2 帧：冷却未到（30-16.67=13.33ms）→ 不再动作，不会一帧补多个动作", b.cur.y == y1 and b.actWaitMs > 0, tostring(b.cur.y - y1))
  botTick(1000 / 60)
  check("第 3 帧：冷却到点 → 再 soft 恰好 1 格", b.cur.y == y1 + 1, tostring(b.cur.y - y1))
  -- 高重力（大师 20G）也不缩短 BOT 的动作节拍：旧实现 soft 冷却 = min(speedMs(), softDrop) ≈ 0.83ms
  BF.tune.mode = "master"
  b.clearing, b.spawnWait, b.spawnHold, b.forcedFall, b.forceLock = nil, nil, false, false, false
  b.cur = { type = "T", rot = 0, x = 3, y = 20, uid = 919 }
  b.lockResets, b.lockAcc, b.lockFloorRow, b.grounded = 0, 0, 21, false
  b.plan = { "soft", "soft", "hard" }
  b.planIdx, b.actWaitMs, b.gravityAcc = 1, 0, 0
  botTick(1)                                   -- 20G 下 dt=1ms 自然重力先落 1 格
  check("20G 下 BOT soft 仍按统一节拍 30ms（不再跟随自然重力缩短）",
    near(b.actWaitMs, 30, 1e-9), tostring(b.actWaitMs))
  BF.tune.sdf = 30
  BF.tune.mode = "versus"
  botStop()
end

-- ============================================================ D4. BOT 15 次锁定重置 / 强制下落 / forceLock
do
  BF.tune.mode = "versus"
  BF.tune.vsPreset = "pps"
  BF.reset(true)
  botStart("quad", 51)
  local b = BF.bot()
  b.update(16.67)
  local function placeO(y, floorRow)
    b.clearing, b.spawnWait, b.spawnHold = nil, nil, false
    b.cur = { type = "O", rot = 0, x = 4, y = y, uid = 900 }
    b.canHold, b.lastAction, b.lastKick = false, "spawn", 0
    b.pieces, b.lockResets, b.lockAcc, b.gravityAcc = 0, 0, 0, 0
    b.lockFloorRow, b.grounded, b.forcedFall, b.forceLock = floorRow, true, false, false
  end
  -- (a) 贴地成功横移：消耗 1 次重置、清 lockAcc；不立即锁定，下一次 update 继续正常锁定计时
  placeO(38, 39)
  b.lockAcc = 490
  b.doAction("left")
  check("BOT 成功横移：x-1、lockResets 0→1、lockAcc 清 0（以前 BOT 没有重置）",
    b.cur ~= nil and b.cur.x == 3 and b.lockResets == 1 and b.lockAcc == 0,
    tostring(b.lockResets) .. "/" .. tostring(b.lockAcc))
  b.update(16.67)
  check("贴地横移后续帧：只累计 16.67ms 锁定计时、不足 500ms 不自动锁（旧实现会按旧 lockAcc 锁）",
    b.pieces == 0 and b.cur ~= nil and near(b.lockAcc, 16.67, 0.02), tostring(b.lockAcc))
  -- 对照：不重置时 lockAcc=490 再过一帧自动锁
  placeO(38, 39)
  b.lockAcc = 490
  b.update(16.67)
  check("对照：贴地不操作 lockAcc 490→506.67 ≥500 → 自动锁定、落块数+1",
    b.pieces == 1 and b.cur == nil, tostring(b.pieces))

  -- (b) 用尽 15 次重置且下方完全堵住 → forceLock，下一次 update 开头原地锁定
  BF.botResetBoard()                          -- 清掉上一小节对照锁下的 O
  placeO(38, 39)
  for i = 1, 14 do b.doAction((i % 2 == 1) and "left" or "right") end
  check("BOT 连续 14 次成功横移：lockResets=14，尚未强制锁",
    b.lockResets == 14 and b.forceLock == false and b.cur ~= nil, tostring(b.lockResets))
  b.doAction("left")                          -- 第 15 次：额度用尽
  check("BOT 第 15 次重置耗尽且无法下压：写 forceLock（cur 仍在，等下一次 update 开头锁定）",
    b.lockResets == 15 and b.forceLock == true and b.cur ~= nil and b.pieces == 0 and near(b.lockAcc, 500, 1e-6),
    tostring(b.lockResets) .. "/" .. tostring(b.forceLock) .. "/" .. tostring(b.lockAcc))
  b.update(16.67)
  check("BOT forceLock：下一次 update 开头原地锁定，cur=nil、落块数+1、不消耗额外重力",
    b.forceLock == false and b.cur == nil and b.pieces == 1, tostring(b.pieces))

  -- (c) 用尽重置但下方还有空间：当次动作立即强制下压，落到新的最低行 → 补满重置并继续
  BF.botResetBoard()
  placeO(20, 21)                              -- 悬在空场半空，最低行 21
  b.lockResets, b.grounded = 14, false
  b.doAction("left")
  check("BOT 第 15 次重置耗尽但可下压：立即强制下落 1 格到新最低行 y=21，lockResets 补满回 0、lockAcc 清 0",
    b.cur ~= nil and b.cur.x == 3 and b.cur.y == 21 and b.lockResets == 0 and b.lockFloorRow == 22
    and b.forcedFall == false and b.forceLock == false and b.lockAcc == 0,
    tostring(b.cur and b.cur.x) .. "," .. tostring(b.cur and b.cur.y) .. "/" .. tostring(b.lockResets) .. "/" .. tostring(b.lockFloorRow))
  botStop()
end

-- ============================================================ D5. BOT 180° 旋转 / KICK_180 / O 块 / 别名
do
  BF.tune.mode = "versus"
  BF.tune.vsPreset = "lead"
  BF.reset(true)
  botStart("quad", 61)
  local b = BF.bot()
  local function resetBoard()
    BF.botResetBoard()
    BF.botFill(37, { [3] = true, [5] = true })          -- 屋檐两侧
    for c = 0, 9 do if c ~= 4 then BF.botFill(39, { [c] = true }) end end
    for c = 0, 9 do if c < 3 or c > 5 then BF.botFill(38, { [c] = true }) end end
  end
  resetBoard()
  BF.atkClear()
  -- T 朝上 rot0 已在 TSD 槽正上方一格 (3,37)：不重叠屋檐；180° 原地转成朝下 rot2 正好入位，
  -- 随后 hard 位移为 0 → lastAction 保持 rotate（与玩家「旋转入位后原地硬降」同口径）。
  b.cur = { type = "T", rot = 0, x = 3, y = 37, uid = 1 }
  b.lastAction, b.lastKick, b.canHold, b.clearing = "spawn", 0, false, nil
  b.lockResets, b.forcedFall, b.forceLock, b.lockFloorRow, b.grounded = 0, false, false, 38, false
  b.doAction("180")
  check("BOT 动作 180：T 原地转到 rot=2、lastAction=rotate、lastKick 固定 0（不记段号）",
    b.cur ~= nil and b.cur.rot == 2 and b.cur.x == 3 and b.cur.y == 37 and b.lastAction == "rotate" and b.lastKick == 0,
    tostring(b.cur and b.cur.rot) .. "/" .. tostring(b.lastKick))
  b.doAction("hard")
  check("BOT 180° 入位 TSD：hard 位移为 0 保留 rotate，detectSpinOn 判完整 tspin（piece=T, mini=false），消 2 行",
    b.spinLast ~= nil and b.spinLast.spin == true and b.spinLast.mini == false and b.spinLast.kind == "tspin"
    and b.spinLast.piece == "T" and b.lines == 2 and b.lastAction == "rotate",
    b.spinLast and (tostring(b.spinLast.spin) .. "/" .. tostring(b.spinLast.kind) .. "/" .. tostring(b.lines)))
  check("BOT 180° T-Spin Double 攻击 = 4 行（旧 BOT 不支持 180/会自动跳成普通）",
    #BF.atkQueue() == 1 and BF.atkQueue()[1] == 4, tostring(BF.atkQueue()[1]))
  -- 别名 flip
  resetBoard(); b.clearing = nil; b.spinLast = nil; b.lines = 0
  b.cur = { type = "T", rot = 0, x = 3, y = 20, uid = 2 }
  b.lastAction, b.lastKick = "spawn", 0
  b.doAction("flip")
  check("BOT 动作别名 flip 与 180 等价", b.cur ~= nil and b.cur.rot == 2 and b.lastAction == "rotate" and b.lastKick == 0)
  -- 需要踢墙：地面被占，直接转 rot2 会撞地 → KICK_180 第二段 [0,-1] 上抬成功
  BF.botResetBoard()
  for c = 0, 9 do BF.botFill(39, { [c] = true }) end
  b.clearing = nil
  b.cur = { type = "T", rot = 0, x = 3, y = 37, uid = 3 }
  b.lastAction, b.lastKick = "spawn", 0
  b.doAction("180")
  check("BOT 180 踢墙：贴地旋转走 KICK_180 抬升一段到 y=36、rot=2、lastKick 仍固定 0",
    b.cur ~= nil and b.cur.rot == 2 and b.cur.x == 3 and b.cur.y == 36 and b.lastKick == 0 and b.lastAction == "rotate",
    tostring(b.cur and b.cur.rot) .. "@" .. tostring(b.cur and b.cur.x) .. "," .. tostring(b.cur and b.cur.y))
  -- O 块：原地成功但姿态不变，仍消耗一次锁定重置
  BF.botResetBoard()
  b.cur = { type = "O", rot = 0, x = 4, y = 20, uid = 4 }
  b.lastAction, b.lastKick, b.lockResets, b.lockAcc, b.lockFloorRow, b.forcedFall, b.forceLock = "spawn", 0, 0, 0, 21, false, false
  b.doAction("180")
  check("BOT O 块 180：姿态不变 rot=0、lastAction=rotate/lastKick=0、消耗一次重置",
    b.cur ~= nil and b.cur.rot == 0 and b.cur.x == 4 and b.lastAction == "rotate" and b.lastKick == 0 and b.lockResets == 1)
  botStop()
end

-- ============================================================ B3. BOT 攻击表 / All-Mini / staged 同源
do
  BF.tune.mode = "versus"
  BF.tune.vsPreset = "lead"
  BF.tune.allMini = false
  BF.reset(true); BF.atkClear(); botStart("quad", 71)
  local b = BF.bot()
  local function botMiniO()
    BF.botResetBoard()
    BF.botFill(37, { [4] = true, [5] = true })
    for _, r in ipairs({ 38, 39 }) do
      local cols = {}
      for c = 0, 9 do if c ~= 4 and c ~= 5 then cols[c] = true end end
      BF.botFill(r, cols)
    end
  end
  botMiniO()
  local linesO, atkO, spinO = BF.botForceLock("O", 0, 4, 38, "rotate", 0)
  check("BOT All-Mini 关闭：O 封死旋转只算普通双消（spin=false, lines=2, atk=1）",
    spinO ~= nil and spinO.spin == false and linesO == 2 and atkO == 1, tostring(atkO))
  BF.atkClear()
  BF.tune.allMini = true
  botMiniO()
  local lines1, atk1, spin1 = BF.botForceLock("O", 0, 4, 38, "rotate", 0)
  check("BOT All-Mini 开启：O 旋转封死 → Mini O-Spin Double（kind=mini-spin, piece=O, lines=2, atk=2）",
    spin1 ~= nil and spin1.spin == true and spin1.mini == true and spin1.kind == "mini-spin" and spin1.piece == "O"
    and lines1 == 2 and atk1 == 2,
    spin1 and (tostring(spin1.spin) .. "/" .. tostring(spin1.kind) .. "/" .. tostring(atk1)))
  BF.tune.allMini = false
  botStop()
end

-- ============================================================ E. PPS staged：同一活动时钟，到点即结算（含等号）
do
  BF.tune.mode = "versus"
  BF.tune.vsPreset = "pps"
  BF.tune.allMini = false
  botStop()
  BF.reset(true); BF.atkClear(); botStart("quad", 81)
  local b = BF.bot()
  BF.forcePlayerAttack(2)                     -- 玩家在 playMs=0 出手 → 对手待生效 at=500
  check("PPS staged：玩家出手后攻击进对手待生效队列，不立刻进攻击条",
    BF.stagedRows("bot") == 2 and #b.atkQueue == 0)
  for i = 1, 4 do BF.update(0.1) end
  check("到 playMs=400 仍未成熟", near(BF.state().ms, 400, 1e-6) and BF.stagedRows("bot") == 2 and #b.atkQueue == 0, BF.state().ms)
  BF.update(0.099)                            -- 499ms
  check("到 playMs=499（差 1ms）仍未成熟", near(BF.state().ms, 499, 1e-6) and BF.stagedRows("bot") == 2 and #b.atkQueue == 0, BF.state().ms)
  BF.update(0.001)                            -- 500ms 恰好到期
  check("到 playMs=500 当帧立即成熟为真攻击（<= 含等号，不再拖到下一帧开头）",
    near(BF.state().ms, 500, 1e-6) and BF.stagedRows("bot") == 0 and #b.atkQueue == 1 and b.atkQueue[1] == 2,
    tostring(BF.state().ms) .. "/" .. tostring(#b.atkQueue))
  -- 反向：BOT 在同一活动毫秒 500 出手打玩家 → 玩家待生效 at=1000；期间未成熟时玩家 0 消行不吃 staged
  BF.atkClear()
  BF.tune.allMini = true
  BF.botResetBoard()
  BF.botFill(37, { [4] = true, [5] = true })
  for _, r in ipairs({ 38, 39 }) do
    local cols = {}
    for c = 0, 9 do if c ~= 4 and c ~= 5 then cols[c] = true end end
    BF.botFill(r, cols)
  end
  local _, atkAt500, spinAt500 = BF.botForceLock("O", 0, 4, 38, "rotate", 0)
  check("BOT 在同一 playMs=500 以 Mini O-Spin Double（攻击值 2）出手 → 进玩家待生效队列（不立即进玩家攻击条）",
    spinAt500 ~= nil and spinAt500.spin == true and atkAt500 == 0 and BF.stagedRows() == 2 and #BF.atkQueue() == 0,
    tostring(atkAt500) .. "/" .. tostring(BF.stagedRows()))
  -- 单帧 dt 上限 100ms（engine.js 同规则），按合法帧长推进：500 → 800 → 899 → 900 → 1000
  for i = 1, 3 do BF.update(0.1) end          -- 800ms
  BF.update(0.099)                            -- 899ms
  check("BOT 攻击到 playMs=899 仍未成熟（玩家待受条无已生效波）",
    near(BF.state().ms, 899, 1e-6) and BF.stagedRows() == 2 and #BF.atkQueue() == 0, BF.state().ms)
  BF.update(0.001)                            -- 900ms（仍差 100ms）
  check("playMs=900 仍未到 BOT 的 1000ms 到期点", near(BF.state().ms, 900, 1e-6) and BF.stagedRows() == 2 and #BF.atkQueue() == 0)
  BF.update(0.1)                              -- 1000ms
  check("BOT 攻击在 playMs=1000 当帧成熟进玩家真攻击条（双方同一 +500 规则）",
    near(BF.state().ms, 1000, 1e-6) and BF.stagedRows() == 0 and #BF.atkQueue() == 1 and BF.atkQueue()[1] == 2,
    tostring(BF.state().ms) .. "/" .. tostring(#BF.atkQueue()))
  BF.tune.allMini = false
  botStop()
end

print(string.format("\n%d 项断言，%d 项失败", total, fails))
if fails > 0 then os.exit(1) end
