# -*- coding: utf-8 -*-
"""手柄（通用布局）适配：十字键/ABXY 完全照触屏「十字键」布局映射，走同一条 doAction/endAction。

官方只有一套物理键位（Enum.ControllerKeyCode 固定：十字键左/下、LB+…、RB、A/B/X/Y、RT/LT），
没有品牌/布局可读 → 按「物理方位」对位触屏「十字键」预设：
  左手块（十字键）：上=硬降 下=软降 左=左移 右=右移
  右手块（ABXY）  ：Y(上)=180° X(左)=暂存 B(右)=顺旋 A(下)=逆旋
  肩键            ：RB=暂停 LT=重开

用法（仓库根目录）：python qxqy/blockfall/tools/_pad_p1.py
"""
import io

P = 'qxqy/blockfall/_real_view.lua'
s = io.open(P, encoding='utf-8', newline='').read()

# ---------------------------------------------------------------- 1. 映射表 + 绑定函数
ANCHOR = 'function V.rebind()'
NEW = '''-- ---------------------------------------------------------------- 手柄（通用布局）
-- 千星只给**一套**物理手柄键位（Enum.ControllerKeyCode 是固定映射），拿不到品牌/布局，
-- 所以按「物理方位」对位触屏的「十字键」预设（用户 2026-12-14 要求）：
--   左手块（十字键）：上=硬降 下=软降 左=左移 右=右移
--   右手块（ABXY）  ：Y(上)=180° X(左)=暂存 B(右)=顺旋 A(下)=逆旋
--   肩键            ：RB=暂停 LT=重开（重开仍要 2 秒内两次）
V.PAD_MAP = {
  { ev = "ControllerCharacterSkill3Key", act = "hard" },    -- 十字键上
  { ev = "ControllerCraftspersonKey2",   act = "soft" },    -- 十字键下
  { ev = "ControllerCraftspersonKey1",   act = "left" },    -- 十字键左
  { ev = "ControllerCharacterSkill4Key", act = "right" },   -- 十字键右
  { ev = "ControllerCharacterSkill2Key", act = "flip" },    -- Y（上）
  { ev = "ControllerInteractKey",        act = "hold" },    -- X（左）
  { ev = "ControllerNormalAttackKey",    act = "cw" },      -- B（右）
  { ev = "ControllerJumpKey",            act = "ccw" },     -- A（下）
  { ev = "ControllerSprintKey",          act = "pause" },   -- RB
  { ev = "ControllerCraftspersonKey3",   act = "restart" }, -- LT
}
-- 菜单/设置页里的手柄映射（方向选择 + 确认/返回）
V.PAD_MENU = {
  { ev = "ControllerCharacterSkill3Key", act = "cw" },      -- 上
  { ev = "ControllerCraftspersonKey2",   act = "soft" },    -- 下
  { ev = "ControllerCraftspersonKey1",   act = "left" },    -- 左
  { ev = "ControllerCharacterSkill4Key", act = "right" },   -- 右
  { ev = "ControllerJumpKey",            act = "hard" },    -- A：确认 / 开始
  { ev = "ControllerNormalAttackKey",    act = "pause" },   -- B：返回 / 暂停
  { ev = "ControllerInteractKey",        act = "hold" },    -- X：设置
}
-- 顶栏提示用的手柄图标（同一个动作对应的 ControllerKeyCode）
V.PAD_HINT = {
  left = "CraftspersonKey1", right = "CharacterSkill4Key",
  hard = "CharacterSkill3Key", soft = "CraftspersonKey2",
  flip = "CharacterSkill2Key", hold = "InteractKey",
  cw = "NormalAttackKey", ccw = "JumpKey",
  pause = "SprintKey", restart = "CraftspersonKey3",
}
function V.padCodeForAct(act) return V.PAD_HINT[act] end

-- 绑一组手柄按键（Down → doAction / Up → endAction，与键鼠、触屏同一条路径）
function V.bindPad(r, list)
  if r == nil or Enum == nil or Enum.KeyEventType == nil then return 0 end
  local n = 0
  for _, b in ipairs(list or V.PAD_MAP) do
    local d = Enum.KeyEventType[b.ev .. "Down"]
    local u = Enum.KeyEventType[b.ev .. "Up"]
    if d ~= nil then
      pcall(function() r:AddKeyEventListener(d, function() return V.doAction(b.act) end) end)
      n = n + 1
    end
    if u ~= nil then
      pcall(function() r:AddKeyEventListener(u, function() return V.endAction(b.act) end) end)
    end
  end
  return n
end

'''
assert s.count(ANCHOR) == 1
s = s.replace(ANCHOR, NEW + ANCHOR)

