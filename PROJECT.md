# Codeforces Trainer — 项目方案与维护文档

> 本文档只记录当前架构、配置、调用关系和最新验收。安装与使用见 `README.md`；历史方案和逐版本记录见 `docs/PROJECT-HISTORY.md`，日常修改不再同步维护历史文档。

## 1. 项目目标

开发一套同时支持 VS Code 与 CLion 的训练插件，提供以下能力：

1. 按题号、名称、标签和 Rating 搜索并查看 Codeforces 题目。
2. 查看近期比赛、开赛时间、倒计时和比赛链接。
3. 将当前编辑器中的源码提交到 Codeforces，并轮询评测结果。
4. 根据题目 Rating、近期 AC/WA 记录和题目标签建立独立能力画像；当前 CF Rating 仅用于推荐候选范围。
5. 每次推荐 5 道题，优先训练低分能力对应的算法与思维标签。
6. 推荐结果只由用户主动刷新，写入 `globalState`，重启 VS Code 后保持不变。
7. 将英文题面翻译为可配置目标语言，默认简体中文；原文/译文可切换，翻译结果本地缓存。
8. 用两张近 30 天热力图展示每日 AC 题数与每日 AC 题目的最高 Rating。
9. 可选使用 DeepSeek 理解自然语言训练目标，对基础算法候选进行白名单重排和理由生成；失败时回退基础算法，不影响离线荐题能力。

## 2. 技术选型与边界

- 插件主体：TypeScript。VS Code 扩展宿主需要 Node.js，不能用 Python 替代。
- UI：Activity Bar 轻量入口 + 编辑器主页面 Webview + 题面 Webview；不引入前端框架，原训练 TreeView 不再注册到侧边栏。
- 构建：esbuild；类型检查：TypeScript；测试：Node.js 内置测试运行器。
- 题目元数据、比赛、用户信息和提交记录：Codeforces 官方只读 API。
- 完整题面：Codeforces 题目网页中的 `.problem-statement`，经过白名单清理后展示。
- 提交：官方 API 不支持提交。优先通过本机浏览器桥接读取官网当前表单并在浏览器同源上下文提交；旧 Cookie 通道作为回退。密钥、Cookie 与桥接令牌只进入 IDE 安全存储，不保存密码。
- 翻译：配置密钥后优先使用 DeepSeek 大模型，其次 DeepL 高质量模型，未配置或失败时依次回退微软 Edge 与 MyMemory。DeepSeek/DeepL/微软按完整语义段落发送 HTML，公式和代码受占位符或忽略标记保护；批量请求最多 2 个并发，MyMemory 文本节点最多 4 个并发。全部引擎失败时保留原文，不阻塞题目查看。
- AI 荐题：复用 DeepSeek 密钥与模型设置；基础算法负责硬性过滤和候选召回，模型只负责 18 选 5 的重排和理由。严格 JSON 与白名单校验，失败自动回退，不引入向量数据库或自动调用。
- 网络限制：Codeforces API 请求串行限速（至少间隔 2.1 秒），设置超时；公共数据使用短期缓存。DeepSeek 翻译与荐题请求分别设置超时，荐题不进行自动重试。

## 2.1 CLion 双 IDE 适配与统一发行（0.4.0）

### 复用边界

1. 不重写题库、翻译、推荐、能力画像、比赛、提交与本地运行服务。`src` 和 `media` 仍是两个 IDE 的共同业务与页面来源；VS Code 的入口、`vscode` 模块和生产构建保持原样。
2. `clion/adapter/vscode.ts` 实现本适配所需的 VS Code API 子集，包括 URI、事件、Memento、配置、命令、文档、编辑器、Webview、对话框、剪贴板和安全存储。CLion 构建通过 esbuild alias 把 `vscode` 指向该适配实现，TypeScript 使用独立的 `tsconfig.clion.json` 检查。
3. `clion/adapter/host.ts` 是真实 Node 后端进程。它激活同一 `src/extension.ts`，在 `127.0.0.1` 随机端口提供带随机令牌的页面、资源、配置、文档和命令接口，并通过 WebSocket 转发 Webview 消息。静态资源只能读取插件根目录，页面与 WebSocket 均鉴权。
4. `clion/adapter/bridge.js` 在 JCEF 页面提供 `acquireVsCodeApi`、消息队列和外部链接接管；主题 CSS 变量由 JetBrains 颜色与编辑器字体生成。未连接页面时，后端消息保留到 WebSocket 建立后发送。

