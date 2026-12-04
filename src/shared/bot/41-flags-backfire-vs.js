/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 41-flags-backfire-vs.js
   BF2/BF3/BF4/BFI/BFK 反噬与 VS 预设旗标块
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：2794-3299（共 506 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
let BOT_BF_MODE = 1;
let BOT_BF_MAXH_HARD = 18;   // 落完超过这个高度直接判负分
let BOT_BF_TOP_SOFT = 6;     // 高度软目标：超过开始罚
let BOT_BF_HEIGHT_W = 40;    // 超过 TOP_SOFT 后每行罚
let BOT_BF_FILL9_W = 800;    // 这一手把某行填到「只差 1 格」的奖励（填行=更快消行）
let BOT_BF_FILL8_W = 250;    // 填到「差 2 格」的奖励
let BOT_BF_DIG_W = 1200;     // 清掉 1 行垃圾波
let BOT_BF_GAPFILL_W = 900;  // 开口垃圾波：填掉缺口列一格
let BOT_BF_COVER_W = 450;    // 被埋垃圾波：每削 1 行 cover
let BOT_BF_SINGLE_W = 600;   // 单消（0 攻击，最安全）
let BOT_BF_CLEAR_W = 600;    // 任何消行的降压奖励
let BOT_BF_QUAD_SAFE_H = 6;  // 只有在这个高度以下才允许四消（安全火力）
let BOT_BF_QUAD_PEN = 1500;  // 不安全高度四消的罚
let BOT_BF_HOLE_W = 1500;    // 新造洞的罚
let BOT_BF_2PLY = 1;         // 2 层前瞻
let BOT_BF_2PLY_W = 0.55;    // 二层分数折扣
/* ===== [BF3] 自适应 Backfire 策略（按局面开/关修法，避免固定合并的「救一批崩另一批」） =====
   三个相位每手规划时判定；只有 trap/creep/safe 相位会改变评分，其余局面与 BF2 逐块一致。
   BOT_BF3_ADAPT=0 -> 完全退回 BF2（用于回归校验）。 */
let BOT_BF3_ADAPT = 1;              // 总开关：0 = 与 BF2 基线逐块一致
let BOT_BF3_AFIX = 1;               // trap 相位：启用 A1/A2/A3/A4
/* 最优自适应配置（= e-r1：6 seeds 总存活 4039 > 基线 3119；宽门控 V1 只有 2287，见 e-report.md）：
   trap 改为「窄门控」——只有在「盘面真的危险」（maxH>=18）或「被埋波够深且堆还不算高」
   （cover>=6 且 maxH<=14）或「洞数很多」（>=14）时才启用 A1..A4；
   普通的 wave.cover>0 不算 emergency（实测它在 6 个种子的前 100 手命中 56~76%，宽门控会变成全时 A-fix）。 */
let BOT_BF3_TRAP_MAXH = 18;         // trap 判定：盘面最高列 >= 此值
let BOT_BF3_TRAP_HOLES = 14;        // trap 判定：全盘洞格数 >= 此值
let BOT_BF3_TRAP_WAVE = 1;          // trap 判定：底部被埋垃圾波 cover>0
let BOT_BF3_TRAP_COVER = 6;         // trap 判定：被埋波触发要求 cover >= 此值（0 = 任意 cover>0）
let BOT_BF3_TRAP_WAVE_MAXH = 14;    // trap 判定：被埋波触发只在这些盘面高度以下（99 = 不限）
let BOT_BF3_A1 = 1;                 // trap 内分项开关：A1 自伤攻击风险
let BOT_BF3_A2 = 1;                 // A2 四消看消前行高
let BOT_BF3_A3 = 1;                 // A3 高压自救 + 超高额外罚
let BOT_BF3_A4 = 1;                 // A4 被埋波剥 cover / 禁加高缺口列
let BOT_BF3_CREEP = 1;              // creep 相位：临时采用 bf-b 的陡高度权重
let BOT_BF3_CREEP_MAXH = 8;         // creep 判定：盘面最高列 >= 此值
let BOT_BF3_CREEP_GARB = 4;         // creep 判定：盘上未清垃圾行（含 G 的行）>= 此值
let BOT_BF3_CREEP_TOPSOFT = 8;      // creep 相位 TOP_SOFT（bf-b V13）
let BOT_BF3_CREEP_HEIGHT_W = 120;   // creep 相位 HEIGHT_W（bf-b V13）
let BOT_BF3_CREEP_FILL9_W = 900;    // creep 相位 FILL9_W（bf-b V13）
let BOT_BF3_SAFEFIRE = 0;           // safe 相位：低堆无波时四消小奖励（bf-d 证明火力奖励多半无效，默认关）
let BOT_BF3_SAFEFIRE_W = 300;       // safe 相位四消奖励
let BOT_BF3_SAFE_MAXH = 4;          // safe 判定：盘面最高列 <= 此值
let BOT_BF3_LOG = 0;                // 诊断：1 = 每 100 手打印相位累计；2 = 每手打印相位（stderr）
/* bf-a 的 A1/A3/A4 参数（沿用其调参值，只在 trap 相位生效） */
let BOT_BF_ATK_RISK_W = 700;        // [A1] 每行自伤攻击 x 超出安全高度的风险
let BOT_BF_RESCUE_W = 1500;         // [A3] 高压自救：每消 1 行 x 超高行数的额外奖励
let BOT_BF_HIHEIGHT_W = 300;        // [A3] preH>9 后每行额外高度罚
let BOT_BF_BURIED_COVER_W = 2500;   // [A4] 被埋波每剥 1 层 cover 奖励
let BOT_BF_BURY_PEN = 8000;         // [A4] 把被埋波缺口列继续加高的罚
/* ===== [BF4] 堆叠优化：相位滞回 + cover 分带（详见 f-report.md） =====
   两项都可单独关；都关（或 BOT_BF3_ADAPT=0）时与 e-planner 逐块一致。 */
