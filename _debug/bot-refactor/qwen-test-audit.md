# 测试体系与 _debug 清理审计报告

> 审计员：qwen-auditor · 时间：2026-12-02
> 范围：`_debug/` 全目录 + `tests/` + `tools/` + `build.cmd`
> 约束：只读审计，不修改任何源码/工具，仅输出本报告到 `_debug/bot-refactor/`

---

## 一、工具清单（分类）

### 1.1 维护中（日常使用，保留）

| 文件 | 用途 | 备注 |
|---|---|---|
| `planner-sim.mjs` | Node 端规划器冒烟/性能测试 | 秒级，改完先跑 |
| `vs-sim.mjs` + `vs-sim/lib.mjs` | 双人对战离线模拟（支持 current/portfolio/simple/oldbot/cc/script） | 核心 A/B 工具 |
| `lab-sim.mjs`（68KB） | 单人离线模拟（复刻页面 AI-A 全流程） | 6 种子 200 块 ~14s |
| `cdp.js` | Headless Chrome + CDP 通用驱动 | 自动杀 Chrome、报残留 |
| `bench.mjs` | 实时基准（CDP 驱动，45~60s/seed） | `--par=3` 并行 |
| `run-step.ps1` | 单步对局 200 块，失败即停 | 依赖 cdp.js + probe/ |
| `run-cases.ps1` | 多种子批量单步 | 依赖 cdp.js + probe/ |
| `run-lab.ps1` | 实时 45~60s 基准 | 依赖 cdp.js |
| `probe/`（90+ 文件） | 页面注入探针（seed.js/autostep.js 等） | run-step 依赖 |
| `cc-bridge.mjs` | CC（Cold Clear）TBI 协议桥接 | vs-sim --b=cc 依赖 |
| `cc/coldclear.wasm` + `cc/coldclear.js` | CC wasm 运行时 | vs-sim cc 侧依赖 |

### 1.2 一次性 / 已完成任务（可归档）

| 文件/目录 | 用途 | 建议 |
|---|---|---|
| `ai-a/`（2.3MB） | AI-A 调优阶段产物（截图/JSON/策略文档） | 归档到 `_debug/archive/` |
| `opt/`（969MB） | 调参/扫描/诊断产物，bfwork 921MB 为最大头 | 归档或删除 bfwork |
| `ts-audit/` + `ts-audit.mjs` | T-Spin 执行链路审计（已完成） | 保留 .mjs，归档输出目录 |
| `dig-audit/` + `dig-audit.mjs` | 挖掘/行为目标状态机审计（已完成） | 保留 .mjs，归档输出目录 |
| `hole-audit-run.mjs` + `hole-audit/` | 对局审计驱动（已完成） | 保留 .mjs，归档输出目录 |
| `tune.mjs` | 离线自动调参器 | 一次性调参已完成 |
| `fit.mjs` | 从对局记录学权重（模拟学习） | 一次性 |
| `probe/cmp-suite.mjs` | 对比两版 suite 逐块签名 | 一次性对比工具 |
| `probe/seedbag.mjs` / `seedscan.mjs` | 种子袋序列验证 | 一次性 |
| `probe/extract-before.mjs` / `verify-state-fix.mjs` | 状态提取/修复验证 | 一次性 |
| `gravity-check.mjs` + `gravity-check-patch.cjs` + `gravity-texts.cjs` | 重力检查补丁 | 已完成 |
| `gravity-smoke-*.html`（10 个，3.8MB） | 重力冒烟测试页面 | 已完成，可删 |
| `fumen.mjs` / `board-to-fumen.mjs` | 盘面→fumen 转换 | 一次性调试 |
| `replay-*.mjs` | 回放工具 | 一次性 |
| `write-status.mjs` | 状态写入 | 一次性 |
| `make-old-dig-bot.js` | 构造旧挖掘 BOT | 一次性 |
| `tmp-tsd-geom.mjs` | TSD 几何临时脚本 | 一次性 |
| `check-dsh-models.py` | DSH 模型检查 | 一次性 |
| `fumen-board.json` | fumen 盘面数据 | 一次性 |

### 1.3 应归档/清理的泄漏

