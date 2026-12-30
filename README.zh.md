<h1 align="center"><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/spark.svg" alt="" width="22" height="22"> Oh My Claude</h1>

<p align="center">
  <a href="README.md">English</a> | 中文
</p>

<p align="center">
  <strong>在 dsh 里原生使用 Claude Code</strong>
</p>

<p align="center">
  <em>把你已登录的 Claude Code CLI 作为 dsh（DeepSeek Harness）的一等模型提供方。它使用你已有的 Claude 登录（Pro 或 Max 订阅也可以），无需 API key，无需额外服务，没有运行时依赖。</em>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-oh-my-claude"><img src="https://img.shields.io/npm/v/dsh-oh-my-claude?style=flat&color=cb3837&logo=npm" alt="npm 版本" /></a>
  <img src="https://img.shields.io/badge/host-dsh-6c5ce7?style=flat" alt="dsh" />
  <img src="https://img.shields.io/badge/drives-Claude%20Code%20CLI-d97757?style=flat" alt="Claude Code CLI" />
  <img src="https://img.shields.io/badge/language-TypeScript-3178c6?style=flat&logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/build-Bun-f472b6?style=flat&logo=bun" alt="Bun" />
  <img src="https://img.shields.io/badge/runtime%20deps-zero-45cfa0?style=flat" alt="零运行时依赖" />
</p>

<p align="center">
  <sub>借助 AI 构建，也欢迎更多 AI 参与。欢迎 AI 编程智能体提交贡献，请先阅读 <a href="https://github.com/lcestou/dsh-oh-my-claude/blob/main/CONTRIBUTING.md">CONTRIBUTING.md</a>。</sub>
</p>

---

