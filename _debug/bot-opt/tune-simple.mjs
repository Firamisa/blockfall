#!/usr/bin/env node
/* 简单 BOT 参数/策略离线评估器（_debug/bot-opt）
   ----------------------------------------------------------------------------
   生产版 src/shared/ai-a-simple.js 的常量是硬编码的；这里读源码文本，按 --cfg
   覆盖 `var NAME = 数值;` 后再包进沙箱（与页面同款引擎依赖），然后用 vs-sim 的对局核心
   跑固定种子，输出攻击/块、存活块数、胜负。

   用法：
     node _debug/bot-opt/tune-simple.mjs --opp=cc --seeds=1-2 --n=300
     node _debug/bot-opt/tune-simple.mjs --opp=cc --cfg='{"W_GARBAGE_LINE":240}' --seeds=1-4 --n=300
     node _debug/bot-opt/tune-simple.mjs --opp=base --seeds=1-4 --n=300   # 和当前生产版同门对打
     node _debug/bot-opt/tune-simple.mjs --sweep=_debug/bot-opt/sweep1.json --opp=cc --seeds=1-3 --n=250
   --sweep 文件格式：[{"name":"g240","cfg":{"W_GARBAGE_LINE":240}}, ...]
   ---------------------------------------------------------------------------- */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeEngineBox, makeCcPlannerAdapter, makeCurrentPlanner, runGame, runSolo, runTraining } from "../../tools/sim/lib.mjs";
import { makeBotSandbox } from "../../tools/sim/sandbox.mjs";

const arg = (k, d = "") => { const m = process.argv.find((a) => a.startsWith("--" + k + "=")); return m ? m.split("=").slice(1).join("=") : d; };
const has = (k) => process.argv.includes("--" + k);
const PROD = path.join(ROOT, "src/shared/ai-a-simple.js");
const BASE_TEXT = fs.readFileSync(PROD, "utf8");

/* 盘面质量指标（每个块规划前采样一次）：洞数/覆盖/1 格宽深凹槽区域数 */
function boardMetrics(bd) {
  const TOT = bd.length, COLS = bd[0].length;
  const h = [];
  let holes = 0, cover = 0;
  for (let c = 0; c < COLS; c++) {
    let seen = false, colH = 0, prev = 0;
    for (let r = 0; r < TOT; r++) {
      if (bd[r][c]) { if (!seen) { seen = true; colH = TOT - r; } prev++; }
      else if (seen) { holes++; cover += prev; }
    }
    h.push(colH);
  }
  /* 1 格宽、深度 >=2 的「只有 I 能填」竖槽（两侧同高有块；排除最深/最空的井列） */
  let io = 0;
  for (let c = 0; c < COLS; c++) {
    let depth = 0;
    for (let r = TOT - 1; r >= 0; r--) {
      if (bd[r][c]) { if (depth >= 2) io++; break; }
      const l = c === 0 ? true : !!bd[r][c - 1];
      const rt = c === COLS - 1 ? true : !!bd[r][c + 1];
      if (l && rt) depth++;
    }
  }
  return { holes, cover, io, maxH: Math.max(...h) };
}

function makeSimpleVariant(cfg) {
  let text = BASE_TEXT;
  for (const [k, v] of Object.entries(cfg || {})) {
    const re = new RegExp("(\\bvar\\s+" + k + "\\s*=\\s*)(-?[0-9.]+)(\\s*;)");
    if (!re.test(text)) throw new Error("cfg key not found in ai-a-simple.js: " + k);
    text = text.replace(re, "$1" + v + "$3");
  }
  const box = makeBotSandbox({ plannerText: text });
  const fn = box.api.eval("aiASimplePlan");
  if (typeof fn !== "function") throw new Error("variant 没导出 aiASimplePlan");
  const metrics = { samples: 0, holes: 0, cover: 0, io: 0, maxH: 0 };
  return {
    name: "simple" + (cfg && Object.keys(cfg).length ? JSON.stringify(cfg) : ""),
    metrics,
    plan(state) {
      try {
        const m = boardMetrics(state.board);
        metrics.samples++; metrics.holes += m.holes; metrics.cover += m.cover;
        metrics.io += m.io; metrics.maxH += m.maxH;
      } catch (e) {}
      const r = fn(state); return (r && r.length) ? r : ["hard"];
    },
  };
}

function parseSeeds(s) {
  const out = [];
  for (const part of String(s).split(",")) {
    const m = /^(\d+)-(\d+)$/.exec(part.trim());
    if (m) { for (let i = +m[1]; i <= +m[2]; i++) out.push(i); }
    else { const n = parseInt(part, 10); if (Number.isFinite(n)) out.push(n); }
  }
  return out;
}

const SEEDS = parseSeeds(arg("seeds", "1-2"));
const N = parseInt(arg("n", "300"), 10);
const OPP = arg("opp", "cc");
const CC_MIN = parseInt(arg("cc-min", "2000"), 10);
/* 垃圾训练参数（--opp=training 时生效） */
const WAVE_EVERY = parseInt(arg("wave-every", "12"), 10);
const WAVE_START = parseInt(arg("wave-start", "10"), 10);
const WAVE_ROWS = parseInt(arg("wave-rows", "4"), 10);
const WAVE_GROWTH = parseInt(arg("wave-growth-every", "6"), 10);
const WAVE_CAP = parseInt(arg("wave-cap", "6"), 10);
const JSON_OUT = has("json");
const eng = makeEngineBox();

