/* 在页面脚本之前注入：抓住「每一块新计划落地时」的完整局面（盘面 / 队列 / 暂存 / 基因），
   方便拿到浏览器里的真实状态去离线复现。 */
window.__caps = [];
(function () {
  function snap() {
    try {
      if (typeof cur === "undefined" || !window.__lab || !window.__lab.debug) return;
      var d = window.__lab.debug();
      var plan = d && d.plan ? d.plan : null;
      var uid = cur ? cur.uid : 0;
      var last = window.__caps[window.__caps.length - 1];
      if (last && last.uid === uid && last.planStr === (plan ? plan.join(",") : "")) return;
      window.__caps.push({
        uid: uid, type: cur ? cur.type : null, hold: holdType,
        pos: cur ? (cur.rot + "|" + cur.x + "|" + cur.y) : null,
        canHold: canHold, queue: queue.slice(0, 7),
        plan: plan, planStr: plan ? plan.join(",") : "",
        board: (d && d.boardA) ? d.boardA : null,
        genes: (window.__lab.genes && window.__lab.genes()) ? window.__lab.genes() : null
      });
      if (window.__caps.length > 40) window.__caps.shift();
    } catch (e) { }
  }
  setInterval(snap, 5);
})();
