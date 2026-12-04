/* 种子驱动的做题生成器：随机堆出中期盘面 → BOT 规划 → CC top-K */
(function(){
  "use strict";
  var E2C = { I:0, O:1, T:2, L:3, J:4, S:5, Z:6 };
  var TYPES = ["I","J","L","O","S","T","Z"]; // 引擎顺序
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
  function emptyBoard(){ var b=[]; for(var r=0;r<40;r++){ b.push(new Array(10).fill(null)); } return b; }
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
  function lockCells(board,type,rot,x,y){
    var cs = cellsOf(type,rot,x,y);
    for(var i=0;i<cs.length;i++){ var c=cs[i][0],r=cs[i][1]; if(r>=0&&r<40&&c>=0&&c<10) board[r][c]=type; }
    return cs;
  }
  function clearLines(board){
    var kept = board.filter(function(row){ return row.some(function(v){ return !v; }); });
    while(kept.length < 40) kept.unshift(new Array(10).fill(null));
    return kept;
  }
  function hardDrop(board,type,rot,x,y0){
    var y = y0 == null ? 0 : y0;
    while(fits(board,type,rot,x,y+1)) y++;
    var cells = lockCells(board,type,rot,x,y);
    var nb = clearLines(board);
    board.length = 0; for(var i=0;i<nb.length;i++) board.push(nb[i]);
    return { x:x, y:y, rot:rot, cells:cells };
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
  function boardChars(board){ return board.map(function(row){ return row.map(function(v){ return v || null; }); }); }
  function dropY(board,type,rot,x){
    var y=-2;
    while(fits(board,type,rot,x,y+1)) y++;
    return y;
  }
  function growBoard(seed, target){
    var rnd=rng32(seed ^ 0x9e3779b9);
    var bag=makeBag(rnd), board=emptyBoard();
    for(var i=0;i<target;i++){
      var type=bag();
      var cands=[];
      for(var rot=0;rot<4;rot++){
        for(var x=-2;x<10;x++){
          if(!fits(board,type,rot,x,-2)) continue;
          var y=dropY(board,type,rot,x);
          /* y 是最终锚点行；越大越低。只接受不会完全落在可见区外的落点。 */
          var cs=cellsOf(type,rot,x,y);
          var top=Math.min.apply(null, cs.map(function(p){return p[1];}));
          if(top>=0) cands.push({rot:rot,x:x,y:y});
        }
      }
      if(!cands.length) return null;
      cands.sort(function(a,b){ return b.y-a.y; });
      /* 取相对较低的一组里随机，形成堆叠但不总是同一列 */
      var lim=Math.min(cands.length, 6);
      var pick=cands[(rnd()%lim)|0];
      hardDrop(board,type,pick.rot,pick.x,pick.y);
    }
    var st=boardStats(board);
    if(st.maxH<4 || st.maxH>12) return null;
    return board;
  }
  function nextBagPieces(seed, n){
    var rnd=rng32(seed ^ 0x1234567);
    var bag=makeBag(rnd), out=[];
    for(var i=0;i<n;i++) out.push(bag());
    return out;
  }
  function simBot(state){
    var plan=null;
    try{ plan = (typeof aiASimplePlan === "function") ? aiASimplePlan(state) : ["hard"]; }catch(e){ plan=["hard"]; }
    if(!plan || !plan.length) plan=["hard"];
    var board=state.board.map(function(row){ return row.slice(); });
    var cur={ type: state.cur.type, rot: 0, x: state.cur.type === "O" ? 4 : 3, y: 20 };
    var hold=state.hold || null, q=state.next.slice();
    function spawn(t){ cur = { type:t, rot:0, x:t==="O"?4:3, y:20 }; }
    for(var i=0;i<plan.length && i<200;i++){
      var a=plan[i];
      if(a==="hold"){
        if(hold==null){ hold=cur.type; spawn(q.shift() || "T"); }
        else { var t=cur.type; spawn(hold); hold=t; }
      } else if(a==="left" || a==="right"){
        var dx = a==="left" ? -1 : 1;
        if(fits(board,cur.type,cur.rot,cur.x+dx,cur.y)) cur.x += dx;
      } else if(a==="soft"){
        if(fits(board,cur.type,cur.rot,cur.x,cur.y+1)) cur.y++;
      } else if(a==="cw" || a==="ccw"){
        if(cur.type!=="O"){
          var from=cur.rot, to=(from + (a==="cw"?1:3))%4;
          var table=null;
          try{ table = (typeof kickTable === "function") ? kickTable(cur.type)[String(from)+String(to)] : null; }catch(e){ table=null; }
          if(!table) table=[[0,0]];
          for(var k=0;k<table.length;k++){
            var kk=table[k];
            if(fits(board,cur.type,to,cur.x+kk[0],cur.y+kk[1])){
              cur.rot=to; cur.x+=kk[0]; cur.y+=kk[1]; break;
            }
          }
        }
      } else if(a==="hard"){
        var y=cur.y; while(fits(board,cur.type,cur.rot,cur.x,y+1)) y++;
        var cells=cellsOf(cur.type,cur.rot,cur.x,y);
        return { type:cur.type, rot:cur.rot, x:cur.x, y:y, cells:cells, plan:plan.slice() };
      }
    }
    var y2=cur.y; while(fits(board,cur.type,cur.rot,cur.x,y2+1)) y2++;
    return { type:cur.type, rot:cur.rot, x:cur.x, y:y2, cells:cellsOf(cur.type,cur.rot,cur.x,y2), plan:plan.slice() };
  }
  function key(cells){ return cells.map(function(p){ return p[0]+","+p[1]; }).sort().join(";"); }
  function ccCells(c){
    var type = window.CCTopK.TYPES[c.piece];
    try{ return occupied(type, c.rotation, c.x, 39 - c.y); }catch(e){ return []; }
  }
  async function generate(seed, count){
    seed = (seed >>> 0) || 1;
    await window.CCTopK.init();
    count = Math.max(1, Math.min(count || 10, 20));
    var out=[];
    var attempts=0;
    var dbg={attempts:0,boardNull:0,statsBad:0,botThrow:0,ccShort:0,botNoCells:0,ok:0};
    while(out.length<count && attempts<count*40){
      attempts++; dbg.attempts++;
      var qs = (seed + attempts * 7919) >>> 0;
      var target = 14 + (rng32(qs ^ 0x51ed270b)() % 30);
      var board = growBoard(qs, target);
      if(!board){ dbg.boardNull++; continue; }
      var st = boardStats(board);
      if(st.maxH < 4 || st.maxH > 12){ dbg.statsBad++; continue; }
      var pieces = nextBagPieces(qs, 10);
      var cur = pieces[0], hold = (attempts % 3 === 0) ? pieces[1] : null;
      var next = pieces.slice(hold ? 2 : 1, (hold ? 2 : 1) + 5);
      var q = {
        seed: seed, step: out.length + 1, pieces: target,
        cur: { type: cur, rot: 0, x: cur === "O" ? 4 : 3, y: 20 },
        hold: hold, next: next, canHold: true, beforeChars: boardChars(board), stats: st,
      };
      var state = {
        board: q.beforeChars, cur: q.cur, hold: hold, next: next.slice(),
        pieces: target, canHold: true, garbage: 0, garbageOpp: 0,
        garbageWaves: [], garbageOppWaves: [], lines: 0, b2b: false, combo: 0,
        quads: 0, quadsOpp: 0, backfire: false, vs: true,
      };
      var bot;
      try{ bot = simBot(state); }catch(e){ dbg.botThrow++; continue; }
      if(!bot.cells || !bot.cells.length){ dbg.botNoCells++; continue; }
      var cc;
      try{
        cc = window.CCTopK.query(state, 24).map(function(c){
          return { piece:c.piece, rotation:c.rotation, x:c.x, y:c.y, hold:c.hold, rank:c.rank, cells:ccCells(c) };
        });
      }catch(e){ dbg.ccShort++; continue; }
      if(!cc || cc.length < 6){ dbg.ccShort++; continue; }
      var botKey = key(bot.cells);
      var botRank = -1;
      for(var i=0;i<cc.length;i++) if(key(cc[i].cells)===botKey){ botRank=i; break; }
      q.bot = { type:bot.type, rot:bot.rot, x:bot.x, y:bot.y, cells:bot.cells, plan:bot.plan, rank:botRank };
      q.cc = cc;
      out.push(q); dbg.ok++;
    }
    window.QuizSeedGen._debug = dbg;
    if(!out.length) throw new Error("种子生成失败 " + JSON.stringify(dbg));
    return out;
  }
  window.QuizSeedGen = { generate: generate, boardChars: boardChars };
})();