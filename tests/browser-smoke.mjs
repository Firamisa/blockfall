/* 浏览器冒烟测试（--full 模式）
   ----------------------------------------------------------------------------
   验证「构建产物在真实浏览器里能跑」：加载实验室页 → 检查 BOT Worker 起来、
   BOT_FLAG_NAMES 自动生成、对局推进、无未捕获异常。fast/standard 不跑它（11 秒级）。
   exit: 0 通过；1 失败。 */
import { spawnSync, spawn } from "node:child_process";
import net from "node:net";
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
/* 旧版「对战 BOT 挖掘思考预算」输入框已在清理轮移除（新 BOT 不读墙钟预算），
   这里不再检查 labBattleThinkMs / __battleBotThinkMs。 */
if (!(parsed.previewApplied > 0)) { console.error("FAIL 对战 BOT 落点预览没有生效: " + JSON.stringify(parsed)); process.exit(1); }
if (!(parsed.previewLen >= 2)) { console.error("FAIL 落点预览只画了当前块（应含后续块）: " + JSON.stringify(parsed)); process.exit(1); }
console.log("PASS 实验室页：flags=" + parsed.flags + " worker=" + parsed.worker + " 左侧=" + parsed.pieces + " 右侧=" + parsed.bot);

/* 3) 玩家页能加载（不启动对局，只验证脚本无语法/加载错误） */
const playerUrl = "file:///" + path.join(ROOT, "方块狂潮.html").replace(/\\/g, "/");
const env2 = Object.assign({}, env, {
  DSH_URL: playerUrl, DSH_WAIT: "1500", CDP_PORT: "9418",
  DSH_POST: 'JSON.stringify((function(){var base={ok:(typeof start==="function"),bot:(typeof botPlanActions==="function"),seedValue:(document.getElementById("inBagSeed")||{}).value,seedPlaceholder:(document.getElementById("inBagSeed")||{}).placeholder,seedActive:(typeof window.__bagSeedActive==="function"?window.__bagSeedActive():null),seedFixed:(typeof window.__bagSeed==="function"?window.__bagSeed():null)}; try{ pickMode("backfire"); window.__garbageTrain=true; start(); var gtBtn=!!document.getElementById("ovModeGarbage"); pieces=10; window.__garbageTrainStep(); var st=window.__garbageTrainState(); playerGarbagePending=4; spawn(null,false); var g=0; for(var r=0;r<TOT;r++){ var has=false; for(var c=0;c<COLS;c++){ if(board[r][c]&&board[r][c].t==="G"){ has=true; break; } } if(has) g++; } /* 无高度保护：把场地堆到 18 行（>bfCap 默认14），再给 4 行 pending —— 应完整抬起，而不是被 cap 截掉 */ for(var r0=0;r0<TOT;r0++){ for(var c0=0;c0<COLS;c0++) board[r0][c0]=0; } for(var r1=22;r1<TOT;r1++){ for(var c1=0;c1<9;c1++) board[r1][c1]={t:"L",id:1}; } playerGarbagePending=4; spawn(null,false); var capRemoved=(playerGarbagePending===0); bfEvalOpen(); base.gt={mode:tune.mode,active:garbageTrainMode(),btn:gtBtn,waves:st.waves,atk:st.atkQueue.length,gRows:g,title:(document.getElementById("bfEvalTitle")||{}).textContent,capRemoved:capRemoved,pendingAfter:playerGarbagePending}; }catch(e){ base.gt="ERR:"+((e&&e.stack)||(e&&e.message)||e); } return base; })())',
});
const r2 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env2, 120000);
let p2 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r2.out); if (m) p2 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r2.code !== 0 || !p2 || !p2.ok || !p2.bot) { console.error("FAIL 玩家页加载异常：" + (r2.out.slice(-600))); process.exit(1); }
if (!p2.seedActive || p2.seedActive <= 0) { console.error("FAIL 随机模式没有生成可显示的本局序列种子: " + JSON.stringify(p2)); process.exit(1); }
if (p2.seedFixed === 0 && p2.seedValue !== "") { console.error("FAIL 随机模式不该把本局种子直接填进输入框: " + JSON.stringify(p2)); process.exit(1); }
if (p2.seedFixed === 0 && !/^\d+$/.test(p2.seedPlaceholder || "")) { console.error("FAIL 序列种子提示文字没有只显示种子数字: " + JSON.stringify(p2)); process.exit(1); }
if (!p2.gt || typeof p2.gt === "string") { console.error("FAIL 玩家页垃圾训练模式初始化失败: " + JSON.stringify(p2)); process.exit(1); }
if (!p2.gt.btn || !p2.gt.active) { console.error("FAIL 玩家页缺少垃圾训练入口/未启用: " + JSON.stringify(p2.gt)); process.exit(1); }
if (!(p2.gt.waves >= 1) || !(p2.gt.atk >= 1)) { console.error("FAIL 玩家页垃圾训练没有按块数产生波次: " + JSON.stringify(p2.gt)); process.exit(1); }
if (p2.gt.gRows !== 4) { console.error("FAIL 玩家页垃圾训练没有抬起垃圾行: " + JSON.stringify(p2.gt)); process.exit(1); }
if (!/垃圾训练/.test(p2.gt.title || "")) { console.error("FAIL 玩家页垃圾训练评估卡标题不对: " + JSON.stringify(p2.gt)); process.exit(1); }
if (p2.gt.capRemoved !== true) { console.error("FAIL 垃圾训练仍受高度保护（pending 没完整抬起）: " + JSON.stringify(p2.gt)); process.exit(1); }
console.log("PASS 玩家页：start()/botPlanActions 可用；序列种子提示=" + p2.seedPlaceholder +
  "（输入框值保持空）；垃圾训练 波" + p2.gt.waves + " · 无高度上限（pending=" + p2.gt.pendingAfter + "），评估卡=" + p2.gt.title);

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
const EXPECT = { "389867270": 11, "48050270": 7 };
for (const sd of Object.keys(EXPECT)) {
  const got = p3[sd];
  if (!got || !got.a.solved || !got.b.solved) { console.error("FAIL 挖掘搜索未解开 seed " + sd + "：" + JSON.stringify(got)); process.exit(1); }
  if (got.a.used !== got.b.used) { console.error("FAIL 同种子两次搜索结果不一致 seed " + sd + "：" + got.a.used + " vs " + got.b.used); process.exit(1); }
  if (got.a.used !== EXPECT[sd]) { console.error("FAIL seed " + sd + " 期望 " + EXPECT[sd] + " 块，实际 " + got.a.used); process.exit(1); }
  /* 快速预算比完整预算小：允许「预算内没解开 → 确定性回退 Backfire」，但必须显式回退、不能静默改答案 */
  if (/回退/.test(got.fast.strategy || "")) {
    /* 预算内没解开 → 回退方案自己解开了就行（策略名里带「回退」） */
    if (!got.fast.solved) { console.error("FAIL 快速预算回退后仍未解开 seed " + sd + "：" + JSON.stringify(got.fast)); process.exit(1); }
  } else if (got.fast.used !== got.a.used) {
    console.error("FAIL 快速/完整预算结果不一致 seed " + sd + "：" + got.fast.used + " vs " + got.a.used);
    process.exit(1);
  }
}
console.log("PASS 挖掘挑战搜索确定性/硬降落点模型：389867270→" + p3["389867270"].a.used + " 块 · 48050270→" + p3["48050270"].a.used + " 块（" + p3["48050270"].a.strategy + "）");

/* 5) 单步模式：停住时要预规划「当前块 + 后续块」并刷新落点预览（点「放一块」后不能停在旧预览）
   ----------------------------------------------------------------------------
   历史 bug：单步冻结后没有规划触发，预览永远停在上一块已放下的位置。 */
const stepUrl = "file:///" + path.join(ROOT, "AI对打实验室.html").replace(/\\/g, "/") + "#step=1";
const stepPost = `(async()=>{var wait=function(ms){return new Promise(function(r){setTimeout(r,ms);});};
function st(){var d=window.__lab.debug();return {pieces:pieces,cur:cur?cur.type:null,planLen:(d.plan||[]).length,previewLen:(d.previewA||[]).length,preview:(d.previewA||[]).map(function(p){return (p.type||"")+p.rot+"@"+p.x+","+p.y;}),step:!!document.getElementById("labStepMode").checked,stats:window.__botPreviewStats};}
var s0=st();
document.getElementById("labStepBtn").click(); await wait(2800);
var s1=st();
return JSON.stringify({s0:s0,s1:s1});})()`;
const env4 = { DSH_URL: stepUrl, DSH_WAIT: "2500", CDP_PORT: "9420", DSH_POST: stepPost };
const r4 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env4, 120000);
let p4 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r4.out); if (m) p4 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r4.code !== 0 || !p4 || !p4.s0 || !p4.s1) { console.error("FAIL 单步模式测试加载失败：" + r4.out.slice(-700)); process.exit(1); }
if (!p4.s0.step || p4.s0.pieces !== 0) { console.error("FAIL 单步模式没有停住（进入时应 pieces=0）: " + JSON.stringify(p4.s0)); process.exit(1); }
if (!(p4.s0.previewLen >= 2 && p4.s0.planLen >= 1)) { console.error("FAIL 单步冻结时没有预规划当前块+后续块: " + JSON.stringify(p4.s0)); process.exit(1); }
if (p4.s1.pieces !== 1) { console.error("FAIL 点一次「放一块」应只放 1 块，实际 " + p4.s1.pieces); process.exit(1); }
if (!(p4.s1.previewLen >= 2 && p4.s1.planLen >= 1)) { console.error("FAIL 放一块后落点预览没有刷新/预规划: " + JSON.stringify(p4.s1)); process.exit(1); }
if (p4.s0.preview.join("|") === p4.s1.preview.join("|")) { console.error("FAIL 放一块后预览没有变化（还停在旧落点）: " + JSON.stringify(p4.s1)); process.exit(1); }
console.log("PASS 单步模式：冻结时预规划 " + p4.s0.planLen + " 动作/" + p4.s0.previewLen + " 块预览；放一块后刷新为 " + p4.s1.previewLen + " 块预览");

/* 6) 单人垃圾训练模式：不依赖对手，固定波次按块数触发 */
const trainUrl = "file:///" + path.join(ROOT, "AI对打实验室.html").replace(/\\/g, "/") + "#garbagetrain=1&seed=12345";
const env5 = {
  DSH_URL: trainUrl, DSH_WAIT: "8000", CDP_PORT: "9421",
  DSH_POST: 'JSON.stringify({train:!!window.__garbageTrain,solo:!!labSolo,pieces:pieces,botPieces:BotField.pieces,taken:vsStats.P.taken,info:window.__trainInfo||null,status:(document.getElementById("labTrainState")||{}).textContent,preview:(window.__botPreviewRef||[]).length})',
};
const r5 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env5, 120000);
let p5 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r5.out); if (m) p5 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r5.code !== 0 || !p5 || !p5.train) { console.error("FAIL 垃圾训练模式没有启用：" + r5.out.slice(-700)); process.exit(1); }
if (!p5.solo) { console.error("FAIL 垃圾训练应自动切单人: " + JSON.stringify(p5)); process.exit(1); }
/* 单人垃圾训练时右侧 BOT 应冻结（只把块数同步给 A）。左边 AI-A 的动作由实验室自己的 16ms 定时器驱动，
   和引擎 rAF 不同步 → 采样瞬间可能差 1 块，这里允许 ±1（差更多说明 BOT 自己在动/同步失效）。 */
if (Math.abs(p5.botPieces - p5.pieces) > 1) { console.error("FAIL 垃圾训练时右侧对手没有冻结: " + JSON.stringify(p5)); process.exit(1); }
if (!(p5.pieces >= 10)) { console.error("FAIL 垃圾训练对局没有推进: " + JSON.stringify(p5)); process.exit(1); }
if (!p5.info || !(p5.info.waves >= 1)) { console.error("FAIL 没有产生垃圾训练波次: " + JSON.stringify(p5)); process.exit(1); }
if (!(p5.taken > 0)) { console.error("FAIL 训练波次没有吃下垃圾行: " + JSON.stringify(p5)); process.exit(1); }
if (!/垃圾训练/.test(p5.status || "")) { console.error("FAIL 状态栏没有显示垃圾训练: " + JSON.stringify(p5)); process.exit(1); }
console.log("PASS 单人垃圾训练：pieces=" + p5.pieces + " waves=" + p5.info.waves + " taken=" + p5.taken + " status=" + p5.status);

