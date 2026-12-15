# -*- coding: utf-8 -*-
"""设置项两处调整（用户 2026-12-14）：
  ① 防误硬降：由「开/关」改成「窗口时间（ms）」，0ms = 关闭；
  ② 预输入：拆成「预旋转」和「预暂存」两项，各自 关闭 / 点击 / 按住。

用法（仓库根目录）：python qxqy/blockfall/tools/_tune_p1.py
"""
import io

G = 'qxqy/blockfall/game.lua'
V = 'qxqy/blockfall/_real_view.lua'

# ================================================================ game.lua
g = io.open(G, encoding='utf-8', newline='').read()

# （tune 默认值那两行已单独改过：preRotate/preHold 已存在）

OLD = '''if not force and tune.hardGuard and (playMs - lastAutoLockAt) < tune.hardGuardMs then return end'''
NEW = '''-- 防误硬降改成窗口时间：0ms = 关闭（原来还有一个 hardGuard 开关，现在只看时间）
  local hgMs = tonumber(tune.hardGuardMs) or 0
  if not force and hgMs > 0 and (playMs - lastAutoLockAt) < hgMs then return end'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

OLD = '''local function preMode()
  local m = tune.preMode
  if m ~= "off" and m ~= "hold" and m ~= "click" then m = "click" end
  return m
end'''
NEW = '''-- which = "rotate"（cw/ccw）或 "hold"（暂存）；两项独立设置
local function preMode(which)
  local m = (which == "hold") and tune.preHold or tune.preRotate
  if m ~= "off" and m ~= "hold" and m ~= "click" then m = "click" end
  return m
end
local function preModeOf(kind)
  return preMode((kind == "hold") and "hold" or "rotate")
end'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# pressPre：按 kind 取各自的模式
OLD = '''  local mode = preMode()
  if mode == "off" then return false end'''
NEW = '''  local mode = preModeOf(kind)
  if mode == "off" then return false end'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# releasePre
OLD = '''  if preMode() ~= "hold" then return end
  if kind == "cw" then pre.cw = false'''
NEW = '''  if preModeOf(kind) ~= "hold" then return end
  if kind == "cw" then pre.cw = false'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# capturePreOnLock：旋转看 rotate 模式、暂存看 hold 模式
OLD = '''capturePreOnLock = function()
  if preMode() ~= "hold" then return end
  if phys.cw then pre.cw = true; pre.lastDir = 1 end
  if phys.ccw then pre.ccw = true; pre.lastDir = -1 end
  if phys.hold then pre.hold = true end
end'''
NEW = '''capturePreOnLock = function()
  if preMode("rotate") == "hold" then
    if phys.cw then pre.cw = true; pre.lastDir = 1 end
    if phys.ccw then pre.ccw = true; pre.lastDir = -1 end
  end
  if preMode("hold") == "hold" and phys.hold then pre.hold = true end
end'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# resolvePreInput
OLD = '''  local wantHold = pre.hold and preMode() ~= "off"
  local dir = 0
  if preMode() ~= "off" then'''
NEW = '''  local wantHold = pre.hold and preMode("hold") ~= "off"
  local dir = 0
  if preMode("rotate") ~= "off" then'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

# spawnFirstWithPre
OLD = '''  local rotOn = preMode() ~= "off"'''
NEW = '''  local rotOn = preMode("rotate") ~= "off"'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

OLD = '''  local holdOn = pre.hold and preMode() ~= "off"
  preClear()
  if holdOn then'''
NEW = '''  local holdOn = pre.hold and preMode("hold") ~= "off"
  preClear()
  if holdOn then'''
assert g.count(OLD) == 1
g = g.replace(OLD, NEW)

io.open(G, 'w', encoding='utf-8', newline='\n').write(g)

# ================================================================ _real_view.lua
s = io.open(V, encoding='utf-8', newline='').read()

# 设置行：防误硬降改成时间；预输入拆两项
OLD = '''  { key = "hardGuard", label = "防误硬降", bool = true },'''
NEW = '''  { key = "hardGuardMs", label = "防误硬降窗口", minf = 0, maxf = 12 },'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

OLD = '''  { key = "preMode", label = "预输入方式", opts = { "关闭", "点击", "按住" } },'''
NEW = '''  { key = "preRotate", label = "预旋转", opts = { "关闭", "点击", "按住" } },
  { key = "preHold", label = "预暂存", opts = { "关闭", "点击", "按住" } },'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 显示：防误硬降窗口为 0 时显示「关」
OLD = '''      else
        local src = (r.key == "lock") and (V.ui.lockSlider or tune.lock) or tune[r.key]
        local f = V.framesOf(src)
        val = string.format("%d 帧 · %dms", f, math.floor(f * V.FRAME_MS + 0.5))
      end'''
NEW = '''      else
        local src = (r.key == "lock") and (V.ui.lockSlider or tune.lock) or tune[r.key]
        local f = V.framesOf(src)
        if r.key == "hardGuardMs" and (tonumber(tune.hardGuardMs) or 0) <= 0 then
          val = "关闭（0ms）"
        else
          val = string.format("%d 帧 · %dms", f, math.floor(f * V.FRAME_MS + 0.5))
        end
      end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 保存：guard 字段写「窗口 > 0」，pre 字段写预旋转（预暂存不进 12 字段协议）
