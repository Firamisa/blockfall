(function () {
  var log = window.__botPlanLog || [];
  var out = {
    pieces: (typeof vsStats !== "undefined" ? vsStats.P.pieces : -1),
    holdAudit: (window.__botHoldAudit || []).slice(0, 6),
    planAbort: (window.__botPlanAbort || []).slice(0, 3),
    reseed: window.__reseedLog || null,
    first: log.slice(0, 8).map(function (e) {
      return {
        uid: e.uid, type: e.type, hold: e.hold, next: e.next, well: e.well, goal: e.goal,
        src: e.src, plan: e.plan, plc: e.plc, cols: e.cols, clears: e.clears, allWell: e.allWell,
        secondI: e.secondI, pq: e.pq
      };
    })
  };
  return JSON.stringify(out);
})()
