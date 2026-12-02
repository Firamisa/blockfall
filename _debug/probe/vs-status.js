(() => {
  const A = (typeof vsStats !== "undefined") ? vsStats.P : null;
  const B = (typeof vsStats !== "undefined") ? vsStats.B : null;
  const d = (window.__lab && window.__lab.debug) ? window.__lab.debug() : {};
  const recs = (window.__playLog || []).map((r, i) => ({
    i: i + 1, t: r.type, ln: r.lines | 0, sp: r.spin || "",
    g: r.goal || null, w: r.well, ch: r.choice || null,
    p: (r.plan || []).join(" ").slice(0, 30),
    b2b: r.b2b ? 1 : 0, c: r.combo | 0
  }));
  return JSON.stringify({
    mode: (typeof tune !== "undefined") ? tune.mode : null,
    over: (typeof over !== "undefined") ? !!over : null,
    running: (typeof running !== "undefined") ? !!running : null,
    a: A ? { pieces: A.pieces, lines: A.lines, clear: A.clear, atk: A.atk, taken: A.taken, maxH: A.maxH } : null,
    b: B ? { pieces: B.pieces, lines: B.lines, clear: B.clear, atk: B.atk, taken: B.taken, maxH: B.maxH } : null,
    well: d.wxA ? d.wxA.well : null,
    goal: d.wxA ? d.wxA.goal : null,
    plan: (d.plan || []).slice(0, 8),
    boardA: (d.boardA || []).slice(20),
    log: recs
  });
})()
