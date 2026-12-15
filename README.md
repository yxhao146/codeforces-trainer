# Codeforces Trainer 0.4.0

一个在 VS Code 或 CLion 中完成 Codeforces 训练闭环的插件：搜索与阅读题面、本地运行样例、提交与评测、错题复盘、能力画像、七日训练计划、错题单和虚拟比赛。

## 0.4.0 CLion 适配

- 新增独立 JetBrains 插件，支持 Windows x64 的 CLion 2024.3+；安装包内置私有 Node.js 运行时，安装无需 Node/npm。
- 复用同一套 TypeScript 业务服务和 `media` 页面；CLion 通过 JCEF 工具窗口展示主页面与题面，不重写推荐、翻译、比赛和提交算法。
- 原生编辑器同步未保存源码；文件选择、确认输入、外部浏览器、通知与 JetBrains Password Safe 由 CLion 适配层承接。
- Tools → Codeforces Trainer 提供搜索、提交、DeepSeek/DeepL 和会话命令；Settings → Codeforces Trainer 提供普通设置。
- 新增 `npm run compile:clion`、`npm run test:clion`、`npm run package:clion`；统一发行包同时包含 VSIX、CLion ZIP 和 Edge 桥接 ZIP。
- 浏览器桥接改为 IDE 中立提示，版本升至 0.3.8；协议不变，升级后仍需重新加载 Edge 扩展。

## 功能总览

- **题目与翻译**：按题号、题名、标签和 Rating 搜索；题面分区展示，支持 DeepSeek、DeepL、微软 Edge、MyMemory 顺序回退，公式与样例保持原文。MathJax 预览与正式渲染会规范化为一份受保护公式；优先保留完整预览，既避免重复，也避免异步渲染未完成时符号消失，已有题面缓存无需重抓。
- **本地样例运行**：从当前题面提取样例，对用户明确选择的源码执行 C++、Python、PyPy 或 Java 编译/运行，逐组显示通过、差异、退出状态和耗时。
- **可靠提交**：使用官网当前表单的真实动态 action、CSRF、防机器人字段及 `_tta`，校验同源后才发送源码；同题互斥、防重复点击、提交前 ID 快照、源码 SHA-256、持久任务和未知结果对账。退回提交表单会明确报告未创建记录，结果真正不明时停止自动重试并提示人工确认。
- **完整已见历史**：按 submission ID 跨 API 窗口保存 AC 与全部失败结果，推荐不会因旧提交超出最近窗口而重复推荐已 AC 题。
- **能力画像 v4**：按题目 Rating、标签权重、最终结果与失败类别逐题结算；CE 只进入工程质量，支持默认 180 天的证据半衰期和时间回测。
- **分层推荐**：先按难度与薄弱标签分层召回最多 100 题，再以确定性 MMR 降低知识点冗余；可选 DeepSeek 只能在白名单内重排。
- **七日训练与复盘**：训练卡仅保留未完成和换一题；手动未完成与提交最终非 AC 统一进入错题单，首次进入后冷却 10 天。复盘自由文本仅保存在本机，AI 只接收错误类型。
- **源码绑定**：按题持久保存文件 URI 与语言，重开后恢复；失效路径可重新选择。未保存的 `untitled` 文档不做持久内容备份。
- **比赛中心**：按名称、ID 和阶段搜索 Codeforces 比赛；支持真实比赛报名与比赛中题面/提交，也可开始官网虚拟赛。虚拟赛可按正式榜单估算得分、排名和 Rating 变化；训练题模拟赛继续支持 30～360 分钟倒计时、逐题解锁与补题清单。
- **离线与可靠性**：题库、比赛、用户、提交和题面可使用旧缓存，离线提示包含缓存时间；训练状态采用带校验和及备份的快照，题面缓存为 24 题 LRU。
- **持续集成**：GitHub Actions 在 Node.js 22 与 Python 环境中执行 VS Code 测试、CLion 适配冒烟测试、脚本检查和生产构建。

## 开发与运行

### 环境

- Node.js 22+（开发与打包）；CI 使用 Node.js 22。
- VS Code 1.96+，或 Windows x64 的 CLion 2024.3+（启用 JCEF）。
- 浏览、基础推荐、训练计划与复盘不需要 API Key。
- 本地运行需要相应编译器或解释器；提交需要 Edge 辅助扩展或旧版登录会话。

