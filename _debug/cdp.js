/* Headless Chrome + CDP 通用跑页面脚本
   ------------------------------------------------------------
   用法（典型）：
     $env:DSH_URL="file:///.../AI对打实验室.html"
     $env:DSH_PRE='(() => { document.getElementById("labSolo").click(); return "ok"; })()'
     $env:DSH_WAIT="60000"
     $env:DSH_POST='JSON.stringify(vsStats.P)'
     node _debug/cdp.js

   环境变量：
     DSH_URL        必填，file:// 或 http://
     DSH_PRE        导航后先执行的表达式（可选，返回值会打印成 PRE）
     DSH_WAIT       等待毫秒（默认 10000）
     DSH_POLL       轮询表达式（可选）；给了就每 POLL_MS 求值一次，直到返回非空/或超时
     DSH_POLL_MS    轮询间隔（默认 1000）
     DSH_POST       最后执行的表达式（默认 pieces 计数）
     DSH_SHOT       截图输出路径（可选）
     DSH_LOG        1 = 打印页面 console 输出与未捕获异常
     CDP_PORT       Chrome 调试端口（默认 9245）
   ★ 无论成功失败都会关掉自己启动的 Chrome（finally），并打印残留进程数。
*/
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = parseInt(process.env.CDP_PORT || "9245", 10);
const URL_ = process.env.DSH_URL || process.argv[2];
const WAIT = parseInt(process.env.DSH_WAIT || "10000", 10);
const readExpr = (inline, file) => (file ? fs.readFileSync(file, "utf8") : (inline || ""));
const INIT = readExpr(process.env.DSH_INIT, process.env.DSH_INIT_FILE);
const PRE = readExpr(process.env.DSH_PRE, process.env.DSH_PRE_FILE);
const POLL = readExpr(process.env.DSH_POLL, process.env.DSH_POLL_FILE);
const POLL_MS = parseInt(process.env.DSH_POLL_MS || "1000", 10);
const POST = readExpr(process.env.DSH_POST, process.env.DSH_POST_FILE) ||
  "JSON.stringify({pieces: typeof pieces !== 'undefined' ? pieces : -1})";
const SHOT = process.env.DSH_SHOT || "";
const WANT_LOG = process.env.DSH_LOG === "1";

if(!URL_){ console.error("缺少 DSH_URL"); process.exit(2); }

/* 沙箱策略改成 workspace-write 之后，系统临时目录不一定可写，
   Chrome 的 profile 放到工作区里（_debug/.cdp-profile-*），避免端口起不来。 */
/* Chrome 的 user-data-dir 放工作区（系统临时目录可能不可写）。
   ⚠ Windows 下 Chrome 退出后文件句柄可能短暂占用，直接 fs.rmSync 会 EPERM →
   以前静默失败留下 54 个 355MB 的 .cdp-profile-*。现在：重试 + rmdir 兜底 + 启动时清扫陈旧目录。 */
const profile = fs.mkdtempSync(path.join(process.cwd(), "_debug", ".cdp-profile-"));
function removeProfileDir(p){
  for(let i = 0; i < 6; i++){
    try{ fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); return true; }catch(e){}
  }
  try{ execSync('cmd /c rmdir /s /q "' + p + '"', { stdio: "ignore" }); return true; }catch(e){}
  return false;
}
/* 启动清扫：1 天前的 __陈旧__ cdp profile（崩溃/强杀残留） */
try{
  const dbg = path.join(process.cwd(), "_debug");
  const now = Date.now();
  for(const n of fs.readdirSync(dbg)){
    if(!/^\.(cdp|pa)-profile-/.test(n)) continue;
    const full = path.join(dbg, n);
    try{ if(now - fs.statSync(full).mtimeMs > 24 * 3600 * 1000) removeProfileDir(full); }catch(e){}
  }
}catch(e){}
let chrome = null;

function chromeCount(){
  try{
    const out = execSync('tasklist /FI "IMAGENAME eq chrome.exe" /NH', { encoding: "utf8" });
    return (out.match(/chrome\.exe/g) || []).length;
  }catch(e){ return -1; }
}
const before = chromeCount();

function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }

async function waitPort(){
  for(let i=0;i<100;i++){
    try{
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if(r.ok) return await r.json();
    }catch(e){}
    await sleep(150);
  }
  throw new Error("Chrome 调试端口没起来：" + PORT);
}

