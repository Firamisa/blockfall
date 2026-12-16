// 让「千星沙箱模拟器」能跑当前真机脚本的存档生成器。
//
// 背景：仓库里的 blockfall.save.json 是 12-12 的旧工程（客户端模板 guid 还是模拟器的旧号，
// 脚本指向 game.lua 规则层），直接加载跑不出界面。真机脚本现在用的模板索引是
// 1073741852(图片)/1073741850(文本)/1073741856(按键提示)/1073741854(光标检测区域)。
// 这个工具从旧存档派生出模拟器可用的副本，**不改原存档**：
//   1. 客户端模板清单：imageWithoutFill → 1073741852，T_Text → 1073741850，
//      从服务端资产里克隆 按键提示/光标检测区域 两个模板 → 1073741856 / 1073741854；
//   2. 脚本 path 指向 blockfall-real.lua（装配后的完整脚本）；
//   3. 生成一份模拟器专用脚本副本：去掉 `c.imageType = Enum.ImageType.Stretch`
//      （模拟器 2.4.2 的 Lua 运行时会拒绝写这个字段，导致 V.RECT 的 pcall 中途退出、
//       后面的 imageColor/SetVisible 全不生效 → 画面全白；真机脚本保留原行不动）。
//
// 用法（仓库根目录）：
//   node qxqy/blockfall/tools/make_sim_save.mjs
//   → 写出 _debug/melee/sim.save.json + _debug/melee/blockfall-sim.lua
// 模拟器里打开 _debug/melee/sim.save.json 即可试玩（不含联机测试键）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BLOCKFALL_DIR = path.resolve(HERE, '..');
export const REPO_ROOT = path.resolve(BLOCKFALL_DIR, '..', '..');

function all(n, out = []) {
  if (!n) return out;
  out.push(n);
  for (const c of n.children || []) all(c, out);
  return out;
}

/**
 * @param {{repo?: string, out?: string, testKeys?: boolean}} opts
 *   out 相对于仓库根目录；testKeys=true 时脚本副本把 K.TEST_NET_KEYS 置 true（只有 E2E 用）。
 * @returns {{savePath: string, scriptPath: string, outAbs: string}}
 */
export function prepareSimSave(opts = {}) {
  const repo = opts.repo || REPO_ROOT;
  const outRel = (opts.out || '_debug/melee/sim.save.json').replaceAll('\\', '/');
  const outAbs = path.resolve(repo, outRel);
  const outDir = path.dirname(outAbs);
  fs.mkdirSync(outDir, { recursive: true });

  const srcSave = path.join(BLOCKFALL_DIR, 'blockfall.save.json');
  const j = JSON.parse(fs.readFileSync(srcSave, 'utf8'));
  const client = j.assets.client.root;
  const srvAll = all(j.assets.server.root);
  const findKind = k => srvAll.find(n => n.kind === k);

  client.children = client.children.filter(c => !['__sim_khint', '__sim_cursor'].includes(c.id));
  const kh = structuredClone(findKind('keyhint'));
  const cu = structuredClone(findKind('cursor'));
  if (!kh || !cu) throw new Error('原存档服务端资产里找不到 keyhint/cursor 模板（结构变了？）');
  kh.id = '__sim_khint'; kh.name = '按键提示（模拟器模板）'; kh.guid = 1073741856; kh.children = [];
  cu.id = '__sim_cursor'; cu.name = '光标检测区域（模拟器模板）'; cu.guid = 1073741854; cu.children = [];
  client.children.push(kh, cu);
  const imgTpl = client.children.find(c => c.id === 'n7');
  const txtTpl = client.children.find(c => c.id === 'n12');
  if (!imgTpl || !txtTpl) throw new Error('原存档客户端模板里找不到 n7(imageWithoutFill) / n12(T_Text)');
  imgTpl.guid = 1073741852;
  txtTpl.guid = 1073741850;

  // 模拟器脚本副本（去掉 imageType 行；可选打开联机测试键）
  let src = fs.readFileSync(path.join(BLOCKFALL_DIR, 'blockfall-real.lua'), 'utf8');
  const before = src;
  src = src.split('\n').filter(l => !l.includes('c.imageType = Enum.ImageType.Stretch')).join('\n');
  if (src === before) console.warn('[make_sim_save] 警告：脚本里没找到 imageType 行（可能已经修过/改名）');
  if (opts.testKeys) {
    if (!src.includes('K.TEST_NET_KEYS = false')) throw new Error('找不到 K.TEST_NET_KEYS = false');
    src = src.replace('K.TEST_NET_KEYS = false', 'K.TEST_NET_KEYS = true');
  }
  const scriptName = opts.testKeys ? 'blockfall-simtest.lua' : 'blockfall-sim.lua';
  const scriptAbs = path.join(outDir, scriptName);
  fs.writeFileSync(scriptAbs, src);
  const scriptRelToRepo = path.relative(repo, scriptAbs).replaceAll('\\', '/');

  const scripts = j.assets.scripts;
  if (!scripts || !scripts.length) throw new Error('原存档没有脚本条目');
  scripts[0].path = scriptRelToRepo;
  scripts[0].source = '';

  // 模拟器「服务端逻辑」等价于官方中继节点图：BF_Atk → BF_Hit 广播给 AllPlayers。
  // 本轮协议给 BF_Atk 增加了第 3 个字符串参数 target（目标接收方 token），模拟器中继也透传它。
  for (const r of (j.serverLogic && j.serverLogic.rules) || []) {
    for (const a of r.actions || []) {
      if (a.kind === 'sendClientScriptSignal' && Array.isArray(a.params)) {
        a.params = [{ fromSignalParam: 0 }, { fromSignalParam: 1 }, { fromSignalParam: 2 }];
      }
    }
  }

  fs.writeFileSync(outAbs, JSON.stringify(j));
  return { savePath: outRel, scriptPath: scriptRelToRepo, outAbs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = prepareSimSave({ testKeys: process.argv.includes('--test-keys') });
  console.log('已写出模拟器存档：' + r.savePath);
  console.log('脚本：' + r.scriptPath);
}
