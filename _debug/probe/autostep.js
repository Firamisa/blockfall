(() => {
  /* 单步自动对局：打开「单人 + 单步」，然后用一个循环代替人工点「下一步」。
     每一步都等这块真的落下去（pieces 增加）才点下一次 —— 这样每一手都是
     "规划完成 → 执行 → 锁定" 的完整流程，没有实时模式里那种「计划没赶上就硬降」
     的时序抖动，同一个种子跑几次结果完全一样。 */
  const h = location.hash || "";
  const num = (k) => {
    /* 必须要求 key 前面是 # 或 &，否则 "n=" 会命中 "clean=" 里的 n=（曾把 target 解析成 1） */
    const m = new RegExp("(?:^|[#&])" + k + "=(-?[0-9.]+)").exec(h);
    return m ? parseFloat(m[1]) : null;
  };
  const got = {};
  const la = num("la");
  if(la !== null && typeof BOT_LOOKAHEAD_W2 !== "undefined"){ BOT_LOOKAHEAD_W2 = la; got.la = BOT_LOOKAHEAD_W2; }
  const ly = num("layers");
  if(ly !== null && typeof BOT_LOOKAHEAD_LAYERS !== "undefined"){ BOT_LOOKAHEAD_LAYERS = ly; got.layers = BOT_LOOKAHEAD_LAYERS; }
  const br = num("branch");
  if(br !== null && typeof BOT_LOOKAHEAD_BRANCH !== "undefined"){ BOT_LOOKAHEAD_BRANCH = br; got.branch = BOT_LOOKAHEAD_BRANCH; }
  const io = num("ionly");
  if(io !== null && typeof BOT_IONLY_W !== "undefined"){ BOT_IONLY_W = io; got.ionly = BOT_IONLY_W; }
  const im = num("ionlydig");
  if(im !== null && typeof BOT_IONLY_MIN_DIG !== "undefined"){ BOT_IONLY_MIN_DIG = im; got.ionlydig = BOT_IONLY_MIN_DIG; }
  const qf = num("qfill");
  if(qf !== null && typeof BOT_QUAD_FILL_W !== "undefined"){ BOT_QUAD_FILL_W = qf; got.qfill = BOT_QUAD_FILL_W; }
  const bw = num("bandw");
  if(bw !== null && typeof BOT_BAND_HOLE_W !== "undefined"){ BOT_BAND_HOLE_W = bw; got.bandw = BOT_BAND_HOLE_W; }
  const uw = num("unfill");
  if(uw !== null && typeof BOT_UNFILLABLE_W !== "undefined"){ BOT_UNFILLABLE_W = uw; got.unfill = BOT_UNFILLABLE_W; }
  const qm = num("qmodehole");
  if(qm !== null && typeof BOT_QUADMODE_HOLE_W !== "undefined"){ BOT_QUADMODE_HOLE_W = qm; got.qmodehole = BOT_QUADMODE_HOLE_W; }
  const nm = num("noordmax");
  if(nm !== null && typeof BOT_NO_ORD_MAXH !== "undefined"){ BOT_NO_ORD_MAXH = nm; got.noordmax = BOT_NO_ORD_MAXH; }
  const md = num("maxd");
  if(md !== null && typeof BOT_MAX_DEPTH !== "undefined"){ BOT_MAX_DEPTH = md; got.maxd = BOT_MAX_DEPTH; }
  /* 根层束宽（深搜每层展开几个分支）：比"另写一套前瞻"更省、也更一致 */
  const bh = num("branches");
  if(bh !== null && typeof HOLD_BRANCHES !== "undefined"){ HOLD_BRANCHES[0] = bh; got.branches = HOLD_BRANCHES[0]; }
  const target = num("n") || 200;
  if(typeof window.__labOpeningReseed === "undefined") window.__labOpeningReseed = true;

  const solo = document.getElementById("labSolo");
  const stepCb = document.getElementById("labStepMode");
  const stepBtn = document.getElementById("labStepBtn");
  if(!solo || !stepCb || !stepBtn){ window.__auto = { done: true, err: "no-ui" }; return "no-ui"; }
  /* 顺序很重要：**先开单步、再开始游戏**。
     以前是先点「单人」再开单步，开局那 2~3 块已经在实时循环里跑掉了，
     既不受单步控制、也让"第 3 块就普通消行"这种开局问题没法逐块复现。 */
  if(!stepCb.checked) stepCb.click();
  if(!solo.checked) solo.click();
  /* 关掉「异步规划」：同步模式下没有"计划还没到就点了下一步"的竞态。 */
  const asyncCb = document.getElementById("labAsync");
  if(asyncCb && asyncCb.checked) asyncCb.click();
  /* 关掉重力：marathon 会把等级越升越高，方块在单步的动作序列中途自己往下掉，
     落点就变成"看这次跑了多久"——同一个种子也会跑出不同结果。改成 0G 只剩硬降。 */
  try{ tune.mode = "versus"; }catch(e){}
  try{ level = 1; }catch(e){}
  /* 【关键】关掉特效/音效：引擎里震屏、粒子和方块队列共用同一个 Math.random(),
     一次消行调用多少次取决于帧数 → 方块序列会被"特效"污染，同种子也跑不出同一局。
     关掉以后 Math.random 的消耗只剩队列和少数几处，序列才真正可复现。 */
  try{ tune.fx = false; }catch(e){}
  try{ tune.sound = false; }catch(e){}

  const out = window.__auto = { done: false, target: target, steps: 0, fail: null, at: 0,
                                quads: 0, ordinary: [0,0,0], board: null, traces: null, t0: performance.now(),
                                cfg: { la: BOT_LOOKAHEAD_W2, layers: BOT_LOOKAHEAD_LAYERS, branch: BOT_LOOKAHEAD_BRANCH,
                                       topk: BOT_LOOKAHEAD_TOPK, ionly: BOT_IONLY_W, ionlydig: BOT_IONLY_MIN_DIG,
                                       noordhard: BOT_NO_ORD_HARD, maxd: BOT_MAX_DEPTH } };
  const wellOf = () => { try{ const w = window.__lab.debug().wxA; return (w && w.well !== undefined) ? w.well : -1; }catch(e){ return -1; } };
  const boardOf = () => { try{ return window.__lab.debug().boardA; }catch(e){ return null; } };
  function failCheck(){
    const b = boardOf(); if(!b) return null;
    const well = wellOf();
    let holes = 0, cols = [];
    for(let c=0;c<b[0].length;c++){
      if(c === well) continue;
      let seen = false;
      for(let r=0;r<b.length;r++){
        if(b[r][c]) seen = true;
        else if(seen){ holes++; if(cols.indexOf(c) < 0) cols.push(c); break; }
      }
    }
    const ord = [vsStats.P.clear[1]|0, vsStats.P.clear[2]|0, vsStats.P.clear[3]|0];
    /* 2026-11-27：玩家/AI-A 侧的 vsStats.P.spin 现在会自增了。T-Spin 消行（1~3 行）
       也算在 clear[1..3] 里，所以判「普通消行」要减掉 spin 次数，否则会把 TSD 误判成失败。 */
    const spinN = (vsStats.P.spin | 0);
    const ordNoSpin = ord[0] + ord[1] + ord[2] - spinN;
    /* T-Spin 的槽本身就是一个「洞」——不能当失败。判据：这个洞所在的列
       存在一条可行的 T-Spin 路线（用假想 T 去枚举）。用户指出的正是这条误判：
       种子 4 在单步里"48 块出洞"，实时却能跑 275 块。 */
    let tsCovers = false;
    if(holes > 0 && cols.length){
      try{
        const opts = botTSpinOptions(b, { type: "T", rot: 0, x: 3, y: BUF });
        for(let i=0;i<opts.length && !tsCovers;i++){
          const o = opts[i];
          if(!o.plan) continue;
          const cells = occupied("T", o.rot, o.x, o.y);
          for(let k=0;k<cells.length;k++){
            if(cols.indexOf(cells[k][0]) >= 0){ tsCovers = true; break; }
          }
        }
      }catch(e){}
    }
    if(holes > 0 && !tsCovers) return { holes: holes, cols: cols, ord: ord, ordNoSpin: ordNoSpin };
    if(ordNoSpin > 0) return { holes: holes, cols: cols, ord: ord, ordNoSpin: ordNoSpin };
    return null;
  }
  function boardRows(){
    const b = boardOf() || [];
    const rows = [];
    for(let r=20;r<b.length;r++){
      let line = "";
      for(let c=0;c<b[0].length;c++) line += b[r][c] ? "#" : ".";
      rows.push(line);
    }
    return rows;
  }
  function snap(fail){
    const b = boardOf() || [];
    const rows = [];
    for(let r=20;r<b.length;r++){
      let line = "";
      for(let c=0;c<b[0].length;c++) line += b[r][c] ? "#" : ".";
      rows.push(line);
    }
    let dbg = null;
    try{ dbg = window.__lab.debug(); }catch(e){}
    const wx = (dbg && dbg.wxA) || {};
    out.fail = fail;
    out.at = vsStats.P.pieces | 0;
    out.quads = vsStats.P.clear[4] | 0;
    out.ordinary = [vsStats.P.clear[1]|0, vsStats.P.clear[2]|0, vsStats.P.clear[3]|0];
    out.ordinaryNoSpin = out.ordinary[0] + out.ordinary[1] + out.ordinary[2] - (vsStats.P.spin | 0);
    out.spin = vsStats.P.spin | 0;
    out.holes = fail ? fail.holes : 0;
    out.holeCols = fail ? fail.cols : [];
    out.well = wellOf();
    out.goal = wx.goal;
    out.last = wx.lastChoice || null;
    out.plan = (dbg && dbg.plan) || null;
    out.piece = (dbg && dbg.piece) || null;
    out.mw = wx.multiWell || null;
    out.iDec = wx.iDecision || null;
    out.board = rows;
    out.traces = (window.__botTraces || []).slice(-6).map(function(t){ return t.type + "[" + (t.acts||[]).join(",") + "]"; });
    out.history = (out.hist || []).slice(-8);
    out.ms = Math.round(performance.now() - out.t0);
    out.done = true;
  }
  function step(){
    if(out.done) return;
    const p0 = vsStats.P.pieces | 0;
    if(p0 >= target){ snap(null); return; }
    const f = failCheck();
    /* 记下「第一次」出现洞/普通消行是在第几块 —— 比"活到多少块"更能看出策略问题，
       因为守卫要到 30 块之后才收工，早期失败会白白跑下去。 */
    if(f && !out.firstFail) out.firstFail = { p: p0, holes: f.holes, ord: f.ord };
    if(f && p0 > 30){ snap(f); return; }
    stepBtn.click();
    const t0 = performance.now();
    (function wait(){
      if(out.done) return;
      const p1 = vsStats.P.pieces | 0;
      if(p1 > p0){
        out.stuck = 0; out.steps++;
        /* 每块留一份盘面快照（只留最后 8 个），失败时能看"洞是怎么一步步被压出来的" */
        out.hist = out.hist || [];
        out.hist.push({ p: p1, well: wellOf(), rows: boardRows() });
        if(out.hist.length > 8) out.hist.shift();
        /* 每一块的盘面签名：用来和另一次跑逐个对比，找出第一处分歧 */
        out.sig = out.sig || [];
        out.sig.push({ p: p1, w: wellOf(), h: boardRows().join("/"),
                       wc: (function(){
                         try{
                           const b = boardOf(), w = wellOf();
                           if(!b || w < 0) return "?";
                           let s = "";
                           for(let r = 30; r < b.length; r++) s += b[r][w] ? "#" : ".";
                           return s;
                         }catch(e){ return "?"; }
                       })(),
                       q: (function(){ try{ return (queue || []).slice(0,5).join(""); }catch(e){ return "?"; } })(),
                       b: (function(){ try{ return (bag || []).slice(0,7).join(""); }catch(e){ return "?"; } })() });
        if(out.sig.length > 220) out.sig.shift();
        setTimeout(step, 0); return;
      }
      if(performance.now() - t0 > 4000){
        out.timeouts = (out.timeouts || 0) + 1;
        out.stuck = (out.stuck || 0) + 1;
        /* 连续两次推不动 = 顶死 / 卡死（没有洞也没有普通消行，只是没地方放块了） */
        if(out.stuck >= 2){ snap({ holes: 0, cols: [], ord: [0,0,0], stuck: true }); return; }
        setTimeout(step, 0); return;
      }
      setTimeout(wait, 8);
    })();
  }
  setTimeout(step, 60);
  return JSON.stringify({ mode: "autostep", target: target, overrides: got });
})()