### 安装依赖与构建

```bash
npm ci
npm run compile
npm test
npm run package
npm run test:clion
```

CLion 构建另外需要 JDK/JBR 21，执行 `npm run package:clion`。分别生成 VS Code 和 CLion 安装包并制作统一发行包：

```bash
npm run package:vsix
npm run package:clion
python release/build_share_package.py
```

Windows 上也可直接执行 `npm run package:release`。VSIX 与 CLion ZIP 统一输出到 `release/packages/`，统一分享包输出到 `release/codeforces-trainer-<版本>-share.zip`；发布说明模板为 `release/使用说明与项目介绍.md`。历史包放在 `release/history/`，所有构建与发布产物都不纳入 Git。

CLion 安装后打开右侧 Codeforces Trainer 工具窗口；普通设置位于 Settings → Codeforces Trainer，密钥和会话命令位于 Tools → Codeforces Trainer。

原 VS Code 开发与调试流程：

在 VS Code 打开本目录，按 `F5`，选择 **Run Codeforces Trainer**。在扩展开发宿主中点击活动栏的 **Codeforces** 图标，即可打开主页面。也可执行 `Codeforces: 打开主页面`。

`npm test` 会执行 TypeScript 类型检查、测试构建和全部 Node.js 测试。测试包含纯算法、跨服务、故障恢复与 Webview 消息契约检查，但不等同于真实 VS Code Extension Host 端到端测试。

## 使用流程

### 1. 设置 Handle

点击主页面右上角用户名，或展开“账号、提交与浏览器连接”后点击“设置 Handle”。Handle 用于读取 Rating、提交记录、热力图和能力画像。

### 2. 搜索、阅读与运行样例

在主页面输入题号、题名或算法标签，可叠加 Rating 范围；精确题号优先，每次最多显示 100 条。也可执行 `Codeforces: 打开题目`，输入 `1900/A`。

打开题目后左侧显示题面，右侧显示源码。可复用活动源码、选择已有文件或新建空白代码；绑定按题保存。切换题面与主页面时保留既有未保存内容保护，切回后可按原路径恢复文件。

点击 **“本地运行样例”** 才会执行当前源码。输出比较忽略行尾及首尾空白，每组样例独立限时。该功能不是安全沙箱，不要运行不可信代码，也不要把题面或模型返回的命令当作可执行指令。

本地工具链准备：

- **C++**：安装支持 C++17 的 `g++`，或把 `runner.cppCommand` 设置为编译器绝对路径。Windows 默认加入 `-static`，将 GCC 运行库链入临时程序，避免 VS Code 的 DLL 搜索顺序造成 `0xC0000135`（运行库缺失）或 `0xC0000139`（运行库版本冲突）；自定义编译器需支持该 GNU 参数。
- **Python**：安装 Python 3；Windows 可将 `runner.pythonCommand` 设置为实际的 `python.exe` 路径。
- **PyPy**：安装 PyPy 3 并配置 `runner.pypyCommand`。
- **Java**：安装 JDK 21，并分别配置 `runner.javacCommand`、`runner.javaCommand`。

工具不在 `PATH` 时必须填写绝对路径。默认每组运行超时 5000 ms，可通过 `runner.timeoutMs` 修改；编译至少允许 20 秒。

### 3. 生成七日训练计划

点击“七日训练”中的“生成新计划”。插件读取当前 Rating 和提交记录，更新能力画像，再生成 5 题计划。候选必须有 Rating、未在完整已见索引中 AC、不处于错题冷却期，且严格落在设置的 Rating 区间。

基础算法先分层召回，再通过 MMR 兼顾训练价值与多样性。冷却结束的失败未 AC 题和需要复盘的题可获得补题权重。范围内不足 5 题时按实际数量显示。

每题只保留两个训练操作：

- **未完成**：表示当前无法写出 AC 代码，将题加入错题单；不生成完成或 AC 记录，重复点击不会重置冷却。
- **换一题**：从当前合法范围选择其他题，并保留原计划日期；冷却中的错题同样不能被抽中。

只有手动生成才覆盖推荐和训练计划；打开页面、切换窗口或重启不会自动刷新，也不会自动调用模型。

