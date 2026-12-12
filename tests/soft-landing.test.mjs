/* 对战 BOT 软降落点回归测试（位棋盘深搜版）
   ----------------------------------------------------------------------------
   构造一个「屋檐下的 2×2 洞」——O 块只能先从左侧空槽软降到底、再横移钻进去，
   纯硬降永远只能落在屋顶上。断言新 BOT 的根计划包含 soft，并且预览落点确实在洞里。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";

const src = fs.readFileSync(path.join(ROOT, "src/shared/deepseek-quad.js"), "utf8");
if (/Tetris/i.test(src)) { console.error("FAIL 源码里出现了不允许的字符串"); process.exit(1); }
const box = makeBotSandbox({ plannerText: src });
const planFn = box.api.eval("aiASimplePlan");
const previewFn = box.api.eval("aiASimplePreview");
const AXES = ["left", "right", "cw", "ccw", "soft", "hard", "hold"];

function mkBoard() {
  const b = Array.from({ length: 40 }, () => new Array(10).fill(null));
  /* 右侧 4 行高墙（列 4..9） */
  for (let r = 36; r < 40; r++) for (let c = 4; c < 10; c++) b[r][c] = "#";
  /* 屋檐：列 2..3 的第 36/37 行有块，下面 38/39 行是 2×2 空腔 */
  for (let r = 36; r < 38; r++) for (let c = 2; c < 4; c++) b[r][c] = "#";
  return b;
}
const board = mkBoard();
const state = {
  board, cur: { type: "O", rot: 0, x: 4, y: 20 }, hold: null, canHold: true,
  next: ["I", "J", "L", "O", "S"], pieces: 40, b2b: false, combo: -1,
  garbage: 0, garbageWaves: [], lines: 0, vs: true,
};

const plan = planFn(state);
if (!Array.isArray(plan) || !plan.length) { console.error("FAIL 没返回计划"); process.exit(1); }
if (!plan.every((a) => AXES.includes(a))) { console.error("FAIL 计划里有非法动作: " + JSON.stringify(plan)); process.exit(1); }
if (plan[plan.length - 1] !== "hard") { console.error("FAIL 计划没有以 hard 收尾: " + JSON.stringify(plan)); process.exit(1); }
if (!plan.some((a) => a === "soft")) { console.error("FAIL 计划里没有 soft（没枚举到软降落点）: " + JSON.stringify(plan)); process.exit(1); }
const pv = previewFn(state, 1, plan);
if (!pv || !pv.length) { console.error("FAIL 没返回落点预览"); process.exit(1); }
const cell = pv[0];
if (!(cell.type === "O" && cell.rot === 0 && cell.x === 2 && cell.y === 38)) {
  console.error("FAIL 应按软降钻进 2×2 空腔（x=2,y=38），实际：" + JSON.stringify(cell) + " plan=" + JSON.stringify(plan));
  process.exit(1);
}
console.log("PASS 软降落点：x=2,y=38 plan=" + JSON.stringify(plan.slice(0, 10)) + (plan.length > 10 ? "…(" + plan.length + ")" : ""));

/* 同一局面两次规划一致（确定性） */
const plan2 = planFn(state);
if (JSON.stringify(plan) !== JSON.stringify(plan2)) { console.error("FAIL 同局面两次规划不一致"); process.exit(1); }
console.log("PASS 同局面 2 次规划一致（deterministic）");
