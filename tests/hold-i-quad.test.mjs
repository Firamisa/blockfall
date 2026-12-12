/* 对战 BOT：hold-I 前瞻回归（位棋盘深搜版）
   ----------------------------------------------------------------------------
   用户局面（seed 1568026501，第 19 块，从截图还原）：
     · 当前块 I，HOLD=T，NEXT=O,L,J,S,O；
     · 正确解：先把 I 存进 HOLD，把换出来的 T 放最右边（rot3 x8），
       下一块再换回 I 竖放做四消。
   新 BOT 是整段 beam 搜索（当前块 + 后 4 块），所以「hold 存 I」应该直接被搜出来。
   断言：1) 首动作是 hold；2) 预览第一块是换出来的 T（rot3 x8）；3) 确定性。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";

const src = fs.readFileSync(path.join(ROOT, "src/shared/deepseek-quad.js"), "utf8");
const box = makeBotSandbox({ plannerText: src });
const planFn = box.api.eval("aiASimplePlan");
const previewFn = box.api.eval("aiASimplePreview");
const AXES = ["left", "right", "cw", "ccw", "soft", "hard", "hold"];

const rows = [
  "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  ".....ZZ...",
  "..SS.LZZ..",
  ".SSLLLSLL.",
  ".ZZTSJJOOI",
  ".ZTTTJJLOO",
  ".IIIILLLOO",
  "GGGGGGGG.G",
  "GGGGGGGG.G",
  "GGGGGGGG.G",
  "GGGGGGGG.G",
];
function makeState() {
  const board = Array.from({ length: 40 }, () => new Array(10).fill(null));
  for (let r = 0; r < 20; r++) for (let c = 0; c < 10; c++) {
    const ch = rows[r][c]; if (ch !== ".") board[r + 20][c] = ch;
  }
  return {
    board, cur: { type: "I", rot: 0, x: 3, y: 20 }, hold: "T", canHold: true,
    next: ["O", "L", "J", "S", "O"], pieces: 18, b2b: false, combo: -1,
    garbage: 0, garbageWaves: [], vs: true,
  };
}
const st = makeState();
const plan = planFn(st);
if (!Array.isArray(plan) || !plan.length) { console.error("FAIL 没返回计划"); process.exit(1); }
if (!plan.every((a) => AXES.includes(a)) || plan[plan.length - 1] !== "hard") {
  console.error("FAIL 计划非法: " + JSON.stringify(plan)); process.exit(1);
}
if (plan[0] !== "hold") {
  console.error("FAIL 当前 I 应先 hold 存起来，实际计划：" + JSON.stringify(plan)); process.exit(1);
}
const pv = previewFn(st, 1, plan);
if (!pv || !pv.length) { console.error("FAIL 没返回落点预览"); process.exit(1); }
const first = pv[0];
if (!(first.type === "T" && first.rot === 3 && first.x === 8)) {
  console.error("FAIL 换出来的 T 应放最右边（rot3 x8），实际：" + JSON.stringify(first) + " plan=" + JSON.stringify(plan));
  process.exit(1);
}
/* 确定性：同状态两次结果一致 */
const plan2 = planFn(makeState());
if (JSON.stringify(plan2) !== JSON.stringify(plan)) { console.error("FAIL 同状态两次计划不一致"); process.exit(1); }
console.log("PASS hold-I 前瞻：plan=" + JSON.stringify(plan.slice(0, 8)) + "… 首落点 T rot3 x8 y" + first.y);
