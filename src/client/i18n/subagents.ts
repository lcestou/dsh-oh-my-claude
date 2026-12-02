// Strings for Settings → Oh My Claude → Subagents (src/client/subagent-limits.tsx).

/** English. */
export const en = {
  "subagents.title": "Subagents",
  "subagents.desc":
    "Make each subagent's Claude lighter. Every subagent starts its own copy of your MCP servers and plugins, so a session that fans out multiplies their memory. Your own sessions are not affected.",
  "subagents.mcpLegend": "MCP servers for subagents",
  "subagents.mcpAll": "All",
  "subagents.mcpAllDesc": "Whatever your Claude Code settings load.",
  "subagents.mcpDsh": "Only dsh's tools",
  "subagents.mcpDshDesc": "Only the plugin's own dsh server, which carries dsh's tools.",
  "subagents.mcpChoose": "Choose…",
  "subagents.mcpChooseDesc": "dsh's tools plus the servers you tick below.",
  "subagents.serversLegend": "Servers subagents load",
  "subagents.serversEmpty": "No MCP servers are configured on this box.",
  "subagents.serverMissing": "not found on this box",
  "subagents.scopeUser": "user",
  "subagents.scopeLocal": "local",
  "subagents.scopeProject": "project",
  "subagents.mcpPluginNote":
    "Claude Code cannot keep a plugin's MCP server by name, so plugins that ship one are switched off in subagents while this is not All.",
  "subagents.pluginsLegend": "Plugins off in subagents",
  "subagents.pluginsNote":
    "Each subagent starts its own copy of a plugin's servers. Tick a plugin to switch it off in subagents, with its servers, hooks and skills.",
  "subagents.pluginsEmpty": "No Claude Code plugins are installed.",
  "subagents.pluginMcp": "MCP server",
  "subagents.sliceLabel": "systemd slice for subagent keepers",
  "subagents.sliceDesc":
    "Starts each subagent's Claude in this systemd user slice. The limits come from a slice unit you create yourself; the plugin does not create it. Leave empty for none.",
  "subagents.sliceExample":
    "Example: save this as ~/.config/systemd/user/agents.slice, run systemctl --user daemon-reload, then type agents.slice here.",
  "subagents.sliceInvalid": "A slice name ends in .slice and has no spaces, such as agents.slice.",
  "subagents.listFailed":
    "Could not read the servers and plugins on this box. Reopen Settings to try again.",
  "subagents.applies": "Changes apply to subagents started from now on.",
  "subagents.lead": "Which MCP servers and plugins each subagent's Claude loads",
  "subagents.summaryOff": "no limits",
  "subagents.summaryServers": "MCP: dsh + {count}",
  "subagents.summaryPlugins": "plugins off: {count}",
  "subagents.sliceExampleShow": "Example slice unit",
} as const;

/** Chinese. */
export const zh = {
  "subagents.title": "子智能体",
  "subagents.desc":
    "让每个子智能体的 Claude 更轻。每个子智能体都会启动一份你的 MCP 服务器和插件，所以会话一旦分出多个子智能体，内存也成倍增加。你自己的会话不受影响。",
  "subagents.mcpLegend": "子智能体的 MCP 服务器",
  "subagents.mcpAll": "全部",
  "subagents.mcpAllDesc": "按你的 Claude Code 设置加载。",
  "subagents.mcpDsh": "仅 dsh 工具",
  "subagents.mcpDshDesc": "只加载插件自己的 dsh 服务器，dsh 的工具都在其中。",
  "subagents.mcpChoose": "自选…",
  "subagents.mcpChooseDesc": "dsh 工具，加上你在下面勾选的服务器。",
  "subagents.serversLegend": "子智能体加载的服务器",
  "subagents.serversEmpty": "这台机器上没有配置 MCP 服务器。",
  "subagents.serverMissing": "这台机器上找不到",
  "subagents.scopeUser": "用户",
  "subagents.scopeLocal": "本地",
  "subagents.scopeProject": "项目",
  "subagents.mcpPluginNote":
    "Claude Code 无法按名称保留插件自带的 MCP 服务器，所以只要这里不是“全部”，带 MCP 服务器的插件在子智能体中都会关闭。",
  "subagents.pluginsLegend": "子智能体中关闭的插件",
  "subagents.pluginsNote":
    "每个子智能体都会启动一份插件的服务器。勾选一个插件，就会在子智能体中关闭它，连同它的服务器、钩子和技能。",
  "subagents.pluginsEmpty": "没有安装 Claude Code 插件。",
  "subagents.pluginMcp": "MCP 服务器",
  "subagents.sliceLabel": "子智能体 keeper 的 systemd slice",
  "subagents.sliceDesc":
    "让每个子智能体的 Claude 在这个 systemd 用户 slice 中启动。限制来自你自己创建的 slice 单元，插件不会创建它。留空表示不使用。",
  "subagents.sliceExample":
    "示例：把下面的内容保存为 ~/.config/systemd/user/agents.slice，运行 systemctl --user daemon-reload，然后在这里填写 agents.slice。",
  "subagents.sliceInvalid": "slice 名称以 .slice 结尾且不含空格，例如 agents.slice。",
  "subagents.listFailed": "无法读取这台机器上的服务器和插件。请重新打开设置再试。",
  "subagents.applies": "更改只对之后启动的子智能体生效。",
  "subagents.lead": "每个子智能体的 Claude 加载哪些 MCP 服务器和插件",
  "subagents.summaryOff": "未限制",
  "subagents.summaryServers": "MCP：dsh + {count}",
  "subagents.summaryPlugins": "已关闭插件：{count}",
  "subagents.sliceExampleShow": "slice 单元示例",
} as const;
