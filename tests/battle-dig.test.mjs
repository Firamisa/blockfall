/* 对战 BOT 的挖掘搜索回归测试
   ----------------------------------------------------------------------------
   验证：
   1) DIG 卡死盘面上，对战 BOT 会启动挖掘 beam 搜索（window.__lastDigInfo 有值）；
   2) 搜索不再读思考时间预算：state.thinkMs（旧接口）传 0/40/400 结果完全一致；
   3) 搜索深度用满可见信息（当前块 + HOLD + 5 NEXT，最多 7 块），不按 ms 折算层数；
   4) 同局面重复规划完全可复现（确定性，不用墙钟截断）。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";

const base = fs.readFileSync(path.join(ROOT, "src/shared/deepseek-quad.js"), "utf8");
const inject = "  try{ globalThis.__battleDigTest = { digSearchPlan: digSearchPlan, digLast: digLast, ctxOf: ctxOf, boardStats: boardStats }; }catch(e){}\n";
const text = base.replace("  try { window.aiASimplePlan = aiASimplePlan; }", inject + "  try { window.aiASimplePlan = aiASimplePlan; }");
if (!text.includes("__battleDigTest")) { console.error("FAIL 无法注入测试出口"); process.exit(1); }
const box = makeBotSandbox({ plannerText: text });
const plan = box.api.eval("aiASimplePlan");

function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
/* 与探针一致：种子 3 会生成一个「高堆 + 大量洞」的卡死盘面，触发挖掘救援 */
function mkBoard() {
  const TOT = 40, COLS = 10, r = rng(3 * 104729 + 7);
  const rows = 4 + Math.floor(r() * 5), start = TOT - rows;
  const g = Array.from({ length: TOT }, () => new Array(COLS).fill(null));
  for (let y = start; y < TOT; y++) for (let x = 0; x < COLS; x++) if (r() < 0.72) g[y][x] = r() < 0.5 ? "G" : "#";
  return g;
}
function makeState(extra) {
  const types = ["I", "J", "L", "O", "S", "T", "Z"], r = rng(3 * 7919 + 13);
  const q = []; for (let i = 0; i < 8; i++) q.push(types[Math.floor(r() * 7)]);
  const board = mkBoard();
  return Object.assign({ board, cur: { type: q[0], rot: 0, x: q[0] === "O" ? 4 : 3, y: 20 }, hold: null, canHold: true, next: q.slice(1), pieces: 0, b2b: false, combo: -1, garbage: 0, vs: true }, extra || {});
}
function run(extra) {
  box.api.eval("window.__lastDigInfo = null");
  const p = plan(makeState(extra));
  return { plan: JSON.stringify(p), info: box.api.eval("window.__lastDigInfo || null") };
}

/* 1) 卡死盘面：一定启动挖掘搜索，且用满可见 7 块的信息边界 */
const on = run({});
if (!on.info) { console.error("FAIL 卡死盘面没有启动挖掘搜索"); process.exit(1); }
if (!(on.info.depth >= 1 && on.info.depth <= 7)) { console.error("FAIL depth 超出可见 7 块边界: " + on.info.depth); process.exit(1); }
if (on.info.depth < 6) { console.error("FAIL 可见 NEXT=5 时 depth 应接近 7，实际 " + on.info.depth); process.exit(1); }
if (!(on.info.expands > 0)) { console.error("FAIL 展开数为 0"); process.exit(1); }
console.log("PASS 卡死盘面启动挖掘搜索：depth=" + on.info.depth + " expands=" + on.info.expands + " solved=" + on.info.solved + " plan=" + on.plan);

/* 2) 旧 thinkMs 预算接口已失效：0/40/400 结果必须完全一致 */
const a0 = run({ thinkMs: 0 }), a40 = run({ thinkMs: 40 }), a400 = run({ thinkMs: 400 });
if (a0.plan !== a40.plan || a40.plan !== a400.plan) {
  console.error("FAIL thinkMs 仍在影响结果: 0=" + a0.plan + " 40=" + a40.plan + " 400=" + a400.plan);
  process.exit(1);
}
console.log("PASS 旧 thinkMs 预算已不参与决策（0/40/400ms 计划一致）");

/* 3) 同局面重复规划 3 次完全一致 */
const runs = [run({}), run({}), run({})];
if (runs.some((r) => r.plan !== runs[0].plan || r.info.expands !== runs[0].info.expands)) {
  console.error("FAIL 同局面多次规划不一致");
  process.exit(1);
}
console.log("PASS 同局面 3 次规划一致（deterministic，no wall-clock truncation）");
