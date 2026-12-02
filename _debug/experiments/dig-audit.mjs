/* ============================================================================
   AI-A 挖掘 / 行为目标状态机审计（一键复跑）
   ----------------------------------------------------------------------------
   只读加载 src/shared/bot-planner.js，不修改任何源码；输出全部写到 _debug/dig-audit/。

   用法：
     node _debug/dig-audit.mjs                  # 全部：真实对局统计 + 离线自对弈统计 + 片段复盘 + 回归用例
     node _debug/dig-audit.mjs --regen          # 强制重跑离线自对弈（默认复用缓存 sim-*.json）
     node _debug/dig-audit.mjs --write-cases    # 重新生成 _debug/dig-audit/cases-*.json（一般不需要）
     node _debug/dig-audit.mjs --only=real|sim|frags|cases

   数据来源：
     · _debug/seed42-sync.json      真实浏览器对局（每块一条 rec：board/plan/goal/well）
     · _debug/probe/bf-diag.json    backfire-v14 真机诊断日志（dig 30 块不退出、h 14→26、holes 5→23）
     · _debug/dig-audit/sim-*.json  本脚本用当前规划器离线自对弈生成的逐块日志（可 --regen 重现）

   回归用例（cases-*.json）的 expect 字段是「修复后应该满足」的断言；当前代码应该部分 FAIL。
   对应用例期望见 docs/dig-audit-report.md 第 5 节。
   ============================================================================ */
import fs from "node:fs";
import path from "node:path";
import { loadPlanner, makeState, GENE_LAB_DEFAULT } from "./dig-audit/sandbox.mjs";
import { playGame } from "./dig-audit/selfplay.mjs";
import { replayLog } from "./dig-audit/replay-log.mjs";

const DIR = path.join(import.meta.dirname, "dig-audit");
const ROOT = path.resolve(import.meta.dirname, "..");
/* 审计/回归可指定冻结快照：DIG_AUDIT_PLANNER=_debug/dig-audit/planner-snapshot.js
   （不指定就用当前 src/shared/bot-planner.js；报告里的行号以快照 hash 为准） */
const log = (...a) => console.log(...a);
const argv = process.argv.slice(2);
const has = (k) => argv.includes(k);
const onlyArg = (argv.find((a) => a.startsWith("--only=")) || "").split("=")[1] || "";
const want = (sec) => !onlyArg || onlyArg.split(",").includes(sec);
const REGEN = has("--regen");
const WRITE_CASES = has("--write-cases");
const PLAN_FILE = process.env.DIG_AUDIT_PLANNER ? path.resolve(process.env.DIG_AUDIT_PLANNER) : null;
const api = loadPlanner(PLAN_FILE ? { planFile: PLAN_FILE } : {});
if (PLAN_FILE) log("[planner] 使用冻结快照 " + path.relative(ROOT, PLAN_FILE));
api.set("botGene", GENE_LAB_DEFAULT);
const TOT = api.TOT, COLS = api.COLS;

const out = { generatedAt: new Date().toISOString(), sections: {} };

/* ---------- 小工具 ---------- */
/* 规划器全局开关的默认值：每个 fragment / 用例开始前恢复，防止 A/B 实验的 flag 泄漏到下一段 */
const FLAG_LIST = ["BOT_WELL", "BOT_WELL_HARD", "BOT_I_WELL_QUAD_ONLY", "BOT_DIG_ENABLED", "BOT_DIG_OFF_WELL",
  "BOT_WELL_FILL", "BOT_ATK_FIRST", "BOT_PC_HARD", "BOT_PREQUAD_A", "BOT_CLEAN", "BOT_DIG_HEIGHT_W",
  "BOT_DIG_PROGRESS_W", "BOT_DIG_BURY_W", "BOT_CLEAR_DIG_W", "BOT_CLEAR_FILL_W", "BOT_CLEAR_BLOCK_W",
  "BOT_TOP_DIG_W", "BOT_OPEN_HOLE_W", "BOT_NO_ORD_HARD", "BOT_WELL_MAXH", "BOT_TS_A", "BOT_WELL_MAXG",
  "BOT_TOP_W", "BOT_TOP_FROM"];
const FLAG_DEFAULTS = {};
for (const n of FLAG_LIST) FLAG_DEFAULTS[n] = api.get(n);
function restoreFlags() { for (const n of FLAG_LIST) api.set(n, FLAG_DEFAULTS[n]); }
function setPre(pre) {
  restoreFlags();
  api.resetStatics();
  api.set("botGoal", pre.goal || "well");
  api.set("botWellCol", pre.well === undefined ? -1 : pre.well);
  api.set("botWellW", 1);
  api.set("botGoalNoDigUntil", pre.noDig | 0);
  api.set("botGoalQuads", pre.quads | 0);
  api.set("botGoalStackUntil", pre.stackUntil | 0);
  api.set("botGoalDigOffWell", !!pre.digOff);
  api.set("botGoalSide", "P");
  if (pre.flags) for (const [k, v] of Object.entries(pre.flags)) api.set(k, v);
}
function makeSt(s) {
  return makeState(api, {
    board: api.boardFromRows(s.board), cur: s.cur || { type: "T", rot: 0, x: 3, y: api.BUF },
    next: s.next || ["I", "J", "L", "O", "S"], hold: s.hold === undefined ? null : s.hold,
    canHold: s.canHold !== false, pieces: s.pieces | 0, b2b: !!s.b2b, combo: s.combo | 0,
    lines: s.lines | 0, quads: s.quads | 0, quadsOpp: s.quadsOpp | 0,
    garbageWaves: s.garbageWaves || []
  });
}
/* 状态机判据（复算，和 bot-planer 3224-3281 同口径） */
function criteria(full, st) {
  const h0 = full.hole0;
  const wellIn = full.wellIn;
  const topHoleInWell = wellIn >= 0 && h0.holes > 0 && h0.topCol === wellIn;
  const preJudged = wellIn >= 0 && h0.holes > 0 && h0.topCol === wellIn;
  const preCover = preJudged ? h0.cover : 0;
  const goalH = full.maxH0;
  const noDig = (st.pieces | 0) < (full.before.noDig | 0);
  return { goalH, holes: h0.holes, topRow: h0.topRow, topCol: h0.topCol, cover: h0.cover,
    coverSum: h0.coverSum, wellIn, topHoleInWell, preJudged, preCover, noDig,
    digOff: !!full.before.digOff, goalIn: full.before.goal };
}
function topCands(st, n = 8) {
  const list = api.cands(st, n, false);
  if (!Array.isArray(list)) return null;
  const h0 = api.holeState(st.board);
  return list.map((c) => ({ ...c, dCover: c.cover - h0.cover, dCoverSum: c.coverSum - h0.coverSum,
    dHoles: c.holes - h0.holes, neutral: c.coverSum <= h0.coverSum && c.holes <= h0.holes }));
}

