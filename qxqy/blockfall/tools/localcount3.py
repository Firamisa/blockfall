import io
import re
import sys

path = sys.argv[1] if len(sys.argv) > 1 else 'qxqy/blockfall/blockfall-real.lua'
src = io.open(path, encoding='utf-8', newline='').read()

# 去掉注释与字符串，避免误判关键字
out = []
i, n = 0, len(src)
while i < n:
    if src.startswith('--[[', i):
        j = src.find(']]', i)
        i = (j + 2) if j != -1 else n
        continue
    if src.startswith('--', i):
        j = src.find('\n', i)
        i = j if j != -1 else n
        continue
    ch = src[i]
    if ch in '"\'':
        q = ch
        i += 1
        while i < n:
            if src[i] == '\\':
                i += 2
                continue
            if src[i] == q:
                i += 1
                break
            i += 1
        out.append('')
        continue
    if src.startswith('[[', i):
        j = src.find(']]', i)
        i = (j + 2) if j != -1 else n
        out.append('')
        continue
    out.append(ch)
    i += 1
code = ''.join(out)

# 作用域栈：func 帧 = 新函数（local 不计入外层）；block 帧 = do/then/repeat
frames = [{'kind': 'func', 'locals': 0, 'line': 1}]   # 主 chunk
max_live = 0
max_line = 0


def live_count():
    # 从栈顶向下累加到最近的 func 帧（含）
    total = 0
    for f in reversed(frames):
        total += f['locals']
        if f['kind'] == 'func':
            break
    return total


tok = re.compile(r'\b(function|do|then|repeat|until|end|local)\b')
line_no = 1
pos = 0
for m in tok.finditer(code):
    line_no += code.count('\n', pos, m.start())
    pos = m.start()
    t = m.group(1)
    if t == 'function':
        frames.append({'kind': 'func', 'locals': 0, 'line': line_no})
    elif t in ('do', 'then', 'repeat'):
        frames.append({'kind': 'block', 'locals': 0, 'line': line_no})
    elif t in ('end', 'until'):
        if len(frames) > 1:
            frames.pop()
    elif t == 'local':
        tail = code[m.end():m.end() + 240]
        head = tail.split('=')[0].split('\n')[0]
        if tail.lstrip().startswith('function'):
            cnt = 1
        else:
            cnt = 0
            for piece in head.split(','):
                piece = piece.strip().split('(')[0].strip()
                if re.match(r'^[A-Za-z_][A-Za-z0-9_]*$', piece):
                    cnt += 1
            if cnt == 0:
                cnt = 1
        frames[-1]['locals'] += cnt
        lv = live_count()
        if lv > max_live:
            max_live, max_line = lv, line_no

print('scope-aware max live locals =', max_live, 'at line', max_line)
print('main chunk locals at EOF =', frames[0]['locals'] if frames else -1)
