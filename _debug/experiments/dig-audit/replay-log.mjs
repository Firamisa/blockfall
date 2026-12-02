/* 顺序回放一份「每块一条 rec」的对局记录：把记录里的板面/块/队列/暂存逐块喂给当前规划器，
   **状态机全局按真实页面路径自然延续**（goal/well/noDig/quads/pieces 都按上一块的结果带下去），
   得到「当前代码在这个真实对局里会怎么切目标」，同时用记录里的 plan 重放落子算洞状态。

   为什么要这么做：seed42-sync 这类记录的 goal 字段是页面全局（带 stale/竞态），
   而状态机完全由「板面 + pieces + quads」决定 → 这里直接复算，比读记录字段可靠。

   模块：export function replayLog(api, file) → out[]（每块一条）
   CLI：node _debug/dig-audit/replay-log.mjs [_debug/seed42-sync.json] [--dump=out.json] */
import fs from "node:fs";
import path from "node:path";
import { loadPlanner, makeState, GENE_LAB_DEFAULT } from "./sandbox.mjs";

const dir = import.meta.dirname;
const root = path.resolve(dir, "..", "..");

export function replayLog(api, file, opts = {}) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const recs = raw.log || raw.recs || [];
  api.set("botGene", opts.gene || GENE_LAB_DEFAULT);
  api.resetStatics();
  api.set("botGoalSide", "P");
  const out = [];
  let lines = 0, quads = 0, b2b = false, combo = 0;
  let prevGoal = "well", prevWell = -1;
  const boardOf = (rec) => {
    const b = api.emptyBoard();
    const rowIsString = typeof rec.board[0] === "string";
    for (let r = 0; r < api.TOT && r < rec.board.length; r++) {
      const row = rec.board[r];
      for (let c = 0; c < api.COLS; c++) {
        const ch = row[c];
        if (rowIsString ? (ch && ch !== "." && ch !== " ") : (ch !== null && ch !== undefined)) b[r][c] = ch;
      }
    }
    return b;
  };
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    const board = boardOf(rec);
    const h0 = api.holeState(board);
    const maxH0 = api.maxHeight(board);
    const state = makeState(api, {
      board, cur: { type: rec.type, rot: 0, x: rec.type === "O" ? 4 : 3, y: api.BUF },
      next: rec.next || [], hold: rec.hold, canHold: rec.canHold !== false,
      pieces: i, b2b, combo, lines, quads
    });
    /* 状态机全局：按页面做法，规划前 botGoal/well/noDig 取上一块结果 */
    api.set("botGoal", prevGoal);
    api.set("botWellCol", prevWell);
    const full = api.planFull(state);
    /* 用「记录里的 plan」重放这一手（真实对局执行的是它，不是我们算的） */
    let plc = null, cleared = 0, h1 = h0, maxH1 = maxH0;
    if (Array.isArray(rec.plan) && rec.plan.length) {
      plc = api.planPlacement(state, rec.plan);
      if (plc) {
        const ap = api.applyPlacement(board, plc.type, plc.rot, plc.x, plc.y);
        cleared = ap.cleared; h1 = api.holeState(ap.board); maxH1 = api.maxHeight(ap.board);
      }
    }
    const preB2B = b2b, preCombo = combo, preQuads = quads;
    if (cleared === 4) { quads++; b2b = true; combo += 1; }
    else if (cleared > 0) { b2b = false; combo += 1; }
    else combo = 0;
    lines += cleared;
    out.push({
      i, p: i + 1, type: rec.type, plan: rec.plan || [], goalCalc: full.after.goal, goalIn: full.before.goal,
      wellCalc: full.after.well, wellIn: full.wellIn, digOff: full.after.digOff,
      noDigIn: full.before.noDig, noDigOut: full.after.noDig, branch: full.branch,
      computedPlan: full.plan, planMatch: JSON.stringify(full.plan) === JSON.stringify(rec.plan),
      h0, h1, maxH0, maxH1, cleared, plc,
      dCover: h1.cover - h0.cover, dCoverSum: h1.coverSum - h0.coverSum, dHoles: h1.holes - h0.holes,
      recGoal: rec.goal, recWell: rec.well,
      state: {
        board: api.boardToRows(board), cur: { type: rec.type, rot: 0, x: rec.type === "O" ? 4 : 3, y: api.BUF },
        next: rec.next || [], hold: rec.hold, canHold: rec.canHold !== false,
        pieces: i, b2b: preB2B, combo: preCombo, lines: lines - cleared, quads: preQuads
      },
      preState: { goal: full.before.goal, well: full.before.well, noDig: full.before.noDig,
                  quads: full.before.quads, digOff: full.before.digOff }
    });
    prevGoal = full.after.goal;
    prevWell = full.after.well;
  }
  return out;
}

