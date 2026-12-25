/* All-Mini 判定 / Mini Spin 攻击表 / Spin 栏颜色 / 音效接线（Node，fast）
   ----------------------------------------------------------------------------
   规则口径：
     1) 最后一步是旋转；
     2) T 块优先走原三角规则 → T-Spin / Mini T-Spin（末段大偏移仍按完整计）；
     3) All-Mini 开启且三角不成立 → 所有方块（含 T、O）四向不可移动 → Mini Spin；
     4) All-Mini 关闭 → 仅保留 T 三角规则，非 T 与三角不成立的 T 都不算 Spin。
   Mini Spin 基础攻击（不含 B2B / 全消 / Combo）：0/1/2/3 行 = 0/0/2/3。
   这里直接从 src/shared/engine.js 切出纯规则与音频接线做回归。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { grabDecl, grabFn, ROOT } from "../tools/sim/sandbox.mjs";

const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
const DEMO = fs.readFileSync(path.join(ROOT, "demo/消行音效试听.html"), "utf8");

let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}

/* ---------- 纯规则沙箱 ---------- */
const parts = [];
for (const d of ["COLS", "FIELD_ROWS", "TOT", "TYPES", "BASE_MATRIX", "COLOR"]) parts.push(grabDecl(ENG, d));
{
  const k = ENG.indexOf("const SHAPES = {};");
  if (k < 0) throw new Error("SHAPES block not found");
  parts.push(ENG.slice(k, ENG.indexOf("function occupied(", k)));
}
for (const f of ["rotateMatrix", "occupied", "boardFitsOn", "tSpinCornersOn", "isImmobileOn",
  "detectSpinOn", "spinDisplayText", "spinColorOf", "attackLines"]) parts.push(grabFn(ENG, f));
const ctx = { console, Math };
vm.createContext(ctx);
vm.runInContext(parts.join("\n"), ctx, { filename: "engine-all-mini.js" });
const api = vm.runInContext(
  "({COLS, TOT, TYPES, COLOR, occupied, boardFitsOn, tSpinCornersOn, isImmobileOn, detectSpinOn, spinDisplayText, spinColorOf, attackLines})",
  ctx
);
const { COLS, TOT, TYPES, COLOR } = api;
const emptyBoard = () => Array.from({ length: TOT }, () => new Array(COLS).fill(0));
const put = (board, cells, type) => {
  for (const [c, r] of cells) board[r][c] = { t: type || "G", id: r * 100 + c + 1 };
  return board;
};
const key = (c, r) => c + "," + r;

/* 给某个姿态的四向平移各放一块阻挡（只放在原方块未占用的格子上）。
   这不是游戏里的落块流程，只用来批量造出「四向都动不了」的判定夹具。 */
function blockMoves(board, type, rot, x, y) {
  const own = new Set(api.occupied(type, rot, x, y).map((p) => key(p[0], p[1])));
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const nx = x + dx, ny = y + dy;
    if (!api.boardFitsOn(board, type, rot, nx, ny)) continue;
    const target = api.occupied(type, rot, nx, ny);
    const cand = target.find((p) => p[0] >= 0 && p[0] < COLS && p[1] >= 0 && p[1] < TOT && !own.has(key(p[0], p[1])));
    if (!cand) throw new Error("cannot block move for " + [type, rot, x, y, dx, dy].join(","));
    board[cand[1]][cand[0]] = { t: "G", id: 900 + cand[1] * 100 + cand[0] };
  }
  return board;
}

