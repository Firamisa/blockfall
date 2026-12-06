/* 确定性「单人垃圾训练」回归
   ----------------------------------------------------------------------------
   验证 runTraining 不依赖对手/CC：
     · 同一 seed + 同一 planner 跑两次，pieces/攻击/吃垃圾/波次数完全一致；
     · 训练波次按块数触发（默认第 10 块后每 12 块一波，起始 4 行）；
     · 用生产对战 BOT 跑 40 块，确保确实产生波次并吃到了垃圾行。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";
import { makeEngineBox, runTraining } from "../tools/sim/lib.mjs";

const box = makeBotSandbox({ plannerText: fs.readFileSync(path.join(ROOT, "src/shared/deepseek-quad.js"), "utf8") });
const plan = box.api.eval("aiASimplePlan");
const planner = { name: "training-simple", plan(state) { return plan(state) || ["hard"]; } };
const eng = makeEngineBox();
const opts = { seed: 7, planner, eng, maxPieces: 40 };
const a = runTraining(opts);
const b = runTraining({ seed: 7, planner, eng, maxPieces: 40 });
const pick = (x) => ({ pieces: x.pieces, dead: x.dead, atkOut: x.atkOut, atkSent: x.atkSent, taken: x.taken, garbageRises: x.garbageRises, waves: x.waves, lines: x.lines, clear: x.clear });
const A = pick(a), B = pick(b);
if (JSON.stringify(A) !== JSON.stringify(B)) { console.error("FAIL 同 seed 两次训练结果不一致: " + JSON.stringify(A) + " vs " + JSON.stringify(B)); process.exit(1); }
if (!(a.waves >= 2)) { console.error("FAIL 40 块内没有产生训练波次: " + JSON.stringify(A)); process.exit(1); }
if (!(a.garbageRises > 0)) { console.error("FAIL 训练波次没有真的抬起垃圾行: " + JSON.stringify(A)); process.exit(1); }
if (!(a.taken > 0)) { console.error("FAIL 没有吃到垃圾行: " + JSON.stringify(A)); process.exit(1); }
console.log("PASS 垃圾训练确定性：pieces=" + a.pieces + " waves=" + a.waves + " taken=" + a.taken + " garbageRises=" + a.garbageRises + " atk/pc=" + a.atkPerPiece);
