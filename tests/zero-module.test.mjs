/* DeepSeek-Zero 模块回归测试
   ----------------------------------------------------------------------------
   1) 模块可加载、DeepSeekZeroInfo 版本/特征数正确；
   2) 推理激活与训练一致（ReLU，不能是 tanh —— 历史 bug 曾导致训练/推理不一致，top1 94.8%→35.8%）；
   3) 同一局面重复规划确定、动作合法、末尾是 hard；
   4) 页面内联副本（patch.js / script-5.js）与 src/shared/deepseek-zero.js 逐字节一致。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";

function fail(msg) { console.error("FAIL " + msg); process.exit(1); }

const srcPath = path.join(ROOT, "src/shared/deepseek-zero.js");
const src = fs.readFileSync(srcPath, "utf8").trim();
if (src.indexOf("Math.tanh(") >= 0) fail("推理里还有 Math.tanh（训练用 ReLU，激活必须一致）");
if (!/h1\[i\]=a>0\?a:0/.test(src) && !/h1\[i\]=Math\.max\(0,a\)/.test(src)) fail("找不到 ReLU 激活实现");

const box = makeBotSandbox({ plannerText: src });
const plan = box.api.eval("window.DeepSeekZeroPlan");
if (typeof plan !== "function") fail("模块没有导出 window.DeepSeekZeroPlan");
const info = box.api.eval("window.DeepSeekZeroInfo");
if (!info || info.version < 3) fail("DeepSeekZeroInfo.version 应为 >=3（量化模型更新后需 bump）");
if (info.quant !== "int8") fail("模型应为 int8 量化格式（控制体积），实际 " + info.quant);
if (info.features !== 54) fail("特征数应为 54，实际 " + info.features);
if (fs.statSync(srcPath).size > 600 * 1024) fail("deepseek-zero.js 超过 600KB（权重应保持 int8 压缩，别把浮点权重内嵌回来）");
const botSize = fs.statSync(path.join(ROOT, "bots/DeepSeek-Zero.js")).size;
if (botSize > 20 * 1024) fail("bots/DeepSeek-Zero.js 超过 20KB（它应只是 MatchBot 适配器，不重复内嵌权重）");

function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function mkState() {
  const r = rng(20261206);
  const board = Array.from({ length: 40 }, function () { return new Array(10).fill(null); });
  for (let y = 34; y < 40; y++) for (let x = 0; x < 9; x++) if (r() < 0.75) board[y][x] = r() < 0.4 ? "G" : "T";
  return {
    board: board,
    cur: { type: "T", rot: 0, x: 3, y: 18 },
    hold: "I",
    next: ["O", "S", "Z", "L", "J"],
    pieces: 30,
    canHold: true,
    b2b: false,
    combo: -1,
    garbage: 4,
    garbageWaves: [4],
    lines: 20,
  };
}
const st = mkState();
const p1 = plan(st);
const p2 = plan(st);
if (!p1 || !p1.length) fail("规划返回空");
if (JSON.stringify(p1) !== JSON.stringify(p2)) fail("同一局面两次规划不一致");
const AXES = new Set(["left", "right", "cw", "ccw", "soft", "hard", "hold"]);
for (const a of p1) if (!AXES.has(a)) fail("非法动作 " + a);
if (p1[p1.length - 1] !== "hard") fail("动作末尾必须是 hard");

/* 页面内联副本必须与源文件一致（exporter 同步） */
const marker = "DeepSeek-Zero inline module";
for (const page of ["src/pages/player/patch.js", "src/pages/lab/script-5.js"]) {
  const t = fs.readFileSync(path.join(ROOT, page), "utf8");
  const m = t.indexOf(marker);
  if (m < 0) fail(page + " 找不到 inline module 标记");
  const s = t.indexOf("(function(){", m);
  const infoIdx = t.indexOf("window.DeepSeekZeroInfo=", s);
  const e = infoIdx >= 0 ? t.indexOf("\n})();", infoIdx) : -1;
  if (s < 0 || e < 0) fail(page + " 无法定位 inline module 范围");
  const mod = t.slice(s, e + 6);
  if (mod.trim() !== src) fail(page + " 的内联副本与 src/shared/deepseek-zero.js 不一致（跑 node _debug/bot-opt/export-zero.mjs）");
}

console.log("PASS DeepSeek-Zero 模块：version " + info.version + "，特征 " + info.features + "，确定规划 " + JSON.stringify(p1.slice(0, 4)) + "…");