/* 7) 实验室 BOT 纠错模式：BOT 放一块 → 记录/撤销 → 键盘手动指定落点 */
const corrUrl = "file:///" + path.join(ROOT, "AI对打实验室.html").replace(/\\/g, "/");
const env6 = {
  DSH_URL: corrUrl, DSH_WAIT: "1000", CDP_PORT: "9422",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/lab-correction-probe.js"),
};
const r6 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env6, 120000);
let p6 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r6.out); if (m) p6 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r6.code !== 0 || !p6 || typeof p6 === "string") { console.error("FAIL 纠错模式加载失败：" + r6.out.slice(-700)); process.exit(1); }
if (!p6.hasCheck || !p6.hasUndo || !p6.hasExport) { console.error("FAIL 纠错模式 UI 缺失: " + JSON.stringify(p6)); process.exit(1); }
if (!p6.afterBot || !p6.afterBot.botDone) { console.error("FAIL 纠错模式 BOT 没有落一块: " + JSON.stringify(p6)); process.exit(1); }
if (p6.undoDisabled !== false) { console.error("FAIL BOT 落子后「记录并撤销」不可用: " + JSON.stringify(p6)); process.exit(1); }
if (!p6.afterUndo || !p6.afterUndo.manual || p6.afterUndo.pieces !== p6.afterBot.pieces - 1) {
  console.error("FAIL 撤销后没有回到 BOT 落子前且进入手动模式: " + JSON.stringify(p6)); process.exit(1);
}
if (!p6.done || !p6.done.last || !p6.done.last.hasUserAfter || p6.done.manual) {
  console.error("FAIL 手动指定落点没有被记录: " + JSON.stringify(p6)); process.exit(1);
}
if (!p6.done.last.hasBotAfter) { console.error("FAIL 纠错记录缺少 BOT 落子后备状态: " + JSON.stringify(p6)); process.exit(1); }
console.log("PASS BOT 纠错模式：BOT 落子→撤销→手动落子记录，log=" + p6.done.logN);

/* 8) 实验室纠错撤销：波次不能被重复注入 */
const waveUrl = "file:///" + path.join(ROOT, "AI对打实验室.html").replace(/\\/g, "/");
const env7 = {
  DSH_URL: waveUrl, DSH_WAIT: "1000", CDP_PORT: "9423",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/lab-garbage-undo-probe.js"),
};
const r7 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env7, 180000);
let p7 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r7.out); if (m) p7 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r7.code !== 0 || !p7 || typeof p7 === "string" || !p7.ok) { console.error("FAIL 纠错波次回归测试失败：" + r7.out.slice(-800)); process.exit(1); }
if (p7.afterUndo.lab.waves !== 0 || p7.afterUndo.gt.atkQueue.length !== 0) {
  console.error("FAIL 撤销后没有回到波前状态: " + JSON.stringify(p7)); process.exit(1);
}
if (p7.afterManual.lab.waves !== p7.before.lab.waves || p7.afterManual.lab.nextAt !== p7.before.lab.nextAt) {
  console.error("FAIL 手动落子后波次重复/错位: " + JSON.stringify(p7)); process.exit(1);
}
if (p7.afterManual.gt.atkQueue.length > p7.before.gt.atkQueue.length) {
  console.error("FAIL 手动落子后垃圾队列重复叠加: " + JSON.stringify(p7)); process.exit(1);
}
console.log("PASS 纠错撤销波次：撤销回到 waves=0，手动落子后恢复 waves=" + p7.afterManual.lab.waves + "（未重复）");

/* 9) 引擎修复回归（2026-12-09）：
   P0-1 右侧 BOT 的 Clutch 按自己的盘面算（不再误用玩家盘面 → 不重叠/不误判死）；
   P0-2 cur=null 的空档快照恢复后能继续出下一块（实验室纠错撤销不再卡死）。 */
if (!playerUrl) { console.error("FAIL 引擎修复回归需要玩家页 URL"); process.exit(1); }
const env8 = {
  DSH_URL: playerUrl, DSH_WAIT: "1200", CDP_PORT: "9424",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/engine-fixes-probe.js"),
};
const r8 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env8, 180000);
let p8 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r8.out); if (m) p8 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r8.code !== 0 || !p8 || typeof p8 === "string") { console.error("FAIL 引擎修复回归探针失败：" + r8.out.slice(-800)); process.exit(1); }
if (!p8.ready || !p8.ready.running) { console.error("FAIL 引擎修复回归：对局没有开始: " + JSON.stringify(p8)); process.exit(1); }
if (!p8.gapRestore || typeof p8.gapRestore === "string" || !p8.gapRestore.spawned) {
  console.error("FAIL 空档快照恢复后没有出下一块（撤销卡死回归）: " + JSON.stringify(p8.gapRestore)); process.exit(1);
}
if (!p8.clutch || typeof p8.clutch === "string") { console.error("FAIL BOT Clutch 探针异常: " + JSON.stringify(p8.clutch)); process.exit(1); }
if (p8.clutch.dead) { console.error("FAIL BOT Clutch 误判顶出（仍按玩家盘面算？）: " + JSON.stringify(p8.clutch)); process.exit(1); }
if (p8.clutch.overlap !== 0) { console.error("FAIL BOT Clutch 生成位与自身方块重叠: " + JSON.stringify(p8.clutch)); process.exit(1); }
if (!p8.clutch.cur || p8.clutch.cur.t !== "T" || p8.clutch.cur.y !== 15) {
  console.error("FAIL BOT Clutch 抬升高度不对（应 T@x3,y15）: " + JSON.stringify(p8.clutch)); process.exit(1);
}
if (!p8.toState || p8.toState.side !== "B") {
  console.error("FAIL BotField.toState() 没有显式 __side:\"B\": " + JSON.stringify(p8.toState)); process.exit(1);
}
console.log("PASS 引擎修复：空档恢复 " + p8.gapRestore.spawned.ms + "ms 内出块；BOT Clutch 抬到 y=" + p8.clutch.cur.y + " 且无重叠；toState.__side=B");
/* 9b) 第二轮规则统一回归：等级只在马拉松、Hold 不抬垃圾、BOT 软降清 T-Spin、hard 后预输入、无计划硬降 */
if (!p8.levelRule || typeof p8.levelRule === "string" || p8.levelRule.practice !== 1 || !(p8.levelRule.marathon > 1)) {
  console.error("FAIL 等级规则（只在马拉松升级）: " + JSON.stringify(p8.levelRule)); process.exit(1);
}
if (!p8.playerHoldRise || typeof p8.playerHoldRise === "string" || p8.playerHoldRise.holdRows !== 0 || p8.playerHoldRise.holdPending !== 4 || p8.playerHoldRise.normalRows !== 4) {
  console.error("FAIL 玩家 Hold 不应抬垃圾 / 正常出块应抬: " + JSON.stringify(p8.playerHoldRise)); process.exit(1);
}
if (!p8.botRules || typeof p8.botRules === "string" || p8.botRules.holdRows !== 0 || p8.botRules.holdPending !== 4 || p8.botRules.softAction !== "fall") {
  console.error("FAIL BOT Hold 不抬垃圾 / 软降应清 rotate 标记: " + JSON.stringify(p8.botRules)); process.exit(1);
}
if (!p8.preInput || typeof p8.preInput === "string" || p8.preInput.first !== "hard" || p8.preInput.preLen !== 1 || !(p8.preInput.rot === 1 || p8.preInput.type === "O") || p8.preInput.preLeft !== 0) {
  console.error("FAIL hard 之后动作没有当预输入（预旋转未参与生成）: " + JSON.stringify(p8.preInput)); process.exit(1);
}
if (!p8.noPlanFallback || typeof p8.noPlanFallback === "string" || !(p8.noPlanFallback.after > p8.noPlanFallback.before)) {
  console.error("FAIL 无计划时没有硬降兜底: " + JSON.stringify(p8.noPlanFallback)); process.exit(1);
}
/* BOT 动作节拍：所有动作（含软降）统一跟随基础节拍（默认 30ms；传入 60 时同为 60ms） */
if (!p8.tickMs || p8.tickMs.soft !== 30 || p8.tickMs.hard30 !== 30 || p8.tickMs.hard60 !== 60 || p8.tickMs.soft60 !== 60) {
  console.error("FAIL BOT 动作节拍（软降应与其它动作一起跟随基础节拍）: " + JSON.stringify(p8.tickMs)); process.exit(1);
}
console.log("PASS 规则统一：等级仅马拉松 / Hold 不抬垃圾（两侧）/ BOT 软降清 T-Spin / hard 后预输入 rot=1 / 无计划硬降 / 所有动作统一 30ms 节拍");

/* 10) 实验室两侧可分别选择不同 BOT：标签/表头/胜方显示都要跟着变 */
const twoUrl = "file:///" + path.join(ROOT, "AI对打实验室.html").replace(/\\/g, "/");
const env9 = {
  DSH_URL: twoUrl, DSH_WAIT: "3000", CDP_PORT: "9425",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/lab-two-bots-probe.js"),
};
const r9 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env9, 180000);
let p9 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r9.out); if (m) p9 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r9.code !== 0 || !p9 || typeof p9 === "string") { console.error("FAIL 实验室两侧 BOT 探针失败：" + r9.out.slice(-800)); process.exit(1); }
if (!p9.selExists) { console.error("FAIL 实验室缺少左侧/右侧 BOT 选择器: " + JSON.stringify(p9)); process.exit(1); }
if (!p9.optsA || p9.optsA.join(",") !== "quad,h2,pc,zero,classic,cc") { console.error("FAIL 左侧 BOT 选项不对: " + JSON.stringify(p9.optsA)); process.exit(1); }
if (!p9.optsB || p9.optsB.join(",") !== "quad,h2,pc,zero,classic,cc") { console.error("FAIL 右侧 BOT 选项不对: " + JSON.stringify(p9.optsB)); process.exit(1); }
const lab = (x) => (x && typeof x === "object" ? x : {});
if (lab(p9.initial).tagA !== "DeepSeek-Quad" || lab(p9.initial).tagB !== "经典规划器") {
  console.error("FAIL 默认标签不对: " + JSON.stringify(p9.initial)); process.exit(1);
}
const as = lab(p9.afterSwitch);
if (as.tagA !== "Hydrogen-TSpin" || as.tagB !== "DeepSeek-Quad" || as.nameA !== "Hydrogen-TSpin" || as.nameB !== "DeepSeek-Quad" ||
    as.hdrA !== "Hydrogen-TSpin" || as.hdrB !== "DeepSeek-Quad" || !as.bots || as.bots.kindA !== "h2") {
  console.error("FAIL 切换 BOT 后标签/表头/名字没有同步: " + JSON.stringify(p9.afterSwitch)); process.exit(1);
}
const adv = lab(p9.advance);
if (!(adv.pieces1 > adv.pieces0) || !(adv.bot1 > adv.bot0)) {
  console.error("FAIL 切换后两侧没有同时继续落块（左侧 h2 或右侧 quad 没跑起来）: " + JSON.stringify(p9.advance)); process.exit(1);
}
if (p9.winTitleRight !== "DeepSeek-Zero 胜") { console.error("FAIL 右侧胜标题不对（应 DeepSeek-Zero 胜）: " + JSON.stringify(p9.winTitleRight)); process.exit(1); }
if (p9.winTitleLeft !== "Hydrogen-TSpin 胜") { console.error("FAIL 左侧胜标题不对（应 Hydrogen-TSpin 胜）: " + JSON.stringify(p9.winTitleLeft)); process.exit(1); }
const tm = lab(p9.tick);
if (tm.soft !== 30 || tm.hard30 !== 30 || tm.hard60 !== 60 || tm.soft60 !== 60) {
  console.error("FAIL 实验室 BOT 软降没有与其它动作统一节拍: " + JSON.stringify(p9.tick)); process.exit(1);
}
console.log("PASS 实验室两侧 BOT：左 h2 + 右 quad 同时运行；标签/表头/胜方（DeepSeek-Zero 胜 / Hydrogen-TSpin 胜）正确；软降与其它动作同为 30ms");

