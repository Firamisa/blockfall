import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../sandbox.mjs";
import { makeEngineBox, Field, SharedSeq, xorshift32 } from "../lib.mjs";
import { init, newBot, pieceCells } from "./coldclear.js";

const cc = await init(fs.readFileSync("tools/sim/cc/coldclear-topk.wasm"));
const ROTEN=[0,2,1,3];
const key = cells => cells.map(([c,r])=>c+","+r).sort().join(";");
const candCells = c => pieceCells(c.piece, ROTEN[c.rotation]).map(([dx,dy])=>[c.x+dx, 39-(c.y+dy)]);
const cellChar = cell => !cell ? "." : (typeof cell === "string" ? cell : (cell.t || "?"));
function boardStats(bd){
  let holes=0, maxH=0;
  for(let c=0;c<10;c++){
    let seen=false, h=0;
    for(let r=0;r<40;r++){
      if(bd[r][c]){ if(!seen){ seen=true; h=40-r; } }
      else if(seen) holes++;
    }
    if(h>maxH) maxH=h;
  }
  return {holes,maxH};
}
const BASE=fs.readFileSync(path.join(ROOT,"src/shared/ai-a-simple.js"),"utf8");
const box=makeBotSandbox({plannerText:BASE});
const fn=box.api.eval("aiASimplePlan");
let lastPlan=null;
const planner={plan(state){ lastPlan=fn(state)||["hard"]; return lastPlan; }};
const eng=makeEngineBox();
const seed=1;
const F=new Field("A",new SharedSeq(seed),xorshift32((seed^0x9e3779b9)>>>0||1),planner,eng);
const records=[];
let nextWave=10, waves=0;
for(let step=0; step<120 && !F.dead; step++){
  while(F.pieces >= nextWave){ F.receiveAttack(4); waves++; nextWave+=12; }
  if(!F.cur && !F.dead) F.spawn();
  if(!F.cur) break;
  const st=F.makeState(null,{sideFlag:"A",vs:true});
  const bot=newBot({board:st.board.slice().reverse(),next:st.next,hold:st.hold,options:{minNodes:2000}});
  bot.requestNextMove();
  const cands=bot.rootCandidates(64);
  const plan=bot.pollPlan();
  bot.destroy();
  const top1ok = plan && cands.length && key(candCells(cands[0]))===key(plan.cells.map(([x,y])=>[x,39-y]));
  const before=F.board.map(row=>row.map(cellChar));
  const bs=boardStats(before);
  const current=F.cur ? {type:F.cur.type,rot:F.cur.rot,x:F.cur.x,y:F.cur.y} : null;
  lastPlan=null;
  F.stepPiece(null,{sideFlag:"A",vs:true});
  const lock=F.lastLock;
  if(!lock) continue;
  const after=F.board.map(row=>row.map(cellChar));
  const as=boardStats(after);
  as.maxH=eng.stackHeight(F.board);
  const botCells=eng.occupied(lock.type,lock.rot,lock.x,lock.y);
  const botKey=key(botCells);
  let rank=-1;
  for(let i=0;i<cands.length;i++) if(key(candCells(cands[i]))===botKey){rank=i;break;}
  records.push({
    seed, step:step+1, pieces:F.pieces, wave:waves, deadAfter:!!F.dead, type:lock.type, rot:lock.rot, x:lock.x, y:lock.y,
    lines:lock.lines||0, plan:(lastPlan||[]).slice(),
    current,
    hold: st.hold||null, next:(st.next||[]).slice(0,5),
    rank, candCount:cands.length, top1ok:!!top1ok,
    botCells, before, after,
    holesBefore:bs.holes, holesAfter:as.holes, maxHBefore:bs.maxH, maxHAfter:as.maxH,
    cc: cands.slice(0,6).map(c=>({piece:c.piece,rotation:c.rotation,x:c.x,y:c.y,hold:c.hold,rank:c.rank,cells:candCells(c)})),
  });
}
// worst 10%: rank outside/top; then board damage
for(const r of records){
  r.rankEff = r.rank<0 ? 1000 : r.rank;
  r.damage = Math.max(0,r.holesAfter-r.holesBefore)*2 + Math.max(0,r.maxHAfter-r.maxHBefore);
}
const usable=records.filter(r=>!r.deadAfter && r.maxHAfter<30);
const pool=usable.length>=10?usable:records.filter(r=>!r.deadAfter);
pool.sort((a,b)=> b.rankEff-a.rankEff || b.maxHAfter-a.maxHAfter || b.holesAfter-a.holesAfter || b.damage-a.damage || b.pieces-a.pieces);
const N=Math.max(1,Math.ceil(records.length*0.1));
let worst=pool.slice(0,N);
if(worst.length<N){
  const seen=new Set(worst.map(r=>r.step));
  for(const r of records){ if(worst.length>=N) break; if(!seen.has(r.step)){ worst.push(r); seen.add(r.step); } }
}
const out={seed, steps:records.length, selected:N, top1valid:records.filter(r=>r.top1ok).length, worst};
fs.writeFileSync("docs/cc-worst-moves-20261204.json",JSON.stringify(out,null,1));
/* HTML report */
const esc = t => String(t).replace(/[&<>"]/g, m=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;"}[m]));
function boardHtml(r){
  const botSet=new Set(r.botCells.map(([c,rr])=>c+","+rr));
  const ccSet=new Set(r.cc[0]?r.cc[0].cells.map(([c,rr])=>c+","+rr):[]);
  let h='<div class="board">';
  for(let row=14;row<40;row++){
    h+='<div class="row">';
    for(let c=0;c<10;c++){
      const ch=r.before[row][c];
      const cls = botSet.has(c+","+row) ? "bot" : (ccSet.has(c+","+row) ? "cc1" : "");
      h+='<span class="cell '+cls+'">'+(ch==="."?"":esc(ch))+'</span>';
    }
    h+='</div>';
  }
  h+='</div>';
  return h;
}
let html='<!doctype html><html><head><meta charset="utf-8"><title>CC top-K worst moves</title><style>'
+'body{background:#0c1020;color:#dce3ff;font:13px/1.5 system-ui;margin:24px}'
+'h1{font-size:20px}.move{border:1px solid #2b3560;border-radius:12px;background:#141a31;padding:16px;margin:18px 0}'
+'.meta{color:#9aa7d7;margin-bottom:8px}.board{display:inline-block;border:1px solid #2b3560;padding:4px;background:#080c19;vertical-align:top;margin-right:20px}'
+'.row{display:flex}.cell{width:20px;height:20px;margin:1px;background:#1a2444;display:flex;align-items:center;justify-content:center;font-size:10px;color:#aeb9e8;border-radius:2px}'
+'.cell.bot{background:#ffb02e;color:#211400;font-weight:700}.cell.cc1{outline:2px solid #37d0ff;color:#37d0ff}'
+'table{border-collapse:collapse}td,th{border:1px solid #2b3560;padding:3px 6px;text-align:left}.bad{color:#ff6b6b}code{color:#a7f3d0}'
+'</style></head><body><h1>BOT 落点 · CC 优先级最差样本（前 10%）</h1>'
+'<p>seed='+seed+' · 步数='+records.length+' · top1 校验='+records.filter(r=>r.top1ok).length+'/'+records.length
+' · BOT 落在 CC top64 之外：'+records.filter(r=>r.rank<0).length+' 步</p>'
+'<p>橙色=BOT 落点，蓝框=CC top1 落点；坐标 x=列, y=行（引擎底行 39）。</p>';
worst.forEach((r,i)=>{
  html+='<div class="move"><div class="meta"><b>#'+(i+1)+' step='+r.step+' pieces='+r.pieces+' wave='+r.wave
    +'</b> · BOT='+r.type+' rot'+r.rot+' x'+r.x+' y'+r.y+' · CC排名='+(r.rank<0?('>'+r.candCount):(r.rank+1))
    +' · 后洞='+r.holesAfter+' maxH='+r.maxHAfter+'</div>';
  html+='<div>'+boardHtml(r)+'<div style="display:inline-block;vertical-align:top;min-width:420px">';
  html+='<div>当前='+esc(JSON.stringify(r.current))+' · hold='+esc(r.hold||'null')+' · next='+esc(JSON.stringify(r.next))+'</div>';
  html+='<div>BOT plan: <code>'+esc(r.plan.join(' '))+'</code></div>';
  html+='<table><tr><th>CC候选</th><th>piece/rot</th><th>x,y</th><th>cells</th><th>rank</th></tr>';
  r.cc.forEach((c,j)=>{ html+='<tr'+(j===0?' class="cc1row"':'')+'><td>'+(j+1)+'</td><td>'+c.piece+' / '+c.rotation+'</td><td>'+c.x+','+c.y+'</td><td>'+esc(JSON.stringify(c.cells))+'</td><td>'+c.rank+'</td></tr>'; });
  html+='</table></div></div></div>';
});
html+='</body></html>';
fs.writeFileSync("docs/cc-worst-moves-20261204.html",html);
console.log(JSON.stringify({steps:records.length,outside:records.filter(r=>r.rank<0).length,inside:records.filter(r=>r.rank>=0).length,selected:N,top1valid:out.top1valid,list:worst.map(r=>({step:r.step,pieces:r.pieces,type:r.type,rank:r.rank,maxH:r.maxHAfter,holes:r.holesAfter,current:r.current,plan:r.plan}))},null,1));