/* ---------- 1) 攻击表 ---------- */
{
  const A = (n, spin, b2b = false, pc = false, combo = 0) =>
    api.attackLines(n, spin, b2b, pc, combo);
  const mini = { spin: true, mini: true, kind: "mini-spin", piece: "L" };
  chk("Mini Spin 基础攻击：0 行 = 0", A(0, mini) === 0, A(0, mini));
  chk("Mini Spin 基础攻击：1 行 = 0", A(1, mini) === 0, A(1, mini));
  chk("Mini Spin 基础攻击：2 行 = 2（旧 Mini T-Spin Double 的 1 已更正）", A(2, mini) === 2, A(2, mini));
  chk("Mini Spin 基础攻击：3 行 = 3", A(3, mini) === 3, A(3, mini));
  chk("Mini Spin Double 的 B2B +1 正常叠加", A(2, mini, true) === 3, A(2, mini, true));
  chk("Mini Spin Triple 的 B2B +1 正常叠加", A(3, mini, true) === 4, A(3, mini, true));
  chk("Mini Spin Triple 的全消 +5 正常叠加", A(3, mini, false, true) === 8, A(3, mini, false, true));
  const miniT = { spin: true, mini: true, kind: "mini-tspin", piece: "T" };
  chk("三角规则的 Mini T-Spin Double 同样按 2 攻", A(2, miniT) === 2, A(2, miniT));
  const full = { spin: true, mini: false, kind: "tspin", piece: "T" };
  chk("完整 T-Spin 攻击表未变：0/1/2/3 行 = 0/2/4/6",
    A(0, full) === 0 && A(1, full) === 2 && A(2, full) === 4 && A(3, full) === 6,
    [A(0, full), A(1, full), A(2, full), A(3, full)].join("/"));
  const plain = { spin: false, mini: false };
  chk("普通消行攻击表未变：1/2/3/4 行 = 0/1/2/4",
    A(1, plain) === 0 && A(2, plain) === 1 && A(3, plain) === 2 && A(4, plain) === 4);
}

