import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) planBegin 时也重置「用了几帧」
old1 = '''        Bot.stepped = true
        Bot.stepFrames = 0
        Bot.stepsPerFrame = Bot.stepsPerFrame or 8'''
new1 = '''        Bot.stepped = true
        Bot.stepFrames = 0        -- 一共推进了多少个分片
        Bot.planFramesUsed = 0    -- 一共占了多少帧（自适应用）
        Bot.stepsPerFrame = Bot.stepsPerFrame or 8'''
assert s.count(old1) == 1
s = s.replace(old1, new1)

# 2) 每帧推进后累加帧数
old2 = '''        if more == false then done = true; break end
      end
'''
new2 = '''        if more == false then done = true; break end
      end
      Bot.planFramesUsed = (Bot.planFramesUsed or 0) + 1
'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

# 3) 收尾时用帧数而不是步数
old3 = '''        local frames = Bot.stepFrames or 1'''
new3 = '''        local frames = Bot.planFramesUsed or 1'''
assert s.count(old3) == 1
s = s.replace(old3, new3)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
