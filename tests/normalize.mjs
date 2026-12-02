/* golden 归一化：把模拟器输出砍成"只反映行为"的稳定结构。
   ----------------------------------------------------------------------------
   必须剔除：ms / planMsP50 / planMsMax 等计时字段（每次运行都不同）。
   保留：每块的落点、动作计划、消行、B2B/combo、井/目标状态、盘面哈希；
         以及整局统计（块数/四消/普通消行/死因）。
   这样重构（不改行为）应当逐块一致；改行为时 golden 会指出第一处不一致。 */
import crypto from "node:crypto";

export function sha(x, n = 16) {
  return crypto.createHash("sha256").update(typeof x === "string" ? x : JSON.stringify(x)).digest("hex").slice(0, n);
}

/* lab-sim（单人对局）: {meta, rows:[{... trace:[...]}]} */
export function normalizeLab(json) {
  const rows = (json.rows || []).map((row) => {
    const tr = (row.trace || []).map((p) => [
      p.p, p.type, p.rot, p.x, p.y, p.lines, p.spin || "", p.lastAction || "", p.lastKick | 0,
      p.b2b ? 1 : 0, p.combo, p.plan || [], p.hold == null ? null : p.hold,
      p.canHold ? 1 : 0, p.next || [], p.wellAfter, p.goalAfter || "", p.tsPinPlan ? 1 : 0,
      sha(p.board || ""),
    ]);
    return {
      seed: row.seed,
      measured: row.measured,
      stop: row.stop,
      well: row.well,
      clean: row.clean,
      fail: row.fail,
      maxH: row.maxH,
      maxHFinal: row.maxHFinal,
      taken: row.taken,
      atkOut: row.atkOut,
      atkSent: row.atkSent,
      garbWaves: row.garbWaves,
      spin: row.spin,
      spinDetail: row.spinDetail,
      ordinaryRaw: row.ordinaryRaw,
      ordinaryDetail: row.ordinaryDetail,
      planErrors: row.planErrors,
      rotFails: row.rotFails,
      planAborts: row.planAborts,
      emergencyReplans: row.emergencyReplans,
      trace: tr,
    };
  });
  return { rows };
}

/* vs-sim（双人对战）: {summary, results:[{A,B,trace:{A,B}}]} */
export function normalizeVs(json) {
  const results = (json.results || []).map((r) => {
    const side = (s) => ({
      pieces: s.pieces, lines: s.lines, clear: s.clear, spinClears: s.spinClears,
      spinDetail: s.spinDetail, atkOut: s.atkOut, atkSent: s.atkSent, canceled: s.canceled,
      taken: s.taken, garbageRises: s.garbageRises, b2bChainMax: s.b2bChainMax,
      maxH: s.maxH, acts: s.acts, actsPerPiece: s.actsPerPiece,
      planErrors: s.planErrors, dead: s.dead, topout: s.topout,
    });
    const trace = (t) => (t || []).map((p) => [
      p.type, p.rot, p.x, p.y, p.lines, p.spin || "", p.b2b ? 1 : 0, p.atk, p.pc ? 1 : 0, p.combo,
    ]);
    return {
      seed: r.seed, winner: r.winner, rounds: r.rounds,
      A: side(r.A), B: side(r.B),
      traceA: trace(r.trace && r.trace.A),
      traceB: trace(r.trace && r.trace.B),
    };
  });
  return { results };
}

/* 找出第一个差异，返回可读路径（用于失败定位） */
export function firstDiff(a, b, p = "$", depth = 0) {
  if (a === b) return null;
  if (depth > 12) return p;
  if (typeof a !== typeof b) return p + " (type " + typeof a + " vs " + typeof b + ")";
  if (a && b && typeof a === "object") {
    if (Array.isArray(a) !== Array.isArray(b)) return p;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return p + ".length (" + a.length + " vs " + b.length + ")";
      for (let i = 0; i < a.length; i++) {
        const d = firstDiff(a[i], b[i], p + "[" + i + "]", depth + 1);
        if (d) return d;
      }
      return null;
    }
    const ka = Object.keys(a), kb = Object.keys(b);
    const keys = new Set([...ka, ...kb]);
    for (const k of keys) {
      const d = firstDiff(a[k], b[k], p + "." + k, depth + 1);
      if (d) return d;
    }
    return null;
  }
  return p + " (" + JSON.stringify(a) + " vs " + JSON.stringify(b) + ")";
}
