/* ============================================================
   玩家页补丁（构建时接在 src/shared/engine.js 之后）
   ------------------------------------------------------------
   这里放玩家页独有的东西：
     · 横移计时固定为「精确（按键时刻）」
     · 输入日志的 0.1ms 精度 / 事件时刻 / 同帧松开判定
     · BOT 异步规划（Web Worker）+ 预热 + 看门狗
     · 导入 BOT 卡片 + 同序列 / 异步规划开关
     · 对手 AI：Cold Clear（wasm，默认）/ 内置 AI 切换（共享 src/shared/coldclear/）
     · 每局开始时把基因同步给 Worker
   同名的函数在这里重新声明，会覆盖引擎里的版本（function 声明可覆盖）。
   ============================================================ */

/* ---------- 日志用变量（引擎里没有这两个） ---------- */

/* ---------- 对手 AI：Cold Clear（默认）/ 内置 AI ----------
   右侧 BOT 的三种来源，优先级从高到低：
     1. 用户「导入 BOT」（window.MatchBot.install 设置的 vsBotImpl）—— 永远优先；
     2. Cold Clear（wasm，默认）—— 选中且就绪时接管，每块规划一次（~4ms），
        动作逐拍交给 applyBotAction；
     3. 内置 AI（DEFAULT_BOT / 异步 Worker）—— 选「内置 AI」或 CC 自动回退时使用。
   选择写 localStorage["lab.botOpp"]：不存在 / "cc" = Cold Clear，"builtin" = 内置。
   CC 适配器是共享产物 src/shared/coldclear/cc-adapter.js（玩家页 / 实验室页共用）。

   2026-11-29 修复（用户反馈「偶尔自动回退、回退后切不回 CC」）：
     · 「偶尔回退」的两个误伤源：
       a) 适配器把「本块转换失败/落点不可达/影子被挡」当致命失败，连续 3 次永久
          setDisabled()；现在适配器只在 wasm 初始化失败 / 规划抛异常时才致命禁用。
       b) 本页 ccTick 以前「同一块连续 3 拍没动作」就永久 ccFallback。现在改成
          **按块回退**：当前块 CC 给不出动作 → 本块剩余动作交给内置规划器（ccPieceQueue），
          CC 仍然接管下一块；只有适配器真正禁用（致命）才永久回退。
     · 「切不回去」：ccFallback 后 ccOppEnabled=false，而适配器 disabled 后 enable()
       不会再重试。现在切回 Cold Clear 时调用 CCCBot.reEnable()（清禁用/初始化缓存/
       失败计数 → 重新 ensure()），再 start() 重开一局，无需刷新页面。 */
/* 对战 BOT 挖掘搜索预算（毫秒→确定性预算）。玩家页暂用默认 40ms；导入 BOT 不受影响。 */
try{ if(window.__battleBotThinkMs == null) window.__battleBotThinkMs = 40; }catch(e){}
var ccOppEnabled = true;
var oppStored = null;
try{ oppStored = localStorage.getItem("lab.botOpp"); }catch(e){}
if(oppStored === "builtin") ccOppEnabled = false;
/* 旧存档里的 "portfolio"（已删除的策略）统一回落到「对战 BOT」 */
if(oppStored === "portfolio") ccOppEnabled = false;
var ccInitTried = false;      // 是否已经尝试过初始化（enable → wasm 编译）
var ccInitError = "";         // 初始化失败原因
var ccAutoReason = "";        // 自动回退原因（状态栏显示；用户重新选择后清空）
/* 按块回退状态：CC 对当前块给不出动作时，本块剩余动作交给内置规划器 */
var ccPieceKey = "";          // 当前块标识（BotField.pieces + 类型）
var ccPieceMode = 0;          // 0 = CC 接管；1 = 本块已回退内置
var ccPieceQueue = [];        // 本块回退时的内置动作队列（块变化时清空）
var ccPieceFallbacks = 0;     // 本局累计「本块回退内置」次数（状态栏 / 报告用）

