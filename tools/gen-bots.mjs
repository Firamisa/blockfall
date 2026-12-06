#!/usr/bin/env node
/* BOT 可导入文件生成器（bots/ 下的标准导出）
   ============================================================================
   背景：实验室/玩家页的「导入 BOT」要求一个自包含的 IIFE 文件，用 MatchBot.install 注册。
   历史上 bots/AI-A-BOT.js / AI-A-BOT-dig.js 是手工/stale 快照（100KB×2，且与 src 不同步）——
   现在统一由本工具从单一真源生成：

     bots/AI-A-经典BOT.js   旧规划器（src/shared/bot/ 模块拼接）完整导出，含引擎依赖检查与状态驱动
     bots/DeepSeek-Quad.js   内置对战 BOT（src/shared/deepseek-quad.js）完整导出
     bots/基准BOT.js        手写示例/模板（不生成）

   用法：
     node tools/gen-bots.mjs           # 重新生成
     node tools/gen-bots.mjs --check   # 只校验 bots/ 里的文件是否与当前源码一致（CI / 测试用）
   ============================================================================ */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { loadBotBundle, ROOT } from "./lib/bot-bundle.mjs";

const CHECK = process.argv.includes("--check");
const BOT_DIR = path.join(ROOT, "bots");

const bundle = loadBotBundle();
const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
const geneMatch = /const BOT_GENE_DEFAULT = (\{[^}]*\});/.exec(ENG);
const geneVerMatch = /const BOT_GENE_VER = (\d+);/.exec(ENG);
if (!geneMatch || !geneVerMatch) throw new Error("engine.js 里找不到 BOT_GENE_DEFAULT / BOT_GENE_VER");
const GENE_DEFAULT = geneMatch[1];
const GENE_VER = geneVerMatch[1];
const simpleSrc = fs.readFileSync(path.join(ROOT, "src/shared/deepseek-quad.js"), "utf8");

const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex").slice(0, 12);

/* ---------- 经典规划器完整导出 ---------- */
function classicExport() {
  const body = bundle.source;
  const srcInfo = "src/shared/bot/ " + bundle.items.length + " 模块 · sha256 " + bundle.sha256.slice(0, 12);
  return `/* ============================================================
   AI-A 经典规划器 · 完整导出（可直接导入游戏页）
   ------------------------------------------------------------
   由 tools/gen-bots.mjs 自动生成，请勿手改（改 src/shared/bot/ 下的模块后重新生成）。
   来源：${srcInfo}
   内容：规划器全部函数/常量 + 引擎依赖检查 + 基因默认值 + 状态驱动。
   依赖：只依赖游戏引擎本身的全局对象（TOT / COLS / BUF / TYPES / SHAPES /
         occupied / kickTable / attackLines / sfxComboAttack / stackHeight /
         versusMode / atkTotal / vsStats），玩家页和实验室页都有。
   用法：实验室 / 玩家页「导入 BOT」选这个文件；导入后由 MatchBot.install 接管。
   ============================================================ */
(function(){
  "use strict";
  /* 引擎依赖检查：缺了就直接报清楚，别在规划里莫名抛错 */
  var NEED = ["TOT","COLS","BUF","TYPES","SHAPES","occupied","kickTable","attackLines",
              "sfxComboAttack","stackHeight","versusMode","atkTotal","vsStats"];
  (function(){
    var miss = [];
    for(var i=0;i<NEED.length;i++){
      try{ if(typeof eval(NEED[i]) === "undefined") miss.push(NEED[i]); }catch(e){ miss.push(NEED[i]); }
    }
    if(miss.length) throw new Error("导出的 AI-A 缺少引擎依赖: " + miss.join(", "));
  })();

  /* 基因默认值：与 engine.js 的 BOT_GENE_DEFAULT 同源；导出时按实验室 AI-A 的调优
     （atk +0.6、tspin 3）复制一份，规划器共用同一个 botGene 全局。 */
  const BOT_GENE_VER = ${GENE_VER};
  const BOT_GENE_DEFAULT = ${GENE_DEFAULT};
  let botGene = (function(){ var g = {}; for(var k in BOT_GENE_DEFAULT) g[k] = BOT_GENE_DEFAULT[k]; g.atk = (g.atk || 0) + 0.6; g.tspin = 3; return g; })();

/* ======================== 规划器源码（自动拼接） ======================== */
${body}
/* ====================== 规划器源码结束 ====================== */

  /* ---------- 驱动：每侧各自保存井列/目标状态，把 state 交给规划器 ----------
     与页面同步路径 / 离线沙箱（tools/sim/sandbox.mjs）同一套状态映射，
     保证导出文件在页面里导入后行为与内置 AI-A 一致。 */
  var myWell = -1, myGoal = "well", myQuads = 0, myStack = 0;
  var myDigAt = 0, myDigHoles = 0, myNoDig = 0, myDigCover = 0;
  var plan = [];
  function planOnce(state){
    var sk = (state.__side === "A") ? "P" : "B";
    vsStats.P.clear[4] = state.quads | 0;
    vsStats.B.clear[4] = state.quadsOpp | 0;
    vsStats[sk].lines = state.lines | 0;
    lines = state.lines | 0;
    pieces = state.pieces | 0;
    b2b = !!state.b2b;
    combo = (state.combo === undefined) ? combo : (state.combo | 0);
    botAtkQueue = (state.garbageWaves || []).slice();
    botWellCol = myWell; botWellW = 1; botWellForce = -1;
    botGoal = myGoal; botGoalQuads = myQuads; botGoalStackUntil = myStack;
    botGoalDigAt = myDigAt; botGoalDigHoles = myDigHoles; botGoalNoDigUntil = myNoDig;
    botGoalDigCoverSum = myDigCover;
    botGoalSide = sk;
    var p = null;
    try{ p = botPlanActions(state); }catch(e){ p = ["hard"]; }
    myWell = botWellCol; myGoal = botGoal; myQuads = botGoalQuads; myStack = botGoalStackUntil;
    myDigAt = botGoalDigAt; myDigHoles = botGoalDigHoles; myNoDig = botGoalNoDigUntil;
    myDigCover = botGoalDigCoverSum;
    return (p && p.length) ? p : ["hard"];
  }
  MatchBot.install({
    name: "AI-A（经典规划器导出）",
    next: function(state){
      if(!state || !state.cur) return null;
      if(!plan.length) plan = planOnce(state);
      return plan.shift() || null;
    }
  });
})();
`;
}

