/* 浏览器冒烟 · 回合制 1v1：领先 2 块 → 延迟出块；差距 ≤1 当帧出块（左右两侧都测）
   ----------------------------------------------------------------------------
   判定点：
     A) 玩家领先 2 块：出块间隔走完后没有当前块（spawnHold=true / cur=null / spawnWait=null）；
     B) 对手锁一块（差距 1）→ 玩家在下一帧出块；
     C) BOT 领先 2 块：同样没有当前块（BotField.spawnHold / BotField.cur=null）；
     D) 玩家锁一块（差距 1）→ BOT 当帧出块。
   用 vsBotTickAt = 1e9 顶住 BOT 的动作（只冻手，场地更新照常），让玩家稳定抢到领先 2。 */
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const snap = () => ({
    P: { pieces: pieces, cur: !!cur, hold: spawnHold, wait: spawnWait },
    B: { pieces: BotField.pieces, cur: !!BotField.cur, hold: BotField.spawnHold, wait: BotField.spawnWait },
    lead: pieces - BotField.pieces
  });
  const out = { err: null };
  try {
    pickMode("versus");
    vsBotTickAt = 1e9;          // 开局就冻住 BOT 的动作
    start();
    await wait(250);
    out.start = snap();

    /* A) 玩家连放 2 块（第 3 下时已在等待）+ 出块间隔走完 → 领先 2 块且没有当前块 */
    for (let i = 0; i < 3; i++) {
      try { if (cur) cur.x = 1 + i * 2; hardDrop(true); } catch (e) { /* ignore */ }
      await wait(140);
    }
    await wait(250);
    out.leftHold = snap();

    /* B) 放开 BOT：它锁一块 → 差距 1 → 玩家应当立刻出块 */
    vsBotTickAt = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 6000 && !cur) await wait(20);
    out.leftResume = snap();

    /* C) 玩家停手 → BOT 反超 2 块 → BOT 也进入「没有当前块」的等待 */
    const t1 = performance.now();
    while (performance.now() - t1 < 10000 && !(BotField.spawnHold && !BotField.cur)) await wait(30);
    out.botHold = snap();

    /* D) 玩家锁一块 → 差距 1 → BOT 当帧出块 */
    try { if (cur) cur.x = 1; hardDrop(true); } catch (e) { /* ignore */ }
    const t2 = performance.now();
    while (performance.now() - t2 < 1000 && !BotField.cur) await wait(10);
    out.botResume = snap();
  } catch (e) {
    out.err = String((e && e.stack) || e);
  }
  return JSON.stringify(out);
})()