主页面的“错题单”统一显示提交未 AC 和手动未完成的题。WA、TLE、MLE、RE、CE 及其他最终非 AC verdict 都会归集，TESTING 不会；完整索引出现 OK 后自动退出。每题以首次进入错题单的时间开始冷却 10 天，重复失败或重复点击不重新计时，到期后仍可被基础推荐、AI 白名单和单题替换抽中。点击错题卡可直接打开题面，自行复习。

### 4. 可选 AI 荐题

填写训练目标并勾选 **AI 优化**。基础算法先生成合法候选，DeepSeek 只负责重排与理由，不可虚构题号、绕过已 AC 排除或修改 Rating 范围。

AI 请求只包含训练目标、Rating、必要能力摘要、最近五道计分题、候选元数据和复盘错误类型，不发送 Handle、源码、Cookie、桥接令牌、完整提交历史、题面正文或复盘自由文本。失败时保留基础算法结果并显示脱敏原因。

DeepSeek 配置：

1. 在 DeepSeek 开放平台创建 API Key 并确认可用额度。
2. 执行 `Codeforces: 设置 DeepSeek API Key`，在密码掩码输入框中粘贴 Key。不要发送到聊天或写入项目文件。
3. 默认模型为 `deepseek-flash`，可切换 `deepseek-v4-pro`；调用会产生相应 Token 费用。
4. 只有页面明确标识“DeepSeek AI”才表示真实模型重排成功。

### 5. 错题单、错题复盘与源码恢复

错题单只保存手动标记及推荐冷却所需的数据，提交错题由完整索引自动派生，不复制题面或私密笔记。题面复盘区可另外记录错误类型、原因、正确思路、复杂度和笔记。自由文本只保存到本机 VS Code 存储；推荐和 AI 仅使用错误类型及是否需要复习。提交最终 AC 后，可记录二次 AC 时间，对应题目自动退出错题单，不再联动训练完成状态。

源码文件路径与语言按题保存。若文件被移动或删除，插件会提示重新选择。`untitled` 文档只保留当前 VS Code 会话中的内容，不保存内容副本；重要代码请保存为文件。

### 6. 能力画像与时间回测

画像只处理有 Rating、有标签的普通题目，每题最多结算一次。标签首次出现时从当前题 Rating 独立冷启动；总评为各标签 Rating 按有效证据量加权，不使用当前 CF Rating 托底。

- AC 前的 WA 会影响表现，重复 AC 不刷分，首次 AC 后的新失败不逆转该题结果。
- 未 AC 题区分 WA/PE、TLE/MLE/ILE、RE/Crash 等失败类别。
- CE 只计入工程质量，不直接降低算法 Rating。
- `rating.halfLifeDays` 默认 180 天，近期证据权重更高；设为 0 可关闭时间衰减。
- `rating.orderedTagPriority` 默认关闭；只有确认标签顺序具有主辅语义时才开启。

点击 **“时间回测”** 按时间前 80% 训练、后 20% 验证，输出准确率、Brier Score、log loss 和 Rating 分桶校准。至少需要 10 道有效计分题；结果用于比较配置，不会自动修改公式。

完整索引只能保存插件实际见过的历史。若旧 AC 已超出当前 API 窗口且此前未被插件读取，可临时提高 `submissionLimit` 后同步一次，再恢复常用值。

### 7. 热力图与比赛中心

主页面自动读取最近提交，生成近 30 天每日 AC 题数与每日最高 Rating 两张月历热力图。重复 AC 当天只计一次；无 Rating 的 AC 题保留数量但使用斜纹。刷新热力图不改变推荐或画像。

比赛中心支持按名称、ID 和阶段搜索比赛。未开赛比赛可确认后通过独立 `/contestRegistration/{id}` 页面正式报名；进行中比赛可载入整套题目，题面和提交使用对应 `/contest/{id}` 通道。正式报名和每次提交都需要明确确认，真实比赛可能影响 Rating。

### 8. 虚拟比赛与成绩估算

