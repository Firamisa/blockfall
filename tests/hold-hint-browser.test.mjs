/* 练习模式 AI 提示 · 主动 Hold 真实浏览器回归（--full）
   ----------------------------------------------------------------------------
   历史问题：暂存位为空时，提示层把规划器的 hold 方案丢掉并重规划成「不换牌」，
   练习开局 Hold 恒空 → 提示永远不主动建议使用 Hold。
   本文件用真实 Chrome + 开发版玩家页（需先 tools/build.mjs）验证：
     - Quad / Hydrogen / DeepSeek-Zero 在固定局面首动作都选 hold（空暂存）；
     - 提示显示 next[0] 换入块的落点、needHold=true、状态栏「需 Hold」、不与棋盘重叠；
     - 已有暂存块时仍提示暂存块（旧能力不回归）。
   exit: 0 通过；1 失败。 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT } from "../tools/lib/bot-bundle.mjs";

let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}
const url = "file:///" + path.join(ROOT, "方块狂潮.html").replace(/\\/g, "/");
const r = spawnSync(process.execPath, [path.join(ROOT, "_debug/cdp.js")], {
  cwd: ROOT,
  env: Object.assign({}, process.env, {
    DSH_URL: url, DSH_WAIT: "300", DSH_LOG: "1", CDP_PORT: "9461",
    DSH_POST_FILE: path.join(ROOT, "tests/fixtures/hold-hint-probe.js"),
  }),
  encoding: "utf8",
  timeout: 180000,
});
let post = null, exceptions = "(unparsed)";
try {
  const tail = r.stdout.lastIndexOf("\n[chrome]");
  const outer = JSON.parse(tail >= 0 ? r.stdout.slice(0, tail) : r.stdout);
  exceptions = JSON.stringify(outer.exceptions || []);
  if (outer.post) post = JSON.parse(outer.post);
} catch (e) { /* 在下面报错 */ }
chk("Chrome 正常退出且无未捕获异常", r.status === 0 && exceptions === "[]", JSON.stringify({ code: r.status, exceptions }));
chk("探针执行成功且 errors 为空", !!(post && post.ok) && post.errors.length === 0, post && post.errors.join(" | "));
if (post && post.ok) {
  for (const name of ["quad_empty", "h2_empty", "zero_empty"]) {
    const c = post.cases[name];
    const h = c && c.hint;
    chk(name + "：首动作 hold 后提示换入块 " + c.expectType + "（不是当前块 " + c.cur + "）",
      !!h && c.hold == null && c.next0 === c.expectType && h.type === c.expectType && h.type !== c.cur,
      JSON.stringify({ cur: c && c.cur, hold: c && c.hold, next0: c && c.next0, hint: h }));
    chk(name + "：needHold=true、状态栏「需 Hold」、落点不与棋盘重叠",
      !!h && h.needHold === true && /需 Hold/.test(c.status) && c.overlap === 0,
      JSON.stringify({ needHold: h && h.needHold, status: c.status, overlap: c.overlap }));
  }
  for (const name of ["quad_stored", "h2_stored"]) {
    const c = post.cases[name];
    const h = c && c.hint;
    chk(name + "：暂存位已有 I → 仍提示暂存块 I 的落点并标需 Hold",
      !!h && c.hold === "I" && h.type === "I" && h.needHold === true && /需 Hold/.test(c.status) && c.overlap === 0,
      JSON.stringify({ hint: h, status: c && c.status, overlap: c && c.overlap }));
  }
} else if (post) {
  console.log(JSON.stringify(post));
}
process.exit(ok ? 0 : 1);
