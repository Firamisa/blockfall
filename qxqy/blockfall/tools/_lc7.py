import io

p = 'qxqy/blockfall/game.lua'
lines = io.open(p, encoding='utf-8', newline='').read().split('\n')

# 定位 7.8 段（1313 起）到 7.5 段（1893 前）
start = next(i for i, ln in enumerate(lines) if ln.startswith('-- ============================================================ 7.8 对手场地'))
end = next(i for i, ln in enumerate(lines) if ln.startswith('-- ============================================================ 7.5 倒计时'))

# 1) 段前加两个前向声明
insert_at = start
lines[insert_at:insert_at] = [
    '',
    '-- 这两个给测试接口用（BF.botForceSpawn / botForceLock），其余辅助函数只在下面的 do 块里活着：',
    '-- 主 chunk 的 200 local 额度很紧，BOT 那十几个 local function 必须收进块作用域。',
    'local botSpawn, botLock',
    'do   -- ==== 7.8 对手场地（块作用域：辅助函数在这里面声明，出去就释放）',
]
end += 5

# 2) local function botSpawn/botLock 改成赋值给前向声明的 local
for i in range(start, end):
    if lines[i].startswith('local function botSpawn('):
        lines[i] = lines[i].replace('local function botSpawn(', 'botSpawn = function(')
        # 找到该函数的 end（顶层缩进 0 的 'end'）
        for j in range(i + 1, end):
            if lines[j] == 'end':
                lines[j] = 'end'
                break
    if lines[i].startswith('local function botLock('):
        lines[i] = lines[i].replace('local function botLock(', 'botLock = function(')
        for j in range(i + 1, end):
            if lines[j] == 'end':
                break

# 3) 段末尾补 end
lines.insert(end, 'end   -- ==== 7.8 结束')

io.open(p, 'w', encoding='utf-8', newline='\n').write('\n'.join(lines))
print('wrapped', start + 1, '..', end)
