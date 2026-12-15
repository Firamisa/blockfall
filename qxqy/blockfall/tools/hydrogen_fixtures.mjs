#!/usr/bin/env node
/* ============================================================================
   Hydrogen-TSpin 差分测试 · 局面 fixtures 生成器
   ----------------------------------------------------------------------------
   把 src/shared/hydrogen-tspin.js 原封不动地放进一个和页面/Worker 同口径的
   全局环境（TOT / COLS / BUF / SPAWN_UP / SHAPES / kickTable / attackLines /
   sfxComboAttack），用确定性 LCG 生成 200 个局面，调 aiHydrogenPlan(state)
   记下期望动作序列，输出成 Lua 源码
   qxqy/blockfall/tests/fixtures/hydrogen_fixtures.lua
   （形如 return { { state = {...}, plan = {...} }, ... }）。

   用法：
     <node> qxqy/blockfall/tools/hydrogen_fixtures.mjs
   ============================================================================ */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const JS_PATH = path.join(ROOT, "src", "shared", "hydrogen-tspin.js");
const OUT_PATH = path.join(ROOT, "qxqy", "blockfall", "tests", "fixtures", "hydrogen_fixtures.lua");
const CASE_COUNT = 200;
/* 额外补测：16~27 行的高堆 / 顶出（Clutch）局面。规范要求的 200 条仍是 0~14 行随机堆，
   这些加在后面用来覆盖 deepPlacementsBit 的高位 BFS 分支与 spawnPoseBit 的 Clutch 分支。 */
const EXTRA_COUNT = 12;

/* ---------------------------------------------------------------- 引擎常量 */
const TOT = 40;
const COLS = 10;
const BUF = 20;
const SPAWN_UP = 2;
const TYPES = ["I", "J", "L", "O", "S", "T", "Z"];

const BASE_MATRIX = {
  I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
  L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
  O: [[1, 1], [1, 1]],
  S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
  T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
  Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
};

