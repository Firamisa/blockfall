# tests/ · 快速回归测试

> 改完 BOT / 引擎后先跑这里，别直接开浏览器。
> 详细结构说明见 [../docs/BOT-STRUCTURE.md](../docs/BOT-STRUCTURE.md)。

## 用法

```bash
node tests/run.mjs                 # fast：~10s，语法 + BOT 导出 + 单人/对战/简单 BOT golden
node tests/run.mjs --standard      # ~50s：+ 反噬预设 / 综合预设（更长种子）
node tests/run.mjs --full          # ~70s：+ --share 构建 + 真实浏览器冒烟
node tests/run.mjs --update        # 行为确实变了：重写 golden（只更新跑到的套件）
node tests/run.mjs --only=solo,vs  # 只跑指定套件
node tests/run.mjs --jobs=1        # 串行（默认并行 4）
```

Windows 双击 `test.cmd`（等同 `node tests/run.mjs`）。

## 套件

| id | 跑什么 | fast | standard | full |
|---|---|---|---|---|
| bundle | `src/shared/bot/` manifest/模块完整性 | ✓ | ✓ | ✓ |
| exports | `bots/` 与源码一致 + 沙箱里真能加载 | ✓ | ✓ | ✓ |
| softland | 对战 BOT 搜索支持软降落点（屋檐下 tuck 回归） | ✓ | ✓ | ✓ |
| battledig | 挖掘救援：可见 7 块、无时间预算、确定性 | ✓ | ✓ | ✓ |
| stackbeam | 堆叠 beam 规划可执行 + 确定性 | ✓ | ✓ | ✓ |
| holdiquad | hold-I 两步四消前瞻（截图局面） | ✓ | ✓ | ✓ |
| online | 本地联机服务器：2 人加入、落块、攻击 500ms 生效延迟、**200ms 延迟下无伤害穿透** | ✓ | ✓ | ✓ |
| botsfx | 右侧 B2B 镲声（音效调用序列）+ **多实例场地互不干扰** + 单步等待只冻 BOT 动作、不冻场地推进 | ✓ | ✓ | ✓ |
| softdrop | 软降：被挡后恢复可下落时立即补落 1 格；20G 重力直接落地（其他等级仍按间隔） | ✓ | ✓ | ✓ |
| master | 大师模式：20–40 级对齐 M10–M30、全程 20G、单独排行榜 | ✓ | ✓ | ✓ |
| versuspps | 人机对战 PPS 控速：混战规则 500ms 攻击待生效 | ✓ | ✓ | ✓ |
| training | 确定性单人垃圾训练（无对手/CC，同 seed 可复现） | — | ✓ | ✓ |
| syntax | 三页构建语法检查（`tools/build.mjs --check`） | ✓ | ✓ | ✓ |
| solo | 旧规划器单人（`tools/sim/lab-sim.mjs`，well/dig/sequence） | 3×150 | 5×200 | 5×200 |
| vs | **历史/内部**：旧规划器对战预设（已无 UI 入口，保留回归） | 1×40 | 2×80 | 2×80 |
| simple | 简单 BOT 同门对打（`deepseek-quad.js`） | 1×40 | 2×80 | 2×80 |
| backfire | **历史/内部**：反噬预设（Nuke/挖掘兜底仍用其评分） | — | 2×100 | 2×100 |
| portfolio | **历史/内部**：综合预设（已无 UI 入口） | — | 1×50 | 1×50 |
| share | `--share` 构建 dist/ | — | — | ✓ |
| browser | 真实 Chrome：实验室页 Worker 起来 + 对局推进 + 玩家页可加载 + **3~8 人混战（5 人）跑通（BOT 规划在 Worker 里）** + **主菜单两级导航/返回/中途退出** | — | — | ✓ |

## golden 规则

- 固定种子/参数，逐块记录落点、动作计划、消行、B2B/combo、井与目标状态、盘面 sha256；
- **剔除计时字段**，所以行为等价的重构必须逐块一致；
- 失败会打印第一处差异（含期望/实际值），实际输出留在 `tests/.artifacts/`；
- 行为真的改了才 `--update`，并在 `docs/STATUS.md` 记录原因。

## 文件

- `run.mjs`：runner（并行/超时/更新/失败定位）
- `config.mjs`：套件表（`tools/sim/` 路径也在这里，迁移只改一处）
- `normalize.mjs`：模拟器输出 → 稳定行为结构（剔计时、盘面哈希）
- `golden/*.json`：快照（fast / standard 两档分开存）
- `bot-exports.test.mjs`：BOT 导出文件冒烟
- `bot-sfx-wait.test.mjs`：引擎 BOT 侧「音效 / 等待」对齐（右侧 B2B 镲声、单步暂停钩子）
- `softdrop-catchup.test.mjs`：软降被挡后恢复立即补落；20G 重力直接落地（其他等级仍按间隔）
- `master-mode.test.mjs`：大师模式 M10–M30 锁定延迟映射 + 全程 20G
- `versus-pps-atk.test.mjs`：PPS 控速攻击 500ms 待生效 + 可抵消 + 到点进攻击条
- `browser-smoke.mjs`：--full 的浏览器冒烟
- `fixtures/menu-nav-probe.js`：主菜单导航探针（首屏单人/多人、返回、确认框、混战人数、中途退出）
- `fixtures/attack-ui-probe.js`：攻击条逐行对齐 + 受击来源高亮（1v1 黄框 / 混战面板黄底）
- `fixtures/das-tap-probe.js`：DAS「按下那格被挡住 → 局面一变就补 1 格」+ 普通 DAS/ARR 回归
- `fixtures/hard-guard-probe.js`：防止误硬降（窗口内硬降无效 / 窗口后恢复 / 硬降锁定不算 / 开关与窗口=0）
- `fixtures/lock-reset-probe.js`：锁定重置次数审计（左右/顺逆/180/tap/DAS/新最低行/用尽）
- `fixtures/restart-guard-probe.js`：重开防误触（单击提示 / 双击 / 长按进度条 / R 连按两次 / 非对局直接开始）
- `fixtures/melee-layout-probe.js`：混战布局（最多 2 行、HOLD/NEXT 同时显示或隐藏、不裁切）
