/* 种子驱动的做题生成器：
   从空场跑 BOT 对局（固定垃圾波）→ 截取中期局面 → BOT 落点 + CC top-K。
   地形来自真实 BOT 对局，不再是随机堆块。 */
(function(){
  "use strict";
  var E2C = { I:0, O:1, T:2, L:3, J:4, S:5, Z:6 };
  var TYPES = ["I","J","L","O","S","T","Z"];
  function rng32(seed){
    var x = (seed >>> 0) || 1;
    return function(){ x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x >>> 0; };
  }
  function makeBag(rnd){
    var bag = [];
    function refill(){
      var a = TYPES.slice();
      for(var i=a.length-1;i>0;i--){ var j=(rnd()%(i+1))|0; var t=a[i]; a[i]=a[j]; a[j]=t; }
      bag = a;
    }
    return function(){ if(!bag.length) refill(); return bag.shift(); };
  }
  function emptyBoard(){ var b=[]; for(var r=0;r<40;r++) b.push(new Array(10).fill(null)); return b; }
  function cellsOf(type,rot,x,y){
    var st = SHAPES[type] && SHAPES[type][rot];
    if(!st) return [];
    return st.cells.map(function(p){ return [p[1]+x, p[0]+y]; });
  }
  function fits(board,type,rot,x,y){
    var cs = cellsOf(type,rot,x,y);
    for(var i=0;i<cs.length;i++){
      var c=cs[i][0], r=cs[i][1];
      if(c<0||c>=10||r>=40) return false;
      if(r>=0 && board[r][c]) return false;
    }
    return true;
  }
  function dropY(board,type,rot,x,y0){
    var y=(y0==null?0:y0);
    while(fits(board,type,rot,x,y+1)) y++;
    return y;
  }
  function place(board,type,rot,x,y){
    var cs=cellsOf(type,rot,x,y), lines=[];
    for(var i=0;i<cs.length;i++){ var c=cs[i][0],r=cs[i][1]; if(r>=0&&r<40&&c>=0&&c<10) board[r][c]=type; }
    for(var r=0;r<40;r++){ var full=true; for(var c=0;c<10;c++) if(!board[r][c]){ full=false; break; } if(full) lines.push(r); }
    if(lines.length){
      var kept=board.filter(function(row,i){ return lines.indexOf(i)<0; });
      while(kept.length<40) kept.unshift(new Array(10).fill(null));
      board.length=0; for(var j=0;j<kept.length;j++) board.push(kept[j]);
    }
    return lines.length;
  }
  function boardStats(board){
    var holes=0,maxH=0;
    for(var c=0;c<10;c++){
      var seen=false,h=0;
      for(var r=0;r<40;r++){
        if(board[r][c]){ if(!seen){seen=true;h=40-r;} }
        else if(seen) holes++;
      }
      if(h>maxH) maxH=h;
    }
    return {holes:holes,maxH:maxH};
  }
  function boardChars(board){ return board.map(function(row){ return row.map(function(v){ return v||null; }); }); }
  function spawn(type){ return { type:type, rot:0, x:type==="O"?4:3, y:20 }; }
  function executePlan(board, curType, hold0, queue, plan){
    var cur=spawn(curType), hold=hold0, canHold=true, result=null;
    function doHard(){
      var y=dropY(board,cur.type,cur.rot,cur.x,cur.y);
      var cells=cellsOf(cur.type,cur.rot,cur.x,y);
      var lines=place(board,cur.type,cur.rot,cur.x,y);
      result={ type:cur.type, rot:cur.rot, x:cur.x, y:y, cells:cells, lines:lines };
      return true;
    }
    for(var i=0;i<plan.length && i<300;i++){
      var a=plan[i];
      if(a==="hold"){
        if(!canHold) continue;
        if(hold==null){ hold=cur.type; cur=spawn(queue.shift()||"T"); }
        else { var t=cur.type; cur=spawn(hold); hold=t; }
        canHold=false;
      } else if(a==="left" || a==="right"){
        var dx=a==="left"?-1:1;
        if(fits(board,cur.type,cur.rot,cur.x+dx,cur.y)) cur.x+=dx;
      } else if(a==="soft"){
        if(fits(board,cur.type,cur.rot,cur.x,cur.y+1)) cur.y++;
      } else if(a==="cw" || a==="ccw"){
        if(cur.type!=="O"){
          var from=cur.rot, to=(from+(a==="cw"?1:3))%4, table=null;
          try{ table=(typeof kickTable==="function")?kickTable(cur.type)[String(from)+String(to)]:null; }catch(e){}
          if(!table) table=[[0,0]];
          for(var k=0;k<table.length;k++){
            var kk=table[k];
            if(fits(board,cur.type,to,cur.x+kk[0],cur.y+kk[1])){ cur.rot=to; cur.x+=kk[0]; cur.y+=kk[1]; break; }
          }
        }
      } else if(a==="hard"){
        doHard(); break;
      }
    }
    if(!result) doHard();
    return { placement:result, hold:hold, queue:queue, canHold:canHold };
  }
  function addGarbage(board, lines, rnd, stats){
    var hole=(rnd()%10)|0;
    for(var i=0;i<lines;i++){
      var top=board.shift();
      if(top && top.some(function(v){return v;})) stats.topout=true;
      var row=new Array(10).fill(null);
      for(var c=0;c<10;c++) if(c!==hole) row[c]="G";
      board.push(row);
    }
    stats.rises=(stats.rises||0)+1;
    return board;
  }
  function key(cells){ return cells.map(function(p){return p[0]+","+p[1];}).sort().join(";"); }
  /* CC 候选锚点/旋转偏移与引擎 occupied 不同；沿用 Node 验证过的 BASE_CELLS 映射。 */
  var CC_BASE = [
    [[-1,0],[0,0],[1,0],[2,0]],
    [[0,0],[1,0],[0,1],[1,1]],
    [[-1,0],[0,0],[1,0],[0,1]],
    [[-1,0],[0,0],[1,0],[1,1]],
    [[-1,0],[0,0],[1,0],[-1,1]],
    [[-1,0],[0,0],[0,1],[1,1]],
    [[-1,1],[0,1],[0,0],[1,0]]
  ];
  var ROTEN = [0,2,1,3];
  function ccCells(c){
    try{
      var base=CC_BASE[c.piece]; if(!base) return [];
      var e=ROTEN[c.rotation];
      return base.map(function(p){
        var x=p[0], y=p[1];
        var rx, ry;
        if(e===0){ rx=x; ry=y; }
        else if(e===1){ rx=-x; ry=-y; }
        else if(e===2){ rx=y; ry=-x; }
        else { rx=-y; ry=x; }
        return [c.x+rx, 39-(c.y+ry)];
      });
    }catch(e){ return []; }
  }
  function playGame(seed, out, want, dbg){
    var rnd=rng32(seed ^ 0x9e3779b9), bag=makeBag(rnd);
    var board=emptyBoard(), hold=null, queue=[], pieces=0, pending=0, nextWave=10;
    for(var i=0;i<8;i++) queue.push(bag());
    while(pieces<120 && out.length<want){
      var curType=queue.shift(); queue.push(bag());
      var st=boardStats(board);
      var cand = pieces>=10 && pieces<=85 && st.maxH>=4 && st.maxH<=13 && (rnd()%100)<42;
      var q=null;
      if(cand){
        q={
          seed:seed, step:out.length+1, pieces:pieces,
          cur:spawn(curType), hold:hold, next:queue.slice(0,5), canHold:true,
          beforeChars:boardChars(board), stats:st,
        };
      }
      var state={
        board:boardChars(board), cur:spawn(curType), hold:hold, next:queue.slice(),
        pieces:pieces, canHold:true, garbage:0, garbageOpp:0,
        garbageWaves:[], garbageOppWaves:[], lines:0, b2b:false, combo:0,
        quads:0, quadsOpp:0, backfire:false, vs:true,
      };
      var plan=null;
      try{ plan=aiASimplePlan(state); }catch(e){ plan=null; }
      if(!plan || !plan.length) plan=["hard"];
      var cc=null;
      if(q){
        try{
          cc=window.CCTopK.query(state,24).map(function(c){
            return { piece:c.piece, rotation:c.rotation, x:c.x, y:c.y, hold:c.hold, rank:c.rank, cells:ccCells(c) };
          });
        }catch(e){ cc=null; dbg.ccErr++; }
      }
      var res;
      try{ res=executePlan(board,curType,hold,queue,plan); }catch(e){ dbg.planErr++; break; }
      hold=res.hold;
      if(!res.placement || !res.placement.cells || !res.placement.cells.length){ dbg.dead++; break; }
      if(res.placement.cells.some(function(p){ return p[1]<0; })){ dbg.dead++; break; }
      if(q && cc && cc.length>=6){
        var botKey=key(res.placement.cells), botRank=-1;
        for(var k=0;k<cc.length;k++) if(key(cc[k].cells)===botKey){ botRank=k; break; }
        q.bot={ type:res.placement.type, rot:res.placement.rot, x:res.placement.x, y:res.placement.y,
          cells:res.placement.cells, plan:plan.slice(), rank:botRank };
        q.cc=cc;
        out.push(q); dbg.ok++;
      }
      pieces++;
      if(pieces>=nextWave){ pending+=4; nextWave+=12; }
      if(pending>0 && res.placement.lines===0){
        addGarbage(board,pending,rnd,dbg); pending=0;
        if(dbg.topout) break;
      } else if(res.placement.lines>0){
        pending=0;
      }
      if(boardStats(board).maxH>=20) break;
    }
  }
  async function generate(seed, count){
    seed=(seed>>>0)||1;
    await window.CCTopK.init();
    count=Math.max(1,Math.min(count||10,20));
    var dbg={ok:0,games:0,dead:0,ccErr:0,planErr:0,topout:0};
    var all=[];
    for(var g=0; g<8 && all.length<count; g++){
      dbg.games++;
      playGame((seed + g*104729)>>>0, all, count, dbg);
    }
    if(all.length<count) all=all.slice(0,count);
    if(!all.length) throw new Error("种子生成失败 " + JSON.stringify(dbg));
    window.QuizSeedGen._debug=dbg;
    return all;
  }
  window.QuizSeedGen={ generate:generate, boardChars:boardChars };
})();