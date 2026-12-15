-- 手柄适配回归：通用手柄 = 触屏「十字键」布局的同一套动作
--   1. 设备识别（Enum.Device.Controller → 触屏=no 手柄=yes）
--   2. 进入对局后 PAD_MAP 里每个动作的 Down/Up 都真绑上了
--   3. 逐动作差分：手柄按键与键盘按键从同一局面出发，状态必须完全一致
--   4. 顶栏提示在手柄设备上改成显示**手柄图标**（controllerKeyCode）
--   5. 映射表覆盖 8 个游戏动作，且物理键位与触屏「十字键」一一对位
--
-- 运行：node <luanode> qxqy/blockfall/tests/pad_test.lua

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
local kbd = {
  "KeyboardMoveLeftKey", "KeyboardMoveRightKey", "KeyboardMoveBackwardKey",
  "KeyboardMoveForwardKey", "KeyboardJumpKey", "KeyboardInteractKey",
  "KeyboardDropKey", "KeyboardSprintKey", "KeyboardNormalAttackKey",
  "KeyboardSwitchToWalkOrRunKey", "KeyboardOpenShortcutWheelKey",
  "KeyboardCharacterSkill1Key", "KeyboardCharacterSkill2Key",
  "KeyboardCharacterSkill3Key", "KeyboardCharacterSkill4Key",
}
for i = 1, 43 do kbd[#kbd + 1] = "KeyboardCraftspersonKey" .. i end
local padKeys = {
  "ControllerCraftspersonKey1", "ControllerCraftspersonKey2", "ControllerCraftspersonKey3",
  "ControllerCraftspersonKey4", "ControllerCraftspersonKey5", "ControllerCraftspersonKey6",
  "ControllerCraftspersonKey7", "ControllerCraftspersonKey8", "ControllerCraftspersonKey9",
  "ControllerCraftspersonKey10", "ControllerCraftspersonKey11", "ControllerCraftspersonKey12",
  "ControllerCraftspersonKey13", "ControllerCraftspersonKey14",
  "ControllerSprintKey", "ControllerJumpKey", "ControllerInteractKey",
  "ControllerNormalAttackKey", "ControllerCharacterSkill1Key", "ControllerCharacterSkill2Key",
  "ControllerCharacterSkill3Key", "ControllerCharacterSkill4Key",
  "ControllerMenuConfirmKey", "ControllerMenuBackKey",
}
for i, n in ipairs(kbd) do KE[n .. "Down"] = #KE + 1 end
for i, n in ipairs(kbd) do KE[n .. "Up"] = #KE + 1 end
for _, n in ipairs(padKeys) do KE[n .. "Down"] = #KE + 1 end
for _, n in ipairs(padKeys) do KE[n .. "Up"] = #KE + 1 end

local KB, PADK = {}, {}
do
  local names = { "MoveForwardKey", "MoveBackwardKey", "MoveLeftKey", "MoveRightKey",
    "SwitchToWalkOrRunKey", "SprintKey", "JumpKey", "DropKey", "OpenShortcutWheelKey",
    "InteractKey", "NormalAttackKey", "CharacterSkill1Key", "CharacterSkill2Key",
    "CharacterSkill3Key", "CharacterSkill4Key", "None" }
  for i = 1, 43 do names[#names + 1] = "CraftspersonKey" .. i end
  for _, n in ipairs(names) do KB[n] = #KB + 1 end
end
for i, n in ipairs(padKeys) do PADK[n:gsub("^Controller", "")] = i end
PADK["None"] = #PADK + 1

_G.Enum = {
  KeyEventType = KE,
  ImageSource = { StaticReference = 1 },
  ImageType = { Basic = 1, Stretch = 2 },
  TextHorizontalAlignment = { Left = 1, Middle = 2, Right = 3 },
  TextVerticalAlignment = { Top = 1, Middle = 2, Bottom = 3 },
  KeyboardKeyCode = KB,
  ControllerKeyCode = PADK,
  ControllerKeyCode_ = PADK,
  ControllerNavigationDir = { Up = 1, Down = 2, Left = 3, Right = 4 },
  ControllerNavigationEventType = { Confirm = 1, Cancel = 2, Focus = 3, LostFocus = 4 },
  CursorEventType = { CursorClick = 1, CursorDown = 2, CursorUp = 3 },
  CustomVariableEntityType = { PlayerSelf = 1 },
  Device = { KeyboardAndMouse = 1, Mobile = 2, Controller = 3, MobileController = 4 },
}
_G.CANVAS_W, _G.CANVAS_H = 1920, 1080
-- 设备可切换：默认主机手柄；设 PAD_DEVICE=MobileController 再跑一遍，验证「移动端手柄 =
-- 手柄相同适配」（2026-12-14 用户要求）。
local PAD_DEVICE = os.getenv and os.getenv("PAD_DEVICE") or nil
local deviceEnum = (PAD_DEVICE == "MobileController")
  and _G.Enum.Device.MobileController or _G.Enum.Device.Controller
print("PAD_TEST device=" .. tostring(PAD_DEVICE or "Controller"))

_G.game = {
  InstantiateClientUIControl = function(p) return newControl(p) end,
  GetUICanvasSize = function() return _G.CANVAS_W, _G.CANVAS_H end,
  GetClientUIRoots = function() return { root } end,
  GetDevice = function() return deviceEnum end,   -- ★ 主机手柄 / 移动端手柄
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

-- 状态指纹（与 touchinput_test 同一套口径）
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

local function setup()
  BF.nav("playing")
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

-- 1) 设备识别
do
  local d = BF.deviceInfo()
  check("手柄：设备识别为手柄（触屏=no）", d.pad == true and d.touch == false,
    string.format("pad=%s touch=%s", tostring(d.pad), tostring(d.touch)))
end

-- 2) 映射表：覆盖 8 个动作各一次 + 物理键位与触屏「十字键」对位
local PAD, PAD_MENU, PAD_HINT = BF.padMap()
do
  local seen, dup = {}, {}
  for _, b in ipairs(PAD) do
    if seen[b.act] then dup[#dup + 1] = b.act end
    seen[b.act] = true
  end
  local want = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold" }
  local missing = {}
  for _, a in ipairs(want) do if not seen[a] then missing[#missing + 1] = a end end
  check("手柄：8 个游戏动作都映射到了（且不重复）", #missing == 0 and #dup == 0,
    "missing=" .. table.concat(missing, ",") .. " dup=" .. table.concat(dup, ","))

  -- 物位对位：左手块 = 十字键（上硬降/下软降/左左移/右右移）；右手块 = ABXY（Y上/X左/B右/A下）
  local expect = {
    hard = "十字键上", soft = "十字键下", left = "十字键左", right = "十字键右",
    flip = "Y", hold = "X", cw = "B", ccw = "A",
  }
  local phys = {
    ControllerCharacterSkill3Key = "十字键上", ControllerCraftspersonKey2 = "十字键下",
    ControllerCraftspersonKey1 = "十字键左", ControllerCharacterSkill4Key = "十字键右",
    ControllerCharacterSkill2Key = "Y", ControllerInteractKey = "X",
    ControllerNormalAttackKey = "B", ControllerJumpKey = "A",
  }
  local bad = {}
  for _, b in ipairs(PAD) do
    if expect[b.act] ~= nil and phys[b.ev] ~= expect[b.act] then
      bad[#bad + 1] = string.format("%s→%s（期望 %s）", b.act, tostring(phys[b.ev]), expect[b.act])
    end
  end
  check("手柄：物理键位和触屏「十字键」一一对位", #bad == 0, table.concat(bad, "; "))
end

-- 3) 菜单页：手柄也能导航/确认（OnStart 后停在菜单）
do
  local bound = BF.keyBound("ControllerJumpKeyDown") and BF.keyBound("ControllerCraftspersonKey1Down")
  check("手柄：菜单页绑上了手柄按键", bound == true, tostring(bound))
end

-- 4) 进入对局后：手柄每个动作的 Down/Up 都绑上了
setup()
do
  local missing = {}
  for _, b in ipairs(PAD) do
    local d = BF.keyBound(b.ev .. "Down")
    local u = BF.keyBound(b.ev .. "Up")
    if not d then missing[#missing + 1] = b.ev .. "Down" end
    if not u then missing[#missing + 1] = b.ev .. "Up" end
  end
  check("手柄：对局里每个动作的按下/抬起都绑上了", #missing == 0, table.concat(missing, ","))
end

-- 5) 逐动作差分：手柄 vs 键盘（同局面、同帧数，状态必须一致）
local function keyNameOf(act)
  local km = BF.keymapData()
  for _, k in ipairs(km) do
    if k.act == act and k.binds and k.binds[1] ~= nil then return k.binds[1] end
  end
  return nil
end
local padEvOf = {}
for _, b in ipairs(PAD) do padEvOf[b.act] = b.ev end

for _, act in ipairs({ "left", "right", "soft", "cw", "ccw", "flip", "hard", "hold" }) do
  local keyName = keyNameOf(act)
  local padEv = padEvOf[act]
  for _, steps in ipairs({ 0, 1, 21 }) do
    setup()
    BF.keyFire("Keyboard" .. keyName .. "Down")
    for _ = 1, steps do BF.update(0.016) end
    local kbd = snap()
    BF.keyFire("Keyboard" .. keyName .. "Up")
    local kbdUp = snap()

    setup()
    BF.keyFire(padEv .. "Down")
    for _ = 1, steps do BF.update(0.016) end
    local pad = snap()
    BF.keyFire(padEv .. "Up")
    local padUp = snap()

    check(string.format("手柄 %-5s %2d 帧：与键盘按下后状态一致", act, steps), kbd == pad,
      "\n     kbd=" .. kbd .. "\n     pad=" .. pad)
    check(string.format("手柄 %-5s %2d 帧：与键盘抬起后状态一致", act, steps), kbdUp == padUp,
      "\n     kbd=" .. kbdUp .. "\n     pad=" .. padUp)
  end
end

-- 6) 顶栏提示：手柄设备显示手柄图标（controllerKeyCode），不再写键盘键位
do
  local withPad, withKbd, total = 0, 0, 0
  for _, c in ipairs(controls) do
    if c.prefabIndex == 1073741856 and c.active and c.visible then
      total = total + 1
      if c.controllerKeyCode ~= nil then withPad = withPad + 1 end
      if c.keyboardKeyCode ~= nil then withKbd = withKbd + 1 end
    end
  end
  check("手柄：顶栏提示用的是手柄图标", total > 0 and withPad > 0 and withKbd == 0,
    string.format("total=%d pad=%d kbd=%d", total, withPad, withKbd))
end

print(string.format("\n%d 项失败 / %d 项断言", fails, checks))
if fails > 0 then os.exit(1) end
