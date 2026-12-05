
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
    learn.last = (winA ? "DeepSeek-Quad" : "AI-B") + " 效率更高（" + eA.toFixed(2) + " vs " + eB.toFixed(2) + "）";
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
      /* 对战 BOT 的挖掘搜索预算（毫秒→确定性展开数/层数；0 = 关掉挖掘搜索） */
      thinkMs: (window.__battleBotThinkMs != null) ? (window.__battleBotThinkMs | 0) : 40,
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
      case "soft": tryMove(0, 1); break;
      case "hard": hardDrop(); pausePreviewA(100); break;   /* 放置后 100ms 内不刷新落点可视化 */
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
    if(labSolo) return;                    /* 单人走经典 6-3 规划器，不在这里预规划 */
    if(typeof aiASimplePlan !== "function") return;
    var uid = cur.uid | 0;
    if(uid === stepPrevUid) return;
    var pst = null;
    try{ pst = playerState(); }catch(e){ return; }
    var p = null;
    try{ p = aiASimplePlan(pst) || ["hard"]; }catch(e){ p = ["hard"]; }
    stepPrevUid = uid;
    applySimplePlanPreview(pst, p);
  }
  function tick(dt){
    try{ flushPreviewA(); }catch(e){}
    if(!running || paused || over) return;
    try{ corrWatch(); }catch(e){}
    if(quizMode){ try{ quizTick(); }catch(e){} return; }  /* 做题模式：真实引擎手动落子，不跑 BOT */
    if(corrManual) return;                 /* 纠错手动指定阶段：A 不自动走 */
    try{ stepFreezePreview(); }catch(e){}
    if(!stepAllowA()) return;
    tickAt -= dt;
    if(tickAt > 0) return;
    tickAt = 15;                                  // 动作节拍 15ms（和右侧 BOT 一致）；以前是 30ms，实测每块一半时间花在等节拍上
    if(!cur || clearing || spawnWait !== null) return;
    try{ botTraceEnsure(cur, "A"); }catch(e){}   // 换牌/预输入等路径也能保证轨迹存在
    if(!plan.length){
      /* 左侧也支持导入的 BOT：每个动作直接问它一次（不走 LAB_A / 内置规划器） */
      if(importedBotA){
        previewA = null;
        var actA = null;
        try{ actA = importedBotA.next(playerState()); }catch(e){ actA = null; }
        if(actA) applyAct(actA);
        return;
      }
      /* AI-A = 「对战 BOT」：简单攻击规划器（一井四消，见 src/shared/ai-a-simple.js）。
         只在【对局】生效；实验室「单人」勾选后走经典规划器的 6-3 堆叠路径（下面 else 分支）。 */
      var __simplePst = null;
      try{
        if((!labSolo || window.__garbageTrain) && typeof aiASimplePlan === "function") __simplePst = playerState();
      }catch(e){ __simplePst = null; }
      if(__simplePst){
        var __simplePlan = null;
        try{ __simplePlan = aiASimplePlan(__simplePst) || ["hard"]; }catch(e){ __simplePlan = ["hard"]; }
        applySimplePlanPreview(__simplePst, __simplePlan);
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
            var sigA = cur ? (cur.uid + "|" + cur.type + "|" + cur.rot + "|" + cur.x + "|" + cur.y) : "";
            var sigBoardA = playerBoardSig();     // AI-A（左侧）自己的盘面快照：等 Worker 期间变了就丢弃
            var sentA = clientA.request(playerState(), function(acts, wx){
              pendingA = false;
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
      }   /* end: 非「简单攻击 BOT」路径 */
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
        if((__a === "cw" || __a === "ccw") && cur){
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
    if(!state.cur) return null;
    /* 导入的 BOT：每个动作直接问它一次；不走内置规划器，也不动基因 / 井列 / 目标状态 */
    if(importedBot){
      previewB = null;
      try{ return importedBot.next(state) || null; }catch(e){ return null; }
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
    if(vsBotPlan.length) return vsBotPlan.shift() || null;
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
          if(sentB) return null;
          pendingB = false;
        } else {
          return null;   // 正在等 Worker：这一拍不动，别再跑一遍同步规划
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
    return vsBotPlan.shift() || null;
  };

  /* ---------- 对手 AI 切换：原基准 / Cold Clear（wasm） ----------
     契约（见 _debug/cc/cc-page-report.md / cc-adapter.js 头注释）：
       - 懒加载：第一次选 Cold Clear 时 atob(base64)+WebAssembly.Module 同步实例化（~20-60ms）；
       - 每块一个决策：CC 规划 → 用页面可达动作序列执行；失败/不合法 → 本块回退原基准；
       - 连续失败 3 次 → CCCBot 自动禁用并回退，切换器状态栏会显示原因；
       - 切回原基准立即生效（清 vsBotPlan/previewB，CC 不再参与）。 */
  var ccOppEnabled = false;
  var ccFallbackPieceKey = "";   // 本块是否已经记过「CC→原基准」回退（避免每拍都记）
  function ccOppEffective(){ return !!(ccOppEnabled && window.CCCBot && window.CCCBot.ready()); }
  function updateOppUi(){
    var sel = el_("labOppSel");
    if(sel) sel.value = ccOppEffective() ? "cc" : "base";
    var tag = document.querySelector("#botWrap .bot-tag");
    if(tag) tag.textContent = ccOppEffective() ? "Cold Clear" : "基准";
    var st = el_("labCcState");
    if(st){
      var txt;
      try{ txt = window.CCCBot ? window.CCCBot.statusText() : "未加载 cc-adapter.js"; }
      catch(e){ txt = "状态异常"; }
      if(!ccOppEffective() && window.CCCBot && window.CCCBot.ready()) txt = "未启用（当前用原基准）";
      st.textContent = txt;
    }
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
      sel.value = ccOppEffective() ? "cc" : "base";
      sel.onchange = function(){ setCcOpponent(sel.value === "cc"); };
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
  /* 单步模式也要管住右侧：否则左边停住、右边还在跑，截图就对不上 */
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
    if(!stepAllowB()) return;
    return origTickBot(dt);
  };

  /* ---------- 局开始 / 局结束 的钩子 ---------- */
  botBeginLearning = function(){
    beginGenes();
    /* 重开一局 / 换模式：清掉 Cold Clear 的块缓存与计数（wasm 与启用状态保留） */
    try{ if(window.CCCBot) window.CCCBot.reset(); }catch(e){}
    if(ccOppEnabled && !(window.CCCBot && window.CCCBot.ready())) ccOppEnabled = false;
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
    if(t) t.textContent = playerWon ? "DeepSeek-Quad 胜" : (ccOppEffective() ? "Cold Clear 胜" : "基准 胜");
    endMatch(playerWon);
  };

  /* ---------- 界面：AI-A 标签 + 实时对比面板 ---------- */
  function el_(id){ return document.getElementById(id); }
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
        '<h3>DeepSeek-Quad · 设置</h3>' +
        '<table class="lab-tbl">' +
          '<tr><th></th><th>DeepSeek-Quad</th><th>基准</th></tr>' +
          '<tr><td>攻/块</td><td id="labAEff">0.00</td><td id="labBEff">0.00</td></tr>' +
          '<tr><td>落块</td><td id="labAPcs">0</td><td id="labBPcs">0</td></tr>' +
        '</table>' +
        '<div class="lab-step lab-note">DeepSeek-Quad（一井四消，src/shared/ai-a-simple.js）；勾选「单人」改用经典 6-3 堆叠。</div>' +
        '<div class="lab-step lab-imp-row"><label title="DeepSeek-Quad 遇到被埋洞/高堆时，先跑挖掘 beam 搜索；这个预算越大，允许挖的层数越深（确定性展开数，不用墙钟）">挖掘思考 <input type="number" id="labBattleThinkMs" min="0" max="500" step="10" style="width:64px;background:#111614;color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:2px 4px"> ms</label></div>' +
        '<div class="lab-step lab-imp-row">' +
          '<label><input type="checkbox" id="labAsync" checked> 异步规划</label>' +
          '<span id="labAsyncState">—</span>' +
        '</div>' +
        '<details class="lab-adv"><summary>导入 / 导出 DeepSeek-Quad</summary>' +
          '<div class="lab-step lab-imp-row">' +
            '<label class="lab-imp"><input type="file" id="labBotFileA" accept=".js,text/javascript">导入 DeepSeek-Quad</label>' +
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
            '<label title="单人练习：使用经典规划器的 6-3 堆叠（井在第 6 列），不是 DeepSeek-Quad"><input type="checkbox" id="labSolo"> 单人（6-3 堆叠）</label>' +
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
        '<div class="lab-step">' +
          '<label>对手 AI <select id="labOppSel"><option value="base">DeepSeek-Quad（镜像）</option><option value="cc">Cold Clear</option></select></label>' +
        '</div>' +
        '<div class="lab-step"><span id="labCcState">—</span></div>' +
        '<details class="lab-adv"><summary>导入 / 导出 基准</summary>' +
          '<div class="lab-step lab-imp-row">' +
            '<label class="lab-imp"><input type="file" id="labBotFile" accept=".js,text/javascript">导入 基准</label>' +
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
        /* 正常情况左栏不滚动（HOLD 完整可见）；用户主动展开「攻击实验面板」时才允许左栏滚动 */
        "main.stage>.col.side:first-child:has(#labAtkFold[open]){overflow-y:auto!important}" +
        ".lab-tbl{width:100%;border-collapse:collapse;font-size:11px;font-variant-numeric:tabular-nums}" +
        ".lab-tbl th{font-weight:600;color:var(--dim);padding:2px 4px;text-align:right}" +
        ".lab-tbl th:first-child{text-align:left}" +
        ".lab-tbl td{padding:3px 4px;text-align:right;border-top:1px solid rgba(255,255,255,.06)}" +
        ".lab-tbl td:first-child{text-align:left;color:var(--dim)}" +
        ".lab-note{margin-top:6px;font-size:10px;color:var(--dim);line-height:1.55;white-space:normal;overflow-wrap:anywhere}" +
        "#labCardB .lab-note{font-size:9px}" +
        "#labOppSel{font:inherit;font-size:11px;padding:2px 6px;border-radius:6px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:var(--ink)}" +
        "#labCcState{font-size:10px;color:var(--dim)}" +
        "#labCcNote a{color:inherit;text-decoration:underline}" +
        ".lab-step{display:flex;align-items:center;gap:8px;margin-top:6px;font-size:11px;color:var(--dim);flex-wrap:wrap}" +
        ".lab-step label{display:flex;align-items:center;gap:4px;cursor:pointer;user-select:none;white-space:normal;line-height:1.35}" +
        ".lab-step button{font:inherit;font-size:11px;padding:3px 10px;border-radius:6px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:var(--ink);cursor:pointer;white-space:nowrap}" +
        ".lab-step button:active{background:rgba(255,255,255,.14)}" +
        ".lab-imp{cursor:pointer;padding:3px 10px;border-radius:6px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:var(--ink)}" +
        ".lab-imp input{display:none}" +
        "#labBotName,#labBotNameA{max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink)}" +
        ".lab-imp-row{margin-top:5px}" +
        ".lab-adv{margin-top:6px;border-top:1px solid rgba(255,255,255,.08);padding-top:5px}" +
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
    initStepUi();
    initOppUi();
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
      solo.onchange = function(){ setSolo(solo.checked); };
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
    /* 对战 BOT 挖掘思考预算：localStorage 持久化，实时生效（每块规划时读取） */
    var thinkInp = el_("labBattleThinkMs");
    if(thinkInp){
      var storedThink = null;
      try{ storedThink = localStorage.getItem("lab.battleThinkMs"); }catch(e){}
      window.__battleBotThinkMs = (storedThink != null && storedThink !== "") ? (parseInt(storedThink, 10) | 0) : 40;
      if(!(window.__battleBotThinkMs >= 0)) window.__battleBotThinkMs = 40;
      if(window.__battleBotThinkMs > 500) window.__battleBotThinkMs = 500;
      thinkInp.value = String(window.__battleBotThinkMs);
      thinkInp.onchange = function(){
        var v = parseInt(thinkInp.value, 10);
        if(!(v >= 0)) v = 0;
        if(v > 500) v = 500;
        window.__battleBotThinkMs = v;
        thinkInp.value = String(v);
        try{ localStorage.setItem("lab.battleThinkMs", String(v)); }catch(e){}
        plan = []; previewA = null;
      };
    }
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
  function updateViz(id, bd, well, goal, preview){
    var wrapId = id === "vizA" ? "boardWrap" : "botWrap";
    var wrap = el_(wrapId); if(!wrap) return;
    var canvas = el_(id === "vizA" ? "board" : "botBoard"); if(!canvas) return;
    var v = ensureViz(wrapId, id);
    if(!v) return;
    var band = v.querySelector(".viz-well"), hole = v.querySelector(".viz-hole"), label = v.querySelector(".viz-label");
    if(!band) return;
    /* 对齐：画布内容区（去掉 1px 边框）才是棋盘像素的起点；
       纵向的格子定义是 rowY(r) = (r - BUF + 0.5) * cell —— 可见区顶部是缓冲行的下半格，
       所以格子顶边要从「半格」开始算，高度按 VIS_ROWS(=ROWS+0.5) 分配。
       以前用 (r-BUF)*ch、ch 按 ROWS 算，整体会往上偏半格、格子还被拉高 2.5%。 */
    var wr = wrap.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
    var bx = canvas.clientLeft || 0, by = canvas.clientTop || 0;
    var cw = (canvas.clientWidth || cr.width) / COLS;
    var ch = (canvas.clientHeight || cr.height) / VIS_ROWS;
    if(!(cw > 0) || !(ch > 0)) return;
    var ox = cr.left - wr.left + bx, oy = cr.top - wr.top + by;
    v.style.display = "block";
    v.style.inset = "0";
    var colors = { well: "rgba(80,150,255,.26)", dig: "rgba(255,120,80,.26)", stack: "rgba(200,200,200,.16)" };
    var names = { well: "建井", dig: "挖掘", stack: "进攻/整理" };
    var hs = botHoleState(bd);
    if(well >= 0 && well < COLS){
      band.style.display = "block";
      band.style.left = (ox + well * cw) + "px";
      band.style.width = cw + "px";
      band.style.top = oy + "px";
      band.style.bottom = "auto";
      band.style.height = (ch * VIS_ROWS) + "px";
      band.style.background = colors[goal] || colors.stack;
    } else {
      band.style.display = "none";
    }
    var hr = -1, hc = -1;
    if(hs.holes > 0){ hr = hs.topRow; hc = hs.topCol; }
    else if(well >= 0){ hr = topHoleRow(bd, well); hc = well; }
    if(hr >= 0 && hr >= BUF){
      hole.style.display = "block";
      hole.style.left = (ox + hc * cw) + "px";
      hole.style.top = (oy + (hr - BUF + 0.5) * ch) + "px";
      hole.style.width = cw + "px";
      hole.style.height = ch + "px";
    } else {
      hole.style.display = "none";
    }
    /* 接下来几块的落点预览：只画方块的外侧框线（同块相邻的边不画），
       第 1 块最实、后面的块逐渐变淡，方便区分先后。 */
    var pre = v.querySelector(".viz-pre");
    if(pre){
      var pw = Math.max(1, Math.round(cw * COLS)), ph = Math.max(1, Math.round(ch * VIS_ROWS));
      var dpr2 = Math.min(3, window.devicePixelRatio || 1);
      var needW = Math.round(pw * dpr2), needH = Math.round(ph * dpr2);
      if(pre.width !== needW || pre.height !== needH){ pre.width = needW; pre.height = needH; }
      pre.style.left = ox + "px";
      pre.style.top = oy + "px";
      pre.style.width = pw + "px";
      pre.style.height = ph + "px";
      var pctx = pre.getContext("2d");
      pctx.setTransform(dpr2, 0, 0, dpr2, 0, 0);
      pctx.clearRect(0, 0, pw, ph);
      var list = preview || [];
      for(var pi = 0; pi < list.length; pi++){
        var pl = list[pi];
        if(!pl || !pl.type) continue;
        var cs;
        try{ cs = occupied(pl.type, pl.rot, pl.x, pl.y); }catch(e){ continue; }
        var inSet = {};
        for(var ci = 0; ci < cs.length; ci++) inSet[cs[ci][0] + "," + cs[ci][1]] = 1;
        pctx.strokeStyle = (typeof COLOR !== "undefined" && COLOR[pl.type]) ? COLOR[pl.type] : "#ffffff";
        pctx.globalAlpha = pi === 0 ? 0.95 : (pi === 1 ? 0.55 : 0.32);
        pctx.lineWidth = 3;
        pctx.lineCap = "round";
        /* 第 1 块是「这一手真正的计划」→ 实线；后面的块是重算出来的预测 → 虚线，避免混淆 */
        if(pi === 0) pctx.setLineDash([]);
        else pctx.setLineDash([5, 4]);
        for(var cj = 0; cj < cs.length; cj++){
          var cc = cs[cj][0], rr = cs[cj][1];
          if(rr < BUF || rr >= TOT) continue;
          var x0 = cc * cw, y0 = (rr - BUF + 0.5) * ch, x1 = x0 + cw, y1 = y0 + ch;
          if(!inSet[cc + "," + (rr - 1)]){ pctx.beginPath(); pctx.moveTo(x0, y0); pctx.lineTo(x1, y0); pctx.stroke(); }
          if(!inSet[cc + "," + (rr + 1)]){ pctx.beginPath(); pctx.moveTo(x0, y1); pctx.lineTo(x1, y1); pctx.stroke(); }
          if(!inSet[(cc - 1) + "," + rr]){ pctx.beginPath(); pctx.moveTo(x0, y0); pctx.lineTo(x0, y1); pctx.stroke(); }
          if(!inSet[(cc + 1) + "," + rr]){ pctx.beginPath(); pctx.moveTo(x1, y0); pctx.lineTo(x1, y1); pctx.stroke(); }
        }
      }
      pctx.globalAlpha = 1;
      pctx.setLineDash([]);
    }
    var txt = (names[goal] || goal);
    if(well >= 0) txt += " · 井列 " + well;
    else txt += " · 无井列";
    if(id === "vizA" && window.__simpleMeta){
      var sm = window.__simpleMeta;
      txt += " · I-only(深≥2) 左" + sm.regL + "/右" + sm.regR + " 格" + sm.left + "/" + sm.right;
      if(sm.totalRegions >= 2) txt += " ⚠>1";
    }
    if(hr >= 0) txt += (goal === "dig" ? " · 目标洞 " : " · 预判洞 ") + hc + "," + hr;
    if(list.length > 1) txt += " · 虚线为预测";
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
  /* 实验室：两侧 BOT 的动作节拍都改成 15ms（玩家页仍是 30ms，不动那里） */
  try{ if(typeof VS_BOT_TICK_MS !== "undefined") VS_BOT_TICK_MS = 15; }catch(e){}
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
