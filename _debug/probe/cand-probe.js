(() => {
  const ROWS = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","#........#","###....###"];
  const b = [];
  for(let r = 0; r < TOT; r++){
    const row = new Array(COLS).fill(0);
    const line = ROWS[r] || "";
    for(let c = 0; c < COLS; c++){ const ch = line[c]; if(ch && ch !== ".") row[c] = 1; }
    b.push(row);
  }
  try{ botAOnly = true; }catch(e){}
  const outs = {};
  /* ① 直接调 botPlanActions（它会自己选井列、设目标） */
  let plan = null, err = null;
  try{
    plan = botPlanActions({
      board: b.map(function(r){ return r.slice(); }),
      cur: { type: "I", rot: 0, x: 3, y: BUF },
      next: ["S","Z","O","L","J"], hold: null, canHold: true, __side: "A", pieces: 3
    });
  }catch(e){ err = String(e); }
  outs.plan = plan;
  outs.err = err;
  outs.state = { well: (typeof botWellCol === "number" ? botWellCol : null),
                goal: (typeof botGoal !== "undefined" ? botGoal : null),
                aOnly: (typeof botAOnly !== "undefined" ? botAOnly : null),
                banOn: BOT_NO_ORD_HARD, maxH: BOT_NO_ORD_MAXH };
  /* ② 再看候选（此时状态已初始化） */
  try{
    const hs = botHoleState(b);
    const cands = botCandidates(b, "I", null, false, hs);
    outs.n = cands.length;
    outs.ord = cands.filter(c => (c.sim.lines|0) > 0 && (c.sim.lines|0) < 4)
                     .map(c => ({ rot: c.rot, x: c.x, lines: c.sim.lines|0, score: Math.round(c.sim.score) }));
    outs.top = cands.slice(0, 4).map(c => ({ rot: c.rot, x: c.x, lines: c.sim.lines|0, score: Math.round(c.sim.score) }));
    outs.wellCands = cands.filter(function(c){
      const cells = occupied("I", c.rot, c.x, c.y);
      let same = true;
      for(let k=0;k<cells.length;k++) if(cells[k][0] !== cells[0][0]) same = false;
      return same && c.rot !== 0;
    }).map(c => ({ rot: c.rot, x: c.x, col: occupied("I", c.rot, c.x, c.y)[0][0], score: Math.round(c.sim.score) }));
  }catch(e){ outs.candErr = String(e); }
  return JSON.stringify(outs);
})()