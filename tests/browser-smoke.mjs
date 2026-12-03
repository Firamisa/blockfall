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
  DSH_POST: 'JSON.stringify({flags:(typeof BOT_FLAG_NAMES!=="undefined")?BOT_FLAG_NAMES.length:-1,worker:(typeof botWorkersReady!=="undefined")?botWorkersReady:null,pieces:(typeof pieces!=="undefined")?pieces:-1,bot:(typeof BotField!=="undefined")?BotField.pieces:-1,workerErrs:(window.__botWorkerLog||[]).length,digThinkInput:!!document.getElementById("labBattleThinkMs"),digThinkVal:(typeof window.__battleBotThinkMs!=="undefined")?window.__battleBotThinkMs:null,previewApplied:(window.__botPreviewStats&&window.__botPreviewStats.applied)||0,previewA:(window.__botPreviewRef&&window.__botPreviewRef.length)||0,previewLen:(window.__lab&&window.__lab.debug)?((window.__lab.debug().previewA||[]).length||0):0,previewMs:(window.__botPreviewStats&&window.__botPreviewStats.computeMs)||0})',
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
if (!(parsed.previewApplied > 0)) { console.error("FAIL 对战 BOT 落点预览没有生效: " + JSON.stringify(parsed)); process.exit(1); }
if (!(parsed.previewLen >= 2)) { console.error("FAIL 落点预览只画了当前块（应含后续块）: " + JSON.stringify(parsed)); process.exit(1); }
console.log("PASS 实验室页：flags=" + parsed.flags + " worker=" + parsed.worker + " 左侧=" + parsed.pieces + " 右侧=" + parsed.bot);

/* 3) 玩家页能加载（不启动对局，只验证脚本无语法/加载错误） */
const playerUrl = "file:///" + path.join(ROOT, "方块狂潮.html").replace(/\\/g, "/");
const env2 = Object.assign({}, env, {
  DSH_URL: playerUrl, DSH_WAIT: "1500", CDP_PORT: "9418",
  DSH_POST: 'JSON.stringify({ok:(typeof start==="function"),bot:(typeof botPlanActions==="function"),seedValue:(document.getElementById("inBagSeed")||{}).value,seedPlaceholder:(document.getElementById("inBagSeed")||{}).placeholder,seedActive:(typeof window.__bagSeedActive==="function"?window.__bagSeedActive():null),seedFixed:(typeof window.__bagSeed==="function"?window.__bagSeed():null)})',
});
const r2 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env2, 120000);
let p2 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r2.out); if (m) p2 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r2.code !== 0 || !p2 || !p2.ok || !p2.bot) { console.error("FAIL 玩家页加载异常：" + (r2.out.slice(-600))); process.exit(1); }
if (!p2.seedActive || p2.seedActive <= 0) { console.error("FAIL 随机模式没有生成可显示的本局序列种子: " + JSON.stringify(p2)); process.exit(1); }
if (p2.seedFixed === 0 && p2.seedValue !== "") { console.error("FAIL 随机模式不该把本局种子直接填进输入框: " + JSON.stringify(p2)); process.exit(1); }
if (p2.seedFixed === 0 && !/^本局 \d+$/.test(p2.seedPlaceholder || "")) { console.error("FAIL 序列种子提示文字没有显示本局种子: " + JSON.stringify(p2)); process.exit(1); }
console.log("PASS 玩家页：start()/botPlanActions 可用；序列种子提示=" + p2.seedPlaceholder + "（输入框值保持空）");

/* 4) 挖掘挑战 BOT 搜索确定性（回归 seed 389867270 的时间截断问题）
   ----------------------------------------------------------------------------
   历史 bug：搜索按 performance.now() 墙钟截断，1800ms 预算刚好卡在 1679~1792ms，
   机器一忙就「搜索失败 → 回退 Backfire」，同一种子出现 10 块/21 块两种答案。
   现在改为确定性展开预算（maxExpands），同一题面重复跑必须一致。 */
const digUrl = "file:///" + path.join(ROOT, "挖掘挑战.html").replace(/\\/g, "/") + "#digseed=389867270";
const env3 = {
  DSH_URL: digUrl, DSH_WAIT: "1200", CDP_PORT: "9419",
  /* 两种子回归：
     - 389867270：时间截断 bug 的回归样本（必须稳定）；
     - 48050270 ：旧落点模型（只直落）给出 11，用户有更少的硬降解；新「硬降+旋转踢墙/180」模型必须给出 7。 */
  DSH_POST: '(()=>{var T=window.__digTest; if(!T) return "NO_DIG_TEST"; function run(p,o){var r=T.runBestSync(p,o||{});return {solved:!!r.solved,used:r.used,strategy:r.strategy,expands:r.expands};} var out={}; ["389867270","48050270"].forEach(function(sd){var p=T.load(sd); out[sd]={a:run(p,{}),b:run(p,{}),fast:run(p,{fast:true})};}); return JSON.stringify(out);})()',
};
const r3 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env3, 180000);
let p3 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r3.out); if (m) p3 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r3.code !== 0 || !p3 || typeof p3 === "string") { console.error("FAIL 挖掘挑战页加载/测试失败：" + r3.out.slice(-600)); process.exit(1); }
const EXPECT = { "389867270": 10, "48050270": 7 };
for (const sd of Object.keys(EXPECT)) {
  const got = p3[sd];
  if (!got || !got.a.solved || !got.b.solved || !got.fast.solved) { console.error("FAIL 挖掘搜索未解开 seed " + sd + "：" + JSON.stringify(got)); process.exit(1); }
  if (got.a.used !== got.b.used) { console.error("FAIL 同种子两次搜索结果不一致 seed " + sd + "：" + got.a.used + " vs " + got.b.used); process.exit(1); }
  if (got.a.used !== EXPECT[sd]) { console.error("FAIL seed " + sd + " 期望 " + EXPECT[sd] + " 块，实际 " + got.a.used); process.exit(1); }
  if (got.fast.used !== got.a.used) { console.error("FAIL 快速/完整预算结果不一致 seed " + sd + "：" + got.fast.used + " vs " + got.a.used); process.exit(1); }
}
console.log("PASS 挖掘挑战搜索确定性/硬降落点模型：389867270→" + p3["389867270"].a.used + " 块 · 48050270→" + p3["48050270"].a.used + " 块（" + p3["48050270"].a.strategy + "）");
