(() => {
  const cb = document.getElementById("labSolo");
  if(cb && !cb.checked) cb.click();
  if(typeof window.__labOpeningReseed === "undefined") window.__labOpeningReseed = true;
  const h = location.hash || "";
  const num = (k) => { const m = new RegExp(k + "=(-?[0-9.]+)").exec(h); return m ? parseFloat(m[1]) : null; };
  const la = num("la");
  if(la !== null && typeof BOT_LOOKAHEAD_W2 !== "undefined") BOT_LOOKAHEAD_W2 = la;
  const io = num("ionly");
  if(io !== null && typeof BOT_IONLY_W !== "undefined") BOT_IONLY_W = io;
  /* 每 120ms 采样一次：外面（井列以外）出现「只有 I 能填」的竖缝时记一条事件，
     带上当时最后一块的执行轨迹 —— 用来看清是"哪一块"把缝捅出来的。 */
  const M = window.__monitor = { events: [], samples: 0, lastKey: "" };
  setInterval(function(){
    try{
      const d = window.__lab.debug();
      const b = d.boardA; if(!b) return;
      const wx = d.wxA || {};
      const well = (wx.well === undefined) ? -1 : wx.well;
      M.samples++;
      const hv = [];
      for(let c=0;c<10;c++){ let r=0; while(r<b.length && !b[r][c]) r++; hv.push(b.length - r); }
      const slots = [];
      for(let c=0;c<10;c++){
        if(c === well) continue;
        const sides = [];
        if(c>0 && c-1 !== well) sides.push(hv[c-1]-hv[c]);
        if(c<9 && c+1 !== well) sides.push(hv[c+1]-hv[c]);
        if(!sides.length) continue;
        const dig = (sides.length===1) ? sides[0] : Math.min(sides[0],sides[1]);
        if(dig >= 3) slots.push(c + ":" + dig);
      }
      const key = slots.join("|");
      if(key !== M.lastKey){
        M.lastKey = key;
        M.events.push({ p: (typeof vsStats !== "undefined" ? vsStats.P.pieces|0 : -1),
          slots: key, well: well, heights: hv,
          plan: (d.plan || []).join(","),
          last: (window.__botTraces || []).slice(-2).map(function(t){ return t.type + "[" + (t.acts||[]).join(",") + "]"; }),
          mw: (wx.multiWell || null) });
        if(M.events.length > 80) M.events.shift();
      }
    }catch(e){}
  }, 120);
  return JSON.stringify({ solo: cb ? cb.checked : null, la: (typeof BOT_LOOKAHEAD_W !== "undefined" ? BOT_LOOKAHEAD_W : null) });
})()