### JetBrains 侧职责

1. `TrainerToolWindowFactory.kt` 用独立 Content/JCEF Browser 展示主页面与每道题，支持标签切换、重载、关闭和源码编辑器联动。没有 JCEF 时显示明确错误，不把普通浏览器页面冒充 IDE 内嵌界面。
2. `TrainerBackendService.kt` 启动仅绑定回环地址的 IDE HTTP 服务与 Node 子进程，使用双向独立随机令牌。它负责原生文件/输入/选择/确认对话框、外部浏览器、通知、剪贴板、编辑器打开关闭、主题及 Password Safe。
3. 文件文档通过 CLion `Document` 与选择事件同步，包含未保存文本；因此本地样例和提交不依赖先保存文件。`untitled` 使用 `LightVirtualFile`，不做持久内容备份。密钥不进入 Node 配置文件或普通 JetBrains 设置。
4. `TrainerConfigurable.kt` 提供普通设置；`TrainerActions.kt` 把搜索、提交、DeepSeek、DeepL 和会话命令接入 Tools 菜单。普通配置和训练状态保存在 IDE 配置目录的 `codeforces-trainer` 下。
5. 当前发行目标为 Windows x64、CLion 2024.3+。Gradle `prepareSandbox` 把后端、`media` 和当前构建机的 Node 可执行文件放入插件，最终用户无需安装 Node/npm。其他平台需要补充对应运行时和进程路径适配，不能宣称当前 ZIP 跨平台。

### 构建、测试与发行

1. `npm run compile:clion` 执行适配层类型检查并打包真实后端；`npm run test:clion` 另外启动模拟 JetBrains 服务和真实 Node 进程，验证主页面、无令牌拒绝、主题、WebSocket `setHandle` 与配置持久化。
2. 开发与打包使用 Node.js 22+（`@vscode/vsce 4` 的运行要求），后端产物仍以 Node 18 API 为目标。`clion/build.gradle.kts` 使用 IntelliJ Platform Gradle Plugin 2.x，以 CLion 2024.3.2 为编译目标，`sinceBuild=243`、开放后续版本；关闭 searchable options 与源码下载。JDK/JBR 21 只用于构建，安装包携带私有 Node 运行时；可用 `CLION_SDK_PATH` 指向同版本、同操作系统的本地 CLion，避免重复下载 SDK；Windows 编译需使用 `.win.zip` 解压目录。
3. `npm run package:vsix` 和 `npm run package:clion` 分别把安装包写入 `release/packages/`；`release/build_share_package.py` 读取安装包与受版本控制的 `release/使用说明与项目介绍.md`，生成 Edge ZIP、带 SHA-256 的 `release.json` 和统一分享 ZIP。`npm run package:release` 串联整个流程；`release/history/` 仅保存本机历史包，所有发布产物均被 Git 忽略。
4. 浏览器桥接提示改为 IDE 中立并升至 0.3.8，协议与端口不变。两个 IDE 同时运行会争用固定 `32123` 端口，说明文档要求一次只启用一个训练实例。
5. 验收边界：Node 适配冒烟测试不等同于正式 CLion JCEF 端到端验收；真实提交、翻译服务、编译器与浏览器登录仍需按用户环境单独验证。最终发布记录只填写实际完成的构建和界面结果。

## 3. 当前文件架构与职责（0.4.0）

