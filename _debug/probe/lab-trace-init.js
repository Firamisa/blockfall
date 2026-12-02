/* 在页面脚本之前注入：每 8ms 采样一次「当前块 / 持有块 / 计划 / 预览」，
   任何一项变化就记一条。用来复现「第 3 块 S → I 然后立即硬降」。
   配合 DSH_URL 里的 #seed=... 使用。 */
window.__trace = [];
(function () {
  function snap() {
    try {
      if (typeof cur === "undefined" || !window.__lab || !window.__lab.debug) return;
      var d = window.__lab.debug();
      var uid = cur ? cur.uid : 0;
      var plan = (d && d.plan) ? d.plan : null;
      var planStr = plan ? plan.join(",") : "";
      var last = window.__trace[window.__trace.length - 1];
      if (last && last.uid === uid && last.planStr === planStr && last.hold === holdType) return;
      window.__trace.push({
        t: Math.round(performance.now()),
        uid: uid,
        type: cur ? cur.type : null,
        pos: cur ? (cur.rot + "|" + cur.x + "|" + cur.y) : null,
        hold: holdType,
        canHold: canHold,
        queue: queue.slice(0, 7).join(""),
        plan: plan,
        planStr: planStr,
        preview: (d && d.previewA) ? d.previewA.map(function (p) { return p.type + "@" + p.rot + "," + p.x + "," + p.y; }) : null,
        abort: (window.__botPlanAbort || []).length,
        audit: (window.__botHoldAudit || []).length
      });
      if (window.__trace.length > 400) window.__trace.shift();
    } catch (e) { }
  }
  setInterval(snap, 8);
})();