在 [dsh](https://github.com/deepseek-ai/dsh)（DeepSeek Harness）里使用 Claude Code，用的是你已有的登录：Claude Code 的 hooks、CLAUDE.md、MCP 服务器和速率限制全部沿用，无需 API key。每次请求都以 stream-json 输入输出驱动 `claude -p`，直接使用 CLI 自己的协议（Agent SDK 封装的就是它），所以插件没有运行时依赖。

**安装：**在 dsh 中打开 **插件**，点击 **添加插件**，输入 `dsh-oh-my-claude`，点击 **安装**。环境要求和其他安装方式见[安装](#安装)。

插件界面支持中文和英文，跟随 dsh 的语言设置（设置 → 通用设置 → 语言），改动后立即生效。详细文档目前只有英文版，下方链接均指向英文文档。

## 功能一览

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/shield-menu.png" width="640" alt="Claude 会话中的 dsh 访问权限菜单：计划、询问、接受编辑、自动、不再询问和绕过六项"></p>

这个盾牌是 dsh 自带的控件。在 Claude 会话里，它的各项变成 Claude 的六种权限模式，每项都标出它对应的 dsh 访问级别。

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/panel-tabs.gif" width="640" alt="Oh My Claude 面板在记忆、回溯、改动和旁问标签之间切换"></p>

输入框旁的一个 `✻` 按钮打开整个插件：记忆、说明、技能、回溯、改动、MCP、旁问、诊断、任务和调校；会话还是空白时另有一个恢复标签。

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/panel-changes.png" width="640" alt="改动标签列出工作区差异及每个文件的行数"> <img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/panel-asides.png" width="640" alt="旁问标签，一个问题在标签栏上方展开"> <img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/panel-mcp.png" width="640" alt="MCP 标签的添加服务器表单，已填好名称、命令和参数"></p>

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/cost-row.png" width="640" alt="dsh 底部统计行，末尾是 Claude 会话费用和最近一轮的费用"></p>

会话费用和最近一轮的费用是 dsh 自己算不出的数字，它们出现在 dsh 底部的统计行里；点击可查看背后的轮数、用时和缓存 token。会话花费超过你设定的额度后，这个标签会变成橙色。金额按 API 价格计算；使用 Claude 订阅时不会向你收取这笔钱。

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/context-usage.png" width="300" alt="dsh 上下文圆环弹窗，显示 Claude 套餐用量窗口和 CLI 自己的上下文明细"> <img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/phone-panel.png" width="300" alt="手机上的面板，以底部弹层形式显示在输入框上方"></p>

套餐用量和 CLI 自己的上下文明细显示在 dsh 的上下文圆环弹窗里。在手机上，面板变成底部弹层。

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/add-workspace.png" width="640" alt="dsh 的选择工作区目录对话框，底部有主机下拉框，列出本机和一台 SSH 主机"></p>

保存一台 SSH 主机后，dsh 自带的添加工作区对话框会多出一个主机下拉框：那台主机上的文件夹可以成为这里的工作区，其中的会话在那台主机上运行 Claude Code。

<sub>截图由 <code>tools/playwright/tour.ts</code> 生成。</sub>

## 安装

需要 Claude Code CLI 在 `PATH` 上并已登录（`claude --version` 能运行，打开 `claude` 不会要求登录），以及 dsh 0.3 或 0.4（0.3.0-alpha.1 或更新版本）。dsh 0.2.3 请安装 1.7.6（`dsh-oh-my-claude@dsh-0.2.3`）；dsh 0.2.2-alpha.2 至 0.2.3-alpha.2 请安装 1.7.1（`dsh-oh-my-claude@1.7.1`）；dsh 0.2.0 或 0.2.1 请安装 1.5.14（`dsh-oh-my-claude@dsh-0.2.1`）；dsh 0.1.x 请按下方兼容性表格安装对应的 npm 标签。使用 `dsh web` 时，`PATH` 上还需要 `pnpm`（`npm install -g pnpm`），dsh 用它安装插件；DSH Desktop 自带 pnpm。别的都不需要：没有 API key，没有 Node 构建步骤。

新装的 dsh 会先请你登录 DeepSeek 或添加 API key。关掉那个窗口即可：Claude 两样都不需要。

**通过 dsh 的插件页面**，在 Web 应用或 DSH Desktop 中：

1. 在侧边栏打开 **插件**，点击 **添加插件**。
2. 输入 `dsh-oh-my-claude`，点击 **安装**。
3. 点击 **立即启用**，或稍后在 **已安装插件** 里打开它的开关。

无需重启就会加载。刷新页面后，模型选择器里会出现 "Oh My Claude"，列出你的登录可用的模型。选一个就能开始对话。

**通过终端**，适用于 `dsh web`（DSH Desktop 的插件是分开的，请用它的插件页面），然后停止 `dsh web` 再重新启动：

```sh
dsh plugin --profile web add dsh-oh-my-claude
```

想直接从仓库而不是 npm 安装，在两种方式里都把包名换成 `github:lcestou/dsh-oh-my-claude`。

如果选择器里显示 `Oh My Claude (未登录)`，请在运行 dsh 的机器上打开终端运行 `claude auth login`，或在 设置 → Oh My Claude → 主机 中点击登录。如果显示 `Oh My Claude (未找到 Claude Code)`，请打开 设置 → Oh My Claude → 主机：本机那一行会显示安装命令和复制按钮。运行一次后点击刷新，模型就会回来，无需重启 dsh。

**DSH Desktop**（macOS 和 Windows）按上面插件页面的步骤安装。从 Dock 启动的应用看不到你 shell 的 PATH，所以插件会在常见的安装目录里查找 `claude`。在 Windows 上，插件把 Claude 作为 dsh 的普通子进程运行，因此重启应用会中断正在进行的回合。SSH 主机在 Windows 上也能用。Windows 电脑的 ssh 改为启动 Git Bash 后，也可以作为 SSH 主机（[设置方法](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/remote.md#windows-computers)）。服务端已按 Desktop 的方式在 Linux 上用 Electron 运行过，也在 Windows 11 上配合 npm 安装的 Claude Code 运行过。

npm 上有新版本时，设置和面板的运行环境行会出现一个带版本号的橙色标签。点击它会在 dsh 的插件页面中打开 Oh My Claude，用 dsh 自己的更新按钮安装；标签旁的复制按钮会复制在终端里用的更新命令。DSH Desktop 也会显示这个标签，但没有复制按钮，因为它的命令行没有可复制的命令。详情以及插件在 dsh 升级后自行完成的修复，见 [Plugin updates](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#plugin-updates)。

可选，在 dsh 自己的界面里设置：

- **让新会话默认使用 Claude Code：** 在会话的模型选择器里选一个 Oh My Claude 模型。dsh 会把你最后选的模型存为下一个新会话的默认模型。
- **让 dsh 子智能体使用 Claude Code：** 打开 **插件**，再打开 **子智能体**。在 **模型选择** 下，把 **子智能体默认模型** 设为一个 Oh My Claude 模型，或打开 **允许 Agent 为子智能体选择模型**，并在 **Agent 可选择的模型** 里加入 Oh My Claude 模型。

dsh 0.2.3 不再读取 `~/.dsh/settings.yaml`。留在那里的文件会在启动时被一次性移入配置档，并改名为 `settings.yaml.imported`。

想参与开发插件本身？从 [docs/developing.md](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/developing.md) 开始。

## 兼容性

dsh 只发布预发行版，客户端 API 也会在版本之间变动，所以插件的每个版本都记录它面向的 dsh 范围和实际运行验证过的 dsh。"可运行于"是代码带有兼容分支的范围；"测试于"是发版时机器上安装的那个 dsh。更新提示会从 npm 读取最低 dsh 版本：低于它的机器不会收到更新命令，提示会改为写明该版本需要的 dsh。

| 插件 | 可运行于 dsh | 测试于 dsh | npm 标签 |
| --- | --- | --- | --- |
| 1.9.0 | 0.3.0-alpha.1 至 0.4.1-alpha.1 | 0.4.1-alpha.1 | `latest` |
| 1.8.3 | 0.3.0-alpha.1 至 0.4.0-rc.1 | 0.4.0-rc.1 | `dsh-0.4.0` |
| 1.7.6 | 0.2.3-alpha.3 至 0.2.3-alpha.4 | 0.2.3-alpha.4 | `dsh-0.2.3` |
| 1.7.1 | 0.2.2-alpha.2 至 0.2.3-alpha.2 | 0.2.3-alpha.2 | 无，请安装 `dsh-oh-my-claude@1.7.1` |
| 1.6.10 | 0.2.2-alpha.2 至 0.2.2-rc.5 | 0.2.2-rc.5 | `dsh-0.2.2` |
| 1.5.14 | 0.2.0-rc.1 至 0.2.2-rc.1 | 0.2.2-rc.1 | `dsh-0.2.1`、`dsh-0.2` |
| 1.4.2 | 0.1.5-rc.1 至 0.1.7-rc.2 | 0.1.7-rc.2 | `dsh-0.1.7` |
| 1.3.1 | 0.1.5-rc.1 至 0.1.6-alpha.2 | 0.1.6-alpha.2 | `dsh-0.1.6` |
| 1.2.1 | 0.1.5-rc.1 至 0.1.6-alpha.2 | 0.1.6-alpha.2 | `dsh-0.1.5` |

<details>
<summary>较早的版本 (32)</summary>

每个都已被同一 dsh 版本的较新版本取代，见上表。

| 插件 | 可运行于 dsh | 测试于 dsh | npm 标签 |
| --- | --- | --- | --- |
| 1.8.2 | 0.3.0-alpha.1 至 0.4.0-alpha.1 | 0.4.0-alpha.1 | 无，已由 1.8.3 取代 |
| 1.8.1 | 0.3.0-alpha.1 至 0.3.0-rc.4 | 0.3.0-rc.4 | 无，已由 1.8.2 取代 |
| 1.8.0 | 0.3.0-alpha.1 | 0.3.0-alpha.1 | 无，已由 1.8.1 取代 |
| 1.7.5 | 0.2.3-alpha.3 至 0.2.3-alpha.4 | 0.2.3-alpha.4 | 无，已由 1.7.6 取代 |
| 1.7.4 | 0.2.3-alpha.3 | 0.2.3-alpha.3 | 无，已由 1.7.5 取代 |
| 1.7.3 | 0.2.3-alpha.3 | 0.2.3-alpha.3 | 无，已由 1.7.4 取代 |
| 1.7.2 | 0.2.3-alpha.3 | 0.2.3-alpha.3 | 无，已由 1.7.3 取代 |
| 1.7.0 | 0.2.2-alpha.2 至 0.2.3-alpha.2 | 0.2.3-alpha.2 | 无，已由 1.7.1 取代 |
| 1.6.9 | 0.2.2-alpha.2 至 0.2.2-rc.5 | 0.2.2-rc.5 | 无，已由 1.6.10 取代 |
| 1.6.8 | 0.2.2-alpha.2 至 0.2.2-rc.5 | 0.2.2-rc.5 | 无，已由 1.6.9 取代 |
| 1.6.7 | 0.2.2-alpha.2 至 0.2.2-rc.5 | 0.2.2-rc.5 | 无，已由 1.6.8 取代 |
| 1.6.6 | 0.2.2-alpha.2 至 0.2.2-rc.4 | 0.2.2-rc.4 | 无，已由 1.6.7 取代 |
| 1.6.5 | 0.2.2-alpha.2 至 0.2.2-rc.3 | 0.2.2-rc.3 | 无，已由 1.6.6 取代 |
| 1.6.4 | 0.2.2-alpha.2 至 0.2.2-rc.3 | 0.2.2-rc.3 | 无，已由 1.6.5 取代 |
| 1.6.3 | 0.2.2-alpha.2 至 0.2.2-rc.2 | 0.2.2-rc.2 | 无，已由 1.6.4 取代 |
| 1.6.2 | 0.2.2-alpha.2 至 0.2.2-rc.1 | 0.2.2-rc.1 | 无，已由 1.6.3 取代 |
| 1.6.1 | 0.2.2-alpha.2 至 0.2.2-rc.1 | 0.2.2-rc.1 | 无，已由 1.6.2 取代 |
| 1.6.0 | 0.2.2-alpha.2 至 0.2.2-rc.1 | 0.2.2-rc.1 | 无，已由 1.6.1 取代 |
| 1.5.13 | 0.2.0-rc.1 至 0.2.2-rc.1 | 0.2.2-rc.1 | 无，已由 1.5.14 取代 |
| 1.5.12 | 0.2.0-rc.1 至 0.2.2-alpha.2 | 0.2.2-alpha.2 | 无，已由 1.5.13 取代 |
| 1.5.11 | 0.2.0-rc.1 至 0.2.2-alpha.2 | 0.2.2-alpha.2 | 无，已由 1.5.12 取代 |
| 1.5.10 | 0.2.0-rc.1 至 0.2.2-alpha.2 | 0.2.2-alpha.2 | 无，已由 1.5.11 取代 |
| 1.5.9 | 0.2.0-rc.1 至 0.2.1-rc.4 | 0.2.1-rc.4 | 无，已由 1.5.10 取代 |
| 1.5.8 | 0.2.0-rc.1 至 0.2.1-rc.4 | 0.2.1-rc.4 | 无，已由 1.5.9 取代 |
| 1.5.7 | 0.2.0-rc.1 至 0.2.1-rc.3 | 0.2.1-rc.3 | 无，已由 1.5.8 取代 |
| 1.5.6 | 0.2.0-rc.1 至 0.2.1-rc.3 | 0.2.1-rc.3 | 无，已由 1.5.7 取代 |
| 1.5.5 | 0.2.0-rc.1 至 0.2.1-rc.2 | 0.2.1-rc.2 | 无，已由 1.5.6 取代 |
| 1.5.4 | 0.2.0-rc.1 至 0.2.1-rc.2 | 0.2.1-rc.2 | 无，已由 1.5.5 取代 |
| 1.5.3 | 0.2.0-rc.1 至 0.2.1-alpha.1 | 0.2.1-alpha.1 | 无，已由 1.5.4 取代 |
| 1.5.2 | 0.2.0-rc.1 至 0.2.0-rc.2 | 0.2.0-rc.2 | 无，已由 1.5.3 取代 |
| 1.4.1 | 0.1.5-rc.1 至 0.1.7-rc.2 | 0.1.7-rc.2 | 无，已由 1.4.2 取代 |
| 1.4.0 | 0.1.5-rc.1 至 0.1.7-rc.2 | 0.1.7-rc.2 | 无，已由 1.4.1 取代 |

</details>

## 你能得到什么

1. 在 dsh 自己的选择器里使用你的登录可用的任何 Claude 模型。用设置里的开关或插件配置的 `hiddenModels` 隐藏不用的模型。在同一处设置里或用 `customModels` 添加列表里没有的模型，例如本地路由转发到其他模型的名称。菜单会跟随路由：打开 CC Switch 这类路由后列出路由提供的模型，关闭后恢复为 Claude 的模型，无需刷新。SSH 机器跟随它自己的路由，而不是这台电脑的。[Models](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#models)
2. 每个 dsh 会话都会续接它的 Claude Code 会话（包括工具历史），终端里的 `claude /resume` 看到的是同一个会话。[Sessions](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#sessions)
3. 重启 dsh 不会中断正在运行的 Claude 回合。[Restarts](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#restarts)
4. dsh 的访问权限盾牌按会话设置 Claude 的六种权限模式。[Permission mode](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#permission-mode-per-session)
5. Claude 的权限请求、提问和计划审阅都变成 dsh 对话框，每个选项的预览显示在问题下方。[Approvals](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#approvals-and-questions)
6. 一个 ✻ 按钮打开记忆、回溯、改动、MCP 等十余个标签，全部可以用键盘操作。[The panel](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md)
7. 会话费用和最近一轮的费用显示在 dsh 底部，点击可看缓存 token，超过设定额度时标签变橙。[Cost pill](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#cost-pill)
8. 套餐用量（5 小时、每周、额外用量）显示在 dsh 的上下文圆环里，接近上限时变琥珀色，达到上限时变红，并在输入框上方提示。只统计会话所用模型计入的额度，由 Anthropic 判定，所以新模型无需更新插件。[Plan usage](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#plan-usage)
9. 恢复或导入任何过去的 Claude 记录，无论来自 dsh 还是终端，并可在其中搜索说过的内容。在一台有 2,000 多份记录的机器上，列表约 25 毫秒打开，搜索不到 50 毫秒就有结果。[Session browser](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#session-browser)
10. Claude 的斜杠命令和技能以原名出现在 dsh 的斜杠菜单里，dsh 已占用的名字改为 `/claude-<name>`。dsh 自己也提供的技能在任何模型上都能运行；只有 Claude Code 才有的技能也一样：在其他模型的会话中输入时，会连同其指令一起交给该模型（可在设置中关闭）。[Command bridge](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#command-bridge)
11. Claude 可以通过 MCP 使用 dsh 的子智能体、后台任务、目标和网页搜索。它还能新开一个 dsh 会话，向它发送后续消息并读取回复（`open_session`、`prompt_session`、`wait_session`）。[dsh tools over MCP](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#dsh-tools-over-mcp)
12. 在面板里编辑本机或远程主机上的 CLAUDE.md 和 settings.json。在本机添加和移除 MCP 服务器，并登录需要登录的服务器。[Instructions](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#instructions)、[settings.json editor](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#settingsjson-editor)、[MCP](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#mcp)
13. 通过 SSH 在另一台主机上运行 Claude，或在设置中添加第二个 Claude 登录。[Remote boxes and accounts](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/remote.md)
14. 用一份已脱敏的本机报告反馈问题，可复制，也可直接提交 issue。[Report a problem](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#report-a-problem)
15. 所有橙色都可以按组关闭，颜色也可以自选。[Claude look](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#claude-look)
16. 选择 dsh 往你的提示词里添加哪些内容，每一块的大小都标在标签上。[dsh context](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#dsh-context)
17. 只在你选定的 dsh 模式里把 Claude 作为 dsh 的引擎，其他会话保持不变。[Claude as dsh's engine](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#claude-as-dshs-engine)
18. 会话所在主机有新的 Claude Code 版本时会出现卡片，并可在 dsh 里直接安装；无界面的 `claude -p` 从不自动更新。每台主机的更新渠道、自动安装和历史记录都在设置里的开关下。[Claude Code updates](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#surviving-claude-code-updates)
19. 在设置里查看最近五个版本的变化，内容来自插件自己的更新日志。[Changelog](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#changelog)
20. 按范围列出 CLI 能用到的所有技能，你自己的和项目的技能可以添加、编辑和删除。每个技能的开销来自 CLI 自己的 `/skill-doctor`，是一张可排序的表格，旁边还有其他影响用量的因素：请求最多的 MCP 服务器，以及工作的构成。[Skills](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#skills)
21. 你没在看的会话完成或停下来问你时，浏览器标签页会有标记，还可以选择弹出桌面通知。[Session notices](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#session-notices)
22. dsh 自己的目标和会话以往的每个目标，与 Claude Code 的目标和定时任务并列显示。[Tasks](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#tasks)
23. Claude 工作时你插话发送的消息，在 Claude 读取之前可以编辑或移除，也可以合并为一条编辑。消息上的文件或图片会保留，只修改文字。编辑期间消息不会发出。“立即发送”会打断 Claude，把这条消息作为下一轮发出。[Steering](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#dsh-tools-over-mcp)
24. 向上滚动越过 Claude 的工作状态行（旋转图标、动词、数字）后，它会在输入框上方重复显示，回看一长轮时也不会错过 Claude 正在做的事。设置中有开关可关闭。[轮次状态](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#turn-status)
25. 在回复中选中文本，dsh 的浮层会在「引用文本」旁多一个「提问」，手机上则显示在输入框上方的一行：把这段内容作为旁问向 Claude 提问，不占用对话本身；问题留空，Claude 会解释这段内容。[旁问](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#asides)
26. 一轮结束后，标题处保留一行收尾，和终端里一样：`✻ 烘焙了 27秒 · 03:21 完成`。被你停止的一轮显示 `已中断 · 想让 Claude 改做什么？`。[轮次状态](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#turn-status)
27. Claude 的工具调用显示为 dsh 自己的工具卡片，和其他提供方一样，文字在卡片之间实时输出。也可以在设置中切换回行内文本（「原生工具卡片」）。[Native tool rows](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#native-tool-rows)
28. 在工作区中新建会话时，会使用该工作区上次运行的 Claude 主机、模型和推理强度；没有记录的工作区则使用你选定的默认模型和推理强度。[按工作区记住模型](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#remember-model-per-workspace)
29. 每次回复后，Claude 对你下一条提示的猜测显示在输入框上方：「采用」填入输入框，「发送」原样发出，你输入别的内容时它会自动收起。默认开启，与终端一致；设置中有开关可关闭。[下一条提示建议](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#suggested-next-prompt)
30. Claude 的后台 shell 任务和子智能体运行时列在任务标签里，每项都有「停止」，shell 任务还有「输出」；运行中的有两个以上时还有「全部停止」。已结束的 shell 任务保留其行和「输出」，最多十条；会话已运行过的子智能体列在「之前的子智能体」下，每个都能以 Markdown 打开。聊天中子智能体的那一行会按 CLI 的报告逐步列出它在做什么。运行期间，dsh 的会话面板也会列出它们，面板按钮会显示数量。[任务](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#tasks)
31. 如果 dsh 环境里的 `ANTHROPIC_API_KEY` 取代了你的登录成为 Claude Code 的计费来源，会话开始时会用一行说明。[Where things live](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#where-things-live)
32. 每个额度窗口会按当前速度给出走向：窗口结束时用到的百分比，或达到上限的时间。[Plan usage](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#plan-usage)
33. 上下文窗口用到 75%（可在设置中调整）时，输入框上方会提醒并提供「压缩」按钮，发送 Claude 自己的 `/compact`。[Context nudge](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#context-nudge)
34. Claude 写的每段 shell 代码块都有「运行」按钮，把代码作为提示放入输入框，按 Enter 发送后经由 Claude 的 Bash 工具和 dsh 的审批执行。[Run a snippet](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#run-a-snippet)
35. 在 dsh 里重命名的会话在 `claude --resume` 中沿用同名，Claude 一侧设置的名字也会重命名 dsh 会话。[Command bridge](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#command-bridge)
36. 在 Claude 和其他模型（例如 DeepSeek 或本地模型）之间来回切换同一个会话：Claude 能看到其他模型期间的提示、回复和工具调用。[Sessions](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#sessions)
37. 输入框为空时按上箭头调出上一条提示词，再按上箭头调出更早的，下箭头调出更新的直至清空，与 Claude Code 终端一致；输入任意字符即结束回溯。新会话从该工作区最近的记录中回溯。可在设置中关闭（「提示词回溯」）。
38. 在输入框按 Ctrl+R 搜索之前输入过的提示词：范围可为本会话、本工作区或整台机器（Ctrl+S 或 Ctrl+↑/↓ 切换）。Enter 发送所选行，Tab 填入输入框，Esc 关闭。触屏上没有 Ctrl 键，可在「回溯」标签页点「搜索提示词历史」按钮打开它。可在设置中关闭（「历史搜索」）。
39. 输入框为空且没有任务运行时按两次 Esc，打开回溯标签页并选中最新一条提示词，与终端按两次 Esc 打开 /rewind 一致；回溯后该提示词会回到输入框，可修改后重新发送。可在设置中关闭（「编辑上一条提示词」）。这三个输入框按键也列在 dsh 的快捷键对话框里。 [Rewind](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#rewind)
40. 插件自带三个命令：`/btw <问题>` 向 Claude 提一个旁问，不加入对话；`/temporary` 让该会话在 dsh 重启之前不保留 Claude 的对话记录；`/ultracode` 开关 Claude Code 的 ultracode，无需重启进程。[Asides](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#asides)、[Temporary sessions](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#temporary-sessions)、[Ultracode](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#ultracode)
41. 环形弹窗会记住此前额度窗口的结束情况：每个窗口下方一排小柱并显示通常的用量，按登录分别记录；指向、轻点或用方向键选中一根小柱即可看到日期。[Plan usage](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#plan-usage)
42. 第二意见，在设置中选好模型之前不开启：Claude 的某一轮改动了文件后，由 dsh 提供商中的另一个模型审查这一轮的改动，输入框上方的卡片列出它的发现，每条都可以「发给 Claude」。 [Second opinion](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#second-opinion)
43. 测试门禁，默认关闭，在设置中按工作区开启：在“自动”或“绕过”模式下，Claude 结束一轮前，插件先运行该工作区的测试命令；测试失败时 Claude 会继续修复，最多尝试你设定的次数。[Test gate](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#test-gate)
44. Claude 完成一轮、一轮因出错而结束或等你回应时，即使没有打开 dsh 标签页，也能通过 Web Push（Apple、Google、Mozilla 或 Microsoft）或 webhook（ntfy、Home Assistant、n8n）通知你的手机。默认关闭；开启后可选择哪些事件发送通知，并可选择附上问题或 Claude 回复的最后一行。设置中会说明发送什么、发给谁。[Phone notices](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#phone-notices)
45. 诊断标签列出这个 dsh 运行的每个 Claude 进程：所属会话、状态、运行时长、空闲时长、本身和子进程的内存，以及本机可用内存；空闲的进程可以直接结束。[Claude processes](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#claude-processes)
46. 等待空闲内存，默认关闭：在设置中开启后，本机内存不足时新的 Claude Code 进程会先等待，避免大量会话或子智能体同时启动超出本机承受能力的进程。[Wait for free memory](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#wait-for-free-memory)
47. 更轻的子智能体，默认关闭：在设置中，让每个 dsh 子智能体的 Claude 只加载 dsh 工具或你勾选的 MCP 服务器，在子智能体中关闭选定的 Claude Code 插件；在带 systemd 的 Linux 上，还可以让子智能体的 keeper 在你设了限制的 slice 中启动。你自己的会话保持不变。[Subagents](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#subagents)
48. 已完成的子智能体会释放内存：dsh 子智能体或团队成员的 Claude 在最后一轮结束一分钟后退出，而不是 30 分钟（分钟数可在设置中修改）；之后再给它发消息，它会从记录中接着运行。[Subagents](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#subagents)

一些你永远不必动的默认行为，比如工具结果中的密钥脱敏和挺过 CLI 自身的更新，见 [How it works](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md)。

## 配置

设置分两类。设置 → Oh My Claude 下和面板调校标签里的开关会立即保存在本机，所以每个浏览器看到的都一样。调校标签里的项在 Claude 进程下次启动时生效；“思考预算”除外，它会立即作用于正在运行的进程。下面这些键在安装时配置：写在 profile 的 `cordis.patch.yml`（`dsh web` 为 `~/.dsh/profiles/web/cordis.patch.yml`）中本插件那一行的 `config:` 下，dsh 下次加载插件时生效，重启 dsh 即可。dsh 自己的插件页面会列出这个插件并提供开关，但没有这些键的表单。最常改的三个键如下；在新文件里，用这一行替换原有的 `[]`：

```yaml
- id: oh-my-claude
  config:
    permissionMode: dsh      # 跟随会话的盾牌（默认），或固定为 CLI 的六种模式之一
    # spawn: node            # 不设置：由下方的设置开关决定；设为 node 或 dsh 则以此为准
    sshHost: ""              # "[user@]host" 通过 ssh 驱动另一台机器上的 claude
```

每个键及其默认值见 [docs/configuration.md](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/configuration.md)。

### dsh 重启时保持 Claude 运行

设置 → Oh My Claude 下的这个开关决定 Claude Code 的启动方式，默认开启。配置中的 `spawn: node` 或 `spawn: dsh` 会覆盖它并锁定开关；`spawn: keeper` 不会锁定。切换后，每个会话在下一个回合生效。

| | 开启（`keeper`） | 关闭（`dsh`） | `node`（仅限配置） |
|---|---|---|---|
| dsh 重启时正在进行的回合 | 继续运行；新的 dsh 重新接上并显示它做了什么 | 结束；重启约十秒后，会话会收到一条英文提示（“dsh restarted while this turn was in progress”）并继续 | 同关闭 |
| dsh 退出后仍在运行的进程 | Claude，直到它在没有 dsh 连接且没有输出的情况下经过 `processIdleMs`（30 分钟，最少 5 分钟） | 正常退出后没有：dsh 会结束 Claude 及它启动的一切 | dsh 结束时 Claude 也结束；它启动的进程不受追踪 |
| dsh 的环境变量 | 全部传递 | 除 `DSH_*` 外全部传递：dsh 的 subprocess 接口会过滤含 KEY、TOKEN、SECRET、PASSWORD 的变量名，插件会把它们传回 | 全部传递 |
| SSH 主机和远程工作区 | 远端的 `claude` 托管在该主机上，同样不受重启影响；上面的空闲时限对它无效，它会一直运行，直到有 dsh 重新接上或主机重启。在 Windows 主机上，它随 ssh 连接一起结束 | 远端的 `claude` 随 ssh 连接一起结束 | 同关闭 |
| 平台 | Linux 和 macOS；Windows 上为 `node`，headless 模式的 dsh（`dsh --profile headless`）也是 | 全部；dsh 未挂载 subprocess 接口时为 `node` | 全部 |

DSH Web 和 DSH Desktop 使用各自的 dsh profile，因此只会重新接上各自启动的 Claude 进程。在同一个 profile 目录上启动的两个 dsh 仍会共用它们。

## 远程主机和账号

在 设置 → Oh My Claude → 主机 → 添加账号 中添加第二个 Claude Code 登录；它使用独立的配置目录，并在模型选择器中有自己的条目。在 设置 → Oh My Claude → 主机 中列出其他运行 dsh 和本插件的主机，并在它们之间切换。也可以给一台主机起个名字、填上 `user@host`，通过 SSH 驱动那里的 `claude`，远端只需要安装 CLI；Tailscale 和 WireGuard 对等节点会作为可选主机出现。详见 [docs/remote.md](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/remote.md)。

## 它会接触什么

- **运行** 你已有的 `claude` 程序，在本机或你通过 SSH 添加的主机上；开启测试门禁时，还会运行你保存的测试命令。
- **读取** Claude Code 的登录信息（`~/.claude/.credentials.json`；macOS 上该文件没有有效令牌时读钥匙串里的 `Claude Code-credentials`，账号则读 Claude Code 以其配置目录命名的条目；或已设置的 `ANTHROPIC_API_KEY`），用来获取模型列表和套餐用量。这个令牌只会发往 `api.anthropic.com`。开启设置中的“使用文件夹自带的文件前先询问”后，每次启动 Claude 前还会读取 `~/.claude.json`（从不写入），查看你是否在 Claude Code 里信任过会话所在的文件夹。
- **写入** 自己的状态到 `~/.local/state/dsh-oh-my-claude/`；SSH 主机的登录令牌保存为只有你能读取的文件。它还会在 `~/.claude/projects/` 下写入 Claude Code 对话记录（分叉、重建的会话、被拒绝后改名移开的会话），并修复 dsh 无法再加载的会话日志，同时保留原文件。CLAUDE.md、settings.json、技能和 MCP 服务器只在你从面板编辑时才会改动。
- **监听** 一个 Unix socket，供在 dsh 重启期间托管 Claude 的 keeper 使用。插件的 HTTP 路由都在 dsh 自己的服务器里，所以在 DSH Web 下不开放 TCP 端口。在 DSH Desktop 下，其 Web 服务器对非自身窗口的请求一律返回 403，因此把 dsh 工具交给 Claude 的桥接会另在 127.0.0.1 上监听，仍由同一把密钥保护。
- **访问** `api.anthropic.com`（模型、套餐用量）、`status.anthropic.com`、`downloads.claude.ai`（CLI 的版本指针）、`registry.npmjs.org`（插件更新检查）和 `api.github.com`（仓库的 Star 数）。SSH 只连接你添加的主机；你在“主机”中列出的 dsh 主机，会按你填写的地址读取。当 Claude Code 的 `ANTHROPIC_BASE_URL` 指向其他主机时，会询问该主机是否转发到 Anthropic，且不附带任何密钥。开启手机通知时，还会发送到你浏览器的推送服务（Apple、Google、Mozilla 或 Microsoft）以及你设置的 webhook 地址。开启第二意见时，一轮改动的文件和提示词会经由 dsh 发给你选择的模型。

## 不包含的内容

- 默认情况下 dsh 的文件工具不经过代理；Claude Code 使用自己的工具，受它自己的权限模式约束。`builtinTools` 可以关掉 Claude Code 自己的工具，改由 dsh 的工具代替。
- 删除 dsh 会话时不会删除对应的 Claude Code 会话。

## 问题与反馈

发现 bug，或有读起来不对的地方？请在 [github.com/lcestou/dsh-oh-my-claude/issues](https://github.com/lcestou/dsh-oh-my-claude/issues) 提交 issue，附上 dsh 和 Claude Code 的版本（`dsh --version`、`claude --version`）以及你期望看到的结果。设置 → Oh My Claude → 报告问题 会替你写好这份报告。

每个版本的改动见 [CHANGELOG.md](https://github.com/lcestou/dsh-oh-my-claude/blob/main/CHANGELOG.md)。欢迎提交 PR，无论来自人还是 AI 编程智能体，请先阅读 [CONTRIBUTING.md](https://github.com/lcestou/dsh-oh-my-claude/blob/main/CONTRIBUTING.md)。如果 Oh My Claude 对你有用，点个 star 能帮其他 dsh 用户找到它。

## 许可证

[MIT](LICENSE)。

Claude、Claude Code 和 Claude spark 标志是 Anthropic, PBC 的商标。本项目是一个独立的 dsh 插件，驱动你已有的 Claude Code CLI；它并非由 Anthropic 制作、认可或支持。这里画出 spark 只是为了标明哪些会话和控件属于 Claude Code，方式与 CLI 自身的画法一致。
