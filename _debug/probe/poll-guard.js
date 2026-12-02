(() => {
  const s = (typeof vsStats !== "undefined") ? vsStats.P : null;
  if(!s) return null;
  const d = (window.__lab && window.__lab.debug) ? window.__lab.debug() : {};
  const wx = d.wxA || {};
  const well = (wx.well === undefined) ? -1 : wx.well;
  /* 只在「井已经建立 + 落了 30 块」之后判定：开局阶段井还没定，误报没意义 */
  if(!d.boardA || well < 0 || s.pieces < 30) return null;
  /* 井列自己的洞不算：预判井底本来就会在井列挖一个洞当井底 */
  let holes = 0, holeCols = [];
  for(let c = 0; c < d.boardA[0].length; c++){
    if(c === well) continue;
    let seen = false;
    for(let r = 0; r < d.boardA.length; r++){
      const v = d.boardA[r][c];
      if(v){ seen = true; }
      else if(seen){ holes++; if(holeCols.indexOf(c) < 0) holeCols.push(c); break; }
    }
  }
  const ordinary = [s.clear[1] || 0, s.clear[2] || 0, s.clear[3] || 0];
  /* T-Spin 消行也算在 clear[1..3] 里：判普通消行要减掉 spin 次数（vsStats.P.spin 已自增） */
  const ordNoSpin = ordinary[0] + ordinary[1] + ordinary[2] - (s.spin | 0);
  if(holes > 0 || ordNoSpin > 0){
    const rows = [];
    for(let r = 20; r < d.boardA.length; r++){
      let line = "";
      for(let c = 0; c < d.boardA[0].length; c++) line += d.boardA[r][c] ? "#" : ".";
      rows.push(line);
    }
    const traces = (window.__botTraces || []).slice(-10).map(function(t){
      return { ty: t.type, a: (t.acts || []).join(","), blk: t.blocked || 0,
               x0: t.x0, r0: t.rot0, x1: t.x1, r1: t.rot1 };
    });
    return JSON.stringify({ fail: holes > 0 ? "hole" : "ordinary", pieceNo: s.pieces,
      quads: (s.clear[4] || 0), ordinary: ordinary, holes: holes, holeCols: holeCols,
      well: well, goal: wx.goal, lastChoice: wx.lastChoice, board: rows,
      traces: traces, aborts: (window.__botPlanAbort || []).slice(-4) });
  }
  return null;
})()
