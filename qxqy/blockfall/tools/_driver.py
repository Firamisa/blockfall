import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

start = s.index('      -- 每帧推进 1 片')
end = s.index('      if done then', start)
new_block = '''      -- 每帧推进「自适应片数」：不同规划器单片成本差很多
      -- （quad 一片 = 一个父节点；hydrogen 一片 = 一个落点，片数 1400~5200）。
      -- 按「一块计划用了几帧」自动调：太多帧就加倍，太少就减半。不依赖 os.clock。
      if not Bot.stepped then
        f.planBegin(botMakeState())
        Bot.stepped = true
        Bot.stepFrames = 0
        Bot.stepsPerFrame = Bot.stepsPerFrame or 8
      end
      local done = false
      local nSteps = 0
      local budget = Bot.stepsPerFrame or 8
      while nSteps < budget do
        local more = f.planStep()
        nSteps = nSteps + 1
        Bot.stepFrames = (Bot.stepFrames or 0) + 1
        if more == false then done = true; break end
      end
'''
s = s[:start] + new_block + s[end:]

old_done = '''      if done then
        Bot.stepped = nil
        local plan = f.planResult()
        if type(plan) ~= "table" or #plan == 0 then plan = { "hard" } end
        Bot.plan, Bot.planIdx = plan, 1
        local ms = hasClock and ((os.clock() * 1000) - (Bot.stepStart or 0)) or 0
        Bot.planMsMax = math.max(Bot.planMsMax or 0, ms)
        Bot.planMsSum = (Bot.planMsSum or 0) + ms
        Bot.planN = (Bot.planN or 0) + 1
        print(string.format("PLAN %s 分层 %d 片 / 共 %.1fms (max %.1f / avg %.1f)",
          tostring(Bot.kind), Bot.stepFrames or 0, ms, Bot.planMsMax, Bot.planMsSum / Bot.planN))
'''
new_done = '''      if done then
        local frames = Bot.stepFrames or 1
        if frames > 20 then
          Bot.stepsPerFrame = math.min(4096, budget * 2)
        elseif frames < 6 and budget > 4 then
          Bot.stepsPerFrame = math.max(4, math.floor(budget / 2))
        end
        Bot.stepped = nil
        local plan = f.planResult()
        if type(plan) ~= "table" or #plan == 0 then plan = { "hard" } end
        Bot.plan, Bot.planIdx = plan, 1
        Bot.planN = (Bot.planN or 0) + 1
        Bot.planMaxFrames = math.max(Bot.planMaxFrames or 0, frames)
        print(string.format("PLAN %s 分层 %d 片 / %d 帧（每帧 %d 片，最慢 %d 帧）",
          tostring(Bot.kind), Bot.stepFrames or 0, frames, budget, Bot.planMaxFrames))
'''
assert s.count(old_done) == 1, s.count(old_done)
s = s.replace(old_done, new_done)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
