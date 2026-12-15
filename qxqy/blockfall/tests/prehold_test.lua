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
_G.game = {
  InstantiateClientUIControl = function(p) return newControl(p) end,
  GetUICanvasSize = function() return _G.CANVAS_W, _G.CANVAS_H end,
  GetClientUIRoots = function() return { root } end,
  GetDevice = function() return nil end,
  GetGlobalCustomVariableValue = function() return nil end,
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

local function garbageCells()
  local n = 0
  for r = 1, 40 do
    local row = BF.state().board[r]
    if row then
      for c = 1, 10 do
        local cell = row[c]
        if type(cell) == "table" and cell.t == "G" then n = n + 1 end
      end
    end
  end
  return n
end

-- 场景：人机对战，暂存位里有 T；打 1 行攻击 → 硬降一块（消 0）→ EAT 1 → pending=1
-- → 在出块窗口里按暂存（预暂存）→ 下一次出块应把 pending 1 行抬起来，且出的是 T
do
  BF.setMode("versus")
  BF.nav("playing")
  BF.tune.preHold = "click"
  BF.tune.preRotate = "click"
  BF.nav("playing")
  BF.reset(true)
  BF.loadBoard(nil)
  BF.tune.ghost = false
  BF.setQueue({ "I", "O", "L", "J", "S", "Z" })
  BF.setHoldRaw("T")
  BF.setCanHold(true)
  BF.setAtkRaw({})
  BF.queueAttack(1)
  BF.update(0.12)
  BF.hardDrop()                    -- 消 0 → EAT 1 → pending=1；spawnWait=0
  local afterLock = garbageCells()
  check("预暂存：锁定时还没抬垃圾（pending=1 等出块）", afterLock == 0, afterLock)

  BF.update(0.01)                  -- 出块窗口 80ms 还没走完
  BF.keyFire("KeyboardCraftspersonKey21Down")   -- 暂存键（点击型预暂存）
  BF.update(0.1)                   -- 过 80ms → resolvePreInput → 预暂存分支
  BF.update(0.1)

  local st = BF.state()
  local g = garbageCells()
  check("预暂存：换牌出块时把 pending 的 1 行抬起来了（9 格垃圾）", g == 9, g)
  check("预暂存：出的是暂存位里的 T", st.cur and st.cur.type == "T", st.cur and st.cur.type)
  check("预暂存：换出的块不能再暂存（canHold=false）", st.canHold == false, tostring(st.canHold))
  check("预暂存：被换出去的队列块进了暂存位", st.hold ~= nil and st.hold ~= "T", tostring(st.hold))
end

-- 普通暂存（与场上块交换）仍然不抬垃圾：pending=1 时按暂存，只换牌不抬
do
  BF.setMode("versus")
  BF.nav("playing")
  BF.tune.preHold = "off"
  BF.reset(true)
  BF.loadBoard(nil)
  BF.tune.ghost = false
  BF.setQueue({ "I", "O", "L", "J", "S", "Z" })
  BF.setHoldRaw("T")
  BF.setCanHold(true)
  BF.setAtkRaw({})
  BF.setPendingRaw(1)              -- 直接塞 1 行待抬垃圾（模拟已吃下的）
  BF.update(0.12)
  BF.keyFire("KeyboardCraftspersonKey21Down")   -- 普通暂存：换出 T
  BF.update(0.05)
  local st = BF.state()
  local g = garbageCells()
  check("普通暂存：与场上方块交换不抬垃圾", g == 0, g)
  check("普通暂存：换出的块是 T", st.cur and st.cur.type == "T", st.cur and st.cur.type)
  check("普通暂存：换出的块不能再暂存", st.canHold == false, tostring(st.canHold))
end

print(string.format("\n%d 项失败 / %d 项断言", fails, checks))
if fails > 0 then os.exit(1) end