/* ============================================================================
   1) 真实对局统计：_debug/seed42-sync.json 顺序回放
   ============================================================================ */
if (want("real")) {
  log("\n########## 1) 真实对局（seed42-sync.json，219 块）顺序回放 ##########");
  const file = path.join(ROOT, "_debug", "seed42-sync.json");
  const recs = replayLog(api, file);
  const goalCount = {};
  for (const r of recs) goalCount[r.goalCalc] = (goalCount[r.goalCalc] || 0) + 1;
  const runs = [];
  for (const r of recs) {
    if (!runs.length || runs[runs.length - 1].goal !== r.goalCalc) runs.push({ goal: r.goalCalc, from: r.p, to: r.p, n: 1 });
    else { runs[runs.length - 1].to = r.p; runs[runs.length - 1].n++; }
  }
  const dig = recs.filter((r) => r.goalCalc === "dig");
  const digBad = dig.filter((r) => r.dCover > 0 || r.dCoverSum > 0);
  /* dig 震动：长度 <=2 的 dig run + 冷却棘轮 */
  const thrash = [];
  for (const run of runs) {
    if (run.goal === "dig" && run.n <= 2) thrash.push(run);
  }
  let noDigRatchet = [];
  for (let i = 1; i < recs.length; i++) {
    if (recs[i].noDigOut > recs[i - 1].noDigOut && recs[i].goalCalc === "well") noDigRatchet.push({ p: recs[i].p, from: recs[i - 1].noDigOut, to: recs[i].noDigOut });
  }
  const highWell = [];
  let cur = null;
  for (const r of recs) {
    const bad = r.goalCalc === "well" && (r.maxH0 >= 12 || r.h0.holes >= 1);
    if (bad) {
      if (!cur) cur = { from: r.p, to: r.p, n: 0, minH: r.maxH0, maxH: r.maxH0, minHoles: r.h0.holes, maxHoles: r.h0.holes };
      cur.to = r.p; cur.n++;
      cur.minH = Math.min(cur.minH, r.maxH0); cur.maxH = Math.max(cur.maxH, r.maxH0);
      cur.minHoles = Math.min(cur.minHoles, r.h0.holes); cur.maxHoles = Math.max(cur.maxHoles, r.h0.holes);
    } else if (cur) { if (cur.n >= 3) highWell.push(cur); cur = null; }
  }
  if (cur && cur.n >= 3) highWell.push(cur);

  log("  复算 goal 分布 " + JSON.stringify(goalCount) + "｜规划与记录 plan 一致 " +
    recs.filter((r) => r.planMatch).length + "/" + recs.length + "（基因每局 ±30% 随机，不一致正常）");
  log("  goal runs: " + runs.map((x) => x.goal + ":" + x.from + "-" + x.to + "(" + x.n + ")").join(" "));
  log("\n  ---- (a) goal=dig 的手 ----");
  for (const r of dig) {
    log(`  #${String(r.p).padStart(3)} ${r.type} goal ${r.goalIn}->${r.goalCalc} well ${r.wellIn}->${r.wellCalc} branch=${r.branch} ` +
      `cover ${r.h0.cover}->${r.h1.cover}(${sgn(r.dCover)}) coverSum ${r.h0.coverSum}->${r.h1.coverSum}(${sgn(r.dCoverSum)}) ` +
      `holes ${r.h0.holes}->${r.h1.holes}(${sgn(r.dHoles)}) maxH ${r.maxH0}->${r.maxH1} plan=${JSON.stringify(r.plan)}` +
      `${r.dCover > 0 || r.dCoverSum > 0 ? "  <== 埋洞" : ""}`);
  }
  log(`  → dig 手 ${dig.length} 条，其中 cover/coverSum 增加 ${digBad.length} 条`);
  log("\n  ---- dig 抖动（长度<=2 的 dig run）与冷却棘轮 ----");
  log("  dig 短 run: " + JSON.stringify(thrash.map((x) => `#${x.from}-${x.to}`).join(", ")));
  log("  noDig 每次退出 +6 的推进: " + JSON.stringify(noDigRatchet.slice(0, 12)));
  log("\n  ---- goal=well 且 (maxH>=12 或 holes>=1) 连续段（>=3 块）----");
  for (const x of highWell) log(`  #${x.from}..#${x.to} (${x.n} 块) maxH ${x.minH}..${x.maxH} holes ${x.minHoles}..${x.maxHoles}`);
  out.sections.real = { goalCount, runs, dig: dig.map((r) => ({ p: r.p, type: r.type, goalIn: r.goalIn, wellIn: r.wellIn,
    branch: r.branch, dCover: r.dCover, dCoverSum: r.dCoverSum, dHoles: r.dHoles, maxH0: r.maxH0, maxH1: r.maxH1 })),
    digBad: digBad.length, thrash, noDigRatchet, highWell };
}

/* ============================================================================
   2) 离线自对弈统计：复用/生成 _debug/dig-audit/sim-*.json
   ============================================================================ */