function botDefaultName(){ return ccOppEnabled ? "Cold Clear（默认）" : "DeepSeek-Quad"; }
function ccSetText(node, txt){
  if(!node || node.textContent === txt) return;
  node.textContent = txt;
}
/* 状态文字：#botCcState = 未启用 / 加载中… / 已就绪 · Xms/块（本块回退 N） / 回退内置（原因） */
function ccStatusText(){
  if(ccAutoReason) return "回退内置（" + ccAutoReason + "）";
  if(!ccOppEnabled) return "未启用";
  if(vsBotImpl) return "未启用（导入 BOT 优先）";
  var CB = (typeof window !== "undefined") ? window.CCCBot : null;
  if(!CB) return "回退内置（缺少 window.CCCBot）";
  var ready = false;
  try{ ready = !!CB.ready(); }catch(e){}
  if(ready){
    var ms = null, st = null;
    try{
      st = CB.stats();
      if(st && st.lastMs !== null && st.lastMs !== undefined) ms = st.lastMs;
    }catch(e){}
    var txt = "已就绪 · " + (ms === null ? "—" : ms.toFixed(1) + "ms") + "/块";
    var n = Math.max(ccPieceFallbacks | 0, (st && st.pieceFallbacks) | 0);
    if(n > 0) txt += "（本块回退 " + n + "）";
    return txt;
  }
  try{
    if(CB.isDisabled && CB.isDisabled()){
      return "回退内置（" + (CB.disabledReason ? CB.disabledReason() : "CC 已自动禁用") + "）";
    }
  }catch(e){}
  if(ccInitError) return "回退内置（" + ccInitError + "）";
  return "加载中…";
}
function updateCcState(){ ccSetText(el("botCcState"), ccStatusText()); }
/* #botName 只维护「默认文案」：导入 BOT 时由导入逻辑写名字（优先级更高） */
function syncBotName(){
  var nameEl = el("botName");
  if(!nameEl) return;
  if(vsBotImpl) return;
  nameEl.textContent = botDefaultName();
}
function updateOppUi(){
  var sel = el("botOppSel");
  if(sel) sel.value = ccOppEnabled ? "cc" : "builtin";
  syncBotName();
  updateCcState();
}
/* 永久回退：只有适配器真正禁用（wasm 初始化失败 / 连续规划异常）才走这里。
   本块转换失败不再触发永久回退（见 ccTick 的按块回退）。 */
function ccFallback(reason){
  if(ccAutoReason) return;
  ccAutoReason = String(reason || "未知原因");
  ccOppEnabled = false;
  ccPieceMode = 0; ccPieceQueue = []; ccPieceKey = "";
  try{ if(window.CCCBot && window.CCCBot.noteFallback) window.CCCBot.noteFallback(ccAutoReason); }catch(e){}
  updateOppUi();
}
/* 首次启用时同步初始化（atob + WebAssembly.Module ≈ 20~60ms，只发生一次）。
   返回 true = CC 可用。 */
function ccEnsure(){
  var CB = (typeof window !== "undefined") ? window.CCCBot : null;
  if(!CB){ ccInitError = "缺少 window.CCCBot（共享适配器没加载）"; return false; }
  if(ccInitTried){
    try{ return !!CB.ready(); }catch(e){ return false; }
  }
  ccInitTried = true;
  try{
    var r = CB.enable();
    if(!r || !r.ok){ ccInitError = (r && r.reason) || "CC 初始化失败"; return false; }
    ccInitError = "";
    updateCcState();
    return true;
  }catch(e){
    ccInitError = "CC 初始化异常：" + (e && e.message ? e.message : e);
    return false;
  }
}
/* 本块标识：BotField.pieces 在每次锁定后 +1，配合类型即可区分连续同型块 */
function ccPieceIdOf(state){
  if(!state || !state.cur) return "";
  var p = -1;
  try{ p = BotField.pieces | 0; }catch(e){}
  return p + "|" + state.cur.type;
}
/* 用内置规划器给当前块排一份动作队列（返回 null = 这次排不出来，交给内置路径） */
function ccBuiltinPlan(state){
  if(typeof botPlanActions !== "function") return null;
  var plan = null;
  try{ plan = botPlanActions(state); }catch(e){ plan = null; }
  if(plan && plan.length) return plan;
  return null;
}
/* CC 接管一拍（返回 true = 本拍已由 CC 处理；false = 让 tickBot 继续走内置 AI）：
     · CC 给出动作 → 直接 applyBotAction；
     · CC 对当前块给不出动作（转换失败/落点不可达/CC dead 等，非致命）→
       本块剩余动作交给内置规划器（ccPieceQueue 逐拍执行），CC 下一块继续接管；
     · 适配器真正禁用（致命）→ ccFallback 永久回退，本拍交给内置。 */
