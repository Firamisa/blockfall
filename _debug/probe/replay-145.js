/* 回放 #145 的局面：cur=I, hold=Z, next=...，看规划器是否还会 hold */
(() => {
  const rows = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","##........","##........","##........","##.##.....","##.##.....","######..#.","######..##","######.###","######.###","######.###"];
  const b = [];
  for(let r = 0; r < TOT; r++){
    const line = new Array(COLS).fill(0);
    const s = rows[r] || "";
    for(let c = 0; c < COLS; c++){ if(s[c] && s[c] !== ".") line[c] = 1; }
    b.push(line);
  }
  try{ botAOnly = true; }catch(e){}
  const st = {
    board: b, cur: { type: "I", rot: 0, x: 3, y: BUF },
    hold: "Z", canHold: true, next: ["T","L","O","T","I"], pieces: 144,
    b2b: 0, combo: 0
  };
  let plan = null, err = null;
  try{ plan = botPlanActions(st); }catch(e){ err = String(e); }
  const surf = botSurfaceRows(b);
  return JSON.stringify({
    err: err, plan: plan, holdWhy: (typeof botHoldWhy !== "undefined") ? botHoldWhy : null,
    zClean: botTypeCleanCount(b, surf, "Z", 99),
    iClean: botTypeCleanCount(b, surf, "I", 99)
  });
})()