async function main(){
  chrome = spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--mute-audio", "--window-size=" + (process.env.DSH_SIZE || "1280,900"),
    "--allow-file-access-from-files",
    `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, "about:blank"
  ], { stdio: "ignore", detached: false });

  await waitPort();
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = list.find(t => t.type === "page");
  if(!page) throw new Error("没有可用的 page target");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const exceptions = [];
  const consoleLines = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if(m.id && pending.has(m.id)){ pending.get(m.id)(m); pending.delete(m.id); return; }
    if(m.method === "Runtime.exceptionThrown"){
      const d = m.params.exceptionDetails || {};
      exceptions.push(((d.exception && d.exception.description) || d.text || "").split("\n").slice(0, 3).join(" | "));
    }
    if(m.method === "Runtime.consoleAPICalled"){
      const a = (m.params.args || []).map(x => (x.value !== undefined ? x.value : (x.description || x.type))).join(" ");
      consoleLines.push("[" + m.params.type + "] " + a);
    }
    if(m.method === "Log.entryAdded"){
      const e = m.params.entry || {};
      if(e.level === "error") consoleLines.push("[log.error] " + (e.text || "") + " " + (e.url || ""));
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  const send = (method, params) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    const rr = r.result || {};
    if(rr.exceptionDetails){
      const d = rr.exceptionDetails;
      return { error: ((d.exception && d.exception.description) || d.text || "eval error").split("\n").slice(0,3).join(" | ") };
    }
    return { value: rr.result ? rr.result.value : undefined, raw: rr.result };
  };

  await send("Runtime.enable");
  await send("Page.enable");
  await send("Log.enable");
  /* DSH_INIT：在页面任何脚本之前注入的源码（用来固定 Math.random → 可复现的方块序列） */
  if(INIT){
    await send("Page.addScriptToEvaluateOnNewDocument", { source: INIT });
  }
  await send("Page.navigate", { url: URL_ });
  await sleep(1200);

  let out = { url: URL_, pre: null, poll: null, post: null, exceptions, console: WANT_LOG ? consoleLines : undefined };
  if(PRE){
    const r = await evalJs(PRE);
    out.pre = r.error ? ("ERR: " + r.error) : r.value;
    if(WANT_LOG && r.error) console.log("PRE 出错：" + r.error);
  }
  if(POLL){
    const t0 = Date.now();
    let last = null;
    while(Date.now() - t0 < WAIT){
      const r = await evalJs(POLL);
      if(r.error){ out.poll = "ERR: " + r.error; break; }
      last = r.value;
      if(last !== null && last !== undefined && last !== false && last !== ""){ break; }
      await sleep(POLL_MS);
    }
    out.poll = last;
  }else{
    await sleep(WAIT);
  }
  const p = await evalJs(POST);
  out.post = p.error ? ("ERR: " + p.error) : p.value;
  /* DSH_SAVE_FILE：把 POST 的结果（字符串）原样存成文件，用来导出对局记录这类大 JSON */
  if(process.env.DSH_SAVE_FILE && typeof out.post === "string"){
    try{ fs.writeFileSync(process.env.DSH_SAVE_FILE, out.post, "utf8"); out.saved = process.env.DSH_SAVE_FILE; }catch(e){ out.savedErr = String(e); }
  }

  if(SHOT){
    const s = await send("Page.captureScreenshot", { format: "png" });
    if(s.result && s.result.data){ fs.writeFileSync(SHOT, Buffer.from(s.result.data, "base64")); out.shot = SHOT; }
  }
  if(process.env.DSH_SUMMARY === "1"){
    let o = {};
    try{ o = JSON.parse(out.post) || {}; }catch(e){}
    let g = null;
    try{ g = JSON.parse(out.poll || "null"); }catch(e){}
    const tag = process.env.DSH_TAG || "";
    console.log("RESULT " + tag + " pieces=" + o.pieces + " quads=" + o.quads +
      " ordinary=" + JSON.stringify(o.ordinary) + " holes=" + o.holes + " maxH=" + o.maxH +
      " err=" + exceptions.length +
      " guard=" + (g ? (g.fail + "@" + g.pieceNo + " cols=" + JSON.stringify(g.holeCols) + " well=" + g.well) : "-") +
      (SHOT ? " shot=" + SHOT : ""));
  }else{
    console.log(JSON.stringify(out, null, 1));
  }
  ws.close();
}

try{
  await main();
}catch(e){
  console.error("FAIL", (e && e.stack) || e);
  process.exitCode = 1;
}finally{
  if(chrome && chrome.pid){
    try{ execSync(`taskkill /PID ${chrome.pid} /T /F`, { stdio: "ignore" }); }catch(e){}
  }
  await sleep(400);
  if(!removeProfileDir(profile)) console.log("[chrome] 警告：临时 profile 清理失败 " + profile);
  const after = chromeCount();
  const delta = (before >= 0 && after >= 0) ? (after - before) : -1;
  console.log(`[chrome] 测试前 ${before} · 测试后 ${after} · 新增 ${delta}（应为 0）`);
}