function ccTick(){
  if(!ccEnsure()){ ccFallback(ccInitError || "CC 未就绪"); return false; }
  var state = null;
  try{ state = BotField.toState(); }catch(e){ state = null; }
  if(!state || !state.cur){
    /* 没有当前块（出块间隔 / 消行动画窗口）：本拍不动作，也不让内置抢这一拍 */
    return true;
  }
  var pid = ccPieceIdOf(state);
  if(pid !== ccPieceKey){
    ccPieceKey = pid;
    ccPieceQueue = [];
    ccPieceMode = 0;
  }
  /* 本块已回退：逐拍执行内置队列；队列空就重新排一次（排不出 → 本拍交给内置路径） */
  if(ccPieceMode === 1){
    if(!ccPieceQueue.length){
      var p = ccBuiltinPlan(state);
      if(p) ccPieceQueue = p;
    }
    if(ccPieceQueue.length){
      applyBotAction(ccPieceQueue.shift());
      updateCcState();
      return true;
    }
    return false;
  }
  var act = null;
  try{ act = window.CCCBot.next(state); }
  catch(e){ try{ window.CCCBot.fail(e); }catch(_){} act = null; }
  if(act){
    applyBotAction(act);
    updateCcState();
    return true;
  }
  /* CC 本块没给出动作：先看是不是适配器真的禁用了（致命） */
  var disabled = false, reason = "";
  try{
    disabled = !!(window.CCCBot.isDisabled && window.CCCBot.isDisabled());
    reason = (disabled && window.CCCBot.disabledReason) ? window.CCCBot.disabledReason() : "";
  }catch(e){}
  if(disabled){
    ccFallback(reason || "CC 已自动禁用");
    return false;
  }
  /* 非致命 → 按块回退：本块剩余动作交给内置规划器，CC 下一块继续接管 */
  ccPieceMode = 1;
  ccPieceFallbacks++;
  var plan = ccBuiltinPlan(state);
  if(plan){
    ccPieceQueue = plan;
    applyBotAction(ccPieceQueue.shift());
    updateCcState();
    return true;
  }
  updateCcState();
  return true;
}
/* 页面加载后空闲时预热 wasm（编译一次 20~60ms），别把首块规划的开销留到对局里 */
setTimeout(function(){
  try{ if(ccOppEnabled && !vsBotImpl) ccEnsure(); updateCcState(); }catch(e){}
}, 1200);

/* ---------- 覆盖引擎里的同名函数 ---------- */







function tickBot(dt){
  if(!versusMode() || !running || paused || over) return;
  BotField.update(dt);          // 消行动画 / 塌陷 / 出块间隔都要每帧推进
  if(BotField.dead){ finishVersus(true); return; } // BOT 顶出：玩家获胜，本局结束
  if(BotField.clearing || BotField.spawnWait !== null) return;   // 动画/出块窗口内不发动作
  // 对手领先 2 块时暂停出块
  if(BotField.pieces - pieces >= 2) return;
  vsBotTickAt -= dt;
  if(vsBotTickAt > 0) return;
  vsBotTickAt = 30; // 每个动作约 30ms，相当于按键节奏（比玩家手速略快一点）
  let act = null;
  /* 对手 AI：Cold Clear（默认）。导入的 BOT 优先级更高（vsBotImpl 存在时 CC 不参与）。
     CC 接管时这一拍完全交给它：拿到动作就执行；CC 对当前块给不出动作（非致命）→
     本块剩余动作交给内置规划器（ccTick 里的 ccPieceQueue），CC 下一块继续接管；
     只有适配器真正禁用才永久回退（ccTick 返回 false，本拍落到下面的内置路径）。 */
  if(!vsBotImpl && ccOppEnabled){ if(ccTick()) return; }
  /* 对战 BOT（简单攻击规划器）在主线程同步规划：它不在旧 Worker 源码里（Worker 只有经典规划器），
     所以这里直接走 DEFAULT_BOT；旧的内置调参规划器只在没有加载简单 BOT 时才会轮到。 */
  if(!vsBotImpl && !ccOppEnabled && typeof aiASimplePlan === "function"){
    try{ act = DEFAULT_BOT.next(BotField.toState()); }catch(e){ act = null; }
    applyBotAction(act);
    return;
  }
  /* 内置 BOT 且启用异步：把状态丢给 Worker，等它算完；这期间本拍不动。
     导入的 BOT 仍走原来的同步调用（它们通常很轻，而且接口是逐动作的）。 */
  if(!vsBotImpl && botUseWorker){
    if(!botWorker) botEnsureWorker();
    if(botWorker && botWorker.ok()){
      /* 先消费已有计划；只有计划空了才去请求下一块 */
      if(vsBotPlan.length){ act = vsBotPlan.shift() || null; applyBotAction(act); return; }
      if(!botPending){
        botPending = true;
        /* sig 里带上 F.pieces：只比 type|rot|x|y 的话，连续两块同型同位的块（例如两个 O）
           会被当成"还是那一块"，把上一块算好的计划套到新块上。 */
        const sigW = BotField.cur ? (BotField.pieces + "|" + BotField.cur.type + "|" + BotField.cur.rot + "|" + BotField.cur.x + "|" + BotField.cur.y) : "";
        const sigBoard = botBoardSig();
        const sent = botWorker.request(BotField.toState(), function(acts, wx){
          botPending = false;
          if(!acts || !acts.length) return;
          const c2 = BotField.cur;
          const sigNow = c2 ? (BotField.pieces + "|" + c2.type + "|" + c2.rot + "|" + c2.x + "|" + c2.y) : "";
          if(sigNow !== sigW) return;          // 计划过期（被换牌 / 被垃圾抬起）
          if(botBoardSig() !== sigBoard) return;   // 规划期间场地变了（垃圾行/塌陷）：按新场地重算
          vsBotPlan = acts;
          if(wx){
            /* 整组状态回传（以前只回传 well）：丢掉这几项会让 stack / dig 冷却失效 */
            botWx = { well: wx.well, goal: wx.goal, quads: wx.quads | 0, stack: wx.stack | 0,
                      digAt: wx.digAt | 0, digHoles: wx.digHoles | 0, noDig: wx.noDig | 0,
                      digCover: wx.digCover | 0 };
            if(wx.well !== undefined) botWellCol = wx.well;   // 与 Worker 的井列保持一致
          }
        }, false, botWx);
        if(sent) return;
        botPending = false;
      } else {
        return;      // 正在等 Worker：这一拍不动，别再跑一遍同步规划
      }
      act = vsBotPlan.length ? vsBotPlan.shift() : null;
      applyBotAction(act);
      return;
    }
  }
  try{
    const bot = vsBotImpl || DEFAULT_BOT;
    act = bot.next(BotField.toState());
  }catch(e){ act = null; }
  applyBotAction(act);
}

