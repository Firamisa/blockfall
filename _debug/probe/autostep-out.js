(() => {
  const a = window.__auto || { done: true, err: "no-auto" };
  return JSON.stringify({
    done: a.done, pieces: a.at, at: a.at, quads: a.quads, ordinary: a.ordinary,
    holes: a.holes, holeCols: a.holeCols, well: a.well, fail: a.fail,
    steps: a.steps, ms: a.ms, timeouts: a.timeouts || 0, cfg: a.cfg,
    appliedAt: (window.__appliedAtPieces !== undefined ? window.__appliedAtPieces : "?"),
    goal: a.goal, plan: a.plan, piece: a.piece, mw: a.mw, iDec: a.iDec, history: a.history, last: a.last,
    firstFail: a.firstFail || null,
    spin: (typeof vsStats !== "undefined" ? (vsStats.P.spin | 0) : -1),
    b2b: (typeof vsStats !== "undefined" ? (function(){ try{ return b2bChain|0; }catch(e){ return -1; } })() : -1),
    sig: a.sig || [],
    traces: a.traces, board: a.board
  });
})()
