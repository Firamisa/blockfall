/* 对战 BOT：hold-I 的「两步 I 四消」前瞻回归
   ----------------------------------------------------------------------------
   用户局面（seed 1568026501，第 19 块，从截图还原）：
     · 当前块 I，HOLD=T，NEXT=O,L,J,S,O；没有空井列（well=-1，DIG 模式）；
     · 正确解：hold 存 I → 把 T 放最右边（rot3 x8）→ 下一块 hold 掉 → 换回 I 竖放最左列，
       立刻四消掉 4 行（其中包含下方垃圾行）。
   旧评估只看「换出来的 T」这一手的 immediate 分，会选中间第 3~4 列；
   现在 hold-I 分支会检查「换回 I 能否立即四消」，并给该落点固定奖励。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";

const base = fs.readFileSync(path.join(ROOT, "src/shared/ai-a-simple.js"), "utf8");
const box = makeBotSandbox({ plannerText: base });
const planFn = box.api.eval("aiASimplePlan");
const previewFn = box.api.eval("aiASimplePreview");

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
function makeState(){
  const board = Array.from({ length: 40 }, () => new Array(10).fill(null));
  for (let r = 0; r < 20; r++) for (let c = 0; c < 10; c++) {
    const ch = rows[r][c]; if (ch !== ".") board[r + 20][c] = ch;
  }
  return { board, cur: { type: "I", rot: 0, x: 3, y: 20 }, hold: "T", canHold: true,
    next: ["O", "L", "J", "S", "O"], pieces: 18, b2b: false, combo: -1,
    garbage: 0, garbageWaves: [], vs: true, thinkMs: 40 };
}
const st = makeState();
const plan = planFn(st);
if (!Array.isArray(plan) || !plan.length) { console.error("FAIL 没返回计划"); process.exit(1); }
if (plan[0] !== "hold") { console.error("FAIL 当前 I 应先 hold 存起来，实际计划：" + JSON.stringify(plan)); process.exit(1); }
const pv = previewFn(st, 1, plan);
if (!pv || !pv.length) { console.error("FAIL 没返回落点预览"); process.exit(1); }
const first = pv[0];
if (!(first.type === "T" && first.rot === 3 && first.x === 8 && first.y === 30)) {
  console.error("FAIL 换出来的 T 应放最右边 rot3 x8 y30，实际：" + JSON.stringify(first) + " plan=" + JSON.stringify(plan));
  process.exit(1);
}
/* 确定性：同状态两次结果一致 */
const plan2 = planFn(makeState());
if (JSON.stringify(plan2) !== JSON.stringify(plan)) { console.error("FAIL 同状态两次计划不一致"); process.exit(1); }
console.log("PASS hold-I 前瞻：plan=" + JSON.stringify(plan.slice(0, 8)) + "… 首落点 T rot3 x8 y30");
