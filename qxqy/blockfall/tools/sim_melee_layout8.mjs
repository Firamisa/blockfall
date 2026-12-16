// 千星沙箱模拟器 · 8 人混战大厅布局截图（7 块对手面板；验证实际渲染，不只几何回归）
// 用法：node qxqy/blockfall/tools/sim_melee_layout8.mjs
// 输出：docs/交接/img/qxqy-melee-multi-8p-lobby.png + _debug/melee-multi8/layout.log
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
const OUT_DIR = path.join(cwd, '_debug', 'melee-multi8');
const IMG_DIR = path.join(cwd, 'docs', '交接', 'img');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(IMG_DIR, { recursive: true });
const logLines = [];
function log(...a) { const s = a.join(' '); console.log(s); logLines.push(s); }
const prep = prepareSimSave({ repo: cwd, out: '_debug/melee-multi8/sim.save.json', testKeys: false });
log('prepared', prep.savePath);
const ctl = new SimulatorController(cwd);
let currentView = 1;
async function view(n) { if (currentView !== n) { await ctl.play('view', { playerIndex: n }); currentView = n; } }
async function step(n = 1) { for (let i = 0; i < n; i++) await ctl.play('step', { dt: 1 / 30 }); }
async function logs(n) { await view(n); return ((await ctl.play('get', {})).logs || []).map(l => l.text); }
async function clickDesign(x, y) {
  const scale = 900 / 1080;
  await ctl.play('pointer', { type: 'click', x: Math.round(x * scale * 10000) / 10000, y: Math.round((900 - y * scale) * 10000) / 10000 });
}
try {
  ctl.loadArchive(prep.savePath);
  await ctl.play('start', { playerCount: 8, canvasId: 'pc-16-9', clockMode: 'manual', fps: 30, muteAudio: true });
  await step(4);
  let entered = 0;
  for (let i = 1; i <= 8; i++) {
    await view(i);
    await clickDesign(1170, 684);
    await step(2);
    await clickDesign(960, 838);
    await step(3);
    const ls = await logs(i);
    if (ls.some(t => t.includes('NET LOBBY enter mode=melee'))) entered++;
  }
  await step(42);   // 1.4s：足够 5Hz 快照交换两三轮
  let seen = 0;
  const tokens = {};
  const seenSets = {};
  for (let i = 1; i <= 8; i++) {
    const ls = await logs(i);
    tokens[i] = (ls.find(t => t.startsWith('NET token=')) || '').slice(10);
    const s = new Set();
    for (const t of ls) { const m = t.match(/^NET SNAP from=(\S+)/); if (m) s.add(m[1]); }
    seenSets[i] = s;
  }
  for (let i = 1; i <= 8; i++) {
    const expects = [1, 2, 3, 4, 5, 6, 7, 8].filter(j => j !== i).map(j => tokens[j]);
    if (expects.every(t => seenSets[i].has(t))) seen++;
  }
  await view(1); await step(2);
  const shot = await ctl.requestScreenshot();
  const out = path.join(IMG_DIR, 'qxqy-melee-multi-8p-lobby.png');
  fs.writeFileSync(out, shot.data);
  log(`8 players entered lobby: ${entered}/8; all see 7 peers via S: ${seen}/8; shot=${path.relative(cwd, out)} ${shot.width}x${shot.height}`);
  fs.writeFileSync(path.join(OUT_DIR, 'layout.log'), logLines.join('\n'));
  if (entered !== 8 || seen !== 8) process.exitCode = 1;
} catch (e) {
  log('LAYOUT8 ERROR: ' + (e && e.stack || e));
  fs.writeFileSync(path.join(OUT_DIR, 'layout.log'), logLines.join('\n'));
  process.exitCode = 2;
} finally {
  try { await step(1); } catch (e) {}
  try { await ctl.play('stop', {}); } catch (e) {}
  await ctl.dispose();
}