let BOT_BF4_HYST = 0;                 // 1 = trap/creep 加滞回；f-report 实测严格滞回有害(2305/1869)，最终默认关
let BOT_BF4_TRAP_EXIT_N = 4;          // trap 退出：连续 N 块满足恢复条件
let BOT_BF4_TRAP_EXIT_MAXH = 12;      // trap 恢复条件：maxH <= 此值
let BOT_BF4_TRAP_EXIT_HOLES = 6;      // trap 恢复条件：全盘洞格 <= 此值
let BOT_BF4_CREEP_EXIT_N = 3;         // creep 退出：连续 N 块满足恢复条件
let BOT_BF4_CREEP_EXIT_MAXH = 7;      // creep 恢复条件：maxH <= 此值
let BOT_BF4_CREEP_EXIT_GARB = 2;      // creep 恢复条件：盘上含 G 的垃圾行 <= 此值
let BOT_BF4_BANDS = 1;                // 1 = cover 分带（高 cover 用更激进的 A3/A4 权重）
let BOT_BF4_HI_COVER = 9;             // [BFI] 最优：cover>=9 才启用激进分带（f=8；hc9 实测 4268->4914）
let BOT_BF4_HI_BURIED_W = 4000;       // cover>=HI：A4 每剥 1 层 cover 奖励
let BOT_BF4_HI_BURY_PEN = 12000;      // cover>=HI：A4 把缺口列继续加高的罚
let BOT_BF4_HI_RESCUE_W = 2000;       // cover>=HI：A3 高压自救每消 1 行 x 超高行数奖励
let BOT_BF4_HI_HIHEIGHT_W = 450;      // cover>=HI：A3 preH>9 后每行额外高度罚
let BOT_BF4_LOG = 0;                  // 诊断：1 = 每 100 次规划打印相位/滞回统计（stderr）
/* 滞回状态（botBF4EvalPhase 按「块」推进） */
let botBF4LastPieces = -1;            // 上次规划时的 pieces（重复规划同一块不重复计数）
let botBF4TrapHold = false, botBF4CreepHold = false;
let botBF4TrapExitStreak = 0, botBF4CreepExitStreak = 0;
let botBF4TrapPlans = 0, botBF4CreepPlans = 0, botBF4HiCoverPlans = 0;
let botBF4EnterTrap = 0, botBF4EnterCreep = 0;
/* 本手生效的 A3/A4 权重（botBFScore2 读取；每手先回落基线，再由 cover 分带覆盖） */
let botBF4BuriedCoverW = 2500, botBF4BuryPen = 8000, botBF4RescueW = 1500, botBF4HiHeightW = 300;
/* ===== [BFI] i 版：分带触发加码 + 强度分级 + 相位组合（详见 i-report.md） =====
   新旋钮全默认关时与 f-planner 逐块一致；BOT_BFI_BANDS=1 才启用三档 ladder。 */
let BOT_BFI_BANDS = 1;              // [默认=最优] 1 = 启用 i 版三档分带（0 = 完全沿用 f 的单档行为）
let BOT_BFI_REQ = 0;                // 1 = tier>=2 还要「局面真的危险」才保留
let BOT_BFI_REQ_HOLES = 10;         // 危险条件：全盘洞格 >= 此值
let BOT_BFI_REQ_MAXH = 12;          // 危险条件：maxH >= 此值
let BOT_BFI_REQ_TAKEN = 0;          // 危险条件：累计垃圾行 >= 此值（0 = 关）
let BOT_BFI_REQ_PIECES = 0;         // 危险条件：pieces >= 此值（0 = 关）
let BOT_BFI_REQ_DEMOTE = 0;         // 不满足危险条件时降到的档位（0=基座,1=中档）
let BOT_BFI_A3_REQ = 0;             // 1 = A3 单独加码（不满足危险条件时 A3 回落基座）
let BOT_BFI_A4_REQ = 0;             // 1 = A4 单独加码（不满足危险条件时 A4 回落基座）
let BOT_BFI_MID_COVER = 8;          // [默认=最优] 中档 cover 下界（=8：cover==8 用中档，>=HI_COVER 用激进档）
let BOT_BFI_MID_BURIED_W = 4000;    // [默认=最优] 中档：A4 剥 cover 奖励（=激进值：cover==8 就激进剥）
let BOT_BFI_MID_BURY_PEN = 12000;   // [默认=最优] 中档：A4 加高缺口列罚（=激进值）
let BOT_BFI_MID_RESCUE_W = 1500;    // [默认=最优] 中档：A3 自救奖励（=BF3 基座，不激进）
let BOT_BFI_MID_HIHEIGHT_W = 300;   // [默认=最优] 中档：A3 超高高度罚（=BF3 基座，不激进）
let BOT_BFI_ULTRA_COVER = 0;        // 0 = 关；>0 = cover>=此值进第三档
let BOT_BFI_ULTRA_BURIED_W = 6000;  // 第三档权重
let BOT_BFI_ULTRA_BURY_PEN = 16000;
let BOT_BFI_ULTRA_RESCUE_W = 3000;
let BOT_BFI_ULTRA_HIHEIGHT_W = 600;
let BOT_BFI_PHASE = 0;              // 0=关 1=trap 早期封顶 2=低累计垃圾封顶
let BOT_BFI_EARLY_PIECES = 60;      // 相位 1：pieces < 此值 = 早期
let BOT_BFI_EARLY_CAP = 2;          // 相位 1：早期最高档位（0=基座,1=中,2=高,3=超）
let BOT_BFI_TAKEN_MIN = 10;         // 相位 2：累计垃圾 < 此值 = 前期
let BOT_BFI_TAKEN_CAP = 2;          // 相位 2：前期最高档位
let BOT_BFI_TAKEN_FLOOR = 0;        // >0 = 累计垃圾 >= 此值把档位抬到 >= TAKEN_FLOOR_TIER
let BOT_BFI_TAKEN_FLOOR_TIER = 2;
let BOT_BFI_LOG = 0;                // 1 = 每 100 手打印档位计数
let botBFITaken = 0;                // 累计吃垃圾行（近似 taken，仅门控用）
let botBFILastGarb = 0;
let botBFITierPlans = [0, 0, 0, 0]; // 各档命中手数（诊断）
let botBFILastTier = 0;

/* ===== [BFK] k 版：Backfire 专用规划器的 hold（换牌）支持 =====
   背景（审计）：BOT_BF_MODE=1 走 botBackfirePlan2 时只枚举「当前块」落点，从不考虑换牌，
   Backfire 对局里 BOT 的 hold 使用次数 = 0（普通模式约 35%）。
   做法：当 state.canHold && state.cur 时，取 held = state.hold || state.next[0]（== 执行层
   lab-sim doHold→spawn 出的新块），用 botReachSet(board,{held,rot:0,x:(O?4:3),y:BUF}) 枚举
   held 的全部可达落点，用同一套 botBFLightPlace + botBFScore2 打分（2 层前瞻用换牌后的下一块：
   state.hold ? next[0] : next[1]），与直接落的 best 比较；换牌分必须 > 直接 best + MARGIN 才选换牌，
   返回 ["hold"].concat(path, ["hard"])（执行层先 hold 再按 path 走，path 从 held 的生成位出发）。
   本段所有代码只在 botBackfirePlan2（state.backfire 门控）内触发；BOT_BFK_HOLD=0 时
   评分算术与基线（i-planner / BF4b）逐块一致。 */
