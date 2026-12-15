# -*- coding: utf-8 -*-
"""生成 tests/_skin_shot.lua（描边皮肤的视觉自检脚本），基于 _warn_shot.lua 的 mock。

用法：python qxqy/blockfall/tools/_mk_skin_shot.py
"""
import io

src = 'qxqy/blockfall/tests/_warn_shot.lua'
dst = 'qxqy/blockfall/tests/_skin_shot.lua'
s = io.open(src, encoding='utf-8').read()
head = s[:s.index('local BF = _G.BF')]
head = head.replace(
    '-- 把「垃圾行抬升预览 / 方块阻挡预警」在真机脚本里的**实际控件**导出来，',
    '-- 把「描边皮肤」在真机脚本里的**实际控件**导出来，')
body = '''local BF = _G.BF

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
print(table.concat(out, "\\n"))
print("DUMP END " .. #out)
'''
io.open(dst, 'w', encoding='utf-8', newline='\n').write(head + body)
print('wrote ' + dst)