/* ---------- 新增的日志函数 ---------- */


/* ---------- BOT 异步规划 + 导入 UI ---------- */
let botUseWorker = true;
try{ if(localStorage.getItem("lab.async") === "0") botUseWorker = false; }catch(e){}
let botWorker = null, botPending = false;
/* Worker 侧的规划器状态（井列 / 目标 / 四消数 / stack / dig 冷却）：
   以前只回传 well，其余字段每次请求都按 0 / 'well' 传回去 ——
   「四消后 stack 整理 6 块」和 dig 冷却在玩家页的异步路径里等于没有。
   现在整组往返，和实验室页 playerState / wx 的做法一致。 */
let botWx = { well: -1, goal: "well", quads: 0, stack: 0, digAt: 0, digHoles: 0, noDig: 0, digCover: 0 };
function botEnsureWorker(){
  if(!botUseWorker) return;
  if(!botWorker){
    botWorker = botMakeClient();
    if(botWorker){ botWorker.setGene(botGene); botWarmClient(botWorker); }
  }
  botSetWorkerState();
}
function botSetWorkerState(){
  const n = document.getElementById("botAsync");
  if(n) n.textContent = "规划：" + (!botUseWorker ? "同步" : (botWorkersReady ? "异步 ✓" : "回退同步"));
}
botClientStateCb = botSetWorkerState;   // 引擎里的 Worker 状态变化时刷新 BOT 卡片
/* 页面空闲时就把 Worker 建好并预热，别把几百毫秒的启动开销留到对局里 */
setTimeout(function(){ try{ if(botUseWorker) botEnsureWorker(); }catch(e){} }, 2500);
/* ---------- 对外的 BOT 导入接口 ---------- */
window.MatchBot = {
  install: function(bot){
    if(!bot || typeof bot.next !== "function") throw new Error("BOT 需要提供 next(state) 方法");
    vsBotImpl = bot; vsBotPlan = [];
    if(versusMode()) BotField.reset();
    return true;
  },
  useDefault: function(){ vsBotImpl = null; vsBotPlan = []; },
  getState: function(){ return BotField.toState(); },
  get board(){ return BotField.board; }
};
/* ---------- BOT 导入控件（BOT 的 NEXT 面板下方） ---------- */
(function(){
  const fileIn = el("botFile"), nameEl = el("botName"), resetBtn = el("botReset");
  if(!fileIn) return;
  const setName = function(t){ if(nameEl) nameEl.textContent = t; };
  fileIn.addEventListener("change", function(){
    const f = fileIn.files && fileIn.files[0];
    if(!f) return;
    const fr = new FileReader();
    fr.onload = function(){
      let got = null;
      const prev = window.MatchBot;
      try{
        const shim = {
          install: function(b){ got = b; return true; },
          useDefault: function(){ got = null; },
          getState: function(){ return BotField.toState(); }
        };
        window.MatchBot = shim;
        (new Function("MatchBot", "BotField", String(fr.result)))(shim, BotField);
      }catch(e){
        window.MatchBot = prev;
        setName("导入失败：" + (e && e.message ? e.message : e));
        return;
      }
      window.MatchBot = prev;
      if(!got || typeof got.next !== "function"){ setName("导入失败：文件里没有 next(state)"); return; }
      try{ window.MatchBot.install(got); }
      catch(e2){ setName("装载失败：" + (e2 && e2.message ? e2.message : e2)); return; }
      setName(got.name || f.name);
      collapseIfMobile();
    };
    fr.onerror = function(){ setName("读取失败"); };
    fr.readAsText(f);
  });
  if(resetBtn) resetBtn.addEventListener("click", function(){
    try{ window.MatchBot.useDefault(); }catch(e){}
    setName(botDefaultName());
    if(fileIn) fileIn.value = "";
    collapseIfMobile();
  });
  /* 同序列开关：切换后重开一局（两侧队列要重建），选择写进 localStorage */
  const seqCb = el("botSameSeq");
  if(seqCb){
    seqCb.checked = !!labSameSeq;
    seqCb.addEventListener("change", function(){
      labSameSeq = !!seqCb.checked;
      try{ localStorage.setItem("lab.sameSeq", labSameSeq ? "1" : "0"); }catch(e){}
      try{ start(); }catch(e){}
    });
  }
  /* 异步规划开关：关掉就退回主线程同步规划（方便对比两边行为） */
  const asyncCb = el("botAsyncCb");
  if(asyncCb){
    asyncCb.checked = !!botUseWorker;
    asyncCb.addEventListener("change", function(){
      botUseWorker = !!asyncCb.checked;
      try{ localStorage.setItem("lab.async", botUseWorker ? "1" : "0"); }catch(e){}
      if(botUseWorker){ try{ botEnsureWorker(); }catch(e){} }
      botSetWorkerState();
      try{ start(); }catch(e){}
    });
  }
  /* 手机横屏（861~1179px）：卡片收成「BOT」药丸，点开才展开，避免盖住场地/触控板 */
  const impCard = el("botImpCard");
  const mqMobile = window.matchMedia("(min-width:861px) and (max-width:1179px)");
  function collapseIfMobile(){ if(impCard && mqMobile.matches) impCard.classList.add("collapsed"); }
  function syncImpCard(){
    if(!impCard) return;
    if(mqMobile.matches) impCard.classList.add("collapsed");
    else impCard.classList.remove("collapsed");
  }
  syncImpCard();
  if(mqMobile.addEventListener) mqMobile.addEventListener("change", syncImpCard);
  else if(mqMobile.addListener) mqMobile.addListener(syncImpCard);
  if(impCard){
    impCard.addEventListener("click", function(e){
      if(!mqMobile.matches) return;
      if(impCard.classList.contains("collapsed")){
        impCard.classList.remove("collapsed");
        e.stopPropagation();
      }
    });
    document.addEventListener("click", function(e){
      if(!mqMobile.matches) return;
      if(impCard.contains(e.target)) return;
      impCard.classList.add("collapsed");
    });
  }
})();
function applyBotAction(act){
  ilog("BOT", String(act));
  switch(act){
    case "left": BotField.move(-1); break;
    case "right": BotField.move(1); break;
    case "cw": BotField.rotate(1); break;
    case "ccw": BotField.rotate(-1); break;
    case "soft": BotField.drop(); break;
    case "hard": BotField.hardDrop(); break;
    case "hold": BotField.holdPiece(); break;
    default: break;
  }
  /* 右侧场地也出声：音量比玩家侧小一档，避免两边同时响时糊成一片。
     移动只给极轻的咔哒，软降不出声（太密）。 */
  /* 与左侧完全同一套音效与音量（同一组频率/增益），不再另配一套更轻的 */
  if(act && tune.sound){
    try{
      if(act === "cw" || act === "ccw") beep(280, .025, "triangle", .015);
      else if(act === "hold") beep(520, .06, "triangle", .02);
      else if(act === "left" || act === "right") beep(240, .03, "triangle", .012);
    }catch(e){}
  }
}