let BOT_BFK_HOLD = 1;            // 1 = 专用规划器枚举「换牌打」支线（0 = 基线行为，用于回归）
let BOT_BFJ_HOLD_MARGIN = 0;     // 换牌打得分需超过直接落 best 分的 margin（点数；本轮 A/B 0/200/500）
let BOT_BFK_HH_PEN = 0;          // 高堆相位「新造洞」每格额外罚（0 = 关；洞审计：高堆 15-19 是自造洞重灾区）
let BOT_BFK_HH_MIN = 15;         // 高堆相位判定：落子后 maxH >= 此值
let BOT_BFK_LOG = 0;             // 诊断：1 = 每 100 次专用规划打印 hold 支线计数（stderr）
/* ===== [VS] 对战模式复用 Backfire 专用规划器（仅 vs-planner.js 内置，src 默认不启用）=====
   背景：纯外部压力（无 backfire）下 BF5 的 backfire 路径被 state.backfire 门控挡住，
   对战模式仍在用旧通用规划器（v-report：rate:8 纯外部 131.8 块 vs backfire+外部 459 块）。
   本段让 state.vs（且非 backfire）时走 botVsPlan：复用 botBackfirePlan2 的 hold 支线 +
   自适应相位（trap/creep/cover 分带）+ 垃圾波挖掘，并针对对战修正：
   - 对战攻击不回收成自家垃圾：关 A1 自伤风险、高堆四消不再按自伤罚（BOT_VS_NOA1/BOT_VS_QUAD_PEN）；
   - 外部垃圾波是真实威胁：强化挖波/剥 cover，并额外压低堆高（BOT_VS_*）。
   BOT_VS_MODE=0 或非 vs/backfire 时：botVsPlan 不触发、botBFScore2(…,vs) 的 vs 分支全不走，
   与 src 规划器逐块一致（vs 参数只由 botVsPlan 内部传入）。 */
let BOT_VS_MODE = 1;              // 总开关：1 = 对战（state.vs 且非 backfire）走 botVsPlan
let BOT_VS_NOA1 = 1;              // 1 = 关掉 A1 自伤攻击风险 + 高堆四消自伤罚（对战攻击不回收）
let BOT_VS_QUAD_PEN = 0;          // vs 下高堆四消罚（src 为 BOT_BF_QUAD_PEN=1500；对战默认 0）
let BOT_VS_DIG_W = 1600;          // 清掉 1 行垃圾波（src 1200）
let BOT_VS_COVER_W = 700;         // 被埋波每削 1 层 cover（src 450）
let BOT_VS_GAPFILL_W = 1100;      // 开口垃圾波填缺口列（src 900）
let BOT_VS_HI_H = 8;              // 堆高软上限：高于此值额外罚（对战外部垃圾抬升是主要死因）
let BOT_VS_HI_W = 80;             // 额外高度罚 / 行
let BOT_VS_A3 = 1;                // 1 = 高压自救始终生效（不只在 trap 相位）
let BOT_VS_RESCUE_H = 10;         // 自救触发：落子前 maxH >= 此值
let BOT_VS_RESCUE_W = 1500;       // 自救：每消 1 行 x 超高行数
let BOT_VS_A4 = 1;                // 1 = 被埋波剥 cover / 禁加高缺口列始终生效（不只在 trap 相位）
let BOT_VS_BURIED_COVER_W = 2600; // vs 无分带时的剥 cover 奖励（src A4 基座 2500）
let BOT_VS_BURY_PEN = 9000;       // vs 无分带时加高被埋波缺口列的罚（src A4 基座 8000）
let BOT_VS_LOG = 0;               // 诊断：1 = 每 100 次 vs 规划打印一行
let botBFVsPlans = 0;             // 诊断：botVsPlan 调用次数
let botBFVsHoldPlans = 0;         // 诊断：vs 路径 hold 支线命中次数
let botBFVsLogTick = function(){
  if(!BOT_VS_MODE || !BOT_VS_LOG) return;
  if(botBFVsPlans % 100 !== 0) return;
  try{ console.log("[VS] plans=" + botBFVsPlans + " hold=" + botBFVsHoldPlans); }catch(e){}
};
/* ===== [VS] 开关段结束 ===== */
let botBFKPlans = 0, botBFKHoldEligible = 0, botBFKHoldPlans = 0;
function botBFKLogTick(){
  if(!BOT_BFK_LOG) return;
  if(botBFKPlans % 100 !== 0) return;
  try{ console.log("[BFK] plans=" + botBFKPlans + " eligible=" + botBFKHoldEligible + " hold=" + botBFKHoldPlans); }catch(e){}
}
/* 相位状态（botBF3SetPhase 每手设置一次；botBFScore2/ botBFFillGain 读取） */
let botBF3Trap = false, botBF3Creep = false, botBF3Safe = false;
let botBF3TopSoft = 6, botBF3HeightW = 40, botBF3Fill9W = 800;
let botBF3Plans = 0, botBF3TrapPlans = 0, botBF3CreepPlans = 0, botBF3SafePlans = 0;
let botBF3ByH = 0, botBF3ByHoles = 0, botBF3ByWave = 0;   // trap 各触发条件命中次数（诊断）
let botBFOn = false;
let BOT_ROOT_SAFE_PEN = 1000000;
let botIOnlyDrought = false;   // 本次规划是否触发「I-only 干旱且换井无效」→ 本手进 dig
let botGoalIOnly = false;      // 当前 dig 目标是为了解决 I-only 干旱（退出条件不同）    // 防多井：多口井且 I 不够时，只保最外侧那口
/* 不许新造出"意外（除井列外、比可比邻居 的列）
   这比"相邻高度 就罚精确：井列本身不算，只看意外多出来的那口*/
let BOT_NO_NEW_WELL = 0;
let BOT_ABANDON_W = 20;         // 被放弃的井列：每填进（或盖住）一格给多少
let BOT_DIG_FILL_W = 10;    // 洞上方只1~2 行时，补掉「压住洞那行」空格每格奖励多少分
let BOT_I_EDGE_W = 0;       // 挖洞期（没井）手上是 I 的「越靠边越好」权重（默认关：实测没必要）
let BOT_QUADMODE_HOLE_W = 30; // 「只打四消」阶段（带内无洞）时，全场任何洞每格再扣多少
let BOT_BAND_HOLE_W = 20;   // 四消带（井底往4 行）里出现洞：每格扣多少 —这一发四消直接废了（离线调参结果
                            /* 试过 90/110/140/180，在"真·固定序下与 40 逐块完全一致（6 个种子）保持 40
                               之前"140 更好"是随机序列造成的假象*/
