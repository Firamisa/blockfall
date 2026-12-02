/* 浏览器冒烟测试（--full 模式）
   ----------------------------------------------------------------------------
   验证「构建产物在真实浏览器里能跑」：加载实验室页 → 检查 BOT Worker 起来、
   BOT_FLAG_NAMES 自动生成、对局推进、无未捕获异常。fast/standard 不跑它（11 秒级）。
   exit: 0 通过；1 失败。 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../tools/lib/bot-bundle.mjs";

const NODE = process.execPath;
function run(cmd, args, env, timeout) {
  const r = spawnSync(cmd, args, { cwd: ROOT, env: Object.assign({}, process.env, env), encoding: "utf8", timeout });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}

/* 1) 先构建开发版（保证页面里的内联规划器是当前源码） */
const b = run(NODE, ["tools/build.mjs"], {}, 120000);
if (b.code !== 0) { console.error("FAIL 构建失败：" + b.out.slice(0, 500)); process.exit(1); }
console.log("PASS 构建三页（0 语法错误）");

/* 2) CDP 加载实验室页 */
const labUrl = "file:///" + path.join(ROOT, "AI对打实验室.html").replace(/\\/g, "/");
const env = {
  DSH_URL: labUrl,
  DSH_WAIT: "9000",
  DSH_LOG: "1",
  CDP_PORT: "9417",
  DSH_POST: 'JSON.stringify({flags:(typeof BOT_FLAG_NAMES!=="undefined")?BOT_FLAG_NAMES.length:-1,worker:(typeof botWorkersReady!=="undefined")?botWorkersReady:null,pieces:(typeof pieces!=="undefined")?pieces:-1,bot:(typeof BotField!=="undefined")?BotField.pieces:-1,workerErrs:(window.__botWorkerLog||[]).length})',
};
const r = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env, 120000);
let parsed = null;
try {
  const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r.out);
  if (m) parsed = JSON.parse(JSON.parse('"' + m[1] + '"'));
} catch (e) { /* ignore */ }
const exceptions = (() => { const m = /"exceptions": \[([\s\S]*?)\n \]/.exec(r.out); return m ? m[1].trim() : ""; })();

if (r.code !== 0) { console.error("FAIL cdp.js 退出码 " + r.code + "：" + r.out.slice(-700)); process.exit(1); }
if (!parsed) { console.error("FAIL 解析不到 POST 输出：" + r.out.slice(-700)); process.exit(1); }
if (exceptions) { console.error("FAIL 页面有未捕获异常：" + exceptions.slice(0, 500)); process.exit(1); }
if (parsed.flags < 200) { console.error("FAIL BOT_FLAG_NAMES 未生成/过短: " + parsed.flags); process.exit(1); }
if (parsed.worker !== true) { console.error("FAIL BOT Worker 没起来: " + JSON.stringify(parsed)); process.exit(1); }
if (parsed.pieces <= 0 || parsed.bot <= 0) { console.error("FAIL 对局没有推进: " + JSON.stringify(parsed)); process.exit(1); }
if (parsed.workerErrs > 0) { console.error("FAIL Worker 有错误日志: " + JSON.stringify(parsed)); process.exit(1); }
console.log("PASS 实验室页：flags=" + parsed.flags + " worker=" + parsed.worker + " 左侧=" + parsed.pieces + " 右侧=" + parsed.bot);

/* 3) 玩家页能加载（不启动对局，只验证脚本无语法/加载错误） */
const playerUrl = "file:///" + path.join(ROOT, "方块狂潮.html").replace(/\\/g, "/");
const env2 = Object.assign({}, env, {
  DSH_URL: playerUrl, DSH_WAIT: "1500", CDP_PORT: "9418",
  DSH_POST: 'JSON.stringify({ok:(typeof start==="function"),bot:(typeof botPlanActions==="function")})',
});
const r2 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env2, 120000);
let p2 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r2.out); if (m) p2 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r2.code !== 0 || !p2 || !p2.ok || !p2.bot) { console.error("FAIL 玩家页加载异常：" + (r2.out.slice(-600))); process.exit(1); }
console.log("PASS 玩家页：start()/botPlanActions 可用");
