/* 探针：实验室页固定「领先 2 块」规则（即使 localStorage 里存的是 pps / alt）
   ----------------------------------------------------------------------------
   1) tune.versusPreset 被实验室 boot 固定为 lead；场地 0G / 无限锁定；
   2) turnSpawnBlockedFor("B", ...) 在领先 2 块时判 true（右场地的 F.update 用同一判定）；
   3) 强制左侧领先 30 块 → 左侧 spawnHold / 无当前块，等右侧追上。 */
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { errors: [] };
  await wait(1800);
  out.preset = tune.versusPreset;
  out.gravity = !!BotField.gravityOn;
  out.speed = isFinite(speedMs()) ? Math.round(speedMs()) : "inf";
  out.lock = isFinite(lockDelayMs()) ? Math.round(lockDelayMs()) : "inf";
  out.ruleB = (function () {
    try { return turnSpawnBlockedFor("B", pieces + 30, pieces); } catch (e) { return "ERR:" + e; }
  })();
  try {
    pieces += 30;                          // 强制左侧领先
    let sh = 0, noc = 0;
    for (let i = 0; i < 30; i++) {
      if (spawnHold) sh++;
      if (!cur) noc++;
      await wait(100);
    }
    out.left = { sh: sh, noc: noc, p: pieces, b: BotField.pieces };
  } catch (e) { out.errors.push("left: " + e); }
  return JSON.stringify(out);
})()
