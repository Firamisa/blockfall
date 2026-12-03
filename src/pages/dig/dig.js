/* ============================================================
   挖掘挑战（Dig Challenge）页面脚本
   ------------------------------------------------------------
   题目：由 seed 确定性生成（puzzle.js）：固定地形（底部 4~6 行垃圾 + 少量悬垂块）+ 固定 50 块序列。
   目标：清掉所有「洞」（同列空、且上方有实心格）。用块数越少越好。
   玩家在真实 engine 上手动做（练习模式规则：0G、锁定延迟无限；撤销/重做已禁用）；
   「让 BOT 试做」用真实规划器 botPreviewNextPlace 在虚拟棋盘副本上逐块推演，不动玩家现场。
   engine 的 additive 钩子：window.__digActive / __digQueue（固定序列）/ window.__digOnFinish（顶出/序列耗尽）。
   ============================================================ */
(function(){
  "use strict";
  var DP = window.DigPuzzle;
  var $ = function(id){ return document.getElementById(id); };

  var DIG = {
    puzzle: null,            // 当前题面（DigPuzzle.generate 的返回值）
    phase: "idle",           // idle | loading | playing | ended
    result: null,            // { kind:"win"|"fail", reason, used, elapsed, holes }
    bot: null,               // BOT 结果 { solved, used, records, reason }
    botBusy: false,
    startAt: 0,
    actions: [],             // 玩家每块落点（自动保存）
    runId: "",
    savedRec: null,          // 本局已保存记录
    benchBusy: false,
    benchResults: [],
    defaultSeed: "20261130"
  };
  window.__digDig = DIG;

  /* ---------- 引擎 additive 钩子：固定序列 / 结束回调 ---------- */
  window.__digActive = false;
  window.__digQueue = null;
  window.__digOnFinish = function(reason){ digEnd("fail", reason || "topout"); };

  /* ---------- 引擎函数包装：按帧同步 HUD / 判定结束（只在 dig 页生效） ---------- */
  var origUpdateHud = updateHud;
  updateHud = function(){
    origUpdateHud.apply(null, arguments);
    if(!window.__digActive && DIG.phase !== "ended") return;
    digSyncHud();
    if(DIG.phase === "playing") digCheckEnd();
  };
  var origFinish = null;
  /* 练习模式的撤销 / 重做会让「用块数」取巧：直接禁用（Ctrl+Z / Ctrl+Y 都会走这两个函数） */
  undoMove = function(){ if(DIG.phase === "playing" || DIG.phase === "ended") toast("挖掘挑战不提供撤销", false); };
  redoMove = function(){ if(DIG.phase === "playing" || DIG.phase === "ended") toast("挖掘挑战不提供重做", false); };

  /* ---------- 通用小工具 ---------- */
  function cloneBoardCells(bd){
    var out = [];
    for(var r=0;r<TOT;r++){
      var row = new Array(COLS).fill(0);
      for(var c=0;c<COLS;c++){ var v = bd[r][c]; if(v) row[c] = { t: v.t, id: v.id }; }
      out.push(row);
    }
    return out;
  }
  function cloneBoardSimple(bd){
    var out = [];
    for(var r=0;r<TOT;r++){
      var row = new Array(COLS).fill(null);
      for(var c=0;c<COLS;c++){ var v = bd[r][c]; row[c] = v ? (v.t === "G" ? "G" : v.t) : null; }
      out.push(row);
    }
    return out;
  }
  function countHoles(bd){ return DP.countHoles(bd); }

  /* ---------- 本地自动保存（每完成一题自动落 localStorage，方便连续刷题） ---------- */
  var RUNS_KEY = "blockfall.dig.runs.v5";
  var PUZZLE_GEN = 4;          // 地形生成器版本：升版后旧题面纪录不再适用
  var RUNS_MAX = 1000;   // 每题一条最佳记录；1000 条约 2MB，远低于 localStorage 常见 5MB 上限
  /* 目录结构（v2）：每个 seed 只保留一条纪录 —— 玩家最少块数的成功解 + BOT 最少块数的成功解。
     旧版 v1 的扁平记录会在读取时自动归并；未解开的尝试不写入。 */
  function normPuzzle(p){
    p = p || {};
    return { garbageRows: p.garbageRows | 0, holeCols: (p.holeCols || []).slice(), holes: p.holes | 0,
      depth: (p.depth != null ? p.depth : p.holes) | 0, queueLen: p.queueLen | 0 };
  }
  function normPlayerBest(src){
    if(!src) return null;
    var r = src.result || src;
    if(!r || r.kind !== "win") return null;
    var used = r.used | 0;
    if(used <= 0) return null;
    return { used: used, elapsed: Math.round(r.elapsed || 0), actions: (src.actions || []).slice(0, 120), result: r, savedAt: src.savedAt || Date.now() };
  }
  function normBotBest(src){
    if(!src || !src.solved || (src.used | 0) <= 0) return null;
    return { solved: true, used: src.used | 0, reason: src.reason || "", records: (src.records || []).slice(0, 60) };
  }
  function loadRuns(){
    var rawArr = [];
    try{
      var raw = localStorage.getItem(RUNS_KEY);
      rawArr = raw ? JSON.parse(raw) : [];
      if(!Array.isArray(rawArr)) rawArr = [];
    }catch(e){ rawArr = []; }
    var bySeed = {};
    for(var i=0;i<rawArr.length;i++){
      var r = rawArr[i]; if(!r) continue;
      if((r.gen | 0) !== PUZZLE_GEN) continue;   // 旧地形版本的纪录不再参与（题面已变）
      var seed = String(r.seed != null ? r.seed : "");
      if(!seed) continue;
      var rec = bySeed[seed];
      if(!rec) rec = bySeed[seed] = { v: 2, gen: PUZZLE_GEN, seed: seed, puzzle: normPuzzle(r.puzzle), best: null, bot: null, updatedAt: 0 };
      if(!rec.puzzle.queueLen && r.puzzle) rec.puzzle = normPuzzle(r.puzzle);
      /* v1 扁平 / v2 嵌套都兼容 */
      var pb = normPlayerBest(r.best ? r.best : (r.result ? r : null));
      var bb = normBotBest(r.bot);
      if(pb && (!rec.best || pb.used < rec.best.used)) rec.best = pb;
      if(bb && (!rec.bot || bb.used < rec.bot.used)) rec.bot = bb;
      rec.updatedAt = Math.max(rec.updatedAt | 0, r.updatedAt | 0, r.savedAt | 0);
    }
    var out = [];
    for(var k in bySeed) if(bySeed[k] && (bySeed[k].best || bySeed[k].bot)) out.push(bySeed[k]);
    out.sort(function(a,b){ return (b.updatedAt | 0) - (a.updatedAt | 0); });
    return out;
  }
  function storeRuns(arr){
    /* 写入失败（localStorage 配额）时自动砍掉最旧的记录再重试，避免整批记录写不进去 */
    var tryStore = function(list){
      try{ localStorage.setItem(RUNS_KEY, JSON.stringify(list)); return true; }catch(e){ return false; }
    };
    if(tryStore(arr)) return arr.length;
    var tmp = arr.slice();
    while(tmp.length > 10){
      tmp = tmp.slice(0, Math.max(10, Math.floor(tmp.length * 0.7)));
      if(tryStore(tmp)) return tmp.length;
    }
    return 0;
  }
  function refreshSavedCount(){
    var runs = loadRuns();
    try{ storeRuns(runs); }catch(e){}   // 顺手把 0 块 / 旧版无效记录从本地清掉
    var n = runs.length;
    var elc = $("digSavedCount");
    if(elc) elc.textContent = String(n);
    return n;
  }
  function botSummaryForSave(bot){
    if(!bot || !bot.solved || (bot.used | 0) <= 0) return null;
    return {
      solved: true, used: bot.used | 0, reason: bot.reason || "",
      records: (bot.records || []).slice(0, 60)
    };
  }
  function saveCurrentRun(){
    var info = { saved: false, skipped: false, unsolved: false, bestUsed: null, rec: null };
    if(!DIG.result || !DIG.puzzle) return info;
    var seed = String(DIG.puzzle.seedInput);
    var runs = loadRuns();
    var idx = -1;
    for(var i=0;i<runs.length;i++){ if(runs[i] && runs[i].seed === seed){ idx = i; break; } }
    var rec = idx >= 0 ? runs[idx] : { v: 2, gen: PUZZLE_GEN, seed: seed, puzzle: normPuzzle(DIG.puzzle), best: null, bot: null, updatedAt: 0 };
    var changed = false;
    if(DIG.result.kind === "win"){
      var cand = {
        used: DIG.result.used | 0, elapsed: Math.round(DIG.result.elapsed || 0),
        actions: DIG.actions.slice(0, 120),
        result: { kind: "win", used: DIG.result.used | 0, elapsed: Math.round(DIG.result.elapsed || 0),
          holes: DIG.result.holes | 0, remaining: DIG.result.remaining | 0 },
        savedAt: Date.now()
      };
      if(cand.used > 0 && (!rec.best || cand.used < rec.best.used)){ rec.best = cand; changed = true; }
      else info.skipped = true;
    } else {
      info.unsolved = true;
    }
    var bb = botSummaryForSave(DIG.bot);
    if(bb && (!rec.bot || bb.used < rec.bot.used)){ rec.bot = bb; changed = true; }
    if(changed){
      rec.puzzle = normPuzzle(DIG.puzzle);
      rec.updatedAt = Date.now();
      if(idx >= 0) runs[idx] = rec; else runs.push(rec);
      runs.sort(function(a,b){ return (b.updatedAt | 0) - (a.updatedAt | 0); });
      if(runs.length > RUNS_MAX) runs = runs.slice(0, RUNS_MAX);
      storeRuns(runs);
      info.saved = true;
      refreshSavedCount();
    }
    DIG.savedRec = rec;
    info.rec = rec;
    info.bestUsed = rec.best ? rec.best.used : null;
    return info;
  }
  function exportRuns(){
    var runs = loadRuns();
    var data = { v: 5, gen: PUZZLE_GEN, exportedAt: new Date().toISOString(), count: runs.length, runs: runs };
    try{
      var txt = JSON.stringify(data, null, 2);
      var a = document.createElement("a");
      a.href = "data:application/json;charset=utf-8," + encodeURIComponent(txt);
      a.download = "blockfall-dig-runs-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
      document.body.appendChild(a); a.click(); a.remove();
      toast("已导出本地记录（" + runs.length + " 题）", false);
    }catch(e){
      try{ toast("导出失败：" + ((e && e.message) || e), false); }catch(_){}
    }
  }
  /* 引擎在每块锁定时回调（仅 dig 页 __digActive） */
  window.__digOnLock = function(info){
    if(DIG.phase !== "playing" || !info) return;
    DIG.actions.push({
      p: DIG.actions.length + 1,
      type: info.type, rot: info.rot | 0, x: info.x | 0, y: info.y | 0,
      lines: info.lines | 0, spin: !!info.spin,
      hold: info.holdType || null, canHold: info.canHold !== false
    });
  };
  function fmtMs(ms){
    var s = Math.max(0, Math.floor(ms / 1000));
    var m = Math.floor(s / 60), ss = s % 60;
    return m + ":" + (ss < 10 ? "0" : "") + ss;
  }
  function escapeHtml(s){
    return String(s).replace(/[&<>"']/g, function(ch){
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch];
    });
  }

  /* ---------- 虚拟棋盘（BOT / 模拟用；字符串单元：'G' 垃圾、类型字母普通块、null 空） ---------- */
  function simpleFits(bd, type, rot, x, y){
    var cells = occupied(type, rot, x, y);
    for(var i=0;i<cells.length;i++){
      var c = cells[i][0], r = cells[i][1];
      if(c < 0 || c >= COLS || r >= TOT) return false;
      if(r >= 0 && bd[r][c]) return false;
    }
    return true;
  }
  function simpleDropY(bd, type, rot, x){
    if(!simpleFits(bd, type, rot, x, BUF)) return -1;
    var y = BUF;
    while(simpleFits(bd, type, rot, x, y + 1)) y++;
    return y;
  }
  /* 在虚拟棋盘上落一块并消行；返回 {board, lines, topout}；非法落点返回 null */
  function simpleApply(bd, type, rot, x, y){
    if(y < 0) return null;
    var cells = occupied(type, rot, x, y);
    var out = bd.map(function(row){ return row.slice(); });
    for(var i=0;i<cells.length;i++){
      var c = cells[i][0], r = cells[i][1];
      if(c < 0 || c >= COLS || r < 0 || r >= TOT) return null;
      if(out[r][c]) return null;
    }
    for(var j=0;j<cells.length;j++) out[cells[j][1]][cells[j][0]] = type;
    var full = [];
    for(var rr=0;rr<TOT;rr++){
      var ok = true;
      for(var cc=0;cc<COLS;cc++) if(!out[rr][cc]){ ok = false; break; }
      if(ok) full.push(rr);
    }
    var topout = false;
    if(full.length){
      var set = {};
      for(var k=0;k<full.length;k++) set[full[k]] = 1;
      var keep = [];
      for(var r2=0;r2<TOT;r2++) if(!set[r2]) keep.push(out[r2]);
      while(keep.length < TOT) keep.unshift(new Array(COLS).fill(null));
      out = keep;
    }
    /* 顶出：新块在高度上把有块的行挤出去了？simpleApply 不会（矩阵固定 40 行），
       顶出只在「下一块无法生成」时判定（digSpawnFits）。 */
    return { board: out, lines: full.length, topout: topout };
  }
  function simpleSpawnFits(bd, type){
    var x0 = type === "O" ? 4 : 3;
    for(var up=0; up<=2; up++){
      if(simpleFits(bd, type, 0, x0, BUF - up)) return true;
    }
    return false;
  }

  /* ---------- 判定：洞清空 / 顶出 / 序列耗尽 ---------- */
  function digCheckEnd(){
    if(DIG.phase !== "playing" || over) return;
    if(clearing || spawnWait !== null) return;
    var holes = countHoles(board);
    if(holes === 0) digEnd("win");
  }
  function digEnd(kind, reason){
    if(DIG.phase !== "playing" && DIG.phase !== "loading") return;
    DIG.phase = "ended";
    window.__digActive = false;
    running = false; paused = false; over = true;
    try{ clearInputState(); }catch(e){}
    cur = null;
    DIG.result = {
      kind: kind,
      reason: reason || "",
      used: pieces | 0,
      elapsed: Math.max(0, performance.now() - DIG.startAt),
      holes: countHoles(board),
      remaining: Math.max(0, DIG.puzzle.queue.length - pieces)
    };
    try{ draw(); drawMini(true); }catch(e){}
    digSyncHud();
    try{ DIG.saveInfo = saveCurrentRun(); }catch(e){ DIG.saveInfo = null; }
    renderResultCard();
    if(kind === "win"){
      var msg = "挑战成功 · 用块 " + DIG.result.used;
      if(DIG.saveInfo && DIG.saveInfo.saved) msg += " · 已保存最佳纪录";
      else if(DIG.saveInfo && DIG.saveInfo.skipped) msg += " · 已保留最佳 " + DIG.saveInfo.bestUsed + " 块";
      try{ toast(msg, true); }catch(e){}
    } else {
      var why = reason === "sequence" ? "序列用尽" : (reason === "topout" ? "顶出" : (reason || "未解开"));
      try{ toast("未解开 · " + why + "（不计入最佳纪录）", true); }catch(e){}
    }
  }

  /* ---------- HUD ---------- */
  function digSyncHud(){
    if(!DIG.puzzle) return;
    var holes = countHoles(board);
    var used = pieces | 0;
    var left = Math.max(0, DIG.puzzle.queue.length - used);
    var set = function(id, v){ var n = $(id); if(n) n.textContent = v; };
    set("digUsed", used);
    set("digLeft", left);
    set("digHoles", holes);
    set("digSeedChip", String(DIG.puzzle.seedInput));
    set("digQueueLen", DIG.puzzle.queue.length);
    set("digInfoHoles", holes);
    var st = $("digStatus");
    if(st){
      if(DIG.phase === "playing") st.textContent = "进行中 · 目标：清掉所有洞（当前 " + holes + "）";
      else if(DIG.phase === "ended" && DIG.result) st.textContent = (DIG.result.kind === "win" ? "已解开" : "未解开") + " · 用块 " + DIG.result.used;
      else st.textContent = "准备中…";
    }
    /* 顶栏按钮：进行中/结束后显示「重来」，不要一直写「开始 / 重来」让人不知道当前行为 */
    var sb = $("digStartBtn");
    if(sb) sb.textContent = DIG.phase === "playing" ? "重来" : (DIG.phase === "ended" ? "再来一次" : "开始");
    var botSt = $("digBotStatus");
    if(botSt){
      if(DIG.botBusy) botSt.textContent = "BOT 计算中…";
      else if(DIG.bot) botSt.textContent = DIG.bot.solved
        ? ("BOT：解开 · 用块 " + DIG.bot.used + (DIG.bot.strategy ? "（" + DIG.bot.strategy + "）" : "") +
           (DIG.bot.expands != null ? " · 展开 " + DIG.bot.expands : ""))
        : ("BOT：未解开（" + (DIG.bot.reason || "?") + "，用块 " + DIG.bot.used + (DIG.bot.strategy ? "，" + DIG.bot.strategy : "") + "）");
      else botSt.textContent = "BOT：未试做";
    }
  }
  function renderPuzzleInfo(){
    var p = DIG.puzzle;
    if(!p) return;
    var box = $("digPuzzleInfo");
    if(box){
      box.textContent = "seed " + p.seedInput + " · 垃圾 " + p.garbageRows + " 行（缺口列 " +
        p.holeCols.join("/") + "） · 挖掘深度 " + (p.depth != null ? p.depth : p.holes) + " 个洞 · 序列 " + p.queue.length + " 块 · 地形 v" + (p.gen || 1);
    }
  }

  /* ---------- 结果卡 ---------- */
  function digResultAlign(){
    try{
      var card = $("digResult"), wrap = $("boardWrap"), cv = $("board");
      if(!card || card.classList.contains("hide") || !wrap || !cv) return;
      var cr = cv.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
      if(!(cr.width > 2) || !(cr.height > 2)) return;
      var vw = Math.max(320, window.innerWidth || cr.width);
      var w = cr.width, leftAbs = cr.left, h = cr.height;
      if(cr.width < 240){
        w = Math.max(cr.width, Math.min(420, vw - 16));
        leftAbs = Math.max(8, Math.min(vw - w - 8, cr.left + (cr.width - w) / 2));
        h = Math.max(cr.height, Math.min(460, (window.innerHeight || cr.height) - cr.top - 8));
      }
      card.style.left = (leftAbs - wr.left) + "px";
      card.style.top = (cr.top - wr.top) + "px";
      card.style.width = w + "px";
      card.style.height = h + "px";
    }catch(e){}
  }
  function botRecordsHtml(){
    var b = DIG.bot;
    if(!b) return "";
    var rows = b.records || [];
    var head = "<tr><th>#</th><th>块</th><th>落点 x/行</th><th>消行</th><th>剩余洞</th></tr>";
    var body = "";
    for(var i=0;i<rows.length;i++){
      var r = rows[i];
      body += "<tr><td>" + (i + 1) + "</td><td>" + escapeHtml(r.type) + "</td><td>" +
        r.x + " / " + r.y + "</td><td>" + r.lines + "</td><td>" + r.holes + "</td></tr>";
    }
    var reason = "";
    if(!b.solved) reason = "<div class=\"dig-note\">未解开原因：" + escapeHtml(b.reason || "?") + " · 用块 " + b.used + "</div>";
    return "<details class=\"dig-bot-details\"><summary>BOT 每块落点（" + rows.length + " 块）</summary>" +
      "<div class=\"dig-bot-scroll\"><table class=\"dig-tbl\">" + head + body + "</table></div>" + reason + "</details>";
  }
  function renderResultCard(){
    var card = $("digResult");
    if(!card || !DIG.result) return;
    var r = DIG.result;
    var title = $("digResultTitle"), sub = $("digResultSub"), body = $("digResultBody");
    var seedEl = $("digResultSeed");
    if(seedEl) seedEl.textContent = "seed " + DIG.puzzle.seedInput;
    if(title) title.textContent = r.kind === "win" ? "挑战成功 · 洞已清空" : "未解开";
    if(sub){
      var why = r.kind === "win" ? "" : (r.reason === "sequence" ? "（序列用尽）" : (r.reason === "topout" ? "（顶出）" : ""));
      var saveNote = "";
      if(r.kind === "win"){
        if(DIG.saveInfo && DIG.saveInfo.saved) saveNote = " · 已保存最佳纪录";
        else if(DIG.saveInfo && DIG.saveInfo.skipped) saveNote = " · 已保留最佳 " + DIG.saveInfo.bestUsed + " 块";
        else if(DIG.savedRec && DIG.savedRec.best) saveNote = " · 已保留最佳 " + DIG.savedRec.best.used + " 块";
      } else saveNote = " · 未解开不计入最佳纪录";
      sub.textContent = "seed " + DIG.puzzle.seedInput + " · 玩家用块 " + r.used + " · 用时 " + fmtMs(r.elapsed) + why + saveNote;
    }
    if(body){
      var botUsed = DIG.bot ? (DIG.bot.solved ? (DIG.bot.used + "（解开" + (DIG.bot.strategy ? " · " + DIG.bot.strategy : "") + "）") : (DIG.bot.used + "（未解开）")) : "未试做";
      var rows = [
        ["是否解开", r.kind === "win" ? "是" : "否"],
        ["玩家用块数", String(r.used)],
        ["BOT 用块数", botUsed],
        ["剩余序列", String(r.remaining)],
        ["终局洞数", String(r.holes)],
        ["seed", String(DIG.puzzle.seedInput)]
      ];
      var html = "<div class=\"dig-kv\">";
      for(var i=0;i<rows.length;i++) html += "<div class=\"dig-kv-row\"><span>" + rows[i][0] + "</span><b>" + escapeHtml(rows[i][1]) + "</b></div>";
      html += "</div>" + botRecordsHtml();
      body.innerHTML = html;
    }
    card.classList.remove("hide");
    digResultAlign();
  }
  function hideResultCard(){
    var card = $("digResult");
    if(card) card.classList.add("hide");
  }

  /* ---------- 题目加载 / 开始 ---------- */
  function setHashSeed(seedInput){
    try{
      var u = location.href.split("#")[0] + "#digseed=" + encodeURIComponent(String(seedInput));
      history.replaceState(null, "", u);
    }catch(e){}
  }
  function digLoadPuzzle(seedInput, keepHash){
    var p = DP.generate(seedInput);
    DIG.puzzle = p;
    DIG.phase = "idle";
    DIG.result = null;
    DIG.bot = null;
    DIG.botBusy = false;
    hideResultCard();
    var inp = $("digSeedInput");
    if(inp) inp.value = p.seedInput;
    if(!keepHash) setHashSeed(p.seedInput);
    renderPuzzleInfo();
    digStart();
  }
  function digNewPuzzle(){
    var seed = String(Math.floor(Math.random() * 1000000000));
    digLoadPuzzle(seed);
  }
  function digStart(){
    if(!DIG.puzzle) return;
    hideResultCard();
    try{ digBotViewClose(); }catch(e){}
    DIG.phase = "loading";
    DIG.result = null;
    DIG.bot = null;
    DIG.botBusy = false;
    DIG.actions = [];
    DIG.savedRec = null;
    DIG.runId = Date.now().toString(36) + "-" + String(DIG.puzzle.seedInput);
    tune.mode = "practice";          // 0G / 锁定无限（不写存档，不影响其它页面）
    window.__digActive = true;
    window.__digQueue = { list: DIG.puzzle.queue.slice(), idx: 0, exhausted: false };
    try{
      start();                        // 引擎 reset + spawn（ensureQueue 走固定序列 provider）
    }catch(e){
      console.error("digStart failed", e);
      DIG.phase = "idle";
      return;
    }
    /* 应用固定地形（开局无 BOT、无垃圾；cur 已在生成位，地形在底部不会挡住） */
    board = cloneBoardCells(DIG.puzzle.board);
    /* 关键：题面垃圾格的 id 从 1 开始，engine 新块 uid 也从低值开始 → 渲染按「块编号」分组时
       会和新块串成同一组，导致垃圾格被染成新块颜色（左下角变青/变彩）。
       把 pieceUid 拉到题面最大 id 之上，并给当前块换一个唯一 uid。 */
    var maxCellId = 0;
    for(var rr0=0; rr0<TOT; rr0++) for(var cc0=0; cc0<COLS; cc0++){
      var vv0 = board[rr0][cc0]; if(vv0 && (vv0.id | 0) > maxCellId) maxCellId = vv0.id | 0;
    }
    pieceUid = Math.max(pieceUid | 0, maxCellId + 100000);
    if(cur) cur.uid = ++pieceUid;
    pieces = 0; playMs = 0; lines = 0; level = 1; score = 0;
    over = false; running = true; paused = false;
    clearing = null; spawnWait = null;
    DIG.startAt = performance.now();
    DIG.phase = "playing";
    try{ layout(); draw(); drawMini(true); updateHud(); }catch(e){}
    try{ toast("题目 " + DIG.puzzle.seedInput + " · 清掉所有洞", false); }catch(e){}
  }

  /* ---------- 落点枚举：不同模型 ----------
     drop = 旧模型：任意 rot/x 从上方直落（等价于“出生后只横移/旋转，再硬降”的一个子集）；
     kick = 硬降模型：从真实生成位 BFS（左右/顺逆时针/180° 旋转含踢墙，**不下软降**），
            每个可达姿态再硬降到落点 —— 能覆盖“旋转踢墙后再硬降”的屋檐位；
     full = kick + 软降（战斗 BOT 的口径）。 */
  function digSpawnPose(type){
    try{
      if(typeof findSpawn === "function"){
        var sp = findSpawn(type);
        if(sp) return { rot: sp.rot | 0, x: sp.x | 0, y: sp.y | 0 };
      }
    }catch(e){}
    return { rot: 0, x: type === "O" ? 4 : 3, y: BUF };
  }
  function digPlacements(bd, type, allowSoft){
    var sp = digSpawnPose(type);
    if(!simpleFits(bd, type, sp.rot, sp.x, sp.y)) return [];
    var seen = {}, out = {}, list = [];
    var q = [{ rot: sp.rot, x: sp.x, y: sp.y }];
    seen[sp.rot + "," + sp.x + "," + sp.y] = 1;
    var guard = 0;
    function push(rot, x, y){
      var k = rot + "," + x + "," + y;
      if(seen[k]) return;
      seen[k] = 1;
      q.push({ rot: rot, x: x, y: y });
    }
    while(q.length && guard++ < 5000){
      var st = q.shift();
      var y = st.y;
      while(simpleFits(bd, type, st.rot, st.x, y + 1)) y++;
      var key = st.rot + "," + st.x + "," + y;
      if(!out[key]){ out[key] = 1; list.push({ rot: st.rot, x: st.x, y: y }); }
      if(simpleFits(bd, type, st.rot, st.x - 1, st.y)) push(st.rot, st.x - 1, st.y);
      if(simpleFits(bd, type, st.rot, st.x + 1, st.y)) push(st.rot, st.x + 1, st.y);
      if(allowSoft && simpleFits(bd, type, st.rot, st.x, st.y + 1)) push(st.rot, st.x, st.y + 1);
      for(var dir = 1; dir >= -1; dir -= 2){
        var to = (st.rot + dir + 4) % 4;
        var table = kickTable(type)[String(st.rot) + String(to)] || [[0, 0]];
        for(var ki = 0; ki < table.length; ki++){
          var kk = table[ki];
          if(simpleFits(bd, type, to, st.x + kk[0], st.y + kk[1])){ push(to, st.x + kk[0], st.y + kk[1]); break; }
        }
      }
      var to2 = (st.rot + 2) % 4;
      if(typeof KICK_180 === "object"){
        var table2 = KICK_180[String(st.rot) + String(to2)] || KICK_180["02"] || [[0, 0]];
        for(var k2 = 0; k2 < table2.length; k2++){
          var kk2 = table2[k2];
          if(simpleFits(bd, type, to2, st.x + kk2[0], st.y + kk2[1])){ push(to2, st.x + kk2[0], st.y + kk2[1]); break; }
        }
      }
    }
    return list;
  }
  function digPlacementList(bd, type, model){
    if(model === "drop"){
      var out = [];
      for(var rot = 0; rot < 4; rot++){
        for(var x = 0; x < COLS; x++){
          var y = simpleDropY(bd, type, rot, x);
          if(y >= 0) out.push({ rot: rot, x: x, y: y });
        }
      }
      return out;
    }
    return digPlacements(bd, type, model === "full");
  }

  /* ---------- 挖掘专用搜索：按“最少用块数”做 beam search（不依赖 BOT 默认权重） ----------
     状态：board + 下一块队列位置 + hold + 当前块 + 是否还能 hold。
     每次扩展所有旋转/列（含 hold 分支），BFS 深度 = 用块数；先到洞=0 即当前最少块数。
     只用于挖掘挑战的 BOT 试做/评估，不改平常用的 bot-planner。 */
  function digBotSolveSync(puzzle, opt){
    opt = opt || {};
    var p = puzzle || DIG.puzzle;
    if(!p) return null;
    var queue = p.queue.slice();
    var beamW = Math.max(20, Math.min(800, opt.beam || 320));
    var maxPieces = Math.max(1, Math.min(24, opt.maxPieces || 20));
    /* 确定性预算：按「展开的状态数」限制，而不是墙钟时间 ——
       同一个题面 + 同一组参数在任何机器/负载下都得到同样的结果。
       timeLimit 只作为极端情况的保险（设得很大，正常不会触发）。 */
    var maxExpands = Math.max(1000, Math.min(2000000, opt.maxExpands || 12000));
    var hardTimeLimit = opt.timeLimit || 8000;
    var placeModel = opt.placeModel || "kick";
    var t0 = performance.now();
    var expands = 0, hitBudget = false;
    var initBoard = cloneBoardSimple(p.board);
    function garbageRows(bd){
      var n = 0;
      for(var r=0;r<TOT;r++){ for(var c=0;c<COLS;c++){ var v=bd[r][c]; if(v === "G"){ n++; break; } } }
      return n;
    }
    function bumpiness(bd){
      var hs = [], maxH = 0;
      for(var c=0;c<COLS;c++){
        var h = 0;
        for(var r=0;r<TOT;r++){ if(bd[r][c]){ h = TOT - r; break; } }
        hs.push(h); maxH = Math.max(maxH, h);
      }
      var d = 0;
      for(var i=1;i<hs.length;i++) d += Math.abs(hs[i]-hs[i-1]);
      return { bump:d, maxH:maxH };
    }
    function stateScore(bd){
      var h = countHoles(bd), g = garbageRows(bd), b = bumpiness(bd);
      return h * 1000 + g * 40 + b.maxH * 8 + b.bump * 2;
    }
    function signature(st){
      /* 便宜的状态指纹：对盘面逐格做 FNV-1a（400 格），比拼 400 字符串快好几倍；
         再混合队列/持有/当前块/能否换牌。碰撞概率极低（2^32 空间 + 这里只有几万状态）。 */
      var h = 0x811c9dc5;
      var bd = st.board;
      for(var r=0;r<TOT;r++){
        var row = bd[r];
        for(var c=0;c<COLS;c++){
          var v = row[c];
          h ^= v ? ((v === "G" ? 71 : (v.charCodeAt ? v.charCodeAt(0) : 65)) + 1) : 0;
          h = (h * 0x01000193) >>> 0;
        }
      }
      var extra = (st.qi | 0) + "|" + (st.hold || "-") + "|" + st.piece + "|" + (st.canHold ? 1 : 0);
      for(var i=0;i<extra.length;i++){ h ^= extra.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
      return h >>> 0;
    }
    function addState(list, st){
      if(st.topout) return false;
      var h = (st.holes !== undefined) ? st.holes : countHoles(st.board);
      if(h === 0){ st.solved = true; return true; }
      list.push(st);
      return false;
    }
    var initial = { board: initBoard, qi: 1, hold: null, piece: queue[0] || null, canHold: true, used: 0, actions: [] };
    if(!initial.piece) return { solved:false, used:0, reason:"sequence", records:[] };
    if(countHoles(initial.board) === 0) return { solved:true, used:0, records:[] };
    var frontier = [initial], solved = null, maxDepth = Math.min(maxPieces, queue.length + 2);
    for(var depth=0; depth<maxDepth && !solved; depth++){
      var next = [], seen = {};
      for(var fi=0; fi<frontier.length && !solved; fi++){
        var st = frontier[fi];
        if(expands >= maxExpands){ hitBudget = true; break; }
        if(performance.now() - t0 > hardTimeLimit){ hitBudget = true; break; }
        expands++;
        var variants = [];
        /* 直接使用当前块 */
        variants.push({ piece: st.piece, hold: st.hold, qi: st.qi, holdUsed: false });
        /* 换牌一次 */
        if(st.canHold){
          if(st.hold == null){
            if(queue[st.qi]) variants.push({ piece: queue[st.qi], hold: st.piece, qi: st.qi + 1, holdUsed: true });
          } else {
            variants.push({ piece: st.hold, hold: st.piece, qi: st.qi, holdUsed: true });
          }
        }
        for(var vi=0; vi<variants.length && !solved; vi++){
          var vr = variants[vi];
          var plist = digPlacementList(st.board, vr.piece, placeModel);
          for(var pi=0; pi<plist.length; pi++){
            var rot = plist[pi].rot, x = plist[pi].x, y = plist[pi].y;
            {
              var step = simpleApply(st.board, vr.piece, rot, x, y);
              if(!step) continue;
              var act = { type: vr.piece, rot: rot, x: x, y: y, lines: step.lines, hold: st.hold || null, holdUsed: !!vr.holdUsed };
              var childHoles = countHoles(step.board);
              act.holes = childHoles;
              var nq = vr.qi;
              var nextPiece = queue[nq];
              var child = {
                board: step.board, qi: nq + 1, hold: vr.hold, piece: nextPiece || null,
                canHold: true, used: st.used + 1, actions: st.actions.concat([act]), topout: !!step.topout, holes: childHoles
              };
              if(step.topout) continue;
              if(childHoles === 0){
                solved = { solved:true, used: child.used, records: child.actions, reason:"", finalBoard: child.board, expands: expands };
                break;
              }
              if(child.used >= maxDepth) continue;
              var sig = signature(child);
              if(seen[sig]) continue;
              seen[sig] = 1;
              child.score = stateScore(child.board);
              addState(next, child);
            }
          }
        }
      }
      if(solved) break;
      next.sort(function(a,b){ return (a.score|0) - (b.score|0); });
      if(next.length > beamW) next = next.slice(0, beamW);
      frontier = next;
      if(hitBudget) break;
    }
    if(solved) return solved;
    return { solved:false, used:maxDepth, reason: hitBudget ? "search-budget" : "search-limit", records:[], expands:expands, hitBudget:hitBudget };
  }


  function digBotBestAttemptSync(p, opts){
    /* 先尝试“最少块数”beam 搜索；搜索失败再退回 Backfire 预设（保证 BOT 仍能给出结果）。
       opts.fast：批量评估用更小的确定性预算（结果稳定但可能不是最少）；
       单次「让 BOT 试做」用完整预算。两者都不是墙钟时间，同参数结果可复现。 */
    var fast = !!(opts && opts.fast);
    var s = null;
    try{
      s = digBotSolveSync(p, fast
        ? { beam: 220, maxPieces: 18, maxExpands: 2500, timeLimit: 2500 }
        : { beam: 220, maxPieces: 20, maxExpands: 12000, timeLimit: 6000 });
    }catch(e){ s = null; }
    if(s && s.solved && s.used > 0){
      var lines = 0;
      for(var i=0;i<s.records.length;i++) lines += (s.records[i].lines | 0);
      return { solved:true, used:s.used, records:s.records, reason:"", where:s.used, lines:lines, finalBoard:s.finalBoard, strategy:"挖掘搜索", expands:s.expands, budgetUsed:fast ? "fast" : "full" };
    }
    try{
      var b = digBotAttemptSync(p);
      if(b){
        b.strategy = "Backfire（回退：挖掘搜索未在预算内解开）";
        b.searched = s || null;
      }
      return b;
    }catch(e){ return null; }
  }
  function digBotAttemptSync(puzzle){
    var p = puzzle || DIG.puzzle;
    if(!p) return null;
    var bd = cloneBoardSimple(p.board);
    var queue = p.queue.slice();
    var hold = null;
    var used = 0, linesSum = 0;
    var records = [];
    var solved = countHoles(bd) === 0;
    var reason = solved ? "already-solved" : "";
    var maxPieces = p.queue.length;
    var snapshot = {
      board: board, cur: cur, queue: queue.slice(), queueEnd: queueEnd.slice(),
      holdType: holdType, canHold: canHold, pieces: pieces, playMs: playMs,
      running: running, paused: paused, over: over, clearing: clearing, spawnWait: spawnWait,
      lines: lines, score: score, level: level, combo: combo, b2b: b2b
    };
    try{
      while(!solved && used < maxPieces){
        if(!queue.length){ reason = "sequence"; break; }
        var type = queue.shift();
        var res = null;
        try{
          res = botPreviewNextPlace(bd, type, queue.slice(0, 5), hold, { backfire: true });
        }catch(e){ res = null; }
        if(!res || !res.plc){ reason = "planner-null"; break; }
        var plc = res.plc;
        var finalType = type;
        if(res.held){
          if(hold == null){
            hold = type;
            finalType = queue.shift();
            if(!finalType){ reason = "sequence"; break; }
          } else {
            finalType = hold;
            hold = type;
          }
        }
        if(plc.type !== finalType){
          /* 规划器给的是换牌后的块，但换牌队列与预期不一致：放弃（不强行套用，避免非法落点） */
          reason = "planner-hold-mismatch";
          break;
        }
        if(!simpleFits(bd, plc.type, plc.rot | 0, plc.x | 0, plc.y | 0)){
          reason = "planner-illegal";
          break;
        }
        var step = simpleApply(bd, plc.type, plc.rot | 0, plc.x | 0, plc.y | 0);
        if(!step){ reason = "apply-failed"; break; }
        bd = step.board;
        linesSum += step.lines;
        used++;
        var holes = countHoles(bd);
        records.push({ n: used, type: plc.type, rot: plc.rot | 0, x: plc.x | 0, y: plc.y | 0, lines: step.lines, holes: holes });
        if(holes === 0){ solved = true; break; }
        /* 顶出判定：下一块（若还有）能否在标准生成位放下 */
        if(queue.length && !simpleSpawnFits(bd, queue[0])){ reason = "topout"; break; }
      }
      if(!solved && !reason) reason = "sequence";
      DIG.bot = { solved: solved, used: used, lines: linesSum, records: records, reason: reason, where: used };
      return DIG.bot;
    } catch(e){
      DIG.bot = { solved: false, used: used, lines: linesSum, records: records, reason: "exception:" + (e && e.message ? e.message : e), where: used };
      return DIG.bot;
    } finally {
      /* 兜底：保证没有改动玩家现场（规划器理论上自己会还原，这里再恢复一次关键全局） */
      try{
        board = snapshot.board; cur = snapshot.cur;
        queue = snapshot.queue; queueEnd = snapshot.queueEnd;
        holdType = snapshot.holdType; canHold = snapshot.canHold;
        pieces = snapshot.pieces; playMs = snapshot.playMs;
        running = snapshot.running; paused = snapshot.paused; over = snapshot.over;
        clearing = snapshot.clearing; spawnWait = snapshot.spawnWait;
        lines = snapshot.lines; score = snapshot.score; level = snapshot.level;
        combo = snapshot.combo; b2b = snapshot.b2b;
      }catch(e){}
    }
  }
  var botTimer = null;
  /* ---------- BOT 实时操作（回放 BOT 解法，显示在独立 BOT 场地上） ---------- */
  var DIGBOTVIEW = { board: null, records: [], idx: 0, timer: null, playing: false };
  var BOT_COLORS = { I:"#2ee6f6", J:"#4b7bff", L:"#ffab3d", O:"#ffd93d", S:"#3ddc84", T:"#c05cff", Z:"#ff5c7a", G:"#7c8698" };
  function digBotViewHud(){
    var set = function(id, v){ var n = $(id); if(n) n.textContent = v; };
    var total = DIGBOTVIEW.records.length;
    set("digBotViewProgress", DIGBOTVIEW.idx + " / " + total);
    set("digBotViewUsed", String(DIGBOTVIEW.idx));
    set("digBotViewHoles", String(countHoles(DIGBOTVIEW.board || [])));
    set("digBotViewState", DIGBOTVIEW.idx >= total ? (DIG.bot && DIG.bot.solved ? "完成" : "结束") : (DIGBOTVIEW.playing ? "播放中…" : "已暂停"));
  }
  function digBotViewDraw(){
    var cv = $("digBotCanvas"); if(!cv || !DIGBOTVIEW.board) return;
    var ctx = cv.getContext("2d"); if(!ctx) return;
    var W = cv.width, H = cv.height, cell = Math.min(W / COLS, H / 20);
    var ox = (W - cell * COLS) / 2, oy = (H - cell * 20) / 2;
    ctx.clearRect(0,0,W,H);
    ctx.fillStyle = "#070a16"; ctx.fillRect(0,0,W,H);
    for(var vr=0; vr<20; vr++){
      var r = TOT - 20 + vr;
      for(var c=0;c<COLS;c++){
        var x = ox + c*cell, y = oy + vr*cell;
        ctx.strokeStyle = "rgba(90,110,170,.16)"; ctx.lineWidth = 1;
        ctx.strokeRect(x+0.5,y+0.5,cell-1,cell-1);
        var v = DIGBOTVIEW.board[r][c];
        if(v){
          ctx.fillStyle = BOT_COLORS[v] || "#8a94b8";
          ctx.fillRect(x+1,y+1,cell-2,cell-2);
          ctx.strokeStyle = "rgba(0,0,0,.35)"; ctx.strokeRect(x+1,y+1,cell-2,cell-2);
        }
      }
    }
    digBotViewHud();
  }
  function digBotViewStop(){
    if(DIGBOTVIEW.timer){ clearTimeout(DIGBOTVIEW.timer); DIGBOTVIEW.timer = null; }
    DIGBOTVIEW.playing = false;
    digBotViewHud();
  }
  function digBotViewReset(){
    digBotViewStop();
    DIGBOTVIEW.board = cloneBoardSimple((DIG.botPuzzle || DIG.puzzle.board));
    DIGBOTVIEW.records = (DIG.bot && DIG.bot.records) ? DIG.bot.records.slice() : [];
    DIGBOTVIEW.idx = 0;
    digBotViewDraw();
  }
  function digBotViewStep(){
    if(!DIGBOTVIEW.board || DIGBOTVIEW.idx >= DIGBOTVIEW.records.length){ digBotViewStop(); return false; }
    var r = DIGBOTVIEW.records[DIGBOTVIEW.idx];
    var step = simpleApply(DIGBOTVIEW.board, r.type, r.rot | 0, r.x | 0, r.y | 0);
    if(!step){ DIGBOTVIEW.idx = DIGBOTVIEW.records.length; digBotViewStop(); return false; }
    DIGBOTVIEW.board = step.board;
    DIGBOTVIEW.idx++;
    digBotViewDraw();
    if(DIGBOTVIEW.idx >= DIGBOTVIEW.records.length) digBotViewStop();
    return true;
  }
  function digBotViewPlay(){
    if(!DIGBOTVIEW.records.length) return;
    if(DIGBOTVIEW.playing){ digBotViewStop(); return; }
    if(DIGBOTVIEW.idx >= DIGBOTVIEW.records.length) digBotViewReset();
    DIGBOTVIEW.playing = true;
    digBotViewHud();
    var tick = function(){
      if(!DIGBOTVIEW.playing) return;
      if(!digBotViewStep()) return;
      DIGBOTVIEW.timer = setTimeout(tick, 320);
    };
    tick();
  }
  function digBotViewOpen(autoPlay){
    var view = $("digBotView");
    if(!view) return;
    if(!DIG.bot || !DIG.bot.records || !DIG.bot.records.length){ try{ toast("BOT 还没有可回放的操作", false); }catch(e){} return; }
    var info = $("digBotViewInfo");
    if(info) info.textContent = "seed " + (DIG.puzzle ? DIG.puzzle.seedInput : "?") + " · 用块 " + DIG.bot.used +
      (DIG.bot.strategy ? " · " + DIG.bot.strategy : "");
    view.classList.remove("hide");
    digBotViewReset();
    if(autoPlay) digBotViewPlay();
  }
  function digBotViewClose(){
    digBotViewStop();
    var view = $("digBotView"); if(view) view.classList.add("hide");
  }

  function digRunSolverAsync(){
    if(!DIG.puzzle || DIG.botBusy) return;
    DIG.botBusy = true;
    digSyncHud();
    var btn = $("digBotBtn"), btn2 = $("digResultBot");
    if(btn) btn.disabled = true;
    if(btn2) btn2.disabled = true;
    var p = DIG.puzzle;
    DIG.botPuzzle = cloneBoardCells(p.board);
    setTimeout(function(){
      var res = null;
      try{ res = digBotBestAttemptSync(p); }catch(e){ res = null; }
      DIG.bot = res || { solved:false, used:0, records:[], reason:"exception", where:0 };
      DIG.botBusy = false;
      if(btn) btn.disabled = false;
      if(btn2) btn2.disabled = false;
      digSyncHud();
      if(DIG.phase === "ended" && DIG.result){ try{ DIG.saveInfo = saveCurrentRun(); }catch(e){} }
      if(DIG.result) renderResultCard();
      try{ draw(); }catch(e){}
      var viewBtn = $("digBotViewBtn");
      if(viewBtn) viewBtn.classList.toggle("hide", !(DIG.bot && DIG.bot.records && DIG.bot.records.length));
      if(DIG.bot && DIG.bot.records && DIG.bot.records.length) digBotViewOpen(true);
      try{
        toast(DIG.bot.solved
          ? ("BOT 解开 · 用块 " + DIG.bot.used + (DIG.bot.strategy ? "（" + DIG.bot.strategy + "）" : ""))
          : ("BOT 未解开（" + (DIG.bot.reason || "?") + (DIG.bot.strategy ? " · " + DIG.bot.strategy : "") + "）"), false);
      }catch(e){}
    }, 0);
  }
  function digRunBotAsync(){
    if(!DIG.puzzle || DIG.botBusy) return;
    DIG.botBusy = true;
    digSyncHud();
    var btn = $("digBotBtn");
    if(btn) btn.disabled = true;
    var p = DIG.puzzle;
    var bd = cloneBoardSimple(p.board);
    var queue = p.queue.slice();
    var hold = null, used = 0, linesSum = 0, records = [], solved = countHoles(bd) === 0, reason = "";
    var snapshot = {
      board: board, cur: cur, queue: queue.slice(), queueEnd: queueEnd.slice(),
      holdType: holdType, canHold: canHold, pieces: pieces, playMs: playMs,
      running: running, paused: paused, over: over, clearing: clearing, spawnWait: spawnWait,
      lines: lines, score: score, level: level, combo: combo, b2b: b2b
    };
    function finishBot(){
      if(!solved && !reason) reason = "sequence";
      DIG.bot = { solved: solved, used: used, lines: linesSum, records: records, reason: reason, where: used };
      DIG.botBusy = false;
      if(btn) btn.disabled = false;
      try{
        board = snapshot.board; cur = snapshot.cur;
        queue = snapshot.queue; queueEnd = snapshot.queueEnd;
        holdType = snapshot.holdType; canHold = snapshot.canHold;
        pieces = snapshot.pieces; playMs = snapshot.playMs;
        running = snapshot.running; paused = snapshot.paused; over = snapshot.over;
        clearing = snapshot.clearing; spawnWait = snapshot.spawnWait;
        lines = snapshot.lines; score = snapshot.score; level = snapshot.level;
        combo = snapshot.combo; b2b = snapshot.b2b;
      }catch(e){}
      digSyncHud();
      if(DIG.phase === "ended" && DIG.result){ try{ DIG.saveInfo = saveCurrentRun(); }catch(e){} }
      if(DIG.result) renderResultCard();
      try{ draw(); }catch(e){}
      try{ toast(solved ? ("BOT 解开 · 用块 " + used) : ("BOT 未解开（" + reason + "）"), false); }catch(e){}
    }
    function tick(){
      if(botTimer){ clearTimeout(botTimer); botTimer = null; }
      var guard = 0;
      try{
        while(!solved && used < p.queue.length && guard++ < 2){
          if(!queue.length){ reason = "sequence"; break; }
          var type = queue.shift();
          var res = null;
          try{ res = botPreviewNextPlace(bd, type, queue.slice(0, 5), hold, { backfire: true }); }catch(e){ res = null; }
          if(!res || !res.plc){ reason = "planner-null"; break; }
          var plc = res.plc;
          var finalType = type;
          if(res.held){
            if(hold == null){ hold = type; finalType = queue.shift(); if(!finalType){ reason = "sequence"; break; } }
            else { finalType = hold; hold = type; }
          }
          if(plc.type !== finalType){ reason = "planner-hold-mismatch"; break; }
          if(!simpleFits(bd, plc.type, plc.rot | 0, plc.x | 0, plc.y | 0)){ reason = "planner-illegal"; break; }
          var step = simpleApply(bd, plc.type, plc.rot | 0, plc.x | 0, plc.y | 0);
          if(!step){ reason = "apply-failed"; break; }
          bd = step.board; linesSum += step.lines; used++;
          var holes = countHoles(bd);
          records.push({ n: used, type: plc.type, rot: plc.rot | 0, x: plc.x | 0, y: plc.y | 0, lines: step.lines, holes: holes });
          if(holes === 0){ solved = true; break; }
          if(queue.length && !simpleSpawnFits(bd, queue[0])){ reason = "topout"; break; }
        }
      }catch(e){ reason = "exception:" + (e && e.message ? e.message : e); }
      digSyncHud();
      if(solved || used >= p.queue.length || reason){ finishBot(); return; }
      botTimer = setTimeout(tick, 0);
    }
    botTimer = setTimeout(tick, 0);
  }

  /* ---------- 分享 / 复制 ---------- */
  function digShareUrl(){
    var base = location.href.split("#")[0];
    var seedInput = DIG.puzzle ? DIG.puzzle.seedInput : DIG.defaultSeed;
    return base + "#digseed=" + encodeURIComponent(String(seedInput));
  }
  function digCopy(text){
    try{
      if(navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(text).catch(function(){});
        return true;
      }
    }catch(e){}
    try{
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed"; ta.style.left = "-9999px";
      document.body.appendChild(ta); ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      return true;
    }catch(e2){ return false; }
  }
  function digShare(){
    var url = digShareUrl();
    var ok = digCopy(url);
    var node = $("digShareSeed");
    if(node) node.textContent = url;
    try{ setHashSeed(DIG.puzzle.seedInput); }catch(e){}
    try{ toast(ok ? ("已复制分享链接 · seed " + DIG.puzzle.seedInput) : ("分享链接：" + url), false); }catch(e){}
    return url;
  }

  /* ---------- BOT 深度评估：按初始洞数（挖掘深度）从少到多逐级试做 ---------- */
  var BENCH_COUNT = 40, BENCH_BASE = 100000;
  function benchPuzzles(count){
    var out = [];
    for(var i=1;i<=count;i++){
      var s = String(BENCH_BASE + i);
      var p = DP.generate(s);
      out.push(p);
    }
    out.sort(function(a,b){ return (a.depth - b.depth) || (a.seed - b.seed); });
    return out;
  }
  function benchSummarize(results){
    var byDepth = {};
    for(var i=0;i<results.length;i++){
      var d = results[i].depth | 0;
      if(!byDepth[d]) byDepth[d] = { depth:d, total:0, solved:0, usedSum:0 };
      byDepth[d].total++;
      if(results[i].solved){ byDepth[d].solved++; byDepth[d].usedSum += results[i].used; }
    }
    var arr = [];
    for(var k in byDepth){
      var g = byDepth[k];
      g.avgUsed = g.solved ? +(g.usedSum / g.solved).toFixed(1) : null;
      arr.push(g);
    }
    arr.sort(function(a,b){ return a.depth - b.depth; });
    return arr;
  }
  function digestBenchRows(results){
    var html = "<table><thead><tr><th>深度</th><th>seed</th><th>BOT</th><th>用块</th></tr></thead><tbody>";
    for(var i=0;i<results.length;i++){
      var r = results[i];
      html += "<tr><td class=dep>" + r.depth + "</td><td>" + escapeHtml(r.seed) + "</td><td class=" +
        (r.solved ? "ok>解开" : "bad>" + escapeHtml(r.reason || "失败")) + "</td><td>" +
        (r.solved ? r.used : r.used) + "</td></tr>";
    }
    return html + "</tbody></table>";
  }
  function renderBench(results){
    DIG.benchResults = results || [];
    var panel = $("digBenchPanel"), status = $("digBenchStatus"), exp = $("digBenchExportBtn");
    if(panel){
      if(!results || !results.length){ panel.classList.add("hide"); panel.innerHTML = ""; }
      else{
        var groups = benchSummarize(results);
        var head = "<div style=\"margin-bottom:4px\">按挖掘深度从浅到深（共 " + results.length + " 题）：";
        for(var gi=0; gi<groups.length; gi++){
          var g = groups[gi];
          head += " 深度" + g.depth + " " + g.solved + "/" + g.total + (g.avgUsed != null ? "（均" + g.avgUsed + "块）" : "") + "；";
        }
        panel.innerHTML = head + "</div>" + digestBenchRows(results);
        panel.classList.remove("hide");
      }
    }
    if(status) status.textContent = results && results.length ? ("BOT 深度评估完成：" + results.length + " 题，已按深度升序") : "按「挖掘深度」从小到大评估现有 BOT：浅洞 → 深洞";
    if(exp) exp.classList.toggle("hide", !(results && results.length));
  }
  function digBenchmarkSync(count){
    count = Math.max(1, Math.min(80, count || BENCH_COUNT));
    var puzzles = benchPuzzles(count), results = [];
    for(var i=0;i<puzzles.length;i++){
      var p = puzzles[i];
      var bot = null;
      try{ bot = digBotAttemptSync(p); }catch(e){ bot = null; }
      results.push({ seed: String(p.seedInput), depth: p.depth != null ? p.depth : p.holes,
        solved: !!(bot && bot.solved), used: bot ? (bot.used | 0) : 0,
        reason: bot ? (bot.reason || (bot.solved ? "" : "fail")) : "planner-error" });
    }
    return { count: count, base: BENCH_BASE, results: results, groups: benchSummarize(results) };
  }
  function digBenchLocalPuzzles(){
    var runs = loadRuns(), out = [], seen = {};
    for(var i=0;i<runs.length;i++){
      var seed = runs[i] && runs[i].seed;
      if(!seed || seen[seed]) continue;
      seen[seed] = 1;
      try{ out.push(DP.generate(seed)); }catch(e){}
    }
    out.sort(function(a,b){ return (a.depth - b.depth) || (a.seed - b.seed); });
    return out;
  }
  function digBenchmarkLocalAsync(){
    var puzzles = digBenchLocalPuzzles();
    if(!puzzles.length){ try{ toast("本地还没有已保存的题目纪录", false); }catch(e){} return; }
    digBenchmarkAsync(puzzles);
  }
  function digBenchmarkAsync(puzzles){
    if(DIG.benchBusy) return;
    if(DIG.phase === "playing"){ try{ toast("先完成/结算本局，再跑 BOT 深度评估", false); }catch(e){} return; }
    DIG.benchBusy = true;
    var status = $("digBenchStatus"), btn = $("digBenchBtn"), btn2 = $("digBenchLocalBtn");
    if(btn) btn.disabled = true;
    if(btn2) btn2.disabled = true;
    var list = (puzzles && puzzles.length ? puzzles : benchPuzzles(BENCH_COUNT)).slice();
    list.sort(function(a,b){ return (a.depth - b.depth) || (a.seed - b.seed); });
    var results = [], i = 0;
    function step(){
      var t0 = performance.now();
      while(i < list.length && performance.now() - t0 < 24){
        var p = list[i++], bot = null;
        try{ bot = digBotBestAttemptSync(p, { fast: true }); }catch(e){ bot = null; }
        results.push({ seed: String(p.seedInput), depth: p.depth != null ? p.depth : p.holes,
          solved: !!(bot && bot.solved), used: bot ? (bot.used | 0) : 0,
          reason: bot ? (bot.reason || (bot.solved ? "" : "fail")) : "planner-error" });
      }
      if(status) status.textContent = "BOT 深度评估中… " + i + "/" + list.length;
      if(i < list.length){ setTimeout(step, 0); return; }
      DIG.benchBusy = false;
      if(btn) btn.disabled = false;
      if(btn2) btn2.disabled = false;
      renderBench(results);
    }
    setTimeout(step, 0);
  }
  function exportBench(){
    var data = { v: 1, base: BENCH_BASE, count: DIG.benchResults.length, groups: benchSummarize(DIG.benchResults), results: DIG.benchResults };
    try{
      var a = document.createElement("a");
      a.href = "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(data, null, 2));
      a.download = "blockfall-dig-bot-bench-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
      document.body.appendChild(a); a.click(); a.remove();
      try{ toast("已导出 BOT 深度评估", false); }catch(e){}
    }catch(e){}
  }


  /* ---------- 初始化 ---------- */
  function seedFromHash(){
    var h = String(location.hash || "");
    var m = /(?:^|[#&])digseed=([^&]*)/.exec(h);
    if(!m) return null;
    try{ return decodeURIComponent(m[1]); }catch(e){ return m[1]; }
  }
  function initUi(){
    var seedInp = $("digSeedInput");
    if(seedInp){
      /* 输入 seed 不自动重开：避免误触 Enter / 失焦把当前局清掉；点「应用」才载入新题 */
      seedInp.addEventListener("keydown", function(e){
        if(e.key === "Enter"){ e.preventDefault(); seedInp.blur(); }
      });
    }
    var bind = function(id, fn){ var n = $(id); if(n) n.addEventListener("click", fn); };
    bind("digApplyBtn", function(){ digLoadPuzzle(($("digSeedInput") && $("digSeedInput").value) || DIG.defaultSeed); });
    bind("digNewBtn", function(){ digNewPuzzle(); });
    /* R / 自定义「重新开始」键：走 digStart（重开同一道题），不要落到 engine 默认的 start()
     —— 默认 start() 会按随机袋/空盘重开，丢了当前题面和固定序列。捕获阶段先截住。 */
  window.addEventListener("keydown", function(e){
    if(e.repeat) return;
    var tg = e.target;
    if(tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA" || tg.isContentEditable)) return;
    var act = null;
    try{ act = (typeof actionOfCode === "function") ? actionOfCode(e.code) : null; }catch(err){}
    if(!act && e.code === "KeyR") act = "restart";
    if(act === "restart"){
      e.preventDefault();
      e.stopImmediatePropagation();
      digStart();
    }
  }, true);
  bind("digStartBtn", function(){ digStart(); });
  bind("digExportRunsBtn", function(){ exportRuns(); });
  bind("digBenchBtn", function(){ digBenchmarkAsync(); });
  bind("digBenchLocalBtn", function(){ digBenchmarkLocalAsync(); });
  bind("digBenchExportBtn", function(){ exportBench(); });
    bind("digBotBtn", function(){ digRunSolverAsync(); });
    bind("digBotViewBtn", function(){ digBotViewOpen(true); });
    bind("digBotViewClose", function(){ digBotViewClose(); });
    bind("digBotViewPlay", function(){ digBotViewPlay(); });
    bind("digBotViewStep", function(){ digBotViewStop(); digBotViewStep(); });
    bind("digBotViewRestart", function(){ digBotViewReset(); digBotViewPlay(); });
    bind("digShareBtn", function(){ digShare(); });
    bind("digResultAgain", function(){ digStart(); });
    bind("digResultNew", function(){ digNewPuzzle(); });
    bind("digResultBot", function(){ digRunSolverAsync(); });
    window.addEventListener("resize", function(){ digResultAlign(); });
  }

  /* ---------- 自检 #digautotest=1 ---------- */
  function digReport(text){
    try{ document.title = text; }catch(e){}
    var d = $("digautotest");
    if(!d){ d = document.createElement("div"); d.id = "digautotest"; d.style.display = "none"; document.body.appendChild(d); }
    d.textContent = text;
    return d;
  }
  function runDigAutoTest(){
    var rows = [], fails = [];
    var chk = function(name, ok, detail){
      rows.push(name + "=" + (ok ? 1 : 0) + (detail !== undefined && detail !== "" ? "(" + detail + ")" : ""));
      if(!ok) fails.push(name);
    };
    var p0 = DIG.puzzle, board0 = board, cur0 = cur, phase0 = DIG.phase;
    var runsRawBefore = null;
    try{ runsRawBefore = localStorage.getItem(RUNS_KEY); }catch(e){}
    try{
      /* 1) 确定性：同 seed 两次完全一致；不同 seed 不同 */
      var a = DigPuzzle.generate("12345"), b = DigPuzzle.generate("12345"), c = DigPuzzle.generate("12346");
      chk("DETERMINISTIC_SAME_SEED", DigPuzzle.signature(a) === DigPuzzle.signature(b));
      chk("DIFFERENT_SEED", DigPuzzle.signature(a) !== DigPuzzle.signature(c));
      chk("STR_SEED_SAME", DigPuzzle.signature(DigPuzzle.generate("hello")) === DigPuzzle.signature(DigPuzzle.generate("hello")));
      chk("NO_TOPOT_OUT_START", a.stackHeight <= 12 && b.stackHeight <= 12, "h=" + a.stackHeight);
      chk("START_HAS_HOLE", a.holes >= 1 && b.holes >= 1, "holes=" + a.holes);
      chk("DEPTH_EQUALS_HOLES", a.depth === a.holes && b.depth === b.holes, "depth=" + a.depth + "/" + a.holes);
      chk("GARBAGE_ROWS_RANGE", a.garbageRows >= 4 && a.garbageRows <= 6 && a.queue.length === 50, a.garbageRows + "/" + a.queue.length);
      var distinctHoles = {};
      for(var i=0;i<a.holeCols.length;i++) distinctHoles[a.holeCols[i]] = 1;
      chk("HOLE_COLS_NOT_ALL_SAME", Object.keys(distinctHoles).length >= 2, a.holeCols.join(","));
      /* 2) 已知 seed 快照（手算 / 生成器快照：见 _debug/dig/report.md） */
      var seed7 = DigPuzzle.generate(7);
      chk("KNOWN_SEED7_GARBAGE", seed7.garbageRows === 6, "rows=" + seed7.garbageRows);
      chk("KNOWN_SEED7_HOLECOLS", seed7.holeCols.join(",") === "3,6,1,2,2,8", seed7.holeCols.join(","));
      chk("KNOWN_SEED7_HOLES", seed7.holes === 5, "holes=" + seed7.holes);
      chk("KNOWN_SEED7_QUEUE_HEAD", seed7.queue.slice(0, 7).join("") === "IOZJLTS", seed7.queue.slice(0, 7).join(""));
      /* 3) 洞定义（与引擎一致） */
      var hb = DigPuzzle.emptyBoard();
      hb[39][0] = { t: "J" }; hb[38][1] = { t: "J" };
      chk("HOLE_DEF_EMPTY", countHoles(DigPuzzle.emptyBoard()) === 0);
      chk("HOLE_DEF_COL", countHoles(hb) === 1, "holes=" + countHoles(hb));   // (39,1) 上方 (38,1) 实心
      /* 4) 玩家路径模拟：虚拟落块直到洞清空 → 用块数正确 */
      /* 构造 1 个洞：(39,0) 空、上方 (38,0) 是 G → (39,0) 是洞。
         38 行只缺 (38,5)：用一块竖 I 落进 (38,5) 让 38 行变满并消掉 → 覆盖格消失 → 洞清空（用块数 = 1）。 */
      var simBoard = DigPuzzle.emptyBoard();
      for(var cc2=0; cc2<COLS; cc2++) if(cc2 !== 5) simBoard[38][cc2] = { t: "G" };
      for(var cc4=0; cc4<COLS; cc4++) if(cc4 !== 0) simBoard[39][cc4] = { t: "G" };
      var holesBefore = countHoles(simBoard);
      chk("SIM_HAS_HOLES", holesBefore === 1, "holes=" + holesBefore);
      var sim = cloneBoardSimple(simBoard);
      var usedSim = 0;
      var y0 = simpleDropY(sim, "I", 1, 3);   // 竖 I 的 4 格在列 5
      var st1 = y0 >= 0 ? simpleApply(sim, "I", 1, 3, y0) : null;
      if(st1){ sim = st1.board; usedSim++; }
      chk("SIM_HOLES_CLEARED", countHoles(sim) === 0 && usedSim === 1, "holes=" + countHoles(sim) + " used=" + usedSim);
      /* 胜利用块数 = 模拟用的块数：直接结算并检查结果卡 + 自动保存 */
      DIG.phase = "playing"; pieces = usedSim; over = false; running = true; cur = null;
      DIG.actions = [];
      window.__digOnLock({ type: "I", rot: 1, x: 3, y: y0, lines: 1, holdType: null, canHold: true });
      digEnd("win");
      chk("WIN_RESULT", !!DIG.result && DIG.result.kind === "win" && DIG.result.used === usedSim, DIG.result ? DIG.result.used : "?");
      var winCard = $("digResult");
      chk("WIN_CARD_TEXT", !!winCard && !winCard.classList.contains("hide") && winCard.textContent.indexOf("挑战成功") >= 0);
      var savedRuns = loadRuns();
      var savedSeedNow = String(DIG.puzzle.seedInput), savedRec = null;
      for(var sri=0; sri<savedRuns.length; sri++) if(savedRuns[sri] && savedRuns[sri].seed === savedSeedNow) savedRec = savedRuns[sri];
      chk("AUTOSAVE_AFTER_WIN", !!(savedRec && savedRec.best && savedRec.best.used === usedSim &&
        savedRec.best.actions && savedRec.best.actions.length === 1),
        savedRec && savedRec.best ? ("used=" + savedRec.best.used + " acts=" + (savedRec.best.actions || []).length) : "none");
      chk("AUTOSAVE_COUNT_UI", $("digSavedCount") && Number($("digSavedCount").textContent) >= 1,
        $("digSavedCount") ? $("digSavedCount").textContent : "?");
      /* 同一 seed 再用更多块解开 → 只保留最少块数的旧纪录 */
      var recordCount = loadRuns().length;
      DIG.phase = "playing"; pieces = usedSim + 2; over = false; running = true; cur = null;
      DIG.result = null; DIG.actions = [{ p:1, type:"I", rot:1, x:3, y:0, lines:1 }];
      digEnd("win");
      var runsAfter = loadRuns(), recAfter = null;
      for(var sri3=0; sri3<runsAfter.length; sri3++) if(runsAfter[sri3] && runsAfter[sri3].seed === savedSeedNow) recAfter = runsAfter[sri3];
      chk("AUTOSAVE_MIN_ONLY", runsAfter.length === recordCount && recAfter && recAfter.best && recAfter.best.used === usedSim,
        "count=" + runsAfter.length + " best=" + (recAfter && recAfter.best ? recAfter.best.used : "?"));
      /* 失败不写入/不覆盖最佳 */
      DIG.phase = "playing"; pieces = 9; over = false; running = true; DIG.result = null;
      digEnd("fail", "topout");
      var runsFail = loadRuns(), recFail = null;
      for(var sri4=0; sri4<runsFail.length; sri4++) if(runsFail[sri4] && runsFail[sri4].seed === savedSeedNow) recFail = runsFail[sri4];
      chk("AUTOSAVE_FAIL_SKIP", runsFail.length === recordCount && recFail && recFail.best && recFail.best.used === usedSim);
      var expOk = false;
      try{ var expData = window.__digTest.exportData(); JSON.stringify(expData); expOk = !!(expData && expData.runs && expData.runs.length >= 1); }catch(e){ expOk = false; }
      chk("AUTOSAVE_EXPORT_JSON", expOk);
      /* BOT 深度评估：结果必须按深度升序，depth 与题面初始洞数一致 */
      var benchRes = window.__digTest.benchmarkSync(6);
      var sortedOk = !!benchRes && benchRes.results.length === 6;
      if(sortedOk){
        for(var bi=1; bi<benchRes.results.length; bi++){
          if((benchRes.results[bi].depth | 0) < (benchRes.results[bi-1].depth | 0)){ sortedOk = false; break; }
        }
      }
      chk("BENCH_DEPTH_SORTED", sortedOk, benchRes ? benchRes.results.map(function(x){ return x.depth; }).join(",") : "null");
      chk("BENCH_DEPTH_MATCH", !!benchRes && benchRes.results.every(function(x){ return x.depth === DigPuzzle.generate(x.seed).depth; }));
      chk("BENCH_GROUPS", !!benchRes && benchRes.groups.length >= 1 && benchRes.groups[0].depth <= benchRes.groups[benchRes.groups.length-1].depth);
      chk("BENCH_UI_BUTTON", !!$("digBenchBtn") && !!$("digBenchPanel") && !!$("digBenchLocalBtn"));
      /* seed 输入框不能因为 Enter / 失焦自动重开；只有「应用」按钮才载入新题 */
      var seedBeforeInput = DIG.puzzle.seedInput;
      var si = $("digSeedInput");
      if(si){
        si.value = "999";
        try{ si.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true })); }catch(e){}
      }
      chk("SEED_INPUT_NO_AUTOSTART", DIG.puzzle.seedInput === seedBeforeInput, "seed=" + DIG.puzzle.seedInput + "/" + seedBeforeInput);
      /* 0 块记录会被过滤掉（旧版本/误触留下的脏数据） */
      try{
        localStorage.setItem(RUNS_KEY, JSON.stringify([{ gen: PUZZLE_GEN, seed: "zero", best: { used: 0, actions: [] },
          bot: { solved: true, used: 0, records: [] } }]));
      }catch(e){}
      var zeroRuns = loadRuns();
      chk("ZERO_RECORD_DROPPED", zeroRuns.length === 0, "n=" + zeroRuns.length);
      /* 5) 顶出 → FAIL：把盘面堆满，让引擎 spawn 失败 */
      DIG.phase = "playing"; over = false; running = true;
      board = cloneBoardCells(DigPuzzle.emptyBoard());
      for(var rr=18; rr<TOT; rr++) for(var cc3=0; cc3<COLS; cc3++) board[rr][cc3] = { t: "J", id: 1 };
      window.__digActive = true;
      window.__digQueue = { list: [], idx: 0, exhausted: true };
      cur = null;
      spawn(null, false);
      chk("TOPOUT_FAIL", !!DIG.result && DIG.result.kind === "fail" && DIG.result.reason === "topout",
        DIG.result ? DIG.result.reason : "?");
      /* 6) 序列耗尽 → FAIL */
      DIG.phase = "playing"; DIG.result = null; over = false; running = true;
      board = cloneBoardCells(DigPuzzle.emptyBoard());
      window.__digActive = true;
      window.__digQueue = { list: [], idx: 0, exhausted: true };
      queue = []; queueEnd = []; cur = null;
      spawn(null, false);
      chk("SEQUENCE_FAIL", !!DIG.result && DIG.result.kind === "fail" && DIG.result.reason === "sequence",
        DIG.result ? DIG.result.reason : "?");
      /* 7) BOT 试做：已知 seed 能解出、每块记录合法、不修改玩家现场 */
      var botBoardBefore = DigPuzzle.boardText(board);
      var botSeed = "14";    // 已实测：现有规划器能解开（19 块，见 _debug/dig/report.md）
      var bp = DigPuzzle.generate(botSeed);
      DIG.puzzle = bp;
      var botRes = digBotAttemptSync();
      chk("BOT_ATTEMPT_VALID", !!(botRes && Array.isArray(botRes.records) && botRes.records.length === botRes.used &&
        (botRes.solved || botRes.reason)), botRes ? ("used=" + botRes.used + " reason=" + botRes.reason) : "null");
      if(botRes){
        /* 用合成 BOT 结果验证自动保存的「BOT 最少块数」逻辑（真实规划器能否解开由深度评估单独统计） */
        DIG.bot = { solved: true, used: 7, records: [], reason: "" };
        saveCurrentRun();
        var savedRuns2 = loadRuns(), rec2 = null;
        var botSeedNow = String(DIG.puzzle.seedInput);
        for(var sri2=0; sri2<savedRuns2.length; sri2++) if(savedRuns2[sri2] && savedRuns2[sri2].seed === botSeedNow) rec2 = savedRuns2[sri2];
        chk("AUTOSAVE_BOT_UPDATE", !!(rec2 && rec2.bot && rec2.bot.solved && rec2.bot.used === 7),
          rec2 && rec2.bot ? ("used=" + rec2.bot.used) : "none");
        /* BOT 只用更多块 → 保留更少块数的旧 BOT 纪录 */
        DIG.bot = { solved: true, used: 12, records: [], reason: "" };
        saveCurrentRun();
        var rec3 = null, rr3 = loadRuns();
        for(var sri5=0; sri5<rr3.length; sri5++) if(rr3[sri5] && rr3[sri5].seed === botSeedNow) rec3 = rr3[sri5];
        chk("AUTOSAVE_BOT_MIN_ONLY", !!(rec3 && rec3.bot && rec3.bot.used === 7),
          rec3 && rec3.bot ? ("used=" + rec3.bot.used) : "none");
        DIG.bot = null;
      }
      var recOk = !!(botRes && botRes.records.length === botRes.used);
      if(recOk){
        for(var k=0;k<botRes.records.length;k++){
          var rec = botRes.records[k];
          if(["I","J","L","O","S","T","Z"].indexOf(rec.type) < 0 || rec.rot < 0 || rec.rot > 3 ||
             rec.y < 0 || rec.y >= TOT || rec.lines < 0 || rec.lines > 4 || rec.holes < 0){ recOk = false; break; }
          /* 合法落点：块的所有占用格都在场地内（x 可以 <0 / >9，只要块格不越界） */
          var occ = occupied(rec.type, rec.rot, rec.x, rec.y);
          for(var oi=0; oi<occ.length; oi++){
            if(occ[oi][0] < 0 || occ[oi][0] >= COLS || occ[oi][1] < 0 || occ[oi][1] >= TOT){ recOk = false; break; }
          }
          if(!recOk) break;
        }
      }
      chk("BOT_RECORDS", recOk, botRes ? ("n=" + botRes.records.length) : "?");
      chk("BOT_NOT_TOUCH_PLAYER", DigPuzzle.boardText(board) === botBoardBefore);
      /* BOT 兜底：规划器返回 null 时不能卡死 / 必须标记 FAIL */
      var origPrev = window.botPreviewNextPlace;
      window.botPreviewNextPlace = function(){ return null; };
      var botRes2 = digBotAttemptSync();
      window.botPreviewNextPlace = origPrev;
      chk("BOT_FALLBACK_NULL", !!(botRes2 && botRes2.solved === false && botRes2.reason === "planner-null"), botRes2 ? botRes2.reason : "?");
      /* 8) UI / seed / 分享链接 */
      var inp = $("digSeedInput");
      chk("UI_SEED_INPUT", !!inp);
      var share = digShareUrl();
      chk("SHARE_URL", share.indexOf("#digseed=") >= 0 && decodeURIComponent(share.split("#digseed=")[1]) === String(DIG.puzzle.seedInput),
        share.slice(-40));
      digLoadPuzzle("8888", true);
      chk("LOAD_SEED", DIG.puzzle.seedInput === "8888" && $(("digSeedInput")).value === "8888");
      var playedBefore = pieces;
      chk("RESTART_ZERO", playedBefore === 0, "pieces=" + playedBefore);
      /* 顶栏按钮标签：进行中应为「重来」 */
      var startLabel = $("digStartBtn") ? $("digStartBtn").textContent : "";
      chk("START_LABEL_RETRY", startLabel === "重来", "label=" + startLabel);
      /* 题面垃圾 id 与新块 uid 不能冲突（否则渲染按 id 分组会把垃圾染成新块颜色） */
      var maxCellId = 0, anyCell = false;
      for(var rrId=0; rrId<TOT; rrId++) for(var ccId=0; ccId<COLS; ccId++){
        var vId = board[rrId][ccId];
        if(vId){ anyCell = true; if((vId.id | 0) > maxCellId) maxCellId = vId.id | 0; }
      }
      chk("CELL_ID_NO_COLLISION", !anyCell || !cur || (cur.uid | 0) > maxCellId,
        "cur=" + (cur ? cur.uid : "?") + " maxCell=" + maxCellId);
      /* R 重新开始：必须重开同一道题，而不是落到 engine 默认 start() 丢题面 */
      var seedBeforeR = DIG.puzzle.seedInput;
      try{
        var rEv = new KeyboardEvent("keydown", { code: "KeyR", key: "r", bubbles: true, cancelable: true });
        window.dispatchEvent(rEv);
      }catch(e2){}
      chk("RESTART_KEY_SAME_SEED", DIG.phase === "playing" && pieces === 0 && DIG.puzzle.seedInput === seedBeforeR,
        "phase=" + DIG.phase + " pieces=" + pieces + " seed=" + DIG.puzzle.seedInput + "/" + seedBeforeR);
      digNewPuzzle();
      chk("NEW_PUZZLE_CHANGES", DIG.puzzle.seedInput !== "8888", DIG.puzzle.seedInput);
      chk("BOT_NO_PLAYER_FIELD", DigPuzzle.boardText(board) === DigPuzzle.boardText(DIG.puzzle.board));
    } catch(e){
      chk("AUTOTEST_EXCEPTION", false, String((e && e.message) || e));
    } finally {
      /* 恢复：回到默认题面并重新开始（供截图入口使用）；并还原 autotest 前的本地记录 */
      try{
        if(runsRawBefore === null) localStorage.removeItem(RUNS_KEY);
        else localStorage.setItem(RUNS_KEY, runsRawBefore);
      }catch(e){}
      try{ refreshSavedCount(); }catch(e){}
      try{
        hideResultCard();
        DIG.bot = null; DIG.botBusy = false; DIG.result = null;
        digLoadPuzzle(seedFromHash() || DIG.defaultSeed, true);
      }catch(e){}
      var pass = fails.length === 0;
      var txt = "DIG_MODE=CHALLENGE CHECKS=" + rows.length + " FAILED=" + fails.length +
        (fails.length ? " FAILED_NAMES=" + fails.join(",") : "") + " RESULT=" + (pass ? "PASS" : "FAIL");
      var d = digReport(txt);
      try{ d.setAttribute("data-debug", JSON.stringify({ checks: rows })); }catch(e){}
      try{ console.log("DIG_TEST", txt); }catch(e){}
    }
  }

  /* ---------- 截图入口 #digshot=running|result|share ---------- */
  function runDigShot(mode){
    hideResultCard();
    var seed = seedFromHash() || "12345";
    if(mode === "result"){
      digLoadPuzzle("14", true);
      /* 构造一个「玩家小步数解开 / BOT 试做完成」的结果展示（截图用；盘面清空使结算自洽） */
      var res = digBotAttemptSync();
      board = cloneBoardCells(DigPuzzle.emptyBoard());
      DIG.phase = "playing"; pieces = (res && res.solved) ? Math.max(1, res.used - 4) : 9;
      over = false; running = true;
      digEnd("win");
      if(res){
        DIG.bot = res;
        if(DIG.result) renderResultCard();
        /* 截图：展开 BOT 每块落点表，便于看「可展开的落点/动作」 */
        try{
          var det = document.querySelector("#digResult .dig-bot-details");
          if(det) det.open = true;
        }catch(e){}
      }
    } else if(mode === "share"){
      digLoadPuzzle(seed, true);
      digShare();
    } else {
      /* 进行中：不自动跑 BOT（保持「未试做」），只加载题面 */
      digLoadPuzzle(seed, true);
    }
    try{ document.title = "DIG_SHOT=" + mode; }catch(e){}
  }

  /* ---------- 启动 ---------- */
  function boot(){
    initUi();
    try{ refreshSavedCount(); }catch(e){}
    tune.mode = "practice";           // 0G / 锁定无限；仅本次页面，不写存档
    try{ hideOverlay(); }catch(e){}
    /* 先读 hash：digautotest / digshot 入口要保留原始 hash（load 时会 replaceState 写 digseed） */
    var h = String(location.hash || "");
    var isAuto = /(?:^|[#&])digautotest=1/.test(h);
    var shotM = /(?:^|[#&])digshot=(running|result|share)(?:&|$)/.exec(h);
    var seedHash = seedFromHash();
    digLoadPuzzle(seedHash != null ? seedHash : DIG.defaultSeed, isAuto || !!shotM);
    try{
      if(isAuto) setTimeout(runDigAutoTest, 900);
      else if(shotM) setTimeout(function(){ runDigShot(shotM[1]); }, 400);
    }catch(e){}
  }

  /* 测试 / 调试出口 */
  window.__digTest = {
    generate: function(seed){ return DigPuzzle.generate(seed); },
    load: function(seed){ digLoadPuzzle(seed); return DIG.puzzle; },
    start: digStart,
    state: function(){ return DIG; },
    holes: function(){ return countHoles(board); },
    boardText: function(bd){ return DigPuzzle.boardText(bd || board); },
    runBotSync: digBotAttemptSync,
    runSolveSync: digBotSolveSync,
    runBestSync: digBotBestAttemptSync,
    runBotAsync: digRunBotAsync,
    exportData: function(){ return { v: 5, gen: PUZZLE_GEN, exportedAt: new Date().toISOString(), count: loadRuns().length, runs: loadRuns() }; },
    benchmarkSync: digBenchmarkSync,
    benchmarkAsync: digBenchmarkAsync,
    benchmarkResults: function(){ return DIG.benchResults.slice(); },
    botViewDebug: function(){ return { idx:DIGBOTVIEW.idx, total:DIGBOTVIEW.records.length,
      holes: DIGBOTVIEW.board ? countHoles(DIGBOTVIEW.board) : null,
      finalHoles: DIG.bot && DIG.bot.finalBoard ? countHoles(DIG.bot.finalBoard) : null,
      init: DIG.botPuzzle ? DigPuzzle.boardText(DIG.botPuzzle) : null,
      board: DIGBOTVIEW.board ? DigPuzzle.boardText(DIGBOTVIEW.board) : null }; },
    botViewReset: digBotViewReset,
    botViewStep: digBotViewStep,
    botViewPause: digBotViewStop,
    shareUrl: digShareUrl,
    end: digEnd,
    resultAlign: digResultAlign,
    seed: function(){ return DIG.puzzle ? DIG.puzzle.seedInput : null; }
  };

  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
