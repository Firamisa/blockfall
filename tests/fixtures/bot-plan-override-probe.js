/* 浏览器探针：BOT 动作序列覆盖 / 计划按块作废
   ----------------------------------------------------------------------------
   1) 在 BOT（Quad 路径）执行计划时，外部提交 ["left","hard"] 新序列：
      驱动在下一拍直接执行 left，再 hard，旧计划剩余动作不再执行；
   2) 签名不一致的覆盖直接丢弃；
   3) 旧计划取动作时块号变了（模拟 pps 自动锁定 / 换块）→ 旧计划清空，返回 null。 */
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { errors: [] };
  try { ccOppEnabled = false; } catch (e) {}
  try {
    tune.versusPreset = "lead";
    pickMode("versus");
    start();
  } catch (e) { out.errors.push("start: " + e); }
  let t0 = performance.now();
  while (performance.now() - t0 < 3000 && !(BotField.cur && running)) await wait(10);
  const p0 = BotField.pieces;
  out.before = BotField.cur ? { type: BotField.cur.type, x: BotField.cur.x, y: BotField.cur.y } : null;

  /* 1) 覆盖 */
  const acts = [];
  const orig = window.applyBotAction;
  window.applyBotAction = function (a) { acts.push(a); return orig(a); };
  out.offered = (typeof window.__botOfferPlan === "function")
    ? window.__botOfferPlan(["left", "hard"], window.__botPlanSig()) : false;
  t0 = performance.now();
  while (performance.now() - t0 < 3000 && BotField.pieces === p0) await wait(10);
  window.applyBotAction = orig;
  out.acts = acts.slice(0, 4);
  out.pieces = BotField.pieces;
  out.p0 = p0;

  /* 2) 错误签名 → 丢弃 */
  out.stale = window.__botOfferPlan(["right", "hard"], "stale-sig");
  await wait(150);
  out.staleCleared = !vsPlanOverride;

  /* 3) 计划按块作废：直接塞一个计划，消费一条后模拟换块（不依赖 BOT 此刻有没有计划） */
  vsBotPlan = ["left", "hard"];
  vsPlanPiece = -1;
  out.hadPlan = vsBotPlan.length;
  out.a1 = botShiftPlan();          // 消费第一条，记下计划所属块
  BotField.pieces += 1;             // 模拟换块（pps 自动锁定）
  out.a2 = botShiftPlan();          // 应清空并返回 null
  out.cleared = !vsBotPlan.length;
  return JSON.stringify(out);
})()

