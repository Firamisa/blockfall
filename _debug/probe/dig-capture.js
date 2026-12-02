(function () {
  /* 抓一个「正在挖洞」的局面，供离线重放（playerState 是实验室闭包内的，外面拿不到，自己拼） */
  var cb = document.getElementById("labSolo");
  if (cb && !cb.checked) cb.click();
  function buildState() {
    var b = [];
    for (var r = 0; r < TOT; r++) {
      var row = [];
      for (var c = 0; c < COLS; c++) { var cd = board[r][c]; row.push(cd ? cd.t : null); }
      b.push(row);
    }
    return {
      board: b, hold: holdType || null, next: queue.slice(0, 5),
      cur: cur ? { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y } : null,
      pieces: pieces | 0, canHold: canHold !== false, __side: "A",
      garbage: (typeof atkTotal === "function") ? atkTotal(playerAtk) : 0,
      garbageOpp: (typeof atkTotal === "function") ? atkTotal(botAtk) : 0,
      garbageWaves: (playerAtk || []).slice(), garbageOppWaves: (botAtk || []).slice(),
      lines: lines | 0, quads: (vsStats.P.clear && vsStats.P.clear[4]) | 0,
      quadsOpp: (vsStats.B.clear && vsStats.B.clear[4]) | 0,
      b2b: !!b2b, combo: (typeof combo === "number" ? combo : 0),
      backfire: !!window.__backfire
    };
  }
  var iv = setInterval(function () {
    try {
      var w = (window.__lab && window.__lab.wells) ? window.__lab.wells() : {};
      if (w.goalA === "dig" && !window.__digState && typeof pieces !== "undefined" && pieces > 12 && cur) {
        window.__digState = JSON.stringify(buildState());
        clearInterval(iv);
      }
    } catch (e) {}
  }, 120);
  setTimeout(function () { try { clearInterval(iv); } catch (e) {} }, 40000);
  return "armed";
})()
