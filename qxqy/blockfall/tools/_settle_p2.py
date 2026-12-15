# -*- coding: utf-8 -*-
"""结算改成分两步：每局结束只「记录胜场」（BF_Settle 参数1=0），
玩家按「结算并结束」才真正结算（参数1=1）。

- 遮罩（暂停 / 开局结束）右侧新增次按钮「结算并结束」→ V.settleNow()
- view.setOver(true) 只发记录信号 → V.settleRecord()
- BF_Settle 参数1 语义：0=只记录 / 1=立刻结算（信号定义不用改，还是 6 个整数）

用法（仓库根目录）：python qxqy/blockfall/tools/_settle_p2.py
"""
import io

P = 'qxqy/blockfall/_real_view.lua'
s = io.open(P, encoding='utf-8', newline='').read()

# ---------------------------------------------------------------- 1. 遮罩加「结算并结束」按钮
OLD = '''  -- 主按钮：强调色渐变（上 #2ee6f6 / 下 #1b9ecb）+ 深色文字
  local bw, bh = 156, 46
  local bx, by = BX + (BW - bw) / 2, BY + BH * 0.63
  O.btnA = V.RECT(bx, by, bw, bh / 2, "2ee6f6")
  O.btnB = V.RECT(bx, by + bh / 2, bw, bh / 2, "1b9ecb")
  O.btnTx = V.TEXT(bx, by, bw, bh, "", 18, "04121b", "Middle")
  O.btnHot = V.hot(bx, by, bw, bh, function() V.overlayAction() end)
  O.all = { O.bg, O.title, O.text, O.pressPre, O.pressKey, O.pressPost,
            O.btnA, O.btnB, O.btnTx, O.btnHot }'''
NEW = '''  -- 两个按钮：[继续 / 再来一局] + [结算并结束]
  -- 主按钮：强调色渐变（上 #2ee6f6 / 下 #1b9ecb）+ 深色文字
  local bw, bh, gap2 = 140, 46, 22
  local bx, by = BX + (BW - (bw * 2 + gap2)) / 2, BY + BH * 0.63
  O.btnA = V.RECT(bx, by, bw, bh / 2, "2ee6f6")
  O.btnB = V.RECT(bx, by + bh / 2, bw, bh / 2, "1b9ecb")
  O.btnTx = V.TEXT(bx, by, bw, bh, "", 18, "04121b", "Middle")
  O.btnHot = V.hot(bx, by, bw, bh, function() V.overlayAction() end)
  -- 次按钮：深色底 + 强调色文字 → 手动结算（服务端「结算关卡」，会结束整局）
  local sx = bx + bw + gap2
  O.sBtnA = V.RECT(sx, by, bw, bh / 2, "141a2e")
  O.sBtnB = V.RECT(sx, by + bh / 2, bw, bh / 2, "0e1224")
  O.sBtnTx = V.TEXT(sx, by + 5, bw, bh, "结算并结束", 15, "2ee6f6", "Middle")
  O.sBtnHot = V.hot(sx, by, bw, bh, function() V.settleNow() end)
  O.all = { O.bg, O.title, O.text, O.pressPre, O.pressKey, O.pressPost,
            O.btnA, O.btnB, O.btnTx, O.btnHot,
            O.sBtnA, O.sBtnB, O.sBtnTx, O.sBtnHot }'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# ---------------------------------------------------------------- 2. 显隐同步
OLD = '''  vis(O.btnA, on and not isCd)
  vis(O.btnB, on and not isCd)
  vis(O.btnTx, on and not isCd)
  vis(O.btnHot, on and not isCd)'''
NEW = '''  vis(O.btnA, on and not isCd)
  vis(O.btnB, on and not isCd)
  vis(O.btnTx, on and not isCd)
  vis(O.btnHot, on and not isCd)
  vis(O.sBtnA, on and not isCd)
  vis(O.sBtnB, on and not isCd)
  vis(O.sBtnTx, on and not isCd)
  vis(O.sBtnHot, on and not isCd)'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# ---------------------------------------------------------------- 3. 结算信号：记录 / 立刻结算
