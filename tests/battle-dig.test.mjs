/* 对战 BOT 的挖掘搜索回归测试
   ----------------------------------------------------------------------------
   验证：
   1) DIG 卡死盘面上，对战 BOT 会启动挖掘 beam 搜索（window.__lastDigInfo 有值）；
   2) thinkMs 越大 → 允许的挖掘层数越深（depth = 1+floor(thinkMs/40)，上限 8），展开数越大；
   3) 同 thinkMs 结果完全可复现（不是墙钟时间截断）；
   4) thinkMs=0 时完全不启用挖掘搜索（行为等同旧路径）。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";

const base = fs.readFileSync(path.join(ROOT, "src/shared/ai-a-simple.js"), "utf8");
const inject = "  try{ globalThis.__battleDigTest = { digSearchPlan: digSearchPlan, digLast: digLast, ctxOf: ctxOf, boardStats: boardStats }; }catch(e){}\n";
const text = base.replace("  try { window.aiASimplePlan = aiASimplePlan; }", inject + "  try { window.aiASimplePlan = aiASimplePlan; }");
if (!text.includes("__battleDigTest")) { console.error("FAIL 无法注入测试出口"); process.exit(1); }
const box = makeBotSandbox({ plannerText: text });
const plan = box.api.eval("aiASimplePlan");
const T = box.api.eval("__battleDigTest");

function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
/* 与探针一致：种子 3 会生成一个「高堆 + 大量洞」的卡死盘面，触发挖掘救援 */
function mkBoard() {
  const TOT = 40, COLS = 10, r = rng(3 * 104729 + 7);
  const rows = 4 + Math.floor(r() * 5), start = TOT - rows;
  const g = Array.from({ length: TOT }, () => new Array(COLS).fill(null));
  for (let y = start; y < TOT; y++) for (let x = 0; x < COLS; x++) if (r() < 0.72) g[y][x] = r() < 0.5 ? "G" : "#";
  return g;
}
function makeState(thinkMs) {
  const types = ["I", "J", "L", "O", "S", "T", "Z"], r = rng(3 * 7919 + 13);
  const q = []; for (let i = 0; i < 8; i++) q.push(types[Math.floor(r() * 7)]);
  const board = mkBoard();
  return { board, cur: { type: q[0], rot: 0, x: q[0] === "O" ? 4 : 3, y: 20 }, hold: null, canHold: true, next: q.slice(1), pieces: 0, b2b: false, combo: -1, garbage: 0, vs: true, thinkMs };
}
function run(thinkMs) {
  box.api.eval("window.__lastDigInfo = null");
  const p = plan(makeState(thinkMs));
  return { plan: JSON.stringify(p), info: box.api.eval("window.__lastDigInfo || null") };
}

/* 1) think=0：不应启动挖掘搜索 */
const off = run(0);
if (off.info) { console.error("FAIL think=0 仍启动挖掘搜索: " + JSON.stringify(off.info)); process.exit(1); }
console.log("PASS think=0 不启用挖掘搜索");

/* 2) 卡死盘面：think=200 启动，且 depth=6（1+floor(200/40)） */
const on = run(200);
if (!on.info) { console.error("FAIL 卡死盘面没有启动挖掘搜索"); process.exit(1); }
if (on.info.depth !== 6) { console.error("FAIL depth 期望 6，实际 " + on.info.depth); process.exit(1); }
if (!(on.info.expands > 0)) { console.error("FAIL 展开数为 0"); process.exit(1); }
console.log("PASS 卡死盘面启动挖掘搜索：depth=" + on.info.depth + " expands=" + on.info.expands + " plan=" + on.plan);

/* 3) 预算越大 → 深度/展开数单调增加；同预算结果可复现 */
const budgets = [20, 40, 80, 120, 200, 400];
let prevDepth = 0, prevExp = 0, firstPlan = null;
for (const ms of budgets) {
  const r = run(ms);
  if (!r.info) { console.error("FAIL think=" + ms + " 没有启动挖掘搜索"); process.exit(1); }
  const expDepth = Math.min(8, 1 + Math.floor(ms / 40));
  if (r.info.depth !== expDepth) { console.error("FAIL think=" + ms + " depth 期望 " + expDepth + "，实际 " + r.info.depth); process.exit(1); }
  if (r.info.expands < prevExp) { console.error("FAIL think 增大但展开数下降: " + prevExp + " -> " + r.info.expands); process.exit(1); }
  const again = run(ms);
  if (again.plan !== r.plan) { console.error("FAIL think=" + ms + " 两次结果不一致"); process.exit(1); }
  prevDepth = r.info.depth; prevExp = r.info.expands;
  if (ms === 40) firstPlan = r.plan;
}
console.log("PASS 时间预算→深度/展开数单调增加（20→400ms: depth 1→8），且同预算可复现");

/* 4) 两次完整规划比较：同 thinkMs 计划一致 */
const a = run(120), b = run(120);
if (a.plan !== b.plan || a.info.depth !== b.info.depth) { console.error("FAIL think=120 两次规划不一致"); process.exit(1); }
console.log("PASS think=120 两次规划一致（plan=" + a.plan + "）");
