/* 大师模式：M10–M30 锁定延迟映射 + 全程 20G（Node，fast）
   ----------------------------------------------------------------------------
   马拉松 20–40 级对齐 M10–M30：
     20 = M10 491.6ms，21 = M11 460ms，…… 40 = M30 91.6ms，41+ 封顶。
   大师模式固定 20G（speedMs 返回 MIN_FALL_MS）。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { grabDecl, grabFn, ROOT } from "../tools/sim/sandbox.mjs";

const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");

let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}

const ctx = {
  console, Math, Number,
  level: 20,
  tune: { lock: 500, mode: "marathon" },
  endlessRules: () => false,
  masterMode: () => false,
  MAX_FALL: 20,
  MIN_FALL_MS: (1000 / 60) / 20,
};
vm.createContext(ctx);
vm.runInContext(
  grabDecl(ENG, "HIGH_LOCK_MS") + "\n" +
  grabFn(ENG, "lockTableIndex") + "\n" +
  grabFn(ENG, "lockDelayMs") + "\n" +
  grabFn(ENG, "fmtMs") + "\n" +
  grabFn(ENG, "lockText") + "\n" +
  grabFn(ENG, "speedMs"),
  ctx,
  { filename: "engine-master-lock.js" }
);
function lockAt(lv) { ctx.level = lv; return vm.runInContext("lockDelayMs()", ctx); }
function textAt(lv) { ctx.level = lv; return vm.runInContext("lockText()", ctx); }

chk("19 级仍用滑块 500ms", lockAt(19) === 500, lockAt(19));
chk("20 级 = M10 491.6ms", lockAt(20) === 491.6, lockAt(20));
chk("21 级 = M11 460ms", lockAt(21) === 460, lockAt(21));
chk("30 级 = M20 191.6ms", lockAt(30) === 191.6, lockAt(30));
chk("40 级 = M30 91.6ms", lockAt(40) === 91.6, lockAt(40));
chk("41 级封顶 M30 91.6ms", lockAt(41) === 91.6, lockAt(41));
chk("20 级标签为 M10", textAt(20).indexOf("M10") >= 0, textAt(20));
chk("40 级标签为 M30", textAt(40).indexOf("M30") >= 0, textAt(40));

ctx.masterMode = () => true;
ctx.endlessRules = () => false;
ctx.level = 20;
const ms = vm.runInContext("speedMs()", ctx);
chk("大师模式全程 20G（0.8333ms/格）", Math.abs(ms - ctx.MIN_FALL_MS) < 1e-9, ms);

if (!ok) process.exit(1);
console.log("PASS 大师模式：M10–M30 锁延映射 + 全程 20G");
