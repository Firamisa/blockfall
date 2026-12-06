/* BOT 软降落点回归测试
   ----------------------------------------------------------------------------
   验证「对战 BOT」的搜索不是只枚举出生列硬降 ghost：
   构造一个「屋檐下的 2×2 洞」——O 块只能先从左侧空槽软降到底、再横移钻进去，
   纯硬降永远只能落在屋顶上。断言 candidates() 里存在该软降落点（plan 含 soft）。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";

const base = fs.readFileSync(path.join(ROOT, "src/shared/deepseek-quad.js"), "utf8");
const inject = "  try{ globalThis.__botTest = { candidates: candidates, ctxOf: ctxOf, spawnPose: spawnPose }; }catch(e){}\n";
const text = base.replace("  try { window.aiASimplePlan = aiASimplePlan; }", inject + "  try { window.aiASimplePlan = aiASimplePlan; }");
if (!text.includes("__botTest")) { console.error("FAIL 无法注入测试出口"); process.exit(1); }
const box = makeBotSandbox({ plannerText: text });
const candidates = box.api.eval("__botTest.candidates");
const ctxOf = box.api.eval("__botTest.ctxOf");
const spawnPose = box.api.eval("__botTest.spawnPose");

const TOT = 40, COLS = 10;
function mkBoard() {
  const b = Array.from({ length: TOT }, () => new Array(COLS).fill(null));
  /* 右侧 4 行高墙（列 4..9） */
  for (let r = 36; r < 40; r++) for (let c = 4; c < 10; c++) b[r][c] = "#";
  /* 屋檐：列 2..3 的第 36/37 行有块，下面 38/39 行是 2×2 空腔 */
  for (let r = 36; r < 38; r++) for (let c = 2; c < 4; c++) b[r][c] = "#";
  return b;
}
const board = mkBoard();
const ctx = ctxOf(board);
const start = spawnPose(board, "O");
const list = candidates(board, "O", false, -1, 0, ctx, start);
if (!Array.isArray(list) || !list.length) { console.error("FAIL candidates 为空"); process.exit(1); }

function planEnd(c) {
  /* 用 O 的 2×2 从 spawn 姿态走一遍计划，返回落点 {x,y}（O 只有 rot0） */
  let x = start.x, y = start.y;
  for (const a of c.plan) {
    if (a === "left") x--;
    else if (a === "right") x++;
    else if (a === "hard") {
      while (y + 2 < TOT && !board[y + 2][x] && !board[y + 2][x + 1]) { y++; }
      break;
    }
  }
  return { x, y };
}
const tuck = list.find((c) => c.cell && c.cell.rot === 0 && c.cell.x === 2 && c.cell.y === 38);
const tuckPathOk = tuck && tuck.plan.some((a) => a === "soft");
const onRoof = list.find((c) => c.cell && c.cell.rot === 0 && c.cell.x === 2 && c.cell.y === 34);
if (!tuck) {
  console.error("FAIL 搜索没有枚举到屋檐下的软降落点 (x=2,y=38)；候选落点=" +
    JSON.stringify(list.map((c) => c.cell).slice(0, 30)));
  process.exit(1);
}
if (!tuckPathOk) { console.error("FAIL 软降落点的计划里没有 soft: " + JSON.stringify(tuck.plan)); process.exit(1); }
if (!onRoof) { console.error("FAIL 连硬降落到屋顶的候选都没有（测试盘面可能有误）"); process.exit(1); }
console.log("PASS 软降落点：x=2,y=38 plan=" + JSON.stringify(tuck.plan.slice(0, 8)) + (tuck.plan.length > 8 ? "…(" + tuck.plan.length + ")" : ""));
console.log("PASS 硬降落到屋顶：x=2,y=34 plan=" + JSON.stringify(onRoof.plan));