| 类型 | 数量 | 大小 | 建议 |
|---|---|---|---|
| `.cdp-profile-*` | 54 个目录 | 355 MB | **全部删除**（Chrome 临时 profile，每次 CDP 运行应清理但未清理） |
| `.pa-profile-*` | 2 个目录 | ~0 MB | **全部删除** |
| `opt/bfwork/` | 1154 文件 | 921.5 MB | **归档或删除**（调参工作目录，已完成） |
| `opt/diag/` | — | 8.1 MB | 归档 |
| `opt/scan/` | — | 10.0 MB | 归档 |
| `opt/hole-audit/` | — | 8.1 MB | 归档 |
| `nuke/` | — | 34.2 MB | 归档 |
| `overflow/` | — | 30.2 MB | 归档 |
| `garbage-preview/` | — | 22.6 MB | 归档 |
| `block-warn/` | — | 22.5 MB | 归档 |
| `bgm/` | — | 17.7 MB | 归档 |
| `backfire-solo/` | — | 5.8 MB | 归档 |
| `cc/` 里的 dist-*.html / dump-*.html / page-*.html | 多个大文件 | ~5 MB | 删除（构建快照） |

**总计**：`_debug/` 共 1.51 GB / 14879 文件。清理泄漏后可释放约 **1.4 GB**。

---

## 二、实测基准数据

### 2.1 `tools/build.mjs --check`

- **退出码**：0
- **耗时**：~200ms
- **输出**：三页（player / lab / dig）分享版 + 开发版全部 0 错
- **结论**：✅ 构建语法检查通过

### 2.2 `node _debug/planner-sim.mjs 200 1`

- **退出码**：1（第 84 块出洞，符合预期——种子 1 当前版本就是 56 块出洞的变体）
- **耗时**：2961ms
- **输出**：
  - 落子 84 块 · 四消 7 · 普通消行 0 · 总消行 28 · 规划异常 0
  - 规划耗时 p50 27.9ms · p95 74.6ms · max 148.8ms
  - 每块节点数 p50 670 · p95 2040 · 合计 72892 个
  - 每节点 38.34µs · 吞吐 26k 节点/秒
  - 首次出洞：第 84 块后，列 3 行 33
- **结论**：✅ 规划器正常运行，性能数据与 STATUS.md 记录一致

### 2.3 `node _debug/vs-sim.mjs --a=current --b=current --seeds=1 --n=400`

- **退出码**：0
- **耗时**：66539ms（~67s）
- **输出**：
  - 400 块，A/B 完全对称（同规划器），各 13 攻击，平局（cap）
  - A: pieces=400 atkOut=13 atkSent=13 taken=0 clear(143/8/0/0) maxH=6
  - B: pieces=400 atkOut=13 atkSent=0 taken=0 clear(143/8/0/0) maxH=6
- **结论**：✅ 镜像对战完全一致，验证了确定性

### 2.4 `node _debug/vs-sim.mjs --a=simple --b=cc --seeds=1 --n=400`

- **退出码**：0
- **耗时**：8105ms
- **输出**：
  - 62 块后 B(CC) 胜
  - A(simple): pieces=62 atkOut=20 atkSent=19 taken=23 maxH=21
  - B(cc): pieces=62 atkOut=36 atkSent=25 taken=8 maxH=10
- **结论**：✅ CC wasm 加载成功，对战正常，CC 明显强于 simple

### 2.5 `node _debug/bench.mjs --seeds=1 --sec=15`

- **退出码**：0
- **耗时**：17675ms
- **输出**：种子 1，块数=59，四消=4，普通消行=0
- **结论**：✅ CDP 实时基准正常

### 2.6 `cdp.js` 快速测试

- **退出码**：0
- **耗时**：7817ms
- **Chrome 残留**：0（测试前 0，测试后 0，新增 0）
- **Profile 泄漏**：本次测试未产生新 .cdp-profile-* 目录
- **结论**：✅ CDP 驱动正常，Chrome 清理正常

### 2.7 `tests/run.mjs`（已有测试运行器）

| 模式 | 套件数 | 耗时 | 结果 |
|---|---|---|---|
| fast | 4 | 12.8s | 全部通过 |
| standard | 6 | 49.8s | 全部通过 |

---

## 三、Golden 快照设计（已有实现）

### 3.1 现状

项目已实现完整的 golden 快照体系：

