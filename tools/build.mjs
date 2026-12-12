/* 构建：
     node tools/build.mjs            → 生成「多文件开发版」写回根目录（页面用 <script src> 引用 src/，体积小、改完刷新即可）
     node tools/build.mjs --share    → 额外产出 dist/ 下的「单文件分享版」（所有资源内联）
     node tools/build.mjs --check    → 只做语法检查
     node tools/build.mjs player     → 只处理某个页面

   约定：页面脚本第 1 块里的 BOT-BEGIN … BOT-END 注释标记之间是机器人规划器区域。
   开发版里这一段保持「内联」，因为 Web Worker 需要读它的源码文本；其余部分外链。 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { loadBotBundle } from "./lib/bot-bundle.mjs";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const only = args.find((a) => !a.startsWith("--"));
const checkOnly = args.includes("--check");
const share = args.includes("--share");

const PAGES = [
  { name: "player", out: "方块狂潮.html", shareName: "方块狂潮-单文件.html" },
  { name: "lab", out: "AI对打实验室.html", shareName: "AI对打实验室-单文件.html" },
  { name: "dig", out: "挖掘挑战.html", shareName: "挖掘挑战-单文件.html" },
  { name: "quiz", out: "CC落点做题.html", shareName: "CC落点做题-单文件.html" },
];

/* 从规划器源码里抽出所有顶层 BOT_* 开关名，供引擎的 BOT_FLAG_NAMES 自动生成
   （Worker 是独立作用域：页面改的开关必须显式序列化进去才能同步）。 */
function botFlagList(botSrc) {
  /* 只收「初始值是数字 / true / false」的开关：数组/对象/函数常量（BOT_CELLS、
     BOT_CC_WEIGHT、BOT_T_KICK 之类)不是可调开关，也不该进 Worker 快照列表。 */
  const seen = new Set();
  const re = /^(?:let|const|var)\s+(BOT_[A-Z0-9_]+)\s*=\s*(?:-?\d|true\b|false\b)/gm;
  let m;
  while ((m = re.exec(botSrc))) seen.add(m[1]);
  return [...seen];
}

const BEGIN = "/*#BOT-BEGIN*/";
const END = "/*#BOT-END*/";

function readPage(name) {
  const dir = path.join(ROOT, "src", "pages", name);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const tpl = fs.readFileSync(path.join(dir, "index.tpl.html"), "utf8");
  /* 公共样式可选：存在 src/shared/style.css 就拼在页面样式前面 */
  const sharedPath = path.join(ROOT, "src", "shared", "style.css");
  const sharedCss = fs.existsSync(sharedPath) ? fs.readFileSync(sharedPath, "utf8") : "";
  let pageCss = "";
  if (manifest.styles.length) pageCss = manifest.styles.map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");

  /* 机器人规划器：源码是 src/shared/bot/ 下的模块（manifest.json 定顺序），
     构建时拼接并注入到 BOT-BEGIN/BOT-END 之间（Worker 需要读整段原文）。 */
  const botPlanner = loadBotBundle().source;
  const botFlags = botFlagList(botPlanner);
  /* 引擎：两页共用 src/shared/engine.js（含 BOT 标记）；页面自己的脚本接在它后面 */
  let scripts = manifest.scripts.map((f) => fs.readFileSync(path.join(dir, f), "utf8"));
  const scriptNames = manifest.scripts.slice();
  /* 混战 Worker 用的内置 BOT 源码（manifest.workerSources = { id: 文件 }）：
     生成一块脚本 `window.__BOT_WORKER_SRC = {...}`。file:// 下不能 new Worker(file://…)、
     也不能 importScripts 本地文件，所以源码必须像 BOT-BEGIN 段那样随页面走。 */
  const generated = [];
  let workerSrcScript = null;
  if (manifest.workerSources) {
    const srcs = {};
    for (const [id, rel] of Object.entries(manifest.workerSources)) {
      srcs[id] = fs.readFileSync(path.join(dir, rel), "utf8");
    }
    workerSrcScript =
      "/* 自动生成（tools/build.mjs）：内置 BOT 源码，给混战 Web Worker 用，勿手改 */\n" +
      "window.__BOT_WORKER_SRC = " + JSON.stringify(srcs) + ";\n";
    scriptNames.push("_dev/bot-worker-src.js");
  }
  if (manifest.engine) {
    let engineCode = fs.readFileSync(path.resolve(dir, manifest.engine), "utf8");
    /* 引擎里的 BOT_FLAG_NAMES 占位：用当前规划器的全部开关名替换
       （占位在数组里，所以替换整个声明，避免变成嵌套数组） */
    engineCode = engineCode.replace(
      "var BOT_FLAG_NAMES = [/*#BOT-FLAGS#*/];",
      () => "var BOT_FLAG_NAMES = " + JSON.stringify(botFlags) + ";"
    );
    if (botPlanner) {
      engineCode = engineCode.replace(/\/\*#BOT-BEGIN\*\/[\s\S]*?\/\*#BOT-END\*\//, () =>
        "/*#BOT-BEGIN*/" + botPlanner + "/*#BOT-END*/"
      );
    }
    scripts = [engineCode, ...scripts];
  }
  /* 生成的脚本必须放在**所有**（含 engine）脚本之后：下标 = 最终 scripts 的最后一个 */
  if (workerSrcScript !== null) {
    scripts.push(workerSrcScript);
    generated.push(scripts.length - 1);
  }
  return { dir, tpl, css: sharedCss + pageCss, scripts, scriptNames, generated };
}

