(() => {
  /* 逐手审计导出：autostep 的终局 + 引擎自带的 playLog（每块一条：落块前盘面 / 队列 / 暂存 /
     计划 / 实际落点 rot,x,y / 消几行 / 是否 T-Spin / well / goal / choice / why）。
     playLog 的 playSnap 在 spawn() 时抓「落块前盘面」，playRecord 在 lockPiece() 里补实际落点，
     所以「计划 ↔ 实际执行」是引擎自己配的，不靠外部猜。 */
  const a = window.__auto || { done: true, err: "no-auto" };
  const play = (function(){
    try{
      if(typeof playExport === "function") return JSON.parse(playExport());
      if(typeof window.__playLog !== "undefined") return { v: 1, recs: window.__playLog };
      return null;
    }catch(e){ return { err: String(e && e.message || e) }; }
  })();
  const wells = (function(){ try{ return window.__lab.wells(); }catch(e){ return null; } })();
  return JSON.stringify({
    done: a.done, pieces: a.at, quads: a.quads, ordinary: a.ordinary,
    holes: a.holes, holeCols: a.holeCols, well: a.well, fail: a.fail,
    firstFail: a.firstFail || null, ms: a.ms, cfg: a.cfg,
    goal: a.goal, plan: a.plan, piece: a.piece, last: a.last,
    spin: (typeof vsStats !== "undefined" ? (vsStats.P.spin | 0) : -1),
    wells: wells,
    workerLog: (window.__botWorkerLog || []).slice(-5),
    planAbort: (window.__botPlanAbort || []).slice(-10),
    rotFail: (window.__botRotFail || []).slice(-10),
    play: play
  });
})()
