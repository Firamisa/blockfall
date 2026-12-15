-- 把「描边皮肤」在真机脚本里的**实际控件**导出来，
-- 交给 tools/render_controls.py 画成一张近似截图（没有千星模拟器时的视觉自检）。
--
-- 用法（仓库根目录）：
--   node <luanode> qxqy/blockfall/tests/_warn_shot.lua [outfile]
--   python qxqy/blockfall/tools/render_controls.py <outfile> <png>
--
-- 每个可见控件输出一行：
--   CTL x y w h | r g b a | asset | text
-- 坐标是设计坐标（1920×1080，左上原点）。

local PREFAB_TXT = 1073741850

local controls = {}
local nextId = 0
local function newControl(prefab)
  nextId = nextId + 1
  local c = { id = nextId, prefabIndex = prefab, active = true, visible = true,
    px = 0, py = 0, w = 0, h = 0, fontSize = nil, text = nil, asset = nil, imageColor = nil }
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
_G.printerr = function() end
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
  local names = { "MoveForwardKey", "MoveBackwardKey", "MoveLeftKey", "MoveRightKey",
    "SwitchToWalkOrRunKey", "SprintKey", "JumpKey", "DropKey", "OpenShortcutWheelKey",
    "InteractKey", "NormalAttackKey", "CharacterSkill1Key", "CharacterSkill2Key",
    "CharacterSkill3Key", "CharacterSkill4Key", "None" }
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
  ControllerKeyCode = { JumpKey = 1, InteractKey = 2 },
  CursorEventType = { CursorClick = 1, CursorDown = 2, CursorUp = 3 },
  CustomVariableEntityType = { PlayerSelf = 1 },
}
_G.CANVAS_W, _G.CANVAS_H = 1920, 1080
_G.game = {
  InstantiateClientUIControl = function(prefab) return newControl(prefab) end,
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
  object = root, EnableUpdate = function() end, RegisterServerSignalHandler = function() end,
}

do
  local ok, err = pcall(dofile, "qxqy/blockfall/blockfall-real.lua")
  if not ok then print("LOAD FAIL: " .. tostring(err)); os.exit(1) end
  local ok2, err2 = pcall(OnStart)
  if not ok2 then print("OnStart FAIL: " .. tostring(err2)); os.exit(1) end
end

local BF = _G.BF

-- 进马拉松，真的落 7 块：**走真实出块流程**（每块一个独立 uid → 描边分组和原版一致）。
-- 不能用 setCurRaw 造盘面：它把 uid 固定为 0，会让整堆变成同一个「块」，看不出分组。
BF.selectMode(1)
BF.startGame()
for _ = 1, 220 do OnUpdate(0.016) end          -- 走完 3 秒倒计时
BF.setQueue({ "J", "L", "S", "Z", "T", "I", "O", "J" })
BF.reset(true)
local cols = { 0, 6, 2, 5, 3, 0, 7 }
for i = 1, #cols do
  BF.update(0.12)                              -- 越过「防误硬降」的 50ms
  local cur = BF.state().cur
  if cur ~= nil then
    local dx = cols[i] - cur.x
    local key = (dx > 0) and "KeyboardCraftspersonKey39Down" or "KeyboardCraftspersonKey38Down"
    for _ = 1, math.abs(dx) do BF.keyFire(key) end
    BF.update(0.04)
    BF.hardDrop()
    BF.update(0.12)
    BF.update(0.12)
  end
end
-- 当前块抬到堆顶上方（这一块走 setCurRaw，uid=0 单独一组，正好演示当前块描边）
BF.setCurRaw("T", 0, 3, 14)
BF.update(0.05)

-- 导出可见控件（设计坐标）
local out = {}
for _, c in ipairs(controls) do
  if c.active and c.visible and c.w > 0 and c.h > 0 then
    local x = c.px + _G.CANVAS_W / 2 - c.w / 2
    local y = _G.CANVAS_H / 2 - c.py - c.h / 2
    local r, g, b, a = 255, 255, 255, 255
    if type(c.imageColor) == "table" then
      r, g, b = c.imageColor.r, c.imageColor.g, c.imageColor.b
      a = c.imageColor.a or 255
    end
    local txt = (c.prefabIndex == PREFAB_TXT and type(c.text) == "string") and c.text or ""
    out[#out + 1] = string.format("CTL %.1f %.1f %.1f %.1f|%d %d %d %d|%s|%s|%.1f",
      x, y, c.w, c.h, r, g, b, a, tostring(c.asset or 0), txt:gsub("|", "/"),
      (type(c.rotZ) == "number") and c.rotZ or 0)
  end
end
print("MODE skin")
print(table.concat(out, "\n"))
print("DUMP END " .. #out)
