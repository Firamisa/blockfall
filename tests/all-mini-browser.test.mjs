/* All-Mini 真实浏览器回归（--full）
   ----------------------------------------------------------------------------
   1) 玩家页：真实点击 swAllMini 开关 → tune / class / localStorage；
      真实 detectSpin()：三角优先、T 回退、I / O 不可动、关闭恢复 T-only；
      真实 applyScore()：Mini Spin Triple 的 Spin 栏文字、L 块色、分数与计数；
   2) 消行音效试听页：Mini Spin Triple 卡片 / 参数表 / Web Audio 合成返回值，
      Mini T-Spin Double 的攻击已显示 2。
   用 _debug/cdp.js 启动 headless Chrome，file:// 加载构建后的页面。
   exit: 0 通过；1 失败。 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT } from "../tools/lib/bot-bundle.mjs";

const NODE = process.execPath;
let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}
function run(cmd, args, env, timeout) {
  const r = spawnSync(cmd, args, { cwd: ROOT, env: Object.assign({}, process.env, env), encoding: "utf8", timeout });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
function probe(url, port, fixture, wait, timeout) {
  const r = run(NODE, [path.join(ROOT, "_debug/cdp.js")], {
    DSH_URL: url, DSH_WAIT: String(wait), DSH_LOG: "1", CDP_PORT: String(port),
    DSH_POST_FILE: path.join(ROOT, fixture),
  }, timeout);
  let post = null;
  let exceptions = "(unparsed)";
  try {
    const tail = r.out.lastIndexOf("\n[chrome]");
    const outer = JSON.parse(tail >= 0 ? r.out.slice(0, tail) : r.out);
    exceptions = JSON.stringify(outer.exceptions || []);
    if (outer.post) post = JSON.parse(outer.post);
  } catch (e) { /* 在下面报错 */ }
  return { r, post, exceptions };
}

/* 说明：本套件不自行构建，避免与并行运行的 browser / share 套件同时写开发版页面。
   在 --full 中由其它套件构建；单独运行时请先执行 `node tools/build.mjs`。 */

/* ---------- 1) 玩家页 ---------- */
{
  const url = "file:///" + path.join(ROOT, "方块狂潮.html").replace(/\\/g, "/");
  const { r, post: p, exceptions } = probe(url, 9431, "tests/fixtures/all-mini-player-probe.js", 2500, 120000);
  chk("玩家页 Chrome 正常退出且无未捕获异常", r.code === 0 && exceptions === "[]", JSON.stringify({ code: r.code, exceptions, tail: r.out.slice(-200) }));
  chk("玩家页探针执行成功", !!(p && p.ok), p && p.error);
  if (!p || !p.ok) {
    console.log(r.out.slice(-2000));
  } else {
    chk("页内存在 All-Mini 开关，默认关闭（旧行为）", p.hasSwitch && p.defaultAllMini && p.switchOff, JSON.stringify([p.hasSwitch, p.defaultAllMini, p.switchOff]));
    chk("真实点击开启：tune.allMini=true、switch.on、localStorage 写入 true", p.clickOn && p.savedOn);
    chk("真实点击关闭：tune.allMini=false、switch 移除 on、localStorage 写入 false", p.clickOff && p.savedOff);
    chk("玩家 detectSpin()：完整 T-Spin 在开关两侧都仍是完整 T-Spin",
      p.tFull.spin && !p.tFull.mini && p.tFull.kind === "tspin" && p.tFullOff.spin && !p.tFullOff.mini);
    chk("玩家 detectSpin()：三角 Mini T-Spin 不被降级为通用 Mini Spin（开关两侧）",
      p.tMini.spin && p.tMini.mini && p.tMini.kind === "mini-tspin" &&
      p.tMiniOff.spin && p.tMiniOff.mini && p.tMiniOff.kind === "mini-tspin", JSON.stringify(p.tMini));
    chk("玩家 detectSpin()：T 三角不成立 + 不可动 → Mini Spin；关闭 → 不算",
      p.tFallback.spin && p.tFallback.mini && p.tFallback.kind === "mini-spin" && p.tFallback.piece === "T" && p.tFallbackOff.spin === false,
      JSON.stringify(p.tFallback));
    chk("玩家 detectSpin()：I → 不可动 Mini Spin；关闭 → 不算",
      p.iMini.spin && p.iMini.mini && p.iMini.kind === "mini-spin" && p.iMini.piece === "I" && p.iOff.spin === false,
      JSON.stringify(p.iMini));
    chk("玩家 detectSpin()：O → 不可动 Mini Spin；关闭 → 不算",
      p.oMini.spin && p.oMini.mini && p.oMini.kind === "mini-spin" && p.oMini.piece === "O" && p.oOff.spin === false,
      JSON.stringify(p.oMini));
    chk("玩家 detectSpin()：最后一步非旋转时 I 的不可动不算 Spin", p.iNotRotate.spin === false, JSON.stringify(p.iNotRotate));
    chk("applyScore 三行 Mini Spin(L)：Spin 栏显示 MINI L-SPIN、字体为 L 橙、+800 分、计数 +1",
      p.clearL3.text === "MINI L-SPIN" && p.clearL3.color === p.clearL3.expectColor &&
      p.clearL3.lastSpin === "MINI L-SPIN" && p.clearL3.lastPiece === "L" &&
      p.clearL3.lines === 3 && p.clearL3.scoreDelta === 800 && p.clearL3.tspins === 1, JSON.stringify(p.clearL3));
    chk("applyScore 两行 Mini T-Spin(T)：显示 MINI T-SPIN、字体为 T 紫、+400 分",
      p.clearT2.text === "MINI T-SPIN" && p.clearT2.color === p.clearT2.expectColor &&
      p.clearT2.lastPiece === "T" && p.clearT2.lines === 2 && p.clearT2.scoreDelta === 400, JSON.stringify(p.clearT2));
    chk("Spin 后接普通消行：Spin 栏清空且行内颜色清除、+100 分",
      p.plainAfterSpin.text === "" && p.plainAfterSpin.color === "" &&
      p.plainAfterSpin.lastSpin === "" && p.plainAfterSpin.lastPiece === "" &&
      p.plainAfterSpin.lines === 1 && p.plainAfterSpin.scoreDelta === 100, JSON.stringify(p.plainAfterSpin));
  }
}

