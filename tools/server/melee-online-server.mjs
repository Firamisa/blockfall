/* ============================================================================
   简易联机服务器（本地测试用，零依赖）
   ----------------------------------------------------------------------------
   · 游戏内联机测试（2026-12-12）：本文件现在同时提供静态页面，可直接
     GET /game 打开**开发版玩家页**（方块狂潮.html）—— 页面里的「多人模式 →
     在线混战（测试）」就连这个服务器。也可以照旧用 file:// 打开游戏页：
     所有响应都带 `Access-Control-Allow-Origin: *`，并处理 OPTIONS 预检。
   · 页面里的在线客户端见 src/pages/player/online.js。
   设计要点（为什么不会有「伤害穿透」）：
   · **服务器权威**：所有玩家的场地都在服务器上、用同一份规则源码跑
     （tools/server/field-rules-node.mjs 直接从 engine.js 抽函数），客户端只发动作、
     只渲染服务器快照 —— 客户端不本地结算攻击，所以不会出现「本地抵消了、服务器没抵消」。
   · 攻击入队有 500ms 「生效延迟」（和单机混战一致）：到点前只挂在待生效队列里，
     仍然可以被消行抵消；到点后才并入攻击条、才会在 0 消行时被吃成垃圾。
   · **不额外增加传输延迟**（默认 reorderMs=0）：动作/消行按到达顺序立即结算；
     乱序（晚生成的先到）由「迟到波回溯」修正 —— 消行结算时留一张 claim（生成时间 +
     剩余抵消额度 + 已发出的波）；之后若到一个生成时间更早的攻击波，就用 claim 抵消它，
     并从已发出、但还没生效的波里撤回同样行数。等价于按生成时间结算，但不用缓冲。
   · 每 tick 服务器按固定顺序结算：应用输入 → 到点攻击 → 场地 update（含下落/锁定/消行）。
   · 可选 `--reorder=120`：先缓存 120ms 再按生成时间排序（用延迟换更宽的网络抖动容忍）。
   端点：
     GET  /                    旧联机小样（tools/server/online.html）
     GET  /game                **开发版玩家页**（方块狂潮.html，游戏内「在线混战（测试）」用）
     GET  /src/*               页面用的静态资源（只开放 src/）
     POST /join   {name,bot}   → {id, token}
     POST /input  {id,token,acts,genTime}
     GET  /state?id=&token=&since=
     GET  /time                服务器时间（客户端算时钟偏差）
     GET  /debug               统计（测试）
     POST /debug/preset        测试用：直接摆盘/指定当前块
     POST /debug/attack        测试用：从 A 给 B 挂一波攻击
     POST /debug/clear         测试用：登记「某玩家消行产生 rows 攻击」（带 genTime）
   启动：node tools/server/melee-online-server.mjs [--port=8787]
   ========================================================================== */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { loadFieldRules } from "./field-rules-node.mjs";

const ROOT_DIR = path.resolve(import.meta.dirname, "..", "..");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".txt": "text/plain; charset=utf-8",
};
/* 游戏页可能从 file:// 打开（Origin: null），所以联机接口必须允许任意来源；
   在线客户端只发自定义 JSON 请求，POST 会先发 OPTIONS 预检。 */
