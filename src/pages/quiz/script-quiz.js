/* CC 落点做题独立页：复用 engine.js 的真实棋盘/操作，不复制渲染 */
(function(){
  "use strict";
  var FIXED = (window.LAB_QUIZ_DATA || []).slice();   /* 生成失败时的兜底 */
  var Q = FIXED.slice();
  var seedVal = 0, generating = false;
  var idx = 0, q = null, phase = "idle", lock = null, result = null, uid = 200000, cellUid = 400000;
  var mode = "tspin", piecesToPlay = 1, locks = [];
  var results = [];
  var $ = function(id){ return document.getElementById(id); };
  function labelRank(r, n){
    if(r === 999) return "不在 CC 前" + n;
    return "CC #" + (r + 1);
  }
  function ccType(p){
    return ["I","O","T","L","J","S","Z"][p] || "T";
  }
  function boardFromChars(chars){
    var b = [];
    for(var r=0;r<TOT;r++){
      var row = [];
      for(var c=0;c<COLS;c++){ var ch = chars && chars[r] ? chars[r][c] : null; row.push(ch ? { t: ch, id: ++cellUid } : null); }
      b.push(row);
    }
    return b;
  }
  function cellsFor(type, rot, x, y){
    try{ return occupied(type, rot, x, y); }catch(e){ return []; }
  }
  function rankOf(cells){
    if(!q || !q.cc || !cells || !cells.length) return 999;
    var k = cells.map(function(p){ return p[0] + "," + p[1]; }).sort().join(";");
    for(var i=0;i<q.cc.length;i++){
      var kk = q.cc[i].cells.map(function(p){ return p[0] + "," + p[1]; }).sort().join(";");
      if(kk === k) return i;
    }
    return 999;
  }
  function setStatus(t){ var s=$("quizStatus"); if(s) s.textContent = t; }
  function setBusy(on, text){
    var b=$("quizBusy"), t=$("quizBusyText");
    if(b){ if(on) b.classList.remove("hide"); else b.classList.add("hide"); }
    if(t && text) t.textContent = text;
  }
  function setSeedInput(v){ var e=$("quizSeed"); if(e) e.value = String(v); }
  function readSeedInput(){
    var e=$("quizSeed");
    var v = e ? (parseInt(String(e.value).replace(/[^0-9]/g, ""), 10) | 0) : 0;
    if(!(v > 0)) v = 1 + ((Math.random() * 999999999) | 0);
    return v >>> 0;
  }
  function setProgress(){
    var p=$("quizProgress");
    if(p && q) p.textContent = "第 " + (idx + 1) + " / " + Q.length + " 题 · seed " + seedVal + " · 第 " + q.pieces + " 块" + ((q.piecesToPlay || 1) > 1 ? " · T-Spin 5块" : "");
  }
  async function generateQuestions(seed){
    seed = seed >>> 0 || 1;
    if(generating) return;
    generating = true;
    setSeedInput(seed);
    setStatus("正在用种子 " + seed + " 生成题目…");
    setBusy(true, (mode === "tspin" ? "正在生成 T-Spin 题，约需 10 秒…" : "正在生成题目，请稍候…"));
    setNextEnabled(false);
    try{
      await window.CCTopK.init();
      var sel = $("quizMode"); mode = sel ? sel.value : mode;
      var want = 30;
      var qs = await window.QuizSeedGen.generate(seed, want, mode);
      Q = qs; seedVal = seed; idx = 0; results.length = 0;
      load(0);
      setStatus("种子 " + seed + " · 已生成 " + Q.length + " 题（" + (mode === "tspin" ? "T-Spin 5 块" : "单块") + "）" + (Q.length < want ? "，本种子实际可用的 T-Spin 事件不足 " + want + " 题" : "") + "。落子前隐藏 BOT/CC；空格硬降。");
    }catch(e){
      Q = FIXED.slice(); seedVal = seed; idx = 0;
      load(0);
      setStatus("种子生成失败，临时使用内置题库：" + (e && e.message || e));
    }finally{
      generating = false;
      setBusy(false);
    }
  }
    function setNextEnabled(v){ var b=$("quizNext"); if(b) b.disabled = !v; }
  function clearResult(){ var r=$("quizResult"); if(r) r.innerHTML = ""; }

  function load(i){
    if(!Q.length){ setStatus("题库为空"); return; }
    idx = ((i % Q.length) + Q.length) % Q.length;
    setBusy(false);
    q = Q[idx]; phase = "play"; lock = null; result = null; locks = [];
    piecesToPlay = q.piecesToPlay || ((q.mode === "tspin") ? 5 : 1);
    clearResult(); setNextEnabled(false); setProgress();
    setStatus((piecesToPlay > 1 ? "T-Spin 5 块题：5 块内任意一步做出 T-Spin 都算（CC 的解法仅供参考）。已放 0 / " + piecesToPlay + " 块。" : "单块题：落子后按 CC 排名判定。") + " ←→ 移动 · ↓ 软降 · Z/X 旋转 · 空格 硬降 · C 暂存。" + (q.garbage ? "（当前待受垃圾 " + q.garbage + " 行）" : ""));
    try{
      tune.mode = "practice";                 /* 0G：给思考时间，不自动下落 */
      running = true; paused = false; over = false;
      clearing = null; spawnWait = null; curSpawn = null;
      board = boardFromChars(q.beforeChars);
      cur = { type: q.cur.type, rot: q.cur.rot, x: q.cur.x, y: q.cur.y, uid: ++uid };
      curState = SHAPES[cur.type][cur.rot];
      holdType = q.hold || null;
      queue = (q.next || []).slice();
      canHold = q.canHold !== false; pieces = q.pieces | 0;
      lines = 0; b2b = false; combo = 0;
      playerAtk.length = 0; botAtk.length = 0; playerGarbagePending = 0;
      window.__labInputOff = false;
      window.__labQuizOnLock = function(pl){
        if(phase !== "play") return;
        locks.push(pl);
        if(locks.length < piecesToPlay){
          setStatus("已放 " + locks.length + " / " + piecesToPlay + " 块，还需 " + (piecesToPlay - locks.length) + " 块。");
          return;
        }
        lock = pl;
        /* 等 lockPiece 写完盘面再结算，避免跟消行动画抢状态 */
        setTimeout(function(){ if(phase === "play") finalize(); }, 0);
      };
      var ov = $("overlay"); if(ov) ov.classList.add("hide");
      try{ updateHud(); }catch(e){}
      try{ window.focus(); }catch(e){}
    }catch(e){ setStatus("装载题目失败：" + (e && e.message || e)); }
  }

  function finalize(){
    if(!q || phase !== "play") return;
    if((q.piecesToPlay || 1) > 1 || q.mode === "tspin"){ finalizeTspin(false); return; }
    if(!lock) return;
    phase = "reveal";
    try{ paused = true; window.__labInputOff = true; }catch(e){}
    var cells = cellsFor(lock.type, lock.rot, lock.x, lock.y);
    var uRank = rankOf(cells);
    var bRank = (q.bot && q.bot.rank >= 0 && q.bot.rank < q.cc.length) ? q.bot.rank : 999;
    var verdict;
    if(uRank === bRank) verdict = (uRank === 999) ? "双方都在候选外" : ("同档 CC #" + (uRank + 1));
    else verdict = (uRank < bRank) ? "你更好" : "BOT 更好";
    var botHold = !!(q.bot && q.bot.plan && q.bot.plan.indexOf("hold") >= 0);
    result = { userRank: uRank, botRank: bRank, verdict: verdict, cells: cells, lock: lock, botHold: botHold };
    results.push({
      idx: idx, seed: q.seed, pieces: q.pieces,
      userRank: uRank, botRank: bRank, verdict: verdict,
      question: { cur: q.cur, hold: q.hold, next: q.next, canHold: q.canHold !== false },
      user: { type: lock.type, rot: lock.rot, x: lock.x, y: lock.y, cells: cells },
      bot: { type: q.bot.type, rot: q.bot.rot, x: q.bot.x, y: q.bot.y, cells: q.bot.cells, rank: q.bot.rank, usedHold: botHold },
      ccTop: q.cc[0] || null,
    });
    renderResult();
    setNextEnabled(true);
    show("user");
  }

  function finalizeTspin(toppedOut){
    if(!q || phase !== "play") return;
    phase = "reveal";
    try{ paused = true; window.__labInputOff = true; var ov=$("overlay"); if(ov) ov.classList.add("hide"); }catch(e){}
    var userFullTs=0, userMiniTs=0, userFullLines=0, userMiniLines=0, lockList=[], userFirstTsStep=null;
    for(var i=0;i<locks.length;i++){
      var l=locks[i];
      var spin = !!(l.spin && l.spin.spin);
      var isTs = spin && l.type === "T";
      var isMini = !!(l.spin && l.spin.mini);
      if(isTs){
        if(userFirstTsStep == null) userFirstTsStep = i + 1;
        if(isMini){ userMiniTs++; userMiniLines += (l.lines|0); }
        else { userFullTs++; userFullLines += (l.lines|0); }
      }
      lockList.push({ type:l.type, rot:l.rot, x:l.x, y:l.y, lines:l.lines|0, tspin:isTs, mini:isMini });
    }
    var b5=q.bot5 || {ts:0,fullTs:0,miniTs:0,lines:0,moves:[]};
    var userTotal=userFullTs+userMiniTs;
    var botFirstTsStep=null;
    for(var bmi=0;bmi<(b5.moves||[]).length;bmi++){ if(b5.moves[bmi].tspin){ botFirstTsStep=bmi+1; break; } }
    var verdict;
    if(userTotal > b5.ts) verdict = "你更好";
    else if(userTotal < b5.ts) verdict = "BOT 更好";
    else if(userTotal === 0) verdict = "双方都没做出 T-Spin";
    else verdict = "同为 T-Spin x" + userTotal;
    if(toppedOut) verdict = "你顶出了（" + verdict + "）";
    result = { mode:"tspin", verdict:verdict, userTs:userTotal, userFullTs:userFullTs, userMiniTs:userMiniTs,
      userFullLines:userFullLines, userMiniLines:userMiniLines, userTsLines:userFullLines+userMiniLines,
      bot5:b5, botFirstTsStep:botFirstTsStep, locks:lockList, target:q.target, solution:q.solution||[], toppedOut:!!toppedOut };
    results.push({ idx:idx, seed:q.seed, pieces:q.pieces, mode:"tspin", verdict:verdict,
      userTs:userTotal, userFullTs:userFullTs, userMiniTs:userMiniTs,
      userFirstTsStep:userFirstTsStep, botFirstTsStep:botFirstTsStep,
      userFullLines:userFullLines, userMiniLines:userMiniLines,
      userLocks:lockList, bot5:b5, target:q.target, solution:q.solution||[], toppedOut:!!toppedOut,
      question:{ cur:q.cur, hold:q.hold, next:q.next } });
    renderTspinResult();
    setNextEnabled(true);
    setStatus("CC 判定：" + verdict + "。可点下一题。");
  }
  function renderTspinResult(){
    var r=$("quizResult"); if(!r || !result) return;
    var cls = result.verdict === "你更好" ? "win" : (result.verdict === "BOT 更好" ? "lose" : "tie");
    var html = '<div class="quiz-verdict ' + cls + '">CC 判定：' + result.verdict + '</div>';
    html += '<div class="quiz-rank">你的 T-Spin：<b>' + result.userFullTs + '</b> 普通 / <b>' + result.userMiniTs + '</b> Mini（' + result.userFullLines + ' + ' + result.userMiniLines + ' 行）' + (result.userFirstTsStep ? ' · 首次第 ' + result.userFirstTsStep + ' 步' : '') + '</div>';
    html += '<div class="quiz-rank">BOT 的 T-Spin：<b>' + (result.bot5.fullTs|0) + '</b> 普通 / <b>' + (result.bot5.miniTs|0) + '</b> Mini（' + (result.bot5.lines|0) + ' 行）' + (result.botFirstTsStep ? ' · 首次第 ' + result.botFirstTsStep + ' 步' : '') + '</div>';
    if(result.target){
      var tn = result.target.ts === 1 ? "Mini T-Spin" : "T-Spin";
      html += '<div class="quiz-rank">CC 原局：第 ' + result.target.eventPiece + ' 块打出 <b>' + tn + '</b>（' + result.target.lines + ' 行）。从第 ' + result.target.snapshotPieces + ' 块开始的 5 块内，任意一步做出 T-Spin 都有效；CC 的 5 步解法只是参考。</div>';
    }
    if(result.solution && result.solution.length){
      html += '<div class="quiz-rank"><b>CC 参考解法</b>（点击查看对应盘面；不要求照抄）</div><div class="quiz-solbtns">';
      for(var si=0;si<result.solution.length;si++){
        var sm=result.solution[si];
        html += '<button class="btn quiz-solbtn" data-sol="' + si + '">' + (si+1) + '. ' + sm.type + '</button>';
      }
      html += '</div>';
    }
    html += '<details><summary>展开你的 5 块 / BOT 的 5 块</summary>';
    html += '<div class="quiz-locks"><b>你的 5 块：</b>';
    for(var i=0;i<result.locks.length;i++){
      var l=result.locks[i];
      html += '<div>' + (i+1) + '. ' + l.type + ' · ' + (l.tspin ? (l.mini ? 'Mini T-Spin' : 'T-Spin') + (l.lines ? ' ' + l.lines + '行' : '') : '普通') + '</div>';
    }
    html += '</div>';
    html += '<div class="quiz-locks"><b>BOT 的 5 块：</b>';
    var moves=result.bot5.moves||[];
    for(var j=0;j<moves.length;j++){
      var m=moves[j];
      html += '<div>' + (j+1) + '. ' + m.type + ' · ' + (m.tspin ? (m.mini ? 'Mini T-Spin' : 'T-Spin') + (m.lines ? ' ' + m.lines + '行' : '') : '普通') + '</div>';
    }
    html += '</div></details>';
    r.innerHTML = html;
    var btns = r.querySelectorAll("[data-sol]");
    for(var b=0;b<btns.length;b++) btns[b].onclick = function(){ showSolution(parseInt(this.getAttribute("data-sol"),10)); };
  }
  function showSolution(i){
    if(!q || !q.solution || !q.solution[i]) return;
    var sol=q.solution[i];
    try{
      board = boardFromChars(sol.boardAfter);
      cur = null; paused = true; window.__labInputOff = true;
      var curPos = sol.cells && sol.cells.length ? sol.cells : null;
      updateHud();
      setStatus("CC 解法第 " + (i+1) + " 步：" + sol.type + " · " + (sol.tspin ? (sol.tspin===1?'Mini T-Spin':'T-Spin') : '普通') + " · 消" + (sol.lines|0) + "行");
    }catch(e){}
  }
  function bind(id, fn){ var e=$(id); if(e) e.onclick = fn; }

  function show(mode){
    if(!q) return;
    var base = boardFromChars(q.beforeChars);
    var cells = [], type = "T";
    if(mode === "user"){ cells = result ? result.cells : []; type = lock ? lock.type : "T"; }
    else if(mode === "bot"){ cells = q.bot.cells || []; type = q.bot.type || "T"; }
    else if(mode === "cc" && q.cc[0]){ cells = q.cc[0].cells || []; type = ccType(q.cc[0].piece); }
    for(var i=0;i<cells.length;i++){
      var c = cells[i][0], r = cells[i][1];
      if(r>=0 && r<TOT && c>=0 && c<COLS) base[r][c] = { t: type, id: ++cellUid };
    }
    try{ board = base; cur = null; paused = true; window.__labInputOff = true; updateHud(); }catch(e){}
  }

  function next(){
    if(idx + 1 >= Q.length){
      phase = "done"; setStatus("已完成本轮 " + Q.length + " 题；刷新页面换一组随机题。");
      setNextEnabled(false);
      var uf=0,um=0,bf=0,bm=0;
      for(var i=0;i<results.length;i++){
        var rr=results[i];
        uf += rr.userFullTs|0; um += rr.userMiniTs|0;
        if(rr.bot5){ bf += rr.bot5.fullTs|0; bm += rr.bot5.miniTs|0; }
      }
      var el=$("quizResult");
      if(el) el.innerHTML = '<div class="quiz-verdict tie">完成 ' + results.length + ' 题</div>' +
        '<div class="quiz-rank">你：Full T-Spin ' + uf + ' · Mini T-Spin ' + um + '</div>' +
        '<div class="quiz-rank">BOT：Full T-Spin ' + bf + ' · Mini T-Spin ' + bm + '</div>';
      return;
    }
    load(idx + 1);
    try{ paused = false; window.__labInputOff = false; }catch(e){}
  }
  function exportResults(){
    var summary = { total: results.length, userBetter: results.filter(function(r){return r.verdict === "你更好";}).length,
      botBetter: results.filter(function(r){return r.verdict === "BOT 更好";}).length,
      same: results.filter(function(r){return r.verdict !== "你更好" && r.verdict !== "BOT 更好";}).length };
    summary.userFullTs=0; summary.userMiniTs=0; summary.botFullTs=0; summary.botMiniTs=0;
    for(var ri=0;ri<results.length;ri++){
      summary.userFullTs += results[ri].userFullTs|0; summary.userMiniTs += results[ri].userMiniTs|0;
      if(results[ri].bot5){ summary.botFullTs += results[ri].bot5.fullTs|0; summary.botMiniTs += results[ri].bot5.miniTs|0; }
    }
    var blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), summary: summary, results: results }, null, 1)], {type:"application/json"});
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "cc-quiz-results-" + Date.now() + ".json";
    document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }
  function finalizeSingleTopout(){
    if(!q || phase !== "play") return;
    phase = "reveal";
    try{ paused = true; window.__labInputOff = true; var ov=$("overlay"); if(ov) ov.classList.add("hide"); }catch(e){}
    result = { userRank:999, botRank:(q.bot && q.bot.rank>=0)?q.bot.rank:999, verdict:"你顶出了", cells:[], lock:null, toppedOut:true };
    results.push({ idx:idx, seed:q.seed, pieces:q.pieces, mode:"single", verdict:"你顶出了", toppedOut:true,
      question:{ cur:q.cur, hold:q.hold, next:q.next } });
    renderResult();
    setNextEnabled(true);
    setStatus("你顶出了：点下一题继续。");
  }
  var overWatch = setInterval(function(){
    try{
      if(phase !== "play" || !q) return;
      if(typeof over !== "undefined" && over){
        if((q.piecesToPlay || 1) > 1 || q.mode === "tspin") finalizeTspin(true);
        else finalizeSingleTopout();
      }
    }catch(e){}
  }, 300);
  bind("quizNext", next);
  bind("quizExport", exportResults);
  bind("quizGen", function(){
    if(generating) return;
    generateQuestions(readSeedInput());
  });
  var modeSel = $("quizMode");
  if(modeSel){
    mode = modeSel.value || mode;
    modeSel.onchange = function(){
      mode = modeSel.value || "tspin";
      if(!generating) generateQuestions(seedVal || readSeedInput());
    };
  }
  var seedInput = $("quizSeed");
  if(seedInput) seedInput.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); if(!generating) generateQuestions(readSeedInput()); } });
  try{
    window.__quizState = function(){ return { idx: idx, phase: phase, seed: seedVal, mode: mode, piecesToPlay: piecesToPlay,
      q: q ? { seed:q.seed, pieces:q.pieces, mode:q.mode } : null, locks: locks.slice(), lock: lock, result: result,
      pieces: (typeof pieces !== "undefined" ? pieces : -1) }; };
    window.__quizGenerate = function(s){ generateQuestions(s >>> 0); };
    window.__quizLoad = load;
    window.__quizNext = next;
  }catch(e){}
  /* 等引擎初始化完成（脚本在引擎之后加载；overlay 由本页 CSS/脚本隐藏） */
  function boot(){
    try{
      if(typeof board === "undefined" || typeof SHAPES === "undefined"){ setTimeout(boot, 50); return; }
      if(!window.QuizSeedGen || !window.CCTopK || typeof aiASimplePlan !== "function"){
        seedVal = readSeedInput(); setSeedInput(seedVal);
        Q = FIXED.slice(); load(0);
        setStatus("种子生成器未加载，临时使用内置题库。");
        return;
      }
      seedVal = readSeedInput(); setSeedInput(seedVal);
      var ov0=$("overlay"); if(ov0) ov0.classList.add("hide");
      generateQuestions(seedVal);
    }catch(e){ setTimeout(boot, 50); }
  }
  setTimeout(boot, 0);
})();