/* ---------- 2) 消行音效试听页 ---------- */
{
  const url = "file:///" + path.join(ROOT, "demo/消行音效试听.html").replace(/\\/g, "/");
  const { r, post: p, exceptions } = probe(url, 9432, "tests/fixtures/all-mini-demo-probe.js", 1500, 120000);
  chk("试听页 Chrome 正常退出且无未捕获异常", r.code === 0 && exceptions === "[]", JSON.stringify({ code: r.code, exceptions, tail: r.out.slice(-200) }));
  chk("试听页探针执行成功（Web Audio 未抛错）", !!(p && p.ok), p && p.error);
  if (!p || !p.ok) {
    console.log(r.out.slice(-2000));
  } else {
    chk("新增 Mini Spin Triple 类型：mini3 / 3 行 / 基础攻击 3 / 可续 B2B",
      p.mst && p.mst.name === "Mini Spin Triple" && p.mst.en === "MST" && p.mst.family === "mini3" &&
      p.mst.n === 3 && p.mst.attack === 3 && p.mst.b2b === true, JSON.stringify(p.mst));
    chk("Mini T-Spin Double 基础攻击改为 2（卡片 / 表 / 合成返回）",
      p.mtsdAttack === 2 && p.tableHasMtsdAttack2 && p.playDouble.attack === 2, JSON.stringify([p.mtsdAttack, p.tableHasMtsdAttack2, p.playDouble]));
    chk("试听页现在共 12 张卡，Mini Spin Triple 卡片与参数表行都存在，可作叠加底音",
      p.cardCount === 12 && p.hasMstCard && p.hasMtsdCard && p.tableHasMst && p.layerHasMst,
      JSON.stringify([p.cardCount, p.hasMstCard, p.tableHasMst, p.layerHasMst]));
    chk("Mini Spin Triple 普通版：0.414s（同 Mini Double 的 126/198ms 规则）/ 起手 B4 / 攻击 3 行",
      Math.abs(p.play0.duration - 0.414) < 1e-9 && p.play0.attack === 3 && p.play0.note === "B4" && p.play0.b2b === false,
      JSON.stringify(p.play0));
    chk("Mini Spin Triple B2B：0.414s / 起手 C5 / 攻击 4 行",
      Math.abs(p.playB2B.duration - 0.414) < 1e-9 && p.playB2B.attack === 4 && p.playB2B.note === "C5" && p.playB2B.b2b === true,
      JSON.stringify(p.playB2B));
    chk("Mini T-Spin Double 合成：0.342s / 起手 A4 / 攻击 2 行",
      Math.abs(p.playDouble.duration - 0.342) < 1e-9 && p.playDouble.note === "A4" && p.playDouble.attack === 2,
      JSON.stringify(p.playDouble));
    chk("真实点击卡片播放后状态栏显示 Mini Spin Triple · 攻击 3 行 · B4 · 0.41s",
      /Mini Spin Triple/.test(p.status) && /攻击 3 行/.test(p.status) && /B4/.test(p.status) && /0\.41s/.test(p.status), p.status);
  }
}

if (!ok) process.exit(1);
console.log("PASS All-Mini 真实浏览器：开关 / 判定 / 颜色 / 试听页 Mini Spin Triple");