/* 10b) 内置 BOT 列表：统一样式、全模式可选、Helium-PC 与六种 BOT 实际可用 */
const catalogUrl = "file:///" + path.join(ROOT, "AI对打实验室.html").replace(/\\/g, "/");
const env10 = {
  DSH_URL: catalogUrl, DSH_WAIT: "2600", CDP_PORT: "9455",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/lab-bot-catalog-probe.js"),
};
const r10 = run(NODE, [path.join(ROOT, "_debug/cdp.js")], env10, 240000);
let p10 = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(r10.out); if (m) p10 = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (r10.code !== 0 || !p10 || typeof p10 === "string") {
  console.error("FAIL 内置 BOT 列表探针失败：" + r10.out.slice(-1000)); process.exit(1);
}
const EXPECT_BOTS = "quad,h2,pc,zero,classic,cc";
const failBot = (msg) => { console.error("FAIL 内置 BOT 列表：" + msg + " | " + JSON.stringify(p10).slice(0, 1800)); process.exit(1); };
if ((p10.optionsA || []).join(",") !== EXPECT_BOTS) failBot("左侧选项 " + JSON.stringify(p10.optionsA));
if ((p10.optionsB || []).join(",") !== EXPECT_BOTS) failBot("右侧选项 " + JSON.stringify(p10.optionsB));
if (!p10.hasHelium || !p10.hasCCFactory) failBot("缺少 Helium-PC 规划器或 CC 工厂");
if (!p10.menu || !p10.menu.open || (p10.menu.rows || []).join(",") !== EXPECT_BOTS || !p10.menu.hasNewBadge || !p10.menu.hasDescriptions) {
  failBot("自定义列表没有正确展开 / 展示选项与 NEW 标记：" + JSON.stringify(p10.menu));
}
if (!p10.menu.stableAfterPaints || !p10.menu.stillOpenAfterPaints || p10.menu.mutationsDuringWait !== 0) {
  failBot("列表打开期间被定时刷新重建，导致 hover 闪烁 / 点击落空：" + JSON.stringify(p10.menu));
}
const ui = p10.afterUiPick || {};
if (!p10.menuClosedAfterPick || ui.valueA !== "pc" || ui.kindA !== "pc" || !/Helium-PC/.test(ui.labelA || "") ||
    !/Helium-PC/.test(ui.textA || "") || !/最新/.test(ui.textA || "") || !/全消/.test(ui.statusA || "")) {
  failBot("点击 Helium-PC 后 select / 触发器 / 标签 / 状态未同步：" + JSON.stringify(ui));
}
const normal = p10.normal || {};
if (!normal.pcLeft || normal.pcLeftChoice !== "pc") failBot("Helium-PC 左侧没有实际落块：" + JSON.stringify(normal));
if (!normal.pcRight || (normal.pcRightInfo || {}).kindB !== "pc" || (normal.pcRightInfo || {}).labelB !== "Helium-PC") {
  failBot("Helium-PC 右侧没有实际落块：" + JSON.stringify(normal));
}
const ccBoth = (p10.ccBoth || {});
if (!ccBoth.bothMoved || (ccBoth.info || {}).kindA !== "cc" || (ccBoth.info || {}).kindB !== "cc" ||
    (ccBoth.info || {}).labelA !== "Cold Clear" || (ccBoth.info || {}).labelB !== "Cold Clear") {
  failBot("左右两侧同时选择 Cold Clear 没有同时推进：" + JSON.stringify(ccBoth));
}
const solo = p10.solo || [];
const SOLO_LABELS = { quad: "DeepSeek-Quad", h2: "Hydrogen-TSpin", pc: "Helium-PC", zero: "DeepSeek-Zero", classic: "经典规划器", cc: "Cold Clear" };
if (solo.length !== 6) failBot("单人模式没有逐一测试六种 BOT：" + JSON.stringify(solo));
for (const row of solo) {
  if (row.kindA !== row.kind || row.labelA !== SOLO_LABELS[row.kind] || !row.moved || row.over) {
    failBot("单人模式 BOT " + row.kind + " 被改写或没有推进：" + JSON.stringify(row));
  }
  if (row.kind === "cc" && /未启用/.test(row.statusA || "")) failBot("Cold Clear 重新启用后状态仍显示未启用：" + JSON.stringify(row));
}
if (!p10.garbage || !p10.garbage.moved || !p10.garbage.enabled || (p10.garbage.info || {}).kindA !== "pc") {
  failBot("垃圾训练模式 Helium-PC 不可用：" + JSON.stringify(p10.garbage));
}
if (!p10.step || !p10.step.moved || (p10.step.info || {}).kindA !== "pc") failBot("单步模式 Helium-PC 不可用：" + JSON.stringify(p10.step));
if (!p10.correction || !p10.correction.moved || !p10.correction.state || !p10.correction.state.botDone ||
    (p10.correction.info || {}).kindA !== "pc") {
  failBot("纠错模式 Helium-PC 不可用：" + JSON.stringify(p10.correction));
}
if ((p10.errors || []).length) failBot("探针异常：" + JSON.stringify(p10.errors));
console.log("PASS 内置 BOT 列表：左右六种 BOT 一致；自定义列表含 Helium-PC NEW；常规/单人/垃圾训练/单步/纠错全部可用；两侧 CC 并行");
/* 11) 3~8 人混战：所有玩家共用同一份场地渲染 + BOT 实例各自跑 + 名字在场地下方 */
const meleeUrl = "file:///" + path.join(ROOT, "方块狂潮.html").replace(/\\/g, "/");
const meleePost = `(async()=>{var wait=function(ms){return new Promise(function(r){setTimeout(r,ms);});};
var out={};
pickMode("marathon"); start(); await wait(400); out.soloCell=cell;
/* 混战里「同序列」不应让所有 BOT 共用一条 bag 游标：把开关强制打开来验证独立性 */
labSameSeq = true;
/* 从建实例开始记录每个 BOT 的「队列抽块」序列与 7-bag 边界 */
var __origMakeBot = makeBotField;
makeBotField = function(cfg){
  var F = __origMakeBot(cfg);
  F.qseq = []; F.qend = [];
  var __os = F.spawn;
  F.spawn = function(t, fh){
    var isDraw = (t === undefined || t === null);
    var end = isDraw ? !!F.queueEnd[0] : null;
    __os.apply(F, arguments);
    if(isDraw && F.cur){ F.qseq.push(F.cur.type); F.qend.push(end); }
  };
  return F;
};
document.getElementById("ovMeleePps").value = "2";
Melee.enter(5);
/* 攻击生效延迟：刚开局还没人攻击，暂停后塞一波做确定性检查（50% 透明 → 500ms 后 100%） */
paused = true; await wait(120);
out.atkDelay = __meleeAtk.delay();
__meleeAtk.stageYou(4);
await wait(150);
out.stagedWave = __meleeAtk.stagedYou();
out.atkBefore = playerAtk.length;
out.dimAlpha = (function(){ var cv = document.getElementById("atkBar"); var d = cv.getContext("2d").getImageData(Math.floor(cv.width / 2), cv.height - 8, 1, 1).data; return d[3]; })();
/* 待生效的波仍然可以被抵消 */
out.cancelBefore = atkTotal(playerAtk) + (__meleeAtk.stagedYou() || []).reduce(function(s, w){ return s + w.rows; }, 0);
resolveAttack(playerAtk, [], 3);
out.cancelAfter = atkTotal(playerAtk) + (__meleeAtk.stagedYou() || []).reduce(function(s, w){ return s + w.rows; }, 0);
paused = false; await wait(700);
out.atkAfter = playerAtk.length;
out.stagedAfter = __meleeAtk.stagedYou();
out.fullAlpha = (function(){ var cv = document.getElementById("atkBar"); var d = cv.getContext("2d").getImageData(Math.floor(cv.width / 2), cv.height - 8, 1, 1).data; return d[3]; })();
await wait(1900);
var st=Melee.state()||{};
out.on=Melee.isOn(); out.n=st.players; out.alive=st.alive;
out.panels=document.querySelectorAll(".mpanel").length;
out.names=Array.prototype.map.call(document.querySelectorAll(".mpanel .mp-name"),function(e){return e.textContent;});
out.youName=(document.querySelector(".mp-you-name")||{}).textContent;
out.meleeCell=cell;
out.botPieces=(st.bots||[]).map(function(b){return b.pieces;});
out.boardSizes=Array.prototype.map.call(document.querySelectorAll(".mpanel .mp-board"),function(c){return c.width+"x"+c.height;});
out.over=!!over;
/* 回归：混战里玩家自己的场地连放 6 块仍要能正常出块
   （曾经被 1v1「玩家领先 BOT 2 块就暂停出块」卡死：BotField 在混战里不推进，pieces 恒为 0） */
out.drops = [];
for (var di = 0; di < 4 && !over; di++) { if (cur) { var dx = (di % 2) ? 4 : -4; for (var mk = 0; mk < 4; mk++) { if (!tryMove(dx > 0 ? 1 : -1, 0)) break; } hardDrop(); } await wait(320); out.drops.push({ p: pieces, cur: !!cur }); }
/* 回归：对手 NEXT 画布必须等于「按当前队列重画」的结果（每帧不清画布会叠图）
   先暂停，保证探测期间队列不再变化 */
paused = true; await wait(150);
out.nextClean = (window.__meleeBots || []).map(function (b) {
  if (!b.cvNext || !b.cvNext.width || /compact/.test(b.panel.className)) return null;
  var ref = document.createElement("canvas"); ref.width = b.cvNext.width; ref.height = b.cvNext.height;
  FieldView.drawMini(null, ref.getContext("2d"), b.lay,
    { hold: b.field.hold, canHold: b.field.canHold, queue: b.field.queue, queueEnd: b.field.queueEnd }, b.m.dpr);
  return { eq: ref.toDataURL() === b.cvNext.toDataURL(), next: b.field.queue.slice(0, 3).join("") };
});
/* 7-bag：每个对手的每一袋都必须是 7 种各一次（独立性 + 正确性） */
var T7 = "IJLOSTZ".split("").sort().join("");
out.bags = (window.__meleeBots || []).map(function (b) {
  var seq = b.field.qseq || [], ends = b.field.qend || [], seg = [], groups = [];
  for (var i = 0; i < seq.length; i++){ seg.push(seq[i]); if (ends[i]) { groups.push(seg); seg = []; } }
  return { groups: groups.length,
    bad: groups.filter(function (g) { return g.length !== 7 || g.slice().sort().join("") !== T7; }).length,
    first: groups.length ? groups[0].join("") : "" };
});
/* 攻击条：每块场地都要有一条（空的也在）；先清空再给前两块塞攻击，避免受前面战况影响 */
(window.__meleeBots || []).forEach(function (b, i) {
  if (!b.field) return;
  b.field.atk.length = 0;
  b.field.garbagePending = 0;
  b.staged.length = 0;              // 之前排队的待生效波也会成熟成红条
  b.field.onAttack = function () {}; // 采样期间别再叠新攻击
  if (i < 2) b.field.atk.push(4);
});
await wait(220);
out.atkBars = (window.__meleeBots || []).map(function (b) {
  var cv = b.cvAtk; if (!cv || !cv.width) return null;
  var d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data, n = 0;
  for (var i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 170 && d[i + 3] > 100) n++;
  return n;
});
out.atkBarVisible = (function () { var e = document.getElementById("atkBar"); return e ? getComputedStyle(e).display : "none"; })();
/* 随机 BOT + 其他玩家的 HOLD/NEXT「方块与边框」留白 0.5 行（自己的不变） */
out.pps = st.pps;
out.kinds = (st.bots || []).map(function (b) { return b.kind; });
if ((window.__meleeBots || [])[0]) (window.__meleeBots[0].field || {}).hold = "T";
await wait(120);
function inkRows(cv){
  var d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data, first = -1, last = -1;
  for (var y = 0; y < cv.height; y++){
    var ink = false;
    for (var x = 0; x < cv.width; x++){ if (d[(y * cv.width + x) * 4 + 3] > 20){ ink = true; break; } }
    if (ink){ if (first < 0) first = y; last = y; }
  }
  return { first: first, last: last, h: cv.height, w: cv.width };
}
out.miniBoxes = Array.prototype.map.call(document.querySelectorAll(".mpanel"), function (p) {
  if (/compact/.test(p.className)) return null;
  var h = p.querySelector(".mp-hold"), n = p.querySelector(".mp-next"), b = p.querySelector(".mp-board");
  if (!h || !h.width || !b) return null;
  return { dev: b.width / 10, hold: inkRows(h), next: inkRows(n) };
}).filter(Boolean);
out.playerMini = (function () {
  var dev = document.getElementById("board").width / 10;
  return { dev: dev, holdH: document.getElementById("cvHold").height, nextH: document.getElementById("cvNext").height };
})();
paused = false; await wait(120);
out.endless=endlessRules(); out.gravity=gravityText(); out.speedMs=speedMs(); out.lock=lockDelayMs(); out.resets=resetLimit(); out.level=level; out.interval=fallInterval();
out.botPpsTime=2600;
/* BOT 动作节拍：所有动作（含软降）统一 30ms（给一个活着的 BOT 一段强制 soft 计划，测实际间隔）
   ⚠ 旧探针只塞一次 plan、等 700ms：Worker / 出块窗口 / PPS 锁都可能把它吃掉，导致
   softN=0 的偶发失败。现在每 80ms 重新塞一次（并清 actLockMs），直到采到 ≥3 个软降间隔。 */
var __cadBot = null;
function __cadenceOf(bot){
  var acts = (bot && bot.acts) || [], soft = [], other = [];
  for (var i = 1; i < acts.length; i++){
    if (acts[i - 1].act === "hard") continue;          // 跨块间隙含 PPS 等待，不算节拍
    var dt = acts[i].t - acts[i - 1].t; if (dt <= 0) continue;
    (acts[i - 1].act === "soft" ? soft : other).push(dt);
  }
  function avg(a){ var s = 0; for (var j = 0; j < a.length; j++) s += a[j]; return a.length ? Math.round(s / a.length * 10) / 10 : null; }
  return { softN: soft.length, softAvg: avg(soft), otherN: other.length, otherAvg: avg(other) };
}
out.cadence = null;
for (var __ci = 0; __ci < 20; __ci++){
  __cadBot = (window.__meleeBots || []).filter(function (b) { return b.alive; })[0] || null;
  if (__cadBot){
    __cadBot.actLockMs = 0;
    __cadBot.field.plan = ["soft", "soft", "soft", "soft", "soft", "soft", "hard"];
  }
  await wait(80);
  if (__cadBot){
    out.cadence = __cadenceOf(__cadBot);
    if (out.cadence.softN >= 3) break;
  }
}
/* BOT 场地也按「当前规则」下落：马拉松 1 级 = 1000ms/格（锁死一个 BOT 的出手来观察）
   ⚠ 必须先等到某个 BOT 真的持有当前块：并行跑 vs/portfolio 时，探针走到这里可能刚好
   所有 BOT 都在消行动画 / 出块间隔里（field.cur = null），旧探针会直接得到 grav=null。 */
var __gravBot = (window.__meleeBots || []).filter(function (b) { return b.alive && b.field && b.field.cur; })[0];
for (var __gi = 0; __gi < 30 && !__gravBot; __gi++) {
  await wait(100);
  __gravBot = (window.__meleeBots || []).filter(function (b) { return b.alive && b.field && b.field.cur; })[0];
}
out.grav = null;
if (__gravBot){
  __gravBot.actLockMs = 1e12;
  out.grav = { on: !!__gravBot.field.gravityOn, speed: Math.round(speedMs()), y0: __gravBot.field.cur.y, p0: __gravBot.field.pieces, y1: null, p1: null };
  await wait(1300);
  out.grav.y1 = __gravBot.field.cur ? __gravBot.field.cur.y : null;
  out.grav.p1 = __gravBot.field.pieces;
}
/* 名次 + 出局后观战 + 来击音效 */
out.sfc = [];
var __origSfx = window.sfxClear;
window.sfxClear = function (n) { out.sfc.push(n); };
window.__meleeStageYou(3);
window.sfxClear = __origSfx;
/* 完整还原对方消行音效：消除音 + B2B 镲 + 全消 + Combo */
var __o2 = { c: window.sfxClear, cy: window.sfxCymbal, p: window.sfxPerfectClear, co: window.sfxCombo };
var __full = { clear: null, cym: 0, pc: 0, combo: null };
window.sfxClear = function (n, spin, b2b, extra) { __full.clear = [n, !!(spin && spin.spin), !!b2b, extra]; };
window.sfxCymbal = function () { __full.cym++; };
window.sfxPerfectClear = function () { __full.pc++; };
window.sfxCombo = function (c) { __full.combo = c; };
window.__meleeStageYou(6, { n: 4, spin: { spin: false, mini: false }, b2b: true, extra: 2, perfect: true, combo: 3 });
window.sfxClear = __o2.c; window.sfxCymbal = __o2.cy; window.sfxPerfectClear = __o2.p; window.sfxCombo = __o2.co;
out.sfxFull = __full;
var __aliveBefore = (Melee.state() || { bots: [] }).bots.filter(function (b) { return b.alive; }).length;
var __p0 = (window.__meleeBots || []).map(function (b) { return b.field ? b.field.pieces : 0; });
finish();                                   // 模拟自己被顶出
await wait(250);
var __st1 = Melee.state() || {};
out.youDead = __st1.youDead; out.youPlace = __st1.youPlace; out.aliveBefore = __aliveBefore;
out.endedAtDeath = __st1.ended;
out.youNameDead = (document.querySelector(".mp-you-name") || {}).textContent;
out.overlayHiddenAtDeath = document.getElementById("overlay").classList.contains("hide");
out.rankText = (document.getElementById("meleeYouRank") || {}).textContent;
out.wrapOut = document.getElementById("boardWrap").classList.contains("you-out");
out.boardOpacity = getComputedStyle(document.getElementById("board")).opacity;
out.nextOpacity = getComputedStyle(document.getElementById("cvNext")).opacity;
await wait(1500);
var __p1 = (window.__meleeBots || []).map(function (b) { return b.field ? b.field.pieces : 0; });
out.botsAdvanced = __p0.filter(function (n, i) { return __p1[i] > n; }).length;
/* 逐个淘汰，只留最后一个 BOT */
for (var __g = 0; __g < 10; __g++){
  var __st = Melee.state() || { bots: [] };
  var __alive = __st.bots.filter(function (b) { return b.alive; });
  if (__alive.length <= 1) break;
  var __name = __alive[0].name;
  var __inst = (window.__meleeBots || []).filter(function (b) { return b.name === __name; })[0];
  if (__inst) __inst.field.dead = true;
  await wait(150);
}
await wait(400);
out.ended = (Melee.state() || {}).ended;
out.ovTitle = document.getElementById("ovTitle").textContent;
out.ovText = document.getElementById("ovText").textContent;
out.ranks = ((Melee.state() || {}).bots || []).map(function (b) { return { alive: b.alive, place: b.place }; });
pickMode("versus"); start(); await wait(700);
out.afterOn=Melee.isOn(); out.afterPanels=document.querySelectorAll(".mpanel").length; out.afterBody=document.body.className;
out.legacyGravity = !!BotField.gravityOn;
return JSON.stringify(out);})()`;
const envM = { DSH_URL: meleeUrl, DSH_WAIT: "900", CDP_PORT: "9426", DSH_POST: meleePost };
const rM = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envM, 120000);
let pM = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rM.out); if (m) pM = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rM.code !== 0 || !pM || typeof pM === "string") { console.error("FAIL 混战探针失败：" + rM.out.slice(-800)); process.exit(1); }
if (!pM.on || pM.n !== 5 || pM.panels !== 4) { console.error("FAIL 混战没有按 5 人建 4 块对手场地: " + JSON.stringify(pM)); process.exit(1); }
if (!pM.youName || pM.youName !== "你") { console.error("FAIL 你的场地名字没有显示在场地下方: " + JSON.stringify(pM.youName)); process.exit(1); }
if (!pM.names || pM.names.length !== 4 || pM.names.some((s) => !/^BOT-\d · (Quad|H2|PC|Zero)$/.test(s || ""))) { console.error("FAIL 对手名字没有显示在场地下方: " + JSON.stringify(pM.names)); process.exit(1); }
if (!(pM.soloCell > 0) || pM.meleeCell !== pM.soloCell) { console.error("FAIL 混战里你自己的场地尺寸和单人模式不一致: solo=" + pM.soloCell + " melee=" + pM.meleeCell); process.exit(1); }
if (!(pM.botPieces || []).every((n) => n > 0)) { console.error("FAIL 混战里有 BOT 没有正常落块: " + JSON.stringify(pM.botPieces)); process.exit(1); }
if (!(pM.boardSizes || []).length || pM.boardSizes.some((s) => !/^\d+x\d+$/.test(s))) { console.error("FAIL 对手场地没有画出棋盘: " + JSON.stringify(pM.boardSizes)); process.exit(1); }
if (pM.afterOn !== false || pM.afterPanels !== 0 || !/versus/.test(pM.afterBody || "") || /melee/.test(pM.afterBody || "")) {
  console.error("FAIL 切回人机对战没有清理混战状态: " + JSON.stringify(pM)); process.exit(1);
}
console.log("PASS 混战：5 人/4 块对手场地全部运行（落块 " + pM.botPieces.join(",") + "），名字在场地下方，你的场地=" + pM.meleeCell + "px 与单人一致，切回对战已清理");