```text
codeforces/
├── .github/workflows/ci.yml     # Node 22 + Python：测试、脚本检查和生产构建
├── .vscode/                    # F5 扩展开发宿主启动与预构建任务
├── docs/PROJECT-HISTORY.md      # 只读历史方案与逐版本验收归档
├── release/
│   ├── build_share_package.py  # 统一发行、结构检查与 SHA-256 清单
│   ├── 使用说明与项目介绍.md    # 受版本控制的发布说明模板
│   ├── packages/               # 当前 VSIX 与 CLion ZIP（Git 忽略）
│   └── history/                # 本机历史安装包（Git 忽略）
├── clion/                      # JetBrains 适配、Gradle 构建与 Node 宿主
├── media/
│   ├── icon.svg                # Activity Bar 与面板图标
│   ├── main.css / main.js      # 主页面、搜索、热力图、计划、复习与虚拟比赛
│   └── problem.css / problem.js# 分区题面、样例复制、本地运行、复盘与提交状态
├── browser-extension/          # 固定加载的 Edge MV3 辅助扩展
│   ├── manifest.json
│   ├── background.js           # 本机 WebSocket、标签页读取与同源提交
│   └── popup.html / popup.js   # 配对令牌与连接状态
├── src/
│   ├── api/
│   │   ├── codeforcesApi.ts    # API 限速、短期缓存、磁盘回退及缓存时间提示
│   │   └── websiteClient.ts    # 浏览器/旧 HTTP 题面与提交通道
│   ├── browser/bridgeServer.ts # 仅本机监听、SecretStorage 令牌认证与路由
│   ├── commands/index.ts       # 命令注册、参数校验和跨服务编排
│   ├── providers/              # 比赛、推荐、能力状态及面板刷新事件
│   ├── services/
│   │   ├── abilityRating.ts    # v4 全结果画像、时间衰减与确定性历史重放
│   │   ├── abilityProfile.ts   # 画像到推荐标签的映射
│   │   ├── ratingBacktest.ts   # 80/20 时间回测、Brier/log loss 与校准
│   │   ├── submissionIndex.ts  # 按 Handle/submission ID 合并完整已见历史
│   │   ├── submissionTask.ts   # 同题互斥、源码哈希、持久任务与唯一候选对账
│   │   ├── submissionService.ts# 确认、提交、轮询、对账、完整索引与二次 AC 复盘
│   │   ├── recommendationService.ts # AC/冷却硬过滤、分层召回与确定性 MMR
│   │   ├── recommendationAi.ts # 最新五题摘要、复盘类型和 DeepSeek 白名单重排
│   │   ├── trainingPlan.ts     # 七日计划与保留原日期的单题替换
│   │   ├── wrongProblemService.ts # 提交/手动错题归集、AC 退出与十天冷却
│   │   ├── reviewService.ts    # 私密复盘存储与去自由文本摘要
│   │   ├── sourceBinding.ts    # 按题持久保存源码 URI 和语言
│   │   ├── sourceEditor.ts     # 右侧文档选择、语言映射与未保存保护
│   │   ├── localRunner.ts      # 样例提取、编译、限时运行与输出比较
│   │   ├── virtualContest.ts   # 本地倒计时状态、逐题解锁与补题清单
│   │   ├── reliableStorage.ts  # 版本化校验和快照、备份恢复与清理
│   │   ├── persistentCache.ts  # 带 savedAt 的磁盘缓存和 fresh/stale 回退
│   │   ├── storageService.ts   # 聚合所有 globalState 存储与 24 题 LRU
│   │   ├── problemService.ts   # 题面读取、清理与缓存
│   │   ├── problemFormatter.ts # 题面分区、限制信息与样例整理
│   │   ├── statementMath.ts    # 优先保留完整预览并规范化为一份受保护公式
│   │   ├── heatmapService.ts   # 近 30 天双热力图纯统计
│   │   ├── ratingRange.ts      # 推荐 Rating 偏移解析
│   │   ├── statementTranslation.ts / translationProviders.ts
│   │   ├── translationService.ts / translationFallback.ts
│   │   └── ...
│   ├── views/
│   │   ├── launcherView.ts     # 活动栏入口
│   │   ├── mainPanel.ts        # 主页面状态聚合、搜索与受控消息分派
│   │   └── problemPanel.ts     # 左题右码、运行、复盘、翻译与源码生命周期
│   ├── config.ts               # 普通设置读取；密钥不在这里保存
│   ├── extension.ts            # 服务组装与激活
│   └── types.ts                # 跨模块数据结构和消息类型
├── tests/                      # 25 个测试文件；算法、错题冷却、回归、恢复与 Webview 契约
├── esbuild.config.mjs          # 开发、生产及测试构建
├── package.json / package-lock.json # 0.4.0 清单、命令、设置和锁定依赖
├── .gitignore / .vscodeignore  # 分别排除本机产物与 VSIX 非交付内容
├── PROJECT.md                  # 当前架构、配置、调用关系和最新验收
└── README.md                   # 安装、外部准备和使用说明
```

