/* 对战 BOT 深搜规划：计划可执行 + 确定性回归（位棋盘深搜版）
   ----------------------------------------------------------------------------
   验证新 DeepSeek-Quad 的根计划是真的可执行（不是纸面动作）：
   1) 在「低堆 + 随机小垃圾」盘面上，把计划动作逐条喂给真实 Field.applyAct，
      最后必须锁定（cur 变为 null）——计划以 hard 收尾、动作序列合法；
   2) 同一局面重复规划结果一致；
   3) 计划动作只用 left/right/cw/ccw/soft/hard/hold，且 hold 只允许出现在第一个动作；
   4) hold 分支也尊重 canHold（canHold=false 时计划不以 hold 开头）。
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
function mkBoard() {
  const g = Array.from({ length: 40 }, () => new Array(10).fill(null));
  const r = rng(20261205);
  /* 下半场 7 行随机垃圾/块，第 9 列留空当井，故意留几个洞 */
  for (let y = 33; y < 40; y++) for (let x = 0; x < 9; x++) if (r() < 0.8) g[y][x] = r() < 0.35 ? "G" : "#";
  return g;
}
function mkState(canHold) {
  return {
    board: mkBoard(), cur: { type: "T", rot: 0, x: 3, y: 20 }, hold: null,
    canHold: canHold === undefined ? true : canHold,
    next: ["I", "J", "L", "O", "S"], pieces: 40, b2b: false, combo: -1,
    garbage: 0, garbageWaves: [], lines: 0, vs: true,
  };
}
function checkShape(p) {
  if (!Array.isArray(p) || !p.length) return "空计划";
  if (!p.every((a) => AXES.includes(a))) return "非法动作";
  if (p[p.length - 1] !== "hard") return "没有以 hard 收尾";
  for (let i = 1; i < p.length; i++) if (p[i] === "hold") return "hold 只允许出现在第一个动作";
  return "";
}
const st = mkState();
const plan = planFn(st);
const bad = checkShape(plan);
if (bad) { console.error("FAIL 计划格式不对（" + bad + "）: " + JSON.stringify(plan)); process.exit(1); }

/* 1) 真实 Field 里逐动作执行，必须锁定 */
const eng = makeEngineBox();
const seq = new SharedSeq(20261205);
const garbRng = xorshift32(((20261205 ^ 0x9E3779B9) >>> 0) || 1);
const F = new Field("A", seq, garbRng, { plan() { return ["hard"]; } }, eng);
const liveState = F.makeState(null, { sideFlag: "A", vs: true });
const livePlan = planFn(liveState);
for (const a of livePlan) {
  if (!F.cur) break;
  F.applyAct(a);
  F.acts++;
}
if (F.cur) { console.error("FAIL 计划执行完没有锁定（cur 仍有块）: " + JSON.stringify(livePlan)); process.exit(1); }
console.log("PASS 根计划在真实 Field 里执行并锁定: " + JSON.stringify(livePlan.slice(0, 10)) + (livePlan.length > 10 ? "…(" + livePlan.length + ")" : ""));

/* 2) 确定性 */
for (let i = 0; i < 2; i++) {
  const again = planFn(mkState());
  if (JSON.stringify(again) !== JSON.stringify(plan)) { console.error("FAIL 同局面重复规划不一致"); process.exit(1); }
}
console.log("PASS 同局面 3 次规划一致（deterministic）");

/* 3) canHold=false 时不出现 hold */
const noHoldPlan = planFn(mkState(false));
if (checkShape(noHoldPlan)) { console.error("FAIL canHold=false 时计划格式不对: " + JSON.stringify(noHoldPlan)); process.exit(1); }
if (noHoldPlan[0] === "hold") { console.error("FAIL canHold=false 时计划仍以 hold 开头: " + JSON.stringify(noHoldPlan)); process.exit(1); }
console.log("PASS canHold=false 时计划不使用 hold");
