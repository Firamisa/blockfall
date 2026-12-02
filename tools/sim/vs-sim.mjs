/* 对战离线模拟器 CLI（详见 tools/sim/lib.mjs 头部说明）
   ============================================================================
   用法：
     node tools/sim/vs-sim.mjs                          # 当前内置 AI-A（VS 预设）vs Cold Clear，seed 1
     node tools/sim/vs-sim.mjs --a=portfolio --seeds=1-4  # 综合 BOT（portfolio+hold）vs CC
     node tools/sim/vs-sim.mjs --a=simple --seeds=1-8     # 新简单攻击型 AI-A vs CC
     node tools/sim/vs-sim.mjs --a=current --b=current --seeds=1-3  # 内置 vs 内置（同门对打）
     node tools/sim/vs-sim.mjs --a=oldbot --b=cc --seeds=1-3        # 旧版 AI-A vs CC
     node tools/sim/vs-sim.mjs --json --out=_debug/out/vs-run.json
   参数：
     --a= / --b=   current | portfolio | simple | oldbot | cc | script:<planner文件>
     --seeds=1-8 / --seeds=1,2,3
     --n=600       单侧最多放多少块（到上限仍未分胜负 = cap 平局）
     --cc-min-nodes=2000   Cold Clear 强度（页面默认 2000）
     --json / --out=文件 / --trace / --quiet
   退出码：0 = 跑完；2 = 加载失败。 */
import fs from "node:fs";
import path from "node:path";
import {
  ROOT, makeEngineBox, makeCurrentPlanner, makeCcPlannerAdapter,
  makeSimplePlanner, makeOldBotPlanner, makeScriptPlanner, runGame,
} from "./lib.mjs";

function arg(k, d) {
  const m = process.argv.find((a) => a.startsWith("--" + k + "="));
  return m ? m.split("=").slice(1).join("=") : d;
}
const has = (k) => process.argv.includes("--" + k);

function parseSeeds(s) {
  const out = [];
  for (const part of String(s).split(",")) {
    const m = /^(\d+)-(\d+)$/.exec(part.trim());
    if (m) { for (let i = +m[1]; i <= +m[2]; i++) out.push(i); }
    else { const n = parseInt(part, 10); if (Number.isFinite(n)) out.push(n); }
  }
  return out;
}

const ENG = makeEngineBox();
const CC_MIN = parseInt(arg("cc-min-nodes", "2000"), 10);
const MAXP = parseInt(arg("n", "600"), 10);
const SEEDS = parseSeeds(arg("seeds", "1"));
const JSON_OUT = has("json");
const OUT = arg("out", "");
const QUIET = has("quiet");

/* 懒加载：同一进程里多个 seed 复用同一个规划器实例（规划器内部有跨块状态，必须按侧复用） */
async function buildPlanner(spec, sideLabel, cfgOverride) {
  const [kind, rest] = String(spec).split(":");
  if (kind === "current") return makeCurrentPlanner({ mode: "A", portfolio: false, name: sideLabel + ":current" });
  if (kind === "portfolio") return makeCurrentPlanner({ mode: "A", portfolio: true, name: sideLabel + ":portfolio" });
  if (kind === "simple") return makeSimplePlanner({ name: sideLabel + ":simple", override: cfgOverride, file: rest || undefined });
  if (kind === "oldbot") return makeOldBotPlanner({ name: sideLabel + ":oldbot" });
  if (kind === "cc") return await makeCcPlannerAdapter({ minNodes: CC_MIN });
  if (kind === "script") return makeScriptPlanner(rest, { name: sideLabel + ":" + rest });
  throw new Error("未知规划器: " + spec);
}

function fmtPct(x) { return (x * 100).toFixed(1) + "%"; }
function fmtClear(c) { return c[1] + "/" + c[2] + "/" + c[3] + "/" + c[4]; }

