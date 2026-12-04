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
  function botPlacement(state){
    var plan=null;
    try{ plan=aiASimplePlan(state); }catch(e){ plan=null; }
    if(!plan || !plan.length) plan=["hard"];
    var board=state.board.map(function(row){ return row.slice(); });
    var res=executePlan(board, state.cur.type, state.hold||null, state.next.slice(), plan);
    if(!res || !res.placement || !res.placement.cells) return null;
    return { type:res.placement.type, rot:res.placement.rot, x:res.placement.x, y:res.placement.y,
      cells:res.placement.cells, plan:plan.slice() };
  }
  function applyCCMove(board, type, cells){
    for(var i=0;i<cells.length;i++){
      var c=cells[i][0], r=cells[i][1];
      if(r<0||r>=40||c<0||c>=10) return -1;
      if(r>=0&&r<40&&c>=0&&c<10) board[r][c]=type;
    }
    var lines=[];
    for(var r2=0;r2<40;r2++){ var full=true; for(var c2=0;c2<10;c2++) if(!board[r2][c2]){ full=false; break; } if(full) lines.push(r2); }
    if(lines.length){
      var kept=board.filter(function(row,i){ return lines.indexOf(i)<0; });
      while(kept.length<40) kept.unshift(new Array(10).fill(null));
      board.length=0; for(var j=0;j<kept.length;j++) board.push(kept[j]);
    }
    return lines.length;
  }
  function pushGarbage(board, lines, rnd){
    var hole=(rnd()%10)|0;
    for(var i=0;i<lines;i++){
      var top=board.shift();
      if(top && top.some(function(v){return v;})) return true;
      var row=new Array(10).fill(null);
      for(var c=0;c<10;c++) if(c!==hole) row[c]="G";
      board.push(row);
    }
    return false;
  }
  /* CC 完整打一局垃圾测试，记录第 15 块之后的局面；返回快照数组。 */
  function runCCGarbageGame(seed, snapshots, wantPieces, dbg, events, moves){
    var rnd=rng32(seed ^ 0x9e3779b9), bag=makeBag(rnd);
    var board=emptyBoard(), hold=null, queue=[], pieces=0;
    for(var i=0;i<8;i++) queue.push(bag());
    var pending=0, nextWave=10, waveCount=0;
    while(pieces<wantPieces){
      var curType=queue.shift(); queue.push(bag());
      if(pieces>=nextWave){
        pending += Math.min(6, 4 + Math.floor(waveCount/6));
        waveCount++; nextWave += 12;
      }
      var st=boardStats(board);
      if(pieces>=15){
        snapshots.push({
          pieces:pieces, board:boardChars(board), cur:spawn(curType),
          hold:hold, next:queue.slice(0,5), canHold:true, garbage:pending, nextWave:nextWave, stats:st,
        });
      }
      var state={
        board:boardChars(board), cur:spawn(curType), hold:hold, next:queue.slice(),
        pieces:pieces, canHold:true, garbage:pending, garbageOpp:0,
        garbageWaves:[], garbageOppWaves:[], lines:0, b2b:false, combo:0,
        quads:0, quadsOpp:0, backfire:false, vs:true,
      };
      var cc;
      try{
        cc=window.CCTopK.query(state,24,pending).map(function(c){
          return { piece:c.piece, rotation:c.rotation, x:c.x, y:c.y, hold:c.hold, rank:c.rank, lines:c.lines, tspin:c.tspin, cells:ccCells(c) };
        });
      }catch(e){ dbg.ccErr++; break; }
      if(!cc || !cc.length) break;
      var top=null;
      for(var ci=0;ci<cc.length;ci++){
        var cand=cc[ci], tt=window.CCTopK.TYPES[cand.piece];
        if(cand.hold){
          if(hold == null ? tt !== queue[0] : tt !== hold) continue;
        } else {
          if(tt !== curType) continue;
        }
        var ov=false;
        for(var k=0;k<cand.cells.length;k++){
          var cc0=cand.cells[k][0], rr=cand.cells[k][1];
          if(rr<0||rr>=40||cc0<0||cc0>=10 || board[rr][cc0]){ ov=true; break; }
        }
        if(ov) continue;
        top=cand; break;
      }
      if(!top){ dbg.dead++; break; }
      if(top.tspin>0){
        dbg.tspinTop++;
        if(top.lines>0 && pieces>=19 && events){
          var snapForQ=null;
          for(var sfix=snapshots.length-1;sfix>=0;sfix--) if(snapshots[sfix].pieces===pieces-4){ snapForQ=snapshots[sfix]; break; }
          if(snapForQ){
            events.push({ pieces:pieces, ts:top.tspin, lines:top.lines, snapshotPieces:pieces-4,
              type:window.CCTopK.TYPES[top.piece], cells:top.cells, snap:snapForQ, movesRef:moves });
          }
        }
      }
      var topType=window.CCTopK.TYPES[top.piece];
      var lines=applyCCMove(board, topType, top.cells);
      if(lines<0){ dbg.dead++; break; }
      if(top.hold){
        if(hold == null) queue.shift();
        hold = curType;
      }
      pieces++;
      if(pending>0){
        if(lines>0){ pending=0; }
        else{
          if(pushGarbage(board,pending,rnd)){ dbg.topout++; break; }
          pending=0;
        }
      }
      if(moves){
        moves.push({ pieces:pieces-1, type:topType, rot:top.rot, x:top.x, y:top.y,
          holdUsed:!!top.hold, cells:top.cells, lines:lines, tspin:top.tspin,
          boardAfter:boardChars(board) });
      }
      if(boardStats(board).maxH>=20) break;
    }
    dbg.games++;
    return pieces;
  }
  function legalCcList(cc, board, curType, hold, nextQ){
    var out=[];
    for(var i=0;i<cc.length;i++){
      var c=cc[i], t=window.CCTopK.TYPES[c.piece];
      if(c.hold){
        if(hold == null ? t !== nextQ[0] : t !== hold) continue;
      } else {
        if(t !== curType) continue;
      }
      var ov=false;
      for(var k=0;k<c.cells.length;k++){
        var x=c.cells[k][0], y=c.cells[k][1];
        if(y<0||y>=40||x<0||x>=10||board[y][x]){ ov=true; break; }
      }
      if(!ov) out.push(c);
    }
    return out;
  }
  function tsFilled(board,r,c){
    if(r<0||r>=40||c<0||c>=10) return true;
    return !!board[r][c];
  }
  function detectTSpin(boardBefore, type, rot, x, y, lines){
    if(type!=="T" || lines<=0) return { spin:false, mini:false };
    var cr=y+1, cc=x+1;
    var corners=[[cr-1,cc-1],[cr-1,cc+1],[cr+1,cc-1],[cr+1,cc+1]];
    var n=0; for(var i=0;i<4;i++) if(tsFilled(boardBefore,corners[i][0],corners[i][1])) n++;
    if(n<3) return { spin:false, mini:false };
    var fidx = rot===0 ? [0,1] : (rot===1 ? [1,3] : (rot===2 ? [2,3] : [0,2]));
    var frontBoth = tsFilled(boardBefore,corners[fidx[0]][0],corners[fidx[0]][1]) &&
                    tsFilled(boardBefore,corners[fidx[1]][0],corners[fidx[1]][1]);
    return { spin:true, mini:!frontBoth };
  }
  function simulateBot5(snap){
    var board=snap.board.map(function(row){ return row.slice(); });
    var hold=snap.hold, queue=snap.next.slice(), current=snap.cur.type;
    var moves=[], ts=0, fullTs=0, miniTs=0, lines=0;
    for(var i=0;i<5;i++){
      if(!current) break;
      var state={
        board:boardChars(board), cur:spawn(current), hold:hold, next:queue.slice(),
        pieces:i, canHold:true, garbage:0, garbageOpp:0, garbageWaves:[], garbageOppWaves:[],
        lines:0,b2b:false,combo:0,quads:0,quadsOpp:0,backfire:false,vs:true,
      };
      var plan=null;
      try{ plan=aiASimplePlan(state); }catch(e){ plan=null; }
      if(!plan || !plan.length) plan=["hard"];
      var before=board.map(function(row){ return row.slice(); });
      var res=executePlan(board,current,hold,queue,plan);
      if(!res || !res.placement) break;
      var det=detectTSpin(before,res.placement.type,res.placement.rot,res.placement.x,res.placement.y,res.placement.lines||0);
      var isTs=det.spin, isMini=det.mini;
      if(isTs){ ts++; if(isMini) miniTs++; else fullTs++; }
      lines += res.placement.lines||0;
      moves.push({ type:res.placement.type, rot:res.placement.rot, x:res.placement.x, y:res.placement.y,
        cells:res.placement.cells, lines:res.placement.lines||0, tspin:isTs, mini:isMini, plan:plan.slice() });
      hold=res.hold;
      current=queue.shift();
    }
    return { ts:ts, fullTs:fullTs, miniTs:miniTs, lines:lines, moves:moves };
  }
  async function generateTspin(seed, count){
    seed=(seed>>>0)||1;
    count=Math.max(1,Math.min(count||12,30));
    await window.CCTopK.init();
    var dbg={ok:0,games:0,ccErr:0,dead:0,tsEvents:0,botTs:0};
    var events=[];
    for(var g=0;g<4 && events.length<count;g++){
      var gameSnaps=[], gameEvents=[], gameMoves=[];
      runCCGarbageGame((seed + g*104729)>>>0, gameSnaps, 200, dbg, gameEvents, gameMoves);
      dbg.games++;
      for(var i=0;i<gameEvents.length;i++){
        var ev=gameEvents[i];
        if(ev.snap){
          var sol=[];
          for(var mi=0;mi<gameMoves.length;mi++){
            var mv=gameMoves[mi];
            if(mv.pieces>=ev.snapshotPieces && mv.pieces<=ev.pieces) sol.push(mv);
          }
          if(sol.length===5){ ev.solution=sol; events.push(ev); }
        }
      }
    }
    dbg.tsEvents=events.length;
    if(events.length<count) events=events.slice(0,events.length);
    if(!events.length) throw new Error("没有可用的 T-Spin 事件 " + JSON.stringify(dbg));
    /* 固定随机抽取 */
    var rnd=rng32(seed ^ 0x2c9277b5);
    for(var i2=events.length-1;i2>0;i2--){ var j2=(rnd()%(i2+1))|0; var t2=events[i2]; events[i2]=events[j2]; events[j2]=t2; }
    var out=[];
    for(var oi=0; oi<events.length && out.length<count; oi++){
      var ev=events[oi], snap=ev.snap;
      var bot5=simulateBot5(snap);
      if(!bot5 || bot5.moves.length<5) continue;
      if(bot5.ts>0) dbg.botTs++;
      out.push({
        seed:seed, step:out.length+1, pieces:snap.pieces, piecesToPlay:5, mode:"tspin",
        cur:snap.cur, hold:snap.hold, next:snap.next, canHold:true,
        beforeChars:snap.board, stats:snap.stats, garbage:snap.garbage,
        target:{ eventPiece:ev.pieces, ts:ev.ts, lines:ev.lines, type:ev.type, cells:ev.cells, snapshotPieces:ev.snapshotPieces },
        bot5:bot5, solution:ev.solution,
      });
      dbg.ok++;
    }
    if(!out.length) throw new Error("T-Spin 题生成失败 " + JSON.stringify(dbg));
    window.QuizSeedGen._debug=dbg;
    return out;
  }
  async function generate(seed, count, mode){
    if(mode === "tspin") return await generateTspin(seed, count);
    seed=(seed>>>0)||1;
    await window.CCTopK.init();
    count=Math.max(1,Math.min(count||30,40));
    var dbg={ok:0,games:0,dead:0,ccErr:0,planErr:0,topout:0,badTop:0,holdNull:0,snap:0,tspinTop:0,tspinHistory:0,events:0};
    var snapshots=[];
    var events=[];
    for(var g=0; g<4 && snapshots.length<count; g++){
      runCCGarbageGame((seed + g*104729)>>>0, snapshots, 200, dbg, events);
      dbg.snap=snapshots.length;
    }
    if(snapshots.length<count) throw new Error("CC 垃圾测试局面不足 " + JSON.stringify(dbg));
    /* 固定随机：从第15块后的局面里抽 30 题 */
    var order=snapshots.map(function(_,i){return i;});
    var rnd=rng32(seed ^ 0x7f4a7c15);
    for(var i=order.length-1;i>0;i--){ var j=(rnd()%(i+1))|0; var t=order[i]; order[i]=order[j]; order[j]=t; }
    var out=[];
    for(var oi=0; oi<order.length && out.length<count; oi++){
      var snap=snapshots[order[oi]];
      var state={
        board:snap.board, cur:snap.cur, hold:snap.hold, next:snap.next.slice(),
        pieces:snap.pieces, canHold:true, garbage:snap.garbage, garbageOpp:0,
        garbageWaves:[], garbageOppWaves:[], lines:0, b2b:false, combo:0,
        quads:0, quadsOpp:0, backfire:false, vs:true,
      };
      var cc;
      try{
        cc=window.CCTopK.query(state,24,snap.garbage).map(function(c){
          return { piece:c.piece, rotation:c.rotation, x:c.x, y:c.y, hold:c.hold, rank:c.rank, lines:c.lines, tspin:c.tspin, cells:ccCells(c) };
        });
      }catch(e){ dbg.ccErr++; continue; }
      var legal=legalCcList(cc, snap.board, snap.cur.type, snap.hold, snap.next);
      if(legal.length<6) continue;
      var bot=botPlacement(state);
      if(!bot) continue;
      var botKey=key(bot.cells), botRank=-1;
      for(var bi=0;bi<legal.length;bi++) if(key(legal[bi].cells)===botKey){ botRank=bi; break; }
      out.push({
        seed:seed, step:out.length+1, pieces:snap.pieces, piecesToPlay:1, mode:"single",
        cur:snap.cur, hold:snap.hold, next:snap.next, canHold:true,
        beforeChars:snap.board, stats:snap.stats, garbage:snap.garbage,
        bot:Object.assign({}, bot, {rank:botRank}),
        cc:legal,
      });
      dbg.ok++;
    }
    if(out.length<count) throw new Error("题目生成不足 " + JSON.stringify(dbg));
    dbg.events=events.length;
    window.QuizSeedGen._debug=dbg;
    window.QuizSeedGen._events=events;
    return out;
  }
  window.QuizSeedGen={ generate:generate, boardChars:boardChars };
})();