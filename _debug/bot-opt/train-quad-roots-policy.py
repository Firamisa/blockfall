# DeepSeek-Zero policy 训练 v3：蒸馏 DeepSeek-Quad 的根候选评分排名（软目标 exp(-rank/1.5)）。
import json, random, numpy as np, torch
from collections import defaultdict

FILES = ['_debug/bot-opt/teacher-quad-roots.jsonl']
rows = []
for f in FILES:
    rows += [json.loads(x) for x in open(f, encoding='utf-8') if x.strip()]
g = defaultdict(list)
for r in rows:
    g[r['sid']].append(r)
for s in g:
    g[s].sort(key=lambda r: r['rank'])
ids = list(g.keys())
train_ids = [s for s in ids if int(s.split(':')[0]) <= 7]
val_ids = [s for s in ids if int(s.split(':')[0]) > 7]
D = len(rows[0]['f'])
allf = np.array([r['f'] for r in rows], dtype=np.float32)
mean = allf.mean(0); std = allf.std(0); std[std < 1e-8] = 1
del allf
K = max(len(g[s]) for s in ids)
print('groups', len(ids), 'train', len(train_ids), 'val', len(val_ids), 'D', D, 'K', K, 'rows', len(rows), flush=True)

def soft_target(n):
    w = np.exp(-np.arange(n) / 1.5)
    return (w / w.sum()).astype(np.float32)

def batch(idlist):
    B = len(idlist)
    X = np.zeros((B, K, D), dtype=np.float32)
    T = np.zeros((B, K), dtype=np.float32); M = np.zeros((B, K), dtype=np.float32)
    for bi, sid in enumerate(idlist):
        rs = g[sid]
        for j, r in enumerate(rs):
            X[bi, j] = (np.array(r['f'], dtype=np.float32) - mean) / std
            M[bi, j] = 1
        T[bi, :len(rs)] = soft_target(len(rs))
    return torch.from_numpy(X), torch.from_numpy(T), torch.from_numpy(M)

class Net(torch.nn.Module):
    def __init__(self, h=512):
        super().__init__()
        self.net = torch.nn.Sequential(torch.nn.Linear(D, h), torch.nn.ReLU(),
                                       torch.nn.Linear(h, h // 2), torch.nn.ReLU(),
                                       torch.nn.Linear(h // 2, 1))
    def forward(self, x):
        return self.net(x).squeeze(-1)

def eval_full(m, idlist, limit=150):
    m.eval(); top1 = top3 = n = 0
    with torch.no_grad():
        for sid in idlist[:limit]:
            rs = g[sid]; K2 = len(rs)
            X = np.zeros((1, K2, D), dtype=np.float32)
            for j, r in enumerate(rs):
                X[0, j] = (np.array(r['f'], dtype=np.float32) - mean) / std
            sc = m(torch.from_numpy(X).cuda())[0].cpu().numpy()
            order = list(np.argsort(-sc))
            pos = order.index(0)   # rank0 是 teacher 最优
            n += 1; top1 += pos == 0; top3 += pos < 3
    m.train()
    return {'n': n, 'top1': round(top1 / max(1, n), 4), 'top3': round(top3 / max(1, n), 4)}

torch.manual_seed(1)
m = Net().cuda()
opt = torch.optim.Adam(m.parameters(), lr=1e-3)
steps = 2000; bs = 16
order = train_ids * ((steps * bs) // len(train_ids) + 2)
random.Random(2).shuffle(order)
for step in range(1, steps + 1):
    idb = order[(step - 1) * bs: step * bs]
    X, T, M = batch(idb); X = X.cuda(); T = T.cuda(); M = M.cuda()
    logits = m(X).masked_fill(M == 0, -1e9)
    loss = -(T * torch.log_softmax(logits, 1)).sum(1).mean()
    opt.zero_grad(); loss.backward(); opt.step()
    if step % 200 == 0:
        print('step', step, 'loss', round(float(loss), 4), flush=True)

val = eval_full(m, val_ids, limit=150)
sd = {k: v.detach().cpu().numpy().tolist() for k, v in m.state_dict().items()}
out = '_debug/bot-opt/policy-quad-roots.json'
json.dump({'mean': mean.tolist(), 'std': std.tolist(), 'weights': sd, 'D': D,
           'train_groups': len(train_ids), 'val_groups': len(val_ids), 'val_full': val}, open(out, 'w'))
torch.save({'state_dict': m.state_dict(), 'mean': mean.tolist(), 'std': std.tolist()},
           '_debug/bot-opt/policy-quad-roots.pt')
print('saved', out, 'val_full', val, flush=True)
