(function () {
  /* Backfire 单人诊断：采样目标状态 / 堆高 / 洞 / 井列，记录作用域变化 */
  window.__bfLog = [];
  var lastKey = "";
  var iv = setInterval(function () {
    try {
      if (typeof pieces === "undefined" || typeof board === "undefined") return;
      var w = (window.__lab && window.__lab.wells) ? window.__lab.wells() : {};
      var holes = 0;
      for (var c = 0; c < COLS; c++) { var seen = false; for (var r = 0; r < TOT; r++) { if (board[r][c]) seen = true; else if (seen) holes++; } }
      var st = vsStats.P || {};
      var key = (w.goalA || "?") + "|" + (w.A === undefined ? "?" : w.A) + "|" + pieces;
      if (key !== lastKey) {
        lastKey = key;
        if (window.__bfLog.length < 400) {
          window.__bfLog.push({ t: Date.now(), p: pieces | 0, goal: w.goalA || "?", well: w.A,
            h: (typeof stackHeight === "function" ? stackHeight(board) : -1), holes: holes,
            q: (st.clear && st.clear[4]) | 0, ord: [st.clear && st.clear[1] | 0, st.clear && st.clear[2] | 0, st.clear && st.clear[3] | 0],
            digOn: (typeof BOT_DIG_ENABLED !== "undefined") ? BOT_DIG_ENABLED : null,
            digOff: (typeof BOT_DIG_OFF_WELL !== "undefined") ? BOT_DIG_OFF_WELL : null,
            noDig: (typeof botGoalNoDigUntil !== "undefined") ? botGoalNoDigUntil : null });
        }
      }
    } catch (e) {}
  }, 250);
  setTimeout(function () { try { clearInterval(iv); } catch (e) {} }, 60000);
  return "armed";
})()