let BOT_NO_ORD_MAXH = 8;   // 「不许普通消行」只在堆这个值时生效；更高就允许自救（离线调参结果）
let BOT_NO_ORD_W = 0;       // 普通消行（1~3 行）惩罚：0 = 放开，允许打 Combo；四消仍优先
let BOT_NO_ORD_HARD = 0;    // 0 = 不再硬禁普通消行
/* [fix3/diag A] 换牌支线里「I 要留给四消」的硬禁（IswapBlockedB）只在「直接落这一块还有干净落点」时生效。
   旧行为：只要井没就绪（iPot<1）就禁止换 I → 直接落全造洞时无路可走（14 个失败种子里 12 个是这条）。
   0 = 旧行为，1 = 修好后行为。 */
let BOT_ISWAP_GUARD = 1;
/* [fix3/diag B] 普通消行硬禁是否不受 stackHeight 上限限制。旧行为：stackHeight > BOT_NO_ORD_MAXH 时
   整段禁令跳过 → 高位时主动打普通单消。1 = 始终先剔除 1~3 行消、只有剔完没候选才回退。 */
let BOT_NO_ORD_ALLH = 1;
/* [fix3/diag C] 根层「直接落有干净候选时，hold 支线第一手也不许造洞」。0 = 旧行为。 */
let BOT_HOLD_CLEAN_ROOT = 0;    // 0 = 不再在序列根层剔除普通消行（放开 Combo）
let BOT_UNFILLABLE_W = 12; // 「Next 窗口里没有块型能填」的洞：每格扣多少（I 不算，井列不算）
let BOT_NARROW_HOLE_W = 0;  // 1 格的洞（只有 I/J/L 竖着能填）每格额外罚多少
let BOT_FLEX_ONLY_SZO = 0; // 1 = 只统S/Z/O（已改为下面的新口径
let BOT_FLEX_NO_I = 1;     // 1 = 统计时排I（I 能放任意列、且填井必用一个，计入会虚高）
let BOT_FLEX_SZO_X2 = 0;   // 1 = S/Z/O 权重 ×2（这三种更难放），保J/L/T ×1这三种更难放
let BOT_FLEX_W = 1;         // 「可用块型数」权重：>=0 同时会启用硬过滤（下一步要放的那块必须有干净落点）。
                            // 2026-11-27 A/B：0 → 4/6 干净；1 = 5/6（6 种子×200 块），1.5 起种子 4 崩、2 崩种子 1；
                            // 硬过滤单独开（0.05）与 0 完全一致 → 起作用的其实是这个软权重。
/* 硬过滤：Next 窗口里的块（I 外）必须都还有地方放，否则这个落点直接不选（用户的两段式第一段） */
let BOT_FLEX_HARD = 1;
/* [fix4] 硬过滤的取舍：0 = 旧行为（两者都满足优先，再退其一）；
   1 = 用户口径：普通分支「至少满足其一」即可，只有**同类分支**（Next[0] 与 Hold 同型 /
       Next[0] 与当前块同型，两块会抢同一批位置）才「两者都满足优先」。 */
let BOT_FLEX_EITHER_FIRST = 0;
                            // 度量的是「干净落点的个数总和」（botFlexCount），不是没有
let BOT_FLEX_BINARY = true; // false = 干净落点「个数」版（SZO 口径下实测攻击最高：244 / 49 四消
let BOT_FLEX_POW = 2;       // 对块型数取幂1 会放大不同场地之间的差距
let BOT_FLEX_SKIP_WELL = true; // 计算可用块型数时是否排除「落在井列」的落点
/* I 块的去向权重：井1 格宽的，只有 I 能一次补4 行；7-bag 7 块才 1 I
   这三项决定「I 该不该留给井」，调大更像人（更守井），调小更愿意I 去补行*/
let BOT_I_WELL_W = 60;      // 井口  且整块落在井奖励（下一手就是四消）
/* I 落进井列时，必须能消 4 行；否则剔掉这个候选（实测种子 42 第 115 块白扔一个 I） */
let BOT_I_WELL_QUAD_ONLY = 1;
let BOT_I_WASTE_W = 45;     // 有井却把 I 落在别处 处罚（等于这一袋的 I 白扔
let BOT_I_EARLY_W = 25;     // 井口只有 2~3 行就I 塞进小罚（没消行，还占掉井）
let BOT_I_POT_W = 30;       // 「预I 四消」：井列补一I 能消的行0~1) × 这个权重
/* I 的「保留」规则：井口已经快铺好了（四消就绪度 > 阈值）却把 I 打到井外
   等于白丢一次四—用户指出的正是这条
   实测 种子）这*是倒退*：种4 70 42、种6 200 184
   原因：一刀切的罚金只会扭曲落点，没法表把这I 存起。默认关，留作实验
   正确做法应该是显式的 hold 决策（井0% hold 空着时才I）*/
let BOT_I_RESERVE = 1;
let BOT_I_RESERVE_W = 120;
let BOT_I_RESERVE_MIN = 0.25;
/* 井太宽（不是 1 格）时每1 格扣多少 格宽的缺= 四消带永远铺不满
   实测默认 0（关）：80 时开局全崩（所有种子第 4 块就崩、普通消3~7 次）
   因为开局平地阶段这个罚分把所填平"的落点一起罚掉了。留作实验*/
/* 「预T 槽」的距离权重：还有几块到 T，就越发值钱去留槽（0 = 手上就是 T，不额外加权）
   tsPot 本身是「T 现在放进去能拿多少攻击」，乘上这个权重就等于「提前几块把槽搭好」*/
let BOT_TS_PRED_W = 8;
/* AI-A 是否计算「T 槽潜力」：纯四消打法和 T 槽是互斥的（T 槽要故意留凹口，而四消带要求平）
   关掉能省掉评估里最贵的一项，且对 AI-A 的选择影响很小 —开关化，方A/B*/
let BOT_TS_POT_A = 1;
/* AI-A 是否保留整套 T-Spin 机制（tsPot / 造洞豁免 / 根层 TSD 优先搜索）
   纯四消和 T 槽互斥：T 槽要故意留凹口，而四消带要求平整。实测关掉以
   每节86µs 60µs，且 6 个种子的结果没有变差（见 docs/STATUS.md）*/
let BOT_TS_A = 1;
/* AI-A 纯四消：井列只允许被「四消」占用（详见 botSimulate 里同名判断）*/
let BOT_WELL_HARD = 1;
/* TSD 槽特征（AI-A）：表面凹口按 / 3 角」给分，引导 BOT 在正常堆叠里自然长出 T 槽
   0 = 关。CC 的等价项tslot[4] = [8,148,192,407]*/
let BOT_TSD_A = 0;         // 表面 T 槽特征（默认关：执行botTSpinOptions 目前找不到任TSD，见 STATUS
let BOT_TSD_W = 40;
/* 根层「有 T-Spin 路线就先打」的最低攻击门槛 = 只认 TSD/TST（四消级别）
   1~2 = T-Spin 单消也接受（用来验证这条管线通不通，不属于纯四消目标）*/
