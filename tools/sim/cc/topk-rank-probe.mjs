import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../sandbox.mjs";
import { makeEngineBox, Field, SharedSeq, xorshift32 } from "../lib.mjs";
import { init, newBot, pieceCells } from "./coldclear.js";
const wasm = fs.readFileSync("tools/sim/cc/coldclear-topk.wasm");
await init(wasm);
const BASE = fs.readFileSync(path.join(ROOT,"src/shared/deepseek-quad.js"),"utf8");
const box = makeBotSandbox({plannerText:BASE});
const fn = box.api.eval("aiASimplePlan");
const planner={plan(state){return fn(state)||["hard"];}};
const eng=makeEngineBox();
const ROTEN=[0,2,1,3];
function key(cells){return cells.map(([c,r])=>c+","+r).sort().join(";");}
function candCells(c){return pieceCells(c.piece,ROTEN[c.rotation]).map(([dx,dy])=>[c.x+dx,39-(c.y+dy)]);}
const all=[];
for(const seed of [1,2,3]){
  const F=new Field("A",new SharedSeq(seed),xorshift32(seed^0x9e3779b9||1),planner,eng);
  let nextWave=10, waves=0, steps=0, dead=false;
  for(let step=0; step<120 && !dead; step++){
    // 固定波次：第10块后每12块一波4行，直接进 atkQueue（同训练环境）
    while(F.pieces >= nextWave){ F.receiveAttack(4); waves++; nextWave+=12; }
    if(!F.cur && !F.dead) F.spawn();
  if(!F.cur) break;
  const st=F.makeState(null,{sideFlag:"A",vs:true});
    const cc=newBot({board:st.board.slice().reverse(),next:[st.cur.type].concat(st.next),hold:st.hold,options:{minNodes:2000}});
    cc.requestNextMove();
    const cands=cc.rootCandidates(64);
    const plan=cc.pollPlan();
    cc.destroy();
    const top1 = plan ? key(plan.cells.map(([x,y])=>[x,39-y])) : "";
    const candKeys = cands.map(c=>key(candCells(c)));
    const top1Valid = top1 && candKeys[0]===top1;
    F.stepPiece(null,{sideFlag:"A",vs:true});
    if(F.dead){ dead=true; }
    const lock=F.lastLock;
    if(!lock) continue;
    steps++;
    const botKey=key(eng.occupied(lock.type,lock.rot,lock.x,lock.y));
    let rank=candKeys.indexOf(botKey);
    all.push({seed,step:steps,pieces:F.pieces,rank,top1Valid,wave:waves,type:lock.type,lines:lock.lines||0});
  }
}
const counts={}; for(const r of all) counts[r.rank>=0?r.rank:"outside"]=(counts[r.rank>=0?r.rank:"outside"]||0)+1;
const bySeed={}; for(const r of all){ bySeed[r.seed]=bySeed[r.seed]||{n:0,outside:0,top1:0,inside:0}; bySeed[r.seed].n++; if(r.rank<0)bySeed[r.seed].outside++; else bySeed[r.seed].inside++; if(r.rank===0)bySeed[r.seed].top1++; }
console.log(JSON.stringify({n:all.length,top1Valid:all.filter(r=>r.top1Valid).length,counts,bySeed,
  sample:all.slice(0,10)},null,1));
