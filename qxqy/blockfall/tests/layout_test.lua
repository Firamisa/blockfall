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
    fontSize = nil, text = nil, keyFns = {}, cursorFns = {},
    children = {}, parent = nil,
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
  function c:SetLocalRotation(x, y, z) self.rotZ = z or 0 end
  function c:GetLocalRotation() return 0, 0, self.rotZ or 0 end
  function c:AddKeyEventListener(ev, fn) self.keyFns[ev] = fn end
  function c:RemoveKeyEventListener() end
  function c:RemoveAllKeyEventListeners() self.keyFns = {} end
  function c:GetChild() return nil end
  function c:GetChildren() return self.children or {} end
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
  "KeyboardEquipmentKeyDown", "KeyboardEquipmentKeyUp",
  "KeyboardCharacterSkill1KeyDown", "KeyboardCharacterSkill2KeyDown",
  "KeyboardCharacterSkill3KeyDown",
}
for i, n in ipairs(names) do KeyEventType[n] = i end

-- 键位枚举：把脚本会用到的 keyboardKeyCode 全部给一个值，保证 V.codeForAct 都能取到
local KB = {}
do
  -- 按文档 mhtakr07vej4 的完整键位枚举：CraftspersonKey1..43 + 具名键。
  -- 只有这里给全了，「候选键是否真实存在」这条断言才有意义（F1~F4 之类会被抓出来）。
  local names = {
    "MoveForwardKey", "MoveBackwardKey", "MoveLeftKey", "MoveRightKey",
    "SwitchToWalkOrRunKey", "SprintKey", "JumpKey", "DropKey",
    "OpenShortcutWheelKey", "InteractKey", "NormalAttackKey",
    "CharacterSkill1Key", "CharacterSkill2Key", "CharacterSkill3Key", "CharacterSkill4Key",
    "None",
  }
  for i = 1, 43 do names[#names + 1] = "CraftspersonKey" .. i end
  -- 千星 7.3（2026-12-16）新增的快捷键：C-装备。暂存键改用它。
  names[#names + 1] = "EquipmentKey"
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
}

-- 真机画布实测 1920×1080（SCALE=1.0）：按真实尺寸跑，字号/宽度才和真机一致
_G.CANVAS_W, _G.CANVAS_H = 1920, 1080
_G.game = {
  InstantiateClientUIControl = function(prefab, parent)
    local c = newControl(prefab)
    if parent ~= nil then
      parent.children = parent.children or {}
      parent.children[#parent.children + 1] = c
      c.parent = parent
    end
    return c
  end,
  DestroyClientUIControl = function(c)
    c._destroyed = true
    c.active = false
    c.visible = false
    local p = c.parent
    if p ~= nil and p.children ~= nil then
      for i = #p.children, 1, -1 do
        if p.children[i] == c then table.remove(p.children, i) end
      end
    end
  end,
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

local fails = 0
local function check(name, cond, extra)
  if cond then
    print("ok   " .. name)
  else
    fails = fails + 1
    print("FAIL " .. name .. (extra ~= nil and ("  [" .. tostring(extra) .. "]") or ""))
  end
end

local function isStep(v)
  for i = 1, #FONT_STEPS do if FONT_STEPS[i] == v then return true end end
  return false
end

-- ---------- 1. 字号离散 + 文本框高度 ----------
local badFont, badH, txtN = {}, {}, 0
for _, c in ipairs(controls) do
  if c.prefabIndex == PREFAB_TXT and c.name ~= "__probe" then
    txtN = txtN + 1
    if not isStep(c.fontSize) then
      badFont[#badFont + 1] = tostring(c.fontSize) .. "「" .. tostring(c.text) .. "」"
    end
    local need = (c.fontSize or 10) * 1.45 + 4
    if (c.h or 0) < need - 0.01 then
      badH[#badH + 1] = string.format("%s h=%.0f need=%.0f", tostring(c.text), c.h or 0, need)
    end
  end
end
check("文本框数量 > 0", txtN > 0, txtN)
check("字号全部是允许的离散值", #badFont == 0, table.concat(badFont, ", "))
check("文本框高度都够（≥ fontSize*1.45+4）", #badH == 0, table.concat(badH, " | "))

-- 字号下限：≤14 真机不渲染（10/12/14 实测全空），必须有 16 号下限兜着
local tooSmall = {}
for _, c in ipairs(controls) do
  if c.prefabIndex == PREFAB_TXT and c.name ~= "__probe" and (c.fontSize or 0) < MIN_FONT then
    tooSmall[#tooSmall + 1] = tostring(c.fontSize) .. "「" .. tostring(c.text) .. "」"
  end
end
check("字号 ≥ 16（真机渲染下限）", #tooSmall == 0, table.concat(tooSmall, ", "))

local canvasW, canvasH = _G.CANVAS_W, _G.CANVAS_H
local SCALE = math.min(canvasW / 1920, canvasH / 1080)

-- 宽度下限：真机上文本框左右各有约 5px 内边距，可用宽度 ≈ 框宽 − 10。
-- 实测：框宽 64 的「COMBO」(≈62px) 只显示成「COM」；框宽 72 的「180°旋」(≈65px) 只显示成「180°」。
-- 所以这里按字符估算所需宽度：中文 = fontSize，数字/字母 = 0.78*fontSize，再多留 12px 余量。
local function estTextW(s, fs)
  local w, i = 0, 1
  while i <= #s do
    local b = s:byte(i)
    local step, adv
    if b >= 0xF0 then step, adv = 4, fs
    elseif b >= 0xE0 then step, adv = 3, fs          -- 中文 / 全角
    elseif b >= 0xC0 then step, adv = 2, fs * 0.78   -- ° · × 等
    else step, adv = 1, fs * 0.78 end                 -- 数字/字母实测 ≈0.775em
    w = w + adv
    i = i + step
  end
  return w + 12
end

local tooNarrow = {}
for _, c in ipairs(controls) do
  if c.prefabIndex == PREFAB_TXT and c.name ~= "__probe"
     and type(c.text) == "string" and #c.text > 0 and (c.fontSize or 0) > 0 then
    -- 统一用设备像素比较（fontSize 是设备像素，控件宽也是设备像素）
    local need = estTextW(c.text, c.fontSize)
    local have = c.w or 0
    if have + 0.5 < need then
      tooNarrow[#tooNarrow + 1] = string.format("「%s」w=%.0f need=%.0f", c.text, have, need)
    end
  end
end
check("有文字的文字框宽度足够（文字宽 + 余量）", #tooNarrow == 0,
  table.concat(tooNarrow, " | "))

-- ---------- 2. 顶栏按键提示不重叠 ----------
-- 顶栏提示：y 中心在设计坐标 10..48 之间（1 设计 px = SCALE 设备 px，居中为原点）
local function topBarLo() return 10 * SCALE end    -- 屏幕坐标（左上原点）
local function topBarHi() return 48 * SCALE end

local hints = {}
for _, c in ipairs(controls) do
  if c.prefabIndex == PREFAB_KEYHINT and c.active and c.visible and c.w > 0 then
    -- 居中锚点 → 屏幕坐标（左上原点）：screen_y = H/2 - py
    local top = canvasH / 2 - c.py - c.h / 2
    local bottom = canvasH / 2 - c.py + c.h / 2
    if top >= topBarLo() - 1 and bottom <= topBarHi() + 1 then
      hints[#hints + 1] = {
        left = c.px - c.w / 2, right = c.px + c.w / 2,
        top = top, bottom = bottom, w = c.w, text = tostring(c.text),
      }
    end
  end
end
check("顶栏找到 8 组按键提示", #hints == 8, #hints)

local overlap = nil
for i = 1, #hints do
  for j = i + 1, #hints do
    local a, b = hints[i], hints[j]
    local xo = math.min(a.right, b.right) - math.max(a.left, b.left)
    local yo = math.min(a.bottom, b.bottom) - math.max(a.top, b.top)
    if xo > 0.5 and yo > 0.5 then
      overlap = string.format("#%d 与 #%d 重叠 %.1fpx", i, j, xo)
    end
  end
end
check("顶栏按键提示互不重叠", overlap == nil, overlap)

local outOfCanvas = nil
for i = 1, #hints do
  -- left / right 是「相对画布中心」的坐标，画布范围是 -canvasW/2 .. +canvasW/2
  if hints[i].left < -canvasW / 2 - 0.5 or hints[i].right > canvasW / 2 + 0.5 then
    outOfCanvas = string.format("#%d [%.0f, %.0f]", i, hints[i].left, hints[i].right)
  end
end
check("顶栏按键提示不越出画布", outOfCanvas == nil, outOfCanvas)

-- ---------- 3. 所有可见的「文字 / 按键提示」都在画布内 ----------
-- 装饰用的径向光斑本来就会溢出画布（原版是 body 上的 CSS 渐变），不参与检查。
-- 控件的 px / py 都是相对画布中心，所以先换回左上原点的屏幕坐标。
local outside = {}
for _, c in ipairs(controls) do
  local meaningful = (c.prefabIndex == PREFAB_TXT or c.prefabIndex == PREFAB_KEYHINT)
  if meaningful and c.active and c.visible and c.w > 0 and c.h > 0 then
    local l = canvasW / 2 + c.px - c.w / 2
    local r = canvasW / 2 + c.px + c.w / 2
    local t = canvasH / 2 - c.py - c.h / 2
    local b = canvasH / 2 - c.py + c.h / 2
    if l < -2 or r > canvasW + 2 or t < -2 or b > canvasH + 2 then
      outside[#outside + 1] = string.format("#%d(%s) [%.0f,%.0f..%.0f,%.0f]",
        c.id, tostring(c.text or c.prefabIndex), l, t, r, b)
    end
  end
end
check("可见的文字 / 按键提示都在画布内", #outside == 0, table.concat(outside, " | "))

-- ---------- 4. 关键控件确实建出来了 ----------
local function countText(s)
  local n = 0
  for _, c in ipairs(controls) do
    if c.prefabIndex == PREFAB_TXT and c.text == s then n = n + 1 end
  end
  return n
end
local LABELS = { "左移", "右移", "逆旋", "顺旋", "180°旋", "软降", "硬降", "暂存" }
local missingLabel = {}
for _, s in ipairs(LABELS) do
  -- 键位页的动作名也叫「左移/软降…」，所以只要求「至少有一处」，不要求唯一
  if countText(s) < 1 then missingLabel[#missingLabel + 1] = s end
end
check("全部 8 个动作标签都在（左移/右移/逆旋/顺旋/180°旋/软降/硬降/暂存）",
  #missingLabel == 0, table.concat(missingLabel, ","))
check("ALL / CLEAR 两行都建了", countText("ALL") == 1 and countText("CLEAR") == 1)
-- Combo 现在是单个控件写「N COMBO」（原版的双字号在千星里拼不齐），所以建的时候文本为空，
-- 内容和宽度由下面「连消后出现 N COMBO」那条功能断言覆盖。
check("消行卡 COMBO 行没有拆成两个控件", countText("COMBO") == 0)
check("重开提示用按键提示控件", countText("再按一次") == 1 and countText("重开本局（2 秒内）") == 1)

-- ---------- 5. 切预设后重新排布仍然不重叠 ----------
local function topHintsNow()
  local out = {}
  for _, c in ipairs(controls) do
    if c.prefabIndex == PREFAB_KEYHINT and c.w > 0 then
      local top = canvasH / 2 - c.py - c.h / 2
      local bottom = canvasH / 2 - c.py + c.h / 2
      if top >= topBarLo() - 1 and bottom <= topBarHi() + 1 and c.visible then
        out[#out + 1] = { left = c.px - c.w / 2, right = c.px + c.w / 2, w = c.w }
      end
    end
  end
  return out
end
local presetOk, presetErr = true, nil
for p = 2, 3 do
  local okp, errp = pcall(BF.preset, p)
  if not okp then presetOk, presetErr = false, tostring(errp); break end
  local hs = topHintsNow()
  for i = 1, #hs do
    for j = i + 1, #hs do
      local xo = math.min(hs[i].right, hs[j].right) - math.max(hs[i].left, hs[j].left)
      if xo > 0.5 then
        presetOk = false
        presetErr = string.format("预设%d: #%d/#%d 重叠 %.1fpx", p, i, j, xo)
      end
    end
  end
end
check("切换预设后顶栏提示仍不重叠", presetOk, presetErr)

-- ---------- 6. 暂停 / 结算遮罩（原版 overlay） ----------
local function findText(s)
  for _, c in ipairs(controls) do
    if c.prefabIndex == PREFAB_TXT and c.text == s then return c end
  end
  return nil
end
local function findTextContains(s)
  for _, c in ipairs(controls) do
    if c.prefabIndex == PREFAB_TXT and type(c.text) == "string" and c.text:find(s, 1, true) then
      return c
    end
  end
  return nil
end

BF.preset(1)
BF.startGame()
check("暂存候选：只换候选列表；V 不再绑定任何动作，重开仍走预设的 R（CharacterSkill3Key）",
  BF.keyBound("KeyboardEquipmentKeyDown") == false
  and BF.keyBound("KeyboardCraftspersonKey22Down") == false
  and BF.keyBound("KeyboardCharacterSkill3KeyDown") == true,
  string.format("EquipDown=%s VDown=%s RestartR=%s", tostring(BF.keyBound("KeyboardEquipmentKeyDown")),
    tostring(BF.keyBound("KeyboardCraftspersonKey22Down")),
    tostring(BF.keyBound("KeyboardCharacterSkill3KeyDown"))))
for i = 1, 30 do OnUpdate(1 / 60) end          -- 倒计时进行中（0.5s → 显示 3）
local tCd = findText("3")
check("倒计时：大数字「3」可见", tCd ~= nil and tCd.visible == true)
check("倒计时：大数字高度够（≥ fontSize*1.45+4）",
  tCd ~= nil and (tCd.h or 0) >= (tCd.fontSize or 10) * 1.45 + 4 - 0.01,
  tCd and string.format("fs=%s h=%.0f", tostring(tCd.fontSize), tCd.h))
check("倒计时：数字字号比普通标题大", tCd ~= nil and tCd.fontSize >= 36, tCd and tCd.fontSize)
for i = 1, 200 do OnUpdate(1 / 60) end        -- 走完 3 秒倒计时
check("倒计时结束后有当前块", BF.state().cur ~= nil)

BF.pause()
OnUpdate(1 / 60)
local tPause = findText("已暂停")
check("暂停：标题「已暂停」可见", tPause ~= nil and tPause.visible == true)
local tResume = findText("继续")
check("暂停：按钮「继续」可见", tResume ~= nil and tResume.visible == true)
-- 暂停时方向键不应移动方块
local xBefore = BF.state().cur and BF.state().cur.x
BF.act("left")                                 -- 走真实按键路径（doAction 里有暂停守卫）
OnUpdate(1 / 60)
BF.endAct("left")
check("暂停时方向输入被忽略", BF.state().cur and BF.state().cur.x == xBefore,
  tostring(xBefore) .. "->" .. tostring(BF.state().cur and BF.state().cur.x))

BF.pause()                                     -- 恢复
OnUpdate(1 / 60)
check("恢复后「已暂停」隐藏", tPause ~= nil and tPause.visible == false)

local xResumed = BF.state().cur and BF.state().cur.x
BF.act("left")                                 -- 恢复后方向键应该正常
OnUpdate(1 / 60)
BF.endAct("left")
check("恢复后方向输入生效", BF.state().cur and BF.state().cur.x == xResumed - 1,
  tostring(xResumed) .. "->" .. tostring(BF.state().cur and BF.state().cur.x))

-- 结算：堆满触发 topout
BF.fillAll("J")
BF.spawn(nil, false, 0)
for i = 1, 6 do OnUpdate(1 / 60) end
check("顶出后 over", BF.state().over == true)
local tOver = findText("本局结束")
check("结算：标题「本局结束」可见", tOver ~= nil and tOver.visible == true)
local tAgain = findText("再来一局")
check("结算：按钮「再来一局」可见", tAgain ~= nil and tAgain.visible == true)
local tBody = findTextContains("得分 ")
check("结算：正文含身体数据（得分 / 用时）",
  tBody ~= nil and tBody.visible == true and tBody.text:find("用时", 1, true) ~= nil,
  tBody and tBody.text)
check("结算：正文明确写出「本局成绩不会保存」",
  tBody ~= nil and tBody.text:find("本局成绩不会保存", 1, true) ~= nil,
  tBody and tBody.text)

-- ---------- 6b. 连消 → 消行卡出现完整的「N COMBO」（不能像以前只剩 "1 COM"） ----------
local function clearBottomRow()
  for c = 0, 8 do BF.setCell(19, c, "J") end
  BF.spawn("O", false, 0)
  BF.setCur("O", 0, 8, 38)
  BF.hardDrop()
  for i = 1, 20 do OnUpdate(1 / 30) end
end
BF.reset(true)
clearBottomRow()      -- 第 1 次单消：combo = 1
clearBottomRow()      -- 第 2 次单消：combo = 2
local tCombo = findTextContains("COMBO")
check("连消后消行卡显示完整的「N COMBO」", tCombo ~= nil and tCombo.visible == true,
  tCombo and tCombo.text)
check("「N COMBO」没被截断（有数字 + 完整 COMBO 五个字母）",
  tCombo ~= nil and tCombo.text:match("^%d+ COMBO$") ~= nil, tCombo and tCombo.text)

-- ---------- 6c. All-Mini：设置项存在且默认关；Spin 栏 `(MINI) X-SPIN` 文案 + 实际方块色 ----------
do
  BF.nav("settings")
  local rowMini = BF.settingsRow("allMini")
  check("设置项：All-Mini 全旋判定行存在且默认关（旧配置缺键按关）",
    rowMini ~= nil and BF.settingText(rowMini) == "关" and BF.tune.allMini == false,
    tostring(rowMini) .. "/" .. tostring(rowMini and BF.settingText(rowMini)))
  local exported = BF.exportTune()
  check("导出默认：包含 allMini 字段", type(exported) == "string" and exported:find("allMini = false", 1, true) ~= nil, exported)
  BF.nav("playing")                          -- 回到对局画面：后续 OnUpdate 才会推进消行动画
  BF.tune.mode = "practice"
  BF.tune.allMini = true
  BF.reset(true)
  BF.setCell(12, 0, "J")
  BF.setCell(17, 4, "J"); BF.setCell(17, 5, "J")
  for _, r in ipairs({ 18, 19 }) do
    for c = 0, 9 do if c ~= 4 and c ~= 5 then BF.setCell(r, c, "J") end end
  end
  BF.spawn("O", false, 0)
  BF.setCur("O", 0, 4, 38)
  BF.rotate(1)
  BF.hardDrop()
  OnUpdate(1 / 60)
  local tSpinCtl = findText("MINI O-SPIN")
  local fc = tSpinCtl and tSpinCtl.fontColor
  check("Spin 栏：All-Mini 通用 Mini Spin 显示 MINI O-SPIN", tSpinCtl ~= nil and tSpinCtl.visible == true)
  check("Spin 栏：颜色跟随实际方块 O（ffd93d → rgb 255,217,61），不再固定粉色",
    fc ~= nil and fc.r == 255 and fc.g == 217 and fc.b == 61,
    fc and (tostring(fc.r) .. "," .. tostring(fc.g) .. "," .. tostring(fc.b)))
  -- 普通消行清掉 Spin 文案与行内颜色（先把上一手的消行动画走完，避免 clearing 挡住下一次硬降）
  BF.tune.allMini = false
  for i = 1, 30 do OnUpdate(1 / 30) end
  clearBottomRow()
  OnUpdate(1 / 60)
  check("Spin 栏：普通消行后 MINI O-SPIN 清空、颜色恢复默认（不残留方块色）",
    tSpinCtl ~= nil and tSpinCtl.text == "" and tSpinCtl.fontColor ~= nil
    and tSpinCtl.fontColor.r == 255 and tSpinCtl.fontColor.g == 111 and tSpinCtl.fontColor.b == 181,
    tSpinCtl and (tostring(tSpinCtl.text) .. "/" .. tostring(tSpinCtl.fontColor and tSpinCtl.fontColor.g)))
  BF.tune.mode = "marathon"
end

-- ---------- 7. 运行过一轮后，字号 / 高度仍然全部合规 ----------
local badFont2, badH2 = {}, {}
for _, c in ipairs(controls) do
  if c.prefabIndex == PREFAB_TXT and c.name ~= "__probe" then
    if not isStep(c.fontSize) then
      badFont2[#badFont2 + 1] = tostring(c.fontSize) .. "「" .. tostring(c.text) .. "」"
    end
    local need = (c.fontSize or 10) * 1.45 + 4
    if (c.h or 0) < need - 0.01 then
      badH2[#badH2 + 1] = string.format("%s(%.0f号) h=%.0f need=%.0f",
        tostring(c.text), c.fontSize or 0, c.h or 0, need)
    end
  end
end
check("运行后字号仍全部是离散值", #badFont2 == 0, table.concat(badFont2, ", "))
check("运行后文本框高度仍够", #badH2 == 0, table.concat(badH2, " | "))

-- ---------- 7b. 人机对战调节项：只在选中 BOT 模式时显示 ----------
BF.selectMode(1)                       -- 马拉松
local tVsLead = findText("领先 2 块")
check("非 BOT 模式：对战调节项隐藏", tVsLead ~= nil and tVsLead.visible == false)
check("非 BOT 模式：对手速度也隐藏", findText("对手速度") ~= nil and findText("对手速度").visible == false)
BF.selectMode(7)                       -- 人机对战（困难）
check("BOT 模式：对战调节项显示", tVsLead ~= nil and tVsLead.visible == true)
check("BOT 模式：三个规则预设都在",
  findText("领先 2 块") ~= nil and findText("PPS 控速") ~= nil and findText("玩家先放") ~= nil)
BF.selectMode(1)

-- ---------- 7c. 人机对战：调节项隐藏 / 攻击条底板 / 左栏让位 ----------
BF.selectMode(7)                       -- 人机对战（困难）
local holdLabel = findText("HOLD")
local holdX0 = holdLabel and holdLabel.px
BF.startGame()
OnUpdate(1 / 60)
check("对局中：菜单对战调节项已隐藏", tVsLead ~= nil and tVsLead.visible == false)
local atkBg = BF.atkBar()
check("人机对战：攻击条底板可见", atkBg ~= nil and atkBg.visible == true)
local _, _, botAtkBg = BF.atkBar()
check("人机对战：对手攻击条底板可见", botAtkBg ~= nil and botAtkBg.visible == true)
check("人机对战：左栏为攻击条让位（HOLD 卡左移）",
  holdLabel ~= nil and holdX0 ~= nil and holdLabel.px < holdX0,
  tostring(holdX0) .. "->" .. tostring(holdLabel and holdLabel.px))
BF.selectMode(1)

-- 反噬 / 核弹练习也有攻击条，左栏同样要让位（真机反馈「只有对战避开了」）
for _, mi in ipairs({ 4, 5 }) do          -- 4 = 反噬练习，5 = 核弹练习
  BF.selectMode(1)                        -- 先回马拉松（无攻击条 → 左栏归位）
  BF.startGame()
  OnUpdate(1 / 60)
  local xBefore = holdLabel and holdLabel.px
  BF.selectMode(mi)
  BF.startGame()
  OnUpdate(1 / 60)
  check("反噬/核弹练习：左栏也为攻击条让位（模式 " .. mi .. "）",
    holdLabel ~= nil and xBefore ~= nil and holdLabel.px < xBefore,
    tostring(xBefore) .. "->" .. tostring(holdLabel and holdLabel.px))
  local bg = BF.atkBar()
  check("反噬/核弹练习：攻击条底板可见（模式 " .. mi .. "）", bg ~= nil and bg.visible == true)
end
BF.selectMode(1)

-- ---------- 7d. 触屏按钮：4 套布局与规格一致，且按钮互不重叠 ----------
do
  local L = BF.touchLayouts()
  check("触屏布局：一共 4 套", L ~= nil and #L == 4, L and #L)
  -- 十字键：硬降在上中、左移左、右移右、软降下中；180° 上中、暂存左、顺旋右、逆旋下中
  local c = L[1]
  local function cellIs(block, act, col, row)
    local v = block[act]
    return v ~= nil and v[1] == col and v[2] == row
  end
  check("十字键：硬降(1,0)", cellIs(c.L, "hard", 1, 0))
  check("十字键：左移(0,1)", cellIs(c.L, "left", 0, 1))
  check("十字键：右移(2,1)", cellIs(c.L, "right", 2, 1))
  check("十字键：软降(1,2)", cellIs(c.L, "soft", 1, 2))
  check("十字键：180°(1,0)", cellIs(c.R, "flip", 1, 0))
  check("十字键：暂存(0,1)", cellIs(c.R, "hold", 0, 1))
  check("十字键：顺旋(2,1)", cellIs(c.R, "cw", 2, 1))
  check("十字键：逆旋(1,2)", cellIs(c.R, "ccw", 1, 2))
  -- 网格（左手移动）：左 2×2 = 左移/右移/暂存/软降；右 2×2 = 逆旋/顺旋/硬降/180°
  local g1 = L[2]
  check("网格左手：左移(0,0)", cellIs(g1.L, "left", 0, 0))
  check("网格左手：右移(1,0)", cellIs(g1.L, "right", 1, 0))
  check("网格左手：暂存(0,1)", cellIs(g1.L, "hold", 0, 1))
  check("网格左手：软降(1,1)", cellIs(g1.L, "soft", 1, 1))
  check("网格左手：逆旋(0,0)", cellIs(g1.R, "ccw", 0, 0))
  check("网格左手：顺旋(1,0)", cellIs(g1.R, "cw", 1, 0))
  check("网格左手：硬降(0,1)", cellIs(g1.R, "hard", 0, 1))
  check("网格左手：180°(1,1)", cellIs(g1.R, "flip", 1, 1))
  -- 网格（右手移动）
  local g2 = L[3]
  check("网格右手：左块=逆旋/顺旋/180°/硬降",
    cellIs(g2.L, "ccw", 0, 0) and cellIs(g2.L, "cw", 1, 0) and cellIs(g2.L, "flip", 0, 1) and cellIs(g2.L, "hard", 1, 1))
  check("网格右手：右块=左移/右移/软降/暂存",
    cellIs(g2.R, "left", 0, 0) and cellIs(g2.R, "right", 1, 0) and cellIs(g2.R, "soft", 0, 1) and cellIs(g2.R, "hold", 1, 1))
  -- 作者专用
  local g3 = L[4]
  check("作者专用：右块=软降/暂存/左移/右移",
    cellIs(g3.R, "soft", 0, 0) and cellIs(g3.R, "hold", 1, 0) and cellIs(g3.R, "left", 0, 1) and cellIs(g3.R, "right", 1, 1))
  -- 每套布局都必须把 8 个动作各放一次
  for li = 1, 4 do
    local seen, n = {}, 0
    for _, block in ipairs({ L[li].L, L[li].R }) do
      for act in pairs(block) do
        if not seen[act] then seen[act] = true; n = n + 1 end
      end
    end
    check("布局 " .. li .. "：8 个动作齐全", n == 8, n)
  end
  -- 切布局后按钮都在屏幕内
  for li = 1, 4 do
    BF.touchSet(li)
    local info = BF.touchInfo()
    check("布局 " .. li .. "：可切换", info ~= nil and info.idx == li)
  end
end

-- ---------- 7e. 触屏按键布局页：换预设 / 选格子 / 改单格子 / 不重复 ----------
do
  BF.touchPreset(1)
  BF.touchPage()
  check("触屏布局页：能打开", BF.touchScreen() == "touchpage", BF.touchScreen())
  check("触屏布局页：没有任何键盘按键提示控件", BF.touchPageHasKeyHint() == false)
  BF.touchAssign("L", 2, 2, "ccw")
  check("点动作块：指派生效", BF.touchMapAt("L", 2, 2) == "ccw", BF.touchMapAt("L", 2, 2))
  BF.touchPreset(1)
  check("十字键：左块 (1,0)=硬降", BF.touchMapAt("L", 1, 0) == "hard", BF.touchMapAt("L", 1, 0))
  check("十字键：左块 (0,1)=左移", BF.touchMapAt("L", 0, 1) == "left", BF.touchMapAt("L", 0, 1))
  check("十字键：右块 (1,2)=逆旋", BF.touchMapAt("R", 1, 2) == "ccw", BF.touchMapAt("R", 1, 2))
  -- 改单个格子
  BF.touchCycle("L", 1, 0, 1)
  local after = BF.touchMapAt("L", 1, 0)
  check("改单格：动作变了（循环里会经过「空」）", after ~= "hard", tostring(after))
  local seen, dup = {}, false
  for _, blk in ipairs({ "L", "R" }) do
    for c = 0, 2 do
      for r = 0, 2 do
        local a = BF.touchMapAt(blk, c, r)
        if a ~= nil then
          if seen[a] then dup = true end
          seen[a] = true
        end
      end
    end
  end
  check("改单格：不会和其他格子重复", not dup)
  -- 换预设 → 回到预设内容
  BF.touchPreset(2)
  check("换预设：左块 (0,0)=左移", BF.touchMapAt("L", 0, 0) == "left", BF.touchMapAt("L", 0, 0))
  check("换预设：左块 (1,0)=右移", BF.touchMapAt("L", 1, 0) == "right", BF.touchMapAt("L", 1, 0))
  for i = 1, 4 do
    BF.touchPreset(i)
    check("预设 " .. i .. " 可切换", BF.touchInfo().idx == i, BF.touchInfo().idx)
  end
  BF.touchPreset(1)
  BF.nav("settings")
end

-- ---------- 7f. 键位候选必须覆盖所有预设能用到的键 ----------
do
  local km, presets = BF.keymapData()
  check("键位表：11 个动作", km ~= nil and #km == 11, km and #km)
  check("暂存候选：默认仍是 CraftspersonKey21（L），只把候选里的 V 原位换成 C（EquipmentKey）",
    km[8].act == "hold" and km[8].binds[1] == "CraftspersonKey21"
    and km[8].cands[1] == "CraftspersonKey21" and km[8].cands[2] == "EquipmentKey"
    and #km[8].cands == 5)
  local noV = true
  for _, c in ipairs(km[8].cands or {}) do if c == "CraftspersonKey22" then noV = false end end
  check("暂存候选：V 已从暂存候选移除", noV)
  local p1, p2, p3 = presets[1].map[8], presets[2].map[8], presets[3].map[8]
  check("暂存预设：未改三套预设（左手 L+冲刺键；右手 D；作者 D）",
    #p1 == 2 and p1[1] == "CraftspersonKey21" and p1[2] == "SprintKey"
    and #p2 == 1 and p2[1] == "MoveRightKey"
    and #p3 == 1 and p3[1] == "MoveRightKey",
    string.format("p1=%s/%s p2=%s p3=%s", tostring(p1[1]), tostring(p1[2]),
      tostring(p2[1]), tostring(p3[1])))
  check("键位表：撤销=Z、重做=Y",
    km[10].binds[1] == "CraftspersonKey12" and km[11].binds[1] == "CraftspersonKey13",
    tostring(km[10].binds[1]) .. "/" .. tostring(km[11].binds[1]))
  check("键位表：撤销的备选是退格键", km[10].cands[2] == "CraftspersonKey42",
    tostring(km[10].cands[2]))
  -- 每个动作的候选里必须包含「三个预设在该动作上可能给的每一个键」
  local missing = {}
  for i = 1, 9 do
    local seen = {}
    for _, c in ipairs(km[i].cands) do seen[c] = true end
    for pi, p in ipairs(presets) do
      for _, key in ipairs(p.map[i]) do
        if not seen[key] then
          missing[#missing + 1] = string.format("%s/%s 缺 %s", km[i].act, p.name, key)
        end
      end
    end
  end
  check("键位候选：覆盖三个预设的所有键", #missing == 0, table.concat(missing, "; "))
  -- 候选不能有重复
  local dup = {}
  for i = 1, #km do
    local seen = {}
    for _, c in ipairs(km[i].cands) do
      if seen[c] then dup[#dup + 1] = km[i].act .. ":" .. c end
      seen[c] = true
    end
  end
  check("键位候选：同一动作内无重复键", #dup == 0, table.concat(dup, ","))
  -- 每个候选都必须是真实存在的键位枚举（F1~F4 这类不存在的会被抓到）
  local bad = {}
  for i = 1, #km do
    for _, c in ipairs(km[i].cands) do
      if Enum.KeyboardKeyCode[c] == nil then bad[#bad + 1] = km[i].act .. ":" .. c end
    end
  end
  check("键位候选：全部是真实存在的键位枚举", #bad == 0, table.concat(bad, ","))
end

-- ---------- 7g. 触屏布局页预览：**位置/大小必须等于运行时按钮** ----------
-- 用户要求：设置页里的可视化要显示在「玩家真正操作触屏的位置」上。
do
  local bad = {}
  local L = BF.touchLayouts()
  local DW = BF.layoutInfo().designW
  for li = 1, 4 do
    BF.touchPreset(li)
    BF.touchPage()
    local g, run = BF.touchPageGeo()
    local who = "布局" .. li
    if g == nil or run == nil then
      bad[#bad + 1] = who .. " 无几何"
    else
      -- 1) 和运行时几何逐项一致（位置 / 格子大小 / 间距）
      if g.leftX ~= run.leftX or g.rightX ~= run.rightX then
        bad[#bad + 1] = string.format("%s 左右位置不一致（预览 %.0f/%.0f，运行 %.0f/%.0f）",
          who, g.leftX, g.rightX, run.leftX, run.rightX)
      end
      if g.topY ~= run.topY then
        bad[#bad + 1] = string.format("%s 顶部位置不一致（预览 %.0f，运行 %.0f）", who, g.topY, run.topY)
      end
      if g.bw ~= run.bw or g.bh ~= run.bh or g.gap ~= run.gap then
        bad[#bad + 1] = string.format("%s 格子尺寸/间距不一致", who)
      end
      -- 2) 贴角：左边距 56、右边距 56、底部 28（按钮放大后 bottom margin 28）
      if g.leftX ~= 56 then bad[#bad + 1] = who .. " 左块没有贴左边" end
      if g.rightX + g.blockW ~= DW - 56 then bad[#bad + 1] = who .. " 右块没有贴右边" end
      if g.topY + g.blockH ~= 1080 - 28 then bad[#bad + 1] = who .. " 底边距不是 28" end
      -- 3) 整块在画布内
      if g.leftX < 0 or g.rightX + g.blockW > DW or g.topY < 70 then
        bad[#bad + 1] = who .. " 越出画布"
      end
      -- 4) 格子数自洽
      if g.blockW ~= g.cols * g.bw + (g.cols - 1) * g.gap
         or g.blockH ~= g.rows * g.bh + (g.rows - 1) * g.gap then
        bad[#bad + 1] = who .. " 块尺寸不自洽"
      end
      -- 5) 每个触屏按钮必须是正方形（用户 2026-12-14 要求）
      if g.bw ~= g.bh then
        bad[#bad + 1] = string.format("%s 按钮不是正方形（%.0f×%.0f）", who, g.bw, g.bh)
      end
      -- 7) 按钮放大：网格 ≥190、十字键 ≥140（手机端反馈原 150/120 太小）
      local minBtn = L[li].cross and 140 or 190
      if g.bw < minBtn then
        bad[#bad + 1] = string.format("%s 按钮仍太小（%.0f < %.0f）", who, g.bw, minBtn)
      end
  -- 6) 触屏模式下对手面板 cell18/22，统一20.5行（BOT_Y=94；cell18 时底边≈463，数据/胜场到≈523），两块别压上去
      if g.topY < 600 then
        bad[#bad + 1] = string.format("%s 顶部 %.0f 会压到对手面板", who, g.topY)
      end
    end
  end
  check("触屏布局页：预览位置=运行时按钮位置（贴角 56/56/28、正方形、按钮放大、不压对手面板）",
    #bad == 0, table.concat(bad, "; "))

  -- 预览控件本身也要落在运行时格子上（用真实控件坐标核对一次，防止「几何对了但没摆」）
  BF.touchPreset(1)
  BF.touchPage()
  local g = BF.touchPageGeo()
  local cells = {}
  for _, c in ipairs(controls) do
    if c.active and c.visible and c.prefabIndex == PREFAB_IMG and c.w == g.bw and c.h == g.bh then
      cells[#cells + 1] = { x = canvasW / 2 + c.px - c.w / 2, y = canvasH / 2 - c.py - c.h / 2 }
    end
  end
  local misplaced = 0
  for _, cell in ipairs(cells) do
    local inLeft = cell.x >= g.leftX - 1 and cell.x + g.bw <= g.leftX + g.blockW + 1
    local inRight = cell.x >= g.rightX - 1 and cell.x + g.bw <= g.rightX + g.blockW + 1
    local bx = inLeft and g.leftX or (inRight and g.rightX or nil)
    local pitchX, pitchY = g.bw + g.gap, g.bh + g.gap
    local ok = bx ~= nil
    if ok then
      local col = (cell.x - bx) / pitchX
      local row = (cell.y - g.topY) / pitchY
      ok = math.abs(col - math.floor(col + 0.5)) < 0.02
        and math.abs(row - math.floor(row + 0.5)) < 0.02
        and cell.y >= g.topY - 1 and cell.y + g.bh <= g.topY + g.blockH + 1
    end
    if not ok then
      misplaced = misplaced + 1
    end
  end
  check("触屏布局页：预览格子确实摆在运行时格位上", #cells > 0 and misplaced == 0,
    string.format("cells=%d misplaced=%d", #cells, misplaced))
BF.touchPreset(1)
BF.nav("settings")
end

-- ---------- 7h. 触屏按钮文字必须真的可见（2026-12-16 手机反馈「没有显示出对应文字」） ----------
do
  BF.touchSet(1)
  local labels = BF.touchLabels()
  local n, bad = 0, {}
  for act, it in pairs(labels) do
    n = n + 1
    if type(it.text) ~= "string" or it.text == "" then bad[#bad + 1] = act .. " 无文字" end
    if (it.alpha or 0) < 255 then
      bad[#bad + 1] = string.format("%s 透明度 %s（应 255 不透明）", act, tostring(it.alpha))
    end
    if (it.fontSize or 0) < 20 then
      bad[#bad + 1] = string.format("%s 字号 %s（应 ≥20）", act, tostring(it.fontSize))
    end
  end
  check("触屏按钮：8 个标签文字都有、alpha=255、字号≥20", n == 8 and #bad == 0,
    table.concat(bad, "; ") .. " / n=" .. n)
end

-- ---------- 7g2. 触屏布局页：页面上的文字/按钮不能压在预览块上 ----------
do
  BF.touchPreset(1)
  BF.touchPage()
  local g = BF.touchPageGeo()
  local pageTexts = {
    ["设置 · 触屏按键布局"] = true,
    ["点格子选中，再点下面的动作；改动立即生效"] = true,
    ["预设"] = true, ["动作"] = true, ["返回"] = true,
    ["改动会立即作用到运行时的触屏按钮（本局生效）"] = true,
    ["左手块"] = true, ["右手块"] = true,
  }
  local bad = {}
  local function hitBlock(l, t, r, b)
    for _, bx in ipairs({ g.leftX, g.rightX }) do
      local ix = math.min(r, bx + g.blockW) - math.max(l, bx)
      local iy = math.min(b, g.topY + g.blockH) - math.max(t, g.topY)
      if ix > 1 and iy > 1 then return true end
    end
    return false
  end
  for _, c in ipairs(controls) do
    if c.active and c.visible and c.w > 0 and c.h > 0 then
      local l = canvasW / 2 + c.px - c.w / 2
      local r = canvasW / 2 + c.px + c.w / 2
      local t = canvasH / 2 - c.py - c.h / 2
      local b = canvasH / 2 - c.py + c.h / 2
      local isCell = (c.w == g.bw and c.h == g.bh)          -- 预览格子本身不算
      if not isCell then
        if c.prefabIndex == PREFAB_TXT and pageTexts[tostring(c.text or "")] then
          if hitBlock(l, t, r, b) then
            bad[#bad + 1] = "文字「" .. tostring(c.text) .. "」压在预览块上"
          end
        elseif c.prefabIndex == PREFAB_IMG and c.w <= 700 and c.h <= 120
               and c.h ~= g.bh and hitBlock(l, t, r, b) then
          bad[#bad + 1] = string.format("按钮(%.0f,%.0f %.0fx%.0f)压在预览块上", l, t, c.w, c.h)
        end
      end
    end
  end
  check("触屏布局页：页面文字/按钮都不压在预览块上", #bad == 0, table.concat(bad, " | "))

  -- 背景必须够透明（用户要求：编辑时能看见背后的场地）
  local sty = BF.touchPageStyle()
  local panelBottom = sty and sty.panel and (sty.panel[2] + sty.panel[4]) or 0
  check("触屏布局页：背景够透明（暗层 α≤100、顶部面板底 ≤400）",
    sty ~= nil and sty.dim <= 100 and panelBottom <= 400,
    string.format("dim=%s panelBottom=%s", tostring(sty and sty.dim), tostring(panelBottom)))
  BF.nav("settings")
end

-- ---------- 7g3. 运行时按钮本来就在这套几何上（对照预览，防止只改了预览） ----------
do
  local bad = {}
  for li = 1, 4 do
    BF.touchSet(li)                       -- 强制触屏 + 布局 li + 显示运行时按钮
    local g = BF.touchGeo()
    local n = 0
    for _, c in ipairs(controls) do
      if c.active and c.visible and c.prefabIndex == PREFAB_IMG
         and c.w == g.bw and c.h == g.bh then
        n = n + 1
        local x = canvasW / 2 + c.px - c.w / 2
        local y = canvasH / 2 - c.py - c.h / 2
        local bx = nil
        if x >= g.leftX - 1 and x + g.bw <= g.leftX + g.blockW + 1 then bx = g.leftX
        elseif x >= g.rightX - 1 and x + g.bw <= g.rightX + g.blockW + 1 then bx = g.rightX end
        local ok = bx ~= nil
        if ok then
          local col = (x - bx) / (g.bw + g.gap)
          local row = (y - g.topY) / (g.bh + g.gap)
          ok = math.abs(col - math.floor(col + 0.5)) < 0.02
            and math.abs(row - math.floor(row + 0.5)) < 0.02
        end
        if not ok then bad[#bad + 1] = string.format("布局%d 按钮(%.0f,%.0f)不在格位", li, x, y) end
      end
    end
    if n == 0 then bad[#bad + 1] = "布局" .. li .. " 没有可见的运行时按钮" end
  end
  check("触屏布局：运行时按钮位置 = 同一套 V.touchGeo", #bad == 0, table.concat(bad, " | "))
  BF.nav("settings")                      -- 收掉运行时按钮（回到设置页）
end

-- ---------- 7h. 设置页：反噬上限单位「行」/ 不再有触屏布局行 / 存档说明 ----------
do
  BF.nav("settings")
  local row = BF.settingsRow("bfCap")
  check("设置项：反噬上限行存在", row ~= nil, row)
  local txt = row ~= nil and BF.settingText(row) or nil
  check("设置项：反噬上限单位是「行」（不是「次」）",
    txt ~= nil and txt:find("行") ~= nil and txt:find("次") == nil, tostring(txt))
  check("设置项：设置页不再有触屏布局行（只在独立页面设置）", BF.settingsRow("touchLayout") == nil)
  local foundLv4, foundSaveOff = false, false
  for _, t in ipairs(BF.textsOn("settings") or {}) do
    local s = tostring(t)
    if s:find("Lv.4", 1, true) ~= nil or s:find("奇匠", 1, true) ~= nil then foundLv4 = true end
    if s:find("设置仅本局有效", 1, true) ~= nil then foundSaveOff = true end
  end
  check("设置项：玩家界面不再出现「奇匠 Lv.4」作者提示", not foundLv4)
  check("设置项：明确写出「设置仅本局有效」", foundSaveOff)

  -- 键鼠设备：只显示「键位设置」（不显示「触屏布局」），且「导出默认」已隐藏
  local hasKeys, hasTouch, hasExport = false, false, false
  for _, t in ipairs(BF.textsOn("settings") or {}) do
    local s = tostring(t)
    if s == "键位设置" then hasKeys = true end
    if s == "触屏布局" then hasTouch = true end
    if s == "导出默认" then hasExport = true end
  end
  check("设置项：键鼠设备只有「键位设置」（不出现「触屏布局」）", hasKeys and not hasTouch,
    tostring(hasKeys) .. "/" .. tostring(hasTouch))
  check("设置项：「导出默认」按钮已隐藏", not hasExport)
  -- 但功能还在：BF.exportTune() 仍能取到那行 Lua
  local line = BF.exportTune()
  check("设置项：「导出默认」功能仍可用（BF.exportTune 返回 K.SAVED_TUNE）",
    type(line) == "string" and line:find("K.SAVED_TUNE") ~= nil, tostring(line))
end

-- ---------- 7i. 垃圾行预览 / 阻挡预警 两个显示开关（13 行不能压到按钮） ----------
do
  BF.nav("settings")
  local labelTop = {}
  for _, c in ipairs(controls) do
    if c.prefabIndex == PREFAB_TXT and c.active and c.visible then
      local t = tostring(c.text or "")
      if t == "垃圾行抬升预览" or t == "方块阻挡预警" then
        labelTop[t] = canvasH / 2 - c.py - c.h / 2
      end
    end
  end
  -- 底部按钮「返回」在设计坐标 y=744，13 行必须整体在它上面
  local function above744(v) return v ~= nil and (v + 46 * SCALE) <= 744 * SCALE + 1 end
  check("设置项：垃圾行预览 / 阻挡预警两行都在按钮（y=744）之上",
    above744(labelTop["垃圾行抬升预览"]) and above744(labelTop["方块阻挡预警"]),
    tostring(labelTop["垃圾行抬升预览"]) .. "/" .. tostring(labelTop["方块阻挡预警"]))
  check("设置项：两个开关都有「开/关」文案",
    (BF.settingText(BF.settingsRow("garbagePreview")) or "") ~= ""
    and (BF.settingText(BF.settingsRow("blockWarn")) or "") ~= "")
end

-- ---------- 8. 设置 → 键位 → 返回 → 返回：必须回到「进来时的界面」 ----------
-- 真机 bug：V.ui.prev 会被「设置→键位→返回设置」这一跳覆盖成 keys，
-- 于是从游戏进设置、再逛一圈键位后，返回会掉回主菜单。
local function navCycle(from)
  BF.nav(from)
  BF.enterSettings()          -- 从 from 进设置
  local s1 = BF.ui()
  BF.nav("keys")              -- 进键位
  BF.nav("settings")          -- 键位返回设置
  BF.leaveSettings()          -- 设置返回
  return s1, BF.ui()
end

BF.startGame()                                     -- 进游戏
local s1, s2 = navCycle("playing")
check("游戏内：设置页能打开", s1 == "settings", s1)
check("游戏内：设置→键位→返回→返回 回到游戏（不是主菜单）", s2 == "playing", s2)

local s3, s4 = navCycle("menu")
check("主菜单：设置页能打开", s3 == "settings", s3)
check("主菜单：设置→键位→返回→返回 回到主菜单", s4 == "menu", s4)

-- ---------- 8.5 真机像素网格（2026-12-22）：画布 1600×900 + 1920×1080 真机 = 引擎 ×1.2 ----------
-- 旧实现吸附到画布整数 px（如 496 设计 → 413 画布 → 495.6 真机）；现在先吸附 1920×1080
-- 物理像素网格、再换回画布坐标（413.333 → 496 真机），所有边都落在真机像素边界上。
do
  _G.CANVAS_W, _G.CANVAS_H = 1600, 900
  controls = {}
  local okA, errA = pcall(dofile, "qxqy/blockfall/blockfall-real.lua")
  local okB, errB = pcall(OnStart)
  check("真机像素网格 1600×900：重载 + OnStart 成功", okA and okB, tostring(errA) .. " / " .. tostring(errB))
  if okA and okB then
    local li = BF.layoutInfo()
    check("真机像素网格：1600×900 画布 → physK=1.2（对应 1920×1080），格 40 画布px = 48 真机px",
      math.abs((li.physK or 0) - 1.2) < 0.001 and math.abs(li.cell * li.scale * (li.physK or 0) - 48) < 0.01,
      string.format("physK=%.3f cellPhys=%.3f", li.physK or 0, li.cell * li.scale * (li.physK or 0)))
    local k = li.physK or 1
    local function nearInt(v) return math.abs(v - math.floor(v + 0.5)) < 1e-3 end
    local nImg, badImg, nTxt, badTxt = 0, 0, 0, 0
    for _, c in ipairs(controls) do
      if c.name ~= "__probe" and c.active and c.visible and (c.w or 0) > 0 and (c.h or 0) > 0 then
        local isImg, isTxt = c.prefabIndex == PREFAB_IMG, c.prefabIndex == PREFAB_TXT
        if isImg or isTxt then
          local l = _G.CANVAS_W / 2 + c.px - c.w / 2
          local r = _G.CANVAS_W / 2 + c.px + c.w / 2
          local t = _G.CANVAS_H / 2 - c.py - c.h / 2
          local b = _G.CANVAS_H / 2 - c.py + c.h / 2
          local good = nearInt(l * k) and nearInt(r * k) and nearInt(t * k) and nearInt(b * k)
          if isImg then nImg = nImg + 1; if not good then badImg = badImg + 1 end
          else nTxt = nTxt + 1; if not good then badTxt = badTxt + 1 end end
        end
      end
    end
    check("真机像素网格：可见图片 / 文本框四条边 ×1.2 全是整数（真机像素对齐）",
      nImg > 100 and nTxt > 20 and badImg == 0 and badTxt == 0,
      string.format("img %d/%d txt %d/%d", badImg, nImg, badTxt, nTxt))
  end
end

-- ---------- 8.6 实机像素分辨率选项：设置页手动切换 → 立即整屏重建 + 物理网格重吸附 ----------
do
  local function checkGrid(k)
    local bad, n = 0, 0
    for _, c in ipairs(controls) do
      if c.name ~= "__probe" and c.active and c.visible and (c.w or 0) > 0 and (c.h or 0) > 0
         and (c.prefabIndex == PREFAB_IMG or c.prefabIndex == PREFAB_TXT) then
        n = n + 1
        local l = _G.CANVAS_W / 2 + c.px - c.w / 2
        local r = _G.CANVAS_W / 2 + c.px + c.w / 2
        local t = _G.CANVAS_H / 2 - c.py - c.h / 2
        local b = _G.CANVAS_H / 2 - c.py + c.h / 2
        local function ni(v) return math.abs(v - math.floor(v + 0.5)) < 1e-3 end
        if not (ni(l * k) and ni(r * k) and ni(t * k) and ni(b * k)) then bad = bad + 1 end
      end
    end
    return n, bad
  end
  local scoreBefore, piecesBefore = BF.state().score, BF.state().pieces
  BF.nav("settings")
  local row0 = BF.settingsRow("physRes")
  check("实机像素分辨率：设置行存在、默认 1920×1080",
    row0 ~= nil and BF.settingText(row0) == "1920×1080",
    tostring(row0) .. "/" .. tostring(row0 and BF.settingText(row0)))
  local nBefore = #controls
  local ok = BF.adjustSetting("physRes", 1)          -- 1920 → 2560
  OnUpdate(1 / 60)                                   -- 切换推迟到下一帧开头重建
  local li = BF.layoutInfo()
  check("切换 1920×1080 → 2560×1440：设置页仍在、physK=1.6（2560/1600）",
    ok and BF.ui() == "settings" and math.abs((li.physK or 0) - 1.6) < 1e-6,
    string.format("ui=%s physK=%.4f", tostring(BF.ui()), li.physK or 0))
  local row = BF.settingsRow("physRes")
  check("切换后设置页显示值 = 2560×1440（重建后的新控件）",
    row ~= nil and BF.settingText(row) == "2560×1440", tostring(row and BF.settingText(row)))
  local nAfter, badAfter = checkGrid(1.6)
  check("切换后可见图片 / 文本框四边 ×1.6 全是整数（新网格生效）",
    nAfter > 100 and badAfter == 0, string.format("n=%d bad=%d", nAfter, badAfter))
  check("重建保留对局状态（score/pieces），且确实创建了新控件",
    BF.state().score == scoreBefore and BF.state().pieces == piecesBefore and #controls > nBefore)
  BF.adjustSetting("physRes", -1)                    -- 2560 → 1920
  OnUpdate(1 / 60)
  li = BF.layoutInfo()
  check("切回 1920×1080：physK=1.2", math.abs((li.physK or 0) - 1.2) < 1e-6, li.physK or 0)
  local nBack, badBack = checkGrid(1.2)
  check("切回 1920×1080：四边 ×1.2 重新全部整数",
    nBack > 100 and badBack == 0, string.format("n=%d bad=%d", nBack, badBack))
  local exported = BF.exportTune()
  check("导出默认包含 physRes", type(exported) == "string"
    and exported:find('physRes = "1920"', 1, true) ~= nil, exported)
end

-- ---------- 9. 宽屏手机（19.5:9 等）：逻辑设计宽随画布扩展，用满宽度且不拉伸方块/字号 ----------
do
  _G.CANVAS_W, _G.CANVAS_H = 1560, 720
  _G.BF_TOUCH_FORCE = true
  controls = {}
  local okA, errA = pcall(dofile, "qxqy/blockfall/blockfall-real.lua")
  local okB, errB = pcall(OnStart)
  check("宽屏手机 1560×720：重载 + OnStart 成功", okA and okB, tostring(errA) .. " / " .. tostring(errB))
  if okA and okB then
    local li = BF.layoutInfo()
    check("宽屏手机：逻辑宽扩到 2340（=1560/(720/1080)），高 1080，画布仍 1560×720",
      math.abs(li.designW - 2340) < 0.6 and math.abs(li.scale - 720 / 1080) < 0.001
      and math.abs(li.canvasW - 1560) < 1 and math.abs(li.canvasH - 720) < 1,
      string.format("designW=%.1f scale=%.3f canvas=%.0fx%.0f", li.designW, li.scale, li.canvasW, li.canvasH))
    check("宽屏手机：主棋盘在逻辑宽正中（不是只占中间 1920 内容）",
      math.abs((li.boardX + li.boardW / 2) - li.designW / 2) < 1,
      string.format("boardC=%.1f designC=%.1f", li.boardX + li.boardW / 2, li.designW / 2))
    check("宽屏手机：对手面板贴右侧且不越出画布",
      li.botX >= li.boardX + li.boardW and li.botX + li.botW <= li.designW + 0.5,
      string.format("botX=%.1f botRight=%.1f designW=%.1f", li.botX, li.botX + li.botW, li.designW))
    local g = BF.touchGeo()
    check("宽屏手机：触屏按钮贴新屏幕左右下角（不贴旧的 1920 内容角）且尺寸已放大",
      g.leftX == 56 and math.abs(g.rightX + g.blockW - (li.designW - 56)) < 0.6
      and math.abs(g.topY + g.blockH - (1080 - 28)) < 0.6
      and g.bw >= (BF.touchLayouts()[1].cross and 168 or 200),
      string.format("left=%.0f right=%.0f top=%.0f bw=%.0f", g.leftX, g.rightX + g.blockW, g.topY, g.bw))
    local botTextBottom = 94 + (li.touchBotCell or 22) * 20.5 + 60
    check("宽屏手机：触屏按钮块顶不压对手面板文字（对手面板缩到 cell " .. tostring(li.touchBotCell) .. "）",
      g.topY >= botTextBottom - 0.5,
      string.format("topY=%.0f botTextBottom=%.0f", g.topY, botTextBottom))
    local labs = BF.touchLabels()
    local nLab, badLab = 0, 0
    for _, it in pairs(labs) do
      nLab = nLab + 1
      if it.text == nil or it.text == "" or (it.alpha or 0) < 255 then badLab = badLab + 1 end
    end
    check("宽屏手机：触屏按钮标签仍都有文字且不透明", nLab == 8 and badLab == 0,
      string.format("n=%d bad=%d", nLab, badLab))
    -- 逐屏扫可见文字（装饰图不查）：菜单 / 对局+触屏按钮 / 设置 / 触屏布局
    local function countTextOutside()
      local n = 0
      local cw2, ch2 = _G.CANVAS_W, _G.CANVAS_H
      for _, c in ipairs(controls) do
        if c.prefabIndex == PREFAB_TXT and c.active and c.visible and c.w > 0 and c.h > 0 then
          local l = cw2 / 2 + c.px - c.w / 2
          local r = cw2 / 2 + c.px + c.w / 2
          local t = ch2 / 2 - c.py - c.h / 2
          local b = ch2 / 2 - c.py + c.h / 2
          if l < -2 or r > cw2 + 2 or t < -2 or b > ch2 + 2 then n = n + 1 end
        end
      end
      return n
    end
    BF.nav("menu")
    local outMenu = countTextOutside()
    BF.startGame()
    BF.touchSet(1)
    local outPlay = countTextOutside()
    BF.nav("settings")
    local outSet = countTextOutside()
    BF.touchPage()
    local outTouch = countTextOutside()
    check("宽屏手机：菜单/对局/设置/触屏布局的可见文字都没有越出画布",
      outMenu == 0 and outPlay == 0 and outSet == 0 and outTouch == 0,
      string.format("menu=%d play=%d settings=%d touch=%d", outMenu, outPlay, outSet, outTouch))
    -- 手机 1v1 大厅：准备/返回菜单按钮、标题、正文都要放大（原来手机只有 ~93×31px 按钮）
    BF.nav("menu")
    BF.selectMode(9)
    BF.startGame()
    local oi = BF.overlayInfo()
    check("宽屏手机 1v1 大厅：准备/返回菜单按钮放大，触屏热区同步放大",
      oi.btnVisible == true and (oi.btnW or 0) >= 140 and (oi.btnH or 0) >= 45
      and (oi.btnHotW or 0) >= 140 and (oi.btnHotH or 0) >= 45,
      string.format("btn=%sx%s hot=%sx%s", tostring(oi.btnW), tostring(oi.btnH),
        tostring(oi.btnHotW), tostring(oi.btnHotH)))
    check("宽屏手机 1v1 大厅：标题/正文/按钮文字都比旧版（16~18px）大",
      (oi.titleFont or 0) >= 30 and (oi.bodyFont or 0) >= 18
      and (oi.btnFont or 0) >= 20 and (oi.subFont or 0) >= 18,
      string.format("title=%s body=%s btnFont=%s subFont=%s", tostring(oi.titleFont),
        tostring(oi.bodyFont), tostring(oi.btnFont), tostring(oi.subFont)))
  end
end

print(string.format("\n%d 项失败（控件 %d 个）", fails, #controls))
if fails > 0 then os.exit(1) end
