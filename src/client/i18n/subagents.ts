// Strings for Settings → Oh My Claude → Lighter subagents (src/client/subagent-limits.tsx).

/** English. */
export const en = {
  "subagents.idleTitle": "Finished subagents",
  "subagents.idleDesc":
    "How long a subagent's Claude keeps running after its last turn. Each one holds its own Claude Code and its own copy of your MCP servers, often a few hundred MB, so a short wait gives a finished swarm's memory back. Messaged later, it picks up again from its transcript in a few seconds. Your own sessions are not affected.",
  "subagents.idleLabel": "Minutes",
  "subagents.title": "Lighter subagents",
  "subagents.desc":
    "Make each subagent's Claude lighter. Every subagent starts its own copy of your MCP servers and plugins, so a session that fans out multiplies their memory. Your own sessions are not affected.",
  "subagents.mcpLegend": "MCP servers",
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
    "Plugins that ship their own MCP server are switched off in subagents too.",
  "subagents.pluginsLegend": "Plugins off in subagents",
  "subagents.pluginsNote":
    "A ticked plugin loads nothing in subagents: no servers, hooks or skills.",
  "subagents.pluginsEmpty": "No Claude Code plugins are installed.",
  "subagents.pluginMcp": "MCP server",
  "subagents.sliceLabel": "systemd slice",
  "subagents.sliceDesc":
    "Subagent keepers start in this user slice, so the limits you give it cap them. You create the slice; empty for none.",
  "subagents.sliceExample":
    "Example: save this as ~/.config/systemd/user/agents.slice, run systemctl --user daemon-reload, then type agents.slice here.",
  "subagents.sliceInvalid": "A slice name ends in .slice and has no spaces, such as agents.slice.",
  "subagents.listFailed":
    "Could not read the servers and plugins on this box. Reopen Settings to try again.",
  "subagents.applies": "Changes apply to subagents started from now on.",
  "subagents.sliceExampleShow": "Example slice unit",
} as const;

/** Chinese. */
export const zh = {
  "subagents.idleTitle": "已完成的子智能体",
  "subagents.idleDesc":
    "子智能体最后一轮结束后，它的 Claude 还保持运行多久。每个都有自己的 Claude Code 和一份你的 MCP 服务器，常常占用几百 MB，等待时间短，一批完成的子智能体就能尽快释放内存。之后再给它发消息，它会在几秒内从记录中接着运行。你自己的会话不受影响。",
  "subagents.idleLabel": "分钟",
  "subagents.title": "更轻的子智能体",
  "subagents.desc":
    "让每个子智能体的 Claude 更轻。每个子智能体都会启动一份你的 MCP 服务器和插件，所以会话一旦分出多个子智能体，内存也成倍增加。你自己的会话不受影响。",
  "subagents.mcpLegend": "MCP 服务器",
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
  "subagents.mcpPluginNote": "自带 MCP 服务器的插件在子智能体中也会关闭。",
  "subagents.pluginsLegend": "子智能体中关闭的插件",
  "subagents.pluginsNote": "勾选的插件在子智能体中不加载任何内容：没有服务器、钩子或技能。",
  "subagents.pluginsEmpty": "没有安装 Claude Code 插件。",
  "subagents.pluginMcp": "MCP 服务器",
  "subagents.sliceLabel": "systemd slice",
  "subagents.sliceDesc":
    "子智能体的 keeper 在这个用户 slice 中启动，你给它设的限制会约束它们。slice 由你创建；留空表示不使用。",
  "subagents.sliceExample":
    "示例：把下面的内容保存为 ~/.config/systemd/user/agents.slice，运行 systemctl --user daemon-reload，然后在这里填写 agents.slice。",
  "subagents.sliceInvalid": "slice 名称以 .slice 结尾且不含空格，例如 agents.slice。",
  "subagents.listFailed": "无法读取这台机器上的服务器和插件。请重新打开设置再试。",
  "subagents.applies": "更改只对之后启动的子智能体生效。",
  "subagents.sliceExampleShow": "slice 单元示例",
} as const;