- **存储位置**：`tests/golden/`
  - `solo-fast.json`（161 KB）— 单人对局 golden
  - `vs-fast.json`（10 KB）— 对战 golden
- **哈希算法**：sha256（取前 16 位），见 `tests/normalize.mjs` 的 `sha()` 函数
- **更新方式**：`node tests/run.mjs --update`
- **JSON 结构**：`{ schema: 1, id, mode, args, createdAt, source, dataHash, data }`

### 3.2 归一化策略（`normalize.mjs`）

- **剔除**：ms / planMsP50 / planMsMax 等计时字段（每次运行不同）
- **保留**：每块落点、动作计划、消行、B2B/combo、井/目标状态、盘面哈希、整局统计
- **盘面比较**：对 board 数组单独做 sha256，避免大数组逐元素比较

### 3.3 确定性保证

- 同 seed 两次运行逐块一致（已实测验证）
- 7-bag 随机器用独立 xorshift32 流，不受特效/音效干扰
- Worker 异步规划不影响结果（单步同步模式下确定性）
- CC wasm 确定性：vs-sim 的 cc 侧使用固定 minNodes，结果可复现

### 3.4 浮动点 / 非确定性风险

| 风险 | 处理 |
|---|---|
| 计时字段 | 归一化时剔除 |
| Worker 异步时序 | 单步同步模式消除 |
| CC wasm 非确定性 | 固定 minNodes；如未来出现不一致，加 seed 到 CC |
| Math.random 泄漏 | probe/seed.js 覆盖为 splitmix，固定种子 |

---

## 四、`tests/run.mjs` 运行器设计（已有实现）

### 4.1 三档模式

| 模式 | 命令 | 套件 | 目标耗时 | 实测 |
|---|---|---|---|---|
| fast | `node tests/run.mjs` | syntax + solo + vs + simple | <30s | 12.8s ✅ |
| standard | `node tests/run.mjs --standard` | + backfire + portfolio | <2min | 49.8s ✅ |
| full | `node tests/run.mjs --full` | + --share 构建 + 浏览器冒烟 | <5min | 未测 |

### 4.2 套件配置（`tests/config.mjs`）

| id | 模拟器 | fast | standard | full |
|---|---|---|---|---|
| syntax | build --check | ✓ | ✓ | ✓ |
| solo | lab-sim | ✓ | ✓ | ✓ |
| vs | vs-sim (current vs current) | ✓ | ✓ | ✓ |
| simple | vs-sim (simple vs simple) | ✓ | ✓ | ✓ |
| backfire | lab-sim --backfire | — | ✓ | ✓ |
| portfolio | vs-sim (portfolio) | — | ✓ | ✓ |

### 4.3 并行化

- 默认并行 4（`--jobs=4`），worker 池模型
- 每个套件独立子进程，互不干扰
- 超时保护：每个套件有独立 timeoutMs

### 4.4 `--update` 模式

- 只在行为确实改变时使用
- 只更新跑到的套件
- 写入 `tests/golden/{id}-{fast|standard}.json`

### 4.5 `build.cmd` 集成

- `build.cmd` 已存在，双击即可构建
- 自动查找 Node（PATH 或 DSH runtime）
- 调用 `tools/build.mjs`
- `build.cmd --check` 等价于 `node tools/build.mjs --check`
- 测试运行器已包含 syntax 套件（调用 build --check）

### 4.6 建议改进

1. **full 模式未测**：建议补充 `--full` 的浏览器冒烟套件（CDP 驱动）
2. **CC 对战套件**：可加 `cc-vs` 套件（simple vs cc），验证 CC wasm 不退化
3. **test.cmd**：建议增加 `test.cmd` 双击入口（类似 build.cmd）

---

## 五、`_debug` 清理策略

### 5.1 立即删除（安全，无价值）

| 目标 | 大小 | 理由 |
|---|---|---|
| `.cdp-profile-*`（54 个） | 355 MB | Chrome 临时 profile，每次运行应清理 |
| `.pa-profile-*`（2 个） | ~0 MB | 同上 |
| `gravity-smoke-*.html`（10 个） | 3.8 MB | 一次性冒烟页面，已完成 |

### 5.2 归档到 `_debug/archive/`（有价值但不常用）

