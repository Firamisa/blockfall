# -*- coding: utf-8 -*-
"""奇域结算：客户端发 BF_Settle 信号（关卡结算只能由服务端节点图触发）。

- 一局一次，在 view.setOver(true) 时发；
- 载荷：{结果(0未定/1胜利/2失败), 分数, 消行, 等级, 用时秒}，全是整数；
- 结果映射按模式：单人=胜利 / 练习系=未定 / 人机对战=胜负；
- 另暴露 BF.settlePayload / BF.settle 供测试与作者手动触发。

用法（仓库根目录）：python qxqy/blockfall/tools/_settle_p1.py
"""
import io

P = 'qxqy/blockfall/_real_view.lua'
s = io.open(P, encoding='utf-8', newline='').read()

# ---------------------------------------------------------------- 1. 结算发送函数
ANCHOR = '-- ============================================================ 14. 局内存档（设置持久化）'
NEW = '''-- ============================================================ 13.5 奇域结算（关卡结算）
-- 官方规则（查官方文档，见 docs/交接/HANDOFF-20261214-奇域结算.md）：
--   · 关卡结算**只能由服务端节点图触发**：先给每个玩家「设置玩家结算成功状态」（未定/胜利/失败），
--     可选「设置玩家结算排名数值」「设置玩家结算计分板展示数据」，最后「结算关卡」——后者会**立刻
--     结束整局**，并把结果交给外围系统（排行榜 / 竞技段位）；
--   · 结算界面样式、是否启用游戏内排名、排名数值比较方向，都在【关卡设置 → 结算】里配；
--   · 客户端 Lua 没有结算接口，只能发信号 → 本脚本发 `BF_Settle`，节点图照文档 §2 连即可。
K.SETTLE = {
  soloWin = 1,      -- 单人（马拉松 / 大师）顶出：按「胜利」结算（分数进排行榜）
  practice = 0,     -- 练习 / 反噬 / 核弹 / 垃圾训练：未定（不计胜负，只进排名/计分板）
  versusWin = 1,    -- 人机对战：赢
  versusLose = 2,   -- 人机对战：输
}

-- 本局结算载荷：{结果, 分数, 消行, 等级, 用时秒}（发送与测试共用，纯读）
function V.settlePayload()
  local result
  if versusMode() then
    result = (vsResult == "win") and K.SETTLE.versusWin or K.SETTLE.versusLose
  elseif practiceMode() or soloBackfireMode() or soloNukeMode() or garbageTrainMode() then
    result = K.SETTLE.practice
  else
    result = K.SETTLE.soloWin
  end
  return {
    result, math.floor(score or 0), math.floor(lines or 0), math.floor(level or 1),
    math.floor((playMs or 0) / 1000),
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
end

'''
assert s.count(ANCHOR) == 1
s = s.replace(ANCHOR, NEW + ANCHOR)

# ---------------------------------------------------------------- 2. BF 钩子
OLD = '  touchGeo = function() return V.touchGeo(V.touchActive()) end,'
NEW2 = ('  touchGeo = function() return V.touchGeo(V.touchActive()) end,\n'
        '  -- 奇域结算（测试/作者手动触发）\n'
        '  settle = function() return V.settleSend() end,\n'
        '  settlePayload = function() return V.settlePayload() end,\n'
        '  settledSeq = function() return V.ui.settledSeq end,')
assert s.count(OLD) == 1
s = s.replace(OLD, NEW2)

io.open(P, 'w', encoding='utf-8', newline='\n').write(s)
print('ok: settlement signal (BF_Settle)')
