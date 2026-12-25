/* 快速回归测试套件配置
   ----------------------------------------------------------------------------
   改完 BOT 代码（src/shared/bot/ 模块 / deepseek-quad.js / 引擎里 BOT 区）后：
     node tests/run.mjs            # fast（默认，~15 秒，语法 + 固定种子 golden）
     node tests/run.mjs --standard # 标准（~40 秒，覆盖 solo/backfire/vs/portfolio/simple）
     node tests/run.mjs --full     # 完整（额外做 --share 构建 + 浏览器冒烟）
     node tests/run.mjs --update   # 行为确实要变时，重写 golden
   也可双击 test.cmd（Windows）。

   为什么用 golden：这些模拟器的同 seed 结果完全确定（已实测两次运行逐块一致），
   所以把"每块决策 + 最终统计"存成快照，任何行为漂移都会在具体块上定位到。

   ⚠ 工具路径目前仍在 _debug/ 下（历史位置）。重构测试工具后只需改这里两行。 */
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..");
export const NODE = process.execPath;

/* 模拟器入口（历史位置；待整理到 tools/sim 后在这里改一行即可） */
export const LAB_SIM = "tools/sim/lab-sim.mjs";
export const VS_SIM = "tools/sim/vs-sim.mjs";

/* 每个套件：
   id       golden 文件名
   sim      "lab" | "vs" | "build"
   args     fast 模式参数（standard/full 用 fullArgs 覆盖）
   timeoutMs 子进程超时 */
