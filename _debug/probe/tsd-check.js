(() => {
  const CASES = [{"i":228,"rot":1,"x":2,"y":36,"lines":3,"board":["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........",".......#..",".......##.","####..###.","###...####","###.######","###..#####","###.######","####.#####"]}];
  const out = [];
  for(const c of CASES){
    const lines = c.board;
    const b = [];
    for(let r = 0; r < TOT; r++){
      const row = new Array(COLS).fill(0);
      for(let k = 0; k < COLS; k++){
        const ch = lines[r][k];
        if(ch === "#" || ch === "G") row[k] = 1;
      }
      b.push(row);
    }
    const opts = botTSpinOptions(b, { type: "T", rot: 0, x: 3, y: BUF });
    const plans = opts.filter(o => o.plan && o.plan.length);
    out.push({
      i: c.i, want: { rot: c.rot, x: c.x, y: c.y }, lines: c.lines,
      n: opts.length, withPlan: plans.length,
      found: plans.some(o => o.rot === c.rot && o.x === c.x),
      near: plans.slice(0, 3).map(o => ({ atk: o.atk, lines: (o.sim && o.sim.lines) || 0, rot: o.rot, x: o.x, y: o.y }))
    });
  }
  return JSON.stringify(out);
})()