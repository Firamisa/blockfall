-- 触屏模式回归：强制 BF_TOUCH_FORCE=true 后重跑 OnStart，确认全套 UI 里没有键盘按键提示
BF_TOUCH_FORCE = true

-- 布局自检（不需要模拟器 / 真机）：用假控件把 blockfall-real.lua 跑起来，逐条校验
--   1. 文本框字号必须是「允许的离散值」——写 11 / 13 / 15 这类值控件会创建成功但完全不渲染；
--   2. 文本框高度必须 ≥ fontSize*1.45+4，否则 visibleLineCount=0（整行不渲染）；
--   3. 顶栏 8 组「按键提示」控件的水平区间互不重叠、且不越出画布；
--   4. 所有控件都在画布范围内（居中锚点 → 用 anchoredPosition ± sizeDelta/2 判定）。
-- 运行：node <luanode> qxqy/blockfall/tests/layout_test.lua

local FONT_STEPS = { 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 36, 48, 72, 96, 128, 256, 512 }
local MIN_FONT = 16   -- 真机实测：≤14 号的文本框完全不渲染，16 起才正常
local PREFAB_IMG = 1073741852
local PREFAB_TXT = 1073741850
local PREFAB_KEYHINT = 1073741856

local controls = {}
local nextId = 0

local function newControl(prefab)
  nextId = nextId + 1
  local c = {
    id = nextId,
    prefabIndex = prefab,
    alive = true,
    active = true,
    visible = true,
    px = 0, py = 0, w = 0, h = 0,          -- 由 Set* 方法记录（设备像素，相对画布中心）
    fontSize = nil, text = nil,
  }
  function c:SetPivot() end
  function c:SetAnchorMin() end
  function c:SetAnchorMax() end
  function c:SetAnchoredPosition(x, y) self.px, self.py = x, y end
  function c:SetSizeDelta(w, h) self.w, self.h = w, h end
  function c:SetImage() end
  function c:SetActive(v) self.active = v end
  function c:SetVisible(v) self.visible = v end
  function c:SetAsFirstSibling() end
  function c:SetAsLastSibling() end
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
local names = {
  "KeyboardMoveLeftKeyDown", "KeyboardMoveLeftKeyUp",
  "KeyboardMoveRightKeyDown", "KeyboardMoveRightKeyUp",
  "KeyboardMoveBackwardKeyDown", "KeyboardMoveBackwardKeyUp",
  "KeyboardMoveForwardKeyDown", "KeyboardMoveForwardKeyUp",
  "KeyboardJumpKeyDown", "KeyboardJumpKeyUp",
  "KeyboardInteractKeyDown", "KeyboardInteractKeyUp",
  "KeyboardDropKeyDown", "KeyboardDropKeyUp",
  "KeyboardSprintKeyDown", "KeyboardSprintKeyUp",
  "KeyboardCraftspersonKey12Down", "KeyboardCraftspersonKey13Down",
  "KeyboardCraftspersonKey16Down", "KeyboardCraftspersonKey18Down",
  "KeyboardCraftspersonKey19Down", "KeyboardCraftspersonKey20Down",
  "KeyboardCraftspersonKey21Down", "KeyboardCraftspersonKey22Down",
  "KeyboardCraftspersonKey24Down", "KeyboardCraftspersonKey36Down",
  "KeyboardCraftspersonKey37Down", "KeyboardCraftspersonKey38Down",
  "KeyboardCraftspersonKey39Down", "KeyboardCraftspersonKey41Down",
  "KeyboardCharacterSkill1KeyDown", "KeyboardCharacterSkill2KeyDown",
  "KeyboardCharacterSkill3KeyDown",
}
for i, n in ipairs(names) do KeyEventType[n] = i end

-- 键位枚举：把脚本会用到的 keyboardKeyCode 全部给一个值，保证 V.codeForAct 都能取到
local KB = {}
for _, n in ipairs({
  "MoveLeftKey", "MoveRightKey", "MoveBackwardKey", "MoveForwardKey",
  "JumpKey", "InteractKey", "DropKey", "SprintKey",
  "CraftspersonKey11", "CraftspersonKey12", "CraftspersonKey13", "CraftspersonKey16",
  "CraftspersonKey18", "CraftspersonKey19", "CraftspersonKey20", "CraftspersonKey21",
  "CraftspersonKey22", "CraftspersonKey24", "CraftspersonKey36", "CraftspersonKey37",
  "CraftspersonKey38", "CraftspersonKey39", "CraftspersonKey41",
  "CharacterSkill1Key", "CharacterSkill2Key", "CharacterSkill3Key",
}) do KB[n] = #KB + 1 end

_G.Enum = {
  KeyEventType = KeyEventType,
  ImageSource = { StaticReference = 1 },
  ImageType = { Basic = 1, Stretch = 2 },
  TextHorizontalAlignment = { Left = 1, Middle = 2, Right = 3 },
  TextVerticalAlignment = { Top = 1, Middle = 2, Bottom = 3 },
  KeyboardKeyCode = KB,
  ControllerKeyCode = { JumpKey = 1, InteractKey = 2 },
  CursorEventType = { CursorClick = 1, CursorDown = 2, CursorUp = 3 },
}

-- 真机画布实测 1920×1080（SCALE=1.0）：按真实尺寸跑，字号/宽度才和真机一致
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

-- ===== 触屏模式断言 =====
local fails = 0
local function check(name, cond, extra)
  if cond then print("ok   " .. name)
  else fails = fails + 1; print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or "")) end
end

check("触屏模式：设备识别为触屏", BF.touchInfo().device == true, tostring(BF.touchInfo().device))
check("触屏模式：顶栏没有键位提示控件", BF.topHintCount() == 0, BF.topHintCount())
check("触屏模式：全 UI 里没有键盘按键提示控件", BF.keyHintCount() == 0, BF.keyHintCount())
check("触屏模式：设置页也没有", BF.keyHintCount("settings") == 0, BF.keyHintCount("settings"))
check("触屏模式：菜单里的「选择模式」提示也没了", (function()
  for _, t in ipairs(BF.textsOn("menu") or {}) do
    if t == "选择模式" then return false end
  end
  return true
end)())
check("触屏模式：触屏按钮已建好（8 个动作）", BF.touchButtonCount() == 8, BF.touchButtonCount())

-- 设置页底部：触屏设备只显示「触屏布局」，不显示「键位设置」和「导出默认」
check("触屏模式：设置页有「触屏布局」入口", (function()
  for _, t in ipairs(BF.textsOn("settings") or {}) do
    if tostring(t) == "触屏布局" then return true end
  end
  return false
end)())
check("触屏模式：设置页没有「键位设置」", (function()
  for _, t in ipairs(BF.textsOn("settings") or {}) do
    if tostring(t) == "键位设置" then return false end
  end
  return true
end)())
check("触屏模式：设置页没有「导出默认」", (function()
  for _, t in ipairs(BF.textsOn("settings") or {}) do
    if tostring(t) == "导出默认" then return false end
  end
  return true
end)())

print(string.format("\n%d 项失败", fails))
if fails > 0 then os.exit(1) end
