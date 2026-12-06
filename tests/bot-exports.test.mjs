/* BOT 导出文件冒烟测试
   ----------------------------------------------------------------------------
   bots/ 下的可导入 BOT 文件由 tools/gen-bots.mjs 从单一真源生成。这里验证：
   1) bots/ 文件与当前源码同步（gen-bots --check）；
   2) 生成的文件在 vm 沙箱里真的能加载并产出合法动作（不是只有语法正确）；
   3) 两个导出文件各自的 MatchBot.install 都成功。
   exit: 0 通过；1 失败。 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { makeOldBotPlanner } from "../tools/sim/lib.mjs";
import { ROOT } from "../tools/lib/bot-bundle.mjs";

const fail = (msg) => { console.error("FAIL " + msg); process.exitCode = 1; fail.seen = true; };
fail.seen = false;
const AXES = ["left", "right", "cw", "ccw", "soft", "hard", "hold", null];

/* 一个最小但真实的局面：空场 40×10，当前 T，next 4 块 */
function makeState() {
  const board = [];
  for (let r = 0; r < 40; r++) board.push(new Array(10).fill(null));
  return {
    board, cur: { type: "T", rot: 0, x: 3, y: 20 }, hold: null, canHold: true,
    next: ["I", "J", "L", "O", "S"], pieces: 0, b2b: false, combo: -1, lines: 0,
    quads: 0, quadsOpp: 0, garbage: 0, garbageWaves: [],
  };
}

/* 1) 生成物与源码一致 */
try {
  execFileSync(process.execPath, [path.join(ROOT, "tools/gen-bots.mjs"), "--check"], { stdio: "pipe" });
  console.log("PASS gen-bots --check（bots/ 与源码一致）");
} catch (e) {
  fail("bots/ 导出文件过期或生成失败：" + String((e && e.stdout) || e).slice(0, 400));
}

/* 2) 经典规划器导出：加载并产出一个合法动作 */
try {
  const p = makeOldBotPlanner({ file: path.join(ROOT, "bots/AI-A-经典BOT.js"), name: "export-classic" });
  const act = p.plan(makeState());
  if (!AXES.includes(act)) fail("经典导出返回非法动作: " + JSON.stringify(act));
  else console.log("PASS 经典规划器导出可加载，首动作 = " + JSON.stringify(act));
} catch (e) {
  fail("经典规划器导出加载/规划失败：" + String((e && e.stack) || e).split("\n").slice(0, 5).join(" | "));
}

/* 3) 简单 BOT 导出：加载并逐拍取动作，直到 hard（MatchBot 契约 = 每次一个动作） */
try {
  const p = makeOldBotPlanner({ file: path.join(ROOT, "bots/DeepSeek-Quad.js"), name: "export-simple" });
  const st = makeState();
  const plan = [];
  for (let i = 0; i < 30; i++) {
    const act = p.plan(st);
    if (!AXES.includes(act)) { fail("简单 BOT 导出返回非法动作: " + JSON.stringify(act)); break; }
    plan.push(act);
    if (act === "hard" || act === null) break;
  }
  if (!fail.seen && plan[plan.length - 1] !== "hard") fail("简单 BOT 导出 30 拍内没有落地: " + JSON.stringify(plan));
  else console.log("PASS 简单 BOT 导出可加载，计划 = " + JSON.stringify(plan));
} catch (e) {
  fail("简单 BOT 导出加载/规划失败：" + String((e && e.stack) || e).split("\n").slice(0, 5).join(" | "));
}

/* 4) 基准模板仍然可被 MatchBot shim 接受（模板本身就是给人手改的，只做语法/注册检查） */
try {
  const fs = await import("node:fs");
  const src = fs.readFileSync(path.join(ROOT, "bots/基准BOT.js"), "utf8");
  if (!/MatchBot\.install\(/.test(src)) fail("基准BOT.js 里没有 MatchBot.install");
  else console.log("PASS 基准BOT.js 模板结构正常");
} catch (e) {
  fail("基准BOT.js 读取失败：" + String(e && e.message || e));
}
