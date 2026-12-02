/* 实时基准：固定种子 + 固定时长，跑实时模式（不是单步），读 AI-A 的真实战绩
   ------------------------------------------------------------
   为什么要有它：单步台每块等落定再规划，和实时（连续跑、异步 Worker 规划）走的不是同一条路径。
   实测同一种子 4：单步 48 块就判失败，实时 75 秒能到 275 块 —— 所以判断"好不好"必须用实时口径。
   用法：node _debug/bench.mjs --seeds=1,2,3,4,5,6 --sec=60 --par=3
   输出：每个种子的 块数 / 四消 / 普通消行 / B2B / 是否还活着
*/
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const NODE = process.execPath;
const CDP = path.join(import.meta.dirname, "cdp.js");
const arg = (k, d) => {
  const m = process.argv.find(a => a.startsWith("--" + k + "="));
  return m ? m.split("=")[1] : d;
};
const SEEDS = arg("seeds", "1,2,3,4,5,6").split(",").map(Number);
/* ⚠ 不要用 30 秒：页面启动 + 首块延迟会让结果看起来像"卡死"（实测种子 5 被误报成 15 块，
   单独跑 60 秒其实是 227 块 / 21 四消 / 0 普通消行）。默认 45 秒，且必须串行（--par=1）。 */
const SEC = parseInt(arg("sec", "45"), 10);
const PAR = parseInt(arg("par", "3"), 10);
const HASH = arg("hash", "#maxd=3");

const lab = (() => {
  const f = fs.readdirSync(ROOT).filter(n => /^AI.*\.html$/.test(n))[0];
  return "file:///" + path.join(ROOT, f).replace(/\\/g, "/");
})();

const POST = `(() => {
  const st = (typeof vsStats !== "undefined") ? vsStats.P : null;
  if(!st) return JSON.stringify({ err: "no stats" });
  return JSON.stringify({
    pieces: st.pieces | 0,
    quads: (st.clear && st.clear[4]) | 0,
    ord: st.clear ? [(st.clear[1]|0), (st.clear[2]|0), (st.clear[3]|0)] : [0,0,0],
    b2b: st.b2b | 0,
    spin: st.spin | 0,
    atk: st.atk | 0
  });
})()`;

function runOne(seed, port, token){
  return new Promise((resolve) => {
    const jf = path.join(import.meta.dirname, ".bench-" + token + ".json");
    try{ fs.unlinkSync(jf); }catch(e){}
    const env = Object.assign({}, process.env, {
      CDP_PORT: String(port),
      DSH_URL: lab + HASH + "&seed=" + seed,
      DSH_INIT_FILE: path.join(import.meta.dirname, "probe", "seed.js"),
      DSH_PRE_FILE: "",
      DSH_POLL: "",
      DSH_POLL_FILE: "",
      DSH_POST_FILE: "",
      DSH_POST: POST,
      DSH_SAVE_FILE: jf,
      DSH_PRE: '(() => { const cb=document.getElementById("labSolo"); if(cb && !cb.checked) cb.click(); return "solo"; })()',
      DSH_WAIT: String(SEC * 1000),
      DSH_SUMMARY: "", DSH_LOG: "", DSH_SHOT: "", DSH_POLL_MS: "200"
    });
    const ch = spawn(NODE, [CDP], { env, cwd: ROOT });
    let buf = "";
    ch.stdout.on("data", d => { buf += d.toString(); });
    ch.stderr.on("data", d => { buf += d.toString(); });
    ch.on("close", () => {
      let r = null;
      try{ r = JSON.parse(fs.readFileSync(jf, "utf8")); fs.unlinkSync(jf); }catch(e){}
      resolve({ seed, r, fail: r ? null : buf.slice(0, 200) });
    });
  });
}

console.log("实时基准：种子 " + SEEDS.join(",") + " · 每局 " + SEC + " 秒 · 并行 " + PAR);
const results = [];
for(let i = 0; i < SEEDS.length; i += PAR){
  const batch = SEEDS.slice(i, i + PAR);
  const rs = await Promise.all(batch.map((s, k) => runOne(s, 9401 + k, s + "-" + (9401 + k))));
  for(const r of rs) results.push(r);
}
let sumP = 0, sumQ = 0, sumO = 0, alive = 0;
for(const x of results){
  if(!x.r){ console.log("seed " + x.seed + "  失败：" + (x.fail || "?")); continue; }
  const r = x.r;
  sumP += r.pieces; sumQ += r.quads; sumO += r.ord[0] + r.ord[1] + r.ord[2];
  if(!r.dead) alive++;
  console.log("seed " + x.seed + "  块数=" + r.pieces + "  四消=" + r.quads +
              "  普通消行=" + r.ord.join("/") + "  B2B=" + r.b2b + "  spin=" + r.spin);
}
const n = results.filter(x => x.r).length;
if(n) console.log("\n合计 " + n + " 局：平均块数 " + (sumP / n).toFixed(1) +
                 " · 平均四消 " + (sumQ / n).toFixed(1) + " · 普通消行合计 " + sumO);
