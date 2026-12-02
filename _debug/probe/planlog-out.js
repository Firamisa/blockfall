(() => {
  const a = window.__auto || { done: true, err: "no-auto" };
  const log = window.__botPlanLog || [];
  const iPlans = log.filter((e) => e.plc && e.plc.type === "I");
  const bad = iPlans.filter((e) => e.allWell && e.clears < 4);
  const spare = iPlans.filter((e) => e.secondI);
  return JSON.stringify({
    done: a.done, pieces: a.at, quads: a.quads, ordinary: a.ordinary,
    holes: a.holes, holeCols: a.holeCols, well: a.well, fail: a.fail,
    firstFail: a.firstFail || null,
    stats: { plans: log.length, iPlans: iPlans.length, bad: bad.length, spare: spare.length,
             wellI: iPlans.filter((e) => e.allWell).length },
    iPlans: iPlans.slice(-40),
    bad: bad.slice(-10)
  });
})()
