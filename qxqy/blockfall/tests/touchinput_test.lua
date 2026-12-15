-- 触屏按键 ⇄ 键盘按键：**同一条路径**差分回归
--   触屏侧：触发按钮控件上注册的 CursorDown/CursorUp（= 手指按下/抬起）
--   键盘侧：触发根控件上注册的 KeyDown/KeyUp（= 真按键）
--   两边都从同一局面出发，跑同样的帧数，逐字段比对最终状态。
-- 覆盖 8 个动作 × 3 种时长（0 帧 / 1 帧 / 21 帧）+ 「按住不放」「抬起后状态清干净」。
--
-- 运行：node <luanode> qxqy/blockfall/tests/touchinput_test.lua

local PREFAB_IMG = 1073741852
local PREFAB_TXT = 1073741850

local controls, nextId = {}, 0
local function newControl(prefab)
  nextId = nextId + 1
  local c = {
    id = nextId, prefabIndex = prefab, active = true, visible = true,
    px = 0, py = 0, w = 0, h = 0, fontSize = nil, text = nil,
    keyFns = {}, cursorFns = {},
  }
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
  function c:RemoveKeyEventListener(ev, fn)
    for k, v in pairs(self.keyFns) do if v == fn then self.keyFns[k] = nil end end
  end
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
  "KeyboardCraftspersonKey16Down", "KeyboardCraftspersonKey16Up",
  "KeyboardCraftspersonKey18Down", "KeyboardCraftspersonKey19Down",
  "KeyboardCraftspersonKey19Up", "KeyboardCraftspersonKey20Down",
  "KeyboardCraftspersonKey20Up", "KeyboardCraftspersonKey21Down",
  "KeyboardCraftspersonKey21Up", "KeyboardCraftspersonKey22Down",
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
  ControllerKeyCode = { JumpKey = 1, InteractKey = 2 },
  CursorEventType = { CursorClick = 1, CursorDown = 2, CursorUp = 3 },
  CustomVariableEntityType = { PlayerSelf = 1 },
  Device = { Mobile = 2, MobileController = 3 },
}
_G.CANVAS_W, _G.CANVAS_H = 1920, 1080
_G.game = {
  InstantiateClientUIControl = function(p) return newControl(p) end,
  GetUICanvasSize = function() return _G.CANVAS_W, _G.CANVAS_H end,
  GetClientUIRoots = function() return { root } end,
  GetDevice = function() return nil end,
  GetGlobalCustomVariableValue = function() return nil end,
  ServerSignal = function()
    local s = {}
    s.AddInt = function() return s end
    s.AddString = function() return s end
    s.SendSignal = function() end
    return s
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

-- 画面/状态指纹：动作做完以后逐字段一致，才算「同一个操作」
local function boardSig(b)
  local n, h = 0, 0
  for r = 1, #b do
    for c = 1, #b[r] do
      if b[r][c] ~= 0 then n = n + 1; h = (h * 31 + r * 10 + c) % 1000000007 end
    end
  end
  return n .. "/" .. h
end
local function snap()
  local s = BF.state()
  local cur = s.cur
  return table.concat({
    cur and cur.type or "-", cur and cur.rot or -1, cur and cur.x or -99, cur and cur.y or -99,
    tostring(s.hold), tostring(s.canHold),
    tostring(s.score), tostring(s.lines), tostring(s.level),
    boardSig(s.board), s.over and "1" or "0", s.paused and "1" or "0",
    s.held.L.down and "Ld" or "-", s.held.R.down and "Rd" or "-",
    tostring(s.held.active), tostring(s.held.soft),
    string.format("%.3f", s.held.L.t or 0), string.format("%.3f", s.held.R.t or 0),
  }, "|")
end

-- 同一局面（两个 run 都从这里出发）：空盘 + 固定块 + 固定队列/hold
local function setup()
  BF.nav("playing")
  BF.touchSet(1)                     -- 触屏按钮进入「可见/可触发」状态（touchOn=true）
  BF.reset(true)
  BF.loadBoard(nil)
  BF.setQueue({ "T", "O", "I", "L", "J", "S", "Z" })
  BF.setCurRaw("T", 0, 3, 20)
  BF.setHoldRaw("I")
  BF.setCanHold(true)
  BF.setClutch(false)
  BF.setBackfire(0)
  BF.setPendingRaw(0)
  BF.setAtkRaw({})
end

-- 键盘绑定表（左右手预设 1）：act -> 键名
local function keyNameOf(act)
  local km = BF.keymapData()
  local used = {}
  for _, k in ipairs(km) do
    if k.act == act and k.binds and k.binds[1] ~= nil then return k.binds[1] end
    if k.binds then for _, b in ipairs(k.binds) do used[#used + 1] = b end end
  end
  return nil
end

local ACTS = { "left", "right", "soft", "cw", "ccw", "flip", "hard", "hold" }

-- 0) 每个触屏动作都必须有键盘绑定（否则「对应」无从谈起）
do
  local missing = {}
  for _, act in ipairs(ACTS) do
    if keyNameOf(act) == nil then missing[#missing + 1] = act end
  end
  check("8 个触屏动作都有对应的键盘绑定", #missing == 0, table.concat(missing, ","))
end

-- 1) 逐动作 × 逐时长：键盘 vs 触屏，最终状态必须完全一致
for _, act in ipairs(ACTS) do
  local key = keyNameOf(act)
  local downEv = key and ("Keyboard" .. key .. "Down") or nil
  local upEv = key and ("Keyboard" .. key .. "Up") or nil
  for _, steps in ipairs({ 0, 1, 21 }) do
    setup()
    local boundOk = downEv ~= nil and BF.keyBound(downEv)
    local okDown = boundOk and BF.keyFire(downEv)
    for _ = 1, steps do BF.update(0.016) end
    local kbd = snap()
    if upEv ~= nil then BF.keyFire(upEv) end
    local kbdUp = snap()

    setup()
    local okTouch = BF.touchFire(act, "down")
    for _ = 1, steps do BF.update(0.016) end
    local touch = snap()
    BF.touchFire(act, "up")
    local touchUp = snap()

    check(string.format("%-5s %2d 帧：键盘/触屏按下后状态一致", act, steps),
      boundOk and okTouch and kbd == touch,
      (boundOk and okTouch) and ("\n     kbd  =" .. kbd .. "\n     touch=" .. touch) or "绑定/触发失败")
    check(string.format("%-5s %2d 帧：抬起后状态也一致", act, steps), kbdUp == touchUp,
      "\n     kbd  =" .. kbdUp .. "\n     touch=" .. touchUp)
  end
end

-- 2) 抬起后必须把「按住状态」清干净（触屏按住最怕卡键）
for _, act in ipairs({ "left", "right", "soft" }) do
  setup()
  BF.touchFire(act, "down")
  BF.update(0.016)
  BF.touchFire(act, "up")
  local s = BF.state()
  local cleared = (not s.held.L.down) and (not s.held.R.down)
    and (s.held.soft == false) and (s.held.active == nil)
  check("触屏：" .. act .. " 抬起后没有残留按住状态", cleared,
    string.format("Ld=%s Rd=%s soft=%s active=%s", tostring(s.held.L.down), tostring(s.held.R.down),
      tostring(s.held.soft), tostring(s.held.active)))
end

-- 3) 触屏「按住不放」必须和键盘一样触发 DAS/ARR（不是每帧只走一格）
do
  setup()
  BF.touchFire("left", "down")
  for _ = 1, 40 do BF.update(0.016) end            -- 640ms：DAS 150 + ARR 40 → 必然到头
  local xTouch = BF.state().cur and BF.state().cur.x
  setup()
  BF.keyFire("KeyboardMoveLeftKeyDown")
  for _ = 1, 40 do BF.update(0.016) end
  local xKbd = BF.state().cur and BF.state().cur.x
  check("触屏：按住左移会连续移动（与键盘同终点）", xTouch ~= nil and xTouch == xKbd,
    string.format("touch=%s kbd=%s", tostring(xTouch), tostring(xKbd)))
end

-- 4) 暂停时两者都忽略操作（触屏按钮还按着也不能动）
do
  setup()
  BF.pause()                                      -- 暂停（toggle）
  local before = snap()
  BF.touchFire("left", "down")
  BF.update(0.016)
  BF.touchFire("left", "up")
  local afterTouch = snap()
  setup()
  BF.pause()
  BF.keyFire("KeyboardMoveLeftKeyDown")
  BF.update(0.016)
  BF.keyFire("KeyboardMoveLeftKeyUp")
  local afterKbd = snap()
  check("暂停中：触屏/键盘都被忽略，且状态一致", before == afterTouch and afterTouch == afterKbd,
    "\n     before=" .. before .. "\n     touch =" .. afterTouch .. "\n     kbd   =" .. afterKbd)
end

print(string.format("\n%d 项失败 / %d 项断言", fails, checks))
if fails > 0 then os.exit(1) end
