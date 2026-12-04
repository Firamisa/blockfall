/**
 * coldclear.js -- hand-written JavaScript loader / wrapper for the Cold Clear
 * Falling-block AI compiled to `wasm32-unknown-unknown` through its official C API
 * (the `c-api` crate of https://github.com/MinusKelvin/cold-clear).
 *
 * NO wasm-bindgen: the .wasm is a plain C-ABI cdylib. This file instantiates it
 * with `WebAssembly.instantiate`, talks to it through `instance.exports`, and
 * copies structs in/out of the exported linear `memory` by hand.
 *
 * ---------------------------------------------------------------------------
 * QUICK START (Node ESM)
 * ---------------------------------------------------------------------------
 *   import { init, newBot, PIECE } from './coldclear.js';
 *
 *   const cc = await init('./coldclear.wasm');      // path (Node) or URL (browser)
 *                                                 // or a Uint8Array/ArrayBuffer
 *   const bot = newBot({
 *     board: [...],      // 40 rows x 10 cols, row index 0 = BOTTOM row
 *     hold: null,        // null | 'I' | 0..6
 *     next: ['T','I','O','S','Z','L','J', ...],  // queue; next[0] = current piece
 *     b2b: false,
 *     combo: 0,
 *   });
 *   const plan = bot.plan();                       // synchronous, runs the search
 *   // plan = {
 *   //   status:'ok', hold:false, piece:2, rotation:0, x:3, y:19,
 *   //   cells:[[3,19],[4,19],[5,19],[4,20]],
 *   //   movements:[0,0,4], nodes:1234, depth:5, rank:0,
 *   //   plan:[{piece:2,tspin:0,cells:[[..]],clearedLines:[-1,-1,-1,-1]}, ...],
 *   //   ms:0.42
 *   // }
 *
 * ---------------------------------------------------------------------------
 * API
 * ---------------------------------------------------------------------------
 *   init(source, opts?) -> Promise<CC>
 *       source: string | URL | ArrayBuffer | TypedArray | Response |
 *               WebAssembly.Module | WebAssembly.Instance
 *       Node loads a string path via fs; browsers/in Node fetch a URL.
 *       Also performs an ABI self-check (struct layouts + exported functions).
 *
 *   newBot(config) -> ColdClearBot          (uses the last init()ed wasm)
 *       config = {
 *         board,        // required. 40x10, index 0 = bottom. Accepts:
 *                       //   Uint8Array(400) flat (y*10+x), array of 40 rows
 *                       //   ('#'/'.' strings or 0/1 arrays), or 40x10 array
 *         hold,         // null | piece index | 'I'..'Z'
 *         next,         // array of piece indices/names; next[0] = current
 *         bagRemain,    // u32 EnumSet of pieces left in the current bag (default 0 = unknown)
 *         b2b, combo,   // back-to-back flag / combo count (default false / 0)
 *         options: { mode, spawnRule, pcloop, minNodes, maxNodes, threads,
 *                    useHold, speculate, incoming },
 *                       // defaults come from cc_default_options() + tuning below
 *         weights: 'default' | 'fast' | { [weightName]: value, ... },
 *       }
 *
 *   bot.update(state) -> this
 *       Resets the engine to a complete game state (board/hold/queue/b2b/combo).
 *       Re-launches the underlying bot (the C API cannot change hold/queue
 *       arbitrarily otherwise). Cheap: ~10-40us.
 *
 *   bot.plan() -> object | null
 *       Requests a move and blocks (synchronously) until Cold Clear has one.
 *       Returns null if the engine needs more pieces (status 'waiting' or
 *       'dead'; see bot.status).
 *
 *   bot.planFor(state) -> object | null   // update(state) then plan()
 *   bot.destroy()                          // frees wasm heap allocations
 *   bot.status                             // 'ok' | 'waiting' | 'dead' after plan()
 *
 *   planOnce(config) -> object | null      // convenience: new bot, plan, destroy
 *
 *   cc.defaultOptions()  -> plain object (values read back from the wasm)
 *   cc.defaultWeights()  -> plain object
 *   cc.fastWeights()     -> plain object
 *   cc.exports / cc.memory / cc.alloc(bytes) / cc.free(ptr, size) / cc.fns
 *
 * ---------------------------------------------------------------------------
 * C API functions used (official, from c-api/src/lib.rs)
 * ---------------------------------------------------------------------------
 *   cc_default_options(ptr) / cc_default_weights(ptr) / cc_fast_weights(ptr)
 *   cc_launch_with_board_async(options, weights, book, field, bag_remain, hold,
 *                              b2b, combo, pieces, count) -> bot
 *   cc_request_next_move(bot, incoming)        (calls the search synchronously)
 *   cc_poll_next_move(bot, move, plan, &plan_len) -> status
 *       (also plays the move internally, i.e. advances the engine state)
 *   cc_destroy_async(bot)
 *   cc_add_next_piece_async / cc_reset_async / cc_launch_async /
 *   cc_block_next_move / cc_load_book_from_memory / cc_destroy_book
 *   cc_alloc(size) / cc_free(ptr, size)   <- our only addition to the C API
 *
 * Coordinate system (Cold Clear 底层库):
 *   x = 0..9 (0 = left column), y = 0..39 (0 = BOTTOM row, 39 = top row).
 *   Row 0 of `board` is therefore the BOTTOM row. `next[0]` is the piece that
 *   is about to be placed.
 *
 * Memory / queue guidance:
 *   Cold Clear preallocates one search "generation" per queued piece. This build
 *   shrinks those allocations for wasm, but a 24-piece queue still needs ~9 MiB
 *   of wasm heap (7 pieces ~3 MiB, 40 pieces ~15 MiB). Pass at most ~24 pieces of
 *   lookahead; passing the whole 200+ piece game queue only wastes memory.
 *   The wasm heap never shrinks (standard wasm behaviour) but it is reused
 *   across bots - 300 create/plan/destroy cycles kept it flat at ~9.8 MiB.
 *
 * Performance (Node v24, Windows x64, this build):
 *   init = ~22 ms (one-off); bot.update() = ~0.06 ms; bot.plan() p50 = 3.8 ms at
 *   the default minNodes=2000 (depth ~7). See cc-report.md for the full sweep.
 *
 * Limitations:
 *   - Single-threaded: CCOptions.threads is clamped to 1. Search strength is
 *     controlled with options.minNodes / maxNodes (0 / 1000 / 2000 / 5000 /
 *     10000 => 0.35 / 2.05 / 3.63 / 8.90 / 18.12 ms p50 per piece).
 *   - pcloop (perfect-clear loops) is not available on wasm32 (upstream too).
 *   - cc_load_book_from_file is a stub returning NULL on wasm32; use the raw
 *     cc_load_book_from_memory() for .ccbook data.
 *   - poll() makes the engine advance past the piece (it plays the move
 *     internally), so `plan()` is "one question per piece": to plan a new
 *     position use update()/planFor() (which re-launches, ~0.06 ms), not reset()
 *     with an arbitrary board. reset() keeps upstream semantics (garbage lines
 *     only; hold/queue cannot change).
 *   - plan.rotation is derived from the reported move inputs (net cw/ccw from
 *     the North spawn state); plan.cells are the authoritative final cells.
 *
 * License: Cold Clear is MPL-2.0. This wrapper is original MIT-style code; the
 * compiled `coldclear.wasm` contains Cold Clear sources, and the corresponding
 * source (plus build patches) is available next to it in `cold-clear-src/` and
 * `PATCHES.md`.
 */