const SIM_SEEDS = [4, 6, 7, 42];
function ensureSim(seed) {
  const f = path.join(DIR, "sim-" + seed + ".json");
  if (fs.existsSync(f) && !REGEN) return JSON.parse(fs.readFileSync(f, "utf8"));
  const res = playGame(api, { seed, pieces: 400 });
  fs.writeFileSync(f, JSON.stringify({ stat: res.stat, gene: res.gene, log: res.log }));
  return { stat: res.stat, gene: res.gene, log: res.log };
}
const SIM_CACHE = {};
function loadSim(seed) {
  if (!SIM_CACHE[seed]) SIM_CACHE[seed] = ensureSim(seed);
  return SIM_CACHE[seed];
}
/* 在当前离线自对弈日志里找一个「仍然复现」的失败手（不写死块号，重跑自对弈后自动重新定位）：
     kind = digBury        dig 目标下让 cover/coverSum 增加、且候选里存在中性落点
     kind = highstackRaise  maxH>=13 且 plan 把最高高度继续抬高、同时存在"不抬高"的落点
     kind = fallback       PLAIN 兜底（无可用候选）且一手新增 >=5 洞或 coverSum +10
     kind = fallbackDig    同上但 goalIn === "dig"
   返回 { seed, p, r, state, stSpec, pre, full, delta, gene, ... } */
function findSimHand(seed, kind, nth = 0) {
  const j = loadSim(seed);
  const lg = j.log;
  let hits = 0;
  for (let p = 0; p < lg.length; p++) {
    const r = lg[p];
    if (kind === "digBury") {
      if (r.goalIn !== "dig") continue;
      if (!(r.h1.coverSum > r.h0.coverSum || r.h1.cover - r.h0.cover > 0)) continue;
    } else if (kind === "highstackRaise") {
      if (!(r.goalIn === "well" || r.goalIn === "stack")) continue;
      if (!(r.maxH0 >= 13 && r.maxH1 > r.maxH0)) continue;
    } else if (kind === "fallback" || kind === "fallbackDig") {
      if (kind === "fallbackDig" && r.goalIn !== "dig") continue;
      if (kind === "fallback" && r.goalIn === "dig") continue;
      if (r.branch !== "PLAIN") continue;
      if (!(r.h1.holes - r.h0.holes >= 5 || r.h1.coverSum - r.h0.coverSum >= 10)) continue;
    } else continue;
    api.set("botGene", j.gene || GENE_LAB_DEFAULT);
    const { state } = rebuild(lg, p);
    const pre = { goal: r.goalIn, well: r.wellIn, noDig: r.noDigIn, quads: r.quadsIn, digOff: r.digOff };
    setPre(pre);
    const full = api.planFull(state);
    const d = api.planHoleDelta(state, full.plan);
    if (!d) continue;
    const stSpec = { board: api.boardToRows(state.board), cur: state.cur, next: state.next, hold: state.hold,
      canHold: true, pieces: state.pieces, b2b: state.b2b, combo: state.combo, lines: state.lines, quads: state.quads };
    let extra = {};
    if (kind === "digBury") {
      if (!(d.dCoverSum > 0 || d.dCover > 0)) continue;
      const list = topCands(state, 40);
      const neutral = (list || []).filter((c) => c.neutral);
      if (!neutral.length) continue;
      extra = { neutral };
    } else if (kind === "highstackRaise") {
      const maxH0 = api.maxHeight(state.board);
      if (!(d.afterMaxH > maxH0)) continue;
      const list = topCands(state, 42);
      const alt = (list || []).filter((c) => {
        const ap = api.applyPlacement(state.board, state.cur.type, c.rot, c.x, c.y);
        return api.maxHeight(ap.board) <= maxH0;
      });
      if (!alt.length) continue;
      /* 必须存在「修复方向」：开 BOT_TOP_W=2（当前默认关）能把这一手压回不加高 */
      setPre(pre);
      api.set("BOT_TOP_W", 2);
      const full2 = api.planFull(state);
      const d2 = api.planHoleDelta(state, full2.plan);
      restoreFlags();
      if (!(d2 && d2.afterMaxH <= maxH0)) continue;
      extra = { alt, maxH0, topwDelta: d2.afterMaxH - maxH0 };
    } else {
      if (!(d.dHoles >= 5 || d.dCoverSum >= 10)) continue;
      /* 必须真的是兜底链（当前代码这一手也没有搜索分支可用） */
      if (!(full.branch === "PLAIN" || (full.plan.length === 1 && full.plan[0] === "hard"))) continue;
      extra = { dHoles: d.dHoles, dCoverSum: d.dCoverSum };
    }
    if (hits++ === nth) return { seed, p, r, state, stSpec, pre, full, delta: d, gene: j.gene || GENE_LAB_DEFAULT, ...extra };
  }
  return null;
}
function fragFromHand(hand, title, opts) {
  if (!hand) { log(`\n  ---- ${title} ----\n  （当前 sim 日志里没有找到符合条件的局面，跳过）`); return null; }
  api.set("botGene", hand.gene);
  return fragment(`${title}（seed=${hand.seed} p${hand.p}）`, hand.stSpec, hand.pre, opts);
}
function rebuild(seedLog, p) {
  let lines = 0, quads = 0, b2b = false;
  for (let i = 0; i < p; i++) {
    const r = seedLog[i];
    if (r.cleared === 4) { quads++; b2b = true; } else if (r.cleared > 0) b2b = false;
    lines += r.cleared;
  }
  const r = seedLog[p];
  const pad = Array(TOT - r.board.length).fill(".".repeat(COLS));
  const board = api.boardFromRows(pad.concat(r.board));
  return { r, board, state: makeState(api, {
    board, cur: { type: r.type, rot: 0, x: r.curX, y: api.BUF },
    next: r.next.slice(), hold: r.hold, canHold: true, pieces: p, b2b, combo: 0, lines, quads
  }) };
}

