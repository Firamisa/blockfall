-- ---------- 7e. 触屏按键布局页：换预设 / 选格子 / 改单格子 / 不重复 ----------
do
  BF.touchPreset(1)
  BF.touchPage()
  check("触屏布局页：能打开", BF.touchScreen() == "touchpage", BF.touchScreen())
  check("十字键：左块 (1,0)=硬降", BF.touchMapAt("L", 1, 0) == "hard", BF.touchMapAt("L", 1, 0))
  check("十字键：左块 (0,1)=左移", BF.touchMapAt("L", 0, 1) == "left", BF.touchMapAt("L", 0, 1))
  check("十字键：右块 (1,2)=逆旋", BF.touchMapAt("R", 1, 2) == "ccw", BF.touchMapAt("R", 1, 2))
  -- 改单个格子
  BF.touchCycle("L", 1, 0, 1)
  local after = BF.touchMapAt("L", 1, 0)
  check("改单格：动作变了", after ~= "hard" and after ~= nil, after)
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

