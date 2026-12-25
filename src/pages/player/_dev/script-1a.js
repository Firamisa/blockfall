
"use strict";
/* SECTION: constants */
const COLS = 10, ROWS = 20;
const FIELD_ROWS = 40;             // 标准 10×40 内部矩阵
const BUF = FIELD_ROWS - ROWS;     // 20：首个可见完整行在矩阵中的行号
const TOT = FIELD_ROWS;
const VIS_ROWS = ROWS + 0.5;       // 可见高度：底部完整 20 格 + 顶部半格缓冲
const OVER_ROWS = 1.5;             // 预留超屏模式：顶部条带显示的行数（20.5 + 1.5 = 22 行总高度）
const TOP_TINT = 2.5;              // 顶部高亮区高度（2 行生成区 + 上方半格）
const SPAWN_UP = 2;                // 生成位置被占时，最多向上尝试 2 格
const TYPES = ["I","J","L","O","S","T","Z"];
const COLOR = { I:"#2ee6f6", J:"#4b7bff", L:"#ffab3d", O:"#ffd93d", S:"#3ddc84", T:"#c05cff", Z:"#ff5c7a", G:"#7c8698" };
const BASE_MATRIX = {
  I: [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]],
  J: [[1,0,0],[1,1,1],[0,0,0]],
  L: [[0,0,1],[1,1,1],[0,0,0]],
  O: [[1,1],[1,1]],
  S: [[0,1,1],[1,1,0],[0,0,0]],
  T: [[0,1,0],[1,1,1],[0,0,0]],
  Z: [[1,1,0],[0,1,1],[0,0,0]]
};
/* 踢墙偏移：x 向右为正，y 向下为正（已按标准 SRS 表翻转纵轴符号） */
const KICK_JLSTZ = {
  "01":[[0,0],[-1,0],[-1,-1],[0,2],[-1,2]],
  "10":[[0,0],[1,0],[1,1],[0,-2],[1,-2]],
  "12":[[0,0],[1,0],[1,1],[0,-2],[1,-2]],
  "21":[[0,0],[-1,0],[-1,-1],[0,2],[-1,2]],
  "23":[[0,0],[1,0],[1,-1],[0,2],[1,2]],
  "32":[[0,0],[-1,0],[-1,1],[0,-2],[-1,-2]],
  "30":[[0,0],[-1,0],[-1,1],[0,-2],[-1,-2]],
  "03":[[0,0],[1,0],[1,-1],[0,2],[1,2]]
};
/* I 踢墙偏移（同样翻转纵轴）。第 4/5 测试的 y 符号与 JLSTZ 不同，
   贴地旋转要靠向上 2 格的偏移抬起，写反会失去标准的 I 地面踢墙。 */
const KICK_I = {
  "01":[[0,0],[-2,0],[1,0],[-2,1],[1,-2]],
  "10":[[0,0],[2,0],[-1,0],[2,-1],[-1,2]],
  "12":[[0,0],[-1,0],[2,0],[-1,-2],[2,1]],
  "21":[[0,0],[1,0],[-2,0],[1,2],[-2,-1]],
  "23":[[0,0],[2,0],[-1,0],[2,-1],[-1,2]],
  "32":[[0,0],[-2,0],[1,0],[-2,1],[1,-2]],
  "30":[[0,0],[1,0],[-2,0],[1,2],[-2,-1]],
  "03":[[0,0],[-1,0],[2,0],[-1,-2],[2,1]]
};

/* 180° 旋转踢墙：与主流实现一致的六段测试，按「起手朝向 → 目标朝向」分组。
   每组依次是：原地 → 抬 / 压一格 → 左右解锁 → 左右「拉链」，东↔西两向没有向下的踢墙，
   改为两格高的跳（TALL JUMP）。y 向下为正，所以向上的位移写成负值。
   朝向编号：0 = 北（上）、1 = 东（右）、2 = 南（下）、3 = 西（左）。 */
const KICK_180 = {
  "02":[[0,0],[0,-1],[1,-1],[-1,-1],[1,0],[-1,0]],   // 北 → 南：抬离地面 / 左右解锁 / 左右拉链
  "20":[[0,0],[0,1],[-1,1],[1,1],[-1,0],[1,0]],      // 南 → 北：压离天花板
  "13":[[0,0],[1,0],[1,-2],[1,-1],[0,-2],[0,-1]],    // 东 → 西：贴墙 / 高跳 / 受限跳 / 拉链
  "31":[[0,0],[-1,0],[-1,-2],[-1,-1],[0,-2],[0,-1]]  // 西 → 东：镜像
};

/* SRS+：I 块单独一张踢墙表，左右（顺时针 / 逆时针）两侧互为镜像，转起来不会“偏手”：
   SRS 里 0→R 先往左探 2 格、R→2 先往左探 1 格；SRS+ 把这两步换成右侧优先的对称版本，
   贴墙 / 地面踢墙两个方向都能成立。生成时的预旋转也走这张表，所以从出场朝向起就对称。 */
const KICK_I_PLUS = {
  "01":[[0,0],[1,0],[-2,0],[-2,1],[1,-2]],
  "12":[[0,0],[-1,0],[2,0],[-1,-2],[2,1]],
  "23":[[0,0],[2,0],[-1,0],[2,-1],[-1,2]],
  "30":[[0,0],[1,0],[-2,0],[1,2],[-2,-1]],
  "10":[[0,0],[-1,0],[2,0],[-1,2],[2,-1]],
  "21":[[0,0],[-2,0],[1,0],[-2,-1],[1,2]],
  "32":[[0,0],[1,0],[-2,0],[1,-2],[-2,1]],
  "03":[[0,0],[-1,0],[2,0],[2,1],[-1,-2]]
};
/* 按当前设置挑踢墙表：I 用 SRS+ 或 SRS 版，其余块不变 */
function kickTable(type){
  if(type === "I") return tune.srsPlus === false ? KICK_I : KICK_I_PLUS;
  return KICK_JLSTZ;
}
const DEFAULT_KEYS = {
  left:"ArrowLeft", right:"ArrowRight", cw:"ArrowUp", ccw:"KeyZ", flip:"KeyA",
  soft:"ArrowDown", hard:"Space", hold:"KeyC", pause:"KeyP", restart:"KeyR",
  undo:"Ctrl+KeyZ", redo:"Ctrl+KeyY",
  /* 「下一题」：只有挖掘挑战页把它加进设置面板（dig.js 会往 ACTIONS 里补一行），
     其它页面按键没有绑定动作；默认 N。 */
  nextPuzzle:"KeyN"
};
const KEY_LABELS = {
  ArrowLeft:"←", ArrowRight:"→", ArrowUp:"↑", ArrowDown:"↓", Space:"空格",
  Escape:"Esc", Enter:"Enter", ShiftLeft:"左 Shift", ShiftRight:"右 Shift",
  ControlLeft:"左 Ctrl", ControlRight:"右 Ctrl", AltLeft:"左 Alt", AltRight:"右 Alt"
};
const ACTIONS = [
  ["left","左移","水平向左一格"],
  ["right","右移","水平向右一格"],
  ["ccw","逆时针旋转","SRS 含踢墙"],
  ["cw","顺时针旋转","SRS 含踢墙"],
  ["flip","180° 旋转","一次转半圈，简易踢墙"],
  ["soft","软降","按住加速下落，每格 +1 分"],
  ["hard","硬降","立即落底并锁定，每格 +2 分"],
  ["hold","暂存","与暂存位互换，每块一次"],
  ["pause","暂停 / 继续","Esc 也可暂停"],
  ["restart","重新开始","清空本局并重开"],
  ["undo","撤销","练习模式：撤回上一次落块（Ctrl+Z）"],
  ["redo","重做","练习模式：恢复被撤销的落块（Ctrl+Y）"]
];
const DEFAULT_TUNE = { mode:"marathon", das:150, arr:40, sdf:30, lock:500, resets:15, dcd:0, dasClock:"precise", spawnWait:80, clearWait:220, volume:0.80, music:true, musicVolume:0.55, bgmDynamic:true, ghost:true, overflowView:true, overflowReserve:false, garbagePreview:true, blockWarn:true, sound:true, fx:true, fxMove:true, fxGarbage:true, preRotate:true, preHold:true, srsPlus:true, pieceSeams:true, skin:"outline", skinVersion:2, bfCap:14, bfTrainingPressure:false, bfStartWaves:2, hardGuard:true, hardGuardMs:50, versusPreset:"lead", versusPps:1.2, allMini:false };

/* 游戏模式：马拉松（标准规则）、练习（无重力、锁定与重置无限、可撤销重做）、
   人机对战、单人反噬练习（Backfire：只玩自己一块场地，自己打出的攻击下一块出场前抬回自己）。 */
function practiceMode(){ return tune.mode === "practice"; }
/* 训练场模式：练习 / 反噬 / 核弹 / 垃圾训练。开局不显示倒计时。 */
function trainingMode(){ return practiceMode() || soloBackfireMode() || soloNukeMode() || garbageTrainMode(); }
/* 大师模式：固定 20G，从 M10（内部等级 20）开始，只做锁定延迟/重置压力的挑战。 */
function masterMode(){ return tune.mode === "master"; }
/* 【挖掘挑战页 additive 钩子】实时试做展开右侧 BOT 场地时，引擎模式会临时切到 versus（双场地排版），
   但玩家自己这一侧必须继续按「练习模式」规则玩（无限 HOLD、撤销等）。
   这个标志只由挖掘挑战页在实时试做期间设置，其它页面恒为 false/未定义。 */
function playerPracticeLike(){
  return practiceMode() || (typeof window !== "undefined" && !!window.__digPlayerPractice);
}
function versusMode(){ return tune.mode === "versus"; }
/* 3~8 人混战：沿用 versus 的规则（0G / 攻击 / 无自动锁定），但 BOT 侧由页面自己的
   混战管理器接管（N-1 块场地），不再走引擎的单个 tickBot / drawBotBoard。 */
function meleeMode(){ return versusMode() && typeof window !== "undefined" && !!window.__melee; }

/* 人机对战规则预设（用户 2026-12-12）：不同预设只改「出块 / BOT 输入节奏」与结算指标；
   攻击基础规则一致，但 PPS 控速按混战规则额外带 500ms 攻击生效延迟。 */
const VERSUS_PRESETS = [
  { id:"lead", name:"领先 2 块", sub:"BOT 先放", short:"领先 2 块",
    spawn:"任一方已放置块数比对手多 2 → 该方延迟出块，等对手追上",
    field:"0G · 锁定 / 重置无限",
    bot:"BOT 开局即行动，所有动作统一 30ms 节拍（含软降）",
    metric:"line", metricName:"攻/行" },
  { id:"pps", name:"PPS 控速", sub:"混战同规则", short:"PPS 控速",
    spawn:"不按块数停顿，双方各自出块",
    field:"1 级下落 1000ms/格 · 锁定 500ms · 重置 15 次 · 攻击延迟 500ms 生效",
    bot:"每放下一块按平均 PPS 推后下一块的输入（不延迟出块 / 消行）",
    metric:"minute", metricName:"攻/分" },
  { id:"alt", name:"绝对回合制", sub:"玩家先放", short:"玩家先放",
    spawn:"玩家放一块 → BOT 放一块，严格轮转；非当前方延迟出块",
    field:"0G · 锁定 / 重置无限",
    bot:"只在自己的回合行动，动作节拍不变",
    metric:"line", metricName:"攻/行" }
];
function versusPresets(){ return VERSUS_PRESETS; }
function versusPreset(){
  const id = tune.versusPreset;
  for(let i=0;i<VERSUS_PRESETS.length;i++) if(VERSUS_PRESETS[i].id === id) return id;
  return "lead";
}
function versusPresetInfo(){
  const id = versusPreset();
  for(let i=0;i<VERSUS_PRESETS.length;i++) if(VERSUS_PRESETS[i].id === id) return VERSUS_PRESETS[i];
  return VERSUS_PRESETS[0];
}
function versusPps(){
  const v = Number(tune.versusPps);
  return isFinite(v) ? Math.max(0.2, Math.min(8, v)) : 1.2;
}
/* PPS 预设 = 混战场地规则（用户 2026-12-12 补充）：1 级下落 1000ms/格、锁定 500ms、重置 15 次。
   只在玩家页的人机对战生效；实验室 / 挖掘页保持它们自己的 0G 语义（不跟随预设）。 */
function versusPpsFieldRules(){
  if(!versusMode() || meleeMode()) return false;
  if(versusPreset() !== "pps") return false;
  if(typeof window !== "undefined" && (window.__lab || window.__digActive || window.__digBotLive)) return false;
  return true;
}
/* 绝对回合制：当前该谁出块（P=玩家 / B=BOT）；其它预设不使用。 */
let turnSide = "P";
/* PPS 控速 / 攻/分用的本局有效对战时间（ms，暂停不计）与 BOT 的下一次输入解锁时间。 */
let vsActiveMs = 0, vsBotActLockMs = 0, vsBotSeenPieces = 0;
/* 战斗时钟锚点：vsActiveMs 仍是“本局有效活动毫秒”，但不再靠每帧 tickBot 的累计 dt 逼近真实时间。
   每次同步读取 gameNow() 的单调整毫秒，只把真正 running 的墙钟增量加进去；暂停 / 倒计时 / 结束时
   只重置锚点、不累计。玩家与 BOT 的任何攻击、抵消、吃波、读状态前都调用同一个同步函数。 */
let vsClockAnchorReal = null, vsClockWasActive = false;
function versusPresetReset(){ vsActiveMs = 0; vsBotActLockMs = 0; vsBotSeenPieces = 0; turnSide = "P"; vsClockAnchorReal = null; vsClockWasActive = false; }
function soloBackfireMode(){ return tune.mode === "backfire"; }
/* 核弹练习：攻击「直接」变成自己的待抬垃圾（不进攻击条的正常抵消 / 吃下队列） */
function soloNukeMode(){ return tune.mode === "nuke"; }
/* 垃圾训练：单人 + 按块数固定波次注入垃圾（复用 Backfire 的单场地/队列语义，但不回弹攻击）。
   通过 window.__garbageTrain 标记启用；不对应独立 tune.mode，避免复制一整套布局/模式代码。 */
function garbageTrainMode(){ return !!window.__garbageTrain && soloBackfireMode(); }
/* 零重力规则：练习模式、人机对战、单人反噬练习 / 核弹练习都固定 0G、锁定与重置无限 */
/* 「无限规则」= 0G、不自动锁定、重置次数无限（练习 / 1v1 对战 / 反噬 / 核弹）。
   混战不用这一套：它要马拉松 1 级的速度 + 锁定延迟 + 重置次数（但等级不升，
   因为升级只在 tune.mode === "marathon" 里做，混战的 mode 仍是 versus）。 */
function endlessRules(){
  /* PPS 预设 = 混战场地规则：不 endless（1 级下落 + 锁定 + 重置次数都生效）。 */
  if(versusPpsFieldRules()) return false;
  return !meleeMode() && (practiceMode() || versusMode() || soloBackfireMode() || soloNukeMode());
}
function resetLimit(){ return endlessRules() ? Infinity : Math.max(0, Number(tune.resets) || 0); }

const STORE_KEYS = "blockfall.keys.v1", STORE_TUNE = "blockfall.tune.v1", STORE_BEST = "blockfall.best.v1", STORE_RECORDS = "blockfall.records.v1";
const STORE_BEST_MASTER = "blockfall.best.master.v1", STORE_RECORDS_MASTER = "blockfall.records.master.v1";
const MAX_FALL = 20; // 强制下压（重置额度用尽后的 forcedFall）：单帧最多 20 格、逐格检测碰撞
/* 最高速度 20G = 每 1/60 秒最多 20 格（= 1200 格/秒），换算成「每格最短间隔 ms」。
   重力与软降都按这个**时间基**计算：30/60/120/144Hz 下实际下落速度一致（不再按帧封顶）。
   注：MAX_FALL 只用于强制下压，不参与普通重力/软降的限速。 */
const MIN_FALL_MS = (1000 / 60) / MAX_FALL; // ≈0.8333ms/格 = 20G 上限

/* 速度：全部等级都用标准公式直接算（见 speedMs），公式值快于 20G 时由 MIN_FALL_MS 封顶；
   下落用时间累加器，实际速度与帧率无关。 */
/* 锁定延迟：19 级及以前完全用设置滑块；20 级起对齐 M10–M30：
   20 级 = M10（491.6），21 级 = M11（460）…… 40 级 = M30（91.6），41 级起封顶 M30。
   表共 21 档；每级取「滑块值」与「该级表值」中的较小值，保证不会更宽松。 */
const HIGH_LOCK_MS = [
  491.6, 460, 420, 380, 340, 291.6, 280, 260, 250, 220, 191.6,
  190, 180, 170, 160, 141.6, 140, 130, 120, 110, 91.6
];
function lockTableIndex(){
  const lv = Math.max(1, level);
  if(lv < 20) return -1;
  return Math.min(HIGH_LOCK_MS.length - 1, lv - 20); // 20 级 = M10
}
function lockDelayMs(){
  if(endlessRules()) return Infinity; // 练习 / 对战：不自动锁定
  const slider = Math.max(0, Number(tune.lock) || 0);
  const idx = lockTableIndex();
  if(idx < 0) return slider; // 19 级已进入 20G，但仍用滑块
  return Math.min(slider, HIGH_LOCK_MS[idx]);
}
function fmtMs(ms){ return Number.isInteger(ms) ? String(ms) : ms.toFixed(1); }
/* 锁定延迟文案：20 级起标出当前生效的 M 档位，方便确认表值有没有真的压下来 */
function lockText(){
  if(endlessRules()) return "∞";
  const ms = lockDelayMs();
  const idx = lockTableIndex();
  if(idx < 0) return fmtMs(ms) + "ms";
  const table = HIGH_LOCK_MS[idx];
  return fmtMs(ms) + "ms（M" + (idx + 10) + (ms < table ? " · 滑块更短" : "") + "）";
}
function clearDelayMs(){
  const v = Number(tune.clearWait);
  return (isFinite(v) && v >= 0) ? v : 220;   /* 0 = 不显示消行延迟（立刻塌落） */
}

/* SECTION: state */
let board, bag = [], queue = [], cur = null, curState = null, curSpawn = null; // curSpawn：本块的生成位（撤销时放回这里）
let holdType = null, canHold = true;
let score = 0, lines = 0, level = 1, combo = -1, b2b = false, tspins = 0;
let b2bChain = 0;            // 连续 B2B 的次数（HOLD 下方的 “B2B ×N”）
let lastClear = { spin:"", piece:"", lines:0, b2b:0, combo:0 }; // HOLD 下方显示的消行信息（piece 决定 Spin 栏颜色）
let clearInfoMs = 1e9;       // 距上次显示消行信息过了多久（用于 1 秒常显 + 1 秒淡出）
let botClearInfoMs = 1e9;    // 同上，BOT 侧独立计时
const CLEAR_WORD = { 1:"SINGLE", 2:"DOUBLE", 3:"TRIPLE", 4:"QUAD" };
let best = 0;
try{ best = Number(localStorage.getItem(STORE_BEST) || 0); }catch(e){}
if(!isFinite(best) || best < 0) best = 0; // 防止本地存储被写入坏值 / 访问被禁用
let bestMaster = 0;
try{ bestMaster = Number(localStorage.getItem(STORE_BEST_MASTER) || 0); }catch(e){}
if(!isFinite(bestMaster) || bestMaster < 0) bestMaster = 0;
let playMs = 0, pieces = 0, hudLevel = 1; // 本局有效用时 / 已放置块数（暂停时间不计入用时）
let running = false, paused = false, over = false, pausedByModal = false;
let gravityAcc = 0, lockAcc = 0, lockResets = 0, lockFloorRow = 0, grounded = false;
/* 本帧是否发生过“被挡后恢复”的补落：补落已经算作这一帧的下落，
   fieldStepFall 不再叠加整帧 dt，SDF 从补落那一刻重新计时。 */
let softCatchUpFrame = false;
let forceLock = false;
let hardDropLock = false; // 本次锁定是否由硬降触发：决定播放硬降音还是锁定音
/* 自动锁定的时刻（performance.now）：给「防止误硬降」用 —— 自动锁定后的一小段时间内忽略硬降键，
   避免「这一块刚自己锁上、下一块刚出场就被连打的硬降键秒落」。 */
let lastAutoLockAt = -1e9;
let forcedFall = false; // 重置额度用尽后的强制下落：最高重力、不穿模
let clearing = null, clearAcc = 0;
let clutchPending = false; // 上一次锁定是否消除了行：下一次锁定前，生成区被堵时允许 Clutch 抬升（含 Hold 换牌；出块时不清）
let spawnWait = null;      // 锁定后到下一块出现前的窗口计时；null = 不在窗口内
                           // 窗口时长使用 tune.spawnWait（手感设置里的「出块间隔」）
let spawnHold = false;     // 回合制 1v1：出块间隔已经走完、但本侧领先 2 块 → 暂不出块；
                           // 差距一回到 ≤1 就立刻出块（不再重走出块间隔，见 turnSpawnBlocked）
let pieceUid = 0;          // 每一块四连方的唯一编号：场地渲染靠它把同一块的格子连起来画
let lastAction = "", lastKick = 0;
let keys = loadJSON(STORE_KEYS, DEFAULT_KEYS);
let tune = loadJSON(STORE_TUNE, DEFAULT_TUNE);
/* 旧存档迁移：皮肤的默认值改成了「描边」。
   只有“老存档”（还没写过 skinVersion 的那份）才迁移，用户之后自己选的皮肤照常保存、不再被覆盖。 */
const rawTune = (function(){ try{ return JSON.parse(localStorage.getItem(STORE_TUNE) || "null"); }catch(e){ return null; } })();
if(rawTune){
  if(rawTune.fxMove === undefined) tune.fxMove = rawTune.fx !== false;
  if(rawTune.fxGarbage === undefined) tune.fxGarbage = rawTune.fx !== false;
}
/* 音效一次性修复：早期版本/测试页面可能把 fx 写成 false 存在本地，
   这里只在「从未写过 soundVersion」时把它恢复成开，之后用户自己关掉不会再被覆盖。 */
if(rawTune && rawTune.soundVersion !== 1){
  tune.fx = (rawTune.fx === undefined ? true : true);
  tune.soundVersion = 1;
  saveTune();
}
if(rawTune && (rawTune.skinVersion !== 2 || rawTune.skin === "shadow")){
  tune.skin = "outline";
  tune.skinVersion = 2;
  saveTune();
}
/* 背景音乐是后加的开关：老存档如果之前把「音效」关掉了，默认也把音乐关掉
   （尊重用户原来的静音意图）；用户之后自己打开音乐就正常保存，不再覆盖。 */
if(rawTune && rawTune.sound === false && rawTune.music === undefined){
  tune.music = false;
  saveTune();
}
/* 超屏视野：默认开启。旧存档没有 overflowView 时 loadJSON 会自动补上 DEFAULT_TUNE 的 true；
   渲染判断统一用 tune.overflowView !== false —— 只有明确存成 false 才关闭。
   显示方案：
     · 默认（overflowReserve 未开）：场地布局保持原来的 20.5 行，缓冲行方块画在场地画布外侧
       （挂在 board-wrap 里的绝对定位 overlay，和攻击条同一思路：向上延伸、不占布局）；
     · overflowReserve === true：旧的「22 行」方案，缩小场地、在布局内预留顶部条带。
   overflowReserve 默认关；旧存档没有这个键 → loadJSON 补 false → 走默认外侧模式。
   只在「超屏视野」开启时生效（overflowReserveOn 里同时判断）。
   测试钩子：网址带 #overflowview=off / #overflowview=0 时只在本次页面关闭（不写存档，用于回归对比）；
             #overflowreserve=on|off 只在本次页面临时切换预留模式（不写存档，用于截图 / 回归）。
   ⚠ hash 临时覆盖不能落盘：后续任何 saveTune() 都要把被 hash 覆盖的字段还原成原值再写，
   否则用户改别的设置时会把"预览模式"永久存进存档。 */
