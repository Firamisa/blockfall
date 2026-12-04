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
const EXPECT = { "389867270": 10, "48050270": 7 };
for (const sd of Object.keys(EXPECT)) {
  const got = p3[sd];
  if (!got || !got.a.solved || !got.b.solved || !got.fast.solved) { console.error("FAIL 挖掘搜索未解开 seed " + sd + "：" + JSON.stringify(got)); process.exit(1); }
  if (got.a.used !== got.b.used) { console.error("FAIL 同种子两次搜索结果不一致 seed " + sd + "：" + got.a.used + " vs " + got.b.used); process.exit(1); }
  if (got.a.used !== EXPECT[sd]) { console.error("FAIL seed " + sd + " 期望 " + EXPECT[sd] + " 块，实际 " + got.a.used); process.exit(1); }
  if (got.fast.used !== got.a.used) { console.error("FAIL 快速/完整预算结果不一致 seed " + sd + "：" + got.fast.used + " vs " + got.a.used); process.exit(1); }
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
if (!(p4.s0.previewLen >= 2 && p4.s0.planLen >= 2)) { console.error("FAIL 单步冻结时没有预规划当前块+后续块: " + JSON.stringify(p4.s0)); process.exit(1); }
if (p4.s1.pieces !== 1) { console.error("FAIL 点一次「放一块」应只放 1 块，实际 " + p4.s1.pieces); process.exit(1); }
if (!(p4.s1.previewLen >= 2 && p4.s1.planLen >= 2)) { console.error("FAIL 放一块后落点预览没有刷新/预规划: " + JSON.stringify(p4.s1)); process.exit(1); }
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
if (p5.botPieces !== p5.pieces) { console.error("FAIL 垃圾训练时右侧对手没有冻结: " + JSON.stringify(p5)); process.exit(1); }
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