## 4. 当前模块调用关系（0.4.0）

```text
extension.ts
  ├── CodeforcesApi + PersistentCache ── API 限速、磁盘缓存与离线时间提示
  ├── BrowserBridgeServer + WebsiteClient ── 浏览器读取/提交与旧 HTTP 回退
  ├── StorageService + ReliableStorage ── 画像、索引、计划、错题、复盘、绑定、比赛和任务
  ├── LauncherView ── MainPanel.show()
  └── registerCommands()

MainPanel ↔ media/main.js
  ├── storageService / providers ── 推荐、计划、错题单、画像、比赛与虚拟比赛状态
  ├── codeforcesApi + heatmapService ── 页内搜索和近 30 天热力图
  └── commands ── markIncomplete、换题、回测与虚拟比赛白名单消息

commands/index.ts
  ├── problemService + sourceBinding + ProblemPanel ── 打开题目并恢复每题源码
  ├── abilityRating + submissionIndex ── 合并已见历史并重放 v4 画像
  ├── wrongProblemService + recommendationService + recommendationAi + reviewService
  │     └── 完整索引/手动错题 → AC 与十天冷却硬过滤 → MMR → 可选 AI → 七日计划
  ├── localRunner + problemService ── 当前题面样例 + 当前源码 → 本地结果
  ├── reviewService ── 保存私密复盘，仅把 mistakeType 送入荐题摘要
  ├── ratingBacktest / trainingPlan / virtualContest ── 纯算法与本地状态迁移
  └── submissionService ── sourceEditor + submissionTask + websiteClient + API

ProblemPanel ↔ media/problem.js
  └── 受控发送翻译、提交、本地运行、样例复制、复盘保存和源码选择消息
```

- Webview 不接触 Cookie、API Key 或桥接令牌；所有网络与文件操作在扩展宿主完成。
- 推荐、计划、画像和模型请求只由明确操作触发；页面重载不自动刷新或调用 DeepSeek。
- 提交服务先保存任务并记录提交前 ID；未知结果不盲目重试。最终 verdict 更新完整索引，OK 只联动复盘二次 AC 与错题退出，不再联动训练完成。
- 完整索引记录插件实际见过的历史，不能凭空恢复从未读取且已超出 API 窗口的旧提交。
- Codeforces API 不返回源码；唯一新候选的本地哈希对账不等于网站级源码验证，歧义必须人工网页确认。
- Provider 变化事件驱动主页面刷新；原 Tree 渲染方法仅兼容保留，不注册到侧边栏。

## 5. 当前核心数据与算法（0.4.0）

### 5.1 标识、完整索引与可靠存储

- 题目唯一标识为 `contestId/index`，提交按 Handle 和 submission ID 合并。
- `submissionIndex.v1` 保存插件实际见过的 AC 与所有失败 verdict；推荐读取完整 `solvedIds/attemptedIds`，不再把一次 API 窗口当作全历史。
- 若旧 AC 以前未见过且已超出当前窗口，必须临时提高 `submissionLimit` 同步一次；插件不会声称恢复了不可见历史。
- 画像与历史写入同一 `ratingSnapshot.v1` 校验和快照，同时保留 v3/v4 与 history 兼容键。计划、手动错题、复盘、绑定、虚拟比赛和提交任务均有版本、校验和及上一份备份；清空时主键与备份一起清理。
- `wrongProblems.v1` 只持久化手动未完成记录；提交错题由 `submissionIndex.v1` 派生。统一错题项保存来源、首次进入时间、最后失败时间、失败次数和可推荐时间，出现 OK 后自动退出。
- 题面仍使用 `documents.v1`，每次保存先删除再插入以更新真实 LRU 顺序，最多保留 24 题。

