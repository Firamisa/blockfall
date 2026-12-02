(() => {
  /* 逐手审计探针（PRE）：
     - 单人 / 无垃圾 / 0G / 单步 / 关异步 → 与 run-step 同一口径
     - 包住 botPlanActions，记录每一次决策：局面（board/cur/hold/next/canHold）+ 计划 +
       计划后的内部状态（well/goal/why/choice/T-Spin 标记/基因）
     - 每块落定后再记「落子后的盘面」和「页面实际执行的那份计划」（window.__lastPlanCopy）
     - 用 start() 重开一局，保证审计从第 1 块开始；跑满 n 块或顶死为止
     - 结果放 window.__haudit，由 hole-audit-out.js 导出 */
  const H = location.hash || "";
  const num = (k) => { const m = new RegExp("(?:^|[#&])" + k + "=(-?[0-9.]+)").exec(H); return m ? parseFloat(m[1]) : null; };
  const target = num("n") || 200;
  const stopOnFail = num("stoponfail");
  const solo = document.getElementById("labSolo");
  const stepCb = document.getElementById("labStepMode");
  const stepBtn = document.getElementById("labStepBtn");
  const asyncCb = document.getElementById("labAsync");
  if(!solo || !stepCb || !stepBtn){ window.__haudit = { done: true, err: "no-ui" }; return "no-ui"; }
  /* 顺序：先单步、再单人、关异步、0G */
  if(!stepCb.checked) stepCb.click();
  if(!solo.checked) solo.click();
  if(asyncCb && asyncCb.checked) asyncCb.click();
  try{ tune.mode = "versus"; }catch(e){}
  try{ level = 1; }catch(e){}
  try{ tune.fx = false; }catch(e){}
  try{ tune.sound = false; }catch(e){}

  const A = window.__haudit = { recs: [], target: target, done: false, err: null,
    steps: 0, fail: null, pieces: 0, quads: 0, ordinary: [0,0,0], spin: 0, t0: performance.now() };
  const rowsOf = function(b){
    const out = [];
    for(let r = 0; r < b.length; r++){
      let s = "";
      for(let c = 0; c < b[r].length; c++) s += b[r][c] ? "1" : "0";
      out.push(s);
    }
    return out;
  };
  const pageRows = function(){ try{ return rowsOf(playerState().board); }catch(e){ return null; } };
  const boardRowsEngine = function(){
    try{
      const out = [];
      for(let r = 0; r < TOT; r++){
        let s = "";
        for(let c = 0; c < COLS; c++){ const v = board[r][c]; s += v ? ((v === "G" || (v && v.t === "G")) ? "G" : "1") : "0"; }
        out.push(s);
      }
      return out;
    }catch(e){ return null; }
  };
  /* ---- 包住 botPlanActions ----
     ⚠ 页面里还有两层包装：ATKEXP（script-2）和 seed.js 的「一次性」包装。
     seed.js 的临时包装会在第一次调用时把全局改回它捕获的版本（我们的包装因此被顶掉），
     所以这里用 25ms 看门狗重新包：只要全局不是我们这层，就把「当前函数」当成新的 orig 再包一次。 */
  let origPlan = botPlanActions;
  let wrap = null;
  let rewrapN = 0;
  const record = function(state){
    const rec = {
      k: A.recs.length,
      i: (typeof pieces !== "undefined" ? pieces : (vsStats.P.pieces | 0)),
      uid: (state.cur && state.cur.uid !== undefined) ? state.cur.uid : (typeof cur !== "undefined" && cur ? cur.uid : null),
      type: state.cur ? state.cur.type : null,
      rot: state.cur ? state.cur.rot : null,
      x: state.cur ? state.cur.x : null,
      y: state.cur ? state.cur.y : null,
      hold: state.hold || null, canHold: !!state.canHold,
      next: (state.next || []).slice(0, 5),
      board: rowsOf(state.board),
      /* 「下一块预览」会假借 botPlanActions 跑一次真规划（botPreviewNextPlace 传 pieces:99999），
         这种记录不能当真实决策用，标出来供分析时过滤 */
      fake: (state.pieces === 99999),
      t0: performance.now()
    };
    let plan = null, err = null;
    try{ plan = origPlan(state); }catch(e){ err = String((e && e.stack) || e); }
    rec.plan = plan;
    rec.err = err;
    rec.ms = Math.round(performance.now() - rec.t0);
    try{
      rec.well = botWellCol; rec.goal = botGoal; rec.why = botHoldWhy || "";
      rec.choice = botLastChoice || null; rec.ts = !!botLastPlanTSpin;
      rec.tsNext = !!botTSlotNext; rec.tsOK = !!botTSlotsOK; rec.protect = !!botProtectWell;
      rec.gene = botGene ? { atk: botGene.atk, tspin: botGene.tspin, holes: botGene.holes, dig: botGene.dig } : null;
    }catch(e){}
    A.recs.push(rec);
    return plan;
  };
  wrap = record;
  botPlanActions = wrap;
  A.wraps = 0;
  const wd = setInterval(function(){
    if(A.done){ clearInterval(wd); return; }
    if(botPlanActions !== wrap){
      /* 被别的包装顶掉了：把当前函数接在下面重新包一次（不区分 ATKEXP / 原始 / seed.js 临时层） */
      const cur = botPlanActions;
      if(typeof cur !== "function") return;
      origPlan = cur;
      botPlanActions = wrap;
      A.wraps = (A.wraps || 0) + 1;
    }
  }, 25);
  /* ---- 重开一局，从第 1 块开始审计 ---- */
  try{ start(); }catch(e){ A.err = "start: " + e; }

  function failCheck(){
    const b = pageRows(); if(!b) return null;
    const d = (function(){ try{ return window.__lab.debug(); }catch(e){ return {}; } })();
    const wx = d.wxA || {};
    const well = (wx.well === undefined) ? -1 : wx.well;
    let holes = 0, cols = [];
    for(let c = 0; c < b[0].length; c++){
      if(c === well) continue;
      let seen = false;
      for(let r = 0; r < b.length; r++){ if(b[r][c] === "1") seen = true; else if(seen){ holes++; if(cols.indexOf(c) < 0) cols.push(c); break; } }
    }
    const ord = [vsStats.P.clear[1] | 0, vsStats.P.clear[2] | 0, vsStats.P.clear[3] | 0];
    if(holes > 0) return { kind: "hole", holes: holes, cols: cols, ord: ord };
    if((ord[0] + ord[1] + ord[2]) > 0) return { kind: "ordinary", holes: 0, cols: [], ord: ord };
    return null;
  }
  function snap(fail){
    A.pieces = (typeof pieces !== "undefined" ? pieces : (vsStats.P.pieces | 0));
    A.quads = vsStats.P.clear[4] | 0;
    A.ordinary = [vsStats.P.clear[1] | 0, vsStats.P.clear[2] | 0, vsStats.P.clear[3] | 0];
    A.spin = vsStats.P.spin | 0;
    A.fail = fail || null;
    A.finalBoard = pageRows();
    A.wells = (function(){ try{ return window.__lab.wells(); }catch(e){ return null; } })();
    A.done = true;
    A.ms = Math.round(performance.now() - A.t0);
  }
  let lastP = -1;
  function step(){
    if(A.done) return;
    const p0 = (typeof pieces !== "undefined" ? pieces : (vsStats.P.pieces | 0));
    if(p0 !== lastP){ /* 上一块刚完成：把它的后盘面补进所有未完成的记录 */
      lastP = p0;
    }
    if(p0 >= target){ snap(null); return; }
    if(stopOnFail && p0 > 30){
      const f0 = failCheck();
      if(f0){ snap(f0); return; }
    }
    stepBtn.click();
    const t0 = performance.now();
    (function wait(){
      if(A.done) return;
      const p1 = (typeof pieces !== "undefined" ? pieces : (vsStats.P.pieces | 0));
      if(p1 > p0 || (typeof vsStats !== "undefined" && (vsStats.P.pieces | 0) > p0)){
        A.steps++;
        /* 等清行动画结束，后盘面才是最终地形 */
        (function settle(){
          const cl = (function(){ try{ return clearing; }catch(e){ return null; } })();
          if(cl){ setTimeout(settle, 8); return; }
          const post = boardRowsEngine() || pageRows();
          const executed = (function(){ try{ return (window.__lastPlanCopy || []).slice(); }catch(e){ return null; } })();
          for(const r of A.recs){
            if(!r.post && r.i === p0) { r.post = post; r.executed = executed; }
          }
          lastP = p0;
          if(A.steps % 20 === 0) window.__hauditProgress = A.steps;
          setTimeout(step, 0);
        })();
        return;
      }
      if(performance.now() - t0 > 5000){
        /* 顶死 / 卡死：也收工，把现场留下 */
        A.stuck = (A.stuck || 0) + 1;
        if(A.stuck >= 2){ snap({ kind: "stuck", holes: 0, cols: [], ord: [0,0,0] }); return; }
        setTimeout(step, 0); return;
      }
      setTimeout(wait, 8);
    })();
  }
  setTimeout(step, 60);
  return JSON.stringify({ mode: "hole-audit", target: target });
})()
