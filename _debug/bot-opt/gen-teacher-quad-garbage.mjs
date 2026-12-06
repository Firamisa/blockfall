/* 用当前 DeepSeek-Quad 当 teacher，在「单人固定垃圾」环境里生成 policy 训练数据。
   用法：node _debug/bot-opt/gen-teacher-quad-garbage.mjs <out> [seedFrom] [seedTo] [maxPieces]
   输出格式同 teacher-policy-*.jsonl：{sid,label,path,f}，f=polFeatures 54 维。
   label 的确定方式：执行 Quad 的一手后，用 F.lastLock 的最终姿态去候选里匹配（type/rot/x/y）。 */
import fs from 'node:fs';
import { makeBotSandbox } from '../../tools/sim/sandbox.mjs';
import { makeEngineBox, Field, SharedSeq, xorshift32 } from '../../tools/sim/lib.mjs';
import { genCands, polFeatures } from './learned-bot-search.mjs';
const out = process.argv[2] || '_debug/bot-opt/teacher-quad-garbage.jsonl';
const seedFrom = Number(process.argv[3] || 1);
const seedTo = Number(process.argv[4] || 8);
const maxPieces = Number(process.argv[5] || 220);
const eng = makeEngineBox();
const qtext = fs.readFileSync('src/shared/deepseek-quad.js', 'utf8');
const qbox = makeBotSandbox({ plannerText: qtext });
const qfn = qbox.api.eval('aiASimplePlan');
const teacher = { plan(st) { const p = qfn(st); return p && p.length ? p : ['hard']; } };
const rows = []; let states = 0, matched = 0, candTotal = 0;
for (let seed = seedFrom; seed <= seedTo; seed++) {
  const F = new Field('A', new SharedSeq(seed), xorshift32(((seed ^ 0x5bf03635) >>> 0) || 1), teacher, eng);
  let waves = 0, nextWave = 10;
  while (!F.dead && F.pieces < maxPieces) {
    if (!F.cur) F.spawn();
    if (F.dead || !F.cur) break;
    const state = F.makeState(null, { sideFlag: 'A', vs: true });
    const target = teacher.plan(state);
    if (F.pieces >= 10) {
      const sid = seed + ':' + F.pieces;
      const cands = genCands(state);
      states++; candTotal += cands.length;
      F.stepPiece(null, { sideFlag: 'A', vs: true });
      const lock = F.lastLock;
      let ti = -1;
      if (lock) {
        for (let i = 0; i < cands.length; i++) {
          const p = cands[i].p;
          if (p.type === lock.type && p.rot === lock.rot && p.x === lock.x && p.y === lock.y) { ti = i; break; }
        }
      }
      if (ti >= 0) {
        matched++;
        for (let i = 0; i < cands.length; i++) {
          const c = cands[i];
          rows.push({ sid, label: i === ti ? 1 : 0, path: c.path.join(','), f: polFeatures(state, { type: c.p.type, rot: c.p.rot, x: c.p.x, y: c.p.y, cells: c.p.cells, hold: c.hold, lines: c.lines, tspin: c.tspin }, c.board, c.lines) });
        }
      }
    } else {
      F.stepPiece(null, { sideFlag: 'A', vs: true });
    }
    while (!F.dead && F.pieces >= nextWave) {
      const n = Math.min(6, 4 + Math.floor(waves / 6));
      F.receiveAttack(n); waves++; nextWave += 12;
    }
  }
  console.log('seed', seed, 'pieces', F.pieces, 'dead', F.dead, 'matched/states', matched + '/' + states);
}
fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
console.log(JSON.stringify({ out, rows: rows.length, states, matched, matchRate: +(matched / Math.max(1, states)).toFixed(3), avgCands: +(candTotal / Math.max(1, states)).toFixed(1) }));
