
(() => {
  const rows = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","##........","##........","##........","##........","###.......","####.#....","######..#.","######.###"];
  const b = [];
  for(let r = 0; r < TOT; r++){
    const line = new Array(COLS).fill(0);
    const s = rows[r] || "";
    for(let c = 0; c < COLS; c++){ if(s[c] && s[c] !== ".") line[c] = 1; }
    b.push(line);
  }
  const surf = botSurfaceRows(b);
  const hs = [];
  for(let c = 0; c < COLS; c++) hs.push(TOT - surf[c]);
  botIAvailNow = 2;
  let pick = -1;
  try{ pick = botWellColPick(b, -1); }catch(e){ pick = -99; }
  return JSON.stringify({ pick: pick, hs: hs, dbg: botWellInfo ? botWellInfo.dbg : null,
                          cands: botWellInfo ? botWellInfo.cands : null });
})()
