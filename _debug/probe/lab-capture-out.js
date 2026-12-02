(function () {
  var caps = window.__caps || [];
  /* 找第一个「3 号块是 S 且计划以 hold 开头」的样本，没有就返回前几块 */
  var idx = -1;
  for (var i = 0; i < caps.length; i++) {
    if (caps[i].type === "S" && caps[i].plan && caps[i].plan[0] === "hold") { idx = i; break; }
  }
  var pick = idx >= 0 ? caps[idx] : null;
  return JSON.stringify({
    seed: (typeof bagSeed === "function") ? bagSeed() : -1,
    found: !!pick,
    sample: pick,
    brief: caps.slice(0, 8).map(function (c) {
      return { uid: c.uid, type: c.type, hold: c.hold, queue: c.queue.join(""), plan: c.planStr };
    })
  });
})()
