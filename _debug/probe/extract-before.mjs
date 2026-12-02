/* 从 dist/AI对打实验室-单文件.html 里抽出「修复前」的规划器，另存为 _debug/probe/planner-before.js，
   并与当前 src/shared/bot-planner.js 做行级对比（确认修复只动了该动的地方）。 */
import fs from "node:fs";

const DIST = "dist/AI对打实验室-单文件.html";
const OUT = "_debug/probe/planner-before.js";
const CUR = "src/shared/bot-planner.js";

const s = fs.readFileSync(DIST, "utf8");
const startKey = "这段是「BOT 规划器」的完整实现";
const endKey = "通用异步规划客户端";
let a = s.indexOf(startKey);
a = s.lastIndexOf("\n", a) + 1;
const ek = s.indexOf(endKey);
let b = s.lastIndexOf("/* ===", ek);
b = s.lastIndexOf("\n", b) + 1;
if (a < 0 || b < 0 || b <= a) { console.error("抽取失败 a=" + a + " b=" + b); process.exit(1); }
let body = s.slice(a, b);
body = body.replace(/^\s*\/\*#BOT-BEGIN\*\/\s*/, "").replace(/\s*\/\*#BOT-END\*\/\s*$/, "");
if (!body.endsWith("\n")) body += "\n";
fs.writeFileSync(OUT, body, "utf8");
console.log("before: " + body.split("\n").length + " 行 -> " + OUT);

const before = body.split(/\r?\n/);
const cur = fs.readFileSync(CUR, "utf8").split(/\r?\n/);
/* 简单 LCS 行 diff */
const n = before.length, m = cur.length;
const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
  dp[i][j] = before[i] === cur[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
let i = 0, j = 0, removed = 0, added = 0;
const out = [];
while (i < n && j < m) {
  if (before[i] === cur[j]) { i++; j++; continue; }
  if (dp[i + 1][j] >= dp[i][j + 1]) { out.push("- " + (i + 1) + ": " + before[i]); removed++; i++; }
  else { out.push("+ " + (j + 1) + ": " + cur[j]); added++; j++; }
}
for (; i < n; i++) { out.push("- " + (i + 1) + ": " + before[i]); removed++; }
for (; j < m; j++) { out.push("+ " + (j + 1) + ": " + cur[j]); added++; }
console.log("diff: -" + removed + " +" + added);
console.log(out.join("\n"));