OLD = '''    tune.ghost and 1 or 0, tune.hardGuard and 1 or 0, V.ui.preset or 1,
    V.preIdx(), math.floor(tune.bfCap or 14),'''
NEW = '''    tune.ghost and 1 or 0, ((tonumber(tune.hardGuardMs) or 0) > 0) and 1 or 0, V.ui.preset or 1,
    V.preIdx("rotate"), math.floor(tune.bfCap or 14),'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

OLD = '''function V.preIdx()
  local m = tune.preMode or "click"
  for i = 1, #V.PRE_ORDER do if V.PRE_ORDER[i] == m then return i end end
  return 2
end'''
NEW = '''function V.preIdx(which)
  local m = ((which == "hold") and tune.preHold or tune.preRotate) or "click"
  for i = 1, #V.PRE_ORDER do if V.PRE_ORDER[i] == m then return i end end
  return 2
end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 读档：guard → 窗口；preMode 旧字段同步到两项
OLD = '''  if s.hardGuard ~= nil then tune.hardGuard = s.hardGuard and true or false end
  if s.preMode then tune.preMode = s.preMode end'''
NEW = '''  if s.hardGuard ~= nil then
    tune.hardGuard = s.hardGuard and true or false
    if not tune.hardGuard then tune.hardGuardMs = 0 end     -- 旧存档里「关」= 窗口 0ms
  end
  if s.hardGuardMs then tune.hardGuardMs = s.hardGuardMs end
  if s.preRotate then tune.preRotate = s.preRotate end
  if s.preHold then tune.preHold = s.preHold end
  if s.preMode then          -- 旧存档只有一个预输入开关：两项都继承
    tune.preRotate, tune.preHold = s.preMode, s.preMode
    tune.preMode = nil
  end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 导出脚本
OLD = '''    "clearWait = %d, ghost = %s, hardGuard = %s, preset = %d, preMode = \\"%s\\", bfCap = %d }",
    V.framesOf(tune.das), V.framesOf(tune.arr), V.framesOf(tune.sdf),
    V.framesOf(V.ui.lockSlider or tune.lock), math.floor(tune.resets or 0),
    V.framesOf(tune.spawnWait), V.framesOf(tune.clearWait),
    tune.ghost and "true" or "false", tune.hardGuard and "true" or "false",
    V.ui.preset or 1, tune.preMode or "click", math.floor(tune.bfCap or 14))'''
NEW = '''    "clearWait = %d, ghost = %s, hardGuardMs = %d, preset = %d, preRotate = \\"%s\\", preHold = \\"%s\\", bfCap = %d }",
    V.framesOf(tune.das), V.framesOf(tune.arr), V.framesOf(tune.sdf),
    V.framesOf(V.ui.lockSlider or tune.lock), math.floor(tune.resets or 0),
    V.framesOf(tune.spawnWait), V.framesOf(tune.clearWait),
    tune.ghost and "true" or "false", math.floor(tonumber(tune.hardGuardMs) or 0),
    V.ui.preset or 1, tune.preRotate or "click", tune.preHold or "click",
    math.floor(tune.bfCap or 14))'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 节点图存档读取路径（got[9] = guard、got[11] = pre）
OLD = '''  if got[9] ~= nil then tune.hardGuard = (got[9] ~= 0)'''
NEW = '''  if got[9] ~= nil then
    tune.hardGuard = (got[9] ~= 0)
    tune.hardGuardMs = tune.hardGuard and 50 or 0        -- 节点图只存开/关 → 映射成 50ms / 0ms
  end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

OLD = '''    tune.preMode = V.PRE_ORDER[math.floor(got[11])]'''
NEW = '''    local pm = V.PRE_ORDER[math.floor(got[11])]
    tune.preRotate, tune.preHold = pm, pm'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# 设置页行距：16 行（防误硬降 + 预旋转 + 预暂存）
OLD = '''    -- 15 行（含方块描边 / 垃圾行描边）压到 202..678，按钮在 744
    local y = 202 + (i - 1) * 34'''
NEW = '''    -- 16 行（防误硬降窗口 / 预旋转 / 预暂存 / 描边两项）压到 202..682，按钮在 744
    local y = 202 + (i - 1) * 32'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

io.open(V, 'w', encoding='utf-8', newline='\n').write(s)
print('ok: hardGuardMs window + preRotate/preHold split')
