/* 对战 BOT 深搜规划回归测试（位棋盘深搜版）
   ----------------------------------------------------------------------------
   验证新 DeepSeek-Quad 的搜索：
   1) 在「高堆 + 多洞」的卡死盘面上能给出合法的根动作计划（末尾 hard）；
   2) 同一局面重复规划 3 次结果完全一致（确定性，不读墙钟 / 不依赖时间预算）；
   3) 在真实 Field 里执行 30 块不抛异常（planErrors 为 0）；
   4) 不支持旧版 thinkMs 时间预算接口——传不同值结果一致。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";
import { makeEngineBox, SharedSeq, Field, xorshift32 } from "../tools/sim/lib.mjs";

const src = fs.readFileSync(path.join(ROOT, "src/shared/deepseek-quad.js"), "utf8");
const box = makeBotSandbox({ plannerText: src });
const planFn = box.api.eval("aiASimplePlan");
const AXES = ["left", "right", "cw", "ccw", "soft", "hard", "hold"];

function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
/* 高堆 + 大量洞的卡死盘面 */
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
  return Object.assign({
    board, cur: { type: q[0], rot: 0, x: q[0] === "O" ? 4 : 3, y: 20 },
    hold: null, canHold: true, next: q.slice(1), pieces: 0, b2b: false, combo: -1, garbage: 0, vs: true,
  }, extra || {});
}
function legal(p) {
  return Array.isArray(p) && p.length > 0 && p.every((a) => AXES.includes(a)) && p[p.length - 1] === "hard";
}

/* 1) 卡死盘面：计划合法 */
const st = makeState();
const p1 = planFn(st);
if (!legal(p1)) { console.error("FAIL 卡死盘面的计划非法: " + JSON.stringify(p1)); process.exit(1); }
console.log("PASS 卡死盘面给出合法计划: " + JSON.stringify(p1.slice(0, 10)) + (p1.length > 10 ? "…(" + p1.length + ")" : ""));

/* 2) 同局面 3 次规划完全一致 */
const runs = [planFn(makeState()), planFn(makeState()), planFn(makeState())];
if (runs.some((r) => JSON.stringify(r) !== JSON.stringify(runs[0]))) {
  console.error("FAIL 同局面多次规划不一致");
  process.exit(1);
}
console.log("PASS 同局面 3 次规划一致（deterministic，no wall-clock truncation）");

/* 3) 旧 thinkMs 时间预算接口已失效：不同 thinkMs 结果一致 */
const a0 = JSON.stringify(planFn(makeState({ thinkMs: 0 })));
const a40 = JSON.stringify(planFn(makeState({ thinkMs: 40 })));
const a400 = JSON.stringify(planFn(makeState({ thinkMs: 400 })));
if (a0 !== a40 || a40 !== a400) { console.error("FAIL thinkMs 仍在影响结果: " + a0 + " / " + a40 + " / " + a400); process.exit(1); }
console.log("PASS 旧 thinkMs 预算已不参与决策（0/40/400ms 计划一致）");

/* 4) 真实 Field 里执行 30 块不抛异常 */
const eng = makeEngineBox();
const seq = new SharedSeq(1568026501);
const garbRng = xorshift32(((1568026501 ^ 0x9E3779B9) >>> 0) || 1);
const F = new Field("A", seq, garbRng, { plan(s) { const r = planFn(s); return (r && r.length) ? r : ["hard"]; } }, eng);
let guard = 0;
while (!F.dead && F.pieces < 30 && guard++ < 200) F.stepPiece(null, { sideFlag: "A", vs: true });
if (F.planErrors.length) { console.error("FAIL 规划抛异常: " + F.planErrors[0]); process.exit(1); }
console.log("PASS 真实 Field 执行 " + F.pieces + " 块无异常（planErrors=0）");
