
/* ============================================================================
   SECTION: 对战攻击效率实验（只挂在实验室页，玩家页不加载）
   ----------------------------------------------------------------------------
   对战模式的攻击表：单 0 / 双 1 / 三 2 / 四 4 / T-Spin 2-6 / B2B +1 / Combo +1-3。
   现有 BOT 的评估里，「堆高」和「消行」的权重远大于攻击本身，所以它更愿意
   一路双消保平安，很少攒四消 / T-Spin，实测攻/块只有 0.2 左右。
   这里不改地形评估，只在「这一手落下去的攻击值」上补几项对战专属的估价，
   让 BOT 自己选出更划算的消行方式。每一项都可以单独关掉、单独观察。

   AI-A / AI-B 用的是同一套基因；每局结束后实验侧与对照侧交换，
   这样两边各有一次先手，累计统计不会偏袒某一侧。
   ========================================================================== */
window.ATKEXP = (function(){
  "use strict";

  /* ---------- 方案清单（w = 勾选后的权重） ---------- */
  /* ---------- 附加方案已删除：基准 = 纯玩家页 BOT，不再叠加任何实验项 ---------- */
  var TOGGLES = [];
  var DEFAULTS = { atk:0, wave:0, well:0, no1:0, b2b:0, combo:0, cancel:0, ts:0 };
  var cfg = {};
  for(var k0 in DEFAULTS) cfg[k0] = DEFAULTS[k0];
  /* 只要勾了任意一项，AI-B 就走「现有评估 + 附加方案」；全不勾 = 纯现有 BOT */
  function anyCfg(){ return false; }   // 附加方案已删：基准永远走纯玩家页 BOT

  var on = true;          // 固定实验模式：AI-A 新脑 vs AI-B 现有
  var active = null;      // 正在规划的是不是 AI-B（null = AI-A 新脑 / 未启用方案）
  var active = null;      // 正在规划的是不是实验侧（null = 对照侧）
  var waves = [];         // 规划时自己的待受攻击波次（最下面/最早的一波在前）
  var origPlan = null, origSim = null, origTSO = null;

  /* ---------- 统计 ---------- */
  function newM(){
    return { matches:0, wins:0, pieces:0, atk:0, lines:0, taken:0, waves:0, waveSum:0, maxWave:0,
      sent:0, cancelled:0, clears:[0,0,0,0,0], spin:0, mini:0, comboMax:0, b2bMax:0,
      pc:0, comboAtk:0, b2bClears:0, garbWaves:0 };
  }
  var total = { exp:newM(), ctrl:newM() };
  var cur = { P:newM(), B:newM() };

  function cancelInfo(q, atk){
    var left = atk, removed = 0, full = 0;
    for(var i=0;i<q.length && left>0;i++){
      if(left >= q[i]){ left -= q[i]; removed += q[i]; full++; }
      else { removed += left; left = 0; }
    }
    return { removed:removed, full:full };
  }

  /* ---------- 攻击结算 / 垃圾行：只为统计，行为与原函数完全一致 ---------- */
  var origResolve = resolveAttack;
  resolveAttack = function(own, other, atk){
    var left = cancelAtk(own, atk);
    if(on){
      var key = (own === playerAtk) ? "P" : "B";
      var s = cur[key];
      s.sent += left;
      s.cancelled += atk - left;
      if(left > 0){
        s.waves++; s.waveSum += left;
        if(left > s.maxWave) s.maxWave = left;
      }
    }
    if(left > 0) other.push(left);
    /* E1 观测：实验室页会替换 resolveAttack，这里补回与引擎一致的 trace */
    try{
      if(own === playerAtk && other === botAtk){
        vsTraceEvent("send", { raw: atk | 0, canceled: Math.max(0, (atk | 0) - left), sent: left | 0, pending: atkTotal(playerAtk) | 0 });
      } else if(own === botAtk && other === playerAtk){
        vsTraceEvent("incoming", { raw: atk | 0, sent: left | 0, pending: atkTotal(playerAtk) | 0 });
      }
    }catch(e){}
  };
  var origPG = playerTakeGarbage;
  playerTakeGarbage = function(n){ if(on) cur.P.garbWaves++; return origPG(n); };
  var origBG = botTakeGarbage;
  botTakeGarbage = function(n){ if(on) cur.B.garbWaves++; return origBG(n); };

  /* ---------- 消行采集：引擎在真消行的地方回调 ---------- */
  window.__atkClear = function(side, e){
    if(!on) return;
    var s = cur[side];
    if(!s) return;
    if(e.n > 0){
      s.clears[e.n] = (s.clears[e.n] || 0) + 1;
      if(e.spin){ s.spin++; if(e.mini) s.mini++; }
      if(e.pc) s.pc++;
      if(e.b2b) s.b2bClears++;
      s.comboAtk += e.comboAtk || 0;
      if(e.combo > s.comboMax) s.comboMax = e.combo;
      if((e.chain || 0) > s.b2bMax) s.b2bMax = e.chain || 0;
    }
  };

  /* ---------- 规划包装：把实验侧的攻击估价加上去 ---------- */
  function planBoost(state, side){
    var gw = botGene;
    var g = {};
    for(var k in gw) g[k] = gw[k];
    if(cfg.atk) g.atk = (g.atk || 0) + cfg.atk;
    if(cfg.ts){
      g.tspin = (g.tspin || 0) + cfg.ts;
      /* 光给 T 槽估值不够：造槽要先「压出一个洞」，默认的新洞惩罚太大，
         所以勾上 T 槽时同时放宽「下一步 T 能消掉就退罚」的力度。 */
      BOT_TS_WAIVE_W = 9; BOT_TS_WAIVE_MIN = 4;
    }
    // 井位强化：只在场地干净时生效（引擎的 wellMode 会自己挡掉垃圾行/多洞的情况）
    var wW = BOT_WELL_W, wB = BOT_WELL_BONUS, wH = BOT_WELL_MAXH, wO = BOT_WELL_MAXHOLES, wG = BOT_WELL_MAXG;
    var tW = BOT_TS_WAIVE_W, tMin = BOT_TS_WAIVE_MIN;
    if(cfg.well){
      BOT_WELL_W = 20; BOT_WELL_BONUS = 12; BOT_WELL_MAXH = 16;
      BOT_WELL_MAXHOLES = 3; BOT_WELL_MAXG = 0;   // 只在没有待受攻击时攒井，避免为了留井吃垃圾
    }
    botGene = g;
    active = side;
    waves = (botAtkQueue || (side === "A" ? playerAtk : botAtk)).slice();
    try{ return origPlan(state); }
    finally{
      botGene = gw;
      BOT_WELL_W = wW; BOT_WELL_BONUS = wB; BOT_WELL_MAXH = wH;
      BOT_WELL_MAXHOLES = wO; BOT_WELL_MAXG = wG;
      BOT_TS_WAIVE_W = tW; BOT_TS_WAIVE_MIN = tMin;
      active = null; waves = [];
    }
  }

  /* ---------- 落点评估包装：对战专属的几项补分 ---------- */
  function simScore(s, prevHS){
    var add = 0;
    var pc = (s.lines > 0 && s.agg === 0);
    if(s.lines > 0){
      var atk = attackLines(s.lines, null, botLiveB2B, pc, sfxComboAttack(botLiveCombo + 1));
      // 大波：4 点以上的攻击更可能留下残余，小波容易被对手一次消行抵消掉
      if(cfg.wave && atk >= 4) add += cfg.wave * (atk - 3);
      // B2B：破链要付代价；续上困难消行（四消 / 全消）给一点奖励
      if(cfg.b2b && botLiveB2B){
        var hard = s.lines >= 4 || pc;
        add += hard ? cfg.b2b * 0.6 : -cfg.b2b;
      }
      // 连击：正在连消时，消行本身多一层「保住链条」的价值
      if(cfg.combo && botLiveCombo >= 1) add += cfg.combo * 0.35;
      // 精确抵消：按对手送来的波次算这一手能清掉多少行 / 整波
      if(cfg.cancel && atk > 0 && waves.length){
        var r = cancelInfo(waves, atk);
        add += cfg.cancel * (r.removed + r.full * 1.5);
      }
      /* 拒绝空消：场地干净、堆不高、没有待受攻击时，单消（0 攻）纯粹浪费一块。
         不直接禁止（可能真的没别的落点），只给它一个很重的扣分，逼 BOT 先铺出双消 /
         三消的形；实在只能单消时，它仍然会单消。 */
      if(cfg.no1 && s.lines === 1 && !pc && botGarbage === 0 &&
         s.agg <= 55 && s.holes <= 1){
        var pvH = prevHS ? prevHS.holes : botPrevHoles;
        if(s.holes >= pvH) add -= cfg.no1;   // 能把洞挖开的单消不算空消
      }
    } else if(cfg.combo && botLiveCombo >= 1){
      // 不消行 = 连消断掉；连得越长越亏
      add -= cfg.combo * Math.min(3, 1 + (botLiveCombo >> 2));
    }
    return add;
  }

  function install(){
    if(origPlan) return;
    origPlan = botPlanActions;
    botPlanActions = function(state){
      if(!on || !anyCfg()) return origPlan(state);
      var side = (state && state.__side === "A") ? "A" : "B";
      if(side !== "B") return origPlan(state);
      return planBoost(state, side);
    };
    origSim = botSimulate;
    botSimulate = function(board, type, rot, x, afterType, noTSpot, prevHS){
      var s = origSim.apply(null, arguments);
      if(!s || !on || !active) return s;
      s.score += simScore(s, prevHS);
      return s;
    };
    /* 原版 botTSpinOptions 在算 T-Spin 攻击时把 B2B 写死成 false（漏了 +1），
       这里只在实验侧补回来，避免「B2B 中的 T-Spin Double」被低估。 */
    origTSO = botTSpinOptions;
    botTSpinOptions = function(board, c){
      var opts = origTSO(board, c);
      if(!on || !active || !cfg.b2b || !botLiveB2B || !opts || !opts.length) return opts;
      for(var i=0;i<opts.length;i++) if(opts[i].sim && opts[i].sim.lines > 0) opts[i].score += cfg.b2b * 2;
      opts.sort(function(a,b){ return b.score - a.score; });
      return opts;
    };
  }
  install();

  /* ---------- 局生命周期 ---------- */
  function fold(dst, key){
    var v = key === "P" ? vsStats.P : vsStats.B;
    var c = cur[key];
    dst.matches++;
    dst.pieces += v.pieces; dst.atk += v.atk; dst.lines += v.lines; dst.taken += v.taken;
    dst.waves += c.waves; dst.waveSum += c.waveSum;
    if(c.maxWave > dst.maxWave) dst.maxWave = c.maxWave;
    dst.sent += c.sent; dst.cancelled += c.cancelled; dst.garbWaves += c.garbWaves;
    for(var i=1;i<5;i++) dst.clears[i] += c.clears[i] || 0;
    dst.spin += c.spin; dst.mini += c.mini; dst.pc += c.pc; dst.comboAtk += c.comboAtk;
    dst.b2bClears += c.b2bClears;
    if(c.comboMax > dst.comboMax) dst.comboMax = c.comboMax;
    if(c.b2bMax > dst.b2bMax) dst.b2bMax = c.b2bMax;
  }
  function matchBegin(){ cur = { P:newM(), B:newM() }; paint(); }
  function matchEnd(winner){
    if(!on) return;
    fold(total.ctrl, "P");      // AI-A：新写的宏观规划器
    fold(total.exp, "B");       // AI-B：现有评估（+ 可选方案）
    if(winner === "A") total.ctrl.wins++;
    else if(winner === "B") total.exp.wins++;
    paint();
  }

  /* ---------- 面板 ---------- */
  function el(id){ return document.getElementById(id); }
  function setT(id, v){ var n = el(id); if(n) n.textContent = v; }
  function f2(v){ return (Number(v) || 0).toFixed(2); }
  function eff(m){ return m.pieces > 0 ? f2(m.atk / m.pieces) : "—"; }
  function waveText(m){
    if(!m.waves) return "—";
    return m.waves + " / " + f2(m.waveSum / m.waves);
  }
  function buildUi(){
    if(el("atkCard")) return;
    var lab = el("labCard");
    var card = document.createElement("div");
    card.className = "card";
    card.id = "atkCard";
    var opts = "";
    for(var i=0;i<TOGGLES.length;i++){
      var t = TOGGLES[i];
      opts += '<label class="atk-opt"><input type="checkbox" data-k="' + t.k + '"' +
        (cfg[t.k] > 0 ? " checked" : "") + '><span>' + t.name + '</span></label>';
    }
    card.innerHTML =
      '<h3>DeepSeek-Quad 调优 vs 基准 <span class="atk-badge" id="atkBadge">A 调 / 基准</span></h3>' +
      '<table class="lab-tbl">' +
        '<tr><th></th><th>DeepSeek-Quad 调</th><th>基准</th></tr>' +
        '<tr><td>攻/块</td><td id="atkCtrlEff">—</td><td id="atkExpEff">—</td></tr>' +
        '<tr><td>送达/块</td><td id="atkCtrlSent">—</td><td id="atkExpSent">—</td></tr>' +
        '<tr><td>旋消</td><td id="atkCtrlSpin">0</td><td id="atkExpSpin">0</td></tr>' +
        '<tr><td>四消</td><td id="atkCtrlQuad">0</td><td id="atkExpQuad">0</td></tr>' +
        '<tr><td>全消</td><td id="atkCtrlPC">0</td><td id="atkExpPC">0</td></tr>' +
        '<tr><td>连击 / B2B</td><td id="atkCtrlCombo">0 / 0</td><td id="atkExpCombo">0 / 0</td></tr>' +
        '<tr><td>局 / 胜</td><td id="atkCtrlGames">0</td><td id="atkExpGames">0</td></tr>' +
      '</table>' +
      '<div class="atk-note" id="atkNote">DeepSeek-Quad · 基准（玩家页 BOT，无附加方案）</div>' +
      '<details class="atk-doc"><summary>两边的打法</summary>' +
        '<b>DeepSeek-Quad（调优）</b>：调优基因（每局 ±30% 扰动）+ 实验室新增的 I 井/T 槽权重。' +
        'TSD 4 攻 / 2 行、TST 6 攻 / 3 行，攻击效率是四消（4 攻 / 4 行）的两倍；' +
        '有 TSD 及以上的现成路线就先打，四消留到没有 T 槽时。<br>' +
        '<b>平墙</b>：堆井期其余 9 列差 ≤2 最好，3~4 行只轻微扣分（I 一次能补 4 行），' +
        '>4 才明显扣；这一手新造了洞就不参与平墙评分，避免为了表面齐平去造洞。<br>' +
        '<b>填底</b>：高度差 >4 时，除井列外任何列高出「最低列 + 4」的部分都扣分（6/行），' +
        '优先把最低的列补起来，防止多列深井越堆越高。<br>' +
        '<b>洞优先</b>：最高的洞 = 视觉最上方（行号最小）的洞；把它再埋深一行罚 15；' +
        '挖洞进度按「所有洞 cover 总和的下降」算（旧最高洞被挖开时，总和一定下降，不会因为最高洞换人而漏记）；' +
        '消行把洞挖开奖 10/行、填掉洞奖 8/个（且不许造新洞）；下方的洞不单独罚，只在总和里体现；' +
        '能立即挖开最高洞（cover→0）的落点额外 +50，并把这一手的新洞惩罚打到 35%；' +
        '只削最高洞 cover 的落点 +25/行，新洞惩罚打 60%——避免挖洞手被“地形分差”否掉；' +
        '地形权重：agg .45 / holes .60 / cover .65 / bump .14 / high 4.5；新洞惩罚 45/洞 + 110×高度权重；' +
        '有洞时总和没降、洞也没填的消行（双/三/四）额外罚 12；' +
        '能降低总和或填洞的单消不罚；' +
        '井列被填/有洞时立即退出井位保护。<br>' +
        '<b>全消</b>：全消 = 消行攻击 +5，且算 B2B 困难消行；和四消 / TSD 一样按算出来的攻击值参与比较，不单独找。<br>' +
        '<b>基准（玩家页 BOT）</b>：原版权重；T-Spin 优先/估值是引擎级改动，两边都吃。' +
        '下面这些勾选只加在 基准 身上：<br>' +
        '<b>攻击估价</b>：攻击项权重 +1.4（默认 0.6）。<br>' +
        '<b>大波打包</b>：4 点以上的攻击波额外加分。<br>' +
        '<b>井位强化</b>：干净场地时把攒井权重调高（6→20 / 底分 4→12），允许堆到 16 行。<br>' +
        '<b>拒绝空消</b>：场地安全时给单消很重的扣分。<br>' +
        '<b>B2B 续航</b>：B2B 中拿小消行破链扣分。<br>' +
        '<b>连击延续</b>：有 Combo 时尽量别用不消行的落块断链。<br>' +
        '<b>精确抵消</b>：按待受波次算这一手能清掉多少行。<br>' +
        '<b>T 槽价值</b>：给 T-Spin 槽潜力 +3（规划更慢）。' +
      '</details>' +
      '<div class="atk-btns"><button class="btn ghost atk-mini" id="atkReset">累计清零</button></div>';
    if(lab && lab.parentNode) lab.parentNode.insertBefore(card, lab.nextSibling);
    else{
      var left = document.querySelector("main.stage .col.side");
      if(left) left.appendChild(card);
    }
    /* 左栏在窗口高度有限时放不下这么多卡片：把「本局状态」让出来（实验页不需要得分/等级），
       实验卡自己限高滚动，保证开关和表格始终可操作。 */
    var statCard = el("sMode") ? el("sMode").closest(".card") : null;
    if(statCard){
      if(statCard.parentNode) statCard.parentNode.insertBefore(card, statCard);
      statCard.style.display = "none";
    }
    var st = document.createElement("style");
    st.textContent =
      "main.stage>.col.side:first-child{overflow-y:auto;min-height:0;padding-right:2px}" +
      "#atkCard{flex:0 0 auto}" +
      "#atkCard .atk-badge{margin-left:6px;padding:1px 6px;border:1px solid var(--line);border-radius:999px;font-size:9px;color:var(--accent);font-weight:600;letter-spacing:1px}" +
      "#atkCard .atk-sub{margin-top:6px;font-size:9px;letter-spacing:1px;color:var(--dim)}" +
      "#atkCard .atk-opts{display:grid;grid-template-columns:1fr 1fr;gap:4px 8px;margin:7px 0 6px}" +
      "#atkCard .atk-opt{display:flex;gap:5px;align-items:center;font-size:10px;line-height:1.2;color:var(--ink);cursor:pointer}" +
      "#atkCard .atk-opt input{width:11px;height:11px;margin:0;accent-color:var(--accent);flex:0 0 auto}" +
      "#atkCard .atk-note{margin-top:7px;font-size:10px;line-height:1.55;color:var(--dim);white-space:pre-line}" +
      "#atkCard .atk-btns{display:flex;gap:6px;margin-top:7px}" +
      "#atkCard .btn.atk-mini{font-size:10px;padding:3px 7px;border-radius:8px}" +
      "#atkCard .atk-doc{margin-top:6px;font-size:10px;line-height:1.5;color:var(--dim)}" +
      "#atkCard .atk-doc summary{cursor:pointer;color:var(--accent);margin-bottom:3px;outline:none}" +
      "#atkCard .atk-doc b{color:var(--ink);font-weight:600}";
    document.head.appendChild(st);
    var boxes = card.querySelectorAll ? card.querySelectorAll("input[data-k]") : [];
    for(var j=0;j<boxes.length;j++){
      (function(box){
        box.addEventListener("change", function(){
          var k = box.getAttribute("data-k");
          for(var q=0;q<TOGGLES.length;q++) if(TOGGLES[q].k === k) cfg[k] = box.checked ? TOGGLES[q].w : 0;
          paint();
        });
      })(boxes[j]);
    }
    var br = el("atkReset");
    if(br) br.addEventListener("click", function(){ total = { exp:newM(), ctrl:newM() }; cur = { P:newM(), B:newM() }; paint(); });
    paint();
  }
  function paint(){
    if(!el("atkCard")) return;
    setT("atkBadge", anyCfg() ? "基准 +方案" : "基准");
    setT("atkCtrlEff", eff(total.ctrl)); setT("atkExpEff", eff(total.exp));
    setT("atkCtrlSent", total.ctrl.pieces ? f2(total.ctrl.sent / total.ctrl.pieces) : "—");
    setT("atkExpSent", total.exp.pieces ? f2(total.exp.sent / total.exp.pieces) : "—");
    setT("atkCtrlSpin", total.ctrl.spin); setT("atkExpSpin", total.exp.spin);
    setT("atkCtrlQuad", total.ctrl.clears[4] || 0); setT("atkExpQuad", total.exp.clears[4] || 0);
    setT("atkCtrlPC", total.ctrl.pc || 0); setT("atkExpPC", total.exp.pc || 0);
    setT("atkCtrlCombo", (total.ctrl.comboMax || 0) + " / " + (total.ctrl.b2bMax || 0));
    setT("atkExpCombo", (total.exp.comboMax || 0) + " / " + (total.exp.b2bMax || 0));
    setT("atkCtrlGames", total.ctrl.matches + " / " + total.ctrl.wins + "胜");
    setT("atkExpGames", total.exp.matches + " / " + total.exp.wins + "胜");
    var note = el("atkNote");
    if(!note) return;
    var d = (total.exp.pieces > 0 && total.ctrl.pieces > 0)
      ? (total.exp.atk / total.exp.pieces - total.ctrl.atk / total.ctrl.pieces) : 0;
    note.textContent =
      "DeepSeek-Quad：地形 + 攻击调优 · 基准：玩家页 BOT\n" +
      "累计差（B-A） " + (d >= 0 ? "+" : "") + f2(d) + " 攻/块\n" +
      "基准 吃垃圾 " + total.exp.taken + " 行 · 勾选方案下一手生效";
  }

  /* ---------- 对外接口 ---------- */
  return {
    isOn: function(){ return on; },
    cfg: function(){ return cfg; },
    totals: function(){ return total; },
    matchBegin: matchBegin,
    matchEnd: matchEnd,
    buildUi: buildUi,
    paint: paint,
    needsTSPot: function(){ return !!(on && active && cfg.ts > 0); },
    set: function(o){
      if(!o) return;
      if(o.on !== undefined) on = !!o.on;
      if(o.cfg) for(var k in o.cfg) if(k in cfg) cfg[k] = Math.max(0, Number(o.cfg[k]) || 0);
      paint();
    },
    resetStats: function(){ total = { exp:newM(), ctrl:newM() }; cur = { P:newM(), B:newM() }; paint(); }
  };
})();
