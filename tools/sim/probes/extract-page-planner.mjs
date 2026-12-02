/* 开发探针：把开发版 HTML 里内联的 BOT 规划器区（即上次 build 时的 bot-planner.js 原文）
   导出成独立文件，供离线模拟器对比「页面构建版本」和「当前 src 版本」。
   用法：node _debug/lab-sim/extract-page-planner.mjs [outPath] */
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadPlannerSource } from "../sandbox.mjs";

const out = process.argv[2] || path.join(ROOT, "_debug/lab-sim/planner-page-build.js");
const html = fs.readFileSync(path.join(ROOT, "AI对打实验室.html"), "utf8");
const BEGIN = "/*#BOT-BEGIN*/", END = "/*#BOT-END*/";
const a = html.indexOf(BEGIN), b = html.indexOf(END);
if (a < 0 || b < 0) { console.error("HTML 里没有 BOT 标记"); process.exit(1); }
const body = html.slice(a + BEGIN.length, b);
fs.writeFileSync(out, body, "utf8");
console.log("页面构建版规划器 -> " + out + "（" + body.length + " 字节）");
const cur = loadPlannerSource();
console.log("当前 src/shared/bot/ 拼接：" + cur.length + " 字节");
console.log("一致: " + (cur === body));
