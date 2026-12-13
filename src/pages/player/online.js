/* ============================================================================
   在线混战 · 网络层（不再有自己的场景）
   ----------------------------------------------------------------------------
   用户要求：直接改原来的「混战」模式，可加入房间 / 添加 BOT，不要另写场景；
   设置用原引擎/原菜单的。
   → 房间 UI 全部在 menu.js 的「混战 · 开局设置」里；
     online.js 只做：/join /ready /target /sync /clear /leave /state、倒计时、
     把服务器快照/攻击灌进 Melee.enter(remotes)（混战同一个入口）。
   你的场地仍是引擎主场地；对手（真人 + 服务器 BOT）都是 melee 面板。
   ========================================================================== */
(function(){
  if(typeof document === "undefined") return;

  var STORE = "blockfall.online.v1";
  var POLL_MS = 50, SYNC_MS = 100;

  var cfg = loadCfg();
  var LIVE = false, me = null, base = "";
  var clockOffset = 0, ping = 0;
  var snap = null, phase = "", startAt = 0, endAt = 0, round = 0;
  var players = [], you = null;
  var targetPlayers = 3, targetPps = 1.2;
  var started = false, scheduledStart = 0, startTimer = 0;
  var pollTimer = 0, syncTimer = 0, clockTimer = 0;
  var failStreak = 0, lost = false, serverGone = false;
  var joining = false, joinSeq = 0, lastKey = "";
  var onChangeCb = null;

  function now(){ return Date.now(); }
  function notify(kind){
    if(typeof onChangeCb !== "function") return;
    try{ onChangeCb(kind || "state"); }catch(e){}
  }
  function msgOf(e){
    if(!e) return "未知错误";
    if(e.name === "TypeError") return "地址 / 端口不对，或服务器没启动";
    return String((e && e.message) || e);
  }
  function loadCfg(){
    try{
      var v = JSON.parse(localStorage.getItem(STORE));
      if(v && typeof v === "object") return { server: String(v.server || ""), name: String(v.name || "") };
    }catch(e){}
    return { server: "", name: "" };
  }
  function saveCfg(){
    try{ localStorage.setItem(STORE, JSON.stringify({ server: base || cfg.server, name: (me && me.name) || cfg.name })); }catch(e){}
  }
  function defaultServer(){
    try{ if(location.protocol === "http:" || location.protocol === "https:") return location.origin; }catch(e){}
    return "http://127.0.0.1:8787";
  }
  function normalizeServer(raw){
    var s = String(raw == null ? "" : raw).trim();
    if(!s) s = defaultServer();
    if(!/^https?:\/\//i.test(s)) s = "http://" + s;
    s = s.replace(/\/+$/, "");
    if(!/^https?:\/\/[^\/\s]+$/i.test(s)) throw new Error("服务器地址格式不对：" + s);
    return s;
  }
  function postJson(url, body){
    return fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body || {})
    }).then(function(r){
      if(!r.ok) return r.text().then(function(t){ throw new Error("HTTP " + r.status + (t ? (" " + t.slice(0, 80)) : "")); });
      return r.json();
    });
  }

  /* ---------- 加入 / 离开 ---------- */
  function join(server, name, count, pps){
    if(LIVE || joining) return Promise.resolve({ ok: true });
    var srv, nm;
    try{ srv = normalizeServer(server); }
    catch(e){ return Promise.resolve({ ok: false, error: String(e.message || e) }); }
    nm = String(name == null ? "" : name).replace(/[<>]/g, "").trim().slice(0, 12) ||
      ("玩家" + Math.floor(Math.random() * 90 + 10));
    var seq = ++joinSeq;
    joining = true;
    cfg.server = srv; cfg.name = nm;
    return fetch(srv + "/time", { cache: "no-store" }).then(function(r){
      if(!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function(t){
      clockOffset = (Number(t.now) || now()) - now();
      return postJson(srv + "/join", { name: nm, count: count | 0 || 3, pps: pps });
    }).then(function(res){
      if(seq !== joinSeq) return { ok: false, error: "cancelled" };
      if(!res || !res.id || !res.token) throw new Error("服务器返回异常");
      base = srv;
      me = { id: res.id, token: res.token, name: nm };
      LIVE = true; lost = false; serverGone = false; failStreak = 0;
      snap = null; phase = "waiting"; startAt = 0; endAt = 0; players = []; you = null;
      started = false; scheduledStart = 0; lastKey = "";
      saveCfg();
      targetPlayers = Math.max(1, Math.min(8, count | 0 || 3));
      targetPps = Math.max(0.2, Math.min(8, Number(pps) || 1.2));
      startPolling();
      setTarget(targetPlayers, targetPps);
      notify("state");
      return { ok: true };
    }).catch(function(e){
      return { ok: false, error: msgOf(e) };
    }).then(function(res){
      joining = false;
      return res;
    });
  }
  function leave(silent){
    var oldBase = base, oldMe = me;
    endMelee();
    stopPolling();
    if(LIVE && oldBase && oldMe){
      try{ postJson(oldBase + "/leave", { id: oldMe.id, token: oldMe.token }).catch(function(){}); }catch(e){}
    }
    LIVE = false; me = null; snap = null; you = null; players = []; phase = "";
    startAt = 0; endAt = 0; lastKey = ""; scheduledStart = 0;
    if(!silent){ try{ if(window.GameMenu) GameMenu.open("root"); }catch(e){} }
    notify("state");
  }
  function quit(silent){ leave(silent); }

  function toggleReady(){
    if(!LIVE || !you) return;
    var want = !you.ready;
    you.ready = want;   // 乐观
    notify("state");
    postJson(base + "/ready", { id: me.id, token: me.token, ready: want }).catch(function(e){
      lost = true;
      notify("state");
      void e;
    });
  }
  function setTarget(count, pps){
    targetPlayers = Math.max(1, Math.min(8, count | 0 || targetPlayers));
    if(pps != null) targetPps = Math.max(0.2, Math.min(8, Number(pps) || targetPps));
    if(!LIVE) return;
    postJson(base + "/target", { id: me.id, token: me.token, count: targetPlayers, pps: targetPps }).catch(function(){});
  }

  /* ---------- 轮询 ---------- */
  function startPolling(){
    stopPolling();
    pollOnce();
    clockTimer = setInterval(resyncClock, 30000);
  }
  function stopPolling(){
    if(pollTimer){ clearTimeout(pollTimer); pollTimer = 0; }
    if(clockTimer){ clearInterval(clockTimer); clockTimer = 0; }
    if(startTimer){ clearTimeout(startTimer); startTimer = 0; }
  }
  function resyncClock(){
    if(!LIVE) return;
    fetch(base + "/time", { cache: "no-store" }).then(function(r){ return r.json(); })
      .then(function(t){ clockOffset = (Number(t.now) || now()) - now(); }).catch(function(){});
  }
  function pollOnce(){
    if(!LIVE) return;
    if(pollTimer){ clearTimeout(pollTimer); pollTimer = 0; }
    var url = base + "/state?id=" + encodeURIComponent(me.id) + "&token=" + encodeURIComponent(me.token);
    var t0 = now();
    fetch(url, { cache: "no-store" }).then(function(r){
      if(r.status === 403) throw new Error("token 失效（服务器重启过？）");
      if(!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function(s){
      ping = Math.max(1, Math.round(now() - t0));
      failStreak = 0; lost = false;
      onState(s);
    }).catch(function(e){
      failStreak++;
      lost = true;
      if(/token/.test(msgOf(e))) serverGone = true;
      notify("state");
    }).then(function(){
      if(!LIVE) return;
      pollTimer = setTimeout(pollOnce, lost ? 400 : POLL_MS);
    });
  }
  function onState(s){
    if(!LIVE || !s || !s.you) return;
    snap = s; you = s.you; players = s.players || [];
    phase = s.phase; round = s.round | 0;
    startAt = Number(s.startAt) || 0;
    endAt = Number(s.endAt) || 0;
    targetPlayers = s.targetPlayers | 0 || targetPlayers;
    targetPps = Number(s.targetPps) || targetPps;
    var key = [
      phase, round, targetPlayers, targetPps, lost, serverGone,
      you.ready ? 1 : 0, you.inRound ? 1 : 0,
      players.map(function(p){ return p.id + (p.ready ? 1 : 0) + (p.inRound ? 1 : 0) + (p.alive ? 1 : 0) + (p.place | 0); }).join(",")
    ].join("|");
    var changed = key !== lastKey;
    lastKey = key;

    if(phase === "waiting"){
      if(started) endMelee();
      ensureMenuMelee();
    }else if(phase === "countdown"){
      /* 开始后可能还有一条 countdown 的旧 /state 在飞：不要再把菜单打开 */
      if(!started){
        ensureMenuMelee();
        scheduleStart(s);
      }
    }else if(phase === "playing"){
      if(you.inRound){
        if(!started){
          if(startAt && startAt > s.now + 4) scheduleStart(s);
          else startMelee(s);
        }
        if(started) applyRound(s);
      }else{
        ensureMenuMelee();
      }
    }else if(phase === "ended"){
      if(started){
        applyRound(s);   // 先把名次/存活灌进 melee 面板，再冻结
        try{ if(window.Melee && Melee.freezeOnline) Melee.freezeOnline(); }catch(e){}
      }
      ensureMenuMelee();
    }
    if(changed) notify("state");
    else if(phase === "countdown") notify("tick");
  }
  function ensureMenuMelee(){
    try{
      if(!window.GameMenu) return;
      if(!GameMenu.isOpen() || GameMenu.screen() !== "melee") GameMenu.open("melee");
    }catch(e){}
  }
  function scheduleStart(s){
    if(!s || !s.startAt || started) return;
    if(scheduledStart === s.startAt) return;
    scheduledStart = s.startAt;
    if(startTimer) clearTimeout(startTimer);
    var delay = Math.max(0, s.startAt - (now() + clockOffset));
    startTimer = setTimeout(function(){
      if(!LIVE || started) return;
      if(phase !== "countdown" && phase !== "playing") return;
      if(snap && snap.you && snap.you.inRound) startMelee(snap);
    }, delay + 5);
  }

  /* ---------- 开局：走混战同一个 Melee.enter ---------- */
  function startMelee(s){
    if(!LIVE || started || !s || !s.you || !s.you.inRound) return;
    var remotes = (s.players || []).filter(function(p){ return p.inRound && p.id !== me.id; })
      .map(function(p){ return { id: p.id, name: p.name, bot: !!p.bot }; });
    try{
      Melee.enter(remotes.length + 1, {
        online: true,
        name: me.name,
        remotes: remotes,
        net: {
          clear: function(total, left, info, ids, pendingCanceled){
            postJson(base + "/clear", {
              id: me.id, token: me.token, rows: total, canceled: total - left, left: left,
              pendingCanceled: pendingCanceled | 0,
              genTime: now() + clockOffset, info: info || null, cancelIds: ids || []
            }).catch(function(){});
          },
          dead: function(){ syncOnce(true); },
          tick: function(){}
        }
      });
      started = true;
      startSync();
      try{ if(window.GameMenu && GameMenu.isOpen()) GameMenu.close(); }catch(e){}
      updateHudText();
      notify("state");
    }catch(e){
      try{ console.error("online start", e); }catch(_){}
    }
  }
  function endMelee(){
    if(started){
      try{ if(window.Melee && Melee.isOn()) Melee.leave(); }catch(e){}
    }
    started = false;
    scheduledStart = 0;
    stopSync();
  }
  function applyRound(s){
    var remotes = (s.players || []).filter(function(p){ return p.inRound && p.id !== me.id; });
    try{
      Melee.applyRemotes(remotes);
      Melee.applyPending((s.you && s.you.pending) || [], s.now);
      if(s.you) Melee.applyYourPlace(s.you.place | 0, !!s.you.alive);
    }catch(e){}
    updateHudText();
  }
  function updateHudText(){
    if(!started || !snap) return;
    var h = 0, b = 0;
    for(var i = 0; i < players.length; i++){
      var p = players[i];
      if(!p.inRound) continue;
      if(p.bot) b++; else h++;
    }
    try{ Melee.setHud("在线 · 真人 " + h + (b ? (" / BOT " + b) : "") + " · 延迟 " + ping + "ms" + (you && !you.alive ? " · 观战" : "")); }catch(e){}
  }

  /* ---------- 自己的场地同步 ---------- */
  function startSync(){
    stopSync();
    syncOnce(false);
    syncTimer = setInterval(function(){ if(phase === "playing") syncOnce(false); }, SYNC_MS);
  }
  function stopSync(){ if(syncTimer){ clearInterval(syncTimer); syncTimer = 0; } }
  function selfSync(dead){
    var ms = (window.Melee && Melee.state) ? (Melee.state() || {}) : {};
    var rows = [];
    try{
      for(var r = TOT - 20; r < TOT; r++){
        var line = "";
        for(var c = 0; c < COLS; c++){
          var cd = board[r][c];
          line += cd ? cd.t : ".";
        }
        rows.push(line);
      }
    }catch(e){}
    var curOut = null;
    try{ if(cur) curOut = { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y }; }catch(e){}
    var holdOut = null;
    try{ holdOut = holdType || null; }catch(e){}
    var nextOut = [];
    try{ nextOut = queue.slice(0, 5); }catch(e){}
    var atk = [];
    try{ atk = playerAtk.slice(); }catch(e){}
    return {
      id: me.id, token: me.token,
      board: rows, cur: curOut, hold: holdOut, next: nextOut,
      pieces: (typeof pieces === "number") ? pieces : 0,
      lines: (typeof lines === "number") ? lines : 0,
      atk: atk, alive: !ms.youDead && !dead
    };
  }
  function syncOnce(dead){
    if(!LIVE || !started || !me) return;
    if(!dead && phase !== "playing") return;
    var payload;
    try{ payload = selfSync(!!dead); }catch(e){ return; }
    postJson(base + "/sync", payload).catch(function(){});
  }

  /* ---------- 关页面 ---------- */
  /* 在线对局里禁用引擎的 Esc 暂停（服务器还在跑，暂停会脱节） */
  window.addEventListener("keydown", function(e){
    if(!started) return;
    if(e.code === "Escape" || e.key === "Escape"){
      e.preventDefault(); e.stopPropagation();
    }
  }, true);
  window.addEventListener("pagehide", function(){
    if(!LIVE || !me || !base) return;
    try{
      var data = JSON.stringify({ id: me.id, token: me.token });
      var sent = false;
      if(navigator.sendBeacon){
        try{ sent = navigator.sendBeacon(base + "/leave", new Blob([data], { type: "application/json" })); }catch(e){ sent = false; }
      }
      if(!sent) fetch(base + "/leave", { method: "POST", headers: { "content-type": "application/json" }, body: data, keepalive: true }).catch(function(){});
    }catch(e){}
  });

  window.Online = {
    available: function(){ return true; },
    onChange: function(fn){ onChangeCb = (typeof fn === "function") ? fn : null; },
    onState: function(fn){ window.Online.onChange(fn); },
    config: function(){ return { server: cfg.server || defaultServer(), name: cfg.name || "" }; },
    state: function(){
      var humans = 0, bots = 0;
      for(var i = 0; i < players.length; i++){
        if(!players[i].inRound) continue;
        if(players[i].bot) bots++; else humans++;
      }
      var botFill = Math.max(0, targetPlayers - humans);
      return {
        live: LIVE, joining: joining, phase: phase, round: round,
        started: started, ping: ping, lost: lost, serverGone: serverGone,
        server: base, me: me ? { id: me.id, name: me.name } : null,
        targetPlayers: targetPlayers, targetPps: targetPps,
        humans: humans, bots: bots, botFill: phase === "waiting" ? botFill : bots,
        players: players.map(function(p){
          return { id: p.id, name: p.name, bot: !!p.bot, ready: !!p.ready, inRound: !!p.inRound,
            alive: !!p.alive, place: p.place | 0, pieces: p.pieces | 0, lines: p.lines | 0 };
        }),
        you: you ? { ready: !!you.ready, inRound: !!you.inRound, alive: !!you.alive, place: you.place | 0,
          pending: (you.pending || []).length } : null,
        startAt: startAt, endAt: endAt,
        phaseLeft: startAt ? Math.max(0, startAt - (now() + clockOffset)) : 0,
        melee: (window.Melee && Melee.state) ? Melee.state() : null
      };
    },
    join: join,
    leave: leave,
    quit: quit,
    toggleReady: toggleReady,
    setTarget: setTarget,
    isOn: function(){ return LIVE; },
    isPlaying: function(){ return LIVE && started; }
  };

  /* 兼容旧探针：不再有自定义场景，只保留 state/press */
  window.OnlineTest = {
    state: function(){ return window.Online.state(); },
    join: function(server, name){
      return join(server, name, 3, 1.2);
    },
    press: function(code){
      try{
        window.dispatchEvent(new KeyboardEvent("keydown", { code: code, key: code, bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent("keyup", { code: code, key: code, bubbles: true, cancelable: true }));
      }catch(e){}
    }
  };
})();
