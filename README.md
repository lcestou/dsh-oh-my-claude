<h1 align="center"><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/spark.svg" alt="" width="22" height="22"> Oh My Claude</h1>

<p align="center">
  English | <a href="README.zh.md">中文</a>
</p>

<p align="center">
  <strong>Claude Code, native inside dsh</strong>
</p>

<p align="center">
  <em>Drive your logged-in Claude Code CLI as a first-class provider in dsh, the DeepSeek Harness. It uses the Claude login you already have (a Pro or Max subscription works), with no API key, no extra services and no runtime dependencies.</em>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-oh-my-claude"><img src="https://img.shields.io/npm/v/dsh-oh-my-claude?style=flat&color=cb3837&logo=npm" alt="npm version" /></a>
  <img src="https://img.shields.io/badge/host-dsh-6c5ce7?style=flat" alt="dsh" />
  <img src="https://img.shields.io/badge/drives-Claude%20Code%20CLI-d97757?style=flat" alt="Claude Code CLI" />
  <img src="https://img.shields.io/badge/language-TypeScript-3178c6?style=flat&logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/build-Bun-f472b6?style=flat&logo=bun" alt="Bun" />
  <img src="https://img.shields.io/badge/runtime%20deps-zero-45cfa0?style=flat" alt="Zero runtime dependencies" />
</p>

<p align="center">
  <sub>Built with AI assistance, and open to more. Contributions from AI coding agents are welcome; start with <a href="https://github.com/lcestou/dsh-oh-my-claude/blob/main/CONTRIBUTING.md">CONTRIBUTING.md</a>.</sub>
</p>

---

