
/* ============================================================================
   双 AI 对打实验室（自对弈 + 进化） —— 驱动脚本
   这个文件是由「方块狂潮.html + 下面这段脚本」拼出来的：
   引擎、渲染、攻击表、垃圾行、日志全部沿用原版，玩家页里不含任何实验代码。
   左侧那一块就是原版的「玩家场地」，只是把按键换成了 BOT 的规划结果。
   换引擎版本时，用新版页面 + 这段脚本重新拼一次即可。
   ========================================================================== */
(function(){
  "use strict";
  try{ window.__ABUILD = "2026-11-28 11:00 six-three-sweep"; }catch(e){}
  var SP_STORE = "blockfall.lab.selfplay.v3";   // 引擎评分改版：旧基因作废，重新进化
  var learn = { ver: 1, games: 0, bestEff: 0, bestGene: null, last: "" };
  try{
    var v = JSON.parse(localStorage.getItem(SP_STORE) || "null");
    if(v && v.ver === 1 && v.bestGene) learn = v;
  }catch(e){}
  function saveLearn(){ try{ localStorage.setItem(SP_STORE, JSON.stringify(learn)); }catch(e){} }
  var genes = null;          // { A, B }
  var wellA = -1, wellB = -1;  // 两侧各自的井列：botWellCol 是全局的，必须分侧保存
  var botAbortOnce = {};       // 每个块只允许一次"紧急同步重规划"（按 uid 记）
  var goalA = "well", goalB = "well";       // 两侧各自的行为目标
  var goalQuadsA = 0, goalQuadsB = 0;       // 各自建井目标已完成的四消数
  var goalStackA = 0, goalStackB = 0;       // stack 目标截止块数
  var goalDigAtA = 0, goalDigAtB = 0;       // dig 目标进入块数
  var goalDigHolesA = 0, goalDigHolesB = 0; // dig 目标进入时的洞数
  var goalDigCoverA = 0, goalDigCoverB = 0; // dig 目标进入时的 coverSum（挖掘进度判定）
  var goalNoDigA = 0, goalNoDigB = 0;       // dig 冷却截止块数
  var plan = [], tickAt = 0, renderAt = 0;
  /* 预规划缓存：上一次 Worker 规划顺带算出来的「下一块落点」（wx.nextPlace）+ 它是为哪一块算的 */
  var specPlace = null, specUid = 0;
  var planUid = -1, planStuck = 0;          // 「计划用完了但块还没锁定」的重规划计数（按块重置）
  var previewA = null, previewB = null;   // 接下来几块的落点预览（只用于画框线）
  var lastPlanCopy = [];                   // 这一块算出来的原始计划（预览推演/调试用）
  /* 落点预览节流：落点计算有变立即更新，但「更新后 / 放置方块后」100ms 内不再刷新，
     避免每拍/每块刷屏。pending 里的新落点在冷却结束后由 tick 补上。 */
  var previewAHoldUntil = 0, previewAPending = null, previewAKeyShown = "";
  var previewAStats = { applied: 0, deferred: 0, clears: 0 };
  /* ---------- 场上可视化开关（只影响绘制，不参与任何规划 / 计分） ----------
     落点 = BOT 计划里接下来 1~3 块的落点轮廓；井列 = 建井列高亮；最高洞 = 黄框；
     提示文字 = 场地左上角那行（目标 / 井列 / 洞坐标 / 落点提示）。
     默认全开；开关写入 localStorage["blockfall.lab.viz.v1"]，刷新后保持。 */
  var VIZ_STORE = "blockfall.lab.viz.v1";
  var vizOn = { landing: true, well: true, hole: true, label: true };
  try{
    var vizStored = JSON.parse(localStorage.getItem(VIZ_STORE) || "null");
    if(vizStored){
      for(var vizK in vizOn){
        if(typeof vizStored[vizK] === "boolean") vizOn[vizK] = vizStored[vizK];
      }
    }
  }catch(e){}
  function saveViz(){ try{ localStorage.setItem(VIZ_STORE, JSON.stringify(vizOn)); }catch(e){} }
  function previewAKeyOf(list){
    if(!list || !list.length) return "";
    var out = [];
    for(var i=0;i<list.length;i++){ var p = list[i]; if(p) out.push((p.type||"") + "," + (p.rot|0) + "," + (p.x|0) + "," + (p.y|0)); }
    return out.join("|");
  }
  function applyPreviewA(list){
    previewA = list;
    previewAKeyShown = previewAKeyOf(list);
    previewAHoldUntil = (typeof performance !== "undefined" ? performance.now() : Date.now()) + 100;
    previewAStats.applied++;
    try{ window.__botPreviewRef = previewA; window.__botPreviewStats = previewAStats; }catch(e){}
  }
  function setPreviewA(list){
    var key = previewAKeyOf(list);
    if(key === previewAKeyShown) return;                 // 没变就不刷
    var now = (typeof performance !== "undefined" ? performance.now() : Date.now());
    if(now < previewAHoldUntil){                         // 冷却中：先记下来，冷却结束再补
      previewAPending = list || [];
      previewAStats.deferred++;
      try{ window.__botPreviewStats = previewAStats; }catch(e){}
      return;
    }
    if(!list || !list.length){ previewA = null; previewAKeyShown = ""; previewAStats.clears++; }
    else applyPreviewA(list);
    previewAPending = null;
  }
  function pausePreviewA(ms){
    var now = (typeof performance !== "undefined" ? performance.now() : Date.now());
    var until = now + (ms == null ? 100 : ms);
    if(until > previewAHoldUntil) previewAHoldUntil = until;
  }
  function flushPreviewA(){
    if(previewAPending === null) return;
    var now = (typeof performance !== "undefined" ? performance.now() : Date.now());
    if(now < previewAHoldUntil) return;
    var list = previewAPending; previewAPending = null;
    var key = previewAKeyOf(list);
    if(key === previewAKeyShown) return;
    if(!list || !list.length){ previewA = null; previewAKeyShown = ""; previewAStats.clears++; }
    else applyPreviewA(list);
  }

  /* ---------- 一局开始：两侧固定默认基因；AI-A 用新脑，AI-B 用现有评估 ---------- */
  function beginGenes(){
    var base = learn.bestGene || BOT_GENE_DEFAULT;
    if(window.ATKEXP && ATKEXP.isOn()){
      /* 对比模式：两侧固定用同一套默认基因，差异只来自「AI-A 新脑」本身 */
      genes = { A: Object.assign({}, BOT_GENE_DEFAULT), B: Object.assign({}, BOT_GENE_DEFAULT) };
      ATKEXP.matchBegin();
    }else{
      /* AI-A：调优侧，基因每次 ±30% 扰动去探索；
         右侧「基准」不做扰动，用与玩家页一致的基础基因。 */
      genes = { A: botGeneNoise(base, 0.30), B: Object.assign({}, base) };
    }
    if(window.LAB_A) LAB_A.reset();
    /* 附加方案（LAB_A）已删除：AI-A 直接用基因 + 同一个规划器 */
    try{ labEnsureClients(); }catch(e){}
    wellA = wellB = -1;
    goalA = goalB = "well";
    goalQuadsA = goalQuadsB = 0;
    goalStackA = goalStackB = 0;
    goalDigAtA = goalDigAtB = 0;
    goalDigHolesA = goalDigHolesB = 0;
    goalDigCoverA = goalDigCoverB = 0;
    goalNoDigA = goalNoDigB = 0;
    plan = []; tickAt = 0;
    specPlace = null; specUid = 0;
    try{ updateBotLabels(); }catch(e){}
    paint();
  }
  /* ---------- 一局结束：累计 AI-A 新脑 / AI-B 现有的对比数据 ---------- */
  /* 自动开下一局：如果玩家已经点了「再来一局」（overlay 已隐藏），就不再自动重开，
     避免点击后 2.6 秒又被定时器重开一次。 */
  function labAutoNext(){
    setTimeout(function(){
      var ov = document.getElementById("overlay");
      if(ov && !ov.classList.contains("hide") && typeof start === "function") start();
    }, 2600);
  }
  function endMatch(playerWon){
    if(!genes) return;
    if(window.ATKEXP && ATKEXP.isOn()){
      ATKEXP.matchEnd(playerWon ? "A" : "B");
      paint();
      labAutoNext();
      return;
    }
    function eff(s){ return s.atk / Math.max(1, s.pieces); }
    var eA = eff(vsStats.P), eB = eff(vsStats.B);
    var winA = eA >= eB;
    var winGene = winA ? genes.A : genes.B;
    var winEff = Math.max(eA, eB);
    learn.games++;
    learn.last = (winA ? leftLabel() : rightLabel()) + " 效率更高（" + eA.toFixed(2) + " vs " + eB.toFixed(2) + "）";
    if(!learn.bestGene || winEff > learn.bestEff){
      learn.bestGene = {};
      for(var k in BOT_GENE_DEFAULT) learn.bestGene[k] = winGene[k];
      learn.bestEff = winEff;
    }
    saveLearn();
    paint();
    labAutoNext();  // 自动开下一局；玩家先点了「再来一局」则跳过
  }

  /* ---------- 玩家这一侧：读状态 → 规划 → 施加动作 ---------- */
  function playerState(){
    var b = [];
    for(var r=0;r<TOT;r++){
      var row = [];
      for(var c=0;c<COLS;c++){ var cd = board[r][c]; row.push(cd ? cd.t : null); }
      b.push(row);
    }
    return {
      board: b, hold: holdType, next: queue.slice(0, 5),
      cur: cur ? { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y } : null,
      pieces: pieces, canHold: canHold, __side: "A",
      garbage: atkTotal(playerAtk), garbageOpp: atkTotal(botAtk),
      garbageWaves: playerAtk.slice(), garbageOppWaves: botAtk.slice(),
      lines: lines,
      /* B2B / Combo 必须显式带过去：Worker 里没有这两个全局，以前异步路径一直按 false/0 算，
         attackLines() 的攻击估值会少 +1（B2B）和连击加成（同步路径读页面全局，值是对的）。 */
      b2b: (typeof b2b !== "undefined") ? !!b2b : false,
      combo: (typeof combo !== "undefined") ? (combo | 0) : 0,
      /* 四消数：Worker 用 state.quads / state.quadsOpp 喂 vsStats[side].clear[4] ——
         缺了它，「打完四消 → stack 整理 6 块」在异步路径永远不触发（同步路径读页面 vsStats，正常）。 */
      quads: (vsStats.P.clear && vsStats.P.clear[4]) | 0,
      quadsOpp: (vsStats.B.clear && vsStats.B.clear[4]) | 0,
      /* Nuke 测试台：攻击直接变自己的垃圾（规划器按 backfire 自伤口径评估） */
      backfire: !!window.__nuke,
      vs: (!labSolo || !!window.__garbageTrain),
      /* 对手（右侧「基准」）的信息：和屏幕右边看到的一致 */
      opp: (function(){
        var ob = [];
        for(var r=0;r<TOT;r++){
          var row = [];
          for(var c=0;c<COLS;c++){ var cd = BotField.board[r][c]; row.push(cd ? cd.t : null); }
          ob.push(row);
        }
        return {
          board: ob,
          cur: BotField.cur ? { type: BotField.cur.type, rot: BotField.cur.rot, x: BotField.cur.x, y: BotField.cur.y } : null,
          hold: BotField.hold || null,
          next: BotField.queue.slice(0, 5),
          pieces: BotField.pieces,
          garbage: atkTotal(botAtk), garbageWaves: botAtk.slice()
        };
      })()
    };
  }
  /* 计划审计（默认关，探针把 window.__botPlanLogOn 置 true 才记录）：
     记「计划 ↔ 块」的精确配对 + 第一落点（块型/列/消几行/是否整块进井列）。
     调试时不要在外部按 uid+plan 猜 —— 新块刚出生、新计划还没算出来的那一拍，
     会把上一块的计划配到新块上（查「I 进井」时踩过这个坑）。
     只记前 12 个动作，环形缓冲 500 条。 */
  function labLogPlan(src, plan){
    if(!window.__botPlanLogOn) return;
    try{
      var plc = null;
      try{
        plc = botPreview(board, cur ? { type: cur.type, rot: cur.rot, x: cur.x } : null,
                         plan, (queue || []).slice(0, 4), holdType, 1, false)[0];
      }catch(e){ plc = null; }
      var cols = null, clears = -1, allWell = false;
      if(plc){
        var cells = occupied(plc.type, plc.rot, plc.x, plc.y);
        var colSet = {}, g = [];
        for(var r = 0; r < TOT; r++){ var row = []; for(var c = 0; c < COLS; c++) row.push(board[r][c] ? 1 : 0); g.push(row); }
        allWell = (wellA >= 0);
        for(var i = 0; i < cells.length; i++){
          var cc = cells[i][0], rr = cells[i][1];
          colSet[cc] = 1;
          if(cc !== wellA) allWell = false;
          if(rr >= 0 && rr < TOT) g[rr][cc] = 1;
        }
        cols = Object.keys(colSet).map(Number);
        clears = 0;
        for(var r2 = 0; r2 < TOT; r2++){
          var full = true;
          for(var c2 = 0; c2 < COLS; c2++) if(!g[r2][c2]){ full = false; break; }
          if(full) clears++;
        }
      }
      (window.__botPlanLog = window.__botPlanLog || []).push({
        t: Date.now(), uid: cur ? cur.uid : 0, type: cur ? cur.type : null,
        rot: cur ? cur.rot : null, x: cur ? cur.x : null,
        hold: holdType, canHold: canHold, next: queue.slice(0, 5).join(""),
        well: wellA, goal: goalA, step: !!stepMode, src: src,
        plan: (plan || []).slice(0, 12),
        plc: plc ? { type: plc.type, rot: plc.rot, x: plc.x, y: plc.y } : null,
        cols: cols, clears: clears, allWell: allWell,
        secondI: !!(cur && cur.type === "I" && (holdType === "I" || queue[0] === "I")),
        pq: (typeof botPreQuadInfo !== "undefined") ? botPreQuadInfo : null,
        /* I 的计划额外存一份盘面：查「I 进井」时要能离线复现同一个局面 */
        board: (plc && plc.type === "I" && src === "sync") ? board.map(function(row){
          var s = "";
          for(var c = 0; c < COLS; c++) s += row[c] ? "1" : "0";
          return s;
        }) : null,
        iKeep: (typeof botIKeep !== "undefined") ? botIKeep : null,
        curWell: (typeof botWellCol !== "undefined") ? botWellCol : null,
        lastChoice: (typeof botLastChoice !== "undefined") ? botLastChoice : null,
        aOnly: (typeof botAOnly !== "undefined") ? botAOnly : null,
        hard: (typeof BOT_WELL_HARD !== "undefined") ? BOT_WELL_HARD : null,
        clean: (typeof BOT_CLEAN !== "undefined") ? BOT_CLEAN : null,
        wellFill: (typeof BOT_WELL_FILL !== "undefined") ? BOT_WELL_FILL : null,
        iHold: (typeof BOT_I_HOLD !== "undefined") ? BOT_I_HOLD : null
      });
      if(window.__botPlanLog.length > 500) window.__botPlanLog.shift();
    }catch(e){}
  }
  function applyAct(act){
    var __tb = cur ? { x: cur.x, rot: cur.rot } : null;
    switch(act){
      case "left": tryMove(-1, 0); break;
      case "right": tryMove(1, 0); break;
      case "cw": tryRotate(1); break;
      case "ccw": tryRotate(-1); break;
      case "180": case "flip": tryRotate180(); break;
      case "soft": tryMove(0, 1); break;
      /* force=true：这是 AI 的动作，不是人的按键，不该被「防止误硬降」窗口挡住 */
      case "hard": hardDrop(true); pausePreviewA(100); break;   /* 放置后 100ms 内不刷新落点可视化 */
      case "hold": doHold(); break;
    }
    var __ta = cur ? { x: cur.x, rot: cur.rot } : null;
    if(__tb && __ta){ try{ botTraceAct(act, __tb, __ta, "A"); }catch(e){} }
  }
  /* 简单 BOT：设置 plan + 井列元信息 + 落点预览（正常路径与单步冻结预览共用） */
  function applySimplePlanPreview(pst, p){
    plan = p || ["hard"];
    lastPlanCopy = plan.slice();
    try{
      var __meta = (typeof aiASimpleMeta === "function") ? aiASimpleMeta(pst) : null;
      if(__meta){
        window.__simpleMeta = __meta;
        wellA = __meta.well;
        goalA = "well";
      }
    }catch(e){}
    try{
      window.__lastPlanCopy = lastPlanCopy.slice();
      window.__lastChoice = { simple: true, solo: (pst.vs === false), plan: plan.slice(0, 6) };
    }catch(e){}
    labLogPlan("battle", lastPlanCopy);
    try{
      var __pvT0 = (typeof performance !== "undefined" ? performance.now() : Date.now());
      var __pv = (typeof aiASimplePreview === "function")
        ? aiASimplePreview(pst, 3, plan)
        : labPreviewSimple((typeof board !== "undefined") ? board : pst.board, pst, plan);
      previewAStats.computeMs = Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - __pvT0) * 10) / 10;
      setPreviewA(__pv);
    }catch(e){ setPreviewA(null); }
  }
  /* 单步模式：停住时也把「这一块 + 后续 2 块」算出来画上。
     以前单步冻结后没人再规划，预览永远停在上一块已放下的位置（放一块后就不刷新了）。 */
  var stepPrevUid = -1;
  function stepFreezePreview(){
    if(!stepMode || stepWait) return;      /* 只有真正停住（两边都完成）时才预规划 */
    if(!running || paused || over) return;
    if(!cur || clearing || spawnWait !== null) return;
    if(plan && plan.length) return;
    var uid = cur.uid | 0;
    if(uid === stepPrevUid) return;
    var pst = null;
    try{ pst = playerState(); }catch(e){ return; }
    var p = null;
    try{ p = leftSyncPlan(pst); }catch(e){ p = ["hard"]; }
    stepPrevUid = uid;
    if(p && p.length) applyLeftPlan(leftEffectiveKind(), pst, p);
  }
  function tick(dt){
    try{ flushPreviewA(); }catch(e){}
    if(!running || paused || over) return;
    try{ corrWatch(); }catch(e){}
    if(corrArmPending){                     /* 纠错模式：等 cur 就绪再拍快照 arm */
      if(cur){ corrArmPending = false; stepArm(); }
      return;
    }
    if(quizMode){ try{ quizTick(); }catch(e){} return; }  /* 做题模式：真实引擎手动落子，不跑 BOT */
    if(corrManual) return;                 /* 纠错手动指定阶段：A 不自动走 */
    try{ stepFreezePreview(); }catch(e){}
    if(!stepAllowA()) return;
    tickAt -= dt;
    if(tickAt > 0) return;
    tickAt = 30;                                  // 动作节拍 30ms：与玩家页 BOT 一致（用户要求：实验室 BOT 操作间隔同步玩家页）
    if(!cur || clearing || spawnWait !== null) return;
    try{ botTraceEnsure(cur, "A"); }catch(e){}   // 换牌/预输入等路径也能保证轨迹存在
    if(!plan.length){
      /* 左侧也支持导入的 BOT：每个动作直接问它一次（不走 LAB_A / 内置规划器） */
      if(importedBotA){
        previewA = null;
        var actA = null;
        try{ actA = importedBotA.next(playerState()); }catch(e){ actA = null; }
        if(actA){ applyAct(actA); tickAt = botActionTickMs(actA, 30); }
        return;
      }
      /* 左侧 BOT：所有模式都直接使用所选的 quad/h2/pc/zero/classic/cc，不再按模式回退。
         classic 走 Worker/同步经典路径；quad/h2/pc/zero 算完整计划；cc 直接用独立 wasm 实例。 */
      var __leftPst = null;
      try{ __leftPst = playerState(); }catch(e){ __leftPst = null; }
      if(leftBotKind === "cc" && leftCcEffective() && __leftPst){
        var __leftCcAct = null;
        try{ __leftCcAct = leftCCCBot.next(__leftPst); }catch(e){ try{ leftCCCBot.fail(e); }catch(_){}
        }
        if(__leftCcAct){
          previewA = null;
          try{ window.__lastChoice = { left: "cc", plan: [__leftCcAct] }; }catch(e){}
          applyAct(__leftCcAct);
          tickAt = botActionTickMs(__leftCcAct, 30);
          return;
        }
        /* 本块规划失败 → 与右侧一致，落到经典规划器兜底；下一块继续尝试 Cold Clear。 */
      }
      var __leftBuiltinPlan = null;
      if(__leftPst){
        try{ __leftBuiltinPlan = leftBuiltinPlan(leftBotKind, __leftPst); }catch(e){ __leftBuiltinPlan = null; }
      }
      if(__leftBuiltinPlan && __leftBuiltinPlan.length){
        applyLeftPlan(leftBotKind, __leftPst, __leftBuiltinPlan);
      } else {
      /* 异步规划：交给 Worker，算完再回来设 plan；等待期间这一拍什么都不做 */
      if(labUseWorker){
        if(!clientA) labEnsureClients();
        if(clientA && clientA.ok()){
          /* 预规划命中：上一次规划已经把「下一块落点」算出来了（wx.nextPlace）。
             如果现在这一块出生时，盘面 / 块型 / hold / next[0] 全部和当时一致，
             就直接把那个落点翻成动作 —— 省掉整整一次 Worker 规划等待（约 150~350ms）。
             任何一项不一致（来了垃圾行、执行落点和计划不同、换牌）就丢弃，走正常规划。 */
          if(!pendingA && specPlace && cur && (cur.uid | 0) !== specUid){
            var hitA = null;
            try{
              var stH = playerState();
              /* 四项全一致才敢用：盘面签名（含消行）、块型、hold、next[0]。
                 ⚠ 签名必须用 botPlaceSig：playerState() 的 board 里是类型字符串，
                 用 botBoardSigOf（认 {t:...} 对象）会把格子当成空 → 签名恒空。 */
              var okB = (typeof botPlaceSig === "function") && botPlaceSig(stH.board) === specPlace.sig;
              var okH = ((stH.hold || null) === (specPlace.hold || null));
              var okN = (((stH.next && stH.next[0]) || null) === (specPlace.n0 || null));
              var okP = !!(stH.cur && stH.cur.type === specPlace.type);
              try{
                window.__preHitWhy = window.__preHitWhy || [];
                if(window.__preHitWhy.length < 12) window.__preHitWhy.push({ okB: okB, okH: okH, okN: okN, okP: okP,
                  sigLive: (typeof botPlaceSig === "function") ? botPlaceSig(stH.board).slice(-30) : "?",
                  sigSpec: (specPlace.sig || "").slice(-30),
                  holdLive: stH.hold || null, holdSpec: specPlace.hold || null,
                  n0Live: (stH.next && stH.next[0]) || null, n0Spec: specPlace.n0 || null,
                  curT: stH.cur && stH.cur.type, specT: specPlace.type });
              }catch(e){}
              if(okB && okH && okN && okP){
                hitA = (typeof botPlanCached === "function") ? botPlanCached(stH, specPlace) : null;
              }
            }catch(e){ hitA = null; }
            specPlace = null;                 // 缓存只用一次
            if(hitA && hitA.length){
              try{ window.__botPreHit = (window.__botPreHit || 0) + 1; }catch(e){}
              plan = hitA;
              lastPlanCopy = plan.slice();
              try{ window.__lastPlanCopy = lastPlanCopy.slice(); }catch(e){}
              labLogPlan("cache", lastPlanCopy);
              try{
                previewA = botPreview(playerState().board, cur ? { type: cur.type, rot: cur.rot, x: cur.x } : null,
                                      plan, queue.slice(0, 4), holdType, 3, stepMode);
                previewA = labPreQuadPreview(previewA, playerState().board, wellA);
                try{ window.__botPreviewRef = previewA; }catch(e){}
              }catch(e){ previewA = null; }
              return;                         // 这一拍直接下第一个动作
            }
          }
          if(!pendingA){
            pendingA = true;
            /* 签名里必须带 cur.uid：只比 type|rot|x|y 的话，同类型的两块（同一列同一朝向）
               会被当成"还是那一块"，把上一块算好的计划套到新块上
               （实测：给 S 算的计划被套到 I 上 → I 横着落进井列顺手消 1 行）。 */
            var __genA = leftBotGen;
            var sigA = cur ? (cur.uid + "|" + cur.type + "|" + cur.rot + "|" + cur.x + "|" + cur.y) : "";
            var sigBoardA = playerBoardSig();     // AI-A（左侧）自己的盘面快照：等 Worker 期间变了就丢弃
            var sentA = clientA.request(playerState(), function(acts, wx){
              pendingA = false;
              if(__genA !== leftBotGen) return;      // 期间切换了左侧 BOT：旧计划作废
              if(!acts || !acts.length) return;      // worker 失败：这一拍不设计划，下一拍走同步
              var sigNow = cur ? (cur.uid + "|" + cur.type + "|" + cur.rot + "|" + cur.x + "|" + cur.y) : "";
              if(sigNow !== sigA){
                /* 诊断：这份计划因为"块被换掉/被垃圾抬起来"而丢弃 */
                try{ window.__botPlanDrop = (window.__botPlanDrop || 0) + 1; }catch(e){}
                return;
              }
              if(playerBoardSig() !== sigBoardA){
                /* 诊断：这份计划因为"左侧盘面变了"而丢弃 */
                try{ window.__botPlanDrop = (window.__botPlanDrop || 0) + 1; }catch(e){}
                return;
              }
              plan = acts;
              /* 顺手收下「下一块落点」缓存：下一块出生时局面没变就直接用（见 tick 里的预规划命中） */
              specPlace = (wx && wx.nextPlace) ? wx.nextPlace : null;
              specUid = cur ? (cur.uid | 0) : 0;
              lastPlanCopy = plan.slice();
              try{ window.__lastPlanCopy = lastPlanCopy.slice(); }catch(e){}
              try{ window.__lastWell = (typeof wx !== "undefined" && wx) ? wx.well : wellA; }catch(e){}
              /* 把 Worker 侧的井列/目标状态同步回来：可视化与预览都要用 */
              if(wx){
                wellA = wx.well; goalA = wx.goal; goalQuadsA = wx.quads; goalStackA = wx.stack;
                goalDigAtA = wx.digAt; goalDigHolesA = wx.digHoles; goalNoDigA = wx.noDig;
                goalDigCoverA = wx.digCover | 0;
                lastWorkerWx = wx;
                /* 诊断量也从 Worker 回传：以前这些写在 Worker 的 window(=self) 上，页面永远是 0/空 */
                window.__lastChoice = wx.lastChoice || null;
                window.__lastPlanWhy = wx.why || "";
                window.__flexHits = wx.flexHits | 0;
                window.__flexHits2 = wx.flexHits2 | 0;
                window.__newWellBlocked = wx.newWell | 0;
              }
              labLogPlan("worker", lastPlanCopy);
              try{
                previewA = botPreview(playerState().board, cur ? { type: cur.type, rot: cur.rot, x: cur.x } : null,
                                      plan, queue.slice(0, 4), holdType, 3, stepMode);
                previewA = labPreQuadPreview(previewA, playerState().board, wellA);
        try{ window.__botPreviewRef = previewA; }catch(e){}
              }catch(e){ previewA = null; }
            }, false, { well: wellA, goal: goalA, quads: goalQuadsA, stack: goalStackA,
                        digAt: goalDigAtA, digHoles: goalDigHolesA, noDig: goalNoDigA, digCover: goalDigCoverA });
            if(sentA) return;
            pendingA = false;
          } else {
            return;    // 正在等 Worker：这一拍什么都不做（绝不能再跑一遍同步规划）
          }
        }
      }
      var g = botGene;
      if(genes) botGene = genes.A;
      var q0 = botAtkQueue;
      botAtkQueue = playerAtk;                 // AI-A 吃的是 playerAtk 这条队列（不是右侧 BOT 的）
      botWellCol = wellA;                      // 井列分侧：别拿 B 的井来规划 A
      botWellW = 1;
      /* 不再强制 6-3：它权重本来就是最高的，优先级会自然选中；
         行为目标按侧保存，先完成当前目标再切换。 */
      botWellForce = -1;
      botGoal = goalA; botGoalQuads = goalQuadsA; botGoalStackUntil = goalStackA;
      botGoalDigAt = goalDigAtA; botGoalDigHoles = goalDigHolesA; botGoalNoDigUntil = goalNoDigA; botGoalDigCoverSum = goalDigCoverA; botGoalSide = "P";
      try{
        plan = (window.LAB_A && LAB_A.plan) ? LAB_A.plan(playerState()) : null;
      }catch(e){ plan = null; }
      if(!plan || !plan.length){
        try{ plan = botPlanActions(playerState()); }catch(e){ plan = ["hard"]; }
      }
      lastPlanCopy = (plan || []).slice();
      try{ window.__lastPlanCopy = lastPlanCopy.slice(); }catch(e){}
      try{ window.__lastWell = wellA; }catch(e){}
      try{ window.__lastGoal = (typeof botGoal !== "undefined") ? botGoal : null;
           window.__lastChoice = (typeof botLastChoice !== "undefined") ? botLastChoice : null;
           window.__lastPlanWhy = (typeof botHoldWhy !== "undefined") ? botHoldWhy : ""; }catch(e){}
      wellA = botWellCol;
      goalA = botGoal; goalQuadsA = botGoalQuads; goalStackA = botGoalStackUntil;
      goalDigAtA = botGoalDigAt; goalDigHolesA = botGoalDigHoles; goalNoDigA = botGoalNoDigUntil;
      goalDigCoverA = botGoalDigCoverSum;
      labLogPlan("sync", lastPlanCopy);
      /* 预览：第一块按刚算出的计划推演；单步模式下再用真实规划器推第 2、3 块
         （正常对局只画当前这一块，省时间也不会画错） */
      try{
        previewA = botPreview(playerState().board, cur ? { type: cur.type, rot: cur.rot, x: cur.x } : null,
                              plan, queue.slice(0, 4), holdType, 3, stepMode);
        previewA = labPreQuadPreview(previewA, playerState().board, wellA);
        try{ window.__botPreviewRef = previewA; }catch(e){}
      }catch(e){ previewA = null; }
      botAtkQueue = q0;
      botGene = g;
      }   /* end: 经典规划器路径（Worker / 同步） */
    }
    /* 计划里偶尔会夹着空动作（"" / null）：绝不能把它当成 "hard" 立刻硬降 ——
       那样棋子会停在出生列（场中间）直接落下去，看起来就是「I 放在了 T 上方」。
       这里把空动作跳过，直到拿到真正的动作；整条计划都空才硬降兜底。 */
    if(cur && cur.uid !== planUid){ planUid = cur.uid; planStuck = 0; }
    var __a = plan.shift();
    while((__a === "" || __a === null || __a === undefined) && plan.length) __a = plan.shift();
    if(__a === "" || __a === null || __a === undefined){
      /* 计划用完但块还没锁定（异步计划被丢弃、或被旋转守卫清空）：
         以前直接 applyAct("hard") 兜底 → 块停在半空硬降，看起来就是"计划被丢了、也不换牌"。
         这里允许**每个块一次**紧急同步重规划（只一次，避免同步规划把 tick 拖死——
         之前无限制重规划导致实时块数 219→49）。 */
      try{
        (window.__botPlanAbort = window.__botPlanAbort || []).push({
          t: Date.now(), type: cur ? cur.type : null, x: cur ? cur.x : null,
          rot: cur ? cur.rot : null, y: cur ? cur.y : null,
          holds: (lastPlanCopy || []).slice(0, 12)
        });
        if(window.__botPlanAbort.length > 30) window.__botPlanAbort.shift();
      }catch(e){}
      var __recovered = false;
      if(cur && !botAbortOnce[cur.uid]){
        botAbortOnce[cur.uid] = 1;
        try{
          var __np = botPlanActions(playerState());
          if(__np && __np.length){ plan = __np; lastPlanCopy = plan.slice(); __recovered = true; }
        }catch(e){}
      }
      if(!__recovered) applyAct("hard");
    } else {
      /* 换牌审计：以 "hold" 开头的计划，后续动作是给"换进来的那块"用的。
         记录 换牌前块型 / 换牌后块型 / 计划，用来核对规划假设和引擎实际是否一致。 */
      if(__a === "hold"){
        try{
          const before = cur ? cur.type : null;
          applyAct(__a);
          const after = cur ? cur.type : null;
          (window.__botHoldAudit = window.__botHoldAudit || []).push({
            t: Date.now(), before: before, after: after, plan: (lastPlanCopy || []).slice(0, 8)
          });
          if(window.__botHoldAudit.length > 40) window.__botHoldAudit.shift();
          return;
        }catch(e){}
      }
      {
        /* 旋转失败守卫：计划里写的是"转"，但引擎实际转不动（位置/踢墙不允许）——
           这时**必须作废计划**，否则剩下的 soft/hard 会把块按错误姿态硬降，
           结果就是"该是 T-Spin 却变成普通消行"。
           顺便把现场记下来（`__botRotFail`），方便复现时导出。 */
        const sigBefore = cur ? (cur.rot + "|" + cur.x + "|" + cur.y) : "";
        applyAct(__a);
        tickAt = botActionTickMs(__a, 30);   /* 所有动作（含 soft）统一 30ms */
        if((__a === "cw" || __a === "ccw" || __a === "180" || __a === "flip") && cur){
          const sigAfter = cur.rot + "|" + cur.x + "|" + cur.y;
          if(sigAfter === sigBefore){
            try{
              (window.__botRotFail = window.__botRotFail || []).push({
                t: Date.now(), pieces: (typeof vsStats !== "undefined") ? vsStats.P.pieces : -1,
                type: cur.type, rot: cur.rot, x: cur.x, y: cur.y,
                plan: (lastPlanCopy || []).slice(0, 12)
              });
              if(window.__botRotFail.length > 40) window.__botRotFail.shift();
            }catch(e){}
            plan = [];       // 计划已失效：下一拍重新规划
          }
        }
      }
    }
  }


  /* ---------- 异步规划：把整段规划器丢进 Web Worker，主线程不再被 25ms 卡住 ----------
     做法：用脚本里的 BOT-BEGIN / BOT-END 标记把规划器源码整段切出来，
     加上引擎的纯计算函数（occupied / kickTable / attackLines / …）和地形数据，
     拼成一个 Blob 交给 Worker。规划器改了这里自动跟着变，不会不同步。
     Worker 起不来 / 运行出错 → 自动回退到原来同步规划。 */
  var labUseWorker = true;
  /* botWorkersReady 是引擎里的全局标志（botMakeClient 维护），这里不要用 var 重新声明，否则会遮蔽它 */
  /* Worker 源码 / 客户端已抽到引擎（botRegionSource / botBuildWorkerSource / botMakeClient / botWarmClient） */
  function labMakeBotClient(){ return botMakeClient(); }
  function labSetAsyncState(){
    var n = document.getElementById("labAsyncState");
    if(n) n.textContent = !labUseWorker ? "同步" : (botWorkersReady ? "异步 ✓" : "回退同步");
  }
  botClientStateCb = labSetAsyncState;
  /* 预判四消的可视化：把「被视为已经放进井里的那个 I」也画出来。
     如果预览里已经有一块竖着的 I 落在同一列，就不重复画（避免叠两层虚线）。 */
  function labPreQuadPreview(list, board, wellCol){
    try{
      var pq = lastWorkerWx && lastWorkerWx.preQuad;
      if(!pq || !pq.on || pq.quad) return list;      // quad：当前块就是 I，预览里已经包含它
      if(wellCol === null || wellCol === undefined || wellCol < 0) return list;
      var out = list ? list.slice() : [];
      for(var i=0;i<out.length;i++){
        var p = out[i];
        if(!p || p.type !== "I") continue;
        var cells = occupied("I", p.rot, p.x, p.y);
        var inWell = true;
        for(var k=0;k<cells.length;k++){ if(cells[k][0] !== wellCol){ inWell = false; break; } }
        if(inWell) return list;                 // 预览里已经有 I 落在同一列，不重复画
      }
      /* I 的竖姿占格：rot1 是 x+2、rot3 是 x+1，反推 x */
      var cand = [[1, wellCol - 2], [3, wellCol - 1]];
      for(var j=0;j<cand.length;j++){
        var rot = cand[j][0], x = cand[j][1];
        if(x < 0 || x >= COLS) continue;
        var y = botDropY(board, "I", rot, x);
        if(y === null || y === undefined || y < 0) continue;
        out.push({ type:"I", rot:rot, x:x, y:y, preQuad:true });
        return out;
      }
      return list;
    }catch(e){ return list; }
  }
  /* 简单攻击 BOT 的落点预览：按真实当前姿态（x/y/rot）和计划动作逐步推演，
     hold 时换成换出来的块的标准生成位；旋转/踢墙用引擎同款 kickTable（第一个合法偏移）。 */
  function labPreviewSimple(board, st, plan){
    if(!st || !st.cur) return [];
    var acts = (plan || []).slice();
    if(!acts.length) return [];
    var bd = board.map(function(row){ return row.slice(); });
    var type = st.cur.type, rot = st.cur.rot | 0, x = st.cur.x | 0, y = st.cur.y;
    var q = (st.next || []).slice(), holdNow = st.hold || null;
    if(acts[0] === "hold"){
      var h = holdNow || q[0];
      if(!h) return [];
      if(!holdNow) q = q.slice(1);
      type = h; rot = 0; x = (h === "O") ? 4 : 3; y = BUF;
      acts = acts.slice(1);
    }
    if(!acts.length) return [];
    for(var i=0;i<acts.length;i++){
      var a = acts[i];
      if(a === "left" || a === "right"){
        var dx = a === "left" ? -1 : 1;
        if(botFitsBoard(bd, type, rot, x + dx, y)) x += dx;
      } else if(a === "cw" || a === "ccw"){
        var to = (rot + (a === "cw" ? 1 : 3)) % 4;
        var table = null;
        try{ table = kickTable(type)[String(rot) + String(to)]; }catch(e){ table = null; }
        if(!table) table = [[0, 0]];
        for(var k = 0; k < table.length; k++){
          var off = table[k];
          if(botFitsBoard(bd, type, to, x + off[0], y + off[1])){
            x += off[0]; y += off[1]; rot = to;
            break;
          }
        }
      } else if(a === "soft"){
        if(botFitsBoard(bd, type, rot, x, y + 1)) y++;
      } else if(a === "hard"){
        while(botFitsBoard(bd, type, rot, x, y + 1)) y++;
        break;
      }
    }
    return [{ type: type, rot: rot, x: x, y: y }];
  }
  var clientA = null, clientB = null, pendingA = false, pendingB = false;
  var lastWorkerWx = null, lastWorkerWxB = null;   // Worker 回报的井列/目标/基因（调试用）
  /* 预热用引擎的 botWarmClient */
  function labEnsureClients(){
    if(!labUseWorker) return;
    if(!clientA){ clientA = labMakeBotClient(); botWarmClient(clientA); }
    if(!clientB){ clientB = labMakeBotClient(); botWarmClient(clientB); }
    if(genes){
      /* AI-A 的基因要带上 LAB_A 那套调优（atk +0.6、tspin 3）：
         Worker 里没有 LAB_A 模块，直接在送过去的基因上做同样的调整。 */
      if(clientA){
        var ga = {};
        for(var k in genes.A) ga[k] = genes.A[k];
        ga.atk = (ga.atk || 0) + 0.6;
        ga.tspin = 3;
        clientA.setGene(ga);
      }
      if(clientB) clientB.setGene(genes.B);
    }
  }
  /* 页面空闲时预热两个 Worker（首个 Worker 启动 + 首次编译要几百毫秒） */
  setTimeout(function(){ try{ if(labUseWorker) labEnsureClients(); }catch(e){} }, 2500);

  /* ---------- 右侧（BotField）用 B 的基因：包一层 DEFAULT_BOT.next ---------- */
  var origNext = DEFAULT_BOT.next;  DEFAULT_BOT.next = function(state){
    /* "wait" = 本拍有意不动作（等异步计划/暂无可动作）；引擎不会把它当「无计划」去硬降 */
    if(!state.cur) return "wait";
    /* 导入的 BOT：每个动作直接问它一次；不走内置规划器，也不动基因 / 井列 / 目标状态 */
    if(importedBot){
      previewB = null;
      try{ return importedBot.next(state) || null; }catch(e){ return null; }
    }
    /* DeepSeek-Quad（内置简单攻击规划器） */
    if(quadOppEnabled && typeof aiASimplePlan === "function"){
      if(!vsBotPlan || !vsBotPlan.length){
        try{ vsBotPlan = aiASimplePlan(state) || ["hard"]; }catch(e){ vsBotPlan = ["hard"]; }
        previewB = null;
      }
      return botShiftPlan() || null;
    }
    if(zeroOppEnabled && window.DeepSeekZeroPlan){
      if(!vsBotPlan || !vsBotPlan.length){
        try{ vsBotPlan = window.DeepSeekZeroPlan(state) || ["hard"]; }catch(e){ vsBotPlan = ["hard"]; }
        previewB = null;
      }
      return botShiftPlan() || null;
    }
    /* Hydrogen-TSpin：第二个内置 BOT（独立实现） */
    if(h2OppEnabled && typeof aiHydrogenPlan === "function"){
      if(!vsBotPlan || !vsBotPlan.length){
        try{ vsBotPlan = aiHydrogenPlan(state) || ["hard"]; }catch(e){ vsBotPlan = ["hard"]; }
        previewB = null;
      }
      return botShiftPlan() || null;
    }
    /* Helium-PC：全消优先分支（独立源码 src/shared/helium-pc.js） */
    if(pcOppEnabled && typeof aiHeliumPcPlan === "function"){
      if(!vsBotPlan || !vsBotPlan.length){
        try{ vsBotPlan = aiHeliumPcPlan(state) || ["hard"]; }catch(e){ vsBotPlan = ["hard"]; }
        previewB = null;
      }
      return botShiftPlan() || null;
    }
    /* 对手 AI：Cold Clear（wasm）。只有切换器选中、且 wasm 已就绪时才接管。
       返回动作 → 直接执行；返回 null（规划失败 / 本块回退 / 已自动禁用）→
       不 return，落到下面的原基准逻辑（= 页面原来的行为）。 */
    if(ccOppEnabled && window.CCCBot && CCCBot.ready()){
      var ccAct = null;
      try{ ccAct = CCCBot.next(state); }catch(e){ try{ CCCBot.fail(e); }catch(_){} }
      if(ccAct){ ccFallbackPieceKey = ""; previewB = null; return ccAct; }
      /* 本块第一次回退时记一次（适配器对同一块会返回 null 抑制重试，别每拍都记） */
      var fk = (state.pieces | 0) + "|" + (state.cur ? state.cur.type : "");
      if(fk !== ccFallbackPieceKey){
        ccFallbackPieceKey = fk;
        try{ CCCBot.noteFallback("本块回退原基准"); }catch(_){}
      }
    }
    if(vsBotPlan.length) return botShiftPlan() || null;
    /* 异步规划：把 state 丢给 Worker，算完回来填 vsBotPlan；这期间返回 null（本拍不动） */
    if(labUseWorker && !importedBot){
      if(!clientB) labEnsureClients();
      if(clientB && clientB.ok()){
        if(!pendingB){
          pendingB = true;
          var st2 = state;
          var sigB = st2.cur ? (st2.cur.uid + "|" + st2.cur.type + "|" + st2.cur.rot + "|" + st2.cur.x + "|" + st2.cur.y) : "";
          var sigBoardB = botBoardSig();
          var sentB = clientB.request(st2, function(acts, wx){
            pendingB = false;
            if(!acts || !acts.length) return;      // worker 失败：下一拍走同步
            var c2 = BotField.cur;
            var sigNow = c2 ? (c2.uid + "|" + c2.type + "|" + c2.rot + "|" + c2.x + "|" + c2.y) : "";
            if(sigNow !== sigB) return;            // 计划过期（被换牌 / 被垃圾抬起）
            if(botBoardSig() !== sigBoardB) return; // 场地在这期间变了（垃圾行/塌陷）：按新场地重算
            vsBotPlan = acts;
            if(wx){
              wellB = wx.well; goalB = wx.goal; goalQuadsB = wx.quads; goalStackB = wx.stack;
              goalDigAtB = wx.digAt; goalDigHolesB = wx.digHoles; goalNoDigB = wx.noDig;
              goalDigCoverB = wx.digCover | 0;
              lastWorkerWxB = wx;
            }
            try{
              previewB = botPreview(st2.board, st2.cur, vsBotPlan, st2.next, st2.hold, 3, stepMode);
              try{ window.__botPreviewRefB = previewB; }catch(e){}
            }catch(e){ previewB = null; }
          }, false, { well: wellB, goal: goalB, quads: goalQuadsB, stack: goalStackB,
                      digAt: goalDigAtB, digHoles: goalDigHolesB, noDig: goalNoDigB, digCover: goalDigCoverB });
          if(sentB) return "wait";
          pendingB = false;
        } else {
          return "wait";   // 正在等 Worker：这一拍不动，别再跑一遍同步规划
        }
      }
    }
    var g = botGene;
    if(genes) botGene = genes.B;
    var q0 = botAtkQueue;
    botAtkQueue = null;                      // 右侧 BOT 吃的是 botAtk 这条队列
    botWellCol = wellB;                      // 井列分侧
    botWellW = 1;
    botWellForce = -1;
    botGoal = goalB; botGoalQuads = goalQuadsB; botGoalStackUntil = goalStackB;
    botGoalDigAt = goalDigAtB; botGoalDigHoles = goalDigHolesB; botGoalNoDigUntil = goalNoDigB; botGoalDigCoverSum = goalDigCoverB; botGoalSide = "B";
    try{ vsBotPlan = botPlanActions(state); }catch(e){ vsBotPlan = ["hard"]; }
    wellB = botWellCol;
    goalB = botGoal; goalQuadsB = botGoalQuads; goalStackB = botGoalStackUntil;
    goalDigAtB = botGoalDigAt; goalDigHolesB = botGoalDigHoles; goalNoDigB = botGoalNoDigUntil;
    goalDigCoverB = botGoalDigCoverSum;
    /* 右侧的落点预览：和 A 同一套推演（只在拿到新计划时算一次） */
    try{
      previewB = botPreview(state.board, state.cur, vsBotPlan, state.next, state.hold, 3, stepMode);
    }catch(e){ previewB = null; }
    botAtkQueue = q0;
    botGene = g;
    return botShiftPlan() || null;
  };

  /* ---------- 对手 AI 切换：原基准 / Cold Clear（wasm） ----------
     契约（见 _debug/cc/cc-page-report.md / cc-adapter.js 头注释）：
       - 懒加载：第一次选 Cold Clear 时 atob(base64)+WebAssembly.Module 同步实例化（~20-60ms）；
       - 每块一个决策：CC 规划 → 用页面可达动作序列执行；失败/不合法 → 本块回退原基准；
       - 连续失败 3 次 → CCCBot 自动禁用并回退，切换器状态栏会显示原因；
       - 切回原基准立即生效（清 vsBotPlan/previewB，CC 不再参与）。 */
  var ccOppEnabled = false;
  var zeroOppEnabled = false;
  /* Hydrogen-TSpin：第二个内置 BOT（src/shared/hydrogen-tspin.js → aiHydrogenPlan） */
  var h2OppEnabled = false;
  /* Helium-PC：全消优先分支（src/shared/helium-pc.js → aiHeliumPcPlan） */
  var pcOppEnabled = false;
  var ccFallbackPieceKey = "";   // 本块是否已经记过「CC→原基准」回退（避免每拍都记）
  function ccOppEffective(){ return !!(ccOppEnabled && window.CCCBot && window.CCCBot.ready()); }
  function rightBotKind(){
    if(zeroOppEnabled) return "zero";
    if(h2OppEnabled) return "h2";
    if(pcOppEnabled) return "pc";
    if(ccOppEffective()) return "cc";
    if(quadOppEnabled) return "quad";
    return "classic";
  }
  function rightStatusText(){
    var k = rightBotKind();
    if(k === "zero") return "内置 · DeepSeek-Zero · 学习版";
    if(k === "h2") return (typeof aiHydrogenPlan === "function") ? "内置 · Hydrogen-TSpin · T-Spin 优先" : "内置规划器缺失（回退经典规划器）";
    if(k === "pc") return (typeof aiHeliumPcPlan === "function") ? "内置 · Helium-PC · 全消优先（最新）" : "内置规划器缺失（回退经典规划器）";
    if(k === "quad") return (typeof aiASimplePlan === "function") ? "内置 · DeepSeek-Quad · 一井四消" : "内置规划器缺失（回退经典规划器）";
    if(k === "cc"){
      try{ return window.CCCBot ? window.CCCBot.statusText() : "未加载 cc-adapter.js"; }
      catch(e){ return "状态异常"; }
    }
    return "经典规划器 · 6-3 堆叠基准";
  }
  function updateOppUi(){
    var sel = el_("labOppSel");
    if(sel){ sel.value = rightBotKind(); syncBotPicker(sel); }
    var tag = document.querySelector("#botWrap .bot-tag");
    if(tag) tag.textContent = rightLabel();
    try{ updateBotLabels(); }catch(e){}
    var st = el_("labCcState");
    if(st) st.textContent = rightStatusText();
  }
  function setCcOpponent(on){
    on = !!on;
    if(on){
      var r = null;
      try{
        /* 用户手动选回 Cold Clear：必须走 reEnable()。适配器一旦 setDisabled()
           （初始化失败 / 连续规划异常）enable() 不会重试，只有 reEnable() 会清掉
           disabled/started/failStreak/cache 后重新 ensure()（免刷新切回）。 */
        r = window.CCCBot ? ((window.CCCBot.reEnable ? window.CCCBot.reEnable() : window.CCCBot.enable()))
          : { ok: false, reason: "缺少 window.CCCBot（cc-adapter.js 未加载）" };
      }catch(e){ r = { ok: false, reason: String((e && e.message) || e) }; }
      if(!r || !r.ok){
        ccOppEnabled = false;
        try{ if(window.CCCBot) window.CCCBot.noteFallback((r && r.reason) || "enable 失败"); }catch(_){}
        updateOppUi();
        return false;
      }
      ccOppEnabled = true;
    }else{
      ccOppEnabled = false;
    }
    /* 切换时作废右侧旧计划/预览/在途 Worker，避免把基准的动作混进 CC 的节奏（反之亦然） */
    vsBotPlan = []; previewB = null; pendingB = false; ccFallbackPieceKey = "";
    try{ if(window.CCCBot) window.CCCBot.reset(); }catch(_){}
    updateOppUi();
    return ccOppEnabled;
  }
  function initOppUi(){
    var sel = el_("labOppSel");
    if(sel){
      sel.value = rightBotKind();
      sel.onchange = function(){
        var v = sel.value;
        zeroOppEnabled = (v === "zero");
        h2OppEnabled = (v === "h2");
        pcOppEnabled = (v === "pc");
        quadOppEnabled = (v === "quad");
        if(zeroOppEnabled || h2OppEnabled || pcOppEnabled || quadOppEnabled){
          ccOppEnabled = false; vsBotPlan = []; vsBotPrePlan = []; previewB = null; ccFallbackPieceKey = "";
          updateOppUi(); return;
        }
        if(v !== "cc"){ vsBotPlan = []; vsBotPrePlan = []; previewB = null; pendingB = false; ccFallbackPieceKey = ""; }
        setCcOpponent(v === "cc");
      };
    }
    /* CCCBot 自动禁用（连续失败 3 次 / wasm 出错）时，把选择器与状态同步回原基准 */
    try{
      if(window.CCCBot) window.CCCBot._setOnChange(function(){
        if(!window.CCCBot.ready()) ccOppEnabled = false;
        updateOppUi();
      });
    }catch(_){}
    updateOppUi();
  }
  /* ---------- 单人垃圾训练：固定波次、按块数触发、不依赖对手/CC ----------
     把波次 push 进 playerAtk（A 的真实待受攻击队列）：消行会正常抵消，0 消行时
     最老一波进 playerGarbagePending、下一块出块前抬起；缺口列用引擎 garbRand（种子决定）。
     默认参数（离线校准到接近 vs CC 的存活/压力）：
       第 10 块后开始，每 12 块一波；每波 4 行，每 6 波 +1 行，封顶 6 行。 */
  var TRAIN_WAVE_START = 10, TRAIN_WAVE_EVERY = 12, TRAIN_WAVE_ROWS = 4,
      TRAIN_WAVE_GROWTH = 6, TRAIN_WAVE_CAP = 6;
  var trainWaves = 0, trainNextAt = TRAIN_WAVE_START, trainLastPieces = -1;
  function garbageTrainReset(){
    trainWaves = 0; trainNextAt = TRAIN_WAVE_START; trainLastPieces = -1;
    try{ window.__trainInfo = { waves: 0, nextAt: trainNextAt }; }catch(e){}
  }
  /* 纠错撤销：实验室这套波次计数也要跟着还原，否则撤销后 pieces 回退会触发
     「pieces < trainLastPieces → garbageTrainReset()」，把第 1 波重新注入一遍。 */
  try{
    window.__labTrainSnapshot = function(){
      return { waves: trainWaves | 0, nextAt: trainNextAt | 0, lastPieces: trainLastPieces };
    };
    window.__labTrainState = function(){
      return { waves: trainWaves | 0, nextAt: trainNextAt | 0, lastPieces: trainLastPieces };
    };
    window.__labTrainRestore = function(st){
      if(!st) return;
      if(typeof st.waves === "number") trainWaves = st.waves;
      if(typeof st.nextAt === "number") trainNextAt = st.nextAt;
      if(st.lastPieces !== undefined) trainLastPieces = st.lastPieces;
      try{ window.__trainInfo = { waves: trainWaves, nextAt: trainNextAt }; }catch(e){}
    };
  }catch(e){}
  function garbageTrainStep(){
    if(!window.__garbageTrain) return;
    if(pieces < trainLastPieces) garbageTrainReset();      /* 新一局 / 重开 */
    trainLastPieces = pieces;
    while(pieces >= trainNextAt){
      var rows = Math.min(TRAIN_WAVE_CAP, TRAIN_WAVE_ROWS + Math.floor(trainWaves / TRAIN_WAVE_GROWTH));
      try{ playerAtk.push(rows); }catch(e){}
      trainWaves++;
      trainNextAt += TRAIN_WAVE_EVERY;
      try{ window.__trainInfo = { waves: trainWaves, nextAt: trainNextAt, lastRows: rows, pieces: pieces }; }catch(e){}
    }
  }
  /* 单步模式也要管住右侧：否则左边停住、右边还在跑，截图就对不上。
     ⚠ 只冻结「BOT 的动作」，不冻结右侧场地的推进：引擎 tickBot 里
        BotField.update(dt)（消行动画 → 塌陷 → 出块间隔 → 出块）在暂停钩子之前就已经跑过，
        所以右侧在单步等待时的表现和左侧一致（左侧本来就是场地照常、只停手）。
        以前是整段掐掉 tickBot（连 update 一起停），右侧会卡在空场 / 正在闪的满行上，
        要等下一次点「放一块」才塌陷出块 —— 这就是「回合制时右侧等待方式不同」。 */
  try{
    window.__vsBotPauseActions = function(){ return !!stepMode && !stepAllowB(); };
  }catch(e){}
  var origTickBot = tickBot;
  tickBot = function(dt){
    if(labSolo){
      /* 单人：右侧不推进，但把块数同步给 A，别让「对手领先 2 块」的限速把 A 卡住。
         普通单人清空垃圾；垃圾训练则保留/注入固定波次（不依赖右侧 BOT）。 */
      try{
        BotField.pieces = pieces;
        if(window.__garbageTrain){ garbageTrainStep(); }
        else { playerAtk.length = 0; playerGarbagePending = 0; }
      }catch(e){}
      return;
    }
    return origTickBot(dt);
  };

  /* ---------- 局开始 / 局结束 的钩子 ---------- */
  botBeginLearning = function(){
    beginGenes();
    /* 重开一局 / 换模式：清掉 Cold Clear 的块缓存与计数（wasm 与启用状态保留） */
    try{ if(window.CCCBot) window.CCCBot.reset(); }catch(e){}
    try{ if(leftCCCBot) leftCCCBot.reset(); }catch(e){}
    if(ccOppEnabled && !(window.CCCBot && window.CCCBot.ready())) ccOppEnabled = false;
    if(leftBotKind === "cc" && !leftCcEffective()) leftBotKind = "classic";
    updateOppUi();
  };
  /* 实验模式下不写回「最优基因」：否则对照组也会被自学习污染，A/B 就不干净了 */
  var origBotEndLearning = botEndLearning;
  botEndLearning = function(playerWon){
    if(window.ATKEXP && ATKEXP.isOn()) return;
    return origBotEndLearning(playerWon);
  };
  var origFinish = finishVersus;
  finishVersus = function(playerWon){
    origFinish(playerWon);
    var t = document.getElementById("ovTitle");
    if(t) t.textContent = (playerWon ? leftLabel() : rightLabel()) + " 胜";
    endMatch(playerWon);
  };

  /* ---------- 界面：AI-A 标签 + 实时对比面板 ---------- */
  function el_(id){ return document.getElementById(id); }
  /* ---------- 内置 BOT 目录 + 自定义选择列表 ----------
     保留原生 <select id="labBotSelA|labOppSel"> 作为状态与测试入口，视觉层用可定制的
     暗色卡片列表替换系统下拉框，避免 158px 侧栏里的文字竖排、选项被裁切。 */
  var LAB_BOT_META = {
    quad:    { name: "DeepSeek-Quad",   tag: "攻击",   hint: "位棋盘深搜 · 一井四消",       tone: "cyan",  glyph: "Q" },
    h2:      { name: "Hydrogen-TSpin",  tag: "T-Spin", hint: "T-Spin 优先 · 连续压制",       tone: "pink",  glyph: "H" },
    pc:      { name: "Helium-PC",       tag: "全消",   hint: "全消优先 · 最新对战分支",      tone: "lime",  glyph: "He", isNew: true },
    zero:    { name: "DeepSeek-Zero",   tag: "学习",   hint: "轻量策略网络 · 学习版",        tone: "amber", glyph: "Z" },
    classic: { name: "经典规划器",      tag: "基准",   hint: "6-3 堆叠 · 原始权重",         tone: "slate", glyph: "C" },
    cc:      { name: "Cold Clear",      tag: "WASM",   hint: "外部强引擎 · MPL-2.0",        tone: "blue",  glyph: "CC" }
  };
  var LAB_BOT_KINDS = ["quad", "h2", "pc", "zero", "classic", "cc"];
  var labBotPickers = [];
  var labBotPickerGlobalBound = false;
  function labBotMeta(kind){
    return LAB_BOT_META[kind] || { name: kind, tag: "BOT", hint: "", tone: "slate", glyph: "?" };
  }
  function labBotOptionsHtml(){
    return LAB_BOT_KINDS.map(function(kind){
      return '<option value="' + kind + '">' + labBotMeta(kind).name + '</option>';
    }).join("");
  }
  function placeBotPickerMenu(p){
    if(!p || !p.open) return;
    var r = p.btn.getBoundingClientRect();
    var vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    var vh = window.innerHeight || document.documentElement.clientHeight || 800;
    var width = Math.max(228, Math.min(286, vw - 16));
    p.menu.style.width = width + "px";
    var mh = p.menu.offsetHeight || 300;
    var left = Math.min(Math.max(8, r.left), Math.max(8, vw - width - 8));
    var top = r.bottom + 6;
    if(top + mh > vh - 8 && r.top - mh - 6 >= 8) top = r.top - mh - 6;
    top = Math.max(8, Math.min(top, Math.max(8, vh - mh - 8)));
    p.menu.style.left = Math.round(left) + "px";
    p.menu.style.top = Math.round(top) + "px";
  }
  function closeBotPicker(p, restoreFocus){
    if(!p || !p.open) return;
    p.open = false;
    p.menu.hidden = true;
    p.btn.setAttribute("aria-expanded", "false");
    p.btn.removeAttribute("aria-activedescendant");
    if(restoreFocus){ try{ p.btn.focus(); }catch(e){} }
  }
  function closeAllBotPickers(except, restoreFocus){
    for(var i = 0; i < labBotPickers.length; i++){
      if(labBotPickers[i] !== except) closeBotPicker(labBotPickers[i], !!restoreFocus);
    }
  }
  function syncBotPicker(sel){
    var p = sel && sel.__labBotPicker;
    if(!p) return;
    if(sel.disabled && p.open) closeBotPicker(p, false);
    /* paint() 每 250ms 会同步一次状态。值没变时不重复写触发器文本节点；
       菜单打开期间只更新 aria-selected，绝不重建选项 DOM（重建会让 hover 丢失、点击落空）。 */
    var sig = String(sel.value) + "|" + (sel.disabled ? "1" : "0");
    if(p._syncSig !== sig){
      p._syncSig = sig;
      var meta = labBotMeta(sel.value);
      p.btn.disabled = !!sel.disabled;
      p.btn.setAttribute("aria-label", p.label + "：" + meta.name + "，" + meta.tag + (meta.isNew ? "，最新" : ""));
      p.ico.setAttribute("data-tone", meta.tone);
      p.name.textContent = meta.name;
      p.kind.textContent = meta.tag + (meta.isNew ? " · 最新" : "");
    }
    if(p.open) p.syncSelection();
  }
  function openBotPicker(p, focusOption){
    if(!p || p.sel.disabled) return;
    closeAllBotPickers(p, false);
    p.renderOptions();
    p.menu.hidden = false;
    p.open = true;
    p.btn.setAttribute("aria-expanded", "true");
    placeBotPickerMenu(p);
    if(focusOption){
      var list = p.menu.querySelectorAll(".lab-bot-option");
      var target = p.menu.querySelector('.lab-bot-option[aria-selected="true"]') || list[0];
      if(target){ try{ target.focus(); p.btn.setAttribute("aria-activedescendant", target.id); }catch(e){} }
    }
  }
  function chooseBotPicker(p, value){
    if(!p) return;
    closeBotPicker(p, false);
    if(p.sel.value !== value){
      p.sel.value = value;
      try{ p.sel.dispatchEvent(new Event("change", { bubbles: true })); }catch(e){ if(p.sel.onchange) p.sel.onchange(); }
    } else {
      syncBotPicker(p.sel);
    }
    try{ p.btn.focus(); }catch(e){}
  }
  function bindBotPickerGlobals(){
    if(labBotPickerGlobalBound) return;
    labBotPickerGlobalBound = true;
    document.addEventListener("pointerdown", function(e){
      var t = e.target;
      for(var i = 0; i < labBotPickers.length; i++){
        var p = labBotPickers[i];
        if(!p.open) continue;
        if(p.host.contains(t) || p.menu.contains(t)) continue;
        closeBotPicker(p, false);
      }
    });
    window.addEventListener("resize", function(){ closeAllBotPickers(null, false); });
  }
  function enhanceBotPicker(sel, label){
    if(!sel) return null;
    if(sel.__labBotPicker) return sel.__labBotPicker;
    bindBotPickerGlobals();
    var host = document.createElement("div");
    host.className = "lab-bot-picker";
    sel.parentNode.insertBefore(host, sel);
    host.appendChild(sel);
    sel.classList.add("lab-bot-native");
    sel.setAttribute("aria-hidden", "true");
    sel.tabIndex = -1;

    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lab-bot-trigger";
    btn.id = sel.id + "Btn";
    btn.setAttribute("role", "combobox");
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", sel.id + "Menu");
    btn.innerHTML = '<span class="lab-bot-dot" aria-hidden="true"></span>' +
      '<span class="lab-bot-txt"><span class="lab-bot-name"></span><span class="lab-bot-kind"></span></span>' +
      '<span class="lab-bot-chev" aria-hidden="true"></span>';
    host.appendChild(btn);

    var menu = document.createElement("div");
    menu.className = "lab-bot-menu";
    menu.id = sel.id + "Menu";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", label + " BOT 列表");
    menu.hidden = true;
    document.body.appendChild(menu);

    var p = {
      sel: sel, label: label, host: host, btn: btn, menu: menu, open: false,
      ico: btn.querySelector(".lab-bot-dot"), name: btn.querySelector(".lab-bot-name"),
      kind: btn.querySelector(".lab-bot-kind")
    };
    p.renderOptions = function(){
      menu.innerHTML = "";
      var opts = sel.options;
      for(var i = 0; i < opts.length; i++){
        var opt = opts[i], meta = labBotMeta(opt.value);
        var row = document.createElement("button");
        row.type = "button";
        row.className = "lab-bot-option";
        row.id = sel.id + "Option" + i;
        row.dataset.value = opt.value;
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", opt.value === sel.value ? "true" : "false");
        row.tabIndex = -1;

        var ico = document.createElement("span");
        ico.className = "lab-bot-ico";
        ico.setAttribute("data-tone", meta.tone);
        ico.textContent = meta.glyph;
        row.appendChild(ico);

        var txt = document.createElement("span");
        txt.className = "lab-bot-opt-text";
        var head = document.createElement("span");
        head.className = "lab-bot-opt-head";
        var nm = document.createElement("span");
        nm.className = "lab-bot-opt-name";
        nm.textContent = meta.name;
        head.appendChild(nm);
        var tg = document.createElement("span");
        tg.className = "lab-bot-opt-tag";
        tg.textContent = meta.tag;
        head.appendChild(tg);
        if(meta.isNew){
          var nw = document.createElement("span");
          nw.className = "lab-bot-new";
          nw.textContent = "NEW";
          head.appendChild(nw);
        }
        txt.appendChild(head);
        var ds = document.createElement("span");
        ds.className = "lab-bot-opt-desc";
        ds.textContent = meta.hint;
        txt.appendChild(ds);
        row.appendChild(txt);

        var ck = document.createElement("span");
        ck.className = "lab-bot-check";
        ck.setAttribute("aria-hidden", "true");
        ck.textContent = "✓";
        row.appendChild(ck);

        row.onclick = (function(v){ return function(){ chooseBotPicker(p, v); }; })(opt.value);
        row.onmouseenter = function(){ if(p.open) btn.setAttribute("aria-activedescendant", this.id); };
        menu.appendChild(row);
      }
    };
    p.syncSelection = function(){
      var rows = menu.querySelectorAll(".lab-bot-option");
      for(var i = 0; i < rows.length; i++){
        var want = rows[i].dataset.value === sel.value ? "true" : "false";
        if(rows[i].getAttribute("aria-selected") !== want) rows[i].setAttribute("aria-selected", want);
      }
    };
    menu.onkeydown = function(e){
      var list = Array.prototype.slice.call(menu.querySelectorAll(".lab-bot-option"));
      if(!list.length) return;
      var at = list.indexOf(document.activeElement);
      var next = at;
      if(e.key === "ArrowDown" || e.key === "Down"){ next = at < 0 ? 0 : (at + 1) % list.length; }
      else if(e.key === "ArrowUp" || e.key === "Up"){ next = at < 0 ? list.length - 1 : (at - 1 + list.length) % list.length; }
      else if(e.key === "Home"){ next = 0; }
      else if(e.key === "End"){ next = list.length - 1; }
      else if(e.key === "Escape"){ e.preventDefault(); closeBotPicker(p, true); return; }
      else if(e.key === "Tab"){ closeBotPicker(p, false); return; }
      else return;
      e.preventDefault();
      list[next].focus();
      btn.setAttribute("aria-activedescendant", list[next].id);
    };
    btn.onclick = function(e){
      if(e && e.stopPropagation) e.stopPropagation();
      if(p.open) closeBotPicker(p, true);
      else openBotPicker(p, false);
    };
    btn.onkeydown = function(e){
      if(e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " "){
        e.preventDefault();
        if(!p.open) openBotPicker(p, true);
      } else if(e.key === "Escape" && p.open){
        e.preventDefault(); closeBotPicker(p, true);
      }
    };
    sel.addEventListener("change", function(){ syncBotPicker(sel); });
    sel.__labBotPicker = p;
    labBotPickers.push(p);
    syncBotPicker(sel);
    return p;
  }
  function buildUi(){
    document.title = "AI 对打实验室 · 攻击效率";
    var wrap = el_("boardWrap");
    if(wrap && !el_("labTagA")){
      var tag = document.createElement("div");
      tag.className = "bot-tag";
      tag.id = "labTagA";
      tag.textContent = "DeepSeek-Quad";
      wrap.appendChild(tag);
    }
    var botTag = document.querySelector("#botWrap .bot-tag");
    if(botTag) botTag.textContent = "基准";
    var left = document.querySelector("main.stage .col.side");
    if(left && !el_("labCard")){
      /* ================= 左侧：AI-A 设置卡（贴近左场地；保持紧凑，左栏不出现滚动条） ================= */
      var card = document.createElement("div");
      card.className = "card lab-side-card";
      card.id = "labCard";
      card.innerHTML =
        '<h3>左侧 AI-A · 设置</h3>' +
        '<div class="lab-step lab-bot-field"><span class="lab-bot-label">左侧 AI-A · 内置 BOT</span><select id="labBotSelA">' + labBotOptionsHtml() + '</select></div>' +
        '<div class="lab-bot-status" id="labBotStateA">—</div>' +
        '<table class="lab-tbl">' +
          '<tr><th></th><th id="labColHdrA">DeepSeek-Quad</th><th id="labColHdrB">经典规划器</th></tr>' +
          '<tr><td>攻/块</td><td id="labAEff">0.00</td><td id="labBEff">0.00</td></tr>' +
          '<tr><td>落块</td><td id="labAPcs">0</td><td id="labBPcs">0</td></tr>' +
        '</table>' +
        '<div class="lab-step lab-note" id="labNoteA">DeepSeek-Quad（一井四消）；右侧可单独选择对手 BOT。</div>' +
        '<div class="lab-step lab-viz-row">' +
          '<span class="lab-viz-title">场上可视化</span>' +
          '<label title="用方块同色实线框出 BOT 计划里接下来 1~3 块的落点（第一块 75% 不透明度，后面的块更淡）"><input type="checkbox" id="labVizLanding"> 落点</label>' +
          '<label title="高亮两侧 BOT 各自的建井列"><input type="checkbox" id="labVizWell"> 井列</label>' +
          '<label title="用黄框标出最高洞 / 挖掘目标洞"><input type="checkbox" id="labVizHole"> 最高洞</label>' +
          '<label title="场地左上角的提示文字：目标 / 井列 / 洞坐标 / 落点提示"><input type="checkbox" id="labVizLabel"> 提示文字</label>' +
        '</div>' +
        '<div class="lab-step lab-imp-row">' +
          '<label><input type="checkbox" id="labAsync" checked> 异步规划</label>' +
          '<span id="labAsyncState">—</span>' +
        '</div>' +
        '<details class="lab-adv"><summary>导入 / 导出 DeepSeek-Quad</summary>' +
          '<div class="lab-step lab-imp-row">' +
            '<label class="lab-imp"><input type="file" id="labBotFileA" accept=".js,text/javascript">导入左侧 BOT</label>' +
            '<span id="labBotNameA">DeepSeek-Quad</span>' +
            '<button type="button" id="labBotResetA">还原</button>' +
            '<button type="button" id="labBotExpA">导出</button>' +
          '</div>' +
        '</details>' +
        '<details class="lab-adv"><summary>实验 / 调试</summary>' +
          '<div class="lab-step">' +
            '<label><input type="checkbox" id="labStepMode"> 单步模式</label>' +
            '<button type="button" id="labStepBtn">放一块</button>' +
          '</div>' +
          '<div class="lab-step lab-imp-row">' +
            '<label title="单人练习：关闭右侧对手与普通垃圾行；左侧 AI-A 仍使用上方选择的 BOT（垃圾训练 / 纠错 / 单步模式也保持所选 BOT）"><input type="checkbox" id="labSolo"> 单人练习（无对手）</label>' +
            '<label><input type="checkbox" id="labSameSeq"> 同序列</label>' +
          '</div>' +
          '<div class="lab-step lab-imp-row">' +
            '<label title="单人固定垃圾训练（不依赖对手/CC）：第10块后每12块一波4行，每6波+1行、封顶6行；消行可抵消，0消行下一块抬起"><input type="checkbox" id="labGarbageTrain"> 垃圾训练</label>' +
            '<span id="labTrainState">—</span>' +
          '</div>' +
          '<div class="lab-step lab-imp-row">' +
            '<label title="Nuke：打出的攻击直接变成自己的垃圾（下一块出场前按 cap 抬起，不进攻击条队列）"><input type="checkbox" id="labNuke"> Nuke</label>' +
          '</div>' +
          '<div class="lab-step lab-imp-row lab-corr-row">' +
            '<label title="纠错训练：垃圾训练+单步模式下，BOT 每放一块；你觉得不合适就点「记录并撤销」，再用方向键/旋转手动指定正确落点。记录会导出用于学习。"><input type="checkbox" id="labCorrection"> BOT 纠错训练</label>' +
            '<button type="button" id="labCorrUndo" disabled>记录并撤销</button>' +
            '<button type="button" id="labCorrResume" disabled>继续 BOT</button>' +
            '<button type="button" id="labCorrExport" disabled>导出纠错</button>' +
            '<span id="labCorrState">—</span>' +
          '</div>' +
          '<div class="lab-step lab-imp-row lab-quiz-row">' +
            '<label title="做题模式：随机中期局面，落子前不显示 BOT/CC；你用真实引擎放一块，落子后按 CC 排名判定你与 BOT 谁更优。"><input type="checkbox" id="labQuiz"> 做题模式</label>' +
            '<button type="button" id="labQuizNext" disabled>下一题</button>' +
            '<span id="labQuizState">—</span>' +
          '</div>' +
          '<div class="lab-note" id="labQuizPanel"></div>' +
          '<div class="lab-note" id="labNote">DeepSeek-Quad · 基准（玩家页 BOT）</div>' +
        '</details>' +
        '<details class="lab-adv" id="labAtkFold"><summary>攻击实验面板</summary></details>';
      var stat = el_("sMode") ? el_("sMode").closest(".card") : null;
      if(stat && stat.parentNode) stat.parentNode.insertBefore(card, stat);
      else left.appendChild(card);

      /* ================= 右侧：基准 BOT 设置卡（贴近右场地） ================= */
      var cardB = document.createElement("div");
      cardB.className = "card lab-side-card";
      cardB.id = "labCardB";
      cardB.innerHTML =
        '<h3>对手 · 设置</h3>' +
        '<div class="lab-step lab-bot-field">' +
          '<span class="lab-bot-label">右侧 AI-B · 内置 BOT</span><select id="labOppSel">' + labBotOptionsHtml() + '</select>' +
        '</div>' +
        '<div class="lab-bot-status" id="labCcState">—</div>' +
        '<details class="lab-adv"><summary>导入 / 导出 基准</summary>' +
          '<div class="lab-step lab-imp-row">' +
            '<label class="lab-imp"><input type="file" id="labBotFile" accept=".js,text/javascript">导入右侧 BOT</label>' +
            '<span id="labBotName">基准</span>' +
            '<button type="button" id="labBotReset">还原</button>' +
            '<button type="button" id="labBotExp">导出</button>' +
          '</div>' +
        '</details>' +
        '<details class="lab-adv"><summary>Cold Clear 说明</summary>' +
          '<div class="lab-note" id="labCcNote">© MinusKelvin · MPL-2.0 · ' +
            '<a href="https://github.com/MinusKelvin/cold-clear" target="_blank" rel="noopener">源码</a>' +
            '（构建源码与补丁：_debug/cc/cold-clear-src/、_debug/cc/PATCHES.md）</div>' +
        '</details>';

      /* 基准设置卡放到右侧场地旁：优先右侧 NEXT 列（#botSide，右场地右边）；
         窗口较窄时这些列会被 CSS 隐藏，此时退回到右侧 HOLD 列、再不行就回到左栏，保证设置始终能操作。 */
      function placeCardB(){
        /* 依次尝试：右场地右侧 NEXT 列 → 右场地左侧 HOLD 列 → 左栏（窗口太窄时两列都会被 CSS 隐藏） */
        var cands = [el_("botSide"), el_("botHoldCol")], host = null;
        for(var i = 0; i < cands.length; i++){
          var c = cands[i];
          if(c && getComputedStyle(c).display !== "none"){ host = c; break; }
        }
        if(host){
          if(cardB.parentNode !== host) host.appendChild(cardB);
        }else if(cardB.parentNode !== left){
          left.appendChild(cardB);
        }
      }
      placeCardB();
      window.addEventListener("resize", placeCardB);
      /* 开局前 body 还没有 versus 类，右侧列是 display:none，会先退回左栏；
         记到 window 上，等 start() 之后 / 每次 paint 再归位一次。 */
      window.__labPlaceCardB = placeCardB;

      var st = document.createElement("style");
      st.textContent =
        /* 关键修复：左栏以前被注入 overflow-y:auto，HOLD 画布（比卡片内容宽 12px）被横向滚动条裁掉。
           这里恢复成玩家页的可见溢出行为；左栏内容压紧后本身不会再超高度。 */
        "main.stage>.col.side{overflow:visible}" +
        "main.stage>.col.side:first-child{overflow:visible!important;padding-right:0!important}" +
        "#labCard,#labCardB{flex:0 0 auto}" +
        "#labCard{padding-top:7px;padding-bottom:7px}" +
        "#labCard h3{margin-bottom:5px}" +
        /* 正常情况左栏不滚动（HOLD 完整可见）；用户主动展开「攻击实验面板」时才允许左栏滚动 */
        "main.stage>.col.side:first-child:has(#labAtkFold[open]){overflow-y:auto!important}" +
        ".lab-tbl{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px;font-variant-numeric:tabular-nums}" +
        ".lab-tbl th{font-weight:600;color:var(--dim);padding:2px 4px;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
        ".lab-tbl th:first-child{text-align:left;width:32px}" +
        ".lab-tbl td{padding:1px 4px;text-align:right;border-top:1px solid rgba(255,255,255,.06);white-space:nowrap}" +
        ".lab-tbl td:first-child{text-align:left;color:var(--dim);width:32px}" +
        ".lab-note{margin-top:6px;font-size:10px;color:var(--dim);line-height:1.55;white-space:normal;overflow-wrap:anywhere}" +
        "#labCardB .lab-note{font-size:9px}" +
        ".lab-bot-status{font-size:10px;color:var(--dim);line-height:1.45;margin-top:5px;white-space:normal;overflow-wrap:anywhere}" +
        "#labCcNote a{color:inherit;text-decoration:underline}" +
        ".lab-step{display:flex;align-items:center;gap:8px;margin-top:5px;font-size:11px;color:var(--dim);flex-wrap:wrap}" +
        ".lab-step label{display:flex;align-items:center;gap:4px;cursor:pointer;user-select:none;white-space:normal;line-height:1.35}" +
        /* 场上可视化开关：标题占一行，四个开关按 2×2 排列（左栏很窄，横排会换行成三行） */
        ".lab-viz-row{display:grid;grid-template-columns:1fr 1fr;gap:5px 8px;margin-top:8px;align-items:center}" +
        ".lab-viz-title{grid-column:1 / -1;font-size:11px;color:var(--dim);opacity:.9;white-space:nowrap}" +
        ".lab-viz-row label{white-space:nowrap}" +
        ".lab-viz-row input[type=checkbox]{width:13px;height:13px;margin:0;accent-color:var(--accent);cursor:pointer}" +
        ".lab-step button{font:inherit;font-size:11px;padding:3px 10px;border-radius:6px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:var(--ink);cursor:pointer;white-space:nowrap}" +
        ".lab-step button:active{background:rgba(255,255,255,.14)}" +
        ".lab-imp{cursor:pointer;padding:3px 10px;border-radius:6px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:var(--ink)}" +
        ".lab-imp input{display:none}" +
        "#labBotName,#labBotNameA{max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink)}" +
        ".lab-imp-row{margin-top:5px}" +
        ".lab-adv{margin-top:5px;border-top:1px solid rgba(255,255,255,.08);padding-top:4px}" +
        ".lab-adv summary{cursor:pointer;font-size:11px;color:var(--dim);user-select:none;list-style:none}" +
        ".lab-adv summary::-webkit-details-marker{display:none}" +
        ".lab-adv summary:before{content:'▸ ';color:var(--accent)}" +
        ".lab-adv[open] summary:before{content:'▾ '}" +
        /* 攻击实验面板移进左栏折叠区：面板自身限高滚动，展开也不会把左栏撑出屏幕 */
        "#labAtkFold #atkCard{border:0;background:transparent;padding:2px 0;max-height:min(300px,38vh);overflow:auto}" +
        ".bot-viz{position:absolute;inset:0;pointer-events:none;z-index:3;display:none}" +
        ".viz-well{position:absolute;top:0;bottom:0;display:none;border-left:1px solid rgba(255,255,255,.25);border-right:1px solid rgba(255,255,255,.25)}" +
        ".viz-hole{position:absolute;display:none;box-sizing:border-box;border:2px solid rgba(255,220,80,.95);background:rgba(255,220,80,.22);border-radius:4px}" +
        ".viz-pre{position:absolute;display:block;pointer-events:none}" +
        ".viz-label{position:absolute;left:6px;top:6px;display:none;font-size:11px;color:#fff;background:rgba(0,0,0,.58);padding:2px 6px;border-radius:4px;white-space:nowrap}";
      document.head.appendChild(st);
    }
    if(window.ATKEXP) ATKEXP.buildUi();
    /* 攻击实验面板原本也被塞在左栏（高 475px），会把 HOLD 挤出可视区；
       现在挪进左栏「AI-A 设置」的折叠区，展开时自身限高滚动。 */
    try{
      var atkCard = el_("atkCard"), atkFold = el_("labAtkFold");
      if(atkCard && atkFold && atkCard.parentNode !== atkFold) atkFold.appendChild(atkCard);
    }catch(e){}
    try{
      enhanceBotPicker(el_("labBotSelA"), "左侧 AI-A");
      enhanceBotPicker(el_("labOppSel"), "右侧 AI-B");
    }catch(e){}
    initStepUi();
    initLeftBotUi();
    initVizUi();
    initOppUi();
    updateBotLabels();
    paint();
  }
  /* ---------- 单步模式：勾上后两边都停住，每点一次「放一块」各走一块（方便截图） ----------
     关键：每侧「走完自己那一块」就立刻停，不能等另一侧 ——
     否则先走完的一侧会继续把下一块也放了（这就是「点一下放两块」的原因）。
     两侧都完成（或各自超时）后才解冻。 */
  var stepMode = false, stepWait = false, stepA0 = 0, stepB0 = 0, stepAt = 0;
  var stepDoneA = true, stepDoneB = true;
  var STEP_TIMEOUT = 3000;
  /* BOT 纠错训练：BOT 每放一块 → 记录/撤销 → 用户手动指定落点。 */
  var corrMode = false, corrManual = false, corrSnap = null, corrPieces = 0;
  var corrBefore = null, corrBotAfter = null, corrPlan = [], corrEntry = null, corrLog = [];
  /* 纠错模式下点「放一块」时若正处在「上一块已锁定、下一块还没生成」的空档，
     快照会记下 cur=null + spawnWait=null，撤销后棋盘再也 fall 不出下一块（卡死）。
     所以先挂起，等 cur 就绪的那一拍再真正 arm。 */
  var corrArmPending = false;
  /* ---------- 做题模式：真实引擎载入随机题；落子前不显示 BOT/CC ---------- */
  var quizMode = false, quizIdx = 0, quizQ = null, quizPhase = "idle";
  var quizLastCur = null, quizLock = null, quizUserCells = null, quizResult = null, quizUid = 100000, quizCellUid = 500000;
  var quizStartPieces = 0;
  function corrCompact(st){
    if(!st) return null;
    return { pieces: st.pieces, cur: st.cur, hold: st.hold, next: (st.next || []).slice(0, 5),
      board: st.board, pending: st.pending, lines: st.lines, quads: st.quads };
  }
  function corrUpdateUi(){
    var undo = el_("labCorrUndo"), resume = el_("labCorrResume"), exp = el_("labCorrExport"), st = el_("labCorrState");
    if(undo) undo.disabled = !corrMode || corrManual || !corrBotAfter;
    if(resume) resume.disabled = !corrMode || !corrManual;
    if(exp) exp.disabled = !corrLog.length;
    if(st) st.textContent = !corrMode ? "—" : (corrManual ? "手动指定中：方向键/空格/Z/X/C" : (corrBotAfter ? "BOT 已放一块，可记录撤销" : "点「放一块」让 BOT 落子"));
  }
  try{
    window.__labCorrState = function(){
      return { mode: corrMode, manual: corrManual, hasSnap: !!corrSnap, botDone: !!corrBotAfter,
        logN: corrLog.length, pieces: (typeof pieces !== "undefined") ? pieces : -1,
        last: corrLog.length ? { pieces: corrLog[corrLog.length-1].pieces,
          botPlan: corrLog[corrLog.length-1].botPlan,
          hasUserAfter: !!corrLog[corrLog.length-1].userAfter,
          hasBotAfter: !!corrLog[corrLog.length-1].botAfter } : null };
    };
  }catch(e){}
  function corrWatch(){
    if(!corrMode) return;
    if(corrManual && corrEntry && corrSnap && !corrEntry.userAfter && pieces > (corrSnap.pieces | 0)){
      corrEntry.userAfter = corrCompact(playerState());
      corrEntry.done = true;
      corrManual = false; corrEntry = null;
      plan = []; previewA = null; stepWait = true;
      try{ window.__labInputOff = true; }catch(e){}
      toast("已记录你的落点，可继续 BOT", false);
      corrUpdateUi();
      return;
    }
    if(!corrManual && corrSnap && !corrBotAfter && pieces > (corrSnap.pieces | 0)){
      corrBotAfter = corrCompact(playerState());
      corrPlan = (lastPlanCopy || []).slice();
      corrUpdateUi();
    }
  }
  function corrUndo(){
    if(!corrMode || !corrSnap || !corrBotAfter){ toast("没有可撤销的 BOT 落点", false); return; }
    var rec = { id: Date.now(), seed: (typeof bagSeedActive === "function" ? bagSeedActive() : null),
      pieces: corrPieces, before: corrBefore, botPlan: corrPlan.slice(), botAfter: corrBotAfter, userAfter: null };
    corrLog.push(rec); corrEntry = rec;
    if(!window.__labCorrectionRestore(corrSnap)){ toast("撤销失败", false); corrLog.pop(); corrEntry = null; return; }
    corrManual = true; window.__labCorrectionOn = true;
    try{ window.__labInputOff = false; }catch(e){}   /* 手动指定阶段：允许引擎键盘接管 */
    stepWait = false; stepDoneA = true; stepDoneB = true;
    stepA0 = pieces; stepB0 = (typeof BotField !== "undefined") ? BotField.pieces : 0; stepAt = (typeof performance !== "undefined" ? performance.now() : Date.now());
    plan = []; previewA = null; tickAt = 0;
    corrUpdateUi();
    toast("已撤销 BOT 落点：请手动指定这一块", false);
  }
  function corrResume(){
    if(!corrMode) return;
    corrManual = false; corrEntry = null; corrSnap = null; corrBotAfter = null; corrPlan = [];
    try{ window.__labInputOff = true; }catch(e){}
    window.__labCorrectionOn = true; stepWait = true; plan = []; previewA = null;
    corrUpdateUi();
  }
  function corrExport(){
    var payload = { exportedAt: new Date().toISOString(), mode: "lab-correction",
      seed: (typeof bagSeedActive === "function" ? bagSeedActive() : null),
      seedMode: "garbageTrain", count: corrLog.length, records: corrLog };
    try{
      var blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "blockfall-corrections-" + Date.now() + ".json";
      document.body.appendChild(a); a.click();
      setTimeout(function(){ URL.revokeObjectURL(a.href); if(a.parentNode) a.parentNode.removeChild(a); }, 0);
    }catch(e){ toast("导出失败", false); }
  }
  /* 单人练习：没有对手、没有垃圾行，只看 AI-A 自己的堆叠。
     做法：停掉右侧 BOT 的推进、把它的块数跟 A 同步（绕开「对手领先 2 块就暂停出块」的限速）、
     并让玩家的垃圾行入口变成空操作。 */
  var labSolo = false;
  /* 导入的 BOT（null = 用内置）。文件里用 MatchBot.install({ name, next }) 注册 */
  var importedBot = null;
  var importedBotA = null;
  /* 左右两侧可分别选择同一套内置 BOT：
     quad / h2 / pc(Helium-PC) / zero / classic / cc。Cold Clear 由
     window.createCCCBot() 给左右各建一个独立实例，互不冲掉计划缓存。
     导入的 BOT 优先级最高（两侧各自独立）。所有模式都不再改写所选 BOT。 */
  var leftBotKind = "quad";
  var quadOppEnabled = false;
  var leftBotGen = 0;
  var leftCCCBot = null;
  function leftCcBot(){
    if(!leftCCCBot && typeof window.createCCCBot === "function"){
      leftCCCBot = window.createCCCBot();
      try{
        leftCCCBot._setOnChange(function(){
          if(leftBotKind === "cc" && leftCCCBot && !leftCCCBot.ready()){
            leftBotKind = "classic";
            plan = []; previewA = null; pendingA = false;
            try{ updateBotLabels(); }catch(e){}
          }
        });
      }catch(e){}
    }
    return leftCCCBot;
  }
  function leftCcEffective(){ return !!(leftBotKind === "cc" && leftCCCBot && leftCCCBot.ready()); }
  function leftEffectiveKind(){
    return leftBotKind;
  }
  function leftStatusText(){
    if(importedBotA) return "已导入 · " + (importedBotA.name || "导入 BOT");
    var k = leftEffectiveKind();
    if(k === "h2") return (typeof aiHydrogenPlan === "function") ? "内置 · Hydrogen-TSpin · T-Spin 优先" : "内置规划器缺失（回退经典规划器）";
    if(k === "pc") return (typeof aiHeliumPcPlan === "function") ? "内置 · Helium-PC · 全消优先（最新）" : "内置规划器缺失（回退经典规划器）";
    if(k === "zero") return (typeof window.DeepSeekZeroPlan === "function") ? "内置 · DeepSeek-Zero · 学习版" : "内置规划器缺失（回退经典规划器）";
    if(k === "cc"){
      if(!leftCCCBot) return "Cold Clear 未就绪（回退经典规划器）";
      try{ return leftCCCBot.statusText(); }catch(e){ return "Cold Clear 状态异常"; }
    }
    if(k === "classic") return "经典规划器 · 6-3 堆叠基准";
    return (typeof aiASimplePlan === "function") ? "内置 · DeepSeek-Quad · 一井四消" : "内置规划器缺失（回退经典规划器）";
  }
  function leftLabel(){
    if(importedBotA) return importedBotA.name || "导入 BOT";
    var k = leftEffectiveKind();
    if(k === "h2") return (typeof aiHydrogenPlan === "function") ? "Hydrogen-TSpin" : "经典规划器";
    if(k === "pc") return (typeof aiHeliumPcPlan === "function") ? "Helium-PC" : "经典规划器";
    if(k === "zero") return (typeof window.DeepSeekZeroPlan === "function") ? "DeepSeek-Zero" : "经典规划器";
    if(k === "cc") return leftCcEffective() ? "Cold Clear" : "经典规划器";
    if(k === "classic") return "经典规划器";
    return "DeepSeek-Quad";
  }
  function rightLabel(){
    if(importedBot) return importedBot.name || "导入 BOT";
    var k = rightBotKind();
    if(k === "zero") return "DeepSeek-Zero";
    if(k === "h2") return "Hydrogen-TSpin";
    if(k === "pc") return (typeof aiHeliumPcPlan === "function") ? "Helium-PC" : "经典规划器";
    if(k === "cc") return "Cold Clear";
    if(k === "quad") return (typeof aiASimplePlan === "function") ? "DeepSeek-Quad" : "经典规划器";
    return "经典规划器";
  }
  function leftNoteText(){
    var k = leftEffectiveKind();
    if(k === "h2") return "Hydrogen-TSpin（T-Spin 优先）；右侧可单独选择对手 BOT。";
    if(k === "pc") return "Helium-PC（全消优先 · 最新）；右侧可单独选择对手 BOT。";
    if(k === "zero") return "DeepSeek-Zero（学习版）；右侧可单独选择对手 BOT。";
    if(k === "cc") return "Cold Clear（独立 wasm 实例）；右侧可单独选择对手 BOT。";
    if(k === "classic") return "经典规划器（6-3 堆叠基准）；右侧可单独选择对手 BOT。";
    return "DeepSeek-Quad（一井四消）；右侧可单独选择对手 BOT。";
  }
  function updateBotLabels(){
    var ln = leftLabel(), rn = rightLabel();
    try{
      var a = el_("labTagA"); if(a) a.textContent = ln;
      var bt = document.querySelector("#botWrap .bot-tag"); if(bt) bt.textContent = rn;
      var na = el_("labBotNameA"); if(na && !importedBotA) na.textContent = ln;
      var nb = el_("labBotName"); if(nb && !importedBot) nb.textContent = rn;
      var ha = el_("labColHdrA"); if(ha) ha.textContent = ln;
      var hb = el_("labColHdrB"); if(hb) hb.textContent = rn;
      if(ha) ha.title = ln;
      if(hb) hb.title = rn;
      var note = el_("labNoteA"); if(note) note.textContent = leftNoteText();
      var statusA = el_("labBotStateA");
      if(statusA){
        statusA.textContent = leftStatusText();
        /* 普通内置 BOT 的定位已经显示在触发器的副标题里；这里只在 CC / 导入 BOT 时展开状态行，保持侧栏紧凑。 */
        statusA.hidden = !(importedBotA || leftEffectiveKind() === "cc");
      }
      var selA = el_("labBotSelA");
      if(selA){
        selA.value = leftBotKind;
        selA.disabled = !!importedBotA;
        syncBotPicker(selA);
      }
      var selB = el_("labOppSel");
      if(selB){
        selB.disabled = !!importedBot;
        syncBotPicker(selB);
      }
      window.__labBots = { A: ln, B: rn, kindA: leftEffectiveKind(), kindB: rightBotKind(), importedA: !!importedBotA, importedB: !!importedBot };
    }catch(e){}
  }
  /* 左侧内置 BOT 的一次性整段计划（h2/pc/zero/quad）。返回 null = 交给经典路径 */
  function leftBuiltinPlan(kind, pst){
    if(kind === "h2" && typeof aiHydrogenPlan === "function"){
      try{ return aiHydrogenPlan(pst) || ["hard"]; }catch(e){ return null; }
    }
    if(kind === "pc" && typeof aiHeliumPcPlan === "function"){
      try{ return aiHeliumPcPlan(pst) || ["hard"]; }catch(e){ return null; }
    }
    if(kind === "zero" && typeof window.DeepSeekZeroPlan === "function"){
      try{ return window.DeepSeekZeroPlan(pst) || ["hard"]; }catch(e){ return null; }
    }
    if(kind === "quad" && typeof aiASimplePlan === "function"){
      try{ return aiASimplePlan(pst) || ["hard"]; }catch(e){ return ["hard"]; }
    }
    return null;
  }
  /* 单步冻结预览用：同步拿一份当前左侧 BOT 的计划（经典规划器走同步 botPlanActions） */
  function leftSyncPlan(pst){
    var k = leftEffectiveKind();
    /* Cold Clear 的 next() 是有状态的逐动作接口，冻结预览不做试探性调用，避免消耗它的缓存。 */
    if(k === "cc") return null;
    var p = leftBuiltinPlan(k, pst);
    if(p && p.length) return p;
    if(typeof botPlanActions === "function"){
      try{ return botPlanActions(pst) || ["hard"]; }catch(e){}
    }
    return ["hard"];
  }
  /* 设置左侧计划 + 预览 + 记录（正常对局 / 单步冻结共用）。
     预览统一走 setPreviewA：节流 + 统计（window.__botPreviewStats.applied）和旧路径一致，
     否则「BOT 落点预览没有生效」这类回归检查会看不到应用次数。 */
  function applyLeftPlan(kind, pst, p){
    plan = p || ["hard"];
    lastPlanCopy = plan.slice();
    try{
      window.__lastPlanCopy = lastPlanCopy.slice();
      window.__lastChoice = { left: kind, plan: plan.slice(0, 6) };
    }catch(e){}
    labLogPlan(kind, lastPlanCopy);
    try{
      var __pvT0 = (typeof performance !== "undefined" ? performance.now() : Date.now());
      var __meta = null;
      if(kind === "quad"){
        try{ __meta = (typeof aiASimpleMeta === "function") ? aiASimpleMeta(pst) : null; }catch(e){ __meta = null; }
        if(__meta){ window.__simpleMeta = __meta; wellA = __meta.well; goalA = "well"; }
      } else {
        try{ window.__simpleMeta = null; }catch(e){}
      }
      var __pv = null;
      if(kind === "quad" && typeof aiASimplePreview === "function"){
        __pv = aiASimplePreview(pst, 3, plan);
      } else if(typeof botPreview === "function"){
        __pv = botPreview(pst.board, pst.cur, plan, pst.next, pst.hold, 3, stepMode);
      } else {
        __pv = labPreviewSimple((typeof board !== "undefined") ? board : pst.board, pst, plan);
      }
      if(__meta) __pv = labPreQuadPreview(__pv, board, wellA);
      previewAStats.computeMs = Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - __pvT0) * 10) / 10;
      setPreviewA(__pv);
    }catch(e){ setPreviewA(null); }
  }
  function initLeftBotUi(){
    var sel = el_("labBotSelA");
    if(!sel) return;
    sel.value = leftBotKind;
    sel.onchange = function(){
      var nextKind = sel.value || "quad";
      leftBotKind = nextKind;
      leftBotGen++;                       /* 让在途的经典 Worker 回调作废 */
      plan = []; previewA = null; previewAPending = null; pendingA = false; specPlace = null;
      if(nextKind === "cc"){
        var cc = leftCcBot(), r = null;
        try{
          r = cc ? ((cc.reEnable ? cc.reEnable() : cc.enable()))
            : { ok: false, reason: "缺少 window.createCCCBot（cc-adapter.js 未加载）" };
        }catch(e){ r = { ok: false, reason: String((e && e.message) || e) }; }
        if(!r || !r.ok){
          leftBotKind = "classic";
          try{ if(cc) cc.noteFallback((r && r.reason) || "enable 失败"); }catch(_){}
        } else {
          try{ cc.reset(); }catch(_){}
        }
      } else {
        try{ if(leftCCCBot) leftCCCBot.reset(); }catch(_){}
      }
      sel.value = leftBotKind;
      updateBotLabels();
    };
    updateBotLabels();
  }
  function botImportSource(src, fname){
    var got = null;
    var prevMB = window.MatchBot;
    var shim = {
      install: function(b){ got = b; return true; },
      useDefault: function(){ got = null; },
      getState: function(){ return (typeof BotField !== "undefined") ? BotField.toState() : null; }
    };
    var ret = null;
    window.MatchBot = shim;
    try{
      ret = (new Function("MatchBot", "BotField", "TOT", "COLS", src))(
        shim, (typeof BotField !== "undefined" ? BotField : null), TOT, COLS);
    }finally{
      window.MatchBot = prevMB;
    }
    var bot = got || (ret && typeof ret.next === "function" ? ret : null);
    if(!bot || typeof bot.next !== "function"){
      throw new Error("文件里没有 next(state)：请用 MatchBot.install({ name, next })");
    }
    bot.name = bot.name || fname || "导入的 BOT";
    return bot;
  }
  var origTakeGarbage = null;
  function setSolo(on){
    labSolo = !!on;
    /* Backfire / Nuke 模式下单人也要真的吃垃圾（攻击打回自己 / 直接变垃圾），不能把吃垃圾关掉；
       垃圾训练模式下垃圾由固定波次注入，也必须保留真实的抵消/吃下语义。 */
    var noGarbage = labSolo && !window.__nuke && !window.__garbageTrain;
    if(noGarbage){
      if(!origTakeGarbage){
        origTakeGarbage = playerTakeGarbage;
        playerTakeGarbage = function(){ playerGarbagePending = 0; };
      }
      try{ playerAtk.length = 0; playerGarbagePending = 0; }catch(e){}
    } else if(origTakeGarbage){
      playerTakeGarbage = origTakeGarbage;
      origTakeGarbage = null;
    }
  }
  function stepSettle(){
    if(stepDoneA && stepDoneB) stepWait = false;
  }
  function stepAllowA(){
    if(!stepMode) return true;
    if(!stepWait) return false;
    if(!stepDoneA && pieces > stepA0) stepDoneA = true;      // 这一块已经落下 → 本侧收工
    if(!stepDoneA && (performance.now() - stepAt) > STEP_TIMEOUT) stepDoneA = true;
    stepSettle();
    return !stepDoneA;
  }
  function stepAllowB(){
    if(!stepMode) return true;
    if(!stepWait) return false;
    var bp = (typeof BotField !== "undefined") ? BotField.pieces : 0;
    if(!stepDoneB && bp > stepB0) stepDoneB = true;
    if(!stepDoneB && (performance.now() - stepAt) > STEP_TIMEOUT) stepDoneB = true;
    stepSettle();
    return !stepDoneB;
  }
  function stepArm(){
    if(corrMode){
      /* 出块空档（cur=null）里不拍快照：等下一拍 cur 就绪再 arm，避免撤销后卡死 */
      if(typeof cur !== "undefined" && !cur){ corrArmPending = true; stepWait = false; plan = []; previewA = null; return; }
      try{
        corrSnap = window.__labCorrectionSnap();
        corrPieces = pieces;
        corrBefore = corrCompact(playerState());
        corrBotAfter = null; corrPlan = []; corrEntry = null; corrManual = false;
        window.__labCorrectionOn = true;
      }catch(e){ corrSnap = null; }
    }
    stepA0 = pieces;
    stepB0 = (typeof BotField !== "undefined") ? BotField.pieces : 0;
    stepAt = performance.now();
    stepDoneA = false; stepDoneB = false;
    stepWait = true;
  }
  /* ===== 做题模式 ===== */
  function quizUpdateUi(){
    var st = el_("labQuizState"), nx = el_("labQuizNext");
    if(nx) nx.disabled = !quizMode;
    if(st){
      if(!quizMode) st.textContent = "—";
      else if(!quizQ) st.textContent = "准备中";
      else st.textContent = "第 " + (quizIdx + 1) + " 题 · seed " + quizQ.seed + " · 第 " + quizQ.pieces + " 块 · " + (quizPhase === "reveal" ? "已判定" : "轮到你放块");
    }
  }
  function quizOpenPanel(){
    try{
      var p = el_("labQuizPanel"); if(!p) return;
      var d = p.closest ? p.closest("details") : null;
      if(d) d.open = true;
      if(p.scrollIntoView) p.scrollIntoView({ block: "nearest" });
    }catch(e){}
  }
  function quizBoardFromChars(chars){
    var b = [];
    for(var r=0;r<TOT;r++){
      var row = [];
      for(var c=0;c<COLS;c++){ var ch = chars && chars[r] ? chars[r][c] : null; row.push(ch ? { t: ch, id: ++quizCellUid } : null); }
      b.push(row);
    }
    return b;
  }
  function quizPieceTypeByCC(piece){
    /* CC 的 piece 顺序 I,O,T,L,J,S,Z；页面 TYPES 顺序 I,J,L,O,S,T,Z */
    return ["I","O","T","L","J","S","Z"][piece] || "T";
  }
  function quizFits(type, rot, x, y){
    try{
      var cs = occupied(type, rot, x, y);
      for(var i=0;i<cs.length;i++){
        var c = cs[i][0], r = cs[i][1];
        if(c < 0 || c >= COLS || r < 0 || r >= TOT) return false;
        if(board[r][c]) return false;
      }
      return true;
    }catch(e){ return false; }
  }
  function quizUserCellsNow(){
    var c = quizLock || quizLastCur;
    if(!c) return [];
    try{ return occupied(c.type, c.rot, c.x, c.y); }catch(e){ return []; }
  }
  function quizRank(cells){
    if(!quizQ || !quizQ.cc || !cells || !cells.length) return 999;
    var k = cells.map(function(p){ return p[0] + "," + p[1]; }).sort().join(";");
    for(var i=0;i<quizQ.cc.length;i++){
      var c = quizQ.cc[i].cells;
      var kk = c.map(function(p){ return p[0] + "," + p[1]; }).sort().join(";");
      if(kk === k) return i;
    }
    return 999;
  }
  function quizLoad(idx){
    if(!quizMode) return;
    var list = window.LAB_QUIZ_DATA || [];
    if(!list.length){ toast("题库为空", false); return; }
    quizIdx = ((idx % list.length) + list.length) % list.length;
    quizQ = list[quizIdx];
    quizPhase = "play"; quizLastCur = null; quizLock = null; quizUserCells = null; quizResult = null;
    window.__labQuizOnLock = function(pl){ quizLock = pl; };
    var qp = el_("labQuizPanel"); if(qp){ qp.innerHTML = ""; }
    var q = quizQ;
    /* 真实引擎：直接装载题目的盘面/当前块/HOLD/NEXT */
    try{
      running = true; paused = false; over = false;
      clearing = null; spawnWait = null; curSpawn = null;
      board = quizBoardFromChars(q.beforeChars);
      cur = { type: q.cur.type, rot: q.cur.rot, x: q.cur.x, y: q.cur.y, uid: ++quizUid };
      try{ curState = SHAPES[cur.type][cur.rot]; }catch(e){}
      holdType = q.hold || null;
      queue = (q.next || []).slice();
      canHold = q.canHold !== false;
      pieces = q.pieces | 0;
      lines = 0; b2b = false; combo = 0;
      playerAtk.length = 0; botAtk.length = 0;
      playerGarbagePending = 0;
      plan = []; previewA = null; previewAPending = null; previewAKeyShown = ""; previewAHoldUntil = 0;
      lastPlanCopy = []; wellA = -1;
      quizStartPieces = pieces;
      window.__labInputOff = false;
      var ov = document.getElementById("overlay"); if(ov) ov.classList.add("hide");
      try{ paint(); }catch(e){}
    }catch(e){ toast("装载题目失败：" + e.message, false); return; }
    quizUpdateUi();
    quizOpenPanel();
  }
  function quizTick(){
    if(!quizMode || quizPhase !== "play" || !quizQ) return;
    if(cur && pieces === quizStartPieces && cur.uid === quizUid){
      quizLastCur = { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y };
    }
    if(pieces > quizStartPieces){
      quizFinalize();
    }
  }
  function quizFinalize(){
    if(!quizQ || quizPhase === "reveal") return;
    var cells = quizUserCellsNow();
    if(!cells.length && cur){
      /* 兜底：如果锁块发生在两次 tick 之间，用当前块的落点推不出，就用题目的当前块做一次硬降位置 */
      try{
        var y = cur.y;
        while(quizFits(cur.type, cur.rot, cur.x, y + 1)) y++;
        cells = occupied(cur.type, cur.rot, cur.x, y);
      }catch(e){}
    }
    quizUserCells = cells;
    var uRank = quizRank(cells);
    var bRank = (quizQ.bot && quizQ.bot.rank >= 0 && quizQ.bot.rank < quizQ.cc.length) ? quizQ.bot.rank : 999;
    var verdict = uRank < bRank ? "你更好" : (uRank > bRank ? "BOT 更好" : "CC 无法区分");
    quizResult = { userRank: uRank, botRank: bRank, verdict: verdict, cells: cells };
    quizPhase = "reveal";
    try{ paused = true; window.__labInputOff = true; }catch(e){}
    quizRenderResult();
    quizUpdateUi();
  }
  function quizRankLabel(r){
    if(r === 999) return "不在 CC 前" + (quizQ && quizQ.cc ? quizQ.cc.length : "?");
    return "CC #" + (r + 1);
  }
  function quizRenderResult(){
    var p = el_("labQuizPanel"); if(!p || !quizQ || !quizResult) return;
    var u = quizRankLabel(quizResult.userRank), b = quizRankLabel(quizResult.botRank);
    var top = quizQ.cc && quizQ.cc[0];
    var html = '<div class="lab-quiz-verdict ' + (quizResult.verdict === "你更好" ? "win" : (quizResult.verdict === "BOT 更好" ? "lose" : "tie")) + '">CC 判定：' + quizResult.verdict + '</div>';
    html += '<div class="lab-quiz-meta">你的落点：' + u + ' · BOT 落点：' + b + '</div>';
    if(top) html += '<div class="lab-quiz-meta">CC top1：' + quizPieceTypeByCC(top.piece) + (top.hold ? '（需先换牌）' : '') + ' · ' + JSON.stringify(top.cells) + '</div>';
    html += '<div class="lab-quiz-meta"><button type="button" id="labQuizShowUser">看我的盘面</button> <button type="button" id="labQuizShowBot">看 BOT 盘面</button> <button type="button" id="labQuizShowCC">看 CC top1</button></div>';
    html += '<details><summary>CC 前 8 候选</summary><div class="lab-quiz-cands">';
    for(var i=0;i<Math.min(8, quizQ.cc.length);i++){
      var c = quizQ.cc[i];
      html += '<div>#' + (i+1) + ' ' + quizPieceTypeByCC(c.piece) + (c.hold ? '（Hold）' : '') + ' rot' + c.rotation + ' ' + JSON.stringify(c.cells) + '</div>';
    }
    html += '</div></details>';
    p.innerHTML = html;
    quizOpenPanel();
    var su = el_("labQuizShowUser"), sb = el_("labQuizShowBot"), sc = el_("labQuizShowCC");
    if(su) su.onclick = function(){ quizShow("user"); };
    if(sb) sb.onclick = function(){ quizShow("bot"); };
    if(sc) sc.onclick = function(){ quizShow("cc"); };
  }
  function quizShow(mode){
    if(!quizQ) return;
    var base = quizBoardFromChars(quizQ.beforeChars);
    var cells = [], type = "T";
    if(mode === "user"){ cells = quizUserCells || []; type = (quizLock || quizLastCur) ? (quizLock || quizLastCur).type : "T"; }
    else if(mode === "bot"){ cells = quizQ.bot.cells || []; type = quizQ.bot.type || "T"; }
    else if(mode === "cc" && quizQ.cc && quizQ.cc[0]){ cells = quizQ.cc[0].cells || []; type = quizPieceTypeByCC(quizQ.cc[0].piece); }
    for(var i=0;i<cells.length;i++){
      var c = cells[i][0], r = cells[i][1];
      if(r>=0 && r<TOT && c>=0 && c<COLS) base[r][c] = { t: type, id: ++quizCellUid };
    }
    try{ board = base; cur = null; paused = true; paint(); }catch(e){}
  }
  function quizToggle(on){
    quizMode = !!on;
    var cb = el_("labQuiz");
    if(cb) cb.checked = quizMode;
    if(quizMode){
      try{
        var solo = el_("labSolo");
        if(solo && !solo.checked){ solo.checked = true; setSolo(true); }
      }catch(e){}
      window.__labCorrectionOn = true;
      quizLoad(0);
      quizOpenPanel();
      toast("做题模式：用真实引擎放一块，落子后看 CC 判定", false);
    }else{
      quizQ = null; quizPhase = "idle"; try{ paused = false; window.__labInputOff = true; window.__labQuizOnLock = null; }catch(e){}
      var qp = el_("labQuizPanel"); if(qp) qp.innerHTML = "";
    }
    quizUpdateUi();
  }
  function quizNext(){
    if(!quizMode) return;
    quizLoad(quizIdx + 1);
    try{ paused = false; window.__labInputOff = false; }catch(e){}
  }
  try{
    window.__labQuizState = function(){
      return { mode: quizMode, phase: quizPhase, idx: quizIdx, pieces: (typeof pieces !== "undefined" ? pieces : -1),
        startPieces: quizStartPieces, userCells: quizUserCells, result: quizResult, lock: quizLock,
        q: quizQ ? { seed: quizQ.seed, pieces: quizQ.pieces, botRank: quizQ.bot.rank } : null };
    };
    window.__labQuizLoad = function(i){ if(quizMode) quizLoad(i); };
    window.__labQuizFinalize = function(){ if(quizMode) quizFinalize(); };
  }catch(e){}
  function initStepUi(){
    var cb = el_("labStepMode"), btn = el_("labStepBtn"), solo = el_("labSolo");
    if(!cb || !btn) return;
    btn.disabled = !cb.checked;
    cb.onchange = function(){
      stepMode = !!cb.checked;
      stepWait = false;                 // 进入单步后立刻停住
      btn.disabled = !stepMode;
      stepPrevUid = -1;                 // 重新进入单步：允许立刻预规划当前块
      if(stepMode){ plan = []; previewA = null; }   // 清掉旧的计划/预览，冻结预览会重算
    };
    btn.onclick = function(){
      if(!cb.checked){ cb.checked = true; stepMode = true; btn.disabled = false; }
      stepPrevUid = -1;
      stepArm();
    };
    if(solo){
      solo.onchange = function(){ setSolo(solo.checked); try{ updateBotLabels(); }catch(e){} };
    }
    /* 垃圾训练：单人 + 固定波次垃圾（不依赖对手/CC） */
    var gtCb = el_("labGarbageTrain");
    if(gtCb){
      gtCb.checked = !!window.__garbageTrain;
      gtCb.onchange = function(){
        window.__garbageTrain = !!gtCb.checked;
        if(window.__garbageTrain){
          if(solo && !solo.checked) solo.checked = true;
          setSolo(true);
          garbageTrainReset();
          try{ playerAtk.length = 0; playerGarbagePending = 0; }catch(e){}
        } else {
          setSolo(solo ? !!solo.checked : false);
        }
        try{ start(); }catch(e){}
        try{ updateBotLabels(); }catch(e){}
      };
    }
    /* BOT 纠错训练：强制 垃圾训练 + 单人 + 单步 */
    var corrCb = el_("labCorrection"), corrUndoBtn = el_("labCorrUndo"), corrResumeBtn = el_("labCorrResume"), corrExpBtn = el_("labCorrExport");
    if(corrCb){
      corrCb.onchange = function(){
        corrMode = !!corrCb.checked;
        window.__labCorrectionOn = corrMode;
        if(corrMode){
          var gt = el_("labGarbageTrain");
          if(gt && !gt.checked){ gt.checked = true; gt.onchange(); }
          if(solo && !solo.checked){ solo.checked = true; solo.onchange(); }
          if(!stepMode && cb){ cb.checked = true; cb.onchange(); }
          corrSnap = null; corrManual = false; corrBotAfter = null; plan = []; previewA = null;
        } else {
          corrManual = false; corrSnap = null; corrEntry = null;
          try{ window.__labInputOff = true; }catch(e){}
        }
        corrUpdateUi();
      };
      if(corrUndoBtn) corrUndoBtn.onclick = corrUndo;
      if(corrResumeBtn) corrResumeBtn.onclick = corrResume;
      if(corrExpBtn) corrExpBtn.onclick = corrExport;
      /* 手动指定落点直接复用引擎的全局键盘处理（方向键/空格/Z/X/C）；
         这里不能再加一份 keydown，否则会双触发。 */
      corrUpdateUi();
    }
    /* 做题模式 */
    var quizCb = el_("labQuiz"), quizNextBtn = el_("labQuizNext");
    if(quizCb){
      quizCb.onchange = function(){ quizToggle(quizCb.checked); };
      if(quizNextBtn) quizNextBtn.onclick = quizNext;
    }
    quizUpdateUi();
    /* Backfire：打出的攻击进入自己的攻击条（自我攻击）。单人模式下也真的吃垃圾。
       ⚠ 默认关：只有 URL 带 `#backfire=1`（引擎启动时读 hash）才默认勾上。
       以前这里会从 localStorage("lab.backfire") 恢复上次的选择 —— 结果是「打开页面」
       经常直接就是开着的，容易把带 Backfire 的一局当成基准。现在不再恢复、也不再写。 */
    var nkCb = el_("labNuke");
    if(nkCb && window.__nuke) window.__backfire = false;
    /* Nuke：攻击直接变垃圾（不经过攻击条的抵消 / 吃下队列）。 */
    if(nkCb){
      nkCb.checked = !!window.__nuke;
      nkCb.onchange = function(){
        window.__nuke = !!nkCb.checked;
        if(window.__nuke) window.__backfire = false;
        setSolo(solo ? !!solo.checked : false);
        try{ start(); }catch(e){}
      };
    }
    /* 链接参数：方便把「某个种子的某一局」直接发给别人看。
       #step=1 自动进单步模式（点"放一块"逐块看）；#solo=1 自动开单人。 */
    try{
      const h = (typeof location !== "undefined" && location.hash) || "";
      if(/(?:^|[#&])step=1/.test(h)){ cb.checked = true; cb.onchange(); }
      if(solo && /(?:^|[#&])solo=1/.test(h)){ solo.checked = true; solo.onchange(); }
      var gtHash = el_("labGarbageTrain");
      if(gtHash && /(?:^|[#&])garbagetrain=1/.test(h)){ gtHash.checked = true; if(gtHash.onchange) gtHash.onchange(); }
    }catch(e){}
    /* 同序列：两侧拿同一条 bag 序列（第 N 块完全相同）。切换后重开一局，两侧队列才会重建。 */
    var sameSeqCb = el_("labSameSeq");
    if(sameSeqCb){
      sameSeqCb.checked = !!labSameSeq;
      sameSeqCb.onchange = function(){
        labSameSeq = !!sameSeqCb.checked;
        try{ localStorage.setItem("lab.sameSeq", labSameSeq ? "1" : "0"); }catch(e){}
        try{ start(); }catch(e){}
      };
    }
    var asyncCb = el_("labAsync");
    if(asyncCb){
      asyncCb.checked = labUseWorker;
      asyncCb.onchange = function(){
        labUseWorker = !!asyncCb.checked;
        if(labUseWorker){ try{ labEnsureClients(); }catch(e){} }
        else { clientA = null; clientB = null; pendingA = false; pendingB = false; }
        labSetAsyncState();
      };
      labSetAsyncState();
    }
    /* 导出：生成一个**自包含**的可导入 BOT 文件（classic 规划器整段源码 + 基因默认值 + 状态驱动）。
       —— 旧版只导出 LabBotKit.plan 的一层薄包装，离开实验室页就跑不了；现在直接把页面里内联的
       BOT 区原文（botRegionSource）连同驱动一起打包，玩家页/实验室页都能导入。
       仓库里的标准导出文件由 tools/gen-bots.mjs 生成，两者模板一致。 */
    function labBotSourceText(kind){
      var nm = (kind === "A") ? "DeepSeek-Quad（经典规划器导出）" : "基准（经典规划器导出）";
      var adv = (kind === "A");
      var src = "";
      try{ src = botRegionSource(); }catch(e){ src = ""; }
      if(!src) return "/* 导出失败：页面里没有 BOT-BEGIN/BOT-END 内联规划器区 */\n";
      var gene = {};
      try{ for(var gk in BOT_GENE_DEFAULT) gene[gk] = BOT_GENE_DEFAULT[gk]; }catch(e){}
      if(adv){ gene.atk = (gene.atk || 0) + 0.6; gene.tspin = 3; }   /* 实验室 AI-A 的基因调优 */
      var geneVer = 0;
      try{ geneVer = (typeof BOT_GENE_VER !== "undefined") ? BOT_GENE_VER : 0; }catch(e){}
      return "/* ============================================================\n" +
        "   " + nm + " · 完整导出（可直接导入游戏页）\n" +
        "   ------------------------------------------------------------\n" +
        "   由「AI 对打实验室」导出：经典规划器整段源码 + 引擎依赖检查 + 基因默认值 + 状态驱动。\n" +
        "   依赖：游戏引擎全局（TOT/COLS/BUF/TYPES/SHAPES/occupied/kickTable/attackLines/\n" +
        "         sfxComboAttack/stackHeight/versusMode/atkTotal/vsStats），玩家页和实验室页都有。\n" +
        "   仓库标准导出文件由 tools/gen-bots.mjs 生成（模板与本文件一致）。\n" +
        "   ============================================================ */\n" +
        "(function(){\n" +
        "  \"use strict\";\n" +
        "  var NEED = [\"TOT\",\"COLS\",\"BUF\",\"TYPES\",\"SHAPES\",\"occupied\",\"kickTable\",\"attackLines\",\n" +
        "              \"sfxComboAttack\",\"stackHeight\",\"versusMode\",\"atkTotal\",\"vsStats\"];\n" +
        "  (function(){\n" +
        "    var miss = [];\n" +
        "    for(var i=0;i<NEED.length;i++){\n" +
        "      try{ if(typeof eval(NEED[i]) === \"undefined\") miss.push(NEED[i]); }catch(e){ miss.push(NEED[i]); }\n" +
        "    }\n" +
        "    if(miss.length) throw new Error(\"导出的 DeepSeek-Quad 缺少引擎依赖: \" + miss.join(\", \"));\n" +
        "  })();\n" +
        "  var BOT_GENE_VER = " + Number(geneVer) + ";\n" +
        "  var BOT_GENE_DEFAULT = " + JSON.stringify(gene) + ";\n" +
        "  var botGene = {}; for(var gk2 in BOT_GENE_DEFAULT) botGene[gk2] = BOT_GENE_DEFAULT[gk2];\n" +
        "/* ======================== 规划器源码（页面内联原文） ======================== */\n" +
        src + "\n" +
        "/* ====================== 规划器源码结束 ====================== */\n" +
        "  var myWell = -1, myGoal = \"well\", myQuads = 0, myStack = 0;\n" +
        "  var myDigAt = 0, myDigHoles = 0, myNoDig = 0, myDigCover = 0;\n" +
        "  var plan = [];\n" +
        "  function planOnce(state){\n" +
        "    var sk = (state.__side === \"A\") ? \"P\" : \"B\";\n" +
        "    vsStats.P.clear[4] = state.quads | 0;\n" +
        "    vsStats.B.clear[4] = state.quadsOpp | 0;\n" +
        "    vsStats[sk].lines = state.lines | 0;\n" +
        "    lines = state.lines | 0;\n" +
        "    pieces = state.pieces | 0;\n" +
        "    b2b = !!state.b2b;\n" +
        "    combo = (state.combo === undefined) ? combo : (state.combo | 0);\n" +
        "    botAtkQueue = (state.garbageWaves || []).slice();\n" +
        "    botWellCol = myWell; botWellW = 1; botWellForce = -1;\n" +
        "    botGoal = myGoal; botGoalQuads = myQuads; botGoalStackUntil = myStack;\n" +
        "    botGoalDigAt = myDigAt; botGoalDigHoles = myDigHoles; botGoalNoDigUntil = myNoDig;\n" +
        "    botGoalDigCoverSum = myDigCover;\n" +
        "    botGoalSide = sk;\n" +
        "    var p = null;\n" +
        "    try{ p = botPlanActions(state); }catch(e){ p = [\"hard\"]; }\n" +
        "    myWell = botWellCol; myGoal = botGoal; myQuads = botGoalQuads; myStack = botGoalStackUntil;\n" +
        "    myDigAt = botGoalDigAt; myDigHoles = botGoalDigHoles; myNoDig = botGoalNoDigUntil;\n" +
        "    myDigCover = botGoalDigCoverSum;\n" +
        "    return (p && p.length) ? p : [\"hard\"];\n" +
        "  }\n" +
        "  MatchBot.install({\n" +
        "    name: \"" + nm + "\",\n" +
        "    next: function(state){\n" +
        "      if(!state || !state.cur) return null;\n" +
        "      if(!plan.length) plan = planOnce(state);\n" +
        "      return plan.shift() || null;\n" +
        "    }\n" +
        "  });\n" +
        "})();\n";
    }
    function labDownload(text, fname){
      var blob = new Blob([text], { type: "text/javascript;charset=utf-8" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      setTimeout(function(){ URL.revokeObjectURL(a.href); if(a.parentNode) a.parentNode.removeChild(a); }, 0);
    }
    /* 导入 BOT：读文件 → 用 MatchBot.install 捕获 → 装到指定一侧 */
    function wireImport(fileId, nameId, resetId, exportId, setBot, dftName, kind){
      var fileIn = el_(fileId), botName = el_(nameId), botReset = el_(resetId), expBtn = el_(exportId);
      if(fileIn) fileIn.onchange = function(){
        var f = fileIn.files && fileIn.files[0];
        if(!f) return;
        var fr = new FileReader();
        fr.onload = function(){
          try{
            var bot = botImportSource(String(fr.result), f.name);
            setBot(bot);
            if(botName) botName.textContent = bot.name;
            try{ updateBotLabels(); }catch(e){}
          }catch(e){
            if(botName) botName.textContent = "导入失败";
            try{ console.error(e); }catch(_){}
            alert("导入失败：" + (e && e.message ? e.message : e));
          }
        };
        fr.onerror = function(){ if(botName) botName.textContent = "读取失败"; };
        fr.readAsText(f);
      };
      if(botReset) botReset.onclick = function(){
        setBot(null);
        if(botName) botName.textContent = dftName;
        if(fileIn) fileIn.value = "";
        try{ updateBotLabels(); }catch(e){}
      };
      if(expBtn) expBtn.onclick = function(){
        labDownload(labBotSourceText(kind), kind === "A" ? "DeepSeek-Quad-BOT.js" : "基准-BOT.js");
      };
    }
    wireImport("labBotFileA", "labBotNameA", "labBotResetA", "labBotExpA", function(b){
      importedBotA = b; plan = []; previewA = null;
    }, "DeepSeek-Quad", "A");
    wireImport("labBotFile", "labBotName", "labBotReset", "labBotExp", function(b){
      importedBot = b; vsBotPlan = []; previewB = null;
    }, "基准", "B");
    /* 自动化测试入口：直接把文本安装到 AI-A / 基准，避免 headless 文件选择 */
    try{
      /* 无头测试用：让 CDP 能拿到「导出」按钮会写出的文件内容，验证导出自包含可重导入 */
      try{ window.__labBotSourceText = labBotSourceText; }catch(e){}
      window.__labImportA = function(text, name){
        var b = botImportSource(String(text), name || "AI-A-test");
        importedBotA = b; plan = []; previewA = null;
        var n = el_("labBotNameA"); if(n) n.textContent = b.name;
        return b.name;
      };
      window.__labImportB = function(text, name){
        var b = botImportSource(String(text), name || "基准-test");
        importedBot = b; vsBotPlan = []; previewB = null;
        var n = el_("labBotName"); if(n) n.textContent = b.name;
        return b.name;
      };
    }catch(e){}
  }
  function setT(id, v){ var n = el_(id); if(n) n.textContent = v; }
  /* 场上可视化：把 BOT 正在做的事画在棋盘上（建井列 / 预判洞 / 挖掘目标） */
  function ensureViz(wrapId, id){
    var wrap = el_(wrapId); if(!wrap) return null;
    var v = el_(id);
    if(!v){
      v = document.createElement("div"); v.id = id; v.className = "bot-viz";
      v.innerHTML = '<div class="viz-well"></div><canvas class="viz-pre"></canvas><div class="viz-hole"></div><div class="viz-label"></div>';
      wrap.appendChild(v);
    }
    return v;
  }
  function topHoleRow(bd, c){
    var seen = false;
    for(var r=0;r<TOT;r++){ if(bd[r][c]) seen = true; else if(seen) return r; }
    return -1;
  }
  /* 落点轮廓的绘制规格（用户 2026-12-10 最终指定）：
     和「垃圾行抬升预览」同一套**像素对齐**画法：设备像素整数坐标 + fillRect 整段填充，
     不做半像素 / 抗锯齿处理；线宽按 2 CSS px 换算后**向下取整**到设备像素
     （`max(1, floor(2*dpr))`）：125% 下取 2 设备像素（1.6 CSS px，宁可偏细也不取整变粗），
     100% / 150% / 200% 仍正好是 2 CSS px；
     颜色跟随方块类型（COLOR[type]），不透明度 75%，第 2/3 块更淡以区分先后。
     坐标直接使用主场地同一套设备像素网格（cellDev / FIELD_TOP_ROW），
     所以和棋盘逐像素对齐，缩放 / dpr 变化也不需要重算比例。 */
  var VIZ_LAND_FALLBACK = "rgb(168,174,188)";   // 只有颜色表里查不到该块型时才用
  var VIZ_LAND_ALPHA = [0.75, 0.45, 0.26];
  /* 实线：一条 fillRect 画完整段（整数设备像素），不做虚线 / 半像素分段 */
  function vizLineH(ctx, xa, xb, y, lw){
    xa = Math.round(xa); xb = Math.round(xb); y = Math.round(y);
    if(xb > xa) ctx.fillRect(xa, y, xb - xa, lw);
  }
  function vizLineV(ctx, x, ya, yb, lw){
    x = Math.round(x); ya = Math.round(ya); yb = Math.round(yb);
    if(yb > ya) ctx.fillRect(x, ya, lw, yb - ya);
  }
  /* 可视化开关的界面：勾选状态来自 vizOn（localStorage），改动立即重绘并保存 */
  function initVizUi(){
    var sws = [
      ["labVizLanding", "landing"], ["labVizWell", "well"],
      ["labVizHole", "hole"], ["labVizLabel", "label"]
    ];
    for(var i=0;i<sws.length;i++){
      var cb = el_(sws[i][0]);
      if(!cb) continue;
      cb.checked = !!vizOn[sws[i][1]];
      cb.onchange = (function(key, box){
        return function(){
          vizOn[key] = !!box.checked;
          saveViz();
          try{ paint(); }catch(e){}
        };
      })(sws[i][1], cb);
    }
  }
  function updateViz(id, bd, well, goal, preview){
    var wrapId = id === "vizA" ? "boardWrap" : "botWrap";
    var wrap = el_(wrapId); if(!wrap) return;
    var canvas = el_(id === "vizA" ? "board" : "botBoard"); if(!canvas) return;
    var v = ensureViz(wrapId, id);
    if(!v) return;
    /* 全部关掉时整层隐藏（连透明 canvas 也不占绘制 / 事件） */
    var anyViz = vizOn.landing || vizOn.well || vizOn.hole || vizOn.label;
    v.style.display = anyViz ? "block" : "none";
    if(!anyViz) return;
    var band = v.querySelector(".viz-well"), hole = v.querySelector(".viz-hole"), label = v.querySelector(".viz-label");
    if(!band) return;
    /* 对齐：画布内容区（去掉 1px 边框）才是棋盘像素的起点；
       纵向的格子定义是 rowY(r) = (r - BUF + 0.5) * cell —— 可见区顶部是缓冲行的下半格，
       所以格子顶边要从「半格」开始算，高度按 VIS_ROWS(=ROWS+0.5) 分配。
       以前用 (r-BUF)*ch、ch 按 ROWS 算，整体会往上偏半格、格子还被拉高 2.5%。 */
    var wr = wrap.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
    var bx = canvas.clientLeft || 0, by = canvas.clientTop || 0;
    /* 场地画布现在向上多画了「场地上方」的透明缓冲行（单块绘制区）：
       可视化层要按「场地那 20.5 行」对齐，不能直接用整张画布的高度（否则整体上移 + 拉伸）。 */
    var sideKey = (id === "vizA") ? "player" : "bot";
    var upCss = (typeof FIELD_UP_DEV === "object" && FIELD_UP_DEV) ? ((FIELD_UP_DEV[sideKey] | 0) / (dpr || 1)) : 0;
    var fieldW = (canvas.clientWidth || cr.width);
    var fieldH = Math.max(1, (canvas.clientHeight || cr.height) - upCss);
    var cw = fieldW / COLS;
    var ch = fieldH / VIS_ROWS;
    if(!(cw > 0) || !(ch > 0)) return;
    var ox = cr.left - wr.left + bx, oy = cr.top - wr.top + by + upCss;
    v.style.inset = "0";
    var colors = { well: "rgba(80,150,255,.26)", dig: "rgba(255,120,80,.26)", stack: "rgba(200,200,200,.16)" };
    var names = { well: "建井", dig: "挖掘", stack: "进攻/整理" };
    var hs = botHoleState(bd);
    if(vizOn.well && well >= 0 && well < COLS){
      band.style.display = "block";
      band.style.left = (ox + well * cw) + "px";
      band.style.width = cw + "px";
      band.style.top = oy + "px";
      band.style.bottom = "auto";
      band.style.height = fieldH + "px";
      band.style.background = colors[goal] || colors.stack;
    } else {
      band.style.display = "none";
    }
    var hr = -1, hc = -1;
    if(hs.holes > 0){ hr = hs.topRow; hc = hs.topCol; }
    else if(well >= 0){ hr = topHoleRow(bd, well); hc = well; }
    if(vizOn.hole && hr >= 0 && hr >= BUF){
      hole.style.display = "block";
      hole.style.left = (ox + hc * cw) + "px";
      hole.style.top = (oy + (hr - BUF + 0.5) * ch) + "px";
      hole.style.width = cw + "px";
      hole.style.height = ch + "px";
    } else {
      hole.style.display = "none";
    }
    /* 接下来几块的落点预览：只画方块的外侧框线（同块相邻的边不画）。
       样式 = 垃圾行抬升预览同款像素级画法，但改成实线、颜色跟随方块类型；
       2 CSS px / 75%，第 1 块最实、后面的块渐淡。 */
    var list = preview || [];
    var pre = v.querySelector(".viz-pre");
    if(pre){
      if(!vizOn.landing){
        pre.style.display = "none";
        /* 隐藏时把旧像素清掉，重新打开不会闪一帧旧框 */
        if(pre.width || pre.height){
          var pclear = pre.getContext("2d");
          pclear.setTransform(1, 0, 0, 1, 0, 0);
          pclear.clearRect(0, 0, pre.width, pre.height);
        }
      } else {
        var boardW = canvas.width || Math.round(cw * COLS * (dpr || 1));
        /* 只覆盖场地那 20.5 行（画布上方是透明缓冲行，不参与落点预览） */
        var boardH = Math.max(1, Math.round(fieldH * (dpr || 1)));
        if(pre.width !== boardW || pre.height !== boardH){ pre.width = boardW; pre.height = boardH; }
        pre.style.display = "block";
        pre.style.left = ox + "px";
        pre.style.top = oy + "px";
        pre.style.width = cr.width + "px";
        pre.style.height = fieldH + "px";
        var pctx = pre.getContext("2d");
        pctx.setTransform(1, 0, 0, 1, 0, 0);       // 直接按设备像素画 = 与主场地同一网格
        pctx.clearRect(0, 0, pre.width, pre.height);
        var dev = cellDev || (boardW / COLS);
        var ftr = (typeof FIELD_TOP_ROW === "number") ? FIELD_TOP_ROW : (BUF - 0.5);
        var lw = Math.max(1, Math.floor(2 * dpr));      // 向下取整：125% 下 2 设备像素，不取整变粗
        var firstVisible = Math.ceil(ftr);
        for(var pi = 0; pi < list.length; pi++){
          var pl = list[pi];
          if(!pl || !pl.type) continue;
          var cs;
          try{ cs = occupied(pl.type, pl.rot, pl.x, pl.y); }catch(e){ continue; }
          var inSet = {};
          for(var ci = 0; ci < cs.length; ci++) inSet[cs[ci][0] + "," + cs[ci][1]] = 1;
          pctx.globalAlpha = (VIZ_LAND_ALPHA[pi] != null) ? VIZ_LAND_ALPHA[pi] : VIZ_LAND_ALPHA[2];
          pctx.fillStyle = (typeof COLOR !== "undefined" && COLOR[pl.type]) ? COLOR[pl.type] : VIZ_LAND_FALLBACK;
          for(var cj = 0; cj < cs.length; cj++){
            var cc = cs[cj][0], rr = cs[cj][1];
            if(rr < firstVisible || rr >= TOT) continue;
            var x0 = cc * dev, y0 = (rr - ftr) * dev, x1 = x0 + dev, y1 = y0 + dev;
            if(!inSet[cc + "," + (rr - 1)]) vizLineH(pctx, x0, x1, y0 - (lw >> 1), lw);
            if(!inSet[cc + "," + (rr + 1)]) vizLineH(pctx, x0, x1, y1 - (lw >> 1), lw);
            if(!inSet[(cc - 1) + "," + rr]) vizLineV(pctx, x0 - (lw >> 1), y0, y1, lw);
            if(!inSet[(cc + 1) + "," + rr]) vizLineV(pctx, x1 - (lw >> 1), y0, y1, lw);
          }
        }
        pctx.globalAlpha = 1;
      }
    }
    if(!vizOn.label){ label.style.display = "none"; return; }
    var txt = (names[goal] || goal);
    if(well >= 0) txt += " · 井列 " + well;
    else txt += " · 无井列";
    if(id === "vizA" && window.__simpleMeta){
      var sm = window.__simpleMeta;
      txt += " · I-only(深≥3) 左" + sm.regL + "/右" + sm.regR + " 格" + sm.left + "/" + sm.right;
      if(sm.totalRegions >= 2) txt += " ⚠>1";
    }
    if(hr >= 0) txt += (goal === "dig" ? " · 目标洞 " : " · 预判洞 ") + hc + "," + hr;
    if(vizOn.landing && list.length > 1) txt += " · 实线为落点";
    label.textContent = txt;
    label.style.display = "block";
    label.style.left = (ox + 4) + "px";
    label.style.top = (oy + 4) + "px";
  }
  function paint(){
    try{ flushPreviewA(); }catch(e){}
    if(!el_("labCard")) return;
    try{ if(window.__labPlaceCardB) window.__labPlaceCardB(); }catch(e){}
    function eff(s){ return (s.atk / Math.max(1, s.pieces)).toFixed(2); }
    setT("labAEff", eff(vsStats.P)); setT("labBEff", eff(vsStats.B));
    setT("labAPcs", vsStats.P.pieces); setT("labBPcs", vsStats.B.pieces);
    var note = el_("labNote");
    if(note){
      var goalLabel = ({ well: "建井", dig: "挖掘", stack: "进攻/整理" })[goalA] || goalA;
      note.textContent = "DeepSeek-Quad 目标: " + goalLabel + " · 井列 " +
        (wellA >= 0 ? wellA : "—") + " / 基准 井列 " + (wellB >= 0 ? wellB : "—");
      if(window.__garbageTrain) note.textContent += " · 垃圾训练 波" + trainWaves + "（下一波第 " + trainNextAt + " 块）";
      setT("labTrainState", window.__garbageTrain ? ("垃圾训练 波" + trainWaves + " · 下一波 " + trainNextAt + " 块") : "—");
    }
    try{
      updateViz("vizA", board, wellA, goalA, previewA);
      updateViz("vizB", BotField.board, wellB, goalB, previewB);
    }catch(e){}
    /* 对手 AI 状态（CC 每块耗时 / 回退次数 / 自动禁用原因）跟着实时面板刷新 */
    try{ updateOppUi(); }catch(e){}
    if(window.ATKEXP) ATKEXP.paint();
  }

  /* ---------- 状态栏里的模式文案改掉（内部还是用的「人机对战」这套机制） ---------- */
  var origHud = updateHud;
  updateHud = function(){
    origHud();
    var n = el_("sMode");
    if(n && n.textContent === "人机对战") n.textContent = "双 AI 对打";
  };

  /* ---------- 启动 ---------- */
  function boot(){
    if(typeof buildKeyRows === "function"){ try{ buildKeyRows(); }catch(e){} }
    buildUi();
    if(typeof pickMode === "function"){
      tune.mode = "versus";                       // 不写 localStorage，避免改到玩家页的设置
      /* 实验室固定「领先 2 块」回合制：玩家页的 pps / alt 预设不带到实验室（同样不写 localStorage）。
         右场地的 gravityOn 在 reset() 里按 preset 计算，这里改完 preset 后下面的 start() 才 reset。 */
      tune.versusPreset = "lead";
      if(typeof refreshModeButtons === "function") refreshModeButtons();
    }
    start();
    try{ if(window.__labPlaceCardB) window.__labPlaceCardB(); }catch(e){}
    var last = performance.now();
    setInterval(function(){
      var now = performance.now();
      var dt = now - last; last = now;
      tick(dt);
      if(now - renderAt > 250){ renderAt = now; paint(); }
    }, 16);
  }
  /* 给调试/自测用的句柄 */
  /* ---------- 给「导入的 BOT」用的小工具箱：想复用内置规划器时直接调 LabBotKit.plan(state) ---------- */
  window.LabBotKit = {
    plan: function(state){ try{ return botPlanActions(state) || ["hard"]; }catch(e){ return ["hard"]; } },
    /* 和 AI-A 内置侧等价：基因先 +0.6 攻击、tspin 设 3，再走同一个规划器 */
    planA: function(state){
      var g0 = botGene, g = {};
      for(var k in g0) g[k] = g0[k];
      g.atk = (g.atk || 0) + 0.6;
      g.tspin = 3;
      botGene = g;
      var p = null;
      try{ p = botPlanActions(state) || ["hard"]; }catch(e){ p = ["hard"]; }
      botGene = g0;
      return p;
    },
    best: function(state){
      try{
        var c = botCandidates(state.board, state.cur.type, state.next && state.next[0]);
        if(!c || !c.length) return null;
        c.sort(function(a,b){ return b.sim.score - a.sim.score; });
        return c[0];
      }catch(e){ return null; }
    },
    fits: function(board, type, rot, x, y){ return botFitsBoard(board, type, rot, x, y); },
    dropY: function(board, type, rot, x){ return botDropY(board, type, rot, x); },
    occupied: function(type, rot, x, y){ return occupied(type, rot, x, y); },
    TOT: TOT, COLS: COLS, BUF: BUF
  };
  /* 实验室：两侧 BOT 的动作节拍与玩家页一致 = 30ms/动作（用户要求；以前实验室是 15ms） */
  try{ if(typeof VS_BOT_TICK_MS !== "undefined") VS_BOT_TICK_MS = 30; }catch(e){}
  /* 实验室：键盘不再接管左侧棋子（两侧都是 AI） */
  try{ window.__labInputOff = true; }catch(e){}
  /* 单人练四消：开场前两块含 S/Z/O 就重抽序列 */
  try{ window.__labOpeningReseed = true; }catch(e){}
  window.__lab = {
    boot: function(){ buildUi(); }, tick: tick, paint: paint,
    learn: function(){ return learn; }, genes: function(){ return genes; },
    wells: function(){ return { A: wellA, B: wellB, goalA: goalA, goalB: goalB }; },
    /* 单步 / 预览的调试出口：plan 是这一块的原始计划动作，preview 是当时的落点预览 */
    debug: function(){
      return { plan: (lastPlanCopy || []).slice(), previewA: previewA, previewB: previewB,
               planTS: botLastPlanTSpin, stepMode: stepMode,
               wxA: lastWorkerWx, wxB: lastWorkerWxB,
               boardA: (function(){ try{ return playerState().board; }catch(e){ return null; } })(),
               piece: cur ? { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y } : null };
    },
    reset: function(){ try{ localStorage.removeItem(SP_STORE); }catch(e){} learn = { ver:1, games:0, bestEff:0, bestGene:null, last:"" }; }
  };
  if(document.readyState === "complete" || document.readyState === "interactive") setTimeout(boot, 0);
  else window.addEventListener("load", boot);
})();

/* ==== DeepSeek-Zero inline module (lab) ==== */
(function(){
  "use strict";
  var COLS=10,TOT=40,T7=["I","O","T","L","J","S","Z"];
  var MEAN=[0.5739713907241821,0.2602008283138275,0.2602008283138275,0.3914451003074646,0.22559687495231628,0.2928599417209625,0.2322441041469574,0.42127975821495056,0.11953509598970413,0.18015477061271667,0.051257435232400894,0.011930796317756176,0.0015056136762723327,0.0031474819406867027,0.320477694272995,0.14310823380947113,0.12065348029136658,0.652298629283905,0.07584614306688309,0.06553336977958679,0.5988588333129883,0.0877428725361824,0.07075873762369156,0.02064257673919201,0.14167757332324982,0.1430128663778305,0.14310823380947113,0.144443541765213,0.14453890919685364,0.13911597430706024,0.14410290122032166,0.1547580063343048,0.13124728202819824,0.12065348029136658,0.13506922125816345,0.1432308703660965,0.1510995775461197,0.16394157707691193,0.1683698445558548,0.3031529188156128,0.22506539523601532,0.3034118115901947,0.5007251501083374,0.7141703367233276,0.10408491641283035,0.2112014889717102,0.27075839042663574,0.2730065882205963,0.27187567949295044,0.2717394232749939,0.2761063873767853,0.276692271232605,0.21697187423706055,0.10760709643363953];
  var STD=[0.1746298223733902,0.21145851910114288,0.21145851910114288,0.15711985528469086,0.07317894697189331,0.1847812980413437,0.09082688391208649,0.2647535502910614,0.11630722880363464,0.24358294904232025,0.10597708821296692,0.07849869877099991,0.03875674679875374,0.05599641427397728,0.466785192489624,0.3501245081424713,0.3258530795574188,0.4764285981655121,0.26489970088005066,0.18696658313274384,0.17649535834789276,0.1193281039595604,0.11259439587593079,0.14215877652168274,0.34884098172187805,0.35003501176834106,0.3501245081424713,0.3514823913574219,0.3515152931213379,0.3462323844432831,0.3511729836463928,0.3618576228618622,0.3378978967666626,0.3258530795574188,0.34189748764038086,0.3504389226436615,0.35812047123908997,0.370560884475708,0.37434667348861694,0.4596507251262665,0.41763728857040405,0.45948925614356995,0.19083991646766663,0.08939769119024277,0.30526983737945557,0.4083927273750305,0.44459009170532227,0.44541919231414795,0.44498494267463684,0.4451599717140198,0.44697368144989014,0.4471990764141083,0.4120562672615051,0.30997923016548157];
  var Q1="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",S1=[0.0014586371230328177,0.0015880208550475715,0.0020335347164334274,0.001381673329458462,0.002117453597662017,0.001661064469908166,0.0017038706954069964,0.0017532197039897047,0.0015428969709891972,0.0018846678921556849,0.0015482983485920223,0.0019280082128179355,0.0015078556584560965,0.0012264989727125393,0.0019065072451989482,0.001682450804184741,0.0015442920482064795,0.0019493554755458681,0.0012463279596463901,0.0016542463086721465,0.0018438767260453833,0.0019404260426994385,0.0016955496288660005,0.0012732820482704583,0.0013872209027057558,0.0015618100645035272,0.0016613683597309383,0.001948736549362423,0.001553633902955243,0.001992708820057666,0.00136401111216057,0.0018411592001051414,0.002630432759682963,0.002696315369268102,0.0014828512753088643,0.0018811661192751307,0.0015176506493035265,0.0014030155469113448,0.0014316974662420317,0.0017471076465967134,0.0028145644139117142,0.0017540329319285595,0.0014124915121108527,0.0024816180308034103,0.001566882677904264,0.0015305772306412225,0.0017119020692945466,0.001784933716293395,0.0015877394929645569,0.0017614393957017913,0.0018755401682665968,0.0015890418779192948,0.0018345989345565556,0.001684679994432945,0.0017836626589767576,0.0014229522446009117,0.001852504615708599,0.0018108464836135625,0.0014275274877473124,0.0014909379125580074,0.00160655050765811,0.0020649301724171075,0.0017923556678877102,0.00156849423262078,0.0019257384257053765,0.001571229710353641,0.001888714202745693,0.0021971499356697862,0.002101010224950595,0.0017874415699891217,0.0022756799938171866,0.0018900834669278363,0.0016056631259092195,0.0015840329757825595,0.0021458441816915677,0.0017089788603970384,0.001505098474307323,0.0018805515343748678,0.00215518498045253,0.001745558277828487,0.0021889894966065416,0.0018579726378748736,0.0019418057494276152,0.0024350381742312215,0.002288369681891494,0.002087203771110595,0.0014937717144883525,0.0014653261017611647,0.0016643258295659944,0.0012773382147466103,0.0012535523241899145,0.0015755041143086952,0.0024323862368666282,0.0017628033799449289,0.0019546570036354967,0.0023515071925215834,0.0018433811157707153,0.0022123585066457434,0.0016742136300079466,0.00141074878024304,0.0015403122648479431,0.0015267854131112888,0.001860734867298697,0.001595166489833922,0.0016992675272498544,0.0013423462317684505,0.0015988911934724944,0.0020225188863559032,0.0022272251722380873,0.001320231031245134,0.0017009375132913665,0.0018982835641996128,0.0015855679127175038,0.0015085752554765837,0.001427556234081899,0.0019310820759750726,0.0015943689843801064,0.0014462548447406198,0.0015486388459919006,0.0016229562168046244,0.0016905101030830322,0.0018800411402709841,0.002102289143509752,0.0015897375392162894,0.0017068828419437559,0.0014765889156521774,0.0017887460669194619,0.0015452007843753484,0.001319274540961258,0.0014591411812098947,0.0025807999250457045,0.0013081878423690796,0.0019289059197808813,0.00180144690153167,0.0016422052317716944,0.0020945787899137483,0.0018619537118851669,0.002208648234840453,0.0015708797090635525,0.001683570268585926,0.0017474175203503585,0.0023351945276335467,0.003233536491243858,0.0021431502394788846,0.0015848992377754272,0.001304855848860553,0.0021170889298746903,0.0015963602253771204,0.0014639273872525673,0.0017544195407957542,0.0014969917732899584,0.0019225295134416716,0.0018613275111190916,0.001566266333024333,0.0013696987797894816,0.0014297170197869848,0.0017772179654264074,0.001761167537508987,0.0018972077472942082,0.0015815316926775956,0.0014400039836177676,0.0015880903155784908,0.0019416450046178862,0.0012700983623820028,0.0018976270917832382,0.002099032946458952,0.0022553548099487784,0.0017786070587128167,0.0024703511102931704,0.0016920656904460876,0.002317372738845705,0.002393148780807735,0.003256489676753367,0.0016350858793483945,0.0014457134749945692,0.0017309358974141398,0.001975468293888362,0.001478255733730286,0.0014545929244184118,0.0015151262517989152,0.001643998533721984,0.0015446427534884354,0.0020008143477552517,0.0014733124201691996,0.0015346209599277165,0.0019008778915630552,0.0015005648840130783,0.001600928311272869,0.0017505681186210452,0.0015222537001286904,0.0016284875982389676,0.0021077504777532864,0.0016699208049323615,0.001643218628064854,0.001725945064402002,0.0015395666201283612,0.0024248887234785427,0.0017824453397060004,0.0024003276205438327,0.0017737885863762202,0.003148806611383994,0.0014068442066823403,0.0017627902387634038,0.002009501607399287,0.0015869913842734389,0.0013430761540029932,0.001980735091712531,0.001450408983418322,0.0019520271246827494,0.0016342165667241014,0.0017262916630647314,0.0016047771521440642,0.0017072215793639655,0.0013938117919005746,0.0019475449257948267,0.0017871253603086697,0.0021456041204647755,0.001076324718205009,0.0017558159086647936,0.001435201468430166,0.0035733237979918954,0.0017006859535307396,0.002438706206524466,0.0018972640666436022,0.0014182376110647608,0.0018015289165842251,0.001699972809769037,0.0017120949630662211,0.0016531513666543434,0.0018813430558978104,0.0021482135836533673,0.0016236048279784797,0.0017050974012359859,0.0014997122325296477,0.0018268519733834455,0.001986949462590255,0.0015628882280484897,0.0011960056823069655,0.001773544887858113,0.0018856262597512071,0.0013219142758001492,0.0022728124002772054,0.0016342962351370985,0.0018342911727785125,0.0016042104386907862,0.0017850887118362067,0.001696939426144277,0.0013734029503319207,0.001418489992149233,0.0015659676058085885,0.002187627741670984,0.0014612585540831559,0.0014556990129741159,0.0018723067336195098,0.0016561528359811137,0.0016100631924126092,0.0018064200174151444,0.0013453122668378936,0.0018378668648051464,0.0014034588271238672,0.0015273337054440355,0.0020062601941777027,0.0016923458792093232,0.0023531611040821226,0.0016398865172243494,0.00210058501386267,0.001633169730817239,0.002071512027049628,0.0018128671749370305,0.0016055046104070708,0.001595676414609894,0.0015043883811770463,0.0017388793896502396,0.0016619960858127263,0.0026833635615551563,0.0012746732535324698,0.0014751005595124613,0.0016957441652853658,0.0020256809831604244,0.0014341107503635677,0.001927365116247042,0.001804159147532906,0.001665480141564617,0.001694440372346893,0.0015217954014229962,0.0018758911082125086,0.0013366329857683558,0.0018843838314371785,0.0018775675475128054,0.0016641525302346298,0.0019091895715458186,0.0014862429907941442,0.0018216420815685603,0.0025622471580355184,0.0020048862367164433,0.0013591677654446578,0.0016242266874613724,0.0013523524201761081,0.0014847221336965486,0.001592772800152696,0.001617355609503318,0.0019072621591447844,0.001959138733195508,0.0020963796011106237,0.0013593551446133712,0.0014706550855336227,0.0015531223355315803,0.0016450154499744805,0.001684383261860825,0.0017115876195937629,0.0013677157520309209,0.0019058962975900004,0.0016873329877853394,0.0022057247912789894,0.0016738384023426086,0.001619544554883101,0.0017251834625334251,0.0018157460323468906,0.0015682900749792263,0.0019247791194540308,0.0014837670513964075,0.0015688563191045926,0.0017321548593325878,0.001517066218721585,0.0019791680058156413,0.0021458535682498,0.0016229510541975968,0.002012441008109746,0.0017103998679814376,0.0013298191658155185,0.001815360831463431,0.0017360068681671864,0.0017135935270880152,0.00164085450604206,0.0012709775308924398,0.0016708196852150865,0.0019906299320731576,0.0016042332010944998,0.001554894283061891,0.0018860784571940504,0.0012081666724888358,0.0015789968526269506,0.0017107864768486324,0.001948844260118139,0.0016460088998313965,0.0014192885535908497,0.002249309397119237,0.002152741190016739,0.002616843839329997,0.0017516607139992902,0.0020616638848162073,0.0018193794517066535,0.0017556074097400576,0.001774355299829498,0.0024475748614063413,0.001957488928254195,0.0017679533151191051,0.00213780201326205,0.00231992212806161,0.0017877886379797628,0.0014994512862107885,0.0018280180185798584,0.0013172078555024516,0.0014382259348246055,0.0023838122059979777,0.0017073054717281673,0.0023581662515955648,0.0014367028484194298,0.0022497069178603764,0.001379403542345903,0.0018549870083651204,0.0022257080697637844,0.002277658680292565,0.0015300479460888961,0.0012904512365971962,0.001547041840440645,0.001635774383394737,0.0016671358131048247,0.001722360924472959,0.0015552947371024785,0.0013337753654464961,0.0023397148594142885,0.0016462563529727966,0.002074782069273821,0.001639712865897051,0.0014814550247718031,0.0019224930231965434,0.0016212729722496094,0.0015571132654280174,0.0021604482583173616,0.0018192969673261868,0.0015825937817415853,0.0011328141989670401,0.0015791936183538963,0.0016713191674450252,0.0015065499882059774,0.001416433397240526,0.0016701121733883235,0.0016178024096751777,0.0015141921719228188,0.002337107273537343,0.0015197537076754833,0.0015273725423287218,0.001401019025975325,0.0030781619661436306,0.0012156078665275273,0.0017879498521174034,0.0014308587772639718,0.0018469307600982546,0.0015673383953064446,0.00186171951725727,0.0014471697995043177,0.001594797363431435,0.0021217254203135575,0.0014079743482935147,0.00207483979660695,0.0014810533974114366,0.0016806320411952463,0.0015032052055118591,0.001970901263980415,0.001233927612229595,0.001951902518122215,0.0012118627471247995,0.0022422108124560258,0.0018132523758204904,0.0014888925815191795,0.0020311235442874937,0.002491807374428576,0.0019373625047563567,0.001481283368088129,0.0019026107675447239,0.001573269174793574,0.002064956454780158,0.001458525070993919,0.0017703565086905411,0.001904695287464172,0.002208033180612279,0.0016203331431065956,0.0012878892928596558,0.001735687138527397,0.001725278149439594,0.0017581821426631897,0.0018365380801553801,0.001342676521286251,0.0017222045209464125,0.00192106720500105,0.0024136276695671983,0.0020235101069052386,0.0014766755066518708,0.0017177930732411662,0.0018152205024178573,0.0018228446170101015,0.0022206585707626944,0.0018690065370769952,0.001444029057119775,0.002336058560318834,0.0012337746113304077,0.0028273573541265774,0.0013380138658163115,0.0016208438892064132,0.001786738751441475,0.0015604298884474386,0.0018673411269826213,0.0016069301939386083,0.0017047113790286807,0.0025105816642130453,0.0015813705958719329,0.001426814578649566,0.0017951789099400438,0.001356862426742794,0.001765557278798321,0.0014638301190428847,0.0015193768373624546,0.0013509172154223825,0.002237724037620965,0.001614620014438479,0.0015244833597048062,0.0034736704638623815,0.0023122589419207235,0.002288608804462463,0.0016326322330264594,0.0016292246777241625,0.001626433115305863,0.0014644065710503285,0.002067836954837709,0.0018540550404646265,0.0016132800832508118,0.0017228703799210196,0.0013683900589079368,0.0021894233902608317,0.0014957496969718632,0.001308813808471199,0.001982435936064232,0.003143063915057445,0.0017485705416972243,0.0016435338990894827,0.0015560590376065473,0.0016171596651002177,0.0017308883779630886,0.0015902352614665595,0.002073610157478513,0.0016611572795026885,0.0015435879390070758,0.0018000713014227198,0.0013253157298395953,0.001538665627870034,0.0022784419885770544,0.001578530575346759,0.002016674111208578,0.0016807702582652174,0.0011916476206516656,0.0016361902079244299],B1=[-0.07671138644218445,-0.009781661443412304,0.009108882397413254,0.01506357453763485,-0.0650683268904686,-0.1476771980524063,0.002737690694630146,-0.10253147780895233,0.004946265835314989,-0.08792530745267868,0.05667571723461151,-0.10569097846746445,-0.15818925201892853,0.028608940541744232,0.04830823093652725,0.11051405221223831,-0.1524243801832199,0.10094092786312103,-0.07857845723628998,0.05946947634220123,-0.09603662043809891,-0.04394092410802841,0.03879084065556526,0.12150274217128754,-0.05914240702986717,-0.18507994711399078,-0.16454392671585083,0.04965091496706009,-0.1772770881652832,0.08265980333089828,0.053142089396715164,-0.06066147983074188,0.0553613044321537,-0.21309809386730194,0.05233855918049812,0.06366179138422012,-0.0687941461801529,-0.0045724171213805676,-0.10997215658426285,0.0282746572047472,-0.10166265815496445,0.021062122657895088,-0.06342341750860214,-0.15022175014019012,-0.031614020466804504,0.08007918298244476,0.014362123794853687,0.1192883849143982,-0.03802291676402092,0.1297503411769867,-0.08145342767238617,-0.0744982659816742,-0.10865196585655212,0.011554902419447899,0.16040556132793427,-0.011766434647142887,-0.23551297187805176,-0.03379463031888008,0.12413756549358368,-0.14582131803035736,0.08793050795793533,-0.04273311048746109,-0.0607978031039238,-0.05005911365151405,-0.18671073019504547,-0.04526069387793541,-0.00812031701207161,-0.13708075881004333,0.11662140488624573,-0.0807487890124321,-0.14433716237545013,-0.14858514070510864,0.032783422619104385,-0.03639054298400879,-0.012624852359294891,-0.16496700048446655,-0.057574667036533356,-0.05692025646567345,-0.03850463777780533,-0.1479092538356781,0.1381095051765442,-0.11035705357789993,0.0798000916838646,-0.05858703330159187,-0.05284497141838074,-0.12228814512491226,-0.13083840906620026,0.056672848761081696,-0.12948186695575714,0.09791810810565948,0.058474864810705185,0.05686858296394348,-0.0022999458014965057,0.06218671426177025,-0.10252968966960907,-0.20032544434070587,0.06518907099962234,0.13857798278331757,-0.04649879038333893,0.10837018489837646,0.09583128988742828,0.033638618886470795,0.05499209091067314,-0.0892796665430069,-0.16088257730007172,-0.15210674703121185,-0.0668724849820137,-0.03402914106845856,0.03785405680537224,-0.19657346606254578,0.01938535086810589,-0.03403366357088089,0.008219487965106964,-0.006162446923553944,-0.057867810130119324,-0.1329481452703476,-0.08746642619371414,-0.1626574546098709,-0.17575287818908691,-0.004876980558037758,-0.06076350063085556,-0.14930376410484314,0.03648187592625618,0.0625489354133606,-0.1647222638130188,-0.03691534698009491,-0.07130108028650284,0.005039887968450785,0.0006249163998290896,-0.08830799162387848,0.042435865849256516,0.17505639791488647,-0.04821676388382912,0.12643007934093475,-0.14897289872169495,0.016368186101317406,-0.057354990392923355,0.033359792083501816,-0.09667947888374329,0.044444382190704346,-0.20226559042930603,-0.06286752969026566,-0.008778763934969902,0.013172750361263752,-0.1306064873933792,0.08288805931806564,0.1339653879404068,-0.05409914627671242,0.07471752911806107,0.1785961389541626,0.002316027879714966,-0.1422380954027176,0.05803291127085686,-0.15615127980709076,-0.13872170448303223,0.08064863830804825,0.05955931544303894,-0.15252716839313507,0.14069104194641113,-0.18474330008029938,-0.03379932790994644,0.11265170574188232,0.10011084377765656,0.0007377724978141487,0.15547847747802734,-0.1000199094414711,-0.07195093482732773,0.1288532167673111,-0.19369645416736603,0.016101639717817307,0.026429537683725357,-0.08768770843744278,-0.05347668007016182,0.0512717179954052,-0.13155539333820343,-0.15537342429161072,0.05640091001987457,0.02644643560051918,0.07413147389888763,-0.09795587509870529,-0.08015742152929306,-0.04282530024647713,-0.09530989080667496,-0.16700774431228638,0.07301639765501022,-0.14317703247070312,0.03381695598363876,0.1622638702392578,-0.09753405302762985,-0.09628081321716309,-0.0034545741509646177,0.12793655693531036,-0.13625679910182953,-0.14538981020450592,-0.06586720794439316,0.030550306662917137,0.04547862708568573,0.09243562817573547,-0.14026319980621338,-0.08660094439983368,0.13421893119812012,0.09459958225488663,-0.10014211386442184,0.024407120421528816,-0.06417228281497955,-0.08557579666376114,0.14791341125965118,-0.0900435671210289,-0.09852617979049683,0.11027785390615463,0.030789820477366447,-0.025253335013985634,0.03238670900464058,0.09672457724809647,0.0004157726652920246,-0.054680246859788895,0.03257504105567932,-0.18212351202964783,-0.15768012404441833,-0.00667259655892849,-0.04865236580371857,0.0977986603975296,-0.03459770232439041,-0.03554407134652138,-0.14918667078018188,0.09951061755418777,-0.05122121050953865,-0.21552744507789612,0.10838405787944794,-0.0895606204867363,-0.11377854645252228,0.1260269284248352,-0.2882150709629059,-0.07211241126060486,-0.10180341452360153,-0.15610772371292114,-0.0060323551297187805,0.0706891193985939,0.055643074214458466,0.021222665905952454,-0.15459223091602325,0.09685352444648743,0.08052078634500504,-0.08493155986070633,-0.11288154125213623,-0.10881179571151733,-0.0661211609840393,0.0008711355621926486,-0.17328102886676788,0.08621348440647125,-0.04770372062921524,-0.06505507975816727,-0.03179675340652466,0.00035043901880271733,-0.18850994110107422,0.10698854923248291,0.011275014840066433,0.15112480521202087,0.1338517814874649,-0.043046317994594574,0.08515307307243347,-0.04195968806743622,0.06135359779000282,0.0285948496311903,0.12023726850748062,0.11949402093887329,-0.06348039209842682,-0.17580898106098175,0.0029943156987428665,-0.08680849522352219,-0.15798965096473694,-0.15394262969493866,-0.002535957843065262,0.028887905180454254,-0.08491736650466919,-0.0382579080760479,-0.02506474032998085,-0.021120836958289146,0.1425926238298416,0.06354217976331711,-0.054049402475357056,-0.13030530512332916,0.03800809383392334,0.0782042145729065,-0.1385992020368576,-0.04453636705875397,-0.022383196279406548,0.0016580263618379831,-0.06349808722734451,0.0821632519364357,0.10518854856491089,0.041870418936014175,0.004618850536644459,-0.16373789310455322,0.0953071340918541,0.08386494964361191,-0.09286331385374069,-0.14951170980930328,0.07554007321596146,-0.1226985827088356,-0.04780420660972595,0.08174014836549759,-0.11983707547187805,0.06664562225341797,-0.050660401582717896,-0.06190497428178787,0.10021351277828217,0.012774997390806675,-0.13834096491336823,0.13188385963439941,0.02810150757431984,-0.1556026041507721,-0.006775559391826391,-0.11196814477443695,0.02842470444738865,0.09723497927188873,-0.06549497693777084,0.1699097901582718,-0.09411590546369553,0.030570585280656815,0.03276226669549942,0.02017630636692047,-0.010110498405992985,-0.020606812089681625,0.06118135526776314,-0.04400889575481415,0.12944002449512482,-0.1878664195537567,0.1852647364139557,-0.01776612177491188,-0.1439579278230667,-0.08278610557317734,0.029467644169926643,0.03155190497636795,-0.06141158565878868,-0.15435953438282013,-0.05728694051504135,-0.11721252650022507,0.15708139538764954,0.08013848960399628,0.030872443690896034,-0.19005833566188812,-0.04650129750370979,-0.0024967635981738567,-0.03250987082719803,0.05238191783428192,0.006090688984841108,0.027734877541661263,-0.12779690325260162,0.04421940818428993,0.10978422313928604,0.08487839251756668,-0.14649073779582977,-0.12109572440385818,-0.032644256949424744,0.09191085398197174,-0.016821805387735367,-0.009674251079559326,-0.03507205471396446,-0.09812857210636139,0.10293903946876526,0.13990116119384766,-0.014279804192483425,-0.12038330733776093,-0.34208688139915466,0.09998788684606552,0.04134759306907654,-0.1299634575843811,0.1795199066400528,-0.04585442319512367,0.061820439994335175,-0.05378216132521629,0.11683282256126404,0.09063629060983658,0.07213149219751358,-0.04665656015276909,0.19912190735340118,0.0019279172411188483,-0.09476438164710999,-0.1322631686925888,0.05654599890112877,-0.1323138326406479,0.037664446979761124,0.0856584906578064,0.05043512582778931,-0.001443667570129037,-0.11773495376110077,-0.07731360197067261,-0.10475532710552216,0.03463365137577057,-0.15199121832847595,-0.03714100271463394,-0.09766341000795364,-0.06140778586268425,-0.1267830729484558,0.06076275557279587,0.07409433275461197,0.09865142405033112,-0.04837470501661301,-0.1075468584895134,0.1017860695719719,-0.06968085467815399,-0.010877475142478943,-0.19982142746448517,-0.06529758125543594,0.06325190514326096,0.09189999103546143,-0.1543225347995758,0.018779704347252846,-0.1312120109796524,-0.07685058563947678,-0.13460050523281097,-0.11822405457496643,0.023104529827833176,-0.09765124320983887,0.04033152014017105,-0.05186678096652031,-0.044388044625520706,0.028296807780861855,0.10847533494234085,-0.0630044937133789,0.04431183263659477,-0.18264952301979065,-0.018035322427749634,-0.0883096382021904,0.12274405360221863,-0.037822164595127106,-0.08640503883361816,0.12621863186359406,0.07108446955680847,-0.04597671702504158,-0.09894535690546036,0.10163920372724533,0.0027145403437316418,-0.051618028432130814,0.02065168134868145,-0.0009857745608314872,-0.1292201280593872,-0.030654288828372955,-0.009322588331997395,0.025202086195349693,0.02009517513215542,-0.1410856693983078,-0.08912818133831024,-0.18345002830028534,-0.09707451611757278,-0.09076716750860214,-0.09592518955469131,0.0044190362095832825,0.020471494644880295,0.14365516602993011,0.024433912709355354,0.10518559068441391,-0.03125247731804848,-0.18901877105236053,0.008876816369593143,-0.07544423639774323,-0.06113437935709953,-0.10926668345928192,0.007904160767793655,-0.07591202110052109,-0.1274438202381134,0.017267340794205666,0.026897655799984932,0.10187743604183197,-0.08009213209152222,0.005805380176752806,0.0056126415729522705,-0.019304316490888596,0.07053950428962708,0.0141728725284338,0.0474691204726696,-0.15207473933696747,-0.13967937231063843,0.009272520430386066,0.10842818766832352,0.048939336091279984,0.01652831956744194,0.04660807177424431,-0.052128393203020096,-0.011878597550094128,-0.17518958449363708,-0.054192908108234406,-0.0014099122490733862,-0.03944741189479828,-0.12161856889724731,-0.11212639510631561,0.06138290464878082,0.04048269987106323,-0.05761981010437012,0.016863133758306503,0.09465927630662918,-0.07609815150499344,0.11476147919893265,0.14528483152389526,-0.15109755098819733,-0.13487938046455383,0.11310288310050964,-0.19049756228923798,-0.08760374039411545,0.034821633249521255,-0.10123145580291748,-0.06394237279891968,-0.08806026726961136,0.07151127606630325,0.11833224445581436,0.029355373233556747,-0.017195163294672966,-0.13513393700122833,0.07879725843667984,-0.08540976792573929,0.011534537188708782];
  var Q2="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",S2=[0.001364093361877081,0.0010841340999903641,0.0012098678688364705,0.001094062966624583,0.0009510166297747395,0.0015408064671388762,0.0006398149714695187,0.0008049619596774184,0.0017675269307114007,0.0009290429316167756,0.0009679748552052055,0.0011575983499917458,0.0009456450544943021,0.0011407363367831613,0.0010976054537014698,0.0012522369153856292,0.001989480782681563,0.0011325588845831202,0.0008551331134293023,0.002357671814640676,0.0010130928726646844,0.0014290592567188533,0.0010044735482358557,0.0010818800353628443,0.0012573894318633192,0.0010474271426989337,0.0013810923015038798,0.0004074166374882375,0.0015926890251204723,0.0004337566985389379,0.0011942304494812733,0.000842941323603232,0.0008968492075214236,0.0013246382549991758,0.0010587828835164467,0.0010985148938622061,0.0019130927371227835,0.0016604789833384237,0.0012333039927670336,0.0009402845084197878,0.0014120038804106825,0.0019984214793978715,0.0015147403469235878,0.0011249068449801346,0.001518215016117246,0.0008160807485655537,0.0011906011367407371,0.001137925062592574,0.0010389382914295347,0.0010414181027825424,0.0013044213685463732,0.0011177574555704913,0.0014941895336616697,0.0010310918327391617,0.0010598401619693425,0.0009089741767860773,0.001045715034477354,0.0012489137217754453,0.002004571317687748,0.0025526923457468587,0.0004183142262650287,0.0029104549115098366,0.0013677285412165123,0.001087312623271792,0.0010976278641092495,0.000991028124891867,0.00043298521145122257,0.0012862406612381221,0.0012744308456661194,0.001267326746399947,0.002303432291886938,0.0009282791004406186,0.0013640009042784923,0.0008587192480019697,0.001501000537647037,0.0011841143210103192,0.001492239358856922,0.00045571625819356424,0.0012220561973691926,0.0014286362749385082,0.000993045061592042,0.001294178052211371,0.0016909836549458541,0.001187907311860032,0.00045204878322721467,0.001164626887464148,0.0011159973585699488,0.0010597609628842572,0.0010275261139306496,0.0011978963697989156,0.0010276806401455496,0.001010124725619639,0.0013065463679981983,0.0014005086318714412,0.001149031824952974,0.0018749288686617154,0.0013368946360790823,0.0013822467308344803,0.0010247106157888577,0.0006218493923427551,0.0012780686063090646,0.0011446395023601262,0.0027568028198452447,0.0014050534860355647,0.001159981831790894,0.0009600918476037153,0.0010299581711686503,0.0012739181049226775,0.0011113709586811817,0.0011952953545127328,0.0008951424965708275,0.0009850227222667905,0.001284060750420638,0.0012988552568465705,0.0013613496709057665,0.0004339112834198268,0.0011309630523516437,0.0009031568573215815,0.001532609420498525,0.0012458945353200116,0.0013750372674521498,0.0012416457097361407,0.001017495520471588,0.0009614944340675834,0.0009863931597687127,0.0019177409607594408,0.0011175401567474126,0.0016003553792247622,0.0014768018731920738,0.001173279886170635,0.0011025827935361486,0.0018944488031657663,0.0009946410111554963,0.0008340412237512783,0.0015856397198879813,0.0012690573930740356,0.0009148025254564961,0.0021350440077894314,0.0011397580227513952,0.0013244960486419558,0.0012046417852086344,0.0013840755843740748,0.0010543494947313323,0.0010769773186661126,0.0015496319438528827,0.0011841106837190043,0.000905707947851166,0.0010322308915806568,0.0013212786884758416,0.0009172218521748941,0.0011651370469040758,0.000941972798249853,0.0010248335797017015,0.0004287553056487887,0.0008839402259804133,0.0011615121927787,0.0011629597173901055,0.0008443324115332656,0.001159014429633073,0.0009678900828511696,0.0016206944082665631,0.0015318870075105681,0.0011105497521678293,0.0010774385506712545,0.0009332176620566,0.0011298992033079854,0.000832472143210764,0.0010418038903258918,0.0010134828841592382,0.0009796507949904195,0.0011613027551981407,0.0011682852985352044,0.0011990628843232402,0.0010640793663310253,0.0012544253914375005,0.0011837968206781103,0.0009075463639469598,0.0012323647502839096,0.001008655729256277,0.001053414476199413,0.002008173878737322,0.0009813186690563291,0.0012035300647179911,0.001650997620867932,0.001988453189219077,0.0018206722154392031,0.001162025754845987,0.0015192372123087486,0.001291694955562982,0.0011988149618539284,0.0013894526742574736,0.0015217200742931817,0.0011481619256687916,0.00042725879493660815,0.0012439253527348436,0.0008883150661085534,0.0012835224313060129,0.0012074119932069553,0.0012921408170790184,0.0010378614185363288,0.0013069391954602218,0.0013526187637659508,0.0011975385072663075,0.0015574761732356755,0.0011485412599533563,0.0019729801519649233,0.0013708458172054742,0.0005852493831491846,0.0011240141832922388,0.00044085496053920955,0.0009093747481586426,0.0014457161736300612,0.0010977970568213876,0.0009065009946898213,0.0011623249513896432,0.0004614265415612168,0.0008311796141421701,0.001074298864274513,0.000992012657518462,0.0013571945935722412,0.0010801933881804699,0.0012465458451293586,0.0013706299263661302,0.002104382815323477,0.001696177941607678,0.0008716094564265154,0.0008784687425207904,0.0014616032754342387,0.0011904229094663005,0.0015721303506160346,0.0009846542998561709,0.001544513453648785,0.0014586646960476253,0.0012481989353660523,0.0014345581371953168,0.0004106428562186834,0.0014763838193548008,0.0013951783574472263,0.0012877169321841141,0.0016016372310833668,0.001586277653851847,0.0014434953139522884,0.00101402753920067,0.0015108485625484798,0.0009449197082068977,0.0010952858004983016,0.001319875398020106,0.0011533840200093788,0.001366890204234386,0.0015279653034810945,0.0010405890350266703,0.0016254604332090364,0.0012782874304478563,0.001379112911036634,0.0011223005497549463,0.000434026943417046],B2=[0.08841542899608612,0.03487108275294304,0.032127127051353455,-0.005836778320372105,0.026082681491971016,0.02358066663146019,0.0026200839783996344,-0.012583245523273945,0.043604735285043716,0.04953499510884285,-0.01542282197624445,-0.0158025361597538,0.01918434165418148,0.06696873158216476,0.0184361319988966,0.06961209326982498,-0.03482623025774956,0.08113317936658859,0.03733163699507713,-0.018554812297225,0.02964729815721512,0.08609875291585922,0.011726895347237587,0.056812044233083725,0.08095809072256088,0.013755355030298233,0.05219508707523346,-0.03840788081288338,0.020220864564180374,0.020296292379498482,0.010885469615459442,0.01217360608279705,0.04245500639081001,0.04660902917385101,-0.045619819313287735,0.06217651069164276,0.06795691698789597,0.04654867202043533,0.02168719843029976,0.039889976382255554,0.04621264711022377,0.004175113048404455,-0.033674173057079315,0.013894262723624706,0.09933283179998398,0.04826939478516579,0.059823308140039444,0.08459276705980301,0.09274856746196747,0.02838105522096157,0.001617724890820682,0.03359614685177803,0.004538116045296192,0.010984464548528194,0.0021448435727506876,0.0451616607606411,0.04010679945349693,0.019425148144364357,0.012314082123339176,-0.03502413257956505,-0.011110271327197552,-0.05923302471637726,-0.004890827462077141,0.06417886912822723,-0.00890075322240591,0.010722565464675426,-0.03888159617781639,0.06576832383871078,0.03892979398369789,-0.028849512338638306,-0.05180777609348297,0.03135880082845688,0.0737086832523346,-0.0015156500739976764,-0.05332966893911362,-0.00007514645403716713,0.0858958289027214,-0.04227658361196518,0.010887124575674534,0.0031814230605959892,0.057925108820199966,0.029829474166035652,-0.010071706026792526,0.001058556605130434,0.010832564905285835,0.0827946737408638,0.04738105461001396,0.03050614334642887,0.021089890971779823,0.05811306834220886,0.04164707660675049,0.04137170687317848,0.0028259505052119493,0.027967236936092377,0.08268614113330841,0.050345372408628464,0.07230106741189957,0.053986333310604095,0.025278015062212944,-0.03977500647306442,0.06144179031252861,0.04493284225463867,-0.08931342512369156,-0.05612707510590553,0.050037313252687454,0.0445888377726078,0.04999535158276558,0.0020825578831136227,0.058982811868190765,0.008466832339763641,0.07887565344572067,0.017396332696080208,0.08349519968032837,0.025824224576354027,-0.060194142162799835,-0.0524960458278656,-0.00003236184784327634,0.03840336948633194,-0.00725229736417532,-0.005729991476982832,-0.013089892454445362,0.05241941288113594,0.0058145481161773205,0.03161580488085747,-0.023771116510033607,-0.064656563103199,-0.004360579419881105,-0.03768336400389671,-0.0719122588634491,0.020778995007276535,0.03741687163710594,-0.026703111827373505,0.0013996949419379234,-0.002097969176247716,0.040670834481716156,0.04456649720668793,0.04876220226287842,0.04497001692652702,0.02007502317428589,0.004306982271373272,0.08366956561803818,0.016614358872175217,-0.008924154564738274,0.03560037910938263,0.024948647245764732,0.04414188489317894,0.02472614124417305,-0.011903907172381878,0.06763428449630737,0.053505849093198776,-0.008544862270355225,-0.03961336240172386,-0.010743933729827404,-0.01495484821498394,0.005744033493101597,-0.004078772850334644,-0.017479104921221733,0.0433720238506794,0.028766902163624763,0.05593215301632881,0.012894139625132084,0.023618251085281372,0.08175849169492722,0.04254433885216713,-0.018548129126429558,0.013505002483725548,0.0006308528827503324,0.030289355665445328,-0.008389314636588097,0.010681881569325924,0.0550851970911026,-0.0018344897544011474,0.07460334151983261,0.047827742993831635,0.0332326702773571,0.04606775939464569,0.018044674769043922,0.05309784784913063,0.005420989822596312,-0.0034614193718880415,0.049276772886514664,0.022672493010759354,0.04730093851685524,0.02132289856672287,0.03471791371703148,-0.011619054712355137,0.06349832564592361,-0.00399091187864542,0.008476502262055874,0.03491494432091713,0.01672389917075634,0.09984821826219559,0.04665224999189377,-0.030489996075630188,0.03385929390788078,-0.017372166737914085,0.06187873333692551,0.006585049908608198,0.040413688868284225,0.03832722827792168,0.05080550163984299,0.016342077404260635,-0.026077883318066597,-0.002541994210332632,0.04930663853883743,-0.03346601128578186,0.0654677078127861,-0.0020106418523937464,0.007910811342298985,-0.03903963416814804,0.040958598256111145,0.022190814837813377,0.05136833339929581,-0.011460894718766212,0.05559771507978439,-0.04896325618028641,-0.01812097802758217,0.03741234540939331,0.05363912880420685,0.0766422301530838,0.0583907775580883,0.05178012698888779,-0.0020257814321666956,0.07732993364334106,0.026910165324807167,0.020116977393627167,-0.016208624467253685,0.0398566797375679,0.02854231186211109,0.08824288100004196,0.0438573956489563,0.08793923258781433,0.011089102365076542,0.05297383666038513,0.034598417580127716,0.026918776333332062,-0.015584457665681839,0.052788469940423965,0.05303692817687988,0.04319031164050102,0.06609522551298141,0.02293059602379799,0.047804173082113266,0.02455398440361023,0.052667830139398575,0.029575318098068237,0.055868297815322876,0.0012069754302501678,0.03668899089097977,0.002964869374409318,0.014963922090828419,-0.02584383264183998,0.06408862769603729,0.005869023501873016,0.03800833970308304,0.02075742371380329];
  var Q3="7fjZ/OzpAAXTCPjiEd0I6CntCEgI1A7n6Qzr9NYBAggD7Ars89wWAuUlLOvKB+EN7AviDRLy+QsP7Tu3CYUS5+nrBtfcHrEPCwHUCen02eoN3iwH/urWEPHu8PzrHNMO27sJANPlgTAS5AkSBu4LCuToNAALChsdHBYGCBioDSzt3wU46AsK3PprGcwE3woO1voKC+8J3QgKAwbiFQoVCSsO2OcG5/gFBBHnEu73ztYLCwgJ3xIGHxsx7h8O5dbZEPrhBuPjEQkZJA0Q3ibtAQsID+EMB+UFAw/5HQzdFtMGDAzi7dwP5y/mzgsVESwUDRkEzQIK3A7p0vIX1+ff+g==",S3=[0.003791770831806453],B3=[-0.8548307418823242];
  var B64="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function b64dec(s){ var A=B64, out=[], n=s.length, i=0;
    while(i<n){ var c1=A.indexOf(s.charAt(i++)),c2=A.indexOf(s.charAt(i++)),c3=A.indexOf(s.charAt(i++)),c4=A.indexOf(s.charAt(i++));
      var k=(c1<<18)|(c2<<12)|((c3<0?0:c3)<<6)|(c4<0?0:c4);
      out.push((k>>16)&255); if(c3>=0)out.push((k>>8)&255); if(c4>=0)out.push(k&255); }
    return out; }
  function deq(qs,scales,cols){ var u=b64dec(qs), rows=scales.length, out=new Array(rows);
    for(var i=0;i<rows;i++){ var row=new Array(cols), sc=scales[i], base=i*cols;
      for(var j=0;j<cols;j++){ var v=u[base+j]; if(v>127)v-=256; row[j]=v*sc; } out[i]=row; }
    return out; }
  var W1=deq(Q1,S1,54), W2=deq(Q2,S2,512), W3=deq(Q3,S3,256);
  function mlp(f){
    var h1=new Array(B1.length);
    for(var i=0;i<B1.length;i++){var a=B1[i];for(var j=0;j<f.length;j++)a+=((f[j]-MEAN[j])/STD[j])*W1[i][j];h1[i]=a>0?a:0;}
    var h2=new Array(B2.length);
    for(var k=0;k<B2.length;k++){var b=B2[k];for(var q=0;q<h1.length;q++)b+=h1[q]*W2[k][q];h2[k]=b>0?b:0;}
    var out=B3[0];for(var z=0;z<h2.length;z++)out+=h2[z]*W3[0][z];return out;
  }
  function clone(b){return b.map(function(r){return r.slice();});}
  function fitsB(board,type,rot,x,y){var cs=occupied(type,rot,x,y);for(var i=0;i<cs.length;i++){var c=cs[i][0],r=cs[i][1];if(c<0||c>=COLS||r>=TOT)return false;if(r>=0&&board[r][c])return false;}return true;}
  function stats(board){
    var h=[],holes=0,covered=0;
    for(var c=0;c<COLS;c++){var seen=false,colH=0;for(var r=0;r<TOT;r++){if(board[r][c]){if(!seen){seen=true;colH=TOT-r;}}else if(seen){holes++;var ab=false;for(var rr=r-1;rr>=0;rr--)if(board[rr][c]){ab=true;break;}if(ab)covered++;}}h.push(colH);}
    var bump=0;for(var c2=0;c2<COLS-1;c2++)bump+=Math.abs(h[c2]-h[c2+1]);
    var rowTrans=0;for(var r2=0;r2<TOT;r2++)for(var c3=0;c3<COLS-1;c3++)if(!!board[r2][c3]!==!!board[r2][c3+1])rowTrans++;
    var wells=0;for(var c4=0;c4<COLS;c4++){var L=c4===0?99:h[c4-1],R=c4===COLS-1?99:h[c4+1];var d=Math.min(L,R)-h[c4];if(d>0)wells+=d;}
    var maxH=Math.max.apply(null,h),mean=h.reduce(function(a,b){return a+b;},0)/COLS,std=0;
    for(var c5=0;c5<COLS;c5++)std+=(h[c5]-mean)*(h[c5]-mean);std=Math.sqrt(std/COLS);
    return {h:h,maxH:maxH,holes:holes,covered:covered,bump:bump,rowTrans:rowTrans,wells:wells,std:std};
  }
  function tSlots(h){var t1=0,pit=0;for(var c=1;c<COLS-1;c++){var L=h[c-1],C=h[c],R=h[c+1];if(L<=C||R<=C)continue;var Y=Math.min(L,R);if(C>=Y)continue;var ok=true;for(var i=0;i<COLS;i++){if(i===c||i===c-1||i===c+1)continue;if(h[i]<Y){ok=false;break;}}if(!ok)continue;if(L<Y&&R<Y)continue;t1++;if(((L>Y)?1:0)+((R>Y)?1:0)===1)pit++;}return {t1:t1,pit:pit};}
  function feats(state,cand,after,lines){
    var sb=stats(state.board),sa=stats(after),colH=sa.h,maxWell=0;
    for(var c=0;c<COLS;c++){var l=c===0?99:colH[c-1],r=c===COLS-1?99:colH[c+1];maxWell=Math.max(maxWell,Math.min(l,r)-colH[c]);}
    var ts=tSlots(colH),occWell=0;
    for(var ci=0;ci<cand.cells.length;ci++){var x=cand.cells[ci][0],y=cand.cells[ci][1];if(y<0||y>=TOT||x<0||x>=COLS)continue;var ll=x===0?99:colH[x-1],rr=x===COLS-1?99:colH[x+1];if(Math.min(ll,rr)-colH[x]>=2){occWell=1;break;}}
    var f=[sa.maxH/20,sa.holes/20,sa.covered/20,sa.bump/40,sa.rowTrans/100,sa.wells/20,sa.std/10,maxWell/10,(sa.maxH-sb.maxH)/10,(sa.holes-sb.holes)/10,(sa.bump-sb.bump)/40,lines/4,cand.tspin>0?1:0,cand.lines>=4?1:0,cand.hold?1:0,state.cur.type==="T"?1:0,cand.type==="T"?1:0,((state.next||[]).indexOf("T")>=0)?1:0,state.hold==="T"?1:0,(state.garbage|0)>0?Math.min(1,(state.garbage|0)/8):0,Math.min(1,sa.maxH/20+(state.garbage|0)/20),ts.t1/4,ts.pit/4,occWell];
    for(var ti=0;ti<7;ti++)f.push(state.cur.type===T7[ti]?1:0);
    for(var tj=0;tj<7;tj++)f.push(cand.type===T7[tj]?1:0);
    for(var rk=0;rk<4;rk++)f.push((cand.rot|0)===rk?1:0);
    f.push((cand.x+3)/13);f.push((cand.y|0)/40);
    for(var cc=0;cc<COLS;cc++){var hit=0;for(var ck=0;ck<cand.cells.length;ck++)if(cand.cells[ck][0]===cc){hit=1;break;}f.push(hit);}
    return f;
  }
  function simPlace(board,type,rot,x,y){
    var cells=occupied(type,rot,x,y),b=clone(board);
    for(var i=0;i<cells.length;i++){var c=cells[i][0],r=cells[i][1];if(r>=0&&r<TOT&&c>=0&&c<COLS)b[r][c]=type;}
    var full=[];for(var r2=0;r2<TOT;r2++){var all=true;for(var c2=0;c2<COLS;c2++)if(!b[r2][c2]){all=false;break;}if(all)full.push(r2);}
    var keep=b.filter(function(_,i){return full.indexOf(i)<0;});while(keep.length<TOT)keep.unshift(new Array(COLS).fill(null));
    return {grid:keep,lines:full.length,cells:cells};
  }
  function reachSet(grid,type,startRot,startX,startY){
    var out=[],outKey={},seen={},queue=[];
    var s0={rot:startRot,x:startX,y:startY,path:[],lastRot:false,lastKick:0};
    seen[startRot+","+startX+","+startY+",0,0"]=1;queue.push(s0);
    for(var guard=0;queue.length&&guard<5000;guard++){
      var s=queue.shift(),gy=s.y;while(fitsB(grid,type,s.rot,s.x,gy+1))gy++;
      var dropPath=s.path,di=dropPath.length-1;while(di>=0&&dropPath[di]==="soft")di--;dropPath=dropPath.slice(0,di+1).concat(["hard"]);
      var dkey="d"+s.rot+"|"+s.x+"|"+gy;if(!outKey[dkey]||outKey[dkey].plan.length>dropPath.length)outKey[dkey]={rot:s.rot,x:s.x,y:gy,plan:dropPath,lastRot:false,lastKick:0};
      if(gy===s.y&&s.lastRot){var sk="r"+s.rot+"|"+s.x+"|"+s.y;if(!outKey[sk]||outKey[sk].plan.length>s.path.length+1)outKey[sk]={rot:s.rot,x:s.x,y:s.y,plan:s.path.concat(["hard"]),lastRot:true,lastKick:s.lastKick};}
      var cand=[];
      if(fitsB(grid,type,s.rot,s.x-1,s.y))cand.push(["left",s.rot,s.x-1,s.y,false,0]);
      if(fitsB(grid,type,s.rot,s.x+1,s.y))cand.push(["right",s.rot,s.x+1,s.y,false,0]);
      if(fitsB(grid,type,s.rot,s.x,s.y+1))cand.push(["soft",s.rot,s.x,s.y+1,false,0]);
      for(var ki=0;ki<2;ki++){var a=ki===0?"cw":"ccw",to=(s.rot+(a==="cw"?1:3))%4;var table=null;try{table=kickTable(type)[String(s.rot)+String(to)];}catch(e){}if(!table)table=[[0,0]];for(var i=0;i<table.length;i++){var nx=s.x+table[i][0],ny=s.y+table[i][1];if(fitsB(grid,type,to,nx,ny)){cand.push([a,to,nx,ny,true,i]);break;}}}
      for(var ci=0;ci<cand.length;ci++){var q=cand[ci],key=q[1]+","+q[2]+","+q[3]+","+(q[4]?1:0)+","+q[5];if(seen[key])continue;seen[key]=1;queue.push({rot:q[1],x:q[2],y:q[3],path:s.path.concat([q[0]]),lastRot:q[4],lastKick:q[5]});}
    }
    return Object.keys(outKey).map(function(k){return outKey[k];});
  }
  function gen(state){
    var out=[],cur=state.cur;
    var reach=reachSet(state.board,cur.type,cur.rot|0,cur.x|0,cur.y);
    for(var i=0;i<reach.length;i++){var rr=reach[i],sim=simPlace(state.board,cur.type,rr.rot,rr.x,rr.y);out.push({type:cur.type,rot:rr.rot,x:rr.x,y:rr.y,cells:sim.cells,lines:sim.lines,spin:false,hold:false,path:rr.plan,board:sim.grid,q:0});}
    if(state.canHold){
      if(state.hold==null){var nt=state.next&&state.next[0];if(nt){var sp={rot:0,x:nt==="O"?4:3,y:20};var hr=reachSet(state.board,nt,sp.rot,sp.x,sp.y);for(var hi=0;hi<hr.length;hi++){var h=hr[hi],hs=simPlace(state.board,nt,h.rot,h.x,h.y);out.push({type:nt,rot:h.rot,x:h.x,y:h.y,cells:hs.cells,lines:hs.lines,spin:false,hold:true,path:["hold"].concat(h.plan),board:hs.grid,q:1});}}}
      else{var ht=state.hold,sp2=({rot:0,x:ht==="O"?4:3,y:20});var hr2=reachSet(state.board,ht,sp2.rot,sp2.x,sp2.y);for(var hj=0;hj<hr2.length;hj++){var h2=hr2[hj],hs2=simPlace(state.board,ht,h2.rot,h2.x,h2.y);out.push({type:ht,rot:h2.rot,x:h2.x,y:h2.y,cells:hs2.cells,lines:hs2.lines,spin:false,hold:true,path:["hold"].concat(h2.plan),board:hs2.grid,q:0});}}
    }
    return out;
  }
  function plan(state){
    if(!state||!state.cur||!state.board)return null;
    var cs=gen(state),best=null,bestScore=-1e100;
    for(var i=0;i<cs.length;i++){var c=cs[i],after=c.board;var f=feats(state,{type:c.type,rot:c.rot,x:c.x,y:c.y,cells:c.cells,hold:c.hold,lines:c.lines,tspin:c.spin},after,c.lines);var sc=mlp(f);if(sc>bestScore){bestScore=sc;best=c;}}
    return best?best.path:null;
  }
  window.DeepSeekZeroPlan=plan;
  window.DeepSeekZeroInfo={version:3,features:54,quant:"int8"};
})();
