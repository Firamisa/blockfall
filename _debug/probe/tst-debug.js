/* 探针：把 TST(#228) 的场地里「preRot=0, px=3」这条路线逐步打出来，看执行器卡在哪 */
(() => {
  const CASES = [
    { i: 228, rot: 1, x: 2, y: 36, lines: 3,
      board: ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........",".......#..",".......##.","####..###.","###...####","###.######","###..#####","###.######","####.#####"] }
  ];
  const out = [];
  for(const c of CASES){
    const b = [];
    for(let r = 0; r < TOT; r++){
      const row = new Array(COLS).fill(0);
      for(let k = 0; k < COLS; k++){
        const ch = c.board[r][k];
        if(ch === "#" || ch === "G") row[k] = 1;
      }
      b.push(row);
    }
    const preRot = 0, px = 3;
    let py = 0;
    if(!botFitsBoard(b, "T", preRot, px, 0)){ out.push({ err: "spawn fit fail" }); break; }
    while(botFitsBoard(b, "T", preRot, px, py + 1)) py++;
    const rot = 1;
    const table = kickTable("T")[String(preRot) + String(rot)];
    const rows = [];
    for(let i = 0; i < table.length; i++){
      const k = table[i];
      const fx = px + k[0], fy = py + k[1];
      const fit = botFitsBoard(b, "T", rot, fx, fy);
      let corners = null, lines = null, atk = null, simOk = null, spawn = null;
      if(fit){
        corners = botTCorners(b, rot, fx, fy);
        const sim = botSimulateAt(b, rot, fx, fy);
        simOk = !!sim;
        if(sim){
          lines = sim.lines;
          atk = attackLines(sim.lines, { spin: true, mini: !corners.frontBoth && i !== 4 }, false, false);
          const lifted = botLiftWithGarbage(sim.grid, botGarbage);
          spawn = botSpawnRoom(lifted.board, botSpawnProbe);
        }
      }
      rows.push({ i, kick: k, fx, fy, fit, corners: corners && corners.filled, frontBoth: corners && corners.frontBoth, lines, atk, simOk, spawn });
    }
    out.push({ py, table, rows, protectWell: botProtectWell, wellW: typeof botWellW === "number" ? botWellW : null });
  }
  return JSON.stringify(out);
})()