Use Claude Code inside [dsh](https://github.com/deepseek-ai/dsh), the DeepSeek Harness, on the login you already have: Claude Code's hooks, CLAUDE.md files, MCP servers and rate limits all carry over, and no API key is needed. Every request drives `claude -p` with stream-json in and out, in the CLI's own protocol (the one the Agent SDK wraps), so the plugin has no runtime dependencies.

**Install:** in dsh, open **Plugins**, press **Add plugin**, enter `dsh-oh-my-claude` and press **Install**. Requirements and the other ways are under [Install](#install).

## Tour

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/shield-menu.png" width="640" alt="dsh's access shield in a Claude session: Plan, Ask, Accept edits, Auto, Don't ask and Bypass rows with dsh's own icons"></p>

The shield is dsh's own control. In a Claude session its rows become Claude's six permission modes, each labelled with the dsh access level it sets underneath.

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/panel-tabs.gif" width="640" alt="the Oh My Claude panel switching between its Memory, Rewind, Changes and Asides tabs"></p>

One `✻` button beside the composer opens the whole plugin: Memory, Instructions, Skills, Rewind, Changes, MCP, Asides, Diagnostics, Tasks and Tune, plus a Restore tab while the session is still blank.

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/panel-changes.png" width="640" alt="the Changes tab listing the working tree diff with per-file line counts"> <img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/panel-asides.png" width="640" alt="the Asides tab with a side question expanded above the tab strip"> <img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/panel-mcp.png" width="640" alt="the MCP tab's add-server form, filled with a server name, command and argument list"></p>

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/cost-row.png" width="640" alt="dsh's footer stats row ending with the Claude session's cost and the last turn's"></p>

The session's cost and the last turn's, which dsh cannot compute, join dsh's footer stats row; a click shows the turns, times and cached tokens behind them. The pill turns orange once a session passes the spend line you set. The dollar figures are what the turns would cost at API rates; on a Claude subscription you are not billed them.

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/context-usage.png" width="300" alt="dsh's context ring popover with Claude plan windows and the CLI's own context breakdown"> <img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/phone-panel.png" width="300" alt="the panel as a phone sheet above the composer"></p>

Plan usage and the CLI's own context breakdown live in dsh's context ring popover. On a phone the panel becomes a sheet.

<p><img src="https://raw.githubusercontent.com/lcestou/dsh-oh-my-claude/main/docs/media/add-workspace.png" width="640" alt="dsh's Select Workspace Directory dialog with a box dropdown in its footer listing This box and an ssh box"></p>

Once an SSH box is saved, dsh's own Add workspace dialog gains a box dropdown: a folder on that box becomes a workspace here, and the session in it runs Claude Code there.

<sub>Shots by <code>tools/playwright/tour.ts</code>.</sub>

## Install

You need the Claude Code CLI on `PATH` and logged in (`claude --version` works, `claude` opens without asking you to sign in), and dsh 0.3 or 0.4 (0.3.0-alpha.1 or newer). On dsh 0.2.3, install 1.7.6 (`dsh-oh-my-claude@dsh-0.2.3`); on dsh 0.2.2-alpha.2 through 0.2.3-alpha.2, install 1.7.1 (`dsh-oh-my-claude@1.7.1`); on dsh 0.2.0 or 0.2.1, install 1.5.14 (`dsh-oh-my-claude@dsh-0.2.1`); on dsh 0.1.x, install the npm tag for your line from the Compatibility table below. For `dsh web` you also need `pnpm` on `PATH` (`npm install -g pnpm`), which dsh uses to install plugins; DSH Desktop brings its own. Nothing else: no API key, no Node build step.

A new dsh first asks you to sign in to DeepSeek or add an API key. Close that window: Claude needs neither.

**From dsh's Plugins page**, in the web app or DSH Desktop:

1. Open **Plugins** in the sidebar and press **Add plugin**.
2. Enter `dsh-oh-my-claude` and press **Install**.
3. Press **Enable now**, or turn on its switch later under **Installed plugins**.

It loads without a restart. Reload the page and "Oh My Claude" appears in the model picker with the models your login can use. Pick one and chat.

**From a terminal**, for `dsh web` (DSH Desktop keeps its own plugins, so use its Plugins page), then stop `dsh web` and start it again:

```sh
dsh plugin --profile web add dsh-oh-my-claude
```

To install straight from the repository instead of npm, use `github:lcestou/dsh-oh-my-claude` as the package name in either route.

The plugin speaks English and Chinese and follows dsh's own language setting (Settings → General → Language), switching as soon as you change it.

If the picker lists it as `Oh My Claude (not logged in)`, run `claude auth login` in a terminal on the box that runs dsh, or press Log in under Settings → Oh My Claude → Boxes. If it lists `Oh My Claude (Claude Code not found)`, open Settings → Oh My Claude → Boxes: the row for this box shows the install command with a Copy button. Run it once, press Refresh, and the models come back without restarting dsh.

**DSH Desktop** (macOS and Windows) uses the Plugins page steps above. The plugin looks for `claude` in the usual install folders, since an app started from the Dock does not see your shell's PATH. On Windows it runs Claude as a plain child of dsh, so restarting the app ends a running turn. SSH boxes work from Windows too. A Windows PC can be an SSH box once its ssh starts Git Bash ([how](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/remote.md#windows-computers)). The server half has run under Electron on Linux the way Desktop runs it, and on Windows 11 with Claude Code installed from npm.

When a newer version is on npm, an orange pill with the version number appears in Settings and on the panel's Runtime line. A click opens Oh My Claude on dsh's Plugins page, where dsh's own Update button installs it; the copy button beside the pill puts the update command on the clipboard for a terminal. DSH Desktop gets the pill too, without the copy button, since its CLI has no command to copy. Details, and the repairs the plugin makes on its own after a dsh upgrade, are under [Plugin updates](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#plugin-updates).

Optional, in dsh's own screens:

- **Claude Code as the default for new sessions:** pick an Oh My Claude model in a session's model picker. dsh saves the model you pick last as the default for the next new session.
- **dsh subagents on Claude Code:** open **Plugins**, then **Subagent**. Under **Model selection**, set **Default Subagent model** to an Oh My Claude model, or turn on **Allow agents to choose models for Subagents** and add Oh My Claude models under **Models agents may choose**.

dsh 0.2.3 no longer reads `~/.dsh/settings.yaml`. A file left there is moved into the profile once at start and renamed `settings.yaml.imported`.

Working on the plugin itself? Start at [docs/developing.md](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/developing.md).

## Compatibility

dsh ships prereleases only and moves client APIs between them, so every release of the plugin records the dsh line it was written for and the dsh it was driven on. "Runs on" is the range the code carries branches for; "tested on" is the dsh installed on the box when the release was cut. The update pill reads the floor off the registry: a box whose dsh is below it is never offered the update command, and the pill names the dsh that release needs instead.

| Plugin | Runs on dsh | Tested on dsh | npm tag |
| --- | --- | --- | --- |
| 1.9.0 | 0.3.0-alpha.1 through 0.4.1-alpha.1 | 0.4.1-alpha.1 | `latest` |
| 1.8.3 | 0.3.0-alpha.1 through 0.4.0-rc.1 | 0.4.0-rc.1 | `dsh-0.4.0` |
| 1.7.6 | 0.2.3-alpha.3 through 0.2.3-alpha.4 | 0.2.3-alpha.4 | `dsh-0.2.3` |
| 1.7.1 | 0.2.2-alpha.2 through 0.2.3-alpha.2 | 0.2.3-alpha.2 | none, install `dsh-oh-my-claude@1.7.1` |
| 1.6.10 | 0.2.2-alpha.2 through 0.2.2-rc.5 | 0.2.2-rc.5 | `dsh-0.2.2` |
| 1.5.14 | 0.2.0-rc.1 through 0.2.2-rc.1 | 0.2.2-rc.1 | `dsh-0.2.1`, `dsh-0.2` |
| 1.4.2 | 0.1.5-rc.1 through 0.1.7-rc.2 | 0.1.7-rc.2 | `dsh-0.1.7` |
| 1.3.1 | 0.1.5-rc.1 through 0.1.6-alpha.2 | 0.1.6-alpha.2 | `dsh-0.1.6` |
| 1.2.1 | 0.1.5-rc.1 through 0.1.6-alpha.2 | 0.1.6-alpha.2 | `dsh-0.1.5` |

<details>
<summary>Older releases (32)</summary>

Each was replaced by a newer release for the same dsh, in the table above.

| Plugin | Runs on dsh | Tested on dsh | npm tag |
| --- | --- | --- | --- |
| 1.8.2 | 0.3.0-alpha.1 through 0.4.0-alpha.1 | 0.4.0-alpha.1 | none, superseded by 1.8.3 |
| 1.8.1 | 0.3.0-alpha.1 through 0.3.0-rc.4 | 0.3.0-rc.4 | none, superseded by 1.8.2 |
| 1.8.0 | 0.3.0-alpha.1 | 0.3.0-alpha.1 | none, superseded by 1.8.1 |
| 1.7.5 | 0.2.3-alpha.3 through 0.2.3-alpha.4 | 0.2.3-alpha.4 | none, superseded by 1.7.6 |
| 1.7.4 | 0.2.3-alpha.3 | 0.2.3-alpha.3 | none, superseded by 1.7.5 |
| 1.7.3 | 0.2.3-alpha.3 | 0.2.3-alpha.3 | none, superseded by 1.7.4 |
| 1.7.2 | 0.2.3-alpha.3 | 0.2.3-alpha.3 | none, superseded by 1.7.3 |
| 1.7.0 | 0.2.2-alpha.2 through 0.2.3-alpha.2 | 0.2.3-alpha.2 | none, superseded by 1.7.1 |
| 1.6.9 | 0.2.2-alpha.2 through 0.2.2-rc.5 | 0.2.2-rc.5 | none, superseded by 1.6.10 |
| 1.6.8 | 0.2.2-alpha.2 through 0.2.2-rc.5 | 0.2.2-rc.5 | none, superseded by 1.6.9 |
| 1.6.7 | 0.2.2-alpha.2 through 0.2.2-rc.5 | 0.2.2-rc.5 | none, superseded by 1.6.8 |
| 1.6.6 | 0.2.2-alpha.2 through 0.2.2-rc.4 | 0.2.2-rc.4 | none, superseded by 1.6.7 |
| 1.6.5 | 0.2.2-alpha.2 through 0.2.2-rc.3 | 0.2.2-rc.3 | none, superseded by 1.6.6 |
| 1.6.4 | 0.2.2-alpha.2 through 0.2.2-rc.3 | 0.2.2-rc.3 | none, superseded by 1.6.5 |
| 1.6.3 | 0.2.2-alpha.2 through 0.2.2-rc.2 | 0.2.2-rc.2 | none, superseded by 1.6.4 |
| 1.6.2 | 0.2.2-alpha.2 through 0.2.2-rc.1 | 0.2.2-rc.1 | none, superseded by 1.6.3 |
| 1.6.1 | 0.2.2-alpha.2 through 0.2.2-rc.1 | 0.2.2-rc.1 | none, superseded by 1.6.2 |
| 1.6.0 | 0.2.2-alpha.2 through 0.2.2-rc.1 | 0.2.2-rc.1 | none, superseded by 1.6.1 |
| 1.5.13 | 0.2.0-rc.1 through 0.2.2-rc.1 | 0.2.2-rc.1 | none, superseded by 1.5.14 |
| 1.5.12 | 0.2.0-rc.1 through 0.2.2-alpha.2 | 0.2.2-alpha.2 | none, superseded by 1.5.13 |
| 1.5.11 | 0.2.0-rc.1 through 0.2.2-alpha.2 | 0.2.2-alpha.2 | none, superseded by 1.5.12 |
| 1.5.10 | 0.2.0-rc.1 through 0.2.2-alpha.2 | 0.2.2-alpha.2 | none, superseded by 1.5.11 |
| 1.5.9 | 0.2.0-rc.1 through 0.2.1-rc.4 | 0.2.1-rc.4 | none, superseded by 1.5.10 |
| 1.5.8 | 0.2.0-rc.1 through 0.2.1-rc.4 | 0.2.1-rc.4 | none, superseded by 1.5.9 |
| 1.5.7 | 0.2.0-rc.1 through 0.2.1-rc.3 | 0.2.1-rc.3 | none, superseded by 1.5.8 |
| 1.5.6 | 0.2.0-rc.1 through 0.2.1-rc.3 | 0.2.1-rc.3 | none, superseded by 1.5.7 |
| 1.5.5 | 0.2.0-rc.1 through 0.2.1-rc.2 | 0.2.1-rc.2 | none, superseded by 1.5.6 |
| 1.5.4 | 0.2.0-rc.1 through 0.2.1-rc.2 | 0.2.1-rc.2 | none, superseded by 1.5.5 |
| 1.5.3 | 0.2.0-rc.1 through 0.2.1-alpha.1 | 0.2.1-alpha.1 | none, superseded by 1.5.4 |
| 1.5.2 | 0.2.0-rc.1 through 0.2.0-rc.2 | 0.2.0-rc.2 | none, superseded by 1.5.3 |
| 1.4.1 | 0.1.5-rc.1 through 0.1.7-rc.2 | 0.1.7-rc.2 | none, superseded by 1.4.2 |
| 1.4.0 | 0.1.5-rc.1 through 0.1.7-rc.2 | 0.1.7-rc.2 | none, superseded by 1.4.1 |

</details>

## What you get

1. Any Claude model your login can use, in dsh's own picker. Hide the ones you don't use with a switch in Settings, or with `hiddenModels` in the plugin config. Add one the lineup doesn't list, such as a name your local router sends to another model, in the same Settings block or with `customModels`. The menu follows the router: switch one such as CC Switch on and it lists the router's models, switch it off and Claude's are back, with no reload. An ssh box follows its own router, not this PC's. [Models](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#models)
2. Every dsh session resumes its Claude Code session, tool history included, and a terminal `claude /resume` sees the same one. [Sessions](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#sessions)
3. Restart dsh without killing a running Claude turn. [Restarts](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#restarts)
4. dsh's access shield sets Claude's six permission modes per session. [Permission mode](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#permission-mode-per-session)
5. Claude's permission prompts, questions and plan reviews become dsh dialogs, each option's preview under the question. [Approvals](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#approvals-and-questions)
6. One spark button opens Memory, Rewind, Changes, MCP and seven more tabs, all reachable from the keyboard. [The panel](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md)
7. The session's cost and the last turn's in dsh's footer, with cached tokens a click away and a spend line that turns the pill orange. [Cost pill](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#cost-pill)
8. Plan usage (5-hour, weekly, extra usage) in dsh's context ring, which turns amber near a limit and red at one, with a notice above the composer. Only limits the session's model counts against, graded by Anthropic, so a new model needs no update. [Plan usage](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#plan-usage)
9. Restore or import any past Claude transcript, from dsh or from a terminal, and search inside them for what was said. On a box with over 2,000 transcripts the list opens in about 25 ms and a search answers in under 50 ms. [Session browser](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#session-browser)
10. Claude's slash commands and skills show up in dsh's slash menu under their own names, as `/claude-<name>` where dsh already uses the name. A skill dsh also serves runs on any model, and so does one only Claude Code has: typed in a session on another model, it goes to that model with its instructions (switch it off in Settings). [Command bridge](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#command-bridge)
11. Claude gets dsh's subagents, jobs, goals and web search over MCP. It can also open a new dsh session, send it follow-ups and read its replies (`open_session`, `prompt_session`, `wait_session`). [dsh tools over MCP](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#dsh-tools-over-mcp)
12. Edit CLAUDE.md and settings.json from the panel, on this box or a remote one. Add and remove MCP servers on this box, and sign in to one that needs it. [Instructions](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#instructions), [settings.json editor](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#settingsjson-editor), [MCP](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#mcp)
13. Run Claude on another box over SSH, or add a second Claude login from Settings. [Remote boxes and accounts](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/remote.md)
14. Report a problem with a redacted box report, copied or filed as an issue. [Report a problem](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#report-a-problem)
15. All the orange is a switch, per group, any colour. [Claude look](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#claude-look)
16. Pick what dsh adds to your prompts, with the size of each block on the label. [dsh context](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#dsh-context)
17. Run Claude as dsh's engine for the dsh modes you pick, and leave every other session as it is. [Claude as dsh's engine](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#claude-as-dshs-engine)
18. A card offers each new Claude Code release for the box a session runs on, and installs it from dsh; a headless `claude -p` never updates itself. Channel, auto-install and history per box sit under the switch in Settings. [Claude Code updates](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#surviving-claude-code-updates)
19. What the last five versions changed, read from the plugin's own changelog, in Settings. [Changelog](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#changelog)
20. Every skill the CLI can reach, grouped by scope, with add, edit and remove for your own and the project's. What each costs, from the CLI's own `/skill-doctor`, is a table you can sort, beside what else drives your usage: the MCP servers behind the most requests, and how the work was shaped. [Skills](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#skills)
21. A mark on the browser tab and an optional desktop notice when a session you are not looking at finishes, or stops to ask you something. [Session notices](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#session-notices)
22. dsh's own goal and every earlier goal of the session, beside Claude Code's goal and its scheduled tasks. [Tasks](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#tasks)
23. Edit or remove a message you steered in while Claude works, or all of them as one, until Claude reads it. A file or image on the message stays on it; only the text changes. Nothing goes out while you edit. Send now stops Claude and sends one as the next turn. [Steering](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#dsh-tools-over-mcp)
24. Claude's working line (spinner, verb, figures) repeats above the composer once you scroll up past it, so reading back through a long turn never hides what Claude is doing. A switch in Settings turns it off. [Turn status](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#turn-status)
25. Select text in a reply and dsh's popover shows Ask beside its Quote text, or on a phone a row above the composer does: ask Claude about the passage as a side question that leaves the conversation alone; ask with the question blank and Claude explains the passage. [Asides](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#asides)
26. A finished turn keeps a closing line where the working verb was, the way the terminal ends one: `✻ Crunched for 27s · done 3:21 AM`. A turn you stopped reads `Interrupted · What should Claude do instead?`. [Turn status](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#turn-status)
27. Claude's tool calls show as dsh's own tool cards, the way every other provider's do, with the text streaming between them. Inline text is a switch away in Settings ("Native tool rows"). [Native tool rows](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#native-tool-rows)
28. A new session in a workspace opens on the Claude box, model and effort that workspace last ran, and a workspace with nothing remembered opens on a default model and effort you pick. [Remember model per workspace](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#remember-model-per-workspace)
29. After each reply, Claude's guess at your next prompt shows above the composer: Use writes it into the box, Send sends it as it is, and it folds away while you type something else. On by default, as in the terminal; a switch in Settings turns it off. [Suggested next prompt](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#suggested-next-prompt)
30. Claude's background shell tasks and subagents are listed on the Tasks tab while they run, each with Stop and, for a shell task, Output, plus Stop all once two or more run. A shell task that ended keeps its row and its Output for the last ten; the subagents a session already ran sit under Earlier subagents, each openable as Markdown. A subagent's row in the chat names each step as the CLI reports it. While one runs, dsh's Session panel lists it too and the panel's button shows the count. [Tasks](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#tasks)
31. If an `ANTHROPIC_API_KEY` in dsh's environment is what Claude Code bills instead of your login, the session says so in one line at its start. [Where things live](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#where-things-live)
32. Each plan window says where it is heading at the current rate: the percent it ends at, or when the cap lands. [Plan usage](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#plan-usage)
33. Once the context window is 75% full (adjustable in Settings), a card above the composer says so and offers Compact, which sends Claude's own `/compact`. [Context nudge](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#context-nudge)
34. A Run button on every shell snippet Claude writes puts it in the composer as a prompt; Enter sends it, and it runs through Claude's Bash tool and dsh's approval. [Run a snippet](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#run-a-snippet)
35. A session renamed in dsh keeps that name in `claude --resume`, and a name set on the Claude side renames the dsh session. [Command bridge](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#command-bridge)
36. Switch a session between Claude and another model, such as DeepSeek or a local one, and back: Claude sees the prompts, replies and tool use the other model had in between. [Sessions](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#sessions)
37. Up in an empty composer brings back your last prompt, Up again older ones, Down newer ones and back to empty, as in the Claude Code terminal; typing a character ends the walk. A new session recalls from the workspace's latest transcript. Switch it off under Settings ("Prompt recall").
38. Ctrl+R in the composer searches the prompts typed before: this session, the workspace or everywhere on the box (Ctrl+S or Ctrl+Up/Down cycles). Enter sends the row, Tab writes it into the composer, Esc closes. On a touch screen, which has no Ctrl key, the Rewind tab has a "Search prompt history" button that opens it. Switch it off under Settings ("History search").
39. Esc Esc in an empty composer while nothing runs opens the Rewind tab on the latest prompt, as the terminal's double Escape opens /rewind; after the rewind that prompt is back in the composer to edit and resend. Switch it off under Settings ("Edit last prompt"). The three composer gestures are listed in dsh's Keyboard shortcuts dialog too. [Rewind](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#rewind)
40. Three commands of the plugin's own: `/btw <question>` asks Claude a side question without adding to the conversation, `/temporary` keeps no Claude transcript for the session until dsh restarts, and `/ultracode` turns Claude Code's ultracode on or off without a relaunch. [Asides](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#asides), [Temporary sessions](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#temporary-sessions), [Ultracode](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md#ultracode)
41. The ring popover remembers how earlier plan windows ended: a strip of bars under each window with the typical figure, per login; point at, tap or arrow through a bar for its date. [Plan usage](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#plan-usage)
42. A second opinion, off until you pick a model in Settings: after a Claude turn that changes files, another model from dsh's providers reviews that turn's changes, and a card above the composer lists what it found, each finding with Send to Claude. [Second opinion](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#second-opinion)
43. A test gate, off by default and set per workspace in Settings: before Claude ends a turn in Auto or Bypass mode, the plugin runs the workspace's test command, and while it fails Claude keeps fixing, up to the tries you set. [Test gate](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#test-gate)
44. A notice on your phone when a Claude turn finishes, ends with an error or waits for you, with no dsh tab open, through Web Push (Apple, Google, Mozilla or Microsoft) or a webhook (ntfy, Home Assistant, n8n). Off until you turn it on; then pick which events send one, and opt in to a line with the question or the last line of Claude's reply. Settings says what gets sent and to whom. [Phone notices](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#phone-notices)
45. Every Claude process this dsh runs, in the Diagnostics tab: its session, state, age, idle time and memory with its child processes, the box's free memory, and an End for the idle ones. [Claude processes](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#claude-processes)
46. A wait for free memory, off by default: turned on in Settings, a new Claude Code process waits while the machine is short of memory, so a burst of sessions or subagents cannot start more than it holds. [Wait for free memory](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#wait-for-free-memory)
47. Lighter subagents, off by default: in Settings, load only dsh's tools or the MCP servers you tick in each dsh subagent's Claude, switch chosen Claude Code plugins off there, and on Linux with systemd start subagent keepers in a slice you set limits on. Your own sessions keep everything. [Subagents](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#subagents)
48. Finished subagents give their memory back: a dsh subagent's or team member's Claude ends a minute after its last turn instead of 30 minutes (the minutes are a field in Settings), and messaged later it picks up again from its transcript. [Subagents](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/panel.md#subagents)

Defaults you never have to touch, such as secret redaction in tool results and surviving the CLI's own updates, are on [How it works](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/how-it-works.md).

## Configure

Settings come in two kinds. The switches under Settings → Oh My Claude and in the panel's Tune tab are saved at once and kept on the box, so every browser sees the same ones. A Tune row reaches Claude when its process next starts, except Thinking budget, which changes the running one. The keys below are install-time: they go as `config:` on the plugin's row in the profile's `cordis.patch.yml` (for `dsh web`, `~/.dsh/profiles/web/cordis.patch.yml`) and take effect when dsh next loads the plugin, which a dsh restart does. dsh's own Plugins page lists the plugin with an on/off switch but has no form for these keys. Three keys people change first; in a new file this row replaces the `[]`:

```yaml
- id: oh-my-claude
  config:
    permissionMode: dsh      # follow the session's shield (default), or pin one of the CLI's six modes
    # spawn: node            # unset: the Settings switch below decides; node or dsh here wins
    sshHost: ""              # "[user@]host" drives a claude on another machine over ssh
```

Every key, with its default, is in [docs/configuration.md](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/configuration.md).

### Keep Claude running across dsh restarts

This switch under Settings → Oh My Claude picks how Claude Code is started, and it is on unless you turn it off. `spawn: node` or `spawn: dsh` in the config overrides it and locks the switch; `spawn: keeper` leaves it free. A flip reaches each session on its next turn.

| | On (`keeper`) | Off (`dsh`) | `node` (config only) |
|---|---|---|---|
| A turn running when dsh restarts | Keeps running; the new dsh reattaches and shows what it did | Ends; about ten seconds after the restart the session gets a "dsh restarted while this turn was in progress" prompt and carries on | Same as off |
| Left running after dsh exits | Claude, until it has gone `processIdleMs` (30 min, never under 5 min) with no dsh attached and no output | Nothing after a normal shutdown: dsh ends Claude and everything it started | Claude ends when dsh does; what it started is not tracked |
| dsh's environment | Passed whole | Passed whole except `DSH_*` names: dsh's seam drops names with KEY, TOKEN, SECRET or PASSWORD, and the plugin passes them back | Passed whole |
| SSH boxes and remote workspaces | The far `claude` is held on the box and survives too; the idle limit above does not reach it, so it runs until a dsh reattaches or the box restarts. On a Windows box it ends with the ssh connection | The far `claude` ends with the ssh connection | Same as off |
| Platforms | Linux and macOS; Windows runs `node`, and so does a headless dsh (`dsh --profile headless`) | All; `node` when dsh mounts no subprocess seam | All |

DSH Web and DSH Desktop run separate dsh profiles, so each reattaches only to the Claude processes it started. Two dsh started on the same profile directory still share them.

## Remote boxes and accounts

Add a second Claude Code login under Settings → Oh My Claude → Boxes → Add account; it gets its own config dir and its own entry in the model picker. List other boxes running dsh and this plugin under Settings → Oh My Claude → Boxes and jump between them. Or give a box a name and `user@host` and drive the `claude` there over SSH, with nothing on the far side but the CLI; Tailscale and WireGuard peers appear as hosts to pick from. All of it is on [docs/remote.md](https://github.com/lcestou/dsh-oh-my-claude/blob/main/docs/remote.md).

## What it touches

- **Runs** the `claude` binary you already have, on this box or on one you add over SSH, and, with the test gate on, the test command you saved.
- **Reads** Claude Code's login (`~/.claude/.credentials.json`, on macOS the `Claude Code-credentials` Keychain entry, or for an account the entry Claude Code names after its config dir, when that file has no live token, or `ANTHROPIC_API_KEY` when set) to fetch the model list and your plan usage. That token goes only to `api.anthropic.com`. With Settings → Ask before using a folder's own files on, it reads `~/.claude.json` (never writes it) before each spawn to see whether you trusted the session's folder in Claude Code.
- **Writes** its own state under `~/.local/state/dsh-oh-my-claude/`; login tokens for SSH boxes are files only you can read. It also writes Claude Code transcripts under `~/.claude/projects/` (forks, rebuilt sessions, a refused one renamed aside) and repairs a dsh session log dsh can no longer load, keeping the original. CLAUDE.md, settings.json, skills and MCP servers change only when you edit them from the panel.
- **Listens** on a Unix socket for the keeper that holds Claude across a dsh restart. Its HTTP routes live inside dsh's own server, so on DSH Web it opens no TCP port. Under DSH Desktop, whose web server answers 403 to anything but its own window, the bridge that hands dsh's tools to Claude also listens on 127.0.0.1, behind the same key.
- **Calls out** to `api.anthropic.com` (models, plan usage), `status.anthropic.com`, `downloads.claude.ai` (the CLI's release pointer), `registry.npmjs.org` (plugin update check) and `api.github.com` (the repo's star count). SSH goes only to boxes you add, and a dsh box you list under Boxes is read at the address you gave it. When Claude Code's `ANTHROPIC_BASE_URL` names another host, that host is asked, with no key attached, whether it forwards to Anthropic. With phone notices on, it also posts to your browser's push service (Apple, Google, Mozilla or Microsoft) and to the webhook URL you set. With second opinion on, a turn's changed files and prompt go to the model you picked, through dsh.

## Not covered

- dsh's file tools are not proxied by default; Claude Code uses its own, under its own permission mode. `builtinTools` switches Claude Code's off and dsh's on in their place.
- Claude Code sessions are not deleted when dsh sessions are.

## Bugs and feedback

Found a bug, or something that reads wrong? Open an issue at [github.com/lcestou/dsh-oh-my-claude/issues](https://github.com/lcestou/dsh-oh-my-claude/issues) with the dsh and Claude Code versions (`dsh --version`, `claude --version`) and what you expected to see. Settings → Oh My Claude → Report a problem writes that report for you.

Each release's changes are in [CHANGELOG.md](https://github.com/lcestou/dsh-oh-my-claude/blob/main/CHANGELOG.md). Pull requests are welcome, from people and from AI coding agents; start with [CONTRIBUTING.md](https://github.com/lcestou/dsh-oh-my-claude/blob/main/CONTRIBUTING.md). If Oh My Claude is useful to you, a star helps other dsh users find it.

## License

[MIT](LICENSE).

Claude, Claude Code and the Claude spark mark are trademarks of Anthropic, PBC. This project is an independent dsh plugin that drives the Claude Code CLI you already have; it is not made, endorsed or supported by Anthropic. The spark is drawn here only to say which sessions and controls belong to Claude Code, in the way the CLI itself draws it.