/* 把第 1 块脚本按机器人区域切成三段 */
function splitBotRegion(code) {
  const a = code.indexOf(BEGIN);
  const b = code.indexOf(END);
  if (a < 0 || b < 0) return null;
  return { pre: code.slice(0, a), bot: code.slice(a, b + END.length), post: code.slice(b + END.length) };
}

function checkSyntax(html) {
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  let bad = 0;
  blocks.forEach((code, i) => {
    try {
      new vm.Script(code);
    } catch (e) {
      bad++;
      console.error(`  script #${i + 1} 语法错误: ${e.message}`);
    }
  });
  return { blocks: blocks.length, bad };
}

/* ---------- 单文件版（分享用） ---------- */
function buildBundle(page, data) {
  let html = data.tpl;
  /* 模板占位符不够时以前是「静默丢掉后面的脚本」（分享版出来是坏的，但构建报 0 错），
     现在显式报错，避免再踩。 */
  const missing = [];
  data.scripts.forEach((content, i) => {
    const tag = `{{SCRIPT${i + 1}}}`;
    if (html.indexOf(tag) < 0) { missing.push(i + 1); return; }
    html = html.replace(tag, () => content);
  });
  if (missing.length) {
    console.error(`  ✗ ${page.name}: 模板缺少占位符 {{SCRIPT${missing.join("}} {{SCRIPT")}}}（共 ${data.scripts.length} 个脚本），分享版会缺脚本`);
  }
  html = html.replace("{{STYLE}}", () => data.css);
  return html;
}

/* ---------- 多文件开发版 ---------- */
function buildDev(page, data) {
  const devDir = path.join(data.dir, "_dev");
  fs.mkdirSync(devDir, { recursive: true });
  const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");

  // 样式拆成外部文件
  const cssPath = path.join(devDir, "style.css");
  fs.writeFileSync(cssPath, data.css, "utf8");

  // 脚本：第 1 块切三段（机器人段内联），其余外链
  const split = splitBotRegion(data.scripts[0]);
  let scriptHtml = "";
  if (split) {
    const prePath = path.join(devDir, "script-1a.js");
    const postPath = path.join(devDir, "script-1b.js");
    fs.writeFileSync(prePath, split.pre, "utf8");
    fs.writeFileSync(postPath, split.post, "utf8");
    scriptHtml += `<script src="${rel(prePath)}"></script>\n`;
    scriptHtml += `<script>${split.bot}</script>\n`;
    scriptHtml += `<script src="${rel(postPath)}"></script>`;
  } else {
    scriptHtml += `<script src="${rel(path.join(data.dir, "script-1.js"))}"></script>`;
  }
  for (let i = 1; i < data.scripts.length; i++) {
    let p;
    if (data.generated.includes(i)) {
      p = path.join(devDir, "bot-worker-src.js");
      fs.writeFileSync(p, data.scripts[i], "utf8");
    } else {
      p = path.join(data.dir, data.scriptNames[i - 1]);
    }
    scriptHtml += `\n<script src="${rel(p)}"></script>`;
  }

  let html = data.tpl;
  /* 注意：模板里是 <script>{{SCRIPT1}}</script>，替换时要连外层标签一起换掉 */
  html = html.replace("<script>{{SCRIPT1}}</script>", () => scriptHtml);
  for (let i = 1; i < data.scripts.length; i++) {
    html = html.replace(`<script>{{SCRIPT${i + 1}}}</script>`, () => "");
  }
  html = html.replace("<style>{{STYLE}}</style>", () => `<link rel="stylesheet" href="${rel(cssPath)}">`);
  return html;
}

let failed = 0;
for (const page of PAGES) {
  if (only && only !== page.name) continue;
  const data = readPage(page.name);

  const bundleHtml = buildBundle(page, data);
  const devHtml = buildDev(page, data);

  const cb = checkSyntax(bundleHtml);
  const cd = checkSyntax(devHtml);
  const kb = (n) => (n / 1024).toFixed(1) + " KB";
  console.log(
    `${page.name}: 分享版 ${cb.blocks} 块/${cb.bad} 错 (${kb(Buffer.byteLength(bundleHtml))}) · 开发版 ${cd.blocks} 块/${cd.bad} 错 (${kb(Buffer.byteLength(devHtml))})`
  );
  if (cb.bad || cd.bad) {
    failed++;
    continue;
  }
  if (checkOnly) continue;

  fs.writeFileSync(path.join(ROOT, page.out), devHtml, "utf8");
  if (share) {
    const distDir = path.join(ROOT, "dist");
    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(path.join(distDir, page.shareName), bundleHtml, "utf8");
    console.log(`  -> dist/${page.shareName}`);
  }
}
process.exit(failed ? 1 : 0);
