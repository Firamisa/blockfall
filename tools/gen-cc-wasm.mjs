#!/usr/bin/env node
/**
 * gen-cc-wasm.mjs -- 把 Cold Clear 的 wasm 打包进共享目录（玩家页 / 实验室页共用）
 * ============================================================================
 * 做两件事（开发时跑一次；产物提交进仓库，正常构建 node tools/build.mjs 即可）：
 *
 *   1) tools/sim/cc/coldclear.wasm（264KB，单线程，0 imports，C ABI；crate 路径字符串已脱敏）
 *      → src/shared/coldclear/cc-wasm-data.js
 *        内容：window.__CC_WASM_B64 = "<base64>";
 *      （单文件页面在 file:// 下不能 fetch，只能内联 base64；约 +352KB。）
 *
 *   2) tools/sim/cc/cc-core.js + tools/sim/cc/cc-browser.js
 *      → src/shared/coldclear/cc-adapter.js
 *      （两个文件都是经典 script：core 同时被 Node 的 lab-sim --planner=cc 复用；
 *       浏览器适配器负责 atob + 懒加载 + 缓存/回退，挂在 window.CCCBot。）
 *      因为 cc-adapter.js 是拼接产物，**不要直接改它**：改 tools/sim/cc/cc-core.js 或
 *      tools/sim/cc/cc-browser.js 后重新跑本脚本。
 *      玩家页（方块狂潮.html）与实验室页（AI对打实验室.html）的 manifest 都引用
 *      这一份共享适配器。
 *
 * 用法：
 *   node tools/gen-cc-wasm.mjs            # 生成/更新两个文件
 *   node tools/gen-cc-wasm.mjs --check    # 只校验与当前产物是否一致（不一致退出码 1）
 *
 * 许可证：Cold Clear 为 MPL-2.0。wasm 属 Executable Form 分发，源码在
 * 源码与构建补丁已归档到 _debug/archive/history-20261202.zip（_stage/cc/cold-clear-src/），上游：
 * https://github.com/MinusKelvin/cold-clear 。页面署名见 src/pages/lab/script-5.js。
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WASM_PATH = path.join(ROOT, "tools", "sim", "cc", "coldclear.wasm");
const CORE_PATH = path.join(ROOT, "tools", "sim", "cc", "cc-core.js");
const BROWSER_PATH = path.join(ROOT, "tools", "sim", "cc", "cc-browser.js");
const OUT_DATA = path.join(ROOT, "src", "shared", "coldclear", "cc-wasm-data.js");
const OUT_SCRIPT = path.join(ROOT, "src", "shared", "coldclear", "cc-adapter.js");

const checkOnly = process.argv.slice(2).includes("--check");

function sha1(buf) {
  return crypto.createHash("sha1").update(buf).digest("hex").slice(0, 12);
}
function kb(n) { return (n / 1024).toFixed(1) + " KB"; }

/* ---- 输入校验：wasm 必须是 0 imports 的合法模块 ---- */
let wasm;
try {
  wasm = fs.readFileSync(WASM_PATH);
} catch (e) {
  console.error("[FAIL] 读不到 " + WASM_PATH + "：" + e.message);
  process.exit(2);
}
if (wasm.length < 8 || wasm.readUInt32LE(0) !== 0x6d736100) {
  console.error("[FAIL] " + WASM_PATH + " 不是 wasm 文件（magic 不对）");
  process.exit(2);
}
let imports = [];
try {
  imports = WebAssembly.Module.imports(new WebAssembly.Module(wasm));
} catch (e) {
  console.error("[FAIL] wasm 编译失败：" + e.message);
  process.exit(2);
}
if (imports.length) {
  console.error("[FAIL] coldclear.wasm 应为 0 imports，实际 " + imports.length + " 个");
  process.exit(2);
}

/* ---- 1) cc-wasm-data.js ---- */
const b64 = wasm.toString("base64");
const dataText =
  "/* 自动生成：node tools/gen-cc-wasm.mjs —— 不要手改。\n" +
  " * Cold Clear wasm（" + kb(wasm.length) + "，sha1 " + sha1(wasm) + "）的 base64 内联数据。\n" +
  " * 单文件页面在 file:// 下不能 fetch，只能内联；base64 后 " + kb(b64.length) + "。\n" +
  " * Cold Clear: © MinusKelvin, MPL-2.0, https://github.com/MinusKelvin/cold-clear\n" +
  " * 源码（含构建补丁）：_debug/archive/history-20261202.zip 的 _stage/cc/cold-clear-src/\n" +
  " * 注：wasm 数据段里的底层库路径字符串已等长脱敏（→ libcccore；仅 panic 消息，不影响运行）。 */\n" +
  'window.__CC_WASM_B64 = "' + b64 + '";\n';

/* ---- 2) cc-adapter.js = core + 浏览器适配器 ---- */
let core, browser;
try {
  core = fs.readFileSync(CORE_PATH, "utf8");
  browser = fs.readFileSync(BROWSER_PATH, "utf8");
} catch (e) {
  console.error("[FAIL] 读不到 cc-core.js / cc-browser.js：" + e.message);
  process.exit(2);
}
/* 简单防御：core/browser 必须是经典 script（出现 ESM 顶层 export/import 会拼坏页面） */
if (/^\s*export\s/m.test(core) || /^\s*export\s/m.test(browser)) {
  console.error("[FAIL] cc-core.js / cc-browser.js 不能含 ESM export（会被拼进经典 <script>）");
  process.exit(2);
}
const scriptText =
  "/* 自动生成：node tools/gen-cc-wasm.mjs —— 不要手改这个文件。\n" +
  " * 产物：src/shared/coldclear/cc-adapter.js（玩家页 / 实验室页共用）\n" +
  " * 内容 = tools/sim/cc/cc-core.js（共享转换 + wasm 运行器）\n" +
  " *      + tools/sim/cc/cc-browser.js（懒加载/缓存/回退，挂 window.CCCBot）\n" +
  " * 改完那两个源文件后重新跑：node tools/gen-cc-wasm.mjs\n" +
  " * ---------------------------------------------------------------------\n" +
  " * Cold Clear 浏览器适配器（经典 script）。许可证：Cold Clear 本体 MPL-2.0，\n" +
  " * © MinusKelvin；源码 + 构建补丁：_debug/archive/history-20261202.zip 的 _stage/cc/cold-clear-src/。\n" +
  " */\n" +
  core + "\n\n" + browser + "\n";

/* ---- 写出 / 校验 ---- */
let changed = 0;
function emit(file, text) {
  let old = null;
  try { old = fs.readFileSync(file, "utf8"); } catch (e) { old = null; }
  if (old === text) {
    console.log("  = " + path.relative(ROOT, file) + "（无变化）");
    return;
  }
  if (checkOnly) {
    console.error("  ! " + path.relative(ROOT, file) + " 与生成器不一致，请运行 node tools/gen-cc-wasm.mjs");
    process.exitCode = 1;
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, "utf8");
  changed++;
  console.log("  + " + path.relative(ROOT, file) + "（" + kb(Buffer.byteLength(text)) + "）");
}

console.log("Cold Clear 页面打包：wasm " + kb(wasm.length) + " · sha1 " + sha1(wasm) + " · 0 imports");
emit(OUT_DATA, dataText);
emit(OUT_SCRIPT, scriptText);
console.log(checkOnly
  ? (process.exitCode ? "[FAIL] 产物过期" : "[OK] 产物与源文件一致")
  : "[OK] 生成完成（" + changed + " 个文件更新）；接着跑 node tools/build.mjs --share");