let ovHashPreview = false, ovHashTouchedView = false, ovHashTouchedReserve = false;
let ovHashSavedView = null, ovHashSavedReserve = null;
try{
  const h = location.hash || "";
  const noteHash = function(){
    if(!ovHashPreview){
      ovHashPreview = true;
      ovHashSavedView = tune.overflowView;
      ovHashSavedReserve = tune.overflowReserve;
    }
  };
  if(/(?:^|[#&])overflowview=(?:off|0)(?:&|$)/.test(h)){ noteHash(); ovHashTouchedView = true; tune.overflowView = false; }
  if(/(?:^|[#&])overflowreserve=(?:off|0)(?:&|$)/.test(h)){ noteHash(); ovHashTouchedReserve = true; tune.overflowReserve = false; }
  else if(/(?:^|[#&])overflowreserve=(?:on|1)(?:&|$)/.test(h)){ noteHash(); ovHashTouchedReserve = true; tune.overflowReserve = true; }
}catch(e){}
function overflowViewOn(){ return tune.overflowView !== false; }
function overflowReserveOn(){ return overflowViewOn() && tune.overflowReserve === true; }
let held = {
  /* tap：按下那一刻被挡住、还没补上的那 1 格（见 retryTapBuffer）。
     以前这 1 格直接丢掉，要等 DAS 充满后才会再尝试横移 —— 中途下落/旋转腾出空间也不动。 */
  L:{ down:false, downAt:0, t:0, next:0, blocked:false, charged:false, pending:false, tap:false, dcdUntil:0, dcdT:0 },
  R:{ down:false, downAt:0, t:0, next:0, blocked:false, charged:false, pending:false, tap:false, dcdUntil:0, dcdT:0 },
  active:null, soft:false
};
/* 横移计时用「真实按键时刻」，不用每帧累加：
   t = 现在 - downAt = 已经按住多少毫秒。掉帧、卡顿、切后台都只会让这一帧晚点执行，
   不会把卡顿的时间算进按住时长（之前「按一下就贴墙」就是累加器把一帧 100ms 的
   卡顿整段记进了 DAS）。DAS / ARR 仍然按毫秒算，不受帧率影响。 */
function gameNow(){ try{ return performance.now(); } catch(e){ return Date.now(); } }
/* 事件自带的时间戳和 performance.now() 同一条时间轴，用的是「事件真正发生的时刻」。
   主线程被卡住时，keydown/keyup 会晚派发：如果直接用派发时刻，按住时长会被记短/记长。
   所以按下时刻优先用 e.timeStamp；时基对不上（个别环境是 epoch 毫秒）就退回当前时刻。 */
function eventClock(evTs){
  const now = gameNow();
  if(typeof evTs !== "number" || !(evTs > 0)) return now;
  let ts = evTs;
  if(ts > 1e12) ts -= (performance.timeOrigin || 0);
  if(Math.abs(now - ts) > 2000) return now;   // 时基不一致：宁可退回
  return ts;
}
function updateHeldClock(){
  const now = gameNow();
  for(const k of ["L","R"]){
    const st = held[k];
    if(!st.down) continue;
    /* DCD：跨块接续延迟窗口内，DAS 充能冻结在接续瞬间的进度，
       窗口结束后从同一进度继续，不把窗口时间算进按住时长。 */
    if(st.dcdUntil){
      if(now < st.dcdUntil){
        st.t = st.dcdT;
        st.charged = st.t >= st.next;
        continue;
      }
      st.downAt = now - st.dcdT;
      st.dcdUntil = 0;
    }
    const heldMs = now - st.downAt;
    st.t = heldMs > 0 ? heldMs : 0;
    if(st.t >= st.next) st.charged = true;
  }
}
/* SECTION: pre-input（消行等待期预输入）
   按住旋转 / 暂存键即武装，中途松手即解除；窗口结束时仍按住才结算触发，
   只点一下（已松开）不生效。旋转与暂存可同时武装、同时触发。 */
let pre = { cwDown:false, ccwDown:false, lastDir:0, holdDown:false };
function inWindow(){ return clearing !== null || spawnWait !== null || spawnHold; }
function preRotDir(){
  if(pre.cwDown && pre.ccwDown) return pre.lastDir;   // 两向都按住时取最后按下者
  if(pre.cwDown) return 1;
  if(pre.ccwDown) return -1;
  return 0;
}
function clearPreInput(){ pre.cwDown = pre.ccwDown = pre.holdDown = false; pre.lastDir = 0; }
/* 游戏进行中始终跟随旋转 / 暂存键的物理按住状态——锁定前就按住也算预输入；
   窗口内松开即解除；锁定开新窗时按键先于窗口发生，需在此补捕当前按住状态 */
function capturePreOnLock(){
  // 只有「按住型」需要在锁定瞬间补捕物理按住状态；点击型 / 关闭时都不做
  if(preModeOf("rot") === "hold"){
    if(heldKeyOf("cw")) pre.cwDown = true;
    if(heldKeyOf("ccw")) pre.ccwDown = true;
  }
  if(preModeOf("hold") === "hold" && heldKeyOf("hold")) pre.holdDown = true;
}
function heldKeyOf(action){ return !!keyPhys[action]; }
let keyPhys = {}; // action -> 物理按住（keydown 记录，keyup 清除）
let downActs = {}; // 物理键位 -> 按下时解析到的动作（keyup 反查用：组合键抬起时 combo 可能凑不出来）
/* 预输入三种模式：off = 不接受；hold = 窗口内按住、出块时仍按住才生效；
   click = 窗口内点一下即锁存，出块时结算一次（连点只一次，旋转取最后方向）。 */
function preModeOf(act){
  let m = act === "hold" ? tune.preHoldMode : tune.preRotMode;
  if(m !== "off" && m !== "hold" && m !== "click") m = "click";
  return m;
}
function selTune(id, key, freq){
  const n = el(id);
  if(!n) return;
  n.addEventListener("change", function(){
    tune[key] = n.value;
    try{ saveTune(); }catch(e){}
    try{ beep(freq || 640, .04, "square", .02); }catch(e){}
    syncTuneUI();
  });
}
function preSel(id, key, freq){
  const n = el(id);
  if(!n) return;
  n.value = preModeOf(key === "preHoldMode" ? "hold" : "rot");
  n.addEventListener("change", function(){
    tune[key] = n.value;
    try{ saveTune(); }catch(e){}
    try{ beep(freq, .04, "square", .02); }catch(e){}
  });
}function setKeyPhys(action, down){
  keyPhys[action] = down;
  if(over) return;
  const mode = preModeOf(action === "hold" ? "hold" : "rot");
  if(mode === "off") return;
  if(mode === "click"){
    if(!down) return;                 // 松开不解除
    /* 倒计时也视为“第一块出现前的窗口”：旋转 / 暂存点一下即锁存，出块时结算。 */
    if(!inWindow() && !countdownActive) return;
    if(action === "cw"){ pre.cwDown = true; pre.lastDir = 1; }
    else if(action === "ccw"){ pre.ccwDown = true; pre.lastDir = -1; }
    else if(action === "hold") pre.holdDown = true;
    return;
  }
  // 按住型：跟随物理按住状态，窗口内松手即解除
  if(action === "cw"){ pre.cwDown = down; if(down) pre.lastDir = 1; }
  else if(action === "ccw"){ pre.ccwDown = down; if(down) pre.lastDir = -1; }
  else if(action === "hold") pre.holdDown = down;
}
/* 按下方向键：该侧独立充能，并成为当前生效侧 */
/* 计时口径（设置里可切）：
     precise = 用按键真实发生的时刻（e.timeStamp）。掉帧 / 主线程卡顿只会让这一帧晚点处理，
               不会把卡顿算进按住时长 —— 这是默认值。
     loose   = 用「程序处理到这一下」的时刻（gameNow()）。输入被推迟时按下时刻也跟着推迟，
               于是同一段物理按住时间会被记短/记长，手感更"软"，但和帧节奏绑在一起。 */
/* 计时固定为「按键真正发生的时刻」：卡顿只会让这一帧晚点处理，不会把卡顿算进按住时长。 */
function shiftClock(evTs){ return eventClock(evTs); }
function pressShift(side, evTs, noMove){
  updateHeldClock();   // 先把两侧的按住时长刷新到此刻，日志里的 t 才是真实值
  const at = shiftClock(evTs);
  const lag = gameNow() - at;
  inLogEnsureT0();
  ilog("KEY↓", side + " 按下前 " + inHeldText() + inEvText(at, lag) + " | cur=" + inCurText());
  const st = held[side];
  st.down = true; st.downAt = at; st.t = Math.max(0, gameNow() - at);
  st.next = tune.das; st.blocked = false; st.charged = false;
  st.dcdUntil = 0; st.dcdT = 0;
  /* 换方向时把另一侧没补上的 tap 作废：那是上一次方向按下的意图 */
  const other = side === "L" ? held.R : held.L;
  other.tap = false;
  held.active = side;
  // 场上没有方块（消行 / 出块窗口里按下的）：这一下按键的 1 格留到出块时补
  st.pending = !cur;
  if(noMove){ st.tap = false; return; } // 倒计时：只登记按住，不移动、不产生 tap
  const x0 = cur ? cur.x : null;
  tryMove(side === "L" ? -1 : 1, 0);
  /* 按下这一格被墙/方块挡住 → 记下来，等局面一变（下落 / 旋转 / 左右移动 / 出块）
     立刻补上这一格（retryTapBuffer），而不是等 DAS 充满。
     注意不能用 tryMove 的返回值判断：它「移动成功但锁定次数耗尽」时也返回 false。 */
  st.tap = !st.pending && x0 !== null && !!cur && cur.x === x0;
}
/* 松开方向键：若另一侧仍按住，当前生效侧回退到它，其充能进度保留 */
function releaseShift(side, evTs){
  updateHeldClock();   // 松开前刷新，日志里的 t 就是真实按住时长
  const st = held[side];
  if(!st.down) return;
  const upEv = shiftClock(evTs), upNow = gameNow();
  const heldMs = Math.max(0, upEv - st.downAt);
  inLogUpAt[side] = upNow;      // 记录“松开被处理”的时刻，供 !!JUMP 判断同帧松开
  st.down = false; st.pending = false; st.tap = false;
  if(edgeBumpSide === side) edgeBumpSide = null;
  st.dcdUntil = 0; st.dcdT = 0;
  inLogEnsureT0();
  ilog("KEY↑", side + " 松开 按住" + heldMs.toFixed(1) + "ms" + inEvText(upEv, upNow - upEv) + " " + inHeldText());
  if(held.active !== side) return;
  const other = side === "L" ? held.R : held.L;
  held.active = other.down ? (side === "L" ? "R" : "L") : null;
}
/* 出块后接续方向键：按住不放时，蓄力计时是连续的（跨块不清零）——
   已充满就按 ARR 续移（出块前蓄 DAS：ARR=0 时一出场贴墙），没充满就接着蓄剩下的部分。
   只有「松开再按」才会在 pressShift 里把 t 清回 0。 */
function rearmShift(){
  const now = gameNow();
  const dcd = Math.max(0, Number(tune.dcd) || 0);
  let any = null;
  for(const k of ["L","R"]){
    const st = held[k];
    if(!st.down) continue;
    any = k;
    /* DCD 只作用于「跨块时已经按住」的方向：出块窗口里刚按下的键（pending）
       仍按新按下处理，不冻结它的 DAS。 */
    if(dcd > 0 && !st.pending){
      st.dcdUntil = now + dcd;
      st.dcdT = st.t;
    } else {
      st.dcdUntil = 0; st.dcdT = 0;
    }
    if(st.blocked || st.charged || st.t >= st.next){ st.blocked = false; st.next = st.t; }
    /* 上一块留下的「没补上的那 1 格」不带到新块：新块该按出块窗口的规则处理 */
    st.tap = false;
  }
  if(any) held.active = (held.active && held[held.active].down) ? held.active : any;
  // 窗口期里按下的那一下：补上 1 格（当时场上没有方块，tryMove 没生效）
  if(held.active){
    const st = held[held.active];
    if(st && st.down && st.pending){
      st.pending = false;
      const x0 = cur ? cur.x : null;
      tryMove(held.active === "L" ? -1 : 1, 0);
      /* 出块位上也被挡住 → 照样记下这一格，等局面一变就补 */
      st.tap = x0 !== null && !!cur && cur.x === x0;
    }
  }
}
/* 旋转后：只解除贴墙暂停，下一次移动仍等一个 ARR，不提前触发也不重置 DAS 充能 */
function rearmAfterRotate(){
  for(const k of ["L","R"]){
    const st = held[k];
    if(!st.down || !st.blocked) continue;
    st.blocked = false;
    st.next = st.t + Math.max(tune.arr, 1);
  }
}
/* 方块移动后，原本撞墙/撞块停下的方向可能重新有空间：
   解除 blocked，并把重复计时对齐到当前时刻，避免解除后一次补跳好几格 */
function releaseWallBlock(){
  for(const k of ["L","R"]){
    const st = held[k];
    if(st.blocked){ st.blocked = false; st.next = st.t; }
  }
}
/* 按下那一刻被挡住的「第一格」补位：
   按住方向键时方块贴着墙/方块，按下的那一格没走成；只要局面重新有空间
   （下落一格、旋转、左右移动、出块），就立刻补上这一格，**不等 DAS 充满**。
   · 只补「当前生效侧」且仍按住的方向；
   · DCD 窗口内不补（和普通横移一样）；
   · 补上之后 DAS 计时不变：继续按原来的 next 走 DAS/ARR，不会因为补了这一格而重置。 */
function retryTapBuffer(){
  if(!cur || clearing || forceLock) return;
  for(const k of ["L","R"]){
    const st = held[k];
    if(!st.down || !st.tap) continue;
    if(st.blocked) continue;          // DAS 已经试过并被挡住：交给 releaseWallBlock / rearmAfterRotate
    if(held.active !== k) continue;
    if(st.dcdUntil && gameNow() < st.dcdUntil) continue;
    const x0 = cur.x;
    tryMove(k === "L" ? -1 : 1, 0);
    if(cur && cur.x !== x0) st.tap = false;
  }
}
/* 暂停 / 失焦 / 改键时清空所有按住状态，避免恢复后出现“自己往左走”“软降卡住” */
function clearInputState(){
  for(const k of ["L","R"]){
    const st = held[k];
    st.down = false; st.downAt = 0; st.t = 0; st.next = 0; st.blocked = false; st.charged = false; st.pending = false; st.tap = false; st.dcdUntil = 0; st.dcdT = 0;
  }
  held.active = null; held.soft = false; edgeBumpSide = null;
  keyPhys = {}; downActs = {}; clearPreInput();
}
let rafId = 0, prevTs = 0;

function loadJSON(k, d){
  try{ const v = JSON.parse(localStorage.getItem(k)); if(!v || typeof v !== "object") return Object.assign({}, d);
    const out = Object.assign({}, d); for(const p in d) if(typeof v[p] === typeof d[p]) out[p] = v[p]; return out; }
  catch(e){ return Object.assign({}, d); }
}
function saveKeys(){ try{ localStorage.setItem(STORE_KEYS, JSON.stringify(keys)); }catch(e){} }
function saveTune(){
  try{
    let out = tune;
    if(ovHashPreview){
      /* 有 hash 临时覆盖时：被覆盖过的字段写回原值，避免把预览模式永久存档 */
      out = Object.assign({}, tune);
      if(ovHashTouchedView) out.overflowView = ovHashSavedView;
      if(ovHashTouchedReserve) out.overflowReserve = ovHashSavedReserve;
    }
    localStorage.setItem(STORE_TUNE, JSON.stringify(out));
  }catch(e){}
}

/* SECTION: local records（本地成绩记录，只存于当前浏览器；马拉松 / 大师分开） */
function loadRecords(key){
  try{
    const v = JSON.parse(localStorage.getItem(key));
    if(!Array.isArray(v)) return [];
    return v.filter(function(r){ return r && typeof r.score === "number" && isFinite(r.score); })
      .sort(function(a, b){ return b.score - a.score; }).slice(0, 10);
  }catch(e){ return []; }
}
let records = loadRecords(STORE_RECORDS);
let masterRecords = loadRecords(STORE_RECORDS_MASTER);
if(records.length && records[0].score > best) best = records[0].score; // 最高分与记录保持一致
if(masterRecords.length && masterRecords[0].score > bestMaster) bestMaster = masterRecords[0].score;
let recordView = "marathon"; // 记录页当前查看：马拉松 / 大师
function saveRecords(mode){
  try{
    const key = mode === "master" ? STORE_RECORDS_MASTER : STORE_RECORDS;
    const list = mode === "master" ? masterRecords : records;
    localStorage.setItem(key, JSON.stringify(list));
  }catch(e){}
}
function pw2(n){ return (n < 10 ? "0" : "") + n; }
function fmtTime(ms){
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
  return (h ? h + ":" + pw2(m) : String(m)) + ":" + pw2(s);
}
function fmtDate(ts){
  const d = new Date(ts || Date.now());
  return pw2(d.getMonth() + 1) + "-" + pw2(d.getDate()) + " " + pw2(d.getHours()) + ":" + pw2(d.getMinutes());
}
function addRecord(entry, mode){
  if(!entry || !(entry.score > 0)) return;
  const m = mode === "master" ? "master" : "marathon";
  const list = m === "master" ? masterRecords : records;
  list.push(entry);
  list.sort(function(a, b){ return (b.score - a.score) || (b.lines - a.lines) || (b.time - a.time); });
  if(m === "master") masterRecords = list.slice(0, 10);
  else records = list.slice(0, 10);
  saveRecords(m);
  if(recordView === m) renderRecords();
}
function renderRecords(){
  const box = el("recordRows");
  const empty = el("recordEmpty");
  if(!box) return;
  const isMaster = recordView === "master";
  const list = isMaster ? masterRecords : records;
  box.textContent = "";
  if(empty){
    empty.textContent = isMaster
      ? "还没有大师模式记录。大师模式从 M10 开始，成绩单独保存在这里，最多 10 条。"
      : "还没有记录。完成一局马拉松后成绩会自动保存在这里，最多保留 10 条。";
    empty.style.display = list.length ? "none" : "";
  }
  if(!list.length) return;
  list.forEach(function(r, i){
    const tr = document.createElement("tr");
    const rank = document.createElement("td"); rank.textContent = "#" + (i + 1);
    const sc = document.createElement("td"); const b = document.createElement("b"); b.textContent = r.score; sc.appendChild(b);
    const ln = document.createElement("td"); ln.textContent = r.lines || 0;
    const lv = document.createElement("td"); lv.textContent = isMaster ? ("M" + Math.max(10, (r.level || 20) - 10)) : (r.level || 1);
    const tm = document.createElement("td"); tm.textContent = fmtTime((r.time || 0) * 1000);
    const dt = document.createElement("td"); dt.textContent = fmtDate(r.at); dt.style.color = "var(--dim)";
    tr.appendChild(rank); tr.appendChild(sc); tr.appendChild(ln); tr.appendChild(lv); tr.appendChild(tm); tr.appendChild(dt);
    box.appendChild(tr);
  });
}
function setRecordView(v){
  recordView = v === "master" ? "master" : "marathon";
  const mb = el("recTabMarathon"), ms = el("recTabMaster");
  if(mb) mb.classList.toggle("on", recordView === "marathon");
  if(ms) ms.classList.toggle("on", recordView === "master");
  renderRecords();
}

/* SECTION: piece geometry */
function rotateMatrix(m){
  const n = m.length, out = [];
  for(let r=0;r<n;r++){ out.push([]); for(let c=0;c<n;c++) out[r].push(m[n-1-c][r]); }
  return out;
}
const SHAPES = {};
for(const t of TYPES){
  const states = []; let m = BASE_MATRIX[t];
  for(let s=0;s<4;s++){
    const cells = [];
    for(let r=0;r<m.length;r++) for(let c=0;c<m.length;c++) if(m[r][c]) cells.push([r,c]);
    states.push({ cells:cells, size:m.length });
    m = rotateMatrix(m);
  }
  SHAPES[t] = states;
}
function occupied(type, rot, x, y){
  const st = SHAPES[type][rot];
  const out = [];
  for(const p of st.cells) out.push([p[1] + x, p[0] + y]);
  return out;
}
function fits(type, rot, x, y){
  return boardFitsOn(board, type, rot, x, y);
}

/* SECTION: randomizer */
/* 方块队列专用的随机源。
   - 没设种子（默认）→ 直接用 Math.random，行为和以前完全一样；
   - 设了种子（URL 里写 `#seed=12345`，或调用 bagSetSeed）→ 用 xorshift32，
     并且**每局开始（reset）都回到同一个种子**，所以「同一种子 = 同一序列」。
   为什么必须和 Math.random 分开：特效 / 音效 / 震屏也从 Math.random 取值，
   它们一次消行调多少次取决于帧数 —— 共用一条流的话，同样是种子 5，第二袋就不一样了。
   单独一条流以后，实际对局里「同种子同序列」才真的成立，回放和 A/B 才有意义。 */
let bagSeedIn = 0, bagSeedState = 0;
/* 没填种子（随机模式）时，每局开始生成一个随机种子，并真的用它驱动洗袋/垃圾列：
   这样设置里显示的「本局种子」是可复现的（把该值填回输入框即可重放同一序列）。 */
let randomSeedForRun = 0;
/* 垃圾行的「空缺列」也要跟种子走：否则同一种子每局吃到的垃圾列不同，
   回放/对比就没法复现。这里用**独立的**随机流（种子派生），
   不和方块队列共用，避免"吃垃圾"改变方块顺序。 */
let garbSeedState = 0;
function garbSetSeed(s){
  const v = ((s >>> 0) ^ 0x9E3779B9) >>> 0;
  garbSeedState = v || 0;
}
function garbRand(){
  if(!garbSeedState) return Math.random();
  let x = garbSeedState || 1;
  x ^= x << 13; x >>>= 0;
  x ^= x >>> 17;
  x ^= x << 5; x >>>= 0;
  garbSeedState = x;
  return x / 4294967296;
}
function bagSetSeed(s){
  bagSeedIn = (s >>> 0) || 0;
  bagSeedState = bagSeedIn;
  garbSetSeed(bagSeedIn);
  /* 清掉可能已经用 Math.random 抽好的 bag/queue —— 否则种子对最前面几块无效，
     "同一个种子"会跑出不同开局（实测种子 5 一次 L,J,I… 另一次 T,O,T…）。 */
  try{ bag = []; queue = []; }catch(e){}
}
function bagSeedReset(){
  if(!bagSeedIn) randomSeedForRun = ((Math.random() * 0xffffffff) >>> 0) || 1;
  const s = bagSeedIn || randomSeedForRun;
  bagSeedState = s;
  /* 右侧 BOT 的独立随机流：由同一局种子派生（关闭「同序列」时用），保证整局可复现 */
  botBagState = (((s ^ 0x517CC1B7) >>> 0) || 1);
  garbSetSeed(s);
}
function bagSeed(){ return bagSeedIn; }
/* 当前这一局实际生效的种子：用户填了就用用户的，否则用本局生成的随机种子（供设置面板显示） */
function bagSeedActive(){ return bagSeedIn || randomSeedForRun; }
function bagRand(){
  if(!bagSeedState) return Math.random();
  let x = bagSeedState;
  x ^= x << 13; x >>>= 0;
  x ^= x >>> 17;
  x ^= x << 5; x >>>= 0;
  bagSeedState = x;
  return x / 4294967296;
}
/* 右侧 BOT 自己的随机流：关闭「同序列」时 BOT 用独立 7-bag（不共享玩家的块序），
   但仍然**由本局种子派生** → 同一个种子可以复现「玩家序列 + BOT 序列」。
   以前 BOT 侧直接用 Math.random()，关闭同序列后整局不可复现。 */
let botBagState = 0;
function botBagRand(){
  if(!botBagState) return Math.random();
  let x = botBagState;
  x ^= x << 13; x >>>= 0;
  x ^= x >>> 17;
  x ^= x << 5; x >>>= 0;
  botBagState = x;
  return x / 4294967296;
}
/* Backfire 上限：堆到这么高就不再抬垃圾（多余的直接丢弃）。默认 14（轻度压力口径）。
   上限来源：① 网址 `#bfcap=NN` 优先（测试 / 回归用，不写存档）；② 否则用设置里的 tune.bfCap（8~20，默认 14）。 */
let BF_CAP_H = -1;   // < 0 = 没有 hash 覆盖
try{
  const __sm = /(?:^|[#&])seed=(\d+)/.exec((typeof location !== "undefined" && location.hash) || "");
  if(__sm) bagSetSeed(parseInt(__sm[1], 10));
  /* Backfire / Nuke 隐藏入口：`#backfire=1`（正常队列语义）/ `#nuke=1`（攻击直返）。
     两者互斥；同时给时 Nuke 优先。 */
  if(/(?:^|[#&])nuke=1/.test((location.hash || ""))){ window.__nuke = true; window.__backfire = false; }
  else if(/(?:^|[#&])backfire=1/.test((location.hash || ""))) window.__backfire = true;
  /* 序列种子不做跨刷新持久化：刷新后回到随机（要固定序列请用 URL #seed=... 或重新填写）。
     顺手清掉旧版本留下的持久化键，避免「刷新后又变回上次的种子」。 */
  if(!window.__backfire && !window.__nuke){
    try{ localStorage.removeItem("blockfall.seed.v1"); }catch(e){}
  }
  const __cm = /(?:^|[#&])bfcap=(\d+)/.exec((location.hash || ""));
  if(__cm) BF_CAP_H = Math.max(0, Math.min(20, parseInt(__cm[1], 10) || 0));
  window.__bagSetSeed = bagSetSeed;          // 控制台 / 测试入口
  window.__bagSeed = bagSeed;
  window.__bagSeedActive = bagSeedActive;
}catch(e){}
/* 当前生效的反噬上限：hash 覆盖优先，否则读 tune.bfCap（默认 14，夹在 8~20） */
function bfCapLimit(){
  if(BF_CAP_H >= 0) return BF_CAP_H;
  const v = Math.floor(Number(tune.bfCap));
  if(!isFinite(v)) return 14;
  return Math.max(8, Math.min(20, v));
}
function refill(){ if(bag.length === 0){ bag = TYPES.slice(); for(let i=bag.length-1;i>0;i--){ const j = Math.floor(bagRand()*(i+1)); const tmp = bag[i]; bag[i] = bag[j]; bag[j] = tmp; } } }
function takeType(){ refill(); return bag.pop(); }
/* queueEnd 与 queue 一一对应：true 表示这一块是本袋（7 块）的最后一块，
   NEXT 预览就在它下面画一条分隔细线。 */
let queueEnd = [];
/* ---------- 共享方块序列（实验室「同序列」选项）----------
   两侧各自 7-bag 随机的话，运气不同就没法比。开这个选项后两侧共用一条 bag 序列：
   各有一个游标（第几个 bag + 其中第几个），按顺序从同一条序列取 → 「第 N 块」两边一样。
   每开局时游标归零，所以两边的第 1、2、3…块完全一致（暂存不影响取块顺序）。
   默认开启；玩家在实验室页取消勾选后（localStorage = "0"）两侧各用各的随机序列。 */
let labSameSeq = true;
try{ if(localStorage.getItem("lab.sameSeq") === "0") labSameSeq = false; }catch(e){}
let seqBags = [], seqCursor = { P: { bag: 0, pos: 0 }, B: { bag: 0, pos: 0 } };
function seqShuffleBag(){
  const b = TYPES.slice();
  for(let i=b.length-1;i>0;i--){ const j = Math.floor(bagRand()*(i+1)); const t = b[i]; b[i] = b[j]; b[j] = t; }
  return b;
}
function seqReset(){
  seqBags = [seqShuffleBag()];
  seqCursor.P = { bag: 0, pos: 0 };
  seqCursor.B = { bag: 0, pos: 0 };
  /* 混战里每个玩家一个游标（M1…M8）：清掉上一局的，保证全部从同一条序列的第 1 块开始 */
  for(const k in seqCursor) if(k !== "P" && k !== "B") delete seqCursor[k];
}
/* 取下一块：每个游标独立走同一条 seqBags → 「同序列」时所有玩家（你 + 每个 BOT）的第 N 块相同 */
function seqNext(side){
  let c = seqCursor[side];
  if(!c){ c = seqCursor[side] = { bag: 0, pos: 0 }; }
  if(c.pos >= 7){ c.bag++; c.pos = 0; }
  while(seqBags.length <= c.bag) seqBags.push(seqShuffleBag());
  const t = seqBags[c.bag][c.pos];
  c.pos++;
  return t;
}
function ensureQueue(){
  /* 【挖掘挑战页 additive 钩子】固定题面序列：window.__digActive 时只从 __digQueue.list 取块，
     绝不随机补块；取完（idx>=list.length）后不再补，由 spawn 的序列耗尽钩子结算 FAIL。
     其它页面 __digActive 为 false → 完全走原逻辑。 */
  if(typeof window !== "undefined" && window.__digActive && window.__digQueue){
    const dq = window.__digQueue;
    while(queue.length < 6 && dq.idx < dq.list.length){
      queue.push(dq.list[dq.idx++]);
      queueEnd.push(dq.idx % 7 === 0);
    }
    if(dq.idx >= dq.list.length && queue.length === 0) dq.exhausted = true;
    return;
  }
  while(queue.length < 6){
    if(labSameSeq){
      const t = seqNext("P");
      queue.push(t);
      queueEnd.push(seqCursor.P.pos === 7);   // 这一块是它自己那袋的最后一块
    }else{
      refill();
      const t = bag.pop();
      queue.push(t);
      queueEnd.push(bag.length === 0);
    }
  }
}

/* SECTION: spawn & hold
   ----------------------------------------------------------------------------
   【共享场地规则层】以下纯规则函数同时被「左侧玩家场地」和「右侧 BotField」使用，
   改规则只改这一份。以前两边各写一份，已经踩过：BOT Clutch 用错盘面、抬垃圾/T-Spin
   判定不一致、hold 是否抬垃圾不一致。状态机（预输入 / Undo / 预览 / UI）仍各自保留，
   那是页面特性，不属于规则。 */
function boardFitsOn(boardRef, type, rot, x, y){
  for(const p of occupied(type, rot, x, y)){
    const c = p[0], r = p[1];
    if(c < 0 || c >= COLS || r >= TOT) return false;
    if(r >= 0 && boardRef[r][c]) return false;
  }
  return true;
}
/* 生成判定：除了常规碰撞，还要求方块所有格都在棋盘行 0 以上，
   避免向上尝试 / 踢墙把方块的一部分推到棋盘外导致锁定后凭空消失 */
function fitsSpawnOn(boardRef, type, rot, x, y){
  if(!boardFitsOn(boardRef, type, rot, x, y)) return false;
  for(const p of occupied(type, rot, x, y)) if(p[1] < 0) return false;
  return true;
}
/* 标准生成位：从 BUF 开始逐格向上尝试，最高 SPAWN_UP 格。
   每一层先尝试预旋转及其踢墙，再退回生成朝向；都没有位置才真正结束。 */
function findSpawnSpotOn(boardRef, type, preRot){
  const x0 = type === "O" ? 4 : 3;
  for(let up = 0; up <= SPAWN_UP; up++){
    const y0 = BUF - up;
    if(preRot && type !== "O"){
      const to = (preRot + 4) % 4;
      const table = kickTable(type)["0" + String(to)];
      for(let i=0;i<table.length;i++){
        const k = table[i];
        if(fitsSpawnOn(boardRef, type, to, x0 + k[0], y0 + k[1])) return { rot:to, x:x0 + k[0], y:y0 + k[1], kick:i };
      }
    }
    if(fitsSpawnOn(boardRef, type, 0, x0, y0)) return { rot:0, x:x0, y:y0, kick:0 };
  }
  return null;
}
/* Clutch：刚消过行时，若下一块在标准生成位（含向上 2 格）都放不下，
   就继续向上抬，直到找到最近的可生成高度为止，**不限制抬升格数**；
   抬到矩阵顶端（y=0）仍放不下才算真正结束。
   ⚠ 必须按「自己的盘面」找：右侧 BOT 用 F.board（曾经误用玩家盘面，见交接文档）。 */
function findSpawnClutchOn(boardRef, type, preRot){
  const x0 = type === "O" ? 4 : 3;
  for(let y0 = BUF - SPAWN_UP - 1; y0 >= 0; y0--){
    if(preRot && type !== "O"){
      const to = (preRot + 4) % 4;
      const table = kickTable(type)["0" + String(to)];
      for(let i=0;i<table.length;i++){
        const k = table[i];
        if(fitsSpawnOn(boardRef, type, to, x0 + k[0], y0 + k[1])) return { rot:to, x:x0 + k[0], y:y0 + k[1], kick:i, clutch:true };
      }
    }
    if(fitsSpawnOn(boardRef, type, 0, x0, y0)) return { rot:0, x:x0, y:y0, kick:0, clutch:true };
  }
  return null;
}
/* T-Spin 角判定（玩家 / BOT / 模拟器同口径）：越界、墙、地板算实心；棋盘上方(r<0)算空。
   返回 4 个角里有几个实心 + 「正面两角是否都被占」（mini 判定依据）。 */
function tSpinCornersOn(boardRef, rot, x, y){
  const cellFilled = function(r, c){
    if(c < 0 || c >= COLS || r >= TOT) return true;
    if(r < 0) return false;
    return !!boardRef[r][c];
  };
  const cr = y + 1, cc = x + 1;
  const f00 = cellFilled(cr-1, cc-1), f01 = cellFilled(cr-1, cc+1);
  const f10 = cellFilled(cr+1, cc-1), f11 = cellFilled(cr+1, cc+1);
  let filled = 0;
  if(f00) filled++;
  if(f01) filled++;
  if(f10) filled++;
  if(f11) filled++;
  /* 正面两角：rot0 朝上→上两角，rot1 朝右→右两角，rot2 朝下→下两角，rot3 朝左→左两角 */
  let frontBoth;
  if(rot === 0) frontBoth = f00 && f01;
  else if(rot === 1) frontBoth = f01 && f11;
  else if(rot === 2) frontBoth = f10 && f11;
  else frontBoth = f00 && f10;
  return { filled: filled, frontBoth: frontBoth };
}
/* All-Mini 的不可移动判定：旋转后的方块向上 / 下 / 左 / 右都移不动。
   只检查四向平移，不检查旋转；越界、墙、地板按实心处理（与三角规则相同）。
   T 块仍先用三角规则；三角不成立、或非 T 块时，才使用这条规则判 Mini Spin。 */
function isImmobileOn(boardRef, type, rot, x, y){
  return !boardFitsOn(boardRef, type, rot, x - 1, y) &&
         !boardFitsOn(boardRef, type, rot, x + 1, y) &&
         !boardFitsOn(boardRef, type, rot, x, y - 1) &&
         !boardFitsOn(boardRef, type, rot, x, y + 1);
}
/* 玩家 / BOT 共用的 Spin 判定（纯规则，便于离线回归）：
   1) 最后一步必须是旋转；
   2) T 块优先走原三角规则：3 角成立 → T-Spin / Mini T-Spin（末段大偏移仍按完整计）；
   3) 三角不成立且 All-Mini 开启 → 任意方块（含 T、O）四向不可移动 → Mini Spin；
   4) All-Mini 关闭 → 非 T 块与三角不成立的 T 块都不算 Spin（原行为）。 */
function detectSpinOn(boardRef, type, rot, x, y, lastAction, lastKick, allMini){
  if(lastAction !== "rotate") return { spin:false, mini:false };
  if(type === "T"){
    const cs = tSpinCornersOn(boardRef, rot, x, y);
    if(cs.filled >= 3){
      const mini = !cs.frontBoth && lastKick !== 4;
      return { spin:true, mini:mini, kind:mini ? "mini-tspin" : "tspin", piece:type };
    }
  }
  if(allMini === true && isImmobileOn(boardRef, type, rot, x, y)){
    return { spin:true, mini:true, kind:"mini-spin", piece:type };
  }
  return { spin:false, mini:false };
}
/* Spin 文案与颜色：显示为 (MINI) {方块类型}-SPIN，例如 T-SPIN、MINI T-SPIN、MINI L-SPIN、MINI O-SPIN。
   MINI 前缀只在 mini 成立时出现；颜色由造成本次 Spin 的方块决定（调用方只在 spin.spin 时取用）。 */
function spinDisplayText(spin){
  if(!spin || !spin.spin) return "";
  return (spin.mini ? "MINI " : "") + (spin.piece || "T") + "-SPIN";
}
function spinColorOf(spin){
  if(!spin || !spin.spin) return "";
  return COLOR[spin.piece] || "";
}
/* 写方块并扫描满行（玩家 / BOT 共用）。返回满行下标数组（升序）。 */
function writePieceCellsOn(boardRef, type, rot, x, y, makeCell){
  for(const p of occupied(type, rot, x, y)){
    const c = p[0], r = p[1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) boardRef[r][c] = makeCell();
  }
  const full = [];
  for(let r=0;r<TOT;r++){
    let s = true;
    for(let c=0;c<COLS;c++) if(!boardRef[r][c]){ s = false; break; }
    if(s) full.push(r);
  }
  return full;
}
/* 抬垃圾：底部插入 lines 行、整波同一缺口列；返回是否把顶部行顶掉（顶出）。
   makeCell() 由调用方提供格子对象（玩家/BOT 的 id 序列不同）。 */
function riseGarbageRowsOn(boardRef, lines, hole, makeCell){
  let topout = false;
  for(let i=0;i<lines;i++){
    const top = boardRef.shift();
    for(const cd of top) if(cd){ topout = true; break; }
    const row = new Array(COLS).fill(0);
    for(let c=0;c<COLS;c++) if(c !== hole) row[c] = makeCell();
    boardRef.push(row);
  }
  return topout;
}
/* 抬垃圾时若当前块还在场上（给未来「块在场时抬垃圾」的模式准备），把块整体上顶到
   不重叠；顶不动 = 判死。fitsFn(type,rot,x,y) 由调用方传入。返回是否成功。 */
function liftPieceOnRise(piece, fitsFn){
  if(!piece) return true;
  let guard = 0;
  while(!fitsFn(piece.type, piece.rot, piece.x, piece.y) && guard++ < 24) piece.y -= 1;
  return fitsFn(piece.type, piece.rot, piece.x, piece.y);
}
/* ---- 玩家侧薄包装（沿用原函数名，内部全部走上面的共享实现） ---- */
function fitsSpawn(type, rot, x, y){ return fitsSpawnOn(board, type, rot, x, y); }
function findSpawn(type, preRot){ return findSpawnSpotOn(board, type, preRot); }
function findSpawnClutch(type, preRot){ return findSpawnClutchOn(board, type, preRot); }

/* ============================================================
   SECTION: 共享落块状态机（玩家 / BOT / 离线模拟器同一份）
   ------------------------------------------------------------
   场地适配器 f 提供：cur、clearing、fits(type,rot,x,y)，以及可读写的
   lastAction / lastKick / lockResets / lockAcc / lockFloorRow /
   gravAcc / grounded / forcedFall / forceLock。
   玩家用 PLAYER_FIELD_ADAPTER 代理全局变量；BotField 直接把字段挂在实例上。
   规则只在这里改一次：自然下落与软降的 lastAction / 最低行、锁定重置消耗、
   耗尽后的强制下落与立即锁定，不允许玩家侧和 BOT 侧再各写一份。
   ============================================================ */
function fieldLowestRow(piece){
  if(!piece) return 0;
  let low = 0;
  for(const p of occupied(piece.type, piece.rot, piece.x, piece.y)) if(p[1] > low) low = p[1];
  return low;
}
/* 新块入场 / 重置时重置锁定状态（不代替各侧的计时器与输入层 UI）。 */
function fieldResetLockState(f){
  f.lockResets = 0;
  f.lockAcc = 0;
  f.lockFloorRow = fieldLowestRow(f.cur);
  f.grounded = false;
  f.forcedFall = false;
  f.forceLock = false;
}
/* 方块成功下移一格（自然重力 / 按住软降 / BOT 的 soft）后唯一的规则更新：
   lastAction 一律变 fall（旋转后自然落下一格不再保留 T-Spin 标记）；
   只有落到比历史最低行更低的位置才刷新最低行、补满锁定重置并清锁定计时。 */
function fieldAfterDescend(f){
  if(!f.cur) return;
  f.lastAction = "fall";
  f.grounded = false;
  const low = fieldLowestRow(f.cur);
  if(low > f.lockFloorRow){
    f.lockFloorRow = low;
    f.lockResets = 0;
    f.lockAcc = 0;
  }
}
/* BOT 的一次显式 soft 动作 = 玩家软降一格：
   - 本帧自然重力已经让同一块下移过 → 这一步视为该次软降已发生，不再追加第二格；
   - 否则走同一个 dropOne（下移一格 + fieldAfterDescend）；
   - 成功/由重力满足都把重力累加器清零，使自然重力与软降模拟玩家按住时的共享计时，
     不会一边按 SDF 下落、一边又让 1G 计时器在同一拍额外补一格。
   返回 true 表示这一拍确实得到了一格软降（由本动作或同拍重力完成）。 */
function fieldSoftDropAction(f){
  if(!f.cur) return false;
  if(f.gravityDroppedTick){ f.gravityDroppedTick = false; f.gravAcc = 0; return true; }
  const moved = f.dropOne();
  if(moved) f.gravAcc = 0;
  return moved;
}
/* 成功的横移 / 旋转消耗一次锁定重置，并把 lockAcc 清零；耗尽时转入强制下落。 */
function fieldTouchLockReset(f, lim, lockMs){
  if(!f.cur) return true;
  if(lim === undefined) lim = resetLimit();
  if(lockMs === undefined) lockMs = lockDelayMs();
  if(f.lockResets < lim){ f.lockAcc = 0; f.lockResets++; }
  if(f.lockResets >= lim) return fieldExhaustLockResets(f, lockMs);
  return true;
}
/* 重置额度用尽：在当前列按最高重力逐格下压（一帧最多 MAX_FALL 格、不穿模）。
   落到新的最低行 → 补满重置并让操作继续；仍需下一帧继续 → forcedFall；
   下方完全堵住 → 写 forceLock，下一次场地更新开头原地锁定。 */
function fieldExhaustLockResets(f, lockMs){
  if(!f.cur || f.clearing) return true;
  if(lockMs === undefined) lockMs = lockDelayMs();
  const cur = f.cur;
  let steps = 0;
  while(steps < MAX_FALL && fieldLowestRow(cur) <= f.lockFloorRow && f.fits(cur.type, cur.rot, cur.x, cur.y + 1)){
    cur.y += 1;
    steps++;
  }
  f.gravAcc = 0;
  f.lockAcc = 0;
  const low = fieldLowestRow(cur);
  if(low > f.lockFloorRow){
    f.forcedFall = false;
    f.lockFloorRow = low;
    f.lockResets = 0;
    if(typeof f.afterForcedRefill === "function") f.afterForcedRefill();
    return true;
  }
  if(f.fits(cur.type, cur.rot, cur.x, cur.y + 1)){
    f.forcedFall = true;
    return true;
  }
  f.forcedFall = false;
  f.lockAcc = lockMs;
  f.forceLock = true;
  return false;
}
/* 已处于 forcedFall 时的每帧推进。返回 true 仅表示「本帧已达 MAX_FALL 上限且还需继续」，
   调用方应跳过后面的普通重力 / 操作；落到新最低或转入 forceLock 则继续当前帧流程。 */
function fieldStepForcedFall(f, lockMs){
  if(!f.forcedFall || !f.cur) return false;
  if(lockMs === undefined) lockMs = lockDelayMs();
  const cur = f.cur;
  let steps = 0;
  while(steps < MAX_FALL && fieldLowestRow(cur) <= f.lockFloorRow && f.fits(cur.type, cur.rot, cur.x, cur.y + 1)){
    cur.y += 1;
    steps++;
  }
  f.gravAcc = 0;
  f.lockAcc = 0;
  if(typeof f.onForcedStep === "function") f.onForcedStep();
  const low = fieldLowestRow(cur);
  if(low > f.lockFloorRow){
    f.forcedFall = false;
    f.lockFloorRow = low;
    f.lockResets = 0;
    return false;
  }
  if(f.fits(cur.type, cur.rot, cur.x, cur.y + 1)){
    f.forcedFall = true;
    return true;
  }
  f.forcedFall = false;
  f.lockAcc = lockMs;
  f.forceLock = true;
  return false;
}
/* 成功横移一格（dx=±1）。返回值同玩家 DAS：重置耗尽且无法继续时返回 false，让输入层停手。 */
function fieldMoveHorizontal(f, dx, lim, lockMs){
  if(!f.cur || f.clearing) return false;
  const cur = f.cur;
  if(!f.fits(cur.type, cur.rot, cur.x + dx, cur.y)) return false;
  cur.x += dx;
  f.lastAction = "move";
  if(typeof f.afterHorizontalMove === "function") f.afterHorizontalMove();
  return fieldTouchLockReset(f, lim, lockMs);
}
/* 成功旋转（±1 为 SRS / SRS+，±2 或 180 为 KICK_180 六段测试）。
   O 块原地成功旋转；180° 踢墙成功时 lastKick 固定记 0（不参与 TST 末段大偏移）。
   返回 {kick,from,to} 供各侧播报，失败返回 null。 */
function fieldTryRotate(f, dir, lim, lockMs){
  if(!f.cur || f.clearing) return null;
  const cur = f.cur;
  const turn180 = dir === 2 || dir === -2 || dir === 180;
  if(cur.type === "O"){
    f.lastAction = "rotate";
    f.lastKick = 0;
    fieldTouchLockReset(f, lim, lockMs);
    return { kick: 0, from: cur.rot, to: cur.rot };
  }
  const from = cur.rot;
  const to = turn180 ? (from + 2) % 4 : (from + dir + 4) % 4;
  const table = turn180 ? (KICK_180[String(from) + String(to)] || KICK_180["02"]) : kickTable(cur.type)[String(from) + String(to)];
  for(let i = 0; i < table.length; i++){
    const k = table[i];
    if(f.fits(cur.type, to, cur.x + k[0], cur.y + k[1])){
      cur.x += k[0]; cur.y += k[1]; cur.rot = to;
      f.lastAction = "rotate";
      f.lastKick = turn180 ? 0 : i;
      fieldTouchLockReset(f, lim, lockMs);
      return { kick: i, from: from, to: to };
    }
  }
  return null;
}
/* 人机对战「本侧是否应该延迟出块」的唯一判定：玩家场地和 BOT 场地共用（side = "P" / "B"）。
   · lead（领先 2 块）：任一方已放置块数比对手多 ≥2 → 该方延迟出块，等对手追上；
   · pps（PPS 控速）：不按块数停顿，双方各自出块（BOT 的输入由 versusBotPpsLocked 节流）；
   · alt（绝对回合制）：只有当前回合的一方出块，另一侧延迟出块（玩家先放，turnSide 初始 P）。
   ⚠ 混战不能走这条（混战走 PPS 节流，见 melee.js）；挖掘页的实时试做是独立演示，也不参与。
   判定放在出块间隔走完的出口（主循环的窗口分支 / F.update）：被拦就进 spawnHold / F.spawnHold，
   差距/回合一解除立刻出块（不重走出块间隔，也不是每 80ms 重试）。 */
function turnSpawnBlockedFor(side, myPieces, oppPieces){
  if(!versusMode() || meleeMode()) return false;
  if(typeof window !== "undefined" && window.__digBotLive) return false;
  const preset = versusPreset();
  if(preset === "pps") return false;
  if(preset === "alt") return turnSide !== (side === "B" ? "B" : "P");
  return (myPieces - oppPieces) >= 2;
}
/* 精确战斗时钟：同一时刻对玩家、BOT、输入事件、规划读取都返回同一个 vsActiveMs。
   inactive（暂停/倒计时/结束/页面隐藏）只更新锚点，恢复时从恢复时刻继续，不补计停顿时长。 */
function versusCombatClockActive(){
  if(!versusMode() || meleeMode() || !running || paused || over || countdownActive) return false;
  if(typeof document !== "undefined" && document.hidden) return false;
  return true;
}
function versusClockSync(realNow){
  const now = (typeof realNow === "number" && isFinite(realNow)) ? realNow : gameNow();
  const active = versusCombatClockActive();
  if(!active || !vsClockWasActive || vsClockAnchorReal === null || vsClockAnchorReal > now){
    vsClockAnchorReal = now;
    vsClockWasActive = active;
    return vsActiveMs;
  }
  const elapsed = now - vsClockAnchorReal;
  if(elapsed > 0){ vsActiveMs += elapsed; vsClockAnchorReal = now; }
  return vsActiveMs;
}
/* 统一入口：先同步精确时钟，再把两方所有已到期的 staged 波次搬进 active。
   双方消行、0 消行吃波、读取 F.toState / 攻击条之前都调用它，因此谁先谁后不再改变到点归属。 */
function versusSyncCombatClock(realNow){
  if(versusMode() && !meleeMode()){
    versusClockSync(realNow);
    matureAtkStaged(vsActiveMs);
  }
  return vsActiveMs;
}
/* 每帧心跳只负责在正常帧推进锚点（并在暂停等 inactive 帧重置锚点）；实际精度来自 gameNow()，
   不再受 rAF 相位、dt 取整或 100ms 截断影响。 */
function versusMatchTick(dt){
  if(versusMode() && !meleeMode()) versusSyncCombatClock(gameNow());
}
/* PPS 控速（混战同规则）：返回 true = 这一拍先不给 BOT 输入；F.update 照常跑，
   出块 / 消行 / 塌陷都不延迟。每放下一块按「本局平均 PPS」对比目标，超速只推后下一块的输入。 */
function versusBotPpsLocked(){
  if(versusPreset() !== "pps") return false;
  if(typeof window !== "undefined" && window.__digBotLive) return false;
  if(BotField.pieces !== vsBotSeenPieces){
    vsBotSeenPieces = BotField.pieces;
    const sec = Math.max(0.001, vsActiveMs / 1000);
    const pps = versusPps();
    if(vsBotSeenPieces / sec > pps) vsBotActLockMs = vsActiveMs + Math.max(0, (vsBotSeenPieces / pps - sec) * 1000);
  }
  return vsActiveMs < vsBotActLockMs;
}
function spawn(type, fromHold, preRot){
  /* 【挖掘挑战页 additive 钩子】题面序列用尽、且没有「换出来的块」可出 → FAIL（不得随机补块） */
  if(typeof window !== "undefined" && window.__digActive && !type &&
     window.__digQueue && window.__digQueue.exhausted && !queue.length &&
     typeof window.__digOnFinish === "function"){
    try{ window.__digOnFinish("sequence"); }catch(e){}
    return;
  }
  spawnHold = false;   // 真正出块了：等待态清掉（正常路径由 loop 在出块前清；这里兜底）
  /* 单人反噬/核弹练习：方块放置后，如果场上垃圾行低于 4 行，补一波 4 行攻击（进攻击条待受） */
  if((soloBackfireMode() || soloNukeMode()) && typeof bfSoloMaybeAfterLockWave === "function"){
    try{ bfSoloMaybeAfterLockWave(); }catch(e){}
    if(over) return;
  }
  /* 出块前先抬垃圾。★ 统一规则（2026-12-09 用户指定）：**Hold 换牌只重新生成块，不触发抬垃圾**；
     只有正常出块（fromHold=false）才结算 pending。这样两侧语义一致，也给未来「块在场时抬垃圾」留了空间。
     Backfire（单人反噬 / 隐藏 #backfire=1）：攻击先按正常对局规则进 playerAtk 攻击条，
     0 消行时吃下最老一波 → playerGarbagePending；这里再按 cap 限制抬升量，
     多余行保留在 pending 队列（正常对局语义，不再像旧实现那样直接丢弃）。 */
  if(!fromHold){
    if(backfirePending > 0){ playerGarbagePending += backfirePending; backfirePending = 0; }
    /* 垃圾训练：到达波次块数就先 enqueue 一波攻击（真实队列语义：消行可抵消、0 消行才吃下） */
    if(garbageTrainMode()){ try{ garbageTrainStep(); }catch(e){} }
    if((versusMode() || soloBackfireMode() || soloNukeMode()) && playerGarbagePending > 0){
      /* 垃圾训练不设高度上限：玩家页要测真实水平，垃圾行必须完整抬起（顶死即结束）。
         只有反噬/核弹练习才用 bfCap 保护。 */
      const capMode = !garbageTrainMode() && (soloBackfireMode() || soloNukeMode() ||
        (typeof window !== "undefined" && (!!window.__backfire || !!window.__nuke)));
      let g = playerGarbagePending;
      if(capMode){
        const capH = bfCapLimit();
        const hNow = stackHeight(board);
        g = Math.max(0, Math.min(playerGarbagePending, capH - hNow));
      }
      if(g > 0){
        playerGarbagePending -= g;
        try{ window.__spawnG = (window.__spawnG || 0) + 1; window.__spawnGLines = g; }catch(e){}
        if(versusMode()) vsStats.P.taken += g;
        if(soloBackfireMode() || soloNukeMode()) bfRunRaiseBegin(g);
        const bfHole = playerTakeGarbage(g);
        if(soloBackfireMode() || soloNukeMode()) bfRunRaiseEnd(g, bfHole);
      }
      if(over) return;
    }
  }
  const t = type || (function(){ ensureQueue(); queueEnd.shift(); return queue.shift(); })();
  ensureQueue();
  let spot = findSpawn(t, preRot);
  /* Clutch：上一手锁定消了行（clutchPending）→ 标准生成区被堵时继续向上抬。
     ⚠ 这个标记**不在出块时清掉**（用户 2026-12-12）：它表示「上一次锁定消了行」，
     在下一次锁定前一直有效。这样 Clutch 出块之后再按 Hold，换出来的块在生成区仍被堵时
     也能正常抬升；以前出块就清标记 → Hold 时找不到生成位、直接判死。
     下一次锁定会按 `full.length > 0` 重新刷新（lockPiece），不会泄漏到普通出块。 */
  if(!spot && clutchPending) spot = findSpawnClutch(t, preRot);
  // 游戏结束：连 Clutch 抬到矩阵顶端都放不下（判定基于预输入生效后的朝向）
  if(!spot){ finish(); return; }
  cur = { type:t, rot:spot.rot, x:spot.x, y:spot.y, uid: ++pieceUid };
  edgeBumpSide = null;
  /* 对局记录（模仿学习用）：出块时快照「落块前的棋盘 + 队列 + 暂存」，
     锁定的时候把「最终落点」补上 —— 这就是「局面 → 你选了什么落点」的样本。 */
  try{ playSnap = { type: t, board: boardLines(), next: queue.slice(0, 5), hold: holdType, canHold: canHold }; }catch(e){ playSnap = null; }
  try{ botTraceBegin(cur, "A"); }catch(e){}
  curSpawn = { rot: spot.rot, x: spot.x, y: spot.y };
  curState = SHAPES[t][spot.rot];
  fieldResetLockState(PLAYER_FIELD_ADAPTER);   // 与 BOT 同一份：清重置 / 最低行 / 强制下落状态
  gravityAcc = held.soft ? fallInterval() : 0;
  canHold = playerPracticeLike() ? true : (fromHold ? false : true); // 练习模式/挖掘试做：暂存不限次数
  lastAction = "spawn"; lastKick = spot.kick;
  ilog("SPAWN", t + " x" + spot.x + " y" + spot.y + " r" + spot.rot + (fromHold ? " (暂存换出)" : "") + "  " + inHeldText());
  inLogX = null;
  if(spot.clutch){
    // 抬升格数 = 标准生成位与最终高度之差
    const lifted = BUF - spot.y;
    toast("CLUTCH · 抬升 " + lifted + " 格", true);
    beep(520, .06, "triangle", .02);
  }
  rearmShift();
}
function doHold(){
  // 练习模式不限制暂存次数（canHold 一直为 true），马拉松模式每块只有一次
  if(!cur || !running || paused || over || clearing || (!canHold && !playerPracticeLike()) || forceLock || forcedFall) return;
  const prev = holdType;
  holdType = cur.type;
  spawn(prev == null ? null : prev, true);
  canHold = playerPracticeLike() ? true : false;
  /* 与右侧 BOT 的 Hold 音效保持一致（520Hz / 0.06s / 0.02） */
  beep(520, .06, "triangle", .02);
}
/* 消行窗口结束时的预输入结算：先预暂存（决定出哪个块），再预旋转（决定朝向）。
   两者可同时触发；旋转若与场地重叠按规则失效退回；最终仍重叠则判定游戏结束。 */
function resolvePreInput(){
  let wantHold = pre.holdDown && preModeOf("hold") !== "off", dir = preRotDir();
  ilog("PRE", "hold=" + wantHold + " rot=" + dir + "  " + inHeldText());
  if(preModeOf("rot") === "off") dir = 0;
  clearPreInput();
  if(wantHold){
    const incoming = queue.shift();      // 本来要出的块被存入暂存位
    queueEnd.shift();
    const prev = holdType;
    holdType = incoming;
    ensureQueue();
    /* 预暂存 = 「下一块直接取出暂存位那块」：按**正常出块**结算（fromHold=false → 会抬 pending 垃圾），
       只是出的块换成先前暂存的那块；换出来的块仍不可再次暂存（下一行把 canHold 设回）。
       对比：普通暂存（doHold）是与场上方块交换、不抬垃圾（fromHold=true）。
       2026-12-14 修：以前这里也是 fromHold=true，导致「上一块没消行吃下的垃圾被预暂存推迟」。 */
    spawn(prev == null ? null : prev, false, dir);
    canHold = playerPracticeLike() ? true : false; // 与普通暂存一致：换出的块不可再次暂存（练习/挖掘试做不限）
    beep(240, .03, "triangle", .012);
    return;
  }
  spawn(null, false, dir);
}

/* SECTION: movement */
function tryMove(dx, dy){
  if(!cur || clearing) return false;
  if(dx !== 0){
    const oldX = cur.x;
    if(fits(cur.type, cur.rot, oldX + dx, cur.y + dy)){
      edgeBumpSide = null;
      // 共享规则：移动 + lastAction + 锁定重置 / 强制下落；releaseWallBlock 由适配器钩子调用。
      const ok = fieldMoveHorizontal(PLAYER_FIELD_ADAPTER, dx, resetLimit(), lockDelayMs());
      ilog("MOVE", (dx < 0 ? "←" : "→") + " x" + oldX + "→" + cur.x + "  " + inHeldText());
      moveSfx("h");
      // 重置额度用尽且当前列下不去时会立刻锁定：返回 false 让 DAS 循环停下。
      return ok;
    }
  } else if(dy > 0 && fits(cur.type, cur.rot, cur.x, cur.y + dy)){
    cur.y += dy;
    // 自然重力、按住软降、BOT 的 soft 都走这一份：lastAction=fall、新最低行补满锁定重置。
    fieldAfterDescend(PLAYER_FIELD_ADAPTER);
    // 下落（重力 / 软降）可能让原本被挡住的方向重新有空间，解除撞墙暂停。
    releaseWallBlock();
    if(held.soft) moveSfx("v");
    return true;
  }
  if(dx !== 0 && tune.fxMove && cur){
    const side = dx < 0 ? "L" : "R";
    let edge = false;
    for(const [c] of occupied(cur.type, cur.rot, cur.x, cur.y)){
      if((dx < 0 && c + dx < 0) || (dx > 0 && c + dx >= COLS)){ edge = true; break; }
    }
    if(edge && edgeBumpSide !== side){
      edgeBumpSide = side;
      shakeX = dx * 1.6;
      shakeVX = 0;
    }
  }
  return false;
}
function tryRotate(dir){
  if(!cur || clearing) return false;
  // 共享规则：SRS / SRS+ 踢墙、O 块成功旋转、lastAction / lastKick、锁定重置与强制下落。
  const res = fieldTryRotate(PLAYER_FIELD_ADAPTER, dir, resetLimit(), lockDelayMs());
  if(!res){ beep(140,.05,"sawtooth",.021); return false; }
  if(cur.type !== "O"){
    curState = SHAPES[cur.type][cur.rot];
    ilog("ROT", (dir > 0 ? "cw" : "ccw") + " kick" + res.kick + " → r" + res.to + " x" + cur.x + "  " + inHeldText());
  }
  rearmAfterRotate();
  beep(280,.025,"triangle",.015);
  return true;
}
/* 180° 旋转（玩家 flip / BOT "180"）：与 BOT 共用 fieldTryRotate(..., 2, ...)。
   O 块原地成功旋转；非 O 走 KICK_180 六段测试，lastKick 固定 0（不套用 TST 末段大偏移）。 */
function tryRotate180(){
  if(!cur || clearing) return false;
  const res = fieldTryRotate(PLAYER_FIELD_ADAPTER, 2, resetLimit(), lockDelayMs());
  if(!res){ beep(140,.05,"sawtooth",.021); return false; }
  if(cur.type !== "O"){
    curState = SHAPES[cur.type][cur.rot];
    ilog("ROT", "180 kick" + res.kick + " → r" + res.to + " x" + cur.x + "  " + inHeldText());
  }
  rearmAfterRotate();
  beep(280,.025,"triangle",.015);
  return true;
}
function pieceLowestRow(){ return fieldLowestRow(cur); }
function touchLockReset(){ return fieldTouchLockReset(PLAYER_FIELD_ADAPTER, resetLimit(), lockDelayMs()); }
function exhaustLockResets(){ return fieldExhaustLockResets(PLAYER_FIELD_ADAPTER, lockDelayMs()); }
function ghostY(){
  if(!cur) return 0;
  let y = cur.y;
  while(fits(cur.type, cur.rot, cur.x, y + 1)) y++;
  return y;
}
/* 「防止误硬降」是否正在生效：自动锁定后 hardGuardMs 毫秒内忽略硬降键。
   `force` 给脚本/自测/实验室 AI 用：它们不是人的按键，不该被这个窗口挡住。 */
function hardGuardActive(force){
  if(force) return false;
  if(tune.hardGuard === false) return false;
  const ms = Math.max(0, Number(tune.hardGuardMs == null ? 50 : tune.hardGuardMs) || 0);
  if(ms <= 0) return false;
  return (gameNow() - lastAutoLockAt) < ms;
}
function hardDrop(force){
  if(!cur || !running || paused || over || clearing) return;
  /* 自动锁定后的一小段时间里，硬降键不生效（下一次真实按键才生效） */
  if(hardGuardActive(force)) return;
  const gy = ghostY(), d = gy - cur.y;
  // 只有在空中发生位移才视为下落并清除旋转标记；旋转入位后原地硬降保留 rotate，T-Spin 成立
  if(d > 0){ score += d * 2; cur.y = gy; lastAction = "drop"; }
  hardDropLock = true; // 这一下锁定归硬降所有：只播硬降音，不再叠锁定音
  lockPiece();
}
/* SECTION: lock & spin detection */
function cellState(r, c){
  if(c < 0 || c >= COLS || r >= TOT) return 1;
  if(r < 0) return 0;
  return board[r][c] ? 1 : 0;
}
function detectSpin(){
  if(!cur) return { spin:false, mini:false };
  /* 三角规则 → All-Mini 不可动回退；与 BOT 共用 detectSpinOn（纯规则层）。 */
  return detectSpinOn(board, cur.type, cur.rot, cur.x, cur.y, lastAction, lastKick, tune.allMini === true);
}
/* BOT 的 T-Spin 判定与玩家侧走同一份共享实现 tSpinCornersOn（见 spawn & hold 段）。
   规划器 bundle 里也有一个 botTCorners 供规划器内部评估用；引擎不再依赖它。 */
/* SECTION: undo / redo（练习模式）
   每落下一块之前存一份完整快照；撤销就把快照恢复回来（那块会以落下前的姿态回到手里），
   重做则把撤销掉的那一步再放回去。只要又落了一块，重做栈就清空。 */
const MAX_UNDO = 300;
let undoStack = [], redoStack = [];
function cloneBoard(src){
  const out = [];
  for(let r=0;r<TOT;r++){
    const row = [];
    for(let c=0;c<COLS;c++){
      const cellData = src[r][c];
      row.push(cellData ? { t: cellData.t, id: cellData.id } : 0);
    }
    out.push(row);
  }
  return out;
}
function snapState(useSpawn){
  let c = null;
  if(cur){
    const s = (useSpawn && curSpawn) ? curSpawn : cur; // 撤销用生成位，其余情况用当前姿态
    c = { type: cur.type, rot: s.rot, x: s.x, y: s.y, uid: cur.uid };
  }
  return {
    board: cloneBoard(board),
    cur: c,
    spawn: curSpawn ? { rot: curSpawn.rot, x: curSpawn.x, y: curSpawn.y } : null,
    holdType: holdType, canHold: canHold,
    queue: queue.slice(), bag: bag.slice(), queueEnd: queueEnd.slice(),
    /* 【序列修复】撤销会把 queue 回退到快照时刻，共享序列的游标必须一起回退：
       否则「记录并撤销 / Ctrl+Z」时，BOT（或被撤销那一块）出块已经从序列多取了 1 块，
       游标停在多取之后的位置 → 下一次 ensureQueue 从那里继续取 → 永久跳过 1 块、之后全部错位。
       seqBags 每袋生成后不再改写（只追加），存引用做换局校验即可（seqReset 会换成新数组）。
       bagSeedState 只在关闭「同序列」时才有意义（refill 洗袋用）；同序列开启时它是
       seqBags.length 的纯函数，恢复它反而会让后续新袋错位，所以快照存、按模式条件恢复。 */
    sameSeq: !!labSameSeq,
    seqP: (labSameSeq && typeof seqCursor !== "undefined") ? { bag: seqCursor.P.bag, pos: seqCursor.P.pos } : null,
    seqBagsRef: labSameSeq ? seqBags : null,
    bagSeedState: (typeof bagSeedState === "number") ? bagSeedState : 0,
    score: score, lines: lines, level: level, combo: combo, b2b: b2b, tspins: tspins,
    b2bChain: b2bChain,
    lastClear: { spin: lastClear.spin, piece: lastClear.piece || "", lines: lastClear.lines, b2b: lastClear.b2b, combo: lastClear.combo },
    clearInfoMs: clearInfoMs,
    pieces: pieces, pieceUid: pieceUid, clutchPending: clutchPending,
    playerAtk: (typeof playerAtk !== "undefined") ? playerAtk.slice() : [],
    playerGarbagePending: (typeof playerGarbagePending === "number") ? playerGarbagePending : 0,
    gtWaves: (typeof gtWaves === "number") ? gtWaves : 0,
    gtNextAt: (typeof gtNextAt === "number") ? gtNextAt : 0,
    labTrain: (function(){ try{ return (typeof window !== "undefined" && typeof window.__labTrainSnapshot === "function") ? window.__labTrainSnapshot() : null; }catch(e){ return null; } })()
  };
}
function restoreState(s){
  board = cloneBoard(s.board);
  cur = s.cur ? { type: s.cur.type, rot: s.cur.rot, x: s.cur.x, y: s.cur.y, uid: s.cur.uid } : null;
  curSpawn = s.spawn ? { rot: s.spawn.rot, x: s.spawn.x, y: s.spawn.y } : (s.cur ? { rot: s.cur.rot, x: s.cur.x, y: s.cur.y } : null);
  curState = cur ? SHAPES[cur.type][cur.rot] : null;
  holdType = s.holdType; canHold = s.canHold;
  queue = s.queue.slice(); bag = s.bag.slice(); queueEnd = (s.queueEnd || []).slice();
  /* 【序列修复】队列回退必须配合共享序列游标回退（见 snapState 注释），否则撤销后会跳块。
     只在快照与当前都处于「同序列」模式、且 seqBags 还是同一条数组（中间没有 seqReset 换局）时
     才恢复 P 侧游标；B 侧游标不动（对手的取块进度不回退）。
     关闭「同序列」时改为恢复洗袋随机流状态，让固定种子下后续袋子与原时间线一致。
     旧格式快照没有这些字段（sameSeq 为 undefined）→ 两个分支都不进，行为与修复前一致。 */
  try{
    if(s.sameSeq && labSameSeq && s.seqP && s.seqBagsRef === seqBags){
      seqCursor.P = { bag: s.seqP.bag, pos: s.seqP.pos };
    }
    if(s.sameSeq === false && !labSameSeq && typeof s.bagSeedState === "number"){
      bagSeedState = s.bagSeedState;
    }
  }catch(e){}
  score = s.score; lines = s.lines; level = s.level; combo = s.combo; b2b = s.b2b; tspins = s.tspins;
  b2bChain = s.b2bChain || 0;
  clearInfoMs = s.clearInfoMs == null ? 1e9 : s.clearInfoMs;
  lastClear = s.lastClear ? { spin: s.lastClear.spin, piece: s.lastClear.piece || "", lines: s.lastClear.lines, b2b: s.lastClear.b2b, combo: s.lastClear.combo }
                          : { spin:"", piece:"", lines:0, b2b:0, combo:0 };
  renderClearInfo();
  hideAllClear();
  pieces = s.pieces; pieceUid = s.pieceUid; clutchPending = s.clutchPending;
  try{ if(Array.isArray(s.playerAtk)) playerAtk = s.playerAtk.slice(); }catch(e){}
  try{ if(typeof s.playerGarbagePending === "number") playerGarbagePending = s.playerGarbagePending; }catch(e){}
  try{ if(typeof s.gtWaves === "number") gtWaves = s.gtWaves; }catch(e){}
  try{ if(typeof s.gtNextAt === "number") gtNextAt = s.gtNextAt; }catch(e){}
  try{ if(s.labTrain && typeof window !== "undefined" && typeof window.__labTrainRestore === "function") window.__labTrainRestore(s.labTrain); }catch(e){}
  /* 恢复后如果快照正好拍在「上一块已锁定、下一块未生成」的空档（cur=null），
     必须让它继续走正常出块等待，否则场地会永远不再出块（实验室纠错撤销曾因此卡死）。 */
  clearing = null; clearAcc = 0; spawnWait = cur ? null : 0; spawnHold = false;
  gravityAcc = 0; lockAcc = 0; lockResets = 0; grounded = false;
  forceLock = false; forcedFall = false; hardDropLock = false;
  lockFloorRow = cur ? pieceLowestRow() : 0;
  hudLevel = 0; // 让下一次 updateHud 强制刷新重力显示
  updateHud(); draw(); drawMini(true);
}
function pushUndoSnapshot(){
  undoStack.push(snapState(true)); // 记的是“这块还在生成位”的状态，撤销后它会回到生成位
  if(undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack.length = 0; // 又落了一块：后续重做步骤失效
}
function clearUndo(){
  undoStack.length = 0;
  redoStack.length = 0;
}
function undoMove(){
  if(!playerPracticeLike()){ toast("撤销只在练习模式可用"); return; }
  if(!running || paused || over) return;
  if(!undoStack.length){ toast("没有可撤销的落块"); return; }
  redoStack.push(snapState());
  restoreState(undoStack.pop());
  toast("撤销", false);
  beep(300, .04, "triangle", .02);
}
/* 实验室「BOT 每落一块→记录/撤销→手动指定落点」的桥：直接暴露快照/恢复，
   不受练习模式限制（只在实验室纠错模式里由页面调用）。 */
function labCorrectionSnap(){
  return snapState(true);
}
function labCorrectionRestore(snap){
  if(!snap) return false;
  try{
    restoreState(snap);
    redoStack.length = 0;
    toast("已撤销 BOT 落点，请手动指定", false);
    return true;
  }catch(e){ return false; }
}
try{
  window.__labCorrectionSnap = labCorrectionSnap;
  window.__labCorrectionRestore = labCorrectionRestore;
}catch(e){}

function redoMove(){
  if(!playerPracticeLike()) return;
  if(!running || paused || over) return;
  if(!redoStack.length){ toast("没有可重做的落块"); return; }
  undoStack.push(snapState());
  restoreState(redoStack.pop());
  toast("重做", false);
  beep(520, .04, "triangle", .02);
}

/* ---------- 对局记录（模仿学习）----------
   每一块记一条：落块前的棋盘 / 队列 / 暂存 → 你最终把它放在哪里（rot,x,y）+ 消了几行 / 是不是 T-Spin。
   导出：控制台里跑 __exportPlay()（或设置面板的「导出对局记录」按钮），会下载一个 JSON。
   做学习时：把 JSON 交给 _debug/fit.mjs，它会枚举这块的所有落点、用特征拟合「你会选哪个」。 */
var playLog = [], playSnap = null;
var botPlayLog = [];   // 右侧 BOT 的逐块落点快照（导出对局记录时一起带上）
/* 对战观测（E1）：攻击/抵消/垃圾抬升事件，用于算抵消率和死亡前 pending */
var vsTrace = { v: 1, events: [] };
function vsTraceEvent(kind, data){
  try{
    if(!vsTrace || !vsTrace.events) return;
    vsTrace.events.push(Object.assign({ t: Date.now(), k: kind }, data || {}));
    if(vsTrace.events.length > 4000) vsTrace.events.shift();
  }catch(e){}
}
try{ window.__playLog = playLog; window.__botPlayLog = botPlayLog; window.__vsTrace = vsTrace; }catch(e){}
function botBoardLines(){
  const out = [];
  const bd = (typeof BotField !== "undefined" && BotField && BotField.board) ? BotField.board : [];
  for(let r=0;r<TOT;r++){
    let s = "";
    for(let c=0;c<COLS;c++){
      const v = bd[r] ? bd[r][c] : 0;
      if(!v) s += ".";
      else if(v === "G" || (v && v.t === "G")) s += "G";
      else s += "#";
    }
    out.push(s);
  }
  return out;
}
function boardLines(){
  const out = [];
  for(let r=0;r<TOT;r++){
    let s = "";
    for(let c=0;c<COLS;c++){
      const v = board[r][c];
      if(!v) s += ".";
      else if(v === "G" || (v && v.t === "G")) s += "G";   // 垃圾行单独标出来（拟合时能看"是不是在垃圾上打"）
      else s += "#";
    }
    out.push(s);
  }
  return out;
}
function playRecord(type, rot, x, y, lines, spin){
  if(!playSnap || playSnap.type !== type) return;
  playLog.push({
    type: type, board: playSnap.board, next: playSnap.next, hold: playSnap.hold,
    canHold: (playSnap.canHold !== false),     /* 录下来才能 1:1 复现决策（少这一个字段就对不上） */
    pending: (function(){ try{ return (atkTotal(playerAtk) + (playerGarbagePending | 0)) | 0; }catch(e){ return 0; } })(),
    plan: (function(){ try{ return (window.__lastPlanCopy || []).slice(0, 14); }catch(e){ return null; } })(),
    well: (function(){ try{ return (typeof window.__lastWell === "number") ? window.__lastWell : null; }catch(e){ return null; } })(),
    goal: (function(){ try{ return window.__lastGoal || null; }catch(e){ return null; } })(),
    choice: (function(){ try{ return window.__lastChoice || null; }catch(e){ return null; } })(),
    why: (function(){ try{ return window.__lastPlanWhy || ""; }catch(e){ return ""; } })(),
    rot: rot, x: x, y: y, lines: lines, spin: (spin && spin.spin) ? (spin.mini ? "mini" : "ts") : "",
    b2b: (typeof b2b !== "undefined") ? !!b2b : false,
    combo: (typeof combo !== "undefined") ? (combo | 0) : 0,
    mode: tune.mode, at: Date.now()
  });
  if(playLog.length > 800) playLog.shift();
  playSnap = null;
}
function playExport(){
  const botMode = (function(){
    try{
      if(window.__portfolioBOT) return "portfolio";
      var v = localStorage.getItem("lab.botOpp");
      return v || "default";
    }catch(e){ return "?"; }
  })();
  return JSON.stringify({ v: 4, mode: tune.mode, botMode: botMode, n: playLog.length, recs: playLog,
    botN: botPlayLog.length, botRecs: botPlayLog, vsTrace: vsTrace });
}
try{
  window.__playRecord = playRecord;
  window.__playJSON = playExport;
  window.__exportPlay = function(){
    const txt = playExport();
    try{
      const a = document.createElement("a");
      a.href = "data:application/json;charset=utf-8," + encodeURIComponent(txt);
      a.download = "play-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
      document.body.appendChild(a); a.click(); a.remove();
    }catch(e){}
    return txt.length;
  };
  /* 设置面板上的按钮（页面有这个按钮才生效） */
  const bindPlayBtn = function(){
    const b = document.getElementById("btnExportPlay");
    if(b && !b.__bound){
      b.__bound = 1;
      b.addEventListener("click", function(){
        try{ window.__exportPlay(); toast("已导出对局记录（" + playLog.length + " 块）", false); }catch(e){}
      });
    }
  };
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindPlayBtn);
  else bindPlayBtn();
}catch(e){}
function lockPiece(){
  if(!cur) return;
  /* 单人反噬练习：落块前采样一次（洞指标按「每块落块前」口径，和 hole-audit2 一致） */
  if(soloBackfireMode() || soloNukeMode()){ try{ bfSampleBeforeLock(); }catch(e){} }
  try{ botTraceEnd(cur, "A"); }catch(e){}
  try{ botCheckPreview(cur, "__botPreviewRef", "A"); }catch(e){}
  try{
    const csA2 = occupied(cur.type, cur.rot, cur.x, cur.y);
    let ovA = 0, canFallA = true;
    for(const p of csA2){ const c = p[0], r = p[1]; if(r >= 0 && r < TOT && c >= 0 && c < COLS){ if(board[r][c]) ovA++; const nr = r + 1; if(nr >= TOT || (nr >= 0 && board[nr][c])) canFallA = false; } }
    if(ovA || canFallA){ (window.__botLockLog = window.__botLockLog || []).push({ side:"A", type:cur.type, rot:cur.rot, x:cur.x, y:cur.y, overlap:ovA, float: canFallA ? 1 : 0, oob:0, rows:[] }); }
  }catch(e){}
  if(playerPracticeLike() || window.__labCorrectionOn) pushUndoSnapshot(); // 练习/挖掘试做/实验室纠错：落块前先存快照
  const viaHardDrop = hardDropLock; hardDropLock = false;
  /* 「防止误硬降」：自动锁定记下时刻（硬降锁定不算；否则连打硬降会自己把自己挡住） */
  if(!viaHardDrop) lastAutoLockAt = gameNow();
  const spin = detectSpin();
  for(const p of occupied(cur.type, cur.rot, cur.x, cur.y)){
    const c = p[0], r = p[1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) board[r][c] = { t: cur.type, id: cur.uid };
  }
  const full = [];
  for(let r=0;r<TOT;r++){ let s = true; for(let c=0;c<COLS;c++) if(!board[r][c]){ s = false; break; } if(s) full.push(r); }
  if(soloBackfireMode() || soloNukeMode()){ try{ bfLockEvent(full, spin); }catch(e){} }
  /* 挖掘挑战：玩家每块落点记录（自动保存用；只在 dig 页 __digActive 时生效） */
  if(typeof window !== "undefined" && window.__digActive && typeof window.__digOnLock === "function"){
    try{ window.__digOnLock({ type: cur.type, rot: cur.rot, x: cur.x, y: cur.y, lines: full.length,
      holdType: holdType, canHold: canHold, spin: !!(spin && spin.spin) }); }catch(e){}
  }
  try{ playRecord(cur.type, cur.rot, cur.x, cur.y, full.length, spin); }catch(e){}
  /* 实验室做题模式：锁定瞬间回报真实落点（不能靠轮询，硬降在同一帧就锁定了） */
  try{ if(typeof window !== "undefined" && window.__labQuizOnLock) window.__labQuizOnLock({ type: cur.type, rot: cur.rot, x: cur.x, y: cur.y, lines: full.length, spin: spin ? { spin: !!spin.spin, mini: !!spin.mini } : null }); }catch(e){}
  clearing = full.length ? full : null; clearAcc = 0;
  clutchPending = full.length > 0; // 本次锁定消了行：到下一次锁定前，出块 / Hold 换牌被堵都可以 Clutch 抬升
  if(!clearing) spawnWait = 0;
  capturePreOnLock(); // 按键先于窗口发生：此刻仍按住的旋转 / 暂存键武装为预输入
  applyScore(full.length, spin, full);
  pieces++;
  /* 绝对回合制：玩家这块落定 → 轮到 BOT（延迟出块的判定只看 turnSide）。 */
  if(versusMode() && versusPreset() === "alt") turnSide = "B";
  /* 【挖掘挑战页 additive 钩子】玩家每放下一块：BOT 实时试做的「单步跟随」用它来触发下一步
     （只有挖掘页会挂这个回调；其它页面不挂，行为不变）。 */
  if(typeof window !== "undefined" && typeof window.__digOnPlayerLock === "function"){
    try{ window.__digOnPlayerLock(pieces); }catch(e){}
  }
  // 硬降锁定只播硬降音；自然落底锁定只播锁定音。两者互斥，不叠在一起
  ilog("LOCK", cur.type + " x" + cur.x + " y" + cur.y + " r" + cur.rot + " 消" + full.length +
    (spin.spin ? (spin.kind === "mini-spin" ? " mini spin" : (spin.mini ? " mini" : " T-Spin")) : "") + (viaHardDrop ? " 硬降" : "") + "  " + inHeldText());
  inLogX = null;
  if(viaHardDrop && tune.fxMove) shakeImpulse(0, 1, 2.6);
  if(viaHardDrop) sfxHardDrop();
  else if(!full.length && !spin.spin) sfxLock();
  cur = null;
  if(full.length){
    if(tune.fxMove) shakeImpulse(0, 1, full.length >= 4 ? 7 : 3);
  } else {
    combo = -1;
  }
  updateHud();
}
/* Backfire 攻击结算（单人反噬 / 隐藏 #backfire=1）：先按正常对局规则抵消自己的待受攻击，
   剩余攻击「发给自己」（反噬回弹）压回 playerAtk 队列，等下一次 0 消行时被吃掉。 */
function applyBackfireAttack(atk){
  let left = Math.max(0, atk | 0);
  while(left > 0 && playerAtk.length){
    const w = Math.max(0, playerAtk[0] | 0);
    if(w <= left){ left -= w; playerAtk.shift(); }
    else { playerAtk[0] = w - left; left = 0; }
  }
  if(left > 0) playerAtk.push(left);
}
function applyScore(n, spin, fullRows){
  const lv = level; // 本次消除按“升级前”的等级结算，升级从下一次落块开始生效
  if(n > 0){
    lines += n;
    /* 马拉松：每 10 行升 1 级；大师模式：固定 20G，等级只决定 M 档（从 M10 开始，每 10 行升一档，M30 封顶） */
    if(tune.mode === "marathon"){
      const levelNow = Math.floor(lines / 10) + 1;
      if(levelNow > level){ level = levelNow; toast("LEVEL " + level, true); bgmAccent("levelup"); }
    } else if(tune.mode === "master"){
      const levelNow = Math.min(40, 20 + Math.floor(lines / 10));
      if(levelNow > level){ level = levelNow; toast("M" + (level - 10), true); bgmAccent("levelup"); }
    }
  }
  // 全消（Perfect Clear）也算困难线：既能开启 B2B，也能延续 B2B
  const perfect = n > 0 && isBoardEmpty(fullRows);
  const hard = n >= 4 || (spin.spin && n > 0) || perfect;
  const isB2B = n > 0 && hard && b2b;
  // 本次消除属于第 combo+1 连击：附加攻击按 Zone Battle 表叠加到消除类型的音级上
  const extraAtk = n > 0 ? sfxComboAttack(combo + 1) : 0;
  if(n > 0 || spin.spin) sfxClear(n, spin, isB2B, extraAtk);
  if(isB2B) sfxCymbal(); // B2B 成立时单独叠一记镲声
  /* 配乐加花：和声内的和弦刺，行数越多越亮；B2B / 全消再叠镲 */
  if(n > 0) bgmAccent("clear", { lines: n, b2b: isB2B, perfect: perfect });
  let base = 0, tag = "";
  if(spin.spin){
    if(spin.mini){
      base = n === 0 ? 100 : (n === 1 ? 200 : (n === 2 ? 400 : 800));
      tag = (spin.kind === "mini-spin" ? "Mini Spin" : "T-Spin Mini") + (n ? " " + cnLines(n) : "");
    } else {
      base = n === 0 ? 400 : (n === 1 ? 800 : (n === 2 ? 1200 : 1600));
      tag = "T-Spin" + (n ? " " + cnLines(n) : "");
    }
    if(n > 0) tspins++;
  } else if(n > 0){
    base = [0,100,300,500,800][n];
    tag = cnLines(n) + "消除";
  }
  let gain = base * lv;
  if(n > 0 && hard && b2b) gain = Math.round(gain * 1.5);
  if(n > 0){
    if(hard && b2b) tag = "B2B " + tag;
    b2b = hard;
    combo++;
    if(combo > 0){
      gain += 50 * combo * lv;
      tag = tag + " · Combo ×" + combo;
      sfxCombo(combo);
    }
    // Perfect Clear：待消除行塌陷后全场为空
    if(perfect){
      const pc = [0,1000,2000,3000,8000][n];
      gain += pc * lv;
      tag = tag + " · PERFECT CLEAR";
      sfxPerfectClear();
      showAllClear();
    }
  } else {
    /* 0 消行（含 0 消行 T-Spin）：只中断连消，不破坏 Back-to-Back。
       以前这里还有「纯旋转落位不影响 combo」的 spin 特例，但 lockPiece 末尾会统一把 combo 归 -1
       （右侧 BOT 同样如此），特例是误导且从未生效，已删。 */
    combo = -1;
  }
  // 消行的文字信息改由 HOLD 下方的固定面板显示，这里不再往场地上方弹提示
  if(gain > 0) score += gain;
  // 落到 HOLD 下方的消行信息：T-Spin / 行数 / B2B / Combo
  if(n > 0){
    if(hard) b2bChain = isB2B ? (b2bChain + 1) : 0; // 0 = 本条 B2B 链刚起步，还没有“连续”次数
    else b2bChain = 0;
    lastClear = {
      spin: spinDisplayText(spin),
      piece: spin.spin ? (spin.piece || (cur ? cur.type : "") || "") : "",
      lines: n,
      b2b: isB2B ? b2bChain : 0,
      combo: combo > 0 ? combo : 0
    };
  } else if(spin.spin){
    lastClear = { spin: spinDisplayText(spin), piece: spin.piece || (cur ? cur.type : "") || "", lines: 0, b2b: 0, combo: 0 };
  }
  if(n > 0 || spin.spin) clearInfoMs = 0; // 有新信息就重新计时（常显 1 秒 + 淡出 1 秒）
  renderClearInfo();
  // 对战：消行产生攻击（先抵消自己的待受攻击，剩下的发给对手）；没消行则吃下最下方一波
  if(versusMode()){
    /* 玩家在帧内或按键事件里锁定：都先用精确时钟结算到期波，再判断本次攻击抵消 / 0 消行吃波。 */
    versusSyncCombatClock(gameNow());
    const st = vsStats.P;
    st.pieces++;
    if(n > 0){
      st.lines += n; st.clear[n] = (st.clear[n] || 0) + 1;
      /* 2026-11-27：玩家/AI-A 侧的 T-Spin 计数以前没写进 vsStats.P.spin（只有右侧 BotField 写），
         导致实验室 autostep 的 vsStats.P.spin 恒为 0，没法把「T-Spin 消行」和普通消行分开统计。 */
      if(spin && spin.spin) st.spin = (st.spin | 0) + 1;
      const atk = attackLines(n, spin, isB2B, perfect, extraAtk);
      if(atk > 0){
        /* 在线混战的来击音效：把这一拍的消行信息留给页面侧（online.js）随攻击一起发出去。
           离线模式没有读取者，等于 no-op。 */
        try{
          window.__lastAtkInfo = { n:n, spin:!!(spin && spin.spin), mini:!!(spin && spin.mini),
            b2b:!!isB2B, perfect:!!perfect, combo:combo, extra:extraAtk|0, atk:atk|0 };
        }catch(e){}
        st.atk += atk;
        /* Nuke：攻击「直接」变垃圾（下一块 spawn 前按 cap 抬回自己，不进攻击条队列）；
           Backfire：先按正常对局规则抵消自己的待受攻击，剩余「发给自己」压回 playerAtk；
           两者都没有 → 原对战逻辑（发给对手）。 */
        if(typeof window !== "undefined" && window.__nuke){
          backfirePending += atk;
          window.__bfPush = (window.__bfPush || 0) + 1;
        }
        else if(typeof window !== "undefined" && window.__backfire){
          applyBackfireAttack(atk);
          window.__bfPush = (window.__bfPush || 0) + 1;
        }
        else resolveAttack(playerAtk, botAtk, atk);
      }
      /* 攻击效率实验的采集钩子：只在实验室页存在；玩家页没有这个函数，等于 no-op */
      if(window.__atkClear){
        try{ window.__atkClear("P", { n:n, spin:!!(spin && spin.spin), mini:!!(spin && spin.mini),
          b2b:!!isB2B, pc:!!perfect, combo:combo, chain:isB2B ? b2bChain + 1 : 0,
          atk:atk, comboAtk:extraAtk }); }catch(e){}
      }
      vsLogEvent("P", "消" + n + "行（" + (cur ? cur.type : "?") + (spin.spin ? "/" + spinDisplayText(spin) : "") + (perfect ? "/全消" : "") +
        "）攻" + atk + " 待受" + atkTotal(playerAtk));
    } else if(playerAtk.length){
      const g = playerAtk.shift();
      playerGarbagePending += g; st.taken += g;
      try{ window.__bfTake = (window.__bfTake || 0) + 1; }catch(e){}
      vsLogEvent("P", "无消行 吃垃圾 " + g + " 行（余 " + atkTotal(playerAtk) + "）");
    }
    st.maxH = Math.max(st.maxH, stackHeight(board));
  } else if(soloBackfireMode() || soloNukeMode()){
    /* 单人压力练习：
       · 反噬练习（backfire）：攻击先按正常对局规则压进 playerAtk（抵消 / 剩余压回），
         0 消行时吃下最老一波 → playerGarbagePending，下一块 spawn 前按 bfCapLimit() 抬回自己；
       · 核弹练习（nuke）：攻击**直接**进 backfirePending（下一块 spawn 前按 cap 抬回自己），
         不进攻击条的 normal cancel / eat 队列，0 消行也不会吃攻击条。 */
    const bf = bfRunEnsure();
    const nuke = soloNukeMode();
    if(n > 0){
      const atk = attackLines(n, spin, isB2B, perfect, extraAtk);
      if(atk > 0){
        if(garbageTrainMode()){
          /* 垃圾训练：攻击只用来抵消待受垃圾，剩余不发回自己（没有对手可发） */
          try{ cancelAtk(playerAtk, atk); }catch(e){}
        } else if(nuke) backfirePending += atk;
        else applyBackfireAttack(atk);
        if(bf){ bf.atkOut += atk; bfEv.atk += atk; }
        try{ window.__bfPush = (window.__bfPush || 0) + 1; }catch(e){}
      }
      if(n >= 4){ if(bf) bf.quads++; if(bfEv) bfEv.quads++; }
      if(bf) bf.linesCleared += n;
    } else if(playerAtk.length){
      const g = playerAtk.shift();
      playerGarbagePending += g;
      try{ window.__bfTake = (window.__bfTake || 0) + 1; }catch(e){}
    }
    if(bf) bf.maxH = Math.max(bf.maxH, stackHeight(board));
  }
}
function isBoardEmpty(exclude){
  const set = {}; if(exclude) for(const r of exclude) set[r] = 1;
  for(let r=0;r<TOT;r++){
    if(set[r]) continue;
    for(let c=0;c<COLS;c++) if(board[r][c]) return false;
  }
  return true;
}
function cnLines(n){ return ["","单行","双行","三行","四行"][n] || (n + " 行"); }

/* SECTION: game lifecycle */
function reset(spawnFirst){
  board = [];
  for(let r=0;r<TOT;r++) board.push(new Array(COLS).fill(0));
  bag = []; queue = []; queueEnd = []; holdType = null; canHold = true;
  bagSeedReset();              // 同一种子 → 每一局都从同一袋序列重新开始；随机模式则生成本局种子
  try{ if(window.__updateSeedUI) window.__updateSeedUI(); }catch(e){}
  if(labSameSeq) seqReset();   // 新局：两侧游标归零，从同一条 bag 序列重新开始
  score = 0; lines = 0; level = masterMode() ? 20 : 1; combo = -1; b2b = false; tspins = 0;
  b2bChain = 0; lastClear = { spin:"", piece:"", lines:0, b2b:0, combo:0 }; clearInfoMs = 1e9; renderClearInfo(); hideAllClear();
  try{ window.__resetN = (window.__resetN || 0) + 1; }catch(e){}
  if(versusMode()){ versusPresetReset(); BotField.gravityOn = versusPpsFieldRules(); vsBotPlan = []; vsBotPrePlan = []; playerAtk = []; botAtk = []; playerAtkStaged = []; botAtkStaged = []; playerGarbagePending = 0; botGarbagePending = 0; BotField.reset(); botBeginLearning(); }
  else if(soloBackfireMode() || soloNukeMode()){ playerAtk = []; botAtk = []; playerGarbagePending = 0; botGarbagePending = 0; backfirePending = 0; window.__bfPush = 0; window.__bfApplied = 0; }
  playMs = 0; pieces = 0; hudLevel = 0; shakeX = 0; shakeY = 0; shakeVX = 0; shakeVY = 0; shakeTargetX = 0; shakeTargetY = 0; garbageJitterMag = 0; garbageJitterX = 0; garbageJitterY = 0; pieceUid = 0; // hudLevel=0 让下一次刷新强制重算“重力”显示
  gravityAcc = 0; lockAcc = 0; lockResets = 0; grounded = false; forceLock = false; forcedFall = false;
  clearInputState();
  clearing = null; spawnWait = null; spawnHold = false; cur = null; curSpawn = null; edgeBumpSide = null; over = false; paused = false; pausedByModal = false;
  clutchPending = false; hardDropLock = false; lastAutoLockAt = -1e9;
  clearUndo();
  bfEvalHide();
  if(soloBackfireMode() || soloNukeMode()) bfRunReset(); else bfRunClear();
  /* 单人反噬/核弹练习：开局往攻击条放 N 波待受攻击（默认 2 波 × 4 行）；不再预铺开局垃圾行 */
  if(soloBackfireMode() || soloNukeMode()){ try{ bfSoloInitPressure(); }catch(e){} }
  if(garbageTrainMode()){ try{ garbageTrainReset(); }catch(e){} }
  ensureQueue();
  if(spawnFirst === false){ cur = null; curSpawn = null; }
  else spawn(null, false);
}
let countdownTimer = 0, countdownActive = false, countdownToken = 0;
function trainingCountdownSkip(){ return trainingMode(); }
/* 训练场以外的模式（玩家页的马拉松 / 大师 / 人机对战，以及菜单里的混战）开局前 3-2-1。
   直接调 start() 的入口（自测脚本、实验室/挖掘页）不经过这里；重开现在也走这里。 */
function countdownEnabled(){
  try{
    if(!document.body || document.body.getAttribute("data-page") !== "player") return false;
    if(trainingCountdownSkip()) return false;
    return tune.mode === "marathon" || tune.mode === "master" || tune.mode === "versus";
  }catch(e){ return false; }
}
function countdownLabel(){
  if(masterMode()) return "大师模式";
  if(versusMode()) return (typeof window !== "undefined" && window.__melee) ? "混战" : "人机对战";
  return "马拉松";
}
function runCountdown(done, label, opts){
  opts = opts || {};
  if(countdownActive) return;
  countdownActive = true;
  const token = ++countdownToken;
  const text = label || countdownLabel();
  if(!opts.keepRunning){
    try{ if(running){ running = false; clearInputState(); } }catch(e){}
  }
  let n = 3;
  const tick = function(){
    if(token !== countdownToken) return;
    if(n > 0){
      try{ showOverlay(String(n), "准备开始 · " + text, "", "countdown"); }catch(e){}
      n--;
      countdownTimer = setTimeout(tick, 1000);
    } else {
      countdownActive = false;
      try{ hideOverlay(); }catch(e){}
      try{ done(); }catch(e){}
    }
  };
  tick();
}
/* 倒计时结束后的第一块（玩家侧）：与 startWithCountdown 完全同一套，混战也复用它。
   预输入（方向按住计入 DAS / 旋转 / 暂存）在这里结算；任何边界情况没出块就补一次，
   避免「第一块被吞」。 */
function spawnFirstAfterCountdown(){
  capHeldAtSpawn();
  const hasPre = pre.cwDown || pre.ccwDown || pre.holdDown;
  try{
    if(hasPre) spawnFirstWithPre();
    else spawn(null, false);
  }catch(e){}
  /* 防御：任何边界情况没出块时补第一块，避免“第一块被吞”。 */
  if(!cur && !over){ try{ spawn(null, false); }catch(e){} }
  countdownActive = false;
}
function startWithCountdown(){
  if(countdownActive) return;
  if(!countdownEnabled()){ start(); return; }
  /* 延迟出块：先 reset 出空场地 / HOLD / NEXT，但第一块留到倒计时结束再 spawn。
     倒计时期间输入照常接收（没有当前块，所以不会误操作）；结束后补出第一块。 */
  start(true);
  runCountdown(spawnFirstAfterCountdown, null, { keepRunning: true });
}
/* 倒计时结束的预输入结算：先出第一块；若预暂存则把它换进 HOLD、出下一块，
   预旋转作用在最终出场的块上。这样第一块一定会出现，不会被 resolvePreInput 的队列路径吞掉。 */
function spawnFirstWithPre(){
  const rotOn = preModeOf("rot") !== "off";
  const dir = rotOn ? preRotDir() : 0;
  const holdOn = pre.holdDown && preModeOf("hold") !== "off";
  clearPreInput();
  if(holdOn){
    spawn(null, false);
    if(cur) doHold();
    if(cur && dir) tryRotate(dir);
  } else {
    spawn(null, false, dir);
  }
}
/* 倒计时结束：把按住时间折算成 DAS 蓄力，最多算到 DAS 满；
   之后仍按正常 ARR 节奏移动，不会因为 3 秒倒计时一次性滑到底。 */
function capHeldAtSpawn(){
  const now = gameNow();
  const das = Math.max(0, Number(tune.das) || 0);
  for(const k of ["L", "R"]){
    const st = held[k];
    if(!st.down) continue;
    const charged = Math.min(Math.max(0, now - st.downAt), das);
    st.t = charged;
    st.downAt = now - charged;
    /* 已经蓄满的 DAS 对应“马上走第一格”，但不要让倒计时里的时间再折算成额外 ARR 位移：
       下一次 ARR 从出块这一帧之后重新算。 */
    st.next = Math.max(tune.das, charged + Math.max(tune.arr, 1));
    st.charged = false;
    st.blocked = false;
    st.dcdUntil = 0; st.dcdT = 0;
  }
}
try{ window.startWithCountdown = startWithCountdown; window.runCountdown = runCountdown; }catch(e){}
function start(deferSpawn){
  if(countdownTimer){ clearTimeout(countdownTimer); countdownTimer = 0; }
  countdownActive = false; countdownToken++;
  reset(!deferSpawn); running = true;
  layout();   // 换模式 / 首次开局后按当前模式（特别是有没有 versus 双场地）重新排版
  if(versusMode()){ vsLogBegin(); inLogReset(); }
  ensureAudio();
  bgmStateAcc = 0;
  syncBgm();  // 用户点「开始」= 一次手势，配乐的 AudioContext 在这里解锁
  hideOverlay();
  prevTs = 0; if(rafId) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(loop);
  updateHud();
}
/* 人机对战结算（用户 2026-12-12）：对比块数 + 规则预设对应的效率指标。
   攻/行 = 攻/块 × 2.5（回合制：领先 2 块 / 绝对回合制）；
   攻/分 = 攻击 / 本局有效分钟（PPS 控速）。vsActiveMs 由 tickBot 累计（暂停不计）。 */
function versusMetricValue(s, metric){
  if(metric === "minute"){
    const min = Math.max(1000, vsActiveMs) / 60000;   // 至少按 1 秒算，避免瞬间结束除出天文数字
    return s.atk / min;
  }
  return s.pieces > 0 ? (s.atk / s.pieces) * 2.5 : 0;
}
function versusResultText(){
  const info = versusPresetInfo();
  const p = vsStats.P, b = vsStats.B;
  const pv = versusMetricValue(p, info.metric), bv = versusMetricValue(b, info.metric);
  const tag = info.id === "pps" ? ("PPS " + versusPps().toFixed(1) + " 块/秒") : info.short;
  return tag + " · 块数 你 " + p.pieces + " · BOT " + b.pieces +
    "　" + info.metricName + " 你 " + pv.toFixed(2) + " · BOT " + bv.toFixed(2);
}
/* 人机对战结算：谁先顶死谁输 */
function finishVersus(playerWon){
  try{ (window.__endLog = window.__endLog || []).push({ t: Date.now(), playerWon: !!playerWon, pieces: pieces, lines: lines }); }catch(e){}
  if(over) return;
  vsResult = playerWon ? "玩家胜（BOT 被顶出）" : "玩家负（自己被顶出）";
  vsLogEvent("!", vsResult);
  botEndLearning(playerWon);
  over = true; running = false; cur = null;
  clearInputState();
  showOverlay(playerWon ? "你赢了" : "你输了",
    versusResultText() + (playerWon ? "　BOT 被顶出" : "　你的场地被顶出"),
    "再来一局", "resume");
  bgmEndMusic();
  updateHud();
  beep(playerWon ? 880 : 90, playerWon ? .22 : .35, playerWon ? "triangle" : "sawtooth", .06);
}
function finish(){
  if(over) return;
  /* 【挖掘挑战页 additive 钩子】顶出 / 放不下由页面自己结算（显示挖掘挑战结果卡） */
  if(typeof window !== "undefined" && window.__digActive && typeof window.__digOnFinish === "function"){
    over = true; running = false; cur = null;
    clearInputState();
    try{ window.__digOnFinish("topout"); }catch(e){}
    return;
  }
  if(versusMode()){ finishVersus(false); return; }
  over = true; running = false; cur = null;
  clearInputState();
  // 本地记录与最高分：马拉松 / 大师各自独立；练习 / 反噬 / 核弹不计入
  const master = masterMode();
  const ranked = !playerPracticeLike() && !soloBackfireMode() && !soloNukeMode();
  const bestNow = master ? bestMaster : best;
  const record = ranked && score > bestNow;
  if(record){
    if(master){ bestMaster = score; try{ localStorage.setItem(STORE_BEST_MASTER, String(bestMaster)); }catch(e){} }
    else { best = score; try{ localStorage.setItem(STORE_BEST, String(best)); }catch(e){} }
  }
  const pps = playMs > 0 ? pieces / (playMs / 1000) : 0;
  if(ranked) addRecord({ score:score, lines:lines, level:level, tspins:tspins, time:Math.round(playMs / 1000), at:Date.now() }, master ? "master" : "marathon");
  const levelText = master ? ("M" + Math.max(10, level - 10)) : level;
  showOverlay("本局结束",
    "得分 " + score + " · 消行 " + lines + " · 等级 " + levelText + " · T-Spin " + tspins + " 次" +
    " · 落块 " + pieces + " · 用时 " + fmtTime(playMs) + " · PPS " + pps.toFixed(2) +
    (record ? "　★ 新纪录" : "") +
    (ranked ? (master ? "　（大师模式 · 单独排行榜）" : "") :
      (garbageTrainMode() ? "　（垃圾训练不计入记录）" : (soloNukeMode() ? "　（核弹练习不计入记录）" : (soloBackfireMode() ? "　（反噬练习不计入记录）" : "　（练习模式不计入记录）")))), "再来一局", "resume");
  /* 单人反噬练习：本局结束 → 在场地遮罩上显示「本局表现评估卡」（含洞指标 / 评级 / 导出 JSON） */
  if(soloBackfireMode() || soloNukeMode()){ try{ bfEvalOpen(); }catch(e){ try{ console.warn("bfEvalOpen", e); }catch(_){} } }
  bgmEndMusic();
  updateHud();
  beep(90,.4,"sawtooth",.07);
}
function settleSoloRun(){
  if(over) return;
  if(!(soloBackfireMode() || soloNukeMode())) return;
  if(!running) return;
  /* 玩家主动结算：不再必须自己堆到顶；直接走 finish() → bfEvalOpen() 出评估卡 */
  finish();
}
function togglePause(){
  if(countdownActive || !running || over) return;
  paused = !paused;
  if(paused){
    clearInputState();
    showOverlay("已暂停", "按 " + keyName(keys.pause) + " 或 Esc 继续", "继续", "resume");
  } else hideOverlay();
  bgmPauseMusic(paused);
  updateHud();
}
/* 标准下落曲线：每格秒数 = (0.8 − (L−1)×0.007)^(L−1)
   1 级以上全部由公式直接算出，不查表：18 级约 1.48ms（≈11G），19 级公式值已快于 20G，
   因此统一 clamp 到 20G（MIN_FALL_MS）。重力用「时间累加器」下落，速度与帧率无关。 */
function speedMs(){
  if(endlessRules()) return Infinity; // 练习 / 对战：重力固定 0，不随等级变化
  if(masterMode()) return MIN_FALL_MS; // 大师模式固定 20G
  const lv = Math.max(1, level);
  const f = 0.8 - (lv - 1) * 0.007;
  const raw = Math.max(0.01, Math.pow(Math.max(0.05, f), lv - 1) * 1000);
  return Math.max(MIN_FALL_MS, raw); // 最高 20G（时间基：0.8333ms/格，帧率无关）
}
/* 1G = 每帧 1 格 = 16.67ms/格，用于显示 */
function speedG(){ return 16.6667 / speedMs(); }
/* 自然重力是否已经到 20G（马拉松 19 级起由 MIN_FALL_MS 封顶）。
   练习 / 对战没有自然重力，不算。20G 下直接落到支撑面，不再逐格显示下落过程。 */
function is20GGravity(){
  return !endlessRules() && speedMs() <= MIN_FALL_MS + 1e-9;
}
/* 重力文案：只有两种单位——1G 以上写 G（19 级起由 20G 上限封顶，统一 20G），
   1G 以下直接写每格毫秒数（早期等级写成 G 只有 0.0x，看不出差距）。 */
function gravityText(){
  if(endlessRules()) return "0G";
  const g = speedG();
  if(g >= 20) return "20G";
  if(g >= 1) return g.toFixed(2) + "G";
  return Math.round(speedMs()) + "ms/格";
}
/* 玩家按住软降时的 SDF 单格间隔（同样封顶 20G，不会比 MIN_FALL_MS 更快）。
   仅用于玩家侧软降 / 自然重力；BOT 的动作节拍统一由 botActionTickMs 决定，不再读这一份。 */
function softDropIntervalMs(){
  const softMs = Math.max(0, Number(tune.sdf) || 0);
  return Math.max(softMs, MIN_FALL_MS); // 软降不比 20G 快（0.8333ms/格封顶）
}
/* 玩家实际处于按住软降时，每格的生效间隔：0G 用 SDF；有重力时取重力与 SDF 中更快者。
   typeof 保护让离线沙箱只取纯函数时也能读默认 SDF 值。 */
function softFallIntervalMs(){
  const softIv = softDropIntervalMs();
  if(typeof endlessRules !== "function" || endlessRules()) return softIv;
  return Math.min(speedMs(), softIv);
}
/* 下落间隔：未软降时用重力间隔；软降时取两者中更快的那个。
   自然重力与按住软降共用 gravityAcc，不会各走一条计时器叠加。 */
function fallInterval(){
  const softIv = softDropIntervalMs();
  if(endlessRules()) return held.soft ? softIv : Infinity;
  const g = speedMs(); // 已经是 ≥ MIN_FALL_MS
  if(!held.soft) return g;
  return Math.min(g, softIv);
}

/* 软降「恢复可下落」的立即补落：
   按住软降时方块本来被挡住（grounded=true），一旦因为横移 / 旋转 / 局面变化
   重新出现下落空间，就立刻落下去，不等下一个 SDF 间隔。
   · 普通重力 / 软降：只补 1 格，之后按 SDF 计时；
   · 自然重力 20G：直接落到支撑面（不显示下落过程），再按 20G 的锁定逻辑处理。 */
function softDropCatchUp(){
  if(!cur || clearing) return false;
  const g20 = is20GGravity();
  if(!held.soft && !g20) return false;
  if(!grounded || !playerCanFall()) return false;
  if(g20){
    let n = 0;
    while(n++ < TOT && PLAYER_FIELD_ADAPTER.dropOne()){}
    gravityAcc = 0;
    softCatchUpFrame = true;
    grounded = !playerCanFall();
    return true;
  }
  const ok = PLAYER_FIELD_ADAPTER.dropOne();   // tryMove(0,1) + 软降计分
  if(ok){
    gravityAcc = 0;                            // 这一格算“补落”，下一格重新按 SDF
    softCatchUpFrame = true;                   // 本帧不再叠加 dt
    grounded = false;
  }
  return ok;
}
/* 一帧内的 DAS / ARR 横移 + 每格之后的软降补落 + 「按下那格被挡住」的补位。 */
function stepHorizontalMoves(){
  for(const k of ["L","R"]){
    const st = held[k];
    if(!st.down) continue;
    if(st.dcdUntil && gameNow() < st.dcdUntil) continue; // 跨块接续延迟：窗口内不移动、不续 ARR
    let guard = 0;
    while(held.active === k && !st.blocked && !forceLock && st.t >= st.next && guard++ < 30){
      if(!tryMove(k === "L" ? -1 : 1, 0)){ st.blocked = true; break; }
      st.tap = false;   // 已经移动过（按下那格也补上了），别在下面重复补
      if(tune.arr === 0) st.next = st.t;
      else st.next += Math.max(tune.arr, 1);
      /* 每横移一格都尝试补落：离开支撑面就立刻落 1 格，然后重新按 SDF 计时。
         补落后 grounded=false，后面的横移格不会再触发，不会一次掉好几格。 */
      softDropCatchUp();
    }
  }
  /* 按下那格被挡住的补位：局面一变（上一帧的下落 / 刚转的方向 / 左右移动）就补 1 格，
     不必等 DAS 充满。放在 DAS 之后：DAS 已经动过的一侧 tap 已在上面清掉。 */
  retryTapBuffer();
}
/* 当前块下方是否还有下落空间（等价于「悬空」）。 */
function playerCanFall(){
  return !!cur && !clearing && fits(cur.type, cur.rot, cur.x, cur.y + 1);
}

/* SECTION: loop */
/* ============================================================
   SECTION: 共享场地规则 —— 下落 + 锁定延迟
   ------------------------------------------------------------
   玩家场地和每一个 BOT 场地都调这一份实现，参数（下落间隔 / 锁定延迟）来自同一套
   模式规则（1v1 = 0G：Infinity、不自动锁定；混战 = 马拉松 1 级：1000ms/格 + 500ms）。
   场地只需提供：cur / gravAcc / lockAcc / grounded / dropOne() / canFall() / lockNow()。
   ============================================================ */
function fieldStepFall(f, dt, fallMs, lockMs){
  if(!f.cur) return;
  const iv = fallMs;
  if(!(iv > 0)) return;                       // 0 / 非法间隔：不推进
  // 积压最多留一个间隔（从重力切软降/反向时不会把攒的时间一次性补出来）
  f.gravAcc = Math.min(f.gravAcc, iv);
  f.gravAcc += dt;
  // 安全上限：按时间最多需要的步数（+2 容错），正常情况下不会触发
  const maxSteps = Math.max(1, Math.ceil(dt / iv) + 2);
  let steps = 0;
  while(f.gravAcc >= iv && steps < maxSteps){
    f.gravAcc -= iv;
    if(!f.dropOne()){ f.gravAcc = 0; break; } // 触底后清空积压，避免落地瞬间补跳
    steps++;
  }
  if(f.gravAcc >= iv && steps >= maxSteps) f.gravAcc = 0; // 异常积压：丢弃，避免下一帧爆发
  f.grounded = !f.canFall();
  if(f.grounded){
    f.gravAcc = 0;                            // 触地即重置重力计时
    f.lockAcc += dt;
    if(f.lockAcc >= lockMs) f.lockNow();      // 0G 时 lockMs = Infinity → 永不自动锁定
  }
  // 空中不强制清零 lockAcc：向上踢墙后落回原高度时保留旧计时（和原来一致）
}
/* ============================================================
   SECTION: 共享出块窗口（玩家 / BOT 共用）
   ------------------------------------------------------------
   顺序固定：消行动画 → 塌陷并进入 spawnWait → 窗口走完再看出块阻挡 → 出块。
   玩家与 BOT 都走这一份；消行后也必须等完整 spawnWait（不再玩家立即出块、BOT 多等 80ms）。
   适配器 f 提供：dead / clearing / clearAcc / spawnWait / spawnHold，以及
   collapseCleared()（只负责把满行塌陷并清 clearing/clearAcc）、
   spawnBlocked()（lead 领先≥2 / alt 非当前方）、spawnFromWindow()（玩家 resolvePreInput / BOT spawn）。
   返回 "dead" | "clearing" | "waiting" | "hold" | "idle"；非 idle 时调用方本帧不再跑重力/操作。
   ============================================================ */
function fieldStepSpawnWindow(f, dt, clearMs, spawnWaitMs){
  if(f.dead) return "dead";
  if(f.clearing){
    f.clearAcc += dt;
    if(f.clearAcc >= clearMs){ f.collapseCleared(); f.spawnWait = 0; }
    return "clearing";
  }
  if(f.spawnWait !== null){
    f.spawnWait += dt;
    if(f.spawnWait >= spawnWaitMs){
      f.spawnWait = null;
      if(f.spawnBlocked()) f.spawnHold = true;
      else f.spawnFromWindow();
    }
    return "waiting";
  }
  if(f.spawnHold){
    if(!f.spawnBlocked()){ f.spawnHold = false; f.spawnFromWindow(); }
    return "hold";
  }
  return "idle";
}
/* 玩家场地的适配器：把引擎的全局状态包成 fieldStepFall 需要的接口 */
const PLAYER_FIELD_ADAPTER = {
  get cur(){ return cur; },
  get clearing(){ return clearing; },
  get gravAcc(){ return gravityAcc; },
  set gravAcc(v){ gravityAcc = v; },
  get lockAcc(){ return lockAcc; },
  set lockAcc(v){ lockAcc = v; },
  get grounded(){ return grounded; },
  set grounded(v){ grounded = v; },
  get lastAction(){ return lastAction; },
  set lastAction(v){ lastAction = v; },
  get lastKick(){ return lastKick; },
  set lastKick(v){ lastKick = v; },
  get lockResets(){ return lockResets; },
  set lockResets(v){ lockResets = v; },
  get lockFloorRow(){ return lockFloorRow; },
  set lockFloorRow(v){ lockFloorRow = v; },
  get forcedFall(){ return forcedFall; },
  set forcedFall(v){ forcedFall = v; },
  get forceLock(){ return forceLock; },
  set forceLock(v){ forceLock = v; },
  get clearAcc(){ return clearAcc; },
  set clearAcc(v){ clearAcc = v; },
  get spawnWait(){ return spawnWait; },
  set spawnWait(v){ spawnWait = v; },
  get spawnHold(){ return spawnHold; },
  set spawnHold(v){ spawnHold = v; },
  collapseCleared: function(){ collapseRows(); clearing = null; clearAcc = 0; },
  spawnBlocked: function(){ return turnSpawnBlockedFor("P", pieces, BotField.pieces); },
  spawnFromWindow: function(){ resolvePreInput(); },
  fits: function(type, rot, x, y){ return fits(type, rot, x, y); },
  /* 以下三个钩子只处理玩家输入层（撞墙暂停 / 强制下压时释放），不改变共享规则。 */
  afterHorizontalMove: function(){ releaseWallBlock(); },
  afterForcedRefill: function(){ releaseWallBlock(); },
  onForcedStep: function(){ releaseWallBlock(); },
  dropOne: function(){
    if(!tryMove(0, 1)) return false;
    if(held.soft) score += 1;
    return true;
  },
  canFall: function(){ return !!cur && fits(cur.type, cur.rot, cur.x, cur.y + 1); },
  lockNow: function(){ lockPiece(); }
};
function loop(ts){
  rafId = requestAnimationFrame(loop);
  if(!prevTs) prevTs = ts;
  let dt = ts - prevTs; prevTs = ts;
  if(dt > 100) dt = 100;
  /* 精确战斗时钟心跳：正常帧累计真实活动时间；暂停/倒计时等 inactive 帧重置锚点。 */
  if(versusMode()) versusClockSync(gameNow());
  /* 倒计时：本局已经 reset / spawn，场地按开局状态正常画出来；
     只冻结物理与输入结算，不盖黑整块场地。 */
  if(countdownActive){
    updateHud();
    draw(); drawMini();
    return;
  }
  // 横移计时按真实按键时刻刷新（见 updateHeldClock），不受这一帧 dt 的影响
  updateHeldClock();
  if(dt > 40) ilog("!!STALL", "本帧 dt=" + dt.toFixed(0) + "ms（主线程被卡；横移按真实按住时长算，不受影响）");
  inLogFrameTick();
  updateShake(dt);
  /* 【挖掘挑战页 additive 钩子】BOT 实时试做：玩家结算/暂停后仍要让右侧 BOT 继续演示 */
  const digBotLive = versusMode() && typeof window !== "undefined" && window.__digBotLive && !window.__digBotDone;
  /* 同帧顺序改为「先 A（玩家/左侧）后 B（右侧 BOT）」：和模拟器 tools/sim/lib.mjs 的 runGame 一致。
     以前 loop 里 BOT 先 tick，双方同帧都锁块时「谁先吃/发垃圾、谁先抽缺口列」会和模拟器相反。
     实现：把 tickBot 挪到玩家物理结算之后（frameEnd），所有提前 return 的分支也要先 tick 再画。 */
  const frameEnd = function(){
    if(versusMode()) tickBot(dt);
    updateHud();
    draw(); drawMini();
  };
  if(!running || paused || over){
    if(versusMode() && digBotLive) tickBot(dt);
    draw(); drawMini(); return;
  }
  if(forceLock){
    forceLock = false;
    if(cur && !clearing) lockPiece(); // 重置额度耗尽且无法下移：原地锁定
    frameEnd(); return;
  }
  playMs += dt;
  bgmTick(dt);
  clearInfoMs += dt; botClearInfoMs += dt; updateClearFade(); // 消行信息：常显 1 秒后开始淡出

  // 锁定后 → 下一块出现前的窗口：有消行时窗口 = 消行动画时长，无消行时为短暂出块间隔；
  // 窗口内按住旋转 / 暂存即武装预输入；横移不充能（见下），窗口结束仍按住才结算触发。
  // 回合制 1v1：窗口走完但本侧领先 2 块 → 进 spawnHold，只等对手追平；追平当帧立即出块
  // （不重走出块间隔、也不是每 80ms 重试一次）。
  if(clearing || spawnWait !== null || spawnHold){
    /* 与 BOT F.update 共用 fieldStepSpawnWindow：消行塌陷后同样走完整 spawnWait，
       窗口到点再按 lead/alt 判定 spawnHold 或 resolvePreInput（预输入结算）。
       窗口期不需要累积输入：updateHeldClock 每帧按真实按键时刻重算横移充能。 */
    fieldStepSpawnWindow(PLAYER_FIELD_ADAPTER, dt, clearDelayMs(), Math.max(0, Number(tune.spawnWait) || 0));
    frameEnd(); return;
  }
  if(!cur){ forcedFall = false; frameEnd(); return; }

  // 重置额度用尽后的强制下落：按最高重力一帧最多 20 格，逐格做碰撞检测、不穿模；
  // 只下压到「重置高度以下最近的一行」为止，落到那里就刷新重置次数与重置高度；
  // 一格都下不去（正下方已被占据）才原地立即锁定。
  /* 与 BOT F.update 共用 fieldStepForcedFall：一帧最多 MAX_FALL 格；
     本帧到上限且仍需继续才提前结束，落到新最低或转入 forceLock 则照常走完本帧。 */
  if(fieldStepForcedFall(PLAYER_FIELD_ADAPTER, lockDelayMs())){ frameEnd(); return; }

  // DAS / ARR 横移：左右各自独立充能，仅最后按下且仍按住的一侧执行移动
  softCatchUpFrame = false;
  stepHorizontalMoves();
  // 没有发生横移、但局面变化（旋转等）腾出空间时，也要尝试补落
  softDropCatchUp();
  if(is20GGravity()){
    /* 20G：直接落到支撑面，不显示逐格下落过程；落地后按锁定延迟计时。 */
    let n = 0;
    while(n++ < TOT && PLAYER_FIELD_ADAPTER.dropOne()){}
    gravityAcc = 0;
    grounded = !playerCanFall();
    if(grounded){
      lockAcc += dt;
      if(lockAcc >= lockDelayMs()) lockPiece();
    }
  } else {
    // 下落：重力与软降共用同一条时间累加通道，软降时取两者中更快的那个。
    // 关键：iv 已经保证 ≥ MIN_FALL_MS（20G = 0.8333ms/格），所以**不需要按帧限步**：
    // 每帧最多下落 dt/iv 格（30fps 40 格、60fps 20 格、120fps 10 格…），
    // 格/秒恒定 = 1200（20G 时），帧率高低不再影响实际速度；低帧率也不会变慢。
    // 每一格都单独走 tryMove 的碰撞检测，所以一帧补多格也不会穿模。
    fieldStepFall(PLAYER_FIELD_ADAPTER, softCatchUpFrame ? 0 : dt, fallInterval(), lockDelayMs());
  }
  // 空中不强制清零 lockAcc：向上踢墙后落回原高度时保留旧计时，
  // 只有落到新的最低行（上面的 fall 分支）才会重置。
  frameEnd();
}
/* 消行会把一块四连方从中间截断。塌陷前先按“4 邻接连通块”给剩下的小块重新编号，
   这样被截断的两半在塌陷后即使重新贴在一起，也会因为编号不同而画出接缝 —— 视觉上是断开的。 */
function splitPiecesOnClear(clearSet){
  const old = [];
  for(let r=0;r<TOT;r++){
    const row = [];
    for(let c=0;c<COLS;c++){ const b = board[r][c]; row.push(b ? b.id : 0); }
    old.push(row);
  }
  const seen = {};
  for(let r=0;r<TOT;r++){
    if(clearSet[r]) continue;
    for(let c=0;c<COLS;c++){
      const src = old[r][c];
      if(!src || seen[r + "," + c]) continue;
      const newId = ++pieceUid;
      const stack = [[r, c]];
      seen[r + "," + c] = 1;
      while(stack.length){
        const q = stack.pop(), rr = q[0], cc = q[1];
        board[rr][cc].id = newId;
        const nbr = [[rr + 1, cc], [rr - 1, cc], [rr, cc + 1], [rr, cc - 1]];
        for(const n of nbr){
          const nr = n[0], nc = n[1];
          if(nr < 0 || nr >= TOT || nc < 0 || nc >= COLS) continue;
          if(clearSet[nr] || seen[nr + "," + nc]) continue;
          if(old[nr][nc] !== src) continue;
          seen[nr + "," + nc] = 1;
          stack.push([nr, nc]);
        }
      }
    }
  }
}
function collapseRows(){
  const set = {}; for(const r of clearing) set[r] = 1;
  splitPiecesOnClear(set);
  const keep = [];
  for(let r=0;r<TOT;r++) if(!set[r]) keep.push(board[r]);
  while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
  board = keep;
}

/* SECTION: drawing */
const cvBoard = document.getElementById("board");
const ctxB = cvBoard.getContext("2d");
const cvHold = document.getElementById("cvHold");
const cvNext = document.getElementById("cvNext");
const boardWrapEl = document.getElementById("boardWrap");
/* 设备像素精确渲染的关键量（详见 layout / sizeFieldCanvas）：
     cellDev = 一个格子的设备像素尺寸（偶数；偶数保证 VIS_ROWS=20.5 行也是整数设备像素）；
     cell    = cellDev / dpr（CSS px，通常带小数，布局 / 文字仍按它算）；
     px(n)   = round(n*cell*dpr) = round(n*cellDev) = n*cellDev，所有格子坐标都是整数设备像素。
   于是：位图宽 = cellDev*COLS、位图高 = cellDev*20.5 都是整数；CSS 尺寸 = 位图/dpr（可带小数），
   浏览器按 1:1 采样，网格线 / 方块边缘正好落在设备像素上，不再被整块缩放。 */
let cell = 26, cellDev = 26, miniCell = 26, dpr = 1, miniSig = "", nextSlots = 5, nextHorizontal = false;
/* 把场地元素（wrap）吸附到设备像素：内容盒左上角常落在 77.5 CSS px 这类半像素位置，
   会把网格线 / 方块边缘抗锯齿成两行灰边。FIELD_SNAP 记录施加的亚像素布局偏移
   （position:relative + left/top，见 snapFieldWraps；不用 transform，避免合成层重采样）。 */
const FIELD_SNAP = { player: { x: 0, y: 0 }, bot: { x: 0, y: 0 } };
/* 读画布边框宽度（CSS px）。#board 现在是 border:0，这里保留通用逻辑以兼容模板改动。 */
function canvasBorderBox(cv){
  try{
    const cs = getComputedStyle(cv);
    return {
      l: parseFloat(cs.borderLeftWidth) || 0, r: parseFloat(cs.borderRightWidth) || 0,
      t: parseFloat(cs.borderTopWidth) || 0, b: parseFloat(cs.borderBottomWidth) || 0
    };
  }catch(e){ return { l: 0, r: 0, t: 0, b: 0 }; }
}

const SIDE_PAD = 20, STAGE_GAP = 12;
let sideCols = [];

function layout(){
  const stage = document.querySelector(".stage");
  const cs = getComputedStyle(stage);
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const availW = stage.clientWidth - padX, availH = stage.clientHeight - padY;
  if(availW < 120 || availH < 160) return;
  dpr = Math.min(3, window.devicePixelRatio || 1);
  if(!sideCols.length) sideCols = Array.prototype.slice.call(document.querySelectorAll(".col.side"));
  // 手机竖屏用 grid（两侧卡片并排在地盘上方），桌面用 flex 横排；两者都按“紧凑模式”算棋盘
  const vertical = cs.flexDirection === "column" || cs.display === "grid";
  let cellW, cellH;
  // 超屏视野：备用显示方案的纵向预算
  //  · 预留模式（overflowReserve=true）：把 OVER_ROWS 行也算进预算，场地缩小、顶部条带占布局内空间；
  //  · 默认外侧模式：预算保持原来的 VIS_ROWS（20.5 行），尺寸 / 位置与没有超屏视野时完全一致，
  //    缓冲行方块由 position:fixed 的 overlay 画到场地画布之外，不参与布局。
  const ovRows = overflowReserveOn() ? OVER_ROWS : 0;

  if(meleeMode()){
    /* 3~8 人混战：你自己的场地必须和单人时一样大（同样的宽度预算 + 满高），
       其余玩家排在右侧网格里（尺寸由页面 melee.js 按剩余空间算）。 */
    nextSlots = 5; nextHorizontal = false;
    const cols = COLS + 8;            // 一块场地 + 左右各 4.5 格预览（和单人同一套预算）
    const barPad = 22;                // 你的攻击条（对战里两块共 44，这里只有你一条）
    cellW = Math.floor((availW - 2 * SIDE_PAD - 2 * STAGE_GAP - barPad) / cols);
    cellH = Math.floor((availH - 8) / (VIS_ROWS + ovRows));
  } else if(vertical){
    // 紧凑模式：预览压成小尺寸并横排，量完高度再决定场地格子
    miniCell = 13; nextHorizontal = true;
    nextSlots = availW >= 345 ? 4 : (availW >= 290 ? 3 : 2); // 按宽度决定横排预览个数
    for(const c of sideCols) c.style.width = "";
    drawMini(true);
    // 两列预览并排，占一行；取较高的一列，别把两列高度相加
    const sideH = sideCols.reduce(function(a, c){ return Math.max(a, c.offsetHeight); }, 0) + 8;
    cellW = Math.floor(availW / COLS); // 窄屏下 BOT 场地会被隐藏，按一块场地算
    cellH = Math.floor((availH - sideH - 8) / (VIS_ROWS + ovRows));
  } else {
    // 宽屏：场地 10 格 + 左右各 4 格预览，一并参与横向宽度分配，预览与场地格子等大
    nextSlots = 5; nextHorizontal = false;
    // 宽屏：场地 + 左右各 4 格预览一起参与宽度分配；对战时再多一块 BOT 场地与一个栏间距
    const vs = versusMode();
    const gaps = vs ? 3 : 2;
    // 侧栏宽度 = cell*4 + SIDE_PAD；对战有 4 个侧栏（玩家 HOLD/NEXT + BOT HOLD/NEXT）
    const cols = vs ? COLS * 2 + 16 : COLS + 8;
    const pads = vs ? 4 : 2;
    // 攻击条预留：对战两块场地各 14px；单人反噬练习只有玩家侧一条（#boardWrap padding-left:14px）
    const barPad = vs ? 44 : ((soloBackfireMode() || soloNukeMode()) ? 14 : 0);
    cellW = Math.floor((availW - pads * SIDE_PAD - gaps * STAGE_GAP - barPad) / cols);
    cellH = Math.floor((availH - 8) / (VIS_ROWS + ovRows));
  }
  /* ---------- 设备像素精确的场地尺寸 ----------
     旧做法：CSS 宽高 = cell*COLS / cell*VIS_ROWS（VIS_ROWS=20.5 → 高度常带 .5），
     位图宽高 = round(x*dpr) 只能取整 → CSS/dpr 与位图尺寸对不上，浏览器把整块 canvas
     轻微缩放（例如 881.5 CSS vs 882 位图），场地内部网格不再是整数设备像素。
     现在先选「偶数设备格宽」cellDev，再由它反推 CSS 尺寸（允许小数），保证位图尺寸
     与 CSS*dpr 严格相等。 */
  const fitCss = Math.max(8, Math.min(cellW, cellH));
  const maxCellDev = Math.max(2, Math.floor(Math.min(cellW, cellH) * dpr)); // 不超宽度 / 高度预算
  let dev = 2 * Math.max(1, Math.round(fitCss * dpr / 2));
  while(dev > 2 && dev > maxCellDev) dev -= 2;
  cellDev = dev;
  cell = cellDev / dpr;
  miniCell = vertical ? 13 : cell;
  botMiniSig = "";   // 尺寸变了必须让 BOT 侧 HOLD/NEXT 重新初始化画布
  for(const c of sideCols) c.style.width = vertical ? "" : (cell * 4 + SIDE_PAD) + "px";
  FIELD_TOP_ROW = fieldTopRowNow();   // 普通 19.5 / 预留模式 18（画布顶部对应的矩阵行）
  sizeFieldCanvas(cvBoard);
  const cvBot = el("botBoard");
  if(cvBot && !meleeMode()) sizeFieldCanvas(cvBot);
  layoutOverflow();
  snapFieldWraps();  // 场地（含所有 overlay）整体吸附到整数设备像素
  drawMini(true);
  draw();
  alignOverlayToField();   // 暂停/结算遮罩始终贴住场地（不是 wrap 的留白区域）
  bfEvalAlign();           // 单人反噬练习的评估卡同样贴住场地（卡未显示时不做任何事）
  /* 混战：你的场地尺寸定下来之后，其余玩家的面板按剩余空间重排 */
  if(meleeMode() && typeof window !== "undefined" && typeof window.__meleeRelayout === "function"){
    try{ window.__meleeRelayout(); }catch(e){}
  }
}
/* 场地画布 = 设备像素精确：位图 = cellDev*COLS × cellDev*VIS_ROWS（都是整数），
   CSS 尺寸 = 位图/dpr（可带小数），并解除 max-width / max-height 造成的二次缩放。 */
/* 场地（主画布）实际显示的总行数：普通 20.5 行；预留超屏模式 22 行（20.5 + 1.5 行缓冲）。
   画布顶部对应的矩阵行坐标 = TOT - fieldRows（普通 19.5、预留 18）。 */
let FIELD_TOP_ROW = 19.5;
function fieldRowsNow(){ return overflowReserveOn() ? (VIS_ROWS + OVER_ROWS) : VIS_ROWS; }function fieldTopRowNow(){ return TOT - fieldRowsNow(); }
/* ============================================================
   SECTION: 单块场地绘制区（场地只有 20.5 行，场地外的内容画在同一张画布的透明区域）
   ------------------------------------------------------------
   以前「场地上方」是第二块画布（#overflowOut / #gpTopOverlay）：两块画布各自裁切，
   接缝处容易出现半格错位 / 断线，移植到别的渲染后端也要维护两套坐标。
   现在照攻击条的做法：只有一块场地画布，绝对定位、底边贴场地底边、向上溢出到屏幕最上方。
   · 场地那 20.5 行是实心板（深色底 + 网格 + 顶部高亮），大小 / 位置与旧版完全一致；
     外观（底色 + 1px 边框 / 阴影）挂在 #boardBox 上，所以「板子」永远只有 20.5 行。
   · 画布向上溢出的部分是**透明**的：只有地形 / 当前块 / 幽灵 / 垃圾抬升预览 / 生成位 ❌
     画出去，可以一直画到屏幕顶边、盖在顶栏上面（画布 pointer-events:none，顶栏按钮仍可点）。

   DOM：wrap → div#boardBox（只占场地 20.5 行，负责布局 / 场地外观 / 场地区域几何）
                     └ canvas#board（绝对定位 bottom:0，位图 = 场地 + 上方 N 设备像素）
   N = 场地顶到屏幕最上方的距离（最多 20 行）；关闭「超屏视野」或预留模式时 N=0。 */
const FIELD_UP_ROWS = { player: 0, bot: 0 };   // 本次布局：画布在场地顶上方多画几行
const FIELD_UP_DEV = { player: 0, bot: 0 };    // 对应设备像素 = cellDev * rows
function fieldSideKey(side){ return side === "bot" ? "bot" : "player"; }
function fieldBoxFor(side){
  const id = side === "bot" ? "botBox" : "boardBox";
  return document.getElementById(id);
}
/* 场地画布外面套一个「只占场地大小」的盒子：画布绝对定位到底边，
   盒子负责布局（wrap 的 flex 居中 / 尺寸）和「场地矩形」几何（遮罩 / 评估卡对齐用）。
   ★ 场地外观（深色底 + 1px 边框 / 阴影）放在盒子上，画布本身透明：
     这样场地**只有 20.5 行**是「实心板」，画布向上溢出的那一段完全透明，
     只有地形 / 当前块 / 幽灵 / 预览线 / ❌ 画出去——不会变成一块更高的黑色板子。 */
function ensureFieldBox(cv){
  if(!cv) return null;
  const id = (cv.id === "botBoard") ? "botBox" : "boardBox";
  let box = document.getElementById(id);
  if(box && cv.parentElement === box) return box;
  const parent = cv.parentElement;
  if(!parent) return null;
  if(!box){
    box = document.createElement("div");
    box.id = id;
    box.className = "board-box";
    box.style.cssText = "position:relative;display:block;flex:0 0 auto;min-width:0;background:transparent;";
    parent.insertBefore(box, cv);
  }
  if(cv.parentElement !== box) box.appendChild(cv);
  /* 底边贴盒子底边：盒子 = 场地 20.5 行，画布向上溢出到场地顶上方。 */
  cv.style.position = "absolute";
  cv.style.left = "0";
  cv.style.bottom = "0";
  cv.style.top = "auto";
  /* 场地外观从画布搬到盒子：画布（含向上溢出的透明区域）不再有底色 / 外框 / 阴影。
     画布也不再接收指针事件：上方溢出的部分可以盖在顶栏按钮上，但不能挡住点击。 */
  if(box.dataset.frameInit !== "1"){
    box.dataset.frameInit = "1";
    try{
      const cs = getComputedStyle(cv);
      if(cs){
        box.style.background = cs.backgroundColor;
        if(cs.boxShadow && cs.boxShadow !== "none") box.style.boxShadow = cs.boxShadow;
        if(cs.borderRadius && cs.borderRadius !== "0px") box.style.borderRadius = cs.borderRadius;
      }
    }catch(e){}
    cv.style.background = "transparent";
    cv.style.boxShadow = "none";
    cv.style.pointerEvents = "none";
  }
  return box;
}
/* 场地顶上方还能画多高（设备像素）：一直算到屏幕最上方（y=0），最多矩阵顶 20 行。
   只在「超屏视野」开启且非预留模式时使用；预留模式把缓冲行算进场地布局（22 行），不再向上溢出。
   不要求整行：空间可能只有半行多一点，按实际设备像素取（场地顶仍然逐像素对齐）。 */
function fieldUpDevNow(box){
  if(!box || !overflowViewOn() || overflowReserveOn()) return 0;
  const wrap = box.parentElement;
  if(!wrap) return 0;
  let cs;
  try{ cs = getComputedStyle(wrap); }catch(e){ return 0; }
  if(!cs || cs.display === "none") return 0;
  const br = box.getBoundingClientRect();
  if(!(br.height > 2)) return 0;
  const spaceDev = Math.round(br.top * dpr);       // 场地顶 → 屏幕最上方
  if(!(spaceDev > 2)) return 0;
  return Math.max(0, Math.min(Math.round(20 * cellDev), spaceDev));
}
/* 场地画布 = 设备像素精确：位图 = cellDev*COLS × cellDev*场地行数 + 上方行数（都是整数），
   CSS 尺寸 = 位图/dpr（可带小数），并解除 max-width / max-height 造成的二次缩放。 */
function sizeFieldCanvas(cv){
  if(!cv) return;
  const side = fieldSideKey(cv.id === "botBoard" ? "bot" : "player");
  const box = ensureFieldBox(cv);
  const wDev = cellDev * COLS, fieldHDev = cellDev * fieldRowsNow();
  /* 1) 先摆好布局盒（画布不参与布局，尺寸变化不会移动场地） */
  if(box){
    box.style.width = (wDev / dpr) + "px";
    box.style.height = (fieldHDev / dpr) + "px";
  }
  /* 2) 量场地顶上方剩余空间 → 画布向上多画这么多设备像素 */
  const upDev = fieldUpDevNow(box);
  FIELD_UP_DEV[side] = upDev;
  FIELD_UP_ROWS[side] = upDev / cellDev;
  const hDev = fieldHDev + upDev;
  if(cv.width !== wDev) cv.width = wDev;
  if(cv.height !== hDev) cv.height = hDev;
  const b = canvasBorderBox(cv);   // #board 现在 border:0；保留补偿逻辑以兼容旧样式
  cv.style.width = (wDev / dpr + b.l + b.r) + "px";
  cv.style.height = (hDev / dpr + b.t + b.b) + "px";
  cv.style.maxWidth = "none";
  cv.style.maxHeight = "none";
}
function fieldWrapFor(side){ return document.getElementById(side === "bot" ? "botWrap" : "boardWrap"); }
function fieldCanvasFor(side){ return side === "bot" ? el("botBoard") : cvBoard; }
/* 把场地元素整体吸附到设备像素网格。
   ★ 实现要点（实测数据见 _debug/pixel-align/pixel-align-report.md）：
     用 transform: translate3d(小数 px) 把 wrap 位移到「布局位置正好是整数设备像素」会
     让整个 wrap 变成合成层，浏览器在 dpr=1.25 时按 0.5 设备像素做双线性重采样 →
     画布内容反而变糊（1px 网格线被摊成 2 列灰边）。而 Chrome 绘制 canvas 时本身会把
     目标矩形 snap 到最近的整数设备像素；只要让 canvas 的「布局位置」落在整数设备像素附近
     （误差 ≤0.5），它就按 1:1 采样绘制，网格 / 方块边缘天然清晰。
     所以这里改用 position:relative + left/top 的亚像素布局偏移（不走合成层），
     把场地内容盒左上角的「布局坐标 × dpr」吸附到最近整数；屏幕震动仍用 transform（只玩家侧）。
   FIELD_SNAP 记录这次施加的 CSS 偏移，便于自检 / 报告。 */
function snapFieldWraps(){
  for(const side of ["player", "bot"]){
    const snap = FIELD_SNAP[side], wrap = fieldWrapFor(side), cv = fieldCanvasFor(side);
    snap.x = 0; snap.y = 0;
    if(!wrap || !cv) continue;
    if(getComputedStyle(wrap).display === "none"){ wrap.style.left = ""; wrap.style.top = ""; continue; }
    /* 对齐的基准是「场地盒子」（画布底边 = 盒子底边，但画布向上溢出到场地顶上方，
       画布自己的 top 不是场地顶）。 */
    const anchor = fieldBoxFor(side) || cv;
    /* 先清掉上一轮的偏移 / 震动 transform，量到的才是真正的布局位置 */
    wrap.style.transform = "";
    wrap.style.left = "";
    wrap.style.top = "";
    let shiftX = 0, shiftY = 0;
    for(let pass = 0; pass < 2; pass++){
      const rect = anchor.getBoundingClientRect();
      if(!(rect.width > 2) || !(rect.height > 2)){ shiftX = 0; shiftY = 0; break; }
      const b = canvasBorderBox(anchor);
      const left = rect.left + b.l, top = rect.top + b.t;
      const dx = Math.round(left * dpr) / dpr - left;
      const dy = Math.round(top * dpr) / dpr - top;
      if(Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) break;
      shiftX += dx; shiftY += dy;
      wrap.style.left = shiftX.toFixed(4) + "px";
      wrap.style.top = shiftY.toFixed(4) + "px";
    }
    if(Math.abs(shiftX) < 1e-4 && Math.abs(shiftY) < 1e-4){ wrap.style.left = ""; wrap.style.top = ""; shiftX = 0; shiftY = 0; }
    snap.x = shiftX; snap.y = shiftY;
  }
  applyFieldTransform(0, 0);
}
/* 每帧写 wrap 的 transform：只用于屏幕震动（玩家侧）。没有震动时清空 transform，
   避免 wrap 变成合成层导致 canvas 被重采样（吸附偏移已用 position:relative 实现）。 */
function applyFieldTransform(sx, sy){
  /* 振动偏移也吸附到整数设备像素：layout 已由 snapFieldWraps 对齐，这里取整后
     1:1 采样，避免小数 translate3d 在 dpr=1.25 时把画面重采样成灰边。 */
  const ax = Math.round(sx * dpr) / dpr;
  const ay = Math.round(sy * dpr) / dpr;
  const v = (Math.abs(ax) < 1e-4 && Math.abs(ay) < 1e-4)
    ? "" : ("translate3d(" + ax + "px," + ay + "px,0)");
  if(boardWrapEl && boardWrapEl.style.transform !== v) boardWrapEl.style.transform = v;
  const bw = el("botWrap");
  if(bw && bw.style.transform) bw.style.transform = "";
}
function px(n){ return Math.round(n * dpr); }
/* SECTION: 超屏视野（overflow view）
   在主场地可见区（VIS_ROWS = 20.5 行）上方显示缓冲视野里的方块：
   已锁方块（含垃圾格 G）与处于高位的当前块。只影响绘制 / 布局，
   碰撞、计分、BOT 决策等游戏逻辑仍然只用原来的 10×40 矩阵。

   单块绘制区（见上面的 sizeFieldCanvas）：只有一块场地画布，场地那 20.5 行是实心板
   （外观在 #boardBox 上），画布向上溢出到屏幕最上方的那一段是**透明**的。
   照攻击条的做法绝对定位、底边贴场地底边。可见场地尺寸 / 位置完全不变。
   两套模式：
   ① 默认（overflowReserve=false）：画布向上多画 FIELD_UP_DEV 设备像素（场地顶到屏幕顶，最多 20 行）；
      地形 / 当前块 / 阴影块 / 垃圾抬升预览 / 生成位 ❌ 画在透明区域里，可以盖在顶栏上面。
   ② overflowReserve === true（可选开关，默认关，仅在超屏视野开启时生效）：
      把 OVER_ROWS 行算进场地布局（22 行单画布），cell 按 22 行预算取小，不再向上溢出。
   两种模式的坐标映射一致：场地顶在画布 y = FIELD_UP_DEV[side]，
   y(r) = 场地顶 + (r - FIELD_TOP_ROW) * cell；r < FIELD_TOP_ROW 的缓冲行落在画布上方。 */
/* 旧的「第二块画布」方案已删除：缓冲行 / 高亮 / 垃圾预览 / 生成位 ❌ 全部画在场地画布上（见 sizeFieldCanvas）。 */
function ensureOverflowCanvases(){
  /* 旧方案的两块 overlay（#overflowBoard 预留条带 / #overflowOut 外侧悬空）已废弃：
     现在缓冲行直接画在场地画布上方（单块绘制区，见 sizeFieldCanvas）。
     这里只负责把旧版本留下的元素清掉，避免它们叠在新画布上。 */
  removeLegacyOverlayCanvases();
}
function removeLegacyOverlayCanvases(){
  for(const id of ["overflowBoard", "overflowBot", "overflowOut", "overflowOutBot", "gpTopOverlay", "gpTopOverlayBot"]){
    const e = document.getElementById(id);
    if(e && e.parentNode) e.parentNode.removeChild(e);
  }
}
function botWrapVisible(){
  const w = el("botWrap");
  return !!w && getComputedStyle(w).display !== "none";
}
/* 预留模式的流内条带：内容位图 = cellDev*COLS × cellDev*OVER_ROWS（整数设备像素），
   CSS 尺寸 = 位图/dpr；它与场地画布同宽、同一设备像素网格，条带内容底边正好接场地内容顶边。 */
/* 布局后调用：清理旧版 overlay 元素（现在不需要第二块画布）。 */
function layoutOverflow(){
  removeLegacyOverlayCanvases();
}
/* ---------- overlay 与场地共用的设备像素网格 ----------
   把「场地画布内容盒」的几何一次算清（CSS / 设备像素都给）。超屏视野的外侧 overlay、
   垃圾行抬升预览 / 生成位 ❌ 的顶部 overlay 全部用它，保证与场地逐像素对齐：
     · 横向：overlay 位图宽 = 场地画布位图宽（= cellDev*COLS），列坐标直接 c*cellDev，
       不再用「实测列宽 × dpr 反推」；
     · 纵向：overlay 底边 = 场地内容盒顶边（整数设备像素），overlay 里行 r 的顶边
       = H + (r-19.5)*cellDev；
     · 位置写成「目标设备像素 / dpr」的 CSS 值，和场地共用同一设备像素网格。 */
function drawOverflowLeft(){
  /* 已并入主画布：缓冲行由 FieldView.drawStack 直接画（见 sizeFieldCanvas / metrics.upRows）。 */
}
function drawOverflowBot(){
  /* 同上。 */
}
/* ============================================================
   SECTION: 统一场地渲染（FieldView）
   ------------------------------------------------------------
   「一块场地」= 棋盘 + HOLD + NEXT。玩家侧、BOT 侧、以及 3~8 人混战里
   每个对手的场地都只走这一份实现 —— 以后改场地视觉（配色 / 网格 / 幽灵 /
   消行闪白 / 预览排布）只改这里，不再出现「加一个玩家要改好几处绘制」。
   · 尺寸与像素口径由调用方传入 metrics（cell / dpr / fieldTopRow），
     所以同一份代码既能画主场地（cell 由 layout() 决定），也能画混战里的小场地；
   · 主题（顶部高亮 / 描边 / 网格色）由 theme 决定；
   · 页面特有的叠加（超屏视野、垃圾抬升预览、生成位预警、暂停遮罩）留在调用处，
     需要插在「静止块 + 消行闪白」与「当前块」之间的用 opts.between 回调。
   ============================================================ */
const FIELD_THEMES = {
  player: {
    tint: [[0, "rgba(46,230,246,.13)"], [0.55, "rgba(46,230,246,.10)"], [1, "rgba(46,230,246,.07)"]],
    hair: "rgba(46,230,246,.22)",
    grid: "rgba(120,140,200,.10)"
  },
  bot: {
    tint: [[0, "rgba(255,110,150,.10)"], [1, "rgba(255,110,150,.04)"]],
    hair: "rgba(255,110,150,.22)",
    grid: "rgba(120,140,200,.10)"
  }
};
const FieldView = (function(){
  /* 一块场地的像素口径：cell = CSS px/格，dpr = 设备像素比，fieldTopRow = 画布顶边对应的矩阵行。
     opts.upRows = 场地顶上方还显示几行（单块绘制区：缓冲行 / 高位当前块 / 预览线可以画到场地外侧）。
     场地顶在画布里的位置 = upRows 行，所以 rowY() 已经包含这段偏移；y<0 不再表示「画布外」，
     而是「场地顶上方 0~upRows 行」——同一块画布继续画，不需要第二块 overlay。 */
  function metrics(cellIn, dprIn, fieldTopRowIn, opts){
    const o = opts || {};
    const m = {
      cell: cellIn, dpr: dprIn, fieldTopRow: fieldTopRowIn,
      upRows: Math.max(0, Number(o.upRows) || 0)
    };
    m.y0Css = m.upRows * m.cell;                 // 场地顶在画布里的 CSS y
    m.y0Dev = Math.round(m.y0Css * m.dpr);
    m.firstRow = Math.max(0, Math.floor(m.fieldTopRow - m.upRows));
    m.rowY = function(r){ return m.y0Css + (r - m.fieldTopRow) * m.cell; };
    m.px = function(n){ return Math.round(n * m.dpr); };
    return m;
  }
  /* 棋盘：底色 → 顶部高亮条 → 网格 → 已锁方块（按块分组）→ 消行闪白 → [opts.between] → 当前块 / 幽灵
     单块绘制区：画布 = 场地上方 upRows 行 + 场地本身（底边仍是场地底边），
     所以 rowY() 带 y0 偏移；矩阵行 < fieldTopRow 的缓冲行会画在场地顶上方，不再需要第二块 overlay。 */
  function drawStack(ctx, m, st, theme, opts){
    opts = opts || {};
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const cell = m.cell, rowY = m.rowY, px = m.px;
    const y0 = px(m.y0Css || 0);                  // 场地顶在画布里的设备像素 y
    const fieldH = Math.max(0, H - y0);            // 场地（20.5 行）自己的高度
    const boardRef = st.board;
    /* 只有场地那 20.5 行是实心板；画布向上溢出的区域保持透明，
       只画地形 / 当前块 / 幽灵 / 预览线 / ❌（它们会盖在顶栏上面）。 */
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#080b18"; ctx.fillRect(0, y0, W, fieldH);
    const tintRows = (st.tintRows != null) ? st.tintRows : TOP_TINT;
    const tintH = px(tintRows * cell);
    const grad = ctx.createLinearGradient(0, y0, 0, Math.max(1, y0 + tintH));
    for(const s of theme.tint) grad.addColorStop(s[0], s[1]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, y0, W, Math.min(tintH, fieldH));
    const hair = Math.max(1, Math.round(m.dpr));
    ctx.fillStyle = theme.hair;
    ctx.fillRect(0, Math.max(0, y0 + Math.min(tintH, fieldH) - hair), W, hair);
    const gridLw = Math.max(1, Math.round(m.dpr)), gridHalf = gridLw >> 1;
    ctx.fillStyle = theme.grid;
    for(let c=1;c<COLS;c++) ctx.fillRect(px(c*cell) - gridHalf, y0, gridLw, fieldH);
    /* 横线只画在场地内（缓冲行不再有网格：上方是透明区） */
    for(let r=Math.max(1, m.firstRow);r<TOT;r++){
      const gy = px(rowY(r)) - gridHalf;
      if(gy < y0 || gy > H) continue;
      ctx.fillRect(0, gy, W, gridLw);
    }
    /* 固定块：按「块编号」分组后再画（图案皮肤需要整块裁剪，纹路才能跨格子连续） */
    const groups = new Map();
    for(let r=m.firstRow;r<TOT;r++){
      if(st.clearing && st.clearing.indexOf(r) >= 0) continue;
      for(let c=0;c<COLS;c++){
        const cd = boardRef[r][c]; if(!cd) continue;
        let grp = groups.get(cd.id);
        if(!grp){ grp = { t: cd.t, id: cd.id, cells: [] }; groups.set(cd.id, grp); }
        grp.cells.push({ r: r, c: c, x0: px(c*cell), x1: px((c+1)*cell), y0: px(rowY(r)), y1: px(rowY(r+1)) });
      }
    }
    for(const grp of groups.values()){
      drawPieceGroup(ctx, grp.cells, grp.t, function(q, dr, dc){
        const rr = q.r + dr, cc = q.c + dc;
        if(rr < 0 || rr >= TOT || cc < 0 || cc >= COLS) return false;
        const nb = boardRef[rr][cc];
        return !!nb && nb.id === grp.id;
      }, 1);
    }
    /* 消行闪白：整行一条矩形（逐格填会在小格宽下留下 1px 竖缝，看起来像断成几列） */
    if(st.clearing){
      const pulse = 0.5 + 0.5 * Math.sin((st.clearAcc || 0) / 22);
      const a = 0.72 + 0.18 * pulse;
      ctx.fillStyle = "rgba(255,255,255," + a.toFixed(3) + ")";
      for(const r of st.clearing){
        const y0 = px(rowY(r)), y1 = px(rowY(r + 1));
        ctx.fillRect(0, y0, W, Math.max(1, y1 - y0));
      }
    }
    if(opts.between){ try{ opts.between(); }catch(e){} }
    /* 当前块 + 幽灵 */
    const p = st.cur;
    if(p){
      if(st.ghostY != null && st.ghostY !== p.y){
        for(const q of occupied(p.type, p.rot, p.x, st.ghostY)){
          const c = q[0], r = q[1]; if(r < 0) continue;
          ghostBlock(ctx, c * cell, rowY(r), cell, COLOR[p.type]);
        }
      }
      const list = [], set = {};
      for(const q of occupied(p.type, p.rot, p.x, p.y)){
        const c = q[0], r = q[1]; if(r < 0) continue;
        set[r + "," + c] = 1;
        list.push({ r: r, c: c, x0: px(c*cell), x1: px((c+1)*cell), y0: px(rowY(r)), y1: px(rowY(r+1)) });
      }
      drawPieceGroup(ctx, list, p.type, function(q, dr, dc){ return !!set[(q.r + dr) + "," + (q.c + dc)]; },
        (st.alpha == null ? 1 : st.alpha));
    }
  }
  /* HOLD / NEXT 的排布尺寸（横排 = 手机紧凑模式，竖排 = 桌面）。
     opts.holdPadRows / nextPadTopRows：预览框内「方块与边框」的留白（单位=行/cell），
     混战里其他玩家的面板用 0.5；主场地不传 → 与原来完全一致。 */
  function miniLayout(cell, slots, horizontal, opts){
    const o = opts || {};
    const holdPadRows = Math.max(0, Number(o.holdPadRows) || 0);
    const nextPadTopRows = Math.max(0, Number(o.nextPadTopRows) || 0);
    const gap = cell * 0.5;
    const holdSlot = cell * 2;
    const nextSlot = cell * 2 + gap;
    const cssW = cell * 4.5;
    const hGap = Math.max(2, Math.round(cell * 0.3));
    const hSlot = cell * 4.5 + hGap;
    const holdBoxH = holdSlot + cell * holdPadRows * 2;   // HOLD 画布：方块上下各留 pad
    const nextPadTop = cell * nextPadTopRows;             // NEXT 画布：方块上方留 pad
    return {
      cell: cell, slots: slots, horizontal: !!horizontal,
      gap: gap, holdSlot: holdSlot, nextSlot: nextSlot, cssW: cssW,
      hGap: hGap, hSlot: hSlot,
      holdPadRows: holdPadRows, nextPadTopRows: nextPadTopRows,
      holdBoxH: holdBoxH, nextPadTop: nextPadTop,
      nextW: horizontal ? (slots * hSlot - hGap) : cssW,
      nextH: nextPadTop + (horizontal ? holdSlot : (slots * nextSlot))
    };
  }
  /* 画 HOLD / NEXT（画布尺寸由调用方按 miniLayout 设好；这里只负责内容与 7-bag 分隔线） */
  function drawMini(holdCtx, nextCtx, lay, st, dpr){
    const cs = lay.cell;
    if(holdCtx && st.hold) drawPieceInBox(holdCtx, st.hold, 0, 0, lay.cssW, lay.holdBoxH || lay.holdSlot, cs);
    if(!nextCtx) return;
    const queue = st.queue || [], queueEnd = st.queueEnd || [];
    const padTop = lay.nextPadTop || 0;
    for(let i=0;i<lay.slots;i++){
      const t = queue[i];
      if(!t) continue;
      if(lay.horizontal) drawPieceInBox(nextCtx, t, i * lay.hSlot, padTop, cs * 4.5, lay.holdSlot, cs);
      else drawPieceInBox(nextCtx, t, 0, padTop + i * lay.nextSlot, lay.cssW, lay.holdSlot, cs);
    }
    const lineLen = Math.round(cs * 4.5 * dpr);
    const lineThick = Math.max(1, Math.round(dpr));
    nextCtx.fillStyle = "rgba(143,154,196,.55)";
    for(let i=0;i<lay.slots && i<queue.length;i++){
      if(!queueEnd[i]) continue;
      if(lay.horizontal){
        /* 横排：竖线，落在本槽右缘与下一槽左缘之间的空隙中线 */
        const cx = (i * lay.hSlot + cs * 4.5 + lay.hGap / 2) * dpr;
        nextCtx.fillRect(Math.round(cx - lineThick / 2), 0, lineThick, Math.round(lay.holdSlot * dpr));
      } else {
        /* 竖排：横线，落在本槽底边与下一槽顶边之间的空隙中线 */
        const cy = padTop + (i * lay.nextSlot + lay.holdSlot + lay.gap / 2);
        nextCtx.fillRect(Math.round(lay.nextW / 2 * dpr - lineLen / 2), Math.round(cy * dpr - lineThick / 2), lineLen, lineThick);
      }
    }
  }
  /* 混战/多场地用：把一块场地的棋盘画进任意 canvas（metrics 由调用方按自己的尺寸给） */
  function drawInto(cv, st, m, theme, opts){
    if(!cv) return;
    const ctx = cv.getContext("2d");
    drawStack(ctx, m, st, theme, opts);
  }
  return { metrics: metrics, drawStack: drawStack, miniLayout: miniLayout, drawMini: drawMini, drawInto: drawInto };
})();
function draw(){
  if(versusMode() && !meleeMode()) drawBotBoard();
  /* 攻击条：人机对战画双方；单人反噬练习只画自己的 backfirePending；其余模式清像素并隐藏 */
  drawAttackBars();
  /* 屏幕震动：只位移玩家场地容器（含遮罩、飘字、单块绘制区）。
     设备像素吸附不在这里做（用 position:relative 的亚像素偏移，见 snapFieldWraps）：
     translate3d 会生成合成层，dpr=1.25 时按 0.5 设备像素重采样 → 画布反而变糊。 */
  applyFieldTransform(shakeX + garbageJitterX, shakeY + garbageJitterY);
  const W = cvBoard.width, H = cvBoard.height;
  /* 主场地：统一渲染器（和 BOT 场地 / 混战里每块场地同一份实现）。
     画布 = 场地 + 上方缓冲行（upRows），所以缓冲行 / 高位当前块 / 幽灵、
     垃圾抬升预览与生成位 ❌ 都在这同一块画布上画，不再需要第二块 overlay。 */
  FieldView.drawStack(ctxB, FieldView.metrics(cell, dpr, FIELD_TOP_ROW, {
    upRows: FIELD_UP_ROWS.player
  }), {
    board: board, clearing: clearing, clearAcc: clearAcc, cur: cur,
    ghostY: (cur && tune.ghost) ? ghostY() : null,
    alpha: grounded ? 0.92 : 1,
    tintRows: TOP_TINT + (overflowReserveOn() ? 1.5 : 0)
  }, FIELD_THEMES.player);
  // 垃圾行抬升预览：叠加在最上层（只多画一条虚线，不改游戏状态；没有待受攻击时什么都不画）
  drawGarbagePreview(ctxB, board, gpPendingLinesLeft(), W, H, "player");
  // 方块阻挡预警：下一块「实际生成位」的红色 ❌（可见区与场地上方同一块画布）+ HOLD / 场地红色外发光
  bwDrawSpawnX(ctxB, cvBoard, "player", board, queue[0], gpPendingLinesLeft(), W, H);
  bwUpdateSide("player");
  bwUpdateSide("bot");   // 非对战模式/混战右场地隐藏：这里顺手清掉可能残留的红影
}
/* 方块皮肤
   ① flat  ：纯平面色（也是一种“图案”），块内完全平接，只在整块外圈有一点点明暗；
   ② stripe：整块裁剪后填一条 45° 斜纹，纹路以整块包围盒的左上角为原点，
             所以会连续地穿过同一个四连方的所有格子，而不同方块之间各画各的（纹路不连）。
   皮肤在「设置 → 手感」里切换。 */
const TILE_CACHE = Object.create(null);
const PATTERN_CACHE = Object.create(null);
const PATTERN_FILL = new WeakMap(); // 每个 canvas 上下文一份，CanvasPattern 不跨上下文复用
function blockTile(type){
  const hit = TILE_CACHE[type];
  if(hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 16;
  const c = cv.getContext("2d");
  c.fillStyle = COLOR[type];
  c.fillRect(0, 0, 16, 16);
  TILE_CACHE[type] = cv;
  return cv;
}
function shadeHex(hex, k){
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * k)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * k)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * k)));
  return "rgb(" + r + "," + g + "," + b + ")";
}
function stripeTile(type, size){
  const key = type + "@" + size;
  const hit = PATTERN_CACHE[key];
  if(hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const c = cv.getContext("2d");
  // 底色抬亮一点：整体观感比纯色皮肤更亮，不会被暗纹“压灰”
  c.fillStyle = shadeHex(COLOR[type], 1.06);
  c.fillRect(0, 0, size, size);
  // 亮纹（比底色亮一档，是主视觉）
  c.strokeStyle = shadeHex(COLOR[type], 1.42);
  c.lineWidth = Math.max(2, Math.round(size * 0.20));
  c.beginPath();
  for(let i = -size; i <= size * 2; i += size / 2){ c.moveTo(i, 0); c.lineTo(i + size, size); }
  c.stroke();
  // 极淡的暗线只用来勾出斜向节奏，不能把整块压暗
  c.strokeStyle = shadeHex(COLOR[type], 0.94);
  c.lineWidth = Math.max(1, Math.round(size * 0.06));
  c.beginPath();
  for(let i = -size - size / 4; i <= size * 2; i += size / 2){ c.moveTo(i, 0); c.lineTo(i + size, size); }
  c.stroke();
  PATTERN_CACHE[key] = cv;
  return cv;
}
function stripeFill(ctx, type, size){
  let m = PATTERN_FILL.get(ctx);
  if(!m){ m = Object.create(null); PATTERN_FILL.set(ctx, m); }
  const key = type + "@" + size;
  if(!m[key]) m[key] = ctx.createPattern(stripeTile(type, size), "repeat");
  return m[key];
}
/* 描边：整块一条连续纵向渐变 + 沿外轮廓一圈清晰的实心描边（整数像素矩形，直角、无圆角）。
   描边整条画在块内侧，所以相邻两块各自有边、不会互相盖住。 */
function drawOutlinePiece(ctx, cells, type, same, alpha){
  let minX = cells[0].x0, maxX = cells[0].x1, minY = cells[0].y0, maxY = cells[0].y1;
  for(const q of cells){
    if(q.x0 < minX) minX = q.x0; if(q.x1 > maxX) maxX = q.x1;
    if(q.y0 < minY) minY = q.y0; if(q.y1 > maxY) maxY = q.y1;
  }
  ctx.save();
  ctx.beginPath();
  for(const q of cells) ctx.rect(q.x0, q.y0, Math.max(1, q.x1 - q.x0), Math.max(1, q.y1 - q.y0));
  ctx.clip();
  const g = ctx.createLinearGradient(0, minY, 0, maxY + 1);
  g.addColorStop(0, shadeHex(COLOR[type], 1.10));
  g.addColorStop(0.45, COLOR[type]);
  g.addColorStop(1, shadeHex(COLOR[type], 0.86));
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY));
  ctx.globalAlpha = 1;
  // 实心描边：贴着块边界、全部画在内侧，直角，没有半透明羽化
  const t = Math.max(1, Math.round(dpr * 1.5));
  const border = shadeHex(COLOR[type], 0.52);
  ctx.fillStyle = border;
  for(const q of cells){
    const w = Math.max(1, q.x1 - q.x0), h = Math.max(1, q.y1 - q.y0);
    if(!same(q, -1, 0)) ctx.fillRect(q.x0, q.y0, w, t);
    if(!same(q, 1, 0)) ctx.fillRect(q.x0, q.y0 + h - t, w, t);
    if(!same(q, 0, -1)) ctx.fillRect(q.x0, q.y0, t, h);
    if(!same(q, 0, 1)) ctx.fillRect(q.x0 + w - t, q.y0, t, h);
  }
  // 上沿再压一条亮线，做出清晰的棱。
  // 按「同一行里连续的格子」成段来画，只在整段的两端（外侧边）内缩，段中间不留缺口，
  // 否则每一格的亮线两端各缩 t，格与格之间就会空出 2t，看起来是断的。
  const rows = new Map();
  for(const q of cells){
    if(same(q, -1, 0)) continue; // 上方还有本块的格子：这里不是上沿
    let arr = rows.get(q.r);
    if(!arr){ arr = []; rows.set(q.r, arr); }
    arr.push(q);
  }
  ctx.fillStyle = "rgba(255,255,255,.22)";
  for(const arr of rows.values()){
    arr.sort(function(a, b){ return a.c - b.c; });
    let start = arr[0], prev = arr[0];
    for(let i = 1; i <= arr.length; i++){
      const q = arr[i];
      if(q && q.c === prev.c + 1){ prev = q; continue; } // 同一段的相邻格
      const leftInset = same(start, 0, -1) ? 0 : t;      // 左端是外侧才内缩
      const rightInset = same(prev, 0, 1) ? 0 : t;       // 右端是外侧才内缩
      const x = start.x0 + leftInset;
      const w = (prev.x1 - start.x0) - leftInset - rightInset;
      if(w > 0) ctx.fillRect(x, start.y0 + t, w, t);
      start = q; prev = q;
    }
  }
  ctx.restore();
}
/* 画一整块四连方：cells = [{ r, c, x0, y0, x1, y1 }]（设备像素边界），
   same(q, dr, dc) 判断相邻格是否属于同一块。 */
function drawPieceGroup(ctx, cells, type, same, alpha){
  if(!cells.length) return;
  const a = alpha == null ? 1 : alpha;
  if(tune.skin === "stripe"){
    // 先把整块的形状裁出来，再按「块包围盒左上角」对齐填纹路 → 纹路跨格子连续
    ctx.save();
    ctx.beginPath();
    for(const q of cells) ctx.rect(q.x0, q.y0, Math.max(1, q.x1 - q.x0), Math.max(1, q.y1 - q.y0));
    ctx.clip();
    let minX = cells[0].x0, minY = cells[0].y0;
    for(const q of cells){ if(q.x0 < minX) minX = q.x0; if(q.y0 < minY) minY = q.y0; }
    ctx.translate(minX, minY);
    const size = Math.max(8, Math.round((cells[0].x1 - cells[0].x0) * 0.5));
    ctx.globalAlpha = a;
    ctx.fillStyle = stripeFill(ctx, type, size);
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.globalAlpha = 1;
    ctx.restore();
  } else if(tune.skin === "outline"){
    drawOutlinePiece(ctx, cells, type, same, a);
    return; // 描边皮肤自己就带清晰边框，不再叠一层暗缝
  } else {
    ctx.globalAlpha = a;
    for(const q of cells) ctx.drawImage(blockTile(type), q.x0, q.y0, Math.max(1, q.x1 - q.x0), Math.max(1, q.y1 - q.y0));
    ctx.globalAlpha = 1;
  }
  if(!tune.pieceSeams) return;
  // 暗缝只画在「不属于同一块」的边上；上沿再压一条极淡的亮线做轮廓
  const t = Math.max(1, Math.round(dpr));
  ctx.fillStyle = "rgba(6,9,20,.55)";
  for(const q of cells){
    const w = Math.max(1, q.x1 - q.x0), h = Math.max(1, q.y1 - q.y0);
    if(!same(q, -1, 0)) ctx.fillRect(q.x0, q.y0, w, t);
    if(!same(q, 1, 0)) ctx.fillRect(q.x0, q.y0 + h - t, w, t);
    if(!same(q, 0, -1)) ctx.fillRect(q.x0, q.y0, t, h);
    if(!same(q, 0, 1)) ctx.fillRect(q.x0 + w - t, q.y0, t, h);
  }
  ctx.fillStyle = "rgba(255,255,255,.07)";
  for(const q of cells){
    if(same(q, -1, 0)) continue;
    ctx.fillRect(q.x0, q.y0 + t, Math.max(1, q.x1 - q.x0), t);
  }
}
function ghostBlock(ctx, x, y, s, color){
  const g = Math.round(x*dpr), h = Math.round(y*dpr), w2 = Math.round(s*dpr);
  ctx.strokeStyle = color; ctx.globalAlpha = .50; ctx.lineWidth = Math.max(1, dpr);
  ctx.strokeRect(g + dpr, h + dpr, w2 - dpr*2, w2 - dpr*2);
  ctx.globalAlpha = .08; ctx.fillStyle = color; ctx.fillRect(g, h, w2, w2); ctx.globalAlpha = 1;
}
function drawPieceInBox(ctx, type, bx, by, bw, bh, cs){
  const st = SHAPES[type][0];
  let minR = 9, maxR = -1, minC = 9, maxC = -1;
  for(const p of st.cells){ minR = Math.min(minR,p[0]); maxR = Math.max(maxR,p[0]); minC = Math.min(minC,p[1]); maxC = Math.max(maxC,p[1]); }
  const pw = (maxC-minC+1)*cs, ph = (maxR-minR+1)*cs;
  const ox = bx + (bw - pw)/2, oy = by + (bh - ph)/2;
  const set = {};
  for(const p of st.cells) set[(p[0]-minR) + "," + (p[1]-minC)] = 1;
  const cells = st.cells.map(function(p){
    const rr = p[0]-minR, cc = p[1]-minC;
    return {
      r: rr, c: cc,
      x0: Math.round((ox + cc*cs)*dpr), x1: Math.round((ox + (cc+1)*cs)*dpr),
      y0: Math.round((oy + rr*cs)*dpr), y1: Math.round((oy + (rr+1)*cs)*dpr)
    };
  });
  drawPieceGroup(ctx, cells, type, function(q, dr, dc){ return !!set[(q.r+dr) + "," + (q.c+dc)]; }, 1);
}
/* BOT 侧的 HOLD / NEXT 预览（宽屏才显示，见 .bot-side 的媒体查询） */
let botMiniSig = "";
function drawBotMini(){
  const cvH = el("cvBotHold"), cvN = el("cvBotNext");
  if(!cvH || !cvN) return;
  const slots = 5;
  const lay = FieldView.miniLayout(miniCell, slots, false);
  const sig = [miniCell, dpr, lay.cssW, lay.holdSlot, lay.nextSlot, BotField.hold,
    BotField.canHold ? 1 : 0, BotField.queue.slice(0, slots).join(""),
    BotField.queueEnd.slice(0, slots).join("")].join("|");
  if(sig === botMiniSig) return;
  botMiniSig = sig;
  const setMini = function(cv, w, h){
    cv.style.width = w + "px"; cv.style.height = h + "px";
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, cv.width, cv.height);
    return ctx;
  };
  const hc = setMini(cvH, lay.cssW, lay.holdBoxH);
  const nc = setMini(cvN, lay.nextW, lay.nextH);
  cvH.style.opacity = BotField.canHold ? "" : "0.35";
  FieldView.drawMini(hc, nc, lay,
    { hold: BotField.hold, canHold: BotField.canHold, queue: BotField.queue, queueEnd: BotField.queueEnd }, dpr);
}

function drawMini(force){
  if(versusMode() && !meleeMode()) drawBotMini();   // BOT 侧的预览先画，别被下面的签名缓存挡掉
  const lay = FieldView.miniLayout(miniCell, nextSlots, nextHorizontal);
  const sig = [cell, miniCell, dpr, nextSlots, nextHorizontal ? 1 : 0, lay.cssW, lay.nextW, lay.nextH, lay.holdSlot, lay.nextSlot, lay.hSlot, holdType, canHold ? 1 : 0, queue.slice(0,nextSlots).join(""), queueEnd.slice(0,nextSlots).join("")].join("|");
  if(!force && sig === miniSig) return;
  miniSig = sig;
  const setMini = function(cv, cssW2, cssH){
    cv.style.width = cssW2 + "px"; cv.style.height = cssH + "px";
    cv.width = Math.round(cssW2 * dpr); cv.height = Math.round(cssH * dpr);
    const ctx = cv.getContext("2d");
    ctx.clearRect(0,0,cv.width,cv.height);
    return ctx;
  };
  const hc = setMini(cvHold, lay.cssW, lay.holdBoxH);
  cvHold.style.opacity = canHold ? "" : "0.35"; // 本块已用掉暂存：整块预览变暗
  const nc = setMini(cvNext, lay.nextW, lay.nextH);
  FieldView.drawMini(hc, nc, lay, { hold: holdType, canHold: canHold, queue: queue, queueEnd: queueEnd }, dpr);
}

/* SECTION: fx & toast */
let shakeX = 0, shakeY = 0, shakeVX = 0, shakeVY = 0;
let shakeTargetX = 0, shakeTargetY = 0;
let edgeBumpSide = null;
let garbageJitterMag = 0, garbageJitterX = 0, garbageJitterY = 0;
const SHAKE_K_HOLD = 0.18, SHAKE_DAMP_HOLD = 0.849;   // 按下：快速到位
const SHAKE_K_RELEASE = 0.36, SHAKE_DAMP_RELEASE = 1.2; // 松开：更强、更快
const SHAKE_MAX = 32;
function shakeImpulse(dx, dy, mag){
  shakeX += dx * mag; shakeY += dy * mag;
  shakeVX += dx * mag * 0.35; shakeVY += dy * mag * 0.35;
  shakeX = Math.max(-SHAKE_MAX, Math.min(SHAKE_MAX, shakeX));
  shakeY = Math.max(-SHAKE_MAX, Math.min(SHAKE_MAX, shakeY));
}
function shakeGarbage(lines){
  if(!tune.fxGarbage) return;
  /* 垃圾行用独立随机抖动包络（旧版手感）：逐帧随机 X/Y，短时间衰减。 */
  garbageJitterMag = Math.max(garbageJitterMag, 2 + (lines | 0));
}
function updateShake(dt){
  if(garbageJitterMag > 0.01){
    garbageJitterX = (Math.random() * 2 - 1) * garbageJitterMag;
    garbageJitterY = (Math.random() * 2 - 1) * garbageJitterMag * 0.7;
    garbageJitterMag = Math.max(0, garbageJitterMag - dt * 0.045);
  } else {
    garbageJitterMag = 0; garbageJitterX = 0; garbageJitterY = 0;
  }
  /* 按住方向 / 软降时保持一个稳定目标偏移；松开后目标归零，弹簧只回弹一次。
     这样 DAS 重复触发和软降重复推进不会反复叠加冲量。 */
  let tx = 0, ty = 0;
  if(tune.fxMove && held.soft) ty = 1.3;
  if(tune.fxMove && edgeBumpSide === "L") tx = -1.6;
  else if(tune.fxMove && edgeBumpSide === "R") tx = 1.6;
  shakeTargetX = tx; shakeTargetY = ty;
  if(!shakeX && !shakeY && !shakeVX && !shakeVY && !tx && !ty) return;
  const f = Math.min(2, dt / 16.667);
  const returning = !shakeTargetX && !shakeTargetY;
  const k = returning ? SHAKE_K_RELEASE : SHAKE_K_HOLD;
  const c = returning ? SHAKE_DAMP_RELEASE : SHAKE_DAMP_HOLD;
  shakeVX += ((shakeTargetX - shakeX) * k - shakeVX * c) * f;
  shakeVY += ((shakeTargetY - shakeY) * k - shakeVY * c) * f;
  shakeX += shakeVX * f; shakeY += shakeVY * f;
  if(Math.abs(shakeX - shakeTargetX) < 0.03 && Math.abs(shakeY - shakeTargetY) < 0.03 &&
     Math.abs(shakeVX) < 0.03 && Math.abs(shakeVY) < 0.03 && !shakeTargetX && !shakeTargetY){
    shakeX = shakeY = shakeVX = shakeVY = 0;
  }
}
const toastEl = document.getElementById("toast");
function toast(text, big){
  const d = document.createElement("div");
  d.textContent = text; if(big) d.className = "big";
  toastEl.appendChild(d);
  setTimeout(function(){ if(d.parentNode) d.parentNode.removeChild(d); }, 1000);
}
/* 全消（Perfect Clear）：场地正中弹出「ALL / CLEAR」大字，停留约 1.3 秒后淡出 */
let allClearTimer = 0;
function showAllClear(){
  const node = el("allClear");
  if(!node) return;
  node.style.fontSize = Math.round(cell * 2.15) + "px";
  node.style.opacity = "1";
  clearTimeout(allClearTimer);
  allClearTimer = setTimeout(function(){ node.style.opacity = "0"; }, 1300);
}
/* 右侧 BOT 场地也要显示 ALL CLEAR（以前只在玩家侧调用，BOT 全消没有任何提示） */
let botAllClearTimer = 0;
function showBotAllClear(){
  const node = el("botAllClear");
  if(!node) return;
  node.style.fontSize = Math.round(cell * 2.15) + "px";
  node.style.opacity = "1";
  clearTimeout(botAllClearTimer);
  botAllClearTimer = setTimeout(function(){ node.style.opacity = "0"; }, 1300);
}
function hideAllClear(){
  const node = el("allClear");
  if(node) node.style.opacity = "0";
  const bnode = el("botAllClear");
  if(bnode) bnode.style.opacity = "0";
  clearTimeout(allClearTimer);
  clearTimeout(botAllClearTimer);
}
/* SECTION: audio */
let actx = null;
let sfxMaster = null, sfxComp = null, sfxLimiter = null, sfxVerb = null;
const SFX_BOOST = 1.0;   // 主增益保持单位增益，响度交给源增益与包络
const SOURCE_GAIN = 6.0; // 振荡器/噪声源的基础增益：0.1 × 6.0 = 0.6
function clampVolume(v){
  v = Number(v);
  return isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.8;
}
/* 十二平均律：A4 = 440Hz，所有音高都由 MIDI 号算出：f = 440 × 2^((m−69)/12)。
   音阶表不再手写频率，避免四舍五入误差与“纯律比例”混进来。 */
const A4_HZ = 440;
function etFreq(midi){ return A4_HZ * Math.pow(2, (midi - 69) / 12); }
const ET_P5 = Math.pow(2, 7 / 12);   // 十二平均律的纯五度（700 音分）
/* C 大调音阶（F G A B C D E F）F4–F6：攻击 1→7 行的起手根音是第 1→7 号音 */
const SFX_SCALE = [65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84, 86, 88, 89].map(etFreq);
/* 攻击 0 行的消行（单行、Mini T-Spin Single）与两种空转统一用 F3 起手（仍是 C 大调音级），
   比攻击 1 行及以上的 G4 低一个八度多一个大二度（共 9 个半音） */
const SFX_F3 = etFreq(53);
/* Combo 低音：C 大调 C3→A5，Combo 1 = C3，每多一连击上升一度 */
const SFX_C_MAJOR = [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81].map(etFreq);
/* Zone Battle 式连击表：1→0，2–3→1，4–11→2，12+→3 行 */
function sfxComboAttack(combo){
  const c = Math.max(1, Math.min(20, Math.floor(Number(combo) || 1)));
  if(c <= 1) return 0;
  if(c <= 3) return 1;
  if(c <= 11) return 2;
  return 3;
}
function sfxNote(i){ return SFX_SCALE[Math.max(0, Math.min(SFX_SCALE.length - 1, i))]; }
/* 攻击行数 → 起手音：0 行是 F3，1 行起是 C 大调音阶对应音级 */
function sfxRootOf(attack){
  const a = Math.max(0, Math.floor(Number(attack) || 0));
  return a <= 0 ? SFX_F3 : sfxNote(a);
}
/* 音级位移比例：B2B +1 级，Combo 附加攻击再叠加 0–3 级。
   整段按「目标级 / 原级」的比例整体移动 → 音程关系与原来完全一致。 */
function sfxClearTr(base, b2b, extra){
  const shift = (b2b ? 1 : 0) + Math.max(0, Math.min(3, Math.floor(Number(extra) || 0)));
  return shift ? sfxRootOf(base + shift) / sfxRootOf(base) : 1;
}
/* 与试听页定稿一致：T-Spin 全家族初版 T-Spin Single 音色 */
const SFX_TSPIN = { filter:8500, filterTo:7000, q:1, octaveGain:0.018, octaveFilter:8000, hiss:{ filterType:"bandpass", freq:3500, to:6500, q:1, gain:0.015 } };
/* 普通消行用暗色音色；Mini 用原普通音色；Quad 用 T-Spin 音色的根音→五音 */
const SFX_DARK = { filter:1200, filterTo:600, q:1, hiss:{ filterType:"lowpass", freq:800, q:1, gain:0.015 } };
const SFX_CLEAR = { filter:1800, filterTo:800, q:1, hiss:{ freq:4200, gain:0.02 } };

function ensureAudio(){
  if(!tune.sound) return false;
  if(actx){
    if(actx.state === "suspended") actx.resume();
    return true;
  }
  try{
    const AC = window.AudioContext || window.webkitAudioContext;
    if(!AC) return false;
    actx = new AC();
    sfxComp = actx.createDynamicsCompressor();
    sfxComp.threshold.value = -8;
    sfxComp.knee.value = 12;
    sfxComp.ratio.value = 3;
    sfxComp.attack.value = 0.005;
    sfxComp.release.value = 0.18;
    sfxLimiter = actx.createDynamicsCompressor();
    sfxLimiter.threshold.value = -2;
    sfxLimiter.knee.value = 0;
    sfxLimiter.ratio.value = 20;
    sfxLimiter.attack.value = 0.002;
    sfxLimiter.release.value = 0.1;
    sfxComp.connect(sfxLimiter);
    sfxLimiter.connect(actx.destination);

    sfxMaster = actx.createGain();
    sfxMaster.gain.value = clampVolume(tune.volume) * SFX_BOOST;

    // 通透 AIR 固定开启：140Hz 高切 + 8.5k 高架
    const airHP = actx.createBiquadFilter();
    airHP.type = "highpass";
    airHP.frequency.value = 140;
    airHP.Q.value = 0.7;
    const airShelf = actx.createBiquadFilter();
    airShelf.type = "highshelf";
    airShelf.frequency.value = 8500;
    airShelf.gain.value = 3;
    sfxMaster.connect(airHP);
    airHP.connect(airShelf);
    airShelf.connect(sfxComp);

    // 并行高频激励：2.5kHz 以上软饱和，约 3.5% 混入
    const exciterHP = actx.createBiquadFilter();
    exciterHP.type = "highpass";
    exciterHP.frequency.value = 2500;
    exciterHP.Q.value = 0.7;
    const exciterDrive = actx.createGain();
    exciterDrive.gain.value = 3;
    const shaper = actx.createWaveShaper();
    const curve = new Float32Array(1024);
    for(let i = 0; i < curve.length; i++){
      const x = i * 2 / (curve.length - 1) - 1;
      curve[i] = Math.tanh(x * 1.7) / Math.tanh(1.7);
    }
    shaper.curve = curve;
    shaper.oversample = "2x";
    const exciterGain = actx.createGain();
    exciterGain.gain.value = 0.035;
    sfxMaster.connect(exciterHP);
    exciterHP.connect(exciterDrive);
    exciterDrive.connect(shaper);
    shaper.connect(exciterGain);
    exciterGain.connect(sfxComp);

    // 混响：18ms 预延迟，返回也经过 AIR 高切
    const len = Math.max(1, Math.floor(actx.sampleRate * 0.55));
    const ir = actx.createBuffer(2, len, actx.sampleRate);
    for(let ch = 0; ch < 2; ch++){
      const d = ir.getChannelData(ch);
      for(let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    const conv = actx.createConvolver();
    conv.buffer = ir;
    const wet = actx.createGain();
    wet.gain.value = 0.15;
    const pre = actx.createDelay(0.08);
    pre.delayTime.value = 0.018;
    const vin = actx.createGain();
    vin.connect(pre);
    pre.connect(conv);
    conv.connect(wet);
    wet.connect(sfxMaster);
    sfxVerb = vin;
    if(actx.state === "suspended") actx.resume();
    return true;
  }catch(e){
    actx = null;
    return false;
  }
}

function setSfxVolume(v){
  tune.volume = clampVolume(v);
  if(sfxMaster && actx) sfxMaster.gain.setTargetAtTime(tune.volume * SFX_BOOST, actx.currentTime, 0.03);
}

function sfxTone(freq, t, dur, opt){
  if(!actx) return;
  opt = opt || {};
  dur = Math.max(0.02, dur);
  const osc = actx.createOscillator();
  const g = actx.createGain();
  osc.type = opt.type || "sine";
  osc.frequency.setValueAtTime(Math.max(20, freq), t);
  let out = osc;
  if(opt.filter){
    const flt = actx.createBiquadFilter();
    flt.type = opt.filterType || "lowpass";
    // 通透版：暗色音色低通打开更多，T-Spin 打开约 28%
    const scale = opt.filter < 3000 ? 1.55 : 1.28;
    const fStart = Math.min(20000, opt.filter * scale);
    const fEnd = opt.filterTo ? Math.min(20000, opt.filterTo * scale) : 0;
    flt.frequency.setValueAtTime(fStart, t);
    if(fEnd) flt.frequency.exponentialRampToValueAtTime(Math.max(80, fEnd), t + dur);
    flt.Q.value = opt.q == null ? 1 : opt.q;
    osc.connect(flt);
    out = flt;
  }
  const peak = Math.max(0.0002, (opt.gain == null ? 0.1 : opt.gain) * SOURCE_GAIN);
  const attack = Math.min(dur * 0.3, 0.003);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0015, t + dur);
  out.connect(g);
  let finalOut = g;
  if(opt.pan && actx.createStereoPanner){
    const p = actx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, opt.pan));
    g.connect(p);
    finalOut = p;
  }
  finalOut.connect(sfxMaster);
  if(opt.wet !== false && sfxVerb) g.connect(sfxVerb);
  osc.start(t);
  osc.stop(t + dur + 0.03);
}

/* 底鼓式瞬态合成：正弦振荡器音高快速下扫 + 快速衰减包络。
   freqFrom → freqTo：音高下扫区间；sweep：下扫时长；
   decay：振幅衰减时长；gain：主体增益。干信号直出，不挂混响，
   避免尾巴糊掉“确认感”。
   （当前没有被调用，留给硬降 / 锁定的后续手调：sfxKick(t, {freqFrom, freqTo, sweep, decay, gain})） */
function sfxKick(t, opt){
  if(!actx) return;
  opt = opt || {};
  const freqFrom = opt.freqFrom || 150;
  const freqTo = opt.freqTo || 48;
  const sweep = opt.sweep || 0.05;
  const decay = opt.decay || 0.18;
  const peak = Math.max(0.0002, (opt.gain == null ? 0.12 : opt.gain) * SOURCE_GAIN);
  const osc = actx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freqFrom, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), t + sweep);
  const g = actx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0008, t + decay);
  osc.connect(g);
  g.connect(sfxMaster);
  osc.start(t);
  osc.stop(t + decay + 0.02);
}

function sfxHiss(t, dur, opt){
  if(!actx) return;
  opt = opt || {};
  const len = Math.max(1, Math.floor(actx.sampleRate * dur));
  const buf = actx.createBuffer(1, len, actx.sampleRate);
  const d = buf.getChannelData(0);
  for(let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = actx.createBufferSource();
  src.buffer = buf;
  const flt = actx.createBiquadFilter();
  flt.type = opt.filterType || "highpass";
  flt.frequency.setValueAtTime(opt.freq || 2000, t);
  if(opt.to) flt.frequency.exponentialRampToValueAtTime(opt.to, t + dur);
  flt.Q.value = opt.q == null ? 1 : opt.q;
  const g = actx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, (opt.gain || 0.05) * SOURCE_GAIN), t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0015, t + dur);
  src.connect(flt);
  flt.connect(g);
  g.connect(sfxMaster);
  if(opt.wet !== false && sfxVerb) g.connect(sfxVerb);
  src.start(t);
  src.stop(t + dur);
}

/* 极短高频瞬态：硬降开头那一下“嚓”。
   （当前未被调用，留作可选层：接回硬降里就能补上 5–7kHz 的锐度。）
   噪声 + 0.4ms 起音的极快包络 + 5kHz 高通 + 6.8kHz 提亮，
   并且**直接接限幅器**而不是主总线 —— 绕开压缩器，避免被同时砸下去的低频主体压掉。
   这是让高频瞬态在混音里真正听得见的关键。 */
function sfxTick(t, gain){
  if(!actx || !sfxLimiter) return;
  const len = Math.max(1, Math.floor(actx.sampleRate * 0.012));
  const buf = actx.createBuffer(1, len, actx.sampleRate);
  const d = buf.getChannelData(0);
  for(let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
  const src = actx.createBufferSource();
  src.buffer = buf;
  const hp = actx.createBiquadFilter();
  hp.type = "highpass"; hp.frequency.value = 5000; hp.Q.value = 0.7;
  const bell = actx.createBiquadFilter();
  bell.type = "peaking"; bell.frequency.value = 6800; bell.gain.value = 7; bell.Q.value = 1.1;
  const g = actx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain * SOURCE_GAIN), t + 0.0004);
  g.gain.exponentialRampToValueAtTime(0.0012, t + 0.010);
  src.connect(hp); hp.connect(bell); bell.connect(g); g.connect(sfxLimiter);
  src.start(t); src.stop(t + 0.016);
}

/* 普通消 1/2/3：暗色单音短版，起手音按攻击行数取（0 行 F3，1/2 行 G4/A4），
   B2B 与 Combo 附加攻击再按音级往上推 */
function sfxNormal(n, b2b, t, extra){
  const base = Math.max(0, Math.min(SFX_SCALE.length - 2, n - 1));
  const root = sfxRootOf(base) * sfxClearTr(base, b2b, extra);
  sfxTone(root, t, 0.085, { type:"triangle", gain:0.1, filter:SFX_DARK.filter, filterTo:SFX_DARK.filterTo, q:SFX_DARK.q, wet:false });
  sfxHiss(t, 0.018, SFX_DARK.hiss);
}

/* Mini T-Spin Single：攻击 0 行，F3 起；B2B 取攻击 1 行的起手音 G4 */
function sfxMiniSingle(b2b, t, extra){
  const root = SFX_F3 * sfxClearTr(0, b2b, extra);
  sfxTone(root, t, 0.126, { type:"triangle", gain:0.1, filter:SFX_CLEAR.filter, filterTo:SFX_CLEAR.filterTo, q:SFX_CLEAR.q, wet:false });
  sfxHiss(t, 0.035, SFX_CLEAR.hiss);
}

/* Mini T-Spin Double 与 Mini Spin Triple 共用的乐音音色 / 节奏模板：
   单层干声三角波 + SFX_CLEAR 的同一低通（1800→800、Q1、wet:false）+ 起音一次 4.2kHz 点击。
   每个音间隔 72ms；非末音 126ms、末音 198ms；增益从 0.085 起每个音递减 0.01（0.085 / 0.075 / 0.065 / 0.055）。
   两套音效只传不同的旋律音高，确保波形、滤波、增益包络与末音处理逐项相同。 */
function sfxMiniSeq(notes, t){
  sfxHiss(t, 0.035, SFX_CLEAR.hiss);
  notes.forEach((f, i) => {
    const st = t + i * 0.072;
    const d = i === notes.length - 1 ? 0.198 : 0.126;
    sfxTone(f, st, d, { type:"triangle", gain:0.085 - i * 0.01, filter:SFX_CLEAR.filter, filterTo:SFX_CLEAR.filterTo, q:SFX_CLEAR.q, wet:false });
  });
}

/* Mini T-Spin Double / Mini Spin Double：A4 起的三音上行，攻击 2 行（与试听页一致） */
function sfxMiniDouble(b2b, t, extra){
  const base = 2, tr = sfxClearTr(base, b2b, extra);
  const notes = [0, 1, 2].map(o => sfxNote(base + o) * tr);
  sfxMiniSeq(notes, t);
}

/* Mini Spin Triple：四音上行 B4→D5→F5→G5（偏移 0/2/4/5），攻击 3 行。
   与 Mini T-Spin Double 共用 sfxMiniSeq：同样的干声三角波、低通、增益包络与每音时值；
   前三音 126ms、末音 G5 198ms（共 0.414s），末音不叠八度 / 高频闪光层。 */
function sfxMiniTriple(b2b, t, extra){
  const base = 3, tr = sfxClearTr(base, b2b, extra);
  const notes = [0, 2, 4, 5].map(o => sfxNote(base + o) * tr);
  sfxMiniSeq(notes, t);
}

/* T-Spin 全家族：初版 T-Spin Single 的三角波 + 轻八度泛音；B2B / 附加攻击时整段按音级上移 */
function sfxTSpinSingle(b2b, t, extra){
  const base = 2, tr = sfxClearTr(base, b2b, extra);
  const notes = [0, 2, 3].map(o => sfxNote(base + o) * tr);
  notes.forEach((f, i) => {
    const st = t + i * 0.072;
    const d = i === 2 ? 0.198 : 0.126;
    sfxTone(f, st, d, { type:"triangle", gain:0.09, filter:SFX_TSPIN.filter, filterTo:SFX_TSPIN.filterTo, q:SFX_TSPIN.q, wet:true });
    sfxTone(f * 2, st, d * 0.85, { type:"sine", gain:SFX_TSPIN.octaveGain, filter:SFX_TSPIN.octaveFilter, wet:false });
  });
  sfxHiss(t + 0.015, 0.04, SFX_TSPIN.hiss);
}

function sfxTSpinDouble(b2b, t, extra){
  const base = 4, tr = sfxClearTr(base, b2b, extra);
  const notes = [0, 1, 3, 5].map(o => sfxNote(base + o) * tr); // C5 / D5 / F5 / A5
  notes.forEach((f, i) => {
    const st = t + i * 0.072;
    const d = i === 3 ? 0.198 : 0.126;
    sfxTone(f, st, d, { type:"triangle", gain:0.085, filter:SFX_TSPIN.filter, filterTo:SFX_TSPIN.filterTo, q:SFX_TSPIN.q, wet:true });
    sfxTone(f * 2, st, d * 0.85, { type:"sine", gain:SFX_TSPIN.octaveGain, filter:SFX_TSPIN.octaveFilter, wet:false });
  });
  sfxHiss(t + 0.01, 0.1, SFX_TSPIN.hiss);
}

/* T-Spin Triple：五音上行，写法与 TSS/TSD 一致（级进为主、避开小二度、一个八度内） */
function sfxTSpinTriple(b2b, t, extra){
  const base = 6, tr = sfxClearTr(base, b2b, extra);
  const notes = [0, 2, 3, 5, 7].map(o => sfxNote(base + o) * tr);
  notes.forEach((f, i) => {
    const st = t + i * 0.072;
    const d = i === 4 ? 0.198 : 0.126;
    sfxTone(f, st, d, { type:"triangle", gain:0.08, filter:SFX_TSPIN.filter, filterTo:SFX_TSPIN.filterTo, q:SFX_TSPIN.q, wet:true });
    sfxTone(f * 2, st, d * 0.85, { type:"sine", gain:SFX_TSPIN.octaveGain, filter:SFX_TSPIN.octaveFilter, wet:false });
  });
  sfxHiss(t + 0.01, 0.12, SFX_TSPIN.hiss);
}

/* 空转（0 行）：F3 根音 + 八度泛音。T-Spin 空转与 Mini T-Spin 空转共用同一个音效 */
function sfxTSpinZero(t){
  const f = SFX_F3;
  sfxTone(f, t, 0.126, { type:"triangle", gain:0.09, filter:SFX_TSPIN.filter, filterTo:SFX_TSPIN.filterTo, q:SFX_TSPIN.q, wet:true });
  sfxTone(f * 2, t + 0.009, 0.081, { type:"sine", gain:SFX_TSPIN.octaveGain, filter:SFX_TSPIN.octaveFilter, wet:false });
  sfxHiss(t + 0.015, 0.04, SFX_TSPIN.hiss);
}

/* Quad（四行）：根音 → 五度 → 八度 先后播放，使用 T-Spin 音色 */
function sfxQuad(b2b, t, extra){
  const base = 4, tr = sfxClearTr(base, b2b, extra);
  const root = sfxNote(base) * tr;
  const notes = [root, root * ET_P5, root * 2]; // 根音 → 五度（平均律）→ 八度
  const starts = [0, 0.08, 0.16];
  const durs = [0.14, 0.14, 0.22];
  notes.forEach((f, i) => {
    sfxTone(f, t + starts[i], durs[i], { type:"triangle", gain:0.06, filter:SFX_TSPIN.filter, filterTo:SFX_TSPIN.filterTo, q:SFX_TSPIN.q, wet:true });
    sfxTone(f * 2, t + starts[i], durs[i] * 0.85, { type:"sine", gain:SFX_TSPIN.octaveGain * 0.8, filter:SFX_TSPIN.octaveFilter, wet:false });
  });
  sfxHiss(t, 0.18, SFX_TSPIN.hiss);
}

/* B2B 专用镲声：全部由噪声合成，单独一层叠在消行音上，不依附任何消除类型。
   8kHz 带通做镲片主体、5.6kHz 高通做亮边、2.6kHz 带通补一点钢片厚度，主体走混响拉出尾音。 */
function sfxCymbal(){
  if(!ensureAudio()) return;
  const t = actx.currentTime + 0.015;
  sfxHiss(t, 0.42, { filterType:"bandpass", freq:8200, to:6000, q:1.5, gain:0.045, wet:true });
  sfxHiss(t + 0.004, 0.30, { filterType:"highpass", freq:5600, q:0.9, gain:0.026, wet:true });
  sfxHiss(t + 0.002, 0.16, { filterType:"bandpass", freq:2600, to:2350, q:1.1, gain:0.016, wet:false });
  sfxHiss(t, 0.045, { filterType:"highpass", freq:9200, q:0.7, gain:0.03, wet:false });
}

/* 消行 / T-Spin 音效入口：B2B 从 C 大调音阶升一级；extraDeg 是 Combo 附加攻击（0–3 行），
   也按音级叠加到消除类型上，所以连击越长同一个消除越高。 */
function sfxClear(n, spin, isB2B, extraDeg){
  try{
    if(!ensureAudio()) return;
    const t = actx.currentTime + 0.015;
    const b2b = !!isB2B;
    const extra = Math.max(0, Math.min(3, Math.floor(Number(extraDeg) || 0)));
    const sp = spin || { spin:false, mini:false };
    if(sp.spin){
      if(sp.mini){
        if(n <= 0) sfxTSpinZero(t); // Mini 空转与 T-Spin 空转同音效
        else if(n === 1) sfxMiniSingle(b2b, t, extra);
        else if(n === 2) sfxMiniDouble(b2b, t, extra);
        else sfxMiniTriple(b2b, t, extra);
      } else {
        if(n <= 0) sfxTSpinZero(t);
        else if(n === 1) sfxTSpinSingle(b2b, t, extra);
        else if(n === 2) sfxTSpinDouble(b2b, t, extra);
        else sfxTSpinTriple(b2b, t, extra);
      }
    } else if(n >= 4){
      sfxQuad(b2b, t, extra);
    } else if(n >= 1){
      sfxNormal(n, b2b, t, extra);
    }
  }catch(e){}
}

/* Combo 低音：C 大调单音，Combo 1 = C3，每多一连击升一度。
   同一个音高上叠五层（都算同一个音，不是和弦）：
   ① 音头冲击：短促三角波 + 高谐振低通，给“咚”的力度；
   ② 低八度主体：三角波落在 f/2，负责低音体量与“稳”的地基；
   ③ 正弦垫底：f 上的正弦，补音符本身的基频重量；
   ④ 方波咬字：带谐振的暗低通，给低音边缘，小喇叭上也听得清；
   ⑤ 低八度垫音：再一层更暗的 f/2 三角波，把地基压实（基频会被 140Hz 高通削掉一部分，
      但它的三次谐波 1.5×f 能穿过去，所以低八度的重量仍然在）。
   附加攻击不再加层次，改为把消除类型自身的音级往上推（见 sfxClear 的 extraDeg）。 */
function sfxCombo(count){
  if(!ensureAudio()) return;
  const c = Math.max(1, Math.min(20, Math.floor(Number(count) || 1)));
  const f = SFX_C_MAJOR[c - 1];
  const t = actx.currentTime + 0.015;
  sfxTone(f, t, 0.13, { type:"triangle", gain:0.034, filter:1500, filterTo:380, q:2.4, wet:false });
  sfxTone(f / 2, t, 0.46, { type:"triangle", gain:0.051, filter:480, filterTo:180, q:1.2, wet:false });
  sfxTone(f, t, 0.46, { type:"sine", gain:0.024, wet:false });
  sfxTone(f, t, 0.42, { type:"square", gain:0.022, filter:900, filterTo:380, q:1.8, wet:false });
  sfxTone(f / 2, t, 0.46, { type:"triangle", gain:0.044, filter:320, filterTo:160, q:1.0, wet:false });
}

/* Perfect Clear：固定 F 主音，根音 F4 + 五音 C5 + 八度 F5 同时发声，时值延长到 0.75s，声像居中。
   全消属于困难线，可开启 / 延续 B2B，B2B 成立时由 sfxCymbal 额外叠一记镲声。 */
function sfxPerfectClear(){
  if(!ensureAudio()) return;
  const root = etFreq(65); // F4
  const t = actx.currentTime + 0.015;
  sfxTone(root, t, 0.75, { type:"triangle", gain:0.026, filter:6000, filterTo:3000, q:0.7, pan:0, wet:true });
  sfxTone(root * ET_P5, t, 0.73, { type:"triangle", gain:0.019, filter:7000, filterTo:3500, q:0.7, pan:0, wet:true });
  sfxTone(root * 2, t, 0.71, { type:"triangle", gain:0.024, filter:9000, filterTo:4500, q:0.7, pan:0, wet:true });
  sfxHiss(t, 0.045, { filterType:"bandpass", freq:5200, to:7600, q:1.1, gain:0.012 });
}

function beep(freq, dur, type, gain){
  if(!tune.sound) return;
  if(!ensureAudio()) return;
  try{
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type || "sine"; o.frequency.value = freq || 440;
    const now = actx.currentTime;
    const len = dur || 0.05;
    const level = (gain || 0.04) * SOURCE_GAIN;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(level, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0015, now + len);
    o.connect(g); g.connect(sfxMaster);
    o.start(now);
    o.stop(now + len + 0.02);
  }catch(e){}
}

/* 金属短鸣：几个非谐高频分音一起快速衰减，用来做“铁块砸木头”的铁味。
   freqs 是绝对频率数组（彼此不成简单整数比才像金属），decay 是整组衰减，gain 是首音峰值。 */
function sfxRing(t, freqs, decay, gain){
  if(!actx) return;
  for(let i = 0; i < freqs.length; i++){
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freqs[i], t);
    const peak = Math.max(0.0002, gain * (1 - i * 0.28) * SOURCE_GAIN);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0008, t + decay * (1 - i * 0.18));
    o.connect(g); g.connect(sfxMaster);
    o.start(t); o.stop(t + decay + 0.02);
  }
}

/* 硬降的低频“咚”：照 PPT 录音的包络做的。
   （当前硬降用的是历史版本 H7 的底鼓方案，这个 function 保留着，想切回“bloom + 饱和”版时直接调用即可。）
   录音实测（40–250Hz 能量）：起音后约 30ms 才到峰值（先“鼓起来”），
   之后 −6dB @ +12ms、−12dB @ +47ms、−20dB @ +93ms、−30dB @ +194ms；
   主能量 60–120Hz，其次 120–250Hz。
   所以这里用 165→70Hz 的扫频 + 一层 95Hz 的鼓皮，起音 20ms、尾巴约 0.2s，
   再过一级 tanh 软饱和加谐波（小喇叭上也能听出“力气”），最后**直接送限幅器**：
   绕开 AIR 的 140Hz 高通，否则 70–95Hz 的基频会被削掉一大半，只剩“嘭”的残响。 */
function sfxBoom(t, gain){
  if(!actx || !sfxLimiter) return;
  const out = actx.createGain();
  out.gain.value = SOURCE_GAIN;
  const shaper = actx.createWaveShaper();
  const curve = new Float32Array(1024);
  for(let i = 0; i < curve.length; i++){
    const v = i * 2 / (curve.length - 1) - 1;
    curve[i] = Math.tanh(v * 1.3) / Math.tanh(1.3);
  }
  shaper.curve = curve;
  shaper.oversample = "2x";
  out.connect(shaper);
  shaper.connect(sfxLimiter);

  // 主扫频：165 → 70Hz，20ms 起音让声音“鼓起来”，再分两段衰减
  const o1 = actx.createOscillator(), g1 = actx.createGain();
  o1.type = "sine";
  o1.frequency.setValueAtTime(165, t);
  o1.frequency.exponentialRampToValueAtTime(70, t + 0.045);
  g1.gain.setValueAtTime(0.0001, t);
  g1.gain.exponentialRampToValueAtTime(gain, t + 0.020);
  g1.gain.exponentialRampToValueAtTime(gain * 0.35, t + 0.078);
  g1.gain.exponentialRampToValueAtTime(0.0009, t + 0.205);
  o1.connect(g1); g1.connect(out);

  // 95Hz 鼓皮层：把 60–120Hz 填满，听感更“厚”而不是更“响”
  const o2 = actx.createOscillator(), g2 = actx.createGain();
  o2.type = "sine";
  o2.frequency.setValueAtTime(95, t);
  g2.gain.setValueAtTime(0.0001, t);
  g2.gain.exponentialRampToValueAtTime(gain * 0.45, t + 0.028);
  g2.gain.exponentialRampToValueAtTime(gain * 0.15, t + 0.095);
  g2.gain.exponentialRampToValueAtTime(0.0009, t + 0.190);
  o2.connect(g2); g2.connect(out);

  o1.start(t); o1.stop(t + 0.24);
  o2.start(t); o2.stop(t + 0.22);
}

/* 硬降（历史版本 H7）：215→55Hz 的底鼓给重量，3kHz 击打点给清脆，
   850→380Hz 短噪声给“实体”，150Hz 低通噪声补一层厚度。 */
function sfxHardDrop(){
  if(!tune.sound) return;
  if(!ensureAudio()) return;
  const t = actx.currentTime + 0.004;
  sfxKick(t, { freqFrom:215, freqTo:55, sweep:0.055, decay:0.22, gain:0.098 });
  sfxHiss(t, 0.008, { filterType:"bandpass", freq:3000, to:2200, q:1.2, gain:0.038, wet:false });
  sfxHiss(t + 0.004, 0.040, { filterType:"bandpass", freq:850, to:380, q:1.0, gain:0.038, wet:false });
  sfxHiss(t + 0.006, 0.12, { filterType:"lowpass", freq:150, q:0.9, gain:0.030, wet:false });
}

/* 锁定（历史版本 L7）：同一族底鼓但起音更低、下扫更短、音量约六成半，
   没有低频厚度层，听感是“咚”的轻放而不是硬降那一下重击。 */
function sfxLock(){
  if(!tune.sound) return;
  if(!ensureAudio()) return;
  const t = actx.currentTime + 0.004;
  sfxKick(t, { freqFrom:180, freqTo:66, sweep:0.042, decay:0.13, gain:0.075 });
  sfxHiss(t, 0.007, { filterType:"bandpass", freq:2400, to:1800, q:1.2, gain:0.030, wet:false });
  sfxHiss(t + 0.004, 0.030, { filterType:"bandpass", freq:700, to:340, q:1.0, gain:0.030, wet:false });
}

let lastMoveSfxAt = -1;
function moveSfx(kind){
  if(!tune.sound) return;
  if(!ensureAudio()) return;
  const now = actx.currentTime;
  const gap = kind === "h" ? 0.022 : 0.028;
  if(now - lastMoveSfxAt < gap) return;
  lastMoveSfxAt = now;
  try{
    /* 软降（历史版本 S6）：2.6→2.0kHz 的窄带噪声给锐度，再叠一个 800Hz 的短三角波给一点实体感。
       两段都 ≤12ms，连续下落时是一串清楚的刻度。 */
    if(kind !== "h"){
      sfxHiss(now, 0.009, { filterType:"bandpass", freq:2600, to:2000, q:1.3, gain:0.009, wet:false });
      sfxTone(800, now, 0.012, { type:"triangle", gain:0.006, wet:false });
      return;
    }
    const o = actx.createOscillator(), g = actx.createGain();
    const flt = actx.createBiquadFilter();
    o.type = "triangle";
    o.frequency.setValueAtTime(320, now);
    flt.type = "highpass";
    flt.frequency.value = 120;
    flt.Q.value = 0.7;
    const peak = 0.014 * SOURCE_GAIN;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(peak, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0015, now + 0.022);
    o.connect(flt); flt.connect(g); g.connect(sfxMaster);
    o.start(now); o.stop(now + 0.03);
  }catch(e){}
}

/* SECTION: bgm bridge
   ------------------------------------------------------------
   背景音乐是「可选脚本」src/shared/bgm.js：只有玩家页的 manifest 挂它，
   实验室页 / 挖掘挑战页没有 window.BlockfallBGM，所以这里每个调用都必须
   能在它不存在时安全 no-op（不要直接写 BlockfallBGM.start()）。

   状态收敛只有一处 syncBgm()：
     进行中 → 播放；暂停 / 设置弹窗 → 压低 + 闷掉高频；结束 → 收尾和弦；
     设置里关掉音乐 / 不在局中 → 停。
   局势每 160ms 采样一次交给配乐（高度 / 待受垃圾 / 连击 / B2B / 等级），
   由 bgm.js 自己做风险分级与乐器分层。 */
/* 截图 / 像素 / 布局自检（#xxxautotest、#xxxshot）时不启动配乐：
   那些测试用 rAF / 定时器逐帧比对，不需要音频线程，也避免无手势时 AudioContext
   反复 resume 失败刷控制台。用户正常打开页面不受影响。 */
let bgmTestOff = false;
try{ bgmTestOff = /(?:autotest|shot)=/.test(String(location.hash || "")); }catch(e){}
function bgmApi(){
  if(bgmTestOff) return null;
  try{ return (typeof window !== "undefined" && window.BlockfallBGM) || null; }catch(e){ return null; }
}
function bgmMusicOn(){ return tune.music !== false; }
function syncBgm(){
  const b = bgmApi();
  if(!b) return;
  try{
    if(!bgmMusicOn() || !running || over){
      b.setEnabled(false);
      return;
    }
    /* 先 setEnabled（必要时建 AudioContext），再设音量 / 动态开关：
       bgm.js 在引擎还没建好时会把音量与开关暂存，建好后立即补应用。 */
    b.setEnabled(true);
    b.setVolume(tune.musicVolume == null ? 0.55 : tune.musicVolume);
    b.setDynamic(tune.bgmDynamic !== false);
    b.setPaused(!!paused);
  }catch(e){}
}
function bgmPauseMusic(on){
  const b = bgmApi();
  if(!b) return;
  try{ b.setPaused(!!on); }catch(e){}
}
/* 结束音单独走：finish() 里 running 已经变 false，syncBgm 会把音乐停掉，
   所以这里直接给配乐一条「收尾和弦 + 淡出」的指令。 */
function bgmEndMusic(){
  const b = bgmApi();
  if(!b || !bgmMusicOn()) return;
  try{ b.gameOver(); }catch(e){}
}
function bgmAccent(type, data){
  const b = bgmApi();
  if(!b || !bgmMusicOn()) return;
  try{ b.accent(type, data); }catch(e){}
}
/* 局势采样：只在真正游玩时推进；暂停 / 结束不喂数据，避免风险值漂移 */
let bgmStateAcc = 0;
function bgmTick(dt){
  const b = bgmApi();
  if(!b || !bgmMusicOn()) return;
  bgmStateAcc += dt;
  if(bgmStateAcc < 160) return;
  bgmStateAcc = 0;
  try{
    b.setState({
      height: stackHeight(board),
      pending: atkTotal(playerAtk) + (playerGarbagePending | 0) + (backfirePending | 0),
      combo: combo > 0 ? combo : 0,
      b2b: !!b2b,
      level: level,
      pieces: pieces
    });
  }catch(e){}
}
/* 切后台时把音乐压低（不是停掉）：回来时按当前暂停状态恢复 */
try{
  document.addEventListener("visibilitychange", function(){
    const b = bgmApi();
    if(!b || !bgmMusicOn()) return;
    try{ b.setPaused(document.hidden ? true : !!paused); }catch(e){}
  });
}catch(e){}

/* SECTION: hud */
const el = function(id){ return document.getElementById(id); };
function ppsNow(){ return playMs > 0 ? pieces / (playMs / 1000) : 0; }
/* HOLD 下方的消行信息：显示 1 秒，再用 1 秒淡出；又有新消行就直接替换并重新计时。
   B2B 那一行不参与淡出，由 renderB2b() 按当前链条状态常驻显示。 */
const CLEAR_HOLD_MS = 1000, CLEAR_FADE_MS = 2000;
function updateClearFade(){
  let a;
  if(clearInfoMs <= CLEAR_HOLD_MS) a = 1;
  else if(clearInfoMs >= CLEAR_HOLD_MS + CLEAR_FADE_MS) a = 0;
  else a = 1 - (clearInfoMs - CLEAR_HOLD_MS) / CLEAR_FADE_MS;
  const s = a.toFixed(3);
  for(const id of ["clrSpin", "clrLines", "clrCombo"]){
    const node = el(id);
    if(node) node.style.opacity = s;
  }
  // BOT 侧同一套「常显 + 淡出」，只是各自独立计时
  let ba;
  if(botClearInfoMs <= CLEAR_HOLD_MS) ba = 1;
  else if(botClearInfoMs >= CLEAR_HOLD_MS + CLEAR_FADE_MS) ba = 0;
  else ba = 1 - (botClearInfoMs - CLEAR_HOLD_MS) / CLEAR_FADE_MS;
  const bs = ba.toFixed(3);
  for(const id of ["botClrSpin", "botClrLines", "botClrCombo"]){
    const node = el(id);
    if(node) node.style.opacity = bs;
  }
}
function renderB2b(){
  const node = el("clrB2b");
  if(!node) return;
  node.textContent = (b2b && b2bChain >= 1) ? ("B2B ×" + b2bChain) : "";
}
function renderClearInfo(){
  const linesEl = el("clrLines");
  if(!linesEl) return;
  const spinEl = el("clrSpin");
  spinEl.textContent = lastClear.spin || "";
  /* Spin 栏颜色跟随造成本次 Spin 的方块；普通消行 / 清空后恢复默认色。 */
  spinEl.style.color = lastClear.spin && lastClear.piece && COLOR[lastClear.piece] ? COLOR[lastClear.piece] : "";
  linesEl.textContent = lastClear.lines ? (CLEAR_WORD[lastClear.lines] || (lastClear.lines + " LINES")) : "";
  const comboEl = el("clrCombo");
  comboEl.textContent = "";
  if(lastClear.combo > 0){
    const num = document.createElement("b");
    num.textContent = lastClear.combo;
    comboEl.appendChild(num);
    comboEl.appendChild(document.createTextNode("COMBO"));
  }
  renderB2b();
  updateClearFade();
}
function updateHud(){
  // 数值在桌面端显示于左下的本局状态卡，窄屏则由顶部的 chips 显示，两边都写一份
  const put = function(ids, v){
    for(const id of ids){ const node = el(id); if(node) node.textContent = v; }
  };
  put(["hScore", "sScore"], score);
  put(["hLines", "sLines"], lines);
  put(["hLevel", "sLevel"], masterMode() ? ("M" + Math.max(10, level - 10)) : level);
  el("sMode").textContent = versusMode() ? ("人机对战 · " + versusPresetInfo().short) : (garbageTrainMode() ? ("垃圾训练 波" + gtWaves) : (soloNukeMode() ? "核弹练习" : (soloBackfireMode() ? "反噬练习" : (practiceMode() ? "练习" : (masterMode() ? "大师" : "马拉松")))));
  el("sSpeed").textContent = gravityText();
  el("sTime").textContent = fmtTime(playMs);
  el("sPps").textContent = ppsNow().toFixed(2);
  el("btnPause").textContent = paused ? "继续" : "暂停";
  /* 只改文本节点：别用 textContent（会把「重开」按钮里的进度条 <i> 一起清掉） */
  (function(){
    const b = el("btnStart");
    if(!b) return;
    const label = (running && !over) ? "重开" : "开始";
    let tn = null;
    for(let i = 0; i < b.childNodes.length; i++){
      if(b.childNodes[i].nodeType === 3){ tn = b.childNodes[i]; break; }
    }
    if(tn){ if(tn.nodeValue !== label) tn.nodeValue = label; }
    else b.insertBefore(document.createTextNode(label), b.firstChild);
  })();
  /* 单人反噬/核弹练习：提供「结算本局」按钮，不必自己堆到顶就能看评估卡 */
  const settleBtn = el("btnSettle");
  if(settleBtn){
    const showSettle = (soloBackfireMode() || soloNukeMode()) && running && !over;
    settleBtn.style.display = showSettle ? "" : "none";
    settleBtn.disabled = !showSettle;
  }
  if(level !== hudLevel){ hudLevel = level; renderTuneHints(); } // 升级后刷新右侧“重力”显示
}
function keyName(code){
  if(!code) return "未设置";
  if(code.indexOf("+") >= 0){ // 组合键：Ctrl+KeyZ → Ctrl+Z
    const parts = code.split("+");
    const last = parts.pop();
    return parts.join("+") + "+" + keyName(last);
  }
  if(KEY_LABELS[code]) return KEY_LABELS[code];
  if(code.indexOf("Key") === 0) return code.slice(3);
  if(code.indexOf("Digit") === 0) return code.slice(5);
  if(code.indexOf("Numpad") === 0) return "小键盘" + code.slice(6);
  return code;
}
function renderKeySummary(){
  const box = el("keySummary");
  if(!box) return; // 游玩界面已不再重复展示键位（键位在设置里看）
  box.textContent = "";
  for(const a of ACTIONS){
    const d = document.createElement("div"); d.className = "stat";
    const s = document.createElement("span"); s.textContent = a[1];
    const b = document.createElement("b"); b.textContent = keyName(keys[a[0]]);
    d.appendChild(s); d.appendChild(b); box.appendChild(d);
  }
  renderTuneHints();
}
function renderTuneHints(){
  const hint = el("ctrlHint");
  if(!hint) return; // 游玩界面已不再重复展示手感参数（都在设置里）
  hint.textContent = "";
  const tips = [
    ["模式", garbageTrainMode() ? ("垃圾训练 波" + gtWaves) : (soloNukeMode() ? "核弹练习" : (soloBackfireMode() ? "反噬练习" : (practiceMode() ? "练习" : (masterMode() ? "大师" : "马拉松"))))],
    ["重力", gravityText() + (speedG() >= 20 ? " · 20G（1200 格/秒）" : "")],
    ["DAS", tune.das + "ms"],
    ["ARR", tune.arr === 0 ? "即至" : tune.arr + "ms"],
    ["软降", tune.sdf === 0 ? "即落" : tune.sdf + "ms"],
    ["锁定", lockText()],
    ["出块", tune.spawnWait + "ms"],
    ["重置上限", practiceMode() ? "∞" : (tune.resets + " 次")]
  ];
  for(const t of tips){
    const d = document.createElement("div"); d.className = "stat";
    const s = document.createElement("span"); s.textContent = t[0];
    const b = document.createElement("b"); b.textContent = t[1];
    d.appendChild(s); d.appendChild(b); hint.appendChild(d);
  }
}

/* SECTION: 人机对战（versus）
   右侧 BOT 拥有一套独立的场地状态（BotField），规则与玩家一致：
   零重力、锁定延迟 / 重置次数无限、同一套 SRS 踢墙表。
   BOT 不能直接改场地：它只能返回动作字符串，由 applyBotAction() 施加（等价于模拟按键）。
   可替换的 AI 接口：
     window.MatchBot.install({ name: "我的BOT", next(state) { return "left" | "right" | "cw" | "ccw" | "180" | "soft" | "hard" | "hold" | null; } })
   state = { board, hold, next, cur, pieces, canHold }
   board 为 TOT×COLS 的二维数组，空格为 null，否则为方块类型字符串 "I"/"J"/... */
let vsPieceUid = 0;
/* ---------- 一块「BOT / 对手」场地 ----------
   一个实例 = 一块独立场地（棋盘 / 队列 / 当前块 / Hold / 待受攻击 / 计划 / 统计）。
   1v1（玩家页、实验室页）用下面的单例 `BotField`：它的 atk / garbagePending / plan / prePlan
   用 getter/setter 直接代理到引擎原来的全局变量（botAtk / botGarbagePending / vsBotPlan /
   vsBotPrePlan），所以 1v1 行为与重构前完全一致；
   3~8 人混战用 `makeBotField({...})` 另建 N-1 个实例，每个实例自带这些状态，互不干扰。 */
function makeBotField(cfg){
  const C = cfg || {};
  const F = {
    board: [], bag: [], queue: [], queueEnd: [], cur: null, hold: null, canHold: true,
    pieces: 0, lines: 0, dead: false, combo: -1, b2b: false, b2bChain: 0,
    clearing: null, clearAcc: 0, spawnWait: null, spawnHold: false, clutchPending: false,
    /* 混战 / PPS：按当前规则下落 + 锁定延迟；1v1 lead/alt 保持 0G（不传 gravity） */
    gravityOn: !!C.gravity, gravAcc: 0, lockAcc: 0, grounded: false,
    /* 与玩家侧共用 fieldTouchLockReset / fieldStepForcedFall 的落块状态 */
    lastAction: "spawn", lastKick: 0, lockResets: 0, lockFloorRow: 0, forcedFall: false, forceLock: false,
    gravityDroppedTick: false, gravityActive: false,
    /* 实例自带的「进攻 / 受击 / 计划」状态；legacy 单例在下面被 defineProperty 覆盖成全局代理 */
    atk: [], garbagePending: 0, plan: [], prePlan: [], uid: 0,
    stats: C.stats || { pieces: 0, lines: 0, clear: [0, 0, 0, 0, 0], atk: 0, taken: 0, maxH: 0, spin: 0 },
    name: C.name || "", side: C.side || "B",
    /* 音效 / HOLD 下方消行文字 / 对战日志：混战里这些只给主场地或干脆关掉 */
    sound: C.sound !== false, clearInfo: C.clearInfo !== false, log: C.log !== false,
    onAttack: typeof C.onAttack === "function" ? C.onAttack : function(){},
    onClear: typeof C.onClear === "function" ? C.onClear : null
  };
  if(C.legacy){
    Object.defineProperty(F, "atk", { get: function(){ return botAtk; }, set: function(v){ botAtk = v; } });
    Object.defineProperty(F, "garbagePending", { get: function(){ return botGarbagePending; }, set: function(v){ botGarbagePending = v; } });
    Object.defineProperty(F, "plan", { get: function(){ return vsBotPlan; }, set: function(v){ vsBotPlan = v; } });
    Object.defineProperty(F, "prePlan", { get: function(){ return vsBotPrePlan; }, set: function(v){ vsBotPrePlan = v; } });
    Object.defineProperty(F, "stats", { get: function(){ return vsStats.B; } });
    F.traceBegin = function(p){ try{ botTraceBegin(p); }catch(e){} };
    F.traceEnd = function(p){ try{ botTraceEnd(p); }catch(e){} };
    F.checkPreview = function(p){ try{ botCheckPreview(p, "__botPreviewRefB"); }catch(e){} };
    F.logEvent = function(msg){ try{ vsLogEvent("B", msg); }catch(e){} };
    F.nextUid = function(){ return ++vsPieceUid; };
    F.onAttack = function(atk){
      const before = atkTotal(playerAtk);
      resolveAttack(botAtk, playerAtk, atk);
      /* 只有真的压进玩家攻击条才闪（被玩家自己待受抵消掉的部分不算「受击」） */
      if(atkTotal(playerAtk) > before) flashAttackSource();
    };
    F.takeGarbage = function(lines){ botTakeGarbage(lines); };
  } else {
    F.traceBegin = function(){};
    F.traceEnd = function(){};
    F.checkPreview = function(){};
    F.logEvent = function(){};
    F.nextUid = function(){ return ++F.uid; };
    F.takeGarbage = function(lines){
      const hole = Math.floor(garbRand() * COLS);
      const topout = riseGarbageRowsOn(F.board, lines, hole, function(){ return { t: "G", id: ++F.uid }; });
      if(F.cur && !liftPieceOnRise(F.cur, F.fits)){ F.dead = true; F.cur = null; }
      if(topout) F.dead = true;
    };
  }
  const makeBoard = function(){ const b = []; for(let r=0;r<TOT;r++) b.push(new Array(COLS).fill(0)); return b; };
  /* 每块场地的方块序列来源：
     · legacy（1v1 单例）：完全走原来的两条路（同序列 = seqNext("B")，否则 botBagRand()）；
     · 混战实例：
       - 「同序列」开启 → seqNext("M1"…"M8") 各自独立游标走同一条 seqBags → 每名玩家第 N 块都相同；
       - 关闭 → 本实例自己的 7-bag 随机流（种子 = 本局种子 ^ 序号），与谁先抽块无关 → 同种子可复现。 */
  F.seqKey = C.legacy ? "B" : ("M" + (((C.index | 0) + 1) >>> 0));
  F.bagState = 0;
  F.bagRand = function(){
    if(!F.bagState) return Math.random();
    let x = F.bagState;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    F.bagState = x;
    return x / 4294967296;
  };
  if(!C.legacy){
    const seed0 = (typeof bagSeedActive === "function") ? (bagSeedActive() >>> 0) : 1;
    F.bagState = ((seed0 ^ Math.imul(0x9E3779B9, (C.index | 0) + 1)) >>> 0) || 1;
  }
  F.reset = function(empty){
    F.board = makeBoard(); F.bag = []; F.queue = []; F.queueEnd = [];
    F.cur = null; F.hold = null; F.canHold = true; F.pieces = 0; F.lines = 0; F.dead = false;
    F.combo = -1; F.b2b = false; F.b2bChain = 0;
    F.clearing = null; F.clearAcc = 0; F.spawnWait = null; F.spawnHold = false; F.clutchPending = false;
    F.gravAcc = 0; F.lastAction = "spawn"; F.lastKick = 0;
    fieldResetLockState(F);
    F.atk.length = 0; F.garbagePending = 0; F.plan = []; F.prePlan = [];
    const s = F.stats;
    s.pieces = 0; s.lines = 0; s.clear = [0, 0, 0, 0, 0]; s.atk = 0; s.taken = 0; s.maxH = 0; s.spin = 0;
    F.ensureQueue();
    /* empty=true：只重置成空场 + 填好队列，不出第一块（混战倒计时期间用，倒计时结束再统一 F.spawn()） */
    if(!empty) F.spawn();
  };
  F.ensureQueue = function(){
    /* 【挖掘挑战页 additive 钩子】BOT 实时试做：右场地重放题面解法，队列必须与左侧题面完全相同。
       其它页面 window.__digBotQueue 不存在 → 完全走原逻辑。 */
    if(C.legacy && typeof window !== "undefined" && window.__digBotQueue){
      const dq = window.__digBotQueue;
      while(F.queue.length < 6 && dq.idx < dq.list.length){
        F.queue.push(dq.list[dq.idx++]);
        F.queueEnd.push(dq.idx % 7 === 0);
      }
      if(dq.idx >= dq.list.length && F.queue.length === 0) dq.exhausted = true;
      return;
    }
    while(F.queue.length < 6){
      /* 「同序列」：每名玩家一个独立游标，走同一条 seqBags → 大家的第 N 块完全一样。
         1v1 用 "B"（保持原行为），混战每个实例用 M1…M8。 */
      if(labSameSeq){
        const key = F.seqKey;
        const t = seqNext(key);
        F.queue.push(t); F.queueEnd.push(seqCursor[key].pos === 7);
        continue;
      }
      /* 独立序列：1v1 用共享的 botBagRand（原行为）；
         混战实例用本场地自己的 bagRand（种子由本局种子 + 序号派生，可复现） */
      if(!F.bag.length){
        F.bag = TYPES.slice();
        for(let i=F.bag.length-1;i>0;i--){
          const j = Math.floor((C.legacy ? botBagRand() : F.bagRand()) * (i + 1));
          const t = F.bag[i]; F.bag[i] = F.bag[j]; F.bag[j] = t;
        }
      }
      const t = F.bag.pop();
      F.queue.push(t); F.queueEnd.push(F.bag.length === 0);
    }
  };
  F.fits = function(type, rot, x, y){
    return boardFitsOn(F.board, type, rot, x, y);
  };
  /* 下落走共享规则：自然重力（fieldStepFall → dropOne）与显式 soft 动作都使 lastAction=fall、
     落到新最低行时补满锁定重置，和玩家 tryMove(0,1) 完全同义。 */
  F.canFall = function(){ return !!F.cur && F.fits(F.cur.type, F.cur.rot, F.cur.x, F.cur.y + 1); };
  F.dropOne = function(){
    if(!F.cur) return false;
    if(!F.fits(F.cur.type, F.cur.rot, F.cur.x, F.cur.y + 1)) return false;
    F.cur.y += 1;
    fieldAfterDescend(F);
    if(F.gravityActive) F.gravityDroppedTick = true; // 标记本帧自然重力已消耗这一格的软降额度
    return true;
  };
  F.lockNow = function(){ F.lock(); };
  /* 出块窗口的适配器钩子：与玩家共用 fieldStepSpawnWindow。 */
  F.collapseCleared = function(){ F.collapse(); };
  F.spawnBlocked = function(){ return C.legacy && turnSpawnBlockedFor("B", F.pieces, pieces); };
  F.spawnFromWindow = function(){ F.spawn(); };
  /* spawn(type, fromHold)：
     · fromHold=true 表示「Hold 换牌重新生成块」→ 只生成块，**不抬垃圾**（和玩家侧同规则）；
     · 抬垃圾只发生在正常出块入口，且此时 cur 一定为 null（先抬垃圾 → 再取块 → 再找生成位）；
     · 如果 hard 之后还排了动作（见 vsBotPrePlan），开头的 cw/ccw 作为下一块的「预旋转」参与生成位判定，
       这样极端情况下能生成在「旋转后」才放得下的位置。 */
  F.spawn = function(type, fromHold){
    /* 绝对回合制：不是 BOT 的回合 → 不出块（连开局那块也不出，且不消耗队列）；
       等轮到 BOT 时 F.update 的 spawnHold 分支会自己调 F.spawn()。 */
    if(C.legacy && !type && turnSpawnBlockedFor("B", F.pieces, pieces)){ F.spawnHold = true; return; }
    F.spawnHold = false;   // 真正出块了：等待态清掉（正常路径由 F.update 在出块前清；这里兜底）
    if(!fromHold && F.garbagePending > 0){
      const g = F.garbagePending; F.garbagePending = 0;
      F.takeGarbage(g);
      if(F.dead) return;
    }
    F.ensureQueue();
    let t = type;
    if(!t){ t = F.queue.shift(); F.queueEnd.shift(); F.ensureQueue(); }
    const preRot = fieldTakePreRot(F);
    let spot = findSpawnSpotOn(F.board, t, preRot);
    /* 同玩家侧：clutchPending 表示「上一次锁定消了行」，不在出块时清；
       本次 Hold 换出的块如果生成区仍被堵，也能 Clutch 抬升（下一次锁定再刷新）。 */
    if(!spot && F.clutchPending) spot = findSpawnClutchOn(F.board, t, preRot);
    if(!spot){ F.dead = true; F.cur = null; return; } // 顶出：停手，等下一局
    F.cur = { type:t, rot:spot.rot, x:spot.x, y:spot.y };
    F.lastAction = "spawn"; F.lastKick = spot.kick || 0;
    F.gravAcc = 0;
    fieldResetLockState(F);   // 与玩家 spawn 共用：锁重置 / 最低行 / 强制下落全部复位
    F.canHold = true;
    fieldFlushPreToPlan(F);   // 预输入里剩下的非旋转动作，放回计划头部按普通动作执行
    F.traceBegin(F.cur);
  };
  /* 横移 / 旋转 / 180° / 软降全部走玩家同一套共享状态机：
     move → lastAction=move + 消耗一次锁定重置（耗尽转强制下落，返回值同玩家 DAS）；
     rotate → SRS/SRS+ 或 KICK_180，O 块成功旋转同样消耗重置；
     drop → 与自然重力共用 dropOne/fieldAfterDescend。 */
  F.move = function(dx){
    return fieldMoveHorizontal(F, dx, resetLimit(), lockDelayMs());
  };
  F.rotate = function(dir){
    return !!fieldTryRotate(F, dir, resetLimit(), lockDelayMs());
  };
  F.rotate180 = function(){ return !!fieldTryRotate(F, 2, resetLimit(), lockDelayMs()); };
  F.drop = function(){ return fieldSoftDropAction(F); };
  F.holdPiece = function(){
    if(!F.cur || !F.canHold) return false;
    const prev = F.hold;
    F.hold = F.cur.type;
    F.spawn(prev || undefined, true);   // Hold：只重新生成块，不抬垃圾
    F.canHold = false;
    return true;
  };
  F.hardDrop = function(){
    if(!F.cur) return false;
    /* 和玩家侧一致：只有「原地硬降」（旋转入位后位移为 0）才保留 lastAction = rotate，
       否则旋在空中再掉下去也被判成 T-Spin —— 之前那些「没做出来却算 Mini T-Spin」就是这个。 */
    let moved = 0;
    while(F.fits(F.cur.type, F.cur.rot, F.cur.x, F.cur.y + 1)){ F.cur.y += 1; moved++; }
    if(moved > 0) F.lastAction = "drop";
    F.lock();
    return true;
  };
  /* ---- 诊断：锁定时检查「重叠 / 悬空 / 越界」 ----------------------------------
     BOT「放错」最典型的表现就是这三类：块压进了已有方块、锁在空中、或者落到界外。
     命中就记一条日志（环形缓冲，最多 40 条），跑测试时一出现就停下来分析。 */
  let botLockLog = [];
  function botCheckLock(board, cells){
    const bad = { overlap: 0, float: 0, oob: 0 };
    let canFall = true;
    for(let i=0;i<cells.length;i++){
      const c = cells[i][0], r = cells[i][1];
      if(c < 0 || c >= COLS || r < 0 || r >= TOT){ bad.oob++; canFall = false; continue; }
      if(board[r][c]) bad.overlap++;
      /* 悬空判定：整块往下挪一格如果仍然完全合法，说明它锁在空中。
         不能按「每个格子下面都有东西」判 —— Z/S/J/L 这类形状本来就有格子是悬在空中的。 */
      const nr = r + 1;
      if(nr >= TOT || (nr >= 0 && board[nr][c])) canFall = false;
    }
    if(canFall) bad.float = 1;
    return bad;
  }
  function botLogLock(board, cur, cells, bad){
    const rows = [];
    let top = TOT;
    for(let i=0;i<cells.length;i++) if(cells[i][1] < top) top = cells[i][1];
    for(let r=Math.max(0, top-2); r<Math.min(TOT, top+6); r++){
      let s = "";
      for(let c=0;c<COLS;c++) s += board[r][c] ? "#" : ".";
      rows.push(r + ":" + s);
    }
    botLockLog.push({ t: Date.now(), type: cur.type, rot: cur.rot, x: cur.x, y: cur.y,
      overlap: bad.overlap, float: bad.float, oob: bad.oob, rows: rows });
    if(botLockLog.length > 40) botLockLog.shift();
    try{ console.warn("BOT 落子异常", JSON.stringify(botLockLog[botLockLog.length-1])); }catch(e){}
  }
  try{ window.__botLockLog = botLockLog; }catch(e){}   // 测试/调试出口
  F.lock = function(){
    if(!F.cur) return;
    let _bacts = [];
    /* 精确时钟同步也在攻击结算分支内统一执行，保证自动锁/动作锁看到同一截止时刻。 */
    if(C.legacy){
      try{ const _btr = botTraceGet("B"); if(_btr && _btr.acts) _bacts = _btr.acts.slice(); }catch(e){}
    }
    F.traceEnd(F.cur);
    F.checkPreview(F.cur);
    const cells = occupied(F.cur.type, F.cur.rot, F.cur.x, F.cur.y);
    /* BOT 侧逐块快照：和玩家侧 playLog 同口径，导出后可直接看 BOT 堆叠/换牌 */
    if(C.legacy){
      try{
        botPlayLog.push({ type:F.cur.type, board:botBoardLines(), next:F.queue.slice(0,5), hold:F.hold||null,
          rot:F.cur.rot, x:F.cur.x, y:F.cur.y, lines:0,
          holdUsed: _bacts.indexOf("hold") >= 0, acts: _bacts, at:Date.now() });
        if(botPlayLog.length > 800) botPlayLog.shift();
      }catch(e){}
    }
    const badLock = botCheckLock(F.board, cells);
    if(badLock.overlap || badLock.float || badLock.oob) botLogLock(F.board, F.cur, cells, badLock);
    // Spin 判定：T 先走三角规则；All-Mini 开启时再用不可动规则判所有块的 Mini Spin（共享实现，和玩家侧同口径）
    const spinDetected = detectSpinOn(F.board, F.cur.type, F.cur.rot, F.cur.x, F.cur.y, F.lastAction, F.lastKick, tune.allMini === true);
    const spin = spinDetected.spin ? spinDetected : null;
    const id = F.nextUid();
    /* 写方块 + 扫满行：和玩家侧共用同一份实现 */
    const full = writePieceCellsOn(F.board, F.cur.type, F.cur.rot, F.cur.x, F.cur.y, function(){ return { t: F.cur.type, id: id }; });
    if(C.legacy){ try{ if(botPlayLog.length) botPlayLog[botPlayLog.length-1].lines = full.length; }catch(e){} }
    if(full.length){
      /* 和玩家侧一致：满行先标成「正在消除」，塌陷推迟到动画结束（F.update 里做）——
         否则右侧的满行会瞬间消失，看不到闪白和塌陷，也没有出块间隔。 */
      F.lines += full.length;
      F.clearing = full;
      F.clearAcc = 0;
    }
    F.clutchPending = full.length > 0;   // 和玩家侧同口径：本次锁定消了行 → 下一次锁定前出块 / Hold 换牌都可 Clutch
    /* 机器人的攻击要和玩家侧同一套规则：全消 / B2B / Combo 都会影响附加伤害。
       以前这里写死 attackLines(n, spin, false, false)，所以右边连续消行（Combo）
       和 B2B 的附加攻击全丢了。 */
    let perfectAfter = false;
    if(full.length > 0){
      perfectAfter = true;
      /* 满行马上要消掉，所以判「全消」时要跳过它们（场地还没塌陷） */
      const fullSet = {}; for(const r of full) fullSet[r] = 1;
      for(let r=0;r<TOT && perfectAfter;r++){
        if(fullSet[r]) continue;
        for(let c=0;c<COLS;c++) if(F.board[r][c]){ perfectAfter = false; break; }
      }
    }
    if(perfectAfter && F.clearInfo && typeof showBotAllClear === "function") showBotAllClear();
    const hardBot = full.length >= 4 || (spin && spin.spin && full.length > 0) || perfectAfter;
    const isB2Bbot = full.length > 0 && hardBot && !!F.b2b;
    const comboNow = full.length > 0 ? (F.combo + 1) : F.combo;
    const extraAtkBot = full.length > 0 ? sfxComboAttack(comboNow) : 0;
    // 对战：消行 -> 产生攻击（先抵消自己，再送给对手）；没消行 -> 吃下最下方一波
    if(versusMode()){
      /* BOT 与玩家调用同一精确同步：动作锁定 / 重力自动锁都先结算到此刻为止已成熟的波。
         typeof 保护：服务端 / 单元测试只抽纯场地规则时没有浏览器战斗时钟。 */
      if(typeof versusSyncCombatClock === "function") versusSyncCombatClock(gameNow());
      const st = F.stats;
      st.pieces++;
      if(full.length > 0){
        st.lines += full.length; st.clear[full.length] = (st.clear[full.length] || 0) + 1;
        if(spin) st.spin++;
        const atk = attackLines(full.length, spin || { spin:false }, isB2Bbot, perfectAfter, extraAtkBot);
        if(atk > 0){
          st.atk += atk;
          /* 附带这次消行的音效参数：混战里别的玩家吃到这波攻击时，要能复现**完全相同**的消行音 */
          F.onAttack(atk, { n: full.length, spin: spin, b2b: isB2Bbot, extra: extraAtkBot, perfect: perfectAfter, combo: comboNow });
        }
        if(C.legacy && window.__atkClear){
          try{ window.__atkClear("B", { n:full.length, spin:!!(spin && spin.spin), mini:!!(spin && spin.mini),
            b2b:isB2Bbot, pc:perfectAfter, combo:comboNow, chain:isB2Bbot ? F.b2bChain + 1 : 0,
            atk:atk, comboAtk:extraAtkBot }); }catch(e){}
        }
        if(F.log) F.logEvent("消" + full.length + "行（" + F.cur.type + (spin ? "/" + spinDisplayText(spin) : "") + (isB2Bbot ? "/B2B" : "") + (comboNow > 1 ? "/C" + comboNow : "") + (perfectAfter ? "/PC" : "") + "）攻" + atk + " 待受" + atkTotal(F.atk));
        if(F.onClear){
          try{ F.onClear({ n: full.length, spin: !!(spin && spin.spin), mini: !!(spin && spin.mini),
            b2b: isB2Bbot, pc: perfectAfter, combo: comboNow, chain: isB2Bbot ? F.b2bChain + 1 : 0,
            atk: atk, comboAtk: extraAtkBot }); }catch(e){}
        }
      } else if(F.atk.length){
        const g = F.atk.shift();
        F.garbagePending += g; st.taken += g;
        if(F.log) F.logEvent("无消行 吃垃圾 " + g + " 行（余 " + atkTotal(F.atk) + "）");
      }
      st.maxH = Math.max(st.maxH, stackHeight(F.board));
    }
    /* BOT 侧落地 / 消行：直接复用玩家侧那三个音效函数，音色和音量完全一致 */
    /* BOT 侧 combo 与消行信息：和左侧同一套措辞（SINGLE/DOUBLE/... + T-Spin + COMBO） */
    F.combo = full.length ? (F.combo + 1) : -1;
    if(full.length > 0){
      if(hardBot) F.b2bChain = isB2Bbot ? (F.b2bChain + 1) : 0;
      else F.b2bChain = 0;
      F.b2b = hardBot;
    }
    if(F.sound && tune.sound){
      try{
        if(full.length){
          sfxClear(full.length, spin, isB2Bbot, extraAtkBot);
          /* B2B 的「那一记镲声」和左侧同一条规则：左侧 applyScore 里有
             `if(isB2B) sfxCymbal()`，这里以前只调了 sfxClear（只有音级上移、没有镲），
             所以右侧连续四消听起来「没有 B2B 音效」。 */
          if(isB2Bbot) sfxCymbal();
          if(perfectAfter) sfxPerfectClear();
          if(F.combo > 0) sfxCombo(F.combo);
        }else if(!(spin && spin.spin)) sfxLock();
      }catch(e){}
    }
    if(F.clearInfo) try{
      const sp = el("botClrSpin"), ls = el("botClrLines"), bb = el("botClrB2b"), cb = el("botClrCombo");
      /* 只有「真的消了行」才改写内容：没消行的落子完全不动它。
         否则 BOT 每 ~300ms 落一块就会把文字立刻抹掉，而左侧是保留 1 秒再淡出 —— 这就是看起来不一致的原因。 */
      if(ls && full.length){
        botClearInfoMs = 0;   // 重新开始「常显 1 秒 → 淡出 1 秒」
        sp.textContent = spinDisplayText(spin);
        sp.style.color = spinColorOf(spin);
        ls.textContent = CLEAR_WORD[full.length] || (full.length + " LINES");
        bb.textContent = (isB2Bbot && F.b2bChain >= 1) ? ("B2B ×" + F.b2bChain) : "";
        /* 每次「消行」都重置 Combo 槽：Combo 0（新一串的第一消）就清空。
           断连（没消行）走不到这里，所以不会被清掉；数字用 <b> 包起来，字号与左侧一致。 */
        cb.textContent = "";
        if(F.combo > 0){
          const cn = document.createElement("b");
          cn.textContent = F.combo;
          cb.appendChild(cn);
          cb.appendChild(document.createTextNode("COMBO"));
        }
      }
    }catch(e){}
    F.pieces++;
    /* 绝对回合制：BOT 这块落定 → 轮到玩家（只对 1v1 legacy 单例；混战实例不参与）。 */
    if(C.legacy && versusMode() && versusPreset() === "alt") turnSide = "P";
    F.cur = null;
    /* 有消行 → 等动画结束再塌陷、再出块（见 F.update）；没消行 → 走普通出块间隔 */
    if(!F.clearing) F.spawnWait = 0;
  };
  /* 真正把满行去掉（消行动画结束后调用） */
  F.collapse = function(){
    if(!F.clearing) return;
    const set = {}; for(const r of F.clearing) set[r] = 1;
    const keep = [];
    for(let r=0;r<TOT;r++) if(!set[r]) keep.push(F.board[r]);
    while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
    F.board = keep;
    F.clearing = null; F.clearAcc = 0;
  };
  /* 每帧推进：消行动画 → 塌陷 → 出块间隔 → 真正出块（时长和玩家侧同一套）。
     回合制 1v1：出块间隔走完但本侧领先 2 块 → 进 F.spawnHold，只等对手追平；
     追平当帧立即出块（不重走出块间隔、也不是每 80ms 重试一次）。 */
  F.update = function(dt){
    if(F.dead) return;
    F.gravityDroppedTick = false;
    /* 与玩家主循环相同的 forceLock 优先级：重置耗尽且无法下压 → 下一帧开头原地锁定。 */
    if(F.forceLock){
      F.forceLock = false;
      if(F.cur && !F.clearing) F.lock();
      return;
    }
    /* 消行动画 / 塌陷 / spawnWait / spawnHold 与玩家主循环共用 fieldStepSpawnWindow。 */
    if(fieldStepSpawnWindow(F, dt, clearDelayMs(), Math.max(0, Number(tune.spawnWait) || 0)) !== "idle") return;
    /* 锁定重置耗尽后的强制下压：与玩家主循环共用 fieldStepForcedFall。
       本帧到 MAX_FALL 上限且还要继续时直接返回；其余情况继续走本帧重力。 */
    if(fieldStepForcedFall(F, lockDelayMs())) return;
    /* PPS / 混战场地：下落 + 锁定延迟和玩家场地走同一份 fieldStepFall 与同一套参数。
       1v1 lead/alt 不传 gravity，仍是 0G。 */
    if(F.gravityOn && F.cur){
      F.gravityActive = true;
      try{ fieldStepFall(F, dt, speedMs(), lockDelayMs()); }
      finally{ F.gravityActive = false; }
    }
  };
  F.toState = function(){
    /* 规划器读状态前先精确到期：garbageWaves / garbageOppWaves 只含此刻已 active 的波。 */
    if(versusMode() && typeof versusSyncCombatClock === "function") versusSyncCombatClock(gameNow());
    const b = [];
    for(let r=0;r<TOT;r++){
      const row = [];
      for(let c=0;c<COLS;c++){ const cell = F.board[r][c]; row.push(cell ? cell.t : null); }
      b.push(row);
    }
    return {
      board: b, hold: F.hold, next: F.queue.slice(0, 5),
      cur: F.cur ? { type: F.cur.type, rot: F.cur.rot, x: F.cur.x, y: F.cur.y } : null,
      pieces: F.pieces, canHold: F.canHold,
      b2b: F.b2b, combo: F.combo,
      /* 与内置规划器对齐的补充信息：待受攻击（总量 + 每一波）、消行数、四消数 */
      garbage: versusMode() ? atkTotal(F.atk) : 0,
      garbageOpp: versusMode() ? atkTotal(playerAtk) : 0,
      garbageWaves: versusMode() ? F.atk.slice() : [],
      garbageOppWaves: versusMode() ? playerAtk.slice() : [],
      lines: F.lines,
      /* 四消数：Worker 用 state.quads / state.quadsOpp 喂 vsStats[side].clear[4]，
         少了这两个字段，异步路径的「打完四消后进入 stack 整理 6 块」永远不会触发。
         ⚠ 四消数不在 BotField 自己身上（它只有消行动画用的 F.clearing），在 F.stats.clear 里。 */
      quads: (F.stats && F.stats.clear && F.stats.clear[4]) | 0,
      quadsOpp: (vsStats && vsStats.P && vsStats.P.clear && vsStats.P.clear[4]) | 0,
      /* 显式声明「这份 state 是给右侧对手 BOT 的」：经典规划器用 state.__side 区分 A/B
         （统计归侧 / 目标侧 / 实验室「预判四消」只对 A 生效）。左/实验室 playerState 传 "A"，
         这里补 "B"，让约定不再靠 undefined 的隐含分支（模拟器 makeState 一直两侧都传）。
         内置 DeepSeek-Quad / Hydrogen-TSpin 都不读这个字段。 */
      __side: "B",
      /* Backfire 测试台：让规划器知道「这一手自己打出的攻击会变成下一块的垃圾」 */
      backfire: !!(typeof window !== "undefined" && (window.__backfire || window.__nuke)),
      /* 综合预设（portfolio）：每步比较通用/Backfire/VS 三套预设 */
      portfolio: !!(typeof window !== "undefined" && window.__portfolioBOT),
      /* [VS] 对战模式标识：规划器据此把对战接到 Backfire 专用规划（只加字段，不改页面逻辑） */
      vs: versusMode(),
      /* 对手信息：和屏幕右侧/左侧看到的一致（场地 / 当前块 / 暂存 / 5 个 Next / 落块数 / 待受波次） */
      opp: (function(){
        var ob = [];
        for(var r=0;r<TOT;r++){
          var row = [];
          for(var c=0;c<COLS;c++){ var cd = board[r][c]; row.push(cd ? cd.t : null); }
          ob.push(row);
        }
        return {
          board: ob,
          cur: cur ? { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y } : null,
          hold: holdType || null,
          next: queue.slice(0, 5),
          pieces: pieces,
          garbage: versusMode() ? atkTotal(playerAtk) : 0,
          garbageWaves: versusMode() ? playerAtk.slice() : []
        };
      })()
    };
  };
  /* 单实例的「计划」推进：hard 之后剩下的动作转入 prePlan（下一块预输入），
     和全局 botShiftPlan 同一套语义，但读写的是这个字段自己的两个数组。 */
  F.shiftPlan = function(){
    if(!F.plan || !F.plan.length) return null;
    const a = F.plan.shift();
    if(a === "hard" && F.plan.length){
      F.prePlan = F.plan.slice();
      F.plan = [];
    }
    return a;
  };
  return F;
}
/* 下一块预旋转方向：消耗 prePlan 头部连续的 cw/ccw（和旧 botPreTakeRot 同义，按字段取） */
function fieldTakePreRot(F){
  const q = F.prePlan || [];
  let dir = 0;
  while(q.length){
    const a = q[0];
    if(a === "cw" || a === "ccw"){ dir = (a === "cw") ? 1 : 3; q.shift(); continue; }
    break;
  }
  return dir;
}
/* 预输入里剩下的非旋转动作无法在出块前生效 → 放回计划头部按普通动作执行 */
function fieldFlushPreToPlan(F){
  const q = F.prePlan || [];
  if(q.length){ F.plan = q.concat(F.plan || []); q.length = 0; }
}
/* 1v1 使用的单例：atk / garbagePending / plan / prePlan 全部代理到引擎原来的全局变量，
   所以玩家页 / 实验室页的既有行为（含自检、日志、导出）不受影响。 */
const BotField = makeBotField({ legacy: true, side: "B" });

/* 默认 AI：枚举旋转 / 横移位置，用「高度 + 空洞 + 起伏 - 消行」打分，再拆成动作序列。
   botSpawnProbe 是「落完这一手之后要出的那一块」，用来判断会不会把生成区堵死（等于直接输）。 */
