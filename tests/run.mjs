#!/usr/bin/env node
/* 一键快速回归测试（fast / standard / full）
   ----------------------------------------------------------------------------
   用法：
     node tests/run.mjs                 # fast：语法 + 固定种子 golden（~15s）
     node tests/run.mjs --standard      # 标准：solo/backfire/vs/portfolio/simple（~40s）
     node tests/run.mjs --full          # 完整：+ --share 构建 + 浏览器冒烟
     node tests/run.mjs --update        # 行为确实改变时重写 golden（只更新跑到的套件）
     node tests/run.mjs --only=solo,vs  # 只跑指定套件
     node tests/run.mjs --jobs=1        # 串行（默认并行 4）
   exit: 0 = 全过；1 = 有失败；2 = 参数/环境错误 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { ROOT, NODE, LAB_SIM, VS_SIM, suitesFor } from "./config.mjs";
import { normalizeLab, normalizeVs, firstDiff, sha } from "./normalize.mjs";

const GOLDEN_DIR = path.join(import.meta.dirname, "golden");
const ARTIFACT_DIR = path.join(import.meta.dirname, ".artifacts");
const argv = process.argv.slice(2);
const has = (k) => argv.includes("--" + k);
const arg = (k, d) => {
  const m = argv.find((a) => a.startsWith("--" + k + "="));
  return m ? m.split("=").slice(1).join("=") : d;
};
const MODE = has("full") ? "full" : has("standard") ? "standard" : "fast";
const UPDATE = has("update");
const ONLY = (arg("only", "") || "").split(",").map((s) => s.trim()).filter(Boolean);
const JOBS = Math.max(1, parseInt(arg("jobs", "4"), 10) || 4);

function run(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const ch = spawn(cmd, args, { cwd: ROOT, windowsHide: true });
    let out = "", err = "", timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { ch.kill("SIGKILL"); } catch (e) {}
    }, timeoutMs);
    ch.stdout.on("data", (d) => { out += d.toString("utf8"); });
    ch.stderr.on("data", (d) => { err += d.toString("utf8"); });
    ch.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, out, err: String(e), ms: Date.now() - t0, timedOut }); });
    ch.on("close", (code) => { clearTimeout(timer); resolve({ code, out, err, ms: Date.now() - t0, timedOut }); });
  });
}

function parseJson(out) {
  const s = out.replace(/^\uFEFF/, "").trim();
  const i = s.indexOf("{"), j = s.lastIndexOf("}");
  if (i < 0 || j < i) throw new Error("输出里没有 JSON");
  return JSON.parse(s.slice(i, j + 1));
}

async function runSuite(suite) {
  if (suite.sim === "bundle") {
    const t0 = Date.now();
    try {
      const { loadBotBundle } = await import("../tools/lib/bot-bundle.mjs");
      const b = loadBotBundle();
      if (!b.items.length) return { ok: false, ms: Date.now() - t0, detail: "manifest 为空" };
      const bad = b.items.filter((it) => !it.bytes);
      if (bad.length) return { ok: false, ms: Date.now() - t0, detail: "空模块: " + bad.map((x) => x.file).join(",") };
      return { ok: true, ms: Date.now() - t0, detail: b.items.length + " 模块 · " + (b.source.length / 1024).toFixed(0) + "KB · " + b.sha256.slice(0, 12) };
    } catch (e) {
      return { ok: false, ms: Date.now() - t0, detail: String(e && e.message || e) };
    }
  }
  if (suite.sim === "node") {
    const t0 = Date.now();
    const r = await run(NODE, [path.join(ROOT, suite.args[0])], suite.timeoutMs);
    const out = (r.out + r.err).trim();
    const lines = out.split(/\r?\n/).filter(Boolean);
    return { ok: r.code === 0 && !r.timedOut, ms: Date.now() - t0, detail: lines.slice(-6).join(" | ") };
  }
  if (suite.sim === "build") {
    const r = await run(NODE, ["tools/build.mjs", ...suite.args], suite.timeoutMs);
    const ok = r.code === 0 && !r.timedOut;
    const lines = (r.out + r.err).split(/\r?\n/).filter((l) => /:/.test(l)).slice(0, 6);
    return { ok, ms: r.ms, detail: ok ? lines.join(" | ") : lines.join(" | "), artifact: r.out };
  }
  const isLab = suite.sim === "lab";
  const tool = isLab ? LAB_SIM : VS_SIM;
  const args = [
    path.join(ROOT, tool),
    ...((MODE === "fast" ? suite.args : (suite.fullArgs || suite.args))),
  ];
  const r = await run(NODE, args, suite.timeoutMs);
  if (r.timedOut) return { ok: false, ms: r.ms, detail: "超时 " + suite.timeoutMs + "ms" };
  let json;
  try { json = parseJson(r.out); } catch (e) {
    return { ok: false, ms: r.ms, detail: "JSON 解析失败: " + e.message + " | " + (r.err || r.out).slice(0, 300) };
  }
  const data = isLab ? normalizeLab(json) : normalizeVs(json);
  /* 同一套件在 fast / standard 下数据量不同，golden 分开存 */
  const DATASET = MODE === "fast" ? "fast" : "standard";
  const goldenPath = path.join(GOLDEN_DIR, suite.id + "-" + DATASET + ".json");
  const meta = {
    schema: 1,
    id: suite.id,
    mode: MODE,
    args,
    createdAt: new Date().toISOString(),
    source: isLab ? (json.meta || {}) : {},
    dataHash: sha(data),
  };
  if (UPDATE) {
    fs.mkdirSync(GOLDEN_DIR, { recursive: true });
    fs.writeFileSync(goldenPath, JSON.stringify({ ...meta, data }, null, 1) + "\n", "utf8");
    return { ok: true, ms: r.ms, detail: "golden 已更新 (" + sha(data) + ")", updated: true };
  }
  if (!fs.existsSync(goldenPath)) {
    return { ok: false, ms: r.ms, detail: "没有 golden：" + path.relative(ROOT, goldenPath) + "（先跑 --update）" };
  }
  const golden = JSON.parse(fs.readFileSync(goldenPath, "utf8"));
  const diff = firstDiff(golden.data, data);
  if (diff) {
    /* 定位差异上下文：把 diff 路径两端的值取出来，避免只看到一个 "$.rows[2].trace[57]" */
    const valueAt = (obj, p) => {
      let cur = obj;
      /* firstDiff 的路径可能带 " (期望 vs 实际)" 后缀，先剥掉再取值 */
      const basePath = String(p).replace(/ \(.*\)$/, "");
      const toks = basePath.match(/[^.\[\]]+/g) || [];
      for (const t of toks) { if (cur == null) return undefined; cur = cur[t]; }
      return cur;
    };
    const ctx = (v) => { try { const s = JSON.stringify(v); return s && s.length > 500 ? s.slice(0, 500) + "…" : s; } catch (e) { return String(v); } };
    console.log("         期望 " + diff + " = " + ctx(valueAt(golden.data, diff)));
    console.log("         实际 " + diff + " = " + ctx(valueAt(data, diff)));
    fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
    const art = path.join(ARTIFACT_DIR, suite.id + "-actual.json");
    fs.writeFileSync(art, JSON.stringify({ ...meta, data }, null, 1) + "\n", "utf8");
    return {
      ok: false, ms: r.ms,
      detail: "行为与 golden 不一致：" + diff + "（实际输出见 " + path.relative(ROOT, art) + "）",
    };
  }
  return { ok: true, ms: r.ms, detail: "逐块一致 (" + dataHash(data) + ")" };
}

