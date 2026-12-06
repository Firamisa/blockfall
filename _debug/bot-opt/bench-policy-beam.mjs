/* 用训练好的 policy 当叶评估 + 2 层 beam，检验「Zero + 搜索」的上限。
   用法：node _debug/bot-opt/bench-policy-beam.mjs <policy.json> [beam] [depth] [nSeeds] [maxPieces] */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeEngineBox, runTraining } from '../../tools/sim/lib.mjs';
const url = pathToFileURL(path.resolve('_debug/bot-opt/learned-bot-search.mjs')).href;
const { genCands, polFeatures } = await import(url);
const polPath = process.argv[2];
const beam = Number(process.argv[3] || 6);
const depth = Number(process.argv[4] || 2);
const nSeeds = Number(process.argv[5] || 20);
const maxPieces = Number(process.argv[6] || 150);
const pol = JSON.parse(fs.readFileSync(polPath, 'utf8'));
const mean = pol.mean, std = pol.std, w = pol.weights;
const W1 = w['net.0.weight'], B1 = w['net.0.bias'], W2 = w['net.2.weight'], B2 = w['net.2.bias'], W3 = w['net.4.weight'], B3 = w['net.4.bias'];
function mlp(f) {
  const h1 = new Array(B1.length);
  for (let i = 0; i < B1.length; i++) { let a = B1[i]; for (let j = 0; j < f.length; j++) a += ((f[j] - mean[j]) / std[j]) * W1[i][j]; h1[i] = a > 0 ? a : 0; }
  const h2 = new Array(B2.length);
  for (let k = 0; k < B2.length; k++) { let b = B2[k]; for (let q = 0; q < h1.length; q++) b += h1[q] * W2[k][q]; h2[k] = b > 0 ? b : 0; }
  let out = B3[0]; for (let z = 0; z < h2.length; z++) out += h2[z] * W3[0][z];
  return out;
}
function scoreCand(st, c) {
  const f = polFeatures(st, { ...c.p, hold: c.hold, lines: c.lines, tspin: c.tspin }, c.board, c.lines);
  return mlp(f);
}
function afterState(st, c) {
  const nx = (c.hold ? c.newNext : st.next) || [];
  return { board: c.board, cur: nx[0] ? { type: nx[0], rot: 0, x: nx[0] === 'O' ? 4 : 3, y: 20 } : null,
    hold: c.hold ? st.cur.type : st.hold, next: nx.slice(1), canHold: true,
    pieces: (st.pieces | 0) + 1, garbage: st.garbage | 0, b2b: false, combo: -1 };
}
function planSearch(st) {
  let roots = genCands(st).map(c => ({ c, s: scoreCand(st, c) }));
  roots.sort((a, b) => b.s - a.s);
  roots = roots.slice(0, beam);
  if (depth <= 1) return roots[0] ? roots[0].c.path : ['hard'];
  let best = null;
  for (const r of roots) {
    const ns = afterState(st, r.c);
    if (!ns.cur) { if (!best || r.s > best.s) best = { s: r.s, c: r.c }; continue; }
    let leaves = genCands(ns).map(c => ({ c, s: scoreCand(ns, c) }));
    leaves.sort((a, b) => b.s - a.s);
    const leaf = leaves[0];
    const total = r.s + 0.5 * (leaf ? leaf.s : 0);
    if (!best || total > best.s) best = { s: total, c: r.c };
  }
  return best ? best.c.path : ['hard'];
}
const planner = { plan(st) { return planSearch(st); } };
const eng = makeEngineBox();
function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const r = rng(20261210); const seeds = [];
for (let i = 0; i < nSeeds; i++) seeds.push((Math.floor(r() * 4294967296) >>> 0) || (i + 1));
let alive = 0; const rows = []; const p50s = [];
for (const seed of seeds) {
  const garbSeed = (seed ^ 0x5bf03635) >>> 0;
  const rr = runTraining({ seed, planner, eng, maxPieces, garbSeed, waveRows: 4, waveGrowthEvery: 6 });
  rows.push({ seed, dead: rr.dead, pieces: rr.pieces, maxH: rr.maxH, holes: rr.finalHoles, p50: rr.planMs.p50 });
  p50s.push(rr.planMs.p50); if (!rr.dead) alive++;
}
p50s.sort((a, b) => a - b);
console.log(JSON.stringify({ polPath, beam, depth, n: seeds.length, alive, surviveRate: +(alive / seeds.length).toFixed(3), planP50: p50s[Math.floor(p50s.length / 2)], rows }));
