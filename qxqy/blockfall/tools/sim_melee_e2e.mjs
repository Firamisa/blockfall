// 千星沙箱模拟器 · 联机 1v1 双人 E2E（无头、手动时钟、可重复）
// 用法（仓库根目录）：
//   node qxqy/blockfall/tools/sim_melee_e2e.mjs
//   BF_E2E_CANVAS=mobile-19.5-9 node qxqy/blockfall/tools/sim_melee_e2e.mjs   # 手机 1560×720 宽屏版（真触屏分支）
// 依赖：DSH profile 里装好 dsh-plugin-beyond-simulator（路径可用 DSH_PROFILE_DIR 覆盖）。
// 做的事：
//   1. 用 make_sim_save.prepareSimSave(testKeys:true) 生成一份测试存档（模板 guid 对齐真机脚本、
//      临时脚本副本把 K.TEST_NET_KEYS 置 true，只为了用按键造「双消」和「顶出」）；
//   2. SimulatorController 直接起 2 人（pc-16-9，manual 时钟），用真实指针点击菜单卡片/开始按钮；
//   3. 覆盖：准备握手 → 0.8s → 3s 倒计时 → 同时出块 → A 双消 → B 收到 500ms 待生效并 0 消行吃下
//      → 下一块抬 1 行垃圾 → B 面板收到 A 的快照 → A 顶出（判负）/ B 判胜 → 返回大厅 → 再来一局。
// 输出：_debug/melee/e2e.log；docs/交接/img/qxqy-melee-*.png。
// 手机模式输出：_debug/melee-mobile/e2e.log；docs/交接/img/qxqy-melee-mobile-*.png。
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

const CANVAS_ID = process.env.BF_E2E_CANVAS || 'pc-16-9';
const CANVAS = CANVAS_ID === 'mobile-19.5-9'
  ? { w: 1560, h: 720, dir: 'melee-mobile', prefix: 'qxqy-melee-mobile-' }
  : { w: 1600, h: 900, dir: 'melee', prefix: 'qxqy-melee-' };
const OUT_DIR = path.join(cwd, '_debug', CANVAS.dir);
const IMG_DIR = path.join(cwd, 'docs', '交接', 'img');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(IMG_DIR, { recursive: true });
const logLines = [];
function log(...a) {
  const s = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ');
  console.log(s);
  logLines.push(s);
}

const prep = prepareSimSave({ repo: cwd, out: '_debug/' + CANVAS.dir + '/sim.save.json', testKeys: true });
log('prepared test save:', prep.savePath, 'script:', prep.scriptPath);