function dataHash(d) { return sha(d); }

async function main() {
  let suites = suitesFor(MODE);
  if (ONLY.length) suites = suites.filter((s) => ONLY.includes(s.id));
  if (!suites.length) { console.error("没有匹配的套件"); process.exit(2); }
  console.log("回归测试 · 模式 " + MODE + (UPDATE ? " · 更新 golden" : "") + " · 套件 " + suites.length + " · 并行 " + JOBS);
  console.log("");
  const results = new Map();
  let next = 0;
  const t0 = Date.now();
  async function worker() {
    while (next < suites.length) {
      const s = suites[next++];
      const r = await runSuite(s);
      results.set(s.id, r);
      const tag = r.ok ? (r.updated ? "UPD " : "PASS") : "FAIL";
      console.log("  [" + tag + "] " + s.id.padEnd(10) + String(r.ms).padStart(6) + "ms  " + s.title);
      if (!r.ok) console.log("         " + r.detail);
    }
  }
  await Promise.all(Array.from({ length: Math.min(JOBS, suites.length) }, () => worker()));
  const total = Date.now() - t0;
  let bad = 0;
  const order = suites.map((s) => s.id);
  console.log("");
  console.log("—— 结果 ——");
  for (const id of order) {
    const r = results.get(id);
    if (!r) continue;
    if (!r.ok) bad++;
    console.log("  " + (r.ok ? "✓" : "✗") + " " + id.padEnd(10) + (r.ok ? "" : "  " + r.detail));
  }
  console.log("");
  console.log((bad ? "失败 " + bad + " 项" : "全部通过") + " · 总耗时 " + (total / 1000).toFixed(1) + "s");
  if (bad) {
    console.log("提示：如果这是有意的行为改动，跑 node tests/run.mjs --update 更新 golden；否则看上面的定位信息。");
    process.exit(1);
  }
}
main().catch((e) => { console.error(e); process.exit(2); });
