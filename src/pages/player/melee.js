/* ============================================================================
   3~8 人混战（玩家页新增模式）
   ----------------------------------------------------------------------------
   · 你自己 = 引擎原来的主场地（尺寸与单人模式完全一致，输入/计分/规则都不变）；
   · 其余 2~7 人 = `makeBotField()` 的独立实例（AI 用 DeepSeek-Quad：aiASimplePlan）；
   · 每块场地都走 `FieldView` 这一份渲染实现（棋盘 + HOLD + NEXT + 名字），
     名字显示在场地下方；人数太多、场地挤不下时才隐藏「其他人」的 HOLD/NEXT，
     棋盘本身永远显示。
   · 攻击（简化互打）：消行产生的攻击先抵消自己的待受攻击，剩下的随机打给一名
     存活的对手（包括你）；被顶出即淘汰，最后一个活着的获胜。
   · 先只适配电脑端完全展开的布局；移动端适配见 docs/交接 的待办。
   ========================================================================== */
(function(){
  if(typeof document === "undefined") return;

  var ON = false, STARTING = false, origStart = null;
  /* 在线混战（online.js 驱动）：场地仍是你自己的引擎主场地，对手面板来自服务器快照。
     ONLINE = 本局是在线；NET = online.js 提供的网络回调。 */
  var ONLINE = false, NET = null, ONLINE_HUD = "";
  var players = 3;                 // 含你自己
  var bots = [];                   // 每个 BOT：{ id, name, field, panel, nameEl, cv, cvHold, cvNext, ctx, m, alive, actAt, youName }
  var youDead = false, ended = false, youPlace = 0;
  /* begun = 对局真正开始（倒计时结束 / 直接开局）；false 时 BOT 一律不动作 */
  var begun = false;
  var raf = 0, lastTs = 0;
  var youNameEl = null;

  /* 面板尺寸口径：必须和 style.css 里 .mpanel / .mp-body / .mp-name 的数值一致 */
  var PANEL_PAD = 6, PANEL_GAP = 4, GRID_GAP = 8, NAME_H = 16, ATK_W = 10;

  /* 混战对手可用的 BOT（随机分配，尽量让一局里种类不同）：
     quad = DeepSeek-Quad（默认，一井四消）、h2 = Hydrogen-TSpin、zero = DeepSeek-Zero */
  var BOT_KINDS = [
    { id: "quad", label: "Quad", plan: function(st){ return (typeof aiASimplePlan === "function") ? aiASimplePlan(st) : null; } },
    { id: "h2", label: "H2", plan: function(st){ return (typeof aiHydrogenPlan === "function") ? aiHydrogenPlan(st) : null; } },
    { id: "pc", label: "PC", plan: function(st){ return (typeof aiHeliumPcPlan === "function") ? aiHeliumPcPlan(st) : null; } },
    { id: "zero", label: "Zero", plan: function(st){ return (typeof window !== "undefined" && typeof window.DeepSeekZeroPlan === "function") ? window.DeepSeekZeroPlan(st) : null; } }
  ];
  var roundKinds = [];
  function shuffleKinds(count){
    var pool = [];
    /* 先各来一个再补满：3 个 BOT 时三种都出现，更多时随机重复 */
    for(var i = 0; i < BOT_KINDS.length; i++) pool.push(BOT_KINDS[i]);
    while(pool.length < count) pool.push(BOT_KINDS[Math.floor(Math.random() * BOT_KINDS.length)]);
    for(var j = pool.length - 1; j > 0; j--){ var k = Math.floor(Math.random() * (j + 1)); var t = pool[j]; pool[j] = pool[k]; pool[k] = t; }
    return pool;
  }
  function kindFor(i){
    var k = roundKinds[i % Math.max(1, roundKinds.length)];
    return k || BOT_KINDS[0];
  }
  var MIN_FULL_CELL = 10, MIN_BOARD_CELL = 4;

  /* ---------- 异步规划（Worker） ----------
     背景：7 个 BOT 都在主线程同步规划时，同一帧里 2~4 个 BOT 一起锁块就要连做 2~4 次规划
     （实测 Zero ≈30ms、H2 ≈12ms、Quad ≈2.5ms），整帧被拖到 80~250ms —— 8 人混战卡顿的根因。
     现在按「BOT 类型 × 最多 3 个」开 Worker（每种类型的 BOT 数 >1 时并列 2~3 个，轮流用），
     规划在 Worker 里跑，主线程只收发消息。Worker 起不来 / 报错 / 超时 → 那个 Worker 上的 BOT
     回退主线程同步规划（其余照常）。
     Worker 源码由 tools/build.mjs 注入到 window.__BOT_WORKER_SRC
     （开发版是 _dev/bot-worker-src.js；分享版内联 —— file:// 下 Worker 不能加载本地文件）。 */
  var KIND_ENTRY = { quad: "aiASimplePlan", h2: "aiHydrogenPlan", pc: "aiHeliumPcPlan", zero: "DeepSeekZeroPlan" };
  var kindPools = {}, kindPoolN = {}, kindDead = {};   // kindDead 的 key = "id#池下标"
  var MAX_POOL = 3;                                    // 每种 BOT 最多几个 Worker
  function workerSrcOf(id){
    var s = (typeof window !== "undefined") ? window.__BOT_WORKER_SRC : null;
    return (s && typeof s[id] === "string" && s[id].length > 500) ? s[id] : "";
  }
  /* 预热用的空状态（棋盘 40×10 全空 + 一个 T） */
  function warmState(){
    var b = [];
    for(var r = 0; r < TOT; r++){ var row = []; for(var c = 0; c < COLS; c++) row.push(null); b.push(row); }
    return { board: b, hold: null, next: ["I", "J", "L", "O", "S"], cur: { type: "T", rot: 0, x: 3, y: 20 },
      pieces: 0, canHold: true, b2b: false, combo: -1, lines: 0, quads: 0, quadsOpp: 0,
      garbage: 0, garbageWaves: [], __side: "B", vs: true };
  }
  /* 某个 BOT 类型这一局要几个 Worker：该类型的 BOT 数，上限 MAX_POOL。
     默认 PPS 1.2 时一个就够；把 PPS 拉到 6~8 时并列几个才不会让 BOT 排队（串行上限见交接文档）。 */
  function kindPoolSize(id){
    if(kindPoolN[id]) return kindPoolN[id];
    var n = 0;
    for(var i = 0; i < roundKinds.length; i++) if(roundKinds[i].id === id) n++;
    kindPoolN[id] = Math.max(1, Math.min(MAX_POOL, n || 1));
    return kindPoolN[id];
  }
  function kindClient(kind, idx){
    var id = kind && kind.id;
    if(!id) return null;
    var key = id + "#" + (idx | 0);
    if(kindDead[key]) return null;
    var pool = kindPools[id] || (kindPools[id] = []);
    var slot = (idx | 0) % kindPoolSize(id);
    if(pool[slot]) return pool[slot].ok() ? pool[slot] : null;
    if(typeof window !== "undefined" && window.__meleeNoWorker) return null;
    if(typeof Worker === "undefined" || typeof botMakeKindClient !== "function") return null;
    var src = workerSrcOf(id), entry = KIND_ENTRY[id];
    if(!src || !entry) return null;
    var c = null;
    try{ c = botMakeKindClient(entry, src, key); }catch(e){ c = null; }
    if(!c){ kindDead[key] = true; return null; }
    pool[slot] = c;
    try{ c.request(warmState(), function(){}); }catch(e){}
    return c;
  }
  function workerClientFor(p){
    var c = kindClient(p.kind, p.wIdx);
    if(!c) return null;
    if(!c.ok()){ kindDead[p.kind.id + "#" + ((p.wIdx | 0) % kindPoolSize(p.kind.id))] = true; return null; }
    return c;
  }
  /* 计划签名：块号 + 当前块的朝向/位置。换块（锁块/出块/被垃圾抬起）后旧计划一律作废 */
  function planSigOf(F){
    return F.pieces + "|" + (F.cur ? (F.cur.type + "," + F.cur.rot + "," + F.cur.x + "," + F.cur.y) : "");
  }
  function makePlanHandler(p, sig){
    return function(acts){
      p.planPending = false;
      if(!ON || !p.alive || !p.field) return;
      var F = p.field;
      if(!F.cur || planSigOf(F) !== sig) return;
      /* null（Worker 失效/超时）→ 保持空计划，下一拍会走同步兜底 */
      F.plan = (acts && acts.length) ? acts : null;
    };
  }

  function byId(id){ return document.getElementById(id); }
  function clamp(n, a, b){ n = n | 0; return n < a ? a : (n > b ? b : n); }

  /* ---------- 建面板（其他人） ----------
     names 可选：在线混战用真人名字；不传就是 BOT-N · 类型 */
  function buildPanels(count, names){
    var grid = byId("meleeGrid");
    if(!grid) return;
    grid.innerHTML = "";
    for(var i = 0; i < count; i++){
      var panel = document.createElement("div");
      panel.className = "mpanel";
      panel.setAttribute("data-bot", String(i + 1));
      var body = document.createElement("div");
      body.className = "mp-body";
      var cvHold = document.createElement("canvas");
      cvHold.className = "mp-hold";
      var cvAtk = document.createElement("canvas");
      cvAtk.className = "mp-atk";
      var cv = document.createElement("canvas");
      cv.className = "mp-board";
      var cvNext = document.createElement("canvas");
      cvNext.className = "mp-next";
      body.appendChild(cvHold); body.appendChild(cvAtk); body.appendChild(cv); body.appendChild(cvNext);
      var kind = kindFor(i);
      /* 同一种 BOT 的第几个：用来分配 Worker 池里的槽位（同类型 BOT 均摊到多个 Worker） */
      var wIdx = 0;
      for(var bj = 0; bj < bots.length; bj++) if(bots[bj].kind.id === kind.id) wIdx++;
      var name = document.createElement("div");
      name.className = "mp-name";
      name.textContent = (names && names[i]) ? names[i] : ("BOT-" + (i + 2) + " · " + kind.label);
      panel.appendChild(body); panel.appendChild(name);
      grid.appendChild(panel);
      bots.push({
        id: i + 1, name: "BOT-" + (i + 2), kind: kind, wIdx: wIdx, panel: panel, nameEl: name,
        cv: cv, cvHold: cvHold, cvNext: cvNext, cvAtk: cvAtk, ctx: cv.getContext("2d"),
        field: null, m: null, alive: true, place: 0, actMs: 30, actAcc: 0, acts: [], seenPieces: 0, actLockMs: 0, staged: [],
        remoteId: null
      });
    }
  }
  function clearPanels(){
    var grid = byId("meleeGrid");
    if(grid) grid.innerHTML = "";
    bots = [];
  }
  /* 你的名字：挂在主场地 boardWrap 下方（不参与布局，避免改变单人尺寸） */
  function buildYouName(){
    var wrap = byId("boardWrap");
    if(!wrap || youNameEl) return;
    youNameEl = document.createElement("div");
    youNameEl.className = "mp-name mp-you-name";
    youNameEl.textContent = "你";
    wrap.appendChild(youNameEl);
  }
  function removeYouName(){
    if(youNameEl && youNameEl.parentNode) youNameEl.parentNode.removeChild(youNameEl);
    youNameEl = null;
  }

  /* ---------- 创建场地实例 ----------
     在线混战：只建一块**不推进**的引擎场地给 FieldView 画快照（重力/update 都不跑），
     对手的方块、当前块、HOLD/NEXT 全部由服务器快照灌进来。 */
  function createBots(empty){
    for(var i = 0; i < bots.length; i++){
      (function(p, idx){
        if(ONLINE){
          var F = makeBotField({
            side: "O" + (idx + 1), name: p.name, index: idx,
            gravity: false, sound: false, clearInfo: false, log: false
          });
          F.reset();
          F.hold = null;
          F.queue = [];
          p.field = F;
          p.seenPieces = 0;
          return;
        }
        var G = makeBotField({
          side: "B" + p.id,
          name: p.name,
          index: idx,          // 序列用：同序列游标 M1…M8 / 独立序列的种子盐
          gravity: true,       // 混战：按当前规则（马拉松 1 级 = 1000ms/格 + 锁定延迟）下落
          sound: false,        // 混战里其他玩家的音效不播，避免糊成一片
          clearInfo: false,    // 不写 HOLD 下方那行文字（那是 1v1 右侧专用的 DOM）
          log: false
        });
        G.onAttack = function(atk, info){
          var left = meleeCancel(p, atk);
          if(left > 0) routeAttack(p, left, info);
        };
        G.reset(!!empty);      // empty=true：倒计时期间只重置成空场，不出第一块
        p.field = G;
      })(bots[i], i);
    }
  }

  /* ---------- 攻击生效延迟（默认 500ms）----------
     每波攻击先进入「待生效」队列，到点才并进真正的攻击条（playerAtk / F.atk）：
       · 待生效期间在条上画成 50% 透明度；
       · 仍然可以被自己的消行抵消（先抵消已生效的，再抵消待生效的）；
       · 只有已生效的波才会在「0 消行落块」时被吃成垃圾行 —— 到点前不会抬。 */
  var youStaged = [];                 // 玩家：待生效攻击 [{ rows, at }]
  var ATK_DELAY_MS = 500;
  function atkDelay(){
    var v = Number(window.__meleeAtkDelay);
    return (isFinite(v) && v >= 0) ? v : ATK_DELAY_MS;
  }
  function stageYouAt(rows, delayMs, info, fromId){
    if(rows <= 0) return null;
    var st = { rows: rows, at: activeMs + Math.max(0, Number(delayMs) || 0), from: fromId || null };
    youStaged.push(st);
    /* 其他玩家把垃圾行发给自己：复现对方消行时**完全相同**的一套音效
       （消除音含 B2B 音级 / Combo 附加；B2B 镲；全消；Combo 低音）。
       info 由 makeBotField 的 F.onAttack / 在线服务器的 /clear 带过来；
       没有 info 时退化成普通消除音。 */
    try{
      if(info && info.n > 0){
        /* 兼容两种 info：旧 melee/BOT 的 { spin:{spin,mini} } 和在线服务器的 { spin:bool, mini:bool } */
        var spinArg = (info.spin && typeof info.spin === "object")
          ? info.spin : { spin: !!info.spin, mini: !!info.mini };
        sfxClear(info.n, spinArg, !!info.b2b, info.extra || 0);
        if(info.b2b) sfxCymbal();
        if(info.perfect) sfxPerfectClear();
        if(info.combo > 0) sfxCombo(info.combo);
      } else {
        sfxClear(Math.max(1, Math.min(4, rows | 0)), false, false, 0);
      }
    }catch(e){}
    /* 谁打的你：那个人的面板黄底闪 1s（在线面板用 remoteId 找） */
    try{
      var src = onlinePanelOf(fromId);
      if(src) flashHitSource(src);
    }catch(e){}
    return st;
  }
  function stageYou(rows, info){
    stageYouAt(rows, atkDelay(), info, null);
  }
  function onlinePanelOf(remoteId){
    if(!remoteId) return null;
    for(var i = 0; i < bots.length; i++) if(bots[i].remoteId === remoteId) return bots[i];
    return null;
  }
  function stageBot(p, rows){ if(rows > 0) p.staged.push({ rows: rows, at: activeMs + atkDelay() }); }
  /* 抵消待生效队列（从最老的开始），返回没抵消掉的部分。
     ids 可选：把被抵消掉的「在线待生效波 id」收集起来（服务器按 id 撤回）。 */
  function cancelStaged(list, atk, ids){
    while(atk > 0 && list.length){
      if(atk >= list[0].rows){
        atk -= list[0].rows;
        if(ids && list[0].id) ids.push(list[0].id);
        list.shift();
      }
      else { list[0].rows -= atk; atk = 0; }
    }
    return atk;
  }
  /* target = "you" 或 BOT 面板对象：先抵消已生效的，再抵消待生效的 */
  function meleeCancel(target, atk, ids){
    var active = (target === "you") ? playerAtk : target.field.atk;
    var staged = (target === "you") ? youStaged : target.staged;
    var left = cancelAtk(active, atk);
    if(left > 0) left = cancelStaged(staged, left, ids);
    return left;
  }
  /* 到点：待生效 → 真攻击条（顺序保持「先到先生效」） */
  function matureStaged(){
    while(youStaged.length && youStaged[0].at <= activeMs) playerAtk.push(youStaged.shift().rows);
    for(var i = 0; i < bots.length; i++){
      var p = bots[i];
      if(!p.field) continue;
      while(p.staged.length && p.staged[0].at <= activeMs) p.field.atk.push(p.staged.shift().rows);
    }
  }

  /* ---------- 攻击路由：随机打给一名存活对手 ---------- */
  function aliveTargets(from){
    var out = [];
    if(!youDead && from !== "you") out.push("you");
    for(var i = 0; i < bots.length; i++) if(bots[i].alive && bots[i] !== from) out.push(bots[i]);
    return out;
  }
  /* ---------- 受击来源高亮（黄色背景 1000ms） ----------
     混战的攻击是随机送给某名对手的，只看攻击条不知道「这波是谁打我的」。
     谁把垃圾行打到我身上，就把谁的面板闪黄 1s（只高亮打你的那个人；
     你自己打出去的不闪，避免每次攻击都糊满屏）。 */
  var SRC_FLASH_MS = 1000;
  function flashHitSource(from){
    if(!from || from === "you") return;
    var panel = from.panel;
    if(!panel) return;
    panel.classList.add("src-hit");
    if(from.srcTimer) clearTimeout(from.srcTimer);
    from.srcTimer = setTimeout(function(){
      from.srcTimer = 0;
      try{ panel.classList.remove("src-hit"); }catch(e){}
    }, SRC_FLASH_MS);
  }
  function routeAttack(from, atk, info){
    var t = aliveTargets(from);
    if(!t.length || atk <= 0) return;
    var pick = t[Math.floor(Math.random() * t.length)];
    /* 进入「待生效」队列：默认 500ms 后才真正进攻击条（期间可被抵消、不抬垃圾） */
    if(pick === "you"){ stageYou(atk, info); flashHitSource(from); }
    else stageBot(pick, atk);
  }
  /* 玩家的攻击：先抵消自己的待受，再随机送给一名存活对手（覆盖引擎的 1v1 结算） */
  var origResolveAttack = null;
  function installAttackHooks(){
    if(origResolveAttack) return;
    origResolveAttack = resolveAttack;
    resolveAttack = function(own, other, atk){
      if(!ON) return origResolveAttack(own, other, atk);
      if(ONLINE){
        /* 在线：攻击的抵消/路由在服务器（relay-server）上结算，本地只报「这一拍」
           和本地已抵消多少；来击音效的 info 由 engine.js 的 __lastAtkInfo 带出来。
           activeCanceled = 已生效攻击条被抵消的行（服务器没有这一份，不需要知道）；
           pendingCanceled = 待生效波被抵消的行（服务器按 id / 行数撤回）。 */
        var activeBefore = 0;
        try{ activeBefore = atkTotal(playerAtk); }catch(e){ activeBefore = 0; }
        var ids = [];
        var left = meleeCancel("you", atk, ids);
        var activeCanceled = Math.min(atk, activeBefore);
        var pendingCanceled = Math.max(0, atk - activeCanceled - left);
        markCancelled(ids);
        if(NET && NET.clear){
          try{ NET.clear(atk | 0, left | 0, window.__lastAtkInfo || null, ids, pendingCanceled | 0); }catch(e){}
        }
        return;
      }
      /* 待生效的波也能抵消（先已生效、再待生效）；剩下的随机打给存活对手 */
      var left2 = meleeCancel("you", atk);
      if(left2 > 0) routeAttack("you", left2);
    };
  }
  function restoreAttackHooks(){
    if(!origResolveAttack) return;
    resolveAttack = origResolveAttack;
    origResolveAttack = null;
  }

  /* ---------- 每帧：推进所有 BOT（落块 / 消行 / 吃垃圾） ----------
     BOT 速度用 PPS（块/秒）控制：每放下一块，算这一局的「平均 PPS」，
     超过目标就把它「下一块的输入」往后推（不推迟出块 / 消行动画）。
     目标 PPS：开始界面「块/秒」输入框（默认 1.2，可 0.2~8）；
     window.__meleePps 可覆盖（调试/测试用）。 */
  var activeMs = 0;               // 混战实际进行的时间（暂停不计）
  var PPS_DEFAULT = 1.2, PPS_STORE = "blockfall.melee.pps";
  function readPps(){
    var inp = byId("ovMeleePps");
    var v = inp ? parseFloat(inp.value) : NaN;
    if(!isFinite(v) || v <= 0) v = PPS_DEFAULT;
    return Math.max(0.2, Math.min(8, v));
  }
  function targetPps(){
    var v = (typeof window !== "undefined" && Number(window.__meleePps));
    if(isFinite(v) && v > 0.1) return v;   // 调试/测试覆盖
    return readPps();
  }
  function stepBots(dt){
    if(!begun) return;             // 倒计时期间 BOT 一律不动作（不抢跑、不吃块）
    activeMs += dt;
    matureStaged();                 // 到点的待生效攻击 → 真攻击条（可以抵消 / 会被吃）
    if(ONLINE){
      /* 在线：别的玩家由各自的引擎推进，服务器只转发快照；这里只保留自己的
         待生效攻击计时（matureStaged）和给 online.js 的 tick 钩子。 */
      if(NET && NET.tick){ try{ NET.tick(dt, activeMs); }catch(e){} }
      return;
    }
    var pps = targetPps();
    var elapsed = Math.max(0.001, activeMs / 1000);
    for(var i = 0; i < bots.length; i++){
      var p = bots[i], F = p.field;
      if(!p.alive || !F) continue;
      /* 场地推进（消行动画 / 塌陷 / 出块间隔 / 出块）永远照常，不受 PPS 节流影响 */
      F.update(dt);
      if(F.dead){ eliminate(p); continue; }
      /* 刚放下一块 → 用「平均 PPS」算下一块允许开始输入的时间 */
      if(F.pieces !== p.seenPieces){
        p.seenPieces = F.pieces;
        var avg = F.pieces / elapsed;
        if(avg > pps) p.actLockMs = activeMs + Math.max(0, (F.pieces / pps - elapsed) * 1000);
      }
      if(activeMs < p.actLockMs) continue;       // 只延迟输入；出块/消行照常
      if(F.clearing || F.spawnWait !== null || !F.cur){ p.actAcc = 0; continue; }
      /* 动作节拍：所有动作（含 soft）统一 30ms，不再区分软降。
         用「时间累加 + 本帧补做」调度，而不是一帧只做一个动作：
         60fps 下一帧 16.7ms，单动作/帧会把 30ms 量化成 ~33ms（看起来没生效）。 */
      p.actAcc += dt;
      var guard = 0;
      while(p.actAcc >= p.actMs && guard++ < 16){
        if(!p.alive || !F.cur || F.clearing || F.spawnWait !== null){ p.actAcc = 0; break; }
        p.actAcc -= p.actMs;
        if(!F.plan || !F.plan.length){
          /* ① 有 Worker 就先问 Worker：本拍不动，等回包（回调里校验是不是同一块）。
             这样 7 个 BOT 同时锁块时，主线程只是发 7 条消息，不再一次性做 7 次规划。 */
          var wc = workerClientFor(p);
          if(wc){
            var sig = planSigOf(F);
            if(p.planPending && p.planSig === sig){ p.actAcc = 0; break; }  // 还在等这一块的计划
            if(p.planPending) p.planPending = false;                       // 旧请求已作废（回调会自己丢）
            p.planPending = true; p.planSig = sig;
            var queued = false;
            try{
              queued = wc.request(F.toState(), makePlanHandler(p, sig));
            }catch(e){ queued = false; }
            if(queued){ p.actAcc = 0; break; }   // 等 Worker，本帧不动作
            p.planPending = false;               // 没发出去 → 落到下面的同步规划
          }
          /* ② 回退：主线程同步规划（Worker 不可用 / 构造失败 / 超时后走这里） */
          var plan = null;
          try{ plan = p.kind.plan(F.toState()); }catch(e){ plan = null; }
          /* 选中的 BOT 不可用/规划失败 → 退回 DeepSeek-Quad */
          if((!plan || !plan.length) && p.kind.id !== "quad"){
            try{ plan = (typeof aiASimplePlan === "function") ? aiASimplePlan(F.toState()) : null; }catch(e){ plan = null; }
          }
          F.plan = (plan && plan.length) ? plan : ["hard"];
        }
        var act = F.shiftPlan() || "hard";
        p.actMs = 30;
        applyAct(F, act);
        p.acts.push({ t: Math.round(activeMs), act: act });
        if(p.acts.length > 80) p.acts.shift();
        if(!F.cur){ p.actAcc = 0; break; }   // 硬降锁定：本帧剩余时间不带入下一块
      }
    }
  }
  function applyAct(F, act){
    switch(act){
      case "left": F.move(-1); break;
      case "right": F.move(1); break;
      case "cw": F.rotate(1); break;
      case "ccw": F.rotate(-1); break;
      case "180": case "flip": F.rotate180(); break;
      case "soft": F.drop(); break;
      case "hard": F.hardDrop(); break;
      case "hold": F.holdPiece(); break;
    }
  }
  function eliminate(p){
    if(!p.alive) return;
    p.alive = false;
    p.deadDrawn = false;            // 让 drawPanel 重新画一次出局覆盖层（之后不再每帧重画）
    /* 名次 = 死的时候还活着的人数 + 1（你 + 其余存活 BOT） */
    var aliveAfter = (youDead ? 0 : 1) + bots.filter(function(b){ return b.alive; }).length;
    p.place = aliveAfter + 1;
    p.panel.classList.add("out");
    p.nameEl.textContent = p.name + " · " + p.kind.label + " · 第 " + p.place + " 名";
    var aliveBots = bots.filter(function(b){ return b.alive; }).length;
    if(!aliveBots){
      /* 所有 BOT 都死了：你第 1 名 */
      youPlace = 1;
      if(youNameEl){ youNameEl.textContent = "你 · 第 1 名"; youNameEl.classList.add("out"); }
      meleeEnd(true);
    } else if(youDead && aliveBots === 1){
      /* 你已出局、只剩最后一个 BOT：整场对局结束 */
      meleeEnd(false);
    }
  }

  /* ---------- 绘制：全部走 FieldView（和主场地同一份实现） ---------- */
  function drawPanel(p){
    if(!p.field || !p.m) return;
    /* 已出局：场地不再变化，出局覆盖层画一次就够（每帧 fillText 大号中文会白耗；
       第一次在 canvas 上画中文还会触发字体加载，见 initUi 里的预热）。 */
    if(!p.alive && p.deadDrawn) return;
    var F = p.field;
    var gy = null;
    if(F.cur){ gy = F.cur.y; while(F.fits(F.cur.type, F.cur.rot, F.cur.x, gy + 1)) gy++; }
    FieldView.drawStack(p.ctx, p.m, {
      board: F.board, clearing: F.clearing, clearAcc: F.clearAcc,
      cur: F.cur, ghostY: gy, alpha: 1, tintRows: TOP_TINT
    }, FIELD_THEMES.bot);
    /* 攻击条：始终画（空的时候也有一条暗底）；待生效的波画 50% 透明度 */
    if(p.cvAtk){
      var rows = [], alphas = [];
      for(var i = 0; i < F.atk.length; i++){ rows.push(F.atk[i]); alphas.push(1); }
      for(var j = 0; j < p.staged.length; j++){ rows.push(p.staged[j].rows); alphas.push(0.5); }
      if(F.garbagePending > 0){ rows.push(F.garbagePending); alphas.push(1); }
      drawAtkBar(p.cvAtk, rows, {
        cell: p.m.cell, dpr: p.m.dpr, fieldRows: p.fieldRows || VIS_ROWS, position: false, alphas: alphas
      });
    }
    if(p.holdCtx || p.nextCtx){
      /* 混战面板每帧重画：HOLD / NEXT 的画布必须自己清，否则新块会叠在旧图上
         （1v1 的 drawMini 是「签名不变就不重画」，那边不需要每帧清）。 */
      if(p.holdCtx && p.cvHold){
        p.holdCtx.clearRect(0, 0, p.cvHold.width, p.cvHold.height);
        p.cvHold.style.opacity = F.canHold ? "" : "0.35";
      }
      if(p.nextCtx && p.cvNext) p.nextCtx.clearRect(0, 0, p.cvNext.width, p.cvNext.height);
      FieldView.drawMini(p.holdCtx, p.nextCtx, p.lay,
        { hold: F.hold, canHold: F.canHold, queue: F.queue, queueEnd: F.queueEnd }, p.m.dpr);
    }
    /* 已经被顶出：在场地中央盖一层，标出最终名次 */
    if(!p.alive && p.place){
      var w = p.cv.width, h = p.cv.height;
      p.ctx.save();
      p.ctx.fillStyle = "rgba(5,8,16,.62)";
      p.ctx.fillRect(0, 0, w, h);
      p.ctx.textAlign = "center"; p.ctx.textBaseline = "middle";
      p.ctx.fillStyle = "rgba(230,236,255,.95)";
      p.ctx.font = "600 " + Math.round(w / 7) + "px system-ui, 'Microsoft YaHei', sans-serif";
      p.ctx.fillText("第 " + p.place + " 名", w / 2, h / 2);
      p.ctx.restore();
      p.deadDrawn = true;            // 覆盖层画完这一次就够了（下次 drawPanel 直接 return）
    }
  }
  function drawAll(){
    for(var i = 0; i < bots.length; i++) drawPanel(bots[i]);
  }

  /* ---------- 布局：你的场地保持单人尺寸，其余人排在右侧网格 ----------
     规则（2026-12-11）：
       · 对手面板**最多 2 行**（列数从 ceil(n/2) 起，永远不出现第 3 行，避免 8 人时最下面
         那块被裁掉）；
       · 只有「带 HOLD/NEXT 的完整面板」放不下时才退化到「只留棋盘」，此时 HOLD 和 NEXT
         **同时隐藏**（不会出现只藏一个的中间态）；
       · 高度预算把面板内边距 + 名字 + body/名字之间的 gap 全部算进去，dev 向下取整，
         保证面板内容 ≤ 行高，不再出现「最后一行露一半」。 */
  function layoutBots(){
    var wrap = byId("meleeWrap"), grid = byId("meleeGrid");
    if(!wrap || !grid || !bots.length) return;
    var cw = wrap.clientWidth, ch = wrap.clientHeight;
    if(!(cw > 40) || !(ch > 60)) return;
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    var n = bots.length;
    var highest = PANEL_PAD * 2 + NAME_H + PANEL_GAP;   // 面板除棋盘外的固定高度
    var best = null, bestFull = null, bestBoard = null;
    for(var cols = 1; cols <= n; cols++){
      var rows = Math.ceil(n / cols);
      if(rows > 2) continue;                            // 最多 2 行
      var pw = (cw - GRID_GAP * (cols - 1)) / cols;
      var ph = (ch - GRID_GAP * (rows - 1)) / rows;
      if(pw < 60 || ph < 90) continue;
      /* full = 带 HOLD/NEXT；board = 只留棋盘（只有 full 挤不下时才允许用）。
         攻击条始终显示，所以宽度预算里固定留 ATK_W。 */
      var cellFull = Math.min((pw - (PANEL_PAD * 2 + PANEL_GAP * 2 + ATK_W)) / 19,
                              (ph - highest) / VIS_ROWS);
      var cellBoard = Math.min((pw - (PANEL_PAD * 2 + ATK_W)) / 10,
                               (ph - highest) / VIS_ROWS);
      if(cellFull >= MIN_FULL_CELL && (!bestFull || cellFull > bestFull.cell + 0.01)){
        bestFull = { cols: cols, rows: rows, cell: cellFull, tier: "full", pw: pw, ph: ph };
      }
      if(cellBoard >= MIN_BOARD_CELL && (!bestBoard || cellBoard > bestBoard.cell + 0.01)){
        bestBoard = { cols: cols, rows: rows, cell: cellBoard, tier: "board", pw: pw, ph: ph };
      }
    }
    best = bestFull || bestBoard;
    if(!best){
      /* 兜底：仍然保证最多 2 行 */
      var fbRows = Math.min(2, n);
      var fbCols = Math.ceil(n / fbRows) || 1;
      best = { cols: fbCols, rows: fbRows, cell: MIN_BOARD_CELL, tier: "board", pw: cw / fbCols, ph: ch / fbRows };
    }
    grid.style.gridTemplateColumns = "repeat(" + best.cols + ", minmax(0,1fr))";
    grid.style.gridTemplateRows = "repeat(" + best.rows + ", minmax(0,1fr))";
    grid.style.gap = GRID_GAP + "px";
    var cell = best.cell;
    /* 向下取整到偶数设备像素：保证 cellCss*行数 ≤ 预算，面板不会顶出行高 */
    var dev = 2 * Math.max(2, Math.floor(cell * dpr / 2));
    var cellCss = dev / dpr;
    var boardRows = (typeof fieldRowsNow === "function") ? fieldRowsNow() : VIS_ROWS;
    var boardW = dev * COLS, boardH = dev * boardRows;
    var lay = FieldView.miniLayout(cellCss, 5, false, { holdPadRows: 0.5, nextPadTopRows: 0.5 });
    var holdW = Math.round(lay.cssW * dpr), holdH = Math.round(lay.holdBoxH * dpr);
    var nextW = Math.round(lay.nextW * dpr), nextH = Math.round(lay.nextH * dpr);
    for(var i = 0; i < bots.length; i++){
      var p = bots[i];
      var full = best.tier === "full";
      p.panel.classList.toggle("compact", !full);
      /* HOLD / NEXT 要么都显示、要么都隐藏：显式设置 display，别只靠 CSS 类（避免只藏一个） */
      p.cvHold.style.display = full ? "block" : "none";
      p.cvNext.style.display = full ? "block" : "none";
      p.cv.width = boardW; p.cv.height = boardH;
      p.cv.style.width = (boardW / dpr) + "px"; p.cv.style.height = (boardH / dpr) + "px";
      if(full){
        p.cvHold.width = holdW; p.cvHold.height = holdH;
        p.cvHold.style.width = (holdW / dpr) + "px"; p.cvHold.style.height = (holdH / dpr) + "px";
        p.cvNext.width = nextW; p.cvNext.height = nextH;
        p.cvNext.style.width = (nextW / dpr) + "px"; p.cvNext.style.height = (nextH / dpr) + "px";
        p.holdCtx = p.cvHold.getContext("2d");
        p.nextCtx = p.cvNext.getContext("2d");
      } else {
        p.holdCtx = null; p.nextCtx = null;
      }
      p.lay = lay;
      p.m = FieldView.metrics(cellCss, dpr, (typeof FIELD_TOP_ROW === "number") ? FIELD_TOP_ROW : 19.5);
      p.fieldRows = boardRows;
      p.deadDrawn = false;           // 画布尺寸变了（重设 width 会清空），出局覆盖层要重画一次
      /* 攻击条始终显示：这里先画一次空条把画布尺寸定下来（之后每帧在 drawPanel 里重画） */
      if(p.cvAtk){
        p.cvAtk.style.marginTop = "0px";
        drawAtkBar(p.cvAtk, [], { cell: cellCss, dpr: dpr, fieldRows: boardRows, position: false });
      }
    }
    drawAll();
  }

  /* ---------- 主循环 ---------- */
  function frame(ts){
    if(!ON) return;
    raf = requestAnimationFrame(frame);
    var dt = lastTs ? Math.min(50, ts - lastTs) : 16;
    lastTs = ts;
    /* 自己出局后（引擎 over=true / running=false）仍要让 BOT 继续打到整场结束 */
    if(!paused && !ended && (running || youDead)) stepBots(dt);
    drawAll();
  }
  function startLoop(){
    if(raf) cancelAnimationFrame(raf);
    lastTs = 0;
    raf = requestAnimationFrame(frame);
  }

  /* ---------- 结算 ---------- */
  function meleeEnd(playerWon){
    if(!ON || ended) return;
    ended = true;
    var place = playerWon ? 1 : (youPlace || 1);
    over = true; running = false; cur = null;
    try{ clearInputState(); }catch(e){}
    try{
      showOverlay(playerWon ? "你赢了" : "你被顶出",
        "混战 " + players + " 人 · 第 " + place + " 名 · 落块 " + pieces + " · 消行 " + lines,
        "再来一局", "resume");
    }catch(e){}
    try{ bgmEndMusic(); }catch(e){}
    try{ beep(playerWon ? 880 : 90, playerWon ? .22 : .35, playerWon ? "triangle" : "sawtooth", .06); }catch(e){}
  }
  /* 自己出局：场地变灰（和 BOT 面板 .out 同一套视觉），中间用 DOM 叠「第 N 名」，
     这样文字不会被画布的灰度和半透明一起压暗。 */
  function showYouPlace(place){
    try{
      var wrap = byId("boardWrap");
      if(!wrap) return;
      wrap.classList.add("you-out");
      document.body.classList.add("you-out");
      var rk = byId("meleeYouRank");
      if(!rk){
        rk = document.createElement("div");
        rk.id = "meleeYouRank";
        wrap.appendChild(rk);
      }
      rk.textContent = "第 " + place + " 名";
    }catch(e){}
  }
  function hideYouPlace(){
    try{
      var wrap = byId("boardWrap");
      if(wrap) wrap.classList.remove("you-out");
      document.body.classList.remove("you-out");
      var rk = byId("meleeYouRank");
      if(rk && rk.parentNode) rk.parentNode.removeChild(rk);
    }catch(e){}
  }
  function onPlayerDead(){
    if(!ON || youDead) return;
    youDead = true;
    /* 停掉自己的场地（引擎的 finishVersus 被我们接管，over/running 要自己置位），
       但**不结算**：其他玩家继续打到整场结束（frame 里用 youDead 放行） */
    over = true; running = false; cur = null;
    try{ clearInputState(); }catch(e){}
    youStaged.length = 0;                 // 已经出局，待生效的来击作废
    if(ONLINE){
      /* 在线：名次以服务器为准（online.js 拿到 place 后调 applyYourPlace），
         先只停掉场地 + 通知服务器「我出局了」。 */
      if(NET && NET.dead){ try{ NET.dead(); }catch(e){} }
      return;
    }
    var aliveBots = bots.filter(function(b){ return b.alive; }).length;
    youPlace = aliveBots + 1;
    if(youNameEl){ youNameEl.textContent = "你 · 第 " + youPlace + " 名"; youNameEl.classList.add("out"); }
    showYouPlace(youPlace);
    /* 自己失败后不立刻结算：让 BOT 继续打，等整场对局只剩最后一人时再结束 */
    if(aliveBots <= 1) meleeEnd(false);
  }

  /* ---------- 进入 / 离开 ----------
     混战和在线混战共用这一个入口：opts.online=true 时只换「玩家数据源」——
     布局 / 面板 / FieldView / 攻击条 / 待生效队列 / 引擎启动全部走同一条路径。
     opts.countdown=true（离线开局 / 重开）：复用引擎的 start(true)+runCountdown：
     先 reset 成空场并把对手面板建好，倒计时结束才统一出第一块（玩家用引擎的
     spawnFirstAfterCountdown，BOT 用同一套 FieldView/BOT 实例）。 */
  function enter(n, opts){
    opts = opts || {};
    var online = !!opts.online;
    var withCountdown = !online && !!opts.countdown;
    var remotes = online ? (opts.remotes || []) : null;
    leave();
    ONLINE = online;
    NET = online ? (opts.net || null) : null;
    players = online ? clamp(remotes.length + 1, 1, 8) : clamp(n, 3, 8);
    ON = true; STARTING = true; ended = false; youDead = false; youPlace = 0;
    begun = false;
    activeMs = 0;
    youStaged = [];
    cancelledWaves = {};
    knownWaves = {};
    ONLINE_HUD = online ? ("在线混战 " + players + " 人") : "";
    window.__melee = players;
    if(online) window.__meleeOnline = true;
    try{ pickMode("versus"); }catch(e){}
    STARTING = false;
    document.body.classList.add("melee");
    if(online) document.body.classList.add("melee-online");
    installAttackHooks();
    if(online){
      roundKinds = [];
      kindPoolN = {};
      buildPanels(remotes.length, remotes.map(function(r){ return r.name; }));
      for(var i = 0; i < bots.length; i++) bots[i].remoteId = remotes[i] ? remotes[i].id : null;
      buildYouName();
      if(youNameEl) youNameEl.textContent = "你 · " + (opts.name || "");
    }else{
      roundKinds = shuffleKinds(players - 1);   // 随机分配不同 BOT（尽量一局里种类不同）
      /* 池大小按这一局的人数重算；已建好的 Worker 复用（kindPools 不清），省掉每局重新编译 */
      kindPoolN = {};
      buildPanels(players - 1);
      buildYouName();
    }
    /* 倒计时开局：先把对手实例建好（空场、队列已填）再启动引擎，
       这样倒计时期间看到的是「空场地 + 空对手面板」，不是上一局的残局。 */
    createBots(withCountdown);
    try{
      if(withCountdown) origStart(true);   // start(true) = reset 成空场 + running=true，但不出第一块
      else origStart();
    }catch(e){ try{ console.warn("melee start", e); }catch(_){} }
    if(online){
      applyRemotes._ids = remotes.map(function(r){ return r.id; }).join(",");
    }else{
      /* 这一局用到的 Worker 先建好 + 预热（编译/预热都在 Worker 线程里，不占主线程） */
      try{ for(var wk = 0; wk < bots.length; wk++) kindClient(bots[wk].kind, bots[wk].wIdx); }catch(e){}
    }
    layoutBots();
    if(online) applyRemotes(remotes);
    if(withCountdown){
      try{
        runCountdown(beginOffline, "混战", { keepRunning: true });
      }catch(e){
        try{ beginOffline(); }catch(_){}
      }
    }else{
      begun = true;
      if(!online) paceBotStart();   // 直接开局（自测 / 回归）：BOT 第一块也按 PPS 排；在线场地由快照驱动，不在此出块
    }
    startLoop();
    try{ updateHud(); }catch(e){}
    publishState();
  }
  /* 倒计时结束：玩家第一块复用引擎的 spawnFirstAfterCountdown；BOT 同时出第一块。
     第一块也按目标 PPS 排（首块抢跑修复）：所有 BOT 的第一次输入至少等 1/PPS。 */
  function beginOffline(){
    if(!ON) return;
    begun = true;
    activeMs = 0;
    try{ spawnFirstAfterCountdown(); }catch(e){}
    paceBotStart();
    try{ layoutBots(); }catch(e){}
    drawAll();
    try{ updateHud(); }catch(e){}
    publishState();
  }
  function paceBotStart(){
    var pps = targetPps();
    var lock = (pps > 0) ? (1000 / pps) : 0;
    for(var i = 0; i < bots.length; i++){
      var p = bots[i], F = p.field;
      if(!F) continue;
      try{ if(!F.cur && !F.dead) F.spawn(); }catch(e){}
      p.seenPieces = F.pieces;
      p.actLockMs = activeMs + lock;
      p.actAcc = 0;
      p.planPending = false;
      p.planSig = "";
      p.acts = [];
    }
  }

  /* ---------- 在线混战（player/online.js 调用） ----------
     自己的场地仍然是引擎主场地（输入/重力/锁定/渲染/音效全复用），
     其他玩家是「只用 FieldView 画快照」的静默场地；攻击的 500ms 待生效队列
     继续用上面这套 youStaged / playerAtk。 */
  var cancelledWaves = {};            // 在线：本地已抵消的待生效波 id -> 过期 activeMs
  var knownWaves = {};                // 在线：已经 stage 过的波 id（服务器晚一拍移除时不要重复加）
  function markCancelled(ids){
    if(!ids || !ids.length) return;
    for(var i = 0; i < ids.length; i++) cancelledWaves[ids[i]] = activeMs + 2000;
  }
  function publishState(){
    window.__meleeBots = bots;      // 调试/自测出口（只读引用）
    window.__meleeStageYou = stageYou;  // 调试/自测：模拟「有人给你发垃圾行」
    window.__meleeState = function(){
      return {
        on: ON, online: ONLINE, players: players, ended: ended, youDead: youDead, youPlace: youPlace,
        begun: begun, countdown: (typeof countdownActive === "boolean") ? countdownActive : null,
        pps: targetPps(),
        alive: bots.filter(function(b){ return b.alive; }).length,
        staged: youStaged.length,
        bots: bots.map(function(b){ return { name: b.name, remoteId: b.remoteId, kind: b.kind.id, label: b.kind.label,
          alive: b.alive, place: b.place, pieces: b.field ? b.field.pieces : -1,
          dead: b.field ? b.field.dead : null, tier: b.panel.className }; })
      };
    };
  }
  /* 把 20 行服务器棋盘灌进一块引擎场地（写成 TOT 行方块矩阵；同色连通块共用一个 id） */
  function setRemoteBoard(F, rows){
    var r, c;
    for(r = 0; r < TOT; r++) for(c = 0; c < COLS; c++) F.board[r][c] = 0;
    var ch = function(rr, cc){
      var line = (rows && rows[rr]) || "";
      var x = line.charAt(cc);
      return (x && x !== ".") ? x : "";
    };
    var tag = [], comp = 0;
    for(r = 0; r < 20; r++){ var row = []; for(c = 0; c < COLS; c++) row.push(0); tag.push(row); }
    for(r = 0; r < 20; r++) for(c = 0; c < COLS; c++){
      if(tag[r][c] || !ch(r, c)) continue;
      var t = ch(r, c);
      comp++;
      tag[r][c] = comp;
      var stack = [[r, c]];
      while(stack.length){
        var q = stack.pop();
        var nb = [[q[0] + 1, q[1]], [q[0] - 1, q[1]], [q[0], q[1] + 1], [q[0], q[1] - 1]];
        for(var k = 0; k < 4; k++){
          var nr = nb[k][0], nc = nb[k][1];
          if(nr < 0 || nr >= 20 || nc < 0 || nc >= COLS || tag[nr][nc] || ch(nr, nc) !== t) continue;
          tag[nr][nc] = comp;
          stack.push([nr, nc]);
        }
      }
    }
    var off = TOT - 20;
    for(r = 0; r < 20; r++) for(c = 0; c < COLS; c++){
      var t2 = ch(r, c);
      if(t2) F.board[off + r][c] = { t: t2, id: tag[r][c] };
    }
  }
  function applyRemote(p, r){
    if(!p || !r) return;
    p.alive = !!r.alive;
    p.place = r.place | 0;
    p.name = r.name;
    /* 在线：名次/存活状态可能比死亡晚到 → 允许出局覆盖层重画一次 */
    if(!p.alive) p.deadDrawn = false;
    p.nameEl.textContent = r.name + (p.alive ? "" : (p.place ? (" · 第 " + p.place + " 名") : " · 出局"));
    p.panel.classList.toggle("out", !p.alive);
    var F = p.field;
    if(!F) return;
    setRemoteBoard(F, r.board);
    F.cur = r.cur ? { type: r.cur.type, rot: r.cur.rot | 0, x: r.cur.x | 0, y: r.cur.y | 0 } : null;
    F.hold = r.hold || null;
    F.queue = Array.isArray(r.next) ? r.next.slice() : [];
    F.queueEnd = [];
    F.canHold = true;
    F.pieces = r.pieces | 0;
    F.lines = r.lines | 0;
    F.atk = Array.isArray(r.atk) ? r.atk.slice() : [];
    F.garbagePending = 0;
    F.clearing = null;
    F.clearAcc = 0;
    F.dead = !p.alive;
    p.seenPieces = F.pieces;
  }
  function applyRemotes(list){
    if(!ONLINE || !ON) return;
    list = list || [];
    var ids = list.map(function(p){ return p.id; }).join(",");
    if(ids !== applyRemotes._ids){
      applyRemotes._ids = ids;
      clearPanels();
      buildPanels(list.length, list.map(function(p){ return p.name; }));
      for(var i = 0; i < bots.length; i++) bots[i].remoteId = list[i] ? list[i].id : null;
      createBots();
      layoutBots();
    }
    players = list.length + 1;
    window.__melee = players;
    for(var j = 0; j < bots.length && j < list.length; j++) applyRemote(bots[j], list[j]);
  }
  /* 服务器 pending → 本地待生效波：按 id 对齐（撤回的删、新的加、行数更新） */
  function applyPending(list, serverNow){
    if(!ONLINE || !ON) return;
    list = list || [];
    var byId = {}, i;
    for(i = 0; i < list.length; i++) byId[list[i].id] = list[i];
    for(i = youStaged.length - 1; i >= 0; i--){
      var st0 = youStaged[i];
      if(st0.id && !byId[st0.id]) youStaged.splice(i, 1);
    }
    for(i = 0; i < list.length; i++){
      var w = list[i];
      if(!w || w.rows <= 0) continue;
      var now = typeof serverNow === "number" ? serverNow : Date.now();
      var delay = Math.max(0, (Number(w.activeAt) || 0) - now);
      var found = null;
      for(var j = 0; j < youStaged.length; j++) if(youStaged[j].id === w.id){ found = youStaged[j]; break; }
      if(cancelledWaves[w.id] && cancelledWaves[w.id] > activeMs) continue;   // 本地刚抵消，等服务器撤回
      if(found){
        found.rows = w.rows;
        found.at = activeMs + delay;
      }else if(knownWaves[w.id]){
        /* 已经 stage 过、现在不在 youStaged：说明已到点成熟（服务器移除 pending 比
           客户端成熟晚一拍）。不要再加一遍，否则同一波攻击会被算两次。 */
        continue;
      }else{
        var added = stageYouAt(w.rows, delay, w.info, w.from);
        if(added){ added.id = w.id; knownWaves[w.id] = 1; }
      }
    }
    /* 清掉过期的「已抵消」记录 */
    for(var k in cancelledWaves) if(cancelledWaves[k] < activeMs) delete cancelledWaves[k];
  }
  function applyYourPlace(place, alive){
    if(!ONLINE) return;
    youPlace = place | 0;
    if(!youPlace) return;
    if(youNameEl){
      youNameEl.textContent = "你 · 第 " + youPlace + " 名";
      if(!alive) youNameEl.classList.add("out");
    }
    if(!alive) showYouPlace(youPlace);
  }
  function freezeOnline(){
    if(!ONLINE) return;
    ended = true;
    over = true; running = false; cur = null;
    try{ clearInputState(); }catch(e){}
  }
  function onlineState(){
    return {
      online: ONLINE, on: ON, players: players, activeMs: activeMs, youDead: youDead, youPlace: youPlace,
      atk: playerAtk.slice(),
      staged: youStaged.map(function(w){ return { id: w.id, rows: w.rows, left: Math.max(0, Math.round(w.at + 0 - activeMs)) }; }),
      remotes: bots.map(function(b){ return { remoteId: b.remoteId, name: b.name, alive: b.alive, place: b.place,
        pieces: b.field ? b.field.pieces : -1 }; })
    };
  }
  function leave(){
    if(!ON) return;
    ON = false;
    begun = false;
    ONLINE = false;
    NET = null;
    ONLINE_HUD = "";
    window.__meleeOnline = false;
    cancelledWaves = {};
    knownWaves = {};
    if(raf){ cancelAnimationFrame(raf); raf = 0; }
    restoreAttackHooks();
    document.body.classList.remove("melee", "melee-online");
    removeYouName();
    hideYouPlace();
    clearPanels();
    youStaged = [];
    window.__melee = false;
    bots = [];
  }

  /* ---------- 模式按钮 / 人数选择 ---------- */
  function readCount(){
    var sel = byId("ovMeleeCount");
    return sel ? clamp(parseInt(sel.value, 10) || 4, 3, 8) : 4;
  }
  function initUi(){
    var btn = byId("ovModeMelee");
    if(btn) btn.addEventListener("click", function(){
      try{ beep(660, .05, "triangle", .04); }catch(e){}
      enter(readCount(), { countdown: true });
    });
    /* 「块/秒」输入：开局面板里设置，记到 localStorage；改了立刻生效（下一拍 stepBots 读） */
    var ppsInp = byId("ovMeleePps");
    if(ppsInp){
      try{
        var saved = parseFloat(localStorage.getItem(PPS_STORE));
        if(isFinite(saved) && saved > 0) ppsInp.value = String(Math.max(0.2, Math.min(8, saved)));
      }catch(e){}
      ppsInp.addEventListener("change", function(){
        ppsInp.value = String(readPps());
        try{ localStorage.setItem(PPS_STORE, ppsInp.value); }catch(e){}
        if(ON) updateHud();
      });
    }
    /* 其它模式按钮 / 重开按钮被点 → 先离开混战，再走原来的逻辑 */
    var origPick = pickMode;
    pickMode = function(m){
      if(ON && !STARTING) leave();
      return origPick(m);
    };
    var origStart2 = start;
    origStart = origStart2;
    start = function(){
      /* 在线对局中不能本地重开（会把引擎场地清空、和服务器脱节）；等这一局结束 */
      if(ONLINE){
        try{ if(typeof toast === "function") toast("在线对局不能本地重开，等这一局结束", false); }catch(e){}
        return;
      }
      if(ON && !STARTING){ enter(players, { countdown: true }); return; }
      return origStart2.apply(this, arguments);
    };
    /* 你的场地被顶出：引擎 finish() → finishVersus(false)，这里改成混战结算 */
    var origFinishVersus = finishVersus;
    finishVersus = function(playerWon){
      if(ON) return onPlayerDead();
      return origFinishVersus(playerWon);
    };
    /* tickBot：混战由本模块推进 BOT，不再走 1v1 的单个 BOT */
    var origTickBot = tickBot;
    tickBot = function(dt){
      if(ON){ /* 由 frame() 统一推进 */ return; }
      return origTickBot(dt);
    };
    /* 玩家自己的攻击条：已生效的 100% + 待生效的 50%（仍显示在条上） */
    var origAtkBars = drawAttackBars;
    drawAttackBars = function(){
      if(!ON) return origAtkBars();
      var rows = [], alphas = [];
      for(var i = 0; i < playerAtk.length; i++){ rows.push(playerAtk[i]); alphas.push(1); }
      for(var j = 0; j < youStaged.length; j++){ rows.push(youStaged[j].rows); alphas.push(0.5); }
      if(playerGarbagePending > 0){ rows.push(playerGarbagePending); alphas.push(1); }
      drawAtkBar(byId("atkBar"), rows, { alphas: alphas });
    };
    /* HUD 模式名 */
    var origHud = updateHud;
    updateHud = function(){
      origHud();
      if(ON){
        var e = byId("sMode");
        if(e) e.textContent = ONLINE ? (ONLINE_HUD || ("在线混战 " + players + " 人"))
          : ("混战 " + players + " 人 · " + readPps().toFixed(1) + "/s");
      }
    };
    /* 引擎 layout() 结尾会调用它：窗口尺寸变了重新排 BOT 面板 */
    window.__meleeRelayout = function(){ if(ON) layoutBots(); };
    /* 预热 canvas 中文字形：第一次在 canvas 上 fillText 中文会触发字体加载/栅格化
       （实测首次约 300ms）。如果留到第一个 BOT 被顶出、画出局覆盖层时才做，游戏里会卡一下。
       这里用和覆盖层相同的字体栈在页面加载时就画一次（字号无关，成本在字体初始化），
       把一次性成本留在加载阶段，不给对局/菜单留卡顿。 */
    try{
      var warmCv = document.createElement("canvas");
      warmCv.width = 8; warmCv.height = 8;
      var warmCtx = warmCv.getContext("2d");
      if(warmCtx){
        warmCtx.font = "600 16px system-ui, 'Microsoft YaHei', sans-serif";
        warmCtx.textAlign = "center"; warmCtx.textBaseline = "middle";
        warmCtx.fillStyle = "#fff";
        warmCtx.fillText("第8名", 4, 4);
      }
    }catch(e){}
  }

  window.__meleeWorkers = {
    /* 自测/诊断：每个 BOT 类型开了几个 Worker、规划了多少次、有没有死掉 */
    info: function(){
      var out = { haveSrc: [], clients: [], dead: [], stats: {}, pools: {}, noWorker: !!window.__meleeNoWorker };
      try{ var s = window.__BOT_WORKER_SRC || {}; for(var k in s) out.haveSrc.push(k + ":" + s[k].length); }catch(e){}
      for(var id in kindPools){
        out.pools[id] = kindPoolSize(id);
        var pool = kindPools[id] || [];
        for(var i = 0; i < pool.length; i++){
          if(!pool[i]) continue;
          var key = id + "#" + i;
          out.clients.push(key);
          try{ out.stats[key] = pool[i].stats; }catch(e){}
          try{ if(!pool[i].ok()) out.dead.push(key); }catch(e){}
        }
      }
      for(var d in kindDead) if(out.dead.indexOf(d) < 0) out.dead.push(d);
      return out;
    },
    pending: function(){ return bots.map(function(b){ return b.planPending ? 1 : 0; }); }
  };
  window.Melee = {
    /* 混战和在线混战共用：opts.online=true + opts.remotes + opts.net */
    enter: function(n, opts){ enter(n, opts); },
    /* 离线开局 / 重开：内部走引擎同一套 start(true)+runCountdown，倒计时结束才出第一块 */
    start: function(n){ enter(n, { countdown: true }); },
    begun: function(){ return !!begun; },
    leave: function(){ leave(); },
    isOn: function(){ return ON; },
    isOnline: function(){ return ONLINE; },
    state: function(){ return window.__meleeState ? window.__meleeState() : null; },
    /* 在线混战：online.js 每次 /state 后调用 */
    applyRemotes: function(list){ applyRemotes(list); },
    applyPending: function(list, serverNow){ applyPending(list, serverNow); },
    applyYourPlace: function(place, alive){ applyYourPlace(place, alive); },
    freezeOnline: function(){ freezeOnline(); },
    setHud: function(text){ ONLINE_HUD = text || ""; try{ if(ON) updateHud(); }catch(e){} },
    onlineState: function(){ return onlineState(); }
  };
  /* 攻击延迟的调试/自测出口：塞一波待生效攻击、查待生效队列、手动抵消 */
  window.__meleeAtk = {
    delay: function(){ return atkDelay(); },
    stageYou: function(rows, info){ stageYou(rows, info); return youStaged.length; },
    stagedYou: function(){
      return youStaged.map(function(w){ return { rows: w.rows, at: w.at, left: Math.max(0, Math.round(w.at - activeMs)) }; });
    },
    cancelYou: function(n){ return meleeCancel("you", n); },
    stageBot: function(i, rows){ var p = bots[i]; if(!p) return -1; stageBot(p, rows); return p.staged.length; },
    stagedBot: function(i){ var p = bots[i]; return p ? p.staged.map(function(w){ return { rows: w.rows, at: w.at }; }) : null; },
    /* 调试/自测：模拟「bots[i] 给了你一波攻击」——同时走待生效队列与来源高亮 */
    hitFrom: function(i, rows){
      var p = bots[i];
      if(!p) return false;
      stageYou(rows || 4, null);
      flashHitSource(p);
      return true;
    },
    srcFlashMs: function(){ return SRC_FLASH_MS; }
  };
  initUi();
})();
