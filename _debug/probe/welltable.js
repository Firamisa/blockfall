
(() => {
  const rows = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..#.......",".##.......",".##.......",".##.....##","#####...##"];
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
  const out = [];
  const keep = botWellCol;
  for(let c = 0; c < COLS; c++){
    botWellCol = c;
    let n = -1;
    try{ n = botIOnlySlots(b).length; }catch(e){}
    botWellCol = keep;
    /* 井深 = 围绕它最低的墙 - 它自己 */
    let wall = TOT;
    for(let x = 0; x < COLS; x++) if(x !== c && hs[x] < wall) wall = hs[x];
    out.push({ col: c, h: hs[c], iOnly: n, depth: wall - hs[c] });
  }
  return JSON.stringify({ cur: (typeof botWellCol !== "undefined") ? botWellCol : null,
                          heights: hs, table: out });
})()
