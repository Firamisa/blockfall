-- 真机脚本的本地模拟运行（不需要游戏）：用假的 game/Enum/script 把 blockfall-real.lua 跑起来，
-- 验证 OnStart/OnUpdate 不报错、控件实例化数量合理、按键和规则仍然工作。
-- 运行：node cli/luanode.js qxqy/blockfall/tests/mock_run.lua

local created = 0
local funcs = {
  "SetPivot", "SetAnchorMin", "SetAnchorMax", "SetAnchoredPosition", "SetSizeDelta",
  "SetImage", "SetActive", "SetVisible", "SetAsLastSibling", "SetAsFirstSibling",
  "AddKeyEventListener", "RemoveKeyEventListener", "GetChild", "GetChildren",
}

local function newControl(name)
  created = created + 1
  local c = {
    name = name or ("ctrl" .. created),
    id = created,
    prefabIndex = 1073741852,
    alive = true,
    active = true,
    visible = true,
    anchoredPositionX = 0, anchoredPositionY = 0,
    sizeDeltaX = 0, sizeDeltaY = 0,
    imageColor = nil, imageType = nil, text = nil,
  }
  for _, f in ipairs(funcs) do
    c[f] = function(self, ...) return true end
  end
  return c
end

local listeners = {}
local root = newControl("容器节点")
root.GetChildren = function(self) return {} end
root.AddKeyEventListener = function(self, ev, fn) listeners[#listeners + 1] = { ev = ev, fn = fn } end

local uiRoots = { root }

_G.printerr = function(s) print('[printerr] ' .. tostring(s)) end

_G.Color = function(r, g, b) return { r = r, g = g, b = b } end

local KeyEventType = {}
local keyNames = {
  "KeyboardCraftspersonKey38Down", "KeyboardCraftspersonKey38Up",
  "KeyboardMoveLeftKeyDown", "KeyboardMoveLeftKeyUp",
  "KeyboardCraftspersonKey39Down", "KeyboardCraftspersonKey39Up",
  "KeyboardMoveRightKeyDown", "KeyboardMoveRightKeyUp",
  "KeyboardCraftspersonKey37Down", "KeyboardCraftspersonKey37Up",
  "KeyboardMoveBackwardKeyDown", "KeyboardMoveBackwardKeyUp",
  "KeyboardCraftspersonKey36Down", "KeyboardCraftspersonKey12Down",
  "KeyboardDropKeyDown", "KeyboardCraftspersonKey13Down",
  "KeyboardJumpKeyDown", "KeyboardInteractKeyDown",
  "KeyboardCraftspersonKey18Down", "KeyboardCraftspersonKey22Down",
}
for i, n in ipairs(keyNames) do KeyEventType[n] = i end

_G.Enum = {
  KeyEventType = KeyEventType,
  ImageSource = { StaticReference = 1 },
  ImageType = { Basic = 1, Stretch = 2 },
  TextHorizontalAlignment = { Left = 1, Middle = 2, Right = 3 },
  TextVerticalAlignment = { Top = 1, Middle = 2, Bottom = 3 },
  KeyboardKeyCode = { MoveLeftKey = 1, MoveRightKey = 2, MoveBackwardKey = 3, CraftspersonKey36 = 4, JumpKey = 5, InteractKey = 6 },
  ControllerKeyCode = { JumpKey = 1, InteractKey = 2 },
  CursorEventType = { CursorClick = 1, CursorDown = 2, CursorUp = 3 },
}

_G.game = {
  InstantiateClientUIControl = function(prefab, parent) return newControl() end,
  GetUICanvasSize = function() return 1600, 900 end,
  GetClientUIRoots = function() return uiRoots end,
  ServerSignal = function(name)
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
print("LOAD  ok=" .. tostring(ok) .. " err=" .. tostring(err))
if not ok then os.exit(1) end

local ok2, err2 = pcall(OnStart)
print("OnStart ok=" .. tostring(ok2) .. " err=" .. tostring(err2))
print("instantiated controls: " .. created)
if not ok2 then os.exit(1) end

print("KEYMAP 标准: " .. BF.keymap())
BF.preset(2)
print("KEYMAP 作者专用: " .. BF.keymap())
BF.startGame()  -- 跳过主菜单


-- ===== DAS 跨块连续性检查（对应 engine.js rearmShift） =====
BF.press("L")
for i = 1, 6 do OnUpdate(1 / 60) end
local h1 = BF.state().held.L
print(string.format("DAS-A 按住6帧(<DAS) t=%.0f next=%.0f charged=%s", h1.t, h1.next, tostring(h1.charged)))
BF.hardDrop()
for i = 1, 8 do OnUpdate(1 / 60) end
local st2 = BF.state()
local h2 = st2.held.L
print(string.format("DAS-B 出块后 t=%.0f next=%.0f blocked=%s pending=%s cur.x=%s",
  h2.t, h2.next, tostring(h2.blocked), tostring(h2.pending), st2.cur and tostring(st2.cur.x) or "-"))
for i = 1, 30 do OnUpdate(1 / 60) end
local st3 = BF.state()
print(string.format("DAS-C 再跑0.5s cur.x=%s t=%.0f", st3.cur and tostring(st3.cur.x) or "-", st3.held.L.t))
BF.release("L")
-- 跑 3 秒
for i = 1, 180 do
  local o, e = pcall(OnUpdate, 1 / 60)
  if not o then print("OnUpdate 失败 @" .. i .. ": " .. tostring(e)); os.exit(1) end
end
local st = BF.state()
print(string.format("after 3s: score=%s lines=%s level=%s over=%s cur=%s",
  tostring(st.score), tostring(st.lines), tostring(st.level), tostring(st.over),
  st.cur and st.cur.type or "nil"))

-- 按键：左移 → 硬降 → 再来几块
BF.press("L")
for i = 1, 10 do OnUpdate(1 / 60) end
BF.release("L")
BF.hardDrop()
for i = 1, 30 do OnUpdate(1 / 60) end
print("after hardDrop: score=" .. tostring(BF.state().score) .. " over=" .. tostring(BF.state().over))

-- 连续硬降 20 块，压满棋盘，触发 game over 也不应崩
for i = 1, 20 do
  local o, e = pcall(function()
    for k = 1, 6 do OnUpdate(1 / 60) end
    BF.hardDrop()
    for k = 1, 20 do OnUpdate(1 / 60) end
  end)
  if not o then print("循环失败 @块" .. i .. ": " .. tostring(e)); os.exit(1) end
end
st = BF.state()
print(string.format("after 20 pieces: score=%s lines=%s over=%s", tostring(st.score), tostring(st.lines), tostring(st.over)))

-- 按键监听数量
print("key listeners: " .. #listeners)
local o3, e3 = pcall(function()
  local snap = {} ; for i = 1, #listeners do snap[i] = listeners[i] end ; for _, l in ipairs(snap) do if l.fn ~= nil then l.fn() end end
end)
print("触发全部监听 ok=" .. tostring(o3) .. " err=" .. tostring(e3))
print("MOCK RUN DONE")
