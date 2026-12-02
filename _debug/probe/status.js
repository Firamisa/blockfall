(() => {
  const s = (typeof vsStats !== "undefined") ? vsStats.P : null;
  const d = (window.__lab && window.__lab.debug) ? window.__lab.debug() : {};
  const wx = d.wxA || {};
  const well = (wx.well === undefined) ? -1 : wx.well;
  let holes = 0, holeCols = [];
  if(d.boardA){
    for(let c = 0; c < d.boardA[0].length; c++){
      if(c === well) continue;
      let seen = false;
      for(let r = 0; r < d.boardA.length; r++){
        const v = d.boardA[r][c];
        if(v){ seen = true; }
        else if(seen){ holes++; if(holeCols.indexOf(c) < 0) holeCols.push(c); break; }
      }
    }
  }
  const rows = [];
  if(d.boardA){
    for(let r = 20; r < d.boardA.length; r++){
      let line = "";
      for(let c = 0; c < d.boardA[0].length; c++) line += d.boardA[r][c] ? "#" : ".";
      rows.push(line);
    }
  }
  const wlog = (window.__botWorkerLog || []).slice(-3);
  return JSON.stringify({
    pieces: s ? s.pieces : -1, lines: s ? s.lines : -1, clear: s ? s.clear : null,
    atk: s ? s.atk : -1, maxH: s ? s.maxH : -1,
    holes: holes, holeCols: holeCols, well: well, goal: wx.goal, la: wx.la || null,
    quads: s ? (s.clear[4] || 0) : -1, ordinary: s ? [s.clear[1], s.clear[2], s.clear[3]] : null,
    reseedLog: (window.__reseedLog || []).slice(-3).map(x => x.q),
    workerLog: wlog, board: rows
  });
})()
