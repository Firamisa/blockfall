/* 「防止误硬降」探针（browser-smoke 第 15 项）
   ----------------------------------------------------------------------------
   规则：自动锁定后 hardGuardMs 内按硬降键不生效；硬降造成的锁定不算。
   用户口径：只有「出块间隔 spawnWait」比窗口短时才看得出来（⑤ 是这条的对照）。
   时序都留了大余量（窗口 200~300ms、出块 10~20ms），避免机器忙时踩到帧抖动。
   返回 JSON 给 tests/browser-smoke.mjs 断言。 */
(async function () {
  var w = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var o = {};
  function fresh(spawnMs, guard, guardMs) {
    tune.spawnWait = spawnMs;
    tune.hardGuard = guard !== false;
    tune.hardGuardMs = guardMs == null ? 50 : guardMs;
    reset(); running = true; paused = false;
  }
  function autoLock() { if (!cur) return false; cur.y = ghostY(); lockPiece(); return true; }

  pickMode("versus");

  /* ① 自动锁定 → 新块出场（spawn 20 < 窗口 200）→ 窗口内硬降无效（且场上确实有块） */
  fresh(20, true, 200); await w(120);
  autoLock(); await w(120);
  var p = pieces; var hasCur = !!cur; hardDrop();
  o.inWindow = { pieces: pieces, dropped: pieces !== p, cur: hasCur };

  /* ② 窗口过后（>200ms）同一块再按 → 正常硬降 */
  await w(450);
  var p2 = pieces; hardDrop();
  o.afterWindow = { pieces: pieces, dropped: pieces === p2 + 1 };

  /* ③ 关掉开关：窗口内也照常硬降 */
  fresh(20, false, 200); await w(50);
  autoLock(); await w(120);
  var p3 = pieces; hardDrop();
  o.guardOff = { pieces: pieces, dropped: pieces === p3 + 1 };

  /* ④ 连续两次硬降：硬降锁定不写 lastAutoLockAt，第二次不该被挡
        （窗口设得很大 300ms，第二次在 120ms 内按下 → 若被"硬降锁定"误武装就会挡住） */
  fresh(10, true, 300); await w(120);
  var p4 = pieces; hardDrop();
  await w(120);
  var spawned = !!cur; hardDrop();
  o.doubleHardDrop = { pieces: pieces, both: pieces === p4 + 2, spawned: spawned };

  /* ⑤ spawnWait(150) > 窗口(50)：下一块出场时窗口早已结束，硬降正常 */
  fresh(150, true, 50); await w(120);
  autoLock(); await w(450);
  var p5 = pieces; hardDrop();
  o.longSpawn = { pieces: pieces, dropped: pieces === p5 + 1 };

  /* ⑥ 窗口设为 0 = 关闭 */
  fresh(20, true, 0); await w(50);
  autoLock(); await w(120);
  var p6 = pieces; hardDrop();
  o.zeroWindow = { pieces: pieces, dropped: pieces === p6 + 1 };

  tune.spawnWait = 80; tune.hardGuard = true; tune.hardGuardMs = 50;
  return JSON.stringify(o);
})()
