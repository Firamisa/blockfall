(function () {
  /* 记录两局「第 N 块锁定后」的场地快照，比较同种子两局堆叠是否一致 */
  window.__cap = {};
  window.__capG = 1;
  var iv = setInterval(function () {
    try {
      var k = window.__capG + ":" + pieces;
      if (pieces >= 1 && pieces <= 14 && !window.__cap[k]) {
        window.__cap[k] = board.map(function (r) {
          return r.map(function (c) { return c ? c.t : "."; }).join("");
        }).join("/");
      }
      if (pieces > 14 && window.__capG === 2) { clearInterval(iv); }
    } catch (e) {}
  }, 40);
  setTimeout(function () {
    window.__capG = 2;
    try { start(); } catch (e) {}
  }, 3400);
  setTimeout(function () {
    window.__capOut = JSON.stringify(window.__cap);
  }, 7000);
  return "armed";
})()