const ctl = new SimulatorController(cwd);
const checkNames = [];
let fails = 0;
function check(name, cond, extra) {
  checkNames.push(name);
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
async function getState() { return await ctl.play('get', {}); }
async function logs(n) {
  await view(n);
  const g = await getState();
  return (g.logs || []).map(l => l.text);
}
function has(logsArr, pat) { return logsArr.some(t => t.includes(pat)); }
async function clickDesign(x, y) {
  // 设计坐标（左上原点，按 1920 宽基准的调用值）→ 当前画布逻辑宽（宽屏手机 DESIGN_W 会变大）→ pointer 像素（千星左下原点）
  const scale = CANVAS.h / 1080;
  const designW = Math.max(1920, CANVAS.w / scale);
  const ox = (designW - 1920) / 2;
  await ctl.play('pointer', { type: 'click', x: r4((x + ox) * scale), y: r4(CANVAS.h - y * scale) });
}
async function clickLobbyPrimary() {
  // 手机端大厅的「准备 / 取消准备」按钮在 V.layoutOverlayForMode 里放大并上移；
  // 这里的 x 是相对 1920 基准（clickDesign 会自动加宽屏 OX）。
  if (CANVAS_ID === 'mobile-19.5-9') await clickDesign(840, 673);
  // 电脑端 1v1 已切到原版六列单挑布局：自己的场地居中点在 x≈490（旧单舞台 960），
  // 大厅主按钮中心 = BX + (480-302)/2 + 70 = 409。
  else await clickDesign(409, 709);
}
async function key(name) { await ctl.play('key', { key: name }); }
async function shot(name) {
  const s = await ctl.requestScreenshot();
  const outName = CANVAS.prefix + name.slice('qxqy-melee-'.length);
  fs.writeFileSync(path.join(IMG_DIR, outName), s.data);
  log(`shot ${outName} ${s.width}x${s.height} view=${currentView}`);
}

try {
  ctl.loadArchive(prep.savePath);
  const st = await ctl.play('start', { playerCount: 2, canvasId: CANVAS_ID, clockMode: 'manual', fps: 30, muteAudio: true });
  log('started players', st.playerCount, 'view', st.viewPlayerIndex, 'clock', st.clockMode, 'fps', st.fps, 'canvas', st.canvasId, st.canvasWidth + 'x' + st.canvasHeight);
  await step(4);

  // ---------- 1. 开局 / token 唯一性 ----------
  let logs1 = await logs(1);
  let logs2 = await logs(2);
  check('模拟器：两个客户端 OnStart 完成（READY）', has(logs1, 'READY over=') && has(logs2, 'READY over='));
  check('模拟器：模板全部命中（IMG/TXT/KEYHINT/CURSOR ok）',
    ['IMG', 'TXT', 'KEYHINT', 'CURSOR'].every(k => logs1.some(t => t.startsWith('PREFAB ' + k) && t.endsWith(' ok'))));
  const tok1 = (logs1.find(t => t.startsWith('NET token=')) || '').slice(10);
  const tok2 = (logs2.find(t => t.startsWith('NET token=')) || '').slice(10);
  check('模拟器：两名客户端的联机 token 不相同', tok1.length > 8 && tok2.length > 8 && tok1 !== tok2, [tok1, tok2]);
  check('模拟器：两人初始各有第一块', has(logs1, 'SPAWN ') && has(logs2, 'SPAWN '));

  // ---------- 2. P1 选联机卡片（截图）→ 进入大厅（场地+场中准备按钮）→ 准备 ----------
  await view(1);
  await clickDesign(750, 684);   // 第 9 张联机 1v1 卡片（最后一行左半）中心
  await step(2);
  await shot('qxqy-melee-menu.png');
  await clickDesign(960, 838);   // 「进入联机」按钮
  await step(4);
  logs1 = await logs(1);
  check('P1：点「联机对战（1v1）」卡片 +「进入联机」→ 进入大厅并显示场地（NET LOBBY enter）',
    has(logs1, 'NET LOBBY enter') && !logs1.some(t => t.startsWith('NET READY sent')), logs1.slice(-8));
  await shot('qxqy-melee-lobby.png');
  await clickLobbyPrimary();   // 场地中间遮罩主按钮「准备」
  await step(4);
  logs1 = await logs(1);
  check('P1：点场地中间的「准备」→ 发出准备信号', has(logs1, 'NET READY sent token=' + tok1), logs1.slice(-8));
  await shot('qxqy-melee-lobby-ready.png');

  // ---------- 3. P2 也进大厅并准备 → 自动开局 ----------
  await view(2);
  await clickDesign(750, 684);
  await step(2);
  await clickDesign(960, 838);
  await step(4);
  logs2 = await logs(2);
  check('P2：点「进入联机」→ 进入大厅（场地显示）', has(logs2, 'NET LOBBY enter'), logs2.slice(-8));
  await clickLobbyPrimary();   // 场中「准备」
  await step(4);
  logs2 = await logs(2);
  check('P2：点场地中间的「准备」→ 发出准备信号', has(logs2, 'NET READY sent token=' + tok2), logs2.slice(-8));
  check('P2：收到 P1 的 R → 进入开局缓冲', has(logs2, 'NET PEER READY ' + tok1));

  await step(10);
  for (let i = 0; i < 40; i += 4) {
    logs1 = await logs(1); logs2 = await logs(2);
    if (has(logs1, 'NET MATCH START') && has(logs2, 'NET MATCH START')) break;
    await step(4);
  }
  logs1 = await logs(1); logs2 = await logs(2);
  check('P1：双方 R 收到 → 缓冲后 NET MATCH START', has(logs1, 'NET BOTH READY opponent=' + tok2) && has(logs1, 'NET MATCH START opponent=' + tok2), logs1.slice(-12));
  check('P2：双方 R 收到 → 缓冲后 NET MATCH START', has(logs2, 'NET BOTH READY opponent=' + tok1) && has(logs2, 'NET MATCH START opponent=' + tok1), logs2.slice(-12));
  for (let i = 0; i < 140; i += 5) {
    await step(5);
    logs1 = await logs(1); logs2 = await logs(2);
    if (has(logs1, 'COUNTDOWN done') && has(logs2, 'COUNTDOWN done')) break;
  }
  check('两人倒计时都结束（COUNTDOWN done）', has(logs1, 'COUNTDOWN done') && has(logs2, 'COUNTDOWN done'));
  check('两人倒计时结束后都有第一块（SPAWN）', has(logs1, 'SPAWN ') && has(logs2, 'SPAWN '));

  await step(10);
  logs2 = await logs(2);
  check('P2：收到 P1 的状态快照（NET SNAP）', logs2.some(t => t.startsWith('NET SNAP from=' + tok1)), logs2.slice(-15));
  await view(2); await shot('qxqy-melee-1v1-start.png');

  // ---------- 4. P1 消双行 → 攻击 1 行发给 P2 ----------
  await view(1);
  await key('KeyboardCraftspersonKey43Down');   // 测试钩子：铺好下方两行 + 竖直 I
  await step(1);
  await key('KeyboardJumpKeyDown');             // 硬降 → 消 2 行 → 攻击 1 行
  await step(3);
  logs1 = await logs(1);
  check('P1：消双行（CLEAR 2 DOUBLE）', has(logs1, 'CLEAR 2 DOUBLE'), logs1.slice(-12));
  check('P1：攻击 1 行以 A|me|opp 发出', has(logs1, 'NET ATK +1 → ' + tok2), logs1.slice(-8));

  await step(3);
  logs2 = await logs(2);
  check('P2：收到来击 HIT 1（500ms 待生效）', has(logs2, 'HIT 1 from=' + tok1), logs2.slice(-20));
  for (let i = 0; i < 12; i++) {
    if (logs2.some(t => t.startsWith('NET SNAP from=' + tok1) && t.includes('lines=2'))) break;
    await step(3);
    logs2 = await logs(2);
  }
  check('P2：收到 P1 清行后的快照（lines=2）', logs2.some(t => t.startsWith('NET SNAP from=' + tok1) && t.includes('lines=2')),
    logs2.filter(t => t.startsWith('NET SNAP')));
  let atkBarSeen = false;
  for (let i = 0; i < 8; i++) {
    logs1 = await logs(1);
    atkBarSeen = logs1.some(t => t.startsWith('NET SNAP ATK from=' + tok2)
      && (t.includes('staged=1') || t.includes('queue=1')));
    if (atkBarSeen) break;
    await step(2);
  }
  check('P1：P2 快照带回“待受攻击”（NET SNAP ATK … staged/queue=1）→ 对手面板小攻击条会画出来',
    atkBarSeen, logs1.slice(-15));
  await view(2);
  await shot('qxqy-melee-1v1-hit.png');

  // 等 500ms 后再硬降：0 消行 → 吃下 1 行 → 下一块抬 1 行垃圾
  await step(16);
  logs2 = await logs(2);
  await key('KeyboardJumpKeyDown');
  await step(3);
  logs2 = await logs(2);
  check('P2：0 消行吃下来击 → EAT 1（待抬 1）', has(logs2, 'EAT 1 pending=1'), logs2.slice(-20));
  await step(8);
  logs2 = await logs(2);
  check('P2：下一块出块前抬起 1 行垃圾（GARBAGE +1）', has(logs2, 'GARBAGE +1'), logs2.slice(-20));

  // ---------- 5. P1 顶出 → P2 判胜 ----------
  await view(1);
  await key('KeyboardCraftspersonKey42Down');   // 测试钩子：堵住顶部两行
  await step(1);
  await key('KeyboardJumpKeyDown');             // 落锁后下一块生成失败 → 顶出
  for (let i = 0; i < 30; i += 3) {
    await step(3);
    logs1 = await logs(1);
    if (has(logs1, 'NET SELF OUT')) break;
  }
  logs1 = await logs(1);
  check('P1：自己顶出 → 发 O 出局并判负', has(logs1, 'NET SELF OUT → lose') && has(logs1, 'NET MATCH END result=lose place=2'), logs1.slice(-15));
  await step(4);
  logs2 = await logs(2);
  check('P2：收到 P1 的 O → 判胜（result=win place=1）', has(logs2, 'NET OPP OUT → WIN') && has(logs2, 'NET MATCH END result=win place=1'), logs2.slice(-15));

  await step(4);
  logs1 = await logs(1); logs2 = await logs(2);
  check('胜场：判负的 P1 不加（wins=0），赢家 P2 +1（wins=1）',
    has(logs1, 'NET MATCH END result=lose place=2 wins=0') && has(logs2, 'NET MATCH END result=win place=1 wins=1'),
    [logs1.filter(t => t.startsWith('NET MATCH END')), logs2.filter(t => t.startsWith('NET MATCH END'))]);
  await step(4);
  logs1 = await logs(1);
  check('胜场：P2 结束时补发快照 wins=1 → P1 的对手面板下方同步为 1',
    logs1.some(t => t.startsWith('NET SNAP from=' + tok2) && t.includes('wins=1')), logs1.slice(-12));

  logs2 = await logs(2);
  check('对局结束：两边不再停在结算遮罩，自动回大厅（auto-return + 第二次 NET LOBBY enter）',
    logs1.includes('NET auto-return to lobby') && logs1.filter(t => t === 'NET LOBBY enter').length >= 2
    && logs2.includes('NET auto-return to lobby') && logs2.filter(t => t === 'NET LOBBY enter').length >= 2,
    logs1.slice(-10));

  await step(12);   // 等两边大厅快照交换：对手面板清成空场（截图更干净）
  await view(2); await step(4); await shot('qxqy-melee-after-win.png');
  await view(1); await step(4); await shot('qxqy-melee-after-lose.png');

  const s1 = (await logs(1)).filter(t => t.includes('SETTLE send kind=0'));
  const s2 = (await logs(2)).filter(t => t.includes('SETTLE send kind=0'));
  check('双方本局各发一次 BF_Settle(记录胜场)', s1.length >= 1 && s2.length >= 1, [s1.length, s2.length]);
  const s1Last = s1[s1.length - 1] || '', s2Last = s2[s2.length - 1] || '';
  const settleNums = t => ((t.split('|')[1] || '').trim().split(',').map(Number));
  check('BF_Settle 第 6 参数（胜场）分别正确：P1 负=0，P2 胜=1',
    settleNums(s1Last)[5] === 0 && settleNums(s2Last)[5] === 1, [s1Last, s2Last]);

  // ---------- 6. 对局结束已自动回大厅：直接点场中「准备」开第二局 ----------
  await view(1); logs1 = await logs(1);
  const readyN1 = logs1.filter(t => t.includes('NET READY sent token=' + tok1)).length;
  const startN1 = logs1.filter(t => t.startsWith('NET MATCH START')).length;
  await clickLobbyPrimary(); await step(4);   // 自动回大厅后，场中就是「准备」
  logs1 = await logs(1);
  check('重赛：P1 不用先回菜单，直接点场中「准备」→ 再次发出准备信号',
    logs1.filter(t => t.includes('NET READY sent token=' + tok1)).length === readyN1 + 1, logs1.slice(-8));
  await view(2); logs2 = await logs(2);
  const readyN2 = logs2.filter(t => t.includes('NET READY sent token=' + tok2)).length;
  const startN2 = logs2.filter(t => t.startsWith('NET MATCH START')).length;
  await clickLobbyPrimary(); await step(4);   // 大厅中间的「准备」
  logs2 = await logs(2);
  check('重赛：P2 也不用先回菜单，直接点场中「准备」→ 再次准备',
    logs2.filter(t => t.includes('NET READY sent token=' + tok2)).length === readyN2 + 1, logs2.slice(-8));
  for (let i = 0; i < 80; i += 4) {
    logs1 = await logs(1); logs2 = await logs(2);
    if (logs1.filter(t => t.startsWith('NET MATCH START')).length > startN1
      && logs2.filter(t => t.startsWith('NET MATCH START')).length > startN2) break;
    await step(4);
  }
  check('重赛：第二局握手成功并开局（双方各自收到对端 R）',
    logs1.filter(t => t.startsWith('NET MATCH START')).length === startN1 + 1
    && logs2.filter(t => t.startsWith('NET MATCH START')).length === startN2 + 1, logs1.slice(-8));

  log(`\nE2E 断言：${checkNames.length - fails}/${checkNames.length} 通过`);
  fs.writeFileSync(path.join(OUT_DIR, 'e2e.log'), logLines.join('\n'));
  if (fails > 0) process.exitCode = 1;
} catch (e) {
  log('E2E ERROR: ' + (e && e.stack || e));
  fs.writeFileSync(path.join(OUT_DIR, 'e2e.log'), logLines.join('\n'));
  process.exitCode = 2;
} finally {
  try { await step(1); } catch (e) {}
  try { await ctl.play('stop', {}); } catch (e) {}
  await ctl.dispose();
}
