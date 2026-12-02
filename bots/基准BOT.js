/* ============================================================
   基准 BOT（示例 / 模板）
   ------------------------------------------------------------
   用法：在「AI 对打实验室」左侧面板点「导入 AI-A」或「导入 基准」，
        选这个文件。对应那一侧就改由这里返回的动作驱动；点「还原」回到内置版本。
        两侧各有一个导入按钮，可以给左右装不同的 BOT。

   接口（和玩家页「人机对战 BOT 接口」同一套）：
     MatchBot.install({ name, next(state) })
       state.board  40×10 二维数组，null = 空，否则是方块类型（"I" "J" "L" "O" "S" "T" "Z"，垃圾行是 "G"）
       state.cur    { type, rot, x, y } 或 null
       state.hold   null 或类型字符串
       state.next   接下来最多 5 块（和屏幕上 NEXT 显示的块数一致）
       state.pieces 已放置块数
       state.canHold 现在能不能换牌
       state.b2b / combo  当前连击状态
       state.garbage      自己待受的垃圾行数（总量）
       state.garbageWaves 自己待受的每一波数量（数组，最早的一波在前）
       state.garbageOpp   对手待受的垃圾行数（总量）
       state.garbageOppWaves 对手待受的每一波数量
       state.lines        自己已消行数

       state.opp = {      对手一侧（就是屏幕上另一边看到的）
         board, cur, hold, next, pieces,
         garbage, garbageWaves
       }

     next(state) 每次返回一个动作：
       "left" | "right" | "cw" | "ccw" | "soft" | "hard" | "hold" | null
     注意：每块必须靠 "hard" 才会锁定（0G，没有自动下落）；返回 null 表示这一拍不动。

   这个文件只是把内置规划器包了一层（LabBotKit.plan），
   所以导入后和内置版本表现一致 —— 可以拿它当模板改。
   ============================================================ */
(function(){
  var plan = [];
  MatchBot.install({
    name: "基准（示例）",
    next: function(state){
      if(!state || !state.cur) return null;
      if(!plan.length){
        // 想自己写逻辑就替换这一行（返回动作数组），例如：plan = ["left","hard"];
        // 想做「抓 timing」可以看 state.opp（对手场地 / 当前块 / 暂存 / Next / 待受波次）
        plan = LabBotKit.plan(state) || ["hard"];
      }
      return plan.shift() || null;
    }
  });
})();