/* ---------- 2) 三角优先 + 不可动回退（T 块） ---------- */
{
  /* 完整 T-Spin：T@(rot0,x1,y30)，三个角被占，正面两角都占；同时四向不可动。 */
  const fullBoard = put(emptyBoard(), [[1, 30], [3, 30], [1, 32]]);
  const fullCs = api.tSpinCornersOn(fullBoard, 0, 1, 30);
  chk("夹具：完整 T-Spin 三角 3 角且正面两角都占", fullCs.filled === 3 && fullCs.frontBoth === true, JSON.stringify(fullCs));
  chk("夹具：完整 T-Spin 同时满足不可移动", api.isImmobileOn(fullBoard, "T", 0, 1, 30) === true);
  const fullOn = api.detectSpinOn(fullBoard, "T", 0, 1, 30, "rotate", 0, true);
  const fullOff = api.detectSpinOn(fullBoard, "T", 0, 1, 30, "rotate", 0, false);
  chk("三角优先：T-Spin 在 All-Mini 开启时仍判完整 T-Spin",
    fullOn.spin === true && fullOn.mini === false && fullOn.kind === "tspin" && fullOn.piece === "T", JSON.stringify(fullOn));
  chk("All-Mini 关闭：T-Spin 行为不变",
    fullOff.spin === true && fullOff.mini === false && fullOff.kind === "tspin", JSON.stringify(fullOff));

  /* Mini T-Spin：T 在地板 / 缺口里只有 3 角、正面两角不全；正面朝上的 Mini。 */
  const miniBoard = put(emptyBoard(), [[2, 38]]);
  const miniCs = api.tSpinCornersOn(miniBoard, 0, 0, 38);
  chk("夹具：Mini T-Spin 三角 3 角但正面两角不全", miniCs.filled === 3 && miniCs.frontBoth === false, JSON.stringify(miniCs));
  chk("夹具：Mini T-Spin 同时满足不可移动", api.isImmobileOn(miniBoard, "T", 0, 0, 38) === true);
  const mOn = api.detectSpinOn(miniBoard, "T", 0, 0, 38, "rotate", 0, true);
  const mOff = api.detectSpinOn(miniBoard, "T", 0, 0, 38, "rotate", 0, false);
  chk("三角优先：Mini T-Spin 在 All-Mini 开启时仍判 mini-tspin（不降级成通用 Mini Spin）",
    mOn.spin === true && mOn.mini === true && mOn.kind === "mini-tspin" && mOn.piece === "T", JSON.stringify(mOn));
  chk("All-Mini 关闭：Mini T-Spin 仍按三角规则判定",
    mOff.spin === true && mOff.mini === true && mOff.kind === "mini-tspin", JSON.stringify(mOff));
  const kick4 = api.detectSpinOn(miniBoard, "T", 0, 0, 38, "rotate", 4, true);
  chk("三角规则内部：末段大偏移（kick4）仍把 Mini 升级为完整 T-Spin",
    kick4.spin === true && kick4.mini === false && kick4.kind === "tspin", JSON.stringify(kick4));

  /* T 回退：同样是 T，三角只有 2 角（不成立），但四个方向都移不动 → 通用 Mini Spin。 */
  const fallbackBoard = put(emptyBoard(), [[2, 32], [0, 34]]);
  const fbCs = api.tSpinCornersOn(fallbackBoard, 0, 0, 32);
  chk("夹具：T 回退夹具的三角只有 2 角", fbCs.filled === 2, JSON.stringify(fbCs));
  chk("夹具：T 回退夹具四向不可移动", api.isImmobileOn(fallbackBoard, "T", 0, 0, 32) === true);
  const fbOn = api.detectSpinOn(fallbackBoard, "T", 0, 0, 32, "rotate", 0, true);
  chk("T 三角不成立 + 四向不可动 + All-Mini 开 → Mini Spin（kind=mini-spin）",
    fbOn.spin === true && fbOn.mini === true && fbOn.kind === "mini-spin" && fbOn.piece === "T", JSON.stringify(fbOn));
  const fbOff = api.detectSpinOn(fallbackBoard, "T", 0, 0, 32, "rotate", 0, false);
  chk("All-Mini 关闭：三角不成立的 T 不算 Spin", fbOff.spin === false, JSON.stringify(fbOff));
  const fbMoved = api.detectSpinOn(fallbackBoard, "T", 0, 0, 32, "move", 0, true);
  chk("最后一步不是旋转：即使四向不可动也不算 Mini Spin", fbMoved.spin === false, JSON.stringify(fbMoved));
}

/* ---------- 3) 所有方块（含 T、O）的不可动 Mini Spin ---------- */
{
  for (const type of TYPES) {
    const board = emptyBoard();
    if (!api.boardFitsOn(board, type, 0, 0, 32)) {
      chk(type + "：夹具生成位可放", false);
      continue;
    }
    blockMoves(board, type, 0, 0, 32);
    const immobile = api.isImmobileOn(board, type, 0, 0, 32);
    const on = api.detectSpinOn(board, type, 0, 0, 32, "rotate", 0, true);
    const off = api.detectSpinOn(board, type, 0, 0, 32, "rotate", 0, false);
    chk(type + "：夹具四向不可移动", immobile === true);
    const expectKind = (type === "T" && api.tSpinCornersOn(board, 0, 0, 32).filled >= 3) ? "mini-tspin" : "mini-spin";
    chk(type + "：All-Mini 开启 → Mini Spin，piece 记录为 " + type,
      on.spin === true && on.mini === true && on.kind === expectKind && on.piece === type, JSON.stringify(on));
    chk(type + "：All-Mini 关闭 → 不算 Spin（原 T-only 行为）", off.spin === false, JSON.stringify(off));
    const moved = api.detectSpinOn(board, type, 0, 0, 32, "fall", 0, true);
    chk(type + "：非旋转落位不算不可动 Mini Spin", moved.spin === false, JSON.stringify(moved));
  }
  chk("O 块在 TYPES 中并按不可动规则参与判定", TYPES.includes("O"));
  /* 仍能向上移动的 O：不是不可动（不可动要求上、下、左、右都动不了）。 */
  const oCanMoveUp = put(emptyBoard(), [[2, 38], [2, 39]]);
  chk("O 底部左角：左 / 下 / 右被挡但还能上移 → 不是不可移动",
    api.isImmobileOn(oCanMoveUp, "O", 0, 0, 38) === false);
  chk("O 还能上移时 All-Mini 不判 Mini Spin",
    api.detectSpinOn(oCanMoveUp, "O", 0, 0, 38, "rotate", 0, true).spin === false);
  /* 独立的 O 不可动样例：左墙、右侧两格、上方一格、下方一格全封住。 */
  const oPinned = put(emptyBoard(), [[2, 32], [2, 33], [0, 31], [0, 34]]);
  chk("O 四向被墙 / 方块封住 → 不可移动", api.isImmobileOn(oPinned, "O", 0, 0, 32) === true);
  const oSpin = api.detectSpinOn(oPinned, "O", 0, 0, 32, "rotate", 0, true);
  chk("O 四向不可移动 + All-Mini → O 的 Mini Spin",
    oSpin.spin === true && oSpin.mini === true && oSpin.kind === "mini-spin" && oSpin.piece === "O", JSON.stringify(oSpin));
}

