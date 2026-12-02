#!/usr/bin/env node
/* BOT 代码体检：死函数 / 死开关 / legacy 段 / 模块概况
   ============================================================================
   BOT 规划器已拆成 src/shared/bot/ 下按 manifest 顺序拼接的模块。本工具做机械静态分析，
   给"清理屎山"提供证据清单（改之前先跑它，删完再跑对比）。

   用法：
     node tools/audit-bot.mjs                 # 人类可读摘要
     node tools/audit-bot.mjs --json          # 机器可读（给脚本/模型用）
     node tools/audit-bot.mjs --refs=NAME     # 看某个标识符的全部出现行
     node tools/audit-bot.mjs --dead          # 只列死函数（含"只被死函数引用"的传递闭包）
   ============================================================================ */
import fs from "node:fs";
import path from "node:path";
import { loadBotBundle, ROOT } from "./lib/bot-bundle.mjs";

const args = process.argv.slice(2);
const argOf = (k, d = "") => { const m = args.find((a) => a.startsWith("--" + k + "=")); return m ? m.split("=").slice(1).join("=") : d; };
const has = (k) => args.includes("--" + k);
const JSON_OUT = has("json");

const bundle = loadBotBundle({ cache: false });
const SRC = bundle.source;
const lineOf = (idx) => SRC.slice(0, idx).split("\n").length;

/* ---------- 1. 顶层函数定义（function NAME(...) 在第 0 列） ---------- */
const fnRe = /^function\s+([A-Za-z_$][\w$]*)\s*\(/gm;
const fns = [];
let m;
while ((m = fnRe.exec(SRC))) {
  const name = m[1];
  const nameStart = m.index;
  const brace = SRC.indexOf("{", m.index + m[0].length - 1);
  const body = matchBlock(SRC, brace);
  fns.push({ name, start: nameStart, line: lineOf(nameStart), body, bodyLen: body.length });
}
function matchBlock(src, start) {
  let i = start, depth = 0, inStr = null, inLineC = false, inBlockC = false, inTpl = false;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (inLineC) { if (ch === "\n") inLineC = false; continue; }
    if (inBlockC) { if (ch === "*" && src[i + 1] === "/") { inBlockC = false; i++; } continue; }
    if (inStr) { if (ch === "\\") { i++; continue; } if (ch === inStr) inStr = null; continue; }
    if (inTpl) { if (ch === "\\") { i++; continue; } if (ch === "`") inTpl = false; continue; }
    if (ch === "/" && src[i + 1] === "/") { inLineC = true; i++; continue; }
    if (ch === "/" && src[i + 1] === "*") { inBlockC = true; i++; continue; }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === "`") { inTpl = true; continue; }
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error("unbalanced at " + start);
}
const fnNames = new Set(fns.map((f) => f.name));

/* ---------- 2. 外部引用（页面/引擎/Worker 驱动会直接调的函数；字符串里的也算上，保守） ---------- */
const EXTERNAL_FILES = [
  "src/shared/engine.js", "src/pages/player/patch.js", "src/pages/player/script-2.js",
  "src/pages/lab/script-2.js", "src/pages/lab/script-3.js", "src/pages/lab/script-4.js", "src/pages/lab/script-5.js",
  "src/pages/dig/dig.js", "src/pages/dig/puzzle.js",
];
const externalRefs = new Map();   // name -> [file:line]
for (const rel of EXTERNAL_FILES) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) continue;
  const s = fs.readFileSync(p, "utf8");
  for (const f of fns) {
    const re = new RegExp("\\b" + f.name + "\\b", "g");
    let x, n = 0, first = -1;
    while ((x = re.exec(s))) { n++; if (first < 0) first = x.index; if (n > 20) break; }
    if (n) externalRefs.set(f.name, { count: n, where: rel + ":" + s.slice(0, first).split("\n").length });
  }
}

/* ---------- 3. 内部引用图 + 传递闭包 ---------- */
const internalRefs = new Map();   // callee -> Set(caller)
const callsIn = new Map();        // caller -> Set(callee)
for (const f of fns) {
  const set = new Set();
  for (const g of fns) {
    if (g.name === f.name) continue;
    if (new RegExp("\\b" + g.name + "\\b").test(f.body)) set.add(g.name);
  }
  callsIn.set(f.name, set);
  for (const g of set) { if (!internalRefs.has(g)) internalRefs.set(g, new Set()); internalRefs.get(g).add(f.name); }
}
const reachable = new Set();
const queue = [];
for (const f of fns) if (externalRefs.has(f.name)) { reachable.add(f.name); queue.push(f.name); }
while (queue.length) {
  const n = queue.shift();
  for (const g of (callsIn.get(n) || [])) if (!reachable.has(g)) { reachable.add(g); queue.push(g); }
}
const neverRef = fns.filter((f) => !externalRefs.has(f.name) && !(internalRefs.get(f.name)?.size));
const deadTransitive = fns.filter((f) => !reachable.has(f.name));

