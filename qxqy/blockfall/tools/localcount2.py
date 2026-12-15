import io
import re
import sys

path = sys.argv[1] if len(sys.argv) > 1 else 'qxqy/blockfall/blockfall-real.lua'
lines = io.open(path, encoding='utf-8', newline='').read().split('\n')

decls = []
for i, ln in enumerate(lines):
    m = re.match(r'^local\s+(function\s+)?', ln)
    if not m:
        continue
    is_func = bool(m.group(1))
    rest = re.sub(r'^local\s+(function\s+)?', '', ln)
    if is_func:
        nm = rest.split('(')[0].strip()
        names = [nm] if re.match(r'^[A-Za-z_][A-Za-z0-9_]*$', nm) else []
        kind = 'func'
    else:
        head = rest.split('=')[0]
        names = []
        for piece in head.split(','):
            piece = piece.strip().split('(')[0].strip()
            if re.match(r'^[A-Za-z_][A-Za-z0-9_]*$', piece):
                names.append(piece)
        kind = 'var'
    decls.append((i, names, kind))

total = sum(len(n) for _, n, _ in decls)
print('chunk-level names (精确) =', total)
cum = 0
for idx, names, kind in decls:
    cum += len(names)
    if cum > 185:
        print('超过 185 处：line', idx + 1, names)
