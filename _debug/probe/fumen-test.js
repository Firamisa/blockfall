(() => {
  const ROWS = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","OOS....ZZ.","OOSSS...ZZ","JJJSSS.TLL","OOJZSS.TTL","OOZZSS.TTL","LSZZZS.TTT"];
  const b = [];
  for(let r = 0; r < TOT; r++){
    const row = new Array(COLS).fill(0);
    const line = ROWS[r] || "";
    for(let c = 0; c < COLS; c++){
      const ch = line[c];
      if(ch && ch !== ".") row[c] = 1;      /* 任何块色都当实心 */
    }
    b.push(row);
  }
  const opts = botTSpinOptions(b, { type: "T", rot: 0, x: 3, y: BUF });
  const plans = opts.filter(o => o.plan && o.plan.length);
  const surf = botSurfaceRows(b);
  return JSON.stringify({
    heights: surf.map(r => TOT - r),
    n: opts.length,
    opts: plans.slice(0, 8).map(o => ({ rot: o.rot, x: o.x, y: o.y, atk: o.atk,
                                        lines: (o.sim && o.sim.lines) || 0,
                                        ki: o.ki, two: !!o.twoStep, mini: !!o.mini,
                                        plan: (o.plan || []).slice(0, 8) }))
  });
})()