已结束比赛可点击 **“开始官网虚拟赛”**，浏览器辅助扩展会进入官网 `/contestRegistration/{id}/virtual/true` 注册页，使用个人参赛并预约约 1 分钟后的开始时间；只有官网跳回比赛页才记录成功并使用同一开始时间创建本地比赛，否则明确报错。旧的未验证记录允许重新确认，Codeforces 不会因此重复或重置虚拟赛。成功后整套题目立即解锁。比赛期间及结束后五分钟内，每 15 秒自动读取 Codeforces 提交记录；插件提交与网页提交的 AC 都会自动更新“已完成”，训练题模拟赛同时解锁下一题，也可点击“同步提交结果”立即同步。历史 AC、超出比赛时间的提交和其他参赛类型不会误计。题面从题库切换到比赛时会更新网页提交通道，避免虚拟赛误用练习提交。点击 **“刷新赛况估算”** 后，插件读取虚拟赛提交、当场正式榜单和 Rating 变化，估算得分、罚时、总体名次、Rated 名次及 Rating 变化。ICPC 与积分赛制分别处理；缺少实际积分时会标记得分包含估算。结果不是 Codeforces 官方排名或 Rating，不会修改账号 Rating。

原来的本地训练题模拟赛仍然保留：先生成训练计划，再点击 **“训练题模拟赛”** 并输入 30～360 分钟。它始终使用当前七日计划中的题目，支持逐题解锁与赛后补题清单，不读取实时榜单。

### 9. 离线缓存与故障恢复

题库、比赛、用户信息和提交记录写入 VS Code 全局存储目录中的持久缓存；网络失败时，如果存在旧值则回退并在主页面标明来源及缓存时间。已读题面另有 24 题 LRU 缓存。旧缓存不代表实时结果。

训练计划、复盘、源码绑定、虚拟比赛、提交任务、完整索引和画像快照带校验和与上一份备份。主数据损坏时尝试恢复备份；清主状态时同步清理对应备份。不要手工编辑这些内部快照。

## 提交配置与安全边界

### 网络连接与代理

Codeforces API 与只读网页请求遇到连接错误、超时、HTTP 429、500、502、503 或 504 时，最多尝试 3 次，使用指数退避并识别 `Retry-After`。提交源码的 POST 请求不会自动重发；结果不明时只通过只读 API 对账。

如果直连不稳定，在 VS Code 设置中搜索 **Codeforces Trainer › Network: Proxy**，填写 `http://127.0.0.1:7890` 等实际 HTTP/HTTPS 代理地址。留空时自动使用 VS Code 的 `http.proxy`。这只影响插件的 API 与网页读取；Edge 辅助扩展使用浏览器自己的网络与登录会话。不要把 m1/m2/m3 当作 API 镜像，它们可能返回浏览器验证页而不是 JSON。

### 推荐：Edge 浏览器辅助模式

1. 在 Edge 登录 Codeforces，打开 `edge://extensions` 并开启“开发人员模式”。
2. 选择“加载解压缩的扩展”，加载项目工作区中固定的 `browser-extension` 目录。不要使用 VS Code 版本化安装目录，否则插件升级可能导致 Edge 加载路径失效。
3. 在 VS Code 点击“复制桥接令牌”，粘贴到 Edge 的 **Codeforces Trainer Bridge** 弹窗并连接。
4. 保持 Edge 运行；VS Code 主页面右上角应显示“浏览器已连接”。
5. **升级后必须同步更新浏览器端**：在 `edge://extensions` 找到 Codeforces Trainer Bridge，点击“重新加载”，确认版本为 0.3.8；同时重载 VS Code 窗口。仅重装 VSIX 不会自动重启 Edge 已加载的辅助扩展，“重新加载”也不会切换扩展原有的加载目录。

桥接服务只监听 `127.0.0.1:32123`，随机令牌保存在 VS Code `SecretStorage`。Cookie 留在浏览器，插件不保存 Codeforces 密码，也不绕过人工验证。

### 可选：旧版 Cookie 通道

未连接浏览器扩展时，可执行 `Codeforces: 设置登录会话` 或 `Codeforces: 从剪贴板导入登录会话`。会话保存在 `SecretStorage`，不写入普通设置、源码或文档。HTTP 403 时优先使用浏览器辅助模式，不要频繁重试。

### 提交行为

在右侧编写代码后点击题面 **“提交右侧代码”**，确认题号、来源和语言 ID。也可使用编辑器云上传图标提交当前活动文件。

两条通道都会读取官网当前表单的真实 action、CSRF、`ftaa`、`bfaa` 和 `_tta`，并校验提交地址仍为同源 `/problemset/submit` 或当前比赛的 `/contest/{id}/submit`，避免动态参数缺失或向异常地址泄露源码。若网站直接退回提交表单，插件会明确提示未创建提交记录，不再误报为“可能已收到”。

