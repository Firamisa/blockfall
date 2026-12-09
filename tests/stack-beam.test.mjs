/* 堆叠 beam 规划回归测试
   ----------------------------------------------------------------------------
   验证 DeepSeek-Quad 的堆叠 beam：
   1) STACK_BEAM_ON=1 时 stackBeamSearch 能返回一条根动作（计划非空、可执行格式）；
   2) 同一局面重复规划完全一致（确定性，不读墙钟）；
   3) 根动作计划是合法动作序列（left/right/cw/ccw/soft/hard/hold，末尾 hard）。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";

const src = fs.readFileSync(path.join(ROOT, "src/shared/deepseek-quad.js"), "utf8");
if (!/var STACK_BEAM_ON = [01];/.test(src)) { console.error("FAIL 找不到 STACK_BEAM_ON 常量"); process.exit(1); }
const text = src.replace(/var STACK_BEAM_ON = [01];/, "var STACK_BEAM_ON = 1;");
const inject = "  try{ globalThis.__stackTest = { rootsOf: rootsOf, stackBeamSearch: stackBeamSearch, ctxOf: ctxOf }; }catch(e){}\n";
const injected = text.replace("  try { window.aiASimplePlan = aiASimplePlan; }", inject + "  try { window.aiASimplePlan = aiASimplePlan; }");
if (!injected.includes("__stackTest")) { console.error("FAIL 无法注入测试出口"); process.exit(1); }
const box = makeBotSandbox({ plannerText: injected });
const plan = box.api.eval("aiASimplePlan");
const T = box.api.eval("__stackTest");
const AXES = ["left", "right", "cw", "ccw", "soft", "hard", "hold"];

function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function mkBoard() {
  const g = Array.from({ length: 40 }, () => new Array(10).fill(null));
  const r = rng(20261205);
  /* 下半场 9 行随机垃圾/块，第 9 列留空当井，故意留 2~3 个洞 */
  for (let y = 31; y < 40; y++) for (let x = 0; x < 9; x++) if (r() < 0.8) g[y][x] = r() < 0.35 ? "G" : "#";
  return g;
}
function makeState() {
  return {
    board: mkBoard(), cur: { type: "T", rot: 0, x: 3, y: 20 }, hold: null, canHold: true,
    next: ["I", "J", "L", "O", "S"], pieces: 40, b2b: false, combo: -1, garbage: 0,
    garbageWaves: [], lines: 0, vs: true,
  };
}
function legal(p) {
  return Array.isArray(p) && p.length > 0 && p.every((a) => AXES.includes(a)) && p[p.length - 1] === "hard";
}

const st = makeState();
const roots = T.rootsOf(st);
if (!Array.isArray(roots) || !roots.length) { console.error("FAIL rootsOf 为空"); process.exit(1); }
const best = T.stackBeamSearch(st, roots);
if (!best || !best.plan || !best.plan.length) { console.error("FAIL stackBeamSearch 没有返回计划"); process.exit(1); }
if (!legal(best.plan)) { console.error("FAIL stackBeamSearch 计划非法: " + JSON.stringify(best.plan)); process.exit(1); }
console.log("PASS stackBeamSearch 返回合法计划: " + JSON.stringify(best.plan.slice(0, 12)) + (best.plan.length > 12 ? "…(" + best.plan.length + ")" : ""));

const best2 = T.stackBeamSearch(makeState(), T.rootsOf(makeState()));
if (JSON.stringify(best.plan) !== JSON.stringify(best2.plan)) { console.error("FAIL stackBeamSearch 两次结果不一致"); process.exit(1); }

const p1 = plan(makeState()), p2 = plan(makeState());
if (!legal(p1)) { console.error("FAIL aiASimplePlan 计划非法: " + JSON.stringify(p1)); process.exit(1); }
if (JSON.stringify(p1) !== JSON.stringify(p2)) { console.error("FAIL aiASimplePlan 同局面两次规划不一致"); process.exit(1); }
console.log("PASS aiASimplePlan（STACK_BEAM_ON=1）同局面 2 次规划一致: " + JSON.stringify(p1.slice(0, 12)));
