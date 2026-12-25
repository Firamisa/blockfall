/* ============================================================================
   在线混战 · 房间/转发服务器（零依赖）
   ----------------------------------------------------------------------------
   和 tools/server/melee-online-server.mjs 的区别（为什么有两份）：
     · melee-online-server.mjs = **旧的服务器权威小样**：服务器跑引擎规则、发场地快照，
       客户端只发动作。保留给 /online.html 与 tools/server/test-online.mjs 做对照/回归。
     · 本文件 = **游戏内「在线混战」用的转发服**：场地由每个客户端用真实引擎本地跑
       （输入 / 下落 / 锁定 / 渲染 / 音效全部复用 engine.js），服务器只做四件事：
         1) 房间与「全员准备 → 3 秒倒计时 → 开局」；
         2) 转发每个玩家的场地快照（给别人的小场地渲染）；
         3) 攻击的 500ms 待生效窗口、抵消 / 迟到波回溯、随机路由；
         4) 名次 / 出局 / 一局结束后的房间重置，以及 leave（退出即移除）。
       这样在线模式就是「引擎 + melee 场地面板」，不再是另一套客户端渲染。
   端点：
     GET  /game                开发版玩家页（online.js 在页面里）
     GET  /src/*               页面静态资源（只开放 src/）
     GET  /time                服务器时间（客户端算 startAt 的时钟偏差）
     POST /join    {name}      → {id, token, phase}
     POST /ready   {id,token,ready}
     POST /sync    {id,token, board, cur, hold, next, pieces, lines, atk, alive}
     POST /clear   {id,token, rows, canceled, left, genTime, info, to?}
     POST /leave   {id,token}
     GET  /state?id=&token=    房间 + 所有人快照 + 你身上的待生效攻击
     测试模式（ONLINE_TEST=1）另有 /debug、/debug/attack、/debug/kill
   启动：node tools/server/relay-server.mjs --port=8787 --open
   ========================================================================== */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { loadFieldRules } from "./field-rules-node.mjs";
import { makeSimplePlanner } from "../sim/lib.mjs";

const ROOT_DIR = path.resolve(import.meta.dirname, "..", "..");
const ATTACK_DELAY_MS = 500;
const COUNTDOWN_MS = 3000;
const END_MS = 3000;
const IDLE_MS = 60000;
const TICK_MS = 50;
const SNAPSHOT_ROWS = 20;
const COLS = 10;
const TYPES = ["I", "J", "L", "O", "S", "T", "Z"];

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

