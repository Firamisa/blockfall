/* 用训练侧特征管线（learned-bot-search 的 genCands/polFeatures）+ policy JSON 直接当 planner，
   检验「训练出来的 policy 本身有多强」——用来区分模型弱 vs 部署侧特征/实现不一致。
   用法：node _debug/bot-opt/bench-policy-json.mjs <policy.json> [nSeeds] [maxPieces] */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeEngineBox, runTraining } from '../../tools/sim/lib.mjs';
const libUrl = pathToFileURL(path.resolve('_debug/bot-opt/learned-bot-search.mjs')).href;
const { genCands, polFeatures } = await import(libUrl);
const polPath = process.argv[2];
const nSeeds = Number(process.argv[3] || 20);
const maxPieces = Number(process.argv[4] || 150);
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
const planner = { plan(state) {
  const cands = genCands(state);
  let best = null, bestScore = -1e100;
  for (const c of cands) {
    const f = polFeatures(state, { ...c.p, hold: c.hold, lines: c.lines, tspin: c.tspin }, c.board, c.lines);
    const sc = mlp(f);
    if (sc > bestScore) { bestScore = sc; best = c; }
  }
  return best ? best.path : ['hard'];
} };
const eng = makeEngineBox();
function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const r = rng(20261210); const seeds = [];
for (let i = 0; i < nSeeds; i++) seeds.push((Math.floor(r() * 4294967296) >>> 0) || (i + 1));
let alive = 0; const rows = [];
for (const seed of seeds) {
  const garbSeed = (seed ^ 0x5bf03635) >>> 0;
  const rr = runTraining({ seed, planner, eng, maxPieces, garbSeed, waveRows: 4, waveGrowthEvery: 6 });
  rows.push({ seed, dead: rr.dead, pieces: rr.pieces, maxH: rr.maxH, holes: rr.finalHoles });
  if (!rr.dead) alive++;
}
console.log(JSON.stringify({ polPath, n: seeds.length, alive, surviveRate: +(alive / seeds.length).toFixed(3), rows }));