export const PIECE = Object.freeze({
  I: 0, O: 1, T: 2, L: 3, J: 4, S: 5, Z: 6,
});
export const PIECE_NAMES = Object.freeze(['I', 'O', 'T', 'L', 'J', 'S', 'Z']);
export const PIECE_CHARS = Object.freeze(['I', 'O', 'T', 'L', 'J', 'S', 'Z']);

export const MOVEMENT = Object.freeze({
  LEFT: 0, RIGHT: 1, CW: 2, CCW: 3, DROP: 4,
});
export const MOVEMENT_NAMES = Object.freeze(['left', 'right', 'cw', 'ccw', 'drop']);

export const MOVEMENT_MODE = Object.freeze({ ZERO_G: 0, TWENTY_G: 1, HARD_DROP_ONLY: 2 });
export const SPAWN_RULE = Object.freeze({ ROW_19_OR_20: 0, ROW_21_AND_FALL: 1 });
export const PC_PRIORITY = Object.freeze({ OFF: 0, FASTEST: 1, ATTACK: 2 });
export const TSPIN_STATUS = Object.freeze({ NONE: 0, MINI: 1, FULL: 2 });
export const POLL_STATUS = Object.freeze({ MOVE: 0, WAITING: 1, DEAD: 2 });

/** EnumSet bits for `bagRemain` (bit order = Piece enum order = I,O,T,L,J,S,Z). */
export const FULL_BAG = 0b1111111;

// ---------------------------------------------------------------------------
// repr(C) struct layouts for wasm32 (all fields naturally aligned, no packing)
// ---------------------------------------------------------------------------

const SIZE = Object.freeze({
  options: 28,
  weights: 180,
  move: 152,     // CCMove
  placement: 32, // CCPlanPlacement
  board: 400,
  u32: 4,
  rootCandidate: 24, // TOPK PATCH: CCRootCandidate (repr(C))
});
const PLAN_CAPACITY = 64; // max placements read back from one move
const MAX_QUEUE = 64;     // max pieces passed to cc_launch_with_board_async

// CCOptions field offsets
const OFF = Object.freeze({
  optMode: 0, optSpawnRule: 4, optPcloop: 8,
  optMinNodes: 12, optMaxNodes: 16, optThreads: 20,
  optUseHold: 24, optSpeculate: 25,
  // CCMove
  moveHold: 0, moveExpectedX: 1, moveExpectedY: 5, moveMovementCount: 9,
  moveMovements: 12, moveNodes: 140, moveDepth: 144, moveOriginalRank: 148,
  // CCPlanPlacement
  planPiece: 0, planTspin: 4, planExpectedX: 8, planExpectedY: 12, planClearedLines: 16,
  // CCWeights trailing bools
  weightsUseBag: 176, weightsTimedJeopardy: 177, weightsStackPcDamage: 178,
  // CCRootCandidate (TOPK PATCH)
  rootPiece: 0, rootRotation: 1, rootX: 4, rootY: 8, rootHold: 12,
  rootOriginalRank: 16, rootLines: 20, rootTspin: 21,
});