/* 每局开始：预热 Worker + 把最新基因同步进去（自学习会改基因） */
var __origReset = reset;
reset = function(){
  var r = __origReset.apply(null, arguments);
  /* 新一局：Worker 侧的规划器状态（目标 / stack / dig 冷却）必须回到初始值，
     否则上一局的 stack / dig 冷却会带进新局。 */
  botWx = { well: -1, goal: "well", quads: 0, stack: 0, digAt: 0, digHoles: 0, noDig: 0, digCover: 0 };
  botWellCol = -1;
  try{
    if(versusMode()){
      botEnsureWorker();
      if(botWorker && botWorker.setGene) botWorker.setGene(botGene);
    }
  }catch(e){}
  /* 新一局：CC 侧清缓存 / 失败计数 / 统计，重新规划（已编译的 wasm 实例保留不重编） */
  try{ if(window.CCCBot) window.CCCBot.reset(); }catch(e){}
  ccPieceKey = ""; ccPieceMode = 0; ccPieceQueue = []; ccPieceFallbacks = 0;
  updateCcState();
  return r;
};

/* ---------- 对手 AI 切换 UI（Cold Clear 默认 / 内置 AI） ----------
   选择写 localStorage["lab.botOpp"]（"cc" / "builtin"），切换后重开一局；
   加载时按 localStorage 初始化 select 与 #botName / #botCcState 文案。
   ⚠ 用户切回 Cold Clear 时必须走 CCCBot.reEnable()：适配器一旦 setDisabled()
     （初始化失败 / 连续规划异常）enable() 不会再重试，只有 reEnable() 会清掉
     disabled / started / failStreak / cache 后重新 ensure()。这里是「回退后
     切不回 CC、只能刷新页面」的直接修复点。 */