export const SUITES = [
  {
    id: "bundle",
    sim: "bundle",
    title: "BOT 模块清单完整性（manifest/文件/拼接）",
    args: [],
    timeoutMs: 10000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "exports",
    sim: "node",
    title: "BOT 可导入文件（bots/）生成一致 + 沙箱加载",
    args: ["tests/bot-exports.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "simrules",
    sim: "node",
    title: "模拟器规则对齐（0 消行 T-Spin：吃垃圾 + combo=-1）",
    args: ["tests/sim-rules.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "fieldparity",
    sim: "node",
    title: "玩家/BOT 落块规则一致（重力 fall、锁定重置15/强制下落、消行后 spawnWait、180°）",
    args: ["tests/field-parity.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "offlinesim",
    sim: "node",
    title: "离线模拟器：Clutch / PPS 重力+锁定重置+输入锁 / staged 500ms / alt / lead / 180",
    args: ["tests/sim-offline.test.mjs"],
    timeoutMs: 120000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "allmini",
    sim: "node",
    title: "All-Mini：三角优先 / 全块不可动 Mini Spin / 攻击表 / 颜色 / 音效接线",
    args: ["tests/all-mini.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "aihint",
    sim: "node",
    title: "练习 AI 提示落点：180/flip/KICK_180/O 块与 Hydrogen、Quad 实际落点一致",
    args: ["tests/ai-hint-landing.test.mjs"],
    timeoutMs: 120000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "aiholdbrowser",
    sim: "node",
    title: "练习 AI 提示主动 Hold（真实 Chrome）：空暂存位换入 next[0] / 已暂存块保持",
    args: ["tests/hold-hint-browser.test.mjs"],
    timeoutMs: 240000,
    modes: ["full"],
  },
  {
    id: "softland",
    sim: "node",
    title: "对战 BOT 搜索支持软降落点（屋檐下 tuck）",
    args: ["tests/soft-landing.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "battledig",
    sim: "node",
    title: "对战 BOT 卡死盘面：计划合法 + 确定性 + 无 planErrors",
    args: ["tests/battle-dig.test.mjs"],
    timeoutMs: 120000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "holdiquad",
    sim: "node",
    title: "对战 BOT hold-I 前瞻（截图局面：先把 I 存起来）",
    args: ["tests/hold-i-quad.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "hydrogen",
    sim: "node",
    title: "Hydrogen-TSpin 决策夹具：TSD/Mini攻击表/Hold-Clutch/PPS执行/确定性",
    args: ["tests/hydrogen-tspin.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "stackbeam",
    sim: "node",
    title: "对战 BOT 深搜规划：根计划可执行 + 确定性",
    args: ["tests/stack-beam.test.mjs"],
    timeoutMs: 120000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "training",
    sim: "node",
    title: "确定性单人垃圾训练（无对手/CC，同 seed 可复现）",
    args: ["tests/training.test.mjs"],
    timeoutMs: 120000,
    modes: ["standard", "full"],
  },
  {
    id: "zero",
    sim: "node",
    title: "DeepSeek-Zero 模块（激活/版本/确定性/页面内联同步）",
    args: ["tests/zero-module.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "botsfx",
    sim: "node",
    title: "BOT 侧音效 / 等待对齐（右侧 B2B 镲声 + 单步只冻动作不冻场地）",
    args: ["tests/bot-sfx-wait.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "softdrop",
    sim: "node",
    title: "手感：软降补落（被挡恢复立即补落；20G 直接落地）",
    args: ["tests/softdrop-catchup.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "master",
    sim: "node",
    title: "大师模式：M10–M30 锁延映射 + 全程 20G",
    args: ["tests/master-mode.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "versuspps",
    sim: "node",
    title: "人机对战 PPS 控速：混战规则 500ms 攻击生效延迟",
    args: ["tests/versus-pps-atk.test.mjs"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "online",
    sim: "node",
    title: "本地联机服务器：加入 / 落块 / 攻击延迟 / 无伤害穿透",
    args: ["tools/server/test-online.mjs"],
    timeoutMs: 120000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "onlinegame",
    sim: "node",
    title: "游戏内在线混战（relay）：全员准备 / 倒计时 / 快照转发 / 攻击待生效 / 服务器 BOT",
    args: ["tests/online-game.test.mjs"],
    timeoutMs: 120000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "syntax",
    sim: "build",
    title: "三页构建语法检查",
    args: ["--check"],
    timeoutMs: 60000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "solo",
    sim: "lab",
    title: "旧规划器 · 单人对局（well/dig/sequence 主路径）",
    args: ["--seeds=1,2,3", "--n=150", "--json", "--trace"],
    fullArgs: ["--seeds=1,2,3,5,6", "--n=200", "--json", "--trace"],
    timeoutMs: 180000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "vs",
    sim: "vs",
    title: "旧规划器 · 对战预设（[VS] botVsPlan）",
    args: ["--a=current", "--b=current", "--seeds=1", "--n=40", "--json", "--trace"],
    fullArgs: ["--a=current", "--b=current", "--seeds=1,2", "--n=80", "--json", "--trace"],
    timeoutMs: 300000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "simple",
    sim: "vs",
    title: "新简单 BOT（deepseek-quad.js）· 同门对打",
    args: ["--a=simple", "--b=simple", "--seeds=1", "--n=40", "--json", "--trace"],
    fullArgs: ["--a=simple", "--b=simple", "--seeds=1,2", "--n=80", "--json", "--trace"],
    timeoutMs: 300000,
    modes: ["fast", "standard", "full"],
  },
  {
    id: "share",
    sim: "build",
    title: "构建单文件分享版（dist/）",
    args: ["--share"],
    timeoutMs: 180000,
    modes: ["full"],
  },
  {
    id: "allminibrowser",
    sim: "node",
    title: "All-Mini 浏览器回归：开关 / 三角优先 / T·I·O 不可动 / Spin 栏颜色 / 试听页",
    args: ["tests/all-mini-browser.test.mjs"],
    timeoutMs: 180000,
    modes: ["full"],
  },
  {
    id: "browser",
    sim: "node",
    title: "浏览器冒烟（真实页面 + Worker + 对局推进）",
    args: ["tests/browser-smoke.mjs"],
    timeoutMs: 240000,
    modes: ["full"],
  },
  {
    id: "backfire",
    sim: "lab",
    title: "旧规划器 · 反噬预设（BF2/BF3/BF4/BFI/BFK）",
    args: ["--seeds=1,2", "--n=100", "--json", "--trace", "--backfire"],
    timeoutMs: 300000,
    modes: ["standard", "full"],
  },
  {
    id: "portfolio",
    sim: "vs",
    title: "综合预设（portfolio+h客串评测）",
    args: ["--a=portfolio", "--b=portfolio", "--seeds=1", "--n=50", "--json", "--trace"],
    timeoutMs: 300000,
    modes: ["standard", "full"],
  },
];

export function suitesFor(mode) {
  return SUITES.filter((s) => s.modes.includes(mode));
}
