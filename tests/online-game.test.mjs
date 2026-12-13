/* 游戏内「在线混战」的服务器侧回归（relay 模式，零依赖）
   ----------------------------------------------------------------------------
   这次在线模式的架构是「客户端跑引擎 + 服务器做房间/转发」：
   1) 服务器能发开发版玩家页（/game + /src/*），并且 file:// 下能连（CORS + OPTIONS）；
   2) 全员准备前不开局；全部 ready 后进入 3 秒 countdown，到点才 playing；
   3) countdown 里取消准备会回到 waiting；
   4) 对局中每个人 /sync 的棋盘/当前块会被别人看到；
   5) 消行报告 /clear 产生的攻击先进目标 500ms 待生效队列，到点由服务器移除
      （客户端本地成熟）；/debug/attack 也能测；
   6) 出局会算名次，只剩 1 人结束本局，3 秒后回 waiting 并清空准备状态；
   7) 对局中加入的人 inRound=false（等下一局）；/leave 会把玩家移除。
   运行：node tests/online-game.test.mjs
   退出码：0 通过 / 1 失败。 */
import { startRelayServer } from "../tools/server/relay-server.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = true;
function chk(name, cond, extra){
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if(!cond) ok = false;
}
const rows = (fill) => {
  const out = [];
  for(let r = 0; r < 20; r++) out.push(fill ? fill : "..........");
  return out;
};

const srv = startRelayServer({ port: 0, test: true, seed: 424242 });
const port = await srv.start();
const base = "http://127.0.0.1:" + port;
console.log("[online-relay] 服务器:", base);

const post = (path, body) => fetch(base + path, {
  method: "POST",
  headers: { "content-type": "application/json", origin: "null" },
  body: JSON.stringify(body || {}),
}).then((r) => r.json());
const get = (path) => fetch(base + path, { headers: { origin: "null" } });

