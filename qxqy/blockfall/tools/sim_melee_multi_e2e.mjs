// 千星沙箱模拟器 · 4 人联机混战 E2E（无头、手动时钟、真实指针/按键）
// 用法（仓库根目录）：
//   node qxqy/blockfall/tools/sim_melee_multi_e2e.mjs
// 覆盖：
//   · 4 人在菜单点「联机混战（3~8 人）」→ 场地大厅（3 块对手面板）→ 全员准备 → 0.8s 缓冲 → 3s 倒计时；
//   · 每块面板通过 5Hz 广播快照看到不同对手的棋盘/当前块/HOLD/NEXT/数据；
//   · 消行攻击随机打给一名存活对手，接收端出现 500ms 待生效来击；
//   · 依次顶出 P1/P2/P3 → 名次 4/3/2，最后存活的 P4 判胜（胜场+1）→ 全员自动回大厅保留名次；
// 输出：_debug/melee-multi/e2e.log；docs/交接/img/qxqy-melee-multi-*.png。
import './sim_hooks.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepareSimSave, REPO_ROOT } from './make_sim_save.mjs';

const cwd = REPO_ROOT;
const profileDir = process.env.DSH_PROFILE_DIR
  || path.join(process.env.USERPROFILE || 'C:/Users/Firamisa', '.dsh', 'profiles', 'desktop');
const controllerPath = path.join(profileDir, 'node_modules', 'dsh-plugin-beyond-simulator', 'dsh-plugin', 'dist', 'index.js');
const { SimulatorController } = await import(pathToFileURL(controllerPath).href);
const OUT_DIR = path.join(cwd, '_debug', 'melee-multi');
const IMG_DIR = path.join(cwd, 'docs', '交接', 'img');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(IMG_DIR, { recursive: true });
const logLines = [];
function log(...a) {
  const s = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ');
  console.log(s);
  logLines.push(s);
}

const prep = prepareSimSave({ repo: cwd, out: '_debug/melee-multi/sim.save.json', testKeys: true });
log('prepared test save:', prep.savePath, 'script:', prep.scriptPath);
const ctl = new SimulatorController(cwd);
let fails = 0;
let checks = 0;
function check(name, cond, extra) {
  checks++;
  if (!cond) { fails++; log('FAIL ' + name + (extra !== undefined ? '  [' + JSON.stringify(extra) + ']' : '')); }
  else log('ok   ' + name);
}
const r4 = x => Math.round(x * 10000) / 10000;
let currentView = 1;
async function view(n) {
  if (currentView === n) return;
  await ctl.play('view', { playerIndex: n });
  currentView = n;
}
async function step(n = 1, dt = 1 / 30) {
  for (let i = 0; i < n; i++) await ctl.play('step', { dt });
}
async function logs(n) {
  await view(n);
  const g = await ctl.play('get', {});
  return (g.logs || []).map(l => l.text);
}
function has(arr, pat) { return arr.some(t => t.includes(pat)); }
async function clickDesign(x, y) {
  // 1920×1080 设计坐标（左上原点）→ 画布像素（左下原点）
  const scale = 900 / 1080;
  await ctl.play('pointer', { type: 'click', x: r4(x * scale), y: r4(900 - y * scale) });
}
// 混战把自己的主舞台整体左移：主按钮在「自己的场地」中间（不是居中时的 879）
async function clickLobbyPrimary() { await clickDesign(425, 709); }
async function key(name) { await ctl.play('key', { key: name }); }
async function shot(name) {
  const s = await ctl.requestScreenshot();
  fs.writeFileSync(path.join(IMG_DIR, name), s.data);
  log(`shot ${name} ${s.width}x${s.height} view=${currentView}`);
}
async function until(fn, maxFrames = 150, chunk = 3) {
  let left = maxFrames;
  while (left > 0) {
    if (await fn()) return true;
    await step(chunk);
    left -= chunk;
  }
  return await fn();
}

