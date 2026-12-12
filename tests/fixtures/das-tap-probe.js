/* DAS「按下那格被挡住」探针（browser-smoke 第 14 项）
   ----------------------------------------------------------------------------
   按下方向键的那 1 格如果被墙/方块挡住，它应当被记住，并在局面一变
   （下落 / 旋转 / 左右移动 / 出块）时立刻补上，而不是等 DAS 充满。
   同时回归：DAS/ARR 本身不能因此多走一格。
   用法：页面停在主菜单；返回 JSON 给 tests/browser-smoke.mjs 断言。 */
(async function () {
  var w = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var o = { das: tune.das, arr: tune.arr };

  pickMode("versus"); start();          // 0G：方块不自己下落，方便控制局面
  await w(300);

  function toWall() { for (var i = 0; i < 20; i++) { if (!tryMove(-1, 0)) break; } return cur.x; }

  /* ① 按住左贴墙（按下那格被挡）→ 腾出空间 → DAS 未充满时补 1 格 */
  var wallX = toWall();
  pressShift("L", performance.now());
  await w(20);
  o.press = { x: cur.x, tap: held.L.tap, t: Math.round(held.L.t), charged: held.L.charged };
  cur.x = wallX + 1;                    // 等价于「旋转/下落让左边空出来」
  await w(40);
  o.unblock = { x: cur.x, back: cur.x === wallX, tap: held.L.tap, charged: held.L.charged, t: Math.round(held.L.t) };
  o.dasNotCharged = held.L.t < tune.das;
  releaseShift("L", performance.now());
  clearInputState();

  /* ② 对照：不腾空间 → 这个时间点不该移动 */
  await w(40);
  var wallX2 = toWall();
  pressShift("L", performance.now());
  await w(90);
  o.control = { stayed: cur.x === wallX2, tap: held.L.tap, t: Math.round(held.L.t) };
  releaseShift("L", performance.now());
  clearInputState();

  /* ③ 普通按下（有空间）：立刻 1 格，之后 DAS/ARR 继续 */
  await w(40);
  while (cur.x < 6 && tryMove(1, 0)) {}
  pressShift("L", performance.now());
  await w(30);
  var x2 = cur.x;
  await w(260);
  o.normal = { after30: x2, after290: cur.x, moved: x2 <= 5, repeated: cur.x < x2 };
  releaseShift("L", performance.now());
  clearInputState();

  /* ④ 被挡住 → 等 DAS 充满 → 再腾空间：只能补 1 格（不能补 2 格） */
  await w(40);
  var wallX3 = toWall();
  pressShift("L", performance.now());
  await w(230);
  o.blockedLate = { blocked: held.L.blocked, tap: held.L.tap, t: Math.round(held.L.t) };
  cur.x = wallX3 + 1;
  releaseWallBlock();                   // 等价于「下落/旋转」解除撞墙暂停
  await w(50);
  o.lateUnblock = { x: cur.x, exactlyOne: cur.x === wallX3 };
  releaseShift("L", performance.now());
  clearInputState();
  return JSON.stringify(o);
})()
