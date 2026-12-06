/* 用 DeepSeek-Quad 的「根候选真实评分（rootsOf）」当软目标，生成 policy 蒸馏数据。
   与 gen-teacher-quad-garbage.mjs 的区别：不是只给 teacher 选中的那一个候选打 label，
   而是记录 Quad 对**每个根候选**的评分排名（rank），训练时用 exp(-rank/1.5) 软目标。
   用法：node _debug/bot-opt/gen-teacher-quad-roots.mjs <out> [seedFrom] [seedTo] [maxPieces] */
import fs from 'node:fs';
import { makeBotSandbox } from '../../tools/sim/sandbox.mjs';
import { makeEngineBox, Field, SharedSeq, xorshift32 } from '../../tools/sim/lib.mjs';
import { polFeatures } from './learned-bot-search.mjs';

const out = process.argv[2] || '_debug/bot-opt/teacher-quad-roots.jsonl';
const seedFrom = Number(process.argv[3] || 1);
const seedTo = Number(process.argv[4] || 10);
const maxPieces = Number(process.argv[5] || 220);
const eng = makeEngineBox();
const occ = eng.occupied;

const qtext = fs.readFileSync('src/shared/deepseek-quad.js', 'utf8');
const DBG = [
  '  function __dbgRootsForPolicy(state) {',
  '    var roots = rootsOf(state);',
  '    var out = [];',
  '    for (var i = 0; i < roots.length; i++) {',
  '      var r = roots[i], f = r.first;',
  '      var isHold = !!(r.plan && r.plan[0] === "hold");',
  '      out.push({ piece: isHold ? ((state.hold || (state.next && state.next[0])) || null) : state.cur.type,',
  '        rot: f.cell.rot, x: f.cell.x, y: f.cell.y, hold: isHold,',
  '        score: (r.score != null ? r.score : f.score), lines: f.lines,',
  '        spin: (f.spin && f.spin.spin) ? 1 : 0, rank: i, grid: f.grid });',
  '    }',
  '    return out;',
  '  }',
  '  try { window.__dbgRootsForPolicy = __dbgRootsForPolicy; } catch (e) {}',
  ''
].join('\n');
const injectAnchor = '  try { window.aiASimplePlan = aiASimplePlan; }';
if (!qtext.includes(injectAnchor)) throw new Error('inject anchor missing');
const patched = qtext.replace(injectAnchor, DBG + '\n' + injectAnchor);
const qbox = makeBotSandbox({ plannerText: patched });
const qfn = qbox.api.eval('aiASimplePlan');
const rootsFn = qbox.api.eval('window.__dbgRootsForPolicy');
const teacher = { plan(st) { const p = qfn(st); return p && p.length ? p : ['hard']; } };

const rows = []; let states = 0, candTotal = 0;
for (let seed = seedFrom; seed <= seedTo; seed++) {
  const F = new Field('A', new SharedSeq(seed), xorshift32(((seed ^ 0x5bf03635) >>> 0) || 1), teacher, eng);
  let waves = 0, nextWave = 10;
  while (!F.dead && F.pieces < maxPieces) {
    if (!F.cur) F.spawn();
    if (F.dead || !F.cur) break;
    if (F.pieces >= 10) {
      const state = F.makeState(null, { sideFlag: 'A', vs: true });
      const sid = seed + ':' + F.pieces;
      let roots = [];
      try { roots = rootsFn(state); } catch (e) { roots = []; }
      if (roots.length) {
        states++; candTotal += roots.length;
        for (const r of roots) {
          const cells = occ(r.piece, r.rot, r.x, r.y);
          const f = polFeatures(state, { type: r.piece, rot: r.rot, x: r.x, y: r.y, cells, hold: r.hold, lines: r.lines, tspin: r.spin }, r.grid, r.lines);
          rows.push({ sid, rank: r.rank, score: Math.round(r.score), f });
        }
      }
    }
    F.stepPiece(null, { sideFlag: 'A', vs: true });
    while (!F.dead && F.pieces >= nextWave) {
      const n = Math.min(6, 4 + Math.floor(waves / 6));
      F.receiveAttack(n); waves++; nextWave += 12;
    }
  }
  console.log('seed', seed, 'pieces', F.pieces, 'dead', F.dead, 'states', states, 'rows', rows.length);
}
fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
console.log(JSON.stringify({ out, rows: rows.length, states, avgCands: +(candTotal / Math.max(1, states)).toFixed(1) }));