async function main() {
  const specA = arg("a", "current");
  const specB = arg("b", "cc");
  let cfgA = null, cfgB = null;
  try { if (arg("a-cfg", "")) cfgA = JSON.parse(arg("a-cfg", "")); } catch (e) { console.error("[FAIL] --a-cfg 不是合法 JSON"); process.exit(2); }
  try { if (arg("b-cfg", "")) cfgB = JSON.parse(arg("b-cfg", "")); } catch (e) { console.error("[FAIL] --b-cfg 不是合法 JSON"); process.exit(2); }
  const results = [];
  for (const seed of SEEDS) {
    /* ⚠ 每局都新建规划器：Cold Clear wasm 核心跨局复用会产生不确定结果（实测同 seed 三次不同），
       内置规划器沙箱也有跨局全局状态。新建一次 ~7ms，代价可以接受。 */
    const plannerA = await buildPlanner(specA, "A", cfgA);
    const plannerB = await buildPlanner(specB, "B", cfgB);
    const r = runGame({ seed, plannerA, plannerB, eng: ENG, maxPieces: MAXP, trace: has("trace") });
    results.push(r);
  }
  /* 汇总 */
  const agg = (k) => {
    const vals = results.map((r) => r[k]);
    return {
      pieces: +(vals.reduce((a, r) => a + r.pieces, 0) / vals.length).toFixed(2),
      atkOut: +(vals.reduce((a, r) => a + r.atkOut, 0) / vals.length).toFixed(2),
      atkSent: +(vals.reduce((a, r) => a + r.atkSent, 0) / vals.length).toFixed(2),
      taken: +(vals.reduce((a, r) => a + r.taken, 0) / vals.length).toFixed(2),
      atkPerPiece: +(vals.reduce((a, r) => a + r.atkPerPiece, 0) / vals.length).toFixed(4),
      sentPerPiece: +(vals.reduce((a, r) => a + r.sentPerPiece, 0) / vals.length).toFixed(4),
      maxH: +(vals.reduce((a, r) => a + r.maxH, 0) / vals.length).toFixed(2),
      actsPerPiece: +(vals.reduce((a, r) => a + r.actsPerPiece, 0) / vals.length).toFixed(2),
      wins: results.filter((r) => r.winner === k).length,
      deaths: results.filter((r) => r.winner !== k && r.winner !== "cap").length,
      caps: results.filter((r) => r.winner === "cap").length,
    };
  };
  const summary = { a: specA, b: specB, seeds: SEEDS, n: MAXP, A: agg("A"), B: agg("B") };

  if (!JSON_OUT) {
    console.log("对战模拟: A=" + specA + "  B=" + specB + "  seeds=" + SEEDS.join(",") + "  n=" + MAXP);
    console.log("seed | winner | A: pieces atk atkSent taken  clear(1/2/3/4) spin | B: pieces atk atkSent taken  clear(1/2/3/4) spin");
    for (const r of results) {
      const A = r.A, B = r.B;
      console.log([
        String(r.seed).padStart(4),
        r.winner.padStart(4),
        "A", String(A.pieces).padStart(4), String(A.atkOut).padStart(5), String(A.atkSent).padStart(5),
        String(A.taken).padStart(5), fmtClear(A.clear).padStart(8), String(A.spinClears).padStart(3), "|",
        "B", String(B.pieces).padStart(4), String(B.atkOut).padStart(5), String(B.atkSent).padStart(5),
        String(B.taken).padStart(5), fmtClear(B.clear).padStart(8), String(B.spinClears).padStart(3),
      ].join(" "));
    }
    console.log("");
    console.log("汇总 (mean/seed):");
    console.log("  A: pieces=" + summary.A.pieces + "  atkOut=" + summary.A.atkOut + "  atkSent=" + summary.A.atkSent +
      "  taken=" + summary.A.taken + "  atk/piece=" + summary.A.atkPerPiece + "  sent/piece=" + summary.A.sentPerPiece +
      "  maxH=" + summary.A.maxH + "  acts/piece=" + summary.A.actsPerPiece);
    console.log("  B: pieces=" + summary.B.pieces + "  atkOut=" + summary.B.atkOut + "  atkSent=" + summary.B.atkSent +
      "  taken=" + summary.B.taken + "  atk/piece=" + summary.B.atkPerPiece + "  sent/piece=" + summary.B.sentPerPiece +
      "  maxH=" + summary.B.maxH + "  acts/piece=" + summary.B.actsPerPiece);
    const winsA = summary.A.wins, winsB = summary.B.wins, caps = summary.A.caps;
    console.log("  战绩: A 胜 " + winsA + " / B 胜 " + winsB + " / 平(cap) " + caps + "  (局数 " + results.length + ")");
  }
  if (OUT) {
    fs.mkdirSync(path.dirname(path.resolve(ROOT, OUT)), { recursive: true });
    fs.writeFileSync(path.resolve(ROOT, OUT), JSON.stringify({ summary, results }, null, 2), "utf8");
    if (!JSON_OUT) console.log("[out] " + OUT);
  }
  if (JSON_OUT) console.log(JSON.stringify({ summary, results }, null, 2));
  return 0;
}

main().then((code) => process.exit(code || 0)).catch((e) => {
  console.error("[FAIL] " + String((e && e.stack) || e).split("\n").slice(0, 12).join("\n"));
  process.exit(2);
});
