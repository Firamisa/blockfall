/* BOT 规划器模块拼接器（Node 侧唯一取源码入口）
   ============================================================================
   源码树：src/shared/bot/<file>（普通 JS 片段，不是独立模块）
   顺序：src/shared/bot/manifest.json 的 items（顺序 = 历史拼接顺序，不能随便换）
   产物：给页面时注入页面的 BOT-BEGIN…BOT-END 标记之间（Web Worker 要读整段原文）；
         Node 侧模拟器 / 测试 / 审计也都从这里拿，不再各自读一个 6600 行大文件。

   为什么不再用 src/shared/bot-planner.js：那份单体文件已按 manifest 拆到 bot/ 下，
   拼接结果与原文件逐字节一致（拆分时用 sha256 验证过）。改规划器请改 bot/ 下的模块。

   用法：
     import { loadBotBundle } from "../tools/lib/bot-bundle.mjs";
     const { source, sha256, items } = loadBotBundle();
   ============================================================================ */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const BOT_DIR = path.join(ROOT, "src", "shared", "bot");
export const BOT_MANIFEST_PATH = path.join(BOT_DIR, "manifest.json");

const cache = new Map();

/** 读取模块清单 + 拼接源码。
 *  @param {{dir?:string, cache?:boolean}} [opt]
 *  @returns {{source:string, sha256:string, items:any[], manifest:any, dir:string, manifestPath:string}} */
export function loadBotBundle(opt = {}) {
  const dir = opt.dir || BOT_DIR;
  const useCache = opt.cache !== false;
  if (useCache && cache.has(dir)) return cache.get(dir);
  const manifestPath = path.join(dir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!manifest.items || !manifest.items.length) throw new Error("bot manifest 没有 items: " + manifestPath);
  const parts = [];
  const items = [];
  for (const it of manifest.items) {
    const file = path.join(dir, it.file);
    const src = fs.readFileSync(file, "utf8");
    parts.push(src);
    items.push({ ...it, path: file, bytes: Buffer.byteLength(src, "utf8") });
  }
  const source = parts.join("");
  const out = {
    source,
    sha256: crypto.createHash("sha256").update(source, "utf8").digest("hex"),
    items,
    manifest,
    dir,
    manifestPath,
  };
  if (useCache) cache.set(dir, out);
  return out;
}

/** 诊断用：模块 -> 行数/字节数/正文 sha 的概览（不含 banner 的正文 hash 用于对照历史行号） */
export function botBundleSummary(opt = {}) {
  const b = loadBotBundle(opt);
  return {
    dir: b.dir,
    manifestPath: b.manifestPath,
    sha256: b.sha256,
    bytes: Buffer.byteLength(b.source, "utf8"),
    moduleCount: b.items.length,
    items: b.items.map((it) => ({ file: it.file, title: it.title, bytes: it.bytes })),
  };
}

/** 把拼接源码切成 {pre, bot, post} 三段（与 tools/build.mjs 的 BOT-BEGIN/BOT-END 约定一致） */
export function splitBotRegion(engineCode) {
  const BEGIN = "/*#BOT-BEGIN*/", END = "/*#BOT-END*/";
  const a = engineCode.indexOf(BEGIN), b = engineCode.indexOf(END);
  if (a < 0 || b < 0) return null;
  return { pre: engineCode.slice(0, a), bot: engineCode.slice(a, b + END.length), post: engineCode.slice(b + END.length) };
}