if (pM.endless !== false) { console.error("FAIL 混战不该用无限规则（0G/不自动锁定）: " + JSON.stringify(pM)); process.exit(1); }
if (pM.speedMs !== 1000 || pM.interval !== 1000) { console.error("FAIL 混战应是马拉松 1 级速度（1000ms/格）: " + JSON.stringify({speedMs:pM.speedMs,interval:pM.interval,gravity:pM.gravity})); process.exit(1); }
if (!(pM.lock > 0 && pM.lock < 10000)) { console.error("FAIL 混战应启用锁定延迟: " + JSON.stringify(pM.lock)); process.exit(1); }
if (!(pM.resets > 0 && pM.resets < 1000)) { console.error("FAIL 混战应启用重置次数: " + JSON.stringify(pM.resets)); process.exit(1); }
if (pM.level !== 1) { console.error("FAIL 混战等级应固定 1（不升级）: " + JSON.stringify(pM.level)); process.exit(1); }
/* PPS 节流：2.6s 内目标 1.2 PPS，最多允许 1 块首块 + 2.6*1.2 + 1 的余量 */
if ((pM.botPieces || []).some((n) => n > 6)) { console.error("FAIL 混战 BOT 没有按 PPS 节流（2.6s 内超过 6 块）: " + JSON.stringify(pM.botPieces)); process.exit(1); }
console.log("PASS 混战规则：马拉松 1 级速度 " + pM.speedMs + "ms/格 + 锁定 " + pM.lock + "ms + 重置 " + pM.resets + " 次 + 等级固定 1；BOT 按 PPS 节流（2.6s 内 " + pM.botPieces.join(",") + " 块）");

if (!(pM.drops || []).length || pM.drops.length !== 4 || pM.drops.some((d, i) => d.p !== i + 1) || !pM.drops[3].cur) {
  console.error("FAIL 混战里玩家自己的场地没有持续出块（放完 2 块后卡死？）: " + JSON.stringify(pM.drops)); process.exit(1);
}
if (!(pM.nextClean || []).some((x) => x) || pM.nextClean.filter(Boolean).some((x) => !x.eq)) {
  console.error("FAIL 对手 NEXT 画布没有每帧清空（叠图）: " + JSON.stringify(pM.nextClean)); process.exit(1);
}
console.log("PASS 混战持续出块：玩家连放 4 块（" + pM.drops.map((d) => d.p).join("→") + "）仍正常出块；对手 NEXT 画布与重画结果一致");

if (!(pM.bags || []).length || pM.bags.some((b) => b.groups < 1 || b.bad > 0)) {
  console.error("FAIL 混战里对手的 7-bag 不正确（勾了同序列也不该共用序列）: " + JSON.stringify(pM.bags)); process.exit(1);
}
if (!(pM.atkBars || []).length || pM.atkBars.some((n) => n === null)) {
  console.error("FAIL 混战里不是每块场地都有攻击条: " + JSON.stringify(pM.atkBars)); process.exit(1);
}
if (!(pM.atkBars[0] > 100 && pM.atkBars[1] > 100) || pM.atkBars[2] !== 0) {
  console.error("FAIL 混战攻击条没有按待受攻击画出来（空场地应为 0 红像素）: " + JSON.stringify(pM.atkBars)); process.exit(1);
}
if (pM.atkBarVisible === "none") { console.error("FAIL 混战里你的攻击条被隐藏了: " + pM.atkBarVisible); process.exit(1); }
console.log("PASS 混战序列/攻击条：每个对手 " + pM.bags.map((b) => b.groups + "袋/" + b.first).join(" · ") + "；攻击条红像素 " + pM.atkBars.join(",") + "（空场地也在）");

