-- 临时诊断：dump 顶栏 8 组按键提示（键帽 + 标签）的实际坐标/尺寸/文本/可见性
local controls, nextId = {}, 0
local PREFAB_TXT, PREFAB_KEYHINT = 1073741850, 1073741856

local function newControl(prefab)
  nextId = nextId + 1
  local c = { id = nextId, prefabIndex = prefab, active = true, visible = true,
              px = 0, py = 0, w = 0, h = 0 }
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
_G.printerr = function(s) print("[printerr] " .. tostring(s)) end
_G.Color = function(r, g, b, a) return { r = r, g = g, b = b, a = a } end

local KE = {}
for _, n in ipairs({ "KeyboardMoveLeftKeyDown", "KeyboardMoveLeftKeyUp", "KeyboardMoveRightKeyDown",
  "KeyboardMoveRightKeyUp", "KeyboardMoveBackwardKeyDown", "KeyboardMoveBackwardKeyUp",
  "KeyboardMoveForwardKeyDown", "KeyboardJumpKeyDown", "KeyboardInteractKeyDown", "KeyboardDropKeyDown",
  "KeyboardCraftspersonKey13Down", "KeyboardCraftspersonKey16Down", "KeyboardCraftspersonKey18Down",
  "KeyboardCraftspersonKey19Down", "KeyboardCraftspersonKey20Down", "KeyboardCraftspersonKey21Down",
  "KeyboardCraftspersonKey22Down", "KeyboardCraftspersonKey24Down", "KeyboardCraftspersonKey36Down",
  "KeyboardCraftspersonKey37Down", "KeyboardCraftspersonKey38Down", "KeyboardCraftspersonKey39Down",
  "KeyboardCraftspersonKey41Down", "KeyboardCraftspersonKey12Down", "KeyboardCraftspersonKey11Down",
  "KeyboardCharacterSkill1KeyDown", "KeyboardCharacterSkill2KeyDown", "KeyboardCharacterSkill3KeyDown",
  "KeyboardSprintKeyDown", "KeyboardSprintKeyUp", "KeyboardJumpKeyUp", "KeyboardInteractKeyUp",
  "KeyboardDropKeyUp" }) do KE[n] = (KE[n] or 0) + 1; KE[n] = #tostring(KE[n]) end
for i = 1, 40 do KE["KeyboardX" .. i] = i end

local KB = {}
for _, n in ipairs({ "MoveLeftKey", "MoveRightKey", "MoveBackwardKey", "MoveForwardKey", "JumpKey",
  "InteractKey", "DropKey", "SprintKey", "CraftspersonKey11", "CraftspersonKey12",
  "CraftspersonKey13", "CraftspersonKey16", "CraftspersonKey18", "CraftspersonKey19",
  "CraftspersonKey20", "CraftspersonKey21", "CraftspersonKey22", "CraftspersonKey24",
  "CraftspersonKey36", "CraftspersonKey37", "CraftspersonKey38", "CraftspersonKey39",
  "CraftspersonKey41", "CharacterSkill1Key", "CharacterSkill2Key", "CharacterSkill3Key" }) do
  KB[n] = #KB + 1
end

_G.Enum = {
  KeyEventType = KE,
  ImageSource = { StaticReference = 1 },
  ImageType = { Basic = 1, Stretch = 2 },
  TextHorizontalAlignment = { Left = 1, Middle = 2, Right = 3 },
  TextVerticalAlignment = { Top = 1, Middle = 2, Bottom = 3 },
  KeyboardKeyCode = KB,
  ControllerKeyCode = { JumpKey = 1 },
  CursorEventType = { CursorClick = 1, CursorDown = 2, CursorUp = 3 },
}
_G.game = {
  InstantiateClientUIControl = function(p, parent) return newControl(p) end,
  GetUICanvasSize = function() return 1920, 1080 end,
  GetClientUIRoots = function() return { root } end,
  ServerSignal = function()
    local s = {}
    s.AddInt = function() return s end
    s.AddString = function() return s end
    s.SendSignal = function() end
    return s
  end,
}
_G.script = { object = root, EnableUpdate = function() end, RegisterServerSignalHandler = function() end }

assert(loadfile("qxqy/blockfall/blockfall-real.lua"))()
OnStart()

local canvasW, canvasH = 1920, 1080
local SCALE = math.min(canvasW / 1920, canvasH / 1080)
print(string.format("canvas=%dx%d scale=%.3f", canvasW, canvasH, SCALE))
print(string.format("%-4s %-6s %-7s %-7s %-7s %-7s %-6s %s",
  "i", "kind", "screenL", "screenT", "designX", "designY", "fs", "text"))
-- 顶栏：y 在 0..60*SCALE 之间
local rows = {}
for _, c in ipairs(controls) do
  if c.w > 0 and (c.prefabIndex == PREFAB_KEYHINT or c.prefabIndex == PREFAB_TXT) then
    local top = canvasH / 2 - c.py - c.h / 2
    if top < 60 * SCALE then
      local designX = (c.px + canvasW / 2) / SCALE
      local designY = top / SCALE
      rows[#rows + 1] = { c = c, l = c.px - c.w / 2, r = c.px + c.w / 2,
        t = top, dX = designX, dY = designY }
    end
  end
end
table.sort(rows, function(a, b) return a.l < b.l end)
for i, r in ipairs(rows) do
  local c = r.c
  print(string.format("%-4d %-6s %-7.1f %-7.1f %-7.1f %-7.1f %-6s %s",
    i, (c.prefabIndex == PREFAB_KEYHINT) and "cap" or "label",
    r.l, r.t, r.dX, r.dY, tostring(c.fontSize), tostring(c.text)))
end
print("count=" .. #rows)
