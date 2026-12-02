(function () {
  try { window.__botPlanLogOn = true; } catch (e) {}
  var out = { maxd: (typeof BOT_MAX_DEPTH !== "undefined" ? BOT_MAX_DEPTH : null), recs1: [], recs2: [], n1: -1 };
  function pick(list) {
    return list.map(function (e) {
      return { src: e.src, t: e.type, hold: e.hold, next: e.next, w: e.well, g: e.goal, p: e.plan, plc: e.plc };
    });
  }
  setTimeout(function () {
    try {
      var log = window.__botPlanLog || [];
      out.n1 = log.length;
      out.recs1 = pick(log.slice(0, 8));
    } catch (e) {}
    try { start(); } catch (e) {}
  }, 3000);
  setTimeout(function () {
    try {
      var log2 = window.__botPlanLog || [];
      out.recs2 = pick(log2.slice(out.n1).slice(0, 8));
      out.total = log2.length;
      window.__twoGames = JSON.stringify(out);
    } catch (e) { window.__twoGames = JSON.stringify({ err: e.message }); }
  }, 6400);
  return "armed";
})()