let BOT_TS_MIN_ATK = 4;
/* T-Spin 最少消几行才允许执行：1 = 允许 T-Spin Single/Mini（容易在井列/洞上方造洞），
   2 = 只认 T-Spin Double/Triple（默认，用户要求：单消做完会堵洞，收益只有 1~2 攻击）。
   botTSpinOptions 里所有候选统一过滤，避免通过序列搜索/portfolio 等路径漏掉 TSS。 */
let BOT_TS_SINGLE_CLEAN = 1;   // 1 = 允许“不堵洞”的 TSS/Mini（不新造洞、不占井）；0 = 只做 TSD/TST+
/* TSS/Mini 的额外优先级扣分（同一局面有 TSD 时优先 TSD；0 = 不额外扣） */
let BOT_TS_SINGLE_PEN = 30;
/* 只认「踢墙进入」的 T-Spin：没有屋檐、纯硬降就能到的位置一律不算（见 botTSpinIsKickIn）。
   默认 0：常规 T-Spin 里也有"落点就是自然位置"的合法情况。 */
/* 「原地转」（没踢墙）最多能消几行。用户的规则：原地转最多 T-Spin Single / Mini 单消；
   要吃 2~3 行必须是踢墙进入（有屋檐、且位置比纯硬降更低）。 */
/* 诊断开关：T 到手却没T-Spin 时在控制台打印原因（#tslog=1*/
/* 井列保护：单列井期间 T 不许碰井列
   BOT_TS_WELL_OK=1 时「吃 2 行以上的 TSD/TST」例外放行（TSD stem 孔天然落在井列上
   用户给的盘面就是这种）。⚠ 实测默认 0：开启后六种子整体变差（200/200/200/123 138/181/113/48），
   说明"为了TSD 去动井列"在整体上得不偿失，留作实验*/
let BOT_TS_WELL_OK = 1;
/* T 槽形状分（MisaMino 口径）：每出现一个 T1 / T2 / 单侧屋檐的坑给多少分。
   0 = 关。这三个分值决定「主动搭槽」的力度。
   ⚠ 实测默认关：开着时普通消行从 11 涨到 25~29，权重还没标定好。 */
let BOT_TS_SHAPE_W = 0;
let BOT_TS_SHAPE_T1 = 15;
let BOT_TS_SHAPE_T2 = 35;
let BOT_TS_SHAPE_PIT = 50;
/* 通用 T-Spin 路线 BFS：任意交错"旋转(带踢墙) / 左右 / 下落"，覆盖 DT 炮那种
   「踢两次墙 → 再软降 → 再旋进槽」的走法。
   2026-11-27：默认改为 1（审计：+BFS 后 28 条真实 T-Spin 命中 27/28 = 全部 TSD/TST；
   关闭时 DT 炮型 #161 找不到。BFS 只在「手上是 T 且便宜枚举没找到」时才跑，成本可控）。 */
let BOT_TS_BFS = 1;
/* 序列搜索里「换出 hold 里的 T、枚举 T-Spin 落点」这条支线：默认关（见调用点注释）。
   根层 T 分支（botFindTSpinPlanAtLeast）不受这个开关影响。 */
let BOT_TS_HOLD_SEARCH = 0;
/* 只保留「原位能旋」的 T-Spin：踢墙型 / DT炮 / 两段旋转全部关掉。
   2026-11-27：默认改为 0（审计根因 R1：INPLACE_ONLY=1 时 28 条真实 TSD/TST 命中 0/28、
   根层执行 spin 0/28 —— 用户说的「有现成 T-Spin 槽却转不进去」全是它。
   打开踢墙型后必须配合 botPlanSpinOK 守卫，防止「转了但引擎不判 spin」的假计划）。 */
let BOT_TS_INPLACE_ONLY = 0;
/* 搜索里是否还枚举 T-Spin 路线（默认关：改成"形状打分 + 通用落点枚举"） */
let BOT_TS_SEARCH_ROUTE = 0;
/* 「转完必须贴地」：踢墙后如果还能再往下掉一格，硬降会把 rotate 标记清成 drop，
   落地就不算 T-Spin 了。用户确认这条是引擎的真实规则。 */
let BOT_TS_REST_ONLY = 1;
/* 诊断开关：T 到手却没打 T-Spin 时在控制台打印原因（#tslog=1） */
let BOT_TS_LOG = 0;
let botPlanDbgN = 0;
let botHoldWhy = "";   /* 最近一次返回 ["hold"] 的分支来源（诊断用） */            // 诊断：前 8 次规划无条件记录（看 Worker 里到底收到了什么状态）
let botTDist = 99;              // 下一块 T 还有几块到（99 = 窗口里没有 T）
/* 「反推 T 槽」的落点权重：T 在几块内到达时，往槽的缺口上补格子加分、占掉 T 的 4 格扣分 */
let BOT_TS_PREP_W = 0;      // 「主动搭 T 槽」的落点权重：默认关。用户结论：不主动搭槽，
                            // 只在「T 本来就会消行」的场面上看有没有能转进去的打法（挖掘时自然削出来的槽也算）
let BOT_TS_PREP_PEN = 25;
/* ---------- TSD 搭槽状态机（2026-11-28，用户口径：稳定 T-Spin 也可以）----------
   思路：T 在 BOT_TSD_PLAN_WIN 块内到达、场上干净且不高时，进入 goal="tsd"：
     · 用 botTSlotTargetPick 选出目标（单侧屋檐 + 3 格横杆位 + stem），锁定 2~3 块；
     · 落点按 target.needSet 加分、keepSet 扣分，并在候选层禁止占用 keepSet；
     · T 到手后由根层 T-Spin 分支执行；超时/地形变差就退出回 well。
   开关默认 0，A/B 用；需要同时把 BOT_TS_MIN_ATK 设 4（只认 TSD/TST）。 */
let BOT_TSD_PLAN = 0;
let BOT_TSD_PLAN_WIN = 2;
let BOT_TSD_PLAN_NEED = 4;
let BOT_TSD_PLAN_W = 40;
let BOT_TSD_PLAN_PEN = 25;
let BOT_TSD_PLAN_MAXH = 12;
let BOT_TSD_PLAN_TMO = 4;
let BOT_TSD_PLAN_HARD = 1;   // 1 = 候选层硬禁止占用 keepSet；0 = 只靠软扣分（更温和）
let botTSDActive = false;
let botTSDTarget = null;
let botTSDStartPieces = -1;
let botTSlotTarget = null;  // { col, gapRow, barRow, need, needSet, keepSet }：这一轮要搭的 T 
/* 「T HOLD、让下一块先落」把 TSD 槽补好（O-T-S 场景）：见面即成立才 hold，避免空*/
let BOT_TSD_HOLD = true;
/* 「I HOLD、让后面一两块把井补齐，再I 四消」——用户提I-J-S 场景（预判消4*/
let BOT_I_HOLD = false;
/* 反向取 I：井没就绪、Hold 里压着 I、场上有「只有 I 能填」的缝时，把 I 换出来用掉。
   不开的话 I 会一直压在 Hold 里，坏块越堆越多（用户实测种子 29 第 27 块就崩）。 */