/* ---------- 4. BOT_* / bot* 顶层开关统计 ---------- */
const declRe = /^(?:let|const|var)\s+([A-Za-z_$][\w$]*)/gm;
const declLines = [];
while ((m = declRe.exec(SRC))) declLines.push({ name: m[1], idx: m.index, line: lineOf(m.index), decl: m[0] });
const flagDecls = declLines.filter((d) => /^BOT_/.test(d.name));
const countWord = (src, word) => (src.match(new RegExp("\\b" + word + "\\b", "g")) || []).length;
const flags = flagDecls.map((d) => {
  const declOnly = countWord(SRC, d.name) === 1;
  const assignRe = new RegExp("\\b" + d.name + "\\s*(?:=(?!=)|\\+=|-=|\\*=|/=|%=|&=|\\|=|\\^=)", "g");
  // 除声明行外的赋值（声明本身也匹配，减 1）
  const assigns = Math.max(0, (SRC.match(assignRe) || []).length - 1);
  return {
    name: d.name, line: d.line, decl: d.decl,
    occurrences: countWord(SRC, d.name),
    declOnly,
    assigns,
  };
});
const deadFlags = flags.filter((f) => f.declOnly);
const constFlags = flags.filter((f) => !f.declOnly && f.assigns === 0);

/* 外部（页面/引擎）写过的 BOT_* 开关：这些是"公开旋钮"，不能算死 */
const externalFlagNames = new Set();
for (const rel of EXTERNAL_FILES) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) continue;
  const s = fs.readFileSync(p, "utf8");
  for (const x of s.matchAll(/\bBOT_[A-Z0-9_]+\b/g)) externalFlagNames.add(x[0]);
}
for (const f of flags) f.external = externalFlagNames.has(f.name);

/* ---------- 5. legacy 段：USE_PROFILE_WELL=false 之后的旧井位打法 ---------- */
const legacyStart = SRC.indexOf("const USE_PROFILE_WELL = false;");
const legacy = legacyStart >= 0 ? {
  line: lineOf(legacyStart),
  linesToEnd: SRC.slice(legacyStart).split("\n").length,
  functionsInLegacy: fns.filter((f) => f.start > legacyStart).map((f) => f.name),
} : null;

/* ---------- 输出 ---------- */
const out = {
  bundle: { modules: bundle.items.length, bytes: Buffer.byteLength(SRC, "utf8"), sha256: bundle.sha256 },
  functions: {
    total: fns.length,
    reachable: reachable.size,
    neverReferenced: neverRef.map((f) => ({ name: f.name, line: f.line, bytes: f.bodyLen })),
    notReachableTransitive: deadTransitive.map((f) => ({ name: f.name, line: f.line, bytes: f.bodyLen })),
  },
  flags: {
    total: flags.length,
    declOnly: deadFlags.map((f) => ({ name: f.name, line: f.line })),
    constRead: constFlags.map((f) => ({ name: f.name, line: f.line, reads: f.occurrences - 1, external: f.external })),
  },
  legacy,
};
if (JSON_OUT) { console.log(JSON.stringify(out, null, 2)); process.exit(0); }
if (has("refs")) {
  const name = argOf("refs");
  const lines = SRC.split("\n");
  lines.forEach((l, i) => { if (new RegExp("\\b" + name + "\\b").test(l)) console.log((i + 1) + ": " + l.slice(0, 160)); });
  process.exit(0);
}
console.log("BOT 体检 · " + out.bundle.modules + " 模块 · " + (out.bundle.bytes / 1024).toFixed(1) + "KB · sha " + out.bundle.sha256.slice(0, 12));
console.log("函数 " + out.functions.total + " 个 · 从外部入口可达 " + out.functions.reachable + " 个");
console.log("从不被引用（含外部）: " + out.functions.neverReferenced.length + " 个");
for (const f of out.functions.neverReferenced) console.log("  L" + String(f.line).padStart(4) + "  " + f.name.padEnd(30) + " " + f.bytes + "B");
console.log("从入口不可达（传递闭包，含被死函数引用）: " + out.functions.notReachableTransitive.length + " 个");
if (has("dead")) {
  for (const f of out.functions.notReachableTransitive) console.log("  L" + String(f.line).padStart(4) + "  " + f.name);
}
console.log("BOT_* 开关 " + out.flags.total + " 个 · 只声明不读 " + out.flags.declOnly.length + " · 只读从不赋值 " + out.flags.constRead.length);
for (const f of out.flags.declOnly) console.log("  L" + String(f.line).padStart(4) + "  " + f.name + "（只声明）");
console.log("legacy: " + (out.legacy ? "L" + out.legacy.line + " 起 " + out.legacy.linesToEnd + " 行 · " + out.legacy.functionsInLegacy.length + " 个函数 " + out.legacy.functionsInLegacy.join(",") : "无"));
