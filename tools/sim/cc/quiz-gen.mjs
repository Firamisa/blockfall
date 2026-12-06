import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../sandbox.mjs";
import { makeEngineBox, Field, SharedSeq, xorshift32 } from "../lib.mjs";
import { init, ColdClearBot, pieceCells } from "./coldclear.js";
const topcc=await init(fs.readFileSync("tools/sim/cc/coldclear-topk.wasm"));
const eng=makeEngineBox();
const BASE=fs.readFileSync(path.join(ROOT,"src/shared/deepseek-quad.js"),"utf8");
const box=makeBotSandbox({plannerText:BASE}); const fn=box.api.eval("aiASimplePlan");
let lastPlan=null;
const planner={plan(s){lastPlan=fn(s)||["hard"];return lastPlan;}};
const TYPES=eng.SHAPES ? Object.keys(eng.SHAPES) : ["I","J","L","O","S","T","Z"];
const ROTEN=[0,2,1,3];
const key=cells=>cells.map(([c,r])=>c+","+r).sort().join(";");
const candCells=c=>pieceCells(c.piece,ROTEN[c.rotation]).map(([dx,dy])=>[c.x+dx,39-(c.y+dy)]);
const cellCh=c=>c?(c.t||"G"):null;
function stats(bd){let holes=0,maxH=0;for(let c=0;c<10;c++){let seen=false,h=0;for(let r=0;r<40;r++){if(bd[r][c]){if(!seen){seen=true;h=40-r;}}else if(seen)holes++;}if(h>maxH)maxH=h;}return{holes,maxH};}
const pool=[];
for(const seed of [1,2,3,4]) {
  const F=new Field("A",new SharedSeq(seed),xorshift32((seed^0x9e3779b9)>>>0||1),planner,eng);
  let nextWave=10,waves=0;
  for(let step=0;step<130&&!F.dead;step++){
    while(F.pieces>=nextWave){F.receiveAttack(4);waves++;nextWave+=12;}
    if(!F.cur&&!F.dead)F.spawn(); if(!F.cur)break;
    const st=F.makeState(null,{sideFlag:"A",vs:true});
    const bd=st.board;
    const bs=stats(bd);
    if(bs.maxH<=13 && F.pieces>=10 && F.pieces<=80 && Math.random()<0.35){
      const cc=new ColdClearBot(topcc,{board:st.board.slice().reverse(),next:[F.cur.type].concat(st.next),hold:st.hold,options:{minNodes:2000}});
      cc.requestNextMove(); const cands=cc.rootCandidates(24); cc.destroy();
      const beforeChars=bd.map(row=>row.map(cellCh));
      const cur={type:F.cur.type,rot:F.cur.rot,x:F.cur.x,y:F.cur.y};
      const piecesBefore=F.pieces;
      const holdBefore=F.hold||null;
      const canHoldBefore=F.canHold!==false;
      lastPlan=null;
      F.stepPiece(null,{sideFlag:"A",vs:true});
      const lock=F.lastLock;
      if(lock && !F.dead){
        const botCells=eng.occupied(lock.type,lock.rot,lock.x,lock.y);
        const botKey=key(botCells);
        let rank=-1; for(let i=0;i<cands.length;i++) if(key(candCells(cands[i]))===botKey){rank=i;break;}
        if(cands.length>=6){
          pool.push({
            seed,step:step+1,pieces:piecesBefore,beforeChars,
            cur:{type:cur.type,rot:cur.rot,x:cur.x,y:cur.y},
            hold:holdBefore, canHold:canHoldBefore, next:st.next.slice(0,5),
            bot:{type:lock.type,rot:lock.rot,x:lock.x,y:lock.y,cells:botCells,plan:(lastPlan||[]).slice(),rank},
            cc:cands.map(c=>({piece:c.piece,rotation:c.rotation,x:c.x,y:c.y,hold:c.hold,rank:c.rank,cells:candCells(c)})),
            stats:bs,
          });
        }
      }
    } else {
      F.stepPiece(null,{sideFlag:"A",vs:true});
    }
  }
}
// deterministic sample up to 30, spread over pool
const q=[];
const want=Math.min(30,pool.length);
for(let i=0;i<want;i++){ const idx=Math.floor((i+0.5)*pool.length/want); q.push(pool[idx]); }
fs.mkdirSync("_debug/quiz",{recursive:true});
fs.writeFileSync("_debug/quiz/questions.json",JSON.stringify({questions:q,shapes:eng.SHAPES,kicks:{I:eng.kickTable("I"),J:eng.kickTable("J"),L:eng.kickTable("L"),O:eng.kickTable("O"),S:eng.kickTable("S"),T:eng.kickTable("T"),Z:eng.kickTable("Z")}},null,1));
console.log(JSON.stringify({pool:pool.length,questions:q.length,first:q[0]?{seed:q[0].seed,step:q[0].step,pieces:q[0].pieces,stats:q[0].stats,cur:q[0].cur,hold:q[0].hold,next:q[0].next,bot:q[0].bot.rank,cc0:q[0].cc[0]}:null},null,1));
