/* 服务端规则加载器：直接从 src/shared/engine.js **抽取源码**在 Node vm 里跑，
   保证「服务器 / 玩家 / BOT」用的是同一份规则实现（同一份 spawn/lock/下落/攻击代码），
   不另写一套 Node 版规则。
   ----------------------------------------------------------------------------
   · 只取纯规则部分：常量 / 形状 / 碰撞 / 生成位 / Spin 判定（T 三角 + All-Mini）/ 写块 / 抬垃圾 /
     攻击表 / fieldStepFall / makeBotField（非 legacy 实例）。
   · 一切 DOM / 音效 / 日志都关掉（sound:false, clearInfo:false, log:false）。
   · 和 tools/sim/sandbox.mjs 同一套 grabDecl/grabFn 抽取方式。 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT, grabDecl, grabFn } from "../sim/sandbox.mjs";

const ENG_PATH = path.join(ROOT, "src/shared/engine.js");

export function loadFieldRules(enginePath = ENG_PATH) {
  const ENG = fs.readFileSync(enginePath, "utf8");
  const parts = [];
  for (const d of ["COLS", "FIELD_ROWS", "BUF", "TOT", "SPAWN_UP", "TYPES", "BASE_MATRIX", "COLOR", "MAX_FALL",
    "KICK_JLSTZ", "KICK_I", "KICK_I_PLUS", "KICK_180", "CLEAR_WORD", "garbSeedState"]) {
    parts.push(grabDecl(ENG, d));
  }
  {
    const k = ENG.indexOf("const SHAPES = {};");
    if (k < 0) throw new Error("SHAPES block not found");
    parts.push(ENG.slice(k, ENG.indexOf("function occupied(", k)));
  }
  for (const f of ["rotateMatrix", "kickTable", "occupied", "boardFitsOn", "fitsSpawnOn",
    "findSpawnSpotOn", "findSpawnClutchOn", "tSpinCornersOn", "isImmobileOn", "detectSpinOn",
    "spinDisplayText", "spinColorOf", "writePieceCellsOn",
    "riseGarbageRowsOn", "liftPieceOnRise", "attackLines", "sfxComboAttack", "atkTotal", "cancelAtk",
    "stackHeight", "garbRand", "fieldStepFall", "fieldStepSpawnWindow", "makeBotField", "fieldTakePreRot",
    "fieldFlushPreToPlan",
    /* 玩家/BOT 共用落块状态机：makeBotField 的 reset/spawn/move/rotate/drop/update 直接调用 */
    "fieldLowestRow", "fieldResetLockState", "fieldAfterDescend", "fieldSoftDropAction", "fieldTouchLockReset",
    "fieldExhaustLockResets", "fieldStepForcedFall", "fieldMoveHorizontal", "fieldTryRotate"]) {
    parts.push(grabFn(ENG, f));
  }
  const ctx = {
    console, Math, JSON, Array, Object, String, Number, Boolean, Error, Date, performance,
    isFinite, parseInt, parseFloat,
    window: {},                              // F.lock 里的 __dig/__atkClear 等钩子都不存在
    document: { createElement: () => ({ textContent: "", appendChild() {} }), createTextNode: () => ({}) },
    tune: { sound: false, spawnWait: 0, srsPlus: true, allMini: false, resets: 15, lock: 500 },
    versusMode: () => true,
    meleeMode: () => true,
    resetLimit: () => ctx.tune.resets,
    vsStats: { P: { clear: [] }, B: { clear: [], pieces: 0, lines: 0, atk: 0, taken: 0, spin: 0, maxH: 0 } },
    playerAtk: [], botAtk: [],
    clearDelayMs: () => 220,                 // 和页面一致（tune.clearDelay 默认 220）
    speedMs: () => 1000,                     // 马拉松 1 级
    lockDelayMs: () => 500,
    /* 序列：服务器用「每块场地自己的 7-bag」 */
    labSameSeq: false,
    seqCursor: {},
    seqNext: () => "I",
    bagSeedActive: () => 1,
  };
  vm.createContext(ctx);
  vm.runInContext(parts.join("\n"), ctx, { filename: "engine-rules-server.js" });
  const api = vm.runInContext("({ COLS: COLS, TOT: TOT, TYPES: TYPES, occupied: occupied, makeBotField: makeBotField, attackLines: attackLines, atkTotal: atkTotal, cancelAtk: cancelAtk, stackHeight: stackHeight })", ctx);

  /** 创建一块服务器端场地（和混战 BOT 完全同一套规则，可随时喂动作/推进） */
  function createField(cfg = {}) {
    const F = api.makeBotField(Object.assign({
      gravity: true, sound: false, clearInfo: false, log: false,
      index: cfg.index | 0, name: cfg.name || "",
    }, cfg));
    F.reset();
    return F;
  }
  return { ctx, COLS: api.COLS, TOT: api.TOT, TYPES: api.TYPES, occupied: api.occupied, attackLines: api.attackLines, atkTotal: api.atkTotal, cancelAtk: api.cancelAtk, stackHeight: api.stackHeight, createField };
}
