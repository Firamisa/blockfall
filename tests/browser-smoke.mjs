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
  DSH_POST: 'JSON.stringify({flags:(typeof BOT_FLAG_NAMES!=="undefined")?BOT_FLAG_NAMES.length:-1,worker:(typeof botWorkersReady!=="undefined")?botWorkersReady:null,pieces:(typeof pieces!=="undefined")?pieces:-1,bot:(typeof BotField!=="undefined")?BotField.pieces:-1,workerErrs:(window.__botWorkerLog||[]).length,digThinkInput:!!document.getElementById("labBattleThinkMs"),digThinkVal:(typeof window.__battleBotThinkMs!=="undefined")?window.__battleBotThinkMs:null})',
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
if (!parsed.digThinkInput) { console.error("FAIL 实验室缺少对战 BOT 挖掘思考预算输入框"); process.exit(1); }
if (!(parsed.digThinkVal >= 0)) { console.error("FAIL 对战 BOT 挖掘预算全局未初始化: " + JSON.stringify(parsed)); process.exit(1); }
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

/* 4) 挖掘挑战 BOT 搜索确定性（回归 seed 389867270 的时间截断问题）
   ----------------------------------------------------------------------------
   历史 bug：搜索按 performance.now() 墙钟截断，1800ms 预算刚好卡在 1679~1792ms，
   机器一忙就「搜索失败 → 回退 Backfire」，同一种子出现 10 块/21 块两种答案。
   现在改为确定性展开预算（maxExpands），同一题面重复跑必须一致。 */
const digUrl = "file:///" + path.join(ROOT, "挖掘挑战.html").replace(/\\/g, "/") + "#digseed=389867270";
const env3 = {
  DSH_URL: digUrl, DSH_WAIT: "1200", CDP_PORT: "9419",
  DSH_POST: '(()=>{var T=window.__digTest; if(!T) return "NO_DIG_TEST"; function run(o){var r=T.runBestSync(T.state().puzzle,o||{});return {solved:!!r.solved,used:r.used,strategy:r.strategy,expands:r.expands};} return JSON.stringify({a:run({}),b:run({}),fast:run({fast:true})});})()',
};
const r3 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env3, 120000);
let p3 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r3.out); if (m) p3 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r3.code !== 0 || !p3 || typeof p3 === "string") { console.error("FAIL 挖掘挑战页加载/测试失败：" + r3.out.slice(-600)); process.exit(1); }
const dA = p3.a, dB = p3.b, dF = p3.fast;
if (!(dA.solved && dB.solved && dF.solved)) { console.error("FAIL 挖掘搜索未解开 seed 389867270：" + JSON.stringify(p3)); process.exit(1); }
if (dA.used !== dB.used) { console.error("FAIL 同种子两次搜索结果不一致：" + dA.used + " vs " + dB.used); process.exit(1); }
if (dA.used !== 10) { console.error("FAIL seed 389867270 期望 10 块，实际 " + dA.used); process.exit(1); }
if (dF.used !== dA.used) { console.error("FAIL 快速/完整预算结果不一致：" + dF.used + " vs " + dA.used); process.exit(1); }
console.log("PASS 挖掘挑战搜索确定性：seed 389867270 两次都 " + dA.used + " 块（" + dA.strategy + " · 展开 " + dA.expands + "）");
