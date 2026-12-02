
(() => {
  const rows = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","##.......#","##......##","##......##","###....###","###....###","#####..###","#####..###","######.###"];
  const b = [];
  for(let r2 = 0; r2 < TOT; r2++){
    const line = new Array(COLS).fill(0);
    const s = rows[r2] || "";
    for(let c = 0; c < COLS; c++){ if(s[c] && s[c] !== ".") line[c] = 1; }
    b.push(line);
  }
  let nCand = -1, err = null, list = null;
  try{ const cs = botCandidates(b, "S", "L"); nCand = cs.length; list = cs.slice(0, 5).map(c => ({rot: c.rot, x: c.x, holes: c.sim.holes, score: Math.round(c.sim.score)})); }
  catch(e){ err = String(e); }
  let plan = null;
  try{ plan = botPlanActions({ board: b, cur: { type: "S", rot: 0, x: 3, y: BUF }, hold: "J", canHold: true, next: ["L","I","S","I","O"], pieces: 27 }); }catch(e){ plan = "ERR " + e; }
  return JSON.stringify({ nCand: nCand, err: err, list: list, plan: plan });
})()