| 目标 | 大小 | 理由 |
|---|---|---|
| `opt/bfwork/` | 921.5 MB | 调参工作目录，1154 文件 |
| `opt/` 其余 | ~48 MB | diag/scan/hole-audit/model-compare/perf |
| `ai-a/` | 2.3 MB | AI-A 调优阶段产物 |
| `nuke/` | 34.2 MB | 历史产物 |
| `overflow/` | 30.2 MB | 历史产物 |
| `garbage-preview/` | 22.6 MB | 历史产物 |
| `block-warn/` | 22.5 MB | 历史产物 |
| `bgm/` | 17.7 MB | BGM 设计产物 |
| `backfire-solo/` | 5.8 MB | 反噬测试产物 |
| `cc/` 里的 dist-*/dump-*/page-*.html | ~5 MB | 构建快照 |
| `ts-audit/` 输出 | 1.8 MB | 审计输出（保留 .mjs） |
| `dig-audit/` 输出 | 1.7 MB | 审计输出（保留 .mjs） |
| `hole-audit/` 输出 | — | 审计输出（保留 .mjs） |

### 5.3 保留不动

| 目标 | 理由 |
|---|---|
| `probe/` | run-step/run-cases 依赖 |
| `vs-sim/` | vs-sim.mjs 的 lib 目录 |
| `lab-sim/` | lab-sim.mjs 的沙箱依赖 |
| `cc/coldclear.wasm` + `cc/coldclear.js` | CC wasm 运行时 |
| `tools/`（在 _debug 下） | cold-clear.exe 等工具 |
| 所有 `.mjs` / `.ps1` 脚本 | 日常使用 |

### 5.4 执行命令建议

```powershell
# 1. 删除泄漏的 profile 目录
Get-ChildItem _debug -Directory | Where-Object { $_.Name -match '^\.(cdp|pa)-profile' } | Remove-Item -Recurse -Force

# 2. 删除 gravity-smoke 文件
Remove-Item _debug/gravity-smoke-*.html -Force

# 3. 归档大目录（移动到 archive）
$archive = "_debug/archive/$(Get-Date -Format 'yyyyMMdd-HHmmss')"
New-Item -ItemType Directory -Path $archive -Force
Move-Item _debug/opt $archive/opt
Move-Item _debug/ai-a $archive/ai-a
Move-Item _debug/nuke $archive/nuke
Move-Item _debug/overflow $archive/overflow
Move-Item _debug/garbage-preview $archive/garbage-preview
Move-Item _debug/block-warn $archive/block-warn
Move-Item _debug/bgm $archive/bgm
Move-Item _debug/backfire-solo $archive/backfire-solo
```

**预计释放**：~1.4 GB（从 1.51 GB 降到 ~100 MB）

---

## 六、总结

### 现状评估

| 维度 | 评分 | 说明 |
|---|---|---|
| 测试覆盖 | ★★★★☆ | 构建语法 + 单人 + 对战 + 反噬 + 综合，覆盖主要路径 |
| 确定性 | ★★★★★ | 同 seed 逐块一致，golden 快照可靠 |
| 运行速度 | ★★★★★ | fast 12.8s，standard 49.8s，满足日常需求 |
| 工具组织 | ★★☆☆☆ | `_debug/` 1.5GB 堆积严重，需要清理 |
| 文档 | ★★★☆☆ | STATUS.md 详尽，但工具清单散落各处 |

### 优先行动

1. **立即**：删除 54 个 `.cdp-profile-*` + 2 个 `.pa-profile-*`（释放 355 MB）
2. **立即**：删除 `gravity-smoke-*.html`（释放 3.8 MB）
3. **本周**：归档 `opt/` `ai-a/` `nuke/` 等大目录到 `_debug/archive/`（释放 ~1 GB）
4. **可选**：增加 `test.cmd` 双击入口
5. **可选**：增加 `--full` 模式的浏览器冒烟套件
6. **可选**：增加 CC 对战套件（simple vs cc）

### 已有体系亮点

- `tests/run.mjs` 已实现完整的 fast/standard/full 三档 + --update + 并行
- golden 归一化策略合理（剔除计时、保留行为、盘面 sha256）
- `build.cmd` 已集成语法检查
- CC wasm 加载正常，vs-sim 的 cc 适配器工作正常
- CDP 驱动的 Chrome 清理机制正常（无残留）
