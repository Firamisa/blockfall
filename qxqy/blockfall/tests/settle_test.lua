-- 奇域结算回归：顶出/对手顶出时发 `BF_Settle`，一局只发一次，载荷按模式映射
--   官方规则：结算只能由服务端节点图「结算关卡」触发 → 客户端只发信号（本测试盯的就是信号）。
-- 运行：node <luanode> qxqy/blockfall/tests/settle_test.lua

local PREFAB_TXT = 1073741850

local controls, nextId = {}, 0
local function newControl(prefab)
  nextId = nextId + 1
  local c = { id = nextId, prefabIndex = prefab, active = true, visible = true,
    px = 0, py = 0, w = 0, h = 0, keyFns = {}, cursorFns = {} }
  function c:SetPivot() end
  function c:SetAnchorMin() end
  function c:SetAnchorMax() end
  function c:SetAnchoredPosition(x, y) self.px, self.py = x, y end
  function c:SetSizeDelta(w, h) self.w, self.h = w, h end
  function c:SetImage(_k, asset) self.asset = asset end
  function c:SetActive(v) self.active = v end
  function c:SetVisible(v) self.visible = v end
  function c:SetAsFirstSibling() end
  function c:SetAsLastSibling() end
  function c:SetLocalRotation(x, y, z) self.rotZ = z or 0 end
  function c:GetLocalRotation() return 0, 0, self.rotZ or 0 end
  function c:AddKeyEventListener(ev, fn) self.keyFns[ev] = fn end
  function c:RemoveKeyEventListener() end
  function c:RemoveAllKeyEventListeners() self.keyFns = {} end
  function c:AddCursorEventListener(ev, fn) self.cursorFns[ev] = fn end
  function c:GetChild() return nil end
  function c:GetChildren() return {} end
  controls[#controls + 1] = c
  return c
end

local root = newControl(1073741846)
root.name = "root"
_G.printerr = function() end
_G.Color = function(r, g, b, a) return { r = r, g = g, b = b, a = a } end

local KE = {}
for i, n in ipairs({
  "KeyboardMoveLeftKeyDown", "KeyboardMoveLeftKeyUp", "KeyboardMoveRightKeyDown",
  "KeyboardMoveRightKeyUp", "KeyboardMoveBackwardKeyDown", "KeyboardMoveBackwardKeyUp",
  "KeyboardMoveForwardKeyDown", "KeyboardMoveForwardKeyUp", "KeyboardJumpKeyDown",
  "KeyboardJumpKeyUp", "KeyboardInteractKeyDown", "KeyboardInteractKeyUp",
  "KeyboardDropKeyDown", "KeyboardDropKeyUp", "KeyboardSprintKeyDown", "KeyboardSprintKeyUp",
  "KeyboardCraftspersonKey16Down", "KeyboardCraftspersonKey18Down",
  "KeyboardCraftspersonKey19Down", "KeyboardCraftspersonKey20Down",
  "KeyboardCraftspersonKey21Down", "KeyboardCraftspersonKey22Down",
  "KeyboardCraftspersonKey36Down", "KeyboardCraftspersonKey37Down",
  "KeyboardCraftspersonKey38Down", "KeyboardCraftspersonKey39Down",
  "KeyboardCharacterSkill1KeyDown", "KeyboardCharacterSkill2KeyDown",
  "KeyboardCharacterSkill3KeyDown",
}) do KE[n] = i end
local KB = {}
do
  local names = { "MoveForwardKey", "MoveBackwardKey", "MoveLeftKey", "MoveRightKey",
    "SwitchToWalkOrRunKey", "SprintKey", "JumpKey", "DropKey", "OpenShortcutWheelKey",
    "InteractKey", "NormalAttackKey", "CharacterSkill1Key", "CharacterSkill2Key",
    "CharacterSkill3Key", "CharacterSkill4Key", "None" }
  for i = 1, 43 do names[#names + 1] = "CraftspersonKey" .. i end
  for _, n in ipairs(names) do KB[n] = #KB + 1 end
end

_G.Enum = {
  KeyEventType = KE,
  ImageSource = { StaticReference = 1 },
  ImageType = { Basic = 1, Stretch = 2 },
  TextHorizontalAlignment = { Left = 1, Middle = 2, Right = 3 },
  TextVerticalAlignment = { Top = 1, Middle = 2, Bottom = 3 },
  KeyboardKeyCode = KB,
  ControllerKeyCode = { None = 1 },
  CursorEventType = { CursorClick = 1, CursorDown = 2, CursorUp = 3 },
  CustomVariableEntityType = { PlayerSelf = 1 },
  Device = { KeyboardAndMouse = 1, Mobile = 2, Controller = 3, MobileController = 4 },
}
_G.CANVAS_W, _G.CANVAS_H = 1920, 1080

-- 记录所有 ServerSignal（名称 + 整数参数）
local signals = {}
local seatValue = 4     -- 模拟服务端在「关卡开始时」写入玩家实体的 BF_Seat
_G.game = {
  InstantiateClientUIControl = function(p) return newControl(p) end,
  GetUICanvasSize = function() return _G.CANVAS_W, _G.CANVAS_H end,
  GetClientUIRoots = function() return { root } end,
  GetDevice = function() return nil end,
  GetGlobalCustomVariableValue = function(_, name)
    if name == "BF_Seat" then return seatValue end
    return nil
  end,
  ServerSignal = function(name)
    local rec = { name = name, ints = {}, strings = {} }
    signals[#signals + 1] = rec
    local sig = {}
    -- 注意是方法调用 sig:AddInt(v)：第一个参数是 self
    sig.AddInt = function(_, v) rec.ints[#rec.ints + 1] = v; return sig end
    sig.AddString = function(_, v) rec.strings[#rec.strings + 1] = v; return sig end
    sig.SendSignal = function() rec.sent = true end
    return sig
  end,
}
_G.script = { object = root, EnableUpdate = function() end, RegisterServerSignalHandler = function() end }

do
  local ok, err = pcall(dofile, "qxqy/blockfall/blockfall-real.lua")
  if not ok then print("LOAD FAIL: " .. tostring(err)); os.exit(1) end
  local ok2, err2 = pcall(OnStart)
  if not ok2 then print("OnStart FAIL: " .. tostring(err2)); os.exit(1) end
end

local BF = _G.BF
local fails, checks = 0, 0
local function check(name, cond, extra)
  checks = checks + 1
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end

local function settleSignals()
  local out = {}
  for _, s in ipairs(signals) do
    if s.name == "BF_Settle" then out[#out + 1] = s end
  end
  return out
end

local function clearSignals() signals = {} end

-- 让玩家顶出（真实路径）：把生成区堵住（行 -2..2、留第 9 列不消除），再硬降 → 出块时生成失败
local function forceTopout()
  BF.reset(true)
  BF.loadBoard(nil)
  for r = -2, 2 do
    for c = 0, 8 do BF.setCell(r, c, "J") end
  end
  BF.update(0.1)         -- 越过「防误硬降」的 50ms 窗口（硬降在出块后 50ms 内会被忽略）
  BF.hardDrop()          -- 锁块（0 消行）→ 进入「出块间隔」
  -- 出块间隔（默认 80ms）走完才会真正 spawn → 生成区被堵 → 顶出 → view.setOver → 发结算
  BF.update(0.1)
  BF.update(0.1)
end

-- 1) 单人（马拉松）：顶出 → **只记录胜场**（参数1=0），不结算
do
  clearSignals()
  BF.setMode("marathon")
  BF.nav("playing")
  BF.reset(true)
  forceTopout()
  local s = settleSignals()
  check("结算：单人顶出会发一次 BF_Settle（记录胜场）", #s == 1, #s)
  if #s == 1 then
    local p = s[1].ints
    check("结算：载荷是 7 个整数（动作/分数/消行/等级/用时/胜场/玩家序号）", #p == 7, #p)
    check("结算：第7参数带上本机玩家序号（BF_Seat=4）", p[7] == 4, p[7])
    check("结算：顶出只发「记录胜场」（动作=0）", p[1] == 0, p[1])
    check("结算：分数/消行/等级/用时/胜场都带上了",
      p[2] >= 0 and p[3] == 0 and p[4] == 1 and p[5] >= 0 and p[6] == 1,
      table.concat(p, ","))
    check("结算：信号已真的 SendSignal", s[1].sent == true)
  end
end

-- 2) 一局只记录一次（后续帧 / 重复 setOver 不再发）
do
  local before = #settleSignals()
  BF.update(0.016)
  BF.update(0.016)
  BF.settleRecord()                 -- 手动再调一次也不该重复发
  check("结算：同一局只会记录一次胜场", #settleSignals() == before, #settleSignals())
end

-- 2.5) 手动结算：再发一次，动作=1
do
  local before = #settleSignals()
  BF.settle()
  local s = settleSignals()
  check("结算：手动结算会再发一次信号", #s == before + 1, #s - before)
  if #s > 0 then
    local p = s[#s].ints
    check("结算：手动结算是动作=1（立刻结算）", p[1] == 1, p[1])
    check("结算：手动结算也带着胜场", p[6] == 1, p[6])
  end
  BF.settle()
  check("结算：同一局手动结算只发一次", #settleSignals() == before + 1, #settleSignals() - before)
end

-- 3) 练习模式：顶出按「未定」（result=0）
do
  clearSignals()
  BF.setMode("practice")
  BF.nav("playing")
  BF.reset(true)
  forceTopout()
  local s = settleSignals()
  check("结算：练习模式顶出也发信号", #s == 1, #s)
  -- 「只要玩过就算胜利」：练习模式也只记录胜场（动作=0）
  if #s == 1 then check("结算：练习模式也只记录胜场（动作=0）", s[1].ints[1] == 0, s[1].ints[1]) end
end

-- 4) 人机对战：对手顶出 → 胜利；自己顶出 → 失败
do
  clearSignals()
  BF.setMode("versus")
  BF.nav("playing")
  BF.reset(true)
  -- 让对手直接判负：把 BOT 棋盘填满后推一帧（botTick 里会 Bot.over → vsResult="win"）
  BF.botLoad({ board = (function()
    local b = {}
    for r = 1, 40 do b[r] = "##########" end
    return b
  end)(), cur = nil, queue = { "T", "I", "L" }, hold = nil, canHold = true, pending = 0, atk = {} })
  BF.update(0.016)
  local s = settleSignals()
  check("结算：对手顶出会发信号", #s >= 1, #s)
  if #s >= 1 then check("结算：对手顶出也只记录胜场（动作=0）", s[1].ints[1] == 0, s[1].ints[1]) end

  clearSignals()
  BF.botLoad(nil)
  BF.reset(true)
  forceTopout()
  s = settleSignals()
  check("结算：自己顶出会发信号", #s >= 1, #s)
  if #s >= 1 then check("结算：人机对战自己顶出也只记录胜场（动作=0）", s[1].ints[1] == 0, s[1].ints[1]) end
end

-- 5) 结算载荷与当前局面一致（分数/消行/等级/用时）
do
  BF.setMode("marathon")
  BF.nav("playing")
  BF.reset(true)
  local st = BF.state()
  local p = BF.settlePayload()
  check("结算：载荷里的分数/消行/等级和 state 一致",
    p[2] == st.score and p[3] == st.lines and p[4] == st.level,
    string.format("payload=%s/%s/%s state=%s/%s/%s", p[2], p[3], p[4], st.score, st.lines, st.level))
end

print(string.format("\n%d 项失败 / %d 项断言", fails, checks))
if fails > 0 then os.exit(1) end