if (pM.atkDelay !== 500) { console.error("FAIL 混战攻击生效延迟不是 500ms: " + JSON.stringify(pM.atkDelay)); process.exit(1); }
if (!pM.stagedWave || pM.stagedWave.length !== 1 || pM.stagedWave[0].rows !== 4 || pM.atkBefore !== 0) {
  console.error("FAIL 攻击没有先进「待生效」队列（应立即生效？）: " + JSON.stringify({ wave: pM.stagedWave, atkBefore: pM.atkBefore })); process.exit(1);
}
if (!(pM.dimAlpha > 60 && pM.dimAlpha < 180)) { console.error("FAIL 待生效攻击条不是 50% 透明度: alpha=" + pM.dimAlpha); process.exit(1); }
if (pM.cancelBefore - pM.cancelAfter !== 3) { console.error("FAIL 待生效的攻击不能被抵消: " + JSON.stringify({ b: pM.cancelBefore, a: pM.cancelAfter })); process.exit(1); }
if (!(pM.atkAfter >= 1)) { console.error("FAIL 延迟到点后攻击没有进入攻击条: " + JSON.stringify(pM.atkAfter)); process.exit(1); }
if (!(pM.fullAlpha > 190)) { console.error("FAIL 到点后的攻击条不是不透明: alpha=" + pM.fullAlpha); process.exit(1); }
console.log("PASS 混战攻击延迟：500ms 内只进待生效（alpha=" + pM.dimAlpha + "），可被抵消（4→1），到点后 alpha=" + pM.fullAlpha + " 并进入攻击条");

if (pM.pps !== 2) { console.error("FAIL 混战 PPS 没有读「块/秒」输入框: " + JSON.stringify(pM.pps)); process.exit(1); }
const kindSet = new Set((pM.kinds || []).filter(Boolean));
if (kindSet.size < 3) { console.error("FAIL 混战对手没有随机使用不同 BOT: " + JSON.stringify(pM.kinds)); process.exit(1); }
if (!(pM.miniBoxes || []).length) { console.error("FAIL 混战里没有可检查的 HOLD/NEXT 面板: " + JSON.stringify(pM.miniBoxes)); process.exit(1); }
const boxesOK = pM.miniBoxes.every(function (b) {
  const dev = b.dev;
  return Math.abs(b.hold.h / dev - 3) < 0.08 && Math.abs(b.next.h / dev - 13) < 0.08 &&
    b.hold.first >= dev * 0.5 - 1.5 && b.hold.last <= dev * 2.5 + 1.5 &&
    b.next.first >= dev * 0.5 - 1.5;
});
if (!boxesOK) { console.error("FAIL 其他玩家 HOLD/NEXT 的方块与边框之间没有 0.5 行留白: " + JSON.stringify(pM.miniBoxes)); process.exit(1); }
if (Math.abs(pM.playerMini.holdH - pM.playerMini.dev * 2) > 2 || Math.abs(pM.playerMini.nextH - pM.playerMini.dev * 12.5) > 3) {
  console.error("FAIL 自己的 HOLD/NEXT 预览尺寸被改了: " + JSON.stringify(pM.playerMini)); process.exit(1);
}
console.log("PASS 混战 BOT/留白：PPS=" + pM.pps + "，BOT=" + pM.kinds.join(",") + "；对手 HOLD=" + pM.miniBoxes[0].hold.h + "px/3 行、NEXT=" + pM.miniBoxes[0].next.h + "px/13 行（方块留 0.5 行），自己的预览不变");

const cad = pM.cadence || {};
if (!(cad.softN >= 3 && cad.softAvg != null && cad.softAvg >= 26 && cad.softAvg <= 40)) {
  console.error("FAIL 混战 BOT 软降节拍不是 ~30ms: " + JSON.stringify(cad)); process.exit(1);
}
if (!(cad.otherN >= 2 && cad.otherAvg >= 26 && cad.otherAvg <= 40)) {
  console.error("FAIL 混战 BOT 其它动作节拍不是 ~30ms: " + JSON.stringify(cad)); process.exit(1);
}
if (Math.abs(cad.otherAvg - cad.softAvg) > 6) {
  console.error("FAIL 混战 BOT 软降与其它动作的节拍未统一: " + JSON.stringify(cad)); process.exit(1);
}
console.log("PASS 混战 BOT 节拍：软降 " + cad.softAvg + "ms（" + cad.softN + " 个间隔）/ 其它 " + cad.otherAvg + "ms（" + cad.otherN + " 个）");

const __gravOK = pM.grav && (pM.grav.y1 > pM.grav.y0 || pM.grav.p1 > pM.grav.p0);
if (!pM.grav || !pM.grav.on || pM.grav.speed !== 1000 || !__gravOK) {
  console.error("FAIL 混战 BOT 场地没有按 1 级速度（1000ms/格）下落: " + JSON.stringify(pM.grav)); process.exit(1);
}
if (pM.legacyGravity !== false) { console.error("FAIL 1v1 的 BOT 场地不该有重力: " + pM.legacyGravity); process.exit(1); }
console.log("PASS 混战 BOT 规则：场地按 1 级速度下落（y " + (pM.grav ? pM.grav.y0 + "→" + pM.grav.y1 : "?") + "，1000ms/格），1v1 仍 0G");

/* 名次 / 出局后观战 / 来击音效 */
if (!(pM.sfc && pM.sfc.length === 1 && pM.sfc[0] === 3)) {
  console.error("FAIL 其他玩家给自己发垃圾行时没有播放消行音效: " + JSON.stringify(pM.sfc)); process.exit(1);
}
const __sf = pM.sfxFull || {};
if (!(Array.isArray(__sf.clear) && __sf.clear[0] === 4 && __sf.clear[1] === false && __sf.clear[2] === true && __sf.clear[3] === 2 &&
      __sf.cym === 1 && __sf.pc === 1 && __sf.combo === 3)) {
  console.error("FAIL 来击音效没有完整复现对方消行（B2B/Combo/全消）: " + JSON.stringify(pM.sfxFull)); process.exit(1);
}
if (pM.rankText !== "第 " + pM.youPlace + " 名") {
  console.error("FAIL 自己场地中间没有显示名次: " + JSON.stringify(pM.rankText)); process.exit(1);
}
if (!pM.wrapOut || pM.boardOpacity !== "0.4" || pM.nextOpacity !== "0.4") {
  console.error("FAIL 自己出局后场地没有变灰: " + JSON.stringify({ wrapOut: pM.wrapOut, board: pM.boardOpacity, next: pM.nextOpacity })); process.exit(1);
}if (!pM.youDead || pM.youPlace !== pM.aliveBefore + 1) {
  console.error("FAIL 自己出局后的名次不对: " + JSON.stringify({ youPlace: pM.youPlace, aliveBefore: pM.aliveBefore })); process.exit(1);
}
if (!pM.youNameDead || pM.youNameDead.indexOf("第 " + pM.youPlace + " 名") < 0) {
  console.error("FAIL 自己场地下方没有标出名次: " + JSON.stringify(pM.youNameDead)); process.exit(1);
}
if (pM.endedAtDeath) { console.error("FAIL 自己出局后对局不应立刻结束（要等整场打完）"); process.exit(1); }
if (!pM.overlayHiddenAtDeath) { console.error("FAIL 自己出局后不应立刻弹结算面板"); process.exit(1); }
if (!(pM.botsAdvanced >= 1)) { console.error("FAIL 自己出局后 BOT 没有继续打: " + pM.botsAdvanced); process.exit(1); }
if (!pM.ended) { console.error("FAIL 整场对局结束后没有结算"); process.exit(1); }
if (!pM.ovText || pM.ovText.indexOf("第 " + pM.youPlace + " 名") < 0) {
  console.error("FAIL 整场结算里没有自己的名次: " + JSON.stringify(pM.ovText)); process.exit(1);
}
const __deadPlaces = (pM.ranks || []).filter((r) => !r.alive).map((r) => r.place);
if ((pM.ranks || []).filter((r) => r.alive).length !== 1 || __deadPlaces.length < 2 ||
    __deadPlaces.some((n) => !n) || new Set(__deadPlaces).size !== __deadPlaces.length) {
  console.error("FAIL 被顶出的场地名次没有标全/重复: " + JSON.stringify(pM.ranks)); process.exit(1);
}
console.log("PASS 混战名次：你出局第 " + pM.youPlace + " 名（场地标出）、BOT 继续打到整场结束；出局场地名次 " +
  __deadPlaces.join("/") + "；来击播放消行音效 " + JSON.stringify(pM.sfc));

/* 11) 主菜单（全站启动器）：两级导航 / 顶栏返回 / 对局中放菜单 / 混战设置 */
const envMenu = {
  DSH_URL: playerUrl, DSH_WAIT: "900", CDP_PORT: "9427",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/menu-nav-probe.js"),
};
const rMenu = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envMenu, 120000);
let pN = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rMenu.out); if (m) pN = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rMenu.code !== 0 || !pN || typeof pN === "string") { console.error("FAIL 主菜单探针失败：" + rMenu.out.slice(-900)); process.exit(1); }
if (!pN.boot.open || pN.boot.screen !== "root" || !pN.boot.homeHidden) {
  console.error("FAIL 首屏不是主菜单 / 顶栏返回按钮没隐藏: " + JSON.stringify(pN.boot)); process.exit(1);
}
if (!(pN.boot.multiBadges || []).some((s) => /可加在线房间/.test(s || ""))) {
  console.error("FAIL 多人卡片上没有「可加在线房间」角标（玩家页有 online.js）: " + JSON.stringify(pN.boot.multiBadges)); process.exit(1);
}
if (!/可加在线房间/.test(pN.multi.lead) || !(pN.multi.tags || []).some((s) => /3~8 人/.test(s || "")) || pN.multi.items !== 1) {
  console.error("FAIL 多人页没有收成「只有混战」一张卡: " + JSON.stringify(pN.multi)); process.exit(1);
}
if (!pN.meleeOnlineForm || pN.meleeOnlineForm.screen !== "melee" ||
  !pN.meleeOnlineForm.onlineForm || !pN.meleeOnlineForm.onlineName || !pN.meleeOnlineForm.joinBtn || pN.meleeOnlineForm.countChips !== 6) {
  console.error("FAIL 混战开局设置里没有「加入在线房间」表单: " + JSON.stringify(pN.meleeOnlineForm)); process.exit(1);
}
if (pN.solo.screen !== "solo" || pN.solo.stack !== "root/solo" || pN.solo.items < 8) {
  console.error("FAIL 「单人模式」二级菜单不对: " + JSON.stringify(pN.solo)); process.exit(1);
}
if (pN.back.screen !== "root") { console.error("FAIL 「← 返回」没有退回上一级: " + JSON.stringify(pN.back)); process.exit(1); }
if (!pN.escRoot.open || pN.escRoot.screen !== "root") {
  console.error("FAIL 已经在主菜单时 Esc 不该把菜单关掉: " + JSON.stringify(pN.escRoot)); process.exit(1);
}
if (pN.playing.menu || !pN.playing.running || pN.playing.mode !== "marathon" || !pN.playing.homeShown) {
  console.error("FAIL 从菜单开马拉松失败: " + JSON.stringify(pN.playing)); process.exit(1);
}
if (!pN.ask.confirm) { console.error("FAIL 对局中点「← 主菜单」没有先确认: " + JSON.stringify(pN.ask)); process.exit(1); }
if (pN.declined.menu || !pN.declined.running) {
  console.error("FAIL 「继续游戏」把对局弄丢了: " + JSON.stringify(pN.declined)); process.exit(1);
}
if (!pN.abandoned.menu || pN.abandoned.screen !== "root" || pN.abandoned.running || !pN.abandoned.over) {
  console.error("FAIL 「放弃并返回」没有回到主菜单/没停下对局: " + JSON.stringify(pN.abandoned)); process.exit(1);
}
if (pN.meleeScreen.screen !== "melee" || pN.meleeScreen.stack !== "root/multi/melee") {
  console.error("FAIL 多人 → 混战 的层级/面包屑不对: " + JSON.stringify(pN.meleeScreen)); process.exit(1);
}
if (pN.melee.menu || !pN.melee.on || pN.melee.panels !== 4 || pN.melee.hiddenCount !== "5") {
  console.error("FAIL 混战没有按菜单里选的人数开局: " + JSON.stringify(pN.melee)); process.exit(1);
}
if (!pN.meleeExit.menu || pN.meleeExit.screen !== "root" || pN.meleeExit.on || pN.meleeExit.panels !== 0 || pN.meleeExit.running) {
  console.error("FAIL 混战进行中退出到主菜单没有清理干净: " + JSON.stringify(pN.meleeExit)); process.exit(1);
}
console.log("PASS 主菜单：首屏单人/多人 → 二级玩法 → 返回；对局中「← 主菜单」先确认；混战按菜单选的 5 人开局并能中途退出");

