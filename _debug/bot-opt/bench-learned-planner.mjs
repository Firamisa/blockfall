/* 评估「policy prior + survival value + 1~2 层 beam」的 node 版规划器（learned-bot-teacher.mjs），
   看把搜索加回来能到多强，以及规划耗时是否可接受。
   用法：node _debug/bot-opt/bench-learned-planner.mjs <depth> <beam> <valueW> [nSeeds] [maxPieces] */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeEngineBox, runTraining } from '../../tools/sim/lib.mjs';
const url = pathToFileURL(path.resolve('_debug/bot-opt/learned-bot-teacher.mjs')).href;
const { learnedPlanSearch } = await import(url);
const depth = Number(process.argv[2] || 1);
const beam = Number(process.argv[3] || 12);
const valueW = Number(process.argv[4] || 0.2);
const nSeeds = Number(process.argv[5] || 20);
const maxPieces = Number(process.argv[6] || 150);
const planner = { plan(st) { return learnedPlanSearch(st, { valueW, depth, beam }) || ['hard']; } };
const eng = makeEngineBox();
function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const r = rng(20261210); const seeds = [];
for (let i = 0; i < nSeeds; i++) seeds.push((Math.floor(r() * 4294967296) >>> 0) || (i + 1));
let alive = 0; const rows = []; const p50s = [];
for (const seed of seeds) {
  const garbSeed = (seed ^ 0x5bf03635) >>> 0;
  const rr = runTraining({ seed, planner, eng, maxPieces, garbSeed, waveRows: 4, waveGrowthEvery: 6 });
  rows.push({ seed, dead: rr.dead, pieces: rr.pieces, maxH: rr.maxH, holes: rr.finalHoles, p50: rr.planMs.p50 });
  p50s.push(rr.planMs.p50);
  if (!rr.dead) alive++;
}
p50s.sort((a, b) => a - b);
console.log(JSON.stringify({ depth, beam, valueW, n: seeds.length, alive, surviveRate: +(alive / seeds.length).toFixed(3), planP50: p50s[Math.floor(p50s.length / 2)], rows }));