if (want("sim")) {
  log("\n########## 2) 离线自对弈统计（sim-*.json，当前规划器）##########");
  const simAgg = { seeds: [], digHands: 0, digBury: 0, digBuryWithNeutral: 0, highWell: [], digNoProgress: [], deaths: [] };
  const simEvents = [];
  for (const seed of SIM_SEEDS) {
    const j = ensureSim(seed);
    const lg = j.log;
    api.set("botGene", j.gene || GENE_LAB_DEFAULT);
    /* goal runs */
    const runs = [];
    for (const r of lg) {
      if (!runs.length || runs[runs.length - 1].goal !== r.goalOut) runs.push({ goal: r.goalOut, from: r.p, to: r.p, n: 1 });
      else { runs[runs.length - 1].to = r.p; runs[runs.length - 1].n++; }
    }
    /* dig 手 + 埋洞 + 中性候选 */
    let digN = 0, buryN = 0, buryNeutral = 0;
    const buryList = [];
    for (const r of lg) {
      if (r.goalIn !== "dig") continue;
      digN++;
      const dCS = r.h1.coverSum - r.h0.coverSum, dC = r.h1.cover - r.h0.cover;
      if (!(dCS > 0 || dC > 0)) continue;
      buryN++;
      const { state } = rebuild(lg, r.p);
      setPre({ goal: r.goalIn, well: r.wellIn, noDig: r.noDigIn, quads: r.quadsIn, digOff: r.digOff });
      const list = topCands(state, 40);
      const neutral = list ? list.filter((c) => c.neutral) : [];
      if (neutral.length) buryNeutral++;
      if (buryList.length < 3) buryList.push({ p: r.p, type: r.type, plan: r.plan, branch: r.branch, dCS, dC, dHoles: r.h1.holes - r.h0.holes,
        candN: list ? list.length : -1, neutralN: neutral.length, neutralBest: neutral[0] || null });
    }
    /* 高堆期 goal 仍是 well/stack（maxH>=BOT_WELL_MAXH=13） */
    const hw = [];
    let cu = null;
    for (const r of lg) {
      const bad = (r.goalOut === "well" || r.goalOut === "stack") && r.maxH0 >= 13;
      if (bad) {
        if (!cu) cu = { from: r.p, to: r.p, n: 0, minH: r.maxH0, maxH: r.maxH0, minHoles: r.h0.holes, maxHoles: r.h0.holes };
        cu.to = r.p; cu.n++;
        cu.minH = Math.min(cu.minH, r.maxH0); cu.maxH = Math.max(cu.maxH, r.maxH0);
        cu.minHoles = Math.min(cu.minHoles, r.h0.holes); cu.maxHoles = Math.max(cu.maxHoles, r.h0.holes);
      } else if (cu) { hw.push(cu); cu = null; }
    }
    if (cu) hw.push(cu);
    /* dig 无进度段 */
    const dnp = [];
    let d = null;
    for (const r of lg) {
      if (r.goalIn === "dig") {
        if (!d) d = { from: r.p, to: r.p, n: 0, dCS: 0, dH: 0, cs0: r.h0.coverSum, cs1: r.h1.coverSum, hol0: r.h0.holes, hol1: r.h1.holes, h0: r.maxH0, h1: r.maxH1 };
        d.to = r.p; d.n++; d.dCS += r.h1.coverSum - r.h0.coverSum; d.dH += r.h1.holes - r.h0.holes;
        d.cs1 = r.h1.coverSum; d.hol1 = r.h1.holes; d.h1 = Math.max(d.h1, r.maxH1);
      } else if (d) { if (d.n >= 6 && d.dCS > 0) dnp.push(d); d = null; }
    }
    if (d && d.n >= 6 && d.dCS > 0) dnp.push(d);
    const death = lg.slice(-3).map((r) => ({ p: r.p, type: r.type, goal: r.goalOut, plan: r.plan, maxH0: r.maxH0, holes: r.h0.holes }));
    /* 出洞 / 普通消行 事件：事件前 3 手 + 事件那手 */
    const firstHole = lg.find((r) => r.h1.holes > 0 && r.h0.holes === 0);
    const firstOrd = lg.find((r) => r.cleared > 0 && r.cleared < 4);
    const around = (idx) => lg.slice(Math.max(0, idx - 3), idx + 1).map((r) => ({ p: r.p, type: r.type, goal: r.goalOut,
      plan: r.plan, branch: r.branch, maxH: r.maxH0, holes: r.h0.holes, cleared: r.cleared }));
    simAgg.seeds.push({ seed, ...j.stat, digN, buryN, buryNeutral, runs: runs.map((x) => x.goal + ":" + x.n).join(","),
      firstHole: firstHole ? firstHole.p : -1, firstOrd: firstOrd ? firstOrd.p : -1 });
    simEvents.push({ seed, firstHole: firstHole ? around(firstHole.p) : [], firstOrd: firstOrd ? around(firstOrd.p) : [] });
    simAgg.digHands += digN; simAgg.digBury += buryN; simAgg.digBuryWithNeutral += buryNeutral;
    simAgg.highWell.push(...hw.map((x) => ({ seed, ...x })));
    simAgg.digNoProgress.push(...dnp.map((x) => ({ seed, ...x })));
    simAgg.deaths.push(...death.map((x) => ({ seed, ...x })));
    log(`  seed=${String(seed).padEnd(2)} 块数 ${String(j.stat.pieces).padStart(3)} 顶死@${String(j.stat.diedAt).padStart(3)} maxH ${j.stat.maxH} quads ${j.stat.quads}` +
      `｜dig ${digN} 手、埋洞 ${buryN} 手（其中 ${buryNeutral} 手存在「不增加 coverSum」的候选）`);
    log(`         goal runs: ${runs.map((x) => x.goal + ":" + x.n).join(",")}`);
    if (buryList.length) log("         埋洞手例: " + JSON.stringify(buryList));
  }
  log("\n  ---- 高堆期（maxH>=13）goal 仍是 well/stack 的连续段 ----");
  for (const x of simAgg.highWell.slice().sort((a, b) => b.n - a.n).slice(0, 12))
    log(`  seed=${x.seed} p${x.from}..${x.to} (${x.n} 块) maxH ${x.minH}..${x.maxH} holes ${x.minHoles}..${x.maxHoles}`);
  log("\n  ---- dig 连续段无进度（>=6 块且 coverSum 净增）----");
  for (const x of simAgg.digNoProgress)
    log(`  seed=${x.seed} p${x.from}..${x.to} (${x.n} 块) dCoverSum=+${x.dCS} dHoles=+${x.dH} coverSum ${x.cs0}->${x.cs1} holes ${x.hol0}->${x.hol1} maxH ${x.h0}->${x.h1}`);
  log("\n  ---- 死亡前最后 3 手 ----");
  for (const x of simAgg.deaths) log(`  seed=${x.seed} p${x.p} ${x.type} goal=${x.goal} plan=${JSON.stringify(x.plan)} maxH=${x.maxH0} holes=${x.holes}`);
  log("\n  ---- 首次出洞 / 首次普通消行 及其前 3 手 ----");
  for (const ev of simEvents) {
    if (ev.firstHole.length) {
      log(`  seed=${ev.seed} 首次出洞 @p${ev.firstHole[ev.firstHole.length - 1].p}:`);
      for (const r of ev.firstHole) log(`    p${r.p} ${r.type} goal=${r.goal} clear=${r.cleared} maxH=${r.maxH} holes=${r.holes} plan=${JSON.stringify(r.plan)} br=${r.branch}`);
    }
    if (ev.firstOrd.length) {
      log(`  seed=${ev.seed} 首次普通消行 @p${ev.firstOrd[ev.firstOrd.length - 1].p}:`);
      for (const r of ev.firstOrd) log(`    p${r.p} ${r.type} goal=${r.goal} clear=${r.cleared} maxH=${r.maxH} holes=${r.holes} plan=${JSON.stringify(r.plan)} br=${r.branch}`);
    }
  }
  log(`\n  → 合计 dig 手 ${simAgg.digHands}，埋洞 ${simAgg.digBury}（${(100 * simAgg.digBury / Math.max(1, simAgg.digHands)).toFixed(0)}%），` +
    `其中 ${simAgg.digBuryWithNeutral} 手存在中性候选却仍选埋洞`);
  out.sections.sim = simAgg;
}