let BOT_I_GET_OUT = 0;
/* 井列与 I-only 槽冲突时重选井列（例如 6-3 → 7-2，让 I-only 缝只剩一个） */
let BOT_WELL_REPICK = 0;   /* 旧的临时补丁：选井已由 botWellColPick 统一处理 */
let botIKeep = false;       // 本次规划是否「把 I 存起来留给井
/* Backfire（测试台）：打开时「这一手自己打出的攻击」会变成下一块的垃圾。
   页面用 state.backfire 告诉规划器；BOT_BACKFIRE 是总开关。
   ⚠ 实测（seed 1，40 秒，backfire 一局）：这个建模一开，AI 会算出来「每发四消都给自己留
   一条 4 格深的垃圾缝」，于是**干脆不清行**（0 行 vs 关闭时 12 行 / 3 四消）——对它自己
   更不利（不打攻击）。所以默认 **0（关）**，要 A/B 用 `#bfmodel=1` 打开。 */
let BOT_BACKFIRE = 0;
let BOT_PORTFOLIO = 1;       // 综合预设总开关（state.portfolio 门控）
let botBackfireOn = false;
/* 观测计数（以前写在 window.__xxx 上 —— Worker 里 window=self，页面永远读到 0；现在走 wx 回传） */
let botFlexHits = 0, botFlexHits2 = 0, botNewWellBlocked = 0;
/* 「下一块直接可用的落点」：序列搜索本来就要往后看好几块，这里把最优分支第 2 块的落点
   （以及它被选中时那一格的场地签名 / hold / next[0]）留下来。页面在下一块出生时如果
   发现盘面/块/暂存/Next 全部没变，就直接把它换成动作（O(1)，不用再等 Worker 规划）。
   相关：botSequencePlan（写入）、botPlanCached（消费）、script-5 的预规划命中逻辑。 */
/* 预规划缓存（「下一块落点」）总开关。默认 **0（关）**：
   2026-11-27 实测（seed 1、单人 120 秒、深度 4+300ms）：开 = 361 块 / 28 四消 / **10 次普通消行 / 1 洞**；
   关 = 339 块 / 33 四消 / 0 普通消行 / 0 洞。缓存命中的是「单步 botCandidates 的最好落点」，
   没有经过整段搜索（序列/深搜、NO_ORD_HARD 等计划级过滤），所以快 6% 但质量明显掉一档。
   要用 `#pref=1`（探针）或把它改成 1 再试。 */
let BOT_PREFETCH = 0;
let botCachedPlace = null;
/* 和引擎的 botBoardSigOf 同一格式：规划器模拟出来的 grid 里格子是类型字符串，引擎棋盘里是对象 */
function botPlaceSig(b){
  try{
    return b.map(function(r){
      return r.map(function(c){ if(!c) return "."; return (typeof c === "object") ? (c.t || ".") : String(c); }).join("");
    }).join("");
  }catch(e){ return ""; }
}
let botSecondIAvail = false; // 同时2 I 可用（暂下一块是 I）时才允许拿一个去补地                               // 实测：只开块型数时，排除井列让「有/没有」版0.331 升到 0.3526%）；
                                // 但在「台个数版」这个默认组合里，排除井列反而从 0.432 掉到 0.387（−10%）
                                // 所以默认不排除；想复现那组就把它设 true
let BOT_FLEX_CAP = 40;      // 个数版：某种块最多数多少个干净落点（防止极端局面白算太多）
let BOT_FLEX_REF = 8;       // 某种块数到这么多个干净落点，就算「这一种很富裕」（用于归一化）
                            // 实测（同种子 90 秒，跨局累计）：只开这个、关掉台0.346/0.345
                            // 明显差于只开台阶0.414/0.456；但「台+ 这个」一起开3 组里 2 组更
                            // .467/0.408/0.400 vs 0.378/0.213/0.451），所以默认两个都开
                            // 想单独对比：BOT_STEP_W 0 就只剩这一项
let botFlexW = null;        // { w: {I..Z 权重}, sum }：由当前 Next 窗口决定；null = 七种各算一
let BOT_WELL_BAND = 2;      // 建井期「相邻列落差」允许几行（ 不罚；落 开始罚026-11-27 由全局高差 4 改来
let BOT_WELL_BAND_W = 8;    // 相邻落差每超1 行的代价（落 一律按这个权重，不再有 3~4 的轻罚）
let BOT_DEEP_GAP = 4;       // 高度差超4 行开始「优先填底
let BOT_DEEP_W = 6;         // 高出「最低列 + BOT_DEEP_GAP」的每一行扣多少分。
                            // 2026-11-27 自动扫描（16 种子×200 块）里 16 在训练集上更好（14/16 vs 11/16），
                            // 但**留出集 17-32 反向变差**（7/16 vs 10/16），合计都是 21/32 → 判定为过拟合，
                            // 保持 6。想试新值用 #deepw=16（seed.js 已加 hash 键）。
let BOT_WELL_MAXH = 13;     // 堆到这么高就放弃攒井，先保命
let BOT_WELL_MAXHOLES = 0;  // 场上有洞就放弃井模式（先挖洞；有洞时堆井会把洞埋死）
let BOT_WELL_MAXG = 4;      // 待受攻击超过这么多行才放弃攒井（以前0，一点攻击就慌）
let BOT_HOLE_PEN_N = 45;    // 新造一个洞（任何地方）的固定代
let BOT_HOLE_PEN_W = 110;   // 再按「洞的高度权重平方」加罚：贴着场地顶端 = 满额 +110，贴+0
let BOT_BURY_W = 30;        // 把最高的洞（视觉最上方，cover）再埋深一行的重罚
let BOT_DIG_HEIGHT_W = 10;  // 挖洞期每加高 1 行扣多少分（挖洞审计：默认 10，让 dig 期不再往上堆）
let BOT_DIG_PROGRESS_W = 12; // 挖洞进度：洞上方覆盖总数每减1 行奖励多少（不要求同时消行）
let BOT_DIG_BURY_W = 20;    // 洞上方覆盖总数每增1 行：罚多少（补了空格但把洞埋= 无效；
                            // 2026-11-27 挖掘审计：10 → 20，dig 期「埋洞」手数 30/502，且多数有中性候选