/* 12) 攻击条逐行对齐 + 受击来源高亮 */
const envAtk = {
  DSH_URL: playerUrl, DSH_WAIT: "900", CDP_PORT: "9429",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/attack-ui-probe.js"),
};
const rAtk = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envAtk, 120000);
let pA = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rAtk.out); if (m) pA = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rAtk.code !== 0 || !pA || typeof pA === "string") { console.error("FAIL 攻击条探针失败：" + rAtk.out.slice(-900)); process.exit(1); }
const bands = (pA.align && pA.align.bands) || [];
if (bands.length !== 3) { console.error("FAIL 3 波攻击没有画出 3 段: " + JSON.stringify(pA.align)); process.exit(1); }
const expBands = pA.align.expect || [];
for (let i = 0; i < 3; i++) {
  const got = bands[i], exp = expBands[i];
  if (Math.abs(got[1] - exp.bottom) > 1 || Math.abs(got[0] - exp.top) > 1) {
    console.error("FAIL 攻击条第 " + (i + 1) + " 段没有对齐场地行: got=" + JSON.stringify(got) +
      " exp=" + JSON.stringify(exp) + " rowDev=" + pA.align.rowDev + " gap=" + pA.align.gap); process.exit(1);
  }
}
if (!pA.vsOn.hit || !(pA.vsOn.pending >= 1) || pA.vsOff.hit) {
  console.error("FAIL 1v1 受击来源高亮不对: " + JSON.stringify({ on: pA.vsOn, off: pA.vsOff })); process.exit(1);
}
if (!pA.meleeOn.hit || pA.meleeOn.others !== 0 || !(pA.meleeOn.staged >= 1) || pA.meleeOff.hit) {
  console.error("FAIL 混战受击来源高亮不对: " + JSON.stringify({ on: pA.meleeOn, off: pA.meleeOff })); process.exit(1);
}
console.log("PASS 攻击条对齐：3 波 × 4 行逐段落在场地行网格（rowDev=" + pA.align.rowDev + "px, gap=" + pA.align.gap + "px）；" +
  "受击来源：1v1 BOT 场地黄框 1s、混战打你的 BOT 面板黄底 1s");

/* 13) DAS：按下那格被挡住时，局面一变就补 1 格 */
const envDas = {
  DSH_URL: playerUrl, DSH_WAIT: "900", CDP_PORT: "9430",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/das-tap-probe.js"),
};
const rDas = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envDas, 120000);
let pD = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rDas.out); if (m) pD = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rDas.code !== 0 || !pD || typeof pD === "string") { console.error("FAIL DAS 探针失败：" + rDas.out.slice(-900)); process.exit(1); }
if (!pD.press.tap) { console.error("FAIL 按住贴墙时没有记下被挡住的那一格: " + JSON.stringify(pD.press)); process.exit(1); }
if (!pD.dasNotCharged) { console.error("FAIL DAS 探针时序无效（已充满）: " + JSON.stringify(pD.unblock)); process.exit(1); }
if (!pD.unblock.back || pD.unblock.tap) {
  console.error("FAIL 腾出空间后没有在 DAS 充满前补 1 格: " + JSON.stringify(pD.unblock)); process.exit(1);
}
if (!pD.control.stayed) { console.error("FAIL 没有空间时不该移动: " + JSON.stringify(pD.control)); process.exit(1); }
if (!pD.normal.moved || !pD.normal.repeated) {
  console.error("FAIL 普通按下 DAS 续移被弄坏: " + JSON.stringify(pD.normal)); process.exit(1);
}
if (!pD.lateUnblock.exactlyOne) {
  console.error("FAIL DAS 充满后被挡 → 腾空间只该补 1 格: " + JSON.stringify(pD.lateUnblock)); process.exit(1);
}
console.log("PASS DAS 补格：贴墙按下被挡（t=" + pD.press.t + "ms）→ 腾空间后 DAS 未充满（t=" + pD.unblock.t + "ms < " + pD.das + "）补 1 格");

/* 14) 防止误硬降：自动锁定后 50ms 内硬降键无效 */
const envHG = {
  DSH_URL: playerUrl, DSH_WAIT: "900", CDP_PORT: "9431",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/hard-guard-probe.js"),
};
const rHG = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envHG, 120000);
let pHG = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rHG.out); if (m) pHG = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rHG.code !== 0 || !pHG || typeof pHG === "string") { console.error("FAIL 防止误硬降探针失败：" + rHG.out.slice(-900)); process.exit(1); }
if (!pHG.inWindow.cur || pHG.inWindow.dropped) {
  console.error("FAIL 自动锁定后的窗口内硬降没有生效（或场上没有块）: " + JSON.stringify(pHG.inWindow)); process.exit(1);
}
if (!pHG.afterWindow.dropped) { console.error("FAIL 窗口过后硬降没恢复: " + JSON.stringify(pHG.afterWindow)); process.exit(1); }
if (!pHG.guardOff.dropped) { console.error("FAIL 关闭开关后窗口内仍被挡: " + JSON.stringify(pHG.guardOff)); process.exit(1); }
if (!pHG.doubleHardDrop.spawned || !pHG.doubleHardDrop.both) {
  console.error("FAIL 连按两次硬降被误挡（或第二块没出场）: " + JSON.stringify(pHG.doubleHardDrop)); process.exit(1);
}
if (!pHG.longSpawn.dropped) { console.error("FAIL spawnWait > 窗口时硬降异常: " + JSON.stringify(pHG.longSpawn)); process.exit(1); }
if (!pHG.zeroWindow.dropped) { console.error("FAIL 窗口=0 时硬降异常: " + JSON.stringify(pHG.zeroWindow)); process.exit(1); }
console.log("PASS 防止误硬降：自动锁定后窗口内（spawnWait=20 < 窗口=200ms）硬降无效、窗口后恢复；关闭/窗口=0 立即生效");

/* 15) 锁定重置次数审计 */
const envLR = {
  DSH_URL: playerUrl, DSH_WAIT: "900", CDP_PORT: "9432",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/lock-reset-probe.js"),
};
const rLR = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envLR, 120000);
let pLR = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rLR.out); if (m) pLR = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rLR.code !== 0 || !pLR || typeof pLR === "string") { console.error("FAIL 重置次数审计探针失败：" + rLR.out.slice(-900)); process.exit(1); }
for (const k of ["moveLeft", "moveRight", "rotateCW", "rotateCCW", "rotate180"]) {
  const x = pLR[k];
  if (!x || !x.ret || x.dResets !== 1 || x.acc !== 0) {
    console.error("FAIL " + k + " 没有被重置次数正确记录: " + JSON.stringify(x)); process.exit(1);
  }
}
if (pLR.blockedLeft.ret !== false || pLR.blockedLeft.dResets !== 0) {
  console.error("FAIL 被挡住的移动不该计数: " + JSON.stringify(pLR.blockedLeft)); process.exit(1);
}
if (pLR.tapRetry.dResetsPress !== 0 || pLR.tapRetry.dResetsRetry !== 1 || !pLR.tapRetry.backToWall) {
  console.error("FAIL tap 补格的计数不对: " + JSON.stringify(pLR.tapRetry)); process.exit(1);
}
if (pLR.softDropNewLow.resetsAfter !== 0) {
  console.error("FAIL 落到新的最低行后重置次数没有清零: " + JSON.stringify(pLR.softDropNewLow)); process.exit(1);
}
if (!pLR.exhaust.force || pLR.exhaust.ret !== false || pLR.exhaust.x[0] === pLR.exhaust.x[1]) {
  console.error("FAIL 重置用尽后的行为不对: " + JSON.stringify(pLR.exhaust)); process.exit(1);
}
if (!(pLR.das.xMoved >= 2) || pLR.das.dResets !== pLR.das.xMoved) {
  console.error("FAIL DAS 续移没有按格计数: " + JSON.stringify(pLR.das)); process.exit(1);
}
if (pLR.airMove.dResets !== 1) {
  console.error("FAIL 空中横移没有计数: " + JSON.stringify(pLR.airMove)); process.exit(1);
}
console.log("PASS 重置次数审计：左/右/顺/逆/180 各 +1 且 lockAcc 归零；被挡 0；新最低行清零；tap 补格 1；用尽后移动+forceLock");

/* 16) 重开防误触：对局中双击 / 长按（进度条）才重开，R 连按两次 */
const envRG = {
  DSH_URL: playerUrl, DSH_WAIT: "900", CDP_PORT: "9433",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/restart-guard-probe.js"),
};
const rRG = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envRG, 120000);
let pRG = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rRG.out); if (m) pRG = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rRG.code !== 0 || !pRG || typeof pRG === "string") { console.error("FAIL 重开防误触探针失败：" + rRG.out.slice(-900)); process.exit(1); }
if (!pRG.hasProg) { console.error("FAIL 「重开」按钮里没有进度条元素"); process.exit(1); }
if (!pRG.singleClick.stayed || !pRG.singleClick.armed) {
  console.error("FAIL 对局中单击「重开」不该立即重开: " + JSON.stringify(pRG.singleClick)); process.exit(1);
}
if (!pRG.doubleClick.restarted) { console.error("FAIL 双击没有重开: " + JSON.stringify(pRG.doubleClick)); process.exit(1); }
if (!pRG.holdMid.prog || pRG.holdMid.prog === "0%" || !pRG.holdDone.restarted) {
  console.error("FAIL 长按（进度条）没有重开: " + JSON.stringify({ mid: pRG.holdMid, done: pRG.holdDone })); process.exit(1);
}
if (!pRG.holdCancel.stayed) { console.error("FAIL 长按中途松手不该重开: " + JSON.stringify(pRG.holdCancel)); process.exit(1); }
if (!pRG.keyFirst.stayed || !pRG.keySecond.restarted) {
  console.error("FAIL R 连按两次的防误触不对: " + JSON.stringify({ first: pRG.keyFirst, second: pRG.keySecond })); process.exit(1);
}
if (!pRG.notLive.running) { console.error("FAIL 不在对局中时单击「开始」没有开局: " + JSON.stringify(pRG.notLive)); process.exit(1); }
console.log("PASS 重开防误触：对局中单击只提示（armed）、双击重开、长按到 " + pRG.holdMid.prog + " 走满后重开；R 第一次只提示、第二次重开");

/* 17) 混战布局：最多 2 行 + HOLD/NEXT 同时隐藏 + 不裁切 */
const envML = {
  DSH_URL: playerUrl, DSH_WAIT: "900", CDP_PORT: "9434",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/melee-layout-probe.js"),
};
const rML = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envML, 150000);
let pML = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rML.out); if (m) pML = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rML.code !== 0 || !pML || typeof pML === "string") { console.error("FAIL 混战布局探针失败：" + rML.out.slice(-900)); process.exit(1); }
for (const c of pML.cases || []) {
  if (c.rows > 2) { console.error("FAIL " + c.players + " 人混战出现了 " + c.rows + " 行（应 ≤2）: " + JSON.stringify(c)); process.exit(1); }
  if (!c.bothSame) { console.error("FAIL " + c.players + " 人混战里有面板 HOLD/NEXT 只显示一个: " + JSON.stringify(c.panels)); process.exit(1); }
  if (c.panels !== c.players - 1) { console.error("FAIL " + c.players + " 人混战面板数量不对: " + JSON.stringify(c)); process.exit(1); }
  if (c.overflow || c.clipped) { console.error("FAIL " + c.players + " 人混战面板溢出了 wrap: " + JSON.stringify(c)); process.exit(1); }
  if (!(c.cellMin >= 4)) { console.error("FAIL " + c.players + " 人混战棋盘太小: " + JSON.stringify(c)); process.exit(1); }
}
console.log("PASS 混战布局：3/5/8 人都 ≤2 行；HOLD/NEXT 同时显示或同时隐藏；grid 不溢出、不被裁切");

