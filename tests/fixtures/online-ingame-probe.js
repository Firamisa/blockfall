/* 游戏内「在线混战（测试）」探针（browser-smoke 用）
   ----------------------------------------------------------------------------
   现在**没有独立的在线场景**：房间就在「多人模式 → 混战 → 开局设置」里。
   流程：
     ① 主菜单 → 多人 → 混战；填服务器/名字 → 加入房间；
     ② 页面里再 join 一个「真人B」，把房间总人数设成 4；
     ③ A 不准备时不能开局；A 准备 → 全员准备倒计时 → 引擎才启动；
     ④ 引擎键盘落块、服务器 /sync 能看到棋盘；对手面板（真人B + 服务器 BOT）来自快照；
     ⑤ 攻击 4 行先进待生效，500ms 后只进一次攻击条；
     ⑥ 杀掉 B/BOT → 结算 → 回房间；离开房间。
   返回 JSON 字符串给 tests/browser-smoke.mjs 断言。 */
(async function () {
  var w = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var SRV = window.__OL_SERVER || "http://127.0.0.1:8787";
  var o = { server: SRV };
  function q(sel){ return document.querySelector(sel); }
  function qa(sel){ return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  async function waitFor(fn, ms) {
    var t0 = Date.now();
    while (Date.now() - t0 < ms) {
      var v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      await w(60);
    }
    return null;
  }
  function api(path, body){
    return fetch(SRV + path, body ? {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
    } : undefined).then(function (r) { return r.json(); });
  }

  /* ① 原来的混战入口，不是另一个在线卡片 */
  GameMenu.open("multi");
  await w(100);
  q('[data-act="go"][data-screen="melee"]').click();
  await w(120);
  o.meleeScreen = {
    screen: GameMenu.screen(),
    onlineForm: !!document.getElementById("gmOnlineServer"),
    joinBtn: !!q('[data-act="online-join"]'),
    countChips: document.querySelectorAll('[data-act="count"]').length
  };
  document.getElementById("gmOnlineServer").value = SRV;
  document.getElementById("gmOnlineName").value = "浏览器A";
  q('[data-act="count"][data-val="4"]').click();
  await w(50);
  q('[data-act="online-join"]').click();
  var joined = await waitFor(function () { return window.Online.isOn(); }, 8000);
  if (!joined) return JSON.stringify(o);

  /* ② 第二个真人 + 房间人数 4（A+B+2 BOT） */
  o.B = await api("/join", { name: "真人B" });
  await api("/target", { id: o.B.id, token: o.B.token, count: 4, pps: 2 });
  await api("/ready", { id: o.B.id, token: o.B.token, ready: true });
  await waitFor(function () {
    var st = window.Online.state();
    return st.players.length >= 2 ? st : null;
  }, 4000);
  o.room = await waitFor(function () {
    var st = window.Online.state();
    return st.phase === "waiting" && st.players.length >= 2 ? st : null;
  }, 4000) || window.Online.state();
  o.beforeReady = {
    phase: o.room.phase,
    running: (typeof running !== "undefined") ? running : null,
    melee: !!(window.Melee && Melee.isOnline()),
    readyBtn: !!document.getElementById("gmOnlineReady"),
    botFill: o.room.botFill,
    menu: GameMenu.isOpen()
  };

  /* A 准备 → countdown → playing；菜单里的准备/倒计时就是原来的开局设置 */
  document.getElementById("gmOnlineReady").click();
  var countdown = await waitFor(function () {
    var st = window.Online.state();
    return st.phase === "countdown" ? st : null;
  }, 3000);
  o.countdown = countdown ? { phase: countdown.phase, left: countdown.phaseLeft } : null;
  var playing = await waitFor(function () {
    var st = window.Online.state();
    return st.phase === "playing" && st.started ? st : null;
  }, 8000);
  await w(400);
  o.started = {
    phase: playing ? playing.phase : window.Online.state().phase,
    meleeOnline: !!(window.Melee && Melee.isOnline()),
    running: running,
    menu: GameMenu.isOpen(),
    panels: document.querySelectorAll("#meleeGrid .mpanel").length,
    names: qa("#meleeGrid .mpanel .mp-name").map(function (e) { return e.textContent; })
  };
  if (!o.started.meleeOnline) return JSON.stringify(o);

  /* ③ 真人B 也 /sync 一块场地：对手面板来自服务器快照 */
  var bBoard = [];
  for (var bi = 0; bi < 20; bi++) bBoard.push("..........");
  bBoard[19] = "LLLLLLLLL.";
  bBoard[18] = "LLLLLLLLL.";
  await api("/sync", {
    id: o.B.id, token: o.B.token, board: bBoard,
    cur: { type: "O", rot: 0, x: 4, y: 3 }, hold: "T", next: ["I", "J", "S"],
    pieces: 7, lines: 2, atk: [3], alive: true
  });
  await w(350);
  function ink(cv) {
    if (!cv) return -1;
    try {
      var d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data, n = 0;
      for (var i = 0; i < d.length; i += 4) if (d[i] > 26 || d[i + 1] > 26 || d[i + 2] > 44) n++;
      return n;
    } catch (e) { return -2; }
  }
  o.remoteSync = {
    pieces: (window.Melee.state().bots[0] || {}).pieces,
    names: (window.Melee.state().bots || []).map(function (b) { return b.name; }),
    bots: (window.Melee.state().bots || []).filter(function (b) { return b.remoteId && b.remoteId.indexOf("bot-") === 0; }).length,
    ink: ink(q("#meleeGrid .mpanel .mp-board"))
  };

  /* ④ 引擎键盘落块 */
  var before = (typeof pieces !== "undefined") ? pieces : 0;
  for (var i = 0; i < 3; i++) {
    window.OnlineTest.press("ArrowLeft");
    window.OnlineTest.press("Space");
    await w(360);
  }
  await w(200);
  o.keys = { piecesBefore: before, piecesAfter: (typeof pieces !== "undefined") ? pieces : -1 };
  var dbg = await api("/debug");
  var meRow = (dbg.players || []).filter(function (p) { return p.name === "浏览器A"; })[0];
  o.server = { pieces: meRow ? meRow.pieces : -1, phase: dbg.phase,
    names: (dbg.players || []).map(function (p) { return p.name; }) };

  /* ⑤ 攻击：待生效 → 500ms 后只进一次 */
  var meId = (window.Online.state().me || {}).id;
  await api("/debug/attack", { from: o.B.id, to: meId, rows: 4 });
  await w(180);
  o.atkBefore = window.Melee.onlineState();
  await w(620);
  o.atkAfter = window.Melee.onlineState();

  /* ⑥ 杀掉所有人（B + BOT）→ ended；3 秒后回房间（还是混战开局设置） */
  var all = (window.Online.state().players || []).filter(function (p) { return p.id !== meId && p.alive; });
  for (var k = 0; k < all.length; k++) await api("/debug/kill", { id: all[k].id });
  await w(350);
  o.ended = Object.assign({}, window.Online.state(), {
    running: running,
    menu: GameMenu.isOpen(),
    screen: GameMenu.screen(),
    phaseText: (document.getElementById("gmOnlinePhase") || {}).textContent || ""
  });
  await w(3300);
  var back = await waitFor(function () {
    var x = window.Online.state();
    return x.phase === "waiting" ? x : null;
  }, 3000);
  o.backToRoom = {
    phase: back ? back.phase : window.Online.state().phase,
    melee: !!(window.Melee && Melee.isOnline()),
    menu: GameMenu.isOpen(),
    screen: GameMenu.screen(),
    ready: back && back.you ? back.you.ready : null,
    running: running
  };

  /* ⑦ 离开房间 */
  var leaveBtn = q('[data-act="online-leave"]');
  if (leaveBtn) leaveBtn.click();
  await w(250);
  o.afterLeave = { live: window.Online.isOn(), menu: GameMenu.isOpen(), screen: GameMenu.screen() };
  return JSON.stringify(o);
})()
