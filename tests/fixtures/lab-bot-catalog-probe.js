/* 实验室内置 BOT 选择器 / 全模式回归探针（browser-smoke 使用）
   ----------------------------------------------------------------------------
   验证：
   1. 左右两侧内置 BOT 目录一致，包含 Helium-PC（pc）与 Cold Clear（cc）；
   2. 自定义 BOT 列表能打开、显示 NEW 标记，点击 Helium-PC 后原生 select / 标签 / 状态同步；
   3. Helium-PC 在左右两侧、单人、垃圾训练、单步、纠错模式里都能实际落块；
   4. 单人模式选择 DeepSeek-Quad 不再被强制改为经典规划器；
   5. 六个内置 BOT 在单人模式里逐个可用；两侧同时选择 Cold Clear 也都能推进。 */
(async function(){
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const kinds = ["quad", "h2", "pc", "zero", "classic", "cc"];
  const setSel = (id, value) => {
    const s = $(id);
    s.value = value;
    s.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const info = () => {
    const b = window.__labBots || {};
    return {
      kindA: b.kindA, kindB: b.kindB, labelA: b.A, labelB: b.B,
      valueA: $("labBotSelA").value, valueB: $("labOppSel").value,
      textA: ($("labBotSelABtn") || {}).textContent,
      textB: ($("labOppSelBtn") || {}).textContent,
      statusA: ($("labBotStateA") || {}).textContent,
      statusB: ($("labCcState") || {}).textContent
    };
  };
  async function progressed(get, ms) {
    const before = get(), t0 = performance.now();
    while (performance.now() - t0 < ms) {
      if (get() > before) return true;
      await wait(35);
    }
    return false;
  }
  async function bothProgressed(ms) {
    const a0 = pieces, b0 = BotField.pieces, t0 = performance.now();
    let a = false, b = false;
    while (performance.now() - t0 < ms && !(a && b)) {
      if (pieces > a0) a = true;
      if (BotField.pieces > b0) b = true;
      await wait(35);
    }
    return a && b;
  }
  const out = { errors: [] };
  try {
    out.optionsA = Array.from($("labBotSelA").options).map((o) => o.value);
    out.optionsB = Array.from($("labOppSel").options).map((o) => o.value);
    out.hasHelium = typeof aiHeliumPcPlan === "function";
    out.hasCCFactory = typeof createCCCBot === "function";
    out.initial = info();

    /* 1) 自定义列表：打开 → 检查选项 → 点 Helium-PC → 验证 select / 触发器 / 标签 / 状态 */
    $("labBotSelABtn").click();
    await wait(50);
    const menu = $("labBotSelAMenu");
    out.menu = {
      open: menu ? !menu.hidden : false,
      rows: menu ? Array.from(menu.querySelectorAll(".lab-bot-option")).map((x) => x.dataset.value) : [],
      hasNewBadge: !!(menu && menu.querySelector(".lab-bot-new")),
      hasDescriptions: !!(menu && menu.querySelector(".lab-bot-opt-desc"))
    };
    const pcRow = menu && menu.querySelector('.lab-bot-option[data-value="pc"]');
    /* 列表打开后要跨过多次 250ms 刷新：选项节点必须原样保留，不能重建导致 hover 闪烁 / 点击落空。 */
    let menuMutations = 0;
    const mo = menu ? new MutationObserver((list) => { menuMutations += list.length; }) : null;
    if (mo) mo.observe(menu, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected"] });
    await wait(900);
    if (mo) mo.disconnect();
    out.menu.stableAfterPaints = !!(menu && pcRow && pcRow.isConnected && menu.querySelector('.lab-bot-option[data-value="pc"]') === pcRow);
    out.menu.stillOpenAfterPaints = !!(menu && !menu.hidden);
    out.menu.mutationsDuringWait = menuMutations;
    if (pcRow) pcRow.click(); else out.errors.push("列表里没有 Helium-PC 选项");
    await wait(120);
    out.afterUiPick = info();
    out.menuClosedAfterPick = menu ? menu.hidden : false;

    /* 2) 常规对战：Helium-PC 左右两侧都能实际落块 */
    out.normal = {};
    out.normal.pcLeft = await progressed(() => pieces, 5000);
    out.normal.pcLeftChoice = (window.__lastChoice || {}).left || null;
    setSel("labOppSel", "pc");
    await wait(120);
    out.normal.pcRight = await progressed(() => BotField.pieces, 5000);
    out.normal.pcRightInfo = info();

    /* 3) 左右两侧同时选择 Cold Clear：独立实例均能推进 */
    setSel("labBotSelA", "cc");
    setSel("labOppSel", "cc");
    await wait(200);
    out.ccBoth = { info: info(), bothMoved: await bothProgressed(6000) };

    /* 4) 单人模式：六个内置 BOT 都不会被改写，且每个都能落块（Quad 不再变经典） */
    $("labSolo").click();
    await wait(180);
    out.solo = [];
    for (const kind of kinds) {
      if (over) break;
      setSel("labBotSelA", kind);
      await wait(110);
      const snap = info();
      const moved = await progressed(() => pieces, 5000);
      out.solo.push({ kind, kindA: snap.kindA, labelA: snap.labelA, statusA: snap.statusA, moved, over: !!over });
    }

    /* 5) 垃圾训练：Helium-PC 能驱动左侧并吃波次 */
    $("labGarbageTrain").click();
    await wait(220);
    setSel("labBotSelA", "pc");
    await wait(110);
    out.garbage = {
      moved: await progressed(() => pieces, 5000),
      enabled: !!window.__garbageTrain,
      info: info()
    };

    /* 6) 单步模式：Helium-PC 点一次「放一块」即可推进 */
    $("labStepMode").click();
    await wait(100);
    setSel("labBotSelA", "pc");
    await wait(100);
    const step0 = pieces;
    $("labStepBtn").click();
    const st0 = performance.now();
    while (performance.now() - st0 < 5000 && pieces <= step0) await wait(35);
    out.step = { moved: pieces > step0, info: info(), over: !!over };

    /* 7) 纠错模式（会自动组合 垃圾训练 + 单人 + 单步）：Helium-PC 落一块并进入可撤销状态 */
    setSel("labBotSelA", "pc");
    $("labCorrection").click();
    await wait(120);
    const corr0 = pieces;
    $("labStepBtn").click();
    const ct0 = performance.now();
    while (performance.now() - ct0 < 5000 && pieces <= corr0) await wait(35);
    await wait(150);
    out.correction = {
      moved: pieces > corr0,
      info: info(),
      state: window.__labCorrState ? window.__labCorrState() : null,
      over: !!over
    };
  } catch (e) {
    out.errors.push(String((e && e.stack) || e));
  }
  return JSON.stringify(out);
})()
