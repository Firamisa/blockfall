/* 浏览器版 CC top-K 查询：复用 coldclear-topk.wasm 的 C API */
(function(){
  "use strict";
  var SIZE = { options:28, weights:180, board:400, cand:24 };
  var CC_TYPE = ["I","O","T","L","J","S","Z"];
  var E2C = { I:0, O:1, T:2, L:3, J:4, S:5, Z:6 };
  var wasm = null, fns = null, mem = null;
  function bytesFromB64(b64){
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for(var i=0;i<bin.length;i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function init(){
    if(fns) return;
    var b64 = window.__CC_TOPK_WASM_B64;
    if(!b64) throw new Error("缺少 CC top-K wasm 数据");
    var inst = await WebAssembly.instantiate(bytesFromB64(b64), {});
    wasm = inst.instance; fns = wasm.exports; mem = fns.memory;
    var need = ["cc_alloc","cc_free","cc_default_options","cc_default_weights","cc_launch_with_board_async","cc_request_next_move","cc_get_root_candidates","cc_destroy_async","memory"];
    for(var i=0;i<need.length;i++) if(!fns[need[i]] && need[i] !== "memory") throw new Error("top-K wasm 缺少导出 " + need[i]);
  }
  function u8(){ return new Uint8Array(mem.buffer); }
  function dv(){ return new DataView(mem.buffer); }
  function ccBoard(state){
    var out = new Uint8Array(SIZE.board);
    var board = state.board || [];
    for(var r=0;r<40;r++) for(var c=0;c<10;c++){
      var cell = board[r] ? board[r][c] : null;
      if(cell) out[(39-r)*10+c] = 1;
    }
    return out;
  }
  function query(state, max, incoming){
    if(!fns) throw new Error("CC top-K 尚未 init");
    if(!state || !state.cur) return [];
    var count = Math.max(1, Math.min(max || 24, 64));
    var opt = fns.cc_alloc(SIZE.options);
    var wts = fns.cc_alloc(SIZE.weights);
    var brd = fns.cc_alloc(SIZE.board);
    fns.cc_default_options(opt); fns.cc_default_weights(wts);
    // min_nodes=2000（与现有 CC 基准一致）
    dv().setUint32(opt + 12, 2000, true);
    u8().set(ccBoard(state), brd);
    var next = [state.cur.type || "T"].concat((state.next || []).slice(0, 15));
    var plist = [];
    for(var i=0;i<next.length;i++){ var ci = E2C[next[i]]; if(ci == null) break; plist.push(ci); }
    var piecesPtr = fns.cc_alloc(4 * Math.max(1, plist.length));
    var pd = new DataView(mem.buffer);
    for(var j=0;j<plist.length;j++) pd.setInt32(piecesPtr + j*4, plist[j], true);
    var holdPtr = 0;
    if(state.hold != null && E2C[state.hold] != null){
      holdPtr = fns.cc_alloc(4);
      new DataView(mem.buffer).setInt32(holdPtr, E2C[state.hold], true);
    }
    var bot = fns.cc_launch_with_board_async(opt, wts, 0, brd, 0, holdPtr, 0, 0, piecesPtr, plist.length);
    if(!bot) throw new Error("cc_launch_with_board_async 失败");
    fns.cc_request_next_move(bot, incoming|0);
    var outPtr = fns.cc_alloc(SIZE.cand * count);
    var n = fns.cc_get_root_candidates(bot, outPtr, count) >>> 0;
    var out = [];
    var d = new DataView(mem.buffer);
    for(var k=0;k<n;k++){
      var b = outPtr + k*SIZE.cand;
      out.push({
        piece: d.getUint8(b),
        rotation: d.getUint8(b+1),
        x: d.getInt32(b+4, true),
        y: d.getInt32(b+8, true),
        hold: d.getUint8(b+12) !== 0,
        rank: d.getUint32(b+16, true),
        lines: d.getUint8(b+20),
        tspin: d.getUint8(b+21),
      });
    }
    fns.cc_destroy_async(bot);
    fns.cc_free(outPtr, SIZE.cand * count);
    if(holdPtr) fns.cc_free(holdPtr, 4);
    fns.cc_free(piecesPtr, 4*Math.max(1,plist.length));
    fns.cc_free(brd, SIZE.board);
    fns.cc_free(wts, SIZE.weights);
    fns.cc_free(opt, SIZE.options);
    return out;
  }
  window.CCTopK = { init: init, query: query, TYPES: CC_TYPE };
})();