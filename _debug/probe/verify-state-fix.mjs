/* 核对 2026-11-27「异步路径补齐 lines / b2b / combo」这轮改动的落点。 */
import fs from "node:fs";
const p = fs.readFileSync("src/shared/bot-planner.js", "utf8");
const l = fs.readFileSync("src/pages/lab/script-5.js", "utf8");
const e = fs.readFileSync("src/shared/engine.js", "utf8");
const d = fs.readFileSync("dist/AI对打实验室-单文件.html", "utf8");
const cnt = (s, re) => (s.match(re) || []).length;
const rows = [
  ["planner sideLines 读 state.lines", cnt(p, /typeof state\.lines === "number"/)],
  ["planner b2b 读 state.b2b", cnt(p, /state\.b2b !== undefined/)],
  ["planner combo 读 state.combo", cnt(p, /state\.combo !== undefined/)],
  ["lab playerState 传 b2b", cnt(l, /b2b: \(typeof b2b/)],
  ["lab playerState 传 combo", cnt(l, /combo: \(typeof combo/)],
  ["engine worker 头补 b2b/combo/lines", cnt(e, /var b2b=false, combo=0, lines=0;/)],
  ["engine W_planOnce 同步 vsStats.lines", cnt(e, /vsStats\[__sk\]\.lines/)],
  ["dist 内联 worker 新变量", cnt(d, /var b2b=false, combo=0, lines=0;/)],
  ["dist 内联 worker vsStats.lines", cnt(d, /vsStats\[__sk\]\.lines/)],
];
for (const [k, v] of rows) console.log((v ? "OK  " : "MISS") + "  " + k + "  ×" + v);
