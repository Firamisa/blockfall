
(() => {
  const rows = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","##........","##........","##........","##.##.....","##.##.....","######..#.","######..##","######.###","######.###","######.###"];
  const b = [];
  for(let r = 0; r < TOT; r++){
    const line = new Array(COLS).fill(0);
    const s = rows[r] || "";
    for(let c = 0; c < COLS; c++){ if(s[c] && s[c] !== ".") line[c] = 1; }
    b.push(line);
  }
  const surf = botSurfaceRows(b);
  const pre = botHoleCount(b);
  const clean = botTypeCleanCount(b, surf, "Z", 9999);
  /* 记录里那一手：T rot3 x8 y33 */
  const t = "T", rot = 3, x = 8, y = 33;
  const cells = BOT_CELLS[t][rot];
  const nb = b.map(r => r.slice());
  let fits = true;
  for(const p of cells){ const c = x + p[0], r = y + p[1]; if(r < 0 || r >= TOT || c < 0 || c >= COLS || nb[r][c]) fits = false; else nb[r][c] = 1; }
  const post = fits ? botHoleCount(nb) : -1;
  /* 逐列列出干净的落点（类型/朝向/列） */
  const list = [];
  const rots = ("Z" === "O") ? 1 : ("Z" === "I" || "Z" === "S" || "Z" === "Z") ? 2 : 4;
  for(let r2 = 0; r2 < rots; r2++){
    for(let x2 = -3; x2 < COLS + 1; x2++){
      const y2 = botDropY(b, "Z", r2, x2);
      if(y2 < 0) continue;
      const cs = BOT_CELLS["Z"][r2];
      let ok = true;
      for(const p of cs) if(!botFitsBoard(b, "Z", r2, x2, y2)) { ok = false; break; }
      if(!ok) continue;
      const nb2 = b.map(r => r.slice());
      for(const p of cs){ const c = x2 + p[0], r = y2 + p[1]; if(r >= 0) nb2[r][c] = 1; }
      if(botHoleCount(nb2) <= pre) list.push([r2, x2, y2]);
    }
  }
  return JSON.stringify({ type: "Z", cleanCount: clean, list: list,
    placed: { type: t, rot: rot, x: x, y: y, fits: fits, holesBefore: pre, holesAfter: post,
              createdHole: (post > pre) } });
})()