async function runOne(seed, cfg) {
  const plannerA = makeSimpleVariant(cfg);
  if (OPP === "solo") {
    const r = runSolo({ seed, planner: plannerA, eng, maxPieces: N });
    return { seed, winner: r.dead ? "dead" : "cap", A: { ...r, atkPerPiece: 0, sentPerPiece: 0, taken: 0, dead: r.dead, metrics: plannerA.metrics }, B: {} };
  }
  if (OPP === "training") {
    const r = runTraining({ seed, planner: plannerA, eng, maxPieces: N,
      waveEvery: WAVE_EVERY, waveStart: WAVE_START, waveRows: WAVE_ROWS, waveGrowthEvery: WAVE_GROWTH, waveRowsCap: WAVE_CAP });
    return { seed, winner: r.dead ? "dead" : "cap", A: { ...r, metrics: plannerA.metrics }, B: {} };
  }
  let plannerB;
  if (OPP === "cc") plannerB = await makeCcPlannerAdapter({ minNodes: CC_MIN });
  else if (OPP === "base") plannerB = makeSimpleVariant({});
  else if (OPP === "current") plannerB = makeCurrentPlanner({ mode: "A", portfolio: false });
  else throw new Error("未知 opp: " + OPP);
  const r = runGame({ seed, plannerA, plannerB, eng, maxPieces: N });
  return { seed, winner: r.winner, A: { ...r.A, metrics: plannerA.metrics }, B: r.B };
}

async function evalCfg(cfg) {
  const rows = [];
  for (const seed of SEEDS) rows.push(await runOne(seed, cfg));
  const n = rows.length;
  const avg = (f) => rows.reduce((a, r) => a + f(r), 0) / n;
  const A = {
    pieces: +avg((r) => r.A.pieces).toFixed(1),
    atkPerPiece: +avg((r) => r.A.atkPerPiece).toFixed(4),
    sentPerPiece: +avg((r) => r.A.sentPerPiece).toFixed(4),
    taken: +avg((r) => r.A.taken).toFixed(1),
    maxH: +avg((r) => r.A.maxH).toFixed(1),
    planP50: +avg((r) => (r.A.planMs && r.A.planMs.p50) || 0).toFixed(1),
    holesAvg: +avg((r) => { const m = r.A.metrics; return m && m.samples ? m.holes / m.samples : 0; }).toFixed(2),
    ioAvg: +avg((r) => { const m = r.A.metrics; return m && m.samples ? m.io / m.samples : 0; }).toFixed(2),
    coverAvg: +avg((r) => { const m = r.A.metrics; return m && m.samples ? m.cover / m.samples : 0; }).toFixed(1),
  };
  const B = (OPP === "solo" || OPP === "training") ? { pieces: 0, atkPerPiece: 0, taken: 0, dead: 0 } : {
    pieces: +avg((r) => r.B.pieces).toFixed(1),
    atkPerPiece: +avg((r) => r.B.atkPerPiece).toFixed(4),
    taken: +avg((r) => r.B.taken).toFixed(2),
    dead: +avg((r) => (r.B.dead ? 1 : 0)).toFixed(2),
  };
  const wins = rows.filter((r) => r.winner === "A").length;
  /* 综合分：对对手造成的垃圾行（B.taken）+ 自己发出的攻击（含被抵消前的量）权重；
     存活块数给一点点（避免为了贪攻击立刻死）。 */
  /* training：无对手可伤害 → 用「攻击产出 + 存活」做综合分（固定垃圾压力下比较 BOT 强弱） */
  const fitness = OPP === "training"
    ? +(0.5 * avg((r) => r.A.atkOut) + 0.02 * avg((r) => r.A.pieces) + 0.05 * avg((r) => (r.A.metrics && r.A.metrics.samples) ? r.A.metrics.holes / r.A.metrics.samples : 0)).toFixed(3)
    : +(avg((r) => r.B.taken) + 0.5 * avg((r) => r.A.atkSent) + 0.01 * avg((r) => r.A.pieces)).toFixed(3);
  return { cfg: cfg || {}, seeds: SEEDS, n: N, opp: OPP, A, B, wins, fitness, results: rows.map((r) => ({ seed: r.seed, winner: r.winner, apc: +r.A.atkPerPiece.toFixed(4), sent: r.A.atkSent, pieces: r.A.pieces, bTaken: r.B.taken })) };
}

const sweepFile = arg("sweep", "");
const cfgJson = arg("cfg", "");
let configs = [{}];
if (sweepFile) configs = JSON.parse(fs.readFileSync(path.resolve(ROOT, sweepFile), "utf8"));
else if (cfgJson) configs = [{ cfg: JSON.parse(cfgJson) }];
const out = [];
for (const c of configs) {
  const cfg = c.cfg || c;
  const t0 = Date.now();
  const r = await evalCfg(cfg);
  r.name = c.name || "base";
  r.wallMs = Date.now() - t0;
  out.push(r);
  if (JSON_OUT) console.log(JSON.stringify(r));
  else console.log(r.name.padEnd(22) + " fit=" + String(r.fitness).padStart(7) +
    " atk/pc=" + r.A.atkPerPiece + " sent=" + (r.A.sentPerPiece * r.A.pieces).toFixed(1) +
    " pieces=" + r.A.pieces + " quads=" + (r.A.quads || 0) + " dead=" + (r.A.dead ? 1 : 0) + " maxH=" + r.A.maxH + " holes=" + r.A.holesAvg + " io=" + r.A.ioAvg + " plan=" + r.A.planP50 + "ms" +
    "  (opp atk/pc=" + r.B.atkPerPiece + ") " + r.wallMs + "ms");
}
if (JSON_OUT && out.length > 1) console.log(JSON.stringify({ all: out }));