function setCors(res){
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
  res.setHeader("access-control-max-age", "600");
}
function json(res, code, obj){
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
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
function readBody(req){
  return new Promise((resolve) => {
    let s = "";
    req.on("data", (d) => { s += d; if(s.length > 2e6) req.destroy(); });
    req.on("end", () => { try{ resolve(JSON.parse(s || "{}")); }catch(e){ resolve(null); } });
  });
}
function xorshift(seed){
  let s = (seed >>> 0) || 1;
  return function(){ s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
function int(v, a, b, d){
  v = Number(v);
  if(!isFinite(v)) return d;
  v = Math.round(v);
  return v < a ? a : (v > b ? b : v);
}

export function startRelayServer(opts = {}){
  const port = opts.port != null ? opts.port : 8787;
  const host = opts.host || "127.0.0.1";
  const testMode = !!(opts.test || process.env.ONLINE_TEST === "1");
  const rng = xorshift(opts.seed || 20261212);
  const players = new Map();
  let phase = "waiting";       // waiting | countdown | playing | ended
  let startAt = 0, endAt = 0, round = 0, tick = 0, waveSeq = 0;
  let timer = null;
  let targetPlayers = 1;            // 房间设置：总人数（真人 + BOT 补位，3~8）
  let targetPps = 1.2;              // 房间设置：BOT 的块/秒
  let botSeq = 0;
  let R = null, planner = null;     // BOT 用：引擎规则 + DeepSeek-Quad 规划器（懒加载）

  const now = () => Date.now();
  function rules(){ if(!R) R = loadFieldRules(); return R; }
  function botPlanner(){
    if(!planner) planner = makeSimplePlanner();
    return planner;
  }

  function emptyBoard(){
    const rows = [];
    for(let r = 0; r < SNAPSHOT_ROWS; r++) rows.push("..........");
    return rows;
  }
  function emptySync(){
    return { board: emptyBoard(), cur: null, hold: null, next: [], pieces: 0, lines: 0, atk: [], alive: false };
  }
  function createPlayer(name){
    const p = {
      id: crypto.randomBytes(4).toString("hex"),
      token: crypto.randomBytes(12).toString("hex"),
      name: String(name || "").trim().slice(0, 12) || ("玩家" + (players.size + 1)),
      ready: false,
      inRound: phase === "waiting",
      alive: false,
      place: 0,
      sync: emptySync(),
      pending: [],
      claims: [],
      lastSeen: now(),
    };
    players.set(p.id, p);
    return p;
  }
  const inRound = () => [...players.values()].filter((p) => p.inRound);
  const humans = () => inRound().filter((p) => !p.bot);
  const alive = () => inRound().filter((p) => p.alive);

  /* ---------- 房间流程 ---------- */
  function maybeStart(){
    if(phase !== "waiting") return;
    const list = humans();
    if(!list.length) return;
    if(list.every((p) => p.ready)){
      phase = "countdown";
      startAt = now() + COUNTDOWN_MS;
      round++;
    }
  }
  function abortCountdown(){
    if(phase !== "countdown") return;
    phase = "waiting";
    startAt = 0;
  }
  function createBot(index){
    const n = ++botSeq;
    const field = rules().createField({ index: 100 + n, name: "BOT-" + n });
    field.reset();
    const p = {
      id: "bot-" + n + "-" + crypto.randomBytes(2).toString("hex"),
      token: "", name: "BOT-" + n, bot: true,
      ready: true, inRound: true, alive: true, place: 0,
      sync: null, pending: [], claims: [], lastSeen: now(),
      field: field, plan: [], actAcc: 0, actMs: 30,
      activeMs: 0, seenPieces: 0, actLockMs: 0,
    };
    field.onAttack = (atk, info) => {
      if(!p.alive || !(atk > 0)) return;
      const g = now();
      const claim = { owner: p, genTime: g, left: atk | 0, sent: [] };
      p.claims.push(claim);
      if(p.claims.length > 12) p.claims.shift();
      routeAttack(p, atk | 0, claim, info, g, null);
    };
    players.set(p.id, p);
    return p;
  }
  function clearBots(){
    for(const p of [...players.values()]) if(p.bot) players.delete(p.id);
  }
  function startRound(){
    if(phase !== "countdown") return;
    phase = "playing";
    startAt = 0;
    clearBots();
    const n = Math.max(0, Math.min(8 - humans().length, targetPlayers - humans().length));
    for(let i = 0; i < n; i++) createBot(i);
    for(const p of inRound()){
      p.alive = true;
      p.place = 0;
      p.pending.length = 0;
      p.claims.length = 0;
      if(p.bot){ p.plan = []; p.actAcc = 0; p.actMs = 30; p.activeMs = 0; p.seenPieces = 0; p.actLockMs = 0; p.field.reset(); }
      else p.sync = emptySync();
    }
  }
  function endRound(){
    if(phase === "ended") return;
    phase = "ended";
    endAt = now() + END_MS;
    const live = alive();
    if(live.length === 1) live[0].place = 1;
  }
  function toWaiting(){
    phase = "waiting";
    startAt = 0;
    endAt = 0;
    clearBots();
    for(const p of players.values()){
      p.inRound = true;
      p.ready = false;
      p.alive = false;
      p.place = 0;
      p.pending.length = 0;
      p.claims.length = 0;
      p.sync = emptySync();
    }
  }
  function kill(p){
    if(!p.alive) return;
    p.alive = false;
    if(p.sync) p.sync.alive = false;
    p.place = alive().length + 1;      // 出局后还活着的人数 + 1（全灭时最后一个为 1）
    if(alive().length <= 1) endRound();
  }

  /* ---------- 攻击 ---------- */
  function absorbLateWave(target, w){
    /* 目标自己最近有消行（claim），生成时间更早的晚到波应被它抵消 */
    for(const c of target.claims){
      if(c.left <= 0 || !(c.genTime > w.genTime)) continue;
      const take = Math.min(c.left, w.rows);
      c.left -= take;
      w.rows -= take;
      retractSent(c, take);
      if(w.rows <= 0) return;
    }
  }
  function retractSent(claim, rows){
    /* 从 claim 已经发出、但还没生效的波里撤回（生效后的撤不回） */
    while(rows > 0 && claim.sent.length){
      const w = claim.sent[0];
      const target = players.get(w.to);
      if(!target || w.activeAt <= now()){ claim.sent.shift(); continue; }
      const take = Math.min(rows, w.rows);
      w.rows -= take;
      rows -= take;
      if(w.rows <= 0){
        const i = target.pending.indexOf(w);
        if(i >= 0) target.pending.splice(i, 1);
        claim.sent.shift();
      }
    }
  }
  function retractPending(target, rows){
    let left = rows;
    while(left > 0 && target.pending.length){
      const w = target.pending[0];
      if(left >= w.rows){ left -= w.rows; target.pending.shift(); }
      else { w.rows -= left; left = 0; }
    }
    return left;
  }
  function stageWave(from, target, rows, claim, info, genTime){
    if(rows <= 0 || !target || !target.alive) return 0;
    const w = {
      id: ++waveSeq,
      rows: rows | 0,
      activeAt: now() + ATTACK_DELAY_MS,
      from: from.id,
      to: target.id,
      genTime: Number(genTime) || now(),
      info: info || null,
    };
    absorbLateWave(target, w);
    if(w.rows <= 0) return 0;
    target.pending.push(w);
    if(claim) claim.sent.push(w);
    return w.rows;
  }
  function routeAttack(from, rows, claim, info, genTime, to){
    if(rows <= 0) return 0;
    let candidates = inRound().filter((p) => p !== from && p.alive);
    let target = to && to !== from && to.alive && to.inRound ? to : null;
    if(!target){
      if(!candidates.length) return 0;
      target = candidates[Math.floor(rng() * candidates.length)];
    }
    return stageWave(from, target, rows, claim, info, genTime);
  }
  function onClear(p, body){
    const rows = int(body.rows, 0, 20, 0);
    const canceled = int(body.canceled, 0, rows, 0);
    let left = int(body.left, 0, rows - canceled, 0);
    if(!left && rows - canceled > 0) left = rows - canceled;
    /* 客户端本地已抵消掉的 pending（它自己的引擎先结算）→ 服务器同步扣掉。
       优先按客户端报上来的 wave id 精确撤回；pendingCanceled 只算“待生效波”被抵消的
       行数（已生效攻击条被抵消的行不归服务器管，别多扣）。 */
    let removed = 0;
    const ids = Array.isArray(body.cancelIds) ? body.cancelIds : [];
    if(ids.length){
      p.pending = p.pending.filter((w) => {
        if(ids.indexOf(w.id) >= 0){ removed += w.rows; return false; }
        return true;
      });
    }
    const pendingCanceled = int(body.pendingCanceled, 0, canceled, canceled);
    retractPending(p, Math.max(0, pendingCanceled - removed));
    if(left <= 0) return;
    const genTime = Number(body.genTime) || now();
    const claim = { owner: p, genTime: genTime, left: left, sent: [] };
    p.claims.push(claim);
    if(p.claims.length > 12) p.claims.shift();
    const to = body.to ? players.get(String(body.to)) : null;
    routeAttack(p, left, claim, body.info, genTime, to);
  }

  function step(){
    tick++;
    const t = now();
    if(phase === "countdown" && t >= startAt) startRound();
    if(phase === "ended" && t >= endAt) toWaiting();
    /* 到点的 pending 由客户端本地成熟（它从 /state 拿到 pending 后自己计时）；
       服务器这边只把它们从列表里去掉，让客户端知道「已经发过了」。 */
    for(const p of players.values()){
      if(!p.bot && p.pending.length) p.pending = p.pending.filter((w) => w.activeAt > t);
    }
    if(phase === "playing"){
      for(const p of players.values()){
        if(p.bot && p.alive) stepBot(p, TICK_MS);
        if(phase !== "playing") break;
      }
    }
    /* 超时：对局中把掉线玩家判死，等对局结束后移除；准备阶段直接移除（BOT 无连接，跳过） */
    for(const p of [...players.values()]){
      if(p.bot) continue;
      if(t - p.lastSeen <= IDLE_MS) continue;
      if(phase === "playing" && p.inRound){
        kill(p);
        p.lastSeen = t;
      }else if(phase !== "playing"){
        players.delete(p.id);
        if(phase === "countdown" && p.inRound) abortCountdown();
      }
    }
  }

  /* ---------- 快照 ---------- */
  function sanitizeBoard(b){
    const out = [];
    const src = Array.isArray(b) ? b : [];
    for(let r = 0; r < SNAPSHOT_ROWS; r++){
      let line = String(src[r] || "");
      line = line.replace(/[^A-Z.]/g, ".");
      if(line.length < COLS) line = line.padEnd(COLS, ".");
      out.push(line.slice(0, COLS));
    }
    return out;
  }
  function sanitizeCur(c){
    if(!c || typeof c !== "object") return null;
    if(TYPES.indexOf(c.type) < 0) return null;
    return { type: c.type, rot: int(c.rot, 0, 3, 0), x: int(c.x, -6, 16, 3), y: int(c.y, 0, 60, 20) };
  }
  function sanitizeNext(list){
    const out = [];
    if(!Array.isArray(list)) return out;
    for(let i = 0; i < list.length && out.length < 5; i++) if(TYPES.indexOf(list[i]) >= 0) out.push(list[i]);
    return out;
  }
  function sanitizeAtk(list){
    const out = [];
    if(!Array.isArray(list)) return out;
    for(let i = 0; i < list.length && out.length < 20; i++){
      const v = int(list[i], 0, 20, 0);
      if(v > 0) out.push(v);
    }
    return out;
  }
  function applySync(p, body){
    if(p.bot) return;
    const s = p.sync;
    s.board = sanitizeBoard(body.board);
    s.cur = sanitizeCur(body.cur);
    s.hold = TYPES.indexOf(body.hold) >= 0 ? body.hold : null;
    s.next = sanitizeNext(body.next);
    s.pieces = int(body.pieces, 0, 1e6, 0);
    s.lines = int(body.lines, 0, 1e6, 0);
    s.atk = sanitizeAtk(body.atk);
    s.alive = body.alive !== false;
    p.lastSeen = now();
  }
  /* ---------- BOT（服务器端跑引擎规则 + DeepSeek-Quad 规划器） ---------- */
  function botState(F){
    return {
      board: F.board, hold: F.hold, next: F.queue.slice(0, 5),
      cur: F.cur ? { type: F.cur.type, rot: F.cur.rot, x: F.cur.x, y: F.cur.y } : null,
      pieces: F.pieces | 0, canHold: !!F.canHold, b2b: !!F.b2b, combo: (F.combo | 0),
      lines: F.lines | 0, quads: F.quads | 0, garbage: F.garbagePending | 0,
      garbageWaves: [], __side: "B", vs: true,
    };
  }
  function applyBotAct(F, act){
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
  function stepBot(p, dt){
    const F = p.field;
    if(!F || !p.alive) return;
    p.activeMs += dt;
    while(p.pending.length && p.pending[0].activeAt <= now()) F.atk.push(p.pending.shift().rows);
    F.update(dt);
    if(F.dead){ kill(p); return; }
    /* 和混战同口径：按「本局平均 PPS」只延迟下一块的输入，不延迟出块/消行 */
    if(F.pieces !== p.seenPieces){
      p.seenPieces = F.pieces;
      const elapsed = Math.max(0.001, p.activeMs / 1000);
      const avg = F.pieces / elapsed;
      if(avg > targetPps) p.actLockMs = p.activeMs + Math.max(0, (F.pieces / targetPps - elapsed) * 1000);
    }
    if(p.activeMs < p.actLockMs) return;
    if(F.clearing || F.spawnWait !== null || !F.cur) return;
    if(!p.plan.length){
      try{ p.plan = botPlanner().plan(botState(F)); }catch(e){ p.plan = ["hard"]; }
      if(!p.plan || !p.plan.length) p.plan = ["hard"];
    }
    p.actAcc += dt;
    let guard = 0;
    while(p.actAcc >= p.actMs && guard++ < 16){
      if(!F.cur || F.clearing || F.spawnWait !== null) break;
      const act = p.plan.shift() || "hard";
      p.actMs = act === "soft" ? 20 : 30;
      applyBotAct(F, act);
      p.actAcc -= p.actMs;
    }
  }
  function boardRows(F){
    const out = [];
    const off = R ? R.TOT - SNAPSHOT_ROWS : 20;
    for(let r = off; r < off + SNAPSHOT_ROWS; r++){
      let s = "";
      for(let c = 0; c < COLS; c++){ const cd = F.board[r][c]; s += cd ? cd.t : "."; }
      out.push(s);
    }
    return out;
  }
  function botSync(F){
    return {
      board: boardRows(F),
      cur: F.cur ? { type: F.cur.type, rot: F.cur.rot, x: F.cur.x, y: F.cur.y } : null,
      hold: F.hold || null, next: F.queue.slice(0, 5),
      pieces: F.pieces | 0, lines: F.lines | 0, atk: F.atk.slice(),
    };
  }
  function pub(p){
    const s = p.bot ? botSync(p.field) : p.sync;
    return {
      id: p.id, name: p.name, ready: !!p.ready, inRound: !!p.inRound, bot: !!p.bot,
      alive: !!p.alive, place: p.place | 0,
      board: s.board, cur: s.cur, hold: s.hold, next: s.next,
      pieces: s.pieces | 0, lines: s.lines | 0, atk: s.atk.slice(),
    };
  }
  function stateFor(p){
    const t = now();
    return {
      now: t, tick: tick, phase: phase, round: round, targetPlayers: targetPlayers, targetPps: targetPps,
      startAt: phase === "countdown" ? startAt : 0,
      endAt: phase === "ended" ? endAt : 0,
      players: [...players.values()].map(pub),
      you: Object.assign(pub(p), {
        ready: !!p.ready, inRound: !!p.inRound,
        pending: p.pending.map((w) => ({ id: w.id, rows: w.rows, activeAt: w.activeAt, from: w.from, info: w.info })),
      }),
    };
  }

  /* ---------- HTTP ---------- */
  function auth(body){
    if(!body) return null;
    const p = players.get(String(body.id || ""));
    if(!p || p.bot || p.token !== body.token) return null;
    p.lastSeen = now();
    return p;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    setCors(res);
    try{
      if(req.method === "OPTIONS"){ res.writeHead(204); res.end(); return; }
      if(req.method === "GET" && url.pathname === "/favicon.ico"){ res.writeHead(204); res.end(); return; }
      if(req.method === "GET" && (url.pathname === "/game" || url.pathname === "/game/" || url.pathname === "/game.html")){
        serveFile(res, path.join(ROOT_DIR, "方块狂潮.html"), MIME[".html"]);
        return;
      }
      if(req.method === "GET" && (url.pathname === "/" || url.pathname === "/online")){
        res.writeHead(302, { location: "/game" });
        res.end();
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
        json(res, 200, { now: now(), tick: tick, phase: phase });
        return;
      }
      if(req.method === "POST" && url.pathname === "/join"){
        const body = await readBody(req);
        if(humans().length >= 8) return json(res, 409, { error: "room full" });
        if(body && body.count != null && phase === "waiting") targetPlayers = int(body.count, 1, 8, targetPlayers);
        if(body && body.pps != null && phase === "waiting") targetPps = Math.max(0.2, Math.min(8, Number(body.pps) || targetPps));
        const p = createPlayer(body && body.name);
        json(res, 200, { id: p.id, token: p.token, phase: phase, startAt: phase === "countdown" ? startAt : 0, targetPlayers: targetPlayers, targetPps: targetPps });
        return;
      }
      if(req.method === "POST" && url.pathname === "/target"){
        const body = await readBody(req);
        const p = auth(body);
        if(!p) return json(res, 403, { error: "bad id/token" });
        if(phase !== "waiting") return json(res, 200, { ok: true, phase: phase, ignored: true, targetPlayers: targetPlayers, targetPps: targetPps });
        targetPlayers = int(body.count, 1, 8, targetPlayers);
        targetPps = Math.max(0.2, Math.min(8, Number(body.pps) || targetPps));
        json(res, 200, { ok: true, phase: phase, targetPlayers: targetPlayers, targetPps: targetPps });
        return;
      }
      if(req.method === "POST" && url.pathname === "/ready"){
        const body = await readBody(req);
        const p = auth(body);
        if(!p) return json(res, 403, { error: "bad id/token" });
        if(phase !== "waiting" && phase !== "countdown") return json(res, 200, { ok: true, phase: phase, ignored: true });
        if(!p.inRound) return json(res, 200, { ok: true, phase: phase, spectator: true });
        p.ready = body.ready !== false;
        if(phase === "countdown" && !p.ready) abortCountdown();
        else maybeStart();
        json(res, 200, { ok: true, phase: phase, startAt: phase === "countdown" ? startAt : 0 });
        return;
      }
      if(req.method === "POST" && url.pathname === "/sync"){
        const body = await readBody(req);
        const p = auth(body);
        if(!p) return json(res, 403, { error: "bad id/token" });
        applySync(p, body);
        if(phase === "playing" && p.inRound && body.alive === false) kill(p);
        json(res, 200, { ok: true, phase: phase, alive: p.alive, place: p.place | 0 });
        return;
      }
      if(req.method === "POST" && url.pathname === "/clear"){
        const body = await readBody(req);
        const p = auth(body);
        if(!p) return json(res, 403, { error: "bad id/token" });
        if(phase === "playing" && p.inRound && p.alive) onClear(p, body);
        json(res, 200, { ok: true });
        return;
      }
      if(req.method === "POST" && url.pathname === "/leave"){
        const body = await readBody(req);
        const p = auth(body);
        if(!p) return json(res, 200, { ok: true });
        players.delete(p.id);
        if(phase === "countdown" && p.inRound){ abortCountdown(); maybeStart(); }
        else if(phase === "waiting") maybeStart();
        if(phase === "playing" && humans().length === 0) endRound();
        else if(phase === "playing" && p.inRound && alive().length <= 1) endRound();
        json(res, 200, { ok: true, phase: phase });
        return;
      }
      if(req.method === "GET" && url.pathname === "/state"){
        const p = players.get(String(url.searchParams.get("id") || ""));
        if(!p || p.token !== url.searchParams.get("token")) return json(res, 403, { error: "bad id/token" });
        p.lastSeen = now();
        json(res, 200, stateFor(p));
        return;
      }
      if(req.method === "GET" && url.pathname === "/debug"){
        if(!testMode) return json(res, 404, { error: "not found" });
        json(res, 200, {
          tick: tick, phase: phase, startAt: startAt, endAt: endAt, round: round,
          players: [...players.values()].map((p) => ({
            id: p.id, name: p.name, bot: !!p.bot, ready: p.ready, inRound: p.inRound,
            alive: p.alive, place: p.place | 0, pending: p.pending.length,
            pieces: (p.bot ? p.field.pieces : p.sync.pieces) | 0,
            lines: (p.bot ? p.field.lines : p.sync.lines) | 0,
          })),
        });
        return;
      }
      if(req.method === "POST" && url.pathname === "/debug/attack"){
        if(!testMode) return json(res, 404, { error: "not found" });
        const body = await readBody(req);
        const from = players.get(String(body && body.from || ""));
        const to = players.get(String(body && body.to || ""));
        if(!from || !to) return json(res, 404, { error: "no player" });
        const rows = int(body.rows, 0, 20, 0);
        const n = stageWave(from, to, rows, null, body.info || null, now());
        json(res, 200, { ok: true, rows: n });
        return;
      }
      if(req.method === "POST" && url.pathname === "/debug/kill"){
        if(!testMode) return json(res, 404, { error: "not found" });
        const body = await readBody(req);
        const p = players.get(String(body && body.id || ""));
        if(!p) return json(res, 404, { error: "no player" });
        if(phase === "playing" && p.inRound) kill(p);
        json(res, 200, { ok: true, phase: phase, place: p.place | 0 });
        return;
      }
      json(res, 404, { error: "not found" });
    }catch(e){
      json(res, 500, { error: String((e && e.message) || e) });
    }
  });

  function start(){
    return new Promise((resolve) => {
      server.listen(port, host, () => {
        timer = setInterval(step, TICK_MS);
        timer.unref && timer.unref();
        const addr = server.address();
        resolve(addr.port);
      });
    });
  }
  function close(){
    if(timer) clearInterval(timer);
    timer = null;
    return new Promise((resolve) => server.close(resolve));
  }
  return { server: server, start: start, close: close, players: players, phase: () => phase, stateFor: stateFor };
}

if(process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)){
  const argOf = (k) => {
    const i = process.argv.findIndex((a) => a.startsWith("--" + k + "="));
    return i >= 0 ? process.argv[i].split("=").slice(1).join("=") : "";
  };
  const port = parseInt(argOf("port"), 10) || 8787;
  const host = argOf("host") || "127.0.0.1";
  const open = process.argv.includes("--open");
  const srv = startRelayServer({ port: port, host: host, test: process.env.ONLINE_TEST === "1" });
  srv.start().then((p) => {
    const gameUrl = "http://127.0.0.1:" + p + "/game";
    console.log("[online-relay] 在线混战服务器: http://127.0.0.1:" + p + "/  （host=" + host + " · Ctrl+C 结束）");
    console.log("[online-relay] 游戏内: " + gameUrl + "  →  多人模式 → 混战 → 开局设置 → 在线房间");
    console.log("[online-relay] 本机用 联机测试.cmd 会打开本地 方块狂潮.html（设置同源）；/game 是另一个 origin");
    console.log("[online-relay] 全员点「我准备好了」后 3 秒倒计时开局；多开窗口=多个真人");
    if(host === "0.0.0.0"){
      try{
        const nets = os.networkInterfaces();
        for(const name in nets){
          for(const a of nets[name] || []){
            if(a && a.family === "IPv4" && !a.internal) console.log("[online-relay] 局域网地址: http://" + a.address + ":" + p + "/game");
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
