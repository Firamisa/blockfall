/* 联机服务器本地测试（零依赖）
   ----------------------------------------------------------------------------
   验证：
   1) 两名玩家能加入、各自落块（"能正常联机游玩"）；
   2) 攻击先进「待生效」队列，到点才并入攻击条；
   3) 关键：**网络延迟下没有伤害穿透** —— B 的攻击挂到 A 头上 200ms 后，
      A 的消行输入才到服务器（模拟延迟），这记攻击仍然被抵消，不会抬成垃圾；
   4) 抵消量/剩余量统计正确。
   运行：node tools/server/test-online.mjs
   退出码：0 通过 / 1 失败。 */
import { startServer } from "./melee-online-server.mjs";
import { loadFieldRules } from "./field-rules-node.mjs";

const R = loadFieldRules();
let ok = true;
function chk(name, cond, extra){
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if(!cond) ok = false;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jpost = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const jget = (url) => fetch(url).then((r) => r.json());

/* 找一个能把竖直 I 刚好补进第 9 列、第 36~39 行的落点 */
function findSpot(){
  const want = [[9, 36], [9, 37], [9, 38], [9, 39]].map((p) => p.join(",")).sort().join(";");
  for(let rot = 0; rot < 4; rot++)
    for(let x = -4; x < 14; x++)
      for(let y = 20; y < 40; y++){
        const cs = R.occupied("I", rot, x, y);
        if(cs.map((p) => p[0] + "," + p[1]).sort().join(";") === want) return { rot: rot, x: x, y: y };
      }
  return null;
}
function quadBoard(){
  const rows = [];
  for(let r = 0; r < R.TOT; r++){
    if(r === R.TOT - 5) rows.push("L.........");
    else rows.push(r >= R.TOT - 4 ? "LLLLLLLLL." : "..........");
  }
  return rows;
}

const srv = startServer({ port: 0, test: true, seed: 424242 });
const base = "http://127.0.0.1:" + (await srv.start()) + "/";
console.log("[online] 服务器:", base);

let A, B;
try{
  /* ---------- 1) 加入 + 落块 ---------- */
  const j1 = await jpost(base + "join", { name: "甲" });
  const j2 = await jpost(base + "join", { name: "乙" });
  A = Object.assign({ name: "甲" }, j1); B = Object.assign({ name: "乙" }, j2);
  chk("两名玩家加入", !!A.id && !!B.id && A.id !== B.id);
  await sleep(300);
  const s0 = await jget(base + "state?id=" + A.id + "&token=" + A.token);
  chk("快照包含双方场地", s0.you && s0.you.board && s0.others.length === 1 && s0.others[0].name === "乙");
  for(let i = 0; i < 3; i++){ await jpost(base + "input", { id: A.id, token: A.token, acts: ["hard"] }); await sleep(220); }
  for(let i = 0; i < 3; i++){ await jpost(base + "input", { id: B.id, token: B.token, acts: ["hard"] }); await sleep(220); }
  const dbg0 = await jget(base + "debug");
  const pa = dbg0.players.find((p) => p.id === A.id), pb = dbg0.players.find((p) => p.id === B.id);
  chk("双方都能正常落块（联机游玩）", pa.pieces >= 2 && pb.pieces >= 2, "甲=" + pa.pieces + " 乙=" + pb.pieces);

  /* ---------- 2) 攻击先进待生效，到点才进攻击条 ---------- */
  const spot = findSpot();
  chk("找到竖直 I 的补井落点", !!spot, JSON.stringify(spot));
  await sleep(300);                       // 等场地空闲（上一块已出）
  await jpost(base + "debug/preset", { id: A.id, board: quadBoard(), cur: { type: "I", rot: spot.rot, x: spot.x, y: spot.y } });
  await sleep(80);
  await jpost(base + "debug/attack", { from: B.id, to: A.id, rows: 4 });
  await sleep(120);
  let d1 = await jget(base + "debug");
  let a1 = d1.players.find((p) => p.id === A.id);
  chk("攻击先进入「待生效」队列（还没进攻击条）", a1.pending.length === 1 && a1.pending[0].rows === 4 && a1.atk.length === 0,
    JSON.stringify({ pending: a1.pending, atk: a1.atk }));

  /* ---------- 3) 200ms 网络延迟下抵消：不穿透 ---------- */
  await sleep(200);                       // 模拟 A 的消行输入晚了 200ms 才到
  await jpost(base + "input", { id: A.id, token: A.token, acts: ["hard"] });
  await sleep(700);                       // 等输入延迟 + 锁定 + 消行动画
  const d2 = await jget(base + "debug");
  const a2 = d2.players.find((p) => p.id === A.id);
  chk("消行确实发生了（四消）", a2.lines >= 4 && a2.pieces >= pa.pieces + 1, "lines=" + a2.lines + " pieces=" + a2.pieces);
  chk("待生效攻击被消行抵消（没有伤害穿透）", a2.stats.canceled >= 4 && a2.pending.length === 0 && a2.garbage === 0,
    JSON.stringify({ canceled: a2.stats.canceled, pending: a2.pending, garbage: a2.garbage }));
  chk("抵消后没有把 4 行转成新攻击（剩余 0）", a2.stats.sent === pa.stats.sent, "sent " + pa.stats.sent + "→" + a2.stats.sent);

  /* ---------- 4) 对照：不抵消时，攻击 500ms 后进入攻击条 ---------- */
  await jpost(base + "debug/attack", { from: A.id, to: B.id, rows: 2 });
  await sleep(120);
  const b1 = (await jget(base + "debug")).players.find((p) => p.id === B.id);
  chk("对照：攻击仍在待生效", b1.pending.length === 1 && b1.pending[0].rows === 2, JSON.stringify(b1.pending));
  await sleep(520);
  const b2 = (await jget(base + "debug")).players.find((p) => p.id === B.id);
  chk("对照：500ms 后攻击进入攻击条（等待被吃）", b2.pending.length === 0 && b2.atk[b2.atk.length - 1] === 2,
    JSON.stringify({ pending: b2.pending, atk: b2.atk }));
  /* ---------- 5) 乱序网络：A(t=0) 发 4 行、延迟 40ms 到；B(t=10ms) 发 5 行、只延迟 10ms（先到） ----------
     期望：按「生成时间」排序 —— A 的 4 行先结算（进入 B 的待受），B 的 5 行后结算（抵消 4 行，只剩 1 行发出）。
     如果是按到达顺序结算，B 的消行会先于 A 的攻击生效 → 抵消不到 → 伤害穿透。 */
  const SETTLE = 400;
  const jc = await jpost(base + "join", { name: "丙" });
  const jd = await jpost(base + "join", { name: "丁" });
  const C = Object.assign({ name: "丙" }, jc), D = Object.assign({ name: "丁" }, jd);
  await sleep(250);
  const t0 = Date.now();
  /* 丁（B 角色）：生成时间 t0+10ms，请求立刻发出 → 先到服务器 */
  const reqD = jpost(base + "debug/clear", { id: D.id, rows: 5, genTime: t0 + 10 });
  /* 丙（A 角色）：生成时间 t0，请求晚 40ms 才发出 → 后到服务器 */
  const reqC = (async () => { await sleep(40); return jpost(base + "debug/clear", { id: C.id, rows: 4, genTime: t0, to: D.id }); })();
  const [rd, rc] = await Promise.all([reqD, reqC]);
  chk("默认不额外缓冲（reorderMs=0，不增加传输延迟）", rd.reorderMs === 0 && rc.reorderMs === 0, "reorderMs=" + rd.reorderMs);
  chk("两个消行事件都已入队（带生成时间）", rd.ok && rc.ok && rd.seq < rc.seq,
    "到达序号 丁=" + rd.seq + " 丙=" + rc.seq + "（丁先到）");
  await sleep(SETTLE);
  const dd = await jget(base + "debug");
  const c = dd.players.find((p) => p.id === C.id), d = dd.players.find((p) => p.id === D.id);
  chk("迟到波回溯：丁的 5 行抵消了丙的 4 行（canceled ≥ 4）", d.stats.canceled >= 4,
    JSON.stringify({ canceled: d.stats.canceled, pending: d.pending, atk: d.atk }));
  chk("丙的 4 行没有穿透（丁的待受/攻击条/垃圾都为 0）",
    d.pending.length === 0 && d.atk.length === 0 && d.garbage === 0,
    JSON.stringify({ pending: d.pending, atk: d.atk, garbage: d.garbage }));
  chk("丁抵消后只剩 1 行发出（5-4=1）", d.stats.sent >= 1, "sent=" + d.stats.sent);
}finally{
  await srv.close();
}
console.log(ok ? "\n全部通过" : "\n有失败");
process.exit(ok ? 0 : 1);