/* 18) 回合制等待：玩家/BOT 领先 2 块都延迟出块，差距回到 1 当帧出块 */
const envTW = {
  DSH_URL: playerUrl, DSH_WAIT: "300", CDP_PORT: "9445",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/vs-turn-wait-probe.js"),
};
const rTW = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envTW, 120000);
let pTW = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rTW.out); if (m) pTW = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rTW.code !== 0 || !pTW || typeof pTW === "string" || pTW.err) {
  console.error("FAIL 回合制等待探针失败：" + (rTW.out.slice(-900) || (pTW && pTW.err))); process.exit(1);
}
const twA = pTW.leftHold, twB = pTW.leftResume, twC = pTW.botHold, twD = pTW.botResume;
if (!twA || twA.P.hold !== true || twA.P.cur !== false || twA.P.wait !== null || twA.lead !== 2) {
  console.error("FAIL 玩家领先 2 块时应「出块间隔走完但不出块」: " + JSON.stringify(twA)); process.exit(1);
}
if (!twB || twB.P.cur !== true || twB.lead !== 1) {
  console.error("FAIL 差距回到 1 后玩家没有出块: " + JSON.stringify(twB)); process.exit(1);
}
if (!twC || twC.B.hold !== true || twC.B.cur !== false || twC.B.wait !== null || twC.lead !== -2) {
  console.error("FAIL BOT 领先 2 块时应「出块间隔走完但不出块」: " + JSON.stringify(twC)); process.exit(1);
}
if (!twD || twD.B.cur !== true || twD.lead !== -1) {
  console.error("FAIL 差距回到 1 后 BOT 没有出块: " + JSON.stringify(twD)); process.exit(1);
}
console.log("PASS 回合制等待：玩家/BOT 领先 2 块时都无当前块（spawnHold）；差距回到 1 后都立即出块");

/* 19) 高地形：AI 提示落点 / Clutch 后 Hold 抬升 */
const envCH = {
  DSH_URL: playerUrl, DSH_WAIT: "300", CDP_PORT: "9446",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/clutch-hold-hint-probe.js"),
};
const rCH = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envCH, 120000);
let pCH = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rCH.out); if (m) pCH = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rCH.code !== 0 || !pCH || typeof pCH === "string" || (pCH.errors && pCH.errors.length)) {
  console.error("FAIL 高地形 Clutch/Hold/AI 提示探针失败：" + (rCH.out.slice(-900) || JSON.stringify(pCH))); process.exit(1);
}
if (!pCH.spawnA || !pCH.spawnA.spawn || !(pCH.spawnA.spawn.y < 20) || pCH.spawnA.over) {
  console.error("FAIL 高地形没有触发 Clutch 出块: " + JSON.stringify(pCH.spawnA)); process.exit(1);
}
if (!pCH.hint) { console.error("FAIL 高地形下 AI 提示没有算出落点: " + JSON.stringify(pCH)); process.exit(1); }
if (pCH.hintOverlap !== 0) { console.error("FAIL AI 提示落点与棋盘重叠: " + JSON.stringify(pCH.hint) + " overlap=" + pCH.hintOverlap); process.exit(1); }
if (pCH.hintAboveSpawn === true) { console.error("FAIL AI 提示落点跑到实际生成位上方: " + JSON.stringify({ hint: pCH.hint, spawn: pCH.spawnA.spawn })); process.exit(1); }
if (pCH.hint.type !== pCH.spawnA.cur.type) { console.error("FAIL AI 提示块型不对: " + JSON.stringify(pCH.hint)); process.exit(1); }
if (!pCH.afterHold || pCH.afterHold.over || !pCH.afterHold.cur) {
  console.error("FAIL Clutch 后 Hold 判死了（应被抬升）: " + JSON.stringify(pCH.afterHold)); process.exit(1);
}
if (!(pCH.afterHold.spawn && pCH.afterHold.spawn.y < 20)) {
  console.error("FAIL Hold 换出的块没有被 Clutch 抬升: " + JSON.stringify(pCH.afterHold)); process.exit(1);
}
if (pCH.holdOverlap !== 0) { console.error("FAIL Hold 换出的块与棋盘重叠: " + JSON.stringify(pCH.afterHold) + " overlap=" + pCH.holdOverlap); process.exit(1); }
if (pCH.afterHold.hold !== pCH.beforeHold.cur.type) {
  console.error("FAIL Hold 栏没有收下换出的块: " + JSON.stringify({ before: pCH.beforeHold, after: pCH.afterHold })); process.exit(1);
}
console.log("PASS 高地形：Clutch 出块 y=" + pCH.spawnA.spawn.y + "，AI 提示 " + pCH.hint.type + "@" + pCH.hint.x + "," + pCH.hint.y +
  "（无重叠）；Clutch 后 Hold → " + pCH.afterHold.cur.type + "@" + pCH.afterHold.cur.x + "," + pCH.afterHold.cur.y + "（被抬升，未判死）");

/* 20) 方块阻挡预警：❌ 最多抬 2 格（Clutch 也不继续抬高） */
const envBW = {
  DSH_URL: playerUrl + "#blockwarnautotest=1", DSH_WAIT: "4000", CDP_PORT: "9447",
  DSH_POST: 'JSON.stringify({report:(document.getElementById("blockwarnautotest")||{}).textContent||""})',
};
const rBW = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envBW, 120000);
let pBW = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rBW.out); if (m) pBW = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
const bwText = (pBW && typeof pBW.report === "string") ? pBW.report : "";
if (rBW.code !== 0 || !bwText || !/RESULT=PASS/.test(bwText) || /FAILED=[1-9]/.test(bwText)) {
  console.error("FAIL 方块阻挡预警自检失败：" + (rBW.out.slice(-900) || String(bwText))); process.exit(1);
}
const up2Y = /X_UP2_Y=(-?\d+)/.exec(bwText), clutchY = /X_CLUTCH_Y=(-?\d+)/.exec(bwText);
if (!up2Y || !clutchY || up2Y[1] !== clutchY[1]) {
  console.error("FAIL Clutch 时 ❌ 标记被抬到 2 格以上：X_UP2_Y=" + (up2Y && up2Y[1]) + " X_CLUTCH_Y=" + (clutchY && clutchY[1])); process.exit(1);
}
console.log("PASS 方块阻挡预警：❌ 最多抬 2 格（X_UP2_Y=X_CLUTCH_Y=" + up2Y[1] + "，自检全过）");

/* 21) 人机对战规则预设：lead / pps / alt + 结算对比 + 预设 UI */
const envVP = {
  DSH_URL: playerUrl, DSH_WAIT: "500", CDP_PORT: "9448",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/versus-presets-probe.js"),
};
const rVP = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envVP, 180000);
let pVP = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rVP.out); if (m) pVP = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rVP.code !== 0 || !pVP || typeof pVP === "string" || (pVP.errors && pVP.errors.length)) {
  console.error("FAIL 人机对战规则预设探针失败：" + (rVP.out.slice(-1000) || JSON.stringify(pVP))); process.exit(1);
}
if (!pVP.lead || pVP.lead.p !== 0 || pVP.lead.b !== 2 || pVP.lead.bcur !== null || pVP.lead.bhold !== true) {
  console.error("FAIL lead 预设：BOT 领先 2 块时应无当前块: " + JSON.stringify(pVP.lead)); process.exit(1);
}
if (!pVP.pps || pVP.pps.botPieces < 5 || pVP.pps.playerPieces !== 0 || pVP.pps.held !== false) {
  console.error("FAIL pps 预设：BOT 没有被块数节流 / 块数不足: " + JSON.stringify(pVP.pps)); process.exit(1);
}
if (!(pVP.pps.avgMs >= 500 && pVP.pps.avgMs <= 1400)) {
  console.error("FAIL pps 预设：BOT 出块间隔偏离 1.2 PPS（~833ms）: " + JSON.stringify(pVP.pps)); process.exit(1);
}
const vAltA = pVP.altStart, vAlt1 = pVP.altTurn1, vAlt2 = pVP.altTurn2;
if (!vAltA || vAltA.bcur !== null || vAltA.bhold !== true || !vAltA.pcur || vAltA.turn !== "P") {
  console.error("FAIL alt 预设：开局应是玩家先放（BOT 无当前块、turn=P）: " + JSON.stringify(vAltA)); process.exit(1);
}
if (!vAlt1 || !vAlt1.botLocked || !vAlt1.playerBack || !vAlt2 || !vAlt2.botLocked || !vAlt2.playerBack) {
  console.error("FAIL alt 预设：玩家落块后 BOT 没有接着落块 / 玩家没有拿回回合: " + JSON.stringify({ t1: vAlt1, t2: vAlt2 })); process.exit(1);
}
if (vAlt2.snap.p !== vAlt2.snap.b || vAlt2.snap.turn !== "P") {
  console.error("FAIL alt 预设：两轮后双方块数应相等（严格轮转）: " + JSON.stringify(vAlt2.snap)); process.exit(1);
}
if (!/块数 你 40 · BOT 32/.test(pVP.metricLead || "") || !/攻\/行 你 1\.25 · BOT 0\.63/.test(pVP.metricLead || "")) {
  console.error("FAIL 结算 攻/行 公式/文本不对: " + JSON.stringify(pVP.metricLead)); process.exit(1);
}
if (!/攻\/分 你 10\.00 · BOT 4\.00/.test(pVP.metricPps || "")) {
  console.error("FAIL 结算 攻/分 公式/文本不对: " + JSON.stringify(pVP.metricPps)); process.exit(1);
}
if (!pVP.uiDom || !pVP.uiDom.hasSelect || !pVP.uiDom.hasPps || !pVP.uiDom.afterPps ||
    pVP.uiDom.afterPps.tune !== "pps" || pVP.uiDom.afterPps.wrapShown !== true) {
  console.error("FAIL 开始遮罩的规则预设 UI 不对: " + JSON.stringify(pVP.uiDom)); process.exit(1);
}
if (!pVP.menu || pVP.menu.screen !== "versus" || pVP.menu.cards !== 3 || !pVP.menu.afterAlt ||
    pVP.menu.afterAlt.preset !== "alt" || pVP.menu.afterAlt.tune !== "alt") {
  console.error("FAIL 菜单「人机对战 · 开局设置」不对: " + JSON.stringify(pVP.menu)); process.exit(1);
}
if (!pVP.menu.started || pVP.menu.started.menuOpen !== false || pVP.menu.started.running !== true ||
    pVP.menu.started.mode !== "versus" || pVP.menu.started.preset !== "alt") {
  console.error("FAIL 菜单选预设后开局没有生效: " + JSON.stringify(pVP.menu.started)); process.exit(1);
}
if (!pVP.lead.field || pVP.lead.field.speed !== "inf" || pVP.lead.field.lock !== "inf" ||
    pVP.lead.field.resets !== "inf" || pVP.lead.field.gravity !== false) {
  console.error("FAIL lead 预设场地规则应为 0G / 无限锁定 / 无限重置: " + JSON.stringify(pVP.lead && pVP.lead.field)); process.exit(1);
}
if (!pVP.pps.field || pVP.pps.field.speed !== 1000 || pVP.pps.field.lock !== 500 ||
    pVP.pps.field.resets !== 15 || pVP.pps.field.gravity !== true) {
  console.error("FAIL pps 预设场地规则不是混战 1 级（1000ms/格 / 500ms / 15 次）: " + JSON.stringify(pVP.pps && pVP.pps.field)); process.exit(1);
}
if (!(pVP.pps.pyStart != null && pVP.pps.pyEnd != null && pVP.pps.pyEnd > pVP.pps.pyStart)) {
  console.error("FAIL pps 预设：玩家场地没有按 1 级重力下落（y " + (pVP.pps && pVP.pps.pyStart) + "→" + (pVP.pps && pVP.pps.pyEnd) + "）"); process.exit(1);
}
if (!vAltA.field || vAltA.field.speed !== "inf" || vAltA.field.lock !== "inf" || vAltA.field.resets !== "inf") {
  console.error("FAIL alt 预设场地规则应为 0G / 无限锁定 / 无限重置: " + JSON.stringify(vAltA && vAltA.field)); process.exit(1);
}
console.log("PASS 人机对战预设：lead / pps / alt；攻/行 与 攻/分 结算正确；场地规则正确；菜单/遮罩预设生效");

