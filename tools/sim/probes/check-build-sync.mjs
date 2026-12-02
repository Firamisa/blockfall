/* 开发探针：检查开发版 HTML 里的构建产物是否与 src 一致：
   1) HTML 内联的 BOT 规划器 == src/shared/bot/ 模块拼接；
   2) _dev/script-1a.js + script-1b.js == engine.js（BOT 区替换成标记 + BOT_FLAG_NAMES 注入后）。
   用法：node tools/sim/probes/check-build-sync.mjs */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ROOT, loadPlannerSource } from "../sandbox.mjs";
import { loadBotBundle } from "../../lib/bot-bundle.mjs";

const byteLen = (s) => Buffer.byteLength(s, "utf8");
const sha = (s) => crypto.createHash("sha1").update(s, "utf8").digest("hex").slice(0, 12);

const html = fs.readFileSync(path.join(ROOT, "AI对打实验室.html"), "utf8");
const BEGIN = "/*#BOT-BEGIN*/", END = "/*#BOT-END*/";
const a = html.indexOf(BEGIN), b = html.indexOf(END);
const embedded = a >= 0 && b > a ? html.slice(a + BEGIN.length, b) : null;
const planner = loadPlannerSource();   /* src/shared/bot/ 模块拼接 */
console.log("HTML 内联规划器: " + (embedded ? byteLen(embedded) + "B sha=" + sha(embedded) : "没找到"));
console.log("src planner    : " + byteLen(planner) + "B sha=" + sha(planner));
console.log("一致: " + (embedded === planner));

const e1a = fs.readFileSync(path.join(ROOT, "src/pages/lab/_dev/script-1a.js"), "utf8");
const e1b = fs.readFileSync(path.join(ROOT, "src/pages/lab/_dev/script-1b.js"), "utf8");
let engine = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
/* 构建会做两件事：BOT 区保持标记（内容拆到 inline/1a/1b）、BOT_FLAG_NAMES 由规划器源码自动生成。
   这里按同样规则重建 engine，再比较 _dev 拆出来的 1a/1b。 */
const flags = [...new Set([...loadBotBundle().source.matchAll(/^(?:let|const|var)\s+(BOT_[A-Z0-9_]+)\s*=\s*(?:-?\d|true\b|false\b)/gm)].map((m) => m[1]))];
engine = engine.replace("var BOT_FLAG_NAMES = [/*#BOT-FLAGS#*/];", "var BOT_FLAG_NAMES = " + JSON.stringify(flags) + ";");
const ea = engine.indexOf(BEGIN), eb = engine.indexOf(END);
const pre = engine.slice(0, ea);
const post = engine.slice(eb + END.length);
console.log("engine.js 拆 1a: " + (pre === e1a) + " · 1b: " + (post === e1b) +
  (post === e1b ? "" : "（1b " + byteLen(e1b) + "B vs " + byteLen(post) + "B）"));
if (embedded && embedded !== planner) {
  let i = 0;
  while (i < Math.min(embedded.length, planner.length) && embedded[i] === planner[i]) i++;
  console.log("第一处差异 @ 字符 " + i);
  console.log("  HTML: " + JSON.stringify(embedded.slice(Math.max(0, i - 100), i + 160)));
  console.log("  src : " + JSON.stringify(planner.slice(Math.max(0, i - 100), i + 160)));
}
console.log("HTML 文件大小/mtime: " + byteLen(html) + "B " + fs.statSync(path.join(ROOT, "AI对打实验室.html")).mtime.toISOString());
