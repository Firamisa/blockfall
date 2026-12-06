# DeepSeek-Zero policy 训练 v2：Quad teacher + 固定垃圾数据（listwise softmax，ReLU MLP）。
import json, random, numpy as np, torch
from collections import defaultdict

FILES = ['_debug/bot-opt/teacher-quad-garbage.jsonl']
rows = []
for f in FILES:
    rows += [json.loads(x) for x in open(f, encoding='utf-8') if x.strip()]
g = defaultdict(list)
for r in rows:
    g[r['sid']].append(r)
g = {s: rs for s, rs in g.items() if any(r['label'] == 1 for r in rs)}
ids = list(g.keys())
train_ids = [s for s in ids if int(s.split(':')[0]) <= 7]
val_ids = [s for s in ids if int(s.split(':')[0]) > 7]
D = len(rows[0]['f'])
allf = np.array([r['f'] for r in rows], dtype=np.float32)
mean = allf.mean(0); std = allf.std(0); std[std < 1e-8] = 1
del allf
print('groups', len(ids), 'train', len(train_ids), 'val', len(val_ids), 'D', D, flush=True)

# 每个 state 采样：teacher 正样本 + 最多 48 个负样本（训练用；验证仍用全量）
rnd = random.Random(1)
train_sets = {}
for s in train_ids:
    rs = g[s]
    pos = [i for i, r in enumerate(rs) if r['label'] == 1][0]
    neg = [i for i in range(len(rs)) if i != pos]
    rnd.shuffle(neg)
    keep = [pos] + neg[:48]
    train_sets[s] = keep
K = 49

def pack(sid_list, sets=None):
    B = len(sid_list)
    X = np.zeros((B, K, D), dtype=np.float32)
    T = np.zeros((B, K), dtype=np.float32); M = np.zeros((B, K), dtype=np.float32)
    for bi, sid in enumerate(sid_list):
        rs = g[sid]
        keep = sets[sid] if sets is not None else list(range(min(K, len(rs))))
        for j, idx in enumerate(keep):
            X[bi, j] = (np.array(rs[idx]['f'], dtype=np.float32) - mean) / std
            M[bi, j] = 1
        # 正样本位置
        pos_in = [j for j, idx in enumerate(keep) if rs[idx]['label'] == 1][0]
        T[bi, pos_in] = 1
    return torch.from_numpy(X), torch.from_numpy(T), torch.from_numpy(M)

class Net(torch.nn.Module):
    def __init__(self, h=512):
        super().__init__()
        self.net = torch.nn.Sequential(torch.nn.Linear(D, h), torch.nn.ReLU(),
                                       torch.nn.Linear(h, h // 2), torch.nn.ReLU(),
                                       torch.nn.Linear(h // 2, 1))
    def forward(self, x):
        return self.net(x).squeeze(-1)

def eval_full(m, idlist, limit=200):
    m.eval(); top1 = top3 = n = 0
    with torch.no_grad():
        for sid in idlist[:limit]:
            rs = g[sid]; K2 = len(rs)
            X = np.zeros((1, K2, D), dtype=np.float32)
            for j, r in enumerate(rs):
                X[0, j] = (np.array(r['f'], dtype=np.float32) - mean) / std
            sc = m(torch.from_numpy(X).cuda())[0].cpu().numpy()
            pos = int(np.argmax(sc)); lab = [j for j, r in enumerate(rs) if r['label'] == 1][0]
            n += 1; top1 += pos == lab; top3 += abs(pos - lab) < 3
    m.train()
    return {'n': n, 'top1': round(top1 / max(1, n), 4)}

torch.manual_seed(1)
m = Net().cuda()
opt = torch.optim.Adam(m.parameters(), lr=1e-3)
steps = 2000; bs = 16
order = train_ids * ((steps * bs) // len(train_ids) + 2)
random.Random(2).shuffle(order)
for step in range(1, steps + 1):
    idb = order[(step - 1) * bs: step * bs]
    X, T, M = pack(idb, train_sets); X = X.cuda(); T = T.cuda(); M = M.cuda()
    logits = m(X).masked_fill(M == 0, -1e9)
    loss = -(T * torch.log_softmax(logits, 1)).sum(1).mean()
    opt.zero_grad(); loss.backward(); opt.step()
    if step % 200 == 0:
        print('step', step, 'loss', round(float(loss), 4), flush=True)

val = eval_full(m, val_ids, limit=120)
sd = {k: v.detach().cpu().numpy().tolist() for k, v in m.state_dict().items()}
out = '_debug/bot-opt/policy-quad-garbage.json'
json.dump({'mean': mean.tolist(), 'std': std.tolist(), 'weights': sd, 'D': D,
           'train_groups': len(train_ids), 'val_groups': len(val_ids), 'val_full': val}, open(out, 'w'))
torch.save({'state_dict': m.state_dict(), 'mean': mean.tolist(), 'std': std.tolist()},
           '_debug/bot-opt/policy-quad-garbage.pt')
print('saved', out, 'val_full', val, flush=True)