/* 踢墙表逐项照抄 engine.js（y 向下为正） */
const KICK_JLSTZ = {
  "01": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "10": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "12": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "21": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "23": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  "32": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "30": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "03": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
};
const KICK_I_PLUS = {
  "01": [[0, 0], [1, 0], [-2, 0], [-2, 1], [1, -2]],
  "12": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  "23": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "30": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "10": [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  "21": [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  "32": [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  "03": [[0, 0], [-1, 0], [2, 0], [2, 1], [-1, -2]],
};

function rotateMatrix(m) {
  const n = m.length;
  const out = [];
  for (let r = 0; r < n; r++) {
    out[r] = [];
    for (let c = 0; c < n; c++) out[r][c] = m[n - c - 1][r];
  }
  return out;
}
const SHAPES = {};
for (const t of TYPES) {
  let m = BASE_MATRIX[t];
  const states = [];
  for (let s = 0; s < 4; s++) {
    const cells = [];
    for (let r = 0; r < m.length; r++) {
      for (let c = 0; c < m.length; c++) {
        if (m[r][c] === 1) cells.push([r, c]);
      }
    }
    states.push({ cells, size: m.length });
    m = rotateMatrix(m);
  }
  SHAPES[t] = states;
}
function kickTable(type) {
  return type === "I" ? KICK_I_PLUS : KICK_JLSTZ;
}

/* engine.js sfxComboAttack / attackLines 的逐行照抄 */
function sfxComboAttack(combo) {
  const c = Math.max(1, Math.min(20, Math.floor(Number(combo) || 1)));
  if (c <= 1) return 0;
  if (c <= 3) return 1;
  if (c <= 11) return 2;
  return 3;
}
function attackLines(n, spin, isB2B, perfect, comboAtk) {
  let a = 0;
  if (spin && spin.spin) {
    if (spin.mini) a = n === 0 ? 0 : (n >= 2 ? 1 : 0);
    else a = n === 0 ? 0 : (n === 1 ? 2 : (n === 2 ? 4 : 6));
  } else {
    a = [0, 0, 1, 2, 4][n] || 0;
  }
  if (n > 0 && isB2B) a += 1;
  if (perfect) a += 5;
  if (n > 0) a += Math.max(0, comboAtk || 0);
  return a;
}

/* --------------------------------------------------------- 装进 vm 沙箱 */
const SRC = fs.readFileSync(JS_PATH, "utf8");
const ctx = vm.createContext({});
ctx.globalThis = ctx;
ctx.window = ctx;
ctx.TOT = TOT;
ctx.COLS = COLS;
ctx.BUF = BUF;
ctx.SPAWN_UP = SPAWN_UP;
ctx.TYPES = TYPES;
ctx.SHAPES = SHAPES;
ctx.kickTable = kickTable;
ctx.attackLines = attackLines;
ctx.sfxComboAttack = sfxComboAttack;
vm.runInContext(SRC, ctx, { filename: "hydrogen-tspin.js" });
const aiHydrogenPlan = ctx.aiHydrogenPlan;
if (typeof aiHydrogenPlan !== "function") {
  console.error("FATAL: aiHydrogenPlan 没有挂到沙箱 global 上");
  process.exit(1);
}

/* -------------------------------------------------------- 确定性伪随机 */
function makeRng(seed) {
  let s = seed >>> 0;
  const rng = {
    next() {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s;
    },
    int(n) { return rng.next() % n; },
    pick(arr) { return arr[rng.next() % arr.length]; },
    chance(p) { return (rng.next() % 10000) / 10000 < p; },
  };
  return rng;
}

/* ------------------------------------------------------------- 局面构造 */
/* 返回 40 行 × 稀疏列（只放占用格，空位不写键 —— JS/Lua 两侧 falsy 语义一致） */
function makeBoard(rng, stackRows, garbageMode) {
  const board = [];
  for (let r = 0; r < TOT; r++) board.push({});
  for (let k = 0; k < stackRows; k++) {
    const r = TOT - 1 - k;
    const row = board[r];
    const kind = rng.int(10);
    if (garbageMode && kind < 3) {
      // 整行垃圾
      for (let c = 0; c < COLS; c++) row[c] = "G";
    } else if (garbageMode && kind < 5) {
      // 带一个可开洞的垃圾行（9 个 G）
      const hole = rng.int(COLS);
      for (let c = 0; c < COLS; c++) if (c !== hole) row[c] = "G";
    } else {
      // 普通行：随机密度（0.55~1.0），洞口靠上下行不同密度自然形成
      const dens = 55 + rng.int(46);
      for (let c = 0; c < COLS; c++) {
        if (rng.int(100) < dens) row[c] = rng.pick(TYPES);
      }
      // 保证这一行不是全空：至少补一个格
      let any = false;
      for (let c = 0; c < COLS; c++) if (row[c] !== undefined) { any = true; break; }
      if (!any) row[rng.int(COLS)] = rng.pick(TYPES);
    }
  }
  return board;
}

function makeState(rng, i) {
  const mode = i % 10;
  let stackRows;
  if (mode === 0) stackRows = 0;              // 空盘
  else if (mode === 1) stackRows = 1 + rng.int(3);
  else if (mode === 2) stackRows = 4 + rng.int(4);
  else if (mode === 3) stackRows = 8 + rng.int(4);
  else if (mode === 4) stackRows = 12 + rng.int(3);  // 高堆 12~14
  else stackRows = rng.int(15);               // 0~14 随机

  const garbageMode = mode === 5 || mode === 6 || mode === 7 || rng.chance(0.25);
  const board = makeBoard(rng, stackRows, garbageMode);

  const curType = TYPES[(i * 3 + rng.int(7)) % 7];
  const rot = rng.int(4);
  // 生成位附近（y = BUF / BUF-1 / BUF-2）为主，偶尔更低或更高
  const y = (mode === 8) ? rng.int(30) : (BUF - 2 + rng.int(5));
  const x = rng.int(9) - 1; // -1..7（部分朝向会越界 → 覆盖 “不可执行 → hard”）

  const nextLen = 2 + rng.int(4); // 2..5
  const next = [];
  for (let k = 0; k < nextLen; k++) next.push(rng.pick(TYPES));

  const hold = (mode === 9) ? undefined : (rng.chance(0.7) ? rng.pick(TYPES) : undefined);
  const canHold = rng.chance(0.8);

  const state = {
    board,
    cur: { type: curType, rot, x, y },
    next,
    canHold,
  };
  if (hold !== undefined) state.hold = hold;
  // 有些用例省略 b2b / combo，覆盖 undefined 分支
  if (rng.chance(0.8)) state.b2b = rng.chance(0.35);
  if (rng.chance(0.8)) state.combo = rng.int(8) - 1;   // -1..6

  if (rng.chance(0.3)) {
    const nW = 1 + rng.int(4);
    const waves = [];
    for (let k = 0; k < nW; k++) waves.push(1 + rng.int(6));
    state.garbageWaves = waves;
    // 少数用例同时给 garbage，验证「waves 优先」的分支
    if (rng.chance(0.25)) state.garbage = 1 + rng.int(8);
  } else if (rng.chance(0.35)) {
    state.garbage = 1 + rng.int(8);
  }

  if (rng.chance(0.25)) {
    const oppRows = rng.int(16);
    const oppBoard = [];
    for (let r = 0; r < TOT; r++) oppBoard.push({});
    for (let k = 0; k < oppRows; k++) {
      const r = TOT - 1 - k;
      for (let c = 0; c < COLS; c++) if (rng.chance(0.7)) oppBoard[r][c] = rng.pick(TYPES);
    }
    state.opp = { board: oppBoard, garbage: rng.chance(0.5) ? rng.int(10) : 0 };
  }
  return state;
}

/* ------------------------------------------------------- Lua 源码序列化 */
const ACTIONS = new Set(["left", "right", "soft", "cw", "ccw", "hold", "hard"]);

function luaStr(s) {
  return JSON.stringify(s);
}

function luaRow(row) {
  const keys = Object.keys(row).map(Number).sort((a, b) => a - b);
  if (!keys.length) return "{}";
  const parts = keys.map((c) => "[" + c + "]=" + luaStr(row[c]));
  return "{" + parts.join(",") + "}";
}

function luaBoard(board) {
  // 每行一个 [r]={...}，8 行一行，控制文件体积
  const lines = [];
  for (let r = 0; r < TOT; r += 8) {
    const parts = [];
    for (let k = r; k < Math.min(TOT, r + 8); k++) {
      parts.push("[" + k + "]=" + luaRow(board[k]));
    }
    lines.push("        " + parts.join(", "));
  }
  return "{\n" + lines.join(",\n") + "\n      }";
}

function luaList(arr, fn) {
  if (!arr.length) return "{}";
  return "{ " + arr.map(fn).join(", ") + " }";
}

function luaState(state) {
  const out = [];
  out.push("        board = " + luaBoard(state.board));
  out.push("        cur = { type = " + luaStr(state.cur.type) + ", rot = " + state.cur.rot +
    ", x = " + state.cur.x + ", y = " + state.cur.y + " }");
  out.push("        next = " + luaList(state.next, luaStr));
  if (state.hold !== undefined) out.push("        hold = " + luaStr(state.hold));
  out.push("        canHold = " + (state.canHold ? "true" : "false"));
  if (state.b2b !== undefined) out.push("        b2b = " + (state.b2b ? "true" : "false"));
  if (state.combo !== undefined) out.push("        combo = " + state.combo);
  if (state.garbageWaves !== undefined) out.push("        garbageWaves = " + luaList(state.garbageWaves, String));
  if (state.garbage !== undefined) out.push("        garbage = " + state.garbage);
  if (state.opp !== undefined) {
    out.push("        opp = {\n          board = " + luaBoard(state.opp.board) +
      ",\n          garbage = " + state.opp.garbage + "\n        }");
  }
  return "{\n" + out.join(",\n") + "\n      }";
}

/* 某一朝向的几何：最下行偏移与左右可用列范围 */
function pieceGeom(type, rot) {
  const cells = SHAPES[type][rot].cells;
  let maxR = 0, minC = 99, maxC = -99;
  for (const [r, c] of cells) {
    if (r > maxR) maxR = r;
    if (c < minC) minC = c;
    if (c > maxC) maxC = c;
  }
  return { maxR, minC, maxC };
}

/* 高位局面：16~27 行满/近满垃圾。
   当前块放在堆顶正上方（保证 reachSetBit 有解），堆高 18 行以上时
   minOcc <= BUF+2 → deepPlacementsBit 走高位 BFS；21 行以上时生成位被占 → Clutch。 */
function makeHighState(rng, i) {
  const stackRows = 16 + i; // 16..27
  const board = [];
  for (let r = 0; r < TOT; r++) board.push({});
  for (let k = 0; k < stackRows; k++) {
    const r = TOT - 1 - k;
    const row = board[r];
    const hole = rng.int(COLS);
    const kind = rng.int(4);
    if (kind === 0) {
      for (let c = 0; c < COLS; c++) row[c] = "G";
    } else if (kind === 1) {
      for (let c = 0; c < COLS; c++) if (c !== hole) row[c] = "G";
    } else {
      const dens = 60 + rng.int(41);
      for (let c = 0; c < COLS; c++) {
        if (rng.int(100) < dens) row[c] = rng.chance(0.5) ? "G" : rng.pick(TYPES);
      }
      if (Object.keys(row).length === 0) row[rng.int(COLS)] = "G";
    }
  }
  const curType = TYPES[(i * 5 + rng.int(7)) % 7];
  const rot = rng.int(4);
  const geo = pieceGeom(curType, rot);
  const minOcc = TOT - stackRows;
  let y = minOcc - geo.maxR - 1 - rng.int(3); // 堆顶上方 0~2 格
  if (y < 0) y = 0;
  const xLo = -geo.minC;
  const xHi = COLS - 1 - geo.maxC;
  const x = xLo + rng.int(xHi - xLo + 1);
  const state = {
    board,
    cur: { type: curType, rot, x, y },
    next: [TYPES[(i + 1) % 7], "T", rng.pick(TYPES), rng.pick(TYPES), rng.pick(TYPES)],
    canHold: rng.chance(0.7),
  };
  if (rng.chance(0.6)) state.hold = rng.pick(TYPES);
  if (rng.chance(0.7)) state.b2b = rng.chance(0.5);
  if (rng.chance(0.7)) state.combo = rng.int(8) - 1;
  if (rng.chance(0.5)) {
    const nW = 1 + rng.int(3);
    const waves = [];
    for (let k = 0; k < nW; k++) waves.push(1 + rng.int(6));
    state.garbageWaves = waves;
  } else if (rng.chance(0.4)) {
    state.garbage = 1 + rng.int(8);
  }
  return state;
}

/* --------------------------------------------------------------- 主流程 */
const rng = makeRng(0x5eed1234);
const cases = [];
const stats = { hard: 0, noHold: 0, spins: 0, high: 0 };

function addCase(state, tag) {
  let plan;
  try {
    plan = aiHydrogenPlan(state);
  } catch (e) {
    plan = ["hard"];
  }
  if (!Array.isArray(plan) || !plan.length) plan = ["hard"];
  for (const a of plan) {
    if (!ACTIONS.has(a)) throw new Error("非法动作 " + a + " @" + tag);
  }
  if (plan[plan.length - 1] !== "hard") plan = plan.concat(["hard"]);
  if (plan.length === 1) stats.hard++;
  if (state.hold === undefined) stats.noHold++;
  if (plan.indexOf("cw") >= 0 || plan.indexOf("ccw") >= 0) stats.spins++;
  if (tag[0] === "h") stats.high++;
  cases.push({ state, plan: plan.slice() });
}

for (let i = 0; i < CASE_COUNT; i++) addCase(makeState(rng, i), "case " + i);
for (let i = 0; i < EXTRA_COUNT; i++) addCase(makeHighState(rng, i), "high " + i);

const header = [
  "-- ============================================================================",
  "-- 自动生成，请勿手改：qxqy/blockfall/tools/hydrogen_fixtures.mjs",
  "-- 期望值来自 src/shared/hydrogen-tspin.js 的 aiHydrogenPlan(state)，",
  "-- 环境（TOT/COLS/BUF/SPAWN_UP/SHAPES/kickTable/attackLines/sfxComboAttack）",
  "-- 与 engine.js 同口径。共 " + cases.length + " 条（前 " + CASE_COUNT + " 条 0~14 行随机堆，",
  "-- 后 " + EXTRA_COUNT + " 条 16~27 行高位/Clutch 补测）。",
  "-- ============================================================================",
  "return {",
];
const body = cases.map((c, i) => {
  return "  { -- [" + i + "]\n    state = " + luaState(c.state) + ",\n    plan = " +
    luaList(c.plan, luaStr) + ",\n  }";
});
const text = header.join("\n") + "\n" + body.join(",\n") + ",\n}\n";

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, text, "utf8");
console.log("wrote " + cases.length + " fixtures -> " + path.relative(ROOT, OUT_PATH));
console.log("  fallback {hard}: " + stats.hard + " · 无 hold: " + stats.noHold +
  " · 含旋转动作: " + stats.spins + " · 高位补测: " + stats.high);