try {
  ctl.loadArchive(prep.savePath);
  const st = await ctl.play('start', { playerCount: 4, canvasId: 'pc-16-9', clockMode: 'manual', fps: 30, muteAudio: true });
  log('started players', st.playerCount, 'view', st.viewPlayerIndex, 'clock', st.clockMode, 'fps', st.fps, 'canvas', st.canvasId, st.canvasWidth + 'x' + st.canvasHeight);
  await step(4);

  // ---------- 1. 四端 OnStart / token 唯一 ----------
  const tokens = {};
  const allLogs = {};
  for (let i = 1; i <= 4; i++) {
    const ls = await logs(i);
    allLogs[i] = ls;
    tokens[i] = (ls.find(t => t.startsWith('NET token=')) || '').slice(10);
  }
  log('tokens', tokens);
  check('4 个客户端都完成 OnStart（READY）', [1, 2, 3, 4].every(i => has(allLogs[i], 'READY over=')));
  check('4 个客户端的联机 token 两两不同', new Set(Object.values(tokens)).size === 4 && Object.values(tokens).every(t => t.length > 8));
  check('4 人初始各有第一块（SPAWN）', [1, 2, 3, 4].every(i => has(allLogs[i], 'SPAWN ')));

  // ---------- 2. 四人依次进入「联机混战」大厅 ----------
  for (let i = 1; i <= 4; i++) {
    await view(i);
    await clickDesign(1170, 684);   // 第 10 张卡片：联机混战（3~8 人）
    await step(2);
    await clickDesign(960, 838);    // 进入联机
    await step(4);
    const ls = await logs(i);
    allLogs[i] = ls;
    check(`P${i}：点「联机混战（3~8 人）」+「进入联机」→ 混战大厅（mode=melee）`,
      has(ls, 'NET LOBBY enter mode=melee'), ls.slice(-6));
  }
  // 等 5Hz 快照互相发现（0.2s=6 帧一次，多等几轮）
  await step(30);
  let seenPeersOk = true;
  for (let i = 1; i <= 4; i++) {
    const ls = await logs(i);
    const seen = new Set();
    for (const t of ls) {
      const m = t.match(/^NET SNAP from=(\S+)/);
      if (m) seen.add(m[1]);
    }
    const others = [1, 2, 3, 4].filter(j => j !== i).map(j => tokens[j]);
    if (!others.every(t => seen.has(t))) seenPeersOk = false;
  }
  check('混战大厅：每个客户端都通过快照发现了另外 3 名玩家（3 块对手面板）', seenPeersOk);
  await view(1); await shot('qxqy-melee-multi-lobby.png');

  // ---------- 3. 全员准备 → 全员就绪才进入 0.8s 缓冲 ----------
  for (let i = 1; i <= 4; i++) {
    await view(i);
    await clickLobbyPrimary();
    await step(4);
    const ls = await logs(i);
    allLogs[i] = ls;
    check(`P${i}：点场中「准备」→ 发出 R 准备信号`, has(ls, 'NET READY sent token=' + tokens[i]), ls.slice(-6));
    if (i === 3) {
      const ls1 = await logs(1);
      check('混战大厅：只有 3 人准备（还差 P4）时 P1 不进入开局缓冲',
        !has(ls1, 'NET ALL READY'), ls1.slice(-5));
      await view(4);   // 回到尚未准备的 P4 视角继续循环
    }
  }
  const allStarted = await until(async () => {
    for (let i = 1; i <= 4; i++) if (!has(await logs(i), 'NET MATCH START melee players=4 peers=3')) return false;
    return true;
  }, 120, 4);
  check('混战开局：4 人都收到全员准备 → 0.8s 缓冲 → NET MATCH START melee players=4 peers=3', allStarted);
  if (!allStarted) {
    for (let i = 1; i <= 4; i++) log('P' + i + ' tail', (await logs(i)).slice(-8));
  }
  // 走完 3 秒倒计时
  const cdDone = await until(async () => {
    for (let i = 1; i <= 4; i++) if (!has(await logs(i), 'COUNTDOWN done')) return false;
    return true;
  }, 150, 4);
  check('混战倒计时：4 人都走完 3 秒并出第一块', cdDone);

  // ---------- 4. 布局截图 + 快照中各对手不同数据 ----------
  await step(14);
  for (let i = 1; i <= 4; i++) {
    const ls = await logs(i);
    const snapCount = new Set();
    for (const t of ls) {
      const m = t.match(/^NET SNAP from=(\S+)/);
      if (m && m[1] !== tokens[i]) snapCount.add(m[1]);
    }
    check(`P${i}：对局中收到另外 3 名对手的状态快照（各自面板有数据）`, snapCount.size >= 3, [...snapCount]);
  }
  await view(2); await step(2); await shot('qxqy-melee-multi-4p.png');
  await view(4); await step(2); await shot('qxqy-melee-multi-4p-view4.png');

  // ---------- 4b. 对手 HOLD / NEXT 预览（P1 暂存一次，P2 的对手 1 面板应显示其 HOLD） ----------
  await view(1);
  await key('KeyboardCraftspersonKey21Down');   // 默认预设「左手移动」的暂存键
  await step(14);
  await view(2); await step(4); await shot('qxqy-melee-multi-hold.png');

  // ---------- 5. P1 双消 → 随机打给一名存活对手；接收端 500ms 待生效 ----------
  await view(1);
  await key('KeyboardCraftspersonKey43Down');
  await step(1);
  await key('KeyboardJumpKeyDown');
  await step(3);
  let l1 = await logs(1);
  check('P1：先消双行（CLEAR 2 DOUBLE）', has(l1, 'CLEAR 2 DOUBLE'), l1.slice(-12));
  const atkMsg = l1.filter(t => /^NET ATK \+1 → /.test(t)).pop() || '';
  const targetTok = atkMsg.split('→').pop().trim();
  const targetIdx = [1, 2, 3, 4].find(i => tokens[i] === targetTok);
  check('混战攻击：P1 的 1 行攻击随机指向一名存活对手（不是自己）',
    targetIdx !== undefined && targetIdx !== 1, { atkMsg, targetIdx });
  if (targetIdx !== undefined) {
    for (let k = 0; k < 8; k++) {
      await step(2);
      const lt = await logs(targetIdx);
      if (has(lt, 'HIT 1 from=' + tokens[1])) break;
    }
    const lt = await logs(targetIdx);
    check(`P${targetIdx}：收到来自 P1 的 500ms 待生效来击（HIT 1 from=<P1>）`,
      has(lt, 'HIT 1 from=' + tokens[1]), lt.slice(-12));
    await view(targetIdx); await shot('qxqy-melee-multi-hit.png');
  }

  // ---------- 6. P1/P2/P3 依次顶出 → 名次 4/3/2，P4 最后存活获胜 ----------
  const places = {};
  for (const i of [1, 2, 3]) {
    await view(i);
    await key('KeyboardCraftspersonKey42Down');
    await step(1);
    await key('KeyboardJumpKeyDown');
    await until(async () => has(await logs(i), 'NET SELF OUT → place='), 45, 3);
    await step(6);
    const ls = await logs(i);
    const m = ls.filter(t => t.startsWith('NET SELF OUT → place=')).pop() || '';
    places[i] = parseInt(m.split('=').pop(), 10) || 0;
    check(`P${i}：自己顶出 → 发出 O|token|名次（place=${places[i]}），不提前结算`,
      places[i] === 5 - i, m);
    await step(4);
  }
  const p4Won = await until(async () => {
    const ls = await logs(4);
    return has(ls, 'NET MATCH END result=win place=1');
  }, 60, 3);
  const l4 = await logs(4);
  check('P4：最后存活 → NET MELEE LAST SURVIVOR → WIN / result=win place=1 wins=1',
    p4Won && has(l4, 'NET MELEE LAST SURVIVOR → WIN') && has(l4, 'NET MATCH END result=win place=1 wins=1'),
    l4.filter(t => t.startsWith('NET MATCH END') || t.includes('LAST SURVIVOR')).slice(-5));
  await step(8);
  const expectLast = { 1: { p: 4, r: 'lose' }, 2: { p: 3, r: 'lose' }, 3: { p: 2, r: 'lose' }, 4: { p: 1, r: 'win' } };
  let ranksOk = true, lobbyOk = true;
  for (let i = 1; i <= 4; i++) {
    const ls = await logs(i);
    if (!has(ls, `NET MATCH END result=${expectLast[i].r} place=${expectLast[i].p}`)) ranksOk = false;
    if (!has(ls, 'NET auto-return to lobby')) lobbyOk = false;
  }
  check('混战结算：P1/P2/P3/P4 名次分别为 4/3/2/1，胜负正确且每人只结算一次', ranksOk);
  check('混战结算：四人都自动回大厅（保留最终面板与名次）', lobbyOk);
  const l4b = await logs(4);
  check('混战胜者：P4 的胜场 +1（BF_Settle 第 6 参数=1）；P1 负者不加（=0）',
    l4b.some(t => t.includes('SETTLE send kind=0')
      && Number(((t.split('|')[1] || '').trim().split(','))[5]) === 1)
      && (await logs(1)).some(t => t.includes('SETTLE send kind=0')
        && Number(((t.split('|')[1] || '').trim().split(','))[5]) === 0));
  await view(4); await shot('qxqy-melee-multi-after-win.png');
  await view(1); await shot('qxqy-melee-multi-after-lose.png');

  log(`\nE2E MULTI 断言：${checks - fails}/${checks} 通过`);
  fs.writeFileSync(path.join(OUT_DIR, 'e2e.log'), logLines.join('\n'));
  if (fails > 0) process.exitCode = 1;
} catch (e) {
  log('E2E MULTI ERROR: ' + (e && e.stack || e));
  fs.writeFileSync(path.join(OUT_DIR, 'e2e.log'), logLines.join('\n'));
  process.exitCode = 2;
} finally {
  try { await step(1); } catch (e) {}
  try { await ctl.play('stop', {}); } catch (e) {}
  await ctl.dispose();
}
