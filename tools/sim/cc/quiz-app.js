(function(){
  var D = window.QUIZ_DATA;
  var Q = D.questions, SHAPES = D.shapes, KICKS = D.kicks;
  var COLS = 10, ROWS = 40, TOP = 16, VIS = 24;
  var order = Q.map(function(_, i){ return i; });
  for (var i = order.length - 1; i > 0; i--) { var j = (Math.random() * (i + 1)) | 0; var t = order[i]; order[i] = order[j]; order[j] = t; }
  var qi = 0, q = null, board = null, cur = null, hold = null, next = [];
  var canHold = true, phase = "idle", userCells = null, userRank = 999, botRank = 999, verdict = "";
  var results = [];
  var $ = function(id){ return document.getElementById(id); };
  var boardEl = $("board"), sideEl = $("sideInfo"), statusEl = $("status"), revealEl = $("reveal");
  var resultEl = $("result"), nextBtn = $("nextBtn"), downloadBtn = $("downloadBtn");

  function cellsOf(type, rot, x, y){
    return SHAPES[type][rot].cells.map(function(p){ return [p[1] + x, p[0] + y]; });
  }
  function fits(type, rot, x, y){
    var cs = cellsOf(type, rot, x, y);
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i][0], r = cs[i][1];
      if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return false;
      if (board[r][c]) return false;
    }
    return true;
  }
  function spawn(type){ return { type: type, rot: 0, x: type === "O" ? 4 : 3, y: 20 }; }
  function key(cells){ return cells.map(function(p){ return p[0] + "," + p[1]; }).sort().join(";"); }
  function rankOf(cells){
    var k = key(cells);
    for (var i = 0; i < q.cc.length; i++) if (key(q.cc[i].cells) === k) return i;
    return 999;
  }
  function ghostY(){
    var y = cur.y;
    while (fits(cur.type, cur.rot, cur.x, y + 1)) y++;
    return y;
  }
  function labelRank(rank){
    if (rank === 999) return "不在 CC 前" + q.cc.length;
    return "CC #" + (rank + 1);
  }
  function totalQuestions(){ return Q.length; }

  function startQuestion(){
    if (qi >= order.length) { showSummary(); return; }
    q = Q[order[qi]];
    board = q.beforeChars.map(function(row){ return row.slice(); });
    cur = { type: q.cur.type, rot: q.cur.rot, x: q.cur.x, y: q.cur.y };
    hold = q.hold || null;
    next = (q.next || []).slice();
    canHold = true; phase = "play";
    userCells = null; userRank = 999; botRank = 999; verdict = "";
    resultEl.innerHTML = "";
    nextBtn.disabled = true;
    statusEl.textContent = "第 " + (qi + 1) + " / " + totalQuestions() + " 题 · seed " + q.seed + " · 第 " + q.pieces + " 块";
    renderAll();
  }

  function renderBoard(){
    var html = "";
    for (var r = TOP; r < ROWS; r++) {
      html += '<div class="row">';
      for (var c = 0; c < COLS; c++) {
        var v = board[r][c];
        var cls = "cell";
        if (v) cls += " filled t-" + v;
        if (r === TOP && r > 0) cls += " topmark";
        html += '<span class="' + cls + '" data-c="' + c + '" data-r="' + r + '">' + (v ? v : "") + "</span>";
      }
      html += "</div>";
    }
    boardEl.innerHTML = html;
    if (phase === "play" && cur) paintCells(cellsOf(cur.type, cur.rot, cur.x, cur.y), "cur");
    if (phase === "play" && cur) paintCells(cellsOf(cur.type, cur.rot, cur.x, ghostY()), "ghost");
    if (phase === "reveal") {
      paintCells(q.bot.cells, "bot");
      paintCells(q.cc[0] ? q.cc[0].cells : [], "cc1");
      paintCells(userCells || [], "user");
    }
  }
  function paintCells(cells, cls){
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i][0], r = cells[i][1];
      if (c < 0 || c >= COLS || r < TOP || r >= ROWS) continue;
      var el = boardEl.querySelector('.cell[data-c="' + c + '"][data-r="' + r + '"]');
      if (el) el.classList.add(cls);
    }
  }
  function renderSide(){
    var s = '<div class="kv"><b>当前</b><span class="piece p-' + (cur ? cur.type : "") + '">' + (cur ? cur.type : "") + '</span></div>';
    s += '<div class="kv"><b>HOLD</b><span class="piece p-' + (hold || "") + '">' + (hold || "—") + '</span></div>';
    s += '<div class="kv"><b>NEXT</b><span>' + next.map(function(t){ return '<span class="mini p-' + t + '">' + t + '</span>'; }).join("") + '</span></div>';
    s += '<div class="controls">← → 移动 · ↓ 软降 · Z/X 旋转 · 空格 硬降 · C 暂存</div>';
    s += '<div class="btnrow">' +
      '<button data-act="left">←</button><button data-act="right">→</button><button data-act="down">↓</button>' +
      '<button data-act="cw">↻</button><button data-act="ccw">↺</button><button data-act="hold">HOLD</button>' +
      '<button data-act="drop" class="primary">硬降</button></div>';
    sideEl.innerHTML = s;
    Array.prototype.forEach.call(sideEl.querySelectorAll("button[data-act]"), function(b){
      b.onclick = function(){ act(b.getAttribute("data-act")); };
    });
  }
  function renderAll(){ renderBoard(); renderSide(); }

  function act(a){
    if (a === "next") { nextQuestion(); return; }
    if (phase !== "play" || !cur) return;
    if (a === "left" && fits(cur.type, cur.rot, cur.x - 1, cur.y)) cur.x--;
    else if (a === "right" && fits(cur.type, cur.rot, cur.x + 1, cur.y)) cur.x++;
    else if (a === "down" && fits(cur.type, cur.rot, cur.x, cur.y + 1)) cur.y++;
    else if (a === "cw" || a === "ccw") rotate(a === "cw" ? 1 : -1);
    else if (a === "hold") doHold();
    else if (a === "drop") hardDrop();
    renderBoard();
  }
  function rotate(dir){
    if (cur.type === "O") return;
    var from = cur.rot, to = (from + dir + 4) % 4;
    var table = (KICKS[cur.type] && KICKS[cur.type][String(from) + String(to)]) || [[0,0]];
    for (var i = 0; i < table.length; i++) {
      var k = table[i];
      if (fits(cur.type, to, cur.x + k[0], cur.y + k[1])) {
        cur.rot = to; cur.x += k[0]; cur.y += k[1]; return;
      }
    }
  }
  function doHold(){
    if (!canHold) return;
    var t = cur.type, h = hold;
    if (h) { hold = t; cur = spawn(h); }
    else { hold = t; cur = spawn(next.shift() || "T"); }
    canHold = false; renderSide();
  }
  function hardDrop(){
    if (phase !== "play") return;
    var y = ghostY();
    var cs = cellsOf(cur.type, cur.rot, cur.x, y);
    userCells = cs.map(function(p){ return [p[0], p[1]]; });
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i][0], r = cs[i][1];
      if (r >= 0 && r < ROWS && c >= 0 && c < COLS) board[r][c] = cur.type;
    }
    userRank = rankOf(userCells);
    botRank = (q.bot.rank >= 0 && q.bot.rank < q.cc.length) ? q.bot.rank : 999;
    if (userRank < botRank) verdict = "你更好";
    else if (userRank > botRank) verdict = "BOT 更好";
    else verdict = "CC 无法区分（同档/都outside）";
    phase = "reveal"; cur = null;
    results.push({ qi: qi, seed: q.seed, pieces: q.pieces, userRank: userRank, botRank: botRank, verdict: verdict });
    renderBoard(); renderReveal(); nextBtn.disabled = false;
  }
  function renderReveal(){
    var u = labelRank(userRank), b = labelRank(botRank);
    var ccTop = q.cc[0];
    var html = '<div class="verdict ' + (userRank < botRank ? "win" : (userRank > botRank ? "lose" : "tie")) + '">CC 判定：' + verdict + '</div>';
    html += '<div class="rankline">你的落点：' + u + ' · BOT 落点：' + b + '</div>';
    if (ccTop) {
      html += '<div class="rankline">CC top1：' + ccTop.piece + ' rot' + ccTop.rotation + ' x' + ccTop.x + ' y' + ccTop.y +
        ' · 蓝框为 CC top1，橙=你，青=BOT</div>';
    }
    html += '<details><summary>看 CC 前 8 候选 / BOT 落点</summary><table class="candtable"><tr><th>#</th><th>piece/rot</th><th>x,y</th><th>cells</th></tr>';
    for (var i = 0; i < Math.min(8, q.cc.length); i++) {
      var c = q.cc[i];
      html += '<tr><td>' + (i + 1) + '</td><td>' + c.piece + "/" + c.rotation + '</td><td>' + c.x + "," + c.y +
        '</td><td class="cells">' + JSON.stringify(c.cells) + '</td></tr>';
    }
    html += '</table>';
    html += '<div class="rankline">BOT: ' + q.bot.type + ' rot' + q.bot.rot + ' x' + q.bot.x + ' y' + q.bot.y + ' · cells ' + JSON.stringify(q.bot.cells) + '</div></details>';
    resultEl.innerHTML = html;
    resultEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function nextQuestion(){
    qi++;
    if (qi >= order.length) showSummary();
    else startQuestion();
  }
  function showSummary(){
    var win = results.filter(function(r){ return r.verdict === "你更好"; }).length;
    var lose = results.filter(function(r){ return r.verdict === "BOT 更好"; }).length;
    var tie = results.length - win - lose;
    statusEl.textContent = "完成 " + results.length + " 题";
    resultEl.innerHTML = '<div class="verdict win">完成 ' + results.length + ' 题：你更好 ' + win + ' · BOT 更好 ' + lose + ' · 无法区分 ' + tie + '</div>' +
      '<div class="rankline">可导出结果用于后续分析。</div>';
    boardEl.innerHTML = ""; sideEl.innerHTML = "";
    nextBtn.disabled = true;
  }
  function download(){
    var blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), results: results }, null, 1)], {type: "application/json"});
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "cc-quiz-results-" + Date.now() + ".json";
    document.body.appendChild(a); a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }
  document.addEventListener("keydown", function(e){
    if (e.key === "ArrowLeft") { act("left"); e.preventDefault(); }
    else if (e.key === "ArrowRight") { act("right"); e.preventDefault(); }
    else if (e.key === "ArrowDown") { act("down"); e.preventDefault(); }
    else if (e.key === "z" || e.key === "Z") { act("ccw"); e.preventDefault(); }
    else if (e.key === "x" || e.key === "X") { act("cw"); e.preventDefault(); }
    else if (e.key === "c" || e.key === "C") { act("hold"); e.preventDefault(); }
    else if (e.key === " ") { act("drop"); e.preventDefault(); }
    else if (e.key === "Enter" && !nextBtn.disabled) { nextQuestion(); e.preventDefault(); }
  });
  if (nextBtn) nextBtn.onclick = nextQuestion;
  if (downloadBtn) downloadBtn.onclick = download;
  startQuestion();
})();