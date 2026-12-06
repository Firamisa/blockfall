/* ============================================================
   DeepSeek-Quad（内置对战 BOT） · 完整导出
   ------------------------------------------------------------
   由 tools/gen-bots.mjs 自动生成，请勿手改（改 src/shared/deepseek-quad.js 后重新生成）。
   内容：简单规划器原文 + 引擎依赖检查 + MatchBot 包装。
   策略：留一口 1 列宽、4 行深的井，I 竖放四消；其余列铺平；ATTACK / DIG 两个模式自动切换。
   依赖：TOT / COLS / BUF / SPAWN_UP / SHAPES / occupied / kickTable / attackLines / sfxComboAttack
   ============================================================ */
(function(){
  "use strict";
  var NEED = ["TOT","COLS","BUF","SPAWN_UP","SHAPES","occupied","kickTable","attackLines","sfxComboAttack"];
  (function(){
    var miss = [];
    for(var i=0;i<NEED.length;i++){
      try{ if(typeof eval(NEED[i]) === "undefined") miss.push(NEED[i]); }catch(e){ miss.push(NEED[i]); }
    }
    if(miss.length) throw new Error("导出的简单 BOT 缺少引擎依赖: " + miss.join(", "));
  })();

/* ======================== 简单规划器源码 ======================== */
/* ============================================================================
   DeepSeek-Quad（「一井四消」策略）
   ----------------------------------------------------------------------------
   这是玩家页「对战 BOT」/ 实验室 AI-A 用的**独立、干净**的规划器，替代原来 300+ 全局开关、
   多预设叠加的调参式规划路径。参数集中在文件顶部常量区，便于 A/B。

   一句话策略：
     留一口井（宽度 1 列、深度 4 行），把其它列铺平；等 I 块来了竖着放进井里
     → 四消 = 4 行攻击 + B2B 1 行 = 5 行攻击；对手送来的垃圾波缺口列天然就是井，
     优先拿它做四消（免费深度）。I 没到位时把 I 存进 HOLD 等井深够了再用。

   两个模式（每块按盘面自动切换）：
     ATTACK：没有「被埋的洞」→ 维护井、把底部 4 行（除井列）铺满，攒四消；
     DIG   ：有被埋的洞 / 堆太高（maxH≥16 或 洞≥3 或 12 行以上且有洞）→ 优先填洞、消行降压。
   注意：不再有 PANIC「只许消行」模式——纯消行可能反而挖不开洞，高堆统一交给 DIG 评估。
   单人（六三堆叠）不用本文件：实验室「单人」走经典规划器的 6-3 井位打法。

   搜索：
     1) 从生成位 BFS 枚举所有可达的「静止姿态」（left/right/cw/ccw/soft 全部动作，
        含踢墙；T 块额外区分最后一步是不是旋转，保住 T-Spin 判定链路）；
     2) 当前块 + HOLD 分支（把当前块存进 HOLD、改打换出来的那块）为根候选；
     3) 堆叠 beam（STACK_BEAM_ON=1，默认）：深层继续枚举所有硬降落点，按
        「累计攻击 + 落完局面分」保留 STACK_BEAM 条路线，最多看 STACK_DEPTH 块；
     4) 旧路径（STACK_BEAM_ON=0）：当前块 + 下 1 块（beam 宽度 8）的浅层搜索。
     挖掘救援同样用 beam：信息边界 = 当前块 + HOLD + 5 NEXT（最多 7 块），不设时间预算。

   评估（1 行攻击 = 100 分）：
     + 攻击（用引擎 attackLines 原口径：四消/T-Spin/B2B/combo/全消）
     + 井深/四消进度：底部连续「只缺井列这一格」的行数、底部 4 行已填格数
     - 洞、洞被埋深度、高度、表面崎岖、超过危险高度
     - 非四消地占用井列、消 1~3 行（会断 B2B）
     - 顶出安全：0 消行会吃下最老一波垃圾并在下一块前抬起；抬起后出块被堵的落点重罚
       （SPAWN_SAFE_PENALTY；BOT 侧没有 Clutch，所以高地形时不再按全局 maxH 硬过滤候选）
     + 井深不够时把 I 存进 HOLD

   依赖（引擎全局，页面和 Worker 沙箱里都有）：
     TOT, COLS, BUF, SPAWN_UP, SHAPES, occupied, kickTable, attackLines, sfxComboAttack
   对外：window.aiASimplePlan(state) → 动作数组（末尾一定是 "hard"）；
    历史 API 名保留，文件已改名为 src/shared/deepseek-quad.js。
   搜索：BFS 会枚举「软降 + 横移/旋转进入屋檐/凹槽」的可达软降落点（不只出生列硬降 ghost），
   每个可达静止落位都会作为候选；能硬降到底的落点仍优先给最短计划。
   ============================================================================ */
(function () {
  "use strict";

  /* ---------------------------------------------------------------- 常量 */
  var DEPTH = 3;          /* 含当前块共看几块（2026-12-04 深搜升级：depth3 自对弈攻击 +65%，规划中位 ~147ms）
                             ⚠ 2026-12-04 实测（_debug/bot-opt/probe-depth-patch.mjs）：BEAM_FRESH=0 时，
                             DEPTH=4 与 DEPTH=3 的决策逐块完全相同 —— beam 的「保底幽灵项」占排序优势，
                             加深层不改变最终选择。要加深必须先开 BEAM_FRESH 并重新校准评估，不能只调 DEPTH。 */
  var BEAM = 8;           /* 每层保留几条路线 */
  var EXPAND2 = 24;       /* 第 2 层最多展开根层前 N 个候选（控耗时） */
  /* ---- 堆叠 beam（2026-12-05，把挖掘用的 beam 同样用于堆叠规划） ----
     旧 beamSearch 用「干净落点」启发式 + 幽灵项，深度 3；这里改成按块数的真 beam：
     根层沿用 candidates（可执行软降/HOLD/T-Spin 计划），深层枚举所有硬降落点，
     每层按 [累计攻击 + 落完局面分] 保留 STACK_BEAM 条路线；不读墙钟。
     STACK_BEAM_ON=0 时完全不启用（行为 = 旧 beamSearch，便于 A/B）。 */
  var STACK_BEAM_ON = 1;      /* 2026-12-05 A/B 后默认开启：solo 0.4 单消/100、selfplay 4-2 胜旧 beam */
  var STACK_DEPTH = 4;        /* 含当前块一共看几块（最多到可见 7 块） */
  var STACK_BEAM = 8;         /* 每层保留路线数 */
  var STACK_ROOT_KEEP = 8;    /* 根候选按立即分保留前 N 个再展开 */
  /* 安全兜底：有垃圾待受时改用旧 beamSearch（它在 seed7/8 的早期垃圾局更稳）。
     0 = 不用；1 = 有垃圾待受时用旧 beam；2 预留（未来可加 DIG 场景）。 */
  var STACK_OLD_FALLBACK = 1;
  var STACK_OLD_FALLBACK_MIN = 0;  /* 旧 beam 兜底：待受垃圾至少多少行才触发（0=任意>0） */
  var STACK_OLD_FALLBACK_MAX = 0;  /* 旧 beam 兜底：待受垃圾最多多少行才触发（0=不设上限；用于「只在小波时兜底」实验） */
  var STACK_OLD_FALLBACK_BIG_H = 0; /* 大波（超过 MAX）时，只在 maxH <= 该值时兜底（0=不启用；实验用） */
  var STACK_HEIGHT_W = 0;     /* 堆叠 beam 评分：每行 maxH 的罚分（0=旧口径；A/B 用） */
  var STACK_ATK_W = 1;        /* 堆叠 beam：累计攻击权重（1=旧口径；A/B 用） */
  var W_ATK = 100;        /* 每 1 行攻击 */
  var W_HOLE = 20;        /* 每个洞格的罚分（2026-12-06 按用户方向下调 48→20；洞数本身不再主导） */
  var W_COVER = 2;        /* 洞被埋深度 cover 的简单罚分（cover 太复杂，改用下方 dig 难度特征为主） */
  var W_RUN = 16;         /* 「只缺井列」的连续行数（上限 4）每行 */
  var W_FILL = 12;        /* 底部 4 行（除井列）每填 1 格 */
  var W_OCC_WELL = 1000;  /* 非四消地占用井列（2026-12-06 按用户方向 2600→1000） */
  /* ---- 吃垃圾风险建模（2026-12-04 实验开关；默认 0 = 关闭，行为与旧版逐字节一致） ----
     机制：0 消行锁定会吃下最老一波垃圾，并在下一块出场前抬起；抬起会把这一波的「缺口列」
     埋到已有堆下面 —— 如果缺口列原本有块，它底部会出现若干「永远填不回去」的洞。
     规划时不知道缺口列（引擎在抬升时随机），所以用期望值：
       预计新埋洞 ≈ 最老波行数 × 非空列比例；
       抬起后高度 ≈ 当前 maxH + 行数（全空盘面时 ≈ 行数-1）。
     只影响「有垃圾待受且这手 0 消行」的候选，用来阻止 BOT 为了等 I 四消而硬吃垃圾。 */
  var W_RISE_HOLE = 0;    /* 预计被埋的缺口洞每格额外罚分（在 W_HOLE 之外再加） */
  var W_RISE_HEIGHT = 0;  /* 抬起后预计 maxH 超过 DANGER_H 的每行罚分（≥HIGH_DANGER_H 再 ×4） */
  var W_OCC_WELL_EMERGENCY = 1000; /* 有垃圾待受时，为消行避免吃垃圾而占井列的罚分（默认=W_OCC_WELL） */
  var W_EMERG_MIN_GARBAGE = 0;     /* 启用「紧急占井」所需的最小待受行数（0=任意>0；试验：3/4） */
  var W_EMERG_MIN_H = 0;           /* 启用「紧急占井」所需的最小 maxH（0=不限；试验：8/10） */
  var W_EMERG_MIN_EFFH = 0;        /* 启用「紧急占井」所需的最小有效高度 maxH+min(8,待受行数)（0=不限；试验：16） */
  var W_BREAK_B2B = 0;    /* 普通消行（断 B2B）的额外罚分：0 = 放开，允许打 Combo 增加攻击；四消仍靠攻击值优先 */
  var W_TS_SINGLE_BAD = 400;   /* 会堵洞/占井/增加覆盖的 TSS/Mini 额外罚分 */
  var W_TS_SINGLE_CLEAN = 0;   /* 干净的 TSS/Mini（不新造洞、不占井、不增加覆盖）不额外罚：TSS 也有不堵洞的解法 */
  /* T-Spin 槽特征（用户纠错数据：BOT 会破坏/不搭 T 槽，而人会在 next 里 T 临近时保留/搭槽）。 */
  var W_TSLOT = 0;         /* T 槽基础分（T1 单侧缺口） */
  var W_TSLOT_PIT = 0;     /* 单侧屋檐 pit 槽额外分（可踢墙进 TSD） */
  var W_TSPIN_EXEC = 0;   /* 实际 T-Spin 消行（旋转进槽）的额外奖励；0=关 */
  var W_DIG_LINE = 60;    /* DIG 模式每消 1 行 */
  var W_GARBAGE_LINE = 160; /* 有垃圾待受时每「抵消 1 行攻击」的额外奖励（2026-12-06 改为按抵消攻击计，不再按消行数）*/
  var W_GARBAGE_CANCEL = 1;  /* 1 = 有垃圾待受时直接按「消行产生的攻击数 atk」给奖励；0 = 旧口径按消行数 */
  var W_GARBAGE_CLEAR = 0;  /* 消掉「含 G 的垃圾行」额外奖励/行（0=旧口径；随机垃圾稳定测试用） */
  var W_GARBAGE_FILL = 0;   /* 把一个块填进「含 G 垃圾行」的空格（堵住垃圾洞）额外奖励/格 */
  var W_GAP_OPEN = 0;      /* 每清掉 1 个「堵在垃圾缺口上方」的块 / 每打开 1 个缺口 的奖励 */
  /* ---- 地形补充项（2026-12-06，参考 Cold Clear / StackRabbit 在垃圾局面下的评估）----
     诊断（_debug/bot-opt/probe-terrain.mjs）：本 BOT 死亡前 15 块的盘面 vs CC 全程：
       洞深(maxHoleDepth) 9.5 vs 2.1、cover 71 vs 8、被封垃圾缺口格 68 vs 7、maxH 19.6 vs 8.1；
     即「洞不深的时候都能活，一旦洞被埋深到 7~15 格就必死」。现有 cover 是线性的，
     埋深 10 格只罚 2×10=20（还不到 1 个洞），无法表达「深洞挖不动」的质变。
     CC 的 covered_cells 用「每列最上方洞之上的实心格数、截断 6、再平方」；
     StackRabbit 用 guaranteedBurns（带洞行数）表示「还要消几行才见底」。 */
  var COVER_SQ_CAP = 6;    /* 每列封埋深度截断上限（CC covered_cells 同口径） */
  var W_COVER_SQ = 0;      /* 每列封埋深度 min(depth,6) 的平方和 的罚分（0=关，实验用） */
  /* 「先挖更上方的洞」相关开关（2026-12-06 用户指正：cover 汇总每个洞的埋深，同一摞实心格被
     同一列的多个洞重复计数，深埋多行垃圾时 cover 会爆到几百；真正有意义的是「每列最上方洞
     还要清多少行才够得着」，即 CC covered_cells 的口径）。 */
  var W_COVER_TOP = 0;     /* 每列最上方洞埋深（截断 6）之和的罚分（附加项，0=关） */
  /* 「不同列的洞也先看最上方的」：全盘最浅那个洞（跨列取最小埋深）才是下一块/下一两行
     真正够得着的目标。coverTop 是对各列最上方洞求和，可能被很多列摊平；这里单独把
     「最容易挖到的那个洞还差几行」作为一阶信号：minHoleDepth 越大 = 连最上方的洞都很深。 */
  var W_MIN_HOLE = 0;      /* 全盘最浅洞埋深（截断 6）的罚分（0=关；实测有反向激励，见 STATUS） */
  var DIG_MIN_HOLE = 0;    /* >0 时挖掘目标里加 minHoleDepth*DIG_MIN_HOLE（0=关） */
  /* 「填上方洞优先」的正确做法：静态罚 minHoleDepth 会让 BOT 不敢填掉最容易的洞（填掉后
     最小埋深反而变大）→ 实测存活 15~30%。改成**候选级奖励**：这一手真正填掉了哪些洞、
     其中埋深 <= FILL_SHALLOW_DEPTH 的浅洞给更高奖励，跨列一起算（不按列分别看）。 */
  var W_FILL_SHALLOW = 0;  /* 填掉一个「浅洞」(埋深<=FILL_SHALLOW_DEPTH) 的奖励（0=关） */
  var W_FILL_DEEP = 0;     /* 填掉一个「深洞」的奖励（0=关；通常应小于浅洞） */
  var FILL_SHALLOW_DEPTH = 2;
  var COVER_TOPMOST = 1;   /* 1 = cover 用「每列最上方洞埋深(截断6)」而不是「每个洞的埋深求和」
                              （2026-12-06 改默认：旧口径对同列多个洞重复计数同一摞实心格，
                                深埋多行垃圾时 cover 会到 200+；换成每列只算最上方洞后，
                                44 seeds 随机垃圾 68%→82%、固定垃圾 64%→86%。保留 0 可回旧口径） */
  var DIG_COVER_TOP = 0;   /* >0 时挖掘搜索目标用 coverTop*DIG_COVER_TOP 作为封埋成本（0=旧口径 cover*2） */
  var W_BURN = 0;          /* 「带洞行」每行罚分：带洞行 = 必须先把洞填掉才能消的行（0=关） */
  var W_GAP_SEAL = 0;      /* 把垃圾缺口「从上方封死」时每个新增封堵格的罚分（0=关） */
  var REPAIR_ON = 0;       /* 有垃圾行且盘面有洞时进入 repair 模式：主动清上层，把垃圾缺口打开 */
  var W_REPAIR_LINE = 0;   /* repair 模式每消 1 行的奖励（配合 W_GAP_OPEN 用） */
  /* 专用 recovery planner：垃圾行/洞出现时，用「可达落点（含 tuck）」搜 3~4 块，
     目标是打开缺口→填洞→清垃圾行；不参与正常堆叠。 */
  var RECOVERY_ON = 0;
  var RECOVERY_DEPTH = 3;
  var RECOVERY_BEAM = 5;
  var RECOVERY_MIN_HOLES = 2;
  /* 挖洞难度特征：用挖掘式 beam 估算「最少再放几块能把洞挖到 0」。
     洞被埋深不是简单表达式能覆盖的，用这个搜索代价给根候选做惩罚/奖励。 */
  var W_DIG_COST = 0;
  var DIG_COST_DEPTH = 4;
  var DIG_COST_BEAM = 3;
  var DIG_COST_TOP = 6;
  var W_GARBAGE_ATK = 0;    /* >0 时改用「攻击值」而不是消行数给防垃圾奖励（本引擎单消 0 攻击 → 单消不再被奖励；
                               默认 0 = 旧口径，试验 120/200） */
  var W_HOLD_I = 600;     /* 井深不够时把 I 存进 HOLD */
  var W_HOLD_I_QUAD = 50;  /* 存 I 后，换出来的块落点若能让「换回 I」立即四消**且清掉垃圾行**，给该落点的额外奖励（cover 权重上调后需加大，避免丢掉 hold-I 四消） */
  var W_BUMP = 1;         /* 表面崎岖度 */
  /* 普通消 1 行在本引擎攻击表里 = 0 攻击（attackLines(1)=0）：只在「防吃垃圾」上有价值。
     垃圾训练数据显示单消占 43% 的消行、却贡献 0 攻击（atk/line 0.80，用户手打约 1.1）。
     在安全局面给单消加罚，逼 BOT 要么攒四消/双消，要么在低风险时主动吃垃圾（缺口列当井）。 */
  var W_SINGLE_CLEAR = 0; /* 单消罚分（默认 0=关；试验 150/300） */
  var SINGLE_SAFE_H = 12; /* 只有 maxH <= 此值（安全局面）才罚单消；危险局面不罚（保命优先） */
  var W_DEAD_H = 30;      /* maxH > 15 后每行罚分（2026-12-06 按用户方向 55→30） */
  var W_HEIGHT_ALWAYS = 0; /* 任意高度每行罚分（0=旧口径；随机垃圾稳定测试用，逼 BOT 保持低堆） */
  var W_HEIGHT_CLEAR = 0; /* 高堆时「消行降压」的额外奖励/行（软 PANIC：只加奖励，不强制）；0=关 */
  var W_HIGH_RISK = 200;  /* maxH ≥ 16 后每行罚分（2026-12-06 按用户方向 420→200） */
  var DANGER_H = 15;
  var HIGH_DANGER_H = 16;
  var MAX_H = 19;         /* 高地形软惩罚阈值：落完 >= 这个高度在 scoreBoard 里重罚（不再硬过滤候选） */
  var DIG_HOLES = 3;      /* 洞 ≥ 这个数切 DIG */
  var DIG_HIGH_H = 12;
  var DIG_HIGH_HOLES = 2;
  /* 无空列但堆不高时（例如刚挖完降下来），旧行为直接进永久 DIG → 一直散消。
     RECOVER_ON=1：选最低列当「目标井」，先把它上面的旧块清掉（清空该列），再恢复四消堆叠。
     只影响「没有完全空列、且 maxH<16、洞<3」的局面；危险局面仍走 DIG。 */
  var RECOVER_ON = 0;
  var W_WELL_OPEN = 200;  /* recover：目标井列高度每被清掉 1 行的奖励（旧块清掉 → 离空列更近） */
  var HOLD_PENALTY = 6;
  /* 挖掘救援：不设思考时间 / 展开预算。搜索只用页面上可见的信息 ——
     当前块 + HOLD + 5 NEXT（最多 7 块）；队列耗尽或挖通自然结束。
     DIG_BEAM 只是每层保留的路线数（搜索宽度），不是时间截断。 */
  var DIG_BEAM = 8;
  /* 挖掘救援只用于「有垃圾」的局面：无垃圾/无垃圾残留时，自造洞交给普通 DIG 评估，
     否则会为了挖自造洞把堆越挖越高（无压力堆死的主因）。0=旧行为（任何 DIG 局面都启用）。 */
  var DIG_RESCUE_GARBAGE_ONLY = 1;
  /* 堆叠 beam 启用时：DIG 局面里洞已经不少、但当前评估这一手消不到行 → 直接跑挖掘搜索
     （不再等高堆 maxH≥16 才救）。用户口径：堆叠结果不理想就转挖掘。
     0 = 旧行为（只救 maxH≥16 / cover≥10 的高堆卡死）。 */
  var DIG_TRIGGER_HOLES = 0;   /* 默认关：保持已验证的「高堆才救急」；调试可设 3 提前转挖掘 */
  var DIG_GARBAGE_TRIGGER = 0; /* 1 = 盘面有垃圾行/洞时也允许跑挖掘搜索（不再等 maxH>=16） */
  /* 挖掘搜索没找到「更少洞」时：1 = 洞数不增加（等于当前最优）也接受它的计划。
     用于「堆叠结果不理想、但 7 块内挖不通」的局面，至少按挖掘的覆盖/高度目标走。 */
  var DIG_ACCEPT_EQUAL = 0;
  var digLast = { depth: 0, solved: false, expands: 0, firstHoles: -1, endHoles: -1 };
  /* ---- 架构实验开关（2026-12-04 MiniMax-M4 分析；默认全 0 = 旧行为不变，验证后再改默认） ----
     BEAM_FRESH：beam 去掉「保底幽灵项」（父节点自己进下一层参与排序，实际没落子），并每节点重算 ctx
       （井列/模式不再冻结在根层）。分析指出幽灵项占 30% 槽位、55% 决策被它拿走（D1/D2）。
     HOLD_BONUS_IN_BEAM：hold 根的 W_HOLD_I/HOLD_PENALTY 奖励计入 beam 的 cum，让「存 I 等井」真正影响选择（D5）。
     DIG_RESCUE_V2：DIG 救援放宽触发（消行但不减洞也算卡死）并改用「末端洞数」接受判据（D4；旧判据 87% 误拒）。
     EFF_H_GARBAGE：危险高度按 maxH + min(8, 待受垃圾) 计，让高堆+大波垃圾被提前感知（D6）。 */
  var BEAM_FRESH = 0;
  var HOLD_BONUS_IN_BEAM = 0;
  var DIG_RESCUE_V2 = 0;
  var EFF_H_GARBAGE = 0;

  /* ---- 顶出防护（2026-12-05） ----
     引擎规则：这块 0 消行 → 吃下自己待受攻击的最老一波垃圾，并在**下一块出块前**整波抬起。
     抬起会让 maxH 再涨 4~8 行；BOT 侧没有 Clutch 兜底，抬完标准生成位放不下就直接顶出。
     以前候选评估完全不知道这件事：高堆时 0 消行照落，抬升后掉进「全局 maxH >= MAX_H 全部过滤」
     的死区，roots 为空又回退成 ["hard"] 盲落 → 用户看到的「高地形降智」。
     现在：
       1) 每个候选都先模拟「这一手会不会吃垃圾 + 抬起后下一块还能不能出块」，会顶出的落点重罚；
       2) 去掉候选级的 MAX_H 硬过滤（MAX_H 只作为 scoreBoard 里的软惩罚），
          高地形时不再因为「全局最高列」把全部落点过滤空，保留真实的挖洞/消行落点。 */
  var SPAWN_SAFE_PENALTY = 1000000;  /* 普通候选：会让下一块出块顶出的落点罚分 */

  /* ---------------------------------------------------------------- 几何 */
  function fits(grid, type, rot, x, y) {
    var cells = occupied(type, rot, x, y);
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i][0], r = cells[i][1];
      if (c < 0 || c >= COLS || r >= TOT) return false;
      if (r >= 0 && grid[r][c]) return false;
    }
    return true;
  }
  function cloneGrid(g) {
    var o = [];
    for (var r = 0; r < TOT; r++) o.push(g[r].slice());
    return o;
  }
  function fitsSpawn(grid, type, rot, x, y) {
    if (!fits(grid, type, rot, x, y)) return false;
    var cells = occupied(type, rot, x, y);
    for (var i = 0; i < cells.length; i++) if (cells[i][1] < 0) return false;
    return true;
  }
  /* 换牌后那块的实际生成姿态（engine.findSpawn 同口径：标准位被占时向上抬） */
  function spawnPose(grid, type) {
    var x0 = type === "O" ? 4 : 3;
    for (var up = 0; up <= SPAWN_UP; up++) {
      var y0 = BUF - up;
      if (fitsSpawn(grid, type, 0, x0, y0)) return { rot: 0, x: x0, y: y0 };
    }
    return { rot: 0, x: x0, y: BUF };
  }

  /* 放一块 + 消行（不修改原盘面）。返回 {grid, lines, spin, perfect, cells} */
  function simPlace(grid, type, rot, x, y, lastRot, lastKick) {
    var g = cloneGrid(grid);
    var cells = occupied(type, rot, x, y);
    var garbFill = 0;
    var wantGarbFill = W_GARBAGE_FILL > 0;
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i][0], r = cells[i][1];
      if (r >= 0 && r < TOT && c >= 0 && c < COLS) {
        if (wantGarbFill && !grid[r][c]) {
          for (var gc = 0; gc < COLS; gc++) if (grid[r][gc] === "G") { garbFill++; break; }
        }
        g[r][c] = type;
      }
    }
    /* T-Spin 判定：与 engine.detectSpin 完全同口径（中心 4 斜角 ≥3 + mini 规则） */
    var spin = { spin: false, mini: false };
    if (type === "T" && lastRot) {
      var cr = y + 1, cc = x + 1;
      var corners = [[cr - 1, cc - 1], [cr - 1, cc + 1], [cr + 1, cc - 1], [cr + 1, cc + 1]];
      function cst(rr, col) {
        if (col < 0 || col >= COLS || rr >= TOT) return 1;
        if (rr < 0) return 0;
        return grid[rr][col] ? 1 : 0;
      }
      var filled = 0;
      for (var q = 0; q < 4; q++) filled += cst(corners[q][0], corners[q][1]);
      if (filled >= 3) {
        var fidx;
        if (rot === 0) fidx = [0, 1];
        else if (rot === 1) fidx = [1, 3];
        else if (rot === 2) fidx = [2, 3];
        else fidx = [0, 2];
        var fb = cst(corners[fidx[0]][0], corners[fidx[0]][1]) && cst(corners[fidx[1]][0], corners[fidx[1]][1]);
        spin = { spin: true, mini: lastKick === 4 ? false : !fb };
      }
    }
    var full = [], skip = {}, garbLines = 0;
    var wantGarbLines = W_GARBAGE_CLEAR > 0;
    for (var r2 = 0; r2 < TOT; r2++) {
      var s = true;
      for (var c2 = 0; c2 < COLS; c2++) if (!g[r2][c2]) { s = false; break; }
      if (s) {
        full.push(r2); skip[r2] = 1;
        if (wantGarbLines) for (var g2 = 0; g2 < COLS; g2++) if (g[r2][g2] === "G") { garbLines++; break; }
      }
    }
    var lines = full.length, perfect = false;
    if (lines > 0) {
      perfect = true;
      for (var r3 = 0; r3 < TOT && perfect; r3++) {
        if (skip[r3]) continue;
        for (var c3 = 0; c3 < COLS; c3++) if (g[r3][c3]) { perfect = false; break; }
      }
      var keep = [];
      for (var r4 = 0; r4 < TOT; r4++) if (!skip[r4]) keep.push(g[r4]);
      while (keep.length < TOT) keep.unshift(new Array(COLS).fill(null));
      g = keep;
    }
    return { grid: g, lines: lines, spin: spin, perfect: perfect, cells: cells, garbLines: garbLines, garbFill: garbFill };
  }

  function gridHasGarbage(g) {
    for (var r = 0; r < TOT; r++) {
      var row = g[r];
      for (var c = 0; c < COLS; c++) if (row[c] === "G") return true;
    }
    return false;
  }

  /* 垃圾行/缺口分析：返回含 G 的行、每行空格（缺口）位置，以及「缺口上方被多少块封住」。
     用于 recovery：先把封住缺口的块清掉，才能把块填进垃圾洞。 */
  function garbageInfo(g) {
    var rows = [], gaps = [], blocked = 0, open = 0;
    for (var r = 0; r < TOT; r++) {
      var hasG = false;
      for (var c = 0; c < COLS; c++) if (g[r][c] === "G") { hasG = true; break; }
      if (!hasG) continue;
      rows.push(r);
      for (var c2 = 0; c2 < COLS; c2++) {
        if (g[r][c2]) continue;
        gaps.push([r, c2]);
        var blk = 0;
        for (var rr = r - 1; rr >= 0; rr--) if (g[rr][c2]) blk++;
        if (blk > 0) blocked += blk; else open++;
      }
    }
    return { rows: rows, gaps: gaps, blocked: blocked, open: open };
  }

  /* ---------------------------------------------------------------- 盘面特征 */
  /* 这一手落下的格子里，哪些原本是「洞」，以及它们的埋深（用于浅洞/深洞填充分开奖励）。
     埋深 = 该格上方同一列的实心格数；跨列统一判定，不按列各自排序。 */
  function fillDepthsBefore(grid, cells) {
    var shallow = 0, deep = 0;
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i][0], r = cells[i][1];
      if (r < 0 || r >= TOT || c < 0 || c >= COLS) continue;
      if (grid[r][c]) continue;
      var d = 0;
      for (var rr = r - 1; rr >= 0; rr--) if (grid[rr][c]) d++;
      if (d <= 0) continue;
      if (d <= FILL_SHALLOW_DEPTH) shallow++; else deep++;
    }
    return { shallow: shallow, deep: deep };
  }

  function boardStats(g) {
    var h = [], holes = 0, cover = 0, coverSq = 0, coverTop = 0, holeRows = 0;
    var minHoleDepth = -1, shallowHoles = 0;
    var needCS = W_COVER_SQ > 0, needBurn = W_BURN > 0;
    var firstHoleRow = (needCS || needBurn) ? new Array(COLS) : null;
    for (var c = 0; c < COLS; c++) {
      var seen = false, colH = 0, above = 0, firstDepth = -1;
      for (var r = 0; r < TOT; r++) {
        if (g[r][c]) { if (!seen) { seen = true; colH = TOT - r; } above++; }
        else if (seen) {
          holes++; cover += above;
          if (above <= 2) shallowHoles++;
          if (firstDepth < 0) {
            firstDepth = above;
            if (firstHoleRow) firstHoleRow[c] = r;
            if (minHoleDepth < 0 || above < minHoleDepth) minHoleDepth = above;
          }
        }
      }
      h.push(colH);
      if (firstDepth > 0) {
        /* 每列「最上方洞」的埋深：只需清掉它上面这些行，这一列的洞才开始可填。
           和 cover 的区别：cover 对同列每个洞都累加同样的上方实心格（多行垃圾封死时
           会按「洞数×堆高」重复计数），coverTop 每列只算一次。 */
        var dt = firstDepth > COVER_SQ_CAP ? COVER_SQ_CAP : firstDepth;
        coverTop += dt;
        if (needCS) coverSq += dt * dt;
      }
      if (firstHoleRow && firstHoleRow[c] === undefined) firstHoleRow[c] = -1;
    }
    if (needBurn) {
      /* 带洞行（guaranteed burns）：任何「有洞」的行在洞被填掉之前都消不掉 */
      for (var rb = 0; rb < TOT; rb++) {
        for (var cb = 0; cb < COLS; cb++) {
          if (!g[rb][cb] && firstHoleRow[cb] >= 0 && rb > firstHoleRow[cb]) { holeRows++; break; }
        }
      }
    }
    var maxH = 0, bump = 0;
    for (var c4 = 0; c4 < COLS; c4++) {
      if (h[c4] > maxH) maxH = h[c4];
      if (c4 > 0) bump += Math.abs(h[c4] - h[c4 - 1]);
    }
    if (minHoleDepth < 0) minHoleDepth = 0;
    return { h: h, holes: holes, cover: COVER_TOPMOST > 0 ? coverTop : cover, coverAll: cover,
             coverTop: coverTop, coverSq: coverSq, holeRows: holeRows,
             minHoleDepth: minHoleDepth, shallowHoles: shallowHoles, maxH: maxH, bump: bump };
  }

  /* 四消进度 1：从底部往上连续「只缺 W 这一格」的行数（=4 就是现成四消） */
  function missRun(grid, W) {
    var run = 0;
    for (var r = TOT - 1; r >= 0; r--) {
      var ec = -1, n = 0;
      for (var c = 0; c < COLS; c++) if (!grid[r][c]) { n++; ec = c; }
      if (n === 1 && ec === W) run++; else break;
    }
    return run;
  }
  /* 四消进度 2：底部 4 行除井列外已填格数（最多 36） */
  function fillTarget(grid, W) {
    var filled = 0, last = TOT - 4;
    for (var r = TOT - 1; r >= last; r--) {
      for (var c = 0; c < COLS; c++) {
        if (c === W) continue;
        if (grid[r][c]) filled++;
      }
    }
    return filled;
  }

  /* ---------------------------------------------------------------- 井列 / 模式 */
  /* ctxFromStats：用已经算好的 boardStats 建 ctx（堆叠 beam 每个子局面都要算分，
     避免 boardStats 重复扫两遍）。 */
  function ctxFromStats(grid, stats) {
    var runs = new Array(COLS);
    for (var c0 = 0; c0 < COLS; c0++) runs[c0] = missRun(grid, c0);
    /* 井列 = 当前「只缺这一格」的连续行数最多的**完全空的列**。
       ⚠ 必须是完全空的列（h=0）：如果一列已经有块（哪怕只有 1 格、或者上方架了桥/有洞），
       它就不能当井 —— I 会被上面的块挡住、落不到底、清不了下面那些「只缺这一格」的行；
       如果还把它当井去避让（occWell），这些行永远清不掉，只能越堆越高（实测 seed4 死亡局
       有 314 个块把一根 11 格高的列当井在避让）。没有空列时进 DIG 修复，而不是继续当井。 */
    var W = -1, bestScore = -1e9;
    for (var c = 0; c < COLS; c++) {
      if (stats.h[c] !== 0) continue;              /* 非空列不能当井 */
      var edge = (c === 9 || c === 0) ? 0.5 : 0;   /* 并列时优先边缘井（只需一侧保持高度） */
      var sc = runs[c] + edge;
      if (sc > bestScore) { bestScore = sc; W = c; }
    }

    var ginfo = (W_GAP_OPEN > 0 || W_GAP_SEAL > 0 || REPAIR_ON > 0) ? garbageInfo(grid) : null;
    var mode = "attack";
    if (REPAIR_ON > 0 && ginfo && ginfo.rows.length > 0 && stats.holes > 0 && stats.maxH < HIGH_DANGER_H) {
      mode = "repair";
    } else if (W < 0) {
      if (RECOVER_ON > 0 && stats.maxH < HIGH_DANGER_H && stats.holes < DIG_HOLES) {
        /* 目标井 = 最低的非空列（并列时靠边）：先把这列旧块清掉，把它变成空列 */
        var low = 0;
        for (var lc = 1; lc < COLS; lc++) {
          if (stats.h[lc] < stats.h[low]) low = lc;
          else if (stats.h[lc] === stats.h[low] && (lc === 0 || lc === COLS - 1)) low = lc;
        }
        W = low;
        mode = "recover";
      } else {
        mode = "dig";
      }
    } else if (stats.maxH >= HIGH_DANGER_H || stats.holes >= DIG_HOLES) {
      mode = "dig";
    } else if (stats.maxH >= DIG_HIGH_H && stats.holes >= DIG_HIGH_HOLES) {
      mode = "dig";
    }
    return { stats: stats, well: W, depth: W >= 0 ? (runs[W] | 0) : 0, mode: mode, ginfo: ginfo };
  }
  function ctxOf(grid) { return ctxFromStats(grid, boardStats(grid)); }

  /* ---------------------------------------------------------------- 攻击记账（engine 同口径） */
  function attackOf(preB2B, preCombo, lines, spin, perfect) {
    if (lines <= 0) return 0;
    var hard = lines >= 4 || (spin && spin.spin) || perfect;
    var isB2B = !!preB2B && hard;
    var extra = sfxComboAttack((preCombo | 0) + 1);
    return attackLines(lines, spin, isB2B, perfect, extra);
  }
  function nextB2B(preB2B, lines, spin, perfect) {
    if (lines <= 0) return !!preB2B;
    return lines >= 4 || (spin && spin.spin) || perfect;
  }
  function nextCombo(preCombo, lines) { return lines > 0 ? (preCombo | 0) + 1 : -1; }

  /* ---------------------------------------------------------------- 落点 BFS（带最短可执行计划）
     对 BFS 到的每个状态记录两类候选：
       1) 直落候选：plan = 去掉尾部软降的最短路径 + hard。
          hard 会从当前高度直接落到底 —— 这就是「有硬降可达的落点就不软降」：
          以前 BFS 会先软降十几拍再旋转/横移，现在同一落点直接给最短计划。
       2) T-Spin 候选：只有「静止状态 + 最后一步是旋转」才保留原路径 + 原地 hard
          （hard 下落距离 d=0，最后动作仍是 rotate，引擎才判 T-Spin）。
     同一落位 (rot,x,y) 只保留最短计划。 */
  function reachSet(grid, type, startRot, startX, startY) {
    var out = [], outKey = {}, seen = {}, queue = [];
    var s0 = { rot: startRot, x: startX, y: startY, path: [], lastRot: false, lastKick: 0 };
    seen[startRot + "," + startX + "," + startY + ",0,0"] = 1;
    queue.push(s0);
    var guard = 0;
    while (queue.length && guard++ < 5000) {
      var s = queue.shift();
      /* 1) 直落：从当前状态硬降到底（覆盖「高位横移/旋转后直接 hard」的短计划） */
      var gy = s.y;
      while (fits(grid, type, s.rot, s.x, gy + 1)) gy++;
      var dropPath = s.path;
      var di = dropPath.length - 1;
      while (di >= 0 && dropPath[di] === "soft") di--;
      dropPath = dropPath.slice(0, di + 1).concat(["hard"]);
      var dkey = "d" + s.rot + "|" + s.x + "|" + gy;
      if (!outKey[dkey] || outKey[dkey].plan.length > dropPath.length) {
        outKey[dkey] = { rot: s.rot, x: s.x, y: gy, plan: dropPath, lastRot: false, lastKick: 0 };
      }
      /* 2) 静止 + 最后一步旋转 → T-Spin 候选 */
      if (gy === s.y && s.lastRot) {
        var skey = "s" + s.rot + "|" + s.x + "|" + s.y + "|" + s.lastKick;
        if (!outKey[skey] || outKey[skey].plan.length > s.path.length + 1) {
          outKey[skey] = { rot: s.rot, x: s.x, y: s.y, plan: s.path.concat(["hard"]), lastRot: true, lastKick: s.lastKick };
        }
      }
      function push(rot, x, y, act, lastRot, lastKick) {
        var k = rot + "," + x + "," + y + "," + (lastRot ? 1 : 0) + "," + lastKick;
        if (seen[k]) return;
        seen[k] = 1;
        queue.push({ rot: rot, x: x, y: y, path: s.path.concat([act]), lastRot: lastRot, lastKick: lastKick });
      }
      if (fits(grid, type, s.rot, s.x - 1, s.y)) push(s.rot, s.x - 1, s.y, "left", false, 0);
      if (fits(grid, type, s.rot, s.x + 1, s.y)) push(s.rot, s.x + 1, s.y, "right", false, 0);
      var tabAll = kickTable(type);
      var toCW = (s.rot + 1) % 4, tabCW = tabAll[String(s.rot) + String(toCW)] || [];
      for (var i = 0; i < tabCW.length; i++) {
        var k1 = tabCW[i];
        if (fits(grid, type, toCW, s.x + k1[0], s.y + k1[1])) { push(toCW, s.x + k1[0], s.y + k1[1], "cw", true, i); break; }
      }
      var toCCW = (s.rot + 3) % 4, tabCCW = tabAll[String(s.rot) + String(toCCW)] || [];
      for (var j = 0; j < tabCCW.length; j++) {
        var k2 = tabCCW[j];
        if (fits(grid, type, toCCW, s.x + k2[0], s.y + k2[1])) { push(toCCW, s.x + k2[0], s.y + k2[1], "ccw", true, j); break; }
      }
      if (fits(grid, type, s.rot, s.x, s.y + 1)) push(s.rot, s.x, s.y + 1, "soft", false, 0);
    }
    for (var kk in outKey) out.push(outKey[kk]);
    return out;
  }

  /* ---------------------------------------------------------------- 单块候选
     start = 该块实际开始时的姿态 {rot,x,y}（正常 = 生成位；页面中途重规划 = 当前姿态） */
  function candidates(grid, piece, b2b, combo, garbage, ctx, start) {
    var reach = reachSet(grid, piece, start.rot, start.x, start.y);
    var out = [];
    for (var i = 0; i < reach.length; i++) {
      var c = reach[i];
      var sim = simPlace(grid, piece, c.rot, c.x, c.y, c.lastRot, c.lastKick);
      var st = boardStats(sim.grid);
      /* 不再按「全局 maxH >= MAX_H」硬过滤候选：高地形时那个上限会把所有落点全过滤掉，
         导致 roots 空 → 回退 ["hard"] 盲落（用户看到的「高地形降智」）。
         MAX_H 只在 scoreBoard 里作为软惩罚，真正的顶出约束由下面的 spawnSafetyPenalty 负责。 */
      var atk = attackOf(b2b, combo, sim.lines, sim.spin, sim.perfect);
      var info = { lines: sim.lines, spin: sim.spin, perfect: sim.perfect, cells: sim.cells, garbLines: sim.garbLines, garbFill: sim.garbFill };
      var board = scoreBoard(ctx, sim.grid, st, info);
      if (W_FILL_SHALLOW > 0 || W_FILL_DEEP > 0) {
        var fd = fillDepthsBefore(grid, sim.cells);
        board += fd.shallow * W_FILL_SHALLOW + fd.deep * W_FILL_DEEP;
      }
      if (W_TSPIN_EXEC > 0 && sim.spin && sim.spin.spin && sim.lines > 0) board += W_TSPIN_EXEC;
      /* 有垃圾待受时：多消行（挖/抵消）额外加分 */
      var digS = 0;
      if (garbage > 0 && sim.lines > 0) {
        var gScale = Math.min(3, 1 + garbage / 6);
        if (W_GARBAGE_CANCEL > 0) digS = atk * W_GARBAGE_LINE * gScale;   /* 直接用消行产生的攻击数 */
        else if (W_GARBAGE_ATK > 0) digS = atk * W_GARBAGE_ATK * gScale;
        else digS = sim.lines * W_GARBAGE_LINE * gScale;
      }
      /* 顶出防护：这一手 0 消行会吃下最老一波垃圾，抬起后再判下一块能否出块。
         会顶出的落点 = 几乎必死（BOT 侧没有 Clutch 兜底），必须重罚。 */
      var safePen = 0;
      if (ctx && ctx.nextType) {
        var liftRows = (sim.lines | 0) <= 0 ? ((ctx.riseRows | 0) > 0 ? (ctx.riseRows | 0) : (garbage | 0)) : 0;
        safePen = spawnSafetyPenalty(sim.grid, sim.lines, liftRows, ctx.nextType);
      }
      out.push({
        plan: c.plan, atk: atk, lines: sim.lines, spin: sim.spin, perfect: sim.perfect,
        grid: sim.grid, stats: st, cell: { rot: c.rot, x: c.x, y: c.y },
        score: atk * W_ATK + board + digS - safePen, boardScore: board + digS - safePen
      });
    }
    out.sort(function (a, b) { return b.score - a.score; });
    return out;
  }

  /* 单人：抑制「第二口 I-only 凹槽」（排除井列、左右分计；深度 >= 2 才算债）。
     实测（n=600 seeds1-6）：I-only 平均区域数 1.21 → 0.17，四消/攻击不降；
     对局模式不吃这个罚分（垃圾波天然带凹槽，罚了反而掉攻击 0.345→0.293，见 report §4.6）。 */

  /* 从已算好的列高统计 T 槽：T1 = 中间列低于两侧；pit = 只有一侧更高（可踢墙进 TSD）。
     口径与经典 botTSlotShape 一致，只扫 10 列，成本可忽略。 */
  function tSlotFromHeights(h) {
    var t1 = 0, pit = 0;
    for (var c = 1; c < COLS - 1; c++) {
      var L = h[c - 1], C = h[c], R = h[c + 1];
      if (L <= C || R <= C) continue;
      var Y = Math.min(L, R);
      if (C >= Y) continue;
      var ok = true;
      for (var i = 0; i < COLS; i++) {
        if (i === c || i === c - 1 || i === c + 1) continue;
        if (h[i] < Y) { ok = false; break; }
      }
      if (!ok) continue;
      if (L < Y && R < Y) continue;             /* 两侧都高：T2 不是可踢进的 TSD 槽，先不计 */
      t1++;
      if (((L > Y) ? 1 : 0) + ((R > Y) ? 1 : 0) === 1) pit++;
    }
    return { t1: t1, pit: pit };
  }
  /* 近未来 T 可用性：当前块/hold/next 前3 里有没有 T；没有 T 时不鼓励乱挖槽。 */
  function tSlotAvailability(state) {
    if (!(W_TSLOT > 0 || W_TSLOT_PIT > 0)) return 0;
    /* 有限期限：只给当前 T / hold T / 下一块就是 T 的搭槽价值；
       不再对 next2/3 的远期 T 永久奖励（实测会为了远期槽牺牲当前生存）。 */
    if (state && state.cur && state.cur.type === "T") return 1;
    if (state && state.hold === "T") return 0.9;
    var next = (state && state.next) || [];
    if (next[0] === "T") return 0.8;
    return 0;
  }

  /* ---------------------------------------------------------------- 局面评分（不含攻击） */
  function scoreBoard(ctx, gridAfter, stAfter, info) {
    var s = 0;
    s -= stAfter.holes * W_HOLE;
    s -= stAfter.cover * W_COVER;
    if (W_COVER_SQ > 0) s -= stAfter.coverSq * W_COVER_SQ;
    if (W_COVER_TOP > 0) s -= stAfter.coverTop * W_COVER_TOP;
    if (W_MIN_HOLE > 0 && stAfter.minHoleDepth > 0) {
      var mdCap = stAfter.minHoleDepth > COVER_SQ_CAP ? COVER_SQ_CAP : stAfter.minHoleDepth;
      s -= mdCap * W_MIN_HOLE;
    }
    if (W_BURN > 0) s -= stAfter.holeRows * W_BURN;
    s -= stAfter.bump * W_BUMP;
    if (stAfter.maxH > DANGER_H) s -= (stAfter.maxH - DANGER_H) * W_DEAD_H;
    if (stAfter.maxH >= HIGH_DANGER_H) s -= (stAfter.maxH - HIGH_DANGER_H + 1) * W_HIGH_RISK;
    if (W_HEIGHT_ALWAYS > 0) s -= stAfter.maxH * W_HEIGHT_ALWAYS;
    if (W_GARBAGE_CLEAR > 0 && info && info.garbLines > 0) s += info.garbLines * W_GARBAGE_CLEAR;
    if (W_GARBAGE_FILL > 0 && info && info.garbFill > 0) s += info.garbFill * W_GARBAGE_FILL;
    var giAfter = null;
    if (((W_GAP_OPEN > 0 || W_GAP_SEAL > 0) && ctx.ginfo) || ctx.mode === "repair") giAfter = garbageInfo(gridAfter);
    if (W_GAP_OPEN > 0 && ctx.ginfo && giAfter) {
      /* 清掉缺口上方的封堵块 / 打开缺口都算进度 */
      var gapGain = (ctx.ginfo.blocked - giAfter.blocked) + (giAfter.open - ctx.ginfo.open);
      if (gapGain !== 0) s += gapGain * W_GAP_OPEN;
    }
    if (W_GAP_SEAL > 0 && ctx.ginfo && giAfter) {
      /* 只罚「新增封堵」：把块盖在垃圾缺口上方 = 下次垃圾升起时这个缺口永远填不回去 */
      var dSeal = giAfter.blocked - ctx.ginfo.blocked;
      if (dSeal > 0) s -= dSeal * W_GAP_SEAL;
    }
    if (EFF_H_GARBAGE > 0 && (ctx.garbage | 0) > 0) {
      /* 危险高度按「当前高度 + 即将吃下的最老一波（封顶 8）」计：高堆 + 大波垃圾 = 下一拍顶死，
         旧版只看当前 maxH，对 CC 的突发垃圾零感知（D6）。 */
      var effH = stAfter.maxH + Math.min(8, ctx.garbage | 0);
      if (effH > DANGER_H) s -= (effH - DANGER_H) * W_DEAD_H;
      if (effH >= HIGH_DANGER_H) s -= (effH - HIGH_DANGER_H + 1) * W_HIGH_RISK;
    }
    if (stAfter.maxH >= MAX_H) s -= 200000;
    if (W_HEIGHT_CLEAR > 0 && stAfter.maxH >= DANGER_H) s += info.lines * W_HEIGHT_CLEAR;
    /* 有垃圾待受且这手 0 消行 → 下一块出场前会吃下最老一波并抬起：估计埋洞/高度风险。
       缺口列随机的期望口径见 W_RISE_HOLE 注释；默认 0 时这段不生效。 */
    if ((W_RISE_HOLE > 0 || W_RISE_HEIGHT > 0) && (ctx.garbage | 0) > 0 && info.lines === 0) {
      var rr = (ctx.riseRows | 0) > 0 ? (ctx.riseRows | 0) : (ctx.garbage | 0);
      if (rr > 0) {
        if (W_RISE_HOLE > 0) {
          var nonEmpty = 0;
          for (var rci = 0; rci < stAfter.h.length; rci++) if (stAfter.h[rci] > 0) nonEmpty++;
          s -= (rr * nonEmpty / COLS) * W_RISE_HOLE;
        }
        if (W_RISE_HEIGHT > 0) {
          var hAfter = stAfter.maxH > 0 ? stAfter.maxH + rr : Math.max(0, rr - 1);
          if (hAfter > DANGER_H) s -= (hAfter - DANGER_H) * W_RISE_HEIGHT;
          if (hAfter >= HIGH_DANGER_H) s -= (hAfter - HIGH_DANGER_H + 1) * W_RISE_HEIGHT * 4;
        }
      }
    }
    /* T 槽：只在近期有 T 时计入；绝对槽数奖励（保住已有槽也算）。
       ⚠ 必须放在 DIG 早退之前：实验室/对 CC 很多局面处于 DIG，放后面等于没启用。 */
    /* 只奖励「保住原有 T 槽」，不奖励从零乱搭槽：
       ctx.tslotBefore 是这一手之前已有的槽；用户纠错显示关键是 filler 块别把已有 TSD 槽填掉。 */
    if ((W_TSLOT > 0 || W_TSLOT_PIT > 0) && ctx.tslot && ctx.tslotBefore) {
      var tsAfter2 = tSlotFromHeights(stAfter.h);
      var keepT1 = Math.min(tsAfter2.t1, ctx.tslotBefore.t1);
      var keepPit = Math.min(tsAfter2.pit, ctx.tslotBefore.pit);
      s += ctx.tslot * (keepT1 * W_TSLOT + keepPit * W_TSLOT_PIT);
    }
    if (ctx.mode === "repair") {
      if (W_REPAIR_LINE > 0) s += info.lines * W_REPAIR_LINE;
      return s;
    }
    if (ctx.mode === "dig") return s + info.lines * W_DIG_LINE;
    var W = ctx.well;
    /* recover：目标井列上每清掉一层旧块，就离「空列」更近一步；普通 Attack 里这一项为 0。 */
    if (ctx.mode === "recover" && W >= 0 && W_WELL_OPEN > 0) {
      s += (ctx.stats.h[W] - stAfter.h[W]) * W_WELL_OPEN;
    }
    var occWell = false;
    for (var i = 0; i < info.cells.length; i++) if (info.cells[i][0] === W) { occWell = true; break; }
    /* 井列保护：只有四消 / T-Spin Double 及以上（≥2 行）才允许占用井列。
       T-Spin Single/Mini 只为 1~2 攻击，却会在井列上造洞（洞上方还留 2 行），不再豁免。 */
    var spinWellOK = info.spin && info.spin.spin && info.lines >= 2;
    var quadOK = info.lines >= 4 || spinWellOK;
    /* 紧急解井：有垃圾待受时，普通消行可以临时占用井列（用 W_OCC_WELL_EMERGENCY 代替重罚），
       用来「清行避免吃垃圾」；可用 W_EMERG_MIN_GARBAGE / W_EMERG_MIN_H / W_EMERG_MIN_EFFH
       限定只在压力大时启用。 */
    if (occWell && !quadOK) {
      var emergOK = (ctx.garbage | 0) > 0 &&
                    (ctx.garbage | 0) >= (W_EMERG_MIN_GARBAGE | 0) &&
                    ((W_EMERG_MIN_H | 0) <= 0 || !ctx.stats || ctx.stats.maxH >= (W_EMERG_MIN_H | 0)) &&
                    ((W_EMERG_MIN_EFFH | 0) <= 0 || !ctx.stats ||
                     (ctx.stats.maxH + Math.min(8, ctx.garbage | 0)) >= (W_EMERG_MIN_EFFH | 0));
      s -= emergOK ? W_OCC_WELL_EMERGENCY : W_OCC_WELL;
    }
    if (info.lines > 0 && info.lines < 4 && !(info.spin && info.spin.spin)) s -= W_BREAK_B2B;
    /* 单消（本引擎 0 攻击）在安全局面是纯浪费：罚它，逼 BOT 要么攒双消/四消，要么低风险时主动吃垃圾。
       危险局面（maxH > SINGLE_SAFE_H）不罚，保命优先。T-Spin Single 有 2 攻击，不算浪费。 */
    if (W_SINGLE_CLEAR > 0 && ctx.mode !== "recover" && info.lines === 1 && !(info.spin && info.spin.spin) &&
        ((SINGLE_SAFE_H | 0) <= 0 || stAfter.maxH <= (SINGLE_SAFE_H | 0))) {
      s -= W_SINGLE_CLEAR;
    }
    s += Math.min(missRun(gridAfter, W), 4) * W_RUN;
    s += fillTarget(gridAfter, W) * W_FILL;
    return s;
  }

  /* ---------------------------------------------------------------- 根层候选（当前块 + HOLD 分支） */
  function rootsOf(state) {
    var grid = state.board;
    var b2b = !!state.b2b, combo = state.combo | 0, garbage = state.garbage | 0;
    var ctx = ctxOf(grid);
    ctx.garbage = garbage;
    ctx.riseRows = (state.garbageWaves && state.garbageWaves.length) ? (state.garbageWaves[0] | 0) : garbage;
    /* 下一块类型：候选的顶出安全判定要用（0 消行吃垃圾抬起后下一块能不能出块） */
    ctx.nextType = (state.next && state.next[0]) || null;
    ctx.tslot = tSlotAvailability(state);
    ctx.tslotBefore = tSlotFromHeights(ctx.stats.h);
    var roots = [];
    var curStart = { rot: state.cur.rot | 0, x: state.cur.x | 0, y: state.cur.y };
    var cands = candidates(grid, state.cur.type, b2b, combo, garbage, ctx, curStart);
    for (var r0 = 0; r0 < cands.length && r0 < 64; r0++) {
      var c = cands[r0];
      roots.push({
        plan: c.plan, first: c, qi: 0, ctx: ctx,
        node: { grid: c.grid, b2b: nextB2B(b2b, c.lines, c.spin, c.perfect), combo: nextCombo(combo, c.lines) }
      });
    }
    /* HOLD 分支：把当前块存进 HOLD，改打换出来的那块。
       若当前是 I 而井深还不够 4 → 鼓励把 I 存起来等井（这是四消频率的关键）。
       ⚠ 只存 I 不看后续会踩坑：截图局面（seed 1568026501 第 19 块）里，
       把 I 存起来后，换出来的 T 放最右边（rot3 x8）再「换回 I 竖放最左列」就能四消；
       旧评估只看 T 这一手的 immediate 分，永远选中间那手。这里给 hold-I 分支加
       2 步前瞻：对每个「换出来的块」落点，模拟下一块把 I 换回来、I 四消的收益。 */
    if (state.canHold && state.cur) {
      var held = state.hold || (state.next && state.next[0]) || null;
      if (held && held !== state.cur.type) {
        var qShift = state.hold ? 0 : 1;
        var ctxH = {};
        for (var ck in ctx) ctxH[ck] = ctx[ck];
        ctxH.nextType = state.hold
          ? ((state.next && state.next[0]) || null)
          : ((state.next && state.next[1]) || null);
        var hc = candidates(grid, held, b2b, combo, garbage, ctxH, spawnPose(grid, held));
        var wantHoldI = (state.cur.type === "I" && state.hold !== "I" && ctx.depth < 4);
        /* 当前块是 I、这次 hold 会把它存起来，且后面还有一块可以用来「换回 I」 */
        var stashILook = (state.cur.type === "I" && held !== "I" &&
                         state.next && state.next[qShift] && ctx.well < 0);
        for (var h0 = 0; h0 < hc.length && h0 < 32; h0++) {
          var h = hc[h0];
          var holdScore = h.score - HOLD_PENALTY + (wantHoldI ? W_HOLD_I : 0);
          var iQuadInfo = null;
          if (stashILook) {
            try{
              var nb2 = nextB2B(b2b, h.lines, h.spin, h.perfect);
              var nc2 = nextCombo(combo, h.lines);
              var ctx2 = ctxOf(h.grid);
              ctx2.garbage = garbage;
              ctx2.riseRows = (state.garbageWaves && state.garbageWaves.length) ? (state.garbageWaves[0] | 0) : garbage;
              var iCands = candidates(h.grid, "I", nb2, nc2, garbage, ctx2, spawnPose(h.grid, "I"));
              for (var ii = 0; ii < iCands.length; ii++) {
                if (iCands[ii].lines === 4) { iQuadInfo = { cell: iCands[ii].cell }; break; }
              }
            }catch(e){ iQuadInfo = null; }
          }
          /* 只在同一 hold 分支内给「能接 I 四消」的落点加固定奖励，避免把未来一整个
             I 四消的分数直接叠进来导致 hold 分支被过度高估（会掉攻击/堆高）。 */
          if (iQuadInfo) { h.score += W_HOLD_I_QUAD; h.boardScore += W_HOLD_I_QUAD; }
          roots.push({
            plan: ["hold"].concat(h.plan), first: h, qi: qShift, ctx: ctx,
            node: { grid: h.grid, b2b: nextB2B(b2b, h.lines, h.spin, h.perfect), combo: nextCombo(combo, h.lines) },
            score: holdScore + (iQuadInfo ? W_HOLD_I_QUAD : 0),
            iQuad: iQuadInfo
          });
        }
      }
    }
    function rootScore(r) { return r.score != null ? r.score : r.first.score; }
    if (W_DIG_COST > 0 && ctx.stats.holes > 0) {
      roots.sort(function (a, b) { return rootScore(b) - rootScore(a); });
      var baseDiff = digDifficulty(state.board, (state.next || []).slice(0, 5),
                                  DIG_COST_DEPTH | 0, DIG_COST_BEAM | 0);
      var lim = Math.min(roots.length, DIG_COST_TOP | 0);
      for (var ri = 0; ri < lim; ri++) {
        var r0 = roots[ri];
        var q0 = r0.qi | 0;
        var nx = (state.next || []).slice(q0, q0 + 5);
        var diff = digDifficulty(r0.first.grid, nx, DIG_COST_DEPTH | 0, DIG_COST_BEAM | 0);
        /* 只罚「明显更难挖」的候选；挖得更浅不额外奖励 */
        var inc = diff - baseDiff;
        if (inc > 0) {
          var pen = inc * W_DIG_COST;
          r0.first.score -= pen;
          r0.first.boardScore -= pen;
          if (r0.score != null) r0.score -= pen;
        }
      }
    }
    roots.sort(function (a, b) { return rootScore(b) - rootScore(a); });
    return roots;
  }

  /* ---------------------------------------------------------------- beam 搜索（当前块 + 下 1 块） */
  function beamSearch(state, roots) {
    var depth = DEPTH;
    var beam = BEAM;
    var expand2 = EXPAND2;
    if (depth <= 1) return roots[0];
    var garbage = state.garbage | 0;
    var layer = [];
    for (var i = 0; i < roots.length; i++) {
      var r = roots[i];
      var cum0 = r.first.atk * W_ATK;
      /* HOLD_BONUS_IN_BEAM：root.score 与 first.score 的差 = hold 相关奖励（W_HOLD_I/HOLD_PENALTY/W_HOLD_I_QUAD），
         旧版只影响「哪些根被展开」；计入 cum 后才会影响最终选择。 */
      if (HOLD_BONUS_IN_BEAM && r.score != null) cum0 = r.score - r.first.boardScore;
      layer.push({ root: r, node: r.node, qi: r.qi, cum: cum0, curBoard: r.first.boardScore });
    }
    for (var d = 1; d < depth; d++) {
      var next = [];
      var limit = layer.length > expand2 ? expand2 : layer.length;
      for (var li = 0; li < limit; li++) {
        var L = layer[li];
        var piece = state.next && state.next[L.qi];
        if (!piece) { next.push(L); continue; }
        var ctx;
        if (BEAM_FRESH > 0) {
          /* 每节点重算 ctx（井列/模式/DIG 随盘面变化），代价 ≈ 一次 boardStats。 */
          ctx = ctxOf(L.node.grid);
          ctx.garbage = garbage;
          ctx.riseRows = (state.garbageWaves && state.garbageWaves.length) ? (state.garbageWaves[0] | 0) : garbage;
        } else {
          ctx = { stats: boardStats(L.node.grid), well: L.root.ctx.well, depth: 0, mode: L.root.ctx.mode,
            garbage: garbage, riseRows: (state.garbageWaves && state.garbageWaves.length) ? (state.garbageWaves[0] | 0) : garbage };
        }
        /* 下一块类型（放完 L.qi 这块之后出场的那块）：候选的顶出安全判定要用 */
        ctx.nextType = (state.next && state.next[L.qi + 1]) || null;
        var cands = candidates(L.node.grid, piece, L.node.b2b, L.node.combo, garbage, ctx, spawnPose(L.node.grid, piece));
        if (BEAM_FRESH > 0) {
          /* 幽灵项修正：父节点不再作为候选参与排序；只有「放不下下一块」时才保留（必输局面）。 */
          if (!cands.length) next.push(L);
        } else {
          next.push(L);
        }
        for (var ci = 0; ci < cands.length && ci < beam; ci++) {
          var c = cands[ci];
          next.push({
            root: L.root, qi: L.qi + 1,
            node: { grid: c.grid, b2b: nextB2B(L.node.b2b, c.lines, c.spin, c.perfect), combo: nextCombo(L.node.combo, c.lines) },
            cum: L.cum + c.atk * W_ATK, curBoard: c.boardScore
          });
        }
      }
      next.sort(function (a, b) { return (b.cum + b.curBoard) - (a.cum + a.curBoard); });
      layer = next.slice(0, beam);
      if (!layer.length) return roots[0];
    }
    layer.sort(function (a, b) { return (b.cum + b.curBoard) - (a.cum + a.curBoard); });
    return layer[0].root;
  }

  /* ---------------------------------------------------------------- 堆叠 beam 搜索（2026-12-05）
     用户提议：挖掘能用的 beam，同样拿来做堆叠规划，替代“为了干净落点”的浅层启发式。
     实现：
       · 根层 = candidates()/rootsOf() 的候选（含软降 tuck、HOLD、T-Spin 的**可执行**计划）；
       · 深层 = 所有 rot/x 硬降落点（快速枚举，不再每层跑 reachSet BFS）；
       · 每层用 [累计攻击 + 落完局面的 scoreBoard] 排序，保留 STACK_BEAM 条；
       · 搜到 STACK_DEPTH 块（不超过可见的 7 块）或队列耗尽为止，最终返回最优路线的根动作；
       · 完全不读墙钟，同局面结果确定。
     STACK_BEAM_ON=0 时退回旧 beamSearch，用于 A/B 与回滚。 */

  /* 深层快速落点：枚举所有 rot/x 的硬降落点（不模拟 tuck/软降；根层计划负责可执行性） */
  function dropPlacements(grid, type) {
    var out = [];
    for (var rot = 0; rot < 4; rot++) {
      for (var x = -3; x < COLS; x++) {
        var y = dropYAt(grid, type, rot, x);
        if (y < 0) continue;
        var sim = simPlace(grid, type, rot, x, y, false, 0);
        out.push({ rot: rot, x: x, y: y, grid: sim.grid, lines: sim.lines,
                   spin: sim.spin, perfect: sim.perfect, cells: sim.cells, garbLines: sim.garbLines, garbFill: sim.garbFill });
      }
    }
    return out;
  }

  /* 展开一层：放 next[q]（或 HOLD 里的块），每个落点算「累计攻击 + 落完局面分」。
     与引擎一致：HOLD 非空时换出 hold、当前 next[q] 存进去；HOLD 为空时把 next[q] 存进去、
     打 next[q+1]。holdUsed=false 就是不放 HOLD。 */
  function stackNodeEval(parent, piece, holdUsed, next, state, garbage, out) {
    var q = parent.qi;
    var newHold, newQi;
    if (holdUsed) {
      if (!next[q]) return;
      if (parent.hold != null) {                 /* 换出 HOLD 里的块 */
        piece = parent.hold; newHold = next[q]; newQi = q + 1;
      } else {                                   /* HOLD 为空：把 next[q] 存起来，打 next[q+1] */
        if (!next[q + 1]) return;
        piece = next[q + 1]; newHold = next[q]; newQi = q + 2;
      }
    } else {
      newHold = parent.hold; newQi = q + 1;
    }
    var ps = dropPlacements(parent.grid, piece);
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i];
      var ctx = ctxFromStats(p.grid, boardStats(p.grid));
      ctx.garbage = garbage;
      ctx.riseRows = (state.garbageWaves && state.garbageWaves.length) ? (state.garbageWaves[0] | 0) : garbage;
      var info = { lines: p.lines, spin: p.spin, perfect: p.perfect, cells: p.cells, garbLines: p.garbLines, garbFill: p.garbFill };
      var atk = attackOf(parent.b2b, parent.combo, p.lines, p.spin, p.perfect);
      var board = scoreBoard(ctx, p.grid, ctx.stats, info);
      if (W_FILL_SHALLOW > 0 || W_FILL_DEEP > 0) {
        var fd2 = fillDepthsBefore(parent.grid, p.cells);
        board += fd2.shallow * W_FILL_SHALLOW + fd2.deep * W_FILL_DEEP;
      }
      if (STACK_HEIGHT_W > 0) board -= ctx.stats.maxH * STACK_HEIGHT_W;
      var digS = 0;
      if (garbage > 0 && p.lines > 0) {
        var gScale = Math.min(3, 1 + garbage / 6);
        digS = (W_GARBAGE_CANCEL > 0) ? atk * W_GARBAGE_LINE * gScale
             : ((W_GARBAGE_ATK > 0) ? atk * W_GARBAGE_ATK * gScale : p.lines * W_GARBAGE_LINE * gScale);
      }
      out.push({
        root: parent.root, grid: p.grid,
        b2b: nextB2B(parent.b2b, p.lines, p.spin, p.perfect),
        combo: nextCombo(parent.combo, p.lines),
        hold: newHold, qi: newQi,
        cum: parent.cum + atk * W_ATK * STACK_ATK_W, board: board + digS
      });
    }
  }

  function stackBeamSearch(state, roots) {
    var depth = STACK_DEPTH | 0;
    var beamW = STACK_BEAM | 0;
    var keep = STACK_ROOT_KEEP | 0;
    if (depth <= 1) return roots[0];
    if (beamW < 1) beamW = 1;
    if (keep < beamW) keep = beamW;
    var garbage = state.garbage | 0;
    var next = state.next || [];
    var layer = [];
    for (var i = 0; i < roots.length && i < keep; i++) {
      var r = roots[i];
      layer.push({
        root: r, grid: r.node.grid, b2b: r.node.b2b, combo: r.node.combo,
        hold: (r.plan && r.plan[0] === "hold") ? state.cur.type : (state.hold || null),
        qi: r.qi, cum: r.first.atk * W_ATK * STACK_ATK_W,
        board: r.first.boardScore - (STACK_HEIGHT_W > 0 && r.first.stats ? r.first.stats.maxH * STACK_HEIGHT_W : 0)
      });
    }
    if (!layer.length) return roots[0];
    for (var d = 1; d < depth; d++) {
      var cands = [];
      for (var li = 0; li < layer.length; li++) {
        var L = layer[li];
        var piece = next[L.qi];
        if (!piece) { cands.push(L); continue; }        /* 队列用完：保留当前末节点 */
        stackNodeEval(L, piece, false, next, state, garbage, cands);
        if (L.hold != null) stackNodeEval(L, L.hold, true, next, state, garbage, cands);
        else if (next[L.qi + 1]) stackNodeEval(L, next[L.qi + 1], true, next, state, garbage, cands);
      }
      if (!cands.length) break;
      cands.sort(function (a, b) { return (b.cum + b.board) - (a.cum + a.board); });
      layer = cands.slice(0, beamW);
    }
    layer.sort(function (a, b) { return (b.cum + b.board) - (a.cum + a.board); });
    return layer[0].root;
  }

  /* ---------------------------------------------------------------- 垃圾恢复（recovery）planner
     与堆叠 beam 分开：只在有 G 垃圾行、且盘面有洞/缺口被封住时启用。
     根层和深层都用 candidates()（含可达 tuck/软降），所以能钻进被屋檐挡住的缺口；
     目标是打开垃圾缺口 → 填洞 → 清掉垃圾行，允许必要的单消降堆。 */
  function recoveryQuality(grid) {
    var st = boardStats(grid);
    var gi = garbageInfo(grid);
    return {
      st: st, gi: gi,
      q: st.holes * 1000 + st.cover * 3 + st.maxH * 10 + gi.blocked * 40 - gi.open * 150,
    };
  }

  function recoveryCandidates(grid, piece, start, garbage) {
    var ctx = ctxOf(grid);
    ctx.garbage = garbage;
    ctx.riseRows = 0;
    ctx.nextType = null;   /* 恢复搜索不套顶出罚分，避免把唯一可执行动作过滤掉 */
    return candidates(grid, piece, false, -1, garbage, ctx, start);
  }

  function recoveryPlan(state) {
    var depth = RECOVERY_DEPTH | 0;
    var beamW = RECOVERY_BEAM | 0;
    if (depth < 1) depth = 1;
    if (beamW < 1) beamW = 1;
    var grid0 = state.board;
    var next = (state.next || []).slice(0, 5);
    var garbage = state.garbage | 0;
    var baseQ = recoveryQuality(grid0);

    var roots = [];
    function addRoot(piece, start, prefix, hold, qi) {
      var cs;
      try { cs = recoveryCandidates(grid0, piece, start, garbage); } catch (e) { return; }
      for (var i = 0; i < cs.length; i++) {
        var c = cs[i];
        var q = recoveryQuality(c.grid);
        roots.push({
          grid: c.grid, hold: hold, qi: qi, firstPlan: (prefix || []).concat(c.plan),
          q: q.q, st: q.st, gi: q.gi, lines: c.lines
        });
      }
    }
    var cur = state.cur;
    addRoot(cur.type, { rot: cur.rot | 0, x: cur.x | 0, y: cur.y }, [], state.hold || null, 0);
    if (state.canHold) {
      var held = state.hold || (next[0] || null);
      if (held && held !== cur.type) {
        var sp = spawnPose(grid0, held);
        addRoot(held, { rot: sp.rot, x: sp.x, y: sp.y }, ["hold"], cur.type, state.hold ? 0 : 1);
      }
    }
    if (!roots.length) return null;
    roots.sort(function (a, b) { return a.q - b.q; });
    var layer = roots.slice(0, beamW);
    var best = layer[0];

    for (var d = 1; d < depth; d++) {
      var cands = [];
      for (var li = 0; li < layer.length; li++) {
        var L = layer[li];
        var piece = next[L.qi];
        if (!piece) { cands.push(L); continue; }
        var sp2 = spawnPose(L.grid, piece);
        if (!fits(L.grid, piece, sp2.rot, sp2.x, sp2.y)) continue;

        /* 不换牌 */
        var cs2 = null;
        try { cs2 = recoveryCandidates(L.grid, piece, { rot: sp2.rot, x: sp2.x, y: sp2.y }, garbage); } catch (e) { cs2 = null; }
        if (cs2) for (var ci = 0; ci < cs2.length; ci++) {
          var c2 = cs2[ci], q2 = recoveryQuality(c2.grid);
          cands.push({ grid: c2.grid, hold: L.hold, qi: L.qi + 1, firstPlan: L.firstPlan,
            q: q2.q, st: q2.st, gi: q2.gi, lines: L.lines + c2.lines });
        }

        /* 换牌 */
        var played = null, newHold = L.hold, nqi = L.qi;
        if (L.hold != null && next[L.qi]) {
          played = L.hold; newHold = next[L.qi]; nqi = L.qi + 1;
        } else if (L.hold == null && next[L.qi] && next[L.qi + 1]) {
          played = next[L.qi + 1]; newHold = next[L.qi]; nqi = L.qi + 2;
        }
        if (played) {
          var sp3 = spawnPose(L.grid, played);
          if (fits(L.grid, played, sp3.rot, sp3.x, sp3.y)) {
            var cs3 = null;
            try { cs3 = recoveryCandidates(L.grid, played, { rot: sp3.rot, x: sp3.x, y: sp3.y }, garbage); } catch (e) { cs3 = null; }
            if (cs3) for (var cj = 0; cj < cs3.length; cj++) {
              var c3 = cs3[cj], q3 = recoveryQuality(c3.grid);
              cands.push({ grid: c3.grid, hold: newHold, qi: nqi, firstPlan: L.firstPlan,
                q: q3.q, st: q3.st, gi: q3.gi, lines: L.lines + c3.lines });
            }
          }
        }
      }
      if (!cands.length) break;
      cands.sort(function (a, b) { return a.q - b.q; });
      layer = cands.slice(0, beamW);
      for (var bi = 0; bi < layer.length; bi++) if (layer[bi].q < best.q) best = layer[bi];
    }
    return { plan: best.firstPlan, q: best.q, baseQ: baseQ.q, st: best.st, gi: best.gi,
             lines: best.lines, baseSt: baseQ.st, baseGi: baseQ.gi };
  }

  /* ---------------------------------------------------------------- 对战用的「挖掘 beam 搜索」
     移植自挖掘挑战页的 digBotSolveSync（按块数做 beam，目标把洞清到 0）：
       · 状态 = 盘面 + 队列下标 + hold；每层枚举所有 rot/x 硬降落点；
       · 先到 holes===0 即返回（最少块数）；搜不到就返回「最深一层里洞/覆盖最少」的根动作；
       · 不用墙钟/思考预算：搜到可见队列（HOLD + NEXT，最多 7 块）用完为止，
         同局面结果完全可复现；每层只按 DIG_BEAM 截断 beam 宽度。
     只在对战 BOT 进入 DIG 模式时调用；返回的是「当前块」的可执行动作数组（含 hard）。 */

  /* 从上方硬降：返回落点 y；放不下（顶部被堵）返回 -1。 */
  function dropYAt(grid, type, rot, x) {
    if (x < -3 || x > COLS) return -1;
    if (!fits(grid, type, rot, x, 0)) return -1;
    var y = 0;
    while (fits(grid, type, rot, x, y + 1)) y++;
    return y;
  }

  /* 从给定盘面出发，只用硬降 + 可见 NEXT，估算最少几块能把 holes 挖到 0。
     返回值越小越好；没挖通时返回一个带剩余洞/高度的大数。 */
  function digDifficulty(board, nextArr, maxDepth, beamW) {
    var st0 = boardStats(board);
    if (st0.holes === 0) return 0;
    var next = nextArr || [];
    if (!next.length) return (maxDepth | 0) + 1 + st0.holes / 10;
    var frontier = [{ grid: board, qi: 0 }];
    var depthCap = Math.max(1, maxDepth | 0);
    var width = Math.max(1, beamW | 0);
    for (var d = 1; d <= depthCap; d++) {
      var cands = [];
      for (var fi = 0; fi < frontier.length; fi++) {
        var F = frontier[fi];
        var piece = next[F.qi];
        if (!piece) continue;
        var sp = spawnPose(F.grid, piece);
        if (!fits(F.grid, piece, sp.rot, sp.x, sp.y)) continue;
        var ps = dropPlacements(F.grid, piece);
        for (var pi = 0; pi < ps.length; pi++) {
          var p = ps[pi];
          var st = boardStats(p.grid);
          if (st.holes === 0) return d;
          cands.push({ grid: p.grid, qi: F.qi + 1, holes: st.holes, cover: st.cover, maxH: st.maxH,
                       hp: st.holes * 1000 + st.cover * 3 + st.maxH * 10 });
        }
      }
      if (!cands.length) break;
      cands.sort(function (a, b) { return a.hp - b.hp; });
      frontier = cands.slice(0, width);
    }
    var best = frontier[0];
    if (!best) return depthCap + 1 + st0.holes / 10;
    return depthCap + 1 + best.holes / 10 + best.cover / 100 + best.maxH / 50;
  }

  function digStateScore(st) {
    var cv = DIG_COVER_TOP > 0 ? st.coverTop * DIG_COVER_TOP : st.cover * 2;
    var mv = DIG_MIN_HOLE > 0 ? st.minHoleDepth * DIG_MIN_HOLE : 0;
    return st.holes * 1000 + cv + mv + st.maxH * 8 + st.bump * 2;
  }

  function digSearchPlan(state, ctx) {
    var grid0 = state.board;
    /* 可见信息边界：当前块 + HOLD + 5 NEXT。引擎给 5 个 NEXT；这里只做安全裁剪，不另设深度上限。 */
    var next = (state.next || []).slice(0, 5);
    var b2b0 = !!state.b2b, combo0 = state.combo | 0;
    var maxDepth = 1 + 1 + next.length;   /* 当前块 + HOLD + NEXT（最多 7 块） */
    var beamW = DIG_BEAM;
    var expands = 0, solvedPlan = null, bestPlan = null, bestKey = null;

    var bestFirstHoles = -1;
    var bestEndHoles = -1;
    function consider(g, depth, rootPlan, firstHoles) {
      var st = boardStats(g);
      if (st.holes === 0) { solvedPlan = rootPlan; digLast.firstHoles = firstHoles; digLast.endHoles = 0; return true; }
      var key = st.holes * 1000000 + st.cover * 1000 + st.maxH * 10 + st.bump;
      if (bestKey === null || key < bestKey) { bestKey = key; bestPlan = rootPlan; bestFirstHoles = firstHoles; bestEndHoles = st.holes; }
      return false;
    }

    /* ---- 根层：当前块（含 HOLD 分支），必须用 reachSet 保证动作可执行 ---- */
    var roots = [];
    var cur = state.cur;
    var reach = reachSet(grid0, cur.type, cur.rot | 0, cur.x | 0, cur.y);
    for (var i = 0; i < reach.length; i++) {
      var r = reach[i];
      var sim = simPlace(grid0, cur.type, r.rot, r.x, r.y, r.lastRot, r.lastKick);
      var st = boardStats(sim.grid);
      roots.push({ grid: sim.grid, q: 0, hold: state.hold || null, plan: r.plan, stats: st, score: digStateScore(st), firstHoles: st.holes });
    }
    if (state.canHold && cur) {
      var held = state.hold || next[0] || null;
      if (held && held !== cur.type) {
        var qHold = state.hold ? 0 : 1;
        for (var rot = 0; rot < 4; rot++) {
          for (var x = 0; x < COLS; x++) {
            var y = dropYAt(grid0, held, rot, x);
            if (y < 0) continue;
            var simH = simPlace(grid0, held, rot, x, y, false, 0);
            var stH = boardStats(simH.grid);
            /* held 的生成姿态做一遍 fitsSpawn 检查（换牌后从标准生成位出来） */
            var sp = spawnPose(grid0, held);
            if (!fits(grid0, held, 0, sp.x, sp.y)) continue;
            var pathH = (function () {
              var rs = reachSet(grid0, held, sp.rot, sp.x, sp.y);
              for (var k = 0; k < rs.length; k++) if (rs[k].rot === rot && rs[k].x === x && rs[k].y === y) return rs[k].plan;
              return null;
            })();
            if (!pathH) continue;
            roots.push({ grid: simH.grid, q: qHold, hold: cur.type, plan: ["hold"].concat(pathH), stats: stH, score: digStateScore(stH), firstHoles: stH.holes });
          }
        }
      }
    }
    if (!roots.length) return null;
    expands += roots.length;
    roots.sort(function (a, b) { return a.score - b.score; });
    var frontier = roots.slice(0, beamW);
    for (var fi = 0; fi < roots.length; fi++) if (consider(roots[fi].grid, 0, roots[fi].plan, roots[fi].firstHoles)) break;

    /* ---- 深层：从队列里依次取块继续挖；队列耗尽或挖通即停 ---- */
    for (var d = 0; d < maxDepth && !solvedPlan; d++) {
      var layer = [];
      for (var ld = 0; ld < frontier.length; ld++) {
        var F = frontier[ld];
        var piece = next[F.q];
        if (!piece) continue;
        var ysp = spawnPose(F.grid, piece);
        if (!fits(F.grid, piece, ysp.rot, ysp.x, ysp.y)) continue;   /* 顶死 */
        for (var rot2 = 0; rot2 < 4; rot2++) {
          for (var x2 = 0; x2 < COLS; x2++) {
            var y2 = dropYAt(F.grid, piece, rot2, x2);
            if (y2 < 0) continue;
            expands++;
            var sim2 = simPlace(F.grid, piece, rot2, x2, y2, false, 0);
            var st2 = boardStats(sim2.grid);
            var node = { grid: sim2.grid, q: F.q + 1, hold: F.hold, plan: F.plan, stats: st2, score: digStateScore(st2), firstHoles: F.firstHoles };
            if (st2.holes === 0) { solvedPlan = F.plan; break; }
            layer.push(node);
          }
          if (solvedPlan) break;
        }
        if (solvedPlan) break;
      }
      if (solvedPlan) break;
      layer.sort(function (a, b) { return a.score - b.score; });
      /* 逐层记录「最深一层里最好的根计划」：没挖通时也返回当前预算下最好的那一手 */
      for (var bj = 0; bj < layer.length && bj < beamW; bj++) consider(layer[bj].grid, d + 1, layer[bj].plan, layer[bj].firstHoles);
      if (!layer.length) break;
      frontier = layer.slice(0, beamW);
    }
    digLast.depth = maxDepth;
    digLast.expands = expands;
    digLast.solved = !!solvedPlan;
    digLast.firstHoles = solvedPlan ? digLast.firstHoles : bestFirstHoles;
    digLast.endHoles = solvedPlan ? 0 : bestEndHoles;
    return solvedPlan || bestPlan;
  }

  /* ---------------------------------------------------------------- 顶出防护
     引擎规则：这块 0 消行 → 吃下待受攻击最老一波垃圾，并在下一块出块前整波抬起。
     本游戏 BOT 侧没有 Clutch（引擎 BotField.spawn 不兜底），抬完标准生成位放不下就直接顶出，
     所以「落子后 + 抬升后，下一块还能不能出块」是候选必须过的一道安全闸。 */
  /* 抬升后的出块判定（不复制盘面）：抬起 lift 行后，标准生成位 y=BUF-up 对应原盘面 y+lift 行；
     把生成位向下平移 lift 格做 fitsSpawn 即可（lift<=8 时生成区不会落到新插的垃圾行上）。
     lift 行内矩阵顶行有块 = 抬升顶出。 */
  function canSpawnAfterLift(grid, type, lift) {
    if (!type) return true;
    lift = lift | 0;
    if (lift > 0) {
      for (var r = 0; r < lift && r < TOT; r++) {
        for (var c = 0; c < COLS; c++) if (grid[r][c]) return false;
      }
    }
    var x0 = type === "O" ? 4 : 3;
    for (var up = 0; up <= SPAWN_UP; up++) {
      var y = BUF - up + lift;
      if (y + 3 < TOT && fitsSpawn(grid, type, 0, x0, y)) return true;
    }
    return false;
  }
  /* 普通候选的顶出安全罚分：这一手 0 消行且有待受垃圾 → 先吃下最老一波并在下一块出块前抬起，
     再判下一块能不能出块。会顶出的落点几乎等于必死，给巨大罚分
     （但保留候选，避免全被罚掉后没有计划）。 */
  function spawnSafetyPenalty(gridAfter, lines, liftRows, nextType) {
    if (!nextType) return 0;
    var lift = (lines | 0) <= 0 ? (liftRows | 0) : 0;
    return canSpawnAfterLift(gridAfter, nextType, lift) ? 0 : SPAWN_SAFE_PENALTY;
  }

  /* ---------------------------------------------------------------- 兜底：直接落生成列 */
  function fallbackPlan() { return ["hard"]; }

  /* ---------------------------------------------------------------- 对外：I-only 统计
     排除井列，左右两侧分别统计「只有 I 能填」的 1 格宽凹槽（深度 >= 2 才算真债）。
     页面用它把井列和 I-only 债画/显示出来（以前可视化看不到简单 BOT 的井列）。 */
  function iOnlyFromHeights(h, W, minDep) {
    minDep = minDep || 2;
    var left = 0, right = 0, regL = 0, regR = 0, totalReg = 0;
    for (var c = 0; c < COLS; c++) {
      var l = c > 0 ? h[c - 1] : h[c + 1];
      var r = c < COLS - 1 ? h[c + 1] : h[c - 1];
      var d = Math.min(l, r) - h[c];
      if (d < minDep) continue;
      totalReg++;
      if (c === W) continue;
      if (c < W) { left += d; regL++; } else { right += d; regR++; }
    }
    return {
      well: W, left: left, right: right, regL: regL, regR: regR,
      regions: regL + regR, totalRegions: totalReg
    };
  }
  function aiASimpleMeta(state) {
    if (!state || !state.board) return null;
    var ctx = ctxOf(state.board);
    return iOnlyFromHeights(ctx.stats.h, ctx.well, 2);
  }

  /* ---------------------------------------------------------------- 落点预览（实验室可视化用）
     返回当前块 + 后续 count-1 块「按本 BOT 自己的评估」会放的位置：
       · 第 1 块严格按传入的真实计划推演（与 aiASimplePlan 的结果一致）；
       · 后续块用 candidates() 的单步最优（与本 BOT 的候选评估同口径），
         不跑完整 beam，避免预览拖慢规划；
       · 只读 state，不改任何全局/盘面。 */
  function aiASimplePreview(state, count, plan) {
    if (!state || !state.cur || !state.board) return [];
    count = count | 0;
    if (count < 1) count = 1;
    if (count > 4) count = 4;
    var acts = (plan || []).slice();
    if (!acts.length) return [];
    var bd = cloneGrid(state.board);
    var out = [];
    var type = state.cur.type, rot = state.cur.rot | 0, x = state.cur.x | 0, y = state.cur.y;
    var hold = state.hold || null, next = (state.next || []).slice();
    var b2b = !!state.b2b, combo = state.combo | 0, garbage = state.garbage | 0;
    /* 第一块：hold 动作先换牌，再从标准生成位推演计划 */
    if (acts[0] === "hold") {
      var h = hold || next[0];
      if (!h) return [];
      if (!hold) next = next.slice(1);
      type = h;
      rot = 0;
      var sp = spawnPose(bd, h);
      x = sp.x; y = sp.y;
      hold = state.cur.type;
      acts = acts.slice(1);
    }
    if (!acts.length) return [];
    var lastRot = false;
    for (var i = 0; i < acts.length; i++) {
      var a = acts[i];
      if (a === "left" || a === "right") {
        var dx = a === "left" ? -1 : 1;
        if (fits(bd, type, rot, x + dx, y)) x += dx;
      } else if (a === "cw" || a === "ccw") {
        var to = (rot + (a === "cw" ? 1 : 3)) % 4;
        var table = null;
        try { table = kickTable(type)[String(rot) + String(to)]; } catch (e) { table = null; }
        if (!table) table = [[0, 0]];
        for (var k = 0; k < table.length; k++) {
          var off = table[k];
          if (fits(bd, type, to, x + off[0], y + off[1])) {
            x += off[0]; y += off[1]; rot = to; lastRot = true;
            break;
          }
        }
      } else if (a === "soft") {
        if (fits(bd, type, rot, x, y + 1)) y++;
      } else if (a === "hard") {
        while (fits(bd, type, rot, x, y + 1)) y++;
        break;
      }
    }
    out.push({ type: type, rot: rot, x: x, y: y });
    var sim = simPlace(bd, type, rot, x, y, lastRot, 0);
    bd = sim.grid;
    b2b = nextB2B(b2b, sim.lines, sim.spin, sim.perfect);
    combo = nextCombo(combo, sim.lines);

    /* 后续块：本 BOT 单步候选第一名（不跑 beam，预览要轻） */
    for (var n = 1; n < count; n++) {
      var piece = next[0];
      if (!piece) break;
      var ctx = ctxOf(bd);
      ctx.garbage = garbage;
      ctx.riseRows = (state.garbageWaves && state.garbageWaves.length) ? (state.garbageWaves[0] | 0) : garbage;
      var sp2 = spawnPose(bd, piece);
      var cands = candidates(bd, piece, b2b, combo, garbage, ctx, sp2);
      if (!cands.length) break;
      var c = cands[0];
      out.push({ type: piece, rot: c.cell.rot, x: c.cell.x, y: c.cell.y });
      var sim2 = simPlace(bd, piece, c.cell.rot, c.cell.x, c.cell.y, c.lastRot || false, c.lastKick || 0);
      bd = sim2.grid;
      b2b = nextB2B(b2b, sim2.lines, sim2.spin, sim2.perfect);
      combo = nextCombo(combo, sim2.lines);
      next = next.slice(1);
    }
    return out;
  }

  /* ---------------------------------------------------------------- 对外入口 */
  function aiASimplePlan(state) {
    if (!state || !state.cur || !state.board) return fallbackPlan();
    try {
      var roots = rootsOf(state);
      if (!roots.length) return fallbackPlan();
      var useStackBeam = STACK_BEAM_ON;
      if (useStackBeam && (STACK_OLD_FALLBACK | 0) > 0) {
        var pendG = state.garbage | 0;
        if (pendG <= 0 && state.garbageWaves && state.garbageWaves.length) {
          pendG = 1;   /* 只给了波次列表时按「有垃圾」处理，行数交给 MIN 判断可能为 0 */
        }
        var useOldBeam = false;
        if (pendG > 0) {
          useOldBeam = pendG >= (STACK_OLD_FALLBACK_MIN | 0) &&
                       (((STACK_OLD_FALLBACK_MAX | 0) <= 0) || pendG <= (STACK_OLD_FALLBACK_MAX | 0));
          if (!useOldBeam && (STACK_OLD_FALLBACK_BIG_H | 0) > 0) {
            /* 大波：只在堆不高时用旧 beam（低堆时它更会先垫好四消） */
            try { useOldBeam = boardStats(state.board).maxH <= (STACK_OLD_FALLBACK_BIG_H | 0); } catch (e) {}
          }
        }
        if (useOldBeam) {
          useStackBeam = false;   /* 高压 / 有垃圾待受：退回旧 beam（更保守） */
        }
      }
      var best = DEPTH <= 1 ? roots[0]
        : (useStackBeam ? stackBeamSearch(state, roots) : beamSearch(state, roots));
      if (!best || !best.plan || !best.plan.length) best = roots[0];
      if (!best || !best.plan || !best.plan.length) best = roots[0];
      var ctxPlan = null;
      try { ctxPlan = ctxOf(state.board); } catch (e) { ctxPlan = null; }
      /* 垃圾恢复：盘面出现垃圾行/洞时，跑一次可达落点（含 tuck）的 recovery 搜索，
         只在它能降低洞/打开缺口/消行时采用。 */
      if ((RECOVERY_ON | 0) > 0) {
        try {
          var giNow = garbageInfo(state.board);
          if (giNow.rows.length > 0 &&
              (ctxPlan.stats.holes >= (RECOVERY_MIN_HOLES | 0) || giNow.blocked > 0)) {
            var rr = recoveryPlan(state);
            if (rr && rr.plan && rr.plan.length) {
              var recAccept = (rr.st.holes < ctxPlan.stats.holes) ||
                              (rr.gi.blocked < (giNow.blocked | 0)) ||
                              (rr.lines > 0 && rr.st.holes <= ctxPlan.stats.holes);
              if (recAccept && rr.q < rr.baseQ) return rr.plan;
            }
          }
        } catch (e) {}
      }
      /* 挖掘救援：普通 2 层评估「没能减少洞」时（DIG 模式），再用挖掘 beam 搜索
         找一个能真正挖掉洞的当前块动作；搜索跑满可见 7 块（HOLD + NEXT），不设时间预算。
         普通评估已经能挖洞时不跑，避免拖慢/拖差正常对局。 */
      try{
        var garbRowsNow = false;
        if ((DIG_GARBAGE_TRIGGER | 0) > 0) {
          try { garbRowsNow = gridHasGarbage(state.board); } catch (e) {}
        }
        if (ctxPlan && (ctxPlan.mode === "dig" ||
            ((DIG_GARBAGE_TRIGGER | 0) > 0 && garbRowsNow && ctxPlan.stats.holes > 0)) && best && best.first) {
          var curHoles = ctxPlan.stats.holes;
          var bestHoles = (best.first.stats && best.first.stats.holes != null) ? best.first.stats.holes : curHoles;
          /* 只在普通 2 层评估连「减少一个洞」都做不到时，才调用挖掘搜索；
             这样正常对局的选择不变（避免为了挖洞牺牲攻击/堆高），只在卡死局面启用。 */
          /* 「卡死才挖」：正常评估能消行 / 能减洞时一律走正常路径（攻击优先）；
             只有「高堆（maxH≥16 或 cover≥10）+ 这一手消不到行 + 也减不了洞」才用挖掘救援。
             实测放开条件会牺牲攻击/存活（vs CC 0.4008→0.3577），所以默认只救急。 */
          var holeTrigger = STACK_BEAM_ON && (DIG_TRIGGER_HOLES | 0) > 0 &&
                            ctxPlan.stats.holes >= (DIG_TRIGGER_HOLES | 0);
          var stuck = ((ctxPlan.stats.maxH >= 16 || ctxPlan.stats.cover >= 10) || holeTrigger ||
                       ((DIG_GARBAGE_TRIGGER | 0) > 0 && garbRowsNow && ctxPlan.stats.holes > 0)) &&
                      (!best.first.lines || best.first.lines <= 0);
          /* DIG_RESCUE_V2：放宽触发 —— 「消了行但洞没减少」也是原地踏步（旧版永不触发）；
             接受判据改成「搜索末端的洞数确实低于当前洞数」，而不是第一手洞数（旧判据 87% 误拒，D4）。 */
          var stuck2 = stuck;
          if (DIG_RESCUE_V2 > 0) {
            /* 1 = 放宽触发（消行但不减洞也算卡死）+ 末端洞数接受；
               2 = 保守触发（保持旧版「这一手消不到行」）+ 末端洞数接受（先修 87% 误拒，不动触发）。 */
            stuck2 = DIG_RESCUE_V2 >= 2 ? stuck :
                     (((ctxPlan.stats.maxH >= 16 || ctxPlan.stats.cover >= 10)) || holeTrigger ||
                      ((DIG_GARBAGE_TRIGGER | 0) > 0 && garbRowsNow && ctxPlan.stats.holes > 0)) &&
                      ((!best.first.lines || best.first.lines <= 0) || bestHoles >= curHoles);
          }
          var hasGarbage = (state.garbage | 0) > 0 || gridHasGarbage(state.board);
          if (DIG_RESCUE_GARBAGE_ONLY && !hasGarbage) {
            /* 无垃圾压力：不做挖掘救援（自造洞交给普通 DIG 评估，避免越挖越高） */
          } else if (stuck2 && bestHoles >= curHoles) {
            var digP = digSearchPlan(state, ctxPlan);
            if (digP && digP.length) {
              try{ window.__lastDigInfo = { depth: digLast.depth, expands: digLast.expands, solved: digLast.solved, firstHoles: digLast.firstHoles, endHoles: digLast.endHoles, curHoles: curHoles, bestHoles: bestHoles }; }catch(e){}
              var digAccept;
              if (DIG_RESCUE_V2 > 0) {
                /* 不吃掉四消/T-Spin 的攻击价值；末端洞数必须真的比现在少（或挖通）。 */
                var isQuad = (best.first.lines >= 4) || !!(best.first.spin && best.first.spin.spin);
                digAccept = !isQuad && (digLast.solved || (digLast.endHoles >= 0 && digLast.endHoles < curHoles));
              } else {
                /* 只有确实比普通评估少洞（或直接挖到 0）才改用它 */
                digAccept = digLast.solved || (digLast.firstHoles >= 0 &&
                             digLast.firstHoles < bestHoles + ((DIG_ACCEPT_EQUAL | 0) > 0 ? 1 : 0));
              }
              if (digAccept) return digP;
            }
          }
        }
      }catch(e){}
      /* 调试（window.__aiSimpleDebug=1 时记录最近 200 次规划，供浏览器探针核对执行） */
      try {
        if (typeof window !== "undefined" && window.__aiSimpleDebug) {
          var h = window.__aiPlanHist || (window.__aiPlanHist = []);
          var fc = best.first && best.first.cell ? best.first.cell : null;
          h.push({
            type: state.cur.type, pose: [state.cur.rot, state.cur.x, state.cur.y],
            hold: state.hold, canHold: state.canHold, pieces: state.pieces | 0,
            vs: state.vs, hs: boardStats(state.board).h, holes: boardStats(state.board).holes,
            plan: best.plan.slice(0, 16), planLen: best.plan.length,
            cell: fc ? { rot: fc.rot, x: fc.x, y: fc.y } : null,
            lines: best.first ? best.first.lines : 0, atk: best.first ? best.first.atk : 0,
            spin: (best.first && best.first.spin && best.first.spin.spin) ? (best.first.spin.mini ? "mini" : "ts") : "",
            well: ctxOf(state.board).well
          });
          if (h.length > 200) h.shift();
        }
      } catch (e) {}
      return best.plan;
    } catch (e) {
      try { console.log("[aiASimplePlan] " + ((e && e.stack) || e)); } catch (e2) {}
      return fallbackPlan();
    }
  }

  try { window.aiASimplePlan = aiASimplePlan; } catch (e) {}
  try { globalThis.aiASimplePlan = aiASimplePlan; } catch (e) {}
  try { window.aiASimpleMeta = aiASimpleMeta; } catch (e) {}
  try { globalThis.aiASimpleMeta = aiASimpleMeta; } catch (e) {}
  try { window.aiASimplePreview = aiASimplePreview; } catch (e) {}
  try { globalThis.aiASimplePreview = aiASimplePreview; } catch (e) {}
})();

/* ====================== 简单规划器源码结束 ====================== */

  var fn = (typeof aiASimplePlan === "function") ? aiASimplePlan
         : ((typeof window !== "undefined" && window.aiASimplePlan) || (typeof globalThis !== "undefined" && globalThis.aiASimplePlan) || null);
  if(typeof fn !== "function") throw new Error("简单规划器源码没有导出 aiASimplePlan");
  var plan = [];
  MatchBot.install({
    name: "DeepSeek-Quad（内置对战 BOT）",
    next: function(state){
      if(!state || !state.cur) return null;
      if(!plan.length){
        try{ plan = fn(state) || ["hard"]; }
        catch(e){ try{ console.warn("[" + logTag + "] 规划异常，硬降兜底", e); }catch(_){} plan = ["hard"]; }
      }
      return plan.shift() || null;
    }
  });
})();
