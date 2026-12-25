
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
/*#BOT-BEGIN*/
/*#BOT-END*/

/* ============================================================
   通用异步规划客户端（玩家页 / 实验室页共用）
   ------------------------------------------------------------
   把脚本里 BOT-BEGIN…BOT-END 之间的规划器源码整段切出来，补上引擎的
   纯计算函数与地形常量，拼成 Blob 交给 Web Worker；Worker 起不来、
   规划超时或规划出错都自动回退主线程同步规划。
   页面只需：botClientStateCb = 自己的状态刷新函数; var c = botMakeClient();
   ============================================================ */
var botWorkersReady = false;
var botWorkerLog = [];   // Worker 生死的诊断记录（出错/失败/超时）
try{ window.__botWorkerLog = botWorkerLog; }catch(e){}
var botClientStateCb = null;
function botNotifyClientState(){ if(typeof botClientStateCb === "function"){ try{ botClientStateCb(); }catch(e){} } }
/* 从当前文档的 <script> 里找出 BOT 规划器那一段源码（开发版是内联块） */
function botRegionSource(){
  var ss = document.getElementsByTagName("script");
  for(var i=0;i<ss.length;i++){
    var t = ss[i].textContent || "";
    var a = t.indexOf("/*#BOT-BEGIN*/"), b = t.indexOf("/*#BOT-END*/");
    if(a >= 0 && b > a) return t.slice(a, b);
  }
  return "";
}
/* 把页面里当前的 AI-A 调参快照带进 Worker。
   Worker 是独立全局作用域：页面里改的 BOT_CLEAN / BOT_CC_EVAL 之类它根本看不到，
   于是同一个参数在「页面同步规划」和「Worker 异步规划」下行为不同 ——
   这正是之前"纯净模式第 2 块就崩"的原因（开局两步是 Worker 用旧参数算的）。
   做法：建 Worker 源码时把当前值序列化进去，Worker 启动时回填同名全局变量。
   ⚠ BOT_FLAG_NAMES 不再手工维护：tools/build.mjs 在构建时扫描 src/shared/bot/ 里
     所有顶层 BOT_* 声明自动生成（原 134 个的手写清单曾长期与实际开关对不上）。 */
var BOT_FLAG_NAMES = [/*#BOT-FLAGS#*/];
function botFlagSnapshot(){
  var o = {};
  for(var i=0;i<BOT_FLAG_NAMES.length;i++){
    var n = BOT_FLAG_NAMES[i], v = null;
    try{ v = eval(n); }catch(e){ v = null; }        // 直接 eval 能看到规划器的顶层 let
    /* number 之外也带 boolean：BOT_I_HOLD / BOT_TSD_HOLD 这类是 true/false，
       只收 number 会让它们永远同步不进 Worker。 */
    if(typeof v === "number" || typeof v === "boolean") o[n] = v;
  }
  try{ if(typeof HOLD_BRANCHES !== "undefined") o.HOLD_BRANCHES = HOLD_BRANCHES.slice(); }catch(e){}
  return o;
}
/* Worker 的公共「头」：棋盘常量 / 形状 / 踢墙表 / tune + 引擎里的纯计算函数。
   旧规划器（BOT-BEGIN…END）和混战里的三个内置 BOT 共用这一份，避免各抄一遍常量。
   返回的字符串与之前 botBuildWorkerSource 里的 head+engSrc 逐字节一致。 */
function botWorkerHead(){
  var head =
    "const TOT=" + TOT + ", COLS=" + COLS + ", ROWS=" + ROWS + ", BUF=" + BUF + ";\n" +
    "const TYPES=" + JSON.stringify(TYPES) + ";\n" +
    "const SHAPES=" + JSON.stringify(SHAPES) + ";\n" +
    "const tune={ srsPlus:true };\n" +
    "const SPAWN_UP=" + SPAWN_UP + ";\n" +
    "var window=(typeof self!=='undefined')?self:{};\n" +
    "const KICK_JLSTZ=" + JSON.stringify(KICK_JLSTZ) + ";\n" +
    "const KICK_I=" + JSON.stringify(KICK_I) + ";\n" +
    "const KICK_I_PLUS=" + JSON.stringify(KICK_I_PLUS) + ";\n" +
    "const vsStats={P:{clear:[0,0,0,0,0]},B:{clear:[0,0,0,0,0]}};\n" +
    "function versusMode(){ return true; }\n" +
    "var botGene=" + JSON.stringify(BOT_GENE_DEFAULT) + ";\n" +
    /* 规划器会读 b2b / combo / lines / pieces（页面有、Worker 之前没有 → 要么走 try/catch 吞掉，
       要么 `typeof pieces === "undefined"` 让「四消后 stack 6 块」「dig 冷却」的时间轴全部失效）。
       这里显式补上，W_planOnce 里再按 state 同步。 */
    "var b2b=false, combo=0, lines=0, pieces=0;\n";
  var extra = ["occupied","kickTable","attackLines","sfxComboAttack","stackHeight","atkTotal"];
  var engSrc = "";
  for(var i=0;i<extra.length;i++){
    var f = window[extra[i]];
    if(typeof f === "function") engSrc += f.toString() + "\n";
  }
  return head + engSrc;
}
function botBuildWorkerSource(){
  var body = botRegionSource();
  if(!body) return "";
  var drv =
    "\nvar W_WELL=-1, W_GOAL='well', W_QUADS=0, W_STACK=0, W_DIGAT=0, W_DIGHOLES=0, W_NODIG=0, W_DIGCOVER=0;\n" +
    /* 把页面当前的 AI-A 参数回填到 Worker 的全局（见 botFlagSnapshot 注释） */
    "(function(){ var F=" + JSON.stringify(botFlagSnapshot()) + ";\n" +
    "  for(var k in F){ try{ (0,eval)(k + '=' + JSON.stringify(F[k])); }catch(e){} }\n" +
    "  try{ if(F.HOLD_BRANCHES) for(var i=0;i<F.HOLD_BRANCHES.length;i++) HOLD_BRANCHES[i] = F.HOLD_BRANCHES[i]; }catch(e){}\n" +
    "})();\n" +
    "var W_GENE=null, W_ERR=null;\n" +
    "function W_planOnce(state, wx){\n" +
    "  if(W_GENE) botGene = W_GENE;\n" +
    "  if(wx){\n" +
    "    W_WELL = (wx.well === undefined) ? -1 : wx.well;\n" +
    "    W_GOAL = wx.goal || 'well';\n" +
    "    W_QUADS = wx.quads|0; W_STACK = wx.stack|0;\n" +
    "    W_DIGAT = wx.digAt|0; W_DIGHOLES = wx.digHoles|0; W_NODIG = wx.noDig|0; W_DIGCOVER = wx.digCover|0;\n" +
    "  }\n" +
    /* 四消数按侧映射：state.quads 是「正在规划那一侧」的，quadsOpp 是对手。
       以前不分侧写成 P=quads / B=quadsOpp —— 右侧 BOT 的 state 里 quads 是它自己的，
       会被塞进 P，两边就反了。 */
    "  if(state.__side==='A'){ vsStats.P.clear[4] = state.quads|0; vsStats.B.clear[4] = state.quadsOpp|0; }\n" +
    "  else { vsStats.B.clear[4] = state.quads|0; vsStats.P.clear[4] = state.quadsOpp|0; }\n" +
    /* 把这一侧的「消行数 / B2B / Combo」也同步进 Worker 全局（页面有、以前 Worker 没有）：
       clearedSinceLastPlan（消行后重挑井）和 attackLines() 的攻击估值都依赖它们。 */
    "  var __sk = (state.__side==='A') ? 'P' : 'B';\n" +
    "  vsStats[__sk].lines = state.lines|0;\n" +
    "  lines = state.lines|0;\n" +
    "  pieces = state.pieces|0;\n" +
    "  b2b = (state.b2b === undefined) ? b2b : !!state.b2b;\n" +
    "  combo = (state.combo === undefined) ? combo : (state.combo|0);\n" +
    "  botAtkQueue = (state.garbageWaves||[]).slice();\n" +
    "  botWellCol=W_WELL; botWellW=1; botWellForce=-1;\n" +
    "  botGoal=W_GOAL; botGoalQuads=W_QUADS; botGoalStackUntil=W_STACK;\n" +
    "  botGoalDigAt=W_DIGAT; botGoalDigHoles=W_DIGHOLES; botGoalNoDigUntil=W_NODIG; botGoalDigCoverSum=W_DIGCOVER;\n" +
    "  botGoalSide = (state.__side==='A') ? 'P' : 'B';\n" +
    "  var p=null; W_ERR=null;\n" +
    "  try{ p = botPlanActions(state); }catch(e){ p=null; W_ERR=String(e); }\n" +
    "  botLastChoice = { plan:(p||[]).slice(0,6), well:botWellCol, goal:botGoal, iDec:botIDecision, mw:botMultiWell };\n" +
    "  W_WELL=botWellCol; W_GOAL=botGoal; W_QUADS=botGoalQuads; W_STACK=botGoalStackUntil;\n" +
    "  W_DIGAT=botGoalDigAt; W_DIGHOLES=botGoalDigHoles; W_NODIG=botGoalNoDigUntil; W_DIGCOVER=botGoalDigCoverSum;\n" +
    "  return (p && p.length) ? p : ['hard'];\n" +
    "}\n" +
    /* Worker 里的 console.log 转发到页面：CDP 只能看到页面的控制台，
       不转发的话 #tslog / #IPLAN 这类诊断在异步路径上完全看不到。 */
    "try{ var __wlog = console.log; console.log = function(){ try{ postMessage({ type:'log', text: Array.prototype.slice.call(arguments).join(' ') }); }catch(e){} __wlog.apply(console, arguments); }; }catch(e){}\n" +
    "onmessage = function(ev){\n" +
    "  var d = ev.data || {};\n" +    "  if(d.type==='gene'){ W_GENE = d.gene || null; return; }\n" +
    "  if(d.type==='plan'){\n" +
    "    var acts = W_planOnce(d.state, d.wx);\n" +
    "    postMessage({ id:d.id, acts:acts, err:W_ERR,\n" +
    "      wx:{ well:W_WELL, goal:W_GOAL, quads:W_QUADS, stack:W_STACK,\n" +
    "           digAt:W_DIGAT, digHoles:W_DIGHOLES, noDig:W_NODIG, digCover:W_DIGCOVER,\n" +
    "           preQuad:botPreQuadInfo,\n" +
    /* 观测计数 / 换牌原因也必须从 Worker 回传：规划器里写 window.__xxx 的计数在 Worker 作用域
       （window=self），页面永远读到 0；botHoldWhy 也只存在 Worker 里。 */
    "           why:botHoldWhy, flexHits:botFlexHits, flexHits2:botFlexHits2, newWell:botNewWellBlocked,\n" +
    /* 「下一块直接可用的落点」：页面校验盘面/块型/hold/next 后可以省掉整整一次规划 */
    "           nextPlace:((d.state && d.state.__side==='A') ? botCachedPlace : null),\n" +
    "           iDecision:((d.state && d.state.__side==='A') ? botIDecision : null),\n" +
    "           multiWell:((d.state && d.state.__side==='A') ? botMultiWell : null),\n" +
    "           lastChoice:(d.state && d.state.__side==='A') ? botLastChoice : null,\n" +
    "           la:((d.state && d.state.__side==='A') ? botLAInfo : null),\n" +
    "           geneAtk:(botGene&&botGene.atk), geneTspin:(botGene&&botGene.tspin) } });\n" +
    "  }\n" +
    "};\n";
  return botWorkerHead() + body + drv;
}
var botWorkerSrcCache = null;
/* 建一个 Worker 客户端；页面负责决定用几个、何时 setGene */
function botMakeClient(){
  if(typeof Worker === "undefined" || typeof Blob === "undefined") return null;
  if(!botWorkerSrcCache){ try{ botWorkerSrcCache = botBuildWorkerSource(); }catch(e){ return null; } }
  if(!botWorkerSrcCache) return null;
  var w = null;
  try{
    var url = URL.createObjectURL(new Blob([botWorkerSrcCache], { type: "text/javascript" }));
    w = new Worker(url);
  }catch(e){ return null; }
  var pending = {}, seq = 0, dead = false;
  w.onerror = function(ev){
    dead = true; botWorkersReady = false; botNotifyClientState();
    try{ botWorkerLog.push({ kind:"error", msg:(ev && ev.message) || "", t:Date.now() }); }catch(_){}
    try{ console.warn("BOT worker 出错，回退主线程同步规划:", ev && ev.message); }catch(_){}
  };
  w.onmessage = function(ev){
    var d = ev.data || {};
    /* Worker 里的 console.log 转发到页面（CDP 只能看到页面的控制台，
       不转发的话 #tslog 这类诊断在异步路径上等于没有）。 */
    if(d.type === "log"){
      try{ console.log("[W] " + d.text); }catch(_){}
      return;
    }
    if(d.err){
      dead = true; botWorkersReady = false; botNotifyClientState();
      try{ botWorkerLog.push({ kind:"planerr", msg:String(d.err || ""), t:Date.now() }); }catch(_){}
      try{ console.warn("BOT worker 规划失败，回退同步规划:", d.err); }catch(_){}
    }
    var cb = pending[d.id];
    if(cb){ delete pending[d.id]; try{ cb(d.err ? null : d.acts, d.wx); }catch(_){} }
  };
  botWorkersReady = true; botNotifyClientState();
  return {
    ok: function(){ return !dead; },
    setGene: function(g){ if(!dead){ try{ w.postMessage({ type:"gene", gene:g || null }); }catch(_){} } },
    request: function(state, cb, noWatch, wx){
      if(dead) return false;
      var id = ++seq; pending[id] = cb;
      try{ w.postMessage({ type:"plan", id:id, state:state, wx:wx || null }); }
      catch(e){ delete pending[id]; return false; }
      if(noWatch) return true;
      /* 看门狗：Worker 卡住时不能让 BOT 一直等 */
      setTimeout(function(){
        if(!pending[id]) return;
        delete pending[id];
        dead = true; botWorkersReady = false; botNotifyClientState();
        try{ botWorkerLog.push({ kind:"timeout", msg:"", t:Date.now() }); }catch(_){}
        try{ console.warn("BOT worker 响应超时，回退同步规划"); }catch(_){}
        try{ cb(null); }catch(_){}
      }, 2000);
      return true;
    }
  };
}
/* ============================================================
   单 BOT Worker 客户端（混战用）
   ------------------------------------------------------------
   旧客户端（botMakeClient）跑的是 BOT-BEGIN…END 里的经典规划器，协议带 gene / wx；
   混战的三个内置 BOT（DeepSeek-Quad / Hydrogen-TSpin / DeepSeek-Zero）是页面脚本里的
   独立实现，因此这里另做一个薄客户端：body = 该 BOT 的源码（构建时注入
   window.__BOT_WORKER_SRC），entry = 它导出的规划函数名。

   为什么不用 new Worker("src/shared/xxx.js")：页面用 file:// 打开时，Worker 不能加载
   本地文件（也不能 importScripts），只能像经典规划器那样把源码拼成 Blob。
   ============================================================ */
function botKindWorkerSource(entry, body){
  if(!body) return "";
  var drv = [
    "self.onmessage = function(ev){",
    "  var d = ev.data || {};",
    "  if(d.type !== 'plan') return;",
    "  var acts = null, err = null;",
    "  var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();",
    "  try{",
    "    var f = self[" + JSON.stringify(entry) + "];",
    "    if(typeof f !== 'function') throw new Error('Worker 里缺少规划器 " + entry + "');",
    "    acts = f(d.state) || null;",
    "  }catch(e){ err = String((e && e.message) || e); }",
    "  var ms = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0;",
    "  try{ postMessage({ id: d.id, acts: acts, err: err, ms: ms }); }catch(e){}",
    "};"
  ].join("\n");
  return botWorkerHead() + "\n" + body + "\n" + drv;
}
function botMakeKindClient(entry, body, label){
  if(typeof Worker === "undefined" || typeof Blob === "undefined") return null;
  var src = "";
  try{ src = botKindWorkerSource(entry, body); }catch(e){ return null; }
  if(!src) return null;
  var w = null, url = null;
  try{
    url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
    w = new Worker(url);
  }catch(e){ try{ if(url) URL.revokeObjectURL(url); }catch(_){} return null; }
  var pending = {}, seq = 0, dead = false, why = "";
  var stats = { label: label || entry, n: 0, done: 0, fail: 0, lastMs: 0, maxMs: 0, sumMs: 0 };
  function die(reason){
    if(dead) return;
    dead = true; why = String(reason || "未知原因");
    try{ console.warn("[melee] " + stats.label + " Worker 失效（" + why + "），这个 BOT 回退主线程同步规划"); }catch(_){}
    for(var k in pending){ var cb = pending[k]; delete pending[k]; try{ cb(null); }catch(_){} }
  }
  w.onerror = function(ev){ stats.fail++; die((ev && ev.message) || "onerror"); };
  w.onmessage = function(ev){
    var d = ev.data || {};
    if(!pending.hasOwnProperty(d.id)) return;
    var cb = pending[d.id];
    delete pending[d.id];
    if(d.err){ stats.fail++; die("planerr: " + d.err); return; }
    stats.done++;
    if(typeof d.ms === "number"){ stats.lastMs = d.ms; stats.sumMs += d.ms; if(d.ms > stats.maxMs) stats.maxMs = d.ms; }
    try{ cb(d.acts || null); }catch(_){}
  };
  return {
    label: stats.label,
    ok: function(){ return !dead; },
    why: function(){ return why; },
    stats: stats,
    /* 返回 false = 没发出去（调用方应回退同步规划）；回调可能同步/异步触发，参数是计划或 null */
    request: function(state, cb, timeoutMs){
      if(dead) return false;
      var id = ++seq; pending[id] = cb; stats.n++;
      try{ w.postMessage({ type: "plan", id: id, state: state }); }
      catch(e){ delete pending[id]; stats.fail++; die("postMessage: " + ((e && e.message) || e)); return false; }
      var to = (typeof timeoutMs === "number" && timeoutMs > 0) ? timeoutMs : 2500;
      setTimeout(function(){
        if(!pending.hasOwnProperty(id)) return;
        delete pending[id];
        stats.fail++;
        die("超时 " + to + "ms");
        try{ cb(null); }catch(_){}
      }, to);
      return true;
    }
  };
}
/* 预热：空场请求一次，把 Worker 启动 + 首次编译的开销吃掉 */
function botWarmClient(c){
  if(!c || !c.ok()) return;
  try{
    var b = [];
    for(var r=0;r<TOT;r++){ var row = []; for(var c2=0;c2<COLS;c2++) row.push(null); b.push(row); }
    c.request({ board:b, cur:{ type:"T", rot:0, x:3, y:20 }, hold:null, next:["I","J","L","O","S"],
      pieces:0, canHold:true, b2b:false, combo:-1, lines:0, quads:0, quadsOpp:0,
      garbage:0, garbageWaves:[], __side:"A" }, function(){}, true);
  }catch(e){}
}
let vsBotPlan = [];
/* hard 之后的剩余动作：当作「下一块出块前的预输入」。开头的 cw/ccw 会参与生成位判定
   （预旋转可以救回标准朝向放不下的极端局面），其余动作（hold/left/right/soft）在 spawn
   之后放回计划头部按普通动作执行。规划器不写 hard 之后的动作时，这个队列恒为空。 */
let vsBotPrePlan = [];
let vsBotImpl = null;
/* 计划所属的块号：BotField.pieces。计划执行中途块被换掉（pps 自动锁定 / 覆盖后换块）时，
   旧计划的剩余动作直接作废，下一拍按新块重新规划，避免串动作。 */
let vsPlanPiece = -1;
/* 新序列覆盖：外部/异步来源在 BOT 执行动作序列的过程中提供一份「从当前姿态开始」的
   新动作序列。只在姿态/盘面签名仍然一致时采用；采用后旧计划（含 CC/Worker 的剩余动作）
   作废，本拍直接从新序列的第一条继续。 */
let vsPlanOverride = null;
/* 覆盖计划自己的执行队列（驱动层，优先级高于 CC / 内置规划器 / Worker）。 */
let vsOverrideQueue = [];
let vsOverridePiece = -1;
/* 当前块姿态+盘面签名：覆盖计划只对「生成它的那个姿态」有效。 */
function botPlanSig(){
  if(typeof BotField === "undefined" || !BotField.cur) return "";
  const c = BotField.cur;
  let b = "";
  for(let r=0;r<TOT;r++){
    const row = BotField.board[r];
    for(let cc=0;cc<COLS;cc++) b += row[cc] ? "1" : "0";
  }
  return BotField.pieces + "|" + c.type + "|" + c.rot + "|" + c.x + "|" + c.y + "|" + b;
}
/* 提交一份新序列。sig 省略 = 用提交时的当前姿态；规划器/异步回调应传它算计划时的那份。 */
function botOfferPlan(plan, sig){
  if(!plan || !plan.length) return false;
  vsPlanOverride = {
    plan: plan.slice(),
    sig: (typeof sig === "string" && sig) ? sig : botPlanSig(),
    piece: BotField.pieces
  };
  return true;
}
function botTakePlanOverride(){
  const o = vsPlanOverride;
  vsPlanOverride = null;
  if(!o) return null;
  if(o.piece !== BotField.pieces) return null;      // 块已经换了
  if(o.sig !== botPlanSig()) return null;           // 姿态/盘面已经变了
  return o.plan;
}
try{ window.__botOfferPlan = botOfferPlan; window.__botPlanSig = botPlanSig; }catch(e){}
/* 消费外部覆盖：替换当前剩余计划（旧计划的 hard 之后预输入也清掉）。 */
function botAdoptOverride(){
  const ov = botTakePlanOverride();
  if(!ov) return false;
  vsBotPlan = [];
  vsPlanPiece = -1;
  vsBotPrePlan = [];
  vsOverrideQueue = ov.slice();
  vsOverridePiece = BotField.pieces;
  return true;
}
/* 驱动层取覆盖动作：一次一条；块变了 → 丢弃整个覆盖队列。 */
function botTakeOverrideAction(){
  if(!vsOverrideQueue.length) return null;
  if(vsOverridePiece !== BotField.pieces){ vsOverrideQueue = []; vsOverridePiece = -1; return null; }
  const a = vsOverrideQueue.shift();
  if(a === "hard" && vsOverrideQueue.length){
    vsBotPrePlan = vsOverrideQueue.slice();
    vsOverrideQueue = [];
  }
  if(!vsOverrideQueue.length) vsOverridePiece = -1;
  return a;
}
/* 取「下一块的预旋转方向」：消耗 vsBotPrePlan 头部连续的 cw/ccw，返回 0（无）/1（cw）/3（ccw） */
/* 兼容旧入口：1v1 的预输入现在走字段实例（BotField），语义不变 */
function botPreTakeRot(){ return fieldTakePreRot(BotField); }
/* 预输入里剩下的非旋转动作无法在出块前生效 → 放回 vsBotPlan 头部按普通动作执行 */
function botPreFlushToPlan(){ fieldFlushPreToPlan(BotField); }
/* 计划取动作：若取到 hard 且后面还有动作 → 后面整体转入 vsBotPrePlan（下一块预输入）。
   页面各条 BOT 路径都应通过它来 shift，否则 hard 之后的动作会落到下一块身上被当成普通动作。
   【2026-12-12】计划按块记账：块一变（换块 / pps 自动锁定）→ 旧计划作废，返回 null 让上层重规划。 */
function botShiftPlan(){
  if(vsPlanPiece >= 0 && vsPlanPiece !== BotField.pieces){
    vsBotPlan = []; vsPlanPiece = -1; return null;
  }
  if(!vsBotPlan || !vsBotPlan.length) return null;
  if(vsPlanPiece < 0) vsPlanPiece = BotField.pieces;
  const a = vsBotPlan.shift();
  if(a === "hard" && vsBotPlan.length){
    vsBotPrePlan = vsBotPlan.slice();
    vsBotPlan = [];
  }
  if(!vsBotPlan.length) vsPlanPiece = -1;
  return a;
}
const DEFAULT_BOT = {
  name: "DeepSeek-Quad",
  next: function(state){
    if(!state.cur) return null;
    if(!vsBotPlan.length){
      try{
        if(typeof aiASimplePlan === "function") vsBotPlan = aiASimplePlan(state) || ["hard"];
        else vsBotPlan = botPlanActions(state) || ["hard"];
      }catch(e){ vsBotPlan = ["hard"]; }
    }
    return botShiftPlan() || null;
  }
};
/* 对外的 BOT 导入接口 */
window.MatchBot = {
  install: function(bot){
    if(!bot || typeof bot.next !== "function") throw new Error("BOT 需要提供 next(state) 方法");
    vsBotImpl = bot; vsBotPlan = []; vsBotPrePlan = [];
    if(versusMode()) BotField.reset();
    return true;
  },
  useDefault: function(){ vsBotImpl = null; vsBotPlan = []; vsBotPrePlan = []; },
  getState: function(){ return BotField.toState(); },
  get board(){ return BotField.board; }
};
let vsBotTickAt = 0;
/* 右侧 BOT 每个动作的节拍（ms）。玩家页/实验室页都是 30ms（所有动作一致）；
   挖掘挑战页实时试做会整页改为 60（同样不再单独区分软降）。 */
let VS_BOT_TICK_MS = 30;
/* BOT 动作间隔：所有动作（含 soft）统一使用当前动作基础间隔，默认 30ms/动作。
   软降不再单独跟随玩家 SDF / 自然重力，也不再使用独立的短间隔。
   挖掘页的 __digBotTickFor 钩子可按页整体改写这个基础间隔。 */
function botActionTickMs(act, baseMs){
  return (typeof baseMs === "number" && baseMs >= 1) ? baseMs : VS_BOT_TICK_MS;
}

/* BOT 计划执行轨迹：每块记录「起手位置 + 执行过的动作 + 结束位置 + 被挡次数」。
   被挡次数 > 0 往往就是「放错」的来源：计划要它往左三格，实际被墙挡住只走了两格。 */
let botTraceA = null, botTraceB = null;
let botTraces = [];
function botTraceSlot(side){ return side === "A" ? "A" : "B"; }
function botTraceGet(side){ return botTraceSlot(side) === "A" ? botTraceA : botTraceB; }
function botTraceSet(side, v){ if(botTraceSlot(side) === "A") botTraceA = v; else botTraceB = v; }
function botTraceBegin(piece, side){
  botTraceSet(side, { side: side || "?", uid: (piece && piece.uid) || 0, type: piece.type, x0: piece.x, rot0: piece.rot, acts: [], blocked: 0 });
}
function botTraceEnsure(piece, side){
  if(!piece) return;
  const curT = botTraceGet(side);
  if(curT && curT.uid === piece.uid) return;   // 已经是这块的轨迹，别重置
  botTraceBegin(piece, side);
}
function botTraceAct(act, before, after, side){
  const botTrace = botTraceGet(side);
  if(!botTrace) return;
  botTrace.acts.push(act);
  const moved = (before.x !== after.x) || (before.rot !== after.rot);
  if((act === "left" || act === "right" || act === "cw" || act === "ccw" || act === "180" || act === "flip") && !moved) botTrace.blocked++;
}
function botTraceEnd(piece, side){
  let botTrace = botTraceGet(side);
  if(!botTrace){
    /* 从没 begin 过就锁了：说明这块不是从 spawn() 出来的（或者 begin 被打断），单独记一条 */
    if(piece){ botTraces.push({ side: side || "?", orphan: true, type: piece.type, uid: piece.uid || 0, x0: piece.x, rot0: piece.rot, acts: [], blocked: 0, x1: piece.x, rot1: piece.rot }); if(botTraces.length > 80) botTraces.shift(); }
    return;
  }
  if(side) botTrace.side = side;
  if(piece && piece.uid && botTrace.uid && piece.uid !== botTrace.uid) botTrace.uidMismatch = true;
  if(piece){ botTrace.x1 = piece.x; botTrace.rot1 = piece.rot; }
  botTrace.acts = botTrace.acts.slice(0, 60);
  botTraces.push(botTrace);
  if(botTraces.length > 80) botTraces.shift();
  botTraceSet(side, null);
}
try{ window.__botTraces = botTraces; }catch(e){}
function applyBotAction(act){
  ilog("BOT", String(act));
  const __b = BotField.cur ? { x: BotField.cur.x, rot: BotField.cur.rot } : null;
  switch(act){
    case "left": BotField.move(-1); break;
    case "right": BotField.move(1); break;
    case "cw": BotField.rotate(1); break;
    case "ccw": BotField.rotate(-1); break;
    /* BOT 与玩家 flip 同一套 KICK_180 六段踢墙；兼容 override 文档里的 "180" 与玩家动作名 "flip"。 */
    case "180": case "flip": BotField.rotate180(); break;
    case "soft": BotField.drop(); break;
    case "hard": BotField.hardDrop(); break;
    case "hold": BotField.holdPiece(); break;
    default: break;
  }
  const __a = BotField.cur ? { x: BotField.cur.x, rot: BotField.cur.rot } : null;
  if(__b && __a) botTraceAct(act, __b, __a, "B");
  /* 右侧场地也出声：音量比玩家侧小一档，避免两边同时响时糊成一片。
     移动只给极轻的咔哒，软降不出声（太密）。 */
  /* 与左侧完全同一套音效与音量（同一组频率/增益），不再另配一套更轻的 */
  if(act && tune.sound){
    try{
      if(act === "cw" || act === "ccw" || act === "180" || act === "flip") beep(280, .025, "triangle", .015);
      else if(act === "hold") beep(520, .06, "triangle", .02);
      else if(act === "left" || act === "right") beep(240, .03, "triangle", .012);
    }catch(e){}
  }
}
/* BOT 场地快照（400 个字符）：判断「规划期间场地变了没」（垃圾行 / 消行塌陷）。
   异步规划回来的计划必须配得上现在的场地，否则丢弃重算。 */
/* 盘面签名：用来判断「等 Worker 计算期间场地变没变」。
   ⚠ 必须按侧取：以前只有一个 botBoardSig()，读的是右侧 BotField 的盘面，
   于是 AI-A（左侧）的异步计划检查用错了盘面 ——
     · 右侧落块 → 左侧的合法计划被误丢（白重算，节奏被拖死）；
     · 左侧自己吃垃圾抬升 → 签名不变 → 过期计划照样执行（落点错位）。
   现在：botBoardSigOf(b) 通用；botBoardSig() 仍是右侧；playerBoardSig() 是左侧。 */
function botBoardSigOf(b){
  try{ return b.map(function(r){ return r.map(function(c){ return c ? c.t : "."; }).join(""); }).join(""); }
  catch(e){ return ""; }
}
function botBoardSig(){ return botBoardSigOf(BotField.board); }            // 右侧（基准 B）
function playerBoardSig(){ try{ return botBoardSigOf(board); }catch(e){ return ""; } }   // 左侧（AI-A / 玩家）
/* ---------- BOT 诊断：预览 vs 实际落点 不一致的记录 ----------
   实验室页面把当前预览挂在 window.__botPreviewRef（数组，第一个是当前块的落点）。
   锁定时比对「预览的格子集合」和「实际落点的格子集合」，不一致就记一条。 */
let botPreviewMismatch = [];
try{ window.__botPreviewMismatch = botPreviewMismatch; }catch(e){}
function botCellsSig(type, rot, x, y){
  try{
    const cs = occupied(type, rot, x, y).map(function(p){ return p[0] + "," + p[1]; }).sort();
    return cs.join(" ");
  }catch(e){ return ""; }
}
function botCheckPreview(cur, key, side){
  const ref = window[key || "__botPreviewRef"];
  if(!cur || !ref || !ref.length || !ref[0]) return;
  const p = ref[0];
  if(!p || p.type !== cur.type) return;
  const a = botCellsSig(p.type, p.rot, p.x, p.y);
  const b = botCellsSig(cur.type, cur.rot, cur.x, cur.y);
  if(a !== b){
    botPreviewMismatch.push({ side: side || "?", type: cur.type,
      preview: { rot: p.rot, x: p.x, y: p.y }, actual: { rot: cur.rot, x: cur.x, y: cur.y } });
    if(botPreviewMismatch.length > 40) botPreviewMismatch.shift();
  }
}
/* 诊断文本（导出用，也可以直接在控制台看） */
function botDiagText(){
  const out = [];
  out.push("方块狂潮 · BOT 诊断日志");
  out.push("时间: " + new Date().toLocaleString());
  out.push("参数: DAS " + tune.das + "ms | ARR " + tune.arr + "ms | 锁定 " + tune.lock + "ms | 出块间隔 " + tune.spawnWait + "ms");
  out.push("基因: " + JSON.stringify(botGene || null));
  out.push("井列: " + (typeof botWellCol === "number" ? botWellCol : "-") +
           " | 当前目标: " + (typeof botGoal !== "undefined" ? botGoal : "-") +
           " | 护井: " + (typeof botProtectWell !== "undefined" && botProtectWell ? "Y" : "n"));
  out.push("");
  out.push("【预览不一致】共 " + botPreviewMismatch.length + " 条 —— 预览的落点与实际落点格子不同");
  botPreviewMismatch.forEach(function(m, i){
    out.push("  #" + (i + 1) + " [" + (m.side || "?") + "] " + m.type + " 预览 rot" + m.preview.rot + " x" + m.preview.x + " y" + m.preview.y +
             " → 实际 rot" + m.actual.rot + " x" + m.actual.x + " y" + m.actual.y);
  });
  out.push("");
  const lockLog = (window.__botLockLog || []);
  out.push("【落子异常】重叠/悬空/越界，共 " + lockLog.length + " 条");
  lockLog.forEach(function(l, i){
    out.push("  #" + (i + 1) + " [" + (l.side || "?") + "] " + l.type + " rot" + l.rot + " x" + l.x + " y" + l.y +
             " 重叠" + l.overlap + " 悬空" + l.float + " 越界" + l.oob);
    (l.rows || []).forEach(function(r){ out.push("      " + r); });
  });
  out.push("");
  const __emptyN = botTraces.filter(function(t){ return (t.acts || []).length === 0; }).length;
  const __orphanN = botTraces.filter(function(t){ return t.orphan; }).length;
  const __misN = botTraces.filter(function(t){ return t.uidMismatch; }).length;
  out.push("【动作轨迹】最近 " + botTraces.length + " 块（空动作 " + __emptyN + " / 孤儿锁 " + __orphanN + " / uid不匹配 " + __misN + "；被挡 = 计划要走但没走成）");
  botTraces.forEach(function(t, i){
    out.push("  #" + (i + 1) + " [" + (t.side || "?") + "] " + t.type + " x" + t.x0 + "r" + t.rot0 + " 动作[" + (t.acts || []).join(",") + "]" +
             " → x" + (t.x1 === undefined ? "?" : t.x1) + "r" + (t.rot1 === undefined ? "?" : t.rot1) +
             " 被挡" + (t.blocked || 0));
  });
  out.push("");
  const aborts = (window.__botPlanAbort || []);
  out.push("【计划提前用尽】共 " + aborts.length + " 条（计划没以 hard 结尾就被用完 = 会触发兜底硬降）");
  aborts.forEach(function(a, i){ out.push("  #" + (i+1) + " " + a.type + " x" + a.x + "r" + a.rot + "y" + a.y + " 计划[" + (a.holds || []).join(",") + "]"); });
  out.push("");
  out.push("【Worker】回退记录 " + (window.__botWorkerLog || []).length + " 条（error/planerr/timeout）");
  (window.__botWorkerLog || []).forEach(function(w, i){ out.push("  #" + (i+1) + " " + w.kind + " " + (w.msg || "")); });
  out.push("【最近决策】" + JSON.stringify(botLastChoice));
  out.push("【多井记录】" + JSON.stringify(botMultiWell));
  return out.join("\n");
}
function exportBotDiag(){
  try{
    const text = botDiagText();
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "bot-diag-" + Date.now() + ".txt";
    document.body.appendChild(a);
    a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }catch(e){ try{ console.warn("导出 BOT 诊断失败", e); }catch(_){} }
}
try{ window.exportBotDiag = exportBotDiag; window.botDiagText = botDiagText; }catch(e){}
let vsDeadWait = 0;
function tickBot(dt){
  if(!versusMode()) return;
  /* 【挖掘挑战页 additive 钩子】BOT 实时试做：
     · 玩家结算 / 暂停后 BOT 仍可继续演示（不跟 running/paused/over 走）；
     · 不做「领先 2 块暂停」节流，BOT 按自己的节拍播放解法；
     · BOT 顶出不算玩家胜利，交给页面回调标记「试做未解开」； */
  const digLive = !!(typeof window !== "undefined" && window.__digBotLive);
  if(digLive){
    if(window.__digBotPaused || window.__digBotDone){ BotField.update(dt); return; }
  } else if(!running || paused || over) return;
  if(!digLive) versusMatchTick(dt);     // 对战时钟：PPS 控速 / 攻/分用（暂停不计）
  BotField.update(dt);                 // 消行动画 / 塌陷 / 出块间隔（右侧也要有节奏）
  if(BotField.dead){
    if(digLive){
      try{ if(typeof window.__digBotOnDead === "function") window.__digBotOnDead(); }catch(e){}
      return;
    }
    finishVersus(true); return; // BOT 顶出：玩家获胜，本局结束
  }
  /* 人机对战规则预设（2026-12-12）：
     · pps：只延迟 BOT 下一块的输入（出块 / 消行照常），不做块数节流；
     · alt：不是 BOT 的回合时 F.spawnHold 会让 cur=null，这里直接不出手；
     · lead：保留「领先 2 块暂停出块」兜底（正常路径由 F.update 的 spawnHold 处理）。 */
  if(!digLive && versusBotPpsLocked()) return;
  if(!digLive && !BotField.cur) return;
  if(!digLive && versusPreset() === "lead" && BotField.pieces - pieces >= 2) return;
  /* 【实验室单步模式 additive 钩子】只冻结「BOT 这一拍出不出手」，不冻结场地推进：
     上面的 BotField.update(dt) 已经照常跑完（消行动画 → 塌陷 → 出块间隔 → 出块），
     这里只让 BOT 暂时不动作。以前实验室把整个 tickBot 掐掉（连 BotField.update 一起），
     右侧的消行动画 / 下一块出场也跟着停住，于是「单步等待」时左侧场地照常、
     右侧卡在空场或正在闪的满行上 —— 两侧等待方式不一致。
     其它页面不设这个钩子 → 行为完全不变。 */
  if(typeof window !== "undefined" && typeof window.__vsBotPauseActions === "function"){
    try{
      if(window.__vsBotPauseActions()){ vsBotTickAt = 0; return; }
    }catch(e){}
  }
  vsBotTickAt -= dt;
  if(vsBotTickAt > 0) return;
  /* 换块：旧计划剩余作废，下一拍按新块重新规划（不要拿旧动作或 "hard" 兜底）。 */
  if(vsPlanPiece >= 0 && vsBotPlan && vsBotPlan.length && vsPlanPiece !== BotField.pieces){
    vsBotPlan = []; vsPlanPiece = -1;
  }
  /* 新序列覆盖（同玩家页）：采用后旧计划作废，本拍直接执行新序列的第一条。 */
  if(vsPlanOverride) botAdoptOverride();
  {
    const ovAct = botTakeOverrideAction();
    if(ovAct !== null){
      applyBotAction(ovAct);
      vsBotTickAt = botActionTickMs(ovAct, VS_BOT_TICK_MS);
      return;
    }
  }
  let act = null;
  try{
    const bot = vsBotImpl || DEFAULT_BOT;
    act = bot.next(BotField.toState());
  }catch(e){ act = null; }
  /* "wait" = 页面在等异步计划（Worker/CC 回调），是「有意不动作」，不能当成无计划去硬降。 */
  if(act === "wait"){ vsBotTickAt = VS_BOT_TICK_MS; return; }
  /* 无计划兜底：规划器这一拍没给出动作 → 默认硬降（不再原地空等）。
     例外：挖掘挑战页的「实时试做」用 null 表示暂停/结束/等待，那里保持原语义。 */
  if(act == null && !digLive) act = "hard";
  applyBotAction(act);
  /* 每个动作一个节拍（玩家页/实验室页 30ms，挖掘页实时试做 60ms；含软降在内不再区分动作）。
     【挖掘挑战页 additive 钩子】实时试做可用 window.__digBotTickFor(act) 指定「本页专用」的动作间隔
     （挖掘页所有动作统一 60ms）；其它页面不设置这个钩子 → 仍然走 VS_BOT_TICK_MS。 */
  let baseTickMs = VS_BOT_TICK_MS;
  if(digLive && typeof window.__digBotTickFor === "function"){
    try{
      const t = window.__digBotTickFor(act);
      if(typeof t === "number" && t >= 1) baseTickMs = t;
    }catch(e){}
  }
  vsBotTickAt = botActionTickMs(act, baseTickMs);
}
/* 画 BOT 场地：和玩家场地、混战里每块场地共用 FieldView 同一份实现 */
function drawBotBoard(){
  if(!versusMode() || meleeMode()) return;
  const cv = el("botBoard");
  if(!cv || !cv.width) return;
  const ctx = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  const p = BotField.cur;
  let gy = null;
  if(p){ gy = p.y; while(BotField.fits(p.type, p.rot, p.x, gy + 1)) gy++; }
  FieldView.drawStack(ctx, FieldView.metrics(cell, dpr, FIELD_TOP_ROW, {
    upRows: FIELD_UP_ROWS.bot
  }), {
    board: BotField.board, clearing: BotField.clearing, clearAcc: BotField.clearAcc,
    cur: p, ghostY: gy, alpha: 1,
    tintRows: TOP_TINT + (overflowReserveOn() ? 1.5 : 0)
  }, FIELD_THEMES.bot);
  // 垃圾行抬升预览（右场地 / BOT）：BOT 的待受攻击最早一波（与玩家同一块画布）
  drawGarbagePreview(ctx, BotField.board, gpPendingLinesBot(), W, H, "bot");
  // 方块阻挡预警（右场地 / BOT）：下一块「实际生成位」红色 ❌；HOLD / 场地红影在 draw() 里统一更新
  bwDrawSpawnX(ctx, cv, "bot", BotField.board, BotField.queue[0], gpPendingLinesBot(), W, H);
}

/* SECTION: 对战攻击（攻击条 / 垃圾行）
   攻击表（与试听页一致）：单行 0、双行 1、三行 2、Quad 4；
   T-Spin Single / Double / Triple = 2 / 4 / 6；
   Mini Spin（含 Mini T-Spin 与 All-Mini 的不可动 Mini Spin）= 0 / 0 / 2 / 3（0/1/2/3 行）；
   B2B +1；全消 = 消行类型 + 5。
   每次消行算一波攻击，压到对手攻击条的最上方；攻击条可超过场地高度。
   消行时不结算待受攻击：先用本次攻击抵消自己攻击条最下方的一波，剩下的才发给对手。
   没消行的落块，则吃下自己攻击条最下方的一波（底部冒出垃圾行，整块场地上抬）。 */
function attackLines(n, spin, isB2B, perfect, comboAtk){
  let a = 0;
  if(spin && spin.spin){
    if(spin.mini) a = n <= 0 ? 0 : (n === 1 ? 0 : (n === 2 ? 2 : 3));
    else a = n === 0 ? 0 : (n === 1 ? 2 : (n === 2 ? 4 : 6));
  } else {
    a = [0, 0, 1, 2, 4][n] || 0;
  }
  if(n > 0 && isB2B) a += 1;
  if(perfect) a += 5;
  if(n > 0) a += Math.max(0, comboAtk || 0); // Combo 附加攻击（0–3 行）
  return a;
}
let playerAtk = [], botAtk = [];
let playerAtkStaged = [], botAtkStaged = []; // PPS 控速：500ms 待生效攻击（混战同规则）
let playerGarbagePending = 0, botGarbagePending = 0;
const VERSUS_PPS_ATK_DELAY_MS = 500;
function ppsAtkStagedMode(){ return versusPpsFieldRules(); }
/* 纯队列原语（引擎页面 / 离线虚拟时钟共同调用）：入队只记录精确到期时刻；成熟保持独立波次与 FIFO。
   delayMs 允许 melee 等调用方复用同一实现；引擎 PPS 传 VERSUS_PPS_ATK_DELAY_MS=500。 */
function atkStageWave(queue, rows, now, delayMs){
  if(!(rows > 0)) return null;
  const wave = { rows: rows, at: now + Math.max(0, Number(delayMs) || 0) };
  queue.push(wave);
  return wave;
}
function atkMatureQueue(queue, target, now){
  let moved = 0;
  while(queue.length && queue[0].at <= now){
    const rows = queue.shift().rows;
    target.push(rows);
    moved += rows;
  }
  return moved;
}
function stageAtk(queue, rows){
  return atkStageWave(queue, rows, vsActiveMs, VERSUS_PPS_ATK_DELAY_MS);
}
/* 抵消待生效队列（从最老的开始），返回没抵消掉的部分 */
function cancelStagedAtk(queue, atk){
  while(atk > 0 && queue.length){
    if(atk >= queue[0].rows){ atk -= queue[0].rows; queue.shift(); }
    else { queue[0].rows -= atk; atk = 0; }
  }
  return atk;
}
/* 到点：待生效 → 真攻击条（顺序保持「先到先生效」） */
function matureAtkStaged(now){
  if(!ppsAtkStagedMode()) return;
  const t = (typeof now === "number" && isFinite(now)) ? now : vsActiveMs;
  atkMatureQueue(playerAtkStaged, playerAtk, t);
  atkMatureQueue(botAtkStaged, botAtk, t);
}
/* Backfire：玩家自己打出的攻击，攒到这里，下一块出场前抬起（不和对手的攻击队列混用） */
let backfirePending = 0; // 下一块出场前要抬起的垃圾行
function atkTotal(q){ let t = 0; for(const v of q) t += v; return t; }
/* 抵消：从最下方一波开始，返回没抵消掉的部分 */
function cancelAtk(q, atk){
  while(atk > 0 && q.length){
    if(atk >= q[0]){ atk -= q[0]; q.shift(); }
    else { q[0] -= atk; atk = 0; }
  }
  return atk;
}
/* 消行时调用：own 是自己的攻击条，other 是对手的 */
function resolveAttack(own, other, atk){
  /* 【挖掘挑战页 additive 钩子】BOT 实时试做关闭攻击：两侧消行都不产生/不接收垃圾，
     BOT 的解法才能按题面原样重放（题面本身没有垃圾波参与）。 */
  if(typeof window !== "undefined" && window.__digNoAttack) return;
  /* 任何一方的消行攻击都先按同一个精确截止时刻结算到期波，再执行 active → staged 抵消。 */
  if(typeof versusSyncCombatClock === "function") versusSyncCombatClock(gameNow());
  let left = cancelAtk(own, atk);
  if(left > 0 && ppsAtkStagedMode()){
    /* PPS 控速 = 混战规则：攻击先抵消自己已生效的，再抵消自己待生效的；
       仍有剩余 → 进对手的 500ms 待生效队列，而不是立刻进攻击条。 */
    if(own === playerAtk){
      left = cancelStagedAtk(playerAtkStaged, left);
      if(left > 0) stageAtk(botAtkStaged, left);
    } else if(own === botAtk){
      left = cancelStagedAtk(botAtkStaged, left);
      if(left > 0) stageAtk(playerAtkStaged, left);
    } else {
      other.push(left);
    }
  } else if(left > 0){
    other.push(left); // 一波新的攻击压到对手最上方
  }
  try{
    if(own === playerAtk && other === botAtk){
      vsTraceEvent("send", { raw: atk | 0, canceled: Math.max(0, (atk | 0) - left), sent: left | 0, pending: atkTotal(playerAtk) | 0 });
    } else if(own === botAtk && other === playerAtk){
      vsTraceEvent("incoming", { raw: atk | 0, sent: left | 0, pending: atkTotal(playerAtk) | 0 });
    }
  }catch(e){}
}
/* 受击来源高亮（1v1）：BOT 这一波攻击真的压进玩家攻击条时，BOT 场地黄框闪 1000ms。
   混战里每个对手的「谁打的我」由 melee.js 用 .mpanel.src-hit 做同样的事。 */
let atkSrcFlashT = 0;
function flashAttackSource(){
  try{
    const wrap = el("botWrap");
    if(!wrap) return;
    wrap.classList.add("src-hit");
    if(atkSrcFlashT) clearTimeout(atkSrcFlashT);
    atkSrcFlashT = setTimeout(function(){
      atkSrcFlashT = 0;
      try{ wrap.classList.remove("src-hit"); }catch(e){}
    }, 1000);
  }catch(e){}
}
function garbageRow(){
  const row = new Array(COLS).fill(0);
  const hole = Math.floor(garbRand() * COLS);
  for(let c=0;c<COLS;c++) if(c !== hole) row[c] = { t: "G", id: ++pieceUid };
  return row;
}
/* 玩家吃垃圾行：底部补行、整体上抬；顶出则结束。
   返回这一波垃圾行的缺口列（供单人反噬练习的指标跟踪 / 自检使用）。 */
function playerTakeGarbage(lines){
  const hole = Math.floor(garbRand() * COLS);
  try{ vsTraceEvent("garbageRise", { rows: lines | 0, hole: hole, pending: (atkTotal(playerAtk) + (playerGarbagePending | 0)) | 0 }); }catch(e){}
  try{ (window.__gapLog = window.__gapLog || []).push(hole); }catch(e){} // 一波攻击的空缺在同一列
  /* 抬行：与 BOT 侧共用同一份实现（整波同缺口列、顶部挤出判顶出） */
  const topout = riseGarbageRowsOn(board, lines, hole, function(){ return { t: "G", id: ++pieceUid }; });
  // 抬垃圾时如果当前块正好在场上（未来的「块在场时抬垃圾」模式），整体上顶；顶到天花板就结束
  if(cur){
    if(!liftPieceOnRise(cur, fits)){ finish(); return hole; }
    lockFloorRow = pieceLowestRow();
  }
  if(topout){ finish(); return hole; }
  bgmAccent("garbage", { lines: lines });   // 配乐：低频闷响提示“被抬了”
  if(tune.fxGarbage) shakeGarbage(lines);
  beep(150, .05, "square", .02);
  return hole;
}
function botTakeGarbage(lines){
  const hole = Math.floor(garbRand() * COLS); // 同一波用同一列空缺
  const topout = riseGarbageRowsOn(BotField.board, lines, hole, function(){ return { t: "G", id: ++vsPieceUid }; });
  /* 抬垃圾时如果当前块在场上（给未来模式准备）：上顶到不重叠，顶不动判死并清 cur。
     正常对局里抬垃圾只发生在 spawn 入口、此时 cur 一定是 null，所以这里通常不执行。 */
  if(BotField.cur){
    if(!liftPieceOnRise(BotField.cur, BotField.fits)){
      BotField.dead = true;
      BotField.cur = null;
    }
  }
  if(topout) BotField.dead = true;
}

/* SECTION: 垃圾行抬升预览（Garbage Preview，只多画一条虚线，不改任何游戏逻辑）
   ----------------------------------------------------------------------------
   触发条件：自己（左场地）或 BOT（右场地）有待受攻击 —— 取「最早生效的那一波」：
     · 左场地：下一次出块前会先抬起的 backfirePending / playerGarbagePending
       （spawn() 里 backfire 先结算、playerGarbagePending 紧跟其后，都在下一块出场前），
       否则取攻击条最下方 / 最先吃到的一波 playerAtk[0]；
     · 右场地：同理 botGarbagePending 优先，否则 botAtk[0]。
   预览口径（2026-11-29 用户修正后的简化版）：
     垃圾行只会出现在场地底部，不改变「每列最高地形」，所以不需要复制盘面 / shift 顶部 /
     模拟底部插入垃圾行，也不需要猜空洞列（空洞只在底部垃圾行内部，不影响最高地形）。
     对每列 C 求当前最高已锁方块行（空列按地面算，列高 h_C = 0），这一波 G 行抬起后：
       该列最高地形 = h_C + G 行
       线 y_C = 场地底边 - (h_C + G) * cell = (VIS_ROWS - h_C - G) * cell
      （场地可见高度是 VIS_ROWS = 20.5 格：20 整行 + 顶部半行缓冲，不能用 ROWS=20，否则整条线会偏上 0.5 格）
     空列同样按 h_C = 0 画（垃圾行会把底部填起来）。
     若某列 h_C + G > VIS_ROWS（这一波会把它顶出可见顶），该列线不再 clamp 到 y=0，
     而是保留真实负 y（超屏部分画到顶部 overlay 上），并整条线改用警示红。
   绘制：虚线阶梯折线（相邻两列之间水平段 + 竖直段）：
     · y >= 0 的部分画在主场地 canvas；
     · y <  0 的部分画在每侧专门的「顶部 overlay」canvas（挂在 board-wrap 内、绝对定位、
       底边 = 场地顶边、向上到视口顶或矩阵顶，透明、不占布局；与超屏视野设置无关）。
     竖直段跨过 y=0 时两侧各画自己的一段，接缝连续、不重复。
     线宽 1 CSS px（设备像素 = round(1*dpr)，并做半像素对齐防抗锯齿变粗）；虚线 4/4 CSS px。
     没有待受攻击不画。
   开关：tune.garbagePreview（默认开；旧存档缺键视为开，只有明确 false 才关）。 */
const GP_COLOR = "rgb(128,132,140)";       // 正常：中性灰（不透明纯色，线内无灰度渐变）
const GP_WARN_COLOR = "rgb(235,70,90)";    // 会顶出：警示红（不透明纯色）
const GP_ALPHA = 1;                        // 线为不透明纯色（不再用 globalAlpha，避免与背景混合出灰度）
const GP_LINE_CSS = 1;                     // 线宽：1 CSS px（设备像素 = max(1, round(1*dpr))）
const GP_DASH_CSS = 4;                     // 虚线：短划 4 CSS px / 间隔 4 CSS px（设备像素按 dpr 缩放）
function gpEnabled(){ return tune.garbagePreview !== false; }
/* 下一次出块前真正会先抬起的量：spawn() 里先结算 backfirePending，再结算 playerGarbagePending，
   两者都在「下一块出场前」生效，比攻击条最下方的 playerAtk[0] 更早。 */
function gpPendingLinesLeft(){
  if(!versusMode() && !soloBackfireMode() && !soloNukeMode()) return 0;
  const pend = Math.max(0, backfirePending | 0) + Math.max(0, playerGarbagePending | 0);
  if(pend > 0) return pend;
  return playerAtk.length ? Math.max(0, playerAtk[0] | 0) : 0;
}
function gpPendingLinesBot(){
  if(!versusMode()) return 0;
  if(botGarbagePending > 0) return Math.max(0, botGarbagePending | 0);
  return botAtk.length ? Math.max(0, botAtk[0] | 0) : 0;
}
/* 预览模型：只读当前盘面 + 这一波行数，返回每列顶部 y（CSS 像素，可为负 = 高于场地顶边）。
   绘制与自检共用：clamped = 至少一列 h_C+G > VIS_ROWS（超出可见顶）。 */
function gpPreviewModel(boardRef, lines){
  const G = Math.max(0, Math.floor(Number(lines) || 0));
  if(!boardRef || G <= 0) return null;
  const tops = new Array(COLS), heights = new Array(COLS), ys = new Array(COLS);
  let clamped = false;
  for(let c=0;c<COLS;c++){
    let top = TOT;                                  // 该列最高已锁方块行；空列 = 地面
    for(let r=0;r<TOT;r++){ if(boardRef[r][c]){ top = r; break; } }
    const h = TOT - top;                            // 列高（格）；空列 h = 0
    const y = (fieldRowsNow() - h - G) * cell;            // 抬升后顶部：底边向上 (h+G) 格（可见区 20.5 格）
    if(y < 0) clamped = true;                       // 超出可见顶：保留真实负 y，不再 clamp 到 0
    tops[c] = top; heights[c] = h; ys[c] = y;
  }
  return { G: G, tops: tops, heights: heights, ys: ys, clamped: clamped };
}
/* ---------- 顶部 overlay：垃圾行预览线 / 生成位 ❌ 超屏部分的专用画布 ----------
   每侧一块，挂在 board-wrap 内、position:absolute；底边 = 场地可见区顶边（矩阵行 19.5），
   向上最多到「视口顶」或「矩阵顶（20 行）」，透明、pointer-events:none、不占布局。
   与「超屏视野」设置完全无关（关掉超屏视野，预览线超屏部分照样显示）。
   映射与超屏视野 overlay 同一套：overlay 内 y = OH + 主场地 y（主场地 y 为负时），OH = 位图高。 */
/* 画阶梯虚线的一段（纯色实心矩形，不用 stroke / setLineDash）：
   · 每段水平 / 竖直线按 [4*dpr, 4*dpr] 的 dash 长度切成 fillRect 小段；
   · 厚度 = max(1, round(dpr)) 设备像素（=1 CSS px），坐标全部取整 → 像素网格内纯色、无抗锯齿灰度边；
   · 单块绘制区：yOffDev = 场地顶在画布里的设备像素 y；场地上方（负 y）也画在同一块画布上，
     不再按 y=0 拆成两块，接缝处自然连续。 */
function gpDashLen(){ return Math.max(1, Math.round(GP_DASH_CSS * dpr)); }
function gpFillDashH(ctx, x0, x1, y, lw){
  const dash = gpDashLen(), period = dash * 2;
  if(x1 <= x0) return;
  for(let x = x0; x < x1; x += period){
    const w = Math.min(dash, x1 - x);
    if(w > 0) ctx.fillRect(x, y, w, lw);
  }
}
function gpFillDashV(ctx, x, ya, yb, lw, fromBottom){
  const dash = gpDashLen(), period = dash * 2;
  if(yb <= ya) return;
  if(fromBottom){
    for(let y = yb; y > ya; y -= period){
      const y0 = Math.max(ya, y - dash);
      if(y - y0 > 0) ctx.fillRect(x, y0, lw, y - y0);
    }
  }else{
    for(let y = ya; y < yb; y += period){
      const h = Math.min(dash, yb - y);
      if(h > 0) ctx.fillRect(x, y, lw, h);
    }
  }
}
/* 颜色规则：与「方块阻挡预警」的场地红框完全一致 ——
   只有「当前块硬降锁定（0 消行）→ 吃最早一波 G 抬升 → 下一块生成被阻塞/顶出」时才变红；
   单纯「预览线超出可见顶」不再变红（那只表示地形会被抬到场地外，不代表真会顶出）。 */
function gpFieldRed(side){
  try{
    if(!versusMode() && !soloBackfireMode() && !soloNukeMode()) return false;
    const isBot = side === "bot";
    if(isBot && !versusMode()) return false;
    const bd = isBot ? BotField.board : board;
    if(!bd || !bd.length) return false;
    const piece = isBot ? BotField.cur : cur;
    const q = isBot ? BotField.queue : queue;
    const nextType = (q && q[0]) || null;
    const g = isBot ? bwSpawnGarbageBot() : bwSpawnGarbageLeft();
    const risk = bwFieldRisk(bd, piece, nextType, g);
    return !!(risk && risk.topout);
  }catch(e){ return false; }
}
function gpFillSteps(ctx, m, yOffDev, red){
  if(!ctx) return;
  const lw = Math.max(1, Math.round(GP_LINE_CSS * dpr));
  const yOff = Math.floor(lw / 2);                   // 厚度在像素网格内居中（纯整数坐标）
  const xOff = Math.floor(lw / 2);
  /* 单块绘制区：场地顶在画布里的设备像素 y = yOffDev；y<0（场地上方）也画在同一块画布上。 */
  const map = function(y){ return yOffDev + Math.round(y * dpr); };
  ctx.save();
  ctx.globalAlpha = 1;                                // 不透明纯色：线与背景不混合
  ctx.fillStyle = red ? GP_WARN_COLOR : GP_COLOR;
  for(let c=0;c<COLS;c++){
    const y = m.ys[c];
    const x0 = px(c * cell), x1 = px((c + 1) * cell);
    gpFillDashH(ctx, x0, x1, map(y) - yOff, lw);      // 水平段
    if(c < COLS - 1){
      const y2 = m.ys[c + 1];
      const xv = px((c + 1) * cell) - xOff;
      if(y !== y2){
        const dA = map(y) - yOff, dB = map(y2) - yOff;
        gpFillDashV(ctx, xv, Math.min(dA, dB), Math.max(dA, dB), lw, false);
      }
    }
  }
  ctx.restore();
}
/* 垃圾预览：画在主场地画布上（含场地上方那一段；不再有第二块顶部 overlay）。
   W/H 是主场地画布设备像素（只用来防越界，实际横坐标仍按 cell*dpr 计算）。 */
function drawGarbagePreview(ctx, boardRef, lines, W, H, side){
  if(!gpEnabled()) return;
  const m = gpPreviewModel(boardRef, lines);
  if(!m) return;
  const red = gpFieldRed(side);          // 变红规则 = 方块阻挡预警的场地红框规则
  const key = side === "bot" ? "bot" : "player";
  gpFillSteps(ctx, m, FIELD_UP_DEV[key], red);
}
/* 调试 / 自检只读出口（正常页面不调用） */
try{
  window.__gpPreview = function(side){
    const isBot = side === "bot";
    const bd = isBot ? BotField.board : board;
    const G = isBot ? gpPendingLinesBot() : gpPendingLinesLeft();
    return {
      enabled: gpEnabled(), G: G, cell: cell, dpr: dpr, model: gpPreviewModel(bd, G),
      redLine: gpFieldRed(isBot ? "bot" : "player"),
    };
  };
}catch(e){}

/* SECTION: 方块阻挡预警（Block Warning，只做绘制 / UI 提示，不改任何游戏规则）
   ----------------------------------------------------------------------------
   三种红色预警，左右场地各自独立判断（右场地只在人机对战 / BOT 场地可见时判断）：
   ① 生成位 ❌：当「场地最高点 maxH（最高列高度，行）+ 最近一波待受攻击 G ≥ 17」时，
      在下一块**预测的生成位**每一格画一个红色 ❌（两条对角线）。预测按引擎真实顺序：
      · 当前块存在：模拟硬降 → 锁定 → 消行塌陷；消行 ≥1 → 不抬垃圾且 Clutch 保证生成
        （clutchAfter=true）；0 消行 → 加上下一块出场前真正会吃到的 G 行（含抬升顶出判定）。
        再在预测盘面上算下一块（queue[0]）spawn：标准 y=BUF → 向上 SPAWN_UP →
        若 clutchAfter 继续按 Clutch 向上到 y=0；全放不下 → 最高尝试位置 y=0。
      · 当前块为 null（spawn 窗口）：当前盘面 +（有待受 G 先抬升）再算 spawn（Clutch 沿用 clutchPending）。
      可见区（r ≥ BUF）画在主场地 canvas；可见区上方（r < BUF）只画在顶部 overlay（与超屏视野无关），
      超出 overlay 高度时 clamp 到 overlay 顶边并用 (c, 屏幕 y) 去重，绝不出现同一行 2 个 ❌。
      G 与「垃圾行抬升预览」同一取法：左 gpPendingLinesLeft()、右 gpPendingLinesBot()；
      这里的 G 只参与这个阈值判断，不参与生成位预测（预测用 bwSpawnGarbageLeft/Bot）。
   ② HOLD 框红色外发光：若「取出 Hold 的方块」（hold 为空则换队列第一块）在**当前盘面**上
      标准生成位（up = 0..SPAWN_UP）放不下 → 换牌会顶出。换 Hold 不吃待受垃圾，
      所以这一步**不做 G 行抬升**。
   ③ 场地框红色外发光：若「当前块直接硬降锁定」会让下一块顶出：
      · 从当前位置逐格下落到最低可落行 → 原地锁定；
      · 消掉满行并塌陷；
      · **消掉 ≥1 行 → 不吃垃圾、不抬升**（引擎规则：消行不触发抬升），直接检查下一块生成；
      · **0 消行 → 才把下一块出场前真正会吃到的垃圾行加上**（左：backfirePending +
        playerGarbagePending + playerAtk[0]；右：botGarbagePending + botAtk[0]），
        抬升把有方块的行顶出也算顶出；
      · 再检查下一块（queue[0]）标准生成位是否可行（up = 0..SPAWN_UP）。
   实现口径：
     · 假设盘面 = 固定 scratch（40×10，0/1），每帧最多复制一次，不参与任何游戏状态；
     · 生成检查沿用引擎的「标准生成位 rot=0、x0、y=BUF，被占则向上试 SPAWN_UP 格」；
     · 红影只是 DOM 的 box-shadow（保存原有 inline 值 / 计算值，安全时恢复原样）；
     · 每帧 draw 都会算，但只在 tune.blockWarn 开启时计算，且 DOM 只在状态变化时改写。
   开关：tune.blockWarn（默认开；旧存档缺键视为开，只有明确存成 false 才关）。 */
const BW_RED = "rgba(255,64,86,.95)";          // ❌ 与红色外发光的统一色
const BW_RED_RGB = "255,64,86";                 // 自检用：box-shadow 字符串里会出现这段
const BW_DANGER_ROWS = 17;                      // maxH + G ≥ 17 → 生成位画 ❌
const BW_SHADOW_ON = "0 0 0 2px rgba(255,64,86,.95), 0 0 22px 6px rgba(255,64,86,.78), 0 0 46px 16px rgba(255,64,86,.35)";
function bwEnabled(){ return tune.blockWarn !== false; }

/* 假设盘面：一次性用固定 scratch（避免每帧新建 40×10 数组），只存「有没有方块」。
   碰撞检查只关心占用，不关心颜色 / 编号，所以 0/1 就够。 */
let BW_SCRATCH = null;
function bwScratch(){
  if(!BW_SCRATCH){
    BW_SCRATCH = [];
    for(let r=0;r<TOT;r++) BW_SCRATCH.push(new Array(COLS).fill(0));
  }
  return BW_SCRATCH;
}
function bwCopyBoard(src){
  const f = bwScratch();
  for(let r=0;r<TOT;r++){
    const row = f[r], s = src && src[r];
    for(let c=0;c<COLS;c++) row[c] = (s && s[c]) ? 1 : 0;
  }
  return f;
}
/* 任意盘面（真实 board / BotField.board / 假设盘面）上的整块碰撞：越界 / 重叠都不行 */
function bwFitsCells(bd, cells, x, y){
  for(let i=0;i<cells.length;i++){
    const c = x + cells[i][1], r = y + cells[i][0];
    if(c < 0 || c >= COLS || r >= TOT) return false;
    if(r >= 0 && bd[r][c]) return false;
  }
  return true;
}
/* 标准生成检查：rot=0、x0、y=BUF，被占则逐格向上尝试 SPAWN_UP 格。
   返回 true = 至少有一个高度能生成。 */
function bwSpawnFits(bd, type){
  const shape = SHAPES[type];
  if(!shape) return true;
  const cells = shape[0].cells;
  const x0 = type === "O" ? 4 : 3;
  for(let up=0; up<=SPAWN_UP; up++){
    if(bwFitsCells(bd, cells, x0, BUF - up)) return true;
  }
  return false;
}
/* 抬升 G 行：新盘面第 r 行 = 旧盘面第 r+G 行；最底部 G 行是新垃圾行（按实心处理，保守）。
   抬升本身把「有方块的行」顶出（旧盘面第 0..G-1 行有格子）也算顶出。 */
function bwLiftTopout(bd, G){
  const g = Math.max(0, Math.min(TOT, Math.floor(Number(G) || 0)));
  for(let r=0;r<g;r++){
    const row = bd[r]; if(!row) continue;
    for(let c=0;c<COLS;c++) if(row[c]) return true;
  }
  return false;
}
function bwSpawnFitsLifted(bd, G, type){
  const shape = SHAPES[type];
  if(!shape) return true;
  const cells = shape[0].cells;
  const x0 = type === "O" ? 4 : 3;
  const g = Math.max(0, Math.floor(Number(G) || 0));
  for(let up=0; up<=SPAWN_UP; up++){
    const y = BUF - up;
    let ok = true;
    for(let i=0;i<cells.length;i++){
      const c = x0 + cells[i][1], r = y + cells[i][0];
      if(c < 0 || c >= COLS || r < 0){ ok = false; break; }
      const src = r + g;
      if(src >= TOT || bd[src][c]){ ok = false; break; }   // 新底部垃圾行按实心处理
    }
    if(ok) return true;
  }
  return false;
}
/* ② HOLD 顶出：换牌不锁定、不吃垃圾、不抬升 → 直接在当前盘面上检查「换 Hold 后出场的块」
   能否标准生成。唯一兜底是 Clutch：上一手刚消过行（clutchPending）时，spawn() 会在标准生成位
   放不下时继续向上找（最高到矩阵顶），所以下一块（含 Hold 换出的块）一定生成 → 不预警。 */
function bwHoldTopout(bd, holdPiece, queueArr, canHoldNow, clutchNext){
  if(!canHoldNow || clutchNext) return false;
  const t = holdPiece || (queueArr && queueArr[0]);
  if(!t) return false;
  return !bwSpawnFits(bd, t);
}
/* 「0 消行锁定后，下一块出场前真正会抬起的行数」：
   左：spawn() 依次结算 backfirePending、playerGarbagePending，而 0 消行锁定还会把
       playerAtk[0] 挪进 playerGarbagePending —— 三者之和就是真实抬升量；
   右：BotField.lock 的 0 消行会把 botAtk[0] 挪进 botGarbagePending，spawn 时抬起。 */
function bwSpawnGarbageLeft(){
  if(!versusMode() && !soloBackfireMode() && !soloNukeMode()) return 0;
  let g = Math.max(0, backfirePending | 0) + Math.max(0, playerGarbagePending | 0);
  if(playerAtk.length) g += Math.max(0, playerAtk[0] | 0);
  return g;
}
function bwSpawnGarbageBot(){
  if(!versusMode()) return 0;
  let g = Math.max(0, botGarbagePending | 0);
  if(botAtk.length) g += Math.max(0, botAtk[0] | 0);
  return g;
}
/* ---------- ① 生成位「预测」（当前块锁定 + 抬升之后的盘面） ----------
   用户反馈：❌ 以前只按「当前盘面」算生成位，没考虑当前块锁定 / 消行 / 吃垃圾抬升，
   所以位置对不上，还会出现「同一行两个 ❌」。新口径：
     1) 当前块存在：先模拟硬降 → 锁定 → 消行塌陷；
        · 消行 ≥ 1 → 不抬垃圾、clutchAfter = true（Clutch 保证下一块生成）；
        · 0 消行 → 加上下一块出场前真正会吃到的 G 行（bwSpawnGarbageLeft/Bot，含顶出判定），
          clutchAfter = false；
        再在预测盘面上算下一块（queue[0]）的 spawn：标准 y=BUF → 向上 SPAWN_UP →
        若 clutchAfter 继续按 Clutch 向上到 y=0；全放不下 → 取最高尝试位置 y=0。
     2) 当前块为 null（spawn 窗口）：当前盘面 +（若有待受 G 先抬升）再算 spawn，
        Clutch 兜底沿用 clutchPending。
   只读 + 固定 scratch 假设盘面，不碰任何游戏状态。 */
/* 生成位「❌ 标记」的位置：标准 y=BUF → 被占则向上 SPAWN_UP（最多 2 格）。
   ⚠ Clutch 不移动这个标记（用户 2026-12-12）：❌ 是视觉提示，最多只抬 2 格；
   实际出块时 Clutch 仍可继续向上（spawn()/F.spawn 走 findSpawnClutch），
   「标记够不够高」不影响游戏表现。参数 clutchNext 保留给调用方语义，不参与位置计算。 */
function bwSpawnSpotFrom(bd, type, clutchNext){
  const shape = SHAPES[type];
  if(!shape || !bd || !bd.length) return { x0: type === "O" ? 4 : 3, y: BUF, topout: false };
  const cells = shape[0].cells;
  const x0 = type === "O" ? 4 : 3;
  for(let up = 0; up <= SPAWN_UP; up++){
    const y = BUF - up;
    if(bwFitsCells(bd, cells, x0, y)) return { x0: x0, y: y, topout: false };
  }
  /* 真生成失败（顶出）：❌ 最多画到「最高重试高度」BUF-SPAWN_UP（代码里向上重试 2 格），
     不再画到 y=0 / overlay 顶边——那会离实际尝试的位置太远、误导玩家。
     （Clutch 能救回来时也一样：标记只到 BUF-2。） */
  return { x0: x0, y: Math.max(0, BUF - SPAWN_UP), topout: true };
}
/* 抬升 g 行后的 spawn 位置（新盘面第 r 行 = 旧盘面第 r+g 行；底部 g 行垃圾按实心）。
   同 bwSpawnSpotFrom：❌ 标记最多到 BUF-SPAWN_UP，Clutch 不参与标记位置。 */
function bwSpawnSpotFromLifted(bd, type, G, clutchNext){
  const shape = SHAPES[type];
  const cells = shape ? shape[0].cells : null;
  const x0 = type === "O" ? 4 : 3;
  const g = Math.max(0, Math.floor(Number(G) || 0));
  const tryY = function(y){
    for(let i=0;i<cells.length;i++){
      const c = x0 + cells[i][1], r = y + cells[i][0];
      if(c < 0 || c >= COLS || r < 0) return false;
      const src = r + g;
      if(src >= TOT || bd[src][c]) return false;
    }
    return true;
  };
  const hasShape = !!(shape && cells);
  if(hasShape){
    for(let up = 0; up <= SPAWN_UP; up++){
      const y = BUF - up;
      if(tryY(y)) return { x0: x0, y: y, topout: false };
    }
  }
  return { x0: x0, y: Math.max(0, BUF - SPAWN_UP), topout: true };
}
/* 假设盘面：当前块硬降 → 锁定 → 消行塌陷。返回 { f, cleared, hardY }，f 为固定 scratch。 */
function bwPredictBoard(bd, piece){
  const f = bwCopyBoard(bd);
  if(!piece || !SHAPES[piece.type]) return { f: f, cleared: 0, hardY: 0 };
  const st = SHAPES[piece.type][piece.rot | 0] || SHAPES[piece.type][0];
  let y = piece.y;
  let guard = 0;
  while(guard++ < TOT && bwFitsCells(f, st.cells, piece.x, y + 1)) y++;
  const cells = st.cells;
  for(let i=0;i<cells.length;i++){
    const c = piece.x + cells[i][1], r = y + cells[i][0];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) f[r][c] = 1;
  }
  const full = [];
  for(let r=0;r<TOT;r++){
    const row = f[r];
    let ok = true;
    for(let c=0;c<COLS;c++) if(!row[c]){ ok = false; break; }
    if(ok) full.push(r);
  }
  if(full.length){
    const keep = [];
    for(let r=0;r<TOT;r++){ if(full.indexOf(r) < 0) keep.push(f[r]); }
    const empt = [];
    for(let i=0;i<full.length;i++){
      const row = f[full[i]];
      for(let c=0;c<COLS;c++) row[c] = 0;
      empt.push(row);
    }
    const next = empt.concat(keep);
    for(let r=0;r<TOT;r++) f[r] = next[r];
  }
  return { f: f, cleared: full.length, hardY: y };
}
/* 预测「下一块真正会生成的位置」+ 每格坐标（供 ① 画 ❌ 与自检共用）。 */
function bwPredictSpawnSpot(side){
  const isBot = side === "bot";
  const bd = isBot ? (typeof BotField !== "undefined" ? BotField.board : null) : board;
  const q = isBot ? (typeof BotField !== "undefined" ? BotField.queue : null) : queue;
  const type = (q && q[0]) || null;
  if(!bd || !bd.length || !type || !SHAPES[type]) return null;
  const G = isBot ? bwSpawnGarbageBot() : bwSpawnGarbageLeft();
  const clutchIn = isBot ? !!BotField.clutchPending : !!clutchPending;
  const piece = isBot ? BotField.cur : cur;
  let spot = null, cleared = 0, clutchAfter = false, liftedG = 0, liftTopout = false;
  const spawnWindow = !(piece && SHAPES[piece.type]);
  if(!spawnWindow){
    const res = bwPredictBoard(bd, piece);
    cleared = res.cleared;
    if(cleared > 0){
      clutchAfter = true;                       // 消行不抬垃圾 + Clutch 保证生成
      spot = bwSpawnSpotFrom(res.f, type, true);
    }else{
      liftedG = G;
      if(liftedG > 0 && bwLiftTopout(res.f, liftedG)){
        liftTopout = true;
        spot = { x0: type === "O" ? 4 : 3, y: Math.max(0, BUF - SPAWN_UP), topout: true };
      }else if(liftedG > 0){
        spot = bwSpawnSpotFromLifted(res.f, type, liftedG, false);
      }else{
        spot = bwSpawnSpotFrom(res.f, type, false);
      }
    }
  }else{
    if(G > 0 && bwLiftTopout(bd, G)){
      liftTopout = true;
      liftedG = G;
      spot = { x0: type === "O" ? 4 : 3, y: 0, topout: true };
    }else if(G > 0){
      liftedG = G;
      spot = bwSpawnSpotFromLifted(bd, type, G, clutchIn);
    }else{
      spot = bwSpawnSpotFrom(bd, type, clutchIn);
    }
  }
  const cells = SHAPES[type][0].cells;
  const out = [];
  for(let i=0;i<cells.length;i++) out.push({ c: spot.x0 + cells[i][1], r: spot.y + cells[i][0] });
  return {
    side: isBot ? "bot" : "player", type: type, x0: spot.x0, y: spot.y, topout: !!spot.topout,
    cells: out, cellCount: out.length,
    G: G, liftedG: liftedG, cleared: cleared, clutchAfter: clutchAfter,
    spawnWindow: spawnWindow, liftTopout: liftTopout
  };
}
/* ③ 场地顶出模拟：硬降 → 锁定 → 消行塌陷 →（仅 0 消行时）抬 G 行 → 下一块标准生成检查。
   消行 ≥1 时：不吃垃圾、不抬升，且 clutchPending 会让下一块用 findSpawnClutch 继续向上找，
   一定生成 → 不预警（除非极端到 y=0 也放不下，忽略）。
   返回 { topout, lines, G, hardY }；topout = true 表示会顶出（场地红框预警）。 */
function bwFieldRisk(bd, piece, nextType, G){
  if(!bd || !bd.length || !piece || !nextType) return null;
  const shape = SHAPES[piece.type];
  if(!shape || !SHAPES[nextType]) return null;
  const f = bwCopyBoard(bd);
  const st = shape[piece.rot | 0] || shape[0];
  let y = piece.y;
  while(bwFitsCells(f, st.cells, piece.x, y + 1)) y++;       // 硬降：找最低可落行
  for(let i=0;i<st.cells.length;i++){                        // 原地锁定
    const c = piece.x + st.cells[i][1], r = y + st.cells[i][0];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) f[r][c] = 1;
  }
  // 消掉满行并塌陷（与引擎 collapseRows 同一语义：满行移除，上方行下落，顶部补空行）
  const full = [];
  for(let r=0;r<TOT;r++){
    const row = f[r];
    let ok = true;
    for(let c=0;c<COLS;c++) if(!row[c]){ ok = false; break; }
    if(ok) full.push(r);
  }
  let cleared = 0;
  if(full.length){
    const keep = [];
    for(let r=0;r<TOT;r++){ if(full.indexOf(r) < 0) keep.push(f[r]); }
    const empt = [];
    for(let i=0;i<full.length;i++){
      const row = f[full[i]];
      for(let c=0;c<COLS;c++) row[c] = 0;
      empt.push(row);
    }
    const next = empt.concat(keep);
    for(let r=0;r<TOT;r++) f[r] = next[r];
    cleared = full.length;
  }
  // 消行 → 不吃垃圾、不抬升，且 Clutch 保证下一块生成 → 不预警
  if(cleared > 0) return { topout: false, lines: cleared, G: 0, hardY: y };
  // 0 消行 → 才加这一波待受垃圾：抬升顶出 / 抬升后标准生成位放不下 → 预警
  const g = Math.max(0, Math.floor(Number(G) || 0));
  const topout = g > 0 && bwLiftTopout(f, g);
  const spawnOk = !topout && (g > 0 ? bwSpawnFitsLifted(f, g, nextType) : bwSpawnFits(f, nextType));
  return { topout: !spawnOk, lines: cleared, G: g, hardY: y };
}
/* ① 生成位 ❌ 的判定数据（maxH = 最高列高度，行；G = 最近一波待受攻击） */
function bwDangerLevel(bd, G){
  const g = Math.max(0, Math.floor(Number(G) || 0));
  const maxH = (bd && bd.length) ? stackHeight(bd) : 0;
  return { maxH: maxH, G: g, danger: maxH + g >= BW_DANGER_ROWS };
}
/* ① 下一块「实际会生成的位置」：按引擎 spawn() 的真实顺序计算 ——
   先标准位 y=BUF（rot=0、x0），被占则逐格向上试 SPAWN_UP（BUF-1、BUF-2）；
   仍被占且 clutchPending（上一手刚消行）→ 按 findSpawnClutch 继续向上试到 y=0；
   全都放不下（真顶出）→ 返回 y=0（最高尝试位置）并标记 topout。
   注：G 只参与 ① 的阈值判断，不参与这里的位置计算（用当前盘面）。 */
function bwSpawnSpot(bd, type, clutchNext){
  return bwSpawnSpotFrom(bd, type, clutchNext);
}
/* 在任意 canvas 上、给定设备像素矩形内画一个内缩的红色 ❌（自动裁到 canvas 内） */
function bwStrokeX(ctx, xa, ya, xb, yb, W, H){
  if(!ctx) return false;
  if(xb <= 0 || xa >= W || yb <= 0 || ya >= H) return false;
  const rx = Math.max(1, xb - xa), ry = Math.max(1, yb - ya);
  const cw = Math.min(rx, ry);
  let pad = Math.max(2, Math.round(cw * 0.20));
  /* 被 overlay 边界裁掉一部分的格子（比如 r=BUF-1 只露出上半格）高度很小：
     pad 自适应缩小，保证小格也能画一次 ❌，而不是整格消失。 */
  if(pad * 2 + 3 > cw) pad = Math.max(0, Math.floor((cw - 3) / 2));
  const ax = Math.max(0, xa + pad), bx = Math.min(W, xb - pad);
  const ay = Math.max(0, ya + pad), by = Math.min(H, yb - pad);
  if(bx - ax < 3 || by - ay < 3) return false;
  ctx.beginPath();
  ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
  ctx.moveTo(bx, ay); ctx.lineTo(ax, by);
  ctx.stroke();
  return true;
}
function bwStyleX(ctx, cwPx){
  if(!ctx) return;
  ctx.save();
  ctx.strokeStyle = BW_RED;
  /* ❌ 直接用两条直线画（不是字体/字符）：线宽按整格宽的 10% 控制、平头线帽，
     这样粗细/端点可精确控制；接缝格只是把这两条线在场地可见区顶边裁成上下两段，
     两段拼起来仍是同两条直线组成的同一个 X。 */
  ctx.lineWidth = Math.max(2, Math.round(cwPx * 0.10));
  ctx.lineCap = "butt";
}
/* 本侧上一次 ❌ 的调试快照（__blockWarn 自检只读） */
const BW_LAST_X = { player: null, bot: null };
/* ① 在场地画布上给「预测的下一块生成位」每一格画红 ❌：
   可见区（r >= BUF）画在主场地 canvas；可见区上方（r < BUF）只画在顶部 overlay，
   绝不在主场地顶边再补半格 / 同时叠两层（避免同一格被画两次、出现“一行 2 个 ❌”）。 */
function bwDrawSpawnX(fctx, fieldCv, side, bd, nextType, G, W, H){
  const sideKey = side === "bot" ? "bot" : "player";
  BW_LAST_X[sideKey] = null;
  if(!bwEnabled() || !fctx || !bd || !bd.length || !nextType) return false;
  if(!bwDangerLevel(bd, G).danger) return false;
  const pred = bwPredictSpawnSpot(sideKey);
  if(!pred) return false;
  /* 单块绘制区：场地上方（矩阵行 < fieldTopRow）的 ❌ 也画在同一块画布上。
     场地顶在画布里的设备像素 y = FIELD_UP_DEV[side]，所以只需要加这个偏移；
     不再需要「半格拆成上下两半 / clamp 到 overlay 顶边」。 */
  const yOff = FIELD_UP_DEV[sideKey] | 0;
  const ftr = FIELD_TOP_ROW;
  const mainCells = [];
  for(let i=0;i<pred.cells.length;i++){
    const q = pred.cells[i];
    if(q.r < 0 || q.r >= TOT || q.c < 0 || q.c >= COLS) continue;
    mainCells.push(q);
  }
  const cwPx = cellDev;
  if(mainCells.length){
    bwStyleX(fctx, cwPx);
    for(let i=0;i<mainCells.length;i++){
      const q = mainCells[i];
      bwStrokeX(fctx,
        q.c * cellDev, yOff + Math.round((q.r - ftr) * cellDev),
        (q.c + 1) * cellDev, yOff + Math.round((q.r + 1 - ftr) * cellDev), W, H);
    }
    fctx.restore();
  }
  const keys = [];
  for(let i=0;i<mainCells.length;i++) keys.push("m:" + mainCells[i].c + "," + mainCells[i].r);
  BW_LAST_X[sideKey] = {
    type: pred.type, danger: true,
    spawnSpot: { x0: pred.x0, y: pred.y, topout: pred.topout },
    spawnWindow: pred.spawnWindow, cleared: pred.cleared, clutchAfter: pred.clutchAfter,
    spawnG: pred.G, liftedG: pred.liftedG, liftTopout: pred.liftTopout,
    spawnCellCount: pred.cellCount,
    mainCells: mainCells.length, mainHalf: 0, topCells: 0,
    xCells: mainCells.length,
    xUnique: mainCells.length,
    xDropped: 0,
    xClamped: 0,
    xKeys: keys,
    xDups: [],
    fallback: false,
    overlay: null,
    surfaceUpDev: yOff
  };
  return true;
}
/* ②③ 红色外发光：HOLD 卡片 / 场地画布的 box-shadow。
   节点变化时才读一次「主题 / 用户原有」的计算值作为底（叠加红色外发光），
   关闭 / 安全时把 inline 值恢复成进入前的原样，绝不覆盖用户 / 主题原有样式。 */
const BW_UI = {
  holdL: { node:null, on:null, inline:"", base:"" },
  holdR: { node:null, on:null, inline:"", base:"" },
  fieldL: { node:null, on:null, inline:"", base:"" },
  fieldR: { node:null, on:null, inline:"", base:"" }
};
function bwCardOf(cv){
  if(!cv) return null;
  try{ return cv.closest ? cv.closest(".card") : null; }catch(e){ return null; }
}
let BW_CARDS = null;
function bwCardNode(side){
  if(!BW_CARDS) BW_CARDS = { holdL: bwCardOf(el("cvHold")), holdR: bwCardOf(el("cvBotHold")) };
  return side === "bot" ? BW_CARDS.holdR : BW_CARDS.holdL;
}
function bwSetShadow(st, node, on){
  if(!node) return;
  if(st.node !== node){
    // 节点换了：先把旧节点的 inline 样式恢复
    if(st.node && st.on){
      try{ st.node.style.boxShadow = st.inline || ""; st.node.classList.remove("bw-warn"); }catch(e){}
    }
    st.node = node; st.on = null;
    st.inline = node.style.boxShadow || "";
    st.base = "";
    try{
      const comp = getComputedStyle(node).boxShadow;
      if(comp && comp !== "none") st.base = comp;
    }catch(e){ st.base = ""; }
  }
  const want = !!on;
  if(st.on === want) return;
  st.on = want;
  if(want){
    node.style.boxShadow = (st.base ? st.base + ", " : "") + BW_SHADOW_ON;
    node.classList.add("bw-warn");
    try{ node.setAttribute("data-bw-warn", "1"); }catch(e){}
  }else{
    node.style.boxShadow = st.inline || "";
    node.classList.remove("bw-warn");
    try{ node.removeAttribute("data-bw-warn"); }catch(e){}
  }
}
/* 每帧调用：算这一侧两种顶出预警并更新 DOM 红影（关闭开关时全部恢复原样） */
function bwUpdateSide(side){
  const isBot = side === "bot";
  const bd = isBot ? (typeof BotField !== "undefined" ? BotField.board : null) : board;
  const ready = bwEnabled() && !!bd && bd.length > 0 && (!isBot || versusMode());
  let holdWarn = false, fieldWarn = false;
  if(ready){
    const canH = isBot ? BotField.canHold !== false : canHold !== false;
    const holdPiece = isBot ? BotField.hold : holdType;
    const q = isBot ? BotField.queue : queue;
    const piece = isBot ? BotField.cur : cur;
    const nextType = q && q[0];
    /* Clutch：两侧同规则（消行后生成区被堵可继续向上抬） */
    const clutchNext = isBot ? !!BotField.clutchPending : !!clutchPending;
    holdWarn = bwHoldTopout(bd, holdPiece, q, canH, clutchNext);
    const g = isBot ? bwSpawnGarbageBot() : bwSpawnGarbageLeft();
    const risk = bwFieldRisk(bd, piece, nextType, g);
    fieldWarn = !!(risk && risk.topout);
  }
  /* 场地红色外发光画在「场地盒子」上（场地 20.5 行的边框在盒子上，画布是透明的） */
  const fieldNode = fieldBoxFor(isBot ? "bot" : "player") || (isBot ? el("botBoard") : el("board"));
  bwSetShadow(BW_UI[isBot ? "holdR" : "holdL"], bwCardNode(side), holdWarn);
  bwSetShadow(BW_UI[isBot ? "fieldR" : "fieldL"], fieldNode, fieldWarn);
}
/* 自检 / 调试只读出口（正常页面不调用） */
try{
  window.__blockWarn = function(side){
    const isBot = side === "bot";
    const bd = isBot ? BotField.board : board;
    if(!bd || !bd.length) return null;
    const G = isBot ? gpPendingLinesBot() : gpPendingLinesLeft();
    const q = isBot ? BotField.queue : queue;
    const holdPiece = isBot ? BotField.hold : holdType;
    const canH = isBot ? BotField.canHold : canHold;
    const piece = isBot ? BotField.cur : cur;
    const g = isBot ? bwSpawnGarbageBot() : bwSpawnGarbageLeft();
    const d = bwDangerLevel(bd, G);
    const clutchNext = isBot ? !!BotField.clutchPending : !!clutchPending;
    const nextType = (q && q[0]) || null;
    const pred = bwPredictSpawnSpot(isBot ? "bot" : "player");
    const fieldRisk = bwFieldRisk(bd, piece, nextType, g);
    return {
      enabled: bwEnabled(), danger: d.danger, maxH: d.maxH, G: d.G,
      clutchPending: clutchNext,
      spawnType: nextType,
      spawnSpot: pred ? { x0: pred.x0, y: pred.y, topout: pred.topout } : null,
      predict: pred,
      x: BW_LAST_X[isBot ? "bot" : "player"],
      holdPiece: holdPiece || nextType,
      holdWarn: bwHoldTopout(bd, holdPiece, q, canH, clutchNext),
      fieldRisk: fieldRisk,
      spawnG: g
    };
  };
}catch(e){}

/* 攻击条渲染：底部对齐，每行攻击占半格高，条子可以高过场地 */
/* 攻击条：一根竖条 = 待受攻击波次，每行 1 格、底边贴场地底边。
   默认用全局 cell/dpr/场地高度（玩家页 1v1）；混战里的每块场地通过 opt 传自己的
   { cell, dpr, fieldRows, boardCv, position:false }，同一份代码画小场地，不再复制一份。 */
function drawAtkBar(cv, queue, opt){
  if(!cv) return;
  const o = opt || null;
  const mCell = (o && o.cell != null) ? o.cell : cell;
  const mDpr = (o && o.dpr != null) ? o.dpr : dpr;
  const mFieldRows = (o && o.fieldRows) ? o.fieldRows : ((overflowReserveOn() ? (VIS_ROWS + OVER_ROWS) : VIS_ROWS));
  const alphas = (o && o.alphas) || null;   // 每波透明度：1 = 已生效，0.5 = 待生效
  const total = atkTotal(queue);
  const lineH = mCell; // 每行攻击 = 1 格，和场地的行对齐
  const wCss = Math.max(8, Math.round(mCell * 0.4));
  const boardHCss = mCell * mFieldRows;
  const boardHDev = Math.round(boardHCss * mDpr);          // = cellDev * fieldRows，设备像素精确
  const gapDev = Math.max(1, Math.round(mDpr));
  const totalRowsDev = Math.round(total * lineH * mDpr);    // = total * cellDev
  const barWDev = Math.max(1, Math.round(wCss * mDpr));
  /* 波与波之间的分隔线现在是画在波内部的（见下面的绘制循环），不再额外占高度 */
  const barHDev = Math.max(boardHDev, totalRowsDev);
  if(cv._bh !== barHDev || cv._bw !== barWDev){
    cv._bh = barHDev; cv._bw = barWDev;
    cv.width = barWDev; cv.height = barHDev;
    // CSS 尺寸 = 位图 / dpr（允许小数）：位图与 CSS 比例严格 1:1，不被浏览器二次缩放
    cv.style.width = (barWDev / mDpr) + "px";
    cv.style.height = (barHDev / mDpr) + "px";
  }
  /* 用「场地底边相对 wrap 底边」的实际 rect 差值定位（不再用 clientHeight / 半格四舍五入），
     普通 20.5 行、预留 22 行都让条子底边与场地底边严格落在同一设备像素行。
     opt.position === false（混战面板）时条子在 flex 流里，不需要 bottom 偏移。 */
  if(!o || o.position !== false){
    const wrap = cv.parentElement;
    let bottomCss = ((wrap ? wrap.clientHeight : 0) - boardHCss) / 2;
    try{
      const boardCv = (o && o.boardCv) ? o.boardCv : ((cv.id === "botAtkBar") ? el("botBoard") : el("board"));
      if(wrap && boardCv){
        const wr = wrap.getBoundingClientRect(), br = boardCv.getBoundingClientRect();
        if(wr.height > 2 && br.height > 2) bottomCss = wr.bottom - br.bottom;
      }
    }catch(e){}
    cv.style.bottom = Math.max(0, bottomCss).toFixed(3) + "px";
  }
  const ctx = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "rgba(255,255,255,.05)";
  ctx.fillRect(0, 0, W, H);
  // 场地高度基准线（超过它的部分说明条子里堆得比场地还高）；= 场地顶边设备像素行
  const boardH = boardHDev;
  if(H > boardH + 1){
    ctx.fillStyle = "rgba(255,255,255,.10)";
    ctx.fillRect(0, H - boardH, W, 1);
  }
  const gap = gapDev;
  /* 每一波严格按「从场地底边往上数第几行」对齐：
     旧实现是「画完一波 y -= gap」的累加游标 —— gap 会逐波累积，第 2 波起整体上移，
     和场地的行网格对不上（dpr 越高偏得越多）。现在每波的上下边界都直接由
     round(累计行数 × 每行设备像素) 算出；gap 只当「波与波之间的分隔」画在波内部（顶部），
     不参与几何，所以 3 波、5 波叠在一起也逐行对齐。
     rowDev 用 boardHDev / 场地行数反推（= 场地画布的 cellDev），与场地共用同一套设备像素网格。 */
  const rowDev = boardHDev / Math.max(1e-6, mFieldRows);
  let cum = 0;
  for(let i=0;i<queue.length;i++){
    const rows = Math.max(0, queue[i] | 0);
    if(!rows) continue;
    const prev = cum;
    cum += rows;
    const yBot = H - Math.round(prev * rowDev);
    const yTop = H - Math.round(cum * rowDev);
    const h = Math.max(1, yBot - yTop);
    ctx.globalAlpha = (alphas && alphas[i] != null) ? alphas[i] : 1;
    ctx.fillStyle = i % 2 === 0 ? "rgba(255,92,122,.85)" : "rgba(255,150,90,.85)";
    /* 分隔线画在波的顶部：最下面那波仍然贴住场地底边，波与波之间留 gap 像素 */
    ctx.fillRect(0, yTop + gap, W, Math.max(1, h - gap));
  }
  ctx.globalAlpha = 1;
}
function drawAttackBars(){
  if(!versusMode() && !soloBackfireMode() && !soloNukeMode()){
    // 马拉松 / 练习：攻击条不显示（CSS 里 display:none），这里顺手清掉上一次留下的像素
    for(const id of ["atkBar", "botAtkBar"]){
      const cv = el(id);
      if(cv && (cv._bw || cv._w)){
        const ctx = cv.getContext("2d");
        ctx.clearRect(0, 0, cv.width, cv.height);
        cv._w = 0; cv._h = 0; cv._bw = 0; cv._bh = 0;
      }
    }
    return;
  }
  /* 单人反噬练习：攻击条显示自己的 backfirePending（下一块出场前就会抬回来）。
     人机对战 Backfire 入口：pending 也画进去，否则看起来条是空的。 */
  const atkBarP = (playerGarbagePending > 0 || backfirePending > 0)
    ? playerAtk.concat([backfirePending + playerGarbagePending].filter(function(v){ return v > 0; }))
    : playerAtk;
  let pWaves = atkBarP, pAlphas = null;
  if(ppsAtkStagedMode()){
    const base = pWaves.length;
    const staged = playerAtkStaged.map(function(w){ return w.rows; });
    pWaves = pWaves.concat(staged);
    pAlphas = [];
    for(let i=0;i<base;i++) pAlphas.push(1);
    for(let i=0;i<staged.length;i++) pAlphas.push(0.5);
  }
  drawAtkBar(el("atkBar"), pWaves, pAlphas ? { alphas: pAlphas } : undefined);
  if(versusMode() && !meleeMode()){
    let bWaves = botAtk, bAlphas = null;
    if(ppsAtkStagedMode()){
      const base = bWaves.length;
      const staged = botAtkStaged.map(function(w){ return w.rows; });
      bWaves = bWaves.concat(staged);
      bAlphas = [];
      for(let i=0;i<base;i++) bAlphas.push(1);
      for(let i=0;i<staged.length;i++) bAlphas.push(0.5);
    }
    drawAtkBar(el("botAtkBar"), bWaves, bAlphas ? { alphas: bAlphas } : undefined);
  }
}

/* SECTION: 对战日志 v2 —— 只记关键事件 + 汇总，便于事后分析 */
let vsT0 = 0, vsResult = "", vsEvents = [];
const vsStats = {
  P: { pieces: 0, lines: 0, clear: [0,0,0,0,0], atk: 0, taken: 0, maxH: 0, spin: 0 },
  B: { pieces: 0, lines: 0, clear: [0,0,0,0,0], atk: 0, taken: 0, maxH: 0, spin: 0 }
};
function vsLogBegin(){
  vsT0 = performance.now(); vsResult = ""; vsEvents = [];
  versusPresetReset();   // 回合方 / PPS 时钟 / BOT 输入锁：新一局从「玩家先放」、0ms 开始
  for(const k of ["P","B"]){ const s = vsStats[k]; s.pieces = 0; s.lines = 0; s.clear = [0,0,0,0,0]; s.atk = 0; s.taken = 0; s.maxH = 0; s.spin = 0; }
}
function vsLogEvent(side, msg){
  if(!vsT0) return;
  vsEvents.push("[" + ((performance.now() - vsT0) / 1000).toFixed(1) + "s] " + side + " " + msg);
}
function stackHeight(board){
  for(let r=0;r<TOT;r++){
    for(let c=0;c<COLS;c++) if(board[r][c]) return TOT - r;
  }
  return 0;
}
function vsBoardText(board){
  const out = [];
  for(let r=BUF;r<TOT;r++){
    let line = "";
    for(let c=0;c<COLS;c++) line += board[r][c] ? "#" : ".";
    out.push(line);
  }
  return out;
}
function vsSideText(side, name, extra){
  const s = vsStats[side];
  const dur = vsT0 ? (performance.now() - vsT0) / 1000 : 0;
  const pps = dur > 0 ? (s.pieces / dur).toFixed(2) : "0";
  return name + ": 落块 " + s.pieces + " (" + pps + "/s) | 消行 " + s.lines +
    " [单 " + s.clear[1] + " 双 " + s.clear[2] + " 三 " + s.clear[3] + " 四 " + s.clear[4] + "]" +
    " | 攻击 " + s.atk + (s.spin ? " | 旋转消除 " + s.spin : "") + " | 吃垃圾 " + s.taken + " | 最高堆高 " + s.maxH + (extra || "");
}
function vsLogText(){
  const out = [];
  out.push("方块狂潮 · 人机对战日志");
  out.push("时间: " + (vsT0 ? new Date(Date.now() - (performance.now() - vsT0)).toLocaleString() : new Date().toLocaleString()));
  out.push("结果: " + (vsResult || "未结束"));
  out.push(botLearnText());
  out.push("");
  out.push("【汇总】");
  out.push(vsSideText("P", "玩家"));
  out.push(vsSideText("B", "BOT "));
  out.push("");
  out.push("【关键事件】消行 / 攻击 / 吃垃圾 / 结束");
  out.push(vsEvents.length ? vsEvents.join("\n") : "（无）");
  out.push("");
  out.push("【终局场地】#=有块 .=空");
  out.push("玩家:");
  out.push(vsBoardText(board).join("\n"));
  out.push("BOT:");
  out.push(vsBoardText(BotField.board).join("\n"));
  return out.join("\n");
}
function exportMatchLog(){
  const text = vsLogText();
  try{
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "match-log-" + Date.now() + ".txt";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 3000);
  }catch(e){}
  try{ console.log(text); }catch(e){}
  return text;
}
window.getMatchLog = function(){ return vsLogText(); };
window.exportMatchLog = exportMatchLog;

/* ==========================================================================
   SECTION: 输入 / 走位日志（仅人机对战）
   目的：排查「方块突然飞到两侧 / 一贴墙就锁」这类问题。只记文本，不参与游戏逻辑。
   记录内容：方向键按下/松开（含 DAS 计时、next、charged、blocked、active、pending）、
             每一次横移（×→×）、出块（类型/位置 + 当时的 DAS 状态）、锁定（含消行）、
             预输入结算、BOT 的每个动作，以及「一帧内横移超过 1 格」的可疑行（!!）。
   导出：设置 → 导出输入日志；也可以在控制台 getInputLog() / exportInputLog()。
   ========================================================================== */
var inLogOn = true, inLog = [], inLogT0 = 0, inLogFrame = 0, inLogX = null;
var inLogPrevT = 0, inLogUpAt = { L: -1, R: -1 };   // 上一帧结束时刻 / 每侧最近一次松开的处理时刻
var IN_LOG_MAX = 20000;   // 约 8~10 分钟的对局；只保留最近这么多条
function inLogReset(){ inLog = []; inLogT0 = 0; inLogFrame = 0; inLogX = null; inLogPrevT = 0; inLogUpAt = { L: -1, R: -1 }; }
function inLogEnsureT0(){ if(!inLogT0) inLogT0 = gameNow(); }

function inEvText(at, lag){
  const rel = ((at - inLogT0) / 1000);
  return " ev+" + rel.toFixed(4) + "s 延迟+" + Math.max(0, lag).toFixed(1) + "ms";
}

function ilog(tag, msg){
  if(!inLogOn || !versusMode()) return;
  inLogEnsureT0();
  const t = ((gameNow() - inLogT0) / 1000).toFixed(4);   // 0.1ms 精度
  inLog.push("[" + t + "s f" + inLogFrame + "] " + tag + " " + msg);
  if(inLog.length > IN_LOG_MAX) inLog.splice(0, inLog.length - IN_LOG_MAX);
}
function inHeldText(){
  const L = held.L, R = held.R;
  return "t(" + L.t.toFixed(0) + "," + R.t.toFixed(0) + ")" +
         " ns(" + L.next.toFixed(0) + "," + R.next.toFixed(0) + ")" +
         " ch(" + (L.charged?1:0) + (R.charged?1:0) + ")" +
         " dn(" + (L.down?1:0) + (R.down?1:0) + ")" +
         " bl(" + (L.blocked?1:0) + (R.blocked?1:0) + ")" +
         " pd(" + (L.pending?1:0) + (R.pending?1:0) + ")" +
         " act=" + (held.active || "-") + " soft=" + (held.soft?1:0);
}
function inCurText(){ return cur ? (cur.type + " x" + cur.x + " r" + cur.rot + " y" + cur.y) : "null"; }
/* 每帧检查：一帧内横移超过 1 格就记一行 !! 并给出判断依据 */
function inLogFrameTick(){
  if(!inLogOn || !versusMode()) return;
  inLogFrame++;
  const frameNow = gameNow();
  if(!cur){ inLogX = null; inLogPrevT = frameNow; return; }
  if(inLogX !== null && inLogX !== cur.x && Math.abs(cur.x - inLogX) > 1){
    const d = cur.x - inLogX, side = d < 0 ? "L" : "R", st = held[side];
    let why;
    if(st.down && st.charged) why = "DAS 已满 → ARR 续移";
    else if(st.down) why = "DAS 未满(!!)";
    else if(inLogUpAt[side] >= inLogPrevT)
      why = "同帧松开：位移发生在松开之前（松开于 " + (frameNow - inLogUpAt[side]).toFixed(1) + "ms 前）";
    else why = "没有按着这个方向(!!)";
    ilog("!!JUMP", "x " + inLogX + "→" + cur.x + "  " + why + "  " + inHeldText());
  }
  inLogX = cur.x;
  inLogPrevT = frameNow;
}
function getInputLog(){
  const out = [];
  out.push("方块狂潮 · 人机对战 输入 / 走位日志");
  out.push("时间: " + new Date().toLocaleString());
  out.push("参数: DAS " + tune.das + "ms | ARR " + tune.arr + "ms | SDF " + tune.sdf + "ms | 出现延迟 " + tune.spawnWait + "ms | 锁定 " + tune.lock + "ms / 重置 " + tune.resets + " 次");
  out.push("横移手感: 计时=精确(按键时刻) | 跨块接续延迟 DCD=" + (Math.max(0, Number(tune.dcd) || 0)) + "ms");
  out.push("键位: ← " + keys.left + " | → " + keys.right + " | 硬降 " + keys.hard + " | 暂存 " + keys.hold + " | 软降 " + keys.soft);
  out.push("当前: 模式 " + tune.mode + " | 落块 " + pieces + " | cur " + inCurText() + " | " + inHeldText());
  out.push("      spawnWait=" + (spawnWait === null ? "-" : spawnWait) + " spawnHold=" + (spawnHold ? "Y" : "n") + " clearing=" + (clearing ? "Y" : "n") + " paused=" + paused + " over=" + over);
  out.push("");
  let jump = 0;
  for(const line of inLog) if(line.indexOf("!!") >= 0) jump++;
  out.push("【日志】共 " + inLog.length + " 条；可疑行(!!) " + jump + " 条 —— 搜 !! 直接定位");
  out.push("说明: KEY↓/↑ 方向键（含 DAS 的 t/next/charged/blocked/pending）；MOVE 每次横移；");
  out.push("      SPAWN 出块（含当时 DAS 状态）；ROT 旋转（含踢墙序号）；LOCK 落子（含消行）；PRE 预输入；BOT BOT 的动作。");
  out.push("      时间精度: 0.1ms（[秒.四位]）；KEY↓/↑ 额外给出 ev+（事件真实时刻，相对日志起点）与“延迟”（处理比事件晚多少）。");
  out.push("      !!STALL = 这一帧主线程被卡住（dt>40ms）；横移按真实按住时长算，不受影响。");
  out.push("      横移只在「最后按下且仍按住」的方向上重复（看 act 字段）；另一个方向即使超过 DAS 也不会动。");
  out.push("      KEY↑ 的「按住Nms」用事件自带时间戳算（保留 0.1ms）；跨块接续时新块会继承已蓄满的 DAS。");
  out.push("      !!JUMP = 一帧内横移超过 1 格；判断: DAS 已满 → ARR 续移 / DAS 未满(!!) / 同帧松开（位移在松开之前） / 没有按着(!!)。");
  for(const line of inLog) out.push(line);
  return out.join("\n");
}
function exportInputLog(){
  const text = getInputLog();
  try{
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "input-log-" + Date.now() + ".txt";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 3000);
  }catch(e){}
  try{ console.log(text); }catch(e){}
  try{ if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(function(){}); }catch(e){}
  return text;
}
window.getInputLog = getInputLog;
window.exportInputLog = exportInputLog;

/* SECTION: BOT 自学习 —— 与玩家对战时在线调参
   思路：把 BOT 的评估权重当成"基因"，每局用「最优基因 + 随机扰动」去打；
   打完按胜负与攻击效率给分，分数更高就采纳新基因，否则回退。基因存在 localStorage，
   所以同一浏览器里打得越多，BOT 越贴近克制你的打法。 */
/* 权重默认值来自自测调优（每档 600 块 × 多组随机序列）：单行消罚得重、空洞罚得重、
   T 槽潜力给高权重以后，攻击输出比旧默认高约 25%，而且约三分之一的攻击来自旋转消除。
   改过评估逻辑后记得把 BOT_GENE_VER +1，好让老存档里的旧基因失效。 */
const BOT_GENE_VER = 11;
const BOT_GENE_DEFAULT = { agg: 0.40, lines: 0.76, holes: 3.00, cover: 1.00, dee: 0, high: 10.0, dig: 4.0, bump: 0.03, atk: 0.6, tspin: 0 };
let botGene = BOT_GENE_DEFAULT;
let botLearn = { ver: BOT_GENE_VER, best: null, bestScore: -1e9, games: 0, wins: 0, sigma: 0.18, used: null, avg: null };
(function loadBotBrain(){
  try{
    const v = JSON.parse(localStorage.getItem("blockfall.bot.v1") || "null");
    // 基因版本不一致就不认：评估逻辑改了，旧的最优基因可能反而是坑
    if(v && v.ver === BOT_GENE_VER && v.best && typeof v.best.agg === "number"){
      botLearn.best = v.best;
      botLearn.bestScore = Number(v.bestScore) || -1e9;
      botLearn.games = Number(v.games) || 0;
      botLearn.wins = Number(v.wins) || 0;
      botLearn.sigma = Math.max(0.04, Math.min(0.4, Number(v.sigma) || 0.18));
    }
  }catch(e){}
})();
function saveBotBrain(){
  try{ localStorage.setItem("blockfall.bot.v1", JSON.stringify(botLearn)); }catch(e){}
}
function botGeneNoise(base, sigma){
  const g = {};
  for(const k of Object.keys(BOT_GENE_DEFAULT)){
    // 老存档里可能没有新加的权重键，缺的按默认值算，避免 NaN 污染整局
    const src = (base && typeof base[k] === "number") ? base[k] : BOT_GENE_DEFAULT[k];
    const v = src * (1 + (Math.random() * 2 - 1) * sigma);
    g[k] = Math.max(0.02, Math.min(3.0, v));
  }
  return g;
}
/* 每局开始：最优基因 + 探索噪声 */
function botBeginLearning(){
  botGene = botGeneNoise(botLearn.best || BOT_GENE_DEFAULT, botLearn.best ? botLearn.sigma : 0.4);
  botLearn.used = botGene;
}
/* 每局结束：按「存活块数 + 攻击效率 + 胜负」综合评分，更优就采纳。
   旧版有两个致命问题，导致"学了等于没学"：
     ① 一局只有胜负一个样本，噪声（随机序列、垃圾节奏）远大于参数差异；
     ② bestScore 永不衰减 —— 第一局侥幸赢一局就顶到满分，之后永远比不过，学习当场冻结。
   现在：分数改成连续的（存活块数占大头）、bestScore 每局衰减 3%、探索幅度衰减也放慢。 */
function botEndLearning(playerWon){
  const used = botLearn.used || botGene;
  const myAtk = vsStats.B.atk, oppAtk = vsStats.P.atk;
  const eff = (myAtk + 1) / (oppAtk + 2);          // 攻击效率比
  const survived = Math.min(1, (BotField.pieces || 0) / 200);   // 0~1：活到 200 块算满分
  const score = survived * 1.0 + Math.min(0.6, eff * 0.3) + (playerWon ? 0 : 0.2);
  botLearn.games++;
  if(!playerWon) botLearn.wins++;
  /* 指数滑动平均当作"当前水平"：比一次性的最好分稳得多 */
  botLearn.avg = (typeof botLearn.avg === "number") ? (botLearn.avg * 0.85 + score * 0.15) : score;
  /* 衰减：让靠运气顶上去的高分慢慢退场，学习不会永久冻结 */
  if(botLearn.bestScore > -1e8) botLearn.bestScore *= 0.97;
  if(!botLearn.best || score > botLearn.bestScore){
    botLearn.best = Object.assign({}, used);
    botLearn.bestScore = score;
  }
  // 探索幅度随局数缓慢收缩，但保留最小 0.06，避免完全僵化
  botLearn.sigma = Math.max(0.06, 0.22 / (1 + botLearn.games * 0.03));
  saveBotBrain();
}
function botLearnText(){
  const wr = botLearn.games ? Math.round(100 * botLearn.wins / botLearn.games) : 0;
  const avg = (typeof botLearn.avg === "number") ? botLearn.avg.toFixed(2) : "-";
  const bt = (botLearn.bestScore > -1e8) ? botLearn.bestScore.toFixed(2) : "-";
  return "BOT 学习: 第 " + (botLearn.games + 1) + " 局 · 已学 " + botLearn.games +
         " 局 · 胜率 " + wr + "% · 水平 " + avg + " · 最优 " + bt + " · σ " + botLearn.sigma.toFixed(2);
}
function resetBotBrain(){
  botLearn = { ver: BOT_GENE_VER, best: null, bestScore: -1e9, games: 0, wins: 0, sigma: 0.18, used: null, avg: null };
  botGene = BOT_GENE_DEFAULT;
  saveBotBrain();
}

/* 供渲染 / 调试查看 */
window.getBotBrain = function(){ return { gene: botGene, learn: botLearn }; };
window.resetBotBrain = resetBotBrain;

/* SECTION: overlay */
let ovMode = "start";
function refreshModeButtons(){
  el("ovModeMarathon").classList.toggle("on", tune.mode === "marathon");
  el("ovModePractice").classList.toggle("on", practiceMode());
  el("ovModeVersus").classList.toggle("on", versusMode());
  const mb = el("ovModeMaster");
  if(mb) mb.classList.toggle("on", masterMode());
  /* 「反噬练习」按钮只有玩家页模板里有（实验室页没有）：可空 */
  const bfBtn = el("ovModeBackfire");
  if(bfBtn) bfBtn.classList.toggle("on", soloBackfireMode());
  const nkBtn = el("ovModeNuke");
  if(nkBtn) nkBtn.classList.toggle("on", soloNukeMode());
  const gbBtn = el("ovModeGarbage");
  if(gbBtn) gbBtn.classList.toggle("on", garbageTrainMode());
  if(bfBtn) bfBtn.classList.toggle("on", soloBackfireMode() && !garbageTrainMode());
  document.body.classList.toggle("versus", versusMode());
  document.body.classList.toggle("solo-bf", soloBackfireMode());
  document.body.classList.toggle("solo-nuke", soloNukeMode());
}
/* 暂停 / 结算遮罩：对齐到主场地画布（不是 board-wrap 的外框）。
   普通模式 wrap 会上下居中留白；预留模式场地变 22 行；人机对战 wrap 还有左侧 14px 给攻击条。
   所以统一用场地画布的 rect 反算遮罩的 left/top/width/height（相对 wrap 的 padding box）。 */
function alignOverlayToField(){
  try{
    const ov = el("overlay"), wrap = el("boardWrap"), cv = el("board");
    if(!ov || !wrap || !cv) return;
    /* 对齐基准 = 场地盒子（画布现在向上溢出到场地顶上方，画布 rect 不是场地区域） */
    const anchor = fieldBoxFor("player") || cv;
    const cr = anchor.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    if(!(cr.width > 2) || !(cr.height > 2)) return;
    ov.style.left = (cr.left - wr.left) + "px";
    ov.style.top = (cr.top - wr.top) + "px";
    ov.style.width = cr.width + "px";
    ov.style.height = cr.height + "px";
    ov.style.right = "auto";
    ov.style.bottom = "auto";
  }catch(e){}
}
function showOverlay(title, text, btn, mode){
  el("ovTitle").textContent = title;
  el("ovText").textContent = text;
  el("ovBtn").textContent = btn;
  ovMode = mode || "start";
  // 开局 / 结束时直接点模式按钮开始；暂停时只留“继续”
  const picking = ovMode === "start";
  el("ovModes").classList.toggle("hide", !picking);
  el("ovBtn").classList.toggle("hide", picking || mode === "countdown");
  el("overlay").classList.toggle("countdown", mode === "countdown");
  refreshModeButtons();
  el("overlay").classList.remove("hide");
  alignOverlayToField();
}
function pickMode(m){
  window.__garbageTrain = false;
  tune.mode = (m === "practice" || m === "versus" || m === "backfire" || m === "nuke" || m === "master") ? m : "marathon";
  saveTune();
  refreshModeButtons();
  try{ bfEvalHide(); }catch(e){}
  syncTuneUI(); updateHud(); renderTuneHints();
}
/* 遮罩按钮：暂停态下继续本局，其余状态开始新的一局 */
function overlayAction(){
  if(ovMode === "resume" && running && paused) togglePause();
  else startWithCountdown();
}
function hideOverlay(){ el("overlay").classList.add("hide"); }
/* 点模式按钮即开始：马拉松 / 练习 / 人机对战 / 单人反噬练习（按钮只有玩家页模板有） */
el("ovModeMarathon").addEventListener("click", function(){ pickMode("marathon"); beep(440,.05,"triangle",.04); startWithCountdown(); });
el("ovModePractice").addEventListener("click", function(){ pickMode("practice"); beep(620,.05,"triangle",.04); startWithCountdown(); });
el("ovModeVersus").addEventListener("click", function(){ pickMode("versus"); beep(700,.05,"triangle",.04); startWithCountdown(); });
(function(){
  const mb = el("ovModeMaster");
  if(mb) mb.addEventListener("click", function(){ pickMode("master"); beep(760,.05,"triangle",.04); startWithCountdown(); });
})();
(function(){
  const bfBtn = el("ovModeBackfire");
  if(bfBtn) bfBtn.addEventListener("click", function(){ pickMode("backfire"); beep(560,.05,"triangle",.04); startWithCountdown(); });
  const nkBtn = el("ovModeNuke");
  if(nkBtn) nkBtn.addEventListener("click", function(){ pickMode("nuke"); beep(500,.05,"triangle",.04); startWithCountdown(); });
  const gbBtn = el("ovModeGarbage");
  if(gbBtn) gbBtn.addEventListener("click", function(){ pickMode("backfire"); window.__garbageTrain = true; beep(540,.05,"triangle",.04); startWithCountdown(); });
})();

/* ==========================================================================
   SECTION: 单人反噬练习（solo Backfire）+ 本局表现评估卡
   --------------------------------------------------------------------------
   模式：tune.mode = "backfire"（开始遮罩第四个按钮「反噬练习」）。
     · 只玩玩家自己一块场地：不启动 BOT、不画 BOT 场地（tickBot 只在 versus 下跑）；
     · 玩家消行产生的攻击不发对手，进 backfirePending，下一块 spawn 前按 cap 抬回自己
       （cap = tune.bfCap，8~20，默认 14；#bfcap=NN 仍可覆盖，见 bfCapLimit）；
     · 0 消行不产生攻击；抬升把有方块的行顶出 → 正常 topout；
     · 规则与对战一致：0G、锁定延迟 / 重置无限（endlessRules），暂存每块一次。
   指标跟踪（口径对齐 _debug/opt/hole-audit/hole-audit2.py，简化点见 report.md）：
     · 每块「落块前」采样一次（同 hole-audit2），洞集合按「同列空且上方有实心格」；
       cover 是 'G'（垃圾格）→ 垃圾洞；cover 是普通方块 → 自造洞（AI 审计里叫 BOT 洞）；
     · 垃圾最高洞 role episode：每块采样「覆盖格为 G 的最高洞（行号最小，同行取列最小）」，
       同一洞身份连续延续 → 一个 episode，持续块数 = 结束手 - 开始手 + 1；
       结束原因是「被消 / 被填」或「被更高处新洞顶替」；终局仍是最高洞 → 删失（不计均值）；
     · 自造洞 lineage：同一手「旧自造洞被填 / 被消」+「本手落块新造自造洞」→ 新洞继承旧洞起点，
       链尾结束时计算 duration = 链尾死亡块 - 链头出生块；只统计已结束的 lineage。
   ========================================================================== */
const BF_BASE = {
  holesPer100: 30.25,
  topGarbageMean: 8.62, topGarbageP90: 20, topGarbageMax: 99,
  botLineageMean: 4.62, botLineageP90: 13, botLineageMax: 73,
  atkPer100: 18.4, quadsPer100: 0.33, digRatio: 93.2,
  label: "AI BF5 · Nuke/直返口径 · 6 seeds n=1000 · bfCap 14"
};

/* 垃圾训练的 BOT 基线（无高度上限、固定波次；离线 runTraining 生产 BOT 3 seeds n=300） */
const GARBAGE_TRAIN_BASE = {
  pieces: 231.3,
  atkPerPiece: 0.5084,
  atkPer100: 50.84,
  quadsPer100: 7.5,
  linesPerPiece: 0.689,
  noClearPct: 66.7,
  avgHoles: 3.45,
  avgHeight: 9.25,
  label: "BOT 垃圾训练基线（无高度上限 · 固定波次 · 3 seeds n=300；其中 1 个种子打到 300 块上限）"
};

let bfRun = null;          // 本局跟踪状态（只在 solo Backfire 下存在）
let bfEv = null;           // 两次采样之间发生的事件（raise / lock / clear）
let bfLastEval = null;     // 最近一次评估 summary（导出 JSON / 自检用）

function bfEvBlank(){ return { lines: 0, atk: 0, quads: 0, events: [] }; }
function bfRunEnsure(){ return bfRun; }
function bfRunClear(){ bfRun = null; bfEv = bfEvBlank(); bfLastEval = null; }

/* ---------- 洞几何（与 hole-audit2 同口径） ---------- */
function bfGeomHoles(bd){
  const out = [];
  if(!bd || !bd.length) return out;
  for(let c=0;c<COLS;c++){
    let seen = false;
    for(let r=0;r<TOT;r++){
      const cell = bd[r] ? bd[r][c] : 0;
      if(cell){ seen = true; }
      else if(seen) out.push({ r: r, c: c, key: r + "," + c });
    }
  }
  return out;
}
/* 洞的覆盖格类型：同列上方最近的实心格（'G' → 垃圾洞；其他 → 自造洞） */
function bfCoverKind(bd, r, c){
  for(let rr=r-1; rr>=0; rr--){
    const cell = bd[rr] ? bd[rr][c] : 0;
    if(cell) return (cell.t === "G") ? "garbage" : "bot";
  }
  return "bot";
}

/* ---------- 洞 episode 跟踪器（喂盘面快照 + 事件序列） ---------- */
function bfHoleTrackerCreate(){
  return {
    steps: 0, uid: 0, cur: {}, byUid: {}, episodes: [],
    pieceTop: [], topSegs: [], botLineages: [], botInherit: 0,
    gapMap: {}, gapIns: 0, gapDug: 0, gapCleared: 0, gapEvict: 0, finished: false
  };
}
function bfTrBirth(tr, r, c, bornP, birthBoard, kind){
  const ep = {
    uid: ++tr.uid, kind: kind || "bot", bornP: bornP, birthBoard: birthBoard || "lock",
    row: r, col: c, deathP: null, fate: null
  };
  tr.cur[r + "," + c] = ep;
  tr.byUid[ep.uid] = ep;
  tr.episodes.push(ep);
  return ep;
}
function bfTrFinalizeKey(tr, key, fate, deathP){
  const ep = tr.cur[key];
  if(!ep) return null;
  delete tr.cur[key];
  ep.fate = fate;
  ep.deathP = deathP;
  return ep;
}
/* 所有洞 / 垃圾缺口按行变换（raise: r-g；clear: r+#(被消行在该行上方)）；挤出（<0）单独结算 */
function bfTrShift(tr, fn, p){
  const next = {};
  for(const key of Object.keys(tr.cur)){
    const ep = tr.cur[key];
    const nr = fn(ep.row);
    if(nr < 0){ bfTrFinalizeKey(tr, key, "evicted_raise", p); continue; }
    ep.row = nr;
    next[nr + "," + ep.col] = ep;
  }
  tr.cur = next;
  const nextG = {};
  for(const key of Object.keys(tr.gapMap)){
    const gp = tr.gapMap[key];
    const nr = fn(gp.r);
    if(nr < 0){ tr.gapEvict++; continue; }
    gp.r = nr;
    const nk = nr + "," + gp.c + ",g";
    gp.key = nk;
    nextG[nk] = gp;
  }
  tr.gapMap = nextG;
}
function bfTrApplyEvents(tr, ev, p){
  for(const e of ev || []){
    if(!e) continue;
    if(e.type === "raise"){
      const g = Math.max(0, Math.floor(Number(e.g) || 0));
      if(g <= 0) continue;
      bfTrShift(tr, function(r){ return r - g; }, p);
      /* 这一波新垃圾行的缺口单元格（同一波同一缺口列）登记进 gap 跟踪 */
      const hole = (e.hole === undefined || e.hole === null) ? -1 : (e.hole | 0);
      if(hole >= 0 && hole < COLS){
        for(let k=0;k<g;k++){
          const rr = TOT - 1 - k;
          const key = rr + "," + hole + ",g";
          if(!tr.gapMap[key]){ tr.gapMap[key] = { r: rr, c: hole, key: key }; tr.gapIns++; }
        }
      }
    } else if(e.type === "clear"){
      const rows = (e.rows || []).slice().sort(function(a, b){ return a - b; });
      if(!rows.length) continue;
      /* 整行垃圾被消掉时，缺口单元格也随之消失：这在旧口径里完全不算「挖」，
         导致「靠消行清垃圾」的玩家挖除率被严重低估。先记为 cleared，再平移剩余缺口。 */
      for(const key of Object.keys(tr.gapMap)){
        const gp = tr.gapMap[key];
        if(rows.indexOf(gp.r) >= 0){ tr.gapCleared++; delete tr.gapMap[key]; }
      }
      bfTrShift(tr, function(r){
        let n = 0;
        for(let i=0;i<rows.length;i++) if(rows[i] > r) n++;
        return r + n;
      }, p);
    }
  }
}
function bfTrTopOf(tr, kind){
  let best = null;
  for(const key of Object.keys(tr.cur)){
    const ep = tr.cur[key];
    if(kind && ep.kind !== kind) continue;
    if(!best || ep.row < best.row || (ep.row === best.row && ep.col < best.col)) best = ep;
  }
  return best;
}
/* 喂一块「落块前」盘面快照：应用两次采样之间的事件 → 同步洞集合 → 记录本块最高洞角色样本 */
function bfTrPush(tr, bd, o){
  o = o || {};
  const p = (o.p | 0) || (tr.steps + 1);
  const ev = o.events || [];
  let sawLock = false;
  for(const e of ev){ if(e && e.type === "lock"){ sawLock = true; break; } }
  if(tr.steps === 0){
    for(const h of bfGeomHoles(bd)) bfTrBirth(tr, h.r, h.c, p, "initial", bfCoverKind(bd, h.r, h.c));
  } else {
    bfTrApplyEvents(tr, ev, p);
    const geom = bfGeomHoles(bd);
    const gset = {};
    for(const h of geom) gset[h.key] = h;
    const sawClear = ev.some(function(e){ return e && e.type === "clear"; });
    const lifted = ev.reduce(function(a, e){ return a + (e && e.type === "raise" ? Math.max(0, e.g | 0) : 0); }, 0);
    /* 旧洞消失：本区间内发生过消行 → uncovered_clear（覆盖行被消掉）；否则被方块填掉 */
    for(const key of Object.keys(tr.cur)){
      if(gset[key]) continue;
      bfTrFinalizeKey(tr, key, sawClear ? "uncovered_clear" : "filled", p);
    }
    /* 新洞：出生机制按区间内是否有抬升 / 落块区分（抬升波底部新行 → raise，否则 lock） */
    for(const h of geom){
      if(tr.cur[h.key]) continue;
      let birthBoard = "resync";
      if(lifted > 0 && h.r >= TOT - lifted) birthBoard = "raise";
      else if(sawLock) birthBoard = "lock";
      bfTrBirth(tr, h.r, h.c, p, birthBoard, bfCoverKind(bd, h.r, h.c));
    }
    /* 垃圾缺口被方块填掉（dig） */
    for(const key of Object.keys(tr.gapMap)){
      const gp = tr.gapMap[key];
      const cell = (gp.r >= 0 && bd[gp.r]) ? bd[gp.r][gp.c] : 0;
      if(cell){ tr.gapDug++; delete tr.gapMap[key]; }
    }
  }
  const topG = bfTrTopOf(tr, "garbage");
  const topA = bfTrTopOf(tr, null);
  let holes = 0, bot = 0;
  for(const key of Object.keys(tr.cur)){ holes++; if(tr.cur[key].kind === "bot") bot++; }
  const rec = {
    p: p,
    gUid: topG ? topG.uid : null, gRow: topG ? topG.row : null, gCol: topG ? topG.col : null,
    aUid: topA ? topA.uid : null, aRow: topA ? topA.row : null, aCol: topA ? topA.col : null,
    holes: holes, botHoles: bot
  };
  tr.pieceTop.push(rec);
  tr.steps = Math.max(tr.steps, p);
  return rec;
}
function bfStatOf(vals){
  if(!vals || !vals.length) return { n: 0, mean: 0, p50: 0, p90: 0, max: 0 };
  const s = vals.slice().sort(function(a, b){ return a - b; });
  const pct = function(p){ return s[Math.max(0, Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1))]; };
  let sum = 0;
  for(let i=0;i<s.length;i++) sum += s[i];
  return { n: s.length, mean: +(sum / s.length).toFixed(2), p50: pct(50), p90: pct(90), max: s[s.length - 1] };
}
/* 收尾：存活洞结算 + 切分「最高洞 role episode」+ 构造自造洞 lineage */
function bfTrFinish(tr){
  if(tr.finished) return tr;
  tr.finished = true;
  const lastP = tr.steps;
  for(const key of Object.keys(tr.cur)) bfTrFinalizeKey(tr, key, "alive", lastP);
  /* ---- 垃圾最高洞 role episode ---- */
  const segs = [];
  const recs = tr.pieceTop;
  let i = 0;
  while(i < recs.length){
    const uid = recs[i].gUid;
    if(uid == null){ i++; continue; }
    let j = i;
    while(j + 1 < recs.length && recs[j + 1].gUid === uid) j++;
    const ep = tr.byUid[uid];
    let reason;
    if(ep.fate === "alive") reason = "alive_censored";
    else if(ep.deathP === recs[j].p) reason = "died";
    else reason = "replaced";
    segs.push({
      uid: uid, kind: ep.kind, startP: recs[i].p, endP: recs[j].p,
      duration: recs[j].p - recs[i].p + 1,
      row: recs[i].gRow, col: recs[i].gCol,
      bornP: ep.bornP, fate: ep.fate, deathP: ep.deathP,
      holeLifetime: (ep.fate === "alive") ? null : ep.deathP - ep.bornP,
      reason: reason
    });
    i = j + 1;
  }
  tr.topSegs = segs;
  /* ---- 自造洞 lineage ---- */
  const dying = {}, born = {};
  for(const e of tr.episodes){
    if(e.kind !== "bot") continue;
    if((e.fate === "filled" || e.fate === "uncovered_clear") && e.deathP != null){
      (dying[e.deathP] = dying[e.deathP] || []).push(e);
    }
    if(e.birthBoard === "lock") (born[e.bornP] = born[e.bornP] || []).push(e);
  }
  const donorOf = {};
  let inherit = 0;
  const ps = {};
  for(const k in dying) ps[k] = 1;
  for(const k in born) ps[k] = 1;
  const sortedP = Object.keys(ps).map(Number).sort(function(a, b){ return a - b; });
  for(const p of sortedP){
    const ds = (dying[p] || []).filter(function(d){ return d.bornP < p; });
    const rs = (born[p] || []).slice().sort(function(a, b){ return (a.row - b.row) || (a.col - b.col); });
    if(!ds.length || !rs.length) continue;
    const used = {};
    for(const recv of rs){
      let best = null, bestCost = null;
      for(const d of ds){
        if(used[d.uid]) continue;
        const sameCol = (d.col === recv.col) ? 0 : 1;
        const dist = Math.abs(d.row - recv.row) + Math.abs(d.col - recv.col);
        const age = -(p - d.bornP);
        const cost = [sameCol, dist, age];
        if(!bestCost || cost[0] < bestCost[0] || (cost[0] === bestCost[0] && (cost[1] < bestCost[1] ||
           (cost[1] === bestCost[1] && cost[2] < bestCost[2])))){ best = d; bestCost = cost; }
      }
      if(!best) break;   // 新洞多于旧洞：多出来的从 0 起算
      used[best.uid] = 1;
      donorOf[recv.uid] = best.uid;
      inherit++;
    }
  }
  const nextOf = {};
  for(const recv in donorOf) nextOf[donorOf[recv]] = recv;
  const heads = tr.episodes.filter(function(e){ return e.kind === "bot" && donorOf[e.uid] === undefined; });
  const lineages = [];
  for(const head of heads){
    const chain = [];
    let cur = head, guard = 0;
    const seen = {};
    while(cur && !seen[cur.uid] && guard++ < 10000){
      seen[cur.uid] = 1;
      chain.push(cur);
      const nxt = nextOf[cur.uid];
      cur = (nxt === undefined || nxt === null) ? null : tr.byUid[nxt];
    }
    const tail = chain[chain.length - 1];
    lineages.push({
      startP: head.bornP, endP: tail.deathP, alive: tail.fate === "alive",
      duration: (tail.fate === "alive") ? null : tail.deathP - head.bornP,
      hops: chain.length, endFate: tail.fate, col: head.col
    });
  }
  tr.botLineages = lineages;
  tr.botInherit = inherit;
  return tr;
}

/* ---------- 本局运行状态（采样 / 统计） ---------- */
function bfRunReset(){
  bfRun = {
    mode: (typeof soloNukeMode === "function" && soloNukeMode()) ? "nuke" : "backfire",
    tracker: bfHoleTrackerCreate(), samples: [],
    garbageRows: 0, raises: 0, raisedRows: 0, lastSampleRaised: 0, lastRaiseHole: null,
    startWaves: 0, startRows: 0, afterLockWaves: 0, afterLockRows: 0, pendingWaveCheck: false,
    idlePieces: 0, pressurePieces: 0, emptyPieces: 0,
    atkOut: 0, quads: 0, linesCleared: 0, maxH: 0,
    lastSummary: null
  };
  bfEv = bfEvBlank();
  bfLastEval = null;
  return bfRun;
}
/* 盘上是否还有垃圾行（G 格）；用于「压力期 / 空窗期」统计与空窗补波 */
function bfGarbageRowsOnBoard(){
  let n = 0;
  for(let r=0;r<TOT;r++){ const row = board[r]; if(!row) continue; for(let c=0;c<COLS;c++){ const cell=row[c]; if(cell && cell.t === "G"){ n++; break; } } }
  return n;
}
function bfTrackGapRows(bf, hole, g){
  if(!bf || !bf.tracker || hole < 0 || hole >= COLS) return;
  for(let k=0;k<g;k++){
    const rr = TOT - 1 - k;
    const key = rr + "," + hole + ",g";
    if(!bf.tracker.gapMap[key]){ bf.tracker.gapMap[key] = { r: rr, c: hole, key: key }; bf.tracker.gapIns++; }
  }
}
/* 单人反噬/核弹练习：开局往攻击条里放 N 波待受攻击（默认 3 波 × 4 行 = 12 行），开局就能吃垃圾 */
function bfSoloInitPressure(){
  const bf = bfRunEnsure();
  if(garbageTrainMode()) return 0;
  if(!bf || !tune.bfTrainingPressure) return 0;
  const waves = Math.max(0, Math.min(8, Math.floor(Number(tune.bfStartWaves) || 0)));
  for(let i=0;i<waves;i++) playerAtk.push(4);
  bf.startWaves = waves;
  bf.startRows = waves * 4;
  return waves;
}
/* ---------- 垃圾训练波次（玩家页「垃圾训练」模式） ----------
   第 10 块后每 12 块一波攻击（4 行，每 6 波 +1，封顶 6 行）；波次进 playerAtk，
   消行正常抵消、0 消行才吃下、下一块出块前抬起。默认参数与实验室/离线跑分一致。 */
let gtWaves = 0, gtNextAt = 10;
function garbageTrainReset(){
  gtWaves = 0; gtNextAt = 10;
  try{ playerAtk = []; playerGarbagePending = 0; backfirePending = 0; }catch(e){}
  try{ window.__garbageTrainInfo = { waves: 0, nextAt: gtNextAt, lastRows: 0 }; }catch(e){}
}
function garbageTrainStep(){
  if(!garbageTrainMode()) return 0;
  let added = 0;
  while(pieces >= gtNextAt){
    const rows = Math.min(6, 4 + Math.floor(gtWaves / 6));
    try{ playerAtk.push(rows); }catch(e){}
    gtWaves++; added += rows;
    gtNextAt += 12;
    try{ window.__garbageTrainInfo = { waves: gtWaves, nextAt: gtNextAt, lastRows: rows, pieces: pieces }; }catch(e){}
    try{ toast("垃圾训练 · 第 " + gtWaves + " 波：" + rows + " 行", false); }catch(e){}
  }
  if(added) { try{ updateHud(); }catch(e){} }
  return added;
}
try{
  window.__garbageTrainStep = garbageTrainStep;
  window.__garbageTrainReset = garbageTrainReset;
  window.__garbageTrainState = function(){
    return { waves: gtWaves, nextAt: gtNextAt, active: garbageTrainMode(), pieces: pieces,
      atkQueue: (playerAtk || []).slice(), pending: playerGarbagePending | 0 };
  };
}catch(e){}

/* 方块放置后：如果场上垃圾行 < 4，就补一波 4 行「攻击」进待受队列（不是直接铺垃圾） */
function bfSoloMaybeAfterLockWave(){
  const bf = bfRunEnsure();
  if(garbageTrainMode()) return 0;
  if(!bf || !tune.bfTrainingPressure) return 0;
  if(!bf.pendingWaveCheck) return 0;
  bf.pendingWaveCheck = false;
  if(bfGarbageRowsOnBoard() >= 4) return 0;
  playerAtk.push(4);
  bf.afterLockWaves = (bf.afterLockWaves | 0) + 1;
  bf.afterLockRows = (bf.afterLockRows | 0) + 4;
  return 4;
}
/* 落块前采样（每块一次）：把上一块的结局写回上一条样本，再喂当前盘面 */
function bfSampleBeforeLock(){
  const bf = bfRunEnsure();
  if(!bf) return null;
  if(bf.samples.length){
    const prev = bf.samples[bf.samples.length - 1];
    prev.lines = bfEv.lines; prev.atk = bfEv.atk; prev.quads = bfEv.quads;
    prev.spin = bfEv.spin || null;
  }
  const p = pieces + 1;
  const rec = bfTrPush(bf.tracker, board, { p: p, events: bfEv.events });
  const pressure = (bfGarbageRowsOnBoard() > 0) ||
    ((atkTotal(playerAtk) + (playerGarbagePending | 0) + (backfirePending | 0)) > 0);
  if(pressure){ bf.pressurePieces = (bf.pressurePieces | 0) + 1; bf.idlePieces = 0; }
  else { bf.emptyPieces = (bf.emptyPieces | 0) + 1; bf.idlePieces = (bf.idlePieces | 0) + 1; }
  const raisedNow = (bf.raisedRows | 0) - (bf.lastSampleRaised | 0);
  bf.lastSampleRaised = bf.raisedRows | 0;
  const s = {
    p: p, lines: 0, atk: 0, quads: 0, pressure: pressure ? 1 : 0,
    maxH: stackHeight(board),
    holes: rec ? rec.holes : 0,
    botHoles: rec ? rec.botHoles : 0,
    topGarbageHole: (rec && rec.gUid != null) ? { col: rec.gCol, row: rec.gRow } : null,
    pendingAttack: (atkTotal(playerAtk) + (playerGarbagePending | 0) + (backfirePending | 0)) | 0,
    /* 逐块盘面快照（可见 20 行，自下而上第 TOT-20 行起）：'.' 空 / 'G' 垃圾 / '#' 方块；
       行间用 "/" 连接。用来离线区分「自造洞 / T 槽 / 垃圾洞」。 */
    cur: cur ? cur.type : null,
    /* 本块开始前这一拍抬起了几行垃圾 / 缺口列（用来区分「垃圾造成的洞」和「自己造的洞」） */
    raised: raisedNow,
    raiseHole: raisedNow > 0 ? bf.lastRaiseHole : null,
    board: (function(){
      const out = [];
      for(let r = TOT - 20; r < TOT; r++){
        let line = "";
        for(let c = 0; c < COLS; c++){ const cd = board[r] && board[r][c]; line += cd ? (cd.t === "G" ? "G" : "#") : "."; }
        out.push(line);
      }
      return out.join("/");
    })()
  };
  bf.samples.push(s);
  if(bf.samples.length > 6000) bf.samples.shift();   // 极端长局的体积兜底
  bfEv = bfEvBlank();
  return s;
}
function bfLockEvent(full, spin){
  if(!bfRun) return;
  bfEv.events.push({ type: "lock" });
  bfEv.lines = full.length;
  bfEv.spin = spin ? { spin: !!spin.spin, mini: !!spin.mini } : null;
  if(full.length) bfEv.events.push({ type: "clear", rows: full.slice(0, TOT) });
  bfRun.pendingWaveCheck = true;   // 下一块 spawn 前检查：垃圾行 < 4 → 补一波 4 行攻击
}
function bfRunRaiseBegin(gb){
  if(!bfRun) return;
  bfRun.garbageRows += gb;
  bfRun.raisedRows += gb;
  bfRun.raises++;
}
function bfRunRaiseEnd(gb, hole){
  if(!bfRun) return;
  bfRun.lastRaiseHole = (hole === undefined || hole === null) ? null : (hole | 0);
  bfEv.events.push({ type: "raise", g: gb, hole: (hole === undefined || hole === null) ? -1 : (hole | 0) });
}
/* 本局评估：算 summary（评级 / 建议 / 对比 / 每块样本） */
function bfRunFinish(){
  const bf = bfRunEnsure();
  if(!bf) return null;
  if(bf.samples.length){
    const prev = bf.samples[bf.samples.length - 1];
    prev.lines = bfEv.lines; prev.atk = bfEv.atk; prev.quads = bfEv.quads;
  }
  const tr = bf.tracker;
  bfTrFinish(tr);
  const piecesN = Math.max(1, pieces);
  const durationMs = Math.max(0, Math.round(playMs));
  const durS = durationMs / 1000;
  const topCompleted = tr.topSegs.filter(function(s){ return s.reason !== "alive_censored"; });
  const topStat = bfStatOf(topCompleted.map(function(s){ return s.duration; }));
  const censored = tr.topSegs.length - topCompleted.length;
  const botEps = tr.episodes.filter(function(e){ return e.kind === "bot"; });
  const endedLin = tr.botLineages.filter(function(l){ return !l.alive; });
  const linStat = bfStatOf(endedLin.map(function(l){ return l.duration; }));
  let avgHoles = 0;
  if(bf.samples.length){ let sum = 0; for(const s of bf.samples) sum += (s.holes || 0); avgHoles = sum / bf.samples.length; }
  const heightStat = bfStatOf(bf.samples.map(function(s){ return s.maxH || 0; }));
  const noClearCount = bf.samples.filter(function(s){ return (s.lines || 0) === 0; }).length;
  const holesNow = bfGeomHoles(board).length;
  const summary = {
    mode: bf.mode || "backfire",
    pieces: piecesN,
    durationMs: durationMs,
    pps: durS > 0 ? +(piecesN / durS).toFixed(3) : 0,
    lines: lines | 0,
    linesPerPiece: +(lines / piecesN).toFixed(3),
    noClear: { count: noClearCount, pct: +((noClearCount / piecesN) * 100).toFixed(1) },
    pressure: {
      pieces: bf.pressurePieces | 0, empty: bf.emptyPieces | 0,
      pct: +((((bf.pressurePieces | 0) + (bf.emptyPieces | 0)) ? (100 * (bf.pressurePieces | 0)) /
        ((bf.pressurePieces | 0) + (bf.emptyPieces | 0)) : 0)).toFixed(1)
    },
    training: {
      startWaves: bf.startWaves | 0, startRows: bf.startRows | 0,
      afterLockWaves: bf.afterLockWaves | 0, afterLockRows: bf.afterLockRows | 0
    },
    atkOut: bf.atkOut | 0,
    atkPerPiece: +(bf.atkOut / piecesN).toFixed(3),
    atkPer100: +((bf.atkOut / piecesN) * 100).toFixed(2),
    quads: bf.quads | 0,
    quadsPer100: +((bf.quads / piecesN) * 100).toFixed(2),
    maxH: bf.maxH | 0,
    height: {
      mean: heightStat.mean, p50: heightStat.p50, p90: heightStat.p90, max: heightStat.max
    },
    cap: garbageTrainMode() ? null : bfCapLimit(),
    garbageRowsAdded: bf.garbageRows | 0,
    raises: bf.raises | 0,
    raisedRows: bf.raisedRows | 0,
    dig: {
      inserted: tr.gapIns | 0, dug: tr.gapDug | 0, cleared: tr.gapCleared | 0, evicted: tr.gapEvict | 0,
      /* 旧口径（仅方块直接填缺口；AI 基线用这个） */
      ratio: tr.gapIns ? +((100 * tr.gapDug) / tr.gapIns).toFixed(1) : null,
      /* 新口径：填 + 整行消掉，更接近玩家直觉的「挖除」 */
      totalRatio: tr.gapIns ? +((100 * (tr.gapDug + tr.gapCleared)) / tr.gapIns).toFixed(1) : null
    },
    holes: {
      current: holesNow,
      avgPerSample: +avgHoles.toFixed(2),
      episodes: tr.episodes.length,
      per100: +((tr.episodes.length / piecesN) * 100).toFixed(2),
      botEpisodes: botEps.length
    },
    topGarbage: {
      mean: topStat.mean, p50: topStat.p50, p90: topStat.p90, max: topStat.max,
      completed: topStat.n, total: tr.topSegs.length, censored: censored
    },
    botLineage: {
      mean: linStat.mean, p50: linStat.p50, p90: linStat.p90, max: linStat.max,
      ended: linStat.n, total: tr.botLineages.length, inherited: tr.botInherit | 0
    },
    baseline: garbageTrainMode() ? GARBAGE_TRAIN_BASE : BF_BASE,
    samples: bf.samples.slice(-3000)
  };
  summary.rating = bfEvalGrade(summary);
  summary.compare = bfEvalCompare(summary);
  summary.diffText = bfEvalDiffText(summary.compare);
  bf.lastSummary = summary;
  bfLastEval = summary;
  return summary;
}

/* ---------- 评级规则（写进 report.md） ----------
   S/A/B/C 由这些阈值累计打分（分数 >=5 → S，>=2 → A，>=0 → B，否则 C；生存 < 200 块强制 C）：
     · 洞/100：<=25 → +2；<=35 → +1；>35 → -1
     · 垃圾最高洞 mean：<=8.62 → +2；<=12 → +1；>12 → -1
     · 自造洞 lineage mean：<=4.62 → +2；<=7 → +1；>7 → -1
     · 挖除率：>=93.2% → +2；>=85% → +1；<85% → -1
     · atk/100：<=18.4 → +1；>22 且 洞/100>30 → -1
     · 四消/100：>=0.33 → +1
   建议最多 2 条，按优先级：生存 → 洞多 → 垃圾最高洞 → 缺口 → 攻击过高。 */
function bfEvalGrade(s){
  const tips = [];
  /* 垃圾训练：和 BOT 同波次基线比（BF5 基线是 Nuke/直返口径，攻击/四消不具可比性） */
  if(garbageTrainMode()){
    const G = GARBAGE_TRAIN_BASE;
    let score = 0;
    if(s.pieces >= G.pieces * 1.5) score += 2;
    else if(s.pieces >= G.pieces) score += 1;
    else tips.push("存活低于 BOT 基线（" + G.pieces + " 块）：先稳堆、别为了四消留太高。");
    if(s.atkPer100 >= G.atkPer100 * 1.5) score += 2;
    else if(s.atkPer100 >= G.atkPer100) score += 1;
    else tips.push("攻击/100 低于 BOT 基线 " + G.atkPer100 + "：四消/B2B 节奏还没打出来。");
    if(s.quadsPer100 >= G.quadsPer100 * 1.2) score += 1;
    if(s.linesPerPiece >= G.linesPerPiece) score += 1;
    if(s.holes.avgPerSample <= G.avgHoles) score += 1;
    /* 堆叠稳定性：平均高度 / p90 高度，低压力堆死的核心指标（无消行占比受打法影响，不参与评分） */
    if(s.height && s.height.mean <= 10) score += 1;
    else if(s.height && s.height.mean > 14) { score -= 1; tips.push("平均堆高偏高：" + s.height.mean.toFixed(1) + " 行，低压力下也容易被自己堆死。"); }
    let grade = score >= 6 ? "S" : (score >= 4 ? "A" : (score >= 2 ? "B" : "C"));
    if(!tips.length){
      tips.push(score >= 6 ? "攻击/生存都优于 BOT 基线：保持四消节奏，注意别让峰值堆高。"
        : "已接近 BOT 基线：优先降洞/减少无消行块，再提攻击。");
    }
    return { grade: grade, score: score, tips: tips.slice(0, 2) };
  }
  const isBf = s.mode !== "nuke";
  const hp = s.holes.per100, tg = s.topGarbage.mean, bl = s.botLineage.mean;
  const dr = (s.dig.totalRatio != null ? s.dig.totalRatio : s.dig.ratio), atk = s.atkPer100, q = s.quadsPer100;
  const nc = s.noClear ? s.noClear.pct : null;
  let score = 0;
  if(s.pieces < 200){ score -= 2; tips.push("生存不足 200 块：先练低堆消行，别急着堆高。"); }
  /* 无消行块占比：攻击/摆位占太多、缺挖掘时会很高（这局 59% 就是主要漏洞） */
  if(nc != null && nc > 55){
    score -= 1;
    tips.push("无消行块占比过高：攻击/摆位占太多，攻击后要接一手挖掘或消行，别连续空放。");
  }
  if(hp <= 25) score += 2; else if(hp <= 35) score += 1; else score -= 1;
  if(hp > 35) tips.push("洞偏多：落块前看幽灵落点，避免盖出孤立空格。");
  if(tg <= BF_BASE.topGarbageMean) score += 2; else if(tg <= 12) score += 1; else score -= 1;
  if(tg > BF_BASE.topGarbageMean) tips.push("顶部垃圾洞清理偏慢：优先挖 / 盖后单消，别让最高洞停留太多块。");
  /* 自造洞 lineage 弱化：T-Spin / 挖 T 槽打法必然会自造洞，不能按纯 6-3 口径重罚。
     只保留「明显偏长」时的轻提示；不再给 +2 高额加分。 */
  if(bl <= BF_BASE.botLineageMean * 1.2) score += 1;
  else if(bl > 10 && tips.length < 2) tips.push("自造洞链（lineage）偏长：T-Spin 打法会自造洞，这个指标只作参考；优先保证洞被及时清理。");
  if(dr == null){ /* 本局没有抬升 → 不参与评分 */ }
  else if(dr >= BF_BASE.digRatio) score += 2;
  else if(dr >= 85) score += 1;
  else { score -= 1; tips.push("垃圾行清除率偏低：优先补缺口，或用消行把含 G 的行整行清掉。"); }
  if(isBf){
    /* 反噬（队列语义）下攻击是“抵消待受攻击”的手段：越高越好，不再惩罚高攻击。 */
    if(atk >= BF_BASE.atkPer100 * 2) score += 2;
    else if(atk >= BF_BASE.atkPer100) score += 1;
    else if(atk < BF_BASE.atkPer100 * 0.5){
      score -= 1;
      if(tips.length < 2) tips.push("反噬模式攻击输出偏低：消行攻击会先抵消你的待受攻击，atk/100 越高越好。");
    }
  }else{
    if(atk <= BF_BASE.atkPer100) score += 1;
    else if(atk > 22 && hp > 30){ score -= 1; tips.push("攻击过高，自伤反噬压力大：先降堆，少连续三消 / 四消。"); }
  }
  if(q >= BF_BASE.quadsPer100) score += 1;
  let grade = score >= 5 ? "S" : (score >= 2 ? "A" : (score >= 0 ? "B" : "C"));
  if(s.pieces < 200) grade = "C";
  /* 挖除率低 / 无消行过多时，不让高攻击单独把评级顶到 S（攻击强不等于会挖） */
  if(dr != null && dr < 60 && grade === "S") grade = "A";
  if(nc != null && nc > 55 && grade === "S") grade = "A";
  if(!tips.length){
    tips.push(grade === "S" ? "节奏和洞控制都优于 AI 基线：保持低堆、快消行。" : "继续保持低堆，减少最高垃圾洞的停留时间。");
  }
  return { grade: grade, score: score, tips: tips.slice(0, 2) };
}
function bfEvalCompare(s){
  const list = [];
  const add = function(key, label, value, base, dir, fmt){
    const ok = (value !== null && value !== undefined && isFinite(value));
    const better = ok ? (dir === "lower" ? value <= base : value >= base) : null;
    let pct = null;
    if(ok && base) pct = dir === "lower" ? ((base - value) / base) * 100 : ((value - base) / base) * 100;
    list.push({ key: key, label: label, value: ok ? value : null, base: base, dir: dir,
      better: better, pct: pct == null ? null : +pct.toFixed(1), fmt: fmt || "num" });
  };
  if(garbageTrainMode()){
    const G = GARBAGE_TRAIN_BASE;
    add("pieces", "存活块数", s.pieces, G.pieces, "higher");
    add("atkPer100", "攻击/100", s.atkPer100, G.atkPer100, "higher");
    add("quadsPer100", "四消/100", s.quadsPer100, G.quadsPer100, "higher");
    add("linesPerPiece", "消行/块", s.linesPerPiece, G.linesPerPiece, "higher");
    add("avgHoles", "平均洞数", s.holes.avgPerSample, G.avgHoles, "lower");
    add("avgHeight", "平均高度", s.height.mean, G.avgHeight, "lower");
    return list;
  }
  add("holesPer100", "洞/100", s.holes.per100, BF_BASE.holesPer100, "lower");
  add("topGarbage", "垃圾最高洞", s.topGarbage.mean, BF_BASE.topGarbageMean, "lower");
  add("botLineage", "自造洞 lineage", s.botLineage.mean, BF_BASE.botLineageMean, "lower");
  /* 反噬（队列语义）下 atk/100 越高越好；Nuke（直返）下高攻击会变成更多自伤垃圾，越低越好。 */
  const atkDir = (s.mode === "nuke") ? "lower" : "higher";
  add("atkPer100", "atk/100", s.atkPer100, BF_BASE.atkPer100, atkDir);
  add("quadsPer100", "四消/100", s.quadsPer100, BF_BASE.quadsPer100, "higher");
  add("digRatio", "缺口填充率%", s.dig.ratio, BF_BASE.digRatio, "higher");
  return list;
}
function bfEvalDiffText(list){
  const better = list.filter(function(x){ return x.better === true; }).length;
  const worse = list.filter(function(x){ return x.better === false; }).length;
  const parts = list.map(function(x){
    if(x.value === null) return x.label + " 无数据";
    if(x.better === null || Math.abs(x.pct) < 0.5) return x.label + " 持平";
    return x.label + (x.better ? " 好 " : " 差 ") + Math.abs(x.pct).toFixed(0) + "%";
  });
  const baseLabel = garbageTrainMode() ? GARBAGE_TRAIN_BASE.label : BF_BASE.label;
  return "对比 " + baseLabel + "：" + parts.join("，") + "（" + better + " 项更好 / " + worse + " 项更差）。";
}

/* ---------- 评估卡 DOM ---------- */
function bfNode(tag, cls, txt){
  const n = document.createElement(tag);
  if(cls) n.className = cls;
  if(txt !== undefined && txt !== null) n.textContent = txt;
  return n;
}
function bfEvalHide(){
  const card = el("bfEval");
  if(card) card.classList.add("hide");
}
/* 评估卡和暂停 / 结算遮罩一样贴住主场地（不是 board-wrap 外框，也不是向上溢出的整块画布） */
function bfEvalAlign(){
  try{
    const card = el("bfEval"), wrap = el("boardWrap"), cv = el("board");
    if(!card || card.classList.contains("hide") || !wrap || !cv) return;
    const anchor = fieldBoxFor("player") || cv;
    const cr = anchor.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    if(!(cr.width > 2) || !(cr.height > 2)) return;
    const vw = Math.max(320, window.innerWidth || cr.width);
    const vh = Math.max(240, window.innerHeight || cr.height);
    let w = cr.width;
    let leftAbs = cr.left;
    let h = cr.height;
    /* 极窄屏（800×600 下场地只有 120px 宽）：卡片装不下内容 → 在场地居中放大，
       但仍夹在视口内（内容区自身可滚动） */
    if(cr.width < 200){
      w = Math.max(cr.width, Math.min(360, vw - 16));
      leftAbs = cr.left + (cr.width - w) / 2;
      leftAbs = Math.max(8, Math.min(vw - w - 8, leftAbs));
      h = Math.max(cr.height, Math.min(420, vh - (cr.top - 0) - 8));
    }
    const topAbs = cr.top;
    card.style.left = (leftAbs - wr.left) + "px";
    card.style.top = (topAbs - wr.top) + "px";
    card.style.width = w + "px";
    card.style.height = h + "px";
    card.style.right = "auto";
    card.style.bottom = "auto";
  }catch(e){}
}
function bfFmtNum(v, d){ return (v === null || v === undefined || !isFinite(v)) ? "—" : Number(v).toFixed(d === undefined ? 2 : d); }
function bfSecKV(body, title){
  const sec = bfNode("div", "bf-sec");
  sec.appendChild(bfNode("div", "bf-sec-h", title));
  body.appendChild(sec);
  return sec;
}
function bfKV(sec, label, value){
  const row = bfNode("div", "bf-kv");
  row.appendChild(bfNode("span", null, label));
  row.appendChild(bfNode("b", null, value));
  sec.appendChild(row);
}
function bfEvalShow(summary){
  if(!summary) return false;
  bfLastEval = summary;
  const card = el("bfEval");
  if(!card) return false;
  const title = el("bfEvalTitle"), sub = el("bfEvalSub"), gradeEl = el("bfEvalGrade"), body = el("bfEvalBody");
  if(title) title.textContent = garbageTrainMode() ? "垃圾训练 · 本局评估" : ((summary.mode === "nuke" ? "核弹练习" : "反噬练习") + " · 本局评估");
  if(sub){
    sub.textContent = "落块 " + summary.pieces + " · 消行 " + summary.lines + " · 用时 " + fmtTime(summary.durationMs) +
      " · PPS " + summary.pps.toFixed(2) + (garbageTrainMode()
        ? (" · 垃圾训练 波" + gtWaves + " · 攻击/块 " + bfFmtNum(summary.atkPerPiece, 3) + " · 无高度上限")
        : (" · 反噬上限 " + summary.cap));
  }
  if(gradeEl){
    gradeEl.textContent = summary.rating.grade;
    gradeEl.className = "bf-eval-grade g-" + String(summary.rating.grade).toLowerCase();
  }
  if(body){
    body.textContent = "";
    /* ① 生存与节奏 */
    const s1 = bfSecKV(body, "生存与节奏");
    bfKV(s1, "块数", String(summary.pieces));
    bfKV(s1, "时长", fmtTime(summary.durationMs));
    bfKV(s1, "PPS", summary.pps.toFixed(2));
    bfKV(s1, "消行 / 块", bfFmtNum(summary.linesPerPiece, 2));
    if(summary.noClear) bfKV(s1, "无消行块占比（打法相关）", summary.noClear.pct.toFixed(1) + "%（" + summary.noClear.count + "/" + summary.pieces + "）");
    if(summary.height) bfKV(s1, "平均 / p90 高度", summary.height.mean.toFixed(1) + " / " + summary.height.p90.toFixed(1) + " 行（峰值 " + summary.maxH + "）");
    if(summary.pressure) bfKV(s1, "压力期 / 空窗期", summary.pressure.pieces + " / " + summary.pressure.empty + " 块（压力覆盖 " + summary.pressure.pct.toFixed(1) + "%）");
    bfKV(s1, "攻击 / 块", bfFmtNum(summary.atkPerPiece, 3));
    /* ② 压力处理 */
    const s2 = bfSecKV(body, "压力处理");
    bfKV(s2, "垃圾行 / 抬升", summary.garbageRowsAdded + " 行 / " + summary.raises + " 次");
    bfKV(s2, "缺口填充率（仅方块填）", summary.dig.ratio === null ? "—（本局无抬升）" :
      summary.dig.ratio.toFixed(1) + "%（" + summary.dig.dug + "/" + summary.dig.inserted + "）");
    bfKV(s2, "垃圾行清除率（填+消）", summary.dig.totalRatio === null ? "—（本局无抬升）" :
      summary.dig.totalRatio.toFixed(1) + "%（填 " + summary.dig.dug + " / 消行 " + (summary.dig.cleared | 0) +
      " / 抬入 " + summary.dig.inserted + "）");
    bfKV(s2, "最大高度", summary.maxH + " 行");
    bfKV(s2, "四消数", String(summary.quads));
    bfKV(s2, "攻击总量", String(summary.atkOut) + "（" + summary.atkPer100.toFixed(1) + "/100 块）");
    if(summary.training && (summary.training.startWaves || summary.training.afterLockWaves)){
      bfKV(s2, "训练压力", "开局 " + summary.training.startWaves + " 波（" + summary.training.startRows + " 行待受）· 放置后补攻击 " +
        summary.training.afterLockWaves + " 次/" + summary.training.afterLockRows + " 行");
    }
    /* ③ 洞指标（hole-audit2 口径） */
    const s3 = bfSecKV(body, "洞指标（hole-audit2 口径）");
    bfKV(s3, "当前洞数 / 平均", summary.holes.current + " / " + summary.holes.avgPerSample.toFixed(2));
    bfKV(s3, "洞 / 100 块", summary.holes.per100.toFixed(2) + "（" + summary.holes.episodes + " 个）");
    bfKV(s3, "垃圾最高洞", summary.topGarbage.mean.toFixed(2) +
      "（p90 " + summary.topGarbage.p90 + " / max " + summary.topGarbage.max + "，n=" + summary.topGarbage.completed +
      (summary.topGarbage.censored ? "，删失 " + summary.topGarbage.censored : "") + "）");
    bfKV(s3, "自造洞 lineage", summary.botLineage.mean.toFixed(2) +
      "（p90 " + summary.botLineage.p90 + " / max " + summary.botLineage.max + "，n=" + summary.botLineage.ended +
      (summary.botLineage.inherited ? "，继承 " + summary.botLineage.inherited : "") + "）");
    /* ④ 与 AI 基线对比 */
    const s4 = bfSecKV(body, "与 AI 基线对比");
    const tbl = bfNode("table", "bf-cmp");
    const thead = bfNode("thead");
    const trh = bfNode("tr");
    for(const h of ["指标", "本局", "AI 基线", "结论"]) trh.appendChild(bfNode("th", null, h));
    thead.appendChild(trh); tbl.appendChild(thead);
    const tbody = bfNode("tbody");
    for(const c of summary.compare){
      const tr = bfNode("tr");
      tr.appendChild(bfNode("td", null, c.label));
      tr.appendChild(bfNode("td", "v " + (c.better === null ? "n" : (c.better ? "good" : "bad")),
        c.value === null ? "—" : (c.key === "digRatio" ? c.value.toFixed(1) + "%" : bfFmtNum(c.value, 2))));
      tr.appendChild(bfNode("td", "b", c.key === "digRatio" ? c.base.toFixed(1) + "%" : bfFmtNum(c.base, 2)));
      let verdict = "—";
      if(c.value !== null && c.better !== null){
        verdict = Math.abs(c.pct) < 0.5 ? "持平" : (c.better ? "更好 " : "更差 ") + Math.abs(c.pct).toFixed(0) + "%";
      }
      tr.appendChild(bfNode("td", "c " + (c.better === null ? "n" : (c.better ? "good" : "bad")), verdict));
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    s4.appendChild(tbl);
    s4.appendChild(bfNode("p", "bf-note", summary.diffText));
    if(garbageTrainMode()){
      const G = GARBAGE_TRAIN_BASE;
      s4.appendChild(bfNode("p", "bf-note",
        "垃圾训练 BOT 基线（同波次/无高度上限，离线 3 seeds n=300）：存活 " + G.pieces.toFixed(1) + " 块 · 攻击/块 " + G.atkPerPiece.toFixed(4) +
        " · 平均洞 " + G.avgHoles.toFixed(2) + "。本局：存活 " + summary.pieces + " 块 · 攻击/块 " + bfFmtNum(summary.atkPerPiece, 4) +
        " · 平均洞 " + summary.holes.avgPerSample.toFixed(2) + "。"));
    }
    s4.appendChild(bfNode("p", "bf-note", "绿色 = 优于 AI 基线，红色 = 差于基线，灰色 = 持平 / 无数据。" +
      "「自造洞 lineage」原 hole-audit2 口径是 cover 为普通方块的洞（AI 视角叫 BOT 自造洞）。" +
      "AI 基线是 BF5 直返（即 Nuke）口径；反噬练习（队列语义）与它的压力模型略不同，仅作参照。"));
    /* ⑤ 评级与建议 */
    const s5 = bfSecKV(body, "评级与建议");
    const gradeLine = bfNode("div", "bf-grade-line");
    gradeLine.appendChild(bfNode("span", "bf-grade-badge g-" + String(summary.rating.grade).toLowerCase(),
      "评级 " + summary.rating.grade));
    gradeLine.appendChild(bfNode("span", "bf-grade-score", "综合分 " + summary.rating.score));
    s5.appendChild(gradeLine);
    const ul = bfNode("ul", "bf-tips");
    for(const t of summary.rating.tips){ ul.appendChild(bfNode("li", null, t)); }
    s5.appendChild(ul);
  }
  card.classList.remove("hide");
  bfEvalAlign();
  return true;
}
/* 结算时调用：算 summary 并显示卡片（只在 solo Backfire 下） */
function bfEvalOpen(){
  if(!soloBackfireMode() && !soloNukeMode()) return false;
  const sum = bfRunFinish();
  if(!sum) return false;
  return bfEvalShow(sum);
}
function bfTsName(){
  const d = new Date();
  return d.getFullYear() + pw2(d.getMonth() + 1) + pw2(d.getDate()) + "-" + pw2(d.getHours()) + pw2(d.getMinutes()) + pw2(d.getSeconds());
}
/* 导出数据对象（自检直接用它断言；按钮再把它下载成 JSON） */
function bfEvalExportBuild(){
  const s = bfLastEval;
  if(!s) return null;
  return {
    v: 1,
    game: "blockfall",
    mode: garbageTrainMode() ? "garbage" : (s.mode || "backfire"),
    garbTrain: garbageTrainMode() ? {
      waves: gtWaves, nextAt: gtNextAt,
      botBaseline: { pieces: GARBAGE_TRAIN_BASE.pieces, atkPerPiece: GARBAGE_TRAIN_BASE.atkPerPiece,
        atkPer100: GARBAGE_TRAIN_BASE.atkPer100, quadsPer100: GARBAGE_TRAIN_BASE.quadsPer100,
        avgHoles: GARBAGE_TRAIN_BASE.avgHoles, note: "离线 runTraining（无高度上限、同固定波次），3 seeds n=300" }
    } : undefined,
    exportedAt: new Date().toISOString(),
    baseline: BF_BASE,
    summary: {
      pieces: s.pieces, durationMs: s.durationMs, pps: s.pps,
      lines: s.lines, linesPerPiece: s.linesPerPiece,
      atkOut: s.atkOut, atkPerPiece: s.atkPerPiece, atkPer100: s.atkPer100,
      quads: s.quads, quadsPer100: s.quadsPer100,
      maxH: s.maxH, height: s.height, cap: s.cap,
      garbageRowsAdded: s.garbageRowsAdded, raises: s.raises, raisedRows: s.raisedRows,
      dig: s.dig, holes: s.holes, topGarbage: s.topGarbage, botLineage: s.botLineage,
      grade: s.rating.grade, score: s.rating.score, tips: s.rating.tips,
      compare: s.compare, diffText: s.diffText
    },
    /* 每块采样：p / lines / atk / quads / maxH / holes / 最高垃圾洞 / 自造洞数 / 待受攻击总行数 */
    samples: s.samples
  };
}
function bfEvalExport(){
  const data = bfEvalExportBuild();
  if(!data) return null;
  try{
    const txt = JSON.stringify(data);
    const blob = new Blob([txt], { type: "application/json;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (garbageTrainMode() ? "blockfall-garbage-train-" : "blockfall-backfire-eval-") + bfTsName() + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function(){ try{ URL.revokeObjectURL(a.href); }catch(e){} }, 3000);
  }catch(e){}
  return data;
}
/* 评估卡按钮：再来一局 / 导出 JSON / 关闭（关闭后回到开始遮罩，可重开） */
(function bindBfEvalButtons(){
  const again = el("bfEvalAgain"), exp = el("bfEvalExport"), close = el("bfEvalClose");
  if(again) again.addEventListener("click", function(){ bfEvalHide(); start(); });
  if(exp) exp.addEventListener("click", function(){
    const d = bfEvalExport();
    if(typeof toast === "function") toast(d ? "评估 JSON 已导出" : "还没有可导出的评估", false);
  });
  if(close) close.addEventListener("click", function(){
    bfEvalHide();
    try{ alignOverlayToField(); }catch(e){}
  });
})();
/* 测试 / 调试出口 */
try{
  window.__bfEval = {
    summary: function(){ return bfLastEval; },
    show: bfEvalShow,
    open: bfEvalOpen,
    hide: bfEvalHide,
    exportData: bfEvalExportBuild,
    exportJson: bfEvalExport,
    grade: bfEvalGrade,
    compare: bfEvalCompare,
    cap: bfCapLimit,
    trackerCreate: bfHoleTrackerCreate,
    trackerPush: bfTrPush,
    trackerFinish: bfTrFinish,
    runReset: bfRunReset,
    runFinish: bfRunFinish,
    base: BF_BASE
  };
}catch(e){}

/* SECTION: input */
let listening = null;
let listenMod = null;   // 录键时按下的「修饰键本身」（Shift / Ctrl / Alt / Meta），等抬起再绑定
function actionOfCode(code){ for(const k in keys) if(keys[k] === code) return k; return null; }
/* 键位可以用 Ctrl / Alt / Shift 组合（默认的撤销是 Ctrl+Z），统一写成 "Ctrl+KeyZ" 这种形式 */
function comboOf(e){
  const mods = [];
  if(e.ctrlKey || e.metaKey) mods.push("Ctrl");
  if(e.altKey) mods.push("Alt");
  if(e.shiftKey) mods.push("Shift");
  return mods.length ? mods.join("+") + "+" + e.code : e.code;
}
/* 把当前正在录的那一行绑定到 combo 上（原来的占用者被换到本行旧的键位） */
function bindListenedKey(combo){
  const myAction = listening;
  if(!myAction) return;
  const prevOwner = actionOfCode(combo);
  if(prevOwner && prevOwner !== myAction) keys[prevOwner] = keys[myAction];
  keys[myAction] = combo;
  saveKeys(); stopListen(); buildKeyRows(); renderKeySummary();
  beep(660,.05,"triangle",.05);
}
function onDown(e){
  /* 输入框 / 文本域里打字不能触发游戏快捷键（例如 seed 输入框里打 R 会重开、打方向键会移动方块） */
  var tg = e.target;
  if(tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA" || tg.isContentEditable)) return;
  if(listening){
    e.preventDefault();
    if(e.code === "Escape"){ listenMod = null; stopListen(); return; }
    // 修饰键单独按下先不绑定：否则想录 "Ctrl+Z" 时会先被 Control 抢走。
    // 记下它，等它「抬起且中间没按别的键」再把这个修饰键本身绑上去（见 onUp）。
    if(e.key === "Control" || e.key === "Shift" || e.key === "Alt" || e.key === "Meta"){
      listenMod = e.code;
      return;
    }
    listenMod = null;
    bindListenedKey(comboOf(e));
    return;
  }
  if(maskOpen()){
    if(e.code === "Escape"){ closeModal(); }
    return;
  }
  // Esc 作为全局暂停键，放在这里统一处理，避免和“关闭设置”各触发一次
  if(e.code === "Escape"){ e.preventDefault(); if(!e.repeat) togglePause(); return; }
  /* 实验室页面：左右两侧都由 AI 驱动，物理键盘不再接管左侧棋子
     （否则误按方向键/Space 会让 AI-A 的块被“人手”挪动或直接硬降）。 */
  if(window.__labInputOff) return;
  const act = actionOfCode(comboOf(e)) || actionOfCode(e.code);
  if(!act) return;
  /* 记下「物理键 → 动作」：keyup 时用它反查。组合键（Ctrl+Z 之类）抬起时
     combo 已经凑不出按下时的那个字符串，只按 e.code 查会查不到，键就会永远卡在「按住」。 */
  downActs[e.code] = act;
  if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Space"].indexOf(e.code) >= 0) e.preventDefault();
  if(e.repeat) return; // 系统按键重复一律忽略：软降靠按住状态 + 自身间隔匀速推进，不走充能
  if(act === "pause"){ togglePause(); return; }
  if(act === "restart"){ requestRestartKey(); return; }
  if(act === "undo"){ undoMove(); return; }
  if(act === "redo"){ redoMove(); return; }
  if(!running || paused || over) return;
  // 旋转 / 暂存按下全程登记物理状态并武装预输入（锁定前按住同样有效）
  if(act === "cw") setKeyPhys("cw", true);
  else if(act === "ccw") setKeyPhys("ccw", true);
  else if(act === "hold") setKeyPhys("hold", true);
  // 锁定后窗口（含消行动画与出块间隔）：登记横移与软降按住状态；旋转 / 暂存的效果延迟到窗口结束结算
  if(inWindow()){
    if(act === "left") pressShift("L", e.timeStamp);
    else if(act === "right") pressShift("R", e.timeStamp);
    else if(act === "soft") held.soft = true; // 仅记录按住，出块时按软降间隔立即接续
    return;
  }
  if(act === "left") pressShift("L", e.timeStamp);
  else if(act === "right") pressShift("R", e.timeStamp);
  else if(act === "cw") tryRotate(1);
  else if(act === "ccw") tryRotate(-1);
  else if(act === "flip") tryRotate180();
  else if(act === "soft"){ held.soft = true; gravityAcc = fallInterval(); } // 仅首次按下立即推进一格
  else if(act === "hard") hardDrop();
  else if(act === "hold") doHold();
}
function onUp(e){
  // 录键时「只按了修饰键又松开」→ 把这个修饰键本身绑上去（Shift / Ctrl / Alt 都能单独用）
  if(listening && listenMod && e.code === listenMod){
    const code = listenMod; listenMod = null;
    bindListenedKey(code);
    return;
  }
  const act = downActs[e.code] || actionOfCode(e.code);
  delete downActs[e.code];
  if(!act) return;
  if(act === "left") releaseShift("L", e.timeStamp);
  else if(act === "right") releaseShift("R", e.timeStamp);
  else if(act === "cw" || act === "ccw" || act === "hold") setKeyPhys(act, false);
  if(act === "soft") held.soft = false;
}
window.addEventListener("keydown", onDown, { passive:false });
window.addEventListener("keyup", onUp);
function autoPause(){
  clearInputState(); // 失焦时 keyup 可能收不到，先松开所有键
  if(running && !paused && !over && !countdownActive && !maskOpen()) togglePause();
}
window.addEventListener("blur", autoPause);
document.addEventListener("visibilitychange", function(){ if(document.hidden) autoPause(); });

/* SECTION: touch pad */
(function(){
  const pad = el("pad");
  const btns = pad.querySelectorAll("button");
  const activePointer = new Map(); // pointerId → 动作：用于全局兜底释放，避免状态卡住
  for(const b of btns){
    const act = b.getAttribute("data-act");
    const down = function(e){
      e.preventDefault();
      activePointer.set(e.pointerId, act);
      if(!running || paused || over){ if(act !== "hold") return; }
      // 与键盘一致：旋转 / 暂存按下全程登记物理状态并武装预输入
      if(act === "cw") setKeyPhys("cw", true);
      else if(act === "ccw") setKeyPhys("ccw", true);
      else if(act === "hold") setKeyPhys("hold", true);
      if(inWindow()){
        if(act === "left") pressShift("L", e.timeStamp);
        else if(act === "right") pressShift("R", e.timeStamp);
        else if(act === "soft") held.soft = true; // 仅记录按住，出块时按软降间隔立即接续
        return;
      }
      if(act === "left") pressShift("L", e.timeStamp);
      else if(act === "right") pressShift("R", e.timeStamp);
      else if(act === "cw") tryRotate(1);
      else if(act === "ccw") tryRotate(-1);
      else if(act === "flip") tryRotate180();
      else if(act === "soft") held.soft = true;
      else if(act === "hard") hardDrop();
      else if(act === "hold") doHold();
    };
    const up = function(e){
      e.preventDefault();
      activePointer.delete(e.pointerId);
      if(act === "left") releaseShift("L", e.timeStamp);
      else if(act === "right") releaseShift("R", e.timeStamp);
      else if(act === "cw" || act === "ccw" || act === "hold") setKeyPhys(act, false);
      if(act === "soft") held.soft = false;
    };
    b.addEventListener("pointerdown", down);
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
    b.addEventListener("pointerleave", up);
  }
  // 兜底：手指在页面其它位置抬起、被系统取消或页面失焦时，按键自身可能收不到 up，
  // 这里按 pointerId 统一释放，避免“软降卡住”导致方块一直往下落。
  const releasePointer = function(e){
    const act = activePointer.get(e.pointerId);
    if(!act) return;
    activePointer.delete(e.pointerId);
    if(act === "soft") held.soft = false;
    else if(act === "left") releaseShift("L", e.timeStamp);
    else if(act === "right") releaseShift("R", e.timeStamp);
    else if(act === "cw" || act === "ccw" || act === "hold") setKeyPhys(act, false);
  };
  window.addEventListener("pointerup", releasePointer);
  window.addEventListener("pointercancel", releasePointer);
  window.addEventListener("blur", function(){ activePointer.clear(); held.soft = false; });
})();

/* SECTION: modal & settings */
function maskOpen(){ return el("mask").classList.contains("show"); }
function openModal(){
  el("mask").classList.add("show");
  renderRecords();
  if(running && !paused && !over){ togglePause(); pausedByModal = true; }
}
function closeModal(){
  el("mask").classList.remove("show");
  stopListen();
  if(pausedByModal){
    pausedByModal = false;
    if(running && paused && !over) togglePause(); // 只为看设置而暂停的，关掉后自动继续
  }
}
function buildKeyRows(){
  const box = el("keyRows"); box.textContent = "";
  for(const a of ACTIONS){
    const row = document.createElement("div"); row.className = "row"; row.setAttribute("data-act", a[0]);
    const name = document.createElement("div"); name.className = "name";
    name.textContent = a[1];
    const sub = document.createElement("i"); sub.textContent = a[2]; name.appendChild(sub);
    const cap = document.createElement("button"); cap.className = "keycap";
    cap.textContent = keyName(keys[a[0]]);
    cap.addEventListener("click", function(){
      for(const r of box.children) r.classList.remove("listening");
      listenMod = null;
      listening = a[0]; row.classList.add("listening"); cap.textContent = "请按键…";
    });
    row.appendChild(name); row.appendChild(cap);
    box.appendChild(row);
  }
  if(listening){
    for(const r of box.children){
      if(r.getAttribute("data-act") === listening){
        r.classList.add("listening");
        r.querySelector(".keycap").textContent = "请按键…";
      }
    }
  }
}
function stopListen(){
  listening = null;
  listenMod = null;
  for(const r of el("keyRows").children){ r.classList.remove("listening"); }
  buildKeyRows();
}
function syncTuneUI(){
  el("inDas").value = tune.das; el("outDas").textContent = tune.das + "ms";
  el("inArr").value = tune.arr; el("outArr").textContent = tune.arr === 0 ? "0（即至）" : tune.arr + "ms";
  el("inSdf").value = tune.sdf; el("outSdf").textContent = tune.sdf === 0 ? "0（即落）" : tune.sdf + "ms";
  const dcdVal = Math.max(0, Number(tune.dcd) || 0);
  el("inDcd").value = dcdVal; el("outDcd").textContent = dcdVal === 0 ? "0（关闭）" : dcdVal + "ms";
    el("inLock").value = tune.lock;
  el("outLock").textContent = lockText();
  el("inReset").value = tune.resets; el("outReset").textContent = practiceMode() ? "∞（练习模式）" : (tune.resets + " 次");
  el("inSpawn").value = tune.spawnWait; el("outSpawn").textContent = tune.spawnWait + "ms";
  /* 防止误硬降：自动锁定后 hardGuardMs 内忽略硬降键 */
  const hgSw = el("swHardGuard");
  if(hgSw) hgSw.classList.toggle("on", tune.hardGuard !== false);
  const hgIn = el("inHardGuardMs");
  if(hgIn){
    const hgVal = Math.max(0, Math.min(200, Math.floor(Number(tune.hardGuardMs == null ? 50 : tune.hardGuardMs) || 0)));
    hgIn.value = hgVal;
    const hgOut = el("outHardGuardMs");
    if(hgOut) hgOut.textContent = hgVal === 0 ? "0（关闭）" : hgVal + "ms";
  }
  /* 消行延迟：允许 0（测试/录像时不想等消行动画） */
  var cw = (tune.clearWait === undefined ? 220 : tune.clearWait);
  el("inClear").value = cw; el("outClear").textContent = cw + "ms";
  const volPct = Math.round(clampVolume(tune.volume) * 100);
  el("inVolume").value = volPct; el("outVolume").textContent = volPct + "%";
  el("swGhost").classList.toggle("on", !!tune.ghost);
  const ovIn = el("inOverflow");
  if(ovIn) ovIn.checked = overflowViewOn();
  /* 预留超屏空间（22 行布局）：默认关；只在「超屏视野」开启时可操作 */
  const ovResIn = el("inOverflowReserve");
  if(ovResIn){
    ovResIn.checked = tune.overflowReserve === true;
    ovResIn.disabled = !overflowViewOn();
    ovResIn.style.opacity = overflowViewOn() ? "1" : ".45";
    ovResIn.style.cursor = overflowViewOn() ? "pointer" : "not-allowed";
  }
  el("swSrsPlus").classList.toggle("on", tune.srsPlus !== false);
  /* All-Mini：默认关（旧存档缺这个键 → false，保留原 T-Spin-only 行为）。 */
  const allMiniSw = el("swAllMini");
  if(allMiniSw) allMiniSw.classList.toggle("on", tune.allMini === true);
  el("swSeams").classList.toggle("on", tune.pieceSeams !== false);
  /* 垃圾行抬升预览：默认开；旧存档没有这个键 → 视为开（只有明确存成 false 才关闭） */
  const gpIn = el("inGarbagePreview");
  if(gpIn) gpIn.checked = tune.garbagePreview !== false;
  /* 方块阻挡预警：默认开；旧存档没有这个键 → 视为开（只有明确存成 false 才关闭） */
  const bwIn = el("inBlockWarn");
  if(bwIn) bwIn.checked = tune.blockWarn !== false;
  /* 反噬上限（单人反噬练习）：设置里 8~20，默认 14；`#bfcap=NN` 覆盖时在输出里标出来 */
  const capInp = el("inBfCap");
  if(capInp){
    const capVal = Math.max(8, Math.min(20, Math.floor(Number(tune.bfCap) || 14)));
    capInp.value = capVal;
    const capOut = el("outBfCap");
    if(capOut) capOut.textContent = capVal + " 行" + (BF_CAP_H >= 0 ? "（#bfcap 覆盖中）" : "");
  }
  /* 单人训练压力：开局垃圾行 / 空窗补波 */
  const swIn = el("inBfStartWaves");
  if(swIn){ const v = Math.max(0, Math.min(8, Math.floor(Number(tune.bfStartWaves) || 0))); swIn.value = v;
    if(el("outBfStartWaves")) el("outBfStartWaves").textContent = v + " 波（" + (v * 4) + " 行待受）"; }
  el("inSkin").value = tune.skin === "stripe" || tune.skin === "outline" ? tune.skin : "flat";
  el("swSound").classList.toggle("on", !!tune.sound);
  /* 背景音乐：老存档没有 music / musicVolume / bgmDynamic 三个键 → 按默认（开 / 55% / 开）显示。
     只有玩家页模板有这三件套；实验室 / 挖掘页 el() 拿到 null → 跳过。 */
  const swBgmEl = el("swBgm");
  if(swBgmEl) swBgmEl.classList.toggle("on", tune.music !== false);
  const mvIn = el("inMusicVolume");
  if(mvIn){
    const pct = Math.round(clampVolume(tune.musicVolume == null ? 0.55 : tune.musicVolume) * 100);
    mvIn.value = pct;
    const mvOut = el("outMusicVolume");
    if(mvOut) mvOut.textContent = pct + "%";
  }
  const swDynEl = el("swBgmDynamic");
  if(swDynEl) swDynEl.classList.toggle("on", tune.bgmDynamic !== false);
  el("swFxMove").classList.toggle("on", tune.fxMove !== false);
  el("swFxGarbage").classList.toggle("on", tune.fxGarbage !== false);
  const swBfTr = el("swBfTraining");
  if(swBfTr) swBfTr.classList.toggle("on", !!tune.bfTrainingPressure);
  el("inPreRot").value = preModeOf("rot");
  el("inPreHold").value = preModeOf("hold");
  renderKeySummary();
}
(function bindTune(){
  const range = function(id, key, fmt){
    const inp = el(id), out = el(id.replace("in","out"));
    if(!inp || !out) return;
    inp.addEventListener("input", function(){
      tune[key] = Number(inp.value);
      out.textContent = fmt(tune[key]);
      saveTune(); syncTuneUI();
    });
  };
  range("inDas","das", function(v){ return v + "ms"; });
  range("inArr","arr", function(v){ return v === 0 ? "0（即至）" : v + "ms"; });
  range("inSdf","sdf", function(v){ return v === 0 ? "0（即落）" : v + "ms"; });
  range("inDcd","dcd", function(v){ return v === 0 ? "0（关闭）" : v + "ms"; });
    range("inLock","lock", function(v){ return v + "ms"; });
  range("inReset","resets", function(v){ return v + " 次"; });
  range("inSpawn","spawnWait", function(v){ return v + "ms"; });
  /* 防止误硬降：自动锁定后 hardGuardMs 内忽略硬降键（只有 spawnWait 比它小时才看得出来） */
  range("inHardGuardMs","hardGuardMs", function(v){ return v === 0 ? "0（关闭）" : v + "ms"; });
  /* 消行延迟（ms）：0 = 消行立刻塌落，不显示中间那一拍（测试时用 0 能明显变快） */
  range("inClear","clearWait", function(v){ return v + "ms"; });
  const volInp = el("inVolume"), volOut = el("outVolume");
  volInp.addEventListener("input", function(){
    const v = Number(volInp.value);
    tune.volume = v / 100;
    volOut.textContent = v + "%";
    saveTune();
    setSfxVolume(tune.volume);
  });
  const sw = function(id, key, freq){
    const b = el(id);
    if(!b) return;
    const toggle = function(){ tune[key] = !tune[key]; saveTune(); syncTuneUI(); if(tune[key]) beep(freq,.05,"triangle",.05); draw(); };
    b.addEventListener("click", toggle);
    b.addEventListener("keydown", function(e){ if(e.code === "Space" || e.code === "Enter"){ e.preventDefault(); toggle(); } });
  };
  sw("swGhost","ghost",600); sw("swSound","sound",760); sw("swFxMove","fxMove",500); sw("swFxGarbage","fxGarbage",500);
  /* 防止误硬降（默认开）：自动锁定后的一小段窗口内忽略硬降键 */
  sw("swHardGuard","hardGuard",560);
  /* 背景音乐三件套（只有玩家页有）：开关 / 独立音量 / 局势联动。
     改了立刻生效，不需要重开一局。 */
  const bgmSwitch = function(id, key, onFreq){
    const b = el(id);
    if(!b) return;
    const toggle = function(){
      const cur = tune[key] !== false;
      tune[key] = !cur;
      saveTune(); syncTuneUI(); syncBgm();
      if(!cur) beep(onFreq, .05, "triangle", .045);
    };
    b.addEventListener("click", toggle);
    b.addEventListener("keydown", function(e){ if(e.code === "Space" || e.code === "Enter"){ e.preventDefault(); toggle(); } });
  };
  bgmSwitch("swBgm", "music", 780);
  bgmSwitch("swBgmDynamic", "bgmDynamic", 660);
  const musicVolInp = el("inMusicVolume");
  if(musicVolInp){
    musicVolInp.addEventListener("input", function(){
      const v = Math.max(0, Math.min(100, Number(musicVolInp.value) || 0));
      tune.musicVolume = v / 100;
      const out = el("outMusicVolume");
      if(out) out.textContent = v + "%";
      saveTune(); syncBgm();
    });
  }
  if(el("swBfTraining")) sw("swBfTraining","bfTrainingPressure",520);
  preSel("inPreRot","preRotMode",660); preSel("inPreHold","preHoldMode",560);
  sw("swSrsPlus","srsPlus",720);
  /* All-Mini：立即生效，下一次锁定就按新规则判 Spin；同时作用于右侧 BOT 场地。 */
  sw("swAllMini","allMini",680);
  sw("swSeams","pieceSeams",640);
  /* 超屏视野：默认开启。改完立即重排 + 重绘（关闭后外侧 overlay 隐藏；开启后按场地 rect 定位），
     刷新后由存档保持。 */
  const ovBox = el("inOverflow");
  if(ovBox){
    ovBox.checked = overflowViewOn();
    ovBox.addEventListener("change", function(){
      tune.overflowView = !!ovBox.checked;
      saveTune(); syncTuneUI();
      layout(); draw(); drawMini(true);
      if(tune.overflowView) beep(660, .05, "triangle", .05);
    });
  }
  /* 预留超屏空间（22 行布局）：默认关。
     关闭（默认）：场地保持原来的 20.5 行尺寸 / 位置，缓冲行方块画到场地上方外侧；
     开启：cell 按 20.5+2 行预算缩小，顶部条带占布局内空间（旧方案）。
     只在「超屏视野」开启时生效（关闭时复选框变灰）。 */
  const ovReserveBox = el("inOverflowReserve");
  if(ovReserveBox){
    ovReserveBox.addEventListener("change", function(){
      tune.overflowReserve = !!ovReserveBox.checked;
      saveTune(); syncTuneUI();
      layout(); draw(); drawMini(true);
      if(tune.overflowReserve) beep(720, .05, "triangle", .05);
    });
  }
  /* 垃圾行抬升预览：默认开，只影响绘制。改完立即重绘，刷新后由存档保持
     （旧存档没有这个键 → syncTuneUI / gpEnabled 都按「开」处理）。 */
  const gpBox = el("inGarbagePreview");
  if(gpBox){
    gpBox.addEventListener("change", function(){
      tune.garbagePreview = !!gpBox.checked;
      saveTune(); syncTuneUI();
      draw();
      if(tune.garbagePreview) beep(700, .05, "triangle", .05);
    });
  }
  /* 方块阻挡预警：默认开，只影响绘制 / UI 提示（不改碰撞 / 计分 / 出块 / AI）。
     改完立即重绘：关闭时下一次 draw 会把 ❌ 与红色外发光全部恢复原样。 */
  const bwBox = el("inBlockWarn");
  if(bwBox){
    bwBox.addEventListener("change", function(){
      tune.blockWarn = !!bwBox.checked;
      saveTune(); syncTuneUI();
      draw();
      if(tune.blockWarn) beep(760, .05, "triangle", .05);
    });
  }
  /* 反噬上限（单人反噬练习专用）：8~20，立即写存档；进行中的对局在下一块出场时生效 */
  const capBox = el("inBfCap");
  if(capBox){
    capBox.addEventListener("input", function(){
      const v = Math.max(8, Math.min(20, Math.floor(Number(capBox.value) || 14)));
      tune.bfCap = v;
      const out = el("outBfCap");
      if(out) out.textContent = v + " 行" + (BF_CAP_H >= 0 ? "（#bfcap 覆盖中）" : "");
      saveTune();
    });
  }
  /* 单人训练压力：开局待受波数 / 垃圾行下限 */
  const swBox = el("inBfStartWaves");
  if(swBox) swBox.addEventListener("input", function(){
    tune.bfStartWaves = Math.max(0, Math.min(8, Math.floor(Number(swBox.value) || 0)));
    if(el("outBfStartWaves")) el("outBfStartWaves").textContent = tune.bfStartWaves + " 波（" + (tune.bfStartWaves * 4) + " 行待受）";
    saveTune();
  });
  /* 序列种子：填了就按这个种子洗袋（同种子 = 每一局完全相同的方块序列），
     留空 = 用 Math.random 每局随机。改完立刻按新种子重开一局。 */
  const seedInp = el("inBagSeed");
  if(seedInp){
    const syncSeedUI = function(){
      const fixed = bagSeed();
      seedInp.value = fixed ? String(fixed) : "";              /* 只在用户设了种子时填入值 */
      const active = bagSeedActive();
      seedInp.placeholder = fixed ? "随机" : (active ? String(active) : "随机");  /* 随机时只显示本局种子数字，不填值 */
      seedInp.style.width = "130px";   /* 10 位种子也能完整显示（不依赖各页模板里的旧宽度） */
    };
    try{ window.__updateSeedUI = syncSeedUI; }catch(e){}
    seedInp.addEventListener("change", function(){
      const v = Math.max(0, Math.floor(Number(seedInp.value) || 0));
      bagSetSeed(v);
      syncSeedUI();
      toast(v ? ("序列种子 " + v + "（重开生效）") : "方块序列恢复随机", false);
      start();
    });
    syncSeedUI();
  }

  // 皮肤切换：flat（纯色平面）/ stripe（块内连续斜纹）/ outline（描边）
  const skinSel = el("inSkin");
  skinSel.addEventListener("change", function(){
    tune.skin = skinSel.value;
    saveTune(); syncTuneUI();
    draw(); drawMini(true);
    beep(tune.skin === "flat" ? 560 : (tune.skin === "stripe" ? 760 : 660), .05, "triangle", .05);
  });

  const tabs = document.querySelectorAll(".tab");
  for(const t of tabs){
    t.addEventListener("click", function(){
      for(const x of tabs) x.classList.toggle("on", x === t);
      for(const id of ["keys","tune","rules","score","record"]) el("tab-" + id).classList.toggle("hide", id !== t.getAttribute("data-tab"));
    });
  }
  el("btnClose").addEventListener("click", closeModal);
  el("mask").addEventListener("click", function(e){ if(e.target === el("mask")) closeModal(); });
  el("btnSettings").addEventListener("click", openModal);
  el("btnResetKeys").addEventListener("click", function(){ keys = Object.assign({}, DEFAULT_KEYS); saveKeys(); buildKeyRows(); renderKeySummary(); toast("已恢复默认键位"); });
  el("btnResetAll").addEventListener("click", function(){
    keys = Object.assign({}, DEFAULT_KEYS);
    tune = Object.assign({}, DEFAULT_TUNE);
    saveKeys(); saveTune();
    setSfxVolume(tune.volume);
    syncBgm();
    buildKeyRows(); syncTuneUI();
    layout(); draw();
    toast("已恢复全部默认");
  });
  el("btnClearRecords").addEventListener("click", function(){
    const label = recordView === "master" ? "大师模式" : "马拉松";
    if(window.confirm && !window.confirm("清空" + label + "的本地成绩记录？")) return;
    if(recordView === "master") masterRecords = [];
    else records = [];
    saveRecords(recordView);
    renderRecords();
    toast(label + "记录已清空");
  });
  const recM = el("recTabMarathon"), recX = el("recTabMaster");
  if(recM) recM.addEventListener("click", function(){ setRecordView("marathon"); });
  if(recX) recX.addEventListener("click", function(){ setRecordView("master"); });
})();

/* SECTION: score table */
(function buildScoreTable(){
  const rows = [
    ["单行消除","100 × 等级","普通消除，会中断 Back-to-Back"],
    ["双行消除","300 × 等级","普通消除"],
    ["三行消除","500 × 等级","普通消除"],
    ["四行消除","800 × 等级","困难线，可开启 / 延续 B2B ×1.5"],
    ["T-Spin 无消行","400 × 等级","旋转入位 + 四角至少 3 格"],
    ["T-Spin 单行","800 × 等级","困难线"],
    ["T-Spin 双行","1200 × 等级","困难线"],
    ["T-Spin 三行","1600 × 等级","困难线"],
    ["Mini T-Spin / Mini Spin","100 / 200 / 400 / 800 × 等级","0 / 1 / 2 / 3 行：T 三角规则判 Mini T-Spin；All-Mini 不可动规则判 Mini Spin"],
    ["Combo 连消","50 × 连击数 × 等级","每次有消除则连击 +1，落块无消除归零"],
    ["Perfect Clear","1000 ~ 8000 × 等级","消行后全场清空"],
    ["软降","+1 / 格","按住加速下落"],
    ["硬降","+2 / 格","落底距离计入"]
  ];
  const box = el("scoreRows");
  for(const r of rows){
    const tr = document.createElement("tr");
    const t1 = document.createElement("td"); t1.textContent = r[0];
    const t2 = document.createElement("td"); const b = document.createElement("b"); b.textContent = r[1]; t2.appendChild(b);
    const t3 = document.createElement("td"); t3.textContent = r[2]; t3.style.color = "var(--dim)";
    tr.appendChild(t1); tr.appendChild(t2); tr.appendChild(t3); box.appendChild(tr);
  }
})();

/* SECTION: buttons */
el("btnExportLog").addEventListener("click", function(){ exportMatchLog(); toast("对战日志已导出"); });
el("btnExportInput").addEventListener("click", function(){ exportInputLog(); toast("输入日志已导出"); });
  if(el("btnExportBotDiag")) el("btnExportBotDiag").addEventListener("click", function(){ exportBotDiag(); toast("BOT 诊断已导出"); });
el("btnResetBot").addEventListener("click", function(){ resetBotBrain(); toast("BOT 学习已重置"); });
/* ==== 重开防误触 ====
   以前「重开」和 R 键都是点一下/按一下就立刻清空本局，误触代价太大。现在：
     · 顶栏「重开」：对局中**双击**或**按住不放 650ms**（按钮底部有进度条）才重开；
       不在对局中（还没开始 / 已结算）时点一下照常开始。
     · R 键（可改键）：对局中要**连按两次**（2 秒内），第一次会给 toast 提示。
   直接调 start() 的入口（菜单开局、再来一局、自测脚本）不受影响。 */
const RESTART_HOLD_MS = 650, RESTART_DBL_MS = 380, RESTART_KEY_MS = 2000;
let restartHoldStart = 0, restartHoldRaf = 0, restartProgEl = null, restartArmedAt = 0;
let restartKeyAt = 0, restartSuppressClick = false;
function restartLive(){ try{ return !!(cur && running && !over); }catch(e){ return false; } }
function restartProgressSet(p){
  /* 防御：万一有别的代码把按钮内容重写掉了，这里把进度条补回来 */
  const b = el("btnStart");
  if(b && (!restartProgEl || !restartProgEl.isConnected)){
    restartProgEl = document.createElement("i");
    restartProgEl.className = "restart-prog";
    b.appendChild(restartProgEl);
  }
  if(restartProgEl) restartProgEl.style.width = (Math.max(0, Math.min(1, p)) * 100).toFixed(1) + "%";
}
function restartCancelHold(){
  if(!restartHoldStart) return;
  restartHoldStart = 0;
  if(restartHoldRaf) cancelAnimationFrame(restartHoldRaf);
  restartHoldRaf = 0;
  restartProgressSet(0);
}
function restartDo(src){
  restartArmedAt = 0; restartKeyAt = 0;
  restartCancelHold();
  if(src === "hold"){
    restartSuppressClick = true;
    setTimeout(function(){ restartSuppressClick = false; }, 800);
  }
  try{ startWithCountdown(); }catch(e){}
}
function requestRestartKey(){
  if(!restartLive()){ restartDo("key-start"); return; }
  const now = gameNow();
  if(restartKeyAt && now - restartKeyAt < RESTART_KEY_MS){ restartDo("key2"); return; }
  restartKeyAt = now;
  try{ toast("再按一次 " + keyName(keys.restart) + " 重开本局（2 秒内）", false); }catch(e){}
}
(function bindRestartGuard(){
  const b = el("btnStart");
  if(!b || b._restartGuard) return;
  b._restartGuard = true;
  (function injectStyle(){
    if(document.getElementById("restart-guard-style")) return;
    const s = document.createElement("style");
    s.id = "restart-guard-style";
    s.textContent =
      "#btnStart{position:relative;overflow:hidden;isolation:isolate}" +
      "#btnStart .restart-prog{position:absolute;left:0;bottom:0;height:4px;width:0;background:linear-gradient(90deg,#ff5c7a,#ffb86e);pointer-events:none;border-radius:0 2px 2px 0;box-shadow:0 0 8px rgba(255,92,122,.55)}" +
      "#btnStart.restart-armed{box-shadow:0 0 0 2px #ff5c7a inset}";
    try{ document.head.appendChild(s); }catch(e){}
  })();
  restartProgEl = document.createElement("i");
  restartProgEl.className = "restart-prog";
  b.appendChild(restartProgEl);
  b.title = "对局中：双击「重开」或按住不放（进度条走满）才会重开";
  b.addEventListener("pointerdown", function(e){
    if(e && e.button != null && e.button !== 0) return;
    if(!restartLive()) return;
    restartSuppressClick = false;
    restartHoldStart = gameNow();
    if(restartHoldRaf) cancelAnimationFrame(restartHoldRaf);
    const tick = function(){
      if(!restartHoldStart) return;
      const p = (gameNow() - restartHoldStart) / RESTART_HOLD_MS;
      restartProgressSet(p);
      if(p >= 1){ restartDo("hold"); return; }
      restartHoldRaf = requestAnimationFrame(tick);
    };
    restartHoldRaf = requestAnimationFrame(tick);
  });
  b.addEventListener("pointerup", restartCancelHold);
  b.addEventListener("pointercancel", restartCancelHold);
  b.addEventListener("pointerleave", restartCancelHold);
  b.addEventListener("click", function(){
    if(restartSuppressClick){ restartSuppressClick = false; return; }
    if(!restartLive()){ restartDo("start"); return; }     // 还没开始 / 已结算：直接开始
    const now = gameNow();
    if(restartArmedAt && now - restartArmedAt < RESTART_DBL_MS){ restartDo("dblclick"); return; }
    restartArmedAt = now;
    b.classList.add("restart-armed");
    setTimeout(function(){ b.classList.remove("restart-armed"); }, RESTART_DBL_MS);
    try{ toast("再点一次「重开」或按住不放", false); }catch(e){}
  });
})();
el("ovBtn").addEventListener("click", overlayAction);
el("btnPause").addEventListener("click", togglePause);
if(el("btnSettle")) el("btnSettle").addEventListener("click", settleSoloRun);
window.addEventListener("resize", layout);

/* SECTION: boot */
(function boot(){
  refreshModeButtons();
  reset(); running = false;
  buildKeyRows(); syncTuneUI(); renderRecords(); updateHud();
  layout();
  drawMini();
  draw();
  showOverlay("方块狂潮", "现代方块堆叠玩法：SRS 踢墙、7-bag、暂存、幽灵、Lock Delay、DAS / ARR、T-Spin、Back-to-Back、Combo 与 Perfect Clear。键位、手感与本地记录都保存在当前浏览器。", "开始游戏");
  rafId = requestAnimationFrame(loop);
})();

/* SECTION: 超屏视野的测试 / 截图钩子
   只有网址 hash 带对应参数时才执行，正常页面完全不跑：
     #overflowautotest=1   自动验证（默认单块绘制区 + 22 行预留模式）：
                            · 默认模式：往里塞缓冲行方块 + 把当前块抬到高位，量场地画布
                              「场地上方」那段的亮色像素数；断言场地盒子（尺寸 / 位置 / cell）
                              与「关闭超屏视野」时逐项一致（页面布局完全不变）；
                              没有内容时画布上方没有方块像素；
                            · 预留模式：断言场地画布 = 22 行、不再向上溢出、生成区高亮正确；
                            · 走真实设置复选框 change 事件，验证即时生效 + 写入存档 + 刷新入口可回读。
                           结果写进 document.title 与隐藏 div#overflowautotest，
                           页面停在「默认单块绘制区 + 缓冲行演示画面」，便于同一个 hash 截图。
     #overflowautotest=0   不做任何测试（等价于没写）。
     #overflowshot=empty|on|off|reserve|tune|1|0
                           截图用：关掉开局遮罩、切到人机对战：
                            empty = 默认模式但没有缓冲内容（页面应和原来一模一样）；
                            on    = 默认模式 + 缓冲行假方块 + 高位当前块（都画在同一块画布上）；
                            off   = 关闭超屏视野（画布回到只有场地）；
                            reserve = 22 行预留模式；
                            tune  = 打开设置弹窗并滚到「预留超屏空间」一行。
     #overflowview=off     本次页面关闭超屏视野（启动处已处理，不写存档；用于回归对比）。 */
(function overflowTestHooks(){
  let hash = "";
  try{ hash = String(location.hash || ""); }catch(e){ return; }
  if(!hash) return;
  const autoM = /(?:^|[#&])overflowautotest=([^&]*)/.exec(hash);
  const shotM = /(?:^|[#&])overflowshot=(empty|on|off|reserve|tune|1|0)(?:&|$)/.exec(hash);
  const auto = !!(autoM && autoM[1] === "1");
  if(!auto && !shotM) return;
  setTimeout(function(){
    try{
      if(auto) runOverflowAutoTest();
      else{
        const mode = shotM[1] === "1" ? "on" : (shotM[1] === "0" ? "off" : shotM[1]);
        runOverflowShot(mode);
      }
    }catch(e){
      try{ document.title = "OVERFLOW_TEST_ERROR=" + String((e && e.message) || e); }catch(_){}
    }
  }, 260);

  function pxCount(cv){
    try{
      if(!cv || cv.style.display === "none" || !cv.width || !cv.height) return 0;
      const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
      let n = 0;
      for(let i=3;i<d.length;i+=4) if(d[i]) n++;
      return n;
    }catch(e){ return -1; }
  }
  function sizeOf(node){
    if(!node) return "?x?";
    return parseFloat(node.style.width || 0) + "x" + parseFloat(node.style.height || 0);
  }
  /* 场地设备像素格宽（= 画布位图宽 / COLS） */
  function cellOf(){
    const b = el("board");
    return b && b.width ? b.width / COLS : -1;
  }
  function rectKey(node){
    if(!node) return "?";
    const r = node.getBoundingClientRect();
    return [r.left.toFixed(2), r.top.toFixed(2), r.width.toFixed(2), r.height.toFixed(2)].join(",");
  }
  /* 布局指标（单块绘制区）：以「场地盒子」为准 —— 超屏视野开 / 关时，
     场地尺寸 / 位置 / cell 必须逐项一致，只有画布向上溢出的高度不同。 */
  function measure(){
    const side = document.querySelector(".col.side");
    const box = fieldBoxFor("player"), bbox = fieldBoxFor("bot");
    return {
      box: rectKey(box),
      bbox: rectKey(bbox),
      cell: String(cellOf()),
      hold: sizeOf(el("cvHold")),
      next: sizeOf(el("cvNext")),
      side: side ? side.getBoundingClientRect().width.toFixed(2) : "?",
      up: FIELD_UP_DEV.player,
      surface: el("board") ? el("board").height : -1
    };
  }
  function sameMetrics(a, b){
    return !!a && !!b && a.box === b.box && a.bbox === b.bbox && a.cell === b.cell &&
      a.hold === b.hold && a.next === b.next && a.side === b.side;
  }
  /* 场地画布「场地上方」那段里有多少「亮色」像素（方块 / ❌ / 虚线）；
     底色 / 网格 / 顶部高亮都是很暗的，不会计入。 */
  function aboveBrightPx(cv, upDev){
    try{
      if(!cv || !cv.width || !cv.height || !(upDev > 0)) return 0;
      const W = cv.width, H = Math.min(cv.height, upDev);
      const d = cv.getContext("2d").getImageData(0, 0, W, H).data;
      let n = 0;
      for(let i=0;i<d.length;i+=4){
        if(d[i + 3] < 200) continue;
        if(d[i] > 60 || d[i + 1] > 120 || d[i + 2] > 140) n++;
      }
      return n;
    }catch(e){ return -1; }
  }
  /* 外侧 overlay 是否贴住场地顶边、与场地同宽同列（用 DOM rect 独立量，不依赖引擎内部函数） */
  function overlayAlignOk(cv, boardCv){
    if(!cv || !boardCv || cv.style.display === "none") return false;
    const cr = cv.getBoundingClientRect(), br = boardCv.getBoundingClientRect();
    if(!(cr.width > 2) || !(cr.height > 2) || !(br.width > 2)) return false;
    const cs = getComputedStyle(boardCv);
    const bl = parseFloat(cs.borderLeftWidth) || 0, brw = parseFloat(cs.borderRightWidth) || 0;
    const bt = parseFloat(cs.borderTopWidth) || 0, bb = parseFloat(cs.borderBottomWidth) || 0;
    const bLeft = br.left + bl, bTop = br.top + bt, bW = br.width - bl - brw;
    const hCell = (br.height - bt - bb) / VIS_ROWS;
    /* 外侧 overlay 的高度是动态的：铺满「场地顶到视口顶」的空间（最多 20 行缓冲），
       所以底边贴场地顶、顶边到视口顶（空间不够时）或到矩阵顶（空间富余时）。 */
    const maxUp = (BUF - 0.5) * hCell;
    const expH = Math.max(hCell * 0.5, Math.min(bTop, maxUp));
    const reachTopOk = (bTop < maxUp) ? (cr.top <= 1.5) : true;
    return Math.abs(cr.left - bLeft) <= 1.5 &&
      Math.abs((cr.top + cr.height) - bTop) <= 1.5 &&
      Math.abs(cr.width - bW) <= 1.5 &&
      Math.abs(cr.height - expH) <= 1.5 &&
      reachTopOk;
  }
  /* 预留模式的条带必须是布局内的流式元素（不是 fixed overlay），且紧贴场地上方 */
  function stripInLayout(cv, boardCv){
    if(!cv || !boardCv || cv.style.display === "none") return false;
    if(getComputedStyle(cv).position === "fixed") return false;
    const sr = cv.getBoundingClientRect(), br = boardCv.getBoundingClientRect();
    return sr.width > 1 && sr.height > 1 && Math.abs(sr.bottom - br.top) <= 1.5;
  }
  function clearBufferRows(){
    const rows = function(bd){
      if(!bd) return;
      for(let r = 0; r < BUF; r++){
        if(!bd[r]) continue;
        for(let c = 0; c < COLS; c++) bd[r][c] = 0;
      }
    };
    rows(board); rows(BotField.board);
  }
  function fakeCells(){
    const put = function(bd, r, c, t, id){ if(bd && bd[r]) bd[r][c] = { t: t, id: id }; };
    put(board, 19, 0, "I", 900001); put(board, 19, 1, "I", 900001);
    put(board, 19, 8, "L", 900002);
    put(board, 19, 4, "G", 900003);
    put(board, 18, 9, "T", 900004);
    if(BotField && BotField.board){
      put(BotField.board, 19, 9, "J", 900011); put(BotField.board, 19, 8, "J", 900011);
      put(BotField.board, 19, 0, "G", 900012);
      put(BotField.board, 18, 5, "S", 900013);
    }
  }
  function enterVersusDemo(){
    tune.mode = "versus";
    refreshModeButtons();
    ensureOverflowCanvases();
    if(!BotField.board || !BotField.board.length) BotField.reset();
    const ov = el("overlay"); if(ov) ov.classList.add("hide");
  }
  function report(text){
    try{ document.title = text; }catch(e){}
    let d = document.getElementById("overflowautotest");
    if(!d){ d = document.createElement("div"); d.id = "overflowautotest"; d.style.display = "none"; document.body.appendChild(d); }
    d.textContent = text;
  }
  function runOverflowAutoTest(){
    /* 自动测试会真实触发复选框 change（→ saveTune），先备份用户存档，跑完原样恢复，
       避免测试覆盖用户自己的超屏视野偏好。 */
    const rawTuneBefore = (function(){ try{ return localStorage.getItem(STORE_TUNE); }catch(e){ return null; } })();
    const restoreTune = function(){
      try{
        if(rawTuneBefore === null) localStorage.removeItem(STORE_TUNE);
        else localStorage.setItem(STORE_TUNE, rawTuneBefore);
      }catch(e){}
      try{ if(rawTuneBefore !== null) tune = Object.assign({}, tune, JSON.parse(rawTuneBefore)); }catch(e){}
    };
    const rows = [], fails = [];
    const chk = function(name, ok, detail){
      rows.push(name + "=" + (ok ? 1 : 0) + (detail !== undefined && detail !== "" ? "(" + detail + ")" : ""));
      if(!ok) fails.push(name);
    };
    enterVersusDemo();
    const botVisible = botWrapVisible();
    /* ---------- 阶段 1：默认「单块绘制区」（overflowReserve=false） ---------- */
    tune.overflowView = true; tune.overflowReserve = false;
    tune.garbagePreview = false; tune.blockWarn = false;   // 隔离：只量方块 / 高亮像素
    layout();
    cur = null; BotField.cur = null;
    clearBufferRows();
    draw();
    const upOn = FIELD_UP_DEV.player;
    const emptyAboveL = aboveBrightPx(el("board"), upOn);
    const mOn = measure();
    const hOn = el("board") ? el("board").height : -1;
    const fieldHDev = Math.round(cellDev * fieldRowsNow());
    chk("SURFACE_UP_ON", upOn > 0 && hOn === fieldHDev + upOn,
      "up=" + upOn + " h=" + hOn + " field=" + fieldHDev);
    /* 画布要一直画到屏幕最上方（内容会盖在顶栏上面；画布 pointer-events:none，按钮仍可点） */
    const surfTop = el("board") ? el("board").getBoundingClientRect().top : 999;
    chk("SURFACE_TO_SCREEN_TOP", upOn > 0 && surfTop <= 0.75,
      "top=" + surfTop + " up=" + upOn);
    chk("SURFACE_EMPTY_ABOVE_CLEAN", emptyAboveL === 0, "px=" + emptyAboveL);
    /* 高位当前块（棋盘缓冲行为空）→ 场地上方那块画布必须出现方块像素 */
    cur = { type: "T", rot: 0, x: 6, y: BUF - 1 };
    BotField.cur = { type: "L", rot: 0, x: 2, y: BUF - 1 };
    draw();
    const curAboveL = aboveBrightPx(el("board"), upOn);
    const curAboveR = botVisible ? aboveBrightPx(el("botBoard"), FIELD_UP_DEV.bot) : 0;
    chk("SURFACE_CUR_ABOVE_L", curAboveL > 0, "px=" + curAboveL);
    chk("SURFACE_CUR_ABOVE_R", !botVisible || curAboveR > 0, "px=" + curAboveR);
    /* 再塞入缓冲行已锁方块（矩阵行 18/19，含垃圾格 G）→ 上方像素继续增加 */
    fakeCells();
    draw();
    const onAboveL = aboveBrightPx(el("board"), upOn);
    const onAboveR = botVisible ? aboveBrightPx(el("botBoard"), FIELD_UP_DEV.bot) : 0;
    chk("SURFACE_LOCKED_ABOVE", onAboveL > curAboveL && (!botVisible || onAboveR > curAboveR),
      "L=" + onAboveL + "/" + curAboveL + " R=" + onAboveR + "/" + curAboveR);
    /* 关闭超屏视野：场地盒子逐项完全一致；画布回到只有场地，缓冲方块不再显示在场地外 */
    tune.overflowView = false;
    layout();
    draw();
    const mOff = measure();
    const layoutSame = sameMetrics(mOn, mOff);
    const hOff = el("board") ? el("board").height : -1;
    const offAboveL = aboveBrightPx(el("board"), FIELD_UP_DEV.player);
    chk("SURFACE_OFF_FIELD_SAME", layoutSame, "on=" + mOn.box + " off=" + mOff.box + " cell=" + mOn.cell + "/" + mOff.cell);
    chk("SURFACE_OFF_NO_OVERFLOW", FIELD_UP_DEV.player === 0 && hOff === fieldHDev && offAboveL === 0,
      "up=" + FIELD_UP_DEV.player + " h=" + hOff + "/" + fieldHDev + " above=" + offAboveL);
    /* ---------- 阶段 2：设置面板「超屏视野」复选框（真实 change 事件） ---------- */
    let cbFound = false, toggleOk = false, savedOk = false, persistOk = false, persistOffOk = false;
    const box = el("inOverflow");
    if(box){
      cbFound = true;
      box.checked = true; box.dispatchEvent(new Event("change"));
      const onUp = FIELD_UP_DEV.player, onH = el("board").height;
      const onSame = sameMetrics(measure(), mOn);
      const onAbove = aboveBrightPx(el("board"), onUp);
      box.checked = false; box.dispatchEvent(new Event("change"));
      const offUp = FIELD_UP_DEV.player, offH = el("board").height;
      const offSame = sameMetrics(measure(), mOn);
      try{
        const raw = JSON.parse(localStorage.getItem(STORE_TUNE) || "null");
        persistOffOk = !!raw && raw.overflowView === false;
      }catch(e){}
      box.checked = true; box.dispatchEvent(new Event("change"));
      const backUp = FIELD_UP_DEV.player;
      toggleOk = onSame && onUp > 0 && onH === fieldHDev + onUp && onAbove > 0 &&
        offSame && offUp === 0 && offH === fieldHDev && backUp > 0;
      try{
        const saved = JSON.parse(localStorage.getItem(STORE_TUNE) || "null");
        savedOk = !!saved && saved.overflowView === true;
      }catch(e){}
      try{ persistOk = loadJSON(STORE_TUNE, DEFAULT_TUNE).overflowView === true; }catch(e){}
    }
    /* 攻击条与场地逐格对齐（底边贴场地底边；场地顶 = 盒子顶） */
    let atkNormalAlign = false, atkNormalH = false, atkNormalGrid = false, atkNormalGapDev = 999;
    try{
      const savedAtk = playerAtk.slice();
      playerAtk = [2, 3]; draw();
      const atkE = el("atkBar"), bdE = fieldBoxFor("player");
      if(atkE && bdE && getComputedStyle(atkE).display !== "none" && atkE.width && atkE.height){
        const ar = atkE.getBoundingClientRect(), br = bdE.getBoundingClientRect();
        atkNormalGapDev = (ar.bottom - br.bottom) * dpr;
        atkNormalAlign = Math.abs(atkNormalGapDev) <= 0.05;
        const expH = Math.round(cell * fieldRowsNow() * dpr);
        atkNormalH = Math.abs(atkE.height - expH) <= 1;
        try{
          const Wq = atkE.width, Hq = atkE.height;
          const dd = atkE.getContext("2d").getImageData(0, 0, Wq, Hq).data;
          const yb = Hq - Math.round(2 * cell * dpr);
          const at = function(y){
            const yy = Math.max(0, Math.min(Hq - 1, y));
            const ii = (yy * Wq + Math.floor(Wq / 2)) * 4;
            return dd[ii + 3];
          };
          /* 第一波（2 行）的顶边正好落在 2 格刻度：顶边那 1 行是波间 gap（透明），顶边下面一行是波本体 */
          atkNormalGrid = at(yb + 1) > 120 && at(yb) < 60;
        }catch(e){ atkNormalGrid = false; }
      }
      playerAtk = savedAtk; draw();
    }catch(e){}
    /* 暂停遮罩对齐「场地区域」（不是向上溢出的整块画布） */
    let ovAlignOuter = false, atkLeftOuter = false;
    try{
      const ovE = el("overlay"), boxE = fieldBoxFor("player"), atkE = el("atkBar");
      if(ovE && boxE){
        const wasHidden = ovE.classList.contains("hide");
        ovE.classList.remove("hide"); alignOverlayToField();
        const or = ovE.getBoundingClientRect(), br = boxE.getBoundingClientRect();
        ovAlignOuter = Math.abs((or.left - br.left) * dpr) <= 0.5 && Math.abs((or.top - br.top) * dpr) <= 0.5 &&
          Math.abs((or.width - br.width) * dpr) <= 0.5 && Math.abs((or.height - br.height) * dpr) <= 0.5;
        if(wasHidden) ovE.classList.add("hide");
      }
      if(atkE && boxE && getComputedStyle(atkE).display !== "none"){
        const ar = atkE.getBoundingClientRect(), br = boxE.getBoundingClientRect();
        atkLeftOuter = Math.abs((ar.left - el("boardWrap").getBoundingClientRect().left) * dpr + 2 * dpr) <= 1;
      }
    }catch(e){}
    /* ---------- 阶段 3：预留模式（overflowReserve=true，22 行单画布、不再向上溢出） ---------- */
    let rcbFound = false, reserveToggleOk = false, reserveSavedOk = false, reservePersistOk = false;
    let reservePersistOffOk = false;
    let reserveCell = -1, boardReserve = "?", reserveTotalRows = 0;
    let reservePxL = 0, reservePxR = 0, reserveUpZero = false;
    let reserveAtkAlign = false, reserveAtkH = false, reserveTintPx = 0, reserveTintOk = false;
    let reserveTintBotPx = 0, reserveTintBotOk = false;
    let reserveOvAlign = false, reserveAtkLeft = false, reserveAtkGapDev = 999;
    const rbox = el("inOverflowReserve");
    if(rbox){
      rcbFound = true;
      rbox.checked = true; rbox.dispatchEvent(new Event("change"));
      reserveCell = cellOf();
      boardReserve = sizeOf(el("board"));
      reservePxL = pxCount(el("board")); reservePxR = pxCount(el("botBoard"));
      const boardCvR = el("board");
      reserveTotalRows = boardCvR.height / cellDev;
      reserveUpZero = FIELD_UP_DEV.player === 0 && boardCvR.height === Math.round(cellDev * (VIS_ROWS + OVER_ROWS));
      clearBufferRows(); cur = null; BotField.cur = null;
      playerAtk = [1, 3]; botAtk = [];
      draw();
      const atkCvR = el("atkBar"), boxR = fieldBoxFor("player");
      if(atkCvR && boxR && getComputedStyle(atkCvR).display !== "none" && atkCvR.width){
        const ar = atkCvR.getBoundingClientRect(), brr = boxR.getBoundingClientRect();
        reserveAtkAlign = Math.abs((ar.bottom - brr.bottom) * dpr) <= 0.5;
        const expBarH = Math.round(cell * (VIS_ROWS + OVER_ROWS) * dpr);
        reserveAtkH = Math.abs(atkCvR.height - expBarH) <= 1;
      }
      /* 单块 22 行画布：生成区高亮直接从画布最上方开始、共 4 行；第 4.3 行处应已恢复底色 */
      const boardCvT = el("board");
      if(boardCvT && boardCvT.width && boardCvT.height){
        const d = boardCvT.getContext("2d").getImageData(0, 0, boardCvT.width, boardCvT.height).data;
        const Wt = boardCvT.width;
        const sx = Math.min(Wt - 1, Math.round(2.5 * cellDev));
        const at = function(row){
          const ii2 = (Math.round(row * cellDev) * Wt + sx) * 4;
          return { r: d[ii2], g: d[ii2 + 1], b: d[ii2 + 2] };
        };
        const cTop = at(0.3), cTint = at(2.0), cPlain = at(4.3);
        reserveTintPx = cTint.b;
        reserveTintOk = cTop.b > cTop.g && cTop.g > cTop.r + 3 && cTop.b > 25 &&
          cTint.b > cTint.g && cTint.g > cTint.r + 3 && cTint.b > 25 &&
          cPlain.g < 18;
      }
      if(botVisible && el("botBoard") && el("botBoard").width && el("botBoard").height){
        const bcvT = el("botBoard");
        const d = bcvT.getContext("2d").getImageData(0, 0, bcvT.width, bcvT.height).data;
        const Wt = bcvT.width;
        const sx = Math.min(Wt - 1, Math.round(2.5 * cellDev));
        const ii = (Math.round(2.0 * cellDev) * Wt + sx) * 4;
        const pr = d[ii], pg = d[ii + 1], pb = d[ii + 2];
        reserveTintBotPx = pr;
        reserveTintBotOk = pr > pg + 3 && pb > pg + 6 && pr > 15;
      }
      playerAtk = []; botAtk = [];
      draw();
      try{
        const ovE = el("overlay"), boxE = fieldBoxFor("player"), atkE = el("atkBar");
        if(ovE && boxE){
          const wasHidden = ovE.classList.contains("hide");
          ovE.classList.remove("hide"); alignOverlayToField();
          const or = ovE.getBoundingClientRect(), br = boxE.getBoundingClientRect();
          reserveOvAlign = Math.abs((or.left - br.left) * dpr) <= 0.5 && Math.abs((or.top - br.top) * dpr) <= 0.5 &&
            Math.abs((or.width - br.width) * dpr) <= 0.5 && Math.abs((or.height - br.height) * dpr) <= 0.5;
          if(wasHidden) ovE.classList.add("hide");
        }
        if(atkE && boxE && getComputedStyle(atkE).display !== "none"){
          const ar = atkE.getBoundingClientRect(), br = boxE.getBoundingClientRect();
          reserveAtkGapDev = (ar.bottom - br.bottom) * dpr;
          reserveAtkLeft = Math.abs((ar.left - el("boardWrap").getBoundingClientRect().left) * dpr + 2 * dpr) <= 1;
        }
      }catch(e){}
      try{
        const saved = JSON.parse(localStorage.getItem(STORE_TUNE) || "null");
        reserveSavedOk = !!saved && saved.overflowReserve === true;
      }catch(e){}
      try{ reservePersistOk = loadJSON(STORE_TUNE, DEFAULT_TUNE).overflowReserve === true; }catch(e){}
      const reserveCellOk = reserveCell > 0 && reserveCell <= mOff.cell;
      const rowsOk = Math.abs(reserveTotalRows - (VIS_ROWS + OVER_ROWS)) < 1e-6;
      rbox.checked = false; rbox.dispatchEvent(new Event("change"));
      const afterOffOk = sameMetrics(measure(), mOff);
      try{
        const raw = JSON.parse(localStorage.getItem(STORE_TUNE) || "null");
        reservePersistOffOk = !!raw && raw.overflowReserve === false;
      }catch(e){}
      reserveToggleOk = reserveCellOk && reserveUpZero && rowsOk && reservePxL > 0 && afterOffOk &&
        reserveAtkAlign && reserveAtkH && reserveTintOk && (!botVisible || (reservePxR > 0 && reserveTintBotOk));
    }
    /* ---------- 收尾：恢复默认设置，停在「单块绘制区 + 演示画面」方便截图 ---------- */
    tune.overflowView = true; tune.overflowReserve = false;
    saveTune();
    cur = { type: "T", rot: 0, x: 6, y: BUF - 1 };
    BotField.cur = { type: "L", rot: 0, x: 2, y: BUF - 1 };
    layout(); draw(); drawMini(true);
    const passAll =
      upOn > 0 && hOn === fieldHDev + upOn && emptyAboveL === 0 &&
      curAboveL > 0 && onAboveL > curAboveL &&
      (!botVisible || (curAboveR > 0 && onAboveR > curAboveR)) &&
      cbFound && toggleOk && savedOk && persistOk && persistOffOk &&
      atkNormalAlign && atkNormalH && atkNormalGrid &&
      ovAlignOuter && atkLeftOuter &&
      rcbFound && reserveToggleOk && reserveSavedOk && reservePersistOk && reservePersistOffOk &&
      reserveOvAlign && reserveAtkLeft;
    const txt =
      "OVF_MODE=DEFAULT_SINGLE_SURFACE" +
      " SURF_UP_ON=" + upOn + " SURF_H_ON=" + hOn + " FIELD_H=" + fieldHDev +
      " SURF_TOP=" + surfTop.toFixed(2) +
      " EMPTY_ABOVE_PX=" + emptyAboveL +
      " CUR_ABOVE_L=" + curAboveL + " CUR_ABOVE_R=" + curAboveR +
      " ON_ABOVE_L=" + onAboveL + " ON_ABOVE_R=" + onAboveR +
      " LAYOUT_SAME=" + (layoutSame ? 1 : 0) + " SURF_UP_OFF=" + FIELD_UP_DEV.player +
      " CELL=" + mOn.cell + " BOX_ON=" + mOn.box + " BOX_OFF=" + mOff.box +
      " TOGGLE=" + (toggleOk ? 1 : 0) + " SAVED=" + (savedOk ? 1 : 0) +
      " PERSIST=" + (persistOk && persistOffOk ? 1 : 0) +
      " ATK_NORMAL_ALIGN=" + (atkNormalAlign ? 1 : 0) + " ATK_NORMAL_H=" + (atkNormalH ? 1 : 0) +
      " ATK_NORMAL_GRID=" + (atkNormalGrid ? 1 : 0) + " ATK_NORMAL_GAP_DEV=" + atkNormalGapDev.toFixed(2) +
      " OV_MASK_ALIGN=" + (ovAlignOuter ? 1 : 0) + " ATK_LEFT_2PX=" + (atkLeftOuter ? 1 : 0) +
      " RESERVE_CELL=" + reserveCell + " BOARD_RESERVE=" + boardReserve +
      " RESERVE_ROWS=" + (Math.round(reserveTotalRows * 100) / 100) +
      " RESERVE_UP_ZERO=" + (reserveUpZero ? 1 : 0) +
      " PX_RESERVE_L=" + reservePxL + " PX_RESERVE_R=" + reservePxR +
      " RESERVE_ATK_ALIGN=" + (reserveAtkAlign ? 1 : 0) + " RESERVE_ATK_H=" + (reserveAtkH ? 1 : 0) +
      " RESERVE_TINT=" + (reserveTintOk ? 1 : 0) + " RESERVE_TINT_PX=" + reserveTintPx +
      " RESERVE_TINT_BOT=" + (botVisible ? (reserveTintBotOk ? 1 : 0) : "skip") + " RESERVE_TINT_BOT_PX=" + reserveTintBotPx +
      " RTOGGLE=" + (reserveToggleOk ? 1 : 0) + " RSAVED=" + (reserveSavedOk ? 1 : 0) +
      " RPERSIST=" + (reservePersistOk && reservePersistOffOk ? 1 : 0) +
      " OV_MASK_ALIGN_R=" + (reserveOvAlign ? 1 : 0) + " ATK_LEFT_2PX_R=" + (reserveAtkLeft ? 1 : 0) +
      " BOT_HIDDEN=" + (botVisible ? 0 : 1) +
      " CHECKS=" + rows.length + " FAILED=" + fails.length +
      (fails.length ? " FAILED_NAMES=" + fails.join(",") : "") +
      " RESULT=" + (passAll ? "PASS" : "FAIL");
    report(txt);
    restoreTune();
    // 额外调试信息（只写隐藏 div，不写 title）：窗口 / 舞台尺寸，方便对比不同 headless 模式的布局
    try{
      const st = document.querySelector(".stage");
      const tb = document.querySelector(".topbar");
      const dbg = "DBG window=" + window.innerWidth + "x" + window.innerHeight +
        " dpr=" + dpr + " stage=" + (st ? st.clientWidth + "x" + st.clientHeight : "?") +
        " topbar=" + (tb ? tb.offsetHeight : "?") +
        " pad=" + (function(){ const p = document.getElementById("pad"); return p ? getComputedStyle(p).display : "?"; })() +
        " wrap=" + (function(){ const w = el("boardWrap"); return w ? w.clientWidth + "x" + w.clientHeight : "?"; })();
      const d = document.getElementById("overflowautotest");
      if(d) d.setAttribute("data-debug", dbg);
      console.log(dbg, txt);
    }catch(e){}
  }
  function runOverflowShot(mode){
    const showTune = mode === "tune";
    const reserve = mode === "reserve";
    const on = mode === "on" || showTune || reserve;
    enterVersusDemo();
    tune.overflowView = mode !== "off";
    tune.overflowReserve = reserve;
    clearBufferRows();
    layout();
    if(on){
      fakeCells();
      /* 截图用：再放几层更高的缓冲方块，验证「一直画到屏幕最上方」不是被页面顶部布局截断 */
      (function(){
        const put = function(bd, r, c, t, id){ if(bd && bd[r]) bd[r][c] = { t: t, id: id }; };
        for(let r = 14; r < 19; r++){ put(board, r, 2, "I", 910001); put(BotField.board, r, 7, "L", 910002); }
      })();
      // 高位当前块：让「当前块也会画到场地上方」这件事在截图里看得见
      cur = { type: "T", rot: 0, x: 6, y: BUF - 1 };
      BotField.cur = { type: "L", rot: 0, x: 2, y: BUF - 1 };
    }else{
      // 空场景：当前块放在正常生成位（可见区内），缓冲行没有任何内容
      cur = { type: "T", rot: 0, x: 6, y: BUF };
      BotField.cur = null;
    }
    draw(); drawMini(true);
    if(showTune){
      try{
        syncTuneUI();
        openModal();
        const tab = document.querySelector('.tab[data-tab="tune"]');
        if(tab) tab.click();
        const field = el("inOverflowReserve") || el("inOverflow");
        if(field && field.parentNode && field.parentNode.scrollIntoView) field.parentNode.scrollIntoView({ block: "center" });
      }catch(e){}
    }
    try{ document.title = "OVERFLOW_SHOT=" + mode; }catch(e){}
  }
})();

/* SECTION: 设备像素对齐的测试 / 截图钩子
   只有网址 hash 带 #pixelautotest=1 时才执行，正常页面完全不跑：
     · 场地画布（#board / #botBoard）：board.width % COLS == 0、
       位图高 = 场地行数 + 场地上方空间 FIELD_UP_DEV（都是整数设备像素）、
       board.width / parseFloat(style.width) == dpr（误差 < 1e-6）、
       max-width / max-height 没有把画布二次收缩；
     · 单块绘制区几何：画布底边 / 左边贴场地盒子，盒子高 = 场地行数；
     · 设备像素吸附：画布 getBoundingClientRect().left/top × dpr 是整数（≤0.05 设备像素）；
     · 网格清晰度：空盘面扫一行 / 一列设备像素 → 每条网格线正好占 round(dpr) 列（行）设备像素、
       线内颜色纯一、左右（上下）相邻像素就是底色，没有抗锯齿灰边；
     · 场地上方：缓冲行方块 / 跨场地顶接缝的方块 / 垃圾抬升预览的超屏部分 / 生成位 ❌
       都画在同一块画布上，列坐标与场地逐设备像素对齐。
   结果写进 document.title 与隐藏 div#pixelautotest（RESULT=PASS/FAIL），
   页面最后停在「对战 + 缓冲行 + 垃圾预览」的演示画面上，便于截图做像素分析。 */
(function pixelAlignTestHooks(){
  let hash = "";
  try{ hash = String(location.hash || ""); }catch(e){ return; }
  const autoM = /(?:^|[#&])pixelautotest=([^&]*)/.exec(hash);
  if(!autoM || autoM[1] !== "1") return;
  setTimeout(function(){
    try{ runPixelAutoTest(); }
    catch(e){
      try{ document.title = "PIXEL_TEST_ERROR=" + String((e && e.message) || e); }catch(_){}
    }
  }, 300);

  const rows = [], fails = [];
  function chk(name, ok, detail){
    rows.push(name + "=" + (ok ? 1 : 0) + (detail !== undefined && detail !== "" ? "(" + detail + ")" : ""));
    if(!ok) fails.push(name);
  }
  function report(text){
    try{ document.title = text; }catch(e){}
    let d = document.getElementById("pixelautotest");
    if(!d){ d = document.createElement("div"); d.id = "pixelautotest"; d.style.display = "none"; document.body.appendChild(d); }
    d.textContent = text;
    return d;
  }
  function near(v, target, tol){ return Math.abs(v - target) <= tol; }
  function wrapVisible(side){
    const w = document.getElementById(side === "bot" ? "botWrap" : "boardWrap");
    return !!w && getComputedStyle(w).display !== "none";
  }
  function boardCvOf(side){ return document.getElementById(side === "bot" ? "botBoard" : "board"); }
  function ovOutOf(side){ return document.getElementById(side === "bot" ? "overflowOutBot" : "overflowOut"); }
  function gpTopOf(side){ return document.getElementById(side === "bot" ? "gpTopOverlayBot" : "gpTopOverlay"); }
  /* 一次读整张画布的 RGBA（getImageData 比逐像素反复取快） */
  function pixelsOf(cv){
    if(!cv || !cv.width || !cv.height) return null;
    return { W: cv.width, H: cv.height, d: cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data };
  }
  function pxAt(p, x, y){
    if(!p || x < 0 || y < 0 || x >= p.W || y >= p.H) return null;
    const i = (y * p.W + x) * 4;
    return [p.d[i], p.d[i + 1], p.d[i + 2], p.d[i + 3]];
  }
  /* 主场地像素：可见区（不透明）里的「非底色」连续段 */
  function scanRuns(cv, y, opts){
    const p = pixelsOf(cv); if(!p) return null;
    const W = p.W;
    const bg = pxAt(p, 0, y).slice(0, 3);
    const runs = [];
    let x = 0;
    while(x < W){
      const q = pxAt(p, x, y);
      const isBg = q[0] === bg[0] && q[1] === bg[1] && q[2] === bg[2];
      if(isBg){ x++; continue; }
      const col = [q[0], q[1], q[2]];
      let w = 1;
      while(x + w < W){
        const q2 = pxAt(p, x + w, y);
        if(!(q2[0] === col[0] && q2[1] === col[1] && q2[2] === col[2])) break;
        w++;
      }
      runs.push({ x: x, w: w, color: col });
      x += w;
    }
    return { bg: bg, runs: runs, W: W };
  }
  /* 顶部 overlay（透明画布）里「不透明像素」的连续段 */
  function scanAlphaRuns(cv, y){
    const p = pixelsOf(cv); if(!p) return null;
    const W = p.W, runs = [];
    let x = 0;
    while(x < W){
      const q = pxAt(p, x, y);
      if(q[3] < 64){ x++; continue; }
      const col = [q[0], q[1], q[2], q[3]];
      let w = 1;
      while(x + w < W){
        const q2 = pxAt(p, x + w, y);
        if(q2[3] !== col[3] || q2[0] !== col[0] || q2[1] !== col[1] || q2[2] !== col[2]) break;
        w++;
      }
      runs.push({ x: x, w: w, color: col });
      x += w;
    }
    return { runs: runs, W: W };
  }
  /* 指定矩形内「强红」像素数量（❌ 用） */
  function redPixelsInRect(p, x0, y0, w, h){
    if(!p) return -1;
    const xa = Math.max(0, x0), xb = Math.min(p.W, x0 + w);
    const ya = Math.max(0, y0), yb = Math.min(p.H, y0 + h);
    if(xb <= xa || yb <= ya) return 0;
    let n = 0;
    for(let y = ya; y < yb; y++){
      for(let x = xa; x < xb; x++){
        const i = (y * p.W + x) * 4;
        if(p.d[i + 3] < 64) continue;
        const r = p.d[i], g = p.d[i + 1], b = p.d[i + 2];
        if(r > 200 && (r - g) > 100 && (r - b) > 90) n++;
      }
    }
    return n;
  }
  /* 强红像素的包围盒与颜色集合（overlay） */
  function redInfo(cv){
    const p = pixelsOf(cv);
    if(!p) return null;
    let n = 0, minX = p.W, maxX = -1, minY = p.H, maxY = -1;
    const colors = {};
    for(let y = 0; y < p.H; y++){
      for(let x = 0; x < p.W; x++){
        const i = (y * p.W + x) * 4;
        if(p.d[i + 3] < 64) continue;
        const r = p.d[i], g = p.d[i + 1], b = p.d[i + 2];
        if(r > 200 && (r - g) > 100 && (r - b) > 90){
          n++;
          if(x < minX) minX = x; if(x > maxX) maxX = x;
          if(y < minY) minY = y; if(y > maxY) maxY = y;
          colors[r + "," + g + "," + b] = 1;
        }
      }
    }
    return { n: n, minX: minX, maxX: maxX, minY: minY, maxY: maxY, colors: Object.keys(colors) };
  }
  function lineInfo(cv, wantRed){
    const p = pixelsOf(cv);
    if(!p) return null;
    const tr = wantRed ? 235 : 128, tg = wantRed ? 70 : 132, tb = wantRed ? 90 : 140;
    let n = 0, minX = p.W, maxX = -1;
    const colors = {};
    for(let y = 0; y < p.H; y++){
      for(let x = 0; x < p.W; x++){
        const i = (y * p.W + x) * 4;
        if(p.d[i + 3] < 64) continue;
        const r = p.d[i], g = p.d[i + 1], b = p.d[i + 2];
        if(Math.abs(r - tr) <= 3 && Math.abs(g - tg) <= 3 && Math.abs(b - tb) <= 3){
          n++; if(x < minX) minX = x; if(x > maxX) maxX = x;
          colors[r + "," + g + "," + b] = 1;
        }
      }
    }
    return { n: n, minX: minX, maxX: maxX, colors: Object.keys(colors) };
  }
  function blank(bd){
    if(!bd) return;
    for(let r = 0; r < TOT; r++){ const row = bd[r]; if(!row) continue; for(let c = 0; c < COLS; c++) row[c] = 0; }
  }
  function put(bd, r, c, t, id){ if(bd && bd[r] && c >= 0 && c < COLS) bd[r][c] = { t: t, id: id }; }

  function runPixelAutoTest(){
    const rawTuneBefore = (function(){ try{ return localStorage.getItem(STORE_TUNE); }catch(e){ return null; } })();
    const snap = {
      mode: tune.mode, running: running,
      ov: tune.overflowView, reserve: tune.overflowReserve, gp: tune.garbagePreview, bw: tune.blockWarn,
      skin: tune.skin, seams: tune.pieceSeams,
      board: board.map(function(r){ return r.slice(); }),
      botBoard: (BotField.board ? BotField.board.map(function(r){ return r.slice(); }) : null),
      cur: cur, botCur: BotField.cur,
      playerAtk: playerAtk.slice(), botAtk: botAtk.slice(),
      pg: playerGarbagePending, bg: botGarbagePending, bf: backfirePending,
      hold: holdType, canHold: canHold, botHold: BotField.hold, botCanHold: BotField.canHold,
      queue: queue.slice(), queueEnd: queueEnd.slice(),
      botQueue: BotField.queue.slice(), botQueueEnd: BotField.queueEnd.slice()
    };
    const restore = function(){
      try{
        if(rawTuneBefore === null) localStorage.removeItem(STORE_TUNE);
        else localStorage.setItem(STORE_TUNE, rawTuneBefore);
      }catch(e){}
      tune.mode = snap.mode; tune.overflowView = snap.ov; tune.overflowReserve = snap.reserve;
      tune.garbagePreview = snap.gp; tune.blockWarn = snap.bw; tune.skin = snap.skin; tune.pieceSeams = snap.seams;
      board = snap.board.map(function(r){ return r.slice(); });
      if(snap.botBoard) BotField.board = snap.botBoard.map(function(r){ return r.slice(); });
      cur = snap.cur; BotField.cur = snap.botCur;
      playerAtk = snap.playerAtk.slice(); botAtk = snap.botAtk.slice();
      playerGarbagePending = snap.pg; botGarbagePending = snap.bg; backfirePending = snap.bf;
      holdType = snap.hold; canHold = snap.canHold; BotField.hold = snap.botHold; BotField.canHold = snap.botCanHold;
      queue = snap.queue.slice(); queueEnd = snap.queueEnd.slice();
      BotField.queue = snap.botQueue.slice(); BotField.queueEnd = snap.botQueueEnd.slice();
      running = snap.running;
      try{ refreshModeButtons(); layout(); }catch(e){}
      try{ draw(); drawMini(true); }catch(e){}
    };
    const enterVersus = function(){
      running = false; paused = false; over = false;
      tune.mode = "versus";
      try{ refreshModeButtons(); }catch(e){}
      if(!BotField.board || !BotField.board.length) BotField.reset();
      layout();
      const ov = el("overlay"); if(ov) ov.classList.add("hide");
    };
    let dprNow = 1, cellDevNow = 0, boardW = 0, boardH = 0, surfaceUp = 0, fieldHDev = 0;
    let playerSnap = null, gridLw = 1, gridHalf = 0;
    let surfBottomGap = 999, surfLeftGap = 999, abvColX = -1, seamPx = 0, gpLineY = -1, gpLinePx = 0;
    let xCellsOk = 0, xCellsTotal = 0;
    try{
      enterVersus();
      dprNow = dpr;
      /* ---------- 1) 场地画布：整数设备像素 + DPR 校验 + 无 max 收缩 ----------
         画布 = 场地（20.5 行）+ 场地上方空间（FIELD_UP_DEV），底边仍是场地底边。 */
      for(const side of ["player", "bot"]){
        const tag = side === "bot" ? "BOT" : "PLAYER";
        if(side === "bot" && !wrapVisible("bot")){
          chk("BOT_BOARD_SKIPPED", true, "bot wrap hidden (narrow layout)");
          continue;
        }
        const cv = boardCvOf(side);
        const rect = cv.getBoundingClientRect();
        const cs = getComputedStyle(cv);
        const styleW = parseFloat(cv.style.width), styleH = parseFloat(cv.style.height);
        const wDev = cv.width, hDev = cv.height;
        const cellDevNow2 = wDev / COLS;
        const upDev = FIELD_UP_DEV[side];
        const expH = cellDevNow2 * fieldRowsNow() + upDev;
        chk(tag + "_W_MOD_COLS", Number.isInteger(wDev) && wDev % COLS === 0,
          "w=" + wDev + " cellDev=" + cellDevNow2);
        chk(tag + "_H_INT_ROWS", Number.isInteger(hDev) && hDev === expH,
          "h=" + hDev + " exp=" + expH + " up=" + upDev);
        chk(tag + "_CELL_EVEN", cellDevNow2 % 2 === 0, "cellDev=" + cellDevNow2);
        chk(tag + "_DPR_EXACT", near(wDev / styleW, dpr, 1e-6) && near(hDev / styleH, dpr, 1e-6),
          "ratioW=" + (wDev / styleW) + " ratioH=" + (hDev / styleH) + " dpr=" + dpr);
        chk(tag + "_NO_MAX_SHRINK", cs.maxWidth === "none" && cs.maxHeight === "none" &&
          near(rect.width, styleW, 0.05) && near(rect.height, styleH, 0.05),
          "maxW=" + cs.maxWidth + " rectW=" + rect.width + " styleW=" + styleW);
        const leftDev = rect.left * dpr, topDev = rect.top * dpr;
        chk(tag + "_SNAP_INT", near(leftDev, Math.round(leftDev), 0.05) && near(topDev, Math.round(topDev), 0.05),
          "leftDev=" + leftDev.toFixed(3) + " topDev=" + topDev.toFixed(3));
        chk(tag + "_DEV_SIZE", near(rect.width * dpr, wDev, 0.5) && near(rect.height * dpr, hDev, 0.5),
          "rectDev=" + (rect.width * dpr).toFixed(3) + "x" + (rect.height * dpr).toFixed(3) + " bmp=" + wDev + "x" + hDev);
        /* 单块绘制区几何：画布底边 / 左边贴场地盒子；盒子高 = 场地行数 */
        const box = fieldBoxFor(side);
        if(box){
          const br = box.getBoundingClientRect();
          const bottomGap = (rect.bottom - br.bottom) * dpr;
          const leftGap = (rect.left - br.left) * dpr;
          chk(tag + "_SURFACE_ANCHOR", Math.abs(bottomGap) <= 0.5 && Math.abs(leftGap) <= 0.5 &&
            near(br.height * dpr, cellDevNow2 * fieldRowsNow(), 0.5),
            "bottomGap=" + bottomGap.toFixed(3) + " leftGap=" + leftGap.toFixed(3) +
            " boxH=" + (br.height * dpr).toFixed(2) + " exp=" + (cellDevNow2 * fieldRowsNow()));
        }
        if(side === "player"){
          boardW = wDev; boardH = hDev; cellDevNow = cellDevNow2; surfaceUp = upDev;
          fieldHDev = cellDevNow2 * fieldRowsNow();
          playerSnap = { left: rect.left, top: rect.top, w: rect.width, h: rect.height };
        }
      }
      gridLw = Math.max(1, Math.round(dpr));
      gridHalf = gridLw >> 1;
      /* 吸附实现方式校验：position:relative 亚像素偏移（不走合成层） */
      {
        const pw = document.getElementById("boardWrap"), bw2 = document.getElementById("botWrap");
        const pt = pw ? getComputedStyle(pw).transform : "?";
        const bt = bw2 ? getComputedStyle(bw2).transform : "?";
        const shakeOff = !(Math.abs(shakeX) > 0.12 || Math.abs(shakeY) > 0.12);
        chk("NO_COMPOSITE_TRANSFORM", shakeOff && (pt === "none" || pt === "") && (bt === "none" || bt === ""),
          "playerTransform=" + pt + " botTransform=" + bt);
        const pwL = pw ? parseFloat(pw.style.left || "0") : 0, pwT = pw ? parseFloat(pw.style.top || "0") : 0;
        const bwL = bw2 ? parseFloat(bw2.style.left || "0") : 0, bwT = bw2 ? parseFloat(bw2.style.top || "0") : 0;
        chk("SNAP_REL_APPLIED",
          near(pwL, FIELD_SNAP.player.x, 0.02) && near(pwT, FIELD_SNAP.player.y, 0.02) &&
          near(bwL, FIELD_SNAP.bot.x, 0.02) && near(bwT, FIELD_SNAP.bot.y, 0.02),
          "playerPx=" + FIELD_SNAP.player.x.toFixed(4) + "," + FIELD_SNAP.player.y.toFixed(4) +
          " botPx=" + FIELD_SNAP.bot.x.toFixed(4) + "," + FIELD_SNAP.bot.y.toFixed(4));
      }
      /* ---------- 2) 网格清晰度：空盘面（flat 皮肤、关接缝）扫一行 / 一列 ---------- */
      tune.skin = "flat"; tune.pieceSeams = false;
      tune.garbagePreview = false; tune.blockWarn = false;
      tune.overflowView = true; tune.overflowReserve = false;
      blank(board); blank(BotField.board);
      cur = null; BotField.cur = null;
      layout(); draw();
      {
        const cv = boardCvOf("player");
        const W = cv.width, H = cv.height;
        const up = FIELD_UP_DEV.player;
        const line = scanRuns(cv, H - 1);
        let runsOk = line && line.runs.length === COLS - 1;
        let detail = "runs=" + (line ? line.runs.length : "?") + " lw=" + gridLw;
        if(runsOk){
          for(let i = 0; i < line.runs.length; i++){
            const r = line.runs[i];
            const expX = (i + 1) * cellDevNow - gridHalf;
            if(r.x !== expX || r.w !== gridLw){ runsOk = false; detail += " bad[" + i + "]=" + r.x + "/" + r.w + " exp=" + expX + "/" + gridLw; break; }
          }
        }else if(line){
          detail += " [" + line.runs.slice(0, 3).map(function(r){ return r.x + ":" + r.w; }).join(",") + "]";
        }
        chk("GRID_V_CRISP", !!runsOk, detail);
        /* 横线：从高亮区以下开始扫 x=0 列（空盘面没有竖线经过 x=0）；坐标都要加场地顶偏移 up */
        const p = pixelsOf(cv);
        const tintH = px(TOP_TINT * cell);
        const colRuns = [];
        const scanY = up + tintH + gridLw;
        const rStart = Math.ceil(19.5 + (scanY - up + gridHalf) / cellDevNow);
        let y = scanY;
        const bg = pxAt(p, 0, H - 1);
        while(y < H){
          const q = pxAt(p, 0, y);
          const isBg = q[0] === bg[0] && q[1] === bg[1] && q[2] === bg[2];
          if(isBg){ y++; continue; }
          const col = [q[0], q[1], q[2]];
          let h2 = 1;
          while(y + h2 < H){
            const q2 = pxAt(p, 0, y + h2);
            if(!(q2[0] === col[0] && q2[1] === col[1] && q2[2] === col[2])) break;
            h2++;
          }
          colRuns.push({ y: y, h: h2, color: col });
          y += h2;
        }
        let hOk = colRuns.length === (TOT - rStart);
        let hDetail = "runs=" + colRuns.length + "/" + (TOT - rStart);
        for(const r of colRuns){
          const rr = Math.round((r.y - up + gridHalf) / cellDevNow + 19.5);
          const expY = up + (rr - FIELD_TOP_ROW) * cellDevNow - gridHalf;
          if(r.h !== gridLw || r.y !== expY){ hOk = false; hDetail += " bad=" + r.y + "/" + r.h + " exp=" + expY + "/" + gridLw; break; }
        }
        chk("GRID_H_CRISP", hOk, hDetail);
        /* 方块边缘：场地底部一行放一块 → 左/右边缘正好在 c*cellDev、（c+1)*cellDev-1 */
        put(board, TOT - 1, 3, "I", 970001);
        draw();
        const line2 = scanRuns(cv, H - 1);
        const cellRuns = line2 ? line2.runs.filter(function(r){ return r.color[0] === 46 && r.color[1] === 230 && r.color[2] === 246; }) : [];
        const blockRun = cellRuns.length === 1 ? cellRuns[0] : null;
        chk("BLOCK_EDGE_DEV", !!blockRun && blockRun.x === 3 * cellDevNow && blockRun.w === cellDevNow,
          blockRun ? ("x=" + blockRun.x + " w=" + blockRun.w + " exp=" + (3 * cellDevNow) + "/" + cellDevNow) : "not found");
        blank(board); draw();
      }
      /* ---------- 3) 单块绘制区：场地顶上方的方块 / 跨接缝方块 ---------- */
      {
        blank(board); blank(BotField.board);
        /* 行 18（完全在场地顶上方）+ 行 19（场地顶部半格）+ 行 19 邻列，用青色避免红色统计干扰 */
        put(board, 18, 2, "I", 971001);
        put(BotField.board, 18, 6, "L", 971002);
        put(board, 19, 6, "I", 971003);
        cur = null; BotField.cur = null;
        draw();
        const cv = boardCvOf("player");
        const up = FIELD_UP_DEV.player;
        /* 场地盒子底边 / 左边对齐（同一块画布向上溢出，但底边仍贴场地底边） */
        const box = fieldBoxFor("player");
        if(box){
          const br = box.getBoundingClientRect(), cr = cv.getBoundingClientRect();
          surfBottomGap = (cr.bottom - br.bottom) * dpr;
          surfLeftGap = (cr.left - br.left) * dpr;
        }
        chk("SURFACE_ALIGN", Math.abs(surfBottomGap) <= 0.5 && Math.abs(surfLeftGap) <= 0.5,
          "bottomGap=" + surfBottomGap.toFixed(3) + " leftGap=" + surfLeftGap.toFixed(3));
        /* 行 18 的方块：在场地顶上方、同一列（scan 一行找青色方块） */
        const row18Mid = up + Math.round((18 - FIELD_TOP_ROW) * cellDevNow + cellDevNow / 2);
        const run18 = scanRuns(cv, row18Mid);
        const blk18 = run18 ? run18.runs.filter(function(r){ return r.color[0] === 46 && r.color[1] === 230 && r.color[2] === 246; })[0] : null;
        abvColX = blk18 ? blk18.x : -1;
        chk("SURFACE_ABOVE_BLOCK", !!blk18 && blk18.x === 2 * cellDevNow && blk18.w === cellDevNow,
          "x=" + abvColX + " w=" + (blk18 ? blk18.w : -1) + " expX=" + (2 * cellDevNow) + " y=" + row18Mid + " up=" + up);
        /* 跨场地顶接缝：行 19 的方块在 y=up-1 与 y=up+1 都是青色（同一块画布连续绘制） */
        const sx = 6 * cellDevNow + Math.floor(cellDevNow / 2);
        const p = pixelsOf(cv);
        const qA = pxAt(p, sx, Math.max(0, up - 2)), qB = pxAt(p, sx, Math.min(cv.height - 1, up + 2));
        const isCyan = function(q){ return q && q[3] > 200 && q[0] === 46 && q[1] === 230 && q[2] === 246; };
        seamPx = (isCyan(qA) ? 1 : 0) + (isCyan(qB) ? 1 : 0);
        chk("SURFACE_SEAM_CONTINUOUS", isCyan(qA) && isCyan(qB),
          "above=" + JSON.stringify(qA) + " below=" + JSON.stringify(qB) + " seamY=" + up);
        blank(board); blank(BotField.board);
      }
      /* ---------- 4) 垃圾行抬升预览：超屏部分也画在同一块画布上 ---------- */
      {
        blank(board); blank(BotField.board);
        for(let r = 20; r < TOT; r++) put(board, r, 0, "J", 972000 + r);   // col0 高 20 → h+G=22 > 20.5
        playerAtk = [2]; botAtk = []; playerGarbagePending = 0; backfirePending = 0;
        cur = null; BotField.cur = null; clutchPending = false;
        tune.garbagePreview = true; tune.blockWarn = false; tune.overflowView = true;
        layout(); draw();
        const cv = boardCvOf("player");
        const up = FIELD_UP_DEV.player;
        const p = pixelsOf(cv);
        /* col0 的线 y = (VIS_ROWS-20-2)*cell = -1.5 格 → 画布 y = up - 1.5*cellDev（减半线宽） */
        gpLineY = up + Math.round(-1.5 * cellDevNow) - gridHalf;
        gpLinePx = 0;
        for(let x = 0; x < cellDevNow; x++){
          const q = pxAt(p, x, gpLineY);
          if(q && q[3] > 64 && Math.abs(q[0] - 128) <= 3 && Math.abs(q[1] - 132) <= 3 && Math.abs(q[2] - 140) <= 3) gpLinePx++;
        }
        chk("GP_SURFACE_ABOVE_LINE", gpLinePx > 0 && gpLineY >= 0 && gpLineY < up,
          "px=" + gpLinePx + " y=" + gpLineY + " up=" + up);
        blank(board); playerAtk = [];
      }
      /* ---------- 5) 生成位 ❌：超屏部分也画在同一块画布上 ---------- */
      {
        blank(board); blank(BotField.board);
        put(board, 20, 4, "J", 973001);            // 只挡 T 的标准生成位 → spawn 抬到 BUF-2
        cur = null; BotField.cur = null; clutchPending = false;
        queue = ["T", "J", "L", "O", "S"]; queueEnd = [false, false, false, false, true];
        tune.garbagePreview = false; tune.blockWarn = true; tune.overflowView = true;
        playerAtk = [];
        layout(); draw();
        const cv = boardCvOf("player");
        const up = FIELD_UP_DEV.player;
        const dbg = window.__blockWarn ? window.__blockWarn("player") : null;
        const pred = bwPredictSpawnSpot("player");
        const p = pixelsOf(cv);
        for(const q of pred.cells){
          if(q.r >= BUF) continue;               // 只看超屏部分（应全部在场地顶上方）
          const x0 = q.c * cellDevNow, y0 = up + (q.r - FIELD_TOP_ROW) * cellDevNow;
          const n = redPixelsInRect(p, x0, y0, cellDevNow, cellDevNow);
          if(n > 0) xCellsOk++;
          xCellsTotal++;
        }
        chk("X_SURFACE_ABOVE_CELLS", !!dbg && dbg.danger === true && xCellsTotal > 0 && xCellsOk === xCellsTotal,
          "ok=" + xCellsOk + "/" + xCellsTotal);
        playerAtk = []; tune.blockWarn = false;
      }
    }finally{
      restore();
    }
    /* ---------- 收尾：布置「对战 + 缓冲行 + 垃圾预览」演示画面（截图用），再写报告 ---------- */
    (function pixelDemoScene(){
      try{
        tune.mode = "versus"; running = false; paused = false; over = false;
        refreshModeButtons();
        hideOverlay();
        if(!BotField.board || !BotField.board.length) BotField.reset();
        tune.overflowView = true; tune.overflowReserve = false;
        tune.garbagePreview = true; tune.blockWarn = true; tune.skin = "flat"; tune.pieceSeams = true;
        blank(board); blank(BotField.board);
        const put2 = function(bd, r, c, t, id){ if(bd && bd[r]) bd[r][c] = { t: t, id: id }; };
        put2(board, 19, 0, "I", 980001); put2(board, 19, 1, "I", 980001);
        put2(board, 19, 8, "L", 980002); put2(board, 19, 4, "G", 980003);
        put2(BotField.board, 19, 9, "J", 980011); put2(BotField.board, 19, 8, "J", 980011);
        for(let r = 14; r < 19; r++){ put2(board, r, 2, "I", 980004); put2(BotField.board, r, 7, "L", 980012); }
        for(let c = 0; c < COLS; c++){
          if(c === 4) continue;
          put2(board, TOT - 1, c, ["I","J","L","O","S","T","Z"][c % 7], 981000 + c);
        }
        for(let c = 0; c < COLS; c++) put2(BotField.board, TOT - 1, c, ["S","T","Z","I","J","L","O"][c % 7], 982000 + c);
        cur = { type: "T", rot: 0, x: 6, y: BUF - 1 };
        BotField.cur = { type: "L", rot: 0, x: 2, y: BUF - 1 };
        for(let r = 20; r < TOT; r++) put2(board, r, 0, "J", 983000 + r);
        playerAtk = [1]; botAtk = [2];
        playerGarbagePending = 0; botGarbagePending = 0; backfirePending = 0;
        layout(); drawMini(true); draw();
      }catch(e){}
    })();
    const pass = fails.length === 0;
    const txt = "PIXEL_MODE=DEVICE_EXACT_SINGLE_SURFACE DPR=" + dprNow + " CELL_DEV=" + cellDevNow +
      " BOARD_DEV=" + boardW + "x" + boardH + " FIELD_DEV=" + fieldHDev + " SURF_UP=" + surfaceUp +
      " STYLE_CSS=" + (playerSnap ? (playerSnap.w + "x" + playerSnap.h) : "?") +
      " GRID_LW=" + gridLw +
      " SNAP_PX=" + FIELD_SNAP.player.x.toFixed(4) + "," + FIELD_SNAP.player.y.toFixed(4) +
      " SNAP_LEFT_DEV=" + (playerSnap ? (playerSnap.left * dprNow).toFixed(2) : "?") +
      " SNAP_TOP_DEV=" + (playerSnap ? (playerSnap.top * dprNow).toFixed(2) : "?") +
      " SURF_BOTTOM_GAP_DEV=" + (surfBottomGap === 999 ? "?" : surfBottomGap.toFixed(2)) +
      " SURF_LEFT_GAP_DEV=" + (surfLeftGap === 999 ? "?" : surfLeftGap.toFixed(2)) +
      " ABOVE_COL_X=" + abvColX + " SEAM_PX=" + seamPx +
      " GP_LINE_Y=" + gpLineY + " GP_LINE_PX=" + gpLinePx +
      " X_CELLS=" + xCellsOk + "/" + xCellsTotal +
      " CHECKS=" + rows.length + " FAILED=" + fails.length +
      (fails.length ? " FAILED_NAMES=" + fails.join(",") : "") +
      " RESULT=" + (pass ? "PASS" : "FAIL");
    const d = report(txt);
    try{ d.setAttribute("data-debug", JSON.stringify({ checks: rows, dpr: dprNow, cellDev: cellDevNow, board: [boardW, boardH], up: surfaceUp })); }catch(e){}
    try{ console.log("PIXEL_TEST", JSON.stringify({ rows: rows, fails: fails, dpr: dprNow, cellDev: cellDevNow })); }catch(e){}
  }

})();

/* SECTION: 垃圾行抬升预览的测试 / 截图钩子
   只有网址 hash 带对应参数时才执行，正常页面完全不跑（不产生任何额外绘制 / 定时器）：
     #garbageautotest=1  自动验证（结果写进 document.title 与隐藏 div#garbageautotest，RESULT=PASS/FAIL）：
                          · 平坦墙 h=2 + G=2 → 主场地一条灰虚线；抽样列 y = (VIS_ROWS-h-G)*cell；
                            统计水平线竖向覆盖行数 LINE_ROWS（1 CSS px + 半像素对齐 → dpr=1 时 1~2 行）；
                          · 高堆 h+G>VIS_ROWS → 模型返回真实负 y（不再 clamp 到 0），整条线变警示红，
                            超屏部分画在专用顶部 overlay（#gpTopOverlay）上；主场地该列顶部不再有
                            clamp 到 y=0 的线；
                          · 平坦场景 overlay 隐藏；没有待受攻击不画；
                          · tune.garbagePreview=false 不画；真实复选框 change 即时生效 + 存档回读；
                          · 旧存档缺键 → 视为开；backfirePending / playerGarbagePending 也能预览；
                          · 右场地（BOT）同样预览，清空后不画。
     #garbageshot=on|off|empty|high|tune
                         截图用（切人机对战、关开局遮罩、冻结游戏逻辑，不写存档）：
                          on    = 两侧都有待受攻击 → 两条细灰虚线；
                          off   = 同一场景但 tune.garbagePreview=false → 没有虚线；
                          empty = 无待受攻击 + 开关开启 → 没有虚线（回归对比用）；
                          high  = 左右两侧高堆，h+G>VIS_ROWS → 超屏部分出现在顶部 overlay 上（警示红）；
                          tune  = 打开设置弹窗并滚到「垃圾行抬升预览」一行。
   注意：autotest 会真实触发复选框 change（→ saveTune），先备份用户存档、跑完原样恢复。
   截图 / 像素分析里临时关闭 tune.blockWarn，避免 ❌ 的红色混进虚线像素统计。 */
(function garbageTestHooks(){
  let hash = "";
  try{ hash = String(location.hash || ""); }catch(e){ return; }
  if(!hash) return;
  const autoM = /(?:^|[#&])garbageautotest=([^&]*)/.exec(hash);
  const shotM = /(?:^|[#&])garbageshot=(on|off|empty|high|tune)(?:&|$)/.exec(hash);
  const auto = !!(autoM && autoM[1] === "1");
  if(!auto && !shotM) return;
  setTimeout(function(){
    try{
      if(auto) runGarbageAutoTest();
      else runGarbageShot(shotM[1]);
    }catch(e){
      try{ document.title = "GARBAGE_TEST_ERROR=" + String((e && e.message) || e); }catch(_){}
    }
  }, 260);

  function gpTopEl(side){ return document.getElementById(side === "bot" ? "gpTopOverlayBot" : "gpTopOverlay"); }
  function gpTopShown(side){
    const cv = gpTopEl(side);
    return !!(cv && cv.style.display !== "none" && cv.width > 0 && cv.height > 0);
  }
  /* 像素分析：一次读全画布，按颜色分成「虚线（灰/旧黄）」/「警示红」并统计每列平均 y。
     raw=true 用于顶部 overlay（透明画布，getImageData 返回未预乘的原始颜色）；
     raw=false 用于主场地（不透明深色底，虚线与底混合后是灰色）。 */
  function gpAnalyze(cv, raw){
    const out = { yellow: 0, gray: 0, red: 0, yellowAvgY: new Array(COLS).fill(-1), redMinY: -1, rows: [], rowSegs: 0, colors: {}, err: "" };
    try{
      if(!cv || !cv.width || !cv.height){ out.err = "no-canvas"; return out; }
      const W = cv.width, H = cv.height;
      const d = cv.getContext("2d").getImageData(0, 0, W, H).data;
      const sum = new Array(COLS).fill(0), cnt = new Array(COLS).fill(0);
      const colW = Math.max(1, cell * dpr);
      const pad = Math.max(2, Math.round(2 * dpr));
      const hit = {};
      for(let y=0;y<H;y++){
        for(let x=0;x<W;x++){
          const i = (y * W + x) * 4;
          const a = d[i + 3];
          if(a < 40) continue;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          let isGray, isRed;
          if(raw){
            isGray = Math.abs(r - 128) <= 40 && Math.abs(g - 132) <= 40 && Math.abs(b - 140) <= 40;
            isRed = r > 180 && (r - g) > 70 && (r - b) > 45;
          }else{
            /* 主场地里的「垃圾预览虚线」是 OPAQUE 的 rgb(128,132,140)（fillRect 实心，无混合）。
               网格线现在是 rgba(120,140,200,.10) 的实心 1 设备像素线，在 BOT 粉色 tint 区里
               交叉点会到 (46,41,65) 这种偏红灰；所以下限提到 r≥90，避免把网格交叉点误判成虚线。 */
            isGray = r >= 90 && r < 210 && b < 210 && Math.abs(r - g) <= 24 && Math.abs(g - b) <= 32;
            isRed = (r > 90 && (r - g) > 45 && (r - b) > 30 && b < 160) ||
                    (r > 180 && (r - g) > 90 && (r - b) > 60 && b >= 60);
          }
          if(!isGray && !isRed) continue;
          hit[y] = 1;
          if(isGray){
            out.yellow++; out.gray++;
            const key = r + "," + g + "," + b;
            if(!out.colors[key]) out.colors[key] = 1;
            const col = Math.min(COLS - 1, Math.floor(x / colW));
            const x0 = col * colW + pad, x1 = (col + 1) * colW - pad;
            if(x >= x0 && x < x1){ sum[col] += y; cnt[col]++; }
          }else{
            out.red++; if(out.redMinY < 0 || y < out.redMinY) out.redMinY = y;
          }
        }
      }
      for(let c=0;c<COLS;c++) out.yellowAvgY[c] = cnt[c] ? (sum[c] / cnt[c]) : -1;
      const rr = [];
      for(const k in hit) rr.push(parseInt(k, 10));
      rr.sort(function(a, b){ return a - b; });
      out.rows = rr;
      let segs = 0, prev = -999;
      for(let i=0;i<rr.length;i++){ if(rr[i] !== prev + 1) segs++; prev = rr[i]; }
      out.rowSegs = segs;
    }catch(e){ out.err = String((e && e.message) || e); }
    return out;
  }
  /* 指定矩形内匹配「虚线 / 警示红」的像素数（用于断言主场地顶部没有 clamp 残留 / overlay 上有像素） */
  function gpPixelsInRect(cv, rc, raw){
    try{
      if(!cv || !cv.width || !cv.height || !rc) return -1;
      const W = cv.width, H = cv.height;
      const x0 = Math.max(0, Math.floor(rc.x)), y0 = Math.max(0, Math.floor(rc.y));
      const x1 = Math.min(W, Math.ceil(rc.x + rc.w)), y1 = Math.min(H, Math.ceil(rc.y + rc.h));
      if(x1 <= x0 || y1 <= y0) return 0;
      const d = cv.getContext("2d").getImageData(x0, y0, x1 - x0, y1 - y0).data;
      const w = x1 - x0;
      let n = 0;
      for(let y=0;y<y1-y0;y++){
        for(let x=0;x<w;x++){
          const i = (y * w + x) * 4;
          if(d[i + 3] < 40) continue;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          let ok;
          if(raw) ok = (Math.abs(r - 128) <= 40 && Math.abs(g - 132) <= 40 && Math.abs(b - 140) <= 40) ||
                       (r > 180 && (r - g) > 70 && (r - b) > 45);
          else ok = (r >= 90 && r < 210 && b < 210 && Math.abs(r - g) <= 24 && Math.abs(g - b) <= 32) ||
                    (r > 90 && (r - g) > 45 && (r - b) > 30 && b < 160) ||
                    (r > 180 && (r - g) > 90 && (r - b) > 60 && b >= 60);
          if(ok) n++;
        }
      }
      return n;
    }catch(e){ return -2; }
  }
  function gpReport(text){
    try{ document.title = text; }catch(e){}
    let d = document.getElementById("garbageautotest");
    if(!d){ d = document.createElement("div"); d.id = "garbageautotest"; d.style.display = "none"; document.body.appendChild(d); }
    d.textContent = text;
    return d;
  }
  function gpHideOverlay(){
    const ov = el("overlay");
    if(ov) ov.classList.add("hide");
  }
  function gpEnterVersus(){
    running = false; paused = false; over = false;
    tune.mode = "versus";
    try{ refreshModeButtons(); }catch(e){}
    if(!BotField.board || !BotField.board.length) BotField.reset();
    layout();
    gpHideOverlay();
  }
  function gpPaint(){
    try{ draw(); drawMini(true); }catch(e){}
  }
  function gpTopOverlayModelY(r){
    /* 矩阵行 r 的顶边映射到顶部 overlay 位图里的 y（设备像素）：
       overlay 底边 = 场地可见区顶边（19.5），所以 y = H + (r-19.5)*cell*dpr */
    const cv = gpTopEl("player");
    if(!cv || !cv.height) return null;
    return cv.height + Math.round((r - FIELD_TOP_ROW) * cell * dpr);
  }

  function runGarbageAutoTest(){
    /* 用户存档备份：autotest 会真实触发复选框 change（→ saveTune），跑完原样恢复 */
    const rawTuneBefore = (function(){ try{ return localStorage.getItem(STORE_TUNE); }catch(e){ return null; } })();
    const snap = {
      mode: tune.mode, gp: tune.garbagePreview, bw: tune.blockWarn, ov: tune.overflowView, running: running,
      board: board.map(function(r){ return r.slice(); }),
      botBoard: (BotField.board ? BotField.board.map(function(r){ return r.slice(); }) : null),
      cur: cur, botCur: BotField.cur, clearing: clearing, botClearing: BotField.clearing,
      playerAtk: playerAtk.slice(), botAtk: botAtk.slice(),
      pg: playerGarbagePending, bg: botGarbagePending, bf: backfirePending
    };
    const restore = function(){
      try{
        if(rawTuneBefore === null) localStorage.removeItem(STORE_TUNE);
        else localStorage.setItem(STORE_TUNE, rawTuneBefore);
      }catch(e){}
      tune.mode = snap.mode; tune.garbagePreview = snap.gp; tune.blockWarn = snap.bw; tune.overflowView = snap.ov;
      board = snap.board;
      if(snap.botBoard) BotField.board = snap.botBoard;
      cur = snap.cur; BotField.cur = snap.botCur;
      clearing = snap.clearing; BotField.clearing = snap.botClearing;
      playerAtk = snap.playerAtk; botAtk = snap.botAtk;
      playerGarbagePending = snap.pg; botGarbagePending = snap.bg; backfirePending = snap.bf;
      running = snap.running;
      try{ refreshModeButtons(); layout(); }catch(e){}
      gpPaint();
    };
    const rows = [], fails = [];
    const chk = function(name, ok, detail){
      rows.push(name + "=" + (ok ? 1 : 0) + (detail !== undefined && detail !== "" ? "(" + detail + ")" : ""));
      if(!ok) fails.push(name);
    };
    const upDevOf = function(cv){ return (cv && cv.id === "botBoard") ? FIELD_UP_DEV.bot : FIELD_UP_DEV.player; };
    /* 虚线画在「单块绘制区」里：场地顶在画布里的 y = FIELD_UP_DEV[side]，
       所以原来「场地内 y」的坐标要再加这段偏移。 */
    const surfY = function(cv, yCss){ return upDevOf(cv) + Math.round(yCss * dpr); };
    try{
      gpEnterVersus();
      cur = null; BotField.cur = null; clearing = null; BotField.clearing = null;
      tune.blockWarn = false;   // 隔离：❌ 红色不参与虚线像素统计
      const blank = function(bd){ for(let r=0;r<TOT;r++){ for(let c=0;c<COLS;c++) bd[r][c] = 0; } };
      const put = function(bd, r, c, t, id){ if(bd && bd[r]) bd[r][c] = { t: t, id: id }; };
      const expY = function(h, G, cv){ return surfY(cv, (VIS_ROWS - h - G) * cell); };
      const tol = Math.max(2, Math.round(2 * dpr));
      const fieldHDev = Math.round(cellDev * fieldRowsNow());

      /* ---------- 1) 平坦墙 h=2、G=2：同一块画布上的细灰线 + y 公式 + 行覆盖 1~2 行 ---------- */
      tune.garbagePreview = true;
      blank(board); blank(BotField.board);
      for(let r=38;r<TOT;r++) for(let c=0;c<COLS;c++) put(board, r, c, "J", 990000 + r * 10 + c);
      playerAtk = [2]; botAtk = []; playerGarbagePending = 0; botGarbagePending = 0; backfirePending = 0;
      gpPaint();
      const boardCv = el("board");
      const upDev = upDevOf(boardCv);
      const aFlat = gpAnalyze(boardCv);
      const expFlat = expY(2, 2, boardCv);
      const gotFlat = [aFlat.yellowAvgY[0], aFlat.yellowAvgY[4], aFlat.yellowAvgY[9]];
      const flatYOk = gotFlat.every(function(v){ return v >= 0 && Math.abs(v - expFlat) <= tol; });
      chk("FLAT_MAIN_LINE", aFlat.gray > 0, "gray=" + aFlat.gray);
      chk("FLAT_LINE_Y", flatYOk, "y=" + gotFlat.map(function(v){ return Math.round(v); }).join("/") + "/" + Math.round(expFlat) + " tol=" + tol);
      /* 纯色实心矩形细线：竖向只覆盖 lw 行（dpr=1 → 1 行），且线内颜色唯一（无灰度渐变 / 抗锯齿边） */
      const lineRows = aFlat.rows.length;
      const lwExp = Math.max(1, Math.round(dpr));
      const flatColors = Object.keys(aFlat.colors);
      const pureOk = flatColors.length === 1 && flatColors[0] === "128,132,140";
      chk("LINE_WIDTH_1PX", lineRows === lwExp && aFlat.rowSegs === 1,
        "rows=" + lineRows + "[" + aFlat.rows.join(",") + "] exp=" + lwExp + " segs=" + aFlat.rowSegs);
      chk("LINE_PURE_COLOR", pureOk, "colors=" + flatColors.slice(0, 4).join("|"));
      /* 单块绘制区：位图高 = 场地行数 + 上方空间（超屏视野开时上方 > 0） */
      chk("SURFACE_UP_ON", upDev > 0 && boardCv.height === fieldHDev + upDev,
        "up=" + upDev + " h=" + boardCv.height + " exp=" + (fieldHDev + upDev));

      /* ---------- 2) 超屏（h+G=21 > VIS_ROWS=20.5）：模型负 y + 同一块画布上方仍有线 ---------- */
      blank(board); blank(BotField.board);
      for(let r=20;r<TOT;r++) put(board, r, 0, "J", 991000 + r);   // col0 高 20
      playerAtk = [1]; playerGarbagePending = 0; backfirePending = 0;
      layout();
      const mOver = gpPreviewModel(board, 1);
      const cssY0 = (VIS_ROWS - 20 - 1) * cell;                    // -0.5 格
      const overY = surfY(boardCv, cssY0);
      const overPx = gpPixelsInRect(boardCv, { x: 0, y: Math.max(0, overY - 2), w: boardCv.width, h: Math.round(cell * dpr) + 4 }, false);
      chk("OVER_TOP_MODEL_NEG", !!mOver && mOver.clamped === true && mOver.ys[0] < 0 && Math.abs(mOver.ys[0] - cssY0) < 1e-6,
        "y0=" + (mOver ? mOver.ys[0].toFixed(1) : "?") + "/" + cssY0.toFixed(1) + " clamped=" + (mOver && mOver.clamped ? 1 : 0));
      chk("OVER_TOP_SURFACE_PX", overPx > 0, "bandPx=" + overPx + " surfY=" + overY + " up=" + upDev);
      const mainClampPx = gpPixelsInRect(boardCv, { x: Math.round(2 * dpr), y: upDev, w: Math.round(cell * dpr) - Math.max(2, Math.round(4 * dpr)), h: Math.round(3 * dpr) }, false);
      chk("OVER_TOP_NO_CLAMP", mainClampPx === 0, "px=" + mainClampPx);
      /* 2b) 深超屏（y=-3.5 格）：模型仍是真实负值；线画在画布更上方 */
      blank(board);
      for(let r=20;r<TOT;r++) put(board, r, 0, "J", 992000 + r);
      playerAtk = [4];
      gpPaint();
      const mDeep = gpPreviewModel(board, 4);
      const deepCss = (VIS_ROWS - 20 - 4) * cell;
      const deepY = surfY(boardCv, deepCss);
      const deepPx = gpPixelsInRect(boardCv, { x: 0, y: Math.max(0, deepY - 2), w: boardCv.width, h: Math.round(cell * dpr) + 4 }, false);
      chk("DEEP_OVER_MODEL_NEG", !!mDeep && mDeep.clamped === true && Math.abs(mDeep.ys[0] - deepCss) < 1e-6 && deepCss < 0,
        "y0=" + (mDeep ? mDeep.ys[0].toFixed(1) : "?") + " exp=" + deepCss.toFixed(1));
      chk("DEEP_OVER_SURFACE_PX", deepPx > 0, "px=" + deepPx + " surfY=" + deepY);
      /* 2c) 关闭超屏视野 → 画布回到只有场地（不再有第二块 overlay 的独立生命周期） */
      tune.overflowView = false;
      layout();
      const offH = el("board").height;
      chk("SURFACE_ONLY_WHEN_OVERFLOW", offH === fieldHDev, "h=" + offH + " field=" + fieldHDev);
      tune.overflowView = true;
      layout();

      /* 单块绘制区几何：画布底边贴场地盒子底边、左边对齐、高 = 场地 + 上方空间 */
      const box = fieldBoxFor("player");
      let geomOk = false, geomDetail = "no-box";
      if(box && boardCv.width){
        const br = box.getBoundingClientRect();
        const cr = boardCv.getBoundingClientRect();
        const bottomOk = Math.abs(cr.bottom - br.bottom) <= 0.75;
        const leftOk = Math.abs(cr.left - br.left) <= 0.75;
        const hOk = boardCv.height === fieldHDev + upDevOf(boardCv);
        geomOk = bottomOk && leftOk && hOk;
        geomDetail = "bottomGap=" + (cr.bottom - br.bottom).toFixed(1) + " leftGap=" + (cr.left - br.left).toFixed(1) +
          " h=" + boardCv.height + "/" + (fieldHDev + upDevOf(boardCv));
      }
      chk("SURFACE_GEOM", geomOk, geomDetail);

      /* ---------- 3) 普通场景（col0 高 4、col1 高 2、其余空列）G=4 → y 公式 ---------- */
      blank(board); blank(BotField.board);
      for(let r=36;r<TOT;r++) put(board, r, 0, "I", 990100 + r);
      for(let r=38;r<TOT;r++) put(board, r, 1, "S", 991100 + r);
      playerAtk = [4]; playerGarbagePending = 0; backfirePending = 0;
      gpPaint();
      const aOn = gpAnalyze(boardCv);
      const expL = [expY(4, 4, boardCv), expY(2, 4, boardCv), expY(0, 4, boardCv)];
      const gotL = [aOn.yellowAvgY[0], aOn.yellowAvgY[1], aOn.yellowAvgY[2]];
      const yOkL = gotL.every(function(v, i){ return v >= 0 && Math.abs(v - expL[i]) <= tol; });
      chk("LEFT_PX_ON", aOn.yellow > 0, aOn.yellow);
      chk("LEFT_COL_Y", yOkL, "col0=" + Math.round(gotL[0]) + "/" + Math.round(expL[0]) +
        " col1=" + Math.round(gotL[1]) + "/" + Math.round(expL[1]) +
        " col2=" + Math.round(gotL[2]) + "/" + Math.round(expL[2]) + " tol=" + tol);

      /* ---------- 4) 清空待受攻击 → 不画 ---------- */
      playerAtk = []; botAtk = []; playerGarbagePending = 0; backfirePending = 0;
      gpPaint();
      const pxNoAtkL = gpAnalyze(boardCv).yellow;
      chk("LEFT_PX_NO_ATTACK", pxNoAtkL === 0, pxNoAtkL);

      /* ---------- 5) 关闭开关（直接改 tune）→ 不画 ---------- */
      playerAtk = [4];
      tune.garbagePreview = false;
      gpPaint();
      const pxOffL = gpAnalyze(boardCv).yellow;
      chk("LEFT_PX_OFF", pxOffL === 0, pxOffL);
      tune.garbagePreview = true;

      /* ---------- 6) 真实设置复选框 change 事件 + 存档回读 + 旧存档缺键 ---------- */
      let cbFound = false, cbOk = false, cbDetail = "no-checkbox";
      const cbox = el("inGarbagePreview");
      if(cbox){
        cbFound = true;
        cbox.checked = false; cbox.dispatchEvent(new Event("change"));
        const offPx = gpAnalyze(boardCv).yellow;
        let savedOff = false;
        try{ const raw = JSON.parse(localStorage.getItem(STORE_TUNE) || "null"); savedOff = !!raw && raw.garbagePreview === false; }catch(e){}
        cbox.checked = true; cbox.dispatchEvent(new Event("change"));
        const onPx = gpAnalyze(boardCv).yellow;
        let savedOn = false, persistOn = false;
        try{ const raw = JSON.parse(localStorage.getItem(STORE_TUNE) || "null"); savedOn = !!raw && raw.garbagePreview === true; }catch(e){}
        try{ persistOn = loadJSON(STORE_TUNE, DEFAULT_TUNE).garbagePreview !== false; }catch(e){}
        cbOk = offPx === 0 && onPx > 0 && savedOff && savedOn && persistOn && cbox.checked === true;
        cbDetail = "off=" + offPx + " on=" + onPx + " saved=" + (savedOff && savedOn ? 1 : 0);
      }
      chk("SWITCH_EVENT", cbFound && cbOk, cbDetail);
      let legacyOk = false;
      try{
        const legacy = Object.assign({}, DEFAULT_TUNE);
        delete legacy.garbagePreview;
        localStorage.setItem(STORE_TUNE, JSON.stringify(legacy));
        legacyOk = loadJSON(STORE_TUNE, DEFAULT_TUNE).garbagePreview === true;
      }catch(e){}
      chk("LEGACY_DEFAULT_ON", legacyOk, "");

      /* ---------- 7) Backfire / playerGarbagePending：没有 playerAtk 也能预览 ---------- */
      blank(board); blank(BotField.board);
      for(let r=36;r<TOT;r++) put(board, r, 0, "I", 990300 + r);
      playerAtk = []; backfirePending = 3; playerGarbagePending = 0;
      gpPaint();
      const aBf = gpAnalyze(boardCv);
      const expBf = expY(4, 3, boardCv), gotBf = aBf.yellowAvgY[0];
      chk("BACKFIRE_PREVIEW", aBf.yellow > 0 && gotBf >= 0 && Math.abs(gotBf - expBf) <= tol,
        "px=" + aBf.yellow + " y0=" + Math.round(gotBf) + "/" + Math.round(expBf));
      backfirePending = 0; playerGarbagePending = 2;
      gpPaint();
      const aPg = gpAnalyze(boardCv);
      const expPg = expY(4, 2, boardCv), gotPg = aPg.yellowAvgY[0];
      chk("PENDING_GARBAGE_PREVIEW", aPg.yellow > 0 && gotPg >= 0 && Math.abs(gotPg - expPg) <= tol,
        "px=" + aPg.yellow + " y0=" + Math.round(gotPg) + "/" + Math.round(expPg));

      /* ---------- 8) 右场地（BOT）：botAtk[0] 预览 + 清空后不画 ---------- */
      blank(board); blank(BotField.board);
      for(let r=34;r<TOT;r++) put(BotField.board, r, 6, "J", 996000 + r);
      for(let r=37;r<TOT;r++) put(BotField.board, r, 7, "S", 996500 + r);
      playerAtk = []; botAtk = [3]; botGarbagePending = 0;
      gpPaint();
      const botCv = el("botBoard");
      const aBot = gpAnalyze(botCv);
      const pxBotOn = aBot.yellow;
      const expBot = [expY(6, 3, botCv), expY(3, 3, botCv), expY(0, 3, botCv)];
      const gotBot = [aBot.yellowAvgY[6], aBot.yellowAvgY[7], aBot.yellowAvgY[0]];
      const yOkBot = gotBot.every(function(v, i){ return v >= 0 && Math.abs(v - expBot[i]) <= tol; });
      chk("BOT_PX_ON", pxBotOn > 0, pxBotOn);
      chk("BOT_COL_Y", yOkBot, "col6=" + Math.round(gotBot[0]) + "/" + Math.round(expBot[0]) +
        " col7=" + Math.round(gotBot[1]) + "/" + Math.round(expBot[1]) +
        " col0=" + Math.round(gotBot[2]) + "/" + Math.round(expBot[2]));
      botAtk = [];
      gpPaint();
      const pxBotNo = gpAnalyze(botCv).yellow;
      chk("BOT_PX_NO_ATTACK", pxBotNo === 0, pxBotNo);

      /* ---------- 9) 变红规则 = 方块阻挡预警的场地红框规则 ---------- */
      const gpRedPxOf = function(side){
        return gpAnalyze(side === "bot" ? el("botBoard") : boardCv).red;
      };
      /* 9a) 预览线超顶（clamped=true）但没有「当前块硬降+抬升顶出」→ 保持灰色 */
      blank(board); blank(BotField.board);
      for(let r=20;r<TOT;r++) put(board, r, 0, "J", 997000 + r);   // col0 高 20，G=2 → 预览超出可见顶
      cur = null; BotField.cur = null; playerAtk = [2]; botAtk = [];
      playerGarbagePending = 0; backfirePending = 0;
      gpPaint();
      const gpDbgA = window.__gpPreview("player");
      const redA = gpRedPxOf("player");
      chk("GP_RED_NOT_ONLY_CLAMP", !!gpDbgA && !!gpDbgA.model && gpDbgA.model.clamped === true &&
        gpDbgA.redLine === false && redA === 0,
        "clamped=" + (gpDbgA && gpDbgA.model && gpDbgA.model.clamped ? 1 : 0) +
        " redLine=" + (gpDbgA && gpDbgA.redLine ? 1 : 0) + " redPx=" + redA);
      /* 9b) 与场地红框同场景（当前块硬降 0 消行 + 抬 2 行 → 抬升顶出/下一块生成被堵）→ 变红 */
      blank(board); blank(BotField.board);
      put(board, 0, 0, "J", 998001); put(board, 1, 0, "J", 998002);   // 顶部两行有方块，抬 2 行必顶出
      cur = { type: "T", rot: 0, x: 0, y: BUF };
      queue[0] = "T";
      playerAtk = [2]; playerGarbagePending = 0; backfirePending = 0;
      gpPaint();
      const gpDbgB = window.__gpPreview("player");
      const bwDbgB = window.__blockWarn ? window.__blockWarn("player") : null;
      const fieldTopout = !!(bwDbgB && bwDbgB.fieldRisk && bwDbgB.fieldRisk.topout);
      const redB = gpRedPxOf("player");
      chk("GP_RED_EQ_FIELD_WARN", fieldTopout === true && !!gpDbgB && gpDbgB.redLine === true && redB > 0,
        "fieldTopout=" + (fieldTopout ? 1 : 0) + " redLine=" + (gpDbgB && gpDbgB.redLine ? 1 : 0) + " redPx=" + redB);

      /* ---------- 收尾：报告 ---------- */
      const pass = fails.length === 0;
      const gpDbg = (function(){ try{ return window.__gpPreview("player"); }catch(e){ return null; } })();
      const txt = "GP_MODE=HEIGHT_PLUS_G_SINGLE_SURFACE CELL=" + cell + " DPR=" + dpr +
        " PX_ON_L=" + aOn.yellow + " PX_FLAT=" + aFlat.gray + " LINE_ROWS=" + lineRows +
        " Y_FLAT=" + Math.round(gotFlat[0]) + "/" + Math.round(expFlat) +
        " Y_LEFT[" + "col0=" + Math.round(gotL[0]) + "/" + Math.round(expL[0]) +
        " col1=" + Math.round(gotL[1]) + "/" + Math.round(expL[1]) +
        " col2=" + Math.round(gotL[2]) + "/" + Math.round(expL[2]) + "]" +
        " OVER_TOP_Y=" + (mOver ? mOver.ys[0].toFixed(1) : "?") + " OVER_TOP_SURF_PX=" + overPx +
        " SURF_UP=" + upDev + " DEEP_SURF_PX=" + deepPx + " LINE_LW=" + lwExp + " LINE_COLOR=" + flatColors.join("|") +
        " SURFACE_GEOM=" + (geomOk ? 1 : 0) +
        " PX_OFF_L=" + pxOffL + " PX_NO_ATTACK_L=" + pxNoAtkL +
        " BOT_PX_ON=" + pxBotOn + " BOT_PX_NO_ATTACK=" + pxBotNo +
        " SWITCH=" + (cbFound && cbOk ? 1 : 0) + " LEGACY_ON=" + (legacyOk ? 1 : 0) +
        " CHECKS=" + rows.length + " FAILED=" + fails.length +
        (fails.length ? " FAILED_NAMES=" + fails.join(",") : "") +
        " RESULT=" + (pass ? "PASS" : "FAIL");
      gpReport(txt);
      try{ el("garbageautotest").setAttribute("data-debug", "GP_MODEL=" + JSON.stringify(gpDbg)); }catch(e){}
      try{ console.log("GARBAGE_TEST", txt); }catch(e){}
    }finally{
      restore();
    }
  }

  function runGarbageShot(mode){
    gpEnterVersus();
    cur = null; BotField.cur = null; clearing = null; BotField.clearing = null;
    const blank = function(bd){ for(let r=0;r<TOT;r++){ for(let c=0;c<COLS;c++) bd[r][c] = 0; } };
    const put = function(bd, r, c, t, id){ if(bd && bd[r]) bd[r][c] = { t: t, id: id }; };
    blank(board); blank(BotField.board);
    const TYPES7 = ["I","J","L","O","S","T","Z"];
    if(mode === "high"){
      /* 高堆截图：h+G > VIS_ROWS 的列 → 线超屏（顶部 overlay，警示红）；其余列阶梯下探 */
      const hL = [20,20,19,19,17,15,13,10,8,6];
      const hR = [20,19,18,16,14,12,10,8,6,4];
      for(let c=0;c<COLS;c++){
        for(let i=0;i<hL[c];i++) put(board, TOT - 1 - i, c, TYPES7[(c + i) % 7], 900000 + c * 1000 + i);
        for(let i=0;i<hR[c];i++) put(BotField.board, TOT - 1 - i, c, TYPES7[(c + i + 3) % 7], 960000 + c * 1000 + i);
      }
      playerAtk = [2, 2]; botAtk = [2];
    }else{
      /* 普通截图：右高左低（留出低洼，能看到阶梯线） */
      for(let r=33;r<TOT;r++){ for(let c=0;c<=3;c++) put(board, r, c, TYPES7[(r + c) % 7], 900000 + r * 10 + c); }
      for(let r=36;r<TOT;r++) put(board, r, 4, "T", 930000 + r);
      for(let r=38;r<TOT;r++){ for(let c=5;c<=8;c++) put(board, r, c, TYPES7[(r + c + 2) % 7], 940000 + r * 10 + c); }
      put(board, 39, 9, "O", 950001);
      for(let r=35;r<TOT;r++){ for(let c=3;c<=6;c++) put(BotField.board, r, c, TYPES7[(r + c + 1) % 7], 960000 + r * 10 + c); }
      for(let r=38;r<TOT;r++){ put(BotField.board, r, 8, "I", 970000 + r); put(BotField.board, r, 9, "I", 970000 + r); }
      playerAtk = mode === "empty" ? [] : [4, 2];
      botAtk = mode === "empty" ? [] : [3];
    }
    cur = { type: "T", rot: 0, x: 6, y: BUF };
    BotField.cur = { type: "L", rot: 0, x: 2, y: BUF };
    /* 截图对比用：固定 NEXT / HOLD，让 on / off 两张图只差虚线本身 */
    queue = ["T","J","L","O","S"]; queueEnd = [false,false,false,false,true];
    holdType = null; canHold = true;
    BotField.queue = ["I","L","T","S","Z"]; BotField.queueEnd = [false,false,false,false,true];
    BotField.hold = null; BotField.canHold = true;
    playerGarbagePending = 0; botGarbagePending = 0; backfirePending = 0;
    tune.blockWarn = false;                 // 截图只看虚线，避免 ❌ 红色混淆（预警另有截图/自检）
    tune.garbagePreview = mode !== "off";
    gpPaint();
    try{ updateHud(); }catch(e){}
    if(mode === "tune"){
      try{
        syncTuneUI();
        openModal();
        const tab = document.querySelector('.tab[data-tab="tune"]');
        if(tab) tab.click();
        const field = el("inGarbagePreview");
        if(field && field.parentNode && field.parentNode.scrollIntoView) field.parentNode.scrollIntoView({ block: "center" });
      }catch(e){}
    }
    try{ document.title = "GARBAGE_SHOT=" + mode; }catch(e){}
  }
})();
/* SECTION: 方块阻挡预警的测试 / 截图钩子
   只有网址 hash 带对应参数时才执行，正常页面完全不跑（不产生任何额外绘制 / 定时器）：
     #blockwarnautotest=1  自动验证（结果写进 document.title 与隐藏 div#blockwarnautotest，
                           RESULT=PASS/FAIL）：
                           · 左场地生成位 ❌（标准位，可见区）：col0 高 10 + playerAtk=[8] → 每格红 ❌；
                             G=0 且高 10 → 不画；关闭 tune.blockWarn → 消失；
                           · ❌ 位置 = **当前块锁定 + 消行 + 抬升之后**预测的 spawn：
                             A. 当前块硬降 0 消行 + 待受 G → ❌ 出现在抬升后预测的 spawn 行
                                （r<BUF 时在顶部 overlay #gpTopOverlay / #gpTopOverlayBot 上），
                                X_CELLS = spawn 格数 = UNIQUE，主场地顶边不重复画；
                             B. 当前块硬降消行 → 不抬升（liftedG=0, clutchAfter=1），❌ 按消行后盘面；
                             C. 当前块为 null（spawn 窗口）+ 待受 G 抬升 → ❌ 在抬升后的 spawn 行；
                             D. 无当前块标准位被堵（up=2）/ Clutch 更高位 / 真顶出 → ❌ 在 overlay；
                                真顶出超出 overlay 顶边时 clamp 到顶边并用 (c, 屏幕 y) 去重，
                                断言同一屏不会出现重复 X（KEYS 唯一）；
                             E. 关闭超屏视野 → ❌ 仍在顶部 overlay 上（与超屏视野无关），主场地不 clamp 重复画；
                           · HOLD 红影 / 场地红影 / 三样同屏 / 真实复选框 / 默认值与旧存档；
                           · 右场地（BOT）：生成位 ❌ / HOLD 红影 / 场地红影（BOT 与玩家同一套 Clutch 规则）。
     #blockwarnshot=on|off  截图用（切人机对战、关开局遮罩、冻结游戏逻辑，不写存档）：
                            on  = 左右场地「预测抬升后 spawn 在 BUF 上方」的高危盘面：
                                  生成位 ❌ 画在顶部 overlay 上 + HOLD 红色外发光；
                            off = 同一盘面但 tune.blockWarn=false（对照组，什么都不画）。
   注意：autotest 会真实触发复选框 change（→ saveTune），先备份用户存档、跑完原样恢复。 */
(function blockWarnTestHooks(){
  let hash = "";
  try{ hash = String(location.hash || ""); }catch(e){ return; }
  if(!hash) return;
  const autoM = /(?:^|[#&])blockwarnautotest=([^&]*)/.exec(hash);
  const shotM = /(?:^|[#&])blockwarnshot=(on|off)(?:&|$)/.exec(hash);
  const auto = !!(autoM && autoM[1] === "1");
  if(!auto && !shotM) return;
  setTimeout(function(){
    try{
      if(auto) runBlockWarnAutoTest();
      else runBlockWarnShot(shotM[1]);
    }catch(e){
      try{ document.title = "BLOCKWARN_TEST_ERROR=" + String((e && e.message) || e); }catch(_){}
    }
  }, 260);

  /* ---------- 通用辅助（只读 / 临时改盘面，跑完 restore） ---------- */
  function bwHideOverlay(){ const ov = el("overlay"); if(ov) ov.classList.add("hide"); }
  function bwEnterVersus(){
    running = false; paused = false; over = false;
    tune.mode = "versus";
    try{ refreshModeButtons(); }catch(e){}
    if(!BotField.board || !BotField.board.length) BotField.reset();
    clutchPending = false;
    layout();
    bwHideOverlay();
  }
  function bwPaint(){ try{ draw(); }catch(e){} }
  function bwBlank(bd){
    if(!bd) return;
    for(let r=0;r<TOT;r++){ const row = bd[r]; if(!row) continue; for(let c=0;c<COLS;c++) row[c] = 0; }
  }
  function bwPut(bd, r, c, t, id){ if(bd && bd[r] && c >= 0 && c < COLS) bd[r][c] = { t: t, id: id }; }
  function bwSetQueues(p, b){
    queue = p.slice();
    queueEnd = p.map(function(_, i){ return i === p.length - 1; });
    BotField.queue = b.slice();
    BotField.queueEnd = b.map(function(_, i){ return i === b.length - 1; });
  }
  function bwClearAtk(){
    playerAtk = []; botAtk = [];
    playerGarbagePending = 0; botGarbagePending = 0; backfirePending = 0;
  }
  function bwRedShadow(node){
    if(!node) return false;
    const s = (node.style && node.style.boxShadow) || "";
    return s.indexOf(BW_RED_RGB) >= 0 || (node.getAttribute && node.getAttribute("data-bw-warn") === "1");
  }
  /* 生成位 ❌ 现在也画在场地画布上（单块绘制区），没有第二块 overlay：
     「顶部」相关辅助改成同一块画布里的「场地顶上方」区域，语义保持不变。 */
  function bwUpDev(side){ return FIELD_UP_DEV[side === "bot" ? "bot" : "player"]; }
  function bwTopEl(side){ return el(side === "bot" ? "botBoard" : "board"); }
  function bwTopShown(side){ return bwUpDev(side) > 0; }
  /* 矩阵行区间 [r0,r1] 映射到画布里的矩形（场地顶在画布 y = FIELD_UP_DEV[side]，
     y = up + (r-19.5)*cellDev，cellDev 为偶数设备格宽） */
  function bwOverlayRect(side, r0, r1){
    const cv = bwTopEl(side);
    if(!cv || !cv.width || !cv.height) return null;
    const up = bwUpDev(side), H = cv.height, W = cv.width;
    const y0 = up + Math.round((r0 - FIELD_TOP_ROW) * cellDev);
    const y1 = up + Math.round((r1 + 1 - FIELD_TOP_ROW) * cellDev);
    const py0 = Math.max(0, Math.min(H - 1, y0));
    const py1 = Math.max(py0 + 1, Math.min(H, y1));
    return { x: 0, y: py0, w: W, h: Math.max(1, py1 - py0) };
  }
  /* 下一块标准生成位（rot=0、x0、y=BUF）每一格在画布里的设备像素矩形 */
  function bwSpawnRects(type){
    const shape = SHAPES[type] || SHAPES.T;
    const cells = shape[0].cells;
    const x0 = type === "O" ? 4 : 3;
    const out = [];
    const cw = cellDev;
    const up = bwUpDev("player");
    for(let i=0;i<cells.length;i++){
      const c = x0 + cells[i][1];
      const r = BUF + cells[i][0];
      if(c < 0 || c >= COLS || r < BUF || r >= TOT) continue;
      out.push({
        x: c * cellDev,
        y: up + Math.round((r - BUF + 0.5) * cellDev),
        w: cw, h: cw
      });
    }
    return out;
  }
  /* 按「强红」阈值统计矩形内像素：❌ 画在深色底 / 方块 / 顶部高亮区 / 透明 overlay 上都满足
     r>150、r-g>90、r-b>80（overlay 是透明画布，getImageData 返回未预乘的 (255,64,86)）。
     只认强红：避免把橙色 / 红色系方块与警示红虚线算成 ❌。 */
  function bwCountRedPerCell(cv, rects){
    const out = new Array(rects.length).fill(-1);
    try{
      if(!cv || !cv.width || !cv.height) return out;
      const W = cv.width, H = cv.height;
      const d = cv.getContext("2d").getImageData(0, 0, W, H).data;
      for(let k=0;k<rects.length;k++){
        const rc = rects[k];
        const x0 = Math.max(0, rc.x), x1 = Math.min(W, rc.x + rc.w);
        const y0 = Math.max(0, rc.y), y1 = Math.min(H, rc.y + rc.h);
        let n = 0;
        for(let y=y0;y<y1;y++){
          for(let x=x0;x<x1;x++){
            const i = (y * W + x) * 4;
            if(d[i + 3] < 64) continue;
            const r = d[i], g = d[i + 1], b = d[i + 2];
            if(r > 150 && (r - g) > 90 && (r - b) > 80) n++;
          }
        }
        out[k] = n;
      }
    }catch(e){}
    return out;
  }
  function bwSum(arr){ let n = 0; for(let i=0;i<arr.length;i++) if(arr[i] > 0) n += arr[i]; return n; }
  function bwCountRedInRect(cv, rect){ return rect ? bwSum(bwCountRedPerCell(cv, [rect])) : -1; }
  function bwWhole(cv){
    if(!cv || !cv.width || !cv.height) return 0;
    return bwCountRedInRect(cv, { x: 0, y: 0, w: cv.width, h: cv.height });
  }
  /* 画布上最靠上的「强红」像素 y（用来断言 ❌ 是不是画到了更高的行） */
  function bwTopRedY(cv){
    try{
      if(!cv || !cv.width || !cv.height) return -1;
      const W = cv.width, H = cv.height;
      const d = cv.getContext("2d").getImageData(0, 0, W, H).data;
      for(let y=0;y<H;y++){
        for(let x=0;x<W;x++){
          const i = (y * W + x) * 4;
          if(d[i + 3] < 64) continue;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          if(r > 150 && (r - g) > 90 && (r - b) > 80) return y;
        }
      }
    }catch(e){}
    return -1;
  }
  function bwTopRedYOf(side){ return bwTopRedY(bwTopEl(side)); }
  /* 本侧 ❌ 画布像素总数（单块绘制区：主场地画布就是全部） */
  function bwCanvasRed(side){
    return bwWhole(side === "bot" ? el("botBoard") : el("board"));
  }
  function bwDebugX(side){
    try{ const d = window.__blockWarn(side); return d ? d.x : null; }catch(e){ return null; }
  }
  function bwXKeysUnique(x){
    if(!x || !x.xKeys) return false;
    const seen = {};
    for(let i=0;i<x.xKeys.length;i++){
      if(seen[x.xKeys[i]]) return false;
      seen[x.xKeys[i]] = 1;
    }
    return true;
  }
  function bwReport(text){
    try{ document.title = text; }catch(e){}
    let d = document.getElementById("blockwarnautotest");
    if(!d){ d = document.createElement("div"); d.id = "blockwarnautotest"; d.style.display = "none"; document.body.appendChild(d); }
    d.textContent = text;
    return d;
  }

  /* ---------- #blockwarnautotest=1 ---------- */
  function runBlockWarnAutoTest(){
    const rawTuneBefore = (function(){ try{ return localStorage.getItem(STORE_TUNE); }catch(e){ return null; } })();
    const snap = {
      mode: tune.mode, bw: tune.blockWarn, gp: tune.garbagePreview, ov: tune.overflowView, running: running,
      board: board.map(function(r){ return r.slice(); }),
      botBoard: (BotField.board ? BotField.board.map(function(r){ return r.slice(); }) : null),
      cur: cur, botCur: BotField.cur,
      hold: holdType, canHold: canHold, botHold: BotField.hold, botCanHold: BotField.canHold,
      queue: queue.slice(), queueEnd: queueEnd.slice(),
      botQueue: BotField.queue.slice(), botQueueEnd: BotField.queueEnd.slice(),
      clearing: clearing, botClearing: BotField.clearing,
      playerAtk: playerAtk.slice(), botAtk: botAtk.slice(),
      pg: playerGarbagePending, bg: botGarbagePending, bf: backfirePending,
      clutch: clutchPending
    };
    const restore = function(){
      try{
        if(rawTuneBefore === null) localStorage.removeItem(STORE_TUNE);
        else localStorage.setItem(STORE_TUNE, rawTuneBefore);
      }catch(e){}
      tune.mode = snap.mode; tune.blockWarn = snap.bw; tune.garbagePreview = snap.gp; tune.overflowView = snap.ov;
      board = snap.board.map(function(r){ return r.slice(); });
      if(snap.botBoard) BotField.board = snap.botBoard.map(function(r){ return r.slice(); });
      cur = snap.cur; BotField.cur = snap.botCur;
      holdType = snap.hold; canHold = snap.canHold; BotField.hold = snap.botHold; BotField.canHold = snap.botCanHold;
      queue = snap.queue.slice(); queueEnd = snap.queueEnd.slice();
      BotField.queue = snap.botQueue.slice(); BotField.queueEnd = snap.botQueueEnd.slice();
      clearing = snap.clearing; BotField.clearing = snap.botClearing;
      playerAtk = snap.playerAtk.slice(); botAtk = snap.botAtk.slice();
      playerGarbagePending = snap.pg; botGarbagePending = snap.bg; backfirePending = snap.bf;
      clutchPending = snap.clutch;
      running = snap.running;
      try{ refreshModeButtons(); layout(); }catch(e){}
      bwPaint();
    };
    const rows = [], fails = [];
    const chk = function(name, ok, detail){
      rows.push(name + "=" + (ok ? 1 : 0) + (detail !== undefined && detail !== "" ? "(" + detail + ")" : ""));
      if(!ok) fails.push(name);
    };
    try{
      tune.garbagePreview = false;   // 隔离：警示红虚线不参与红色像素统计
      tune.blockWarn = true;
      bwEnterVersus();
      cur = null; BotField.cur = null; clearing = null; BotField.clearing = null;
      holdType = null; canHold = true; BotField.hold = null; BotField.canHold = true;
      bwSetQueues(["T","J","L","O","S"], ["I","L","T","S","Z"]);
      bwBlank(board); bwBlank(BotField.board);
      bwClearAtk();

      /* ---------- 1) 左场地生成位 ❌：maxH=10 + G=8 ≥ 17（spawn 窗口） ---------- */
      for(let r=30;r<TOT;r++) bwPut(board, r, 0, "J", 800000 + r);   // col0 高 10
      playerAtk = [8];
      bwPaint();
      const rectsT = bwSpawnRects("T");
      const perCellOn = bwCountRedPerCell(el("board"), rectsT);
      const pxXOn = bwSum(perCellOn);
      const dbgXOn = window.__blockWarn("player");
      chk("LEFT_X_ON", pxXOn > 0 && perCellOn.every(function(v){ return v > 0; }) && dbgXOn && dbgXOn.danger === true,
        "px=" + pxXOn + " cells=" + perCellOn.join("/") + " maxH+G=" + (dbgXOn ? dbgXOn.maxH + "+" + dbgXOn.G : "?"));
      const xOn = dbgXOn && dbgXOn.x;
      chk("LEFT_X_ON_UNIQUE", !!xOn && xOn.xCells === xOn.xUnique && xOn.xUnique === xOn.spawnCellCount && bwXKeysUnique(xOn),
        xOn ? ("cells=" + xOn.xCells + " unique=" + xOn.xUnique + " keys=" + xOn.xKeys.length) : "no-x");

      /* ---------- 2) G=0、高度 10 → 无 ❌ ---------- */
      playerAtk = [];
      bwPaint();
      const pxXSafe = bwSum(bwCountRedPerCell(el("board"), rectsT));
      const dbgXSafe = window.__blockWarn("player");
      chk("LEFT_X_NO_DANGER", pxXSafe === 0 && dbgXSafe && dbgXSafe.danger === false,
        "px=" + pxXSafe + " danger=" + (dbgXSafe && dbgXSafe.danger ? 1 : 0));

      /* ---------- 2b) 无当前块、标准位被堵 → spawn 抬到 BUF-2，❌ 只画在顶部 overlay ---------- */
      bwBlank(board); bwClearAtk();
      bwPut(board, 20, 4, "J", 802001);          // 只挡 T 的标准位：y=20 → 18
      bwSetQueues(["T","J","L","O","S"], ["I","L","T","S","Z"]);
      holdType = null; canHold = true; cur = null; clutchPending = false;
      bwPaint();
      const dbgUp2 = window.__blockWarn("player");
      const up2Std = bwSum(bwCountRedPerCell(el("board"), rectsT));
      const up2Ov = bwCountRedInRect(bwTopEl("player"), bwOverlayRect("player", BUF - 2, BUF - 1));
      const topYUp2 = bwTopRedYOf("player");
      chk("X_SPAWN_UP2_POS", dbgUp2 && dbgUp2.spawnSpot && dbgUp2.spawnSpot.y === BUF - 2 && !dbgUp2.spawnSpot.topout &&
        up2Std === 0 && up2Ov > 0,
        "spotY=" + (dbgUp2 && dbgUp2.spawnSpot ? dbgUp2.spawnSpot.y : "?") + "/exp" + (BUF - 2) +
        " stdPx=" + up2Std + " ovPx=" + up2Ov + " topY=" + topYUp2);
      const xUp2 = dbgUp2 && dbgUp2.x;
      chk("X_SPAWN_UP2_ABOVE_FIELD", !!xUp2 && xUp2.mainCells === 4 && xUp2.mainHalf === 0 &&
        xUp2.topCells === 0 && xUp2.xCells === 4 && xUp2.xUnique === 4 && bwXKeysUnique(xUp2),
        xUp2 ? ("mainCells=" + xUp2.mainCells + " topCells=" + xUp2.topCells + " unique=" + xUp2.xUnique) : "no-x");

      /* ---------- 2c) clutchPending=true → ❌ 也只到 BUF-2（视觉上限 2 格，不跟 Clutch 往上） ---------- */
      bwPut(board, 19, 3, "J", 802002);
      clutchPending = true;
      bwPaint();
      const dbgClutchX = window.__blockWarn("player");
      /* 取「顶部两行」范围 BUF-3..BUF-2：❌ 被限制在 BUF-2 时红像素只应出现在这里，
         不应再像以前那样跟着 Clutch 画到 BUF-3 以上。 */
      const clutchOv = bwCountRedInRect(bwTopEl("player"), bwOverlayRect("player", BUF - 3, BUF - 2));
      const topYClutch = bwTopRedYOf("player");
      chk("X_SPAWN_CLUTCH_CAPPED", dbgClutchX && dbgClutchX.spawnSpot && dbgClutchX.spawnSpot.y === BUF - 2 &&
        dbgClutchX.spawnSpot.topout === true && clutchOv > 0 && topYClutch >= 0 && topYUp2 >= 0 && topYClutch >= topYUp2,
        "spotY=" + (dbgClutchX && dbgClutchX.spawnSpot ? dbgClutchX.spawnSpot.y : "?") + "/exp" + (BUF - 2) +
        " topout=" + (dbgClutchX && dbgClutchX.spawnSpot && dbgClutchX.spawnSpot.topout ? 1 : 0) +
        " px=" + clutchOv + " topY=" + topYClutch + "/prev" + topYUp2);

      /* ---------- 2d) Clutch 也放不下（真顶出）→ ❌ 在 overlay 顶边 + 屏幕槽位去重 ---------- */
      clutchPending = false;
      bwPaint();
      const dbgTopOut = window.__blockWarn("player");
      const topEl = bwTopEl("player");
      const ovRetryPx = topEl ? bwCountRedInRect(topEl, bwOverlayRect("player", BUF - 3, BUF - 2)) : -1;
      chk("X_TOPOUT_AT_MAX_RETRY", dbgTopOut && dbgTopOut.spawnSpot && dbgTopOut.spawnSpot.topout === true &&
        dbgTopOut.spawnSpot.y === BUF - SPAWN_UP && ovRetryPx > 0,
        "topout=" + (dbgTopOut && dbgTopOut.spawnSpot && dbgTopOut.spawnSpot.topout ? 1 : 0) +
        " y=" + (dbgTopOut && dbgTopOut.spawnSpot ? dbgTopOut.spawnSpot.y : "?") + "/exp" + (BUF - SPAWN_UP) +
        " px=" + ovRetryPx);
      const xTop = dbgTopOut && dbgTopOut.x;
      chk("X_TOPOUT_DEDUPE", !!xTop && xTop.xUnique === xTop.xCells && bwXKeysUnique(xTop) &&
        xTop.xCells >= 1 && xTop.xCells <= xTop.spawnCellCount,
        xTop ? ("cells=" + xTop.xCells + " spawn=" + xTop.spawnCellCount + " unique=" + xTop.xUnique +
          " dropped=" + xTop.xDropped + " clamped=" + xTop.xClamped + " keys=" + xTop.xKeys.join("|")) : "no-x");

      /* ---------- 2e) 关闭超屏视野 → 画布只剩场地，场地上方没有空间，❌ 被裁掉（不再有第二块 overlay） ---------- */
      tune.overflowView = false;
      layout();
      const offUp = bwUpDev("player");
      const offSurfaceH = el("board").height;
      const offFieldH = Math.round(cellDev * fieldRowsNow());
      const offTopPx = offUp > 0 ? bwCountRedInRect(el("board"), bwOverlayRect("player", BUF - 2, BUF - 1)) : 0;
      chk("X_OVERFLOW_OFF_CLIPPED", offUp === 0 && offSurfaceH === offFieldH && offTopPx === 0,
        "up=" + offUp + " h=" + offSurfaceH + "/" + offFieldH + " topPx=" + offTopPx);
      tune.overflowView = true;
      layout();

      /* ---------- 3) 预测 = 当前块硬降 0 消行 + 抬 2 行 → ❌ 在 BUF-2（顶部 overlay），无重复 ---------- */
      bwBlank(board); bwBlank(BotField.board); bwClearAtk();
      cur = null; BotField.cur = null; holdType = null; canHold = true; clutchPending = false;
      for(let r=22;r<=23;r++){ for(let c=3;c<=5;c++) bwPut(board, r, c, "J", 810000 + r * 10 + c); }
      bwSetQueues(["T","J","L","O","S"], ["I","L","T","S","Z"]);
      cur = { type:"T", rot:0, x:0, y:BUF };     // 原地硬降到底、0 消行
      playerAtk = [2];
      bwPaint();
      const dbgLockLift = window.__blockWarn("player");
      const xLockLift = dbgLockLift && dbgLockLift.x;
      const lockTopPx = bwCountRedInRect(bwTopEl("player"), bwOverlayRect("player", BUF - 2, BUF - 1));
      const lockMainRed = bwWhole(el("board"));
      chk("PREDICT_LOCK_LIFT", dbgLockLift && dbgLockLift.spawnSpot && dbgLockLift.spawnSpot.y === BUF - 2 &&
        !dbgLockLift.spawnSpot.topout && dbgLockLift.predict && dbgLockLift.predict.liftedG === 2 &&
        dbgLockLift.predict.cleared === 0 && dbgLockLift.predict.spawnWindow === false,
        "spotY=" + (dbgLockLift && dbgLockLift.spawnSpot ? dbgLockLift.spawnSpot.y : "?") + "/exp" + (BUF - 2) +
        " liftedG=" + (dbgLockLift && dbgLockLift.predict ? dbgLockLift.predict.liftedG : "?") +
        " cleared=" + (dbgLockLift && dbgLockLift.predict ? dbgLockLift.predict.cleared : "?"));
      /* 单块绘制区：❌ 整格画在预测格上。T 在 BUF-2 时占行 18/19：行 18 整格在场地顶上方，
         行 19 正好是场地可见区最上面的半格 → 上半在场地上方、下半在场地顶部半格，拼成一个完整 ❌。 */
      const lockHalfTop = bwUpDev("player");
      const lockMainHalfRed = bwCountRedInRect(el("board"), { x: 0, y: lockHalfTop, w: el("board").width,
        h: Math.max(1, Math.round(cellDev / 2 + dpr)) });
      const lockDeepRed = bwCountRedInRect(el("board"), { x: 0, y: lockHalfTop + Math.round(cellDev / 2 + dpr),
        w: el("board").width, h: Math.max(1, Math.round(1.5 * cell * dpr)) });
      chk("PREDICT_LOCK_LIFT_TOP_PX", lockTopPx > 0 && lockMainHalfRed > 0 && lockDeepRed === 0,
        "topPx=" + lockTopPx + " halfRed=" + lockMainHalfRed + " deepRed=" + lockDeepRed + " mainRed=" + lockMainRed);
      chk("PREDICT_LOCK_LIFT_UNIQUE", !!xLockLift && xLockLift.xCells === 4 && xLockLift.xUnique === 4 &&
        xLockLift.spawnCellCount === 4 && bwXKeysUnique(xLockLift) && xLockLift.xDups.length === 0,
        xLockLift ? ("cells=" + xLockLift.xCells + " unique=" + xLockLift.xUnique + " keys=" + xLockLift.xKeys.join("|")) : "no-x");

      /* ---------- 4) 预测 = 当前块硬降消 1 行 → 不抬升（liftedG=0），❌ 按消行后盘面在 BUF ---------- */
      bwBlank(board); bwBlank(BotField.board); bwClearAtk();
      for(let c=0;c<=7;c++) bwPut(board, 39, c, "J", 820000 + c);
      bwPut(board, 4, 9, "I", 829999);                 // 高塔（让 danger 成立；用青色，避免红色系方块污染红色统计）
      bwSetQueues(["O","J","L","S","Z"], ["I","L","T","S","Z"]);
      cur = { type:"O", rot:0, x:8, y:BUF };
      playerAtk = [2];
      bwPaint();
      const dbgClearLift = window.__blockWarn("player");
      const clearRects = bwSpawnRects("O");
      const clearMainPx = bwSum(bwCountRedPerCell(el("board"), clearRects));
      const clearTopPx = bwCountRedInRect(el("board"), bwOverlayRect("player", BUF - 3, BUF - 1));
      chk("PREDICT_CLEAR_NO_LIFT", dbgClearLift && dbgClearLift.predict &&
        dbgClearLift.predict.cleared === 1 && dbgClearLift.predict.liftedG === 0 && dbgClearLift.predict.clutchAfter === true &&
        dbgClearLift.spawnSpot && dbgClearLift.spawnSpot.y === BUF,
        "cleared=" + (dbgClearLift && dbgClearLift.predict ? dbgClearLift.predict.cleared : "?") +
        " liftedG=" + (dbgClearLift && dbgClearLift.predict ? dbgClearLift.predict.liftedG : "?") +
        " clutchAfter=" + (dbgClearLift && dbgClearLift.predict && dbgClearLift.predict.clutchAfter ? 1 : 0) +
        " spotY=" + (dbgClearLift && dbgClearLift.spawnSpot ? dbgClearLift.spawnSpot.y : "?"));
      chk("PREDICT_CLEAR_NO_LIFT_PX", clearMainPx > 0 && clearTopPx === 0,
        "mainPx=" + clearMainPx + " abovePx=" + clearTopPx);

      /* ---------- 5) 预测 = 无当前块（spawn 窗口）+ 待受 G 抬升 → ❌ 在 BUF-2 overlay ---------- */
      bwBlank(board); bwBlank(BotField.board); bwClearAtk();
      cur = null;
      for(let r=22;r<=23;r++){ for(let c=3;c<=5;c++) bwPut(board, r, c, "J", 825000 + r * 10 + c); }
      bwSetQueues(["T","J","L","O","S"], ["I","L","T","S","Z"]);
      playerAtk = [2];
      bwPaint();
      const dbgWin = window.__blockWarn("player");
      const winTopPx = bwCountRedInRect(el("board"), bwOverlayRect("player", BUF - 2, BUF - 1));
      const winMainRed = bwWhole(el("board"));
      const winHalf = bwUpDev("player");
      const winMainHalfRed = bwCountRedInRect(el("board"), { x: 0, y: winHalf, w: el("board").width,
        h: Math.max(1, Math.round(cellDev / 2 + dpr)) });
      const winDeepRed = bwCountRedInRect(el("board"), { x: 0, y: winHalf + Math.round(cellDev / 2 + dpr),
        w: el("board").width, h: Math.max(1, Math.round(1.5 * cell * dpr)) });
      chk("PREDICT_SPAWN_WINDOW_LIFT", dbgWin && dbgWin.predict && dbgWin.predict.spawnWindow === true &&
        dbgWin.predict.liftedG === 2 && dbgWin.spawnSpot && dbgWin.spawnSpot.y === BUF - 2 &&
        winTopPx > 0 && winMainHalfRed > 0 && winDeepRed === 0,
        "window=" + (dbgWin && dbgWin.predict && dbgWin.predict.spawnWindow ? 1 : 0) +
        " liftedG=" + (dbgWin && dbgWin.predict ? dbgWin.predict.liftedG : "?") +
        " spotY=" + (dbgWin && dbgWin.spawnSpot ? dbgWin.spawnSpot.y : "?") +
        " topPx=" + winTopPx + " mainHalfRed=" + winMainHalfRed + " deepRed=" + winDeepRed);
      /* 对照：无待受 G → spawn 回到 BUF（主场地） */
      playerAtk = [];
      bwPaint();
      const dbgWinCtl = window.__blockWarn("player");
      const winCtlPx = bwSum(bwCountRedPerCell(el("board"), bwSpawnRects("T")));
      chk("PREDICT_SPAWN_WINDOW_CONTROL", dbgWinCtl && dbgWinCtl.predict && dbgWinCtl.predict.liftedG === 0 &&
        dbgWinCtl.spawnSpot && dbgWinCtl.spawnSpot.y === BUF && winCtlPx > 0 &&
        bwCountRedInRect(el("board"), bwOverlayRect("player", BUF - 3, BUF - 1)) === 0,
        "liftedG=" + (dbgWinCtl && dbgWinCtl.predict ? dbgWinCtl.predict.liftedG : "?") +
        " spotY=" + (dbgWinCtl && dbgWinCtl.spawnSpot ? dbgWinCtl.spawnSpot.y : "?") + " mainPx=" + winCtlPx);

      /* ---------- 6) HOLD 顶出：换 I 在当前盘面放不下 ---------- */
      bwBlank(board); bwClearAtk();
      bwPut(board, 19, 3, "J", 810001); bwPut(board, 20, 3, "J", 810002); bwPut(board, 21, 3, "J", 810003);
      bwSetQueues(["O","J","L","S","Z"], ["I","L","T","S","Z"]);
      holdType = "I"; canHold = true; cur = null;
      bwPaint();
      const holdCardL = el("cvHold") ? el("cvHold").closest(".card") : null;
      const holdOnFlag = bwRedShadow(holdCardL);
      const dbgHoldOn = window.__blockWarn("player");
      chk("HOLD_WARN_ON", holdOnFlag && dbgHoldOn && dbgHoldOn.holdWarn === true,
        "clutch=" + (dbgHoldOn ? (dbgHoldOn.clutchPending ? 1 : 0) : "?") + " spawn=" + (dbgHoldOn ? dbgHoldOn.holdPiece : "?"));

      /* ---------- 7) HOLD 安全：清掉阻挡 → 恢复原样 ---------- */
      bwBlank(board);
      bwPaint();
      chk("HOLD_WARN_SAFE", !bwRedShadow(holdCardL), "");

      /* ---------- 8) canHold=false → 不预警 ---------- */
      bwPut(board, 19, 3, "J", 811001); bwPut(board, 20, 3, "J", 811002); bwPut(board, 21, 3, "J", 811003);
      canHold = false;
      bwPaint();
      const dbgHoldNo = window.__blockWarn("player");
      chk("HOLD_CANHOLD_OFF", !bwRedShadow(holdCardL) && dbgHoldNo && dbgHoldNo.holdWarn === false, "");
      canHold = true;
      /* 8b) hold 为空：换的是队列第一块（queue[0]=I） */
      holdType = null;
      bwSetQueues(["I","J","L","O","S"], ["I","L","T","S","Z"]);
      bwPaint();
      chk("HOLD_EMPTY_QUEUE_ON", bwRedShadow(holdCardL) && window.__blockWarn("player").holdWarn === true, "");

      /* ---------- 9) clutchPending=true（上一手刚消行）→ Clutch 兜底，不预警 ---------- */
      clutchPending = true;
      bwPaint();
      const dbgHoldClutch = window.__blockWarn("player");
      chk("HOLD_CLUTCH_OFF", !bwRedShadow(holdCardL) && dbgHoldClutch && dbgHoldClutch.holdWarn === false && dbgHoldClutch.clutchPending === true, "");
      /* 10) clutchPending=false 的同一场景 → 重新预警（对照组） */
      clutchPending = false;
      bwPaint();
      chk("HOLD_CLUTCH_ON_AGAIN", bwRedShadow(holdCardL) && window.__blockWarn("player").holdWarn === true, "");

      /* ---------- 11) 场地顶出（0 消行 + G=2 抬升后下一块 T 放不下） ---------- */
      bwBlank(board); bwClearAtk();
      for(let r=20;r<=23;r++){ bwPut(board, r, 4, "J", 820000 + r); bwPut(board, r, 5, "J", 821000 + r); }
      bwSetQueues(["T","J","L","O","S"], ["I","L","T","S","Z"]);
      holdType = null; canHold = true;
      cur = { type:"T", rot:0, x:0, y:BUF };
      playerAtk = [2];
      bwPaint();
      const dbgFieldOn = window.__blockWarn("player");
      const fieldOnFlag = bwRedShadow(fieldBoxFor("player"));
      chk("FIELD_WARN_ON", fieldOnFlag && dbgFieldOn && dbgFieldOn.fieldRisk && dbgFieldOn.fieldRisk.topout === true,
        "lines=" + (dbgFieldOn && dbgFieldOn.fieldRisk ? dbgFieldOn.fieldRisk.lines : "?") + " G=" + (dbgFieldOn && dbgFieldOn.fieldRisk ? dbgFieldOn.fieldRisk.G : "?"));

      /* ---------- 12) 场地安全：清掉生成位阻挡（抬升后 up=2 能放下） ---------- */
      bwBlank(board);
      for(let r=22;r<=23;r++){ bwPut(board, r, 4, "J", 822000 + r); bwPut(board, r, 5, "J", 822100 + r); }
      bwPaint();
      chk("FIELD_WARN_SAFE", !bwRedShadow(fieldBoxFor("player")), "");

      /* ---------- 13) 消行不触抬升 + Clutch 兜底：硬降消 1 行 → 不预警 ---------- */
      bwBlank(board); bwClearAtk();
      for(let c=2;c<COLS;c++) bwPut(board, 39, c, "J", 830000 + c);
      bwPut(board, 0, 9, "J", 839999);              // 顶部缓冲行有方块：若抬升会被顶出
      bwSetQueues(["O","J","L","S","Z"], ["I","L","T","S","Z"]);
      cur = { type:"O", rot:0, x:0, y:BUF };
      playerAtk = [2];
      bwPaint();
      const dbgClear = window.__blockWarn("player");
      chk("FIELD_CLEAR_NO_WARN", !bwRedShadow(fieldBoxFor("player")) && dbgClear && dbgClear.fieldRisk &&
        dbgClear.fieldRisk.topout === false && dbgClear.fieldRisk.lines === 1 && dbgClear.fieldRisk.G === 0,
        "lines=" + (dbgClear && dbgClear.fieldRisk ? dbgClear.fieldRisk.lines : "?") +
        " G=" + (dbgClear && dbgClear.fieldRisk ? dbgClear.fieldRisk.G : "?"));

      /* ---------- 14) 同一盘面不消行 + G=2 抬升顶出 → 预警（对照组） ---------- */
      bwBlank(board); bwClearAtk();
      for(let c=2;c<COLS-1;c++) bwPut(board, 39, c, "J", 831000 + c);   // col9 留空 → 不满行
      bwPut(board, 0, 9, "J", 839998);
      cur = { type:"O", rot:0, x:0, y:BUF };
      playerAtk = [2];
      bwPaint();
      const dbgNoClear = window.__blockWarn("player");
      chk("FIELD_NO_CLEAR_LIFT_WARN", bwRedShadow(fieldBoxFor("player")) && dbgNoClear && dbgNoClear.fieldRisk &&
        dbgNoClear.fieldRisk.topout === true && dbgNoClear.fieldRisk.lines === 0 && dbgNoClear.fieldRisk.G === 2,
        "lines=" + (dbgNoClear && dbgNoClear.fieldRisk ? dbgNoClear.fieldRisk.lines : "?") +
        " G=" + (dbgNoClear && dbgNoClear.fieldRisk ? dbgNoClear.fieldRisk.G : "?"));

      /* ---------- 15) 三样同屏（预测 ❌ + HOLD 红影 + 抬升顶出场地红框）+ 真实复选框 ---------- */
      bwBlank(board); bwClearAtk();
      // 高堆：col0-2 高 18、col7-8 高 16、col3-6 低 4（col9 留空，避免出现满行）；
      // 缓冲行 row0 放一块（用青色，避免红色系方块污染红色像素统计）→ 0 消行 + G=2 抬升顶出
      for(let r=22;r<TOT;r++){ for(let c=0;c<=2;c++) bwPut(board, r, c, "J", 840000 + r * 10 + c); }
      for(let r=24;r<TOT;r++){ for(let c=7;c<=8;c++) bwPut(board, r, c, "S", 841000 + r * 10 + c); }
      for(let r=36;r<TOT;r++){ for(let c=3;c<=6;c++) bwPut(board, r, c, "L", 842000 + r * 10 + c); }
      bwPut(board, 0, 9, "I", 843001);
      bwPut(board, 20, 4, "J", 843002); bwPut(board, 19, 4, "J", 843003);   // 挡 O 的生成位（HOLD 红影）
      bwSetQueues(["J","L","T","S","Z"], ["I","L","T","S","Z"]);
      holdType = "O"; canHold = true; clutchPending = false;
      cur = { type:"L", rot:0, x:0, y:BUF };
      playerAtk = [2];
      tune.blockWarn = true;
      bwPaint();
      const allJRects = bwSpawnRects("J");
      const allX = bwSum(bwCountRedPerCell(el("board"), allJRects));
      const allHold = bwRedShadow(holdCardL);
      const allField = bwRedShadow(fieldBoxFor("player"));
      const dbgAll = window.__blockWarn("player");
      const allXCells = dbgAll && dbgAll.x ? dbgAll.x.xCells : 0;
      chk("ALL_THREE_SCENE", allXCells > 0 && allHold && allField,
        "x=" + allX + " xCells=" + allXCells + " hold=" + (allHold ? 1 : 0) + " field=" + (allField ? 1 : 0) +
        " risk=" + JSON.stringify(dbgAll && dbgAll.fieldRisk) + " spawnG=" + (dbgAll ? dbgAll.spawnG : "?") +
        " danger=" + (dbgAll ? dbgAll.danger : "?"));
      let cbFound = false, cbOff = false, cbOn = false, savedOffOk = false, savedOnOk = false, persistOk = false;
      let uiDefaultChecked = false;
      const box = el("inBlockWarn");
      if(box){
        cbFound = true;
        uiDefaultChecked = box.checked === true;
        box.checked = false; box.dispatchEvent(new Event("change"));
        const offX = bwCanvasRed("player");
        const offHold = bwRedShadow(holdCardL);
        const offField = bwRedShadow(fieldBoxFor("player"));
        try{ const raw = JSON.parse(localStorage.getItem(STORE_TUNE) || "null"); savedOffOk = !!raw && raw.blockWarn === false; }catch(e){}
        cbOff = offX === 0 && !offHold && !offField;
        box.checked = true; box.dispatchEvent(new Event("change"));
        const onX = bwCanvasRed("player");
        const onHold = bwRedShadow(holdCardL);
        const onField = bwRedShadow(fieldBoxFor("player"));
        try{ const raw = JSON.parse(localStorage.getItem(STORE_TUNE) || "null"); savedOnOk = !!raw && raw.blockWarn === true; }catch(e){}
        try{ persistOk = loadJSON(STORE_TUNE, DEFAULT_TUNE).blockWarn === true; }catch(e){}
        cbOn = onX > 0 && onHold && onField;
        chk("SWITCH_EVENT", cbOff && cbOn && savedOffOk && savedOnOk && persistOk,
          "off=" + offX + " on=" + onX + " saved=" + (savedOffOk && savedOnOk ? 1 : 0) + " persist=" + (persistOk ? 1 : 0));
        chk("UI_DEFAULT_CHECKED", uiDefaultChecked, "checked=" + (uiDefaultChecked ? 1 : 0));
      }else{
        chk("SWITCH_EVENT", false, "no-checkbox");
      }
      /* 关闭开关（直接改 tune）→ ❌ 立即消失（不依赖 DOM 事件） */
      tune.blockWarn = false;
      bwPaint();
      const directOffX = bwCanvasRed("player");
      chk("SWITCH_DIRECT_OFF", directOffX === 0 && !bwRedShadow(fieldBoxFor("player")) && !bwRedShadow(holdCardL), "px=" + directOffX);
      tune.blockWarn = true;
      bwPaint();
      chk("SWITCH_DIRECT_ON", bwCanvasRed("player") > 0, "");

      /* ---------- 16) 默认值 / 旧存档缺键视为开 ---------- */
      chk("DEFAULT_ON", DEFAULT_TUNE.blockWarn === true, "");
      let legacyOk = false;
      try{
        const legacy = Object.assign({}, DEFAULT_TUNE);
        delete legacy.blockWarn;
        localStorage.setItem(STORE_TUNE, JSON.stringify(legacy));
        legacyOk = loadJSON(STORE_TUNE, DEFAULT_TUNE).blockWarn === true;
      }catch(e){}
      chk("LEGACY_DEFAULT_ON", legacyOk, "");

      /* ---------- 17) 右场地（BOT）：生成位 ❌（spawn 窗口，标准位） ---------- */
      bwBlank(board); bwBlank(BotField.board); bwClearAtk();
      cur = null; BotField.cur = null;
      holdType = null; canHold = true; BotField.hold = null; BotField.canHold = true;
      bwSetQueues(["T","J","L","O","S"], ["T","J","L","O","S"]);
      for(let r=30;r<TOT;r++) bwPut(BotField.board, r, 9, "J", 850000 + r);   // BOT col9 高 10
      botAtk = [8];
      tune.blockWarn = true;
      bwPaint();
      const botRects = bwSpawnRects("T");
      const botXOn = bwSum(bwCountRedPerCell(el("botBoard"), botRects));
      const dbgBotX = window.__blockWarn("bot");
      botAtk = [];
      bwPaint();
      const botXOff = bwSum(bwCountRedPerCell(el("botBoard"), botRects));
      chk("BOT_X_ON", botXOn > 0 && dbgBotX && dbgBotX.danger === true, "px=" + botXOn);
      chk("BOT_X_NO_DANGER", botXOff === 0 && window.__blockWarn("bot") && window.__blockWarn("bot").danger === false, "px=" + botXOff);

      /* ---------- 18) 右场地（BOT）：HOLD 红影 ---------- */
      bwBlank(BotField.board); bwClearAtk();
      BotField.hold = "I"; BotField.canHold = true; BotField.cur = null;
      BotField.queue = ["O","J","L","S","Z"]; BotField.queueEnd = [false,false,false,false,true];
      bwPut(BotField.board, 19, 3, "J", 860001); bwPut(BotField.board, 20, 3, "J", 860002); bwPut(BotField.board, 21, 3, "J", 860003);
      bwPaint();
      const botHoldCard = el("cvBotHold") ? el("cvBotHold").closest(".card") : null;
      const dbgBotHold = window.__blockWarn("bot");
      chk("BOT_HOLD_WARN", bwRedShadow(botHoldCard) && dbgBotHold && dbgBotHold.holdWarn === true, "");
      bwBlank(BotField.board);
      bwPaint();
      chk("BOT_HOLD_SAFE", !bwRedShadow(botHoldCard), "");

      /* ---------- 19) 右场地（BOT）：场地红影 ---------- */
      bwBlank(BotField.board); bwClearAtk();
      for(let r=20;r<=23;r++){ bwPut(BotField.board, r, 4, "J", 870000 + r); bwPut(BotField.board, r, 5, "J", 871000 + r); }
      BotField.queue = ["T","J","L","O","S"]; BotField.queueEnd = [false,false,false,false,true];
      BotField.hold = null; BotField.canHold = true;
      BotField.cur = { type:"T", rot:0, x:0, y:BUF };
      botAtk = [2];
      bwPaint();
      const dbgBotField = window.__blockWarn("bot");
      chk("BOT_FIELD_WARN", bwRedShadow(fieldBoxFor("bot")) && dbgBotField && dbgBotField.fieldRisk && dbgBotField.fieldRisk.topout === true,
        "lines=" + (dbgBotField && dbgBotField.fieldRisk ? dbgBotField.fieldRisk.lines : "?") +
        " G=" + (dbgBotField && dbgBotField.fieldRisk ? dbgBotField.fieldRisk.G : "?"));
      bwBlank(BotField.board); BotField.cur = null; botAtk = [];
      bwPaint();
      chk("BOT_FIELD_SAFE", !bwRedShadow(fieldBoxFor("bot")), "");

      /* ---------- 收尾：报告 ---------- */
      const pass = fails.length === 0;
      const txt = "BW_MODE=PREDICTED_SPAWN_X CELL=" + cell + " DPR=" + dpr +
        " LEFT_X_ON=" + pxXOn + " LEFT_X_SAFE=" + pxXSafe +
        " X_UP2_Y=" + (dbgUp2 && dbgUp2.spawnSpot ? dbgUp2.spawnSpot.y : "?") +
        " X_CLUTCH_Y=" + (dbgClutchX && dbgClutchX.spawnSpot ? dbgClutchX.spawnSpot.y : "?") +
        " PREDICT_LIFT_Y=" + (dbgLockLift && dbgLockLift.spawnSpot ? dbgLockLift.spawnSpot.y : "?") +
        " PREDICT_LIFT_X=" + (xLockLift ? (xLockLift.xCells + "/" + xLockLift.xUnique) : "?") +
        " PREDICT_CLEAR=" + (dbgClearLift && dbgClearLift.predict ? (dbgClearLift.predict.cleared + "/lift" + dbgClearLift.predict.liftedG) : "?") +
        " SPAWN_WINDOW_Y=" + (dbgWin && dbgWin.spawnSpot ? dbgWin.spawnSpot.y : "?") +
        " TOPOUT_X=" + (xTop ? (xTop.xCells + "/" + xTop.xUnique + "/drop" + xTop.xDropped) : "?") +
        " SURF_UP=" + bwUpDev("player") +
        " HOLD_ON=" + (holdOnFlag ? 1 : 0) + " FIELD_ON=" + (fieldOnFlag ? 1 : 0) +
        " ALL_X=" + allX + " ALL_HOLD=" + (allHold ? 1 : 0) + " ALL_FIELD=" + (allField ? 1 : 0) +
        " BOT_X_ON=" + botXOn + " BOT_X_SAFE=" + botXOff +
        " CHECKS=" + rows.length + " FAILED=" + fails.length +
        (fails.length ? " FAILED_NAMES=" + fails.join(",") : "") +
        " RESULT=" + (pass ? "PASS" : "FAIL");
      const d = bwReport(txt);
      try{ d.setAttribute("data-debug", JSON.stringify({
        leftX: { on: pxXOn, safe: pxXSafe, cells: perCellOn },
        predict: {
          liftSpotY: (dbgLockLift && dbgLockLift.spawnSpot) ? dbgLockLift.spawnSpot.y : null,
          liftX: xLockLift ? { cells: xLockLift.xCells, unique: xLockLift.xUnique, keys: xLockLift.xKeys, dropped: xLockLift.xDropped } : null,
          clearX: dbgClearLift && dbgClearLift.predict ? { cleared: dbgClearLift.predict.cleared, liftedG: dbgClearLift.predict.liftedG, clutchAfter: dbgClearLift.predict.clutchAfter } : null,
          windowSpotY: (dbgWin && dbgWin.spawnSpot) ? dbgWin.spawnSpot.y : null,
          windowLiftedG: (dbgWin && dbgWin.predict) ? dbgWin.predict.liftedG : null,
          topoutX: xTop ? { cells: xTop.xCells, unique: xTop.xUnique, dropped: xTop.xDropped, clamped: xTop.xClamped, keys: xTop.xKeys, dups: xTop.xDups } : null
        },
        spawnFollow: {
          up2Y: (dbgUp2 && dbgUp2.spawnSpot) ? dbgUp2.spawnSpot.y : null,
          clutchY: (dbgClutchX && dbgClutchX.spawnSpot) ? dbgClutchX.spawnSpot.y : null,
          topout: !!(dbgTopOut && dbgTopOut.spawnSpot && dbgTopOut.spawnSpot.topout),
          overflowOffOverlay: offTopPx
        },
        hold: { on: !!allHold, clutchOff: true, canHoldOff: true },
        field: { on: !!allField, clearNoWarn: true },
        bot: { xOn: botXOn, xSafe: botXOff, hold: true, field: true },
        cell: cell, dpr: dpr, checks: rows.map(function(s){ return s; })
      })); }catch(e){}
      try{ console.log("BLOCKWARN_TEST", txt); }catch(e){}
    }finally{
      restore();
    }
  }

  /* ---------- #blockwarnshot=on|off ---------- */
  /* 高危演示盘面：当前块 T 硬降 0 消行 + 待受 G=2 抬升后，下一块 T 的 spawn 被顶到 BUF-2；
     生成位 ❌ 的 4 格都在可见区上方 → 全部画在顶部 overlay 上（无重复）；
     HOLD 里的 I 在当前盘面放不下 → HOLD 卡片红色外发光。
     截图的垃圾行虚线临时关闭，避免红色警示虚线混淆（虚线另有截图/自检）。 */
  function bwFillShotBoard(bd, base){
    bwBlank(bd);
    // 抬升 2 行后挡 T 的 spawn（y=20/19 被挡，y=18 可放）
    for(let r=22;r<=23;r++){ for(let c=3;c<=5;c++) bwPut(bd, r, c, "J", base + r * 10 + c); }
    // 挡 I 的生成位（I 的三档标准生成位各堵 1 格）→ HOLD 红影
    bwPut(bd, 19, 6, "J", base + 919001);
    bwPut(bd, 20, 6, "J", base + 920001);
    bwPut(bd, 21, 6, "J", base + 921001);
    // 其他列堆一点方块，让场地面貌正常 + danger 成立
    for(let r=30;r<TOT;r++){
      for(let c=0;c<3;c++) bwPut(bd, r, c, "J", base + r * 10 + c);
      for(let c=7;c<10;c++) bwPut(bd, r, c, "S", base + r * 10 + c);
    }
  }
  function runBlockWarnShot(mode){
    bwEnterVersus();
    tune.garbagePreview = false;          // 截图只看预测 ❌ + 红色预警
    tune.blockWarn = mode !== "off";
    bwBlank(board); bwBlank(BotField.board); bwClearAtk();
    bwFillShotBoard(board, 910000);
    bwFillShotBoard(BotField.board, 920000);
    bwSetQueues(["T","J","L","O","S"], ["T","J","L","O","S"]);
    holdType = "I"; canHold = true; BotField.hold = "I"; BotField.canHold = true;
    cur = { type:"T", rot:0, x:0, y:BUF };
    BotField.cur = { type:"T", rot:0, x:0, y:BUF };
    playerAtk = [2]; botAtk = [2];
    playerGarbagePending = 0; botGarbagePending = 0; backfirePending = 0;
    clutchPending = false;
    bwPaint();
    try{ updateHud(); }catch(e){}
    try{ document.title = "BLOCKWARN_SHOT=" + mode; }catch(e){}
  }
})();
/* ==========================================================================
   SECTION: 单人反噬练习的测试 / 截图钩子
   只有网址 hash 带对应参数时才执行，正常页面完全不跑（不产生任何额外绘制 / 定时器）：
     #bfevalautotest=1   自动验证（结果写进 document.title 与隐藏 div#bfevalautotest，RESULT=PASS/FAIL）：
                          · 模式切换：pickMode("backfire") 后 soloBackfireMode() 为真、body.solo-bf、
                            BOT 场地隐藏、tickBot 不推进 BOT、HUD 模式 = 反噬练习；
                          · 攻击 / 抬升：消行攻击进 backfirePending（0 消行不产生攻击）；
                            spawn 前按 cap 抬升（5 行 → 高 5；高 10 + pending 8 + cap14 → 高 14；
                            已达 cap 不再抬 / 不降低地形）；设置里的 bfCap 生效；
                          · 指标跟踪：构造已知盘面逐块喂 tracker，断言洞数 / 最高垃圾洞位置与
                            role episode 持续块数（跨 3 块 = 3）、抬升后洞身份延续、自造洞
                            lineage 继承与手算一致（±0）；垃圾缺口 dig 比例；
                          · 评估卡：真实 topout → 卡片出现、关键文本 / 评级在 S/A/B/C、导出 JSON
                            返回合法对象；关闭 / 再来一局按钮行为；窄屏不横向溢出（允许纵向滚动）。
     #bfevalshot=running|eval  截图用（切反噬练习、关开局遮罩、冻结游戏逻辑，不写存档）：
                          running = 进行中：堆 + 待抬垃圾 + 攻击条上的反噬行；
                          eval    = 伪造一局 summary → 评估卡（洞指标对比 / 评级）。
   ========================================================================== */
(function bfSoloTestHooks(){
  let hash = "";
  try{ hash = String(location.hash || ""); }catch(e){ return; }
  if(!hash) return;
  const autoM = /(?:^|[#&])bfevalautotest=([^&]*)/.exec(hash);
  const shotM = /(?:^|[#&])bfevalshot=(running|nuke-running|eval|nuke-eval)(?:&|$)/.exec(hash);
  const auto = !!(autoM && autoM[1] === "1");
  if(!auto && !shotM) return;
  setTimeout(function(){
    try{
      if(auto) runBfAutoTest();
      else runBfShot(shotM[1]);
    }catch(e){
      const msg = String((e && e.message) || e);
      try{ document.title = "BFEVAL_TEST_ERROR=" + msg; }catch(_){}
      try{ bfReport("BFEVAL TEST_ERROR=" + msg + " RESULT=FAIL"); }catch(_){}
    }
  }, 260);

  function bfReport(text){
    try{ document.title = text; }catch(e){}
    let d = document.getElementById("bfevalautotest");
    if(!d){ d = document.createElement("div"); d.id = "bfevalautotest"; d.style.display = "none"; document.body.appendChild(d); }
    d.textContent = text;
    return d;
  }
  function bfHideOverlay(){ const ov = el("overlay"); if(ov) ov.classList.add("hide"); }
  function bfBlank(bd){
    if(!bd) return;
    for(let r=0;r<TOT;r++){ const row = bd[r]; if(!row) continue; for(let c=0;c<COLS;c++) row[c] = 0; }
  }
  function bfPut(bd, r, c, t, id){ if(bd && bd[r] && c >= 0 && c < COLS) bd[r][c] = { t: t || "J", id: id || 1 }; }
  function bfRow(bd, r, txt, t, base){
    for(let c=0;c<txt.length && c<COLS;c++){ if(txt[c] !== ".") bfPut(bd, r, c, txt[c] === "G" ? "G" : (t || "J"), (base || 900000) + r * 10 + c); }
  }
  function bfPaint(){ try{ draw(); drawMini(true); updateHud(); }catch(e){} }

  /* ---------- #bfevalautotest=1 ---------- */
  function runBfAutoTest(){
    const rawTuneBefore = (function(){ try{ return localStorage.getItem(STORE_TUNE); }catch(e){ return null; } })();
    const overlayWasHidden = el("overlay") ? el("overlay").classList.contains("hide") : true;
    const cardWasHidden = el("bfEval") ? el("bfEval").classList.contains("hide") : true;
    const snap = {
      mode: tune.mode, bfCap: tune.bfCap, sound: tune.sound,
      running: running, paused: paused, over: over,
      board: board.map(function(r){ return r.slice(); }), cur: cur,
      pieces: pieces, playMs: playMs, score: score, lines: lines, level: level,
      bfp: backfirePending, pg: playerGarbagePending, bg: botGarbagePending,
      pa: playerAtk.slice(), ba: botAtk.slice(),
      queue: queue.slice(), queueEnd: queueEnd.slice(), holdType: holdType, canHold: canHold,
      bfRun: bfRun, bfEv: bfEv, bfLast: bfLastEval
    };
    const rows = [], fails = [];
    const chk = function(name, ok, detail){
      rows.push(name + "=" + (ok ? 1 : 0) + (detail !== undefined && detail !== "" ? "(" + detail + ")" : ""));
      if(!ok) fails.push(name);
    };
    const restore = function(){
      try{
        if(rawTuneBefore === null) localStorage.removeItem(STORE_TUNE);
        else localStorage.setItem(STORE_TUNE, rawTuneBefore);
      }catch(e){}
      tune.mode = snap.mode; tune.bfCap = snap.bfCap; tune.sound = snap.sound;
      running = snap.running; paused = snap.paused; over = snap.over;
      board = snap.board; cur = snap.cur;
      pieces = snap.pieces; playMs = snap.playMs; score = snap.score; lines = snap.lines; level = snap.level;
      backfirePending = snap.bfp; playerGarbagePending = snap.pg; botGarbagePending = snap.bg;
      playerAtk = snap.pa; botAtk = snap.ba;
      queue = snap.queue; queueEnd = snap.queueEnd; holdType = snap.holdType; canHold = snap.canHold;
      bfRun = snap.bfRun; bfEv = snap.bfEv; bfLastEval = snap.bfLast;
      try{ bfEvalHide(); }catch(e){}
      try{ refreshModeButtons(); layout(); bfPaint(); }catch(e){}
      try{
        const ov = el("overlay");
        if(ov){ if(overlayWasHidden) ov.classList.add("hide"); else { ov.classList.remove("hide"); alignOverlayToField(); } }
      }catch(e){}
      try{ if(!cardWasHidden && bfLastEval) bfEvalShow(bfLastEval); }catch(e){}
    };
    try{
      /* ---------- 1) 模式切换 ---------- */
      pickMode("backfire");
      tune.sound = false;
      chk("SOLO_MODE", soloBackfireMode());
      chk("BODY_CLASS", document.body.classList.contains("solo-bf"));
      const botWrapEl = el("botWrap");
      chk("BOT_FIELD_HIDDEN", !botWrapEl || getComputedStyle(botWrapEl).display === "none");
      const bp0 = BotField.pieces | 0;
      running = true; paused = false; over = false;
      tickBot(16); tickBot(16);
      chk("BOT_NOT_TICKED", (BotField.pieces | 0) === bp0);
      updateHud();
      chk("HUD_MODE", el("sMode") && el("sMode").textContent === "反噬练习", el("sMode") ? el("sMode").textContent : "?");
      chk("CAP_DEFAULT", bfCapLimit() === 14, "cap=" + bfCapLimit());

      /* ---------- 2) 攻击先压进 playerAtk 待受攻击条（4 消 = 4 行攻击；0 消行吃最老一波） ---------- */
      bfRunReset(); bfEv = bfEvBlank();
      pieces = 0; lines = 0; level = 1; score = 0;
      playerAtk = []; playerGarbagePending = 0; backfirePending = 0;
      bfBlank(board); bfPut(board, 38, 0, "J", 700001);   // 非空盘面（不在满行里）：避免 Perfect Clear 附 +5
      cur = null;
      applyScore(4, { spin: false, mini: false }, [39]);
      chk("ATK_TO_PENDING", atkTotal(playerAtk) === 4 && backfirePending === 0, "queue=" + atkTotal(playerAtk));
      chk("ATK_STAT", bfRun && bfRun.atkOut === 4, "atkOut=" + (bfRun ? bfRun.atkOut : "?"));
      chk("QUAD_STAT", bfRun && bfRun.quads === 1);
      /* 正常对局规则：0 消行锁定 → 吃下最老一波，进入 playerGarbagePending（下一块 spawn 抬起） */
      applyScore(0, { spin: false, mini: false }, []);
      chk("NO_CLEAR_EATS_OLDEST", atkTotal(playerAtk) === 0 && playerGarbagePending === 4,
        "queue=" + atkTotal(playerAtk) + " pg=" + playerGarbagePending);
      chk("NO_CLEAR_NO_NEW_ATK", bfRun && bfRun.atkOut === 4, "atkOut=" + (bfRun ? bfRun.atkOut : "?"));
      /* 攻击表本身：单行 0 / 双行 1 / 四行 4（与对战一致） */
      chk("ATK_TABLE", attackLines(1, null, false, false, 0) === 0 && attackLines(2, null, false, false, 0) === 1 &&
        attackLines(4, null, false, false, 0) === 4);

      /* ---------- 3) spawn 前按 cap 抬起 playerGarbagePending ---------- */
      bfRunReset(); bfEv = bfEvBlank();
      pieces = 0; over = false; running = true; paused = false; cur = null;
      playerAtk = []; playerGarbagePending = 0; backfirePending = 0;
      bfBlank(board);
      tune.bfCap = 14;   // 本节只测 pending 抬升
      playerGarbagePending = 5;
      spawn("T", false);
      chk("RAISE_5", stackHeight(board) === 5, "h=" + stackHeight(board));
      chk("RAISE_CONSUMED", playerGarbagePending === 0, "pg=" + playerGarbagePending);
      chk("RAISE_EVENT", bfEv.events.some(function(e){ return e.type === "raise" && e.g === 5; }));
      chk("RAISE_GAP_EVENT", bfEv.events.some(function(e){ return e.type === "raise" && e.hole >= 0; }));
      /* 高 10 + pending 8 + cap 14 → 只抬 4 行到 14，剩余 4 行保留（正常对局队列语义） */
      bfBlank(board);
      for(let r=30;r<TOT;r++) for(let c=0;c<COLS;c++) bfPut(board, r, c, "J", 710000 + r * 10 + c);
      playerGarbagePending = 8;
      spawn("T", false);
      chk("CAP_CLAMP_14", stackHeight(board) === 14, "h=" + stackHeight(board));
      chk("CAP_REMAIN", playerGarbagePending === 4, "pg=" + playerGarbagePending);
      /* 已经到 cap：不再抬、不降低地形，pending 保留 */
      playerGarbagePending = 5;
      spawn("T", false);
      chk("CAP_NO_LOWER", stackHeight(board) === 14, "h=" + stackHeight(board));
      chk("CAP_NO_LOWER_PENDING", playerGarbagePending === 5, "pg=" + playerGarbagePending);
      /* 设置里的 bfCap 生效（8~20 夹紧） */
      tune.bfCap = 8; chk("CAP_SETTING_8", bfCapLimit() === 8);
      tune.bfCap = 25; chk("CAP_SETTING_CLAMP", bfCapLimit() === 20, "cap=" + bfCapLimit());
      tune.bfCap = 14;
      chk("CAP_DEFAULT_BACK", bfCapLimit() === 14);

      /* ---------- 3.5) Nuke：攻击「直接」进 backfirePending（不进攻击条队列） ---------- */
      pickMode("nuke");
      chk("NUKE_MODE", soloNukeMode() && !soloBackfireMode());
      chk("NUKE_BODY_CLASS", document.body.classList.contains("solo-nuke") && !document.body.classList.contains("solo-bf"));
      updateHud();
      chk("NUKE_HUD", el("sMode") && el("sMode").textContent === "核弹练习", el("sMode") ? el("sMode").textContent : "?");
      bfRunReset(); bfEv = bfEvBlank();
      pieces = 0; lines = 0; level = 1; score = 0;
      playerAtk = []; playerGarbagePending = 0; backfirePending = 0;
      bfBlank(board); bfPut(board, 38, 0, "J", 730001); cur = null;
      b2b = false; combo = -1; b2bChain = 0;
      applyScore(4, { spin: false, mini: false }, [39]);
      chk("NUKE_DIRECT_PENDING", backfirePending === 4 && atkTotal(playerAtk) === 0,
        "bf=" + backfirePending + " queue=" + atkTotal(playerAtk));
      /* 0 消行在 Nuke 下不会去吃攻击条（队列正常是空的；人为塞一波验证不会被吃） */
      playerAtk = [2];
      applyScore(0, { spin: false, mini: false }, []);
      chk("NUKE_NO_CLEAR_EATS_QUEUE", backfirePending === 4 && atkTotal(playerAtk) === 0 && playerGarbagePending === 2,
        "bf=" + backfirePending + " queue=" + atkTotal(playerAtk) + " pg=" + playerGarbagePending);
      playerAtk = []; playerGarbagePending = 0;
      /* 攻击条仍显示直接待抬的 backfirePending（CSS display:block + 画布有像素） */
      draw();
      let nukeBarShown = false, nukeBarPx = 0;
      try{
        const bar = el("atkBar");
        nukeBarShown = !!bar && getComputedStyle(bar).display === "block";
        if(bar && bar.width && bar.height){
          const d = bar.getContext("2d").getImageData(0, 0, bar.width, bar.height).data;
          for(let i=0;i<d.length;i+=4) if(d[i+3] > 40){ nukeBarPx++; }
        }
      }catch(e){}
      chk("NUKE_BAR_SHOWN", nukeBarShown && nukeBarPx > 0, "px=" + nukeBarPx);
      /* spawn 前按 cap 抬起：高 10 + 直返 8 + cap 14 → 抬 4 行，pending 清空 */
      bfRunReset(); bfEv = bfEvBlank();
      bfBlank(board);
      for(let r=30;r<TOT;r++) for(let c=0;c<COLS;c++) bfPut(board, r, c, "J", 731000 + r * 10 + c);
      backfirePending = 8; playerGarbagePending = 0; tune.bfCap = 14; cur = null;
      spawn("T", false);
      chk("NUKE_RAISE_CAP", stackHeight(board) === 14 && backfirePending === 0, "h=" + stackHeight(board) + " bf=" + backfirePending);
      chk("NUKE_RAISE_EVENT", bfEv.events.some(function(e){ return e.type === "raise" && e.g === 4; }));
      /* Nuke 评估卡：标题 + 导出 mode=nuke */
      bfRunReset(); bfEv = bfEvBlank();
      bfBlank(board);
      for(let r=30;r<TOT;r++) bfRow(board, r, "JJJJJJJJJJ", "J", 832000);
      cur = null; pieces = 0; playMs = 0; lines = 0; level = 1; score = 0;
      over = false; running = true; paused = false;
      for(let i=0;i<3;i++){ bfSampleBeforeLock(); pieces++; playMs += 1200; }
      bfBlank(board);
      for(let r=18;r<TOT;r++) bfRow(board, r, "JJJJJJJJJJ", "J", 842000);
      pieces = 250; playMs = 300000; lines = 80; level = 5; score = 12345;
      spawn(null, false);
      chk("NUKE_TOPOUT_CARD", !!el("bfEval") && !el("bfEval").classList.contains("hide"));
      chk("NUKE_CARD_TITLE", (el("bfEval") ? el("bfEval").textContent : "").indexOf("核弹练习") >= 0);
      const nukeData = window.__bfEval && window.__bfEval.exportData ? window.__bfEval.exportData() : null;
      chk("NUKE_EXPORT_MODE", !!(nukeData && nukeData.mode === "nuke" && nukeData.summary && nukeData.summary.grade),
        nukeData ? nukeData.mode : "?");
      /* 回到 Backfire：后面的洞指标 / 评估卡检查沿用反噬模式 */
      pickMode("backfire");
      tune.bfCap = 14;
      chk("BACK_TO_BACKFIRE", soloBackfireMode());

      /* ---------- 4) 洞跟踪：构造已知盘面（底部垃圾 + 上方方块 + 3 个洞） ---------- */
      /* 行 34 = J 全实；行 35 = G 全实但 (35,6) 缺口；行 36/37 = G 全实但 (36,3)/(37,3) 缺口；
         行 38/39 = G 全实。于是 3 个洞：(35,6) cover=J（自造），(36,3)/(37,3) cover=G（垃圾）。 */
      const mkBoard = function(spec){
        const bd = [];
        for(let r=0;r<TOT;r++){
          const row = new Array(COLS).fill(0);
          const txt = spec[r] || "";
          for(let c=0;c<txt.length && c<COLS;c++) if(txt[c] !== ".") row[c] = { t: txt[c] === "G" ? "G" : "J", id: 800000 + r * 10 + c };
          bd.push(row);
        }
        return bd;
      };
      const specA = {};
      specA[34] = "JJJJJJJJJJ";
      specA[35] = "GGGGGG.GGG";   // col6 缺口
      specA[36] = "GGG.GGGGGG";   // col3 缺口
      specA[37] = "GGG.GGGGGG";   // col3 缺口
      specA[38] = "GGGGGGGGGG";
      specA[39] = "GGGGGGGGGG";
      const boardA = mkBoard(specA);
      const trA = bfHoleTrackerCreate();
      const rA1 = bfTrPush(trA, boardA, { p: 1, events: [] });
      chk("HOLE_COUNT", rA1.holes === 3, "holes=" + rA1.holes);
      chk("TOP_G_HOLE_POS", rA1.gRow === 36 && rA1.gCol === 3, "row=" + rA1.gRow + " col=" + rA1.gCol);
      const kindsA = trA.episodes.map(function(e){ return e.kind; }).sort().join(",");
      chk("HOLE_KINDS", kindsA === "bot,garbage,garbage", kindsA);
      const gapKinds = trA.episodes.filter(function(e){ return e.kind === "garbage"; }).map(function(e){ return e.row + "," + e.col; }).sort().join(" ");
      chk("GARBAGE_HOLE_CELLS", gapKinds === "36,3 37,3", gapKinds);
      const botCells = trA.episodes.filter(function(e){ return e.kind === "bot"; }).map(function(e){ return e.row + "," + e.col; }).join(" ");
      chk("BOT_HOLE_CELL", botCells === "35,6", botCells);
      /* 同一盘面连续 3 块 → 垃圾最高洞 role episode 持续 3 块 */
      bfTrPush(trA, boardA, { p: 2, events: [{ type: "lock" }] });
      bfTrPush(trA, boardA, { p: 3, events: [{ type: "lock" }] });
      bfTrFinish(trA);
      const segA = trA.topSegs[0];
      chk("TOP_G_DURATION_3", !!(segA && segA.duration === 3), segA ? "dur=" + segA.duration : "no-seg");
      chk("TOP_G_SEG_CENSORED", !!(segA && segA.reason === "alive_censored"), segA ? segA.reason : "?");
      chk("TOP_G_COMPLETED_0", trA.topSegs.filter(function(s){ return s.reason !== "alive_censored"; }).length === 0);

      /* 抬升后洞身份延续：盘面整体上移 2 行 + 底部 2 行垃圾，垃圾最高洞还是同一个洞 */
      const specB = {};
      for(const rk in specA) specB[Number(rk) - 2] = specA[rk];
      specB[38] = "GGGGGGGGGG"; specB[39] = "GGGGGGGGGG";
      const boardB = mkBoard(specB);
      const trB = bfHoleTrackerCreate();
      bfTrPush(trB, boardA, { p: 1, events: [] });
      bfTrPush(trB, boardB, { p: 2, events: [{ type: "raise", g: 2, hole: 9 }] });
      chk("RAISE_IDENTITY", !!(trB.pieceTop[1] && trB.pieceTop[0].gUid === trB.pieceTop[1].gUid),
        "uid1=" + trB.pieceTop[0].gUid + " uid2=" + trB.pieceTop[1].gUid);
      chk("RAISE_TO_G_ROW", trB.pieceTop[1] && trB.pieceTop[1].gRow === 34 && trB.pieceTop[1].gCol === 3,
        trB.pieceTop[1] ? (trB.pieceTop[1].gRow + "," + trB.pieceTop[1].gCol) : "?");
      chk("RAISE_HOLE_COUNT", trB.pieceTop[1] && trB.pieceTop[1].holes === trB.pieceTop[0].holes,
        (trB.pieceTop[1] ? trB.pieceTop[1].holes : "?") + "/" + trB.pieceTop[0].holes);

      /* 自造洞 lineage：p1 洞 A 出生；p2 A 被填 + 新洞 B 出生（继承 A 的起点）；p3 B 被填 → duration=2。
         （列 5 / 7 的 29~39 行除洞格外都填实，避免「实心格下方所有空格都算洞」的干扰） */
      const mkL = function(fill5, fill7){
        const bd = mkBoard({});
        for(let r=29;r<TOT;r++){ if(fill5(r)) bfPut(bd, r, 5, "J", 810500 + r); if(fill7(r)) bfPut(bd, r, 7, "J", 811500 + r); }
        return bd;
      };
      /* p1: 列 5 的 (30,5) 空 = 洞；其它全实 */
      const L1 = mkL(function(r){ return r !== 30; }, function(){ return true; });
      /* p2: 列 5 全实（旧洞死）+ 列 7 的 (30,7) 空 = 新洞 */
      const L2 = mkL(function(){ return true; }, function(r){ return r !== 30; });
      /* p3: 两列全实（新洞死） */
      const L3 = mkL(function(){ return true; }, function(){ return true; });
      const trL = bfHoleTrackerCreate();
      bfTrPush(trL, L1, { p: 1, events: [] });
      bfTrPush(trL, L2, { p: 2, events: [{ type: "lock" }] });
      bfTrPush(trL, L3, { p: 3, events: [{ type: "lock" }] });
      bfTrFinish(trL);
      const uidsP1 = trL.episodes.filter(function(e){ return e.bornP === 1; }).length;
      const uidsP2 = trL.episodes.filter(function(e){ return e.bornP === 2; }).length;
      chk("LINEAGE_BOTH_HOLES", uidsP1 === 1 && uidsP2 === 1, "p1=" + uidsP1 + " p2=" + uidsP2);
      chk("LINEAGE_INHERIT_1", trL.botInherit === 1, "inherit=" + trL.botInherit);
      const linEnded = trL.botLineages.filter(function(l){ return !l.alive; });
      chk("LINEAGE_ONE_ENDED", linEnded.length === 1, "ended=" + linEnded.length);
      chk("LINEAGE_DURATION_2", linEnded.length === 1 && linEnded[0].duration === 2,
        linEnded.length ? "dur=" + linEnded[0].duration : "?");
      chk("LINEAGE_HOPS_2", linEnded.length === 1 && linEnded[0].hops === 2,
        linEnded.length ? "hops=" + linEnded[0].hops : "?");

      /* 垃圾缺口 dig 比例：抬升 2 行登记 2 个缺口，之后填掉 1 个 → 50% */
      const trG = bfHoleTrackerCreate();
      const g0 = mkBoard({});
      const g1 = mkBoard({ 38: "GGGGGG.GGG", 39: "GGGGGG.GGG" });   // 同一缺口列（col6）的两行垃圾
      bfTrPush(trG, g0, { p: 1, events: [] });
      bfTrPush(trG, g1, { p: 2, events: [{ type: "raise", g: 2, hole: 6 }] });
      bfPut(g1, 38, 6, "J", 820001);   // 补掉上方那一格的缺口
      bfTrPush(trG, g1, { p: 3, events: [{ type: "lock" }] });
      bfTrFinish(trG);
      chk("GAP_INSERTED", trG.gapIns === 2, "ins=" + trG.gapIns);
      chk("GAP_DUG_1", trG.gapDug === 1, "dug=" + trG.gapDug);
      /* 旧口径只数“方块直接填缺口”；整行垃圾被消掉不算挖 → 新口径补上 cleared */
      const trC = bfHoleTrackerCreate();
      bfTrPush(trC, mkBoard({}), { p: 1, events: [] });
      bfTrPush(trC, mkBoard({ 38: "GGGGGG.GGG", 39: "GGGGGG.GGG" }), { p: 2, events: [{ type: "raise", g: 2, hole: 6 }] });
      bfTrPush(trC, mkBoard({}), { p: 3, events: [{ type: "clear", rows: [38, 39] }] });
      bfTrFinish(trC);
      chk("GAP_CLEARED_2", trC.gapCleared === 2 && trC.gapDug === 0, "cleared=" + trC.gapCleared + " dug=" + trC.gapDug);
      chk("GAP_TOTAL_RATIO", trC.gapIns === 2 && (trC.gapDug + trC.gapCleared) === 2, "ins=" + trC.gapIns);

      /* ---------- 5) 评估卡（真实 topout → finish()） ---------- */
      bfRunReset(); bfEv = bfEvBlank();
      bfBlank(board);
      for(let r=30;r<TOT;r++) bfRow(board, r, "JJJJJJJJJJ", "J", 830000);
      cur = null; pieces = 0; playMs = 0; lines = 0; level = 1; score = 0;
      over = false; running = true; paused = false;
      for(let i=0;i<3;i++){ bfSampleBeforeLock(); pieces++; playMs += 1200; }
      /* 构造接近满的盘面：下一块没有任何生成位 → 顶出（真 topout 路径） */
      bfBlank(board);
      for(let r=18;r<TOT;r++) bfRow(board, r, "JJJJJJJJJJ", "J", 840000);
      pieces = 250; playMs = 300000; lines = 80; level = 5; score = 12345;
      spawn(null, false);
      chk("TOPOUT_OVER", over === true);
      const card = el("bfEval");
      chk("CARD_SHOWN", !!card && !card.classList.contains("hide"));
      const cardText = card ? card.textContent : "";
      chk("CARD_TITLE", cardText.indexOf("本局评估") >= 0);
      chk("CARD_HOLE_METRICS", cardText.indexOf("洞 / 100 块") >= 0 && cardText.indexOf("垃圾最高洞") >= 0 &&
        cardText.indexOf("自造洞 lineage") >= 0);
      chk("CARD_BASELINE", cardText.indexOf("AI 基线") >= 0);
      const grade = bfLastEval && bfLastEval.rating ? bfLastEval.rating.grade : "";
      chk("CARD_GRADE", ["S", "A", "B", "C"].indexOf(grade) >= 0, "grade=" + grade);
      chk("CARD_TIPS", !!(bfLastEval && bfLastEval.rating.tips.length >= 1 && bfLastEval.rating.tips.length <= 2),
        bfLastEval ? bfLastEval.rating.tips.length : "?");
      const data = window.__bfEval && window.__bfEval.exportData ? window.__bfEval.exportData() : null;
      let jsonOk = false;
      try{ const txt = JSON.stringify(data); JSON.parse(txt); jsonOk = !!(data && data.summary && data.samples && data.summary.grade === grade); }catch(e){}
      chk("EXPORT_JSON", jsonOk);
      chk("EXPORT_SAMPLES", !!(data && Array.isArray(data.samples) && data.samples.length >= 3), data ? "n=" + data.samples.length : "?");
      chk("EXPORT_MODE_BACKFIRE", !!(data && data.mode === "backfire"), data ? data.mode : "?");
      /* 反噬模式下攻击越高越好（评估方向不能写反）；Nuke 仍越低越好 */
      const atkSample = { mode: "backfire", pieces: 600, holes: { per100: 53.58 }, topGarbage: { mean: 5.7 },
        botLineage: { mean: 3.9 }, dig: { ratio: 46.4 }, atkPer100: 65.15, quadsPer100: 5.21 };
      const atkBfCmp = bfEvalCompare(atkSample).filter(function(x){ return x.key === "atkPer100"; })[0];
      const atkNukeCmp = bfEvalCompare(Object.assign({}, atkSample, { mode: "nuke" })).filter(function(x){ return x.key === "atkPer100"; })[0];
      chk("ATK_DIR_BACKFIRE_HIGHER", !!(atkBfCmp && atkBfCmp.dir === "higher" && atkBfCmp.better === true),
        atkBfCmp ? (atkBfCmp.dir + "/" + atkBfCmp.better) : "?");
      chk("ATK_DIR_NUKE_LOWER", !!(atkNukeCmp && atkNukeCmp.dir === "lower" && atkNukeCmp.better === false),
        atkNukeCmp ? (atkNukeCmp.dir + "/" + atkNukeCmp.better) : "?");
      const gradeBf = bfEvalGrade(atkSample), gradeNuke = bfEvalGrade(Object.assign({}, atkSample, { mode: "nuke" }));
      chk("GRADE_BACKFIRE_REWARDS_ATK", gradeBf.score > gradeNuke.score, "bf=" + gradeBf.score + " nuke=" + gradeNuke.score);
      chk("TIPS_BACKFIRE_NO_HIGH_ATK", gradeBf.tips.join("|").indexOf("攻击过高") < 0, gradeBf.tips.join("|"));
      /* 挖除率低 / 无消行多时不能只靠高攻击顶到 S */
      const gradeWeakDig = bfEvalGrade(Object.assign({}, atkSample, { noClear: { count: 235, pct: 59 } }));
      chk("GRADE_CAP_LOW_DIG", gradeWeakDig.grade !== "S" && gradeWeakDig.tips.join("|").indexOf("无消行块占比过高") >= 0,
        gradeWeakDig.grade + " tips=" + gradeWeakDig.tips.join("|"));
      chk("CARD_ALIGN", (function(){
        try{
          const cr = card.getBoundingClientRect(), br = el("board").getBoundingClientRect();
          /* 正常屏：卡与场地逐边对齐；极窄屏（场地 < 200px）：卡以场地为中心放宽，只要求顶部对齐 + 水平居中 */
          const topOk = Math.abs(cr.top - br.top) <= 1;
          const centered = Math.abs((cr.left + cr.width / 2) - (br.left + br.width / 2)) <= 2;
          const exact = Math.abs(cr.left - br.left) <= 1 && Math.abs(cr.width - br.width) <= 1;
          return topOk && (exact || (br.width < 200 && cr.width >= br.width && centered));
        }catch(e){ return false; }
      })());
      /* 窄屏不横向溢出（允许纵向滚动） */
      chk("CARD_NO_H_OVERFLOW", (function(){
        try{
          const r = card.getBoundingClientRect();
          return r.left >= -1 && r.right <= window.innerWidth + 1 && card.scrollWidth <= card.clientWidth + 2;
        }catch(e){ return false; }
      })(), (function(){ try{ return Math.round(card.getBoundingClientRect().right) + "/" + window.innerWidth + " sw=" + card.scrollWidth + "/" + card.clientWidth; }catch(e){ return "?"; } })());

      /* ---------- 6) 关闭 / 再来一局按钮 ---------- */
      const closeBtn = el("bfEvalClose"), againBtn = el("bfEvalAgain");
      if(closeBtn){ closeBtn.click(); }
      chk("CLOSE_HIDES_CARD", card.classList.contains("hide"));
      const ovAfterClose = el("overlay");
      chk("CLOSE_BACK_TO_OVERLAY", !!(ovAfterClose && !ovAfterClose.classList.contains("hide")));
      /* 再来一局：用 stub 替换 start，只验证接线（不真的开一局） */
      const origStart = start;
      let started = 0;
      start = function(){ started++; };
      try{
        bfEvalShow(bfLastEval);
        if(againBtn) againBtn.click();
      }finally{ start = origStart; }
      chk("AGAIN_HIDES_CARD", card.classList.contains("hide"));
      chk("AGAIN_CALLS_START", started === 1, "started=" + started);

      /* ---------- 7) 其他模式不显示评估卡 ---------- */
      pickMode("marathon");
      chk("NO_CARD_MARATHON", !!(card && card.classList.contains("hide")));
      chk("BODY_CLASS_OFF", !document.body.classList.contains("solo-bf"));

      /* ---------- 8) 「结算本局」按钮：无需堆到顶即可出评估卡 ---------- */
      pickMode("backfire"); running = true; paused = false; over = false;
      bfRunReset(); pieces = 260; lines = 120; playMs = 160000; score = 4000; level = 3;
      updateHud();
      const settleBtn = el("btnSettle");
      const settleShown = !!settleBtn && settleBtn.style.display !== "none";
      if(settleBtn) settleBtn.click();
      chk("SETTLE_BTN_SHOWN", settleShown);
      chk("SETTLE_FINISHES_RUN", over === true && running === false);
      chk("SETTLE_SHOWS_CARD", !!(el("bfEval") && !el("bfEval").classList.contains("hide")));
      chk("SETTLE_EVAL_SUMMARY", !!(bfLastEval && bfLastEval.pieces === 260));
      pickMode("nuke"); running = true; paused = false; over = false; bfRunReset(); updateHud();
      const settleNukeShown = !!el("btnSettle") && el("btnSettle").style.display !== "none";
      chk("SETTLE_BTN_NUKE", settleNukeShown);
      pickMode("marathon"); running = true; over = false; updateHud();
      const settleMarathonHidden = !!el("btnSettle") && el("btnSettle").style.display === "none";
      chk("SETTLE_BTN_HIDDEN_MARATHON", settleMarathonHidden);
      try{ bfEvalHide(); }catch(e){}
      try{ pickMode("backfire"); running = true; paused = false; over = false; }catch(e){}

      /* ---------- 9) 训练压力总开关：默认关；开启后开局 2 波待受；放置后垃圾 <4 补 4 行攻击 ---------- */
      chk("TRAIN_DEFAULTS", tune.bfStartWaves === 2 && tune.bfTrainingPressure === false,
        "waves=" + tune.bfStartWaves + " on=" + tune.bfTrainingPressure);
      pickMode("backfire"); tune.bfStartWaves = 2; tune.bfTrainingPressure = false; tune.bfCap = 14;
      over = false; running = true; paused = false; reset();
      chk("TRAIN_OFF_NO_PRESSURE", atkTotal(playerAtk) === 0 && stackHeight(board) === 0 && bfGarbageRowsOnBoard() === 0,
        "queue=" + atkTotal(playerAtk) + " h=" + stackHeight(board));
      tune.bfTrainingPressure = true; over = false; running = true; paused = false; reset();
      chk("START_WAVES_8", atkTotal(playerAtk) === 8 && !!(bfRun && bfRun.startWaves === 2),
        "queue=" + atkTotal(playerAtk) + " waves=" + (bfRun ? bfRun.startWaves : "?"));
      chk("OPEN_NO_GARBAGE", stackHeight(board) === 0 && bfGarbageRowsOnBoard() === 0,
        "h=" + stackHeight(board) + " G=" + bfGarbageRowsOnBoard());
      const sampleP = bfSampleBeforeLock();
      chk("SAMPLE_PRESSURE", !!(sampleP && sampleP.pressure === 1));
      /* 放置后：场上垃圾行 0 < 4 → 补一波 4 行攻击（进攻击条，不算玩家攻击统计） */
      tune.bfStartWaves = 0; bfRunReset(); running = true; over = false;
      playerAtk = []; playerGarbagePending = 0; backfirePending = 0; bfBlank(board);
      bfRun.pendingWaveCheck = true;
      const lockWave = bfSoloMaybeAfterLockWave();
      chk("AFTER_LOCK_WAVE_4", lockWave === 4 && atkTotal(playerAtk) === 4 && bfRun.afterLockWaves === 1 &&
        bfRun.atkOut === 0, "w=" + lockWave + " q=" + atkTotal(playerAtk));
      /* 场上已有 4 行垃圾 → 不再补 */
      playerAtk = []; bfBlank(board);
      for(let r=36;r<TOT;r++) bfRow(board, r, "GGGGGGGGGG", "G", 861000 + r);
      bfRun.pendingWaveCheck = true;
      const noWave = bfSoloMaybeAfterLockWave();
      chk("AFTER_LOCK_SKIP_4G", noWave === 0 && atkTotal(playerAtk) === 0, "w=" + noWave + " G=" + bfGarbageRowsOnBoard());
      /* 没有 lock 标记 → 不补 */
      bfBlank(board); bfRun.pendingWaveCheck = false;
      chk("AFTER_LOCK_NO_FLAG", bfSoloMaybeAfterLockWave() === 0);
      const sampleE = bfSampleBeforeLock();
      chk("SAMPLE_EMPTY", !!(sampleE && sampleE.pressure === 0));
      tune.bfStartWaves = 2; tune.bfTrainingPressure = false;
      /* 报告 */
      const pass = fails.length === 0;
      const txt = "BF_MODE=SOLO_BACKFIRE+SOLO_NUKE CAP=" + bfCapLimit() +
        " CHECKS=" + rows.length + " FAILED=" + fails.length +
        (fails.length ? " FAILED_NAMES=" + fails.join(",") : "") +
        " RESULT=" + (pass ? "PASS" : "FAIL");
      bfReport(txt);
      try{
        const d = document.getElementById("bfevalautotest");
        if(d) d.setAttribute("data-debug", JSON.stringify({ checks: rows }));
      }catch(e){}
      try{ console.log("BFEVAL_TEST", txt); }catch(e){}
    } finally {
      restore();
    }
  }

  /* ---------- #bfevalshot=running|eval ---------- */
  function runBfShot(mode){
    pickMode(mode.indexOf("nuke") === 0 ? "nuke" : "backfire");
    tune.sound = false;
    running = false; paused = false; over = false;
    bfRunReset();
    bfEvalHide();
    bfHideOverlay();
    bfBlank(board); bfBlank(BotField.board);
    /* 堆一座带垃圾行的场地（视觉上像真在练反噬） */
    for(let r=32;r<TOT;r++){ bfRow(board, r, "JJJJJJJJJJ", "J", 850000); }
    bfRow(board, 38, "GGGGGG.GGG", "G", 851000);
    bfRow(board, 39, "GGGGGG.GGG", "G", 851100);
    for(let r=30;r<=31;r++){ bfRow(board, r, "JJJJJJJ...", "J", 852000); }
    /* 顶部再放几个方块 + 一个洞（展示洞指标是实时采样的） */
    bfPut(board, 29, 0, "J", 853001); bfPut(board, 28, 0, "J", 853002);
    bfPut(board, 28, 1, "J", 853003); bfPut(board, 29, 2, "J", 853004);
    if(mode === "running" || mode === "nuke-running"){
      running = true; paused = false; over = false;
      cur = { type: "T", rot: 0, x: 4, y: BUF - 1, uid: 999001 };
      if(mode === "nuke-running"){ backfirePending = 6; playerGarbagePending = 0; playerAtk = []; }
      else { backfirePending = 0; playerGarbagePending = 0; playerAtk = [6]; }
      botAtk = [];
      pieces = 137; lines = 41; score = 8642; level = 5; playMs = 96000;
      tune.bfCap = 14;
      layout(); bfPaint(); try{ updateHud(); }catch(e){}
    } else {
      cur = null; backfirePending = 0; playerAtk = []; botAtk = [];
      pieces = 412; lines = 96; score = 23180; level = 8; playMs = 331000;
      layout(); bfPaint();
      /* 假数据取用户 2026-11-30 13:29 的 Backfire 实际导出（398 块、59% 无消行、挖除率 43.8%）：
         用于检查“高攻击但挖不动”时评估卡是否会给 A 而不是 S。 */
      const fake = {
        pieces: 568, durationMs: 587630, pps: 0.967,
        lines: 427, linesPerPiece: 0.752, noClear: { count: 290, pct: 51.1 },
        atkOut: 387, atkPerPiece: 0.681, atkPer100: 68.13,
        quads: 40, quadsPer100: 7.04,
        maxH: 16, cap: 14,
        garbageRowsAdded: 223, raises: 85, raisedRows: 223,
        dig: { inserted: 223, dug: 88, cleared: 100, evicted: 0, ratio: 39.5, totalRatio: 84.3 },
        holes: { current: 0, avgPerSample: 4.15, episodes: 303, per100: 53.35, botEpisodes: 137 },
        topGarbage: { mean: 5.67, p50: 5, p90: 10, max: 19, completed: 61, total: 61, censored: 0 },
        botLineage: { mean: 0.05, p50: 2, p90: 7, max: 14, ended: 129, total: 129, inherited: 8 },
        baseline: BF_BASE, samples: []
      };
      fake.mode = mode.indexOf("nuke") === 0 ? "nuke" : "backfire";
      fake.rating = bfEvalGrade(fake);
      fake.compare = bfEvalCompare(fake);
      fake.diffText = bfEvalDiffText(fake.compare);
      bfEvalShow(fake);
    }
    try{ document.title = "BFEVAL_SHOT=" + mode; }catch(e){}
  }
})();

/* ==========================================================================
   SECTION: 实验室页 Nuke / Backfire 测试项自检（#labnukeautotest=1）
   只有 URL hash 含 labnukeautotest=1 时执行（玩家页没有 labNuke/labBackfire，直接跳过）：
     · #labBackfire / #labNuke 存在，且两者互斥（勾一个自动取消另一个）；
     · window.__backfire / window.__nuke 状态与复选框一致；
     · 引擎左侧（AI-A）攻击结算：__nuke → backfirePending 直返、playerAtk 保持空；
       __backfire → 攻击进 playerAtk（先抵消、剩余压回）、0 消行吃最老一波到 playerGarbagePending；
       两者都不 → 原 versus 逻辑（攻击发给 botAtk）；
     · 规划器 state.backfire 字段在 Nuke 下也为 true。
   结果写进 document.title 与隐藏 div#labnukeautotest（RESULT=PASS/FAIL）。
   ========================================================================== */
(function labNukeTestHooks(){
  let hash = "";
  try{ hash = String(location.hash || ""); }catch(e){ return; }
  if(!/(?:^|[#&])labnukeautotest=1/.test(hash)) return;
  setTimeout(function(){
    const rows = [], fails = [];
    const chk = function(name, ok, detail){
      rows.push(name + "=" + (ok ? 1 : 0) + (detail !== undefined && detail !== "" ? "(" + detail + ")" : ""));
      if(!ok) fails.push(name);
    };
    const report = function(text){
      try{ document.title = text; }catch(e){}
      let d = document.getElementById("labnukeautotest");
      if(!d){ d = document.createElement("div"); d.id = "labnukeautotest"; d.style.display = "none"; document.body.appendChild(d); }
      d.textContent = text;
      try{ d.setAttribute("data-debug", JSON.stringify({ checks: rows })); }catch(e){}
    };
    const snap = {
      nuke: window.__nuke, backfire: window.__backfire,
      board: board.map(function(r){ return r.slice(); }),
      playerAtk: playerAtk.slice(), pg: playerGarbagePending, bf: backfirePending,
      score: score, lines: lines, level: level, combo: combo, b2b: b2b,
      nkChecked: null, bfChecked: null
    };
    try{
      const nkCb = document.getElementById("labNuke");
      const bfCb = document.getElementById("labBackfire");
      chk("LAB_NUKE_CB", !!nkCb);
      chk("LAB_BACKFIRE_CB", !!bfCb);
      chk("LAB_NUKE_INIT_FROM_HASH", !!(nkCb && (!!nkCb.checked === !!snap.nuke)) || !snap.nuke,
        "checked=" + (nkCb ? nkCb.checked : "?") + " nuke=" + !!snap.nuke);
      /* 互斥：勾 Nuke → Backfire 自动取消 */
      if(nkCb && bfCb){
        if(bfCb.checked){ bfCb.checked = false; bfCb.dispatchEvent(new Event("change")); }
        nkCb.checked = true; nkCb.dispatchEvent(new Event("change"));
        chk("LAB_MUTEX_NUKE", nkCb.checked && !bfCb.checked && !!window.__nuke && !window.__backfire,
          "nuke=" + !!window.__nuke + " bf=" + !!window.__backfire);
        bfCb.checked = true; bfCb.dispatchEvent(new Event("change"));
        chk("LAB_MUTEX_BACKFIRE", bfCb.checked && !nkCb.checked && !!window.__backfire && !window.__nuke,
          "nuke=" + !!window.__nuke + " bf=" + !!window.__backfire);
      }
      /* 引擎攻击结算分支（直接调用 applyScore，构造非满行盘面避免 Perfect Clear） */
      const blank = function(){ for(let r=0;r<TOT;r++) for(let c=0;c<COLS;c++) board[r][c] = 0; };
      const put = function(r, c, t){ board[r][c] = { t: t, id: 990001 + r * 10 + c }; };
      const resetAtk = function(){ playerAtk = []; playerGarbagePending = 0; backfirePending = 0; b2b = false; combo = -1; b2bChain = 0; };
      blank(); put(38, 0, "J"); cur = null;
      window.__nuke = true; window.__backfire = false;
      resetAtk();
      applyScore(4, { spin: false, mini: false }, [39]);
      chk("LAB_NUKE_DIRECT", backfirePending === 4 && atkTotal(playerAtk) === 0,
        "bf=" + backfirePending + " queue=" + atkTotal(playerAtk));
      window.__nuke = false; window.__backfire = true;
      resetAtk();
      applyScore(4, { spin: false, mini: false }, [39]);
      chk("LAB_BACKFIRE_QUEUE", atkTotal(playerAtk) === 4 && backfirePending === 0,
        "bf=" + backfirePending + " queue=" + atkTotal(playerAtk));
      playerAtk = [2];
      applyScore(2, { spin: false, mini: false }, []);   // atk=1：先抵消自己最老一波
      chk("LAB_BACKFIRE_CANCEL", atkTotal(playerAtk) === 1 && backfirePending === 0,
        "queue=" + atkTotal(playerAtk));
      playerAtk = [3]; playerGarbagePending = 0;
      applyScore(0, { spin: false, mini: false }, []);   // 0 消行：吃最老一波
      chk("LAB_BACKFIRE_EAT", atkTotal(playerAtk) === 0 && playerGarbagePending === 3,
        "pg=" + playerGarbagePending);
      window.__nuke = false; window.__backfire = false;
      resetAtk(); botAtk = [];
      applyScore(4, { spin: false, mini: false }, [39]);
      chk("LAB_VERSUS_ATTACK", atkTotal(playerAtk) === 0 && atkTotal(botAtk) === 4,
        "bot=" + atkTotal(botAtk));
      /* 规划器 state.backfire：Nuke / Backfire 都算「会吃自己垃圾」的工况 */
      try{ if(!BotField.board || !BotField.board.length) BotField.reset(); }catch(e){}
      window.__nuke = true; window.__backfire = false;
      chk("LAB_PLANNER_STATE_NUKE", !!(BotField.toState() && BotField.toState().backfire === true));
      window.__nuke = false; window.__backfire = true;
      chk("LAB_PLANNER_STATE_BACKFIRE", !!(BotField.toState() && BotField.toState().backfire === true));
      window.__nuke = false; window.__backfire = false;
      chk("LAB_PLANNER_STATE_OFF", !!(BotField.toState() && BotField.toState().backfire === false));
    } catch(e){
      fails.push("EXCEPTION");
      rows.push("EXCEPTION=" + String((e && e.message) || e));
    } finally {
      /* 恢复：盘面 / 攻击队列 / 计分 / 复选框与 flags（按测试前的 hash 状态） */
      try{
        board = snap.board.map(function(r){ return r.slice(); });
        playerAtk = snap.playerAtk; playerGarbagePending = snap.pg; backfirePending = snap.bf;
        score = snap.score; lines = snap.lines; level = snap.level; combo = snap.combo; b2b = snap.b2b;
        const nkCb2 = document.getElementById("labNuke"), bfCb2 = document.getElementById("labBackfire");
        window.__nuke = !!snap.nuke; window.__backfire = !!snap.backfire;
        if(nkCb2) nkCb2.checked = !!snap.nuke;
        if(bfCb2) bfCb2.checked = !!snap.backfire;
        try{ refreshModeButtons(); layout(); draw(); updateHud(); }catch(e){}
      }catch(e){}
      const pass = fails.length === 0;
      const txt = "LABNUKE CHECKS=" + rows.length + " FAILED=" + fails.length +
        (fails.length ? " FAILED_NAMES=" + fails.join(",") : "") +
        " NUKE=" + (window.__nuke ? 1 : 0) + " BACKFIRE=" + (window.__backfire ? 1 : 0) +
        " RESULT=" + (pass ? "PASS" : "FAIL");
      report(txt);
      try{ console.log("LABNUKE_TEST", txt); }catch(e){}
    }
  }, 600);
})();
