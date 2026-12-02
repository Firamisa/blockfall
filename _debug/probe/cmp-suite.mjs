/* 对比两个 6 种子 200 块 suite 的逐块签名（_debug/probe/suite-<ver>-<seed>.json）。
   ⚠ 必须按「块号 p」对齐再比：autostep 是在页面跑起来 1.2s 后才接管单步，
   开局的 2~4 块可能已经在实时模式里跑掉，两次运行的 sig 起始块号不一定相同。
   用法：node _debug/probe/cmp-suite.mjs after before [seeds] */
import fs from "node:fs";

const A = process.argv[2] || "after";
const B = process.argv[3] || "before";
const seeds = (process.argv[4] || "1,2,3,4,5,6").split(",");

function load(ver, seed) {
  const p = `_debug/probe/${ver}-${seed}.json`;
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return null; }
}
const row = (o) => o ? `${o.pieces}块 四消${o.quads} 普通${JSON.stringify(o.ordinary)} 洞${o.holes} firstFail=${o.firstFail ? o.firstFail.p : "-"}` : "缺文件";
for (const s of seeds) {
  const a = load(A, s), b = load(B, s);
  console.log(`seed ${s}:  ${A}=${row(a)}`);
  console.log(`         ${B}=${row(b)}`);
  const ma = new Map(((a && a.sig) || []).map((x) => [x.p, x]));
  const mb = new Map(((b && b.sig) || []).map((x) => [x.p, x]));
  const common = [...ma.keys()].filter((p) => mb.has(p)).sort((x, y) => x - y);
  if (!common.length) { console.log("         没有可比的共同块号"); continue; }
  let diffAt = -1;
  for (const p of common) {
    const x = ma.get(p), y = mb.get(p);
    if (x.h !== y.h || x.q !== y.q || x.w !== y.w) { diffAt = p; break; }
  }
  if (diffAt < 0) {
    console.log(`         逐块一致（共同比对了 ${common.length} 块：第 ${common[0]}~${common[common.length - 1]} 块）`);
  } else {
    console.log(`         第一处不同：第 ${diffAt} 块`);
    const x = ma.get(diffAt), y = mb.get(diffAt);
    console.log(`           ${A}: well=${x.w} q=${x.q}`);
    console.log(`           ${B}: well=${y.w} q=${y.q}`);
    console.log(`           ${A}: ${x.h}`);
    console.log(`           ${B}: ${y.h}`);
  }
}
