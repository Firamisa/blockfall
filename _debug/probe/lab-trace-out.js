/* 配合 lab-trace-init.js：把采样结果和日志一起吐出来 */
(function () {
  function brief(a, n) { return (a || []).slice(0, n || 40); }
  return JSON.stringify({
    seed: (typeof bagSeed === "function") ? bagSeed() : -1,
    pieces: pieces,
    trace: brief(window.__trace, 60),
    spawns: inLog.filter(function (l) { return /SPAWN|HOLD/.test(l); }).slice(0, 30),
    abort: brief(window.__botPlanAbort, 5),
    holdAudit: brief(window.__botHoldAudit, 10),
    reseed: window.__reseedLog || null
  });
})()
