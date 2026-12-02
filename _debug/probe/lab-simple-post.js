/* 浏览器实测 AI-A（简单攻击 BOT） vs Cold Clear：POST 统计
   返回 JSON：双方块数/攻击/吃到垃圾/消行分布/spin/最大高度 + 是否用的简单 BOT。 */
(() => {
  const P = (typeof vsStats !== "undefined") ? vsStats.P : {};
  const B = (typeof vsStats !== "undefined") ? vsStats.B : {};
  const st = (s) => ({
    pieces: s.pieces | 0, atk: s.atk | 0, taken: s.taken | 0, lines: s.lines | 0,
    clear: s.clear || [0, 0, 0, 0, 0], spin: s.spin | 0, maxH: s.maxH | 0
  });
  const cb = (id) => { const e = document.getElementById(id); return e ? !!e.checked : null; };
  const sel = document.getElementById("labOppSel");
  let botName = null;
  const bn = document.getElementById("labBotNameA");
  if (bn) botName = bn.textContent;
  /* 前 30 块逐块记录：块型 / 落点 / 消行 / 计划，用来和离线模拟器对照 */
  let log = [];
  try {
    if (typeof playLog !== "undefined" && playLog) {
      log = playLog.slice(0, 30).map((r) => ({
        t: r.type, rot: r.rot, x: r.x, y: r.y, lines: r.lines | 0,
        spin: r.spin ? (r.spin.mini ? "mini" : "ts") : "", plan: (r.plan || []).join(" ").slice(0, 40)
      }));
    }
  } catch (e) {}
  return JSON.stringify({
    a: st(P), b: st(B),
    over: (typeof over !== "undefined") ? !!over : null,
    lastChoice: window.__lastChoice || null,
    sameSeq: cb("labSameSeq"), simpleCb: cb("labSimpleBOT"), portfolioCb: cb("labPortfolio"),
    opp: sel ? sel.value : null, importedName: botName,
    planAborts: (window.__botPlanAbort || []).length,
    rotFails: (window.__botRotFail || []).length,
    rotFailSample: (window.__botRotFail || []).slice(-3),
    planDrops: window.__botPlanDrop | 0,
    preHit: window.__botPreHit | 0,
    workerLog: (window.__botWorkerLog || []).length,
    log30: log,
    planHist: (window.__aiPlanHist || []).slice(-120),
    backfire: (typeof window !== "undefined") ? !!window.__backfire : null,
    nuke: (typeof window !== "undefined") ? !!window.__nuke : null,
    endLog: (window.__endLog || []).slice(-3),
    lastEvents: (typeof vsEvents !== "undefined" && vsEvents) ? vsEvents.slice(-40) : null
  });
})()
