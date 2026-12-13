/* 攻击条对齐 + 受击来源高亮探针（browser-smoke 第 13 项）
   ----------------------------------------------------------------------------
   ① 同时受 3 波攻击时，攻击条的每一波必须和场地的行网格逐行对齐
      （旧实现的「画完一波 y -= gap」会让第 2 波起整体上移）；
   ② 1v1：BOT 的攻击进了玩家攻击条 → BOT 场地黄框闪 1s，然后自动消失；
   ③ 混战：某个 BOT 把垃圾行打到你身上 → 它的面板黄底闪 1s，其它面板不受影响。
   返回 JSON 字符串给 tests/browser-smoke.mjs 断言。 */
(async function () {
  var w = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var o = {};

  /* ---------- ① 3 波攻击条逐行对齐 ---------- */
  pickMode("versus"); start(); await w(700);
  paused = true;                      // 停住对局，攻击条不会被下一波改写
  playerAtk = [4, 4, 4];
  drawAttackBars();
  await w(120);
  var cv = document.getElementById("atkBar"), board = document.getElementById("board");
  var img = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
  function painted(y) {
    for (var x = 0; x < cv.width; x++) {
      var i = (y * cv.width + x) * 4;
      if (img[i + 3] > 100 && img[i] > 120) return true;
    }
    return false;
  }
  var bands = [], inB = false, st = 0;
  for (var y = 0; y < cv.height; y++) {
    var b = painted(y);
    if (b && !inB) { inB = true; st = y; }
    else if (!b && inB) { inB = false; bands.push([st, y - 1]); }
  }
  if (inB) bands.push([st, cv.height - 1]);
  /* 每行设备像素 = 场地画布的格宽（board.width / 10）。注意不能用 board.height / 行数：
     场地画布现在向上多画了一段透明的缓冲行，位图高 ≠ 场地 20.5 行。 */
  var rowDev = board.width / 10;
  var H = cv.height, gap = Math.max(1, Math.round(dpr));
  o.align = {
    bands: bands, H: H, rowDev: +rowDev.toFixed(3), gap: gap,
    /* 每波（从上到下）：第 1 条 = 第 8~12 行，第 2 条 = 4~8，第 3 条 = 0~4 */
    expect: [
      { top: H - Math.round(12 * rowDev) + gap, bottom: H - Math.round(8 * rowDev) - 1 },
      { top: H - Math.round(8 * rowDev) + gap, bottom: H - Math.round(4 * rowDev) - 1 },
      { top: H - Math.round(4 * rowDev) + gap, bottom: H - 1 }
    ]
  };

  /* ---------- ② 1v1 受击来源 ---------- */
  var wrap = document.getElementById("botWrap");
  BotField.onAttack(4);
  await w(80);
  o.vsOn = { hit: wrap.classList.contains("src-hit"), pending: playerAtk.length };
  await w(1150);
  o.vsOff = { hit: wrap.classList.contains("src-hit") };

  /* ---------- ③ 混战受击来源 ---------- */
  try { Melee.leave(); } catch (e) {}
  paused = false; await w(200);
  Melee.enter(5);
  await w(400);
  var target = window.__meleeBots[1];
  window.__meleeAtk.hitFrom(1, 4);
  await w(80);
  o.meleeOn = {
    hit: target.panel.classList.contains("src-hit"),
    others: window.__meleeBots.filter(function (b) { return b !== target && b.panel.classList.contains("src-hit"); }).length,
    staged: window.__meleeAtk.stagedYou().length,
    bg: (function () { try { return getComputedStyle(target.panel).backgroundColor; } catch (e) { return "?"; } })()
  };
  await w(1150);
  o.meleeOff = { hit: target.panel.classList.contains("src-hit") };
  return JSON.stringify(o);
})()
