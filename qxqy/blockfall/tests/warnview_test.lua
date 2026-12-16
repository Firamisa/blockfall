-- 垃圾行抬升预览 / 方块阻挡预警：**视图层**回归（不需要模拟器）
--   用假控件把 blockfall-real.lua 跑起来，然后直接改规则层状态，
--   调 BF.syncWarn()（= V.syncGarbagePreview + V.syncBlockWarn），
--   按「颜色 / 图标」数控件，验证：
--     1. 虚线只在有 G 且开关打开时出现；12 列 × 5 段 + 列间竖向连接
--     2. 变红 = 场地风险（不是 clamped）
--     3. ① 生成位 ❌ 4 个、③ 场地红框 12 条、② HOLD 红框 12 条
--     4. 对手场地红框 12 条 + ❌ 4 个
--     5. 两个开关关掉后，对应控件全部隐藏（engine.js tune 同义）
--     6. ❌ 的落点 = 预测生成位（含抬垃圾后的上移），并裁到场地内
-- 运行：node <luanode> qxqy/blockfall/tests/warnview_test.lua

local PREFAB_IMG = 1073741852
local PREFAB_TXT = 1073741850
local PREFAB_KEYHINT = 1073741856
local IMG_CROSS = 110052

local controls = {}
local nextId = 0
local function newControl(prefab)
  nextId = nextId + 1
  local c = {
    id = nextId, prefabIndex = prefab, alive = true, active = true, visible = true,
    px = 0, py = 0, w = 0, h = 0, fontSize = nil, text = nil, asset = nil, imageColor = nil,
  }
  function c:SetPivot() end
  function c:SetAnchorMin() end
  function c:SetAnchorMax() end
  function c:SetAnchoredPosition(x, y) self.px, self.py = x, y end
  function c:SetSizeDelta(w, h) self.w, self.h = w, h end
  function c:SetImage(_kind, asset) self.asset = asset end
  function c:SetActive(v) self.active = v end
  function c:SetVisible(v) self.visible = v end
  function c:SetAsFirstSibling() end
  function c:SetAsLastSibling() end
  function c:SetLocalRotation(x, y, z) self.rotZ = z or 0 end
  function c:GetLocalRotation() return 0, 0, self.rotZ or 0 end
  function c:AddKeyEventListener() end
  function c:RemoveKeyEventListener() end
  function c:RemoveAllKeyEventListeners() end
  function c:GetChild() return nil end
  function c:GetChildren() return {} end
  function c:AddCursorEventListener() end
  controls[#controls + 1] = c
  return c
end

local root = newControl(1073741846)
root.name = "root"
_G.printerr = function(s) print("[printerr] " .. tostring(s)) end
_G.Color = function(r, g, b, a) return { r = r, g = g, b = b, a = a } end

local KeyEventType = {}
for i, n in ipairs({
  "KeyboardMoveLeftKeyDown", "KeyboardMoveLeftKeyUp", "KeyboardMoveRightKeyDown",
  "KeyboardMoveRightKeyUp", "KeyboardMoveBackwardKeyDown", "KeyboardMoveBackwardKeyUp",
  "KeyboardMoveForwardKeyDown", "KeyboardMoveForwardKeyUp", "KeyboardJumpKeyDown",
  "KeyboardJumpKeyUp", "KeyboardInteractKeyDown", "KeyboardInteractKeyUp",
  "KeyboardDropKeyDown", "KeyboardDropKeyUp", "KeyboardSprintKeyDown", "KeyboardSprintKeyUp",
  "KeyboardCraftspersonKey16Down", "KeyboardCraftspersonKey18Down",
  "KeyboardCraftspersonKey19Down", "KeyboardCraftspersonKey20Down",
  "KeyboardCraftspersonKey21Down", "KeyboardCraftspersonKey36Down",
  "KeyboardCraftspersonKey37Down", "KeyboardCraftspersonKey38Down",
  "KeyboardCraftspersonKey39Down", "KeyboardCharacterSkill1KeyDown",
  "KeyboardCharacterSkill2KeyDown", "KeyboardCharacterSkill3KeyDown",
}) do KeyEventType[n] = i end

local KB = {}
do
  local names = {
    "MoveForwardKey", "MoveBackwardKey", "MoveLeftKey", "MoveRightKey",
    "SwitchToWalkOrRunKey", "SprintKey", "JumpKey", "DropKey",
    "OpenShortcutWheelKey", "InteractKey", "NormalAttackKey",
    "CharacterSkill1Key", "CharacterSkill2Key", "CharacterSkill3Key", "CharacterSkill4Key",
    "None",
  }
  for i = 1, 43 do names[#names + 1] = "CraftspersonKey" .. i end
  for _, n in ipairs(names) do KB[n] = #KB + 1 end
end

_G.Enum = {
  KeyEventType = KeyEventType,
  ImageSource = { StaticReference = 1 },
  ImageType = { Basic = 1, Stretch = 2 },
  TextHorizontalAlignment = { Left = 1, Middle = 2, Right = 3 },
  TextVerticalAlignment = { Top = 1, Middle = 2, Bottom = 3 },
  KeyboardKeyCode = KB,
  CustomVariableEntityType = { PlayerSelf = 1 },
  ControllerKeyCode = { JumpKey = 1, InteractKey = 2 },
  CursorEventType = { CursorClick = 1, CursorDown = 2, CursorUp = 3 },
}
_G.CANVAS_W, _G.CANVAS_H = 1920, 1080
_G.game = {
  InstantiateClientUIControl = function(prefab, parent) return newControl(prefab) end,
  GetUICanvasSize = function() return _G.CANVAS_W, _G.CANVAS_H end,
  GetClientUIRoots = function() return { root } end,
  ServerSignal = function()
    local sig = {}
    sig.AddInt = function() return sig end
    sig.AddString = function() return sig end
    sig.SendSignal = function() end
    return sig
  end,
  GetDevice = function() return nil end,
  GetGlobalCustomVariableValue = function() return nil end,
  PlayAudio2D = function() end,
}
_G.script = {
  object = root,
  EnableUpdate = function() end,
  RegisterServerSignalHandler = function() end,
}

local ok, err = pcall(dofile, "qxqy/blockfall/blockfall-real.lua")
if not ok then print("LOAD FAIL: " .. tostring(err)); os.exit(1) end
local ok2, err2 = pcall(OnStart)
if not ok2 then print("OnStart FAIL: " .. tostring(err2)); os.exit(1) end

local BF = _G.BF
local fails = 0
local function check(name, cond, extra)
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end

-- 颜色分类（V.col 把 hex 变成 Color(r,g,b,a)）
local function isColor(c, r, g, b)
  local k = c.imageColor
  return type(k) == "table" and k.r == r and k.g == g and k.b == b
end
local function countVisible(fn)
  local n = 0
  for _, c in ipairs(controls) do
    if c.active and c.visible and c.prefabIndex == PREFAB_IMG and fn(c) then n = n + 1 end
  end
  return n
end
local function lineCount() return countVisible(function(c) return isColor(c, 128, 132, 140) end) end
local function redLineCount() return countVisible(function(c) return isColor(c, 235, 70, 90) end) end
-- 红框（不含 ❌：❌ 用的是同一颜色，但走的是叉图资源）
-- ❌ 现在是「两条旋转 45° 的细矩形」：旋转 != 0 的是 ❌，其余同色的是红框描边
local function warnCount()
  return countVisible(function(c) return isColor(c, 255, 64, 86) and (c.rotZ or 0) == 0 end)
end
local function crossCount()
  return countVisible(function(c) return isColor(c, 255, 64, 86) and (c.rotZ or 0) ~= 0 end)
end
-- 设计坐标 ← 控件（居中锚点，SCALE=1）
local function rectOf(c)
  local x = c.px + _G.CANVAS_W / 2 - c.w / 2
  local y = _G.CANVAS_H / 2 - c.py - c.h / 2
  return x, y, c.w, c.h
end

-- 可见行 r（0 = 可见顶）→ 设计 y
-- 1920×1080 标准布局（和 _real_view.lua 的公式一致）：
--   cell=48 → SIDE_W=212 → STAGE_W=928 → COL_X=496 → BOARD_X=720；BOARD_Y=76.5
-- 2026-12-15：场地整体上移 10px（给「你 · 胜场 N」腾底部一行），K_BY 76.5 → 66.5
local K_CELL, K_BX, K_BY = 48, 720, 66.5
local function fillRows(fromR, toR, skipCol)
  for r = fromR, toR do
    for c = 0, 9 do
      if c ~= skipCol then BF.setCell(r, c, "I") end
    end
  end
end

-- ---------------------------------------------------------------- 0. 基线
BF.syncWarn()
check("基线：没有任何预警线条/红框", lineCount() == 0 and warnCount() == 0,
  lineCount() .. "/" .. warnCount())

-- ---------------------------------------------------------------- 1. 预览虚线
BF.setMode("versus")
BF.reset(true)
BF.loadBoard(nil)                       -- 空场地
BF.setQueue({ "I", "O", "T" })
BF.clearCur()
BF.setHoldRaw(nil)
BF.setAtkRaw({})
BF.setPendingRaw(0)
BF.setBackfire(4)
BF.botLoad(nil)                         -- 关掉对手
BF.syncWarn()
local nLine = lineCount()
-- 空场地每列等高 → 没有竖向连接段；原版 4/4 虚线：48px 格正好 6 段
check("预览：G=4 → 10 列 × 6 段水平短划 = 60", nLine == 60, nLine)
check("预览：不危险时不画 ❌", crossCount() == 0, crossCount())
check("预览：没有场地风险 → 线是中性灰（不是红）", redLineCount() == 0, redLineCount())

-- 虚线位置：空场地抬 4 行 → 顶部在 20.5-4 = 16.5 行
do
  local found = nil
  for _, c in ipairs(controls) do
    if c.active and c.visible and c.prefabIndex == PREFAB_IMG and isColor(c, 128, 132, 140) then
      local x, y = rectOf(c)
      if math.abs(x - (720 + 0 * K_CELL)) < 2 then found = y; break end
    end
  end
  -- K.BOARD_Y = 66.5，16.5 行 → 66.5 + 16.5*48 = 858.5
  check("预览：虚线画在「抬升后顶部」（16.5 行 → y≈858）",
    found ~= nil and math.abs(found - (K_BY + 16.5 * K_CELL)) < 2.5, tostring(found))
end

-- 变红 = 场地风险（不是 clamped）
do
  BF.reset(true)
  BF.loadBoard(nil)
  fillRows(14, 19, 9)                   -- 6 行、留第 9 列
  BF.setCurRaw("O", 0, 4, 20)
  BF.setBackfire(20)
  BF.syncWarn()
  check("预览：会顶出时线变红", redLineCount() > 0, redLineCount())
  check("预览：变红时不再有灰色线", lineCount() == 0, lineCount())
end

-- 线宽 1px / 短划 4px / 竖向不拉伸（用户 2026-12-14 要求，对齐原版 GP_LINE_CSS / GP_DASH_CSS）
do
  BF.reset(true)
  BF.loadBoard(nil)
  fillRows(4, 19, 9)                    -- 第 9 列空洞 → 该列顶部下坠，会产生竖向连接
  BF.setCurRaw("O", 0, 4, 20)
  BF.setBackfire(3)
  BF.botLoad(nil)
  BF.syncWarn()
  local total, bad, vert = 0, 0, 0
  for _, c in ipairs(controls) do
    if c.active and c.visible and c.prefabIndex == PREFAB_IMG and c.imageColor ~= nil then
      local col = c.imageColor
      local isLine = (col.r == 128 and col.g == 132 and col.b == 140)
        or (col.r == 235 and col.g == 70 and col.b == 90)
      if isLine then
        total = total + 1
        if c.w <= 1 then
          vert = vert + 1
          if c.h > 4 then bad = bad + 1 end          -- 竖向短划不能超过 4px（不能拉伸）
        elseif c.h <= 1 then
          if c.w > 4 then bad = bad + 1 end          -- 横向短划也是 4px
        else
          bad = bad + 1                              -- 既不是 1px 竖线也不是 1px 横线 → 太粗
        end
      end
    end
  end
  check("预览线：线宽 1px、短划 4px、竖向不拉伸（共 " .. total .. " 段）",
    total > 0 and vert > 0 and bad == 0, string.format("bad=%d vert=%d", bad, vert))

  -- 必须**压在网格线上**（用户：整体向左上偏 1px）。网格横线在设计坐标
  -- ROW0_Y + k*CELL（ROW0_Y = BOARD_Y + CELL/2），竖线在 BOARD_X + k*CELL。
  local row0 = math.floor(K_BY + K_CELL / 2 + 0.5)      -- 100.5 → 101
  local offH, offV, checkedH, checkedV = 0, 0, 0, 0
  for _, c in ipairs(controls) do
    if c.active and c.visible and c.prefabIndex == PREFAB_IMG and c.imageColor ~= nil then
      local col = c.imageColor
      local isLine = (col.r == 128 and col.g == 132 and col.b == 140)
        or (col.r == 235 and col.g == 70 and col.b == 90)
      if isLine then
        local x, y, w, h = rectOf(c)
        if c.w <= 1 then
          -- 竖线：x 必须落在 BOARD_X + k*CELL
          checkedV = checkedV + 1
          if ((x - K_BX) % K_CELL) > 0.5 and ((x - K_BX) % K_CELL) < K_CELL - 0.5 then
            offV = offV + 1
          end
        elseif c.h <= 1 then
          -- 横线：y 必须落在网格横线上
          checkedH = checkedH + 1
          local d = (y - row0) % K_CELL
          if d > 0.5 and d < K_CELL - 0.5 then offH = offH + 1 end
        end
      end
    end
  end
  check("预览线：水平段压在网格横线上（不偏 1px）", checkedH > 0 and offH == 0,
    string.format("offH=%d/%d", offH, checkedH))
  check("预览线：竖向段压在网格竖线上（不偏 1px）", checkedV > 0 and offV == 0,
    string.format("offV=%d/%d", offV, checkedV))
end

-- ---------------------------------------------------------------- 2. ① ❌ + ③ 场地红框
do
  BF.reset(true)
  BF.loadBoard(nil)
  fillRows(4, 19, 9)                    -- 16 行
  BF.setQueue({ "O", "T", "L" })
  BF.clearCur()
  BF.setBackfire(3)
  BF.setHoldRaw(nil)
  BF.setCanHold(true)
  BF.syncWarn()
  -- maxH 16 + G 3 = 19 ≥ 17 → ❌；预测生成位 y = 19 → 可见行 -1（场地上方）→ 只有 r≥20 的格子可见
  check("① 生成位：maxH+G ≥ 17 时出现 ❌", crossCount() > 0, crossCount())
  local danger = BF.danger()
  check("① 阈值：16 + 3 = 19 → 危险", danger == true)
  local p = BF.pred()
  check("① 预测：O 块被抬到 y=19", p ~= nil and p.y == 19, p and p.y)
  -- O 在 y=19 占矩阵行 19,20：4 格 × 每格 2 条对角线 = 8 条；行 19 会画到场地顶上方
  check("① 整格：4 格 × 2 条对角线 = 8", crossCount() == 8, crossCount())
  -- ❌ 位置 = 预测生成位每一格（整格，允许超出场地顶）
  do
    local cell = K_CELL
    local inset = math.floor(cell * 0.20 + 0.5)
    local len = (cell - inset * 2) * 1.4142
    local lw = math.max(2, math.floor(cell * 0.10 + 0.5))
    local expected = {}
    for _, q in ipairs(p.cells) do
      local y0 = math.max(0, K_BY + (q.r - 19.5) * cell)
      local cx, cy = K_BX + q.c * cell + cell / 2, y0 + cell / 2
      for _, rot in ipairs({ 45, -45 }) do
        expected[#expected + 1] = { x = cx - len / 2, y = cy - lw / 2, w = len, h = lw, rot = rot }
      end
    end
    local got = {}
    for _, c in ipairs(controls) do
      if c.active and c.visible and c.prefabIndex == PREFAB_IMG and isColor(c, 255, 64, 86)
         and (c.rotZ or 0) ~= 0 then
        local x, y, w, h = rectOf(c)
        got[#got + 1] = { x = x, y = y, w = w, h = h, rot = c.rotZ }
      end
    end
    local okGeo = (#got == #expected) and #got > 0
    if okGeo then
      local function key(t) return string.format("%d|%09.2f|%09.2f", t.rot, t.x, t.y) end
      table.sort(expected, function(a, b) return key(a) < key(b) end)
      table.sort(got, function(a, b) return key(a) < key(b) end)
      for i = 1, #expected do
        local e, g = expected[i], got[i]
        if math.abs(g.x - e.x) > 2 or math.abs(g.y - e.y) > 2
           or math.abs(g.w - e.w) > 2 or math.abs(g.h - e.h) > 1.5 then okGeo = false end
      end
    end
    check("① 位置：每格 2 条对角线（线宽 10%、端点内缩 20%）", okGeo,
      string.format("got %d / want %d", #got, #expected))
    -- 至少有一条对角线画在场地顶之上（原版就是这样，顶栏区域也画）
    local above = 0
    for _, g in ipairs(got) do if g.y < K_BY - 1 then above = above + 1 end end
    check("① 超出场地顶：场上方的动作照原版画出去", above >= 1, above)
  end
end

-- ③ 场地红框 12 条（3 层 × 4 边）
do
  BF.reset(true)
  BF.loadBoard(nil)
  fillRows(4, 19, 9)
  BF.setCurRaw("O", 0, 4, 20)
  BF.setBackfire(20)
  BF.setHoldRaw(nil)
  BF.syncWarn()
  check("③ 场地红框：会顶出时 12 条描边全亮", warnCount() == 12, warnCount())
end

-- ② HOLD 红框
do
  BF.reset(true)
  BF.loadBoard(nil)
  -- HOLD 换牌不看垃圾、只看「标准生成位」：可见区 0..19 还不够，
  -- 必须连缓冲行（矩阵 17..19）都堵住才会真的顶出（和原版 bwHoldTopout 同口径）
  for r = -3, 19 do
    for c = 0, 8 do BF.setCell(r, c, "I") end
  end
  BF.clearCur()
  BF.setHoldRaw("T")
  BF.setCanHold(true)
  BF.setClutch(false)
  BF.setBackfire(0)
  BF.syncWarn()
  check("② HOLD 红框：换牌会顶出 → 12 条描边亮", warnCount() == 12, warnCount())
  check("② HOLD 红框：此时场地不危险（没有当前块）", BF.fieldRisk() == false)
end

-- ---------------------------------------------------------------- 3. 对手场地
do
  BF.reset(true)
  BF.setMode("versus")
  BF.applyDuelLayout()                  -- 电脑端 1v1 完整六列布局（对手棋盘 cell=48）
  BF.loadBoard(nil)                     -- 自己空场
  BF.setBackfire(0)
  BF.setCurRaw("O", 0, 4, 20)
  local botBoard = {}
  for r = 1, 40 do botBoard[r] = ".........." end
  for r = 26, 40 do botBoard[r] = "#########." end     -- 对手 15 行（留第 9 列）
  BF.botLoad({ board = botBoard, cur = { type = "O", rot = 0, x = 4, y = 20 },
    queue = { "T", "I", "L" }, hold = nil, canHold = true, pending = 2, atk = {} })
  BF.syncWarn()
  -- 对手：maxH 15 + G 2 = 17 ≥ 17 → ❌；预测生成位 y=19（T 的 4 格里 1 格在面板上方，也照画）
  check("对手：❌ 4 格 × 2 条对角线 = 8", crossCount() == 8, crossCount())
  do
    -- 完整档右侧也是 20.5 行：格子顶从 boardY+cell/2 开始；预测格中心必须跟着 ROW0_Y。
    local bp = BF.botPred()
    local D = BF.duelLayout()
    local bc = D.botCell or 48
    local centers = {}
    for _, c in ipairs(controls) do
      if c.active and c.visible and c.prefabIndex == PREFAB_IMG and isColor(c, 255, 64, 86)
        and (c.rotZ or 0) ~= 0 then
        local x, y, w, h = rectOf(c)
        centers[#centers + 1] = { x + w / 2, y + h / 2 }
      end
    end
    local matched = 0
    for _, q in ipairs((bp and bp.cells) or {}) do
      local ex = D.botBoardX + q.c * bc + bc / 2
      local ey = D.botRow0Y + (q.r - 20) * bc + bc / 2
      local hits = 0
      for _, p in ipairs(centers) do
        if math.abs(p[1] - ex) < 1 and math.abs(p[2] - ey) < 1 then hits = hits + 1 end
      end
      if hits == 2 then matched = matched + 1 end
    end
    check("对手：20.5 行高度下抬高2格，❌ 每格中心仍对准预测格（4格×2条）",
      D.botRows == 20.5 and matched == 4 and #centers == 8,
      string.format("rows=%s row0Y=%s matched=%d centers=%d", tostring(D.botRows),
        tostring(D.botRow0Y), matched, #centers))
  end
  check("对手：还没到顶出 → 不亮红框", warnCount() == 0, warnCount())
  -- 对手面板也有垃圾预览线（engine.js 对右场地同样调用 drawGarbagePreview）：
-- 电脑端完整单挑布局的对手棋盘格子=48px（六列：对手 HOLD | 棋盘 | NEXT）→
-- 每列 6 段水平（8px 周期）=60；第 9 列空洞（h=0）下坠 15 行=720px → 竖向 floor(720/8)=90 段，预算 128 够
check("对手：垃圾预览线画在面板里（60 水平 + 90 竖向）", lineCount() == 150, lineCount())
  BF.tune.garbagePreview = false
  BF.syncWarn()
  check("对手：关掉预览 → 对手线也没了", lineCount() == 0, lineCount())
  BF.tune.garbagePreview = true
  BF.syncWarn()
  -- 对手堆 18 行 + 2 垃圾：预测生成位被抬到面板上方 → 千星没有「场上溢出区」，
  -- ❌ 无处可画（原版画在面板上方），但场地红框一定亮。这是已知视觉差异，见交接文档。
  local tall = {}
  for r = 1, 40 do tall[r] = ".........." end
  for r = 23, 40 do tall[r] = "#########." end
  BF.botLoad({ board = tall, cur = { type = "O", rot = 0, x = 4, y = 20 },
    queue = { "T", "I", "L" }, hold = nil, canHold = true, pending = 2, atk = {} })
  BF.syncWarn()
  check("对手：18 行 → 会顶出", BF.botRisk() == true)
  check("对手：预测生成位全在面板上方时照样画 ❌ + 亮红框",
    crossCount() == 8 and warnCount() >= 12, crossCount() .. "/" .. warnCount())
end

-- ---------------------------------------------------------------- 4. 开关
do
  BF.reset(true)
  BF.setMode("versus")
  BF.loadBoard(nil)
  fillRows(4, 19, 9)
  BF.setCurRaw("O", 0, 4, 20)
  BF.setBackfire(20)
  BF.botLoad(nil)
  BF.tune.garbagePreview = false
  BF.syncWarn()
  check("开关：关掉「垃圾行预览」→ 一条线都没有", lineCount() == 0 and redLineCount() == 0,
    lineCount() .. "/" .. redLineCount())
  check("开关：关掉预览不影响预警", crossCount() > 0 or warnCount() > 0)
  BF.tune.garbagePreview = true
  BF.tune.blockWarn = false
  BF.syncWarn()
  check("开关：关掉「阻挡预警」→ 红框 / ❌ 全灭", warnCount() == 0 and crossCount() == 0,
    warnCount() .. "/" .. crossCount())
  check("开关：关掉预警不影响预览线", lineCount() > 0 or redLineCount() > 0)
  BF.tune.blockWarn = true
  BF.syncWarn()
  check("开关：都打开 → 线 + 预警同时有", (lineCount() + redLineCount()) > 0 and warnCount() > 0)
end

-- ---------------------------------------------------------------- 5. 设置页两行
do
  BF.nav("settings")
  local a = BF.settingsRow("garbagePreview")
  local b = BF.settingsRow("blockWarn")
  check("设置：垃圾行预览行存在", a ~= nil, a)
  check("设置：阻挡预警行存在", b ~= nil, b)
  check("设置：两行默认显示「开」",
    a ~= nil and BF.settingText(a) == "开" and b ~= nil and BF.settingText(b) == "开",
    tostring(a and BF.settingText(a)) .. "/" .. tostring(b and BF.settingText(b)))
end

print(string.format("\n%d 项失败（控件 %d 个）", fails, #controls))
if fails > 0 then os.exit(1) end
