/* 浏览器冒烟 · 人机对战三种规则预设 + 结算对比 + 预设 UI
   ----------------------------------------------------------------------------
   lead：BOT 领先 2 块时不出块（cur=null / spawnHold）；玩家 0 块、BOT 2 块；
   pps ：BOT 不被块数节流，按 1.2 块/秒（间隔 ~833ms）出块；
   alt ：玩家先放——开局 BOT 无当前块；玩家落一块 → BOT 落一块 → 玩家重新有块；
         两轮后双方块数相等（严格轮转）；
   结算：攻/行 = 攻/块×2.5（lead/alt）；攻/分 = 攻/有效分钟（pps）；
   UI  ：开始遮罩 select / 菜单「人机对战 · 开局设置」三张预设卡，开始后生效。
   返回 JSON 供 browser-smoke.mjs 断言。 */
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { errors: [] };
  const snap = () => ({
    p: pieces, b: BotField.pieces,
    pcur: cur ? cur.type : null, py: cur ? cur.y : null,
    bcur: BotField.cur ? BotField.cur.type : null,
    bhold: !!BotField.spawnHold, turn: (typeof turnSide !== "undefined" ? turnSide : null),
    field: (function () {
      try {
        return {
          speed: isFinite(speedMs()) ? Math.round(speedMs()) : "inf",
          lock: isFinite(lockDelayMs()) ? Math.round(lockDelayMs()) : "inf",
          resets: resetLimit() === Infinity ? "inf" : resetLimit(),
          gravity: !!BotField.gravityOn
        };
      } catch (e) { return null; }
    })()
  });
  const startVersus = (preset, pps) => {
    try { if (window.Melee && Melee.isOn()) Melee.leave(); } catch (e) {}
    tune.versusPreset = preset;
    if (pps) tune.versusPps = pps;
    pickMode("versus");
    start();
  };
  try { ccOppEnabled = false; } catch (e) {}   // 用内置 Quad，节拍更稳

  try {
    startVersus("lead", 0);
    await wait(2600);
    out.lead = snap();
  } catch (e) { out.errors.push("lead: " + e); }

  try {
    startVersus("pps", 1.2);
    await wait(300);
    const pStart = snap();
    const samples = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 5200) { samples.push({ t: Math.round(performance.now()), b: BotField.pieces }); await wait(100); }
    const locks = [];
    for (let i = 1; i < samples.length; i++) if (samples[i].b > samples[i - 1].b) locks.push(samples[i]);
    const intervals = locks.map((s, i) => (i ? s.t - locks[i - 1].t : null)).filter((v) => v !== null);
    out.pps = {
      botPieces: BotField.pieces, playerPieces: pieces, held: !!BotField.spawnHold,
      locks: locks.length, intervals: intervals, field: snap().field,
      pyStart: pStart.py, pyEnd: cur ? cur.y : null,
      avgMs: intervals.length ? Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length) : 0
    };
  } catch (e) { out.errors.push("pps: " + e); }

  try {
    startVersus("alt", 0);
    await wait(350);
    out.altStart = snap();
    const cycle = async () => {
      const b0 = BotField.pieces;
      hardDrop(true);
      let botLocked = false, playerBack = false;
      const t0 = performance.now();
      while (performance.now() - t0 < 6000) {
        const s = snap();
        if (s.b > b0) botLocked = true;
        if (botLocked && s.pcur) { playerBack = true; break; }
        await wait(25);
      }
      return { botLocked: botLocked, playerBack: playerBack, snap: snap() };
    };
    out.altTurn1 = await cycle();
    out.altTurn2 = await cycle();
  } catch (e) { out.errors.push("alt: " + e); }

  try {
    const saveP = Object.assign({}, vsStats.P), saveB = Object.assign({}, vsStats.B), saveAct = vsActiveMs, savePset = tune.versusPreset;
    vsStats.P.pieces = 40; vsStats.P.atk = 20; vsStats.B.pieces = 32; vsStats.B.atk = 8; vsActiveMs = 120000;
    tune.versusPreset = "lead"; out.metricLead = versusResultText();
    tune.versusPreset = "pps"; out.metricPps = versusResultText();
    Object.assign(vsStats.P, saveP); Object.assign(vsStats.B, saveB); vsActiveMs = saveAct; tune.versusPreset = savePset;
  } catch (e) { out.errors.push("metric: " + e); }

  try {
    const sel = document.getElementById("ovVersusPreset");
    const wrap = document.getElementById("ovVersusPpsWrap");
    out.uiDom = { hasSelect: !!sel, hasPps: !!document.getElementById("ovVersusPps") };
    if (sel) {
      sel.value = "pps";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(60);
      out.uiDom.afterPps = { tune: tune.versusPreset, wrapShown: !!(wrap && wrap.style.display !== "none") };
    }
    GameMenu.open("versus");
    await wait(80);
    out.menu = {
      screen: GameMenu.screen(),
      cards: document.querySelectorAll('[data-act="vpreset"]').length,
      preset: GameMenu.versus.preset(),
      label: (document.getElementById("gmVPresetVal") || {}).textContent || ""
    };
    const card = document.querySelector('[data-act="vpreset"][data-val="alt"]');
    if (card) { card.click(); await wait(80); }
    out.menu.afterAlt = { preset: GameMenu.versus.preset(), tune: tune.versusPreset };
    const startBtn = document.querySelector('[data-act="versus-start"]');
    if (startBtn) {
      startBtn.click();
      const t0 = Date.now();
      while (!running && Date.now() - t0 < 7000) await wait(80);   // 引擎 3-2-1 倒计时
    }
    out.menu.started = {
      menuOpen: GameMenu.isOpen(), running: !!running, mode: tune.mode, preset: tune.versusPreset,
      ppsWrap: !!(document.getElementById("ovVersusPpsWrap") && document.getElementById("ovVersusPpsWrap").style.display !== "none")
    };
  } catch (e) { out.errors.push("ui: " + e); }

  return JSON.stringify(out);
})()
