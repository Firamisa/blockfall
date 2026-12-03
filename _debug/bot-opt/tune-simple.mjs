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
import { ROOT, makeEngineBox, makeCcPlannerAdapter, makeCurrentPlanner, runGame, runSolo } from "../../tools/sim/lib.mjs";
import { makeBotSandbox } from "../../tools/sim/sandbox.mjs";

const arg = (k, d = "") => { const m = process.argv.find((a) => a.startsWith("--" + k + "=")); return m ? m.split("=").slice(1).join("=") : d; };
const has = (k) => process.argv.includes("--" + k);
const PROD = path.join(ROOT, "src/shared/ai-a-simple.js");
const BASE_TEXT = fs.readFileSync(PROD, "utf8");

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
  return {
    name: "simple" + (cfg && Object.keys(cfg).length ? JSON.stringify(cfg) : ""),
    plan(state) { const r = fn(state); return (r && r.length) ? r : ["hard"]; },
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
const JSON_OUT = has("json");
const eng = makeEngineBox();

async function runOne(seed, cfg) {
  const plannerA = makeSimpleVariant(cfg);
  if (OPP === "solo") {
    const r = runSolo({ seed, planner: plannerA, eng, maxPieces: N });
    return { seed, winner: r.dead ? "dead" : "cap", A: { ...r, atkPerPiece: 0, sentPerPiece: 0, taken: 0, dead: r.dead }, B: {} };
  }
  let plannerB;
  if (OPP === "cc") plannerB = await makeCcPlannerAdapter({ minNodes: CC_MIN });
  else if (OPP === "base") plannerB = makeSimpleVariant({});
  else if (OPP === "current") plannerB = makeCurrentPlanner({ mode: "A", portfolio: false });
  else throw new Error("未知 opp: " + OPP);
  const r = runGame({ seed, plannerA, plannerB, eng, maxPieces: N });
  return { seed, winner: r.winner, A: r.A, B: r.B };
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
  };
  const B = OPP === "solo" ? { pieces: 0, atkPerPiece: 0, taken: 0, dead: 0 } : {
    pieces: +avg((r) => r.B.pieces).toFixed(1),
    atkPerPiece: +avg((r) => r.B.atkPerPiece).toFixed(4),
    taken: +avg((r) => r.B.taken).toFixed(2),
    dead: +avg((r) => (r.B.dead ? 1 : 0)).toFixed(2),
  };
  const wins = rows.filter((r) => r.winner === "A").length;
  /* 综合分：对对手造成的垃圾行（B.taken）+ 自己发出的攻击（含被抵消前的量）权重；
     存活块数给一点点（避免为了贪攻击立刻死）。 */
  const fitness = +(avg((r) => r.B.taken) + 0.5 * avg((r) => r.A.atkSent) + 0.01 * avg((r) => r.A.pieces)).toFixed(3);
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
    " pieces=" + r.A.pieces + " quads=" + (r.A.quads || 0) + " dead=" + (r.A.dead ? 1 : 0) + " maxH=" + r.A.maxH + " plan=" + r.A.planP50 + "ms" +
    "  (opp atk/pc=" + r.B.atkPerPiece + ") " + r.wallMs + "ms");
}
if (JSON_OUT && out.length > 1) console.log(JSON.stringify({ all: out }));
