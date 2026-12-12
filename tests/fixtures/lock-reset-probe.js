/* 锁定「重置次数」审计探针（browser-smoke 第 16 项）
   ----------------------------------------------------------------------------
   验证每一种移动 / 旋转都被 touchLockReset 正确记录：
     · 左移 / 右移 / 顺转 / 逆转 / 180° 翻转 → lockResets +1、lockAcc 归零；
     · 被挡住的操作 → 不计数；
     · 落到新的最低行（软降/下落）→ 计数清零（补满），不是 +1；
     · 重置次数用尽（马拉松）→ 移动照常发生，然后 forceLock；
     · tap 补格：按下被挡不计数，补上那 1 格计 1 次；
     · DAS 续移：每移动一格计一次；
     · 空中横移也计数（引擎原有口径）。
   返回 JSON 给 tests/browser-smoke.mjs 断言。 */
(async function () {
  var w = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var o = {};
  var LIM = 15;
  function S() {
    return { x: cur ? cur.x : null, rot: cur ? cur.rot : null, resets: lockResets, acc: Math.round(lockAcc), force: !!forceLock };
  }
  async function grounded(rowsUp) {
    reset(); running = true; paused = false;
    await w(40);
    if (cur) cur.y = Math.max(0, ghostY() - (rowsUp || 0));
    await w(40);
  }
  function rec(name, b, a, ret) {
    o[name] = { ret: ret, dResets: a.resets - b.resets, acc: a.acc, force: a.force, x: [b.x, a.x], rot: [b.rot, a.rot] };
  }

  pickMode("versus");
  tune.resets = LIM;

  var basic = [
    ["moveLeft", function () { return tryMove(-1, 0); }],
    ["moveRight", function () { return tryMove(1, 0); }],
    ["rotateCW", function () { return tryRotate(1); }],
    ["rotateCCW", function () { return tryRotate(-1); }],
    ["rotate180", function () { return tryRotate180(); }]
  ];
  for (var i = 0; i < basic.length; i++) {
    await grounded();
    var b = S(); var ret = basic[i][1](); var a = S();
    rec(basic[i][0], b, a, ret);
  }

  /* 贴墙：被挡住的左移不计数 */
  await grounded();
  for (var j = 0; j < 20; j++) { if (!tryMove(-1, 0)) break; }
  await w(20);
  var b1 = S(); var ret1 = tryMove(-1, 0); var a1 = S();
  rec("blockedLeft", b1, a1, ret1);

  /* tap：按下被挡不计数；腾出空间后补上那 1 格计 1 次 */
  await grounded();
  for (var k = 0; k < 20; k++) { if (!tryMove(-1, 0)) break; }
  await w(20);
  var wall = cur.x;
  var b2 = S();
  pressShift("L", performance.now());
  await w(20);
  var b3 = S();
  cur.x = wall + 1;
  await w(60);
  var a3 = S();
  releaseShift("L", performance.now()); clearInputState();
  o.tapRetry = { backToWall: a3.x === wall, dResetsPress: b3.resets - b2.resets, dResetsRetry: a3.resets - b3.resets };

  /* 落到新的最低行 → 计数清零 */
  reset(); running = true; paused = false; await w(40);
  cur.y = Math.max(0, ghostY() - 2);
  lockResets = 5;
  await w(30);
  var b4 = S(); var ret4 = tryMove(0, 1); var a4 = S();
  o.softDropNewLow = { ret: ret4, resetsAfter: a4.resets, dResets: a4.resets - b4.resets };

  /* 重置次数用尽（马拉松才有上限）：移动照常发生，然后 forceLock */
  pickMode("marathon"); tune.resets = LIM;
  reset(); running = true; paused = false; await w(40);
  if (cur) cur.y = ghostY();
  lockFloorRow = pieceLowestRow();
  lockResets = tune.resets;
  var b5 = S(); var ret5 = tryMove(1, 0); var a5 = S();
  rec("exhaust", b5, a5, ret5);
  pickMode("versus"); tune.resets = LIM;

  /* DAS 续移：每移动一格计一次 */
  await grounded();
  cur.x = 5; lockResets = 0;
  await w(20);
  var b6 = S();
  pressShift("L", performance.now());
  await w(280);
  var a6 = S();
  releaseShift("L", performance.now()); clearInputState();
  o.das = { xMoved: b6.x - a6.x, dResets: a6.resets - b6.resets };

  /* 空中横移也计数（引擎原有口径） */
  reset(); running = true; paused = false; await w(40);
  cur.y = 2; lockResets = 3;
  await w(20);
  var b7 = S(); var ret7 = tryMove(1, 0); var a7 = S();
  o.airMove = { ret: ret7, dResets: a7.resets - b7.resets, resetsAfter: a7.resets };

  tune.resets = LIM;
  return JSON.stringify(o);
})()