/* 22) BOT 动作序列覆盖 + 换块作废 */
const envPO = {
  DSH_URL: playerUrl, DSH_WAIT: "500", CDP_PORT: "9449",
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/bot-plan-override-probe.js"),
};
const rPO = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envPO, 120000);
let pPO = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rPO.out); if (m) pPO = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rPO.code !== 0 || !pPO || typeof pPO === "string" || (pPO.errors && pPO.errors.length)) {
  console.error("FAIL BOT 计划覆盖探针失败：" + (rPO.out.slice(-1000) || JSON.stringify(pPO))); process.exit(1);
}
if (!pPO.offered || !pPO.before || pPO.acts[0] !== "left" || pPO.acts[1] !== "hard" || pPO.pieces !== pPO.p0 + 1) {
  console.error("FAIL 新序列没有从下一拍直接覆盖执行: " + JSON.stringify(pPO)); process.exit(1);
}
if (!pPO.stale || !pPO.staleCleared) {
  console.error("FAIL 签名不一致的覆盖没有丢弃: " + JSON.stringify(pPO)); process.exit(1);
}
if (!(pPO.hadPlan > 0) || pPO.a1 === null || pPO.a2 !== null || !pPO.cleared) {
  console.error("FAIL 换块后旧计划没有作废: " + JSON.stringify(pPO)); process.exit(1);
}
console.log("PASS BOT 计划覆盖：执行中提交 [left,hard] → 下一拍直接 left→hard；错误签名丢弃；换块后旧计划清空");

/* 23) 实验室固定「领先 2 块」：即使 localStorage 存的是 pps / alt，boot 也要改回 lead */
const envLabLead = {
  DSH_URL: labUrl, DSH_WAIT: "800", CDP_PORT: "9450",
  DSH_INIT: 'localStorage.setItem("blockfall.tune.v1", JSON.stringify({versusPreset:"pps", versusPps:2}));',
  DSH_POST_FILE: path.join(ROOT, "tests/fixtures/lab-preset-lead-probe.js"),
};
const rLabLead = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envLabLead, 180000);
let pLabLead = null;
try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rLabLead.out); if (m) pLabLead = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
if (rLabLead.code !== 0 || !pLabLead || typeof pLabLead === "string" || (pLabLead.errors && pLabLead.errors.length)) {
  console.error("FAIL 实验室领先 2 块探针失败：" + (rLabLead.out.slice(-1000) || JSON.stringify(pLabLead))); process.exit(1);
}
if (pLabLead.preset !== "lead" || pLabLead.gravity !== false || pLabLead.speed !== "inf" || pLabLead.lock !== "inf") {
  console.error("FAIL 实验室没有固定 lead（存了 pps 也不该带进来）: " + JSON.stringify(pLabLead)); process.exit(1);
}
if (pLabLead.ruleB !== true) {
  console.error("FAIL 实验室右侧的领先 2 块判定不是 true: " + JSON.stringify(pLabLead.ruleB)); process.exit(1);
}
if (!pLabLead.left || !(pLabLead.left.sh > 0) || !(pLabLead.left.noc > 0)) {
  console.error("FAIL 实验室左侧领先时没有 spawnHold: " + JSON.stringify(pLabLead.left)); process.exit(1);
}
console.log("PASS 实验室固定领先 2 块：存入 pps 也被 boot 改回 lead（0G/∞锁定）；右侧判定 true；左领先进入等待");

/* 24) 游戏内「在线混战（测试）」：relay 服务器 + 引擎本地场地 + 全员准备
   ----------------------------------------------------------------------------
   · 服务器起在随机端口（relay-server，test 模式才能用 /debug）；
   · 浏览器里的玩家走真实 UI：加入 → 等「真人B」进房 → 全员准备 → 3 秒倒计时；
   · 倒计时结束前引擎必须还没启动（running=false / Melee.isOnline=false）；
   · 开局后落块走 engine.js（不是 online.js 的输入层），/sync 能看到棋盘；
   · 攻击 4 行先进待生效，500ms 后进 playerAtk（只进一次）；
   · B 出局 → 结算/回房间；离开房间 → 回主菜单、服务器移除玩家。 */
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}
const ONLINE_PORT = await freePort();
const onlineSrv = spawn(NODE, [path.join(ROOT, "tools/server/relay-server.mjs"), "--port=" + ONLINE_PORT], {
  cwd: ROOT,
  env: Object.assign({}, process.env, { ONLINE_TEST: "1" }),
  stdio: "ignore",
  windowsHide: true,
});
let pOL = null;
let onlineDebug = null;
let onlineFail = "";
try {
  const onlineBase = "http://127.0.0.1:" + ONLINE_PORT;
  let onlineReady = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(onlineBase + "/time"); if (r.ok) { onlineReady = true; break; } } catch (e) {}
    await sleepMs(120);
  }
  if (!onlineReady) throw new Error("relay 服务器没起来：" + onlineBase);
  const envOL = {
    DSH_URL: onlineBase + "/game",
    DSH_WAIT: "600",
    CDP_PORT: "9452",
    DSH_INIT: "window.__OL_SERVER=" + JSON.stringify(onlineBase) + ";",
    DSH_POST_FILE: path.join(ROOT, "tests/fixtures/online-ingame-probe.js"),
    DSH_LOG: "1",
  };
  const rOL = run(NODE, [path.join(ROOT, "_debug/cdp.js")], envOL, 180000);
  try { const m = /"post": "((?:[^"\\]|\\.)*)"/.exec(rOL.out); if (m) pOL = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch (e) {}
  if (rOL.code !== 0 || !pOL || typeof pOL === "string") {
    throw new Error("FAIL 在线混战探针失败：" + (rOL.out.slice(-1400) || JSON.stringify(pOL)));
  }
  if (!pOL.meleeScreen || pOL.meleeScreen.screen !== "melee" || !pOL.meleeScreen.onlineForm ||
    !pOL.meleeScreen.joinBtn || pOL.meleeScreen.countChips !== 6) {
    throw new Error("FAIL 在线房间没有并进原来的「混战 · 开局设置」: " + JSON.stringify(pOL.meleeScreen));
  }
  if (!pOL.room || pOL.room.phase !== "waiting" || pOL.room.targetPlayers !== 4 || pOL.room.humans !== 2 || pOL.room.botFill !== 2) {
    throw new Error("FAIL 房间人数/准备/ BOT 补位不对: " + JSON.stringify(pOL.room));
  }
  if (pOL.beforeReady.phase !== "waiting" || pOL.beforeReady.running || pOL.beforeReady.melee ||
    !pOL.beforeReady.readyBtn || pOL.beforeReady.menu !== true) {
    throw new Error("FAIL 还没全员准备就启动了引擎: " + JSON.stringify(pOL.beforeReady));
  }
  if (!pOL.countdown || pOL.countdown.phase !== "countdown" || !(pOL.countdown.left > 1500)) {
    throw new Error("FAIL 全员准备后没有 3 秒倒计时: " + JSON.stringify(pOL.countdown));
  }
  if (pOL.started.phase !== "playing" || !pOL.started.meleeOnline || !pOL.started.running ||
    pOL.started.menu !== false || pOL.started.panels !== 3) {
    throw new Error("FAIL 倒计时结束后没有用引擎开局: " + JSON.stringify(pOL.started));
  }
  if ((pOL.started.names || []).join("|") !== "真人B|BOT-1|BOT-2") {
    throw new Error("FAIL 对手面板不是「真人 + 服务器 BOT」: " + JSON.stringify(pOL.started.names));
  }
  if (!pOL.remoteSync || pOL.remoteSync.pieces !== 7 || pOL.remoteSync.bots !== 2 || !(pOL.remoteSync.ink > 2000)) {
    throw new Error("FAIL 对手面板没有从服务器快照画出场地（含 BOT）: " + JSON.stringify(pOL.remoteSync));
  }
  if (!(pOL.keys.piecesAfter >= 2)) {
    throw new Error("FAIL 引擎键盘没有落块: " + JSON.stringify(pOL.keys));
  }
  if (!pOL.server || pOL.server.phase !== "playing" || !(pOL.server.pieces >= 2) ||
    (pOL.server.names || []).join("|") !== "浏览器A|真人B|BOT-1|BOT-2") {
    throw new Error("FAIL /sync / 服务器 BOT 名单不对: " + JSON.stringify(pOL.server));
  }
  if (!pOL.atkBefore || !pOL.atkBefore.staged.length || pOL.atkBefore.staged[0].rows !== 4 || pOL.atkBefore.atk.length) {
    throw new Error("FAIL 攻击没有先进「待生效」队列: " + JSON.stringify(pOL.atkBefore));
  }
  /* 只认探针注入的那一波 4 行攻击：混战里的服务器 BOT 也可能在这 500ms 内打出 1 行
     新攻击并停在自己的待生效队列里，不能把“staged 必须为空”当成断言条件。
     用 atkBefore 里的 id 追这一波：它必须离开 pending，且攻击条中 4 行波只新增 1 次。 */
  const marked4 = (pOL.atkBefore.staged || []).filter(function (w) { return w.rows === 4; })[0];
  const fourBefore = (pOL.atkBefore.atk || []).filter(function (v) { return v === 4; }).length;
  const fourAfter = (pOL.atkAfter.atk || []).filter(function (v) { return v === 4; }).length;
  const stillPending = !!(marked4 && (pOL.atkAfter.staged || []).some(function (w) { return w.id === marked4.id; }));
  if (!marked4 || stillPending || fourAfter !== fourBefore + 1) {
    throw new Error("FAIL 500ms 后 4 行攻击没有只进一次攻击条: " + JSON.stringify(pOL.atkAfter));
  }
  if (pOL.ended.phase !== "ended" || !pOL.ended.started || pOL.ended.running ||
    !pOL.ended.menu || pOL.ended.screen !== "melee" || pOL.ended.phaseText !== "本局结束" ||
    !pOL.ended.you || pOL.ended.you.place !== 1 || !pOL.ended.melee || pOL.ended.melee.youPlace !== 1) {
    throw new Error("FAIL 出局/结算状态不对: " + JSON.stringify({ ended: pOL.ended }));
  }
  if (pOL.backToRoom.phase !== "waiting" || pOL.backToRoom.melee || !pOL.backToRoom.menu ||
    pOL.backToRoom.screen !== "melee" || pOL.backToRoom.ready !== false) {
    throw new Error("FAIL 一局结束没有回原来的混战开局设置/清准备状态: " + JSON.stringify(pOL.backToRoom));
  }
  if (pOL.afterLeave.live || !pOL.afterLeave.menu || pOL.afterLeave.screen !== "melee") {
    throw new Error("FAIL 离开房间没有留在混战设置/清理: " + JSON.stringify(pOL.afterLeave));
  }
  /* 服务器侧回查：A 已 leave，B 还在。keep-alive 旧 socket 可能 ECONNRESET，重试。 */
  async function getDebug() {
    let lastErr = null;
    for (let i = 0; i < 4; i++) {
      try { return await fetch(onlineBase + "/debug").then((r) => r.json()); }
      catch (e) { lastErr = e; await sleepMs(200); }
    }
    throw lastErr;
  }
  onlineDebug = await getDebug();
  const names = (onlineDebug.players || []).map((p) => p.name);
  if (names.indexOf("浏览器A") >= 0 || names.indexOf("真人B") < 0) {
    throw new Error("FAIL leave 后服务器房间名单不对: " + JSON.stringify(names));
  }
  console.log("PASS 在线混战（测试）：混战开局设置 → 加入房间 → 全员准备 → 3 秒倒计时才开引擎（" + pOL.countdown.left + "ms）→ " +
    "引擎落块 " + pOL.keys.piecesAfter + " 块（服务器同步 " + pOL.server.pieces + "）→ 真人/BOT 面板来自快照 → " +
    "攻击 4 行先待生效、后进攻击条一次 → 出局结算 → 回混战设置；离开后服务器只剩真人B");
} catch (e) {
  onlineFail = "FAIL 在线混战（测试）: " + ((e && e.stack) || e);
} finally {
  try { onlineSrv.kill(); } catch (e) {}
}
if (onlineFail) {
  console.error(onlineFail);
  process.exit(1);
}