try{
  /* ---------- 1) CORS / 静态页 ---------- */
  const t = await get("/time");
  const tj = await t.json();
  chk("GET /time 可跨源（file:// 能用）", t.ok && t.headers.get("access-control-allow-origin") === "*" && tj.now > 0);
  const opt = await fetch(base + "/ready", {
    method: "OPTIONS",
    headers: { origin: "null", "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
  });
  chk("OPTIONS 预检（POST /ready）", opt.status === 204 &&
    opt.headers.get("access-control-allow-origin") === "*" &&
    /POST/.test(opt.headers.get("access-control-allow-methods") || "") &&
    /content-type/i.test(opt.headers.get("access-control-allow-headers") || ""));
  const game = await get("/game");
  const html = await game.text();
  chk("GET /game 返回开发版玩家页", game.ok && /方块狂潮/.test(html) && /src\/pages\/player\/_dev\/script-1a\.js/.test(html));
  const js = await get("/src/pages/player/melee.js");
  chk("GET /src/... 静态资源可加载", js.ok && /applyRemotes/.test(await js.text()));
  const bad = await fetch(base + "/src/../package.json");
  chk("静态路由不允许越界", bad.status === 403 || bad.status === 404, "status=" + bad.status);

  /* ---------- 2) 加入 / 准备门槛 ---------- */
  const A = Object.assign({ name: "甲" }, await post("/join", { name: "甲" }));
  const B = Object.assign({ name: "乙" }, await post("/join", { name: "乙" }));
  chk("两名玩家加入", !!A.id && !!B.id && A.id !== B.id);
  const state = (p) => get("/state?id=" + p.id + "&token=" + p.token).then((r) => r.json());
  let s = await state(A);
  chk("初始在 waiting、两人都 inRound", s.phase === "waiting" && s.players.length === 2 &&
    s.players.every((p) => p.inRound) && s.you.inRound === true);
  await post("/ready", { id: A.id, token: A.token, ready: true });
  s = await state(A);
  chk("只有一人准备时不开局", s.phase === "waiting" && s.startAt === 0, JSON.stringify({ phase: s.phase, startAt: s.startAt }));
  await post("/ready", { id: B.id, token: B.token, ready: true });
  s = await state(A);
  const due = s.startAt - s.now;
  chk("全员准备后进入 3 秒 countdown", s.phase === "countdown" && due > 2000 && due <= 3100,
    JSON.stringify({ phase: s.phase, due: due }));

  /* countdown 里取消准备 → 回 waiting；再准备 → 重新 countdown */
  await post("/ready", { id: A.id, token: A.token, ready: false });
  s = await state(A);
  chk("countdown 里取消准备会回到 waiting", s.phase === "waiting" && s.startAt === 0, s.phase);
  await post("/ready", { id: A.id, token: A.token, ready: true });
  s = await state(A);
  chk("重新全员准备 → 再次 countdown", s.phase === "countdown" && s.startAt > s.now);

  await sleep(3300);
  s = await state(A);
  chk("倒计时结束进入 playing，双方存活", s.phase === "playing" && s.players.every((p) => p.alive),
    JSON.stringify({ phase: s.phase, alive: s.players.map((p) => p.alive) }));

  /* ---------- 3) 场地快照转发 ---------- */
  const aBoard = rows();
  aBoard[19] = "IIIIIIIIII";
  const sync = (p, patch) => post("/sync", Object.assign({
    id: p.id, token: p.token, board: rows(), cur: null, hold: null, next: [],
    pieces: 0, lines: 0, atk: [], alive: true,
  }, patch || {}));
  await sync(A, { board: aBoard, cur: { type: "T", rot: 1, x: 3, y: 4 }, pieces: 3, lines: 1, atk: [2], hold: "S", next: ["I", "J"] });
  const sB = await state(B);
  const aFromB = sB.players.find((p) => p.id === A.id);
  chk("B 能看到 A 的棋盘 / 当前块 / HOLD / NEXT / 攻击条",
    aFromB && aFromB.board[19] === "IIIIIIIIII" && aFromB.cur && aFromB.cur.type === "T" &&
    aFromB.hold === "S" && aFromB.next.join("") === "IJ" && aFromB.pieces === 3 && aFromB.atk[0] === 2,
    JSON.stringify(aFromB));

  /* ---------- 4) 攻击：先进待生效，500ms 后服务器移除 ---------- */
  await post("/clear", { id: A.id, token: A.token, rows: 4, canceled: 0, left: 4, genTime: Date.now(), info: { n: 4, b2b: true } });
  let s2 = await state(B);
  const w = s2.you.pending[0];
  chk("A 的 4 行攻击进入 B 的待生效队列", s2.you.pending.length === 1 && w.rows === 4 &&
    w.activeAt - s2.now > 300 && w.activeAt - s2.now <= 500,
    JSON.stringify({ pending: s2.you.pending, now: s2.now }));
  chk("攻击带上了消行 info（用来复现来击音效）", !!(w.info && w.info.n === 4 && w.info.b2b === true), JSON.stringify(w.info));
  await sleep(650);
  s2 = await state(B);
  chk("500ms 后服务器把已生效的 pending 移除（客户端本地成熟）", s2.you.pending.length === 0);

  await post("/debug/attack", { from: B.id, to: A.id, rows: 2 });
  s = await state(A);
  chk("/debug/attack 也能制造待生效攻击", s.you.pending.length === 1 && s.you.pending[0].rows === 2);

  /* ---------- 5) 出局 / 名次 / 一局结束 ---------- */
  const kill = await post("/debug/kill", { id: B.id });
  chk("出局立即算名次（乙第 2）", kill.phase === "ended" && kill.place === 2, JSON.stringify(kill));
  s = await state(A);
  chk("只剩一人 → ended，甲第 1", s.phase === "ended" && s.you.place === 1 &&
    s.players.find((p) => p.id === B.id).alive === false);
  await sleep(3300);
  s = await state(A);
  chk("3 秒后回到 waiting，准备状态清空", s.phase === "waiting" && s.players.every((p) => !p.ready) &&
    s.players.every((p) => p.inRound), JSON.stringify({ phase: s.phase, ready: s.players.map((p) => p.ready) }));

  /* ---------- 6) 对局中加入的人等下一局 ---------- */
  await post("/ready", { id: A.id, token: A.token, ready: true });
  await post("/ready", { id: B.id, token: B.token, ready: true });
  await sleep(3300);
  const C = Object.assign({ name: "丙" }, await post("/join", { name: "丙" }));
  s = await state(C);
  chk("playing 中加入的人 inRound=false（等下一局）", s.phase === "playing" && s.you.inRound === false,
    JSON.stringify({ phase: s.phase, inRound: s.you.inRound }));
  const sA = await state(A);
  chk("老玩家仍在对局里", sA.phase === "playing" && sA.you.inRound === true);

  /* ---------- 7) leave 移除玩家 ---------- */
  await post("/leave", { id: C.id, token: C.token });
  s = await state(A);
  chk("leave 后玩家从房间移除", s.players.length === 2 && !s.players.some((p) => p.id === C.id));

  /* ---------- 8) 房间人数 = 真人 + 服务器 BOT 补位 ---------- */
  await post("/debug/kill", { id: B.id });
  await sleep(3400);
  s = await state(A);
  chk("一局结束后回 waiting", s.phase === "waiting", s.phase);
  await post("/target", { id: A.id, token: A.token, count: 4, pps: 2 });
  await post("/ready", { id: A.id, token: A.token, ready: true });
  await post("/ready", { id: B.id, token: B.token, ready: true });
  await sleep(3400);
  s = await state(A);
  const bots = s.players.filter((p) => p.bot);
  chk("人数 4 = 2 真人 + 2 个服务器 BOT", s.phase === "playing" && s.players.length === 4 &&
    bots.length === 2 && bots.every((p) => /^BOT-\d+$/.test(p.name)),
    JSON.stringify({ phase: s.phase, players: s.players.map((p) => p.name + (p.bot ? ":bot" : "")) }));
  await sleep(1200);
  s = await state(A);
  const bots2 = s.players.filter((p) => p.bot);
  chk("服务器 BOT 真的在落块（pieces > 0）", bots2.every((p) => (p.pieces | 0) > 0),
    JSON.stringify(bots2.map((p) => p.name + ":" + p.pieces)));
  chk("BOT 快照有棋盘/队列", bots2.every((p) => Array.isArray(p.board) && p.board.length === 20 &&
    Array.isArray(p.next)),
    JSON.stringify(bots2.map((p) => ({ name: p.name, cur: p.cur, next: p.next }))));
} finally {
  await srv.close();
}
console.log(ok ? "\n全部通过" : "\n有失败");
process.exit(ok ? 0 : 1);