/* ---------- 4) Spin 栏文案与方块颜色 ---------- */
{
  const full = { spin: true, mini: false, kind: "tspin", piece: "T" };
  const miniT = { spin: true, mini: true, kind: "mini-tspin", piece: "T" };
  const miniTGeneric = { spin: true, mini: true, kind: "mini-spin", piece: "T" };
  const miniL = { spin: true, mini: true, kind: "mini-spin", piece: "L" };
  const miniO = { spin: true, mini: true, kind: "mini-spin", piece: "O" };
  chk("Spin 栏：完整 T-Spin 文案为 T-SPIN", api.spinDisplayText(full) === "T-SPIN", api.spinDisplayText(full));
  chk("Spin 栏：三角 Mini T-Spin 文案为 MINI T-SPIN", api.spinDisplayText(miniT) === "MINI T-SPIN", api.spinDisplayText(miniT));
  chk("Spin 栏：T 回退的不可动 Mini Spin 同样显示 MINI T-SPIN", api.spinDisplayText(miniTGeneric) === "MINI T-SPIN", api.spinDisplayText(miniTGeneric));
  chk("Spin 栏：L 块 Mini Spin 文案为 MINI L-SPIN", api.spinDisplayText(miniL) === "MINI L-SPIN", api.spinDisplayText(miniL));
  chk("Spin 栏：O 块 Mini Spin 文案为 MINI O-SPIN", api.spinDisplayText(miniO) === "MINI O-SPIN", api.spinDisplayText(miniO));
  chk("Spin 栏：I 块 Mini Spin 文案为 MINI I-SPIN",
    api.spinDisplayText({ spin: true, mini: true, kind: "mini-spin", piece: "I" }) === "MINI I-SPIN");
  chk("Spin 栏：T-Spin 取 T 块色", api.spinColorOf(full) === COLOR.T && api.spinColorOf(miniT) === COLOR.T,
    api.spinColorOf(full) + "/" + api.spinColorOf(miniT));
  chk("Spin 栏：Mini Spin 取实际方块色（L / O）",
    api.spinColorOf(miniL) === COLOR.L && api.spinColorOf(miniO) === COLOR.O,
    api.spinColorOf(miniL) + "/" + api.spinColorOf(miniO));
  chk("没有 Spin 时文案与颜色都为空", api.spinDisplayText(null) === "" && api.spinColorOf(null) === "");
}