/* ---------- 简单攻击型 BOT 完整导出（opt 可换标题/注册名，导出多份） ---------- */
function simpleExport(opt) {
  opt = opt || {};
  var title = opt.title || "AI-A 简单攻击型 BOT（一井四消）";
  var botName = opt.botName || "AI-A（简单一井四消）";
  var logTag = opt.logTag || "AI-A 简单";
  return `/* ============================================================
   ${title} · 完整导出
   ------------------------------------------------------------
   由 tools/gen-bots.mjs 自动生成，请勿手改（改 src/shared/deepseek-quad.js 后重新生成）。
   内容：简单规划器原文 + 引擎依赖检查 + MatchBot 包装。
   策略：留一口 1 列宽、4 行深的井，I 竖放四消；其余列铺平；ATTACK / DIG 两个模式自动切换。
   依赖：TOT / COLS / BUF / SPAWN_UP / SHAPES / occupied / kickTable / attackLines / sfxComboAttack
   ============================================================ */
(function(){
  "use strict";
  var NEED = ["TOT","COLS","BUF","SPAWN_UP","SHAPES","occupied","kickTable","attackLines","sfxComboAttack"];
  (function(){
    var miss = [];
    for(var i=0;i<NEED.length;i++){
      try{ if(typeof eval(NEED[i]) === "undefined") miss.push(NEED[i]); }catch(e){ miss.push(NEED[i]); }
    }
    if(miss.length) throw new Error("导出的简单 BOT 缺少引擎依赖: " + miss.join(", "));
  })();

/* ======================== 简单规划器源码 ======================== */
${simpleSrc}
/* ====================== 简单规划器源码结束 ====================== */

  var fn = (typeof aiASimplePlan === "function") ? aiASimplePlan
         : ((typeof window !== "undefined" && window.aiASimplePlan) || (typeof globalThis !== "undefined" && globalThis.aiASimplePlan) || null);
  if(typeof fn !== "function") throw new Error("简单规划器源码没有导出 aiASimplePlan");
  var plan = [];
  MatchBot.install({
    name: ${JSON.stringify(botName)},
    next: function(state){
      if(!state || !state.cur) return null;
      if(!plan.length){
        try{ plan = fn(state) || ["hard"]; }
        catch(e){ try{ console.warn("[" + logTag + "] 规划异常，硬降兜底", e); }catch(_){} plan = ["hard"]; }
      }
      return plan.shift() || null;
    }
  });
})();
`;
}

const OUT = [
  { file: "AI-A-经典BOT.js", text: classicExport(), note: "经典规划器完整导出" },
  { file: "DeepSeek-Quad.js", text: simpleExport({ title: "DeepSeek-Quad（内置对战 BOT）", botName: "DeepSeek-Quad（内置对战 BOT）", logTag: "DeepSeek-Quad" }), note: "内置对战 BOT（DeepSeek-Quad）导出" },
];

let bad = 0;
for (const it of OUT) {
  const p = path.join(BOT_DIR, it.file);
  const cur = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
  if (CHECK) {
    const ok = cur === it.text;
    if (!ok) bad++;
    console.log((ok ? "OK   " : "STALE") + "  bots/" + it.file + "  (" + it.note + ", " + (it.text.length / 1024).toFixed(1) + "KB)");
  } else {
    fs.mkdirSync(BOT_DIR, { recursive: true });
    fs.writeFileSync(p, it.text, "utf8");
    console.log("生成 bots/" + it.file + "  (" + it.note + ", " + (it.text.length / 1024).toFixed(1) + "KB)");
  }
}
if (CHECK) {
  console.log(bad ? "\n有 " + bad + " 个 BOT 导出文件过期：跑 node tools/gen-bots.mjs 重新生成" : "\n全部导出文件与源码一致（" + sha(bundle.source) + "）");
  process.exitCode = bad ? 1 : 0;
}