# ---------------------------------------------------------------- 2. 设备探测
OLD = '''      local isTouch = (dev ~= nil and Enum ~= nil and Enum.Device ~= nil
        and (dev == Enum.Device.Mobile or dev == Enum.Device.MobileController))
      if K.TOUCH_FORCE ~= nil then isTouch = K.TOUCH_FORCE end
      if rawget(_G, "BF_TOUCH_FORCE") ~= nil then isTouch = rawget(_G, "BF_TOUCH_FORCE") end   -- 测试钩子
      V.ui.touchDevice = isTouch
      print(string.format("DEVICE %s → 触屏=%s", tostring(dev), isTouch and "yes" or "no"))'''
NEW2 = '''      local isTouch = (dev ~= nil and Enum ~= nil and Enum.Device ~= nil
        and (dev == Enum.Device.Mobile or dev == Enum.Device.MobileController))
      -- 手柄：主机手柄 / 移动端手柄（后者同时又算触屏）。官方只有一套通用物理布局。
      local isPad = (dev ~= nil and Enum ~= nil and Enum.Device ~= nil
        and (dev == Enum.Device.Controller or dev == Enum.Device.MobileController))
      if K.TOUCH_FORCE ~= nil then isTouch = K.TOUCH_FORCE end
      if rawget(_G, "BF_TOUCH_FORCE") ~= nil then isTouch = rawget(_G, "BF_TOUCH_FORCE") end   -- 测试钩子
      if rawget(_G, "BF_PAD_FORCE") ~= nil then isPad = rawget(_G, "BF_PAD_FORCE") == true end  -- 测试钩子
      V.ui.touchDevice = isTouch
      V.ui.padDevice = isPad
      print(string.format("DEVICE %s → 触屏=%s 手柄=%s", tostring(dev),
        isTouch and "yes" or "no", isPad and "yes" or "no"))'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW2)

# ---------------------------------------------------------------- 3. rebind / menuBind 挂手柄
OLD = '''  pcall(function()
    r:AddKeyEventListener(Enum.KeyEventType["KeyboardCraftspersonKey18Down"], function() return V.doAction("pause") end)
    r:AddKeyEventListener(Enum.KeyEventType["KeyboardCraftspersonKey22Down"], function() return V.doAction("restart") end)
  end)
  print(string.format("INPUT rebind %d/%d", n, #V.KEYMAP))'''
NEW3 = '''  pcall(function()
    r:AddKeyEventListener(Enum.KeyEventType["KeyboardCraftspersonKey18Down"], function() return V.doAction("pause") end)
    r:AddKeyEventListener(Enum.KeyEventType["KeyboardCraftspersonKey22Down"], function() return V.doAction("restart") end)
  end)
  print(string.format("INPUT rebind %d/%d", n, #V.KEYMAP))
  if V.ui ~= nil and V.ui.padDevice then
    local pn = V.bindPad(r, V.PAD_MAP)
    print(string.format("INPUT pad %d/%d（通用手柄，照触屏「十字键」）", pn, #V.PAD_MAP))
  end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW3)

OLD = '''  print("INPUT menu-bind " .. n .. "/" .. #V.MENU_KEYS)'''
NEW4 = '''  print("INPUT menu-bind " .. n .. "/" .. #V.MENU_KEYS)
  if V.ui ~= nil and V.ui.padDevice then
    local pn = V.bindPad(r, V.PAD_MENU)
    print("INPUT menu-pad " .. pn .. "/" .. #V.PAD_MENU)
  end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW4)

# ---------------------------------------------------------------- 4. 顶栏提示：手柄设备显示手柄图标
OLD = '''  if V.ui.dynHint ~= nil then
    for i = 1, #V.ui.dynHint do
      local d = V.ui.dynHint[i]
      local code = V.codeForAct(d.act)
      if code ~= nil and d.c ~= nil and Enum.KeyboardKeyCode[code] ~= nil then
        pcall(function() d.c.keyboardKeyCode = Enum.KeyboardKeyCode[code] end)
      end
    end
  end
  if V.ui.topHint == nil then return end
  for i, h in ipairs(V.TOPHINTS) do
    local g = V.ui.topHint[i]
    local code = V.codeForAct(h.act)
    if g ~= nil and g.cap ~= nil and code ~= nil and Enum.KeyboardKeyCode[code] ~= nil then
      pcall(function() g.cap.keyboardKeyCode = Enum.KeyboardKeyCode[code] end)
    end
  end
  -- 重开待确认提示里的那个键也跟着当前预设走
  if view.hintCtl ~= nil and view.hintCtl[2] ~= nil then
    local rc = V.codeForAct("restart")
    if rc ~= nil and Enum.KeyboardKeyCode[rc] ~= nil then
      pcall(function() view.hintCtl[2].keyboardKeyCode = Enum.KeyboardKeyCode[rc] end)
    end
  end'''
NEW5 = '''  -- 手柄设备（且不是触屏）：提示控件显示**手柄图标**；否则显示键位
  local padHints = (V.ui ~= nil and V.ui.padDevice == true and V.ui.touchDevice ~= true)
  local function setHint(ctl, act)
    if ctl == nil then return end
    if padHints then
      local pc = V.padCodeForAct(act)
      if pc ~= nil and Enum.ControllerKeyCode ~= nil and Enum.ControllerKeyCode[pc] ~= nil then
        pcall(function() ctl.controllerKeyCode = Enum.ControllerKeyCode[pc] end)
        return
      end
    end
    local code = V.codeForAct(act)
    if code ~= nil and Enum.KeyboardKeyCode[code] ~= nil then
      pcall(function() ctl.keyboardKeyCode = Enum.KeyboardKeyCode[code] end)
    end
  end
  if V.ui.dynHint ~= nil then
    for i = 1, #V.ui.dynHint do
      local d = V.ui.dynHint[i]
      setHint(d.c, d.act)
    end
  end
  if V.ui.topHint == nil then return end
  for i, h in ipairs(V.TOPHINTS) do
    local g = V.ui.topHint[i]
    if g ~= nil then setHint(g.cap, h.act) end
  end
  -- 重开待确认提示里的那个键也跟着走
  if view.hintCtl ~= nil and view.hintCtl[2] ~= nil then
    setHint(view.hintCtl[2], "restart")
  end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW5)

# ---------------------------------------------------------------- 5. BF 钩子：设备/映射查询
OLD = '  touchGeo = function() return V.touchGeo(V.touchActive()) end,'
NEW6 = ('  touchGeo = function() return V.touchGeo(V.touchActive()) end,\n'
        '  -- 手柄：设备类型 / 映射表（测试用）\n'
        '  deviceInfo = function()\n'
        '    return { touch = V.ui.touchDevice == true, pad = V.ui.padDevice == true, screen = V.ui.screen }\n'
        '  end,\n'
        '  padMap = function() return V.PAD_MAP, V.PAD_MENU, V.PAD_HINT end,')
assert s.count(OLD) == 1
s = s.replace(OLD, NEW6)

io.open(P, 'w', encoding='utf-8', newline='\n').write(s)
print('ok: gamepad (generic layout, mirrored to touch 十字键)')