/* ============================================================================
   3) 片段复盘：逐局面调用 botPlanActions，打印状态机判据 / 分支 / 候选
   ============================================================================ */
function fragment(title, stSpec, preSpec, opts = {}) {
  setPre({ ...preSpec, flags: opts.flags });
  const st = makeSt(stSpec);
  const full = api.planFull(st);
  const cr = criteria(full, st);
  const delta = api.planHoleDelta(st, full.plan);
  const cands = topCands(st, opts.n || 6);
  const neutral = cands ? cands.filter((c) => c.neutral) : [];
  log(`\n  ---- ${title} ----`);
  log(`  状态: goalIn=${cr.goalIn} wellIn=${cr.wellIn} noDig=${cr.noDig} digOff=${cr.digOff} | goalH=${cr.goalH} maxH=${cr.goalH} ` +
    `holes=${cr.holes} topRow=${cr.topRow} topCol=${cr.topCol} cover=${cr.cover} coverSum=${cr.coverSum} ` +
    `| preJudged=${cr.preJudged} topHoleInWell=${cr.topHoleInWell} preCover=${cr.preCover}`);
  log(`  当前计划: ${JSON.stringify(full.plan)}  分支=${full.branch} → goalOut=${full.after.goal} wellOut=${full.after.well} noDigOut=${full.after.noDig}`);
  if (delta) log(`  这一手之后: cleared=${delta.cleared} cover ${delta.before.cover}->${delta.after.cover}(${sgn(delta.dCover)}) ` +
    `coverSum ${delta.before.coverSum}->${delta.after.coverSum}(${sgn(delta.dCoverSum)}) holes ${delta.before.holes}->${delta.after.holes}(${sgn(delta.dHoles)}) ` +
    `maxH ${cr.goalH}->${delta.afterMaxH}  落点=${JSON.stringify(delta.plc)}`);
  if (cands) {
    log(`  根层候选 ${cands.length} 个，其中「不增加 coverSum 且不新增洞」的中性候选 ${neutral.length} 个:`);
    for (const c of cands.slice(0, 6)) log(`    rot${c.rot} x${c.x} score=${c.score} lines=${c.lines} dCoverSum=${sgn(c.dCoverSum)} dCover=${sgn(c.dCover)} dHoles=${sgn(c.dHoles)} spawnRoom=${c.spawnRoom}${c.neutral ? " [中性]" : ""}`);
  }
  if (opts.flags) log(`  （实验中 flags=${JSON.stringify(opts.flags)}）`);
  return { cr, plan: full.plan, branch: full.branch, delta, cands, neutral };
}
function fragFromSim(seed, p, title, preOverride, opts) {
  const j = JSON.parse(fs.readFileSync(path.join(DIR, "sim-" + seed + ".json"), "utf8"));
  api.set("botGene", j.gene || GENE_LAB_DEFAULT);
  const { r, state } = rebuild(j.log, p);
  const pre = preOverride || { goal: r.goalIn, well: r.wellIn, noDig: r.noDigIn, quads: r.quadsIn, digOff: r.digOff };
  const stSpec = {
    board: api.boardToRows(state.board), cur: state.cur, next: state.next, hold: state.hold,
    canHold: true, pieces: state.pieces, b2b: state.b2b, combo: state.combo, lines: state.lines, quads: state.quads
  };
  return fragment(title + `（seed=${seed} p${p}）`, stSpec, pre, opts);
}