/** i32 field index -> name for CCWeights. */
const WEIGHT_INDEX = Object.freeze({
  back_to_back: 0,
  bumpiness: 1,
  bumpiness_sq: 2,
  row_transitions: 3,
  height: 4,
  top_half: 5,
  top_quarter: 6,
  jeopardy: 7,
  cavity_cells: 8,
  cavity_cells_sq: 9,
  overhang_cells: 10,
  overhang_cells_sq: 11,
  covered_cells: 12,
  covered_cells_sq: 13,
  tslot0: 14, tslot1: 15, tslot2: 16, tslot3: 17,
  well_depth: 18,
  max_well_depth: 19,
  well_column0: 20, well_column1: 21, well_column2: 22, well_column3: 23,
  well_column4: 24, well_column5: 25, well_column6: 26, well_column7: 27,
  well_column8: 28, well_column9: 29,
  b2b_clear: 30,
  clear1: 31,
  clear2: 32,
  clear3: 33,
  clear4: 34,
  tspin1: 35,
  tspin2: 36,
  tspin3: 37,
  mini_tspin1: 38,
  mini_tspin2: 39,
  perfect_clear: 40,
  combo_garbage: 41,
  move_time: 42,
  wasted_t: 43,
});

/**
 * Tuning defaults for the JS wrapper. The C API defaults (0 min_nodes, 4e9
 * max_nodes, 1 thread) are preserved except for the search budget knobs, which
 * are clamped to something sane for a synchronous single-piece call.
 * Set `options.minNodes: 0` if you want the fastest possible (shallow) reply.
 */
const DEFAULT_OPTIONS = Object.freeze({
  mode: MOVEMENT_MODE.ZERO_G,
  spawnRule: SPAWN_RULE.ROW_19_OR_20,
  pcloop: PC_PRIORITY.OFF,
  minNodes: 2000,
  maxNodes: 4_000_000,
  threads: 1,
  useHold: true,
  speculate: true,
  incoming: 0, // incoming garbage (used by pick_move; 0 = none)
});

// ---------------------------------------------------------------------------
// SRS shape tables (mirror of Cold Clear 底层库 piece.rs `PieceState::cells`)
// ---------------------------------------------------------------------------

/** North-rotation cell offsets, in Piece enum order I,O,T,L,J,S,Z. */
const BASE_CELLS = [
  [[-1, 0], [0, 0], [1, 0], [2, 0]],   // I
  [[0, 0], [1, 0], [0, 1], [1, 1]],    // O
  [[-1, 0], [0, 0], [1, 0], [0, 1]],   // T
  [[-1, 0], [0, 0], [1, 0], [1, 1]],   // L
  [[-1, 0], [0, 0], [1, 0], [-1, 1]],  // J
  [[-1, 0], [0, 0], [0, 1], [1, 1]],   // S
  [[-1, 1], [0, 1], [0, 0], [1, 0]],   // Z
];

/** Cold Clear underlying-library RotationState enum order used as the 4-entry table stride. */
const ROTATION_ENUM = ['north', 'south', 'east', 'west'];

/**
 * Offsets of a piece in a given underlying-library rotation state, exactly as
 * `piece.rs` generates them:  [N, S, E, W] = [(x,y), (-x,-y), (y,-x), (-y,x)].
 */
export function pieceCells(piece, rotationEnum) {
  return BASE_CELLS[piece].map(([x, y]) => {
    switch (rotationEnum) {
      case 0: return [x, y];
      case 1: return [-x, -y];
      case 2: return [y, -x];
      default: return [-y, x];
    }
  });
}

/** Game rotation (0=N, 1=E/clockwise, 2=S, 3=W) -> underlying-library enum index. */
const GAME_ROT_TO_ENUM = [0, 2, 1, 3];
const ENUM_ROT_TO_GAME = [0, 2, 1, 3];

/** Normalises a piece given as 'I' / 0 / 'i'. Returns -1 when invalid/null. */
export function toPieceIndex(piece) {
  if (piece === null || piece === undefined) return -1;
  if (typeof piece === 'number') {
    if (!Number.isInteger(piece) || piece < 0 || piece > 6) throw new RangeError(`bad piece index: ${piece}`);
    return piece;
  }
  const s = String(piece).trim().toUpperCase();
  if (!s) return -1;
  const i = PIECE_NAMES.indexOf(s);
  if (i < 0) throw new RangeError(`bad piece: ${piece}`);
  return i;
}

