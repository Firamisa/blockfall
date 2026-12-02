/* 探针：把前 N 块的「队列 + 盘面 + BOT 的动作序列」带回来，用来看开局每一块到底怎么走的 */
(() => {
  const rec = window.__auto || {};
  const sig = (rec.sig || []).slice(-12).map(s => ({ p: s.p, q: s.q, wc: s.wc, h: s.h }));
  const traces = window.__botTraces || [];
  return JSON.stringify({
    done: !!rec.done, pieces: rec.pieces | 0, firstFail: rec.firstFail || null,
    sig: sig,
    traces: traces.slice(0, 10).map(t => ({ type: t.type, acts: t.acts, side: t.side }))
  });
})()