function setCors(res){
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
  res.setHeader("access-control-max-age", "600");
}
function serveFile(res, full, type){
  fs.readFile(full, (err, buf) => {
    if(err){
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": type || "application/octet-stream", "cache-control": "no-store" });
    res.end(buf);
  });
}

const TICK_MS = 16;
const INPUT_DELAY_TICKS = 6;          // 兼容旧客户端的提示值（现在用生成时间 + 重排窗口）
const DEFAULT_REORDER_MS = 0;         // 默认不额外缓冲；>0 时按生成时间排序（用延迟换更宽的网络抖动容忍）
const ATTACK_DELAY_MS = 500;          // 和混战一致：攻击 500ms 后生效（期间可抵消）
const SNAPSHOT_ROWS = 20;

function nowMs(){ return Number(process.hrtime.bigint() / 1000000n); }
function xorshift(seed){ let s = (seed >>> 0) || 1; return function(){ s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

export function startServer(opts = {}){
  const R = loadFieldRules();
  const port = opts.port != null ? opts.port : 8787;
  const host = opts.host || "127.0.0.1";
  const rng = xorshift(opts.seed || 20261211);
  const testMode = !!(opts.test || process.env.ONLINE_TEST === "1");
  const reorderMs = opts.reorder != null ? opts.reorder : DEFAULT_REORDER_MS;
  const players = new Map();      // id -> player
  let tick = 0, serverMs = 0, timer = null, lastTime = nowMs();
  /* 事件队列：动作 / 消行结算都带「生成时间」。
     默认 reorderMs = 0：事件按到达顺序**立即**结算（不增加传输延迟）；
     乱序由「迟到波回溯」修正（stageWave/absorbLateWave，见下）。
     可选 reorderMs > 0：先缓存再按生成时间排序（用延迟换更宽的网络抖动容忍）。 */
  let eventSeq = 0;
  const eventQ = [];
  function pushEvent(ev){
    ev.seq = ++eventSeq;
    ev.genTime = Number(ev.genTime) || Date.now();
    eventQ.push(ev);
    return ev;
  }
  function applyEvent(e){
    const p = players.get(e.id);
    if(!p || !p.alive) return;
    if(e.type === "act"){
      p.currentGenTime = e.genTime;          // 这一拍动作的生成时间（消行结算会用到）
      applyAction(p.field, e.act);
      p.stats.inputs++;
      if(Date.now() - e.genTime > 40) p.stats.lateInputs++;
    } else if(e.type === "clear"){
      /* 模拟「这一方消行、产生 rows 攻击」：先抵消自己的待受，剩下的发出去 */
      const rows = Math.max(0, Math.min(20, e.rows | 0));
      const left = cancelWaves(p, rows);
      p.stats.clears++;
      if(left > 0){
        const claim = { owner: p, genTime: e.genTime, left: left, sent: [] };
        p.claims.push(claim);
        /* 测试可指定目标；正式对局走随机路由 */
        const to = e.to ? players.get(e.to) : null;
        if(to && to !== p && to.alive) stageWave(p, to, left, e.genTime, claim);
        else routeAttack(p, left, e.genTime, claim);
      }
    }
  }
  function drainEvents(){
    const nowAbs = Date.now();
    const due = [];
    for(let i = eventQ.length - 1; i >= 0; i--){
      if(eventQ[i].genTime + reorderMs <= nowAbs){ due.push(eventQ[i]); eventQ.splice(i, 1); }
    }
    /* 因果顺序 = 生成时间；同一毫秒用到达序号稳定排序 */
    due.sort((a, b) => (a.genTime - b.genTime) || (a.seq - b.seq));
    for(const e of due) applyEvent(e);
    return due.length;
  }

  function cancelWaves(p, rows){
    /* 先抵消已生效的（攻击条最下方），再抵消待生效的；返回没抵消掉的 */
    let left = R.cancelAtk(p.field.atk, rows);
    const before = left;
    while(left > 0 && p.pending.length){
      if(left >= p.pending[0].rows){ left -= p.pending[0].rows; p.pending.shift(); }
      else { p.pending[0].rows -= left; left = 0; }
    }
    p.stats.canceled += before - left;
    return left;
  }
  /* ---------- 迟到事件回溯（不增加传输延迟） ----------
     攻击在真正生效前有 ATTACK_DELAY_MS 的窗口，所以：
     · 消行先按到达顺序立即结算（不等待、不加延迟）；
     · 但结算时留一张「抵扣券」claim（生成时间 + 剩余抵消额度 + 已发出的波）；
     · 如果之后才到一个「生成时间更早」的攻击波，就用 claim 回溯抵消它，
       并从已经发出、但**还没生效**的波里撤回同样行数 —— 等价于按生成时间结算。
     前提：迟到的波必须在目标吃垃圾（生效）之前到达；超出这个窗口就只能靠回滚整个场地了。 */
  function stageWave(from, to, rows, genTime, claim){
    if(rows <= 0 || !to || !to.alive) return;
    const w = { rows: rows, activeAt: serverMs + ATTACK_DELAY_MS, from: from.id, to: to.id, genTime: genTime };
    if(absorbLateWave(to, w)){
      if(w.rows <= 0) return;
    }
    to.pending.push(w);
    to.stats.received += w.rows;
    from.stats.sent += w.rows;
    if(claim) claim.sent.push(w);
  }
  function absorbLateWave(to, w){
    /* 找到目标身上「生成时间更晚、还有抵消额度」的消行，回溯抵消这波晚到的攻击 */
    for(const c of to.claims){
      if(c.left <= 0 || !(c.genTime > w.genTime)) continue;
      const take = Math.min(c.left, w.rows);
      c.left -= take;
      w.rows -= take;
      to.stats.canceled += take;
      retractSent(c, take);
      if(w.rows <= 0) return true;
    }
    return false;
  }
  function retractSent(claim, rows){
    /* 从该消行已经发出的波里撤回（只撤还没生效的；已生效的撤不回） */
    while(rows > 0 && claim.sent.length){
      const w = claim.sent[0];
      if(w.activeAt <= serverMs){ claim.sent.shift(); continue; }
      const take = Math.min(rows, w.rows);
      w.rows -= take;
      rows -= take;
      const to = players.get(w.to);
      if(to){
        to.stats.received -= take;
        if(w.rows <= 0){
          const i = to.pending.indexOf(w);
          if(i >= 0) to.pending.splice(i, 1);
        }
      }
      claim.owner.stats.sent -= take;
      if(w.rows <= 0) claim.sent.shift();
    }
  }
  function routeAttack(from, rows, genTime, claim){
    if(rows <= 0) return;
    const targets = [...players.values()].filter((q) => q !== from && q.alive);
    if(!targets.length) return;
    const to = targets[Math.floor(rng() * targets.length)];
    stageWave(from, to, rows, genTime, claim);
  }
  function applyAction(F, act){
    switch(act){
      case "left": F.move(-1); break;
      case "right": F.move(1); break;
      case "cw": F.rotate(1); break;
      case "ccw": F.rotate(-1); break;
      case "180": case "flip": F.rotate180(); break;
      case "soft": F.drop(); break;
      case "hard": F.hardDrop(); break;
      case "hold": F.holdPiece(); break;
    }
  }
  function createPlayer(name, bot){
    const id = crypto.randomBytes(4).toString("hex");
    const token = crypto.randomBytes(12).toString("hex");
    const field = R.createField({ index: players.size, name: name });
    const p = {
      id: id, token: token, name: name || ("玩家" + (players.size + 1)), bot: !!bot,
      field: field, alive: true, place: 0, pending: [], claims: [], currentGenTime: 0, prevGarbage: 0,
      stats: { sent: 0, received: 0, canceled: 0, eaten: 0, lateInputs: 0, inputs: 0, clears: 0 },
      lastSeen: nowMs(),
    };
    field.onAttack = (atk) => {
      const left = cancelWaves(p, atk);
      if(left > 0){
        const g = p.currentGenTime || serverMs;
        const c = { owner: p, genTime: g, left: left, sent: [] };
        p.claims.push(c);
        routeAttack(p, left, g, c);
      }
    };
    players.set(id, p);
    return p;
  }
  function botThink(p){
    /* 很简单的陪玩 BOT：随机横移后硬降，仅用于联机演示/测试 */
    if(tick % 10 !== 0) return;
    const dir = rng() < 0.5 ? -1 : 1;
    for(let i = 0; i < 5; i++) p.field.move(dir);
    p.field.hardDrop();
  }
  function step(){
    const now = nowMs();
    let dt = now - lastTime; lastTime = now;
    if(!(dt > 0)) dt = TICK_MS;
    if(dt > 100) dt = 100;
    serverMs += dt; tick++;
    /* 先按「生成时间」结算到点的动作 / 消行（网络乱序不影响因果顺序） */
    drainEvents();
    for(const p of players.values()){
      if(!p.alive) continue;
      if(p.bot) botThink(p);
      /* 到点的攻击 → 并入攻击条（之后才会被吃成垃圾） */
      while(p.pending.length && p.pending[0].activeAt <= serverMs) p.field.atk.push(p.pending.shift().rows);
      /* 场地推进：下落 / 锁定 / 消行 / 出块（同一份规则） */
      p.field.update(dt);
      if(p.field.garbagePending > p.prevGarbage) p.stats.eaten += p.field.garbagePending - p.prevGarbage;
      p.prevGarbage = p.field.garbagePending;
      if(p.field.dead){
        p.alive = false;
        p.field.dead = true;
        /* 名次 = 出局后还活着的人数 + 1（和单机混战同口径），客户端用它显示「第 N 名」 */
        if(!p.place) p.place = [...players.values()].filter((q) => q.alive).length + 1;
      }
    }
    /* 只剩一个活人 → 本局结束后 3 秒重开 */
    const alive = [...players.values()].filter((p) => p.alive);
    if(players.size >= 2 && alive.length === 1 && !roundEndAt) roundEndAt = serverMs + 3000;
  }
  let roundEndAt = 0;
  function resetRound(){
    for(const p of players.values()){
      p.alive = true; p.place = 0; p.pending.length = 0; p.claims.length = 0; p.currentGenTime = 0; p.prevGarbage = 0;
      p.stats = { sent: 0, received: 0, canceled: 0, eaten: 0, lateInputs: 0, inputs: 0, clears: 0 };
      p.field.reset();
      p.field.onAttack = (atk) => { const left = cancelWaves(p, atk); if(left > 0){ const g = p.currentGenTime || serverMs; const c = { owner: p, genTime: g, left: left, sent: [] }; p.claims.push(c); routeAttack(p, left, g, c); } };
    }
    eventQ.length = 0;
    roundEndAt = 0;
  }
  function boardRows(F){
    const out = [];
    for(let r = R.TOT - SNAPSHOT_ROWS; r < R.TOT; r++){
      let s = "";
      for(let c = 0; c < R.COLS; c++){ const cd = F.board[r][c]; s += cd ? cd.t : "."; }
      out.push(s);
    }
    return out;
  }
  function snapPlayer(p){
    const F = p.field;
    const cells = [];
    if(F.cur){
      for(const q of R.occupied(F.cur.type, F.cur.rot, F.cur.x, F.cur.y)){
        if(q[1] >= 0) cells.push([q[0], q[1] - (R.TOT - SNAPSHOT_ROWS)]);
      }
    }
    return {
      id: p.id, name: p.name, bot: p.bot, alive: p.alive, place: p.place || 0,
      board: boardRows(F), cur: cells, curType: F.cur ? F.cur.type : null,
      hold: F.hold, next: F.queue.slice(0, 5), atk: F.atk.slice(),
      pending: p.pending.map((w) => ({ rows: w.rows, left: Math.max(0, w.activeAt - serverMs) })),
      garbage: F.garbagePending, pieces: F.pieces, lines: F.lines, level: 1,
    };
  }
  function snapshot(p){
    return {
      tick: tick, now: serverMs, you: snapPlayer(p),
      others: [...players.values()].filter((q) => q !== p).map(snapPlayer),
      alive: [...players.values()].filter((q) => q.alive).length, players: players.size,
    };
  }
  function json(res, code, obj){
    const body = JSON.stringify(obj);
    res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(body);
  }
  function readBody(req){
    return new Promise((resolve) => {
      let s = "";
      req.on("data", (d) => { s += d; if(s.length > 1e6) req.destroy(); });
      req.on("end", () => { try{ resolve(JSON.parse(s || "{}")); }catch(e){ resolve(null); } });
    });
  }
  function auth(body){
    if(!body) return null;
    const p = players.get(String(body.id || ""));
    if(!p || p.token !== body.token) return null;
    p.lastSeen = nowMs();
    return p;
  }
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    setCors(res);
    try{
      if(req.method === "OPTIONS"){
        res.writeHead(204);
        res.end();
        return;
      }
      if(req.method === "GET" && url.pathname === "/favicon.ico"){
        res.writeHead(204);
        res.end();
        return;
      }
      if(req.method === "GET" && (url.pathname === "/" || url.pathname === "/online.html")){
        const html = fs.readFileSync(path.join(import.meta.dirname, "online.html"), "utf8");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(html);
        return;
      }
      /* 游戏内联机测试：直接打开开发版玩家页（页面里的相对路径 src/... 由下面的静态路由提供） */
      if(req.method === "GET" && (url.pathname === "/game" || url.pathname === "/game/" || url.pathname === "/game.html")){
        serveFile(res, path.join(ROOT_DIR, "方块狂潮.html"), MIME[".html"]);
        return;
      }
      if(req.method === "GET" && url.pathname.startsWith("/src/")){
        let rel = "";
        try{ rel = decodeURIComponent(url.pathname).replace(/^\/+/, ""); }catch(e){ rel = ""; }
        const full = path.resolve(ROOT_DIR, rel);
        const srcRoot = path.join(ROOT_DIR, "src") + path.sep;
        if(!full.startsWith(srcRoot)){
          res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
          res.end("forbidden");
          return;
        }
        serveFile(res, full, MIME[path.extname(full).toLowerCase()]);
        return;
      }
      if(req.method === "GET" && url.pathname === "/time"){
        json(res, 200, { now: Date.now(), tick: tick });
        return;
      }
      if(req.method === "POST" && url.pathname === "/join"){
        const body = await readBody(req);
        const p = createPlayer(String((body && body.name) || "").slice(0, 16), !!(body && body.bot));
        json(res, 200, { id: p.id, token: p.token, tick: tick, reorderMs: reorderMs, attackDelayMs: ATTACK_DELAY_MS });
        return;
      }
      if(req.method === "POST" && url.pathname === "/input"){
        const body = await readBody(req);
        const p = auth(body);
        if(!p) return json(res, 403, { error: "bad id/token" });
        const acts = Array.isArray(body.acts) ? body.acts.slice(0, 8) : [];
        for(const a of acts){
          if(!/^(left|right|cw|ccw|soft|hard|hold)$/.test(a)) continue;
          pushEvent({ type: "act", id: p.id, act: a, genTime: body.genTime });
        }
        json(res, 200, { ok: true, tick: tick, reorderMs: reorderMs, queued: eventQ.filter((e) => e.id === p.id).length });
        return;
      }
      if(req.method === "GET" && url.pathname === "/state"){
        const p = players.get(String(url.searchParams.get("id") || ""));
        if(!p || p.token !== url.searchParams.get("token")) return json(res, 403, { error: "bad id/token" });
        p.lastSeen = nowMs();
        json(res, 200, snapshot(p));
        return;
      }
      if(req.method === "GET" && url.pathname === "/debug"){
        if(!testMode) return json(res, 404, { error: "not found" });
        json(res, 200, {
          tick: tick, now: serverMs, players: [...players.values()].map((p) => ({
            id: p.id, name: p.name, alive: p.alive, pieces: p.field.pieces, lines: p.field.lines,
            atk: p.field.atk.slice(), pending: p.pending.slice(), garbage: p.field.garbagePending,
            stats: p.stats, pendingInputs: eventQ.filter((e) => e.id === p.id).length,
          })),
        });
        return;
      }
      if(req.method === "POST" && url.pathname === "/debug/preset"){
        if(!testMode) return json(res, 404, { error: "not found" });
        const body = await readBody(req);
        const p = players.get(String(body && body.id || ""));
        if(!p) return json(res, 404, { error: "no player" });
        const f = p.field;
        if(Array.isArray(body.board)){
          for(let r = 0; r < R.TOT; r++){
            const line = String(body.board[r] || "");
            for(let c = 0; c < R.COLS; c++){
              const ch = line[c];
              f.board[r][c] = ch && ch !== "." ? { t: ch, id: 900000 + r * 10 + c } : 0;
            }
          }
        }
        if(body.cur){ f.cur = { type: body.cur.type, rot: body.cur.rot | 0, x: body.cur.x | 0, y: body.cur.y | 0 }; }
        f.clearing = null; f.clearAcc = 0; f.spawnWait = null;
        json(res, 200, { ok: true });
        return;
      }
      if(req.method === "POST" && url.pathname === "/debug/attack"){
        if(!testMode) return json(res, 404, { error: "not found" });
        const body = await readBody(req);
        const from = players.get(String(body && body.from || ""));
        const to = players.get(String(body && body.to || ""));
        if(!from || !to) return json(res, 404, { error: "no player" });
        const rows = Math.max(0, Math.min(20, body.rows | 0));
        to.pending.push({ rows: rows, activeAt: serverMs + (body.delayMs != null ? body.delayMs : ATTACK_DELAY_MS) });
        to.stats.received += rows; from.stats.sent += rows;
        json(res, 200, { ok: true, rows: rows });
        return;
      }
      if(req.method === "POST" && url.pathname === "/debug/clear"){
        /* 测试用：直接登记「某玩家消行产生 rows 攻击」，带生成时间（genTime）
           —— 用来模拟「A 在 t=0 生成 4 行、B 在 t=10ms 生成 5 行，但网络延迟不同」的场景。 */
        if(!testMode) return json(res, 404, { error: "not found" });
        const body = await readBody(req);
        const p = players.get(String(body && body.id || ""));
        if(!p) return json(res, 404, { error: "no player" });
        const ev = pushEvent({ type: "clear", id: p.id, rows: body.rows | 0, genTime: body.genTime, to: body.to || "" });
        json(res, 200, { ok: true, rows: body.rows | 0, genTime: ev.genTime, seq: ev.seq, reorderMs: reorderMs });
        return;
      }
      json(res, 404, { error: "not found" });
    }catch(e){
      json(res, 500, { error: String((e && e.message) || e) });
    }
  });

  function start(){
    lastTime = nowMs();
    timer = setInterval(() => {
      step();
      if(roundEndAt && serverMs >= roundEndAt) resetRound();
    }, TICK_MS);
    timer.unref && timer.unref();
    return new Promise((resolve) => {
      server.listen(port, host, () => resolve(server.address().port));
    });
  }
  function close(){
    if(timer) clearInterval(timer);
    return new Promise((resolve) => server.close(resolve));
  }
  return { server: server, start: start, close: close, players: players, tick: () => tick, port: () => port };
}

if(process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)){
  const idx = process.argv.findIndex((a) => a.startsWith("--port="));
  const port = idx >= 0 ? parseInt(process.argv[idx].split("=")[1], 10) : 8787;
  const hidx = process.argv.findIndex((a) => a.startsWith("--host="));
  const host = hidx >= 0 ? process.argv[hidx].split("=")[1] : "127.0.0.1";
  const open = process.argv.includes("--open");
  const srv = startServer({ port: port, host: host, test: process.env.ONLINE_TEST === "1" });
  srv.start().then((p) => {
    const gameUrl = "http://127.0.0.1:" + p + "/game";
    console.log("[online] 本地联机服务器: http://127.0.0.1:" + p + "/  （host=" + host + " · Ctrl+C 结束）");
    console.log("[online] 游戏内测试: " + gameUrl + "  →  多人模式 → 在线混战（测试）");
    console.log("[online] 多开窗口/标签页，各填一个名字即可真人同场；旧小样页仍在 /online.html");
    if(host === "0.0.0.0"){
      try{
        const nets = os.networkInterfaces();
        for(const name in nets){
          for(const a of nets[name] || []){
            if(a && a.family === "IPv4" && !a.internal) console.log("[online] 局域网地址: http://" + a.address + ":" + p + "/game（朋友用这个）");
          }
        }
      }catch(e){}
    }
    if(open){
      try{
        const cmd = process.platform === "win32" ? "cmd" : (process.platform === "darwin" ? "open" : "xdg-open");
        const args = process.platform === "win32" ? ["/c", "start", "", gameUrl] : [gameUrl];
        import("node:child_process").then(({ spawn }) => { spawn(cmd, args, { stdio: "ignore", detached: true }).unref(); });
      }catch(e){}
    }
  });
}
