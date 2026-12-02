# task-4 复核：legacy 井位模块（99-legacy-profile-well.js / USE_PROFILE_WELL）是否 100% 可删
- 复核人 glm-reviewer · 2026-12-02 · 纯只读，未改 src/tools/tests 任何文件
- 方法：全库精确 grep（USE_PROFILE_WELL|botWellStep|botWellOn|botWellClean|botWellTarget|botWellCost|botWellPick\b|botWellICash|WELL_COL|WELL_MAX_H|botTopRowOf|botHoleCount|botHolesOut|botWell\b）+ 关键文件局部 read 取证

## ① 结论：100% 死代码 —— 且比"可删"更彻底：它从未进入 live 代码
1. `src/shared/bot/99-legacy-profile-well.js` 不在磁盘上（read 报 not found；glob `**/*99-legacy*`、`**/*profile-well*` 均 0 命中）。src/shared/bot/ 实际只有 16 个片段 + manifest.json。
2. live 全库（16 片段、src/shared 其余、src/pages、tools、tests）对上述 legacy 符号引用 = 0（终审整库 grep：vs-bak 37 处、live 0 处）。唯一近名命中是 85-inner-plan.js:112 的 live 变量 `botWellPickRaw`（多井换井逻辑），与 legacy 函数 botWellPick 无关。
3. 任务前提"85-inner-plan.js 后部 if(USE_PROFILE_WELL){...}"在 live 不存在（该文件 grep 0 命中）：live L557-566 中 T 槽两步后直接进"3) 候选+两步评估"，旧"井位打法"步骤③已剔除、步骤号已重排、注释删净。
4. 片段化时该块被整体排除：manifest 16 项 sourceLines 只覆盖原单体 L1-6445，而 note 称原单体 6616 行 → 尾部 L6446-6616（≈171 行，与任务描述"170 行"吻合）就是 legacy 块，**计划中的 99 片段从未落盘**。
5. 旧打法实体现存两处、均不参与构建：
   - 备份 src/shared/bot-planner.js.vs-bak（6352 行）：定义块 L6194-6352（至文件末尾）= L6194-6204 两段说明注释 + L6205 `const USE_PROFILE_WELL = false` + L6206-6208 常量/状态（WELL_COL、WELL_MAX_H、botWell）+ L6210-6352 函数群（botTopRowOf/botSurfaceRows/botHoleCount/botWellClean/botWellOn/botWellTarget/botWellCost/botHolesOut/botWellPick/botWellICash/botWellStep）；调用块 L5384-5389（含 L5384-5385 两行注释）。
   - tools/audit-bot.mjs L128-134：拿 `"const USE_PROFILE_WELL = false;"` 当 legacy 段定位串；L130 已有 legacyStart<0 → null 兜底，删除后仅恒报 "legacy: 无"，不会崩。

## ② 删除前必须搬走/保留的符号
1. **botSurfaceRows —— 唯一寄生在 legacy 区的公共工具**：旧定义在 vs-bak L6216-6224；live 已搬至 src/shared/bot/10-geometry.js:124；live 调用 44 处（00/10/20/30/31/34/40/50/60/85 十个片段）+ tools/sim/planner-sim.mjs:132 的 PROFILE_FNS 计时名单。红线：绝不能随 legacy 块删除或按旧块原样搬回（会重复定义）。
2. botTopRowOf（vs-bak L6210）/ botHoleCount（L6225）/ botHolesOut（L6271）：同样定义在 legacy 区内，但 live 引用 = 0（仅被 legacy 函数互调）→ 可随块删除，无需搬走。
3. 反向依赖安全：legacy 块调用的 botReachSet / botFitsBoard / occupied 均为 live 函数（35/10 片段），删 legacy 对它们无影响。
4. 勿误删：`botWellPickRaw`（85-inner-plan.js:112）是 live 变量，与 legacy `botWellPick` 仅差后缀，grep 高频误报点。

## ③ 精确删除清单
| 目标 | 处理 |
|---|---|
| src/shared/bot/99-legacy-profile-well.js | 从未落盘 → 无文件可删；**建议不创建**（对应原单体 L6446-6616）。manifest.json items 现为 16 项、无 99 条目 → 同样无需改。若仅为存档而建，不得加入 items |
| live src/shared/bot/85-inner-plan.js | USE_PROFILE_WELL 分支与注释已不在（0 命中）→ 零改动 |
| src/shared/bot-planner.js.vs-bak | 定义块 L6194-6352 **连注释一起删**（L6194-6204 两段注释仅服务死块）+ 调用块 L5384-5389（含两行注释）。更稳做法：备份整体原样保留/归档，不做局部手术 |
| tools/audit-bot.mjs | 可选清理 L128-134 + L150 `legacy,` + L169 legacy 打印；不清理也不损坏（有 -1 兜底），只是报告恒为"无" |
| tools/sim/planner-sim.mjs:132 | 名单只含 live 函数（botSurfaceRows 在列）→ 零改动 |
| tests/（14 文件 + tests/golden/*.json 基线） | legacy 符号 0 引用 → 零改动 |

## ④ 风险
1. 寄生符号误伤（最高风险）：botSurfaceRows 与 legacy 块同区同源，"整块搬回/整块删除"极易连带 live 44 处调用；build.mjs 按 manifest.items 顺序纯拼接，重复/缺失定义均不报错（后者静默覆盖），错误会拖到运行期才暴露。
2. 审计口径变化：删除后 audit-bot.mjs 的 legacy 报告恒为"无"，属预期，别误判工具坏了。
3. 元数据漂移：manifest.json note 声称"与 6616 行单体逐字节一致"，但该单体已不在盘上（仅剩 vs-bak 6352 行），items.lines 合计 6445 ≠ 片段实际 6494 行，sourceSha256 指向已不存在的文件 → 落地删除时应同步修 note（属 src 改动，本次未动）。
4. 零测试覆盖：无任何针对 legacy 的测试；落地后建议跑 tests/run.mjs（golden 基线比对）+ tools/audit-bot.mjs 复核。
5. OneDrive 占位导致"文件不存在"误报的概率低（read+glob 双证）；终审建议 lead 再 ls 一次 src/shared/bot/ 确认。

**最终建议：不要创建 99-legacy-profile-well.js，USE_PROFILE_WELL 旧井位打法按死代码废弃处理；唯一红线 = botSurfaceRows 留在 10-geometry.js:124。**