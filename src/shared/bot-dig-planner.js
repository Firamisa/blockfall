/* DeepSeek-Quad high-terrain 7-piece dig override.
   Input: state board/cur/hold/next, api.occupied/kickTable/spawnPose
   Output: action path for the first move, or null. */
(function(){
  "use strict";
  var COLS=10, TOT=40;
  var G=(typeof window!=="undefined")?window:globalThis;
  function clone(b){ return b.map(function(r){return r.slice();}); }
  function fitsAt(board,type,rot,x,y,occ){
    var cs=occ(type,rot,x,y);
    for(var i=0;i<cs.length;i++){ var c=cs[i][0],r=cs[i][1]; if(c<0||c>=COLS||r>=TOT) return false; if(r>=0&&board[r][c]) return false; }
    return true;
  }
  function placements(board,type,occ){
    var out=[],seen={};
    for(var rot=0;rot<4;rot++) for(var x=-3;x<COLS;x++){
      if(!fitsAt(board,type,rot,x,-4,occ)) continue;
      var y=-4; while(fitsAt(board,type,rot,x,y+1,occ)) y++;
      var cells=occ(type,rot,x,y), ok=true;
      for(var i=0;i<cells.length;i++){var c=cells[i][0],r=cells[i][1]; if(r<0||r>=TOT||c<0||c>=COLS){ok=false;break;}}
      if(!ok) continue;
      var k=rot+","+x+","+y; if(seen[k])continue; seen[k]=1;
      out.push({type:type,rot:rot,x:x,y:y,cells:cells,hold:false});
    }
    return out;
  }
  function apply(board,type,cells){
    var b=clone(board); for(var i=0;i<cells.length;i++){var c=cells[i][0],r=cells[i][1]; if(r>=0&&r<TOT&&c>=0&&c<COLS)b[r][c]=type;}
    var full=[]; for(var r2=0;r2<TOT;r2++){var all=true;for(var c2=0;c2<COLS;c2++)if(!b[r2][c2]){all=false;break;}if(all)full.push(r2);}
    if(full.length){var keep=[];for(var rr=0;rr<TOT;rr++)if(full.indexOf(rr)<0)keep.push(b[rr]);while(keep.length<TOT)keep.unshift(new Array(COLS).fill(null));return{board:keep,lines:full.length};}
    return {board:b,lines:0};
  }
  function stats(board){
    var h=[],holes=0,covered=0;
    for(var c=0;c<COLS;c++){var seen=false,colH=0;for(var r=0;r<TOT;r++){if(board[r][c]){if(!seen){seen=true;colH=TOT-r;}}else if(seen){holes++;var ab=false;for(var rr=r-1;rr>=0;rr--)if(board[rr][c]){ab=true;break;}if(ab)covered++;}}h.push(colH);}
    var maxH=Math.max.apply(null,h),bump=0;for(var c2=0;c2<COLS-1;c2++)bump+=Math.abs(h[c2]-h[c2+1]);
    return {h:h,holes:holes,covered:covered,maxH:maxH,bump:bump};
  }
  function score(st,init){ return (init.covered-st.covered)*1000 + (init.holes-st.holes)*40 - st.maxH*6 - st.bump*0.5; }
  function pathTo(state,target,api){
    var bd=state.board, occ=api.occupied, kt=api.kickTable;
    if(!state.cur||target.type!==(target.hold?(state.hold||state.next[0]):state.cur.type)) return null;
    var prefix=[], start;
    if(target.hold){
      if(!state.canHold) return null;
      prefix=["hold"];
      var sp=api.spawnPose(bd,target.type);
      start={rot:sp.rot,x:sp.x,y:sp.y};
    } else start={rot:state.cur.rot|0,x:state.cur.x|0,y:state.cur.y};
    var q=[{rot:start.rot,x:start.x,y:start.y,path:prefix}], seen={};
    seen[start.rot+","+start.x+","+start.y]=1;
    function gy(rot,x,y){var g=y;while(fitsAt(bd,target.type,rot,x,g+1,occ))g++;return g;}
    for(var guard=0;q.length&&guard<6000;guard++){
      var s=q.shift();
      if(s.rot===target.rot&&s.x===target.x&&gy(s.rot,s.x,s.y)===target.y) return s.path.concat(["hard"]);
      var cand=[];
      if(fitsAt(bd,target.type,s.rot,s.x-1,s.y,occ))cand.push(["left",s.rot,s.x-1,s.y]);
      if(fitsAt(bd,target.type,s.rot,s.x+1,s.y,occ))cand.push(["right",s.rot,s.x+1,s.y]);
      if(fitsAt(bd,target.type,s.rot,s.x,s.y+1,occ))cand.push(["soft",s.rot,s.x,s.y+1]);
      var acts=["cw","ccw"];
      for(var ai=0;ai<acts.length;ai++){
        var a=acts[ai], to=(s.rot+(a==="cw"?1:3))%4, table=null;
        try{table=kt(target.type)[String(s.rot)+String(to)];}catch(e){}
        if(!table)table=[[0,0]];
        for(var ki=0;ki<table.length;ki++){var nx=s.x+table[ki][0],ny=s.y+table[ki][1];if(fitsAt(bd,target.type,to,nx,ny,occ)){cand.push([a,to,nx,ny]);break;}}
      }
      for(var ci=0;ci<cand.length;ci++){
        var m=cand[ci], k=m[1]+","+m[2]+","+m[3]; if(seen[k])continue; seen[k]=1;
        q.push({rot:m[1],x:m[2],y:m[3],path:s.path.concat([m[0]])});
      }
    }
    return null;
  }
  function plan(state,api,opt){
    if(!state||!state.cur||!state.board||!api) return null;
    opt=opt||{};
    var depth=opt.depth||7, beam=opt.beam||8;
    var board=state.board, hold=state.hold||null, cur=state.cur.type, next=(state.next||[]).slice(0,5);
    var init=stats(board);
    var rootP={type:cur};
    var rootPath=null;
    var frontier=[{board:board,hold:hold,cur:cur,next:next,path:[],lines:0,stats:init,first:null,firstPath:null}];
    var best=null;
    for(var d=0;d<depth;d++){
      var nf=[],seen={};
      for(var fi=0;fi<frontier.length;fi++){
        var s=frontier[fi]; if(!s.cur)continue;
        var acts=[];
        var ps=placements(s.board,s.cur,api.occupied);
        for(var i=0;i<ps.length;i++) acts.push({p:ps[i],hold:false,newHold:s.hold,newNext:s.next});
        if(s.hold==null){ if(s.next[0]){var qn=s.next[0];var ps2=placements(s.board,qn,api.occupied);for(var j=0;j<ps2.length;j++)acts.push({p:ps2[j],hold:true,newHold:s.cur,newNext:s.next.slice(1)});}}
        else {var ps3=placements(s.board,s.hold,api.occupied);for(var j2=0;j2<ps3.length;j2++)acts.push({p:ps3[j2],hold:true,newHold:s.cur,newNext:s.next});}
        for(var ai=0;ai<acts.length;ai++){
          var a=acts[ai], r=apply(s.board,a.p.type,a.p.cells);
          var firstPath=s.firstPath;
          if(!firstPath){
            var temp={cur:state.cur,hold:state.hold,next:state.next,canHold:state.canHold,board:state.board};
            var pp=pathTo(temp,{type:a.p.type,rot:a.p.rot,x:a.p.x,y:a.p.y,hold:a.hold},api);
            if(!pp)continue; firstPath=pp;
          }
          var ns={board:r.board,hold:a.hold?a.newHold:s.hold,cur:(a.hold?a.newNext:s.next)[0]||null,next:(a.hold?a.newNext:s.next).slice(1),path:s.path.concat([a.p]),lines:s.lines+r.lines,stats:stats(r.board),first:s.first||a.p,firstPath:firstPath};
          ns.score=score(ns.stats,init)+ns.lines*10;
          var kk=ns.board.map(function(row){return row.map(function(v){return v?"1":"0";}).join("");}).join("")+"|"+ns.hold+"|"+ns.cur+"|"+ns.next.join("");
          var old=seen[kk]; if(!old||ns.score>old.score)seen[kk]=ns;
          if(!best||ns.score>best.score)best=ns;
        }
      }
      frontier=Object.keys(seen).map(function(k){return seen[k];}).sort(function(a,b){return b.score-a.score;}).slice(0,beam);
      if(!frontier.length)break;
    }
    return best&&best.firstPath?best.firstPath:null;
  }
  G.DeepSeekDig={plan:plan, version:1};
})();
