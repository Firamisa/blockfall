-- 联机 1v1（混战规则）回归（不依赖模拟器 / 真机）
--   · 复用现有 BF_Atk → BF_Hit 中继，协议文本：R/X/S/O/A
--   · 握手：准备 → 双方就绪 → 0.8s → 3s 倒计时 → 同时出第一块
--   · 混战口径：1G 有重力；来击 500ms 待生效；攻击先抵消自己（已生效→待生效）再打给对手
--   · 顶出 → 发 O，本局判负；对手 O → 判胜
--   · 快照 → 对手面板数据；非联机模式下旧协议不再自动互打；暂停 / 切菜单在联机中被禁止
--   · 目标：信号第 3 个字符串参数 target（空串=广播）；A 必须指定目标，非我的 A 一律丢弃
-- 运行：node <luanode> qxqy/blockfall/tests/melee_test.lua

local PREFAB_TXT = 1073741850

local controls, nextId = {}, 0
local root, siblings = nil, {}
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
  -- 简化但真实的同级顺序模型：BFX.layerInfo 用它验证顶栏控件 vs 主棋盘方块的层级。
  function c:GetSiblingIndex()
    for i = 1, #siblings do if siblings[i] == c then return i - 1 end end
    return -1
  end
  function c:SetSiblingIndex(i)
    local old = nil
    for j = 1, #siblings do if siblings[j] == c then old = j; break end end
    if old == nil then return false end
    table.remove(siblings, old)
    i = math.max(0, math.min(math.floor(i or 0), #siblings))
    table.insert(siblings, i + 1, c)
    return true
  end
  function c:SetAsFirstSibling()
    return self:SetSiblingIndex(0)
  end
  function c:SetAsLastSibling()
    return self:SetSiblingIndex(#siblings)
  end
  function c:SetLocalRotation(x, y, z) self.rotZ = z or 0 end
  function c:GetLocalRotation() return 0, 0, self.rotZ or 0 end
  function c:AddKeyEventListener(ev, fn) self.keyFns[ev] = fn end
  function c:RemoveKeyEventListener() end
  function c:RemoveAllKeyEventListeners() self.keyFns = {} end
  function c:AddCursorEventListener(ev, fn) self.cursorFns[ev] = fn end
  function c:GetChild() return nil end
  function c:GetChildren() return {} end
  controls[#controls + 1] = c
  if root ~= nil then siblings[#siblings + 1] = c end
  return c
end

root = newControl(1073741846)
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

-- 记录所有 ServerSignal（名称 + 整数参数 + 字符串参数）
local signals = {}
local playerVars = {}
_G.game = {
  InstantiateClientUIControl = function(p) return newControl(p) end,
  GetUICanvasSize = function() return _G.CANVAS_W, _G.CANVAS_H end,
  GetClientUIRoots = function() return { root } end,
  GetDevice = function() return nil end,
  GetGlobalCustomVariableValue = function(_, key) return playerVars[key] end,
  ServerSignal = function(name)
    local rec = { name = name, ints = {}, strings = {} }
    signals[#signals + 1] = rec
    local sig = {}
    sig.AddInt = function(_, v) rec.ints[#rec.ints + 1] = v; return sig end
    sig.AddString = function(_, v) rec.strings[#rec.strings + 1] = v; return sig end
    sig.SendSignal = function() rec.sent = true end
    return sig
  end,
}
-- 捕获 BF_Hit 处理器，测试里当「服务端广播」直接调它
local handlers = {}
_G.script = {
  object = root,
  EnableUpdate = function() end,
  RegisterServerSignalHandler = function(_, name, fn) handlers[#handlers + 1] = { name = name, fn = fn } end,
}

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

local function fire(name, params)
  for i = #handlers, 1, -1 do
    local h = handlers[i]
    if h.name == name then h.fn(name, params); return true end
  end
  return false
end

local function clearSignals() signals = {} end

local function atkSignals()
  local out = {}
  for _, s in ipairs(signals) do if s.name == "BF_Atk" then out[#out + 1] = s end end
  return out
end

local function settleSignals()
  local out = {}
  for _, s in ipairs(signals) do if s.name == "BF_Settle" then out[#out + 1] = s end end
  return out
end

local function findSignal(intVal, strPrefix)
  for _, s in ipairs(atkSignals()) do
    if (intVal == nil or s.ints[1] == intVal)
       and (strPrefix == nil or string.sub(s.strings[1] or "", 1, #strPrefix) == strPrefix) then
      return s
    end
  end
  return nil
end

local function lastSignal(strPrefix)
  local found = nil
  for _, s in ipairs(atkSignals()) do
    if string.sub(s.strings[1] or "", 1, #strPrefix) == strPrefix then found = s end
  end
  return found
end
local function splitMeta(meta)
  local out = {}
  meta = meta or ""
  local start = 1
  while true do
    local i = string.find(meta, "|", start, true)
    if i == nil then out[#out + 1] = string.sub(meta, start); break end
    out[#out + 1] = string.sub(meta, start, i - 1)
    start = i + 1
  end
  return out
end

local function advance(sec, dt)
  dt = dt or 0.05
  local n = math.floor(sec / dt + 1e-6)
  for i = 1, n do BF.update(dt) end
end

local function finishCountdown()
  for i = 1, 64 do BF.update(0.05) end
end

local function filledCount()
  local n = 0
  local b = BF.state().board
  for r = 1, #b do
    local row = b[r]
    if row then
      for c = 1, 10 do
        local cell = row[c]
        if cell ~= nil and cell ~= 0 then n = n + 1 end
      end
    end
  end
  return n
end

-- ============================================================ 1) 菜单入口 → 联机大厅（场地+场中准备按钮）→ 握手 / 倒计时
clearSignals()
BF.selectMode(9)
BF.startGame()
local info = BF.netInfo()
check("联机：第 9 个模式进入联机大厅（场地已显示 / 未准备 / token 非空）",
  info.lobby == true and info.ready == false and type(info.token) == "string" and #info.token > 3,
  tostring(info.lobby) .. "/" .. tostring(info.ready) .. "/" .. tostring(info.token))
check("联机大厅：屏幕切到 playing 且还没开局（netMelee=false / inMatch=false）",
  BF.ui() == "playing" and info.netMelee == false and info.inMatch == false)
check("联机大厅：空场地、没有当前块（不出块不跑对局）",
  BF.state().cur == nil and BF.state().over == false)
BF.netSync()
local ov = BF.overlayInfo()
check("联机大厅：场地中间显示准备按钮（遮罩主按钮可见 / 文案「准备」）",
  ov.btnVisible == true and ov.btn == "准备", tostring(ov.btn) .. "/" .. tostring(ov.btnVisible))
check("联机大厅：遮罩次按钮是「返回菜单」", ov.sbtn == "返回菜单", tostring(ov.sbtn))
local ni0 = BF.netInfo()
check("联机大厅：名字+胜场在各自场地下方；准备状态在对手场地中央",
  ni0.myWinsText == "你·胜场" .. tostring(BF.wins()) and ni0.myWinsOn == true
  and ni0.botWinsText == "对手·胜场0"
  and ni0.botCenterOn == false and ni0.botReadyOn == true
  and ni0.botReadyText == "未准备" and ni0.botReadyCol == "8f9ac4"
  and ni0.botCenterBgOn == true
  and string.find(ov.body or "", "你 ·", 1, true) == nil,
  tostring(ov.body) .. " | " .. tostring(ni0.botCenterText) .. " | " .. tostring(ni0.myWinsText))
check("联机大厅：未准备时还没有发 R 信号", findSignal(0, "R|") == nil)
do
  local keepSeat = playerVars.BF_Seat
  playerVars.BF_Seat = nil
  local sp = BF.settlePayload(0)
  check("联机未读到 BF_Seat 时不再把所有客户端都当成玩家1（结算第7参数送0暴露配置问题）",
    sp[7] == 0, tostring(sp[7]))
  playerVars.BF_Seat = keepSeat
end
BF.tickFrame(0.016)
local tbLobby = BF.topButtons()
check("多人联机大厅：顶栏「暂停」按钮整组隐藏（底色/文字/热区），菜单/设置仍可见",
  tbLobby.pause.visible == false and tbLobby.pause.hot == false
  and tbLobby.menu.visible == true and tbLobby.menu.hot == true
  and tbLobby.settings.visible == true and tbLobby.settings.hot == true,
  string.format("menu=%s/%s settings=%s/%s pause=%s/%s", tostring(tbLobby.menu.visible),
    tostring(tbLobby.menu.hot), tostring(tbLobby.settings.visible), tostring(tbLobby.settings.hot),
    tostring(tbLobby.pause.visible), tostring(tbLobby.pause.hot)))

-- 联机大厅里也要能打开「设置」并返回（之前被 showScreen 的联机早退挡住）
BF.enterSettings()
check("联机大厅：能打开设置（settings）", BF.ui() == "settings", tostring(BF.ui()))
BF.leaveSettings()
check("联机大厅：设置返回后仍回到大厅场地（playing / lobby 还在）",
  BF.ui() == "playing" and BF.netInfo().lobby == true, tostring(BF.ui()))

-- 对手先准备（我还没准备）：必须能在场上看见对手的准备状态
fire("BF_Hit", { 0, "R|peer_waiting" })
BF.netSync()
ov = BF.overlayInfo()
check("联机大厅：对手先准备 → 对手场地中央显示青色「已准备」+ 中央提示",
  BF.netInfo().botReadyText == "已准备" and BF.netInfo().botReadyOn == true
  and BF.netInfo().botReadyCol == "2ee6f6"
  and BF.netInfo().botCenterText == nil and BF.netInfo().botCenterOn == false
  and string.find(ov.body or "", "对手已准备 · 点下方「准备」开局", 1, true) ~= nil
  and BF.netInfo().startAt == nil, tostring(BF.netInfo().botReadyText) .. " | " .. tostring(ov.body))
fire("BF_Hit", { 0, "X|peer_waiting" })
BF.netSync()
ov = BF.overlayInfo()
check("联机大厅：对手取消准备 → 对手中央显示灰色「未准备」",
  BF.netInfo().botReadyOn == true and BF.netInfo().botReadyText == "未准备"
  and BF.netInfo().botReadyCol == "8f9ac4" and BF.netInfo().botCenterOn == false
  and BF.netInfo().botCenterBgOn == true, tostring(BF.netInfo().botReadyText))

-- 大厅每 0.2s 发 S（seq 递增）；对局开始时不能把 seq 归零（否则对手按旧序号丢弃开局后的 S）
BF.netTick(0.2)
BF.netTick(0.2)
local seqBeforeMatch = BF.netInfo().snapSeq
check("联机大厅：快照序号在发（进入大厅即发 S 且每 0.2s 递增）",
  (seqBeforeMatch or 0) >= 3, tostring(seqBeforeMatch))

BF.netStart()                -- = 点场地中间的「准备」按钮
info = BF.netInfo()
check("联机：点准备按钮后发 R（ready=true）", info.ready == true)
local rSig = findSignal(0, "R|")
check("联机：准备信号形如 R|token，经 BF_Atk(0, meta) 发出",
  rSig ~= nil and rSig.strings[1] == "R|" .. info.token and rSig.sent == true,
  rSig and rSig.strings[1])
check("联机：R 是广播（第 3 个参数 target 为空串，第 2 个则是 meta）",
  rSig ~= nil and rSig.strings[2] == "", rSig and tostring(rSig.strings[2]))
BF.netSync()
ov = BF.overlayInfo()
check("联机大厅：已准备后按钮变「取消准备」、提示等待对手",
  ov.btn == "取消准备" and string.find(ov.body or "", "等待对手", 1, true) ~= nil,
  tostring(ov.btn) .. "/" .. tostring(ov.body))
check("联机大厅：我准备后下方胜场字幕不变，对手中央仍显示灰色「未准备」",
  BF.netInfo().myWinsText == "你·胜场" .. tostring(BF.wins())
  and BF.netInfo().botReadyOn == true and BF.netInfo().botReadyText == "未准备"
  and BF.netInfo().botReadyCol == "8f9ac4" and BF.netInfo().botCenterOn == false,
  tostring(BF.netInfo().myWinsText) .. " | " .. tostring(BF.netInfo().botReadyText))
clearSignals()
BF.netStart()                -- 再点一次 = 取消准备
check("联机大厅：再点一次取消准备（ready=false 并发 X）",
  BF.netInfo().ready == false and findSignal(0, "X|") ~= nil)
BF.netStart()                -- 又准备好
check("联机大厅：取消后可再次准备", BF.netInfo().ready == true)

local myTok = info.token
local peerTok = "peer_test_1"
fire("BF_Hit", { 0, "R|" .. peerTok })
info = BF.netInfo()
check("联机：收到对端 R 后进入 0.8s 开局缓冲",
  info.startAt ~= nil and info.inMatch == false and info.opponent == peerTok,
  tostring(info.startAt) .. "/" .. tostring(info.opponent))

BF.netTick(0.5)
check("联机：0.8s 缓冲未到不开局", BF.netInfo().inMatch == false)
BF.netTick(0.4)
info = BF.netInfo()
check("联机：缓冲到点后开局（inMatch / netMelee / 对手 token）",
  info.inMatch == true and info.netMelee == true and info.opponent == peerTok and BF.ui() == "playing")
local tbMatch = BF.topButtons()
check("联机对局开始后：顶栏暂停仍隐藏", tbMatch.pause.visible == false and tbMatch.pause.hot == false)
check("开局不重置快照序号（防止对手把开局后的 S 当旧序号丢掉、看不到对手场地）",
  (info.snapSeq or 0) > (seqBeforeMatch or 0),
  tostring(info.snapSeq) .. " vs " .. tostring(seqBeforeMatch))
check("联机：开局先走 3 秒倒计时（场上还没有块）", BF.state().cur == nil)

finishCountdown()
check("联机：倒计时结束出第一块", BF.state().cur ~= nil)

-- 第 13~14 段：自己的 HOLD + NEXT 队列要随快照发给对手（电脑端单挑布局显示）
do
  local heldType = BF.state().cur and BF.state().cur.type
  BF.act("hold")
  BF.netTick(0.3)
  local st = BF.state()
  local q5 = {}
  for i = 1, 5 do q5[i] = tostring(st.queue[i] or "") end
  local f = splitMeta(lastSignal("S|") and lastSignal("S|").strings[1])
  check("快照第 13~14 段：带自己的 HOLD 与 NEXT 队列",
    #f == 14 and heldType ~= nil and st.hold ~= nil
    and f[13] == tostring(st.hold or "-") and f[14] == table.concat(q5),
    string.format("#=%d hold=%s next=%s state.hold=%s queue=%s meta=%s", #f, tostring(f[13]), tostring(f[14]),
      tostring(st.hold), table.concat(q5), tostring(lastSignal("S|") and lastSignal("S|").strings[1])))
end

-- 玩家昵称（服务端 BF_Name 字符串变量）：自己读取用于下方标签；随 S 快照第14段末尾 "~hex" 发给对手。
do
  local function hexOf(s)
    return (s:gsub(".", function(c) return string.format("%02x", string.byte(c)) end))
  end
  playerVars.BF_Name = "阿明"
  BF.netTick(0.3)
  local metaN = lastSignal("S|") and lastSignal("S|").strings[1]
  local fn = splitMeta(metaN)
  check("昵称发送：BF_Name 读得到，追加为 NEXT 段后 ~小写hex（S 仍14段）",
    #fn == 14 and tostring(fn[14]):match("~([0-9a-f]+)$") == hexOf("阿明"),
    tostring(#fn) .. " / " .. tostring(fn[14]))
  BF.netSync()
  local wn = BF.winsLabels()
  check("自己场地下方用 BF_Name 昵称（阿明（你）· 胜场 N）",
    wn.my and wn.my.text == ("阿明（你）·胜场" .. tostring(BF.wins())), tostring(wn.my and wn.my.text))
  local rows = {}
  for r = 1, 20 do rows[r] = ".........." end
  local peerHex = hexOf("Ming")
  fire("BF_Hit", { 0, string.format(
    "S|%s|0|%s|-|10|2|2500|3|1|1|1,1|T|IJLSO~%s", peerTok, table.concat(rows, "/"), peerHex) })
  BF.netSync()
  local nin = BF.netInfo()
  local peerName = nil
  for i = 1, #nin.peers do if nin.peers[i].token == peerTok then peerName = nin.peers[i].name end end
  check("对手昵称解析：S 第14段 ~hex → peer.name/panel.name，胜场文案用 Ming",
    nin.panelName == "Ming" and peerName == "Ming"
    and nin.botWinsText == "Ming·胜场3" and nin.panelQueue == "IJLSO",
    tostring(nin.panelName) .. " / " .. tostring(peerName) .. " / " .. tostring(nin.botWinsText)
      .. " / " .. tostring(nin.panelQueue))
  playerVars.BF_Name = nil
  BF.netSync()
  check("没有 BF_Name 时回退占位名「你」（仍有胜场数）",
    (BF.winsLabels().my.text or ""):match("^你·胜场%d+$") ~= nil,
    tostring(BF.winsLabels().my.text))
end

-- 联机对局中也能进设置；设置页打开时比赛在背后继续（不是本地暂停）
BF.enterSettings()
check("联机对局中：能打开设置（settings）", BF.ui() == "settings", tostring(BF.ui()))
local pm0 = BF.playMs()
BF.tickFrame(0.05)
BF.tickFrame(0.05)
check("联机对局中设置页：比赛仍在推进（OnUpdate 在设置页也跑 update）",
  BF.playMs() > pm0, tostring(pm0) .. " → " .. tostring(BF.playMs()))
BF.leaveSettings()
check("联机关闭设置：回到 playing 场地", BF.ui() == "playing", tostring(BF.ui()))

-- 倒计时结束后 playMs 已开始走：1G 有重力（联机混战不是 0G）
do
  local y0 = BF.state().cur.y
  advance(1.25)
  local st = BF.state()
  check("联机混战：1G 有重力（1.25s 内下落 ≥ 1 格）", st.cur ~= nil and st.cur.y > y0,
    tostring(y0) .. " → " .. tostring(st.cur and st.cur.y))
end

-- 联机对局中：暂停 / 菜单 被禁止
do
  BF.pause()
  check("联机：对局中暂停被禁止", BF.state().paused == false)
  local mc = BF.clickTopButton("menu")
  check("联机：对局进行中顶栏菜单按钮点击无效（仍 playing；只有未开局大厅可点）",
    mc == false and BF.ui() == "playing" and BF.netInfo().inMatch == true,
    tostring(mc) .. " / " .. tostring(BF.ui()))
  BF.nav("menu")
  check("联机：对局中切回菜单被禁止", BF.ui() == "playing")
end

-- ============================================================ 2) 来击 500ms 待生效 + token 过滤
BF.atkClear()
fire("BF_Hit", { 2, "A|" .. peerTok .. "|" .. myTok })
check("来击：A|from|me 先进 500ms 待生效队列", BF.stagedRows() == 2 and #BF.atkQueue() == 0,
  tostring(BF.stagedRows()) .. "/" .. tostring(#BF.atkQueue()))
advance(0.3)
check("来击：300ms 时仍在待生效（不进攻击条）", BF.stagedRows() == 2 and #BF.atkQueue() == 0)
advance(0.4)
local q = BF.atkQueue()
check("来击：到 500ms 后转成真攻击条", #q == 1 and q[1] == 2 and BF.stagedRows() == 0,
  tostring(#q) .. "/" .. tostring(q[1]))

-- 目标不是我的 / 自己发的回声 → 忽略
BF.atkClear()
fire("BF_Hit", { 2, "A|" .. peerTok .. "|someone_else" })
fire("BF_Hit", { 2, "A|" .. myTok .. "|" .. peerTok })
check("来击：只接受打给我（target==myToken）的 A，自己回声被忽略",
  BF.stagedRows() == 0 and #BF.atkQueue() == 0, tostring(BF.stagedRows()))

-- 显式目标参数（BF_Hit 第 3 个字符串参数 target）
BF.atkClear()
fire("BF_Hit", { 2, "A|" .. peerTok .. "|" .. myTok, myTok })
check("来击：带第 3 个参数 target==myToken 的 A 被接受", BF.stagedRows() == 2, tostring(BF.stagedRows()))
BF.atkClear()
fire("BF_Hit", { 2, "A|" .. peerTok .. "|" .. myTok, "other_token" })
check("来击：第 3 个参数 target 明确指向别人 → 整条丢弃", BF.stagedRows() == 0, tostring(BF.stagedRows()))
fire("BF_Hit", { 2, "A|" .. peerTok, "other_token" })
fire("BF_Hit", { 2, "A|" .. peerTok })
check("来击：A 没有任何目标（meta 无 to 且无 target 参数）→ 丢弃（攻击必须指定目标）",
  BF.stagedRows() == 0, tostring(BF.stagedRows()))
fire("BF_Hit", { 1, "A|" .. peerTok, myTok })
check("来击：meta 只有 A|from 但第 3 个参数 target==me 也接受", BF.stagedRows() == 1, tostring(BF.stagedRows()))
BF.atkClear()

-- ============================================================ 3) 快照 → 对手面板
do
  local rows = {}
  for r = 0, 19 do rows[#rows + 1] = (r == 19) and "IIIIIIIIII" or ".........." end
  local meta = string.format("S|%s|1|%s|T,0,3,20|7|1|1234", peerTok, table.concat(rows, "/"))
  fire("BF_Hit", { 0, meta })
  info = BF.netInfo()
  check("快照：S 消息更新对手面板（20 行棋盘 / 当前块 / 落块 / 消行 / 得分）",
    info.panelPieces == 7 and info.panelLines == 1, tostring(info.panelPieces) .. "/" .. tostring(info.panelLines))
  fire("BF_Hit", { 0, string.format("S|%s|2|%s|-|9|3|4321", peerTok,
    (function() local t = {} for r = 0, 19 do t[#t + 1] = ".........." end; return table.concat(t, "/") end)()) })
  check("快照：新序号生效（统计更新）", BF.netInfo().panelPieces == 9)
  fire("BF_Hit", { 0, string.format("S|%s|1|%s|-|5|5|5", peerTok,
    (function() local t = {} for r = 0, 19 do t[#t + 1] = ".........." end; return table.concat(t, "/") end)()) })
  check("快照：旧序号（乱序包）被丢弃", BF.netInfo().panelPieces == 9)
  fire("BF_Hit", { 0, string.format("S|stranger|99|%s|-|42|42|42",
    (function() local t = {} for r = 0, 19 do t[#t + 1] = ".........." end; return table.concat(t, "/") end)()) })
  check("快照：非对手 token 的快照不动面板", BF.netInfo().panelPieces == 9)
  local emptyB = (function() local t = {} for r = 0, 19 do t[#t + 1] = ".........." end; return table.concat(t, "/") end)()
  fire("BF_Hit", { 0, string.format("S|%s|3|%s|-|77|7|7777", peerTok, emptyB), "someone_else" })
  check("快照：显式 target 指向别人 → 丢弃", BF.netInfo().panelPieces == 9, tostring(BF.netInfo().panelPieces))
  fire("BF_Hit", { 0, string.format("S|%s|4|%s|-|10|2|2500", peerTok, emptyB), myTok })
  check("快照：显式 target==myToken 的快照被接受", BF.netInfo().panelPieces == 10, tostring(BF.netInfo().panelPieces))
  fire("BF_Hit", { 0, string.format("S|%s|5|%s|-|10|2|2500|2", peerTok, emptyB), myTok })
  check("快照：第 9 段 wins 更新对手胜场（panelWins=2）", BF.netInfo().panelWins == 2,
    tostring(BF.netInfo().panelWins))
BF.netSync()
local ni = BF.netInfo()
check("对局中：名字+胜场字幕在各自场地下方，botCenter 隐藏",
  ni.myWinsText == "你·胜场" .. tostring(BF.wins()) and ni.botWinsText == "对手·胜场2"
  and ni.myWinsOn == true and ni.botCenterOn == false and ni.botReadyOn == false,
  tostring(ni.myWinsText) .. " / " .. tostring(ni.botWinsText) .. " / " .. tostring(ni.botCenterOn))
fire("BF_Hit", { 0, string.format("S|%s|6|%s|-|10|2|2500|2|3,1|4|2,1", peerTok, emptyB), myTok })
local na = BF.netInfo()
  check("快照：第 10~12 段带对手攻击条（atkQueue=3,1 / pending=4 / staged=2,1）",
    na.panelAtkCount == 2 and na.panelAtkFirst == 3 and na.panelPending == 4 and na.panelStagedCount == 2,
    string.format("atk=%s first=%s pending=%s staged=%s", tostring(na.panelAtkCount),
      tostring(na.panelAtkFirst), tostring(na.panelPending), tostring(na.panelStagedCount)))
  -- 第 13~14 段：对手 HOLD / NEXT（电脑端完整单挑布局显示）
  fire("BF_Hit", { 0, string.format("S|%s|7|%s|-|10|2|2500|2|3,1|4|2,1|T|IJLSO", peerTok, emptyB), myTok })
  local nh = BF.netInfo()
  check("快照：第 13~14 段 hold/next 更新对手面板（hold=T / queue=IJLSO）",
    nh.panelHold == "T" and nh.panelQueue == "IJLSO",
    tostring(nh.panelHold) .. " / " .. tostring(nh.panelQueue))
  fire("BF_Hit", { 0, string.format("S|%s|8|%s|-|10|2|2500|2|3,1|4|2,1", peerTok, emptyB), myTok })
  check("旧 12 段快照仍兼容：不清掉上次的 hold/next",
    BF.netInfo().panelHold == "T" and BF.netInfo().panelQueue == "IJLSO",
    tostring(BF.netInfo().panelHold) .. " / " .. tostring(BF.netInfo().panelQueue))
end

-- ============================================================ 4) 攻击：先抵消自己（已生效 → 待生效），剩余才发对手
do
  BF.atkClear()
  clearSignals()
  BF.reset(true)                              -- 保留联机状态，只重开场地
  fire("BF_Hit", { 1, "A|" .. peerTok .. "|" .. myTok })   -- 先来 1 行 → 等它成熟进攻击条
  local fl = BF.panelFlashInfo()
  check("受击高亮：只亮对手场地外框，内部底板与棋盘保持深色",
    fl.outer == "a89a2e" and fl.inner == "12172e" and fl.board == "080b18",
    tostring(fl.outer) .. "/" .. tostring(fl.inner) .. "/" .. tostring(fl.board))
  for i = 1, 12 do BF.update(0.05) end
  check("抵消：先有已生效攻击 1 行", #BF.atkQueue() == 1 and BF.atkQueue()[1] == 1)
  fire("BF_Hit", { 2, "A|" .. peerTok .. "|" .. myTok })   -- 再有 2 行待生效
  check("抵消：再加 2 行待生效", BF.stagedRows() == 2)
  -- 四消攻击 4 行 → 抹掉 1（已生效）再抹 2（待生效），剩 1 打给对手
  clearSignals()
  BF.setCell(15, 0, "T")                     -- 留一格杂块，避免四消同时触发全消（攻击 +5）
  for r = 16, 19 do for c = 0, 8 do BF.setCell(r, c, "J") end end
  BF.spawn("I", false, 0)
  BF.setCur("I", 1, 7, 16)
  BF.hardDrop()
  local sent = findSignal(1, "A|")
  check("联机攻击：四消 4 先抵消自己的 1+2，剩 1 发 BF_Atk(1, A|me|opp)",
    sent ~= nil and sent.strings[1] == "A|" .. myTok .. "|" .. peerTok and sent.sent == true,
    sent and sent.strings[1])
  check("联机攻击：信号第 3 个参数 target=<对手 token>（独立目标字段）",
    sent ~= nil and sent.strings[2] == peerTok, sent and tostring(sent.strings[2]))
  check("联机攻击：自己的攻击条与待生效队列都被抵消",
    #BF.atkQueue() == 0 and BF.stagedRows() == 0, tostring(#BF.atkQueue()) .. "/" .. tostring(BF.stagedRows()))
end

-- 攻击不足以抵消时：只削减待生效队列，不发攻击
do
  BF.atkClear()
  clearSignals()
  BF.reset(true)
  fire("BF_Hit", { 2, "A|" .. peerTok .. "|" .. myTok })
  BF.setCell(15, 0, "T")                     -- 避免双消触发全消
  for c = 0, 8 do BF.setCell(18, c, "J"); BF.setCell(19, c, "J") end
  BF.spawn("O", false, 0)
  BF.setCur("O", 0, 8, 38)
  BF.hardDrop()                               -- 双消攻击 1 行
  local anyA = nil
  for _, s in ipairs(atkSignals()) do
    if type(s.strings[1]) == "string" and string.sub(s.strings[1], 1, 2) == "A|" then anyA = s end
  end
  check("联机攻击：攻击 1 不够抵消待生效 2 → 不发攻击、待生效剩 1",
    anyA == nil and BF.stagedRows() == 1, tostring(anyA and anyA.strings[1]) .. "/" .. tostring(BF.stagedRows()))
end

-- ============================================================ 5) 0 消行只吃「已生效」的攻击；下一块抬起垃圾
do
  BF.atkClear()
  clearSignals()
  BF.reset(true)
  fire("BF_Hit", { 3, "A|" .. peerTok .. "|" .. myTok })
  BF.spawn("O", false, 0)
  BF.setCur("O", 0, 0, 38)
  BF.hardDrop()
  check("0 消行：未到 500ms 的待生效攻击不会被吃下", BF.pendingRows() == 0 and BF.stagedRows() == 3,
    tostring(BF.pendingRows()) .. "/" .. tostring(BF.stagedRows()))
  for i = 1, 12 do BF.update(0.05) end
  check("500ms 后 3 行进了已生效攻击条", #BF.atkQueue() == 1 and BF.atkQueue()[1] == 3)
  BF.hardDrop()                               -- 下一块（新出的块）0 消行 → 吃下 3 行
  check("0 消行：吃下最老一波 → 待抬 3 行", BF.pendingRows() == 3, tostring(BF.pendingRows()))
  for i = 1, 6 do BF.update(0.05) end
  local hasG = false
  for r = 15, 19 do
    for c = 0, 9 do
      local cell = BF.boardAt(r, c)
      if cell ~= 0 and cell.t == "G" then hasG = true end
    end
  end
  check("出块前抬起垃圾：待抬清零且场地出现 G 行", BF.pendingRows() == 0 and hasG,
    tostring(BF.pendingRows()) .. "/" .. tostring(hasG))
end

-- ============================================================ 6) 自己顶出 → 发 O → 判负
do
  clearSignals()
  local wins0 = BF.wins()
  for r = -2, 2 do for c = 0, 8 do BF.setCell(r, c, "J") end end
  BF.hardDrop()
  for i = 1, 4 do BF.update(0.05) end
  local oSig = findSignal(0, "O|")
  info = BF.netInfo()
  check("自己顶出：发 BF_Atk(0, O|me) 出局通知", oSig ~= nil and oSig.strings[1] == "O|" .. myTok,
    oSig and oSig.strings[1])
  check("自己顶出：判负后**自动回大厅**（lobby / 上一局 lose / 第 2 名 / 无结算遮罩）",
    info.lobby == true and info.inMatch == false and info.netMelee == false
    and info.lastResult == "lose" and info.lastPlace == 2 and BF.state().over == false
    and BF.ui() == "playing")
  local keptLoss = filledCount()
  check("结束后场地保留：自己场地仍有块（没有立即清空）", keptLoss > 0, tostring(keptLoss))
  BF.netSync()
  local ovLoss = BF.overlayInfo()
  local niLoss = BF.netInfo()
  check("自动回大厅：自己中央只显示「第2名」；对手中央只显示「胜利」；下方字幕名字+胜场仍在",
    ovLoss.btnVisible == true and ovLoss.btn == "准备"
    and ovLoss.title == "第2名"
    and niLoss.myWinsText == "你·胜场" .. tostring(wins0) and niLoss.myWinsOn == true
    and niLoss.botWinsText == "对手·胜场" .. tostring(math.floor(niLoss.panelWins or 0))
    and niLoss.botCenterText == "胜利" and niLoss.botCenterOn == true
    and niLoss.botReadyOn == true and niLoss.botReadyText == "未准备"
    and niLoss.botReadyCol == "8f9ac4",
    tostring(ovLoss.title) .. " | " .. tostring(ovLoss.body) .. " | " .. tostring(niLoss.botCenterText)
      .. " | " .. tostring(niLoss.myWinsText) .. " | " .. tostring(niLoss.botWinsText))
  check("自动回大厅：遮罩正文只有操作提示（名字/胜场已回到场地下方字幕）",
    string.find(ovLoss.body or "", "点下方「准备」", 1, true) ~= nil
    and string.find(ovLoss.body or "", "胜场", 1, true) == nil
    and string.find(ovLoss.body or "", "未准备", 1, true) == nil,
    tostring(ovLoss.body))
  check("自己顶出（判负）：胜场不加（仍为 wins0）+ 一次 BF_Settle(0)",
    BF.wins() == wins0 and #settleSignals() == 1, tostring(BF.wins() - wins0) .. "/" .. tostring(#settleSignals()))
  BF.netSync()
  local ovLoss2 = BF.overlayInfo()
  check("输家场地下方：你·胜场N 仍在（胜场没加）；中央排名不变（对手只显示胜利）",
    BF.netInfo().myWinsOn == true and ovLoss2.title == "第2名"
    and BF.netInfo().myWinsText == "你·胜场" .. tostring(wins0)
    and BF.netInfo().botCenterText == "胜利" and BF.netInfo().botReadyOn == true
    and BF.netInfo().botReadyText == "未准备" and BF.netInfo().botReadyCol == "8f9ac4",
    tostring(ovLoss2.title) .. " | " .. tostring(BF.netInfo().myWinsText) .. " | " .. tostring(BF.netInfo().botCenterText))
  fire("BF_Hit", { 0, "O|" .. peerTok })
  check("对局已结束回大厅后，对方的重复 O 不会改上一局结果", BF.netInfo().lastResult == "lose")
end

-- ============================================================ 7) 对手顶出 → 判胜（重新准备一局）
do
  BF.netReset()
  info = BF.netInfo()
  check("返回大厅：netMelee/inMatch/ready 清空并回菜单",
    info.netMelee == false and info.inMatch == false and info.ready == false and BF.ui() == "menu")
  BF.selectMode(9)
  BF.startGame()
  check("重新进入大厅：场地显示、尚未准备",
    BF.netInfo().lobby == true and BF.netInfo().ready == false and BF.ui() == "playing")
  BF.netStart()
  check("重新准备：ready 已发送", BF.netInfo().ready == true)
  fire("BF_Hit", { 0, "R|" .. peerTok })
  BF.netTick(0.9)
  check("重新握手：第二局开局", BF.netInfo().inMatch == true)
  finishCountdown()
  local wins0 = BF.wins()
  clearSignals()
  -- 回归：对手面板的 botCells 是差分显隐。结束回大厅 showBotPanel(true) 统一显示所有格后，
  -- 旧的 view.botKey 不能让其重新露出以前已经隐藏的块（真机反馈“结束时对手场地显示不对”）。
  do
    local e10 = string.rep(".", 10)
    local eRows = {}
    for i = 1, 22 do eRows[i] = e10 end
    local emptyB = table.concat(eRows, "/")
    fire("BF_Hit", { 0, string.format("S|%s|70001|%s|T,0,3,20|11|2|900|0", peerTok, emptyB) })
    BF.syncNetPanel()
    local withCur = BF.botCellsVisible()
    fire("BF_Hit", { 0, string.format("S|%s|70002|%s|-|11|2|900|0", peerTok, emptyB) })
    BF.syncNetPanel()
    local cleared = BF.botCellsVisible()
    check("对手面板残留回归：先显示当前块、清空后显隐缓存一致（4 格→0 格）",
      withCur == 4 and cleared == 0, tostring(withCur) .. "→" .. tostring(cleared))
  end
  BF.setCell(19, 0, "J")
  BF.setCell(18, 9, "J")
  fire("BF_Hit", { 0, "O|" .. peerTok })
  info = BF.netInfo()
  check("对手顶出：判胜后**自动回大厅**（lobby / 上一局 win / 第 1 名 / 无结算遮罩）",
    info.lobby == true and info.inMatch == false and info.netMelee == false
    and info.lastResult == "win" and info.lastPlace == 1 and BF.state().over == false
    and BF.ui() == "playing", tostring(info.lastResult) .. "/" .. tostring(info.lastPlace))
  check("结束后场地保留：对手顶出判胜后自己的最终场地还在", filledCount() > 0, tostring(filledCount()))
  BF.netSync()
  BF.syncNetPanel()
  check("对局结束回大厅：showBotPanel(true) 不会把先前隐藏的对手当前块重新露出",
    BF.botCellsVisible() == 0, tostring(BF.botCellsVisible()))
  local ovWin = BF.overlayInfo()
  local niWin = BF.netInfo()
  check("自动回大厅：自己中央只显示「胜利」；对手中央只显示「第2名」；下方胜场更新",
    ovWin.btnVisible == true and ovWin.btn == "准备"
    and ovWin.title == "胜利"
    and niWin.myWinsText == "你·胜场" .. tostring(wins0 + 1) and niWin.myWinsOn == true
    and niWin.botCenterText == "第2名" and niWin.botCenterOn == true
    and niWin.botReadyOn == true and niWin.botReadyText == "未准备"
    and niWin.botReadyCol == "8f9ac4"
    and niWin.botWinsText == "对手·胜场" .. tostring(math.floor(niWin.panelWins or 0)),
    tostring(ovWin.title) .. " | " .. tostring(ovWin.body) .. " | " .. tostring(niWin.botCenterText)
      .. " | " .. tostring(niWin.myWinsText) .. " | " .. tostring(niWin.botWinsText))
  check("对手顶出：赢家胜场 +1 + 一次 BF_Settle(0)",
    BF.wins() == wins0 + 1 and #settleSignals() == 1,
    tostring(BF.wins() - wins0) .. "/" .. tostring(#settleSignals()))
  local winSnap = findSignal(0, "S|")
  local winWins = winSnap and string.match(winSnap.strings[1] or "",
    "^S|[^|]+|%d+|[^|]*|[^|]*|%-?%d+|%-?%d+|%-?%d+|(%-?%d+)|")
  check("结束即补发一帧快照（带新胜场 wins=%d、target=对手）",
    winSnap ~= nil and winWins == tostring(wins0 + 1) and winSnap.strings[2] == peerTok,
    winSnap and (tostring(winWins) .. "/" .. tostring(winSnap.strings[2])))
  BF.netSync()
  local ovWin2 = BF.overlayInfo()
  check("赢家场地中央大标题只写「胜利」；自己下方字幕显示新胜场",
    ovWin2.title == "胜利" and BF.netInfo().myWinsOn == true
    and BF.netInfo().myWinsText == "你·胜场" .. tostring(wins0 + 1),
    tostring(ovWin2.title) .. " | " .. tostring(ovWin2.body) .. " | " .. tostring(BF.netInfo().myWinsText))
  -- 赛后大厅：对手先准备 → 排名仍在，准备状态变青色「已准备」；取消后回灰色「未准备」
  fire("BF_Hit", { 0, "R|" .. peerTok })
  BF.netSync()
  local niReady = BF.netInfo()
  check("赛后大厅：对手先准备 → 中央仍显示「第2名」+ 青色「已准备」",
    niReady.botCenterText == "第2名" and niReady.botCenterOn == true
    and niReady.botReadyOn == true and niReady.botReadyText == "已准备"
    and niReady.botReadyCol == "2ee6f6" and niReady.startAt == nil,
    tostring(niReady.botCenterText) .. " | " .. tostring(niReady.botReadyText)
      .. " | " .. tostring(niReady.botReadyCol) .. " | startAt=" .. tostring(niReady.startAt))
  fire("BF_Hit", { 0, "X|" .. peerTok })
  BF.netSync()
  check("赛后大厅：对手取消准备 → 中央改回灰色「未准备」（排名仍在）",
    BF.netInfo().botReadyOn == true and BF.netInfo().botReadyText == "未准备"
    and BF.netInfo().botReadyCol == "8f9ac4" and BF.netInfo().botCenterText == "第2名",
    tostring(BF.netInfo().botReadyText) .. " | " .. tostring(BF.netInfo().botReadyCol))
  local before = #atkSignals()
  fire("BF_Hit", { 0, "O|" .. peerTok })
  check("对手顶出：重复 O 不会重复结算 / 再发信号", #atkSignals() == before and #settleSignals() == 1)
  -- 结束不回清场：直到双方再次准备并真正开局（netBeginMatch → reset(false)）才清空
  BF.netStart()
  fire("BF_Hit", { 0, "R|" .. peerTok })
  BF.netTick(0.9)
  check("重开对局才清空：双方准备→NET MATCH START 后场地清空",
    BF.netInfo().inMatch == true and filledCount() == 0, tostring(filledCount()))
end

-- ============================================================ 8) 旧自动联机路径停用 / 大厅返回 / 人数上限
do
  BF.netReset()
  BF.atkClear()
  fire("BF_Hit", { 2, "someone-else" })     -- 旧协议：meta 直接是 token
  check("非联机模式：旧协议 BF_Hit(2, token) 不再自动进攻击条", #BF.atkQueue() == 0 and BF.stagedRows() == 0)

  clearSignals()
  BF.selectMode(9)
  BF.startGame()
  check("大厅：startGame 进入大厅（不是立刻准备）",
    BF.netInfo().lobby == true and BF.netInfo().ready == false and BF.ui() == "playing")
  BF.netStart()
  check("大厅：准备已发送", BF.netInfo().ready == true)
  clearSignals()
  BF.tickFrame(0.016)
  local tbLobby2 = BF.topButtons()
  check("未进行对局的大厅：暂停隐藏，顶栏「菜单」热区可点",
    tbLobby2.pause.visible == false and tbLobby2.pause.hot == false
    and tbLobby2.menu.visible == true and tbLobby2.menu.hot == true)
  local menuRet = BF.clickTopButton("menu")
  BF.tickFrame(0.016)
  local tbMenu = BF.topButtons()
  check("大厅点顶栏「菜单」：走返回菜单路径，回 menu、lobby/ready 清空并发 X；暂停按钮恢复",
    menuRet == true and BF.netInfo().lobby == false and BF.netInfo().ready == false
    and BF.ui() == "menu" and findSignal(0, "X|") ~= nil
    and tbMenu.pause.visible == true and tbMenu.pause.hot == true,
    tostring(menuRet) .. " / " .. tostring(BF.netInfo().lobby) .. " / " .. tostring(BF.ui())
      .. " / pause=" .. tostring(tbMenu.pause.visible))

  BF.netSetPlayers(3)
  BF.selectMode(9)
  BF.startGame()
  check("在场 3 人：进大厅被拒（仍停在菜单、lobby=false）",
    BF.netInfo().lobby == false and BF.netInfo().ready == false and BF.ui() == "menu")
  BF.netSetPlayers(1)
end

-- ============================================================ 9) 联机对局内的目标过滤 / 未知协议
do
  BF.netSetPlayers(1)
  BF.selectMode(9)
  BF.startGame()
  BF.netStart()
  fire("BF_Hit", { 0, "R|" .. peerTok })
  BF.netTick(0.9)
  finishCountdown()
  BF.atkClear()
  fire("BF_Hit", { 1, "A|" .. peerTok .. "|" .. myTok })
  fire("BF_Hit", { 2, "A|" .. peerTok .. "|someone_else" })
  check("联机对局：打给别人的 A 不计入我的待生效", BF.stagedRows() == 1)
  fire("BF_Hit", { 1, myTok })
  check("联机对局：旧纯 token 协议（无类型、无目标）被忽略", BF.stagedRows() == 1)
end

-- ============================================================ 10) 3~8 人联机混战：布局 / 握手 / 随机目标 / 淘汰名次
do
  BF.netReset()
  -- 10.1 电脑端 3 / 5 / 8 人混战的网格几何（自己的场地不动大小，右侧最多 2 行）
  -- 8 人时 7 块完整面板会把棋盘压倒 10px；按用户口径此时整组隐藏对手 HOLD/NEXT，
  -- 让棋盘放大到 19px 保证清晰。3/5 人空间足够，仍是完整档。
  local layoutCases = {
    { players = 3, cols = 2, rows = 1, cell = 22, tier = "full" },
    { players = 5, cols = 2, rows = 2, cell = 21, tier = "full" },
    { players = 8, cols = 4, rows = 2, cell = 19, tier = "board" },
  }
  for _, lc in ipairs(layoutCases) do
    BF.netSetPlayers(lc.players)
    BF.selectMode(10)
    BF.startGame()
    BF.netSync()
    local L = BF.meleeLayout()
    local nopp = lc.players - 1
    local nMismatch = 0
    if #(L.panels or {}) ~= nopp then nMismatch = nMismatch + 1 end
    local allFull, allIn = true, true
    for i = 1, #(L.panels or {}) do
      local p = L.panels[i]
      if not p.full then allFull = false end
      if p.x < L.grid.x - 0.6 or p.y < L.grid.y - 0.6
         or p.x + p.w > L.grid.x + L.grid.w + 0.6
         or p.y + p.h > L.grid.y + L.grid.h + 0.6 then allIn = false end
    end
    check(string.format("混战布局 %d 人：%d 块对手面板、≤2 行、%s",
      lc.players, nopp, lc.tier == "full" and "完整档 HOLD+攻击条+棋盘+NEXT" or "紧凑档整组隐藏 HOLD/NEXT"),
      L.active == true and L.n == nopp and nMismatch == 0 and (lc.tier == "board" or allFull)
      and (lc.tier == "full" or not allFull)
      and L.spec.cols == lc.cols and L.spec.rows == lc.rows and L.spec.cell == lc.cell
      and L.spec.tier == lc.tier,
      string.format("n=%s shown=%s cols=%s rows=%s cell=%s tier=%s allFull=%s",
        tostring(L.n), tostring(#(L.panels or {})), tostring(L.spec.cols), tostring(L.spec.rows),
        tostring(L.spec.cell), tostring(L.spec.tier), tostring(allFull)))
    check(string.format("混战布局 %d 人：面板都在右侧网格内、不压自己的 NEXT、主舞台已靠左", lc.players),
      allIn and L.grid.x >= L.nextRight and L.boardX < 720 and L.boardX + 480 < L.grid.x
      and L.active and L.shownCount == nopp,
      string.format("allIn=%s gridX=%.1f nextRight=%.1f boardX=%.1f", tostring(allIn),
        L.grid.x or -1, L.nextRight or -1, L.boardX or -1))
    check(string.format("混战布局 %d 人：每块面板内容不越 panel 边界", lc.players),
      (function()
        for i = 1, #(L.panels or {}) do
          local p = L.panels[i]
          if p.boardX < p.x + 0.5 or p.boardX + p.boardW > p.x + p.w - 0.5
             or p.boardY + p.boardH > p.y + p.h - 0.5 then return false end
          if p.full and (p.holdW == nil or p.nextW == nil or p.holdW < 1 or p.nextW < 1) then return false end
        end
        return true
      end)())
    check(string.format("混战布局 %d 人：对手面板统一 20.5 行（格行从 boardY+cell/2 起）", lc.players),
      (function()
        for i = 1, #(L.panels or {}) do
          local p = L.panels[i]
          if math.abs((p.boardH or 0) - (p.cell or 0) * 20.5) > 0.01 then return false end
        end
        return true
      end)())
    check(string.format("混战布局 %d 人：每个对手面板下方有玩家名+胜场；自己的也在自己场地下方", lc.players),
      (function()
        local li = BF.layoutInfo()
        local wl = BF.winsLabels()
        if wl.my == nil or wl.my.visible ~= true
           or math.abs(wl.my.y - (li.boardY + li.boardH + 1)) > 0.5 then return false end
        for i = 1, #(L.panels or {}) do
          local p = L.panels[i]
          if p.nameY == nil or p.nameY < p.boardY + p.boardH - 0.5
             or p.nameY + (p.nameH or 0) > p.y + p.h + 0.5 then return false end
        end
        return true
      end)())
    BF.netLeaveLobby()
  end
  -- 10.2 紧凑档：宽度不够时整组隐藏 HOLD/NEXT，只留攻击条+棋盘（纯几何口径）
  do
    local sp = BF.meleeSpec(500, 995, 7)
    check("混战紧凑档：放不下完整面板时 tier=board（HOLD/NEXT 整组隐藏），仍最多 2 行、棋盘 ≥4",
      sp.tier == "board" and sp.rows <= 2 and sp.cols >= 1 and sp.cell >= 4,
      string.format("tier=%s cols=%s rows=%s cell=%s", tostring(sp.tier), tostring(sp.cols),
        tostring(sp.rows), tostring(sp.cell)))
  end
  -- 10.3 人数限制：1v1 房间 / 超过 8 人不能进混战；触屏端暂不开放
  BF.netSetPlayers(2)
  BF.selectMode(10)
  BF.startGame()
  check("混战入口：房间 2 人时拒绝进混战（留在菜单，提示走 1v1）",
    BF.netInfo().lobby == false and BF.ui() == "menu")
  BF.netSetPlayers(9)
  BF.selectMode(10)
  BF.startGame()
  check("混战入口：房间 9 人时拒绝（最多 8 人）",
    BF.netInfo().lobby == false and BF.ui() == "menu")
  BF.netSetPlayers(4)
  BF.selectMode(10)
  BF.startGame()
  local mi = BF.netInfo()
  check("混战大厅：模式=melee、已显示 3 块空面板（其余玩家待加入）、标题「联机混战」、主按钮「准备」",
    mi.mode == "melee" and mi.lobby == true and mi.shownCount == 3 and mi.meleeActive == true
    and BF.overlayInfo().title == "联机混战" and BF.overlayInfo().btn == "准备")
  -- 10.4 全员准备：4 人房（自己 + 3 名对手），只齐 2 名对手时不开局
  local pA, pB, pC = "melee_peer_a", "melee_peer_b", "melee_peer_c"
  BF.netStart()
  fire("BF_Hit", { 0, "R|" .. pA })
  fire("BF_Hit", { 0, "R|" .. pB })
  check("混战准备：只有 2/3 名对手就绪时不进入开局缓冲", BF.netInfo().startAt == nil,
    tostring(BF.netInfo().startAt))
  fire("BF_Hit", { 0, "R|" .. pC })
  check("混战准备：3 名对手全部就绪 → 进入 0.8s 缓冲", BF.netInfo().startAt ~= nil)
  fire("BF_Hit", { 0, "X|" .. pC })
  check("混战准备：一名对手取消准备 → 取消开局缓冲", BF.netInfo().startAt == nil)
  fire("BF_Hit", { 0, "R|" .. pC })
  BF.netTick(0.5)
  check("混战准备：0.8s 未到不开局", BF.netInfo().inMatch == false)
  BF.netTick(0.4)
  mi = BF.netInfo()
  check("混战开局：inMatch/netMelee、3 对手顺序固定、3 块面板、3 秒倒计时",
    mi.inMatch == true and mi.netMelee == true and #mi.order == 3 and mi.shownCount == 3
    and BF.state().cur == nil and mi.mode == "melee")
  finishCountdown()
  check("混战：倒计时结束后自己的场地出第一块", BF.state().cur ~= nil)
  BF.netTick(0.25)
  local ss = lastSignal("S|")
  local sParts = ss and splitMeta(ss.strings[1]) or {}
  check("混战快照：14 段 + 广播 target=\"\"（各端按 from token 存到各自面板）",
    ss ~= nil and ss.strings[2] == "" and #sParts == 14 and sParts[2] == mi.token,
    ss and (tostring(#sParts) .. "/" .. tostring(ss.strings[2])))
  -- 10.5 三个对手的快照进入各自面板；旧序号丢弃
  local emptyB = (function() local t = {} for r = 0, 19 do t[#t + 1] = ".........." end; return table.concat(t, "/") end)()
  local function snap(tok, seq, pieces, lines, hold, nextq)
    return string.format("S|%s|%d|%s|T,0,3,20|%d|%d|900|2|1|1|1,1|%s|%s",
      tok, seq, emptyB, pieces, lines, hold or "T", nextq or "IJLSO")
  end
  fire("BF_Hit", { 0, snap(pA, 1, 11, 2) })
  fire("BF_Hit", { 0, snap(pB, 1, 22, 4, "L", "OSTZI") })
  fire("BF_Hit", { 0, snap(pC, 1, 33, 6, "-", "SZLOT") })
  local function peerOf(tok)
    local list = BF.netInfo().peers
    for i = 1, #list do if list[i].token == tok then return list[i] end end
  end
  check("混战快照：3 名对手的数据分别落到各自 peer（落块/消行/HOLD/NEXT 各自独立）",
    peerOf(pA).pieces == 11 and peerOf(pB).pieces == 22 and peerOf(pC).pieces == 33
    and peerOf(pB).holdType == "L" and peerOf(pB).queue == "OSTZI"
    and peerOf(pC).holdType == nil and peerOf(pC).queue == "SZLOT")
  -- 快照 bstr：20行可见盘面后可追加2行顶部缓冲（矩阵 BUF-2/BUF-1）；旧客户端多出的行会忽略。
  do
    local topB = emptyB .. "/##......../##........"
    fire("BF_Hit", { 0, string.format(
      "S|%s|90|%s|T,0,3,20|11|2|900|2|1|1|1,1|T|IJLSO~416c", pA, topB) })
    BF.netSync()
    local mlOver = BF.meleeLayout()
    check("混战快照：bstr 追加顶部两行 → 面板顶部两行固定块也画（4格）",
      (mlOver.panels[1].overVisible or 0) == 4, tostring(mlOver.panels[1].overVisible))
    check("混战快照：第14段 ~hex 解析成对手昵称，面板下方显示 Al·胜场2",
      mlOver.panels[1].name == "Al·胜场2" and peerOf(pA).name == "Al",
      tostring(mlOver.panels[1].name) .. " / " .. tostring(peerOf(pA).name))
    -- 下一条不带昵称的新快照应清掉旧昵称，回到「对手 N」占位（同时保持后续用例期望的占位文案）。
    fire("BF_Hit", { 0, string.format(
      "S|%s|91|%s|T,0,3,20|11|2|900|2|1|1|1,1|T|IJLSO", pA, topB) })
    BF.netSync()
    check("混战旧快照回退：没有昵称字段时回退「对手 1·胜场2」",
      BF.meleeLayout().panels[1].name == "对手 1·胜场2", tostring(BF.meleeLayout().panels[1].name))
  end
  fire("BF_Hit", { 0, snap(pA, 1, 99, 9) })
  check("混战快照：每个对手各用各的 seq 去重（旧序号不覆盖）", peerOf(pA).pieces == 11)
  BF.netSync()
  local mlAfter = BF.meleeLayout()
  check("混战面板：三块面板名字分别带各自胜场（对局中隐藏准备状态，不挡棋盘）",
    mlAfter.panels[1].name == "对手 1·胜场2" and mlAfter.panels[2].name == "对手 2·胜场2"
    and mlAfter.panels[3].name == "对手 3·胜场2"
    and (mlAfter.panels[1].center or "") == "" and (mlAfter.panels[3].center or "") == "",
    tostring(mlAfter.panels[1].name) .. "/" .. tostring(mlAfter.panels[2].name) .. "/"
      .. tostring(mlAfter.panels[3].name) .. " | " .. tostring(mlAfter.panels[1].center)
      .. "/" .. tostring(mlAfter.panels[2].center) .. "/" .. tostring(mlAfter.panels[3].center)
      .. " | tokens=" .. table.concat(BF.netInfo().order or {}, ","))
  check("混战面板：各对手的 HOLD/NEXT 预览按各自快照重绘（A:HOLD T / B:HOLD L / C:无 HOLD）",
    tostring(mlAfter.panels[1].miniKey or ""):find("^T|", 1) ~= nil
    and tostring(mlAfter.panels[2].miniKey or ""):find("^L|", 1) ~= nil
    and tostring(mlAfter.panels[3].miniKey or ""):find("^%-|", 1) ~= nil,
    tostring(mlAfter.panels[1].miniKey) .. " | " .. tostring(mlAfter.panels[2].miniKey)
      .. " | " .. tostring(mlAfter.panels[3].miniKey))
  -- 10.6 攻击随机选存活对手：先淘汰 A → A 不再挨打；再淘汰 B → 只剩 C
  fire("BF_Hit", { 0, "O|" .. pA .. "|4" })
  check("混战淘汰：A 出局（第4名），自己仍存活、整场继续", peerOf(pA).alive == false
    and peerOf(pA).place == 4 and BF.netInfo().inMatch == true and BF.netInfo().selfOut == false)
  fire("BF_Hit", { 0, "O|" .. pB .. "|3" })
  check("混战淘汰：B 出局（第3名），只剩自己与 C", peerOf(pB).alive == false
    and peerOf(pB).place == 3 and BF.netInfo().inMatch == true)
  BF.atkClear()
  clearSignals()
  BF.reset(true)
  BF.setCell(15, 0, "T")
  for r = 16, 19 do for c = 0, 8 do BF.setCell(r, c, "J") end end
  BF.spawn("I", false, 0)
  BF.setCur("I", 1, 7, 16)
  BF.hardDrop()
  local atk = findSignal(4, "A|")
  check("混战攻击：消四行打出的 4 行只打给唯一存活对手 C（不是已淘汰的 A/B）",
    atk ~= nil and atk.strings[1] == "A|" .. mi.token .. "|" .. pC and atk.strings[2] == pC,
    atk and (tostring(atk.strings[1]) .. " target=" .. tostring(atk.strings[2])))
  -- 10.7 C 出局 → 自己最后存活，胜场 +1，回大厅保留 3 块面板与各自名次
  local winsBefore = BF.wins()
  clearSignals()
  fire("BF_Hit", { 0, "O|" .. pC .. "|2" })
  mi = BF.netInfo()
  check("混战结算：最后存活者判胜（第1名、胜场+1、自动回大厅、保留对手面板）",
    mi.lobby == true and mi.inMatch == false and mi.lastResult == "win" and mi.lastPlace == 1
    and BF.wins() == winsBefore + 1 and mi.shownCount == 3 and mi.meleeActive == true)
  check("混战结算：所有淘汰名次保留（A=4 / B=3 / C=2）",
    peerOf(pA).place == 4 and peerOf(pB).place == 3 and peerOf(pC).place == 2)
  local sDone = lastSignal("S|")
  local doneParts = sDone and splitMeta(sDone.strings[1]) or {}
  check("混战结算：补发广播快照带新胜场 wins=" .. tostring(winsBefore + 1) .. "，target=\"\"",
    sDone ~= nil and sDone.strings[2] == "" and doneParts[9] == tostring(winsBefore + 1),
    sDone and (tostring(doneParts[9]) .. "/" .. tostring(sDone.strings[2])))
  local ovDone = BF.overlayInfo()
  check("混战赛后大厅：自己的大标题是「胜利」，按钮回到「准备 / 返回菜单」",
    ovDone.title == "胜利" and ovDone.btn == "准备" and ovDone.sbtn == "返回菜单")
  local lg = BF.meleeLayout()
  local rankSeen = {}
  for i = 1, #lg.panels do rankSeen[lg.panels[i].center or ""] = true end
  check("混战赛后大厅：各对手面板中央显示各自名次（第4名/第3名/第2名）",
    rankSeen["第4名"] == true and rankSeen["第3名"] == true and rankSeen["第2名"] == true,
    tostring(lg.panels[1].center) .. "/" .. tostring(lg.panels[2].center) .. "/" .. tostring(lg.panels[3].center))
  local settleN = #settleSignals()
  fire("BF_Hit", { 0, "O|" .. pC .. "|2" })
  check("混战结算：重复 O 不重复加胜场 / 不重复结算",
    BF.wins() == winsBefore + 1 and #settleSignals() == settleN)
  -- 10.8 再来一局：netBeginMatch 才复位对手的存活/名次/面板，准备状态清零
  BF.netStart()
  fire("BF_Hit", { 0, "R|" .. pA })
  fire("BF_Hit", { 0, "R|" .. pB })
  fire("BF_Hit", { 0, "R|" .. pC })
  BF.netTick(0.9)
  mi = BF.netInfo()
  check("混战重赛：全员再次准备后开新局，3 名对手恢复存活、名次/面板清空",
    mi.inMatch == true and peerOf(pA).alive == true and peerOf(pA).place == nil
    and peerOf(pB).alive == true and peerOf(pC).alive == true and BF.state().cur == nil)
  finishCountdown()
  -- 10.9 自己先出局：场地中央第4名、不立即结束；其余 3 人继续打到只剩 1 人
  clearSignals()
  local wins2 = BF.wins()
  for r = -2, 2 do for c = 0, 8 do BF.setCell(r, c, "J") end end
  BF.hardDrop()
  for i = 1, 6 do BF.update(0.05) end
  mi = BF.netInfo()
  local oSig = findSignal(0, "O|")
  check("混战自己出局：发 O|me|4，留在本局观战（不是立刻回大厅 / 胜场不加）",
    oSig ~= nil and oSig.strings[1] == "O|" .. mi.token .. "|4"
    and mi.selfOut == true and mi.inMatch == true and mi.lobby == false and mi.place == 4
    and mi.lastResult == nil and BF.wins() == wins2 and BF.state().over == false,
    oSig and oSig.strings[1] or "no O")
  BF.netSync()
  local ovOut = BF.overlayInfo()
  check("混战自己出局：本地结算遮罩不出现，仍可继续看对手打",
    ovOut.btnVisible == false and ovOut.titleVisible == false)
  fire("BF_Hit", { 0, "O|" .. pA .. "|3" })
  check("混战自己已出局：第1名对手出局后整场继续（自己第4名不变）",
    BF.netInfo().inMatch == true and BF.netInfo().place == 4 and peerOf(pA).place == 3)
  fire("BF_Hit", { 0, "O|" .. pB .. "|2" })
  mi = BF.netInfo()
  check("混战自己已出局：只剩 C 存活时整场结束→自动回大厅，自己第4名、C 第1名、胜场不加",
    mi.lobby == true and mi.inMatch == false and mi.lastResult == "lose" and mi.lastPlace == 4
    and BF.wins() == wins2 and peerOf(pC).place == 1 and peerOf(pC).alive == true)
  local lg2 = BF.meleeLayout()
  local centers = {}
  for i = 1, #lg2.panels do centers[lg2.panels[i].center or ""] = true end
  check("混战败方大厅：自己大标题「第4名」，对手面板显示第3名/第2名/胜利",
    BF.overlayInfo().title == "第4名" and centers["第3名"] and centers["第2名"] and centers["胜利"])
  BF.netLeaveLobby()
  -- 10.10 切回联机 1v1：混战网格隐藏、主舞台复位、单人对手面板恢复（不能把混战状态带过去）
  BF.netSetPlayers(2)
  BF.selectMode(9)
  BF.startGame()
  local resetL = BF.meleeLayout()
  local resetD = BF.duelLayout()
  BF.netSync()
  check("混战后切回联机 1v1：混战网格隐藏，切换为原版六列完整单挑布局，大厅恢复",
    BF.netInfo().mode == "duel" and BF.netInfo().lobby == true
    and resetL.active == false and resetL.n == 0
    and resetD.active == true and resetD.tier == "full"
    and math.abs((resetD.geom.ownBoardX or -1) - 250) < 0.01
    and resetD.holdCardOn == true and resetD.nextCardOn == true and resetD.botMiniOn == true
    and BF.overlayInfo().title == "联机 1v1" and BF.netInfo().botReadyOn == true
    and BF.netInfo().botReadyText == "未准备",
    string.format("mode=%s melee=%s duel=%s tier=%s ownBoardX=%s cards=%s/%s title=%s",
      tostring(BF.netInfo().mode), tostring(resetL.active), tostring(resetD.active),
      tostring(resetD.tier), tostring(resetD.geom and resetD.geom.ownBoardX),
      tostring(resetD.holdCardOn), tostring(resetD.nextCardOn), tostring(BF.overlayInfo().title)))
  BF.netLeaveLobby()
  BF.netSetPlayers(1)
end

-- ============================================================ 11) 电脑端 1v1 六列单挑布局 & HOLD/NEXT 整组降级
do
  BF.netReset()
  BF.netSetPlayers(1)
  local sf = BF.duelSpec(1920)
  local sc = BF.duelSpec(1800)
  check("单挑布局规格：1920 设计宽可放六列完整档（need=1896，左右各 12）",
    sf.tier == "full" and math.abs(sf.need - 1896) < 0.01 and math.abs(sf.origin - 12) < 0.01,
    string.format("tier=%s need=%s origin=%s", tostring(sf.tier), tostring(sf.need), tostring(sf.origin)))
  check("单挑布局规格：宽度不足（1800）时降为紧凑档（对手 HOLD/NEXT 同时隐藏）",
    sc.tier == "compact" and sc.width == 0, string.format("tier=%s width=%s", tostring(sc.tier), tostring(sc.width)))

  -- 先由人机对战（困难）进入：应切到原版六列完整单挑布局
  BF.selectMode(7)
  BF.startGame()
  local D = BF.duelLayout()
  local g = D.geom or {}
  check("人机对战 1v1：切到原版六列布局（自己的 HOLD|棋盘|NEXT + 对手 HOLD|棋盘|NEXT）",
    D.active == true and D.tier == "full" and D.fullUI == true and D.panelShown == true
    and D.holdCardOn == true and D.nextCardOn == true and D.metaBgOn == true
    and D.holdLabelOn == true and D.nextLabelOn == true and D.botMiniOn == true
    and D.botMiniVisible == 50,
    string.format("active=%s tier=%s fullUI=%s cards=%s/%s meta=%s mini=%s/%d",
      tostring(D.active), tostring(D.tier), tostring(D.fullUI), tostring(D.holdCardOn),
      tostring(D.nextCardOn), tostring(D.metaBgOn), tostring(D.botMiniOn), tonumber(D.botMiniVisible) or -1))
  check("单挑六列几何：HOLD 12 / 本方棋盘 250 / 本方 NEXT 742 / 对手 HOLD 966 / 对手棋盘 1204 / 对手 NEXT 1696",
    math.abs((g.ownHoldX or -1) - 12) < 0.01 and math.abs((g.ownBoardX or -1) - 250) < 0.01
    and math.abs((g.ownNextX or -1) - 742) < 0.01 and math.abs((g.botHoldX or -1) - 966) < 0.01
    and math.abs((g.botBoardX or -1) - 1204) < 0.01 and math.abs((g.botNextX or -1) - 1696) < 0.01
    and math.abs((g.right or -1) - 1908) < 0.01 and math.abs(D.leftDx + 14) < 0.01
    and math.abs(D.stageShift + 470) < 0.01,
    string.format("hold=%s own=%s next=%s botHold=%s bot=%s botNext=%s right=%s shift=%s left=%s",
      tostring(g.ownHoldX), tostring(g.ownBoardX), tostring(g.ownNextX), tostring(g.botHoldX),
      tostring(g.botBoardX), tostring(g.botNextX), tostring(g.right), tostring(D.stageShift), tostring(D.leftDx)))
  check("单挑六列：对手 HOLD/NEXT 与棋盘同尺寸（cell48、480 宽、卡宽 212/高 138、642）、两棋盘不重叠",
    D.botCell == 48 and g.cell == 48 and g.boardW == 480 and g.boardH == 984
    and g.botHoldW == 212 and g.botHoldH == 138 and g.botNextW == 212 and g.botNextH == 642
    and g.ownHoldX + 212 <= g.ownBoardX and g.ownBoardX + 480 <= g.ownNextX
    and g.ownNextX + 212 <= g.botHoldX and g.botHoldX + 212 <= g.botBoardX
    and g.botBoardX + 480 <= g.botNextX and g.botNextX + 212 <= 1920
    and g.boardY == 66.5 and g.botLabelY >= g.botNextH,
    string.format("cell=%s w=%s h=%s hold=%sx%s next=%sx%s", tostring(D.botCell), tostring(g.boardW),
      tostring(g.boardH), tostring(g.botHoldW), tostring(g.botHoldH), tostring(g.botNextW), tostring(g.botNextH)))
  check("单挑完整档：双方攻击条右移 5px，左右各留 5px（不压 HOLD、不碰棋盘）",
    D.ownAtkW == 16 and D.botAtkW == 16
    and math.abs(D.ownAtkX - 229) < 0.01 and math.abs(D.botAtkX - 1183) < 0.01
    and math.abs((D.ownAtkX - (g.ownHoldX + 212)) - 5) < 0.01
    and math.abs((g.ownBoardX - (D.ownAtkX + D.ownAtkW)) - 5) < 0.01
    and math.abs((D.botAtkX - (g.botHoldX + 212)) - 5) < 0.01
    and math.abs((g.botBoardX - (D.botAtkX + D.botAtkW)) - 5) < 0.01,
    string.format("ownAtk=%s+%s holdRight=%s boardX=%s | botAtk=%s+%s botHoldRight=%s botBoardX=%s",
      tostring(D.ownAtkX), tostring(D.ownAtkW), tostring(g.ownHoldX + 212), tostring(g.ownBoardX),
      tostring(D.botAtkX), tostring(D.botAtkW), tostring(g.botHoldX + 212), tostring(g.botBoardX)))
  check("人机对战：双方攻击条底板在准备/对局时都可见（不是只有对手条）",
    D.ownAtkOn == true and D.botAtkOn == true,
    string.format("ownOn=%s botOn=%s", tostring(D.ownAtkOn), tostring(D.botAtkOn)))
  check("完整档对手场地按 20.5 行画：第0行从 boardY+cell/2 开始，底边与棋盘齐平",
    D.botRows == 20.5 and math.abs(D.botRow0Y - (g.boardY + g.cell * 0.5)) < 0.01
    and math.abs((g.boardY + g.boardH) - (D.botRow0Y + 20 * g.cell)) < 0.01,
    string.format("rows=%s row0Y=%s boardY=%s cell=%s boardH=%s",
      tostring(D.botRows), tostring(D.botRow0Y), tostring(g.boardY), tostring(g.cell), tostring(g.boardH)))
  do
    local HL = BF.holdNextLabels()
    check("1v1完整档：对手 HOLD/NEXT 字样与左侧同高同顶线（实渲染高度与中心线一致）",
      HL.ownHold and HL.oppHold and HL.ownNext and HL.oppNext
      and HL.ownHold.visible and HL.oppHold.visible and HL.ownNext.visible and HL.oppNext.visible
      and math.abs(HL.ownHold.y - HL.oppHold.y) < 0.6
      and math.abs(HL.ownNext.y - HL.oppNext.y) < 0.6
      and math.abs((HL.ownHold.h or 0) - (HL.oppHold.h or 0)) < 0.6
      and math.abs((HL.ownNext.h or 0) - (HL.oppNext.h or 0)) < 0.6
      and math.abs(HL.ownHold.x - (g.ownHoldX + 10)) < 0.6
      and math.abs(HL.oppHold.x - (g.botHoldX + 10)) < 0.6
      and math.abs(HL.ownNext.x - (g.ownNextX + 10)) < 0.6
      and math.abs(HL.oppNext.x - (g.botNextX + 10)) < 0.6,
      string.format("ownHold=%.1f,%.1f h%.1f oppHold=%.1f,%.1f h%.1f | ownNext y%.1f h%.1f oppNext y%.1f h%.1f",
        HL.ownHold and HL.ownHold.x or -1, HL.ownHold and HL.ownHold.y or -1, HL.ownHold and HL.ownHold.h or 0,
        HL.oppHold and HL.oppHold.x or -1, HL.oppHold and HL.oppHold.y or -1, HL.oppHold and HL.oppHold.h or 0,
        HL.ownNext and HL.ownNext.y or -1, HL.ownNext and HL.ownNext.h or 0,
        HL.oppNext and HL.oppNext.y or -1, HL.oppNext and HL.oppNext.h or 0))
  end
  do
    -- 玩家名+胜场统一在各自场地下方：1v1 完整档的对手标签也必须贴近对手棋盘底边（不再放在 NEXT 的信息卡里）。
    local wl = BF.winsLabels()
    check("1v1完整档：玩家名+胜场在双方场地下方（同一底线、各自棋盘宽度居中）",
      wl.my ~= nil and wl.opp ~= nil
      and math.abs(wl.my.y - (g.boardY + g.boardH + 1)) < 0.6
      and math.abs(wl.opp.y - (g.boardY + g.boardH + 1)) < 0.6
      and math.abs(wl.opp.x - g.botBoardX) < 0.6 and math.abs(wl.opp.w - g.boardW) < 0.6
      and math.abs(wl.my.x - g.ownBoardX) < 0.6 and math.abs(wl.my.w - g.boardW) < 0.6,
      string.format("my=%.1f,%.1f %.1fx%.1f opp=%.1f,%.1f %.1fx%.1f boardBottom=%.1f",
        wl.my and wl.my.x or -1, wl.my and wl.my.y or -1, wl.my and wl.my.w or 0, wl.my and wl.my.h or 0,
        wl.opp and wl.opp.x or -1, wl.opp and wl.opp.y or -1, wl.opp and wl.opp.w or 0, wl.opp and wl.opp.h or 0,
        g.boardY + g.boardH))
  end
  do
    -- 重开提示三件套：两段文字 + 键帽都跟随当前棋盘居中横排；1v1 平移后键帽不能再留在旧的居中位置。
    finishCountdown()
    BF.act("restart")
    BF.tickFrame(0.016)
    local WBT = BF.winsLabels()
    check("人机对战：双方场地下方也显示玩家名+胜场（自己=总胜场-BOT胜场；对手=困难BOT胜场）",
      WBT.my and WBT.opp and WBT.my.visible and WBT.opp.visible
      and WBT.my.text == ("你·胜场" .. tostring(math.floor(BF.wins())))
      and WBT.opp.text == "DeepSeek-Quad·胜场0",
      tostring(WBT.my and WBT.my.text) .. " | " .. tostring(WBT.opp and WBT.opp.text)
      .. " visible=" .. tostring(WBT.my and WBT.my.visible) .. "/" .. tostring(WBT.opp and WBT.opp.visible))
    local H = BF.hintInfo()
    local rs = H.rects or {}
    local expX = g.ownBoardX + (480 - 342) / 2
    local expY = g.boardY + g.boardH * 0.06
    check("完整档重开提示三件套一起居中在棋盘顶部：键帽紧跟文字、8px间隔（不再漂到NEXT上）",
      H.on == true and #rs == 3 and rs[1] and rs[2] and rs[3]
      and rs[1].visible and rs[2].visible and rs[3].visible
      and math.abs(rs[1].x - expX) < 0.6 and math.abs(rs[2].x - (expX + 96)) < 0.6
      and math.abs(rs[3].x - (expX + 162)) < 0.6
      and math.abs(rs[1].y - expY) < 0.6 and math.abs(rs[2].y - expY) < 0.6 and math.abs(rs[3].y - expY) < 0.6
      and math.abs((rs[2].x - (rs[1].x + rs[1].w)) - 8) < 0.6
      and math.abs((rs[3].x - (rs[2].x + rs[2].w)) - 8) < 0.6
      and rs[3].x + rs[3].w <= g.ownBoardX + 480 + 0.6,
      string.format("on=%s x=%.1f/%.1f/%.1f exp=%.1f y=%.1f expY=%.1f", tostring(H.on),
        rs[1] and rs[1].x or -1, rs[2] and rs[2].x or -1, rs[3] and rs[3].x or -1, expX,
        rs[1] and rs[1].y or -1, expY))
    local LY = BF.layerInfo()
    local allBelow = LY.cellBase ~= nil and #LY.hints > 0 and #LY.hud > 0
    for i = 1, #LY.hints do
      if LY.hints[i] == nil or LY.hints[i] >= LY.cellBase then allBelow = false end
    end
    for i = 1, #LY.hud do
      if LY.hud[i] == nil or LY.hud[i] >= LY.cellBase then allBelow = false end
    end
    for i = 2, #LY.hud do
      if LY.hud[i] == nil or LY.hud[i] <= LY.hud[i - 1] then allBelow = false end
    end
    check("对局进行中：顶栏按键提示与菜单/设置/暂停三按钮都在主棋盘方块图层之后（可被超屏方块盖住）",
      allBelow, string.format("cellBase=%s hints=[%s] hud=[%s]", tostring(LY.cellBase),
        table.concat(LY.hints, ","), table.concat(LY.hud, ",")))
    local hintTop = #LY.restart == 3
    for i = 1, #LY.restart do
      if LY.restart[i] == nil or LY.restart[i] <= LY.cellBase then hintTop = false end
    end
    for i = 2, #LY.restart do
      if LY.restart[i] == nil or LY.restart[i] <= LY.restart[i - 1] then hintTop = false end
    end
    check("重开提示显示时被提到最前（两段文字+键帽在方块/按钮之上）",
      hintTop, string.format("cellBase=%s restart=[%s]", tostring(LY.cellBase), table.concat(LY.restart, ",")))
  end
  do
    -- 对手矩阵 BUF-2/BUF-1 两行（盘面顶上方）有固定块时也要画出来（与玩家超屏视野同口径）。
    local b = {}
    for r = 1, 40 do b[r] = ".........." end
    b[19] = "##........"     -- 矩阵 BUF-2
    b[20] = "##........"     -- 矩阵 BUF-1（跨场地顶边的半格缓冲）
    BF.botLoad({ board = b, cur = nil, queue = { "T", "I", "L" }, hold = nil,
      canHold = true, pending = 0, atk = {} })
    BF.syncBotPanel()
    local nOver = BF.botOverflowInfo().n
    check("完整档对手：超过20行的顶部两行固定块也画出来（2列×2行=4格）", nOver == 4, nOver)
    BF.botLoad(nil)
  end
  do
    -- 对局结束后：三个顶栏按钮恢复到方块图层之上（仍保留原热区/文本顺序）；下一局开始会再次压到方块之后。
    BF.forceOver("lose")
    BF.tickFrame(0.016)
    local WBL = BF.winsLabels()
    check("人机对战输给 BOT：对手下方胜场+1，自己下方胜场不变（总完成局数- BOT胜场）",
      WBL.my and WBL.opp and WBL.opp.visible
      and WBL.my.text == ("你·胜场" .. tostring(math.floor(BF.wins()) - 1))
      and WBL.opp.text == "DeepSeek-Quad·胜场1",
      tostring(WBL.my and WBL.my.text) .. " | " .. tostring(WBL.opp and WBL.opp.text))
    local LO = BF.layerInfo()
    local restored = LO.cellBase ~= nil and #LO.hud == 9
    for i = 1, #LO.hud do
      if LO.hud[i] == nil or LO.hud[i] <= LO.cellBase then restored = false end
    end
    for i = 2, #LO.hud do
      if LO.hud[i] == nil or LO.hud[i] <= LO.hud[i - 1] then restored = false end
    end
    check("对局结束后：菜单/设置/暂停三按钮恢复置顶（高于方块），热区/文字顺序保留",
      restored, string.format("cellBase=%s hud=[%s]", tostring(LO.cellBase), table.concat(LO.hud, ",")))
  end
  check("单挑完整档：自己的 HUD/HOLD 跟着移到 x=12（左栏不被挤到屏幕外）",
    math.abs(D.holdX - 12) < 0.01 and math.abs(D.boardX - 250) < 0.01 and math.abs(D.nextX - 742) < 0.01,
    string.format("holdX=%s boardX=%s nextX=%s", tostring(D.holdX), tostring(D.boardX), tostring(D.nextX)))

  -- 强制走「显示不下」的降级分支：HOLD 与 NEXT 必须同时消失，只留棋盘/攻击条
  BF.applyDuelLayout(true)
  local C = BF.duelLayout()
  check("单挑紧凑档：空间不足时对手 HOLD/NEXT/两个标签整组隐藏，只剩棋盘+攻击条",
    C.active == true and C.tier == "compact" and C.fullUI == false and C.botMiniOn == false
    and C.holdCardOn == false and C.nextCardOn == false and C.metaBgOn == false
    and C.holdLabelOn == false and C.nextLabelOn == false and (C.botMiniVisible or -1) == 0
    and C.botCell == 40 and C.botBoardX == 1480 and C.botAtkW == 14
    and math.abs(C.ownAtkX - 694) < 0.01 and C.botRows == 20.5
    and math.abs(C.botRow0Y - (C.botY + 20)) < 0.01,
    string.format("tier=%s cards=%s/%s meta=%s labels=%s/%s mini=%s/%s cell=%s bx=%s",
      tostring(C.tier), tostring(C.holdCardOn), tostring(C.nextCardOn), tostring(C.metaBgOn),
      tostring(C.holdLabelOn), tostring(C.nextLabelOn), tostring(C.botMiniOn),
      tostring(C.botMiniVisible), tostring(C.botCell), tostring(C.botBoardX)))
  check("单挑紧凑档：自己的主舞台回到单人居中（不保留六列平移），对手棋盘 400×820（20.5行）",
    math.abs(C.boardX - 720) < 0.01 and math.abs(C.nextX - 1212) < 0.01
    and math.abs(C.stageShift) < 0.01 and (C.geom and C.geom.boardW == 400 and C.geom.boardH == 820),
    string.format("boardX=%s nextX=%s shift=%s", tostring(C.boardX), tostring(C.nextX), tostring(C.stageShift)))
  do
    local b = {}
    for r = 1, 40 do b[r] = ".........." end
    b[19] = "##........"
    b[20] = "##........"
    BF.botLoad({ board = b, cur = nil, queue = { "T", "I", "L" }, hold = nil,
      canHold = true, pending = 0, atk = {} })
    BF.syncBotPanel()
    local nOver = BF.botOverflowInfo().n
    check("紧凑档对手也统一20.5行并画出顶部两行固定块", C.botRows == 20.5 and nOver == 4, nOver)
    BF.botLoad(nil)
  end
  -- 宽度足够时恢复完整档（验证隐藏的 H/N 能重新出现）
  BF.applyDuelLayout(false)
  local D2 = BF.duelLayout()
  check("单挑完整档可恢复：HOLD/NEXT 同时回来，六列坐标回到 12/250/742/966/1204/1696",
    D2.active == true and D2.tier == "full" and D2.holdCardOn == true and D2.nextCardOn == true
    and D2.holdLabelOn == true and D2.nextLabelOn == true and (D2.botMiniVisible or 0) == 50
    and math.abs(D2.boardX - 250) < 0.01 and D2.geom and math.abs(D2.geom.botBoardX - 1204) < 0.01
    and math.abs(D2.ownAtkX - 229) < 0.01 and math.abs(D2.botAtkX - 1183) < 0.01
    and D2.botRows == 20.5 and math.abs(D2.botRow0Y - 90.5) < 0.01)
  -- 离开 1v1 回单人：坐标完全复位
  BF.selectMode(1)
  BF.startGame()
  local S = BF.duelLayout()
  check("离开 1v1 回单人：六列平移清除、HOLD/NEXT 卡片隐藏、主舞台回 x=496/720/1212",
    S.active == false and S.panelShown == false and S.fullUI == false and S.holdCardOn == false
    and S.nextCardOn == false and math.abs(S.stageShift) < 0.01 and math.abs(S.leftDx) < 0.01
    and math.abs(S.boardX - 720) < 0.01 and math.abs(S.nextX - 1212) < 0.01
    and math.abs(S.holdX - 496) < 0.01 and math.abs(S.ownAtkX - 694) < 0.01,
    string.format("active=%s boardX=%s nextX=%s holdX=%s shift=%s left=%s", tostring(S.active),
      tostring(S.boardX), tostring(S.nextX), tostring(S.holdX), tostring(S.stageShift), tostring(S.leftDx)))
  -- 联机 1v1 准备前（大厅倒计时未开始、netMelee=false）：自己的攻击条底板也要在。
  BF.netReset()
  BF.netSetPlayers(2)
  BF.selectMode(9)
  BF.startGame()
  BF.netSync()
  local L = BF.duelLayout()
  check("联机 1v1 大厅未准备：自己的攻击条底板可见（空条），位置与对局内一致",
    BF.netInfo().lobby == true and BF.netInfo().inMatch == false
    and L.active == true and L.tier == "full" and L.ownAtkOn == true
    and math.abs(L.ownAtkX - 229) < 0.01 and math.abs(L.botAtkX - 1183) < 0.01,
    string.format("lobby=%s inMatch=%s tier=%s ownAtkOn=%s ownAtkX=%s botAtkX=%s",
      tostring(BF.netInfo().lobby), tostring(BF.netInfo().inMatch), tostring(L.tier),
      tostring(L.ownAtkOn), tostring(L.ownAtkX), tostring(L.botAtkX)))
  BF.netLeaveLobby()
  BF.netReset()
  BF.netSetPlayers(1)
end

-- 地狱 BOT 的场地下方用具体名称 Hydrogen-TSpin；回到 BOT 时暂停按钮重新可见。
do
  BF.netReset()
  BF.netSetPlayers(1)
  BF.selectMode(8)
  BF.startGame()
  BF.tickFrame(0.016)
  local wh = BF.winsLabels()
  local th = BF.topButtons()
  check("地狱 BOT：对手场地下方为 Hydrogen-TSpin·胜场N；非多人模式暂停按钮可见",
    wh.opp and wh.opp.visible and wh.opp.text ~= nil
    and wh.opp.text:match("^Hydrogen%-TSpin·胜场%d+$") ~= nil
    and th.pause.visible == true and th.pause.hot == true,
    tostring(wh.opp and wh.opp.text) .. " / pause=" .. tostring(th.pause.visible))
end

print(string.format("\n%d 项失败 / %d 项断言", fails, checks))
if fails > 0 then os.exit(1) end
