(() => {
  const ROWS = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","##...#....","###.##...."];
  const b = [];
  for(let r = 0; r < TOT; r++){
    const row = new Array(COLS).fill(0);
    const line = ROWS[r] || "";
    for(let c = 0; c < COLS; c++){ const ch = line[c]; if(ch && ch !== ".") row[c] = 1; }
    b.push(row);
  }
  try{ botAOnly = true; }catch(e){}
  let plan = null, err = null;
  try{
    plan = botPlanActions({
      board: b,
      cur: { type: "T", rot: 0, x: 3, y: BUF },
      next: ["I","L","J","S","Z"],
      hold: "S",
      canHold: true,
      __side: "A",
      pieces: 63
    });
  }catch(e){ err = String(e); }
  return JSON.stringify({ plan: plan, err: err,
    state: { well: (typeof botWellCol === "number" ? botWellCol : null),
             goal: (typeof botGoal !== "undefined" ? botGoal : null),
             choice: (typeof botLastChoice !== "undefined" ? botLastChoice : null) } });
})()