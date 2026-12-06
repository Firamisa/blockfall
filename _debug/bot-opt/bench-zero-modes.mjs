/* DeepSeek-Zero（部署版 src/shared/deepseek-zero.js）评估脚本
   用法：node _debug/bot-opt/bench-zero-modes.mjs <mode> [seeds] [maxPieces] [seedBase]
   mode: garbage（单人固定垃圾存活）| cc（对 CC）| quad（对 DeepSeek-Quad）| solo（无垃圾长局） */
import fs from 'node:fs';
import { makeBotSandbox } from '../../tools/sim/sandbox.mjs';
import { makeEngineBox, runTraining, runGame, makeCcPlannerAdapter, makeSimplePlanner, Field, SharedSeq, xorshift32 } from '../../tools/sim/lib.mjs';
const mode = process.argv[2] || 'garbage';
const nSeeds = Number(process.argv[3] || 20);
const maxPieces = Number(process.argv[4] || 150);
const seedBase = Number(process.argv[5] || 20261210);
const eng = makeEngineBox();
const zfile = process.argv[6] || 'src/shared/deepseek-zero.js';
const ztext = fs.readFileSync(zfile, 'utf8');
const zbox = makeBotSandbox({ plannerText: ztext });
const zplan = zbox.api.eval('window.DeepSeekZeroPlan');
const zero = { name: 'zero', plan(st) { const p = zplan(st); return p && p.length ? p : ['hard']; } };
function seedList(n) { const r = xorshift32(seedBase); const out = []; for (let i = 0; i < n; i++) out.push((Math.floor(r() * 4294967296) >>> 0) || (i + 1)); return out; }
const seeds = seedList(nSeeds);
if (mode === 'garbage') {
  let alive = 0; const rows = [];
  for (const seed of seeds) {
    const garbSeed = (seed ^ 0x5bf03635) >>> 0;
    const r = runTraining({ seed, planner: zero, eng, maxPieces, garbSeed, waveRows: 4, waveGrowthEvery: 6 });
    rows.push({ seed, dead: r.dead, pieces: r.pieces, waves: r.waves, taken: r.taken, lines: r.lines, maxH: r.maxH, holes: r.finalHoles, p50: r.planMs.p50 });
    if (!r.dead) alive++;
  }
  console.log(JSON.stringify({ mode, n: seeds.length, maxPieces, alive, surviveRate: +(alive / seeds.length).toFixed(3), rows }));
} else if (mode === 'solo') {
  const rows = [];
  for (const seed of seeds) {
    const F = new Field('A', new SharedSeq(seed), xorshift32(seed || 1), zero, eng);
    const t0 = Date.now(); let maxMs = 0;
    const orig = zero.plan;
    while (!F.dead && F.pieces < maxPieces) { if (!F.cur) F.spawn(); if (!F.cur) break; F.stepPiece(null, { sideFlag: 'A', vs: false }); }
    let holes = 0; for (let c = 0; c < 10; c++) { let seen = false; for (let r = 0; r < 40; r++) { if (F.board[r][c]) seen = true; else if (seen) holes++; } }
    rows.push({ seed, pieces: F.pieces, dead: F.dead, maxH: F.maxH, holes, lines: F.lines, wallMs: Date.now() - t0 });
  }
  console.log(JSON.stringify({ mode, n: seeds.length, maxPieces, rows }));
} else {
  const opp = mode === 'cc' ? await makeCcPlannerAdapter({ minNodes: 2000 }) : makeSimplePlanner({});
  const rows = []; let wins = 0, losses = 0, draws = 0, survive = 0;
  for (const seed of seeds) {
    const r = await runGame({ seed, plannerA: zero, plannerB: opp, eng, maxPieces });
    rows.push({ seed, winner: r.winner, A: r.A, B: r.B });
    if (r.winner === 'A') wins++; else if (r.winner === 'B') losses++; else draws++;
    if (!r.A.dead) survive++;
  }
  console.log(JSON.stringify({ mode, n: seeds.length, maxPieces, wins, losses, draws, survive, opp: opp.name, rows }));
}
