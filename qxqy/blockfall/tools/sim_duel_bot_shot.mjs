// 千星沙箱模拟器 · 电脑端 1v1 人机对战六列单挑布局截图（原版结构对照）
// 用法：node qxqy/blockfall/tools/sim_duel_bot_shot.mjs
// 输出：docs/交接/img/qxqy-duel-bot-full.png；_debug/duel-bot/layout.log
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
const OUT_DIR = path.join(cwd, '_debug', 'duel-bot');
const IMG_DIR = path.join(cwd, 'docs', '交接', 'img');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(IMG_DIR, { recursive: true });
const prep = prepareSimSave({ repo: cwd, out: '_debug/duel-bot/sim.save.json', testKeys: false });
const ctl = new SimulatorController(cwd);
async function step(n = 1) { for (let i = 0; i < n; i++) await ctl.play('step', { dt: 1 / 30 }); }
async function clickDesign(x, y) {
  const scale = 900 / 1080;
  await ctl.play('pointer', { type: 'click', x: Math.round(x * scale * 10000) / 10000, y: Math.round((900 - y * scale) * 10000) / 10000 });
}
const lines = [];
try {
  ctl.loadArchive(prep.savePath);
  await ctl.play('start', { playerCount: 1, canvasId: 'pc-16-9', clockMode: 'manual', fps: 30, muteAudio: true });
  await step(4);
  await clickDesign(750, 588);   // 第 7 张：人机对战（困难，DeepSeek-Quad）
  await step(2);
  await clickDesign(960, 838);   // 开始游戏
  await step(4);
  // 走过 3 秒倒计时，等 BOT 出几块
  await step(130);
  const g = await ctl.play('get', {});
  const logs = (g.logs || []).map(l => l.text);
  const started = logs.some(t => t.startsWith('START mode=bot_quad'));
  const snap = await ctl.requestScreenshot();
  fs.writeFileSync(path.join(IMG_DIR, 'qxqy-duel-bot-full.png'), snap.data);
  lines.push(`started=${started} frame=${g.frame} time=${g.time} canvas=${snap.width}x${snap.height}`);
  fs.writeFileSync(path.join(OUT_DIR, 'layout.log'), lines.join('\n'));
  console.log(lines.join('\n'));
  if (!started) process.exitCode = 1;
} catch (e) {
  console.error('DUEL BOT ERROR', e && e.stack || e);
  fs.writeFileSync(path.join(OUT_DIR, 'layout.log'), lines.concat(String(e && e.stack || e)).join('\n'));
  process.exitCode = 2;
} finally {
  try { await step(1); } catch (e) {}
  try { await ctl.play('stop', {}); } catch (e) {}
  await ctl.dispose();
}
