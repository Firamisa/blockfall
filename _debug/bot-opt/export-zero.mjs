/* 把训练好的 policy JSON 导出成压缩版 src/shared/deepseek-zero.js（int8 量化 + base64，约 1/14 体积），
   并同步页面内联副本 + 生成轻量 bots/DeepSeek-Zero.js（不重复内嵌权重）。
   用法：node _debug/bot-opt/export-zero.mjs <policy.json> [out.js] */
import fs from 'node:fs';
const NO_SYNC = process.argv.includes('--no-sync');
const polPath = process.argv[2] || '_debug/bot-opt/policy-quad-roots.json';
const outPath = process.argv[3] || 'src/shared/deepseek-zero.js';
const pol = JSON.parse(fs.readFileSync(polPath, 'utf8'));
const src = fs.readFileSync(outPath, 'utf8');
const restIdx = src.indexOf('  function clone(b)');
const mlpIdx = src.indexOf('  function mlp(f){');
const simIdx = src.indexOf('  function simPlace(');
if (restIdx < 0 || mlpIdx < 0 || simIdx < 0) throw new Error('cannot locate planning code in ' + outPath);
const before = src.slice(restIdx, mlpIdx);
const after = src.slice(simIdx).replace('version:2,features:54', 'version:3,features:54,quant:"int8"');
const w = pol.weights;
const q = (W) => {
  const rows = []; const scales = [];
  for (const row of W) {
    let mx = 0; for (const v of row) mx = Math.max(mx, Math.abs(v));
    const scale = mx > 0 ? mx / 127 : 1;
    scales.push(scale);
    rows.push(row.map(v => { let x = Math.round(v / scale); if (x > 127) x = 127; if (x < -127) x = -127; return x < 0 ? x + 256 : x; }));
  }
  const bytes = [];
  for (const row of rows) for (const v of row) bytes.push(v);
  return { b64: Buffer.from(bytes).toString('base64'), scales };
};
const L1 = q(w['net.0.weight']), L2 = q(w['net.2.weight']), L3 = q(w['net.4.weight']);
const fmt = JSON.stringify;
const head = [
  '(function(){',
  '  "use strict";',
  '  var COLS=10,TOT=40,T7=["I","O","T","L","J","S","Z"];',
  '  var MEAN=' + fmt(pol.mean) + ';',
  '  var STD=' + fmt(pol.std) + ';',
  '  var Q1=' + fmt(L1.b64) + ',S1=' + fmt(L1.scales) + ',B1=' + fmt(w['net.0.bias']) + ';',
  '  var Q2=' + fmt(L2.b64) + ',S2=' + fmt(L2.scales) + ',B2=' + fmt(w['net.2.bias']) + ';',
  '  var Q3=' + fmt(L3.b64) + ',S3=' + fmt(L3.scales) + ',B3=' + fmt(w['net.4.bias']) + ';',
  '  var B64="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";',
  '  function b64dec(s){ var A=B64, out=[], n=s.length, i=0;',
  '    while(i<n){ var c1=A.indexOf(s.charAt(i++)),c2=A.indexOf(s.charAt(i++)),c3=A.indexOf(s.charAt(i++)),c4=A.indexOf(s.charAt(i++));',
  '      var k=(c1<<18)|(c2<<12)|((c3<0?0:c3)<<6)|(c4<0?0:c4);',
  '      out.push((k>>16)&255); if(c3>=0)out.push((k>>8)&255); if(c4>=0)out.push(k&255); }',
  '    return out; }',
  '  function deq(qs,scales,cols){ var u=b64dec(qs), rows=scales.length, out=new Array(rows);',
  '    for(var i=0;i<rows;i++){ var row=new Array(cols), sc=scales[i], base=i*cols;',
  '      for(var j=0;j<cols;j++){ var v=u[base+j]; if(v>127)v-=256; row[j]=v*sc; } out[i]=row; }',
  '    return out; }',
  '  var W1=deq(Q1,S1,54), W2=deq(Q2,S2,512), W3=deq(Q3,S3,256);',
  '  function mlp(f){',
  '    var h1=new Array(B1.length);',
  '    for(var i=0;i<B1.length;i++){var a=B1[i];for(var j=0;j<f.length;j++)a+=((f[j]-MEAN[j])/STD[j])*W1[i][j];h1[i]=a>0?a:0;}',
  '    var h2=new Array(B2.length);',
  '    for(var k=0;k<B2.length;k++){var b=B2[k];for(var q=0;q<h1.length;q++)b+=h1[q]*W2[k][q];h2[k]=b>0?b:0;}',
  '    var out=B3[0];for(var z=0;z<h2.length;z++)out+=h2[z]*W3[0][z];return out;',
  '  }',
].join('\n');
const next = head + '\n' + before + after;
fs.writeFileSync(outPath, next);
console.log('wrote', outPath, (next.length / 1024).toFixed(0) + 'KB');
if (!NO_SYNC) {
// 同步页面内联副本
const marker = 'DeepSeek-Zero inline module';
const suffix = '\n})();';
const mod = next.trim();
for (const page of ['src/pages/player/patch.js', 'src/pages/lab/script-5.js']) {
  const t = fs.readFileSync(page, 'utf8');
  const m = t.indexOf(marker);
  if (m < 0) { console.log('skip (no marker):', page); continue; }
  const s = t.indexOf('(function(){', m);
  const infoIdx = t.indexOf('window.DeepSeekZeroInfo=', s);
  const e = infoIdx >= 0 ? t.indexOf(suffix, infoIdx) : -1;
  if (s < 0 || e < 0) throw new Error('cannot locate inline module in ' + page);
  fs.writeFileSync(page, t.slice(0, s) + mod + t.slice(e + suffix.length));
  console.log('synced', page);
}
// 轻量 bots 导出：页面已内置 window.DeepSeekZeroPlan，这里只做 MatchBot 适配，不重复内嵌权重
const bot = [
  '/* DeepSeek-Zero — 学习版对战 BOT（policy prior + int8 量化模型）',
  '   模型权重内嵌在页面 src/shared/deepseek-zero.js（window.DeepSeekZeroPlan）；',
  '   本文件只是 MatchBot 适配器，不重复内嵌权重（保持几 KB，避免 bots/ 比游戏本体还大）。',
  '   生成：node _debug/bot-opt/export-zero.mjs <policy.json> */',
  '(function(){',
  '  var queue = [];',
  '  MatchBot.install({',
  '    name: "DeepSeek-Zero",',
  '    next: function(state){',
  '      if(!state || !state.cur) return null;',
  '      if(typeof window === "undefined" || typeof window.DeepSeekZeroPlan !== "function") return null;',
  '      if(!queue.length) queue = (window.DeepSeekZeroPlan(state) || ["hard"]).slice();',
  '      return queue.shift() || null;',
  '    }',
  '  });',
  '})();',
].join('\n');
fs.writeFileSync('bots/DeepSeek-Zero.js', bot);
console.log('wrote bots/DeepSeek-Zero.js', bot.length, 'bytes');
}