if (want("frags")) {
  log("\n########## 3) 片段复盘（当前规划器在这些真实局面上的决策）##########");

  /* F1/F2: dig 期埋洞（计划退化/选点把 coverSum 抬高，候选里存在「不增加 coverSum」的落点） */
  const f1 = fragFromHand(findSimHand(6, "digBury", 0), "F1 dig 期计划仍把 coverSum 抬高（候选里有不增加 coverSum 的落点）");
  const f2 = fragFromHand(findSimHand(7, "digBury", 0), "F2 dig 期另一例：coverSum 明显抬高、最高高度也涨");

  /* F3/F4: 候选被过滤光 → 计划退化成 ["hard"]，一手造出大量新洞 */
  const f3 = fragFromHand(findSimHand(7, "fallback", 0) || findSimHand(6, "fallback", 0) || findSimHand(4, "fallback", 0),
    "F3 候选全灭兜底 [\"hard\"]：well/stack 目标下把地形打烂");
  const f4 = fragFromHand(findSimHand(7, "fallbackDig", 0) || findSimHand(6, "fallbackDig", 0) || findSimHand(4, "fallbackDig", 0) || findSimHand(42, "fallbackDig", 0),
    "F4 候选全灭兜底 [\"hard\"]：dig 目标下继续盖洞");

  /* F5: 真实对局里的 dig 抖振 + 冷却棘轮（seed42-sync #130 起） */
  const realDumpFile = path.join(DIR, "replay-seed42-sync.json");
  if (!fs.existsSync(realDumpFile) || REGEN) {
    const recs = replayLog(api, path.join(ROOT, "_debug", "seed42-sync.json"));
    fs.writeFileSync(realDumpFile, JSON.stringify({ file: "seed42-sync.json", recs }, null, 1));
  }
  const realDump = JSON.parse(fs.readFileSync(realDumpFile, "utf8"));
  const rr = realDump.recs[129];   /* #130 */
  log("\n  ---- F5 真实对局 dig 抖动：seed42-sync #130（hole 在井列、noDig 冷却还开着仍进 dig；下一块立刻退出并把 noDig +6）----");
  log(`  记录: #130 goalIn=${rr.goalIn} wellIn=${rr.wellIn} noDigIn=${rr.noDigIn} topCol=${rr.h0.topCol} cover=${rr.h0.cover} maxH0=${rr.maxH0}`);
  log(`  #131(下一块) 计算: goal ${rr.goalCalc}->${realDump.recs[130].goalCalc} noDigOut=${rr.noDigOut} -> ${realDump.recs[130].noDigOut}`);
  /* 把 #130 的完整状态放进 fragment，连跑 3 块验证抖动 */
  let stSpec5 = rr.state;
  let pre5 = rr.preState;
  for (let step = 1; step <= 3; step++) {
    setPre(pre5);
    const st = makeSt(stSpec5);
    const full = api.planFull(st);
    const cr = criteria(full, st);
    const plc = api.planPlacement(st, full.plan);
    const ap = plc ? api.applyPlacement(st.board, plc.type, plc.rot, plc.x, plc.y) : null;
    log(`    step${step} p=${st.pieces} ${st.cur.type}: goal ${cr.goalIn}->${full.after.goal} wellOut=${full.after.well} noDigOut=${full.after.noDig} ` +
      `(状态机判据 goalH=${cr.goalH} holes=${cr.holes} topCol=${cr.topCol} wellIn=${cr.wellIn} preJudged=${cr.preJudged} noDig=${cr.noDig})`);
    if (!ap) break;
    const usedHold = full.plan[0] === "hold";
    let hold = st.hold, next = st.next.slice(), type;
    if (usedHold) { const h = hold; hold = st.cur.type; type = h === null ? next.shift() : h; }
    else type = next.shift();
    next.push(["I", "J", "L", "O", "S", "T", "Z"][(st.pieces + step) % 7]);
    stSpec5 = { board: api.boardToRows(ap.board), cur: { type, rot: 0, x: type === "O" ? 4 : 3, y: api.BUF },
      next, hold, canHold: true, pieces: st.pieces + 1, lines: st.lines + ap.cleared, quads: st.quads, b2b: false, combo: 0 };
    pre5 = { goal: full.after.goal, well: full.after.well, noDig: full.after.noDig, quads: st.quads, digOff: full.after.digOff };
  }

  /* F6: 高堆期（maxH>=13）goal 仍是 well/stack → 继续加高；开 BOT_TOP_W（当前默认 0=关）能把同一手压回不加高 */
  const f6h = findSimHand(7, "highstackRaise", 0);
  if (f6h) log(`\n  ---- F6 高堆继续加高：maxH=${f6h.maxH0}（seed=${f6h.seed} p${f6h.p}）----`);
  fragFromHand(f6h, "F6a 当前代码（BOT_TOP_W=0，计划继续抬高 maxH）");
  fragFromHand(f6h, "F6b 对照：BOT_TOP_W=2（同一手保持 maxH 不升）", { flags: { BOT_TOP_W: 2 } });

  /* F7: bf-diag 真机日志（backfire-v14）：dig 连续 30 块不退出 */
  const bf = JSON.parse(fs.readFileSync(path.join(ROOT, "_debug", "probe", "bf-diag.json"), "utf8"));
  const bfDig = bf.log.filter((r) => r.goal === "dig");
  log("\n  ---- F7 真机 backfire-v14 日志（bf-diag.json）：dig 期没有「无进度退出」----");
  if (bfDig.length) {
    log(`  dig 连续 ${bfDig.length} 条诊断记录（p${bfDig[0].p}..${bfDig[bfDig.length - 1].p}）：h ${bfDig[0].h}→${bfDig[bfDig.length - 1].h}、` +
      `holes ${bfDig[0].holes}→${bfDig[bfDig.length - 1].holes}、digOn=${bfDig[0].digOn} digOff=${bfDig[0].digOff} noDig=${bfDig[0].noDig}`);
    log("  说明：退出条件只有 holes===0 或 goalH<=6（bot-planner.js:3251-3261），botGoalDigAt/DigHoles 记了但从未使用（2327-2328 死变量）");
  }
  out.sections.frags = {
    f1: f1 && { plan: f1.plan, branch: f1.branch, neutral: f1.neutral.length },
    f2: f2 && { plan: f2.plan, branch: f2.branch, neutral: f2.neutral.length },
    f3: f3 && { plan: f3.plan, branch: f3.branch, delta: { dCoverSum: f3.delta.dCoverSum, dHoles: f3.delta.dHoles } },
    f4: f4 && { plan: f4.plan, branch: f4.branch, delta: { dCoverSum: f4.delta.dCoverSum, dHoles: f4.delta.dHoles } },
    bfDig: bfDig.length
  };
}