let BOT_CLEAR_DIG_W = 10;   // 消行同时把最高的洞挖开一行，值多少分
let BOT_CLEAR_FILL_W = 8;   // 消行同时填掉一个原有的洞，值多少分（且这一手不许造新洞）
let BOT_CLEAR_NODIG_PEN = 12; // 有洞时消行但 cover 不降、洞也没填：多消（双/四）的无效推进惩
let BOT_TOP_DIG_W = 25;     // 消行把最高洞cover 削下一行：额外奖励（高于普通挖10/行）
let BOT_OPEN_HOLE_W = 50;   // 这一手直接把最高洞cover 削到 0（洞露出来、下一块能填）
                            // 两项合起来远大于消行/攒井的收益，所BOT 会先找不造洞的落点；
                            // 实在躲不开时，挑最低、最浅的那个
let BOT_WELL_WAIVE_COVER = false; // 最高洞所在的列还矮于中位高度时，填它不算「压洞
let BOT_VALLEY_W = 6;       // 除井列外，比中位BOT_VALLEY_GAP 行以上的列：每差一行扣多少分（补低处，优先于高处平整）
let BOT_MULTIWELL_W = 3;    // 多井惩罚：某列比左右两侧都低  行时，按“两侧最小落差”扣分（意外第二口井
/* 多井（防多井已触发）时：先取消「造新洞」惩罚、优先消行降高度，再回头挖。
   对应 botMultiWell != null 的局面（多口 I-only 深缝 / I 不够分）。 */
let BOT_MW_RELAX = 1;       // 1 = 多井时临时放开新洞惩罚
let BOT_MW_CLEAR_W = 160;   // 多井时每消 1 行额外奖励（优先降高度）
let BOT_MW_LOWH_W = 8;      // 多井时高度越低额外奖励 / 每行（目标高度见下）
let BOT_MW_TARGET_H = 20;   // 多井降高目标：maxH 越低于它奖励越多
let BOT_MW_MIN_H = 10;      // 只有当前堆高 >= 这个值才启动「多井降高应急」；低堆时保持原严格评估
let botMultiWellHigh = false; // 本次规划是否多井 + 高堆（决定是否放开新洞惩罚）
let BOT_VALLEY_GAP = 2;     // 矮这么多行以内不算深
let BOT_COVER_CAP = 0;      // 「压在洞上」的代价到这么多行就封顶 = 不封顶；实测封顶会让挖垃圾时乱压洞）
let botWellCol = -1;        // 当前井列（-1 = 这次不攒井）。宽井时是左边那一列。
let botWellInfo = null;     // 诊断：最近一次选井的候选与键值 [列, I-only 缝数, 井底高度]
let botIAvailNow = 0;       // 当前局面可用的 I 数（当前块/Hold/Next），选井时用来抵掉 I-only 需求
let botLastLines = { P: 0, B: 0 };   // 各侧上一次规划时的总消行数：变了说明刚消过行，井列要重
let botWellW = 1;           // 井宽 = 单列 I 井；3 = 6-3 开局的三列井/8/9
let botWellForce = -1;      // 实验用：强制井列（n-m 堆叠的井在第 n 列）
/* 选井时"预判最高洞、把井切到那一列"的旧捷径：会绕过新的优先级，默认关 */
let BOT_WELL_HOLE_PICK = 0;
let botGoal = "well";       // 行为目标：well 建井 / dig 挖掘 / stack 打井后短暂进
let botGoalQuads = 0;       // 该侧已完成的四消数（建井目标完成判定
let botGoalStackUntil = 0;  // stack 目标截止的块
let botGoalDigOffWell = false; // 这次 dig 是去打「井列外的洞
let BOT_DIG_OFF_WELL = true;   // 井列外有洞、堆8 行以上时也切去挖洞（否则会一直保井堆到顶死）
let botGoalDigAt = 0;       // 进入 dig 目标时的块数（超时兜底）
let botGoalDigHoles = 0;    // 进入 dig 时的洞数（进度判定）
let botGoalDigCoverSum = 0; // 进入 dig 时的 coverSum（挖掘进度判定：洞上方压的方块总数）
let botGoalDigWell = -1;    // preJudged dig 的目标井列（进入时锁定；井列重挑/退出判定都用它，防抖）
let botGoalNoDigUntil = 0;  // dig 超时退出后的冷却：这之前不再进dig，先真正建井
/* ---------- dig 生命周期 / 高堆应急（2026-11-27 挖掘审计）---------- */
/* dig 连续这么多块完全没有进度（holes 与 coverSum 都没降）→ 认定「挖不动」，退出冷却。
   以前 dig 可以无限持续（真实种子 42 的 #130-#134 抖动、离线自对弈 290 块卡在 dig），
   这是「挖掘挖不开、地形越来越烂」的直接原因之一。0 = 关。 */
let BOT_DIG_STALE = 6;
/* 高堆应急：堆高 >= BOT_WELL_MAXH 时切到「降压模式」（等价 dig：放弃井列评分），
   并临时放开「井列只许四消碰 / 井列保护 / I 只四消进井」三条硬守卫，
   让 BOT 能用井列消行把高度降下来，而不是越堆越高直到被逼造洞/顶死。
   0 = 关（保持旧行为）；1 = 开（实验）。 */
let BOT_WELL_PANIC = 0;
let botWellPanic = false;   // 本次规划是否处于高堆应急模式
let botGoalSide = "P";      // 当前规划侧（vsStats 用）
let botSeqUsedTS = false;   // 本次序列规划是否选了 T-Spin 分支
let botTSlotNext = false;   // 下一块（或暂存）真的能马上拿T：造洞T-Spin 用时才豁
let botLastPlanTSpin = false; // 本次最终计划是否属T-Spin 操作（供单人测试判断洞是否合法）
let botProtectWell = false; // true = 攒井期禁止用井列做非四消落子（见 botSimulate
let BOT_THINK_MS = 300;     // 只在 BOT_FIXED_DEPTH=0（旧 anytime）时用：深度 3 必算完，更深层抢这么多预算
let BOT_MAX_DEPTH = 5;      // 最多加深到几手：场上块 + 5 Next + Hold，不超过这个信息
/* BOT_FIXED_DEPTH：>0 = **只搜到这一层**（深度 3..这个值必算完、不看时间、确定），0 = 旧 anytime。
   2026-11-27 晚：离线模拟器 32 个非 SZO 种子的证据 —— 深度 3 干净 21/32，深度 4 **29/32**
   （四消 483→558，洞 10→1）。配合本轮的三处提速（botTSpinPotential 4×、根层候选缓存、模拟只复制落子行），
   深度 4 的规划 p50 约 70ms/块（原来深度 3 的 3 倍开销被压到 ~2.3 倍），实时页 200 块仍能在 60 秒内跑完。
   `#maxd=3&fixd=3` 可随时退回旧口径。 */