function initOppUi(){
  var sel = el("botOppSel");
  if(sel){
    sel.value = ccOppEnabled ? "cc" : "builtin";
    sel.addEventListener("change", function(){
      var wantCc = sel.value === "cc";
      /* 用户显式选择：先清掉自动回退状态 */
      ccAutoReason = ""; ccInitError = "";
      ccPieceKey = ""; ccPieceMode = 0; ccPieceQueue = []; ccPieceFallbacks = 0;
      if(wantCc){
        var rr = null;
        try{
          var CB = window.CCCBot;
          rr = CB ? (CB.reEnable ? CB.reEnable() : CB.enable()) : { ok: false, reason: "缺少 window.CCCBot" };
        }catch(e){ rr = { ok: false, reason: String((e && e.message) || e) }; }
        if(rr && rr.ok){
          ccOppEnabled = true;
          ccInitTried = false;      // ccEnsure() 下次会再 enable()（幂等）并刷新状态
        }else{
          /* 重启用也失败（例如 wasm 字节缺失）：保持选中 CC 但状态栏显示原因，
             下次用户再切一次还会重新 reEnable 尝试（不需要刷新页面）。 */
          ccOppEnabled = true;
          ccInitTried = true;
          ccInitError = (rr && rr.reason) || "CC 重新初始化失败";
        }
      }else{
        ccOppEnabled = false;
        ccInitTried = false;
      }
      try{ localStorage.setItem("lab.botOpp", sel.value); }catch(e){}
      updateOppUi();
      try{ start(); }catch(e){}
    });
  }
  /* CC 适配器自动禁用（wasm 出错 / 连续规划异常）时把选择器与状态同步回内置。
     ⚠ 只有「适配器自己禁用」才算失败：刚 start() 时 reset() 也会触发一次回调，那时
     CC 可能还没初始化（例如导入 BOT 正在用 / 预热被跳过），不能当成失败回退。 */
  try{
    if(window.CCCBot && window.CCCBot._setOnChange){
      window.CCCBot._setOnChange(function(){
        try{
          if(!ccOppEnabled){ updateCcState(); return; }
          var disabled = !!(window.CCCBot.isDisabled && window.CCCBot.isDisabled());
          if(disabled){
            ccFallback(window.CCCBot.disabledReason ? window.CCCBot.disabledReason() : "CC 已自动禁用");
          }else{
            updateCcState();
          }
        }catch(e){}
      });
    }
  }catch(e){}
  updateOppUi();
}

/* ================= 浏览器冒烟测试钩子（只在网址 hash 含 ccautotest=… 时生效） =================
   用法：
     file:///…/方块狂潮.html#ccautotest=1             默认 CC 路径
     file:///…/方块狂潮.html#ccautotest=builtin       强制内置 AI（CC 不参与）
     file:///…/方块狂潮.html#ccautotest=forcefallback 运行中强制 ccFallback → 再把
                                                      #botOppSel 切回 cc，验证免刷新恢复
     file:///…/方块狂潮.html#ccautotest=comp          默认 CC + 打开 spawn 补偿实验开关
     file:///…/方块狂潮.html#ccautotest=piecefallback 模拟 CC 对本块返回一次 null：
                                                      只能按块回退、不能永久回退，下一块 CC 继续
   行为：1.5s 后模拟点「人机对战」（pickMode("versus") + start()，与按钮点击完全一致），
   之后每 700ms 自动硬降一次玩家侧（否则「对手领先 2 块暂停出块」会把 BOT 卡在 2 块），
   8.5s 后把结果写进 <div id="ccautotest">（同时写 document.title）：
     CC_READY=0/1 CC_PLANS=<wasm planCount> BOT_PIECES=<BotField.pieces>
     BOT_PIECES_MID=<4.5s 时的块数> PLAYER_PIECES=… MODE=<#botOppSel 的值> NAME=… CC_STATE=…
     PIECE_FALLBACKS=… FATAL=… DISABLES=… AUTO_REASON=… SPWNY=… REASONS=…
     RECOVER_PLANS_BEFORE/AFTER=… RECOVERED=0/1 ERR=…
   注：测试模式下把 requestAnimationFrame 换成空实现、用 16ms 定时器驱动引擎 loop(ts)。
   Chrome 的 --headless=new --dump-dom --virtual-time-budget 下 rAF 只回几帧就停（不可靠），
   统一定时器驱动才能稳定推进游戏；真实浏览器里这个钩子只在带 hash 时生效，不影响正常玩家。
   玩家侧每 700ms 自动硬降一次，否则「BOT 领先 2 块暂停出块」会把右侧卡在 2 块。 */