/* ============================================================================
   4) 回归用例：cases-*.json
   ============================================================================ */
function runCase(c) {
  const checks = [];
  const add = (name, ok, got, want) => checks.push({ name, ok, got, want });
  if (c.kind === "seq") {
    let stSpec = c.state, pre = c.preState;
    let holesSeen = 0;
    for (let step = 1; step <= (c.steps || 3); step++) {
      setPre(pre);
      const st = makeSt(stSpec);
      const h0 = api.holeState(st.board);
      const full = api.planFull(st);
      if (c.expect.digWhileHoles && h0.holes > 0) {
        holesSeen++;
        add(`step${step} 有洞时必须 dig`, full.after.goal === "dig", full.after.goal, "dig");
      }
      const plc = api.planPlacement(st, full.plan);
      const ap = plc ? api.applyPlacement(st.board, plc.type, plc.rot, plc.x, plc.y) : null;
      if (!ap) break;
      const usedHold = full.plan[0] === "hold";
      let hold = st.hold, next = st.next.slice(), type;
      if (usedHold) { const h = hold; hold = st.cur.type; type = h === null ? next.shift() : h; }
      else type = next.shift();
      next.push(["I", "J", "L", "O", "S", "T", "Z"][(st.pieces + step) % 7]);
      stSpec = { board: api.boardToRows(ap.board), cur: { type, rot: 0, x: type === "O" ? 4 : 3, y: api.BUF },
        next, hold, canHold: true, pieces: st.pieces + 1, lines: st.lines + ap.cleared, quads: st.quads, b2b: false, combo: 0 };
      pre = { goal: full.after.goal, well: full.after.well, noDig: full.after.noDig, quads: st.quads, digOff: full.after.digOff };
    }
    return checks;
  }
  setPre(c.preState);
  const st = makeSt(c.state);
  const h0 = api.holeState(st.board);
  const full = api.planFull(st);
  const delta = api.planHoleDelta(st, full.plan);
  const exp = c.expect || {};
  if (exp.goal !== undefined) add("goal", full.after.goal === exp.goal, full.after.goal, exp.goal);
  if (exp.clearedMin !== undefined) add("cleared>=N", delta ? delta.cleared >= exp.clearedMin : false, delta && delta.cleared, exp.clearedMin);
  if (exp.maxHDeltaMax !== undefined) add("maxH 不升", delta ? (delta.afterMaxH - full.maxH0) <= exp.maxHDeltaMax : false,
    delta ? delta.afterMaxH - full.maxH0 : null, exp.maxHDeltaMax);
  if (exp.maxDeltaCoverSum !== undefined) add("coverSum 不增", delta ? delta.dCoverSum <= exp.maxDeltaCoverSum : false, delta && delta.dCoverSum, exp.maxDeltaCoverSum);
  if (exp.maxDeltaCover !== undefined) add("cover 不增", delta ? delta.dCover <= exp.maxDeltaCover : false, delta && delta.dCover, exp.maxDeltaCover);
  return checks;
}

const caseFiles = fs.readdirSync(DIR).filter((f) => /^cases-.*\.json$/.test(f)).sort();
let caseFailsTotal = 0;
if (want("cases") && caseFiles.length) {
  log("\n########## 4) 回归用例（当前代码 vs 修复后期望）##########");
  api.set("botGene", GENE_LAB_DEFAULT);
  restoreFlags();
  let fails = 0;
  const caseOut = [];
  for (const f of caseFiles) {
    const c = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"));
    const checks = runCase(c);
    const ok = checks.every((x) => x.ok);
    if (!ok) fails++;
    log(`\n  [${ok ? "PASS" : "FAIL"}] ${c.name}  (${f})`);
    log(`     ${c.desc}`);
    for (const ch of checks) log(`     ${ch.ok ? "✓" : "✗"} ${ch.name}: 当前=${JSON.stringify(ch.got)} 期望=${JSON.stringify(ch.want)}`);
    caseOut.push({ file: f, name: c.name, ok, checks });
  }
  log(`\n  → 用例 ${caseFiles.length} 个，当前通过 ${caseFiles.length - fails}，失败 ${fails}（失败项就是修复目标）`);
  out.sections.cases = { total: caseFiles.length, fails, cases: caseOut };
  caseFailsTotal = fails;
}

/* ============================================================================
   5) 写汇总 json
   ============================================================================ */
const outFile = path.join(DIR, "audit-out.json");
fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
log("\n汇总 → " + path.relative(ROOT, outFile));
/* --strict：回归用。任何用例失败 → 退出码 1（修复后应 0） */
if (has("--strict") && caseFailsTotal > 0) {
  log(`--strict: ${caseFailsTotal} 个用例失败 → 退出码 1`);
  process.exitCode = 1;
}

/* ============================================================================
   6) --write-cases：从数据生成回归用例（修复后回归用；一般不用重跑）
   ============================================================================ */
