/* DeepSeek-Zero — 学习版对战 BOT（policy prior + int8 量化模型）
   模型权重内嵌在页面 src/shared/deepseek-zero.js（window.DeepSeekZeroPlan）；
   本文件只是 MatchBot 适配器，不重复内嵌权重（保持几 KB，避免 bots/ 比游戏本体还大）。
   生成：node _debug/bot-opt/export-zero.mjs <policy.json> */
(function(){
  var queue = [];
  MatchBot.install({
    name: "DeepSeek-Zero",
    next: function(state){
      if(!state || !state.cur) return null;
      if(typeof window === "undefined" || typeof window.DeepSeekZeroPlan !== "function") return null;
      if(!queue.length) queue = (window.DeepSeekZeroPlan(state) || ["hard"]).slice();
      return queue.shift() || null;
    }
  });
})();