### 5.2 能力画像 v4 与时间回测

每次主动刷新读取最近 `submissionLimit` 条 `user.status`，与 `ratingHistory.v1` 按提交 ID 合并后完整重放。仅统计有 Rating、有标签的普通题目，每题只结算一次。标签首次出现时从当前题 Rating 独立冷启动，不使用 CF Rating 托底；默认所有标签等权，只有显式开启 `orderedTagPriority` 才按数组顺序分配主辅权重。学习率为 `K = 64 / sqrt(1 + N / 20)`，历史公式演进见 `docs/PROJECT-HISTORY.md`。

- **AC**：`S = 1 / (1 + 0.25 × min(W, 8))`，`W` 只计首次 AC 前 WA/PE；重复 AC 不刷分，首次 AC 后的失败不逆转结果。
- **未 AC**：WA/PE 为 `wrong`，TLE/MLE/ILE 为 `resource`，RE/Crash 等为 `runtime`；失败类别调整失败倍率并进入理由/复盘。
- **CE**：只增加 `quality.compilationErrors`，不进入算法 Rating 结算；TLE/MLE、RE 也分别进入工程质量计数。
- **时间衰减**：`evidenceWeight = 0.5^(ageDays / halfLifeDays)`；默认 180 天，0 表示关闭。学习率增量和有效证据量都乘该权重。
- `effectiveProblems` 是衰减后的标签证据量；总评为 `Σ(N_t × R_t) / ΣN_t`，各标签组成之和等于总评。无计分题时为 `null`，页面显示 `—`。
- `recentEvents` 最新在前，保留 12 题；AI 使用 `slice(0, 5)`，不再错误取最旧五条。
- 画像键为 `profile.v4`，v3 保留用于回滚。画像只在刷新推荐或主动刷新画像时更新。

`ratingBacktest.ts` 按事件时间排序，前 80% 训练、后 20% 验证，输出训练/验证题数、准确率、Brier Score、log loss、截止时间和 Rating 分桶校准。有效题少于 10 道时明确拒绝；回测不自动修改公式。

### 5.3 推荐、七日计划、错题单与复盘

- 当前 CF Rating 只用于候选范围；未 rated 用户使用 `defaultRating`。范围为 `max(800, Rating + 下限偏移)` 到 `Rating + 上限偏移`，严格过滤，不自动扩范围。
- 完整已见 AC 被排除；错题首次进入后 `availableAt = addedAt + 10 × 24 小时`，在边界前硬过滤，刚好到期即恢复。重复失败与重复手动标记不重置 `addedAt`，双来源取最早进入时间。
- 冷却结束的失败未 AC 题、手动错题和需要复盘的题保留补题权重。评分由难度接近度、薄弱标签、失败/错题补题和复盘权重组成。
- 先按首个薄弱标签与 200 Rating 桶分层召回最多 100 题，再以 `score - 0.32 × 最大相似度` 做确定性 MMR 选择。相似度由标签 Jaccard 与 Rating 接近度组成，不再用随机扰动代替硬多样性。
- AI 输入为当前 CF Rating、能力摘要、最新五题、合法候选、最多 200 字符目标及复盘错误类型；不包含 Handle、源码、Cookie、完整历史、题面或自由文本。DeepSeek 仍只能返回白名单内 5 个不重复 ID，不能绕过 AC 或十天冷却过滤，失败回退基础算法。
- 推荐保存在 `recommendations.v1`；生成成功后同步创建 `trainingPlan.v1`。训练项只有题目、推荐理由、原日期和加入时间；支持未完成与单题替换，替换保留原日期，旧完成/跳过/复习字段不再使用。
- `markIncomplete` 只写入手动错题记录，训练卡保留在原计划中；当前计划去重仍生效，冷却中的题不能通过整组推荐、AI 或换题再次进入。
- 复盘的 cause、solution、complexity、notes 仅本机保存；`reviewSummary()` 只暴露 problemId、mistakeType、needsReview。

