/* 混战布局探针（browser-smoke 第 18 项）
   ----------------------------------------------------------------------------
   规则（2026-12-11）：
     · 对手面板**最多 2 行**（不再出现第 3 行被裁）；
     · HOLD / NEXT **要么都显示、要么都隐藏**（compact 时同时隐藏）；
     · 面板内容不超出 wrap（不裁切）。
   3 / 5 / 8 人各测一遍。 */
(async function () {
  var w = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var o = { cases: [] };
  function R(e){ var r = e.getBoundingClientRect(); return { b: Math.round(r.bottom), h: Math.round(r.height), w: Math.round(r.width) }; }

  async function one(players) {
    Melee.enter(players);
    await w(900);
    var wrap = document.getElementById("meleeWrap"), grid = document.getElementById("meleeGrid");
    var rows = getComputedStyle(grid).gridTemplateRows.trim().split(/\s+/).length;
    var cols = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length;
    var panels = [].map.call(document.querySelectorAll(".mpanel"), function (p) {
      var h = p.querySelector(".mp-hold"), n = p.querySelector(".mp-next"), cv = p.querySelector(".mp-board");
      return { compact: p.classList.contains("compact"),
        hold: getComputedStyle(h).display, next: getComputedStyle(n).display,
        cell: +(cv.width / 10).toFixed(2), r: R(p) };
    });
    var res = { players: players, rows: rows, cols: cols, panels: panels.length,
      bothSame: panels.every(function (p) { return p.hold === p.next; }),
      bothHidden: panels.every(function (p) { return p.hold === "none" && p.next === "none"; }),
      allCompact: panels.every(function (p) { return p.compact; }),
      cellMin: Math.min.apply(null, panels.map(function (p) { return p.cell; })),
      overflow: grid.scrollHeight > grid.clientHeight + 1,
      clipped: panels.filter(function (p) { return p.r.b > R(wrap).b + 1; }).length,
      gridH: R(grid).h, wrapH: R(wrap).h };
    try { Melee.leave(); } catch (e) {}
    await w(250);
    return res;
  }

  o.cases.push(await one(3));
  o.cases.push(await one(5));
  o.cases.push(await one(8));
  return JSON.stringify(o);
})()