/* ---------- 5) 页面接线：All-Mini 开关默认关、玩家 / BOT 共用判定、颜色写入、音效路由 ---------- */
{
  chk("DEFAULT_TUNE 含 allMini:false（旧存档缺键也保持关闭）", /const DEFAULT_TUNE = \{[\s\S]*?allMini:false/.test(ENG));
  chk("设置面板接线 swAllMini → tune.allMini", /sw\("swAllMini","allMini"/.test(ENG));
  chk("玩家 detectSpin 使用共享 detectSpinOn 并读取 tune.allMini", /return detectSpinOn\(board, cur\.type[\s\S]*?tune\.allMini === true\)/.test(ENG));
  chk("右侧 BOT 锁定使用共享 detectSpinOn 并读取 tune.allMini",
    /const spinDetected = detectSpinOn\(F\.board, F\.cur\.type[\s\S]*?tune\.allMini === true\)/.test(ENG));
  chk("玩家 Spin 栏按 lastClear.piece 写入 COLOR 并清色",
    /spinEl\.style\.color = lastClear\.spin && lastClear\.piece && COLOR\[lastClear\.piece\]/.test(ENG));
  chk("BOT Spin 栏按 spinColorOf(spin) 写入颜色", /sp\.style\.color = spinColorOf\(spin\)/.test(ENG));
  chk("游戏内 Mini Double 起点改到攻击 2 的 A4（base=2）", /function sfxMiniDouble\(b2b, t, extra\)\{\s*const base = 2/.test(ENG));
  chk("游戏内新增 sfxMiniTriple，3 行 Mini Spin 路由到它",
    /function sfxMiniTriple\(b2b, t, extra\)/.test(ENG) && /else if\(n === 2\) sfxMiniDouble\(b2b, t, extra\);\s*else sfxMiniTriple\(b2b, t, extra\)/.test(ENG));
  {
    const fDouble = grabFn(ENG, "sfxMiniDouble"), fTriple = grabFn(ENG, "sfxMiniTriple"), fSeq = grabFn(ENG, "sfxMiniSeq");
    chk("游戏内 Mini Spin Triple 使用 B4→D5→F5→G5 四音（base=3，[0,2,4,5]）",
      /const base = 3/.test(fTriple) && /\[0, 2, 4, 5\]/.test(fTriple) && /sfxMiniSeq\(notes, t\)/.test(fTriple));
    chk("游戏内 Mini T-Spin Double 与 Mini Spin Triple 共用同一 sfxMiniSeq 乐音模板",
      /sfxMiniSeq\(notes, t\)/.test(fDouble) && /sfxMiniSeq\(notes, t\)/.test(fTriple));
    chk("sfxMiniSeq：单层干声三角波 + CLEAR 低通，与 Mini T-Spin Double 原音色一致",
      /type:"triangle"/.test(fSeq) && /filter:SFX_CLEAR\.filter/.test(fSeq) && /filterTo:SFX_CLEAR\.filterTo/.test(fSeq) &&
      /q:SFX_CLEAR\.q/.test(fSeq) && /wet:false/.test(fSeq) && (fSeq.match(/sfxTone\(/g) || []).length === 1);
    chk("sfxMiniSeq：两首共用同一增益包络和每音时值（0.085-i*0.01，非末音126ms/末音198ms）",
      /gain:0\.085 - i \* 0\.01/.test(fSeq) && /i === notes\.length - 1 \? 0\.198 : 0\.126/.test(fSeq));
    chk("Mini Spin Triple 末音不再叠八度 / 高频闪光层（sfxMiniSeq 无 f * 2、5.2kHz 或额外 hiss）",
      !/f \* 2/.test(fSeq) && !/5200/.test(fSeq) && (fSeq.match(/sfxHiss\(/g) || []).length === 1 && !/sfxTone\(/.test(fTriple));
  }
  for (const p of ["player", "lab", "dig", "quiz"]) {
    const html = fs.readFileSync(path.join(ROOT, "src/pages", p, "index.tpl.html"), "utf8");
    chk(p + " 页包含 All-Mini 开关与说明", /id="swAllMini"/.test(html) && /<b>All-Mini 全旋判定<\/b>/.test(html));
  }
  chk("试听页新增 Mini Spin Triple（mini3，攻击 3，可续 B2B）",
    /\{ id:"mst",\s*name:"Mini Spin Triple",\s*en:"MST",\s*family:"mini3",\s*n:3, attack:3, b2b:true/.test(DEMO));
  chk("试听页 Mini T-Spin Double 攻击由 1 更正为 2",
    /\{ id:"mtsd", name:"Mini T-Spin Double", en:"MTSD",\s+family:"mini2",\s+n:2, attack:2, b2b:true/.test(DEMO));
  chk("试听页新增 miniTriple 合成并接入 play（mini3）",
    /function miniTriple\(a, tr, t\)/.test(DEMO) && /type\.family === "mini3"\) dur = miniTriple\(a, tr, t\)/.test(DEMO));
  {
    const kDouble = DEMO.indexOf("function miniDouble(");
    const kSeq = DEMO.indexOf("function miniSeq(");
    const kTriple = DEMO.indexOf("function miniTriple(");
    const fSeq = DEMO.slice(kSeq, kDouble), fDouble = DEMO.slice(kDouble, kTriple), fTriple = DEMO.slice(kTriple, DEMO.indexOf("function tspinSingle(", kTriple));
    chk("试听页 Mini Spin Triple 使用新四音（[0,2,4,5]）并接入 mini3",
      /\[0, 2, 4, 5\]/.test(fTriple) && /miniSeq\(/.test(fTriple) && /family === "mini3"\) dur = miniTriple\(a, tr, t\)/.test(DEMO));
    chk("试听页 Mini T-Spin Double 与 Mini Spin Triple 共用同一 miniSeq 乐音模板",
      /miniSeq\(/.test(fDouble) && /miniSeq\(/.test(fTriple));
    chk("试听页 miniSeq 与游戏内同口径：单层干声三角波、CLEAR 低通、0.085-i*0.01、126/198ms",
      /type:"triangle"/.test(fSeq) && /filter:CLEAR\.filter/.test(fSeq) && /filterTo:CLEAR\.filterTo/.test(fSeq) &&
      /q:CLEAR\.q/.test(fSeq) && /wet:false/.test(fSeq) && /gain:0\.085 - i \* 0\.01/.test(fSeq) &&
      /i === notes\.length - 1 \? 0\.198 : 0\.126/.test(fSeq) && (fSeq.match(/tone\(/g) || []).length === 1);
    chk("试听页 Mini Spin Triple 同样无末音八度 / 高频闪光层，时长按 126/198ms 为 0.414s",
      !/f \* 2/.test(fSeq) && !/5200/.test(fSeq) && (fSeq.match(/hiss\(/g) || []).length === 1 &&
      /mini3:0\.414/.test(DEMO));
    const hintStart = DEMO.indexOf("<b>Mini Spin Triple（新增）：</b>");
    const hint = hintStart < 0 ? "" : DEMO.slice(hintStart, DEMO.indexOf("<br>", hintStart));
    chk("试听页 Mini Spin Triple 说明与实际四音一致（B4→D5→F5→G5，偏移 0 / 2 / 4 / 5）",
      /B4 → D5 → F5 → G5/.test(hint) && /偏移 0 \/ 2 \/ 4 \/ 5/.test(hint) && /起手与落点都更低/.test(hint));
    chk("试听页 Mini Spin Triple 说明不再残留旧旋律、E 小调琶音或“落点更高”描述",
      hint.length > 0 && !/B4 → E5 → G5 → B5|0 \/ 3 \/ 5 \/ 7|E 小调琶音|落点更高/.test(hint) &&
      !/末音 B5/.test(fTriple));
  }
}

if (!ok) process.exit(1);
console.log("PASS All-Mini：三角优先 / 全块不可动 Mini Spin / 攻击表 / 颜色 / 音效接线");
