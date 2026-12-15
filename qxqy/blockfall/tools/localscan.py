import io
import re
import sys

path = sys.argv[1] if len(sys.argv) > 1 else 'qxqy/blockfall/blockfall-real.lua'
lines = io.open(path, encoding='utf-8', newline='').read().split('\n')

decls = []   # (line_idx, [names], kind)
for i, ln in enumerate(lines):
    m = re.match(r'^local\s+(function\s+)?', ln)
    if not m:
        continue
    kind = 'func' if m.group(1) else 'var'
    body = re.sub(r'^local\s+(function\s+)?', '', ln).split('=')[0]
    names = [x.strip() for x in body.split(',') if re.match(r'^[A-Za-z_][A-Za-z0-9_]*$', x.strip())]
    if not names:
        names = [ln.strip()]
    decls.append((i, names, kind))

total = sum(len(n) for _, n, _ in decls)
print('chunk-level names:', total, 'decl lines:', len(decls))

# 每个名字的引用行
for idx, names, kind in decls:
    for nm in names:
        if not re.match(r'^[A-Za-z_][A-Za-z0-9_]*$', nm):
            continue
        pat = re.compile(r'\b' + re.escape(nm) + r'\b')
        refs = [j for j in range(idx, len(lines)) if pat.search(lines[j]) and j != idx]
        lo = min(refs) if refs else idx
        hi = max(refs) if refs else idx
        span = hi - idx
        print(f'{idx+1:5d} {kind:4s} {nm:28s} refs={len(refs):3d} span={span:5d} last_ref_line={hi+1}')
