# 快速回归测试套件复核

> 复核人：qwen-reviewer · 2026-12-02
> 范围：tests/run.mjs · config.mjs · normalize.mjs · tools/sim/planner-sim.mjs（前60行）

## ① fast 套件组成与覆盖盲区

**组成（5 套件，~9.3s）**：
- **bundle**（<5%）：BOT manifest 完整性静态检查
- **syntax**（~10%）：三页构建 `--check` 语法校验
- **solo**（~50%）：旧规划器单人 seeds=1,2,3 · n=150
- **vs**（~20%）：旧规划器对战 seeds=1 · n=40
- **simple**（~15%）：新简单 BOT 同门对打 seeds=1 · n=40

**覆盖盲区**：
1. 反噬预设（BF2/BF3/BF4/BFI/BFK）仅在 standard/full，fast 完全跳过
2. portfolio 综合预设同上
3. 仅覆盖 current + simple 两种 BOT，无其他策略变体
4. 浏览器冒烟 + `--share` 构建仅在 full 模式
5. 边界场景（全 S/Z 序列、Hold 重置、垃圾行波次）未覆盖
6. planner-sim 的 `grabFn`/`grabDecl` 解析逻辑自身无测试

## ② 具体可执行改进（6 条）

**1. 失败诊断增强** — `tests/run.mjs`
在 `firstDiff` 返回路径后，输出该路径周围 3-5 个元素/同层键，帮助区分"单块偏移"vs"整体策略变化"。预期：调试时间降 50%。

**2. fast 超时分级** — `tests/config.mjs`
为 fast 模式加 `fastTimeoutMs`（solo 60s / vs+simple 90s），`run.mjs` 按 MODE 选择。预期：更快发现死循环，fast 耗时降到 ~7s。

**3. 并行度自适应** — `tests/run.mjs`
`JOBS` 默认改为 `Math.min(4, os.cpus().length)`，输出显示实际并行度。预期：耗时波动从 ±30% 降到 ±10%。

**4. Golden 按模块分片** — `tests/config.mjs` + `tests/run.mjs`
为每个 BOT 模块建独立套件，golden 按模块命名，重构时只更新受影响模块。预期：golden 更新范围缩小 60%。

**5. 提供 test.cmd 入口** — 新建 `test.cmd`
调用 `node tests/run.mjs %*`，`build.cmd` 末尾加 `if "%1"=="test" call test.cmd`。预期：Windows 双击即用，CI 一键触发。

**6. fast 加轻量浏览器冒烟** — `tests/config.mjs` + `tests/run.mjs`
新增 `browser-smoke` 套件（sim="build"），跑 `--share` 并检查关键 HTML 片段，超时 15s。预期：fast 即可捕获构建产物损坏。

## ③ 不建议做的事

1. **不要引入 Jest/Mocha**：当前 ~200 行自定义框架已够用，外部依赖增加启动时间和维护成本
2. **不要按种子拆套件**：会导致套件数量爆炸（10 种子 × 5 场景 = 50 套件），降低可读性
3. **不要在 fast 跑完整 CDP 冒烟**：页面加载 5-10s，违背"15 秒反馈"目标
4. **不要追求 100% 代码覆盖率**：边界分支（紧急重规划等）强行覆盖收益有限
5. **不要用 Git LFS 存 golden**：当前 ~100KB 级别，LFS 增加复杂度且丢失文本 diff
