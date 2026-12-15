# Codeforces Trainer for CLion

本目录是独立的 JetBrains/CLion 适配层。它复用根目录的 TypeScript 业务服务和 `media` 页面，通过 JCEF 工具窗口展示界面，以本地 HTTP/WebSocket 连接 Node 适配进程；编辑器、原生对话框、通知、外部浏览器和 Password Safe 由 CLion 承接。

## 构建

- Windows x64
- Node.js 22+
- JDK 21（仅构建需要，安装插件不需要；可直接使用 CLion 自带 JBR 21）

```bash
cd clion
./gradlew buildPlugin
```

在 Windows 使用 `gradlew.bat`。默认从 JetBrains 仓库下载 CLion 2024.3.2 SDK；也可设置 `CLION_SDK_PATH` 为同版本、同操作系统 CLion 的解压目录，避免重复下载（Windows 构建请使用 `.win.zip` 解压目录）。构建会把当前 Node.js 可执行文件复制为插件私有运行时，并将后端、页面和运行时一起放入插件 ZIP。Gradle 原始产物位于 `clion/build/distributions/`；从仓库根目录执行 `npm run package:clion` 时，交付副本统一输出到 `release/packages/`。

## 调试与测试

```bash
npm run compile:clion
npm run test:clion
```

冒烟测试启动真实适配进程和模拟 JetBrains 服务，验证页面、鉴权、主题、WebSocket 命令与设置持久化。插件实际 JCEF 界面仍需在 CLion 中验收。

安装后从右侧 **Codeforces Trainer** 工具窗口进入；Tools → Codeforces Trainer 提供搜索、提交、密钥和会话命令。设置位于 Settings → Codeforces Trainer。
