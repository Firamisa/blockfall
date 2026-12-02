/* 一次性开发辅助：扫描 bot-planner.js 里引用了哪些「不由它自己声明」的标识符，
   用来确认 vm 沙箱（与 Worker 同款环境）需要补哪些引擎常量/函数。
   用法：node _debug/lab-sim/scan-deps.mjs */
import fs from "node:fs";
import path from "node:path";
import { loadBotBundle } from "../../tools/lib/bot-bundle.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const SRC = loadBotBundle().source;   /* src/shared/bot/ 模块拼接 */
const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");

/* 去掉注释 / 字符串 / 模板串（够用的近似：不处理正则字面量里的引号，规划器里几乎没有） */
let s = SRC
  .replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/\/\/[^\n]*/g, " ")
  .replace(/"(?:\\.|[^"\\])*"/g, " ")
  .replace(/'(?:\\.|[^'\\])*'/g, " ")
  .replace(/`(?:\\.|[^`\\])*`/g, " ");

const declared = new Set();
let m;
const reDecl = /(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g;
while ((m = reDecl.exec(s))) declared.add(m[1]);
/* 函数参数 / 箭头参数 / catch / for 循环变量 */
const reArgs = /(?:function\s+[A-Za-z_$][\w$]*\s*\(([^)]*)\)|\(([^()]*)\)\s*=>|function\s*\(([^)]*)\)|catch\s*\(([^)]*)\))/g;
while ((m = reArgs.exec(s))) {
  for (const g of [m[1], m[2], m[3], m[4]]) {
    if (!g) continue;
    for (let x of g.split(",")) {
      x = x.trim().replace(/=.*$/, "").trim();
      if (/^[A-Za-z_$][\w$]*$/.test(x)) declared.add(x);
    }
  }
}
const reLoop = /(?:for\s*\(\s*(?:let|const|var)\s+|catch\s*\(\s*)([A-Za-z_$][\w$]*)/g;
while ((m = reLoop.exec(s))) declared.add(m[1]);

const idents = new Set(s.match(/[A-Za-z_$][\w$]*/g) || []);
const builtin = new Set(
  ("break case catch class const continue debugger default delete do else export extends finally for function if import in " +
   "instanceof let new return super switch this throw try typeof var void while with yield async await of true false null " +
   "undefined NaN Infinity globalThis window self console Math JSON Object Array String Number Boolean Error isFinite " +
   "parseInt parseFloat Date performance eval arguments Set Map Promise").split(" ")
);
const free = [...idents].filter((x) => !declared.has(x) && !builtin.has(x)).sort();

/* 引擎顶层的名字（函数 / 常量 / let），用来分类 */
function engineTopNames(src) {
  const out = new Set();
  for (const re of [/^function\s+([A-Za-z_$][\w$]*)/gm, /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/gm]) {
    let mm;
    while ((mm = re.exec(src))) out.add(mm[1]);
  }
  return out;
}
const engNames = engineTopNames(ENG);

console.log("free identifiers in planner:", free.length);
console.log("\n-- 引擎里存在的（需要沙箱补/或真在引擎作用域里可见）--");
for (const f of free) if (engNames.has(f)) console.log("  " + f);
console.log("\n-- 引擎里也没有的（可能是 Worker 沙箱驱动变量 / 运行时全局）--");
for (const f of free) if (!engNames.has(f)) console.log("  " + f);