function b2bQuadsTo(logArr, p) {
  let lines = 0, quads = 0, b2b = false;
  for (let i = 0; i < p; i++) {
    const r = logArr[i];
    if (r.cleared === 4) { quads++; b2b = true; } else if (r.cleared > 0) b2b = false;
    lines += r.cleared;
  }
  return { lines, quads, b2b };
}
if (WRITE_CASES) {
  api.set("botGene", GENE_LAB_DEFAULT);
  /* ---- case 1: dig 期不得埋洞（从当前 sim 自动定位：dig 目标 + 存在中性候选却选了埋洞）---- */
  {
    const hand = findSimHand(6, "digBury", 0) || findSimHand(7, "digBury", 0);
    if (!hand) log("!! 没找到 digBury 局面，跳过 case1");
    else {
      const c = {
        name: "dig-no-bury",
        desc: "dig 模式下允许的落点不得让最高洞 cover / 全场 coverSum 增加：本局面当前计划让 coverSum 增加 " +
          hand.delta.dCoverSum + "、且候选里有「不增加 coverSum」的落点。",
        kind: "single",
        source: `离线自对弈 seed${hand.seed} p${hand.p}（当前规划器）`,
        state: hand.stSpec,
        preState: { goal: "well", well: hand.r.wellIn, noDig: 0, quads: hand.r.quadsIn, digOff: false },
        expect: { goal: "dig", maxDeltaCoverSum: 0, maxDeltaCover: 0 }
      };
      fs.writeFileSync(path.join(DIR, "cases-dig-no-bury.json"), JSON.stringify(c, null, 1));
      log("写出 cases-dig-no-bury.json（seed" + hand.seed + " p" + hand.p + "）");
    }
  }
  /* ---- case 2: 进入 dig 后不得 1 块就退出（真实对局 seed42-sync #130）---- */
  {
    const dump = JSON.parse(fs.readFileSync(path.join(DIR, "replay-seed42-sync.json"), "utf8"));
    const rr = dump.recs[129];
    const c = {
      name: "dig-no-thrash",
      desc: "洞还在（holes>0）时，dig 至少要保持 3 块。真实对局 #130 在 noDig 冷却仍开着时靠 preJudged 进入 dig，#131 下一块就因 goalH<=8 退出并把 noDig 再 +6 → dig/well 每块抖动、冷却棘轮上涨，off-well dig 被永久锁死。",
      kind: "seq",
      steps: 3,
      source: "真实对局 _debug/seed42-sync.json #130（顺序回放复算）",
      state: rr.state,
      preState: rr.preState,
      expect: { digWhileHoles: true }
    };
    fs.writeFileSync(path.join(DIR, "cases-dig-no-thrash.json"), JSON.stringify(c, null, 1));
    log("写出 cases-dig-no-thrash.json");
  }
  /* ---- case 3: 高堆时不得继续抬高最大高度（从当前 sim 自动定位）---- */
  {
    const hand = findSimHand(7, "highstackRaise", 0) || findSimHand(4, "highstackRaise", 0) || findSimHand(6, "highstackRaise", 0);
    if (!hand) log("!! 没找到 highstackRaise 局面，跳过 case3");
    else {
      const c = {
        name: "highstack-no-more-height",
        desc: `maxH=${hand.maxH0} >= BOT_WELL_MAXH(13) 时不应继续抬高最大高度：当前计划让 maxH ${hand.maxH0}→${hand.delta.afterMaxH}，` +
          `而候选里存在不抬高 maxH 的落点。期望：maxH 不增加（片段复盘 F6b 用 BOT_TOP_W=2 可直接做到）。`,
        kind: "single",
        source: `离线自对弈 seed${hand.seed} p${hand.p}（当前规划器）`,
        state: hand.stSpec,
        preState: hand.pre,
        expect: { maxHDeltaMax: 0 }
      };
      fs.writeFileSync(path.join(DIR, "cases-highstack-no-more-height.json"), JSON.stringify(c, null, 1));
      log("写出 cases-highstack-no-more-height.json（seed" + hand.seed + " p" + hand.p + "）");
    }
  }
  /* ---- case 4: 高堆 + 井外洞时，冷却不该挡住 dig ---- */
  {
    const b = api.emptyBoard();
    const hh = [14, 14, 15, 14, 14, 14, 0, 14, 14, 14];
    for (let c = 0; c < 10; c++) for (let k = 0; k < hh[c]; k++) b[39 - k][c] = "#";
    b[27][2] = 0;   /* col2 的洞：row27，cover=2；井列 6 空 → 洞在井外 */
    const c = {
      name: "highstack-dig-overrides-cooldown",
      desc: "maxH=15、井外有洞（col2 row27 cover2）时，状态机必须进 dig；当前 off-well 入口要求 pieces>=botGoalNoDigUntil，冷却期间（noDig=106）被挡住 → goal 仍是 well。实测 dig/well 抖动会把 noDig 每两块的 +6 推高，这会让 off-well dig 永久进不去。",
      kind: "single",
      source: "构造局面（结构来自 seed42-sync #130-134 的冷却棘轮 + 高堆井外洞场景）",
      state: { board: api.boardToRows(b), cur: { type: "T", rot: 0, x: 3, y: api.BUF },
        next: ["I", "J", "L", "O", "S"], hold: null, canHold: true, pieces: 100, b2b: false, combo: 0, lines: 30, quads: 8 },
      preState: { goal: "well", well: 6, noDig: 106, quads: 8, digOff: false },
      expect: { goal: "dig" }
    };
    fs.writeFileSync(path.join(DIR, "cases-highstack-dig-cooldown.json"), JSON.stringify(c, null, 1));
    log("写出 cases-highstack-dig-cooldown.json");
  }
  /* ---- case 5（对照组，当前应 PASS）：高堆 + 井外洞、无冷却时必须进 dig ---- */
  {
    const b = api.emptyBoard();
    const hh = [14, 14, 15, 14, 14, 14, 0, 14, 14, 14];
    for (let c = 0; c < 10; c++) for (let k = 0; k < hh[c]; k++) b[39 - k][c] = "#";
    b[27][2] = 0;
    const c = {
      name: "highstack-enter-dig (control)",
      desc: "对照用例：maxH=15、井外有洞（col2 row27 cover2）、无冷却 → 必须先切 dig。当前代码应当 PASS，用来证明断言框架本身不是恒失败。",
      kind: "single",
      source: "构造局面（与 cases-highstack-dig-cooldown 同盘面，去掉冷却）",
      state: { board: api.boardToRows(b), cur: { type: "T", rot: 0, x: 3, y: api.BUF },
        next: ["I", "J", "L", "O", "S"], hold: null, canHold: true, pieces: 100, b2b: false, combo: 0, lines: 30, quads: 8 },
      preState: { goal: "well", well: 6, noDig: 0, quads: 8, digOff: false },
      expect: { goal: "dig" }
    };
    fs.writeFileSync(path.join(DIR, "cases-highstack-enter-dig.json"), JSON.stringify(c, null, 1));
    log("写出 cases-highstack-enter-dig.json（对照）");
  }
}

function sgn(x) { return (x > 0 ? "+" : "") + x; }