(function(){
  var m = null;
  try{ m = /(?:^|[#&])ccautotest=([A-Za-z0-9_-]+)/.exec(String(location.hash || "")); }catch(e){}
  if(!m) return;
  var T = (window.__ccautotest = {
    mode: m[1] || "1", err: "", started: false, manualDriver: false,
    rafFrames: 0, piecesMid: -1, piecesEnd: -1, result: "",
    recoverPlansBefore: -1, recoverPlansAfter: -1, recovered: false, forced: false,
    plansMid: -1
  });
  if(T.mode === "builtin"){
    /* 强制内置 AI：只改本次会话，不写 localStorage */
    ccOppEnabled = false;
    ccAutoReason = ""; ccInitTried = false; ccInitError = "";
    ccPieceKey = ""; ccPieceMode = 0; ccPieceQueue = []; ccPieceFallbacks = 0;
  }
  if(T.mode === "comp"){
    /* spawn 补偿实验开关（默认关）：只改本次会话 */
    try{ window.BOT_CC_SPAWN_COMP = 1; }catch(e){}
  }
  if(T.mode === "piecefallback"){
    /* 模拟「CC 偶尔对本块给不出动作」：下一次 next() 返回一次 null（非禁用），
       然后恢复。页面必须只把当前块交给内置、不永久回退，下一块 CC 继续接管。 */
    try{
      var origNext = window.CCCBot.next;
      var faked = false;
      window.CCCBot.next = function(st){
        if(!faked){ faked = true; window.CCCBot.next = origNext; return null; }
        return origNext(st);
      };
    }catch(e){ T.err = "piecefallback-install:" + (e && e.message ? e.message : e); }
  }
  function ccPlanCount(){
    try{
      var st0 = window.CCCBot && window.CCCBot.stats ? window.CCCBot.stats() : null;
      return (st0 && st0.wasm && st0.wasm.planCount) ? (st0.wasm.planCount | 0) : 0;
    }catch(e){ return 0; }
  }
  function writeOut(){
    var st = null;
    try{ st = (window.CCCBot && window.CCCBot.stats) ? window.CCCBot.stats() : null; }catch(e){}
    var ccReady = !!(st && st.ready);
    var ccPlans = (st && st.wasm && st.wasm.planCount) ? (st.wasm.planCount | 0) : 0;
    var botPieces = 0;
    try{ botPieces = BotField.pieces | 0; }catch(e){}
    T.piecesEnd = botPieces;
    var sel = document.getElementById("botOppSel");
    var nameEl = document.getElementById("botName");
    var stateEl = document.getElementById("botCcState");
    var err = T.err || "";
    var playerPieces = -1;
    try{ playerPieces = pieces | 0; }catch(e){}
    if(!err && T.piecesMid >= 0 && botPieces <= T.piecesMid) err = "no-growth(" + T.piecesMid + "->" + botPieces + ")";
    /* ---- 场景断言 ---- */
    if(T.mode === "forcefallback"){
      var auto = "";
      try{ auto = String(ccAutoReason || ""); }catch(e){}
      var rec = T.recoverPlansAfter - T.recoverPlansBefore;
      T.recovered = auto === "" && !!(sel && sel.value === "cc") &&
        !!(nameEl && /Cold Clear/.test(nameEl.textContent)) && rec > 0;
      if(!err && !T.recovered){
        err = "recover-failed(auto=" + (auto || "-") + ",mode=" + (sel ? sel.value : "?") +
          ",name=" + (nameEl ? nameEl.textContent : "?") + ",plans+" + rec + ")";
      }
    }
    if(T.mode === "1" || T.mode === "comp"){
      if(!err && ccPlans <= 0) err = "no-cc-plans";
    }
    if(T.mode === "piecefallback"){
      /* 一次本块回退后：不能永久回退（AUTO_REASON 空 / 未禁用），且下一块 CC 继续规划 */
      if(!err && !(ccPieceFallbacks >= 1)) err = "no-piece-fallback-recorded(" + ccPieceFallbacks + ")";
      if(!err && ccAutoReason) err = "auto-fell-back(" + ccAutoReason + ")";
      if(!err && T.plansMid >= 0 && ccPlans <= T.plansMid) err = "cc-not-resumed(" + T.plansMid + "->" + ccPlans + ")";
    }
    if(T.mode === "builtin" && ccPlans !== 0 && !err) err = "cc-participated(" + ccPlans + ")";
    var spawnY = "";
    try{
      if(st && st.spawnY){
        var parts = [];
        for(var syk in st.spawnY){ parts.push(syk + ":" + st.spawnY[syk].plans + "/" + st.spawnY[syk].fallbacks); }
        spawnY = parts.join(",");
      }
    }catch(e){}
    var reasons = "";
    try{
      if(st && st.fallbackReasons){
        var rs = [];
        for(var rb in st.fallbackReasons){ rs.push(rb + ":" + st.fallbackReasons[rb]); }
        reasons = rs.join(",");
      }
    }catch(e){}
    var txt = "CC_READY=" + (ccReady ? 1 : 0) +
      " CC_PLANS=" + ccPlans +
      " BOT_PIECES=" + botPieces +
      " BOT_PIECES_MID=" + T.piecesMid +
      " PLAYER_PIECES=" + playerPieces +
      " DROPS=" + (T.dropTries || 0) +
      " STARTED=" + (T.started ? 1 : 0) +
      " MODE=" + (sel ? sel.value : "?") +
      " NAME=" + (nameEl ? nameEl.textContent : "?") +
      " CC_STATE=" + (stateEl ? stateEl.textContent : "?") +
      " PIECE_FALLBACKS=" + ((st && st.pieceFallbacks) | 0) +
      " PATCH_PIECE_FALLBACKS=" + (ccPieceFallbacks | 0) +
      " PLANS_MID=" + T.plansMid +
      " FATAL=" + ((st && st.fails) | 0) +
      " DISABLES=" + ((st && st.disabledCount) | 0) +
      " AUTO_REASON=" + (ccAutoReason || "-") +
      " SPWNY=" + (spawnY || "-") +
      " REASONS=" + (reasons || "-") +
      " RECOVER_PLANS_BEFORE=" + T.recoverPlansBefore +
      " RECOVER_PLANS_AFTER=" + T.recoverPlansAfter +
      " RECOVERED=" + (T.recovered ? 1 : 0) +
      " COMP=" + (window.BOT_CC_SPAWN_COMP ? 1 : 0) +
      " MANUAL_DRIVER=" + (T.manualDriver ? 1 : 0) +
      " RAF_FRAMES=" + T.rafFrames +
      " ERR=" + (err || "-");
    var d = document.getElementById("ccautotest");
    if(!d){
      d = document.createElement("div");
      d.id = "ccautotest";
      d.style.display = "none";
      document.body.appendChild(d);
    }
    d.textContent = txt;
    T.result = txt;
    try{ document.title = "CCAUTOTEST " + txt; }catch(e){}
    return txt;
  }
  /* 测试模式统一用定时器驱动引擎 loop：先取消 boot 时挂起的那一帧 rAF，再把
     requestAnimationFrame 换成空实现，这样唯一的驱动来源就是下面的 16ms 定时器。 */
  try{ if(rafId) cancelAnimationFrame(rafId); }catch(e){}
  try{ window.requestAnimationFrame = function(){ return 0; }; }catch(e){}
  T.manualDriver = true;
  var last = performance.now();
  T.timer = setInterval(function(){
    var now = performance.now();
    if(now <= last) now = last + 16;
    last = now;
    try{ loop(now); }catch(e){ T.err = "loop:" + (e && e.message ? e.message : e); }
  }, 16);
  setTimeout(function(){
    try{
      var btn = document.getElementById("ovModeVersus");
      if(!btn) throw new Error("找不到 ovModeVersus");
      btn.click();                        // = pickMode("versus") + start()
      T.started = true;
    }catch(e){ T.err = "start:" + (e && e.message ? e.message : e); }
    /* 玩家侧自动硬降：不让「BOT 领先 2 块暂停出块」把右侧卡住 */
    T.dropTimer = setInterval(function(){
      T.dropTries = (T.dropTries || 0) + 1;
      try{ hardDrop(); }catch(e){ T.err = "hardDrop:" + (e && e.message ? e.message : e); }
    }, 700);
  }, 1500);
  /* forcefallback 场景：2.8s 强制自动回退（同时把适配器 disable 掉 —— 模拟用户
     「回退后切不回 CC」的最坏情况），3.4s 用户把 #botOppSel 切回 cc 并 dispatch
     change —— 必须靠 reEnable() 把禁用救回，之后继续规划、无需刷新。 */
  if(T.mode === "forcefallback"){
    setTimeout(function(){
      try{
        T.forced = true;
        ccFallback("测试强制回退");
        try{ if(window.CCCBot && window.CCCBot.disable) window.CCCBot.disable("测试强制禁用"); }catch(e){}
      }catch(e){ T.err = "forcefallback:" + (e && e.message ? e.message : e); }
    }, 2800);
    setTimeout(function(){
      try{
        T.recoverPlansBefore = ccPlanCount();
        var sel2 = document.getElementById("botOppSel");
        if(!sel2) throw new Error("找不到 botOppSel");
        sel2.value = "cc";
        sel2.dispatchEvent(new Event("change", { bubbles: true }));
      }catch(e){ T.err = "switchback:" + (e && e.message ? e.message : e); }
    }, 3400);
    setTimeout(function(){
      try{ T.recoverPlansAfter = ccPlanCount(); }catch(e){}
    }, 7400);
  }
  setTimeout(function(){
    try{ T.piecesMid = BotField.pieces | 0; }catch(e){}
    try{ T.plansMid = ccPlanCount(); }catch(e){}
  }, 4500);
  setTimeout(function(){ try{ writeOut(); }catch(e){ T.err = "collect:" + (e && e.message ? e.message : e); } }, 8500);
})();

/* 页面加载：初始化「对手 AI」选择器与文案（默认 Cold Clear） */
initOppUi();