### 5.4 本地样例、源码绑定与虚拟比赛

- `localRunner.ts` 从原始结构化题面提取样例，按当前语言调用用户配置的 g++、Python、PyPy、javac/java。每组独立超时并规范化比较输出；编译至少 20 秒，运行默认 5000 ms。
- 只有用户点击后才执行当前源码。本地运行不是安全沙箱，结果不保证与 Codeforces 环境完全一致。
- `sourceBindings.v1` 按题保存 URI 和语言，文件路径在重开后恢复；失效路径提示重选。`untitled` 内容不做持久备份。
- `virtualContest.v1` 保存 Handle、题目、开始/结束时间、已解锁与已完成集合。支持 30～360 分钟、逐题解锁、结束和未 AC 补题清单，不自动提交。

### 5.5 提交、缓存与热力图

提交必须有 Handle、非空源码和模态确认。提交前记录已有 ID 与源码 SHA-256，同题互斥；网站未返回可靠 ID 或发生异常时保存 unknown 任务并停止盲目重试。只有唯一符合题号、时间窗且本地哈希匹配的新候选才恢复 ID；API 无法验证网站源码，歧义由用户网页确认。轮询每 3 秒读取 `user.status`，最终 AC 只联动二次 AC 复盘时间与错题退出，不再自动完成训练项。

题库、比赛、用户、提交通过 `PersistentCache` 回退到带 `savedAt` 的旧值；主页面离线提示包含缓存来源和本地时间。提交同步和强制刷新使用 `maxAgeMs = -1`，避免同毫秒误命中。旧缓存明确不是实时结果。

双热力图仍按本地自然日统计最近 30 天，只计 AC；每日题数按题去重，每日最高 Rating 使用段位色。热力图使用当前 API 窗口，窗口截断会影响统计完整性，但不删除完整索引中的历史。

## 6. 当前用户设置与隐私（0.4.0）

- `handle`、`defaultRating`、`submissionLimit`：账号、推荐参考分与每次同步窗口；默认窗口 1000，最高 10000。
- `recommendation.ratingLowerOffset/ratingUpperOffset`：默认 -100/300；只影响下一次手动生成。
- `recommendation.llmEnabled/goal`：AI 开关与最多 200 字符目标；打开页面不触发模型。
- `rating.orderedTagPriority`：默认 false；只有标签顺序确有主辅语义时开启。
- `rating.halfLifeDays`：默认 180，范围 0～3650；0 关闭证据衰减，修改后需主动刷新画像。
- `language`：提交 programTypeId，默认 54（GNU C++17），可选 C++20/C++11/Python/PyPy/Java 21。
- `runner.timeoutMs`：默认 5000 ms；`runner.cppCommand/pythonCommand/pypyCommand/javacCommand/javaCommand` 可写工具名或绝对路径。
- `translation.target/deepSeekModel/endpoint/email`：目标语言、DeepSeek 模型、MyMemory 兼容接口与可选邮箱。
- `upcomingContestCount`、`browserUserAgent`：近期比赛数量与可选浏览器标识。

DeepSeek/DeepL Key、Codeforces 会话与浏览器令牌只写入 VS Code `SecretStorage`，不进入普通设置、工作区、README、本文档、日志或 VSIX。翻译只发送题面文字和必要行内 HTML；AI 荐题只发送目标、Rating、能力/最近五题摘要、候选元数据和复盘错误类型，不发送 Handle、源码、Cookie、完整历史、题面正文或复盘自由文本。模型理由始终以安全文本渲染。

## 7. 外部服务与工具调用前的准备