/** Normalises a 40x10 board into a Uint8Array(400) flat array (y*10+x). */
export function toFieldBytes(board) {
  const isVoid = (v) => v === 0 || v === false || v === '.' || v === ' ' || v === '' || v === undefined || v === null;
  const out = new Uint8Array(SIZE.board);
  if (board instanceof Uint8Array) {
    if (board.length !== SIZE.board) throw new TypeError(`board Uint8Array must have length 400, got ${board.length}`);
    out.set(board);
    return out;
  }
  if (ArrayBuffer.isView(board)) return toFieldBytes(new Uint8Array(board.buffer, board.byteOffset, board.byteLength));
  if (!Array.isArray(board)) throw new TypeError('board must be an array, typed array or Uint8Array');
  if (board.length === SIZE.board && board.every((v) => typeof v === 'number' || typeof v === 'boolean')) {
    for (let i = 0; i < SIZE.board; i++) out[i] = board[i] ? 1 : 0;
    return out;
  }
  if (board.length !== 40) throw new TypeError(`board must have 40 rows, got ${board.length}`);
  for (let y = 0; y < 40; y++) {
    const row = board[y];
    if (typeof row === 'string') {
      if (row.length !== 10) throw new TypeError(`row ${y} must have 10 cells, got ${row.length}`);
      for (let x = 0; x < 10; x++) out[y * 10 + x] = isVoid(row[x]) ? 0 : 1;
    } else if (row instanceof Uint8Array || Array.isArray(row) || ArrayBuffer.isView(row)) {
      if (row.length !== 10) throw new TypeError(`row ${y} must have 10 cells, got ${row.length}`);
      for (let x = 0; x < 10; x++) out[y * 10 + x] = row[x] ? 1 : 0;
    } else {
      throw new TypeError(`row ${y} has unsupported type ${typeof row}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// wasm loading
// ---------------------------------------------------------------------------

const isNode = typeof process !== 'undefined' && !!process.versions && !!process.versions.node;

async function loadWasmBytes(source) {
  if (source == null) throw new TypeError('init(source): source is required');
  if (typeof WebAssembly === 'undefined') throw new Error('WebAssembly is not available in this environment');

  if (source instanceof WebAssembly.Module) return { module: source };
  if (source instanceof WebAssembly.Instance) {
    return { instance: source };
  }
  if (typeof source === 'string' || source instanceof URL) {
    if (isNode) {
      const { readFile } = await import('node:fs/promises');
      const buf = await readFile(source instanceof URL ? source : String(source));
      return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
    }
    const res = await fetch(source);
    if (!res.ok) throw new Error(`failed to fetch wasm: HTTP ${res.status} ${source}`);
    return { bytes: new Uint8Array(await res.arrayBuffer()) };
  }
  if (typeof Response !== 'undefined' && source instanceof Response) {
    return { bytes: new Uint8Array(await source.arrayBuffer()) };
  }
  if (source instanceof ArrayBuffer) return { bytes: new Uint8Array(source) };
  if (ArrayBuffer.isView(source)) {
    return { bytes: new Uint8Array(source.buffer, source.byteOffset, source.byteLength) };
  }
  if (typeof source === 'object' && typeof source.then === 'function') {
    return loadWasmBytes(await source); // Promise<source>
  }
  throw new TypeError(`init(source): unsupported source type ${Object.prototype.toString.call(source)}`);
}

// ---------------------------------------------------------------------------
// CC: thin wrapper around one wasm instance
// ---------------------------------------------------------------------------

export class ColdClear {
  constructor(instance, module) {
    this.instance = instance;
    this.module = module;
    this.exports = instance.exports;
    this.fns = instance.exports;

    const e = this.exports;
    if (!(e.memory instanceof WebAssembly.Memory)) {
      throw new Error('coldclear.wasm: exported `memory` is missing (build with default wasm32 cdylib settings)');
    }
    const required = [
      'cc_alloc', 'cc_free',
      'cc_default_options', 'cc_default_weights', 'cc_fast_weights',
      'cc_launch_with_board_async', 'cc_launch_async', 'cc_destroy_async',
      'cc_reset_async', 'cc_add_next_piece_async', 'cc_request_next_move',
      'cc_poll_next_move', 'cc_block_next_move', 'cc_destroy_book',
      'cc_load_book_from_memory',
    ];
    const missing = required.filter((name) => typeof e[name] !== 'function');
    if (missing.length) throw new Error(`coldclear.wasm: missing C API exports: ${missing.join(', ')}`);

    this._defaultOptionsPtr = this.alloc(SIZE.options);
    this._defaultWeightsPtr = this.alloc(SIZE.weights);
    this._fastWeightsPtr = this.alloc(SIZE.weights);
    try {
      e.cc_default_options(this._defaultOptionsPtr);
      e.cc_default_weights(this._defaultWeightsPtr);
      e.cc_fast_weights(this._fastWeightsPtr);
      this.defaultOptionValues = this._readOptions(this._defaultOptionsPtr);
      this.defaultWeightValues = this._readWeights(this._defaultWeightsPtr);
      this.fastWeightValues = this._readWeights(this._fastWeightsPtr);
      this._verifyAbi();
    } finally {
      this.free(this._defaultOptionsPtr, SIZE.options);
      this.free(this._defaultWeightsPtr, SIZE.weights);
      this.free(this._fastWeightsPtr, SIZE.weights);
      this._defaultOptionsPtr = this._defaultWeightsPtr = this._fastWeightsPtr = 0;
    }
  }

  get memory() { return this.exports.memory; }
  get buffer() { return this.exports.memory.buffer; }
  dv() { return new DataView(this.exports.memory.buffer); }
  u8() { return new Uint8Array(this.exports.memory.buffer); }
  i32() { return new Int32Array(this.exports.memory.buffer); }

  alloc(bytes) {
    const ptr = this.exports.cc_alloc(bytes >>> 0);
    if (!ptr) throw new Error(`coldclear.wasm: cc_alloc(${bytes}) failed (out of memory?)`);
    return ptr;
  }
  free(ptr, bytes) {
    if (ptr) this.exports.cc_free(ptr, bytes >>> 0);
  }
  readU8(ptr) { return this.dv().getUint8(ptr); }
  readI32(ptr) { return this.dv().getInt32(ptr, true); }
  readU32(ptr) { return this.dv().getUint32(ptr, true); }
  writeU8(ptr, v) { this.dv().setUint8(ptr, v & 0xff); }
  writeI32(ptr, v) { this.dv().setInt32(ptr, v | 0, true); }
  writeU32(ptr, v) { this.dv().setUint32(ptr, v >>> 0, true); }
  writeBytes(ptr, bytes) { this.u8().set(bytes, ptr); }
  readBytes(ptr, len) { return this.u8().slice(ptr, ptr + len); }

  /** Reads a CCOptions struct into a plain JS object. */
  _readOptions(ptr) {
    const dv = this.dv();
    return {
      mode: dv.getInt32(ptr + OFF.optMode, true),
      spawnRule: dv.getInt32(ptr + OFF.optSpawnRule, true),
      pcloop: dv.getInt32(ptr + OFF.optPcloop, true),
      minNodes: dv.getUint32(ptr + OFF.optMinNodes, true),
      maxNodes: dv.getUint32(ptr + OFF.optMaxNodes, true),
      threads: dv.getUint32(ptr + OFF.optThreads, true),
      useHold: dv.getUint8(ptr + OFF.optUseHold) !== 0,
      speculate: dv.getUint8(ptr + OFF.optSpeculate) !== 0,
    };
  }

  /** Reads a CCWeights struct into a plain JS object. */
  _readWeights(ptr) {
    const dv = this.dv();
    const out = {};
    for (const [name, index] of Object.entries(WEIGHT_INDEX)) {
      out[name] = dv.getInt32(ptr + index * 4, true);
    }
    out.use_bag = dv.getUint8(ptr + OFF.weightsUseBag) !== 0;
    out.timed_jeopardy = dv.getUint8(ptr + OFF.weightsTimedJeopardy) !== 0;
    out.stack_pc_damage = dv.getUint8(ptr + OFF.weightsStackPcDamage) !== 0;
    return out;
  }

  defaultOptions(overrides) {
    return { ...this.defaultOptionValues, ...(overrides || {}) };
  }
  defaultWeights(overrides) {
    return { ...this.defaultWeightValues, ...(overrides || {}) };
  }
  fastWeights(overrides) {
    return { ...this.fastWeightValues, ...(overrides || {}) };
  }

  /**
   * Verifies the hard-coded struct layouts against the real wasm structs.
   * Cold Clear's defaults are known constants (bot/src/evaluation/standard.rs),
   * so a mismatch means the ABI offsets in this file are wrong.
   */
  _verifyAbi() {
    const o = this.defaultOptionValues;
    const expectedOptions = {
      mode: 0, spawnRule: 0, pcloop: 0, minNodes: 0, maxNodes: 4_000_000_000,
      threads: 1, useHold: true, speculate: true,
    };
    for (const [key, value] of Object.entries(expectedOptions)) {
      if (o[key] !== value) {
        throw new Error(`coldclear.js ABI self-check failed: option "${key}" = ${o[key]} (expected ${value}). ` +
          'The CCOptions struct layout in this wrapper is wrong.');
      }
    }
    const w = this.defaultWeightValues;
    const expectedWeights = {
      height: -39, top_half: -150, top_quarter: -511, jeopardy: -11,
      cavity_cells: -173, cavity_cells_sq: -3,
      overhang_cells: -34, overhang_cells_sq: -1,
      covered_cells: -17, covered_cells_sq: -1,
      tslot0: 8, tslot1: 148, tslot2: 192, tslot3: 407,
      well_depth: 57, max_well_depth: 17,
      well_column0: 20, well_column4: 59, well_column8: -10, well_column9: 24,
      b2b_clear: 104, clear1: -143, clear2: -100, clear3: -58, clear4: 390,
      tspin1: 121, tspin2: 410, tspin3: 602,
      mini_tspin1: -158, mini_tspin2: -93,
      perfect_clear: 999, combo_garbage: 150,
      move_time: -3, wasted_t: -152,
      use_bag: true, timed_jeopardy: true, stack_pc_damage: false,
    };
    for (const [key, value] of Object.entries(expectedWeights)) {
      if (w[key] !== value) {
        throw new Error(`coldclear.js ABI self-check failed: weight "${key}" = ${w[key]} (expected ${value}). ` +
          'The CCWeights struct layout in this wrapper is wrong.');
      }
    }
    // CCWeights must be exactly 44 i32 + 3 bools = 180 bytes under repr(C).
    if (SIZE.weights !== 180) throw new Error('SIZE.weights must be 180');
  }
}

/** Instantiates coldclear.wasm and returns a {@link ColdClear} handle. */
export async function init(source, opts = {}) {
  const loaded = await loadWasmBytes(source);
  let instance = loaded.instance;
  let bytes = loaded.bytes;
  let module = loaded.module;

  if (!instance) {
    if (bytes && !module) {
      const imports = opts.imports || {};
      const result = await WebAssembly.instantiate(bytes, imports);
      instance = result.instance;
      module = result.module;
    } else if (module) {
      instance = await WebAssembly.instantiate(module, opts.imports || {});
      if (instance instanceof WebAssembly.Instance) instance = instance;
    }
  }
  if (!instance) throw new Error('init(): could not instantiate coldclear.wasm');
  const cc = new ColdClear(instance, module);
  lastCC = cc;
  return cc;
}

let lastCC = null;

// ---------------------------------------------------------------------------
// ColdClearBot: one engine instance bound to one game position
// ---------------------------------------------------------------------------

const DEFAULT_STATE_CONFIG = Object.freeze({
  hold: null,
  next: [],
  bagRemain: 0,
  b2b: false,
  combo: 0,
});

export class ColdClearBot {
  /** @param {ColdClear} cc @param {object} config */
  constructor(cc, config = {}) {
    if (!cc) throw new TypeError('newBot(config): call init() first (or pass cc as first argument)');
    this.cc = cc;
    this.state = { ...DEFAULT_STATE_CONFIG, ...(config || {}) };
    this.options = { ...DEFAULT_OPTIONS, ...(config && config.options) };
    this._validateOptions();

    this.status = 'ok';
    this.bot = 0;
    this._destroyed = false;

    // persistent wasm scratch buffers (freed in destroy())
    this.optionsPtr = cc.alloc(SIZE.options);
    this.weightsPtr = cc.alloc(SIZE.weights);
    this.boardPtr = cc.alloc(SIZE.board);
    this.piecesPtr = cc.alloc(SIZE.u32 * MAX_QUEUE);
    this.holdPtr = cc.alloc(SIZE.u32);
    this.movePtr = cc.alloc(SIZE.move);
    this.planPtr = cc.alloc(SIZE.placement * PLAN_CAPACITY);
    this.planLenPtr = cc.alloc(SIZE.u32);

    this._writeOptions();
    this._writeWeights(config && config.weights);

    if (this.state.board !== undefined) this.update(this.state);
  }

  _validateOptions() {
    const o = this.options;
    if (!(o.minNodes < o.maxNodes)) throw new RangeError('options.minNodes must be < options.maxNodes');
    if (o.threads < 1) o.threads = 1; // single-threaded wasm build clamps internally anyway
  }

  _writeOptions() {
    const cc = this.cc;
    const ptr = this.optionsPtr;
    cc.fns.cc_default_options(ptr);
    const dv = cc.dv();
    dv.setInt32(ptr + OFF.optMode, this.options.mode | 0, true);
    dv.setInt32(ptr + OFF.optSpawnRule, this.options.spawnRule | 0, true);
    dv.setInt32(ptr + OFF.optPcloop, this.options.pcloop | 0, true);
    dv.setUint32(ptr + OFF.optMinNodes, this.options.minNodes >>> 0, true);
    dv.setUint32(ptr + OFF.optMaxNodes, this.options.maxNodes >>> 0, true);
    dv.setUint32(ptr + OFF.optThreads, this.options.threads >>> 0, true);
    dv.setUint8(ptr + OFF.optUseHold, this.options.useHold ? 1 : 0);
    dv.setUint8(ptr + OFF.optSpeculate, this.options.speculate ? 1 : 0);
  }

  _writeWeights(weights) {
    const cc = this.cc;
    const ptr = this.weightsPtr;
    const kind = weights === undefined || weights === null ? 'default'
      : typeof weights === 'string' ? weights
        : 'custom';
    if (kind === 'fast') cc.fns.cc_fast_weights(ptr);
    else cc.fns.cc_default_weights(ptr);
    if (kind === 'custom' && typeof weights === 'object') {
      const dv = cc.dv();
      for (const [name, value] of Object.entries(weights)) {
        const index = WEIGHT_INDEX[name];
        if (index !== undefined) {
          dv.setInt32(ptr + index * 4, value | 0, true);
        } else if (name === 'use_bag') dv.setUint8(ptr + OFF.weightsUseBag, value ? 1 : 0);
        else if (name === 'timed_jeopardy') dv.setUint8(ptr + OFF.weightsTimedJeopardy, value ? 1 : 0);
        else if (name === 'stack_pc_damage') dv.setUint8(ptr + OFF.weightsStackPcDamage, value ? 1 : 0);
        else if (name !== 'name' && name !== 'sub_name') throw new Error(`unknown weight "${name}"`);
      }
    } else if (kind !== 'custom' && kind !== 'default' && kind !== 'fast') {
      throw new TypeError(`weights must be "default", "fast" or an object, got ${typeof weights}`);
    }
    this.weights = kind;
  }

  /** Resets the engine to a complete position. Returns `this`. */
  update(state = {}) {
    this._assertAlive();
    const cc = this.cc;
    const merged = { ...this.state, ...state };
    this.state = merged;

    // release previous bot instance
    if (this.bot) {
      cc.fns.cc_destroy_async(this.bot);
      this.bot = 0;
    }

    const field = toFieldBytes(merged.board);
    cc.writeBytes(this.boardPtr, field);

    const queue = Array.isArray(merged.next) ? merged.next : [];
    if (queue.length > MAX_QUEUE) throw new RangeError(`next queue too long (${queue.length} > ${MAX_QUEUE})`);
    const pieces = queue.map(toPieceIndex);
    for (let i = 0; i < pieces.length; i++) cc.writeI32(this.piecesPtr + i * 4, pieces[i]);

    const hold = toPieceIndex(merged.hold);
    const holdPtr = hold < 0 ? 0 : this.holdPtr;
    if (holdPtr) cc.writeI32(this.holdPtr, hold);

    const bagRemain = (merged.bagRemain >>> 0) || 0;
    const b2b = merged.b2b ? 1 : 0;
    const combo = (merged.combo >>> 0) || 0;

    this.bot = cc.fns.cc_launch_with_board_async(
      this.optionsPtr, this.weightsPtr, 0,
      this.boardPtr, bagRemain, holdPtr, b2b, combo,
      this.piecesPtr, pieces.length,
    );
    if (!this.bot) throw new Error('cc_launch_with_board_async returned NULL');

    this.status = 'ok';
    return this;
  }

  /**
   * Requests a move and runs Cold Clear's search synchronously.
   * Returns a plan object, or null when the engine is waiting for more pieces.
   */
  /** Runs the synchronous search without consuming the best move. */
  requestNextMove() {
    this._assertAlive();
    if (!this.bot) throw new Error('ColdClearBot.requestNextMove(): call update(state) first');
    this.cc.fns.cc_request_next_move(this.bot, this.options.incoming >>> 0);
  }

  /** TOPK PATCH: reads the root candidate list (must be called after requestNextMove, before pollPlan). */
  rootCandidates(max = 6) {
    this._assertAlive();
    if (!this.bot) throw new Error('ColdClearBot.rootCandidates(): call update(state) first');
    const cc = this.cc;
    const fn = cc.fns.cc_get_root_candidates;
    if (typeof fn !== 'function') throw new Error('coldclear.wasm has no cc_get_root_candidates export (use the topk build)');
    const n = Math.max(0, Math.min(max | 0, 64));
    const bytes = SIZE.rootCandidate * n;
    const ptr = cc.alloc(bytes);
    try {
      const count = fn(this.bot, ptr, n) >>> 0;
      const dv = cc.dv();
      const out = [];
      for (let i = 0; i < count; i++) {
        const base = ptr + i * SIZE.rootCandidate;
        out.push({
          piece: dv.getUint8(base + OFF.rootPiece),
          rotation: dv.getUint8(base + OFF.rootRotation),
          x: dv.getInt32(base + OFF.rootX, true),
          y: dv.getInt32(base + OFF.rootY, true),
          hold: dv.getUint8(base + OFF.rootHold) !== 0,
          rank: dv.getUint32(base + OFF.rootOriginalRank, true),
          linesCleared: dv.getUint8(base + OFF.rootLines),
          tspin: dv.getUint8(base + OFF.rootTspin),
        });
      }
      return out;
    } finally {
      cc.free(ptr, bytes);
    }
  }

  /** Reads the move after requestNextMove(); does not run the search again. */
  pollPlan() {
    this._assertAlive();
    if (!this.bot) throw new Error('ColdClearBot.pollPlan(): call update(state) first');
    const cc = this.cc;
    cc.writeU32(this.planLenPtr, PLAN_CAPACITY);
    const status = cc.fns.cc_poll_next_move(this.bot, this.movePtr, this.planPtr, this.planLenPtr);
    if (status === POLL_STATUS.WAITING) { this.status = 'waiting'; return null; }
    if (status === POLL_STATUS.DEAD) { this.status = 'dead'; return null; }
    this.status = 'ok';
    return this._readPlan();
  }

  plan() {
    this._assertAlive();
    if (!this.bot) throw new Error('ColdClearBot.plan(): call update(state) first');
    const cc = this.cc;
    const t0 = now();
    this.requestNextMove();
    /* TOPK PATCH: capture candidates before poll (poll plays and advances the root).
       Old wasm has no export → behave exactly as before. */
    let candidates = null;
    if (typeof cc.fns.cc_get_root_candidates === 'function') {
      try { candidates = this.rootCandidates(6); } catch (e) { candidates = null; }
    }
    const plan = this.pollPlan();
    this.elapsedMs = now() - t0;
    if (!plan) return null;
    if (candidates) plan.candidates = candidates;
    plan.ms = this.elapsedMs;
    plan.status = 'ok';
    return plan;
  }

  /** update(state) followed by plan(). */
  planFor(state) {
    this.update(state);
    return this.plan();
  }

  /** Parses the CCMove + CCPlanPlacement[] buffers written by cc_poll_next_move. */
  _readPlan() {
    const cc = this.cc;
    const dv = cc.dv();
    const mv = this.movePtr;

    const hold = dv.getUint8(mv + OFF.moveHold) !== 0;
    const cells = [];
    for (let i = 0; i < 4; i++) {
      cells.push([
        dv.getUint8(mv + OFF.moveExpectedX + i),
        dv.getUint8(mv + OFF.moveExpectedY + i),
      ]);
    }
    const movementCount = Math.min(dv.getUint8(mv + OFF.moveMovementCount), 32);
    const movements = [];
    for (let i = 0; i < movementCount; i++) movements.push(dv.getInt32(mv + OFF.moveMovements + i * 4, true));
    const nodes = dv.getUint32(mv + OFF.moveNodes, true);
    const depth = dv.getUint32(mv + OFF.moveDepth, true);
    const originalRank = dv.getUint32(mv + OFF.moveOriginalRank, true);

    const planLength = Math.min(dv.getUint32(this.planLenPtr, true), PLAN_CAPACITY);
    const placementList = [];
    for (let i = 0; i < planLength; i++) {
      const base = this.planPtr + i * SIZE.placement;
      const pCells = [];
      for (let k = 0; k < 4; k++) {
        pCells.push([
          dv.getUint8(base + OFF.planExpectedX + k),
          dv.getUint8(base + OFF.planExpectedY + k),
        ]);
      }
      const clearedLines = [];
      for (let k = 0; k < 4; k++) clearedLines.push(dv.getInt32(base + OFF.planClearedLines + k * 4, true));
      placementList.push({
        piece: dv.getInt32(base + OFF.planPiece, true),
        pieceName: PIECE_NAMES[dv.getInt32(base + OFF.planPiece, true)],
        tspin: dv.getInt32(base + OFF.planTspin, true),
        cells: pCells,
        clearedLines: clearedLines.filter((l) => l >= 0),
      });
    }

    const piece = placementList.length ? placementList[0].piece
      : (hold ? toPieceIndex(this.state.hold) : toPieceIndex(this.state.next && this.state.next[0]));
    const tspin = placementList.length ? placementList[0].tspin : TSPIN_STATUS.NONE;

    // Derive the game-visible rotation (0=N, 1=E, 2=S, 3=W) from the movement
    // list: Cold Clear always spawns in North and only reports successful
    // rotations, so net (cw - ccw) mod 4 is the final orientation.
    let cw = 0;
    let ccw = 0;
    for (const m of movements) {
      if (m === MOVEMENT.CW) cw++;
      else if (m === MOVEMENT.CCW) ccw++;
    }
    let rotation = piece >= 0 ? ((cw - ccw) % 4 + 4) % 4 : 0;

    // Derive the piece anchor (x,y) from the reported cells and the shape table.
    let anchorX = cells[0][0];
    let anchorY = cells[0][1];
    if (piece >= 0) {
      const offsets = pieceCells(piece, GAME_ROT_TO_ENUM[rotation]);
      const matched = offsets.find((_, i) => {
        const ox = cells[i][0] - offsets[i][0];
        const oy = cells[i][1] - offsets[i][1];
        // every cell must be explained by the same anchor
        return offsets.every(([ax, ay], k) => cells[k][0] - ax === ox && cells[k][1] - ay === oy);
      });
      if (matched) {
        anchorX = cells[0][0] - matched[0];
        anchorY = cells[0][1] - matched[1];
      }
    }

    return {
      status: 'ok',
      hold,
      piece,
      pieceName: PIECE_NAMES[piece] || null,
      rotation,
      x: anchorX,
      y: anchorY,
      cells,
      movements,
      movementsNamed: movements.map((m) => MOVEMENT_NAMES[m] || m),
      movementCount,
      nodes,
      depth,
      rank: originalRank,
      tspin,
      tspinFull: tspin === TSPIN_STATUS.FULL,
      plan: placementList,
      placements: placementList,
      // Cold Clear's plan always ends in a hard/ground drop; the cells above
      // are the final resting cells.
      hardDrop: true,
    };
  }

  /** Low-level: add a piece to the engine's queue (incremental C API). */
  addNextPiece(piece) {
    this._assertAlive();
    this.cc.fns.cc_add_next_piece_async(this.bot, toPieceIndex(piece));
    this.state.next = [...(this.state.next || []), piece];
    return this;
  }

  /** Low-level: reset field/b2b/combo without re-launching (incremental C API). */
  reset(field, b2b = false, combo = 0) {
    this._assertAlive();
    this.cc.writeBytes(this.boardPtr, toFieldBytes(field));
    this.cc.fns.cc_reset_async(this.bot, this.boardPtr, b2b ? 1 : 0, combo >>> 0);
    this.state.board = field;
    this.state.b2b = b2b;
    this.state.combo = combo;
    return this;
  }

  /** Raw CCMove buffer pointer (advanced use). */
  get rawMovePtr() { return this.movePtr; }
  get rawPlanPtr() { return this.planPtr; }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    const cc = this.cc;
    if (this.bot) {
      cc.fns.cc_destroy_async(this.bot);
      this.bot = 0;
    }
    for (const [ptr, size] of [
      [this.optionsPtr, SIZE.options],
      [this.weightsPtr, SIZE.weights],
      [this.boardPtr, SIZE.board],
      [this.piecesPtr, SIZE.u32 * MAX_QUEUE],
      [this.holdPtr, SIZE.u32],
      [this.movePtr, SIZE.move],
      [this.planPtr, SIZE.placement * PLAN_CAPACITY],
      [this.planLenPtr, SIZE.u32],
    ]) {
      if (ptr) cc.free(ptr, size);
    }
    this.optionsPtr = this.weightsPtr = this.boardPtr = this.piecesPtr = 0;
    this.holdPtr = this.movePtr = this.planPtr = this.planLenPtr = 0;
  }

  _assertAlive() {
    if (this._destroyed) throw new Error('ColdClearBot has been destroyed');
  }

  [Symbol.dispose]() { this.destroy(); }
}

/** Creates a bot using the most recently init()ed wasm instance. */
export function newBot(config) {
  if (!lastCC) throw new Error('newBot(config): call init(wasmSource) first');
  return new ColdClearBot(lastCC, config);
}

/** One-shot planning: new bot -> plan -> destroy. Returns the plan (or null). */
export function planOnce(config) {
  const bot = newBot(config);
  try {
    return bot.plan();
  } finally {
    bot.destroy();
  }
}

/** Returns the last init()ed wasm handle (or null). */
export function currentCC() { return lastCC; }

function now() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

export default { init, newBot, planOnce, ColdClearBot, ColdClear, PIECE, PIECE_NAMES, MOVEMENT };
