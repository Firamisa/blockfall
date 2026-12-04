/* CC 落点做题独立页：复用 engine.js 的真实棋盘/操作，不复制渲染 */
(function(){
  "use strict";
  var FIXED = (window.LAB_QUIZ_DATA || []).slice();   /* 生成失败时的兜底 */
  var Q = FIXED.slice();
  var seedVal = 0, generating = false;
  var idx = 0, q = null, phase = "idle", lock = null, result = null, uid = 200000, cellUid = 400000;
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
  function setSeedInput(v){ var e=$("quizSeed"); if(e) e.value = String(v); }
  function readSeedInput(){
    var e=$("quizSeed");
    var v = e ? (parseInt(String(e.value).replace(/[^0-9]/g, ""), 10) | 0) : 0;
    if(!(v > 0)) v = 1 + ((Math.random() * 999999999) | 0);
    return v >>> 0;
  }
  function setProgress(){
    var p=$("quizProgress");
    if(p && q) p.textContent = "第 " + (idx + 1) + " / " + Q.length + " 题 · seed " + seedVal + " · 第 " + q.pieces + " 块";
  }
  async function generateQuestions(seed){
    seed = seed >>> 0 || 1;
    if(generating) return;
    generating = true;
    setSeedInput(seed);
    setStatus("正在用种子 " + seed + " 生成题目…");
    setNextEnabled(false);
    try{
      await window.CCTopK.init();
      var qs = await window.QuizSeedGen.generate(seed, 30);
      Q = qs; seedVal = seed; idx = 0; results.length = 0;
      load(0);
      setStatus("种子 " + seed + " · 已生成 " + Q.length + " 题。落子前隐藏 BOT/CC；空格硬降。");
    }catch(e){
      Q = FIXED.slice(); seedVal = seed; idx = 0;
      load(0);
      setStatus("种子生成失败，临时使用内置题库：" + (e && e.message || e));
    }finally{
      generating = false;
    }
  }
    function setNextEnabled(v){ var b=$("quizNext"); if(b) b.disabled = !v; }
  function clearResult(){ var r=$("quizResult"); if(r) r.innerHTML = ""; }

  function load(i){
    if(!Q.length){ setStatus("题库为空"); return; }
    idx = ((i % Q.length) + Q.length) % Q.length;
    q = Q[idx]; phase = "play"; lock = null; result = null;
    clearResult(); setNextEnabled(false); setProgress();
    setStatus("落子前隐藏 BOT/CC。用游戏键位放一块：←→ 移动 · ↓ 软降 · Z/X 旋转 · 空格 硬降 · C 暂存。");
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
        lock = pl;
        /* 等 lockPiece 写完盘面再结算，避免跟消行动画抢状态 */
        setTimeout(function(){ if(phase === "play") finalize(); }, 0);
      };
      var ov = $("overlay"); if(ov) ov.classList.add("hide");
      try{ updateHud(); }catch(e){}
    }catch(e){ setStatus("装载题目失败：" + (e && e.message || e)); }
  }

  function finalize(){
    if(!q || phase !== "play" || !lock) return;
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

  function renderResult(){
    var r=$("quizResult"); if(!r) return;
    var cls = result.verdict === "你更好" ? "win" : (result.verdict === "BOT 更好" ? "lose" : "tie");
    var html = '<div class="quiz-verdict ' + cls + '">CC 判定：' + result.verdict + '</div>';
    html += '<div class="quiz-rank">你的落点：' + labelRank(result.userRank, q.cc.length) + '</div>';
    html += '<div class="quiz-rank">BOT 落点：' + labelRank(result.botRank, q.cc.length) + '</div>';
    var top = q.cc[0];
    if(top) html += '<div class="quiz-rank">CC top1：' + ccType(top.piece) + (top.hold ? '（需先按 C 换牌）' : '') + ' · ' + JSON.stringify(top.cells) + '</div>';
    if(q.bot && q.bot.plan && q.bot.plan.indexOf('hold') >= 0) html += '<div class="quiz-rank">BOT 这一手用了 Hold</div>';
    html += '<div class="quiz-actions"><button class="btn" id="quizShowUser">看我的</button><button class="btn" id="quizShowBot">看 BOT</button><button class="btn" id="quizShowCC">看 CC top1</button></div>';
    html += '<details><summary>CC 前 8 候选</summary><div class="quiz-cands">';
    for(var i=0;i<Math.min(8,q.cc.length);i++){
      var c=q.cc[i];
      html += '<div><b>#' + (i+1) + '</b> ' + ccType(c.piece) + (c.hold ? '（Hold）' : '') + ' rot' + c.rotation + ' · ' + JSON.stringify(c.cells) + '</div>';
    }
    html += '</div></details>';
    r.innerHTML = html;
    bind("quizShowUser", function(){ show("user"); });
    bind("quizShowBot", function(){ show("bot"); });
    bind("quizShowCC", function(){ show("cc"); });
    setStatus("已按 CC root candidates 排名判定。");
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
      return;
    }
    load(idx + 1);
    try{ paused = false; window.__labInputOff = false; }catch(e){}
  }
  function exportResults(){
    var summary = { total: results.length, userBetter: results.filter(function(r){return r.verdict === "你更好";}).length,
      botBetter: results.filter(function(r){return r.verdict === "BOT 更好";}).length,
      same: results.filter(function(r){return r.verdict !== "你更好" && r.verdict !== "BOT 更好";}).length };
    var blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), summary: summary, results: results }, null, 1)], {type:"application/json"});
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "cc-quiz-results-" + Date.now() + ".json";
    document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }
  bind("quizNext", next);
  bind("quizExport", exportResults);
  bind("quizGen", function(){
    if(generating) return;
    generateQuestions(readSeedInput());
  });
  var seedInput = $("quizSeed");
  if(seedInput) seedInput.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); if(!generating) generateQuestions(readSeedInput()); } });
  try{
    window.__quizState = function(){ return { idx: idx, phase: phase, seed: seedVal, q: q ? { seed:q.seed, pieces:q.pieces } : null, lock: lock, result: result, pieces: (typeof pieces !== "undefined" ? pieces : -1) }; };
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
      generateQuestions(seedVal);
    }catch(e){ setTimeout(boot, 50); }
  }
  setTimeout(boot, 0);
})();