OLD = '''-- 结算状态恒为「胜利」：**只要玩过就算胜利**（用户 2026-12-14 要求），不再区分胜负；
-- 玩家之间的区分放到「胜场」（HUD 第 8 行 + 信号第 6 个参数）。
K.SETTLE_RESULT = 1    -- 0=未定 1=胜利 2=失败（官方枚举）

-- 本局结算载荷：{结果, 分数, 消行, 等级, 用时秒, 胜场}（发送与测试共用，纯读）
function V.settlePayload()
  return {
    K.SETTLE_RESULT, math.floor(score or 0), math.floor(lines or 0),
    math.floor(level or 1), math.floor((playMs or 0) / 1000),
    math.floor(V.ui.wins or 0),
  }
end

-- 发结算信号（一局只发一次；没配置节点图时信号无人接收，不会影响对局）
function V.settleSend()
  if not over then return false end
  if V.ui.settledSeq == V.gameSeq then return false end
  V.ui.settledSeq = V.gameSeq
  local p = V.settlePayload()
  local ok = pcall(function()
    local sig = game.ServerSignal("BF_Settle")
    for i = 1, #p do sig:AddInt(p[i]) end
    sig:SendSignal()
  end)
  print("SETTLE send " .. tostring(ok) .. " | " .. table.concat(p, ","))
  return ok
end'''
NEW = '''-- 结算分两步（用户 2026-12-14 要求「先只记录胜场，退出/手动才结算」）：
--   · 每局结束：只发「记录胜场」（参数1 = 0），**不结束关卡**；
--   · 玩家按「结算并结束」：发「立刻结算」（参数1 = 1）→ 服务端遍历玩家设胜利 + 结算关卡。
-- 信号定义不用改，还是 BF_Settle 的 6 个整数，只是参数1 从「结果」变成「动作」。
K.SETTLE_KIND_RECORD = 0   -- 只记录胜场（每局结束自动发）
K.SETTLE_KIND_NOW = 1      -- 立刻结算（手动按钮）

-- 载荷：{动作, 分数, 消行, 等级, 用时秒, 胜场}（发送与测试共用，纯读）
function V.settlePayload(kind)
  return {
    kind or K.SETTLE_KIND_RECORD, math.floor(score or 0), math.floor(lines or 0),
    math.floor(level or 1), math.floor((playMs or 0) / 1000),
    math.floor(V.ui.wins or 0),
  }
end

local function sendSettle(kind)
  local p = V.settlePayload(kind)
  local ok = pcall(function()
    local sig = game.ServerSignal("BF_Settle")
    for i = 1, #p do sig:AddInt(p[i]) end
    sig:SendSignal()
  end)
  print(string.format("SETTLE send kind=%d %s | %s", kind, tostring(ok), table.concat(p, ",")))
  return ok
end

-- 每局结束：只记录胜场（一局一次）
function V.settleRecord()
  if V.ui.recordedSeq == V.gameSeq then return false end
  V.ui.recordedSeq = V.gameSeq
  return sendSettle(K.SETTLE_KIND_RECORD)
end

-- 手动结算：暂停 / 本局结束面板上的「结算并结束」（一局一次）
function V.settleNow()
  if V.ui.settleReq == V.gameSeq then return false end
  V.ui.settleReq = V.gameSeq
  print("SETTLE manual request")
  return sendSettle(K.SETTLE_KIND_NOW)
end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# ---------------------------------------------------------------- 4. setOver：只记录胜场
OLD = '''view.setOver = function(isOver)
  view.over = isOver and true or false
  if isOver then
    V.ui.wins = (V.ui.wins or 0) + 1
    V.settleSend()
  else
    V.ui.settledSeq = nil      -- 新一局（reset 会调 setOver(false)）→ 允许再发一次
  end
end'''
NEW = '''view.setOver = function(isOver)
  view.over = isOver and true or false
  if isOver then
    V.ui.wins = (V.ui.wins or 0) + 1
    V.settleRecord()           -- 只记录胜场，不结束关卡（结算要玩家手动点按钮）
  else
    -- 新一局（reset 会调 setOver(false)）→ 允许再记录 / 再结算一次
    V.ui.recordedSeq, V.ui.settleReq = nil, nil
  end
end'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

# ---------------------------------------------------------------- 5. BF 钩子
OLD = '''  settle = function() return V.settleSend() end,
  settlePayload = function() return V.settlePayload() end,
  settledSeq = function() return V.ui.settledSeq end,'''
NEW = '''  settle = function() return V.settleNow() end,
  settleRecord = function() return V.settleRecord() end,
  settlePayload = function(kind) return V.settlePayload(kind) end,
  wins = function() return V.ui.wins or 0 end,'''
assert s.count(OLD) == 1
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8', newline='\n').write(s)
print('ok: settle split into record / manual')
