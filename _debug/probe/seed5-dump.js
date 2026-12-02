/* 探针：把 autostep 记录下来的每块盘面快照（最后 8 个）带回来，用来看开局怎么堆的 */
(() => {
  const rec = window.__auto || {};
  const hist = (rec.history || []).map(h => ({ p: h.p, well: h.well, rows: h.rows }));
  return JSON.stringify({ done: !!rec.done, pieces: rec.pieces | 0, firstFail: rec.firstFail || null, hist: hist });
})()
