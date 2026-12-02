(function () {
  /* 两局逐块比场地：每局记录 pieces=1..12 时的场地，第一局到 12 块后立即重开 */
  window.__cap = {};
  window.__capG = 1;
  var done = false;
  window.__capTimer = setInterval(function () {
    try {
      if (done || typeof pieces === "undefined" || typeof board === "undefined") return;
      var k = window.__capG + ":" + pieces;
      if (pieces >= 1 && pieces <= 12 && !window.__cap[k]) {
        window.__cap[k] = board.map(function (r) {
          return r.map(function (c) { return c ? c.t : "."; }).join("");
        }).join("/");
      }
      if (window.__capG === 1 && window.__cap["1:12"]) {
        window.__capG = 2;
        try { start(); } catch (e) {}
        return;
      }
      if (window.__capG === 2 && window.__cap["2:12"]) {
        done = true;
        clearInterval(window.__capTimer);
        window.__capOut = JSON.stringify(window.__cap);
      }
    } catch (e) {}
  }, 30);
  setTimeout(function () {
    if (!window.__capOut) window.__capOut = JSON.stringify({ timeout: true, cap: window.__cap });
  }, 90000);
  return "armed";
})()