let BOT_FIXED_DEPTH = 4;
/* 开局前 N 块强制用深度 3（0=关）。实验过 40：32 种子干净率反而 29→26（纯深度 4 更好），
   说明「早段深度 3 + 后段深度 4」的切换本身会把路线带歪；默认保持 0。A/B 用 `#early=40`。 */
let BOT_EARLY_PIECES = 0;
let BOT_TS_WAIVE = true;    // 造出的洞下一步就能被 T-Spin 消掉时，豁免「新造洞」惩
/* AI-A 单独的豁免开关（2026-11-27）：
   用户口径「先稳定消 4」——AI-A 的 T-Spin 执行还没修好之前，豁免放出去的是
   「为 T-Spin 造的洞」，但 T 到位时常常转不进去/只值一个 T-Spin 单消，
   洞就永久留在场上。默认关：AI-A 一律不许「主动造洞换 T-Spin」，
   有现成的 T-Spin 槽仍然会由根层 TS 分支去吃（那条路不需要豁免）。 */
let BOT_TS_WAIVE_A = 0;
let BOT_TS_WAIVE_W = 1.5;   // 豁免力度：每新造一个洞退 dig × 这个系数（调= 更敢T-Spin 造槽
let BOT_TS_WAIVE_MIN = 1;   // 只有攻击 这个值的 T-Spin 才豁免（4 = 只认 TSD / TST
let BOT_TS_CHECK_PER_NODE = 12; // 每个候选集最多查几个「造洞落点」的 T-Spin 可行
let BOT_PRESIM_K = 14;      // 全場都要造洞时，只给「净增洞最少、落得最低」的K 个做完整模拟
let BOT_PRESIM_HOLE_K = 6;  // 有干净落点时，额外保留几个「造洞」候选给 T 槽豁免用
let botTSpinBudget = 0;     // 本次规划还能查多少次 T-Spin 可行性（防止全场造洞时规划卡住）
let botOrdRelax = 0;        // 本次规划里「为了不造洞而放行普通消行」的候选集个数（诊断/观测用）
let botDigNeutral = 0;      // 本次规划里「dig 期只保留不埋洞的中性落点」的候选集个数（诊断用）
let botRelaxHole = false;   // 仅在 botCandidates 的兜底递归里为 true：放宽井列占用/普通消行以避开永久洞
/* 兜底开关：正常候选全在造洞时，是否用放宽规则再找「无洞但可能要普通消行」的落点。
   默认 0：实测全开（1）会把「无干净落点的旱地」变成普通消行，打乱四消节奏：
   基线 4/6 → 2/6（种子 3 从 200 掉到 163）。保留代码 + 开关，等有「只在高堆/dig 期」
   的定向触发条件再打开。 */
let BOT_RELAX_FALLBACK = 0;
let HOLD_BRANCH = 4;        // 1 手每块保留几个落点（越深越少，控制算量）
const HOLD_BRANCHES = [4, 4, 3, 3, 3];
/* ---------- 预判四消（AI-A 专属----------
   口径（和调参时定的一致）
     · 未来队列里没I        正常堆叠
     · 未来队列里有  I    正常堆叠（可以拿其中一个去补地形）
     · 未来队列里只1 I，且井口够深 把这I 当作「已经落进井里」，
       从搜索队列里拿掉，继续用后面的方块堆叠；再用暂存块补一块回来，
       相当于「多1 Next」（暂存块是真实可见的信息）
   只对 AI-A 生效（state.__side === "A"），实验室右侧和玩家页都不受影响*/
let BOT_ATK_FIRST = 1;      // 1 = 攻击行数优先（≥4 行攻击就硬打，全消自然包含）（AI-A
let BOT_PC_HARD = 1;        // 1 = 能全消就硬优先（AI-A
let BOT_WELL_FILL = 1;      // 1 = 井带废了就用 I 填井（已降级为兜底，见 botPlanActionsInner 末尾）
let BOT_PREQUAD_A = 1;          // 1 = AI-A 启用预判四消
let BOT_PREQUAD_MIN_OPEN = 4;   // 井口至少几行空位才值得预判
let BOT_QUAD_FILL_W = 10;       // 井口上方 4 行「填充率²」的奖励026-11-27：先取消，后按用户要求改10；原 20
/* 预判四消要求场地上没有洞（用户：为了凑四消而让场地带洞不划算，宁可先补地形*/
let BOT_QUAD_NO_HOLE = 0;
/* 井没就绪时不许换I 打掉（默认关：实测开着会让实时块数~219 掉到 ~130*/
let botPreQuadOn = false;       // 本次规划是否AI-A 预判（botPlanActions 里设置）
let botAOnly = false;           // 本次规划是不AI-A（左侧）；AI-A 专属实验都挂这个开
let botIDecision = null;        // 最近一次「AI-A 手上I」的决策记录（调试用
let botMultiWell = null;        // 最近一次触发防多井的记录（调试用）
let botLastChoice = null;       // 最近一次决策的上下文（计划/井列/目标，调试用
let botLAInfo = null;           // 最近一次「下一块前瞻」的结果（调试用：wx.la
let botAbandonWells = [];       // 被放弃的井列：这些列要主动填掉（填进盖住都给分）
let botPreQuadInfo = null;      // 最近一次预判的结果（调试用
function botBuildSearchQueue(state, keep){
  const raw = [state.cur.type].concat((state.next || []).slice(0, keep || 7));
  botPreQuadInfo = null;
  if(!BOT_PREQUAD_A || !state || state.__side !== "A") return raw;
  const fut = raw.slice(1);
  let nI = 0, pos = -1;
  for(let i=0;i<fut.length;i++){ if(fut[i] === "I"){ nI++; if(pos < 0) pos = i; } }
  if(nI !== 1) return raw;                       // 没有 I / 两个以上 I：正常堆
  const col = (typeof botWellCol === "number") ? botWellCol : -1;
  if(col < 0) return raw;
  let open = 0;
  for(let r=BUF;r<TOT;r++){ if(!state.board[r][col]) open++; }
  if(open < BOT_PREQUAD_MIN_OPEN) return raw;    // 井太浅，预判没意
  const q = raw.slice();
  const skipAt = pos + 1;                        // raw 里这I 的下
  q.splice(skipAt, 1);                           // 视为已经放进井里
  if(state.hold && state.hold !== "I" && q.indexOf(state.hold) < 0) q.push(state.hold);
  botPreQuadInfo = { on: true, nI: nI, skipAt: skipAt, queue: q.slice(0, 7).join("") };
  return q;
}
