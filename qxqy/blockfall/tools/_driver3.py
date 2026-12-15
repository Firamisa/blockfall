import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

old = '''      local done = false
      local nSteps = 0
      local budget = Bot.stepsPerFrame or 8
      while nSteps < budget do'''
new = '''      local done = false
      local nSteps = 0
      local budget = Bot.stepsPerFrame or 8
      -- 迟滞：一个计划已经占了很多帧还没算完（首块 / 刚换规划器），本帧临时多给 8 倍，
      -- 否则 hydrogen 这种「一片 = 一个落点、单块 4000 片」的第一块要算上百帧（对手像冻住）。
      if (Bot.planFramesUsed or 0) > 40 then budget = math.min(4096, budget * 8) end
      while nSteps < budget do'''
assert s.count(old) == 1
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
