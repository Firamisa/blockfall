(() => {
  const A = window.__haudit || { done: true, err: "no-audit" };
  return JSON.stringify({
    done: A.done, err: A.err, target: A.target, steps: A.steps, pieces: A.pieces,
    quads: A.quads, ordinary: A.ordinary, spin: A.spin, fail: A.fail, finalBoard: A.finalBoard,
    wells: A.wells, ms: A.ms, stuck: A.stuck || 0,
    recs: A.recs || []
  });
})()
