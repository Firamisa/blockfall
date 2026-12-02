/* 对比「规划器里的 BOT_* 开关」与「Worker 快照 BOT_FLAG_NAMES」，
   找出页面 / hash 改了但 Worker 收不到的开关（异步规划时行为与同步不一致）。 */
import fs from "node:fs";
import { loadBotBundle } from "../../tools/lib/bot-bundle.mjs";

const eng = fs.readFileSync("src/shared/engine.js", "utf8");
const m = /var BOT_FLAG_NAMES = \[([\s\S]*?)\];/.exec(eng);
if (!m) { console.error("找不到 BOT_FLAG_NAMES"); process.exit(1); }
const names = [...m[1].matchAll(/"([A-Z0-9_]+)"/g)].map((x) => x[1]);

const plan = loadBotBundle().source;   /* src/shared/bot/ 模块拼接 */
const all = [...plan.matchAll(/^let (BOT_[A-Z0-9_]+)\s*=/gm)].map((x) => x[1]);

const missing = all.filter((n) => !names.includes(n));
const extra = names.filter((n) => !all.includes(n));
console.log("规划器 BOT_* 开关:", all.length, "· 快照:", names.length);
console.log("不在快照里（Worker 收不到页面覆盖）:", missing.length ? "\n  " + missing.join(", ") : "无");
console.log("快照里有但规划器已没有:", extra.length ? "\n  " + extra.join(", ") : "无");

/* probe/seed.js 里能通过 hash 设置的键 → 对应变量，检查是否在快照里 */
const seed = fs.readFileSync("_debug/probe/seed.js", "utf8");
const setBlock = /const SET = \[([\s\S]*?)\];/.exec(seed);
if (setBlock) {
  const pairs = [...setBlock[1].matchAll(/\["([a-z0-9]+)",\s*"([A-Z0-9_]+)"\]/g)].map((x) => [x[1], x[2]]);
  const hashMissing = pairs.filter(([, v]) => !names.includes(v));
  console.log("hash 键对应、但快照里没有（#xxx 在异步路径无效）:",
    hashMissing.length ? hashMissing.map(([k, v]) => k + "→" + v).join(", ") : "无");
}