1. 开发安装 Node.js 22+ 与 VS Code 1.96+，首次运行 `npm ci`、`npm run compile`；CI 使用 Node 22。CLion 构建另需 JDK/JBR 21。
2. 填写 Codeforces Handle。浏览、热力图、基础推荐、比赛和本地训练状态无需 API Key。
3. 浏览器辅助提交：在 Edge 登录 Codeforces，开启开发人员模式，从工作区固定 `browser-extension` 目录加载扩展，再复制桥接令牌完成配对。不要从版本化 VS Code 安装目录加载。
4. 旧 Cookie 通道通过设置/剪贴板命令配置，不输入账号密码；HTTP 403 时优先浏览器辅助，不频繁重试。
5. 本地 C++ 准备 `g++`，Python 准备 Python 3，PyPy 准备 `pypy3`，Java 准备 JDK 21 的 javac/java；不在 PATH 时配置绝对路径。只运行用户明确选择的可信源码。
6. DeepSeek 翻译与 AI 荐题需用户自行创建 Key 并确认额度，默认 `deepseek-flash`；DeepL 可选，`:fx` 后缀使用 Free 端点。
7. 未配置或失败时，翻译依次回退 DeepSeek、DeepL、微软 Edge、MyMemory 中实际可用者；AI 荐题回退基础算法，不调用翻译服务。
8. 联网缓存失败时可显示旧数据，但不得把缓存回退、模拟请求或本地测试声称为真实在线提交/翻译验收。

## 8. 当前验证状态（0.4.0）

- [x] 0.4.0 适配层自动化：198 项 Node 测试中 197 通过、1 项真实 GCC 测试按环境跳过；新增 URI、Memento 与未保存文档回归。真实 Node 适配进程冒烟测试通过，覆盖页面鉴权、主题、WebSocket 命令和配置持久化。
- [x] 0.4.0 Chromium 页面验收：实际渲染主页面，主题与布局正常。首次点击发现 CSP 阻止 WebSocket，随后为主页面/题面增加同源连接并在 CLion 注入显式 `ws://` 来源；复测点击“设置 Handle”后页面显示模拟用户名 `preview_user`，证明完整页面到后端链路可用。临时预览已关闭。
- [x] 0.4.0 JetBrains 编译：使用 IntelliJ Platform Gradle Plugin 2.2.1 和同版本 Windows CLion 2024.3.2 SDK 完成 `compileKotlin`。修正本地仓库、标准库、剪贴板、原生对话框、Document 和设置页 API 兼容；构建仅有旧选择对话框 API 的弃用警告。
- [ ] 0.4.0 正式 CLion 界面验收边界：隔离 Windows CLion 2024.3.2 已实际启动，但进入 Manage Licenses 后需要用户自己的许可或试用授权；未代替用户激活，测试实例已退出。因此不把 Chromium 预览等同于正式 JCEF 验收，安装后仍需检查工具窗口。完整插件 ZIP 已验证包含 JAR、后端、全部页面、私有 Node 运行时和许可证；统一包审计结果在发行步骤记录。

- [x] 0.4.0 发行审计：`npm run package:release` 成功，分别生成 VSIX 与 Windows x64 CLion ZIP；统一包含 Edge Bridge 0.3.8、安装说明和 `release.json`。CLion 包内含 JAR、生产后端、主页面/题面资源、Node 可执行文件及许可证。独立检查统一 ZIP 完整性和三个安装包的尺寸、SHA-256 均通过；发行脚本会拒绝缺少运行时/页面或混入其他 ZIP 的产物。
- [x] 工作区整理验证：历史安装包与本机验收文件已归档，发布脚本改为使用 `release/packages/`，说明模板纳入版本控制。VSIX 重新打包、统一分享包组装、ZIP 完整性及 VSIX 禁入内容审计通过。
- [ ] 工作区整理后的 CLion 重新编译边界：当前 shell 未配置 `JAVA_HOME` 且没有可用 JDK/JBR 21，`npm run package:clion` 在 Gradle 启动前停止。已有 CLion ZIP 未删除并已用于统一分享包验证；本次不宣称重新完成 CLion Gradle 编译。