提交前会记录已有 submission ID 和源码 SHA-256。同一题已有进行中的操作时会拒绝重复提交。网站已接收但未返回可靠 ID 或请求异常时，插件保存任务、先对账并停止自动重试；有歧义时必须在网页提交记录中人工确认。

若旧版本已经留下“结果未确认”任务：网页中**确实存在**对应提交时不要放弃任务，应通过对账恢复；只有确认网页提交记录中**没有**对应提交时，才再次点击提交并选择“放弃本地任务”，然后再点击一次提交。放弃操作只清除本地任务，不会撤销网站提交，也不会自动发送新提交。

Codeforces API 不返回提交源码，因此插件不能从网站验证源码哈希。唯一新候选的本地哈希对账只是恢复辅助，不等于网站级源码证明。未发送真实提交的界面测试不能冒充在线提交验收。

## 翻译与密钥

翻译顺序为 **DeepSeek（已配置）→ DeepL（已配置）→ 微软 Edge → MyMemory**。支持原文/译文切换、真正重新翻译、公式与样例保护、译文白名单清理及分模型缓存。回退成功时会显示实际引擎和脱敏原因。

DeepL 可通过 `Codeforces: 设置 DeepL API Key` 配置，`:fx` 后缀使用 Free 端点，其他密钥使用 Pro 端点。翻译只向实际服务发送题面文字和必要行内 HTML，不发送 Cookie、桥接令牌、源码或样例输入输出。

所有 API Key、Cookie 和桥接令牌均不得写入 `settings.json`、README、PROJECT、日志或 VSIX。

## 主要设置

| 设置 | 默认值 | 用途 |
|---|---:|---|
| `codeforcesTrainer.handle` | 空 | Codeforces 用户名 |
| `codeforcesTrainer.defaultRating` | 1200 | 未 rated 用户的推荐范围参考分，不参与能力 Rating |
| `codeforcesTrainer.submissionLimit` | 1000 | 每次同步的最近提交数，最高 10000 |
| `codeforcesTrainer.recommendation.ratingLowerOffset` | -100 | 推荐最低 Rating 相对偏移 |
| `codeforcesTrainer.recommendation.ratingUpperOffset` | 300 | 推荐最高 Rating 相对偏移 |
| `codeforcesTrainer.recommendation.llmEnabled` | false | 下次手动生成时是否使用 DeepSeek |
| `codeforcesTrainer.recommendation.goal` | 空 | 最多 200 字符的训练目标 |
| `codeforcesTrainer.rating.orderedTagPriority` | false | 标签是否按主辅顺序分配权重 |
| `codeforcesTrainer.rating.halfLifeDays` | 180 | 能力证据半衰期；0 关闭 |
| `codeforcesTrainer.language` | 54 | 提交语言 ID，默认 GNU C++17 |
| `codeforcesTrainer.runner.timeoutMs` | 5000 | 每组本地样例运行超时 |
| `codeforcesTrainer.runner.*Command` | 工具名 | 各编译器或解释器命令/绝对路径 |
| `codeforcesTrainer.translation.deepSeekModel` | deepseek-flash | DeepSeek 翻译与荐题模型 |
| `codeforcesTrainer.translation.target` | zh-CN | 翻译目标语言 |
| `codeforcesTrainer.upcomingContestCount` | 12 | 近期比赛显示数量 |

文档按职责维护：本文件只说明安装、配置与使用；`PROJECT.md` 记录当前架构、调用关系、设置和最新验收；`docs/PROJECT-HISTORY.md` 是无需同步更新的历史方案与逐版本验收归档。

## 注意事项

- 合理控制刷新频率，不批量自动提交。网站提交依赖页面结构，失败时使用官方网页。
- 题面、比赛与提交数据来自 Codeforces；缓存数据可能过期。
- 本地评测结果不保证与 Codeforces 的编译器版本、资源限制和评测环境完全一致。
- 机器翻译与 AI 理由仅供训练参考，提交前请核对英文原题。
- 自动化测试通过不代表真实在线提交、所有语言工具链或正式 VS Code 界面均已实测。

## 许可证

本项目采用 MIT 许可证，详见 `LICENSE`。Codeforces 名称及相关内容归其权利人所有，本项目不是 Codeforces 官方产品。