/* CLI */
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const argv = process.argv.slice(2);
  const argFile = argv.find((a) => !a.startsWith("--"));
  const dumpArg = argv.find((a) => a.startsWith("--dump="));
  const file = argFile || path.join(root, "_debug", "seed42-sync.json");
  const api = loadPlanner();
  api.set("botGene", GENE_LAB_DEFAULT);
  const out = replayLog(api, file);
  const n = out.length;
  const goalCount = {};
  for (const r of out) goalCount[r.goalCalc] = (goalCount[r.goalCalc] || 0) + 1;
  console.log("== " + path.basename(file) + " 顺序回放 " + n + " 块 ==");
  console.log("  复算 goal 分布 " + JSON.stringify(goalCount) + "；规划与记录 plan 一致 " +
    out.filter((r) => r.planMatch).length + "/" + n);
  const runs = [];
  for (const r of out) {
    if (!runs.length || runs[runs.length - 1].goal !== r.goalCalc) runs.push({ goal: r.goalCalc, from: r.p, to: r.p, n: 1 });
    else { runs[runs.length - 1].to = r.p; runs[runs.length - 1].n++; }
  }
  console.log("  goal runs: " + runs.map((x) => x.goal + ":" + x.from + "-" + x.to + "(" + x.n + ")").join(" "));
  const dig = out.filter((r) => r.goalCalc === "dig" || r.goalIn === "dig");
  const digBad = dig.filter((r) => r.dCover > 0 || r.dCoverSum > 0);
  console.log("  goal=dig 的手 " + dig.length + "，其中 cover/coverSum 增加 " + digBad.length + " 手");
  for (const r of dig) {
    console.log(`    #${r.p} ${r.type} goal ${r.goalIn}->${r.goalCalc} well ${r.wellIn}->${r.wellCalc} branch=${r.branch} ` +
      `cover ${r.h0.cover}->${r.h1.cover} coverSum ${r.h0.coverSum}->${r.h1.coverSum} holes ${r.h0.holes}->${r.h1.holes} maxH ${r.maxH0}->${r.maxH1}` +
      `${r.dCover > 0 || r.dCoverSum > 0 ? "  <== 埋洞" : ""}`);
  }
  console.log("  == goal=well 且 (maxH>=12 或 holes>=1) 连续段 ==");
  let run = null;
  const flush = () => { if (run && run.n >= 3) console.log(`    #${run.from}..#${run.to} (${run.n}) maxH ${run.minH}..${run.maxH} holes ${run.minHoles}..${run.maxHoles}`); run = null; };
  for (const r of out) {
    const bad = r.goalCalc === "well" && (r.maxH0 >= 12 || r.h0.holes >= 1);
    if (bad) {
      if (!run) run = { from: r.p, to: r.p, n: 0, minH: r.maxH0, maxH: r.maxH0, minHoles: r.h0.holes, maxHoles: r.h0.holes };
      run.to = r.p; run.n++;
      run.minH = Math.min(run.minH, r.maxH0); run.maxH = Math.max(run.maxH, r.maxH0);
      run.minHoles = Math.min(run.minHoles, r.h0.holes); run.maxHoles = Math.max(run.maxHoles, r.h0.holes);
    } else flush();
  }
  flush();
  console.log("  == dig 连续段（>=4 块）=");
  let d = null;
  const flushD = () => {
    if (d && d.n >= 4) console.log(`    #${d.from}..#${d.to} (${d.n}) dCoverSum=${d.dCS >= 0 ? "+" : ""}${d.dCS} dHoles=${d.dH >= 0 ? "+" : ""}${d.dH} coverSum ${d.cs0}->${d.cs1} holes ${d.hol0}->${d.hol1} maxH ${d.h0}->${d.h1} ${d.dCS > 0 ? "<== 越挖越深" : ""}`);
    d = null;
  };
  for (const r of out) {
    if (r.goalIn === "dig") {
      if (!d) d = { from: r.p, to: r.p, n: 0, dCS: 0, dH: 0, cs0: r.h0.coverSum, cs1: r.h1.coverSum, hol0: r.h0.holes, hol1: r.h1.holes, h0: r.maxH0, h1: r.maxH1 };
      d.to = r.p; d.n++; d.dCS += r.dCoverSum; d.dH += r.dHoles;
      d.cs1 = r.h1.coverSum; d.hol1 = r.h1.holes; d.h1 = Math.max(d.h1, r.maxH1);
    } else flushD();
  }
  flushD();
  console.log("  == 最后 5 块 ==");
  for (const r of out.slice(-5)) console.log(`    #${r.p} ${r.type} goal=${r.goalCalc} well=${r.wellCalc} plan=${JSON.stringify(r.plan)} branch=${r.branch} ` +
    `holes ${r.h0.holes}->${r.h1.holes} coverSum ${r.h0.coverSum}->${r.h1.coverSum} maxH ${r.maxH0}->${r.maxH1}`);
  if (dumpArg) {
    const f = dumpArg.split("=")[1] || path.join(dir, "replay-log.json");
    fs.writeFileSync(f, JSON.stringify({ file: path.basename(file), recs: out }, null, 1));
    console.log("→ " + f);
  }
}
