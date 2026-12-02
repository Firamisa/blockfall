(() => {
  const ROWS = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..S.....Z.","OOSS...ZZI","OOLS...ZJI","LLLSS...JI","OOSSLL.JJI"];
  const b = [];
  for(let r = 0; r < TOT; r++){
    const row = new Array(COLS).fill(0);
    const line = ROWS[r] || "";
    for(let c = 0; c < COLS; c++){ const ch = line[c]; if(ch && ch !== ".") row[c] = 1; }
    b.push(row);
  }
  const out = {};
  /* ① 执行器在这个盘面上有没有 T-Spin 选项 */
  try{
    const opts = botTSpinOptions(b, { type: "T", rot: 0, x: 3, y: BUF }).filter(o => o.plan && o.plan.length);
    out.tsOpts = opts.slice(0, 3).map(o => ({ rot: o.rot, x: o.x, y: o.y, atk: o.atk, lines: (o.sim && o.sim.lines) || 0, ki: o.ki }));
    out.tsN = opts.length;
  }catch(e){ out.tsErr = String(e); }
  /* ② 假设当前块就是指定的块，规划器会怎么走 */
  const nexts = [["S","Z","O","L","J"], ["O","S","Z","I","L"], ["T","S","Z","O","J"]];
  out.plans = [];
  for(const nx of nexts){
    try{
      const st = { board: b.map(function(r){ return r.slice(); }), cur: { type: "T", rot: 0, x: 3, y: BUF },
                   next: nx, hold: null, canHold: true, __side: "A" };
      botLastPlanTSpin = false;
      const plan = botPlanActions(st);
      out.plans.push({ next: nx.join(""), plan: plan, tspin: !!botLastPlanTSpin });
    }catch(e){ out.plans.push({ next: nx.join(""), err: String(e) }); }
  }
  return JSON.stringify(out);
})()