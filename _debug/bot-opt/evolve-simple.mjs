#!/usr/bin/env node
/* 对战 BOT 稳定性优先的离线进化调参（路线 A）
   ----------------------------------------------------------------------------
   目标：堆叠稳定优先（无压力/低压力不死、洞少、峰值低），攻击作为次要项。
   环境：确定性垃圾训练（runTraining）三个场景：
     none = 无垃圾（250 块上限）
     low  = 低压力（第20块后每40块4行，200块上限）
     std  = 标准固定波次（默认波次，180块上限）
   训练种子固定（none=3, low=5, std=1），最终用验证种子（none=7, low=11, std=4）复核。
   并行：worker_threads，默认 min(6, cores)。
   用法：
     node _debug/bot-opt/evolve-simple.mjs
     EVOLVE_POP=6 EVOLVE_GENS=4 EVOLVE_WORKERS=6 node ...
     EVOLVE_QUICK=1  → 小预算自测
   输出：_debug/bot-opt/evolve-result.json + 控制台进度。 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { ROOT, makeBotSandbox } from "../../tools/sim/sandbox.mjs";
import { makeEngineBox, runTraining } from "../../tools/sim/lib.mjs";

const BASE = fs.readFileSync(path.join(ROOT, "src/shared/ai-a-simple.js"), "utf8");
const PARAMS = [
  { k: "W_HOLE", min: 48, max: 90, step: 1 },
  { k: "W_COVER", min: 2, max: 8, step: 0.5 },
  { k: "W_RUN", min: 6, max: 30, step: 1 },
  { k: "W_FILL", min: 4, max: 24, step: 1 },
  { k: "W_OCC_WELL", min: 1800, max: 3200, step: 100 },
  { k: "W_DEAD_H", min: 30, max: 120, step: 5 },
  { k: "W_HIGH_RISK", min: 200, max: 800, step: 20 },
  { k: "DIG_HOLES", min: 2, max: 5, step: 1 },
  { k: "DIG_THINK_DEFAULT", min: 0, max: 40, step: 5 },
  { k: "W_HEIGHT_CLEAR", min: 0, max: 400, step: 20 },
  { k: "HOLD_PENALTY", min: 0, max: 20, step: 2 },
  { k: "W_HOLD_I", min: 200, max: 900, step: 50 }
];
const ENVS = {
  none: { maxPieces: 240, waveStart: 999999, waveEvery: 999999, seeds: [3, 21] },
  low: { maxPieces: 180, waveStart: 20, waveEvery: 40, waveRows: 4, waveGrowthEvery: 999, waveRowsCap: 4, seeds: [5, 19, 23, 37] },
  std: { maxPieces: 160, waveStart: 10, waveEvery: 12, waveRows: 4, waveGrowthEvery: 6, waveRowsCap: 6, seeds: [1, 8, 17] }
};
/* 最终验收：全新种子（不参与训练/验证选择） */
const VALID_ENVS = {
  none: { ...ENVS.none, maxPieces: 240, seeds: [31] },
  low: { ...ENVS.low, maxPieces: 180, seeds: [41, 43] },
  std: { ...ENVS.std, maxPieces: 160, seeds: [25] }
};
const POP = Math.max(2, parseInt(process.env.EVOLVE_POP || "6", 10));
const GENS = Math.max(1, parseInt(process.env.EVOLVE_GENS || "4", 10));
const WORKERS = Math.max(1, Math.min(parseInt(process.env.EVOLVE_WORKERS || "0", 10) || Math.min(6, os.cpus().length), 8));
const QUICK = process.env.EVOLVE_QUICK === "1";
const OUT = path.join(ROOT, "_debug/bot-opt/evolve-result.json");
const LOG = path.join(ROOT, "_debug/bot-opt/evolve.log");

function readDefaults() {
  const d = {};
  for (const p of PARAMS) {
    const m = new RegExp("\\bvar\\s+" + p.k + "\\s*=\\s*(-?[0-9.]+)\\s*;").exec(BASE);
    if (!m) throw new Error("param not found: " + p.k);
    d[p.k] = parseFloat(m[1]);
  }
  return d;
}
function makeVariantText(cfg) {
  let text = BASE;
  for (const [k, v] of Object.entries(cfg || {})) {
    const re = new RegExp("(\\bvar\\s+" + k + "\\s*=\\s*)(-?[0-9.]+)(\\s*;)");
    if (!re.test(text)) throw new Error("cfg key not found: " + k);
    text = text.replace(re, "$1" + v + "$3");
  }
  return text;
}
function metricsOf(r) {
  const tr = r.trace || [];
  const hs = tr.map(t => t.maxH || 0).slice().sort((a, b) => a - b);
  const p90 = hs.length ? hs[Math.floor(hs.length * 0.9)] : 0;
  const hsSum = tr.reduce((a, t) => a + (t.holes || 0), 0);
  return {
    pieces: r.pieces, dead: !!r.dead,
    atkPerPiece: r.pieces ? r.atkOut / r.pieces : 0,
    quadsPer100: r.pieces ? 100 * (r.clear[4] || 0) / r.pieces : 0,
    linesPerPiece: r.pieces ? r.lines / r.pieces : 0,
    avgHoles: tr.length ? hsSum / tr.length : 0,
    hp90: p90, hmax: hs.length ? hs[hs.length - 1] : 0
  };
}
function aggMetrics(runs) {
  const n = runs.length;
  const avg = (f) => runs.reduce((a, r) => a + f(r), 0) / n;
  const hs = [];
  for (const r of runs) for (const t of (r.trace || [])) hs.push(t.maxH || 0);
  hs.sort((a, b) => a - b);
  const hp90 = hs.length ? hs[Math.floor(hs.length * 0.9)] : 0;
  const holes = [];
  for (const r of runs) {
    const tr = r.trace || [];
    holes.push(tr.length ? tr.reduce((a, t) => a + (t.holes || 0), 0) / tr.length : 0);
  }
  return {
    piecesMin: Math.min(...runs.map(r => r.pieces)),
    piecesAvg: +avg(r => r.pieces).toFixed(1),
    deadAny: runs.some(r => r.dead),
    atkPerPiece: +avg(r => r.pieces ? r.atkOut / r.pieces : 0).toFixed(4),
    quadsPer100: +avg(r => r.pieces ? 100 * (r.clear[4] || 0) / r.pieces : 0).toFixed(2),
    comboMax: Math.max(0, ...runs.map(r => r.comboMax | 0)),
    ordinaryClears: +avg(r => ((r.clear[1] || 0) + (r.clear[2] || 0) + (r.clear[3] || 0))).toFixed(1),
    linesPerPiece: +avg(r => r.pieces ? r.lines / r.pieces : 0).toFixed(3),
    avgHoles: +(holes.reduce((a, b) => a + b, 0) / n).toFixed(2),
    hp90, hmax: hs.length ? hs[hs.length - 1] : 0,
    ms: runs.reduce((a, r) => a + (r.ms || 0), 0)
  };
}
function evaluate(cfg) {
  const plannerText = makeVariantText(cfg);
  const box = makeBotSandbox({ plannerText });
  const fn = box.api.eval("aiASimplePlan");
  const planner = { name: "bot", plan(s) { return fn(s) || ["hard"]; } };
  const eng = WORKER_ENG || (WORKER_ENG = makeEngineBox());
  const out = {};
  for (const [name, env] of Object.entries(ENVS)) {
    const runs = env.seeds.map(seed => runTraining({ seed, planner, eng,
      maxPieces: env.maxPieces, waveStart: env.waveStart, waveEvery: env.waveEvery,
      waveRows: env.waveRows, waveGrowthEvery: env.waveGrowthEvery, waveRowsCap: env.waveRowsCap }));
    out[name] = aggMetrics(runs);
  }
  return out;
}
function fitness(m, cfg) {
  const minSurv = k => Math.max(0, Math.min(1, m[k].piecesMin / ENVS[k].maxPieces));
  const avgSurv = k => Math.max(0, Math.min(1, m[k].piecesAvg / ENVS[k].maxPieces));
  /* 先保证各环境最差种子不死，再谈稳定 */
  let f = 160 * minSurv("none") + 260 * minSurv("low") + 100 * minSurv("std");
  f += 25 * avgSurv("none") + 35 * avgSurv("low") + 20 * avgSurv("std");
  /* 洞/高度：硬指标（W_HOLE/W_COVER 已有下限，不能靠降罚换生存） */
  f -= 10 * m.none.avgHoles + 10 * m.low.avgHoles + 8 * m.std.avgHoles;
  f -= 2 * Math.max(0, m.none.hp90 - 10) + 2 * Math.max(0, m.low.hp90 - 12) + 2 * Math.max(0, m.std.hp90 - 12);
  /* 普通消行/Combo 放开；四消优先，Combo/攻击为辅 */
  f += 6 * m.none.quadsPer100 + 8 * m.low.quadsPer100 + 10 * m.std.quadsPer100;
  f += 20 * m.std.atkPerPiece + 8 * m.low.atkPerPiece;
  f += 2 * m.std.comboMax + 1 * m.low.comboMax + 1 * m.none.comboMax;
  /* 正则：不要离默认值太远，降低过拟合 */
  if (cfg && DEFAULTS) {
    let l1 = 0;
    for (const p of PARAMS) l1 += Math.abs((cfg[p.k] ?? 0) - DEFAULTS[p.k]) / (p.max - p.min);
    f -= 45 * (l1 / PARAMS.length);
  }
  return +f.toFixed(4);
}
function roundParam(p, v) {
  let x = Math.max(p.min, Math.min(p.max, v));
  if (p.step) x = Math.round(x / p.step) * p.step;
  const dec = (String(p.step).split(".")[1] || "").length;
  return +x.toFixed(dec);
}
function gauss() {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function perturb(cfg, sigma) {
  const out = {};
  for (const p of PARAMS) {
    const span = p.max - p.min;
    out[p.k] = roundParam(p, (cfg[p.k] ?? 0) + span * sigma * gauss());
  }
  return out;
}
function keyOf(cfg) {
  return PARAMS.map(p => p.k + "=" + cfg[p.k]).join(";");
}

let WORKER_ENG = null;
let DEFAULTS = null;
if (!isMainThread) {
  parentPort.on("message", (job) => {
    try { parentPort.postMessage({ id: job.id, ok: true, metrics: evaluate(job.cfg) }); }
    catch (e) { parentPort.postMessage({ id: job.id, ok: false, error: String((e && e.stack) || e) }); }
  });
} else {
  const workers = [];
  for (let i = 0; i < WORKERS; i++) workers.push(new Worker(new URL(import.meta.url)));
  let nextId = 0;
  const pending = new Map();
  for (const w of workers) {
    w.on("message", (msg) => {
      const p = pending.get(msg.id); if (!p) return;
      pending.delete(msg.id); p.resolve(msg);
    });
    w.on("error", (e) => { for (const p of pending.values()) p.reject(e); pending.clear(); });
  }
  function evalBatch(configs) {
    return Promise.all(configs.map((cfg) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      const w = workers[id % workers.length];
      w.postMessage({ id, cfg });
    }))).then(msgs => msgs.map((m, i) => {
      if (!m.ok) throw new Error("worker eval failed: " + m.error);
      return { cfg: configs[i], metrics: m.metrics, fitness: fitness(m.metrics, configs[i]) };
    }));
  }
  async function main() {
    const t0 = Date.now();
    const logLines = [];
    const defaults = readDefaults();
    DEFAULTS = defaults;
    const log = (s) => { logLines.push(s); console.log(s); try { fs.appendFileSync(LOG, s + "\n"); } catch (e) {} };
    fs.writeFileSync(LOG, "");
    log("EVOLVE start workers=" + WORKERS + " pop=" + POP + " gens=" + GENS + " quick=" + QUICK);
    let bestCfg = defaults;
    let bestEval = (await evalBatch([bestCfg]))[0];
    const baselineEval = bestEval;
    log("baseline fit=" + bestEval.fitness + " metrics=" + JSON.stringify(bestEval.metrics));
    let sigma = parseFloat(process.env.EVOLVE_SIGMA || (QUICK ? "0.12" : "0.22"));
    let evalCount = 1;
    for (let gen = 1; gen <= GENS; gen++) {
      const cands = [];
      const seen = new Set([keyOf(bestCfg)]);
      while (cands.length < POP - 1) {
        const c = perturb(bestCfg, sigma);
        const k = keyOf(c); if (seen.has(k)) continue;
        seen.add(k); cands.push(c);
      }
      const tGen = Date.now();
      const rows = await evalBatch(cands);
      evalCount += rows.length;
      rows.sort((a, b) => b.fitness - a.fitness);
      if (rows[0].fitness > bestEval.fitness) { bestCfg = rows[0].cfg; bestEval = rows[0]; }
      log("gen " + gen + " best=" + rows[0].fitness + " currentBest=" + bestEval.fitness +
        " evalN=" + evalCount + " ms=" + (Date.now() - tGen) + " sigma=" + sigma.toFixed(3));
      for (const r of rows.slice(0, 3)) log("  cand fit=" + r.fitness + " piecesMin=" + r.metrics.none.piecesMin + "/" + r.metrics.low.piecesMin + "/" + r.metrics.std.piecesMin +
        " holes=" + r.metrics.none.avgHoles.toFixed(2) + "/" + r.metrics.low.avgHoles.toFixed(2) + "/" + r.metrics.std.avgHoles.toFixed(2));
      sigma *= 0.72;
    }
    /* 验证集：最好配置 vs 默认 */
    const plannerOf = (cfg) => {
      const box = makeBotSandbox({ plannerText: makeVariantText(cfg) });
      const fn = box.api.eval("aiASimplePlan");
      return { plan(s) { return fn(s) || ["hard"]; } };
    };
    const eng = makeEngineBox();
    function evalValidation(cfg) {
      const planner = plannerOf(cfg);
      const out = {};
      for (const [name, env] of Object.entries(VALID_ENVS)) {
        const runs = env.seeds.map(seed => runTraining({ seed, planner, eng,
          maxPieces: env.maxPieces, waveStart: env.waveStart, waveEvery: env.waveEvery,
          waveRows: env.waveRows, waveGrowthEvery: env.waveGrowthEvery, waveRowsCap: env.waveRowsCap }));
        out[name] = aggMetrics(runs);
      }
      return { metrics: out, fitness: fitness(out, cfg) };
    }
    const valDefault = evalValidation(defaults);
    const valBest = evalValidation(bestCfg);
    log("VALID default fit=" + valDefault.fitness + " metrics=" + JSON.stringify(valDefault.metrics));
    log("VALID best    fit=" + valBest.fitness + " metrics=" + JSON.stringify(valBest.metrics));
    const diff = {};
    for (const p of PARAMS) if (defaults[p.k] !== bestCfg[p.k]) diff[p.k] = { from: defaults[p.k], to: bestCfg[p.k] };
    const result = {
      generatedAt: new Date().toISOString(),
      params: PARAMS,
      defaults, bestCfg, diff,
      train: { baseline: baselineEval, best: bestEval },
      validation: { default: valDefault, best: valBest },
      evalCount, elapsedMs: Date.now() - t0
    };
    fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
    log("SAVED " + OUT + " elapsed=" + ((Date.now() - t0) / 1000).toFixed(1) + "s");
    log("DIFF " + JSON.stringify(diff));
    for (const w of workers) w.terminate();
    process.exitCode = 0;
  }
  main().catch((e) => {
    console.error("EVOLVE FAIL", e && e.stack || e);
    for (const w of workers) w.terminate();
    process.exitCode = 1;
  });
}
