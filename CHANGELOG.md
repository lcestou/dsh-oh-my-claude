# Changelog

Notable changes to Oh My Claude. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Each new dsh line the plugin moves to is a minor version, even when it drops the line before, and a fix on the same line is a patch; the dsh a release is for is named under its heading.

Versions from 1.0.0 up are on npm. Everything below 1.0.0 was released from the repository while the plugin was still private, and those sections are reconstructed from the commits.

## [Unreleased]

## [1.9.0] - 2026-12-30

dsh: runs on 0.3.0-alpha.1 through 0.4.1-alpha.1; built and tested on 0.4.1-alpha.1. On dsh 0.2.3, stay on 1.7.6 (npm tag `dsh-0.2.3`).

### Added

- Settings → Oh My Claude → Boxes has a Shell dropdown on each computer's row: Automatic, Bash only or PowerShell only. It picks the shell tool Claude keeps on that Windows PC, this one or an SSH box, and is greyed out on any other system. The default, Automatic, changes nothing. Thanks to @magalz (#465, #466).
- A Windows PC works as an SSH box once its ssh starts Git Bash, with "Keep Claude running across dsh restarts" left on. A box that still answers with cmd or PowerShell now says so on its row, with the command that changes it.

### Changed

- Runs on dsh 0.4.1. The package's `engines.dsh` range is now `>=0.3.0-alpha.1 <0.5.0`; it stopped below 0.4.0, so dsh 0.4.1-alpha.1 skipped the plugin at start.
- Settings → Oh My Claude names dsh's built-in session modes the way dsh 0.4.1 does: "Agent Mode" where it read "PTC mode" and "Legacy mode" where it read "Standard mode", in Chinese too. dsh's Chat mode has its name there instead of `chat`.
- On dsh 0.4.1, check which modes are ticked under "Claude as dsh's engine": dsh starts new sessions in Agent Mode where Standard or Creator was the default, and runs old Creator sessions as Legacy mode, so they follow those ticks.
- The model picker names the model behind Default: "Default (Opus 5.6)" where it read "Default (recommended)", and "默认（Opus 5.6）" in Chinese. Behind a router that takes over one of Claude's model names, the old label stays. Thanks to @Ronnoc (#467).

### Fixed

- The help under an SSH box that did not answer is in Chinese when dsh is.
- `dsh --profile headless` ends right after its answer, and Claude ends with it. An idle Claude process kept it open until the idle limit ended Claude, 30 minutes by default, so a script waiting for dsh hung. A headless run now starts Claude as its own child whatever the "Keep Claude running across dsh restarts" switch says, on SSH boxes too. Thanks to @magalz (#464).

## [1.8.3] - 2026-12-28

dsh: runs on 0.3.0-alpha.1 through 0.4.0-rc.1; built and tested on 0.4.0-rc.1. On dsh 0.2.3, stay on 1.7.6 (npm tag `dsh-0.2.3`).

### Added

- A `resumeAfterRestart` key, on by default. Off, the plugin only reattaches Claude after a dsh restart and leaves cut turns alone, for a dsh where another plugin, such as dsh's session-auto-resume bundle, already continues cut turns. Thanks to @soffits (#455).
- Claude's background commands and subagents now show in dsh's Session panel, under "Tasks in Claude". While one runs, the panel's button at the top of the chat shows Claude's mark and how many are running, so you see it without opening anything. Each row has Stop, and a click on a row opens the Tasks tab for its output.
- **Use dsh's instruction files**, a switch in Settings → Oh My Claude, off by default. On, Claude reads `~/.dsh/AGENTS.md` and the workspace's `AGENTS.md` and `CLAUDE.md`, like the other models in dsh, instead of loading its own `CLAUDE.md` files. Claude's saved memory keeps working. Thanks to @magalz (#456, #457).
- A subagent started with dsh's `subagent_fork` continues from a copy of its parent's Claude conversation, with Claude's own tool calls in it, instead of one rebuilt from dsh's log. On dsh 0.4.0-alpha.2 and later the copy includes the finished steps of the turn that started it. Thanks to @magalz (#460).

### Changed

- The page does far less work while Claude writes, most of all on a phone. The browser skips the finished parts of a long conversation that are off screen, and the running line moves without redrawing the page 60 times a second. On a stand-in for a slow phone, Send in a long conversation came back in 0.7 s instead of 1.2 s.
- The Oh My Claude panel, its tabs, its search field, the cost dialog and the prompt history's search answer faster in a long conversation, and the Settings card shows its first screen before the rest is drawn.
- A tab in the background sends no requests of its own while nothing happens, and coming back to the page after the phone slept reconnects at once with about half the requests.
- Claude waits for background jobs and subagents with one call that ends at the first result, instead of several waits that ran one after another.

### Fixed

- The Add workspace dialog shows its texts in English or Chinese when dsh has none loaded for it, as on Desktop. It showed names such as `browser.title`. Thanks to @magalz (#461).
- Forking a session where a subagent or background job had reported back, and Claude had used none of its own tools, no longer loses the newest turns. The copy was cut by counting messages, and each report counted as one.
- After a dsh restart, running sessions keep their dsh tools. Claude Code used to take dsh's answer during a slow start for a sign-in request, give up after five tries and lose the tools for a minute or more. Its calls now wait until dsh is ready.
- A subagent on a smaller model reports back with dsh's own message tool. It could pick a tool of Claude Code's with nearly the same name, which cannot reach its parent, and the report was lost.
- A message no longer waits for Anthropic's model list when the list is due for a refresh.
- On a slow connection the context ring no longer shows the figure of the session you just left.
- An open session is no longer asked for its context use every time another session works.
- A page left open over a dsh restart shows the stored turn costs, corrected ones included, without waiting for the next turn.
- The cost dialog no longer covers the open sidebar on a phone, and stays with the message box when an approval takes its place, instead of jumping to the top of the screen.
- With the Claude look's status row switched off, a running turn shows dsh's own status line. The row was blank before.
- With terminal sync on, closing a session frees its memory again. A closed session also no longer stays in memory while its Claude waits to be stopped.

## [1.8.2] - 2026-12-24

dsh: runs on 0.3.0-alpha.1 through 0.4.0-alpha.1; built and tested on 0.4.0-alpha.1. On dsh 0.2.3, stay on 1.7.6 (npm tag `dsh-0.2.3`).

### Added

- `titleModel: ""` titles a session with the model it runs on. The request goes to a one-shot on that model instead of the live process's `generate_session_title`, which always answers with the CLI's own small model; Claude Code's own session list is then not renamed to dsh's title. The default, `haiku`, works as before. Thanks to @soffits (#428)
- `/compact` takes instructions in a Claude session, such as `/compact keep the file paths`. Picking it from the slash menu with Tab leaves the cursor after `/compact ` for them, and Enter with nothing typed compacts as before. Typed during a turn, a line with instructions waits in the queue; it used to go to Claude as ordinary text. On another provider's model instructions are refused, since dsh's compaction takes none, and bare `/compact` runs dsh's compaction there. Thanks to @magalz (#429)
- Shared folders: a box can be told that a folder on this PC is another path there, such as a NAS share both have mounted. A session in it that runs on the box starts in that same folder instead of the box's home, and the panel reads and saves its project files there. Open it from the box's row in Settings → Boxes, which offers the shares it finds on both machines. Thanks to @magalz (#433)

### Changed

- `redactSecrets` also masks variables named `*_PASS` or `*PASSPHRASE`, the password inside an address such as `DATABASE_URL`, the key of the plugin's own tool bridge, the login made in the panel and the logins of your SSH boxes.
- The problem report and phone notices also mask GitLab, Google, Stripe, Hugging Face and Tailscale keys, Slack app tokens, JWTs and passwords inside addresses.
- Green, amber and red words are dark enough to read in light mode, and red is light enough in dark mode. On white, amber read at 2.2:1 and green at 2.3:1; each is now at least 4.5:1.

### Fixed

- Claude follows a message that you or another agent sends while it waits for a dsh tool, such as a running job or a subagent. It got the message inside the tool's result, took it for tool output and often ignored it. Thanks to @John-UNOwen (#447)
- A session running a model the installed Claude Code does not know yet no longer hides that model's newer siblings from the picker. The CLI lists the id it was given as "Custom model", and that row counted as part of its lineup. Thanks to @soffits (#446)
- Refresh on the Boxes card works when no other box is saved. The row for this computer said to install Claude Code and press Refresh, but the button could not be pressed, and the picker kept saying "Claude Code not found".
- A box-wide setting that could not be saved says so, with the reason, and no other switch moves. When dsh did not answer, the other switches on the page jumped to their defaults and nothing told you why.
- The Oh My Claude panel can be used on a low screen, such as a laptop at 200 % zoom or a phone held sideways: its tabs stay on one row that scrolls, and the panel covers the text field while it is open. On a 640 by 360 screen two lines of a tab were left before.
- A session waiting for a usage limit goes on within about ten minutes of the computer waking up when the reset passed during sleep, also when the usage cannot be read. It used to wait as much longer as the computer had slept.
- The permission mode under the message box is always the one in force, also after two windows pick at the same moment and after `/permission` in a session with no Claude running. A window could go on showing Plan while Claude ran in a wider mode.
- Picking Plan or Accept edits in one window while another window picks a wider mode no longer ends in Bypass, which neither had picked.
- A session held to Plan or another stricter mode stays there when the file of permission modes is cut or has a typo. It used to fall back to what its access shield allows.
- When Claude Code dies while dsh runs a command for it, the turn names that as the reason, not `no user message`, and your next message brings Claude what the command answered. It used to be lost, so a finished command could run twice.
- A full disk no longer ends dsh, and every running turn with it, when the terminal mirror is on. A save that fails leaves no part-written file behind, and keeps the model list it could not replace.
- Picking a stricter permission mode works on a full disk: Claude is held back at once, the menu says that the pick is not saved yet, and it is saved when there is room. It used to be refused, and Claude kept the wider mode.
- After a restart of dsh, Claudes that are still working are found before the folders of ended ones are cleared, and messages wait for that. With hundreds of ended ones a working session could be found so late that it was told to go on as if it had been cut off, which started a second Claude on it.
- dsh is quicker right after a restart with many long sessions: their transcripts are read one after the other, and only the lines about schedules are parsed. All of them at once took 17 seconds of processor time and 1.7 GB of memory for 37 sessions.
- Sessions that wait for a usage limit still notice that it was lifted when Claude's login has run out meanwhile. The login lasts about eight hours and only a working Claude renews it; the plugin now has Claude renew it, without a prompt. Usage no longer asks you to log in when the login only has to be renewed.
- A command that fails with "Permission denied" is no longer counted as a call Claude Code refused, with the advice to switch to Full access.
- The first message after a pause in a long session goes out sooner: its transcript is read for the totals from the end, 4 MB at a time, up to the last one, not hundreds of megabytes at once. A 463 MB one took 1.4 GB of memory for a moment.
- Branching a very long session no longer freezes every open session. Its transcript is copied a piece at a time: a 442 MB one held dsh for 8 seconds and took 3.7 GB of memory, and one over 512 MB was left out of the branch without a word.
- Opening the Tasks or Rewind tab, or pressing Up, in a session with a very long transcript takes far less memory. Only the parts that are shown are kept, and large transcripts are read one after the other: three tabs on a 442 MB one took 1.8 GB.
- The Tasks and Rewind tabs open sooner in a session that ran many subagents: what those said is no longer read there, only for Restore and the Markdown export, one file at a time. For 26 of them that took 240 MB of memory and up to 5 seconds.
- Exporting a very long transcript no longer freezes every open session: the file is sent as it is read. A 442 MB one held dsh for 3 seconds and took 2 GB of memory, and one over 512 MB could not be exported.
- The folder a finished Claude leaves in the plugin's state directory is removed after it ends, no longer only when dsh restarts. A busy day left about a thousand.
- A prompt sent after Stop waits up to a minute for Claude to confirm the stop, no longer five seconds. On a loaded computer the new turn could show the stopped answer again and end as failed.
- The session you have open gives its notice and the mark in the tab title too while you are in another browser tab, for a finished turn and for an approval or question. Only the other sessions did. When a safety check moves the open session to another model for good, the model picker follows.
- While Claude Code retries a failed request, the line in the chat says why, such as `529 overloaded`, and what the status page of Anthropic reports. Since a change in the CLI it said only `API error`.
- Run on a code block adds the command under the prompt you are typing. It used to replace it.
- Report a problem keeps your edits when you switch the hostname on or off. The lines you had taken out came back.
- Picking a colour for a box or the accent saves once, when you are done. Every step of a drag was saved, and an earlier shade could be the one that stayed.
- A model's context size can be typed as `200k` or `1M`, and a size that cannot be used no longer stays in the field as if it were saved.
- Passing through a number field in Settings with the keyboard no longer saves its default over your number when the settings could not be read.
- Changing the model and then the thinking level for new sessions in quick succession keeps both. A slow connection could bring the old model back.
- When Claude Code was removed while dsh runs, the failed turn says that it is not installed and how to install it, not only `spawn claude ENOENT`.
- The card that asks to accept a changed program starts fresh for the next program. It showed the last one's failure and output.
- A setting that cannot be saved because the disk is full says that, and what to do, in the language of dsh. It read `ENOSPC: no space left on device, write`.
- In Accounts, an error from a failed read goes away with the next good one, and the keyboard stays in place when the Add account form opens or closes.
- `UltraThink` in mixed case is coloured like the other spellings, and the purple of `ultracode` follows a change between light and dark.
- A second Claude account and an SSH box follow Settings like the first one does: prompt suggestions, the tool rows, terminal sync, `/ultracode`, the router's window sizes and what of dsh's context is sent. They used to read a file of their own that Settings never wrote.
- With two approvals or questions open in one session, answering one no longer lets the idle timer end the Claude that still waits for the other, and a phone notice for the other still goes out.
- Tune shows the thinking budget as Session default again once Claude was started anew. It kept showing the old pick, and choosing that again did nothing.
- Saving in the Memory tab no longer removes what Claude wrote to the file after you opened it. The save is refused and says so, and each save keeps the version before it as a `.bak`.
- A CLAUDE.md or SKILL.md larger than 64 KB can be saved from the panel, and an instructions file can be saved twice in a row without opening it again.
- With `ownTranscripts` on, a setting or a login changed in `~/.claude` is no longer replaced by an older copy when dsh starts.
- The Instructions tab lists rules in subfolders of `.claude/rules/`, and the Memory tab lists files whose names have spaces, accents or Chinese characters.
- A model you add by hand is shown under its own name. `claude-opus-5` could read "Claude Opus 5.5".
- A new skill's description may hold `#`, `:` and quotes. Claude read it only up to the `#`, or not at all.
- When the computer is short of memory, sessions started together give up at the limit you set, not one limit after the other.
- The second opinion also holds back a file with a login pair (`auth = "name:password"`), a password piped into `--password-stdin`, or a Kubernetes Secret with its values, also when only a line far below its `kind` changed, in YAML or JSON. The docs now say what it cannot recognise.
- A message no longer fails with "keeper … did not answer" when the computer is so busy that starting Claude takes longer than eight seconds. It waits up to two minutes, and still fails at once when Claude's helper process ends before it is ready. Stop works during that wait, and the stopped prompt goes out with your next message.
- A message that waited in the queue over a dsh restart comes back at once when Claude has already answered. It could take a minute.
- A session whose Claude was still starting when dsh went down goes on after the restart. It used to stand still until somebody wrote in it.
- When a turn fails after Claude has written something (a refusal, an overloaded server, a usage limit, a Claude process that died), that text stays in the chat with the error below it. It used to disappear and could only be read in Trajectory.
- The Changes tab shows a file name with an accent, a quote, a tab or a backslash as it is on disk. `ñ.txt` used to read `"\303\261.txt"`, and the second opinion could not open a new file with such a name.
- The second opinion shows what it found in a file whose name holds a space. Such a finding was dropped.
- The second opinion no longer sends a changed file that looks like a secret to the reviewing model when git tracks the file, such as a committed `.env`. Until now only new files were held back. Text counts as well as the name: a password, token or key on any line of the change keeps the whole file here, and the card lists it. A prompt that seems to hold a secret is not sent either.
- A message sent to a session whose Claude was stopped with a background command still running gets its answer. Claude first deals with the leftover command, and that used to end the turn with nothing but "Task stopped".
- Stop right after sending now stops the message. Claude could still answer it, because Stop only reaches work that has begun. The message is taken back and goes out with the next one, also when Claude was busy with a leftover command or had already written something about it.
- A prompt holding a Unicode line separator, common in text copied from a web page or a PDF, reaches Claude. It used to vanish without an error.
- A dsh skill used in a session on an SSH box, or in a folder, where Claude does not have that skill reaches Claude with its instructions.
- Questions from an MCP server show their choices, allow several where the server does, and send back the type the server asked for. A typed "yes" is no longer sent as no, and a plain confirmation is shown instead of being declined.
- A tool call cut off by a lost connection is no longer drawn with half its arguments, and no longer delays the dsh calls after it.
- Claude is told when an attached image, or an image in a dsh tool's result, could not be loaded. It used to be left out without a word.
- A picture from a dsh tool that Claude calls while working on its own reaches Claude as a picture.
- A prompt with a pasted image whose file name holds a quote comes back clean in prompt history and Rewind.
- Rewind and prompt recall bring back only the `/skill` line you typed, without the skill's instructions sent along with it.
- The diff of an edit that only deletes text stays after the edit is done.
- Unsaved text in the Memory, Instructions and Skills editors is still there after the panel closes, until the page is reloaded. If the file changed in the meantime, the editor says so, and one button goes back to the file's text.
- A box the server refuses to add leaves the form as you filled it in, next to the reason. The form used to be emptied.
- The Restore tab says why its list could not be read and offers to try again. It used to say there was nothing to restore.
- Adding an MCP server and joining a tailnet with a key no longer put the server's tokens or the key on a command line, where every account on that computer could read them in the process list.
- A failed command no longer shows its whole command line, which could hold a key. A failed Tailscale join shows Tailscale's own reason.
- Saving a settings or instructions file that is a symbolic link, such as a `~/CLAUDE.md` kept in a dotfiles folder, writes the file it points to. The link used to be replaced by a plain copy. A link inside a project that points out of its own folder is still replaced, so that a downloaded project cannot steer a save into your own files.
- Saving `settings.json` or an instructions file from the panel keeps the file's permissions, on this computer and on SSH boxes. A file closed to other accounts used to become readable by them.
- The plugin's folder on an SSH box, which holds Claude's output and your attachments, is open to your account only.
- Phone notices reach a webhook written as `https://user:password@host/…`. They used to fail, and the password went to the log.
- With the Terminal mirror switch on, Claude sessions compact with Claude Code's own `/compact` again. The switch alone used to send every session's compaction to dsh's one-shot summarizer, which never lowers the figure Claude Code reports, so dsh asked again before nearly every step, summarized an already condensed span and turned the result down with `summary is not smaller than the shadowed content`. With the switch on, a session still gets the one-shot summarizer while a terminal exchange is being shown or waits to be shown, or while its live Claude process has not read turns a terminal wrote. Thanks to @magalz (#429)
- The plugin's `/compact` is there from the moment dsh opens a session. The first `/compact` after a dsh restart used to be dsh's own, until the session's first turn. Thanks to @magalz (#429)
- The context card's Compact button no longer lets dsh compact the session just before the `/compact` it sends. Thanks to @magalz (#429)
- A `/compact` that waited in the queue over a dsh restart, or behind another prompt, no longer compacts the session twice.
- A message sent after a `/compact` you stopped gets its answer. Claude Code read it as instructions for the summary.
- Adding an MCP server in the panel accepts an env var or header named `error`. It used to fail with only the value shown, and the server was not added.
- The Instructions tab says "Loading…" until a slow SSH box answers. It used to say "No instructions for this workspace." while it was still asking, and also when the box failed to answer.
- Sending a message right after Stop no longer shows the stopped reply again or fails the new turn, and Stop works while Claude is still starting or reconnecting.
- An approval, question or plan review left open when dsh restarts is shown again. It used to be answered "deny". This covers Claude processes on this computer and on SSH boxes, with "Keep Claude running across dsh restarts" on.
- A prompt is no longer sent to Claude a second time when dsh restarts before the answer is finished, also when Claude had only been thinking and you type before it answers.
- A prompt you stopped after Claude had begun on it, but before it wrote anything, is no longer sent again with your next message, and the text of an answer you stopped no longer appears a second time above the next one.
- After a dsh restart, Claude's output appears in the order it was written.
- A connection that is cut between dsh and a running Claude Code process no longer raises an uncaught exception in dsh.
- A message or a subagent's report during a usage limit no longer cancels the wait for the reset. The session was refused again and then never went on by itself.
- After a usage limit resets, waiting sessions go on one every five seconds. They all started in the same second.
- A session whose continue notice was queued when dsh went down again, before its turn began, goes on after the next start. It stayed idle until somebody typed.
- After a usage limit resets, a lead is told which of its subagents go on by themselves, so it does not hand out their work again.
- A usage limit lifted before its time is noticed within ten minutes, and the waiting sessions go on, also a session that was stopped shortly before the limit was lifted. That now also works when it was lifted while dsh was down; the sessions used to wait until the old time, which can be days.
- Stop now also reaches Claude when it works on its own, after a background task for example, and waits for a dsh tool. Claude used to keep that turn open, other tools it had started ran on, and a message waiting behind it was answered after the Stop.
- A turn that ends because the API is overloaded or "temporarily limiting requests" is tried again by itself after 2 minutes, then later each time, up to six times in a row. The session used to stand still until somebody wrote in it. The failed turn says how long it waits, and turning off `continueAfterLimit` turns this off too.
- A full weekly limit of another model no longer holds up a session, and with usage credits used up a session waits for the plan's reset, which can be days before the credits renew.
- A plugin reload while sessions wait for a usage reset no longer sends each of them the continue notice twice, and a notice that finds dsh still starting goes out a minute later.
- A usage limit hit by a subagent no longer marks a turn that finished as stopped by the limit, and a limit that resets in more than 24 days is waited for in full.
- A failed turn that came with no message names the kind of failure Claude Code reported.
- A tab no longer misses an update that arrives while a large one is still being sent.
- The first turn after a dsh restart runs with the session's own access, and the restart no longer ends a Claude that is still working.
- Messages that waited in a session's queue when dsh was restarted are delivered after the restart, once each. dsh drops them when it stops.
- Messages queued behind a Stop are still in the queue after a dsh restart, and wait for you to go on.
- Narrowing a session's access no longer starts a new Claude on the next turn.
- A session that was waiting in a dsh tool when dsh restarted, such as a lead waiting for a subagent or a subagent waiting for a background job, is continued after the restart like any other.
- A Claude that works on by itself after a restart is no longer ended to make room for another one. `maxProcesses` counted it as idle.
- After a dsh restart, a session is told once which of its dsh background jobs were lost, with their ids and commands. Nothing is run again, and a stopped session stays stopped.
- Changing a session's access reaches a running Claude at once, wherever you change it: the shield, `/permission` or another tab. Moving off Full access while Claude works used to wait for the end of the turn. Full access for a Claude that was started with less begins with the next turn.
- When dsh's approval policy refuses a command without asking anyone, Claude is no longer told that you denied it.
- After a dsh restart, the saved slash commands are back in the menu at once. An open tab no longer sends over a thousand requests in the first ten seconds to rebuild it.
- Starting many subagents no longer makes every open page ask for all its sessions' slash commands again, twice per subagent. With 20 subagents and six sessions open that was 240 requests, and the page's other requests waited about two seconds behind them.
- While Claude works, the plugin no longer makes the browser style the whole page again each time a new running line is drawn.
- Switching back to a long session is faster on a phone, and its cost and permission mode are there at once. They used to be blank for up to a second, and every panel asked for its data again while the page was still drawing.
- A message or an approval answer sent while an SSH box is out of reach arrives once the box is back, also when dsh restarts in between. It used to be lost while the chat showed it as sent.
- A reply that Claude finished on an SSH box or under a saved account while dsh was restarting appears by itself after the restart, without typing a message first.
- Ending a Claude Code process on an SSH box is repeated until the box has taken it, also after a dsh restart, and works when the box's login shell is dash. It is given up after 7 days without reaching the box.
- A session on an SSH box that was rebooted no longer waits for good when another program has Claude's old process number, and Claude is not started on a box whose disk is full, where dsh could not find it again.
- A very long line from an SSH box, such as a tool result with images, no longer freezes dsh for seconds.
- A box with thousands of stored sessions no longer spends many seconds of CPU on the start-up check of their logs, and opening a session or starting subagents no longer makes the plugin read every stored session again.
- Opening prompt history, pressing Up to recall a prompt, opening the Tasks or Rewind tab, or searching sessions no longer freezes every open session for seconds when a transcript is very long. A 308 MB one held dsh for 2.6 seconds and now holds it for about 0.2.
- With terminal sync on, a turn interrupted with Esc in a terminal shows up in dsh, and no longer slows down every later update of that session.
- `/btw`, `/temporary` and `/ultracode` work from the first message on a new install. They were unknown until Claude had answered once, so `/temporary` typed first went to Claude as a message.
- `/temporary` says that a dsh restart turns it off, and answers in Chinese on a Chinese page.
- Secrets in variables named without an underscore, such as `PGPASSWORD`, are masked too.
- A very long `idleTimeoutMs` or `processIdleMs` no longer ends Claude at once.
- The MCP tab accepts only server names Claude Code takes, can remove a server whose name holds a dot or a space, and shows its refusals in Chinese on a Chinese page.
- With `titleModel` empty, the skill report runs on the session's own model.
- The Claude Code auto-update choice and the skipped version survive a crash while they are being saved.
- A proxy's sign-in page in place of dsh's answer shows an error. It used to take down the panel tab or the Settings page.
- The Memory, Rewind and Skills tabs, the second opinion setting and the model list say Loading, or what went wrong. They used to say there was nothing.
- The reason an action was refused scrolls into view in the panel, and a screen reader says it.
- A double click no longer confirms Remove, ends a session that is working, or sends End and Stop twice.
- The panel stays visible when something asks for it while it is already open, and keyboard focus stays in the panel and in Settings when a button goes off or away.
- Escape that belongs to a Chinese or Japanese input method no longer closes the panel or drops the edit of a waiting message. That edit starts in its text box.
- The Compact card comes back and says why when the compaction could not start, and Diagnostics says why an MCP server could not be reconnected.
- Diagnostics no longer reports a missing dsh hook while a session waits for an answer.
- When dsh does not answer, or no longer accepts the browser, the panel and Settings say so in plain words. They used to show `Failed to fetch` or `HTTP 401`.
- Errors about boxes, remote workspaces, transcripts, tasks, skill reports and usage come in the page's language and say what to do, in place of texts like `unknown box` or `connect ECONNREFUSED`.
- Log out of a box says why it failed, and a Claude Code update stops spinning after 200 seconds when the box stops answering.
- A Claude Code update that ends without saying which version is installed is offered again. It used to be hidden until the next release.
- A Claude Code update that failed, for example with no network, is offered again with Retry. It used to disappear until the next release.
- A box list or added-models list with an entry the plugin cannot read, or a settings file it may not open, is kept beside the new one. The next save used to overwrite it.
- Waiting a full hour for a subagent no longer ends as a failed call. The plugin's limit for a dsh tool was the same hour, and is now 70 minutes.
- A Claude Code notice in a shape the plugin does not know no longer costs the answer that follows it, and the log names any option an updated Claude Code no longer lists.
- Diagnostics checks six more places where a dsh update could break a feature.
- "Always update", "Send now", "Edit all" and "Send all now" can be pressed by voice control.
- Settings texts for the proxy switch, the dsh system prompt and the free memory wait say what the plugin does.
- The answer to a side question shows up at once. It used to take up to 30 seconds, and its age stood still while the card was open.
- The warning before an idle Claude Code process is ended counts down each second.
- A screen reader says a side question's answer and refused actions, says the plan limit card once instead of every minute, and hears which session each button in the session list belongs to.
- When a card above the composer closes, keyboard focus goes to the composer.
- In Safari, the Enter that confirms a word in a Chinese or Japanese input method no longer sends a question or picks a prompt.
- In Windows contrast themes, switches show whether they are on, and the access shield shows keyboard focus.
- The suggestion card folds without an animation when the system asks for reduced motion.
- In a session of an extra account, the Tune tab, Rewind and Diagnostics now use that account's own Claude Code settings. On another box, Rewind and Diagnostics now use that box's.
- Rewind and Diagnostics say so when a session that leaves out your Claude Code settings keeps no file checkpoints. The texts for an expired login, a call auto mode blocked and an MCP server that has not started yet now name the right place to go.
- Saving project or local settings, or creating a project skill, in a remote workspace whose folder is not on the box now says so and writes nothing. The files used to land in your own `~/.claude` on that box. Thanks to @magalz (#430)
- In Chinese, the errors for skills, instructions, settings, marketplaces and an imported file are in Chinese too.
- Right after a dsh restart, a save in a remote workspace no longer goes to the placeholder folder on this computer.
- On Windows, a session with a long system prompt no longer fails to start with `spawn ENAMETOOLONG`; dsh 0.3's computer use instructions alone take about half of the limit. A prompt over 16 KB now goes to Claude Code in a file. An SSH box or remote workspace still gets the prompt on the command line. Thanks to @magalz (#431)
- On Windows, a session of a remote workspace you removed now says the workspace was removed, instead of ending with `claude exited -1: no output`. Thanks to @magalz (#432)
- On Windows, the folder trust card writes your home folder as `~` and lists what the folder ships relative to it, instead of showing whole paths. Thanks to @magalz (#432)

## [1.8.1] - 2026-12-20

dsh: runs on 0.3.0-alpha.1 through 0.3.0-rc.4; built and tested on 0.3.0-rc.4. On dsh 0.2.3, stay on 1.7.6 (npm tag `dsh-0.2.3`).

### Fixed

- A session on an SSH box whose workspace folder does not exist on that box now finds its own history. Claude runs in the box's home folder there, but Rewind, Memory, Instructions and the other panel tabs looked under the local path and came back empty.
- On Windows, the panel can read an SSH box's files. Paths on the box were built with backslashes, so Memory, Instructions, Rewind and the scheduled tasks were empty for every session on a box.
- On macOS, Diagnostics shows the memory that is really available. It counted only untouched pages, so a Mac with 1.5 GB available showed about 150 MB.
- Add workspace lists this computer's folders under dsh's native directory picker, the one dsh picks on DSH Desktop for macOS and Windows. That picker can only open the system chooser, so the dialog showed `directoryPicker.list needs the browse capability` instead of folders, and pinning `directory-picker-browse` to get around it hid every Add workspace entry on dsh 0.3. The pin is no longer needed. Thanks to @MingxuanXie (#419)
- The package's `engines.dsh` range now names dsh 0.3 (`>=0.3.0-alpha.1 <0.4.0`). 1.8.0 still declared `<0.3.0`, so dsh 0.3's plugin manager counted it as made for dsh 0.2. Thanks to @MingxuanXie (#419)

## [1.8.0] - 2026-12-12

dsh: runs on 0.3.0-alpha.1; built and tested on 0.3.0-alpha.1. On dsh 0.2.3, stay on 1.7.6 (npm tag `dsh-0.2.3`).

### Changed

- Needs dsh 0.3: the plugin follows dsh 0.3's redrawn session panel, and its peer range now asks for `@deepseek-ai/dsh-brand` and `@deepseek-ai/dsh-llm` 0.3.
- Switching sessions sends far fewer requests than it did (about 2.5 instead of 12). The cost pill, the access capsule and its bypass badge, the idle chip, the second-opinion card, the working line, the prompt notices, the prompt starter, the test gate card, the "System prompt" row, the Claude update card and the folder trust check now take their first state from the plugin's event stream, which reopens for the new session as soon as the switch happens, instead of each asking the server again. When the stream is down or fails, each one reads for itself as before. The side-questions dock no longer reads a second time one second after a switch. A prompt starter saved in one tab now shows in every other tab on that session at once.

### Fixed

- On dsh 0.3, a subagent running on Claude shows its running spinner in Claude orange in the session panel again, and a subagent on another model keeps dsh's grey. dsh 0.3 redrew the panel's subagent list, so every subagent's spinner turned orange in a Claude session and none did in another session. The row is now matched by its session id rather than its name.
- Switching sessions is faster, most of all on a phone. Three of the plugin's style rules (moving dsh's Back-to-bottom button around the working-line strip and the cost dialog) used `:has()` on the page body, so each button dsh drew anywhere made the browser restyle the whole page, several times per switch. They now key off marks the plugin sets itself, the send button's colour rule finds the composer by dsh's own `data-composer-card` instead of `:has()`, and the working-line strip's height sits on the Back-to-bottom button instead of the page body, so scrolling a running session up and down no longer restyles every element either. Opening a running session also no longer reads the page's styles while dsh is still drawing it (theme, accent, the working line's font, the chat's scroll box).
- A slow tool call shows one "running" row that grows with the elapsed time again, instead of a new row every 30 seconds marked as a subagent's. Claude Code 2.1.345 gives each 30-second heartbeat an id of its own.

## [1.7.6] - 2026-12-10

dsh: runs on 0.2.3-alpha.3 through 0.2.3-alpha.4; built and tested on 0.2.3-alpha.4.

### Added

- Settings → Oh My Claude → Ask before using a folder's own files, off by default. Turn it on if you open repositories you did not write yourself: dsh never shows Claude Code's trust question, so without it a cloned repository's `.mcp.json` servers and settings hooks run on the first message. With it on, a folder that Claude Code has not trusted, and that you have not trusted from the plugin, starts Claude with your user settings only (`--setting-sources user`). The folder's `CLAUDE.md` files (and those in the folders above it), `.mcp.json` servers, hooks, settings, commands, skills and agents wait. When the session opens, a card above the composer lists them with a Trust folder button, so trusting before the first message lets that message load everything. Trusting adds the folder to the plugin's list (`trusted-folders.json` in the state folder); `~/.claude.json` is not written. A folder trusted in Claude Code runs as before, and a Claude Code too old to leave project settings out is not started in an untrusted folder. Tested with Claude Code 2.1.339: a folder whose only project file is a `CLAUDE.md` shows the card as soon as the session opens, and after Trust the first message sees that file. With the switch off, Claude starts with the same arguments as before.

### Changed

- A session on dsh's full-access shield whose Claude runs in auto mode now refuses an action that auto mode asks about, instead of allowing it. Since Claude Code 2.1.337, auto mode asks where it used to refuse when its safety check cannot judge an action, and full access would have run exactly those actions unchecked. Claude is told why. Bypass mode is unchanged.
- The dsh hooks line in Diagnostics checks eight more of the dsh hooks the plugin depends on: the closing line under a finished turn, the cost pill's anchor, the message anchors ultrathink reads, the text selection actions, the speed reading, the Back to bottom slot, and the running glyph on a sidebar row and the session panel toggle's glow while work runs. A hook that shows only in a certain state is checked once that state is on screen.
- A phone notice's title now ends with the workspace's folder name, so a phone shared by several workspaces says where Claude finished or is waiting. Only the last folder name goes out, never the full path.
- The Rewind confirmation now says that edits made by subagents are not undone, alongside shell commands and hand edits.

### Fixed

- Picking Bypass on a Claude session whose turns moved to a second Claude account now gives the next turn full access. The session's old process on the first account kept running and answered the shield with the access mode of its last turn, so a Bypass pick that matched it never reached dsh, and the next turn asked for approval on every command. A turn on one account or box now ends the session's idle process on the others (one still running a turn, a background task, a session cron or a scheduled wake is kept), the shield always moves dsh's access mode, and every account reads dsh's current one. After a Bypass pick the running process cannot take until the next turn, the permission label shows Bypass at once instead of the old mode. Thanks to @panzport (#409)
- The card that names the background tasks a Claude process took with it when it ended now shows above the composer, and stays until the next prompt or ×. It only showed when another card was already up, and then the dock's next refresh, within 30 seconds, took it down again. Tested by killing a Claude process during a background `sleep`: the card appears within a second and is still there 45 seconds later.
- The running spinner on dsh's Plugins page, in Automation tasks and in the Trajectory view's history loader keeps dsh's own colour while a Claude session is open, instead of taking the Claude look's accent.
- Diagnostics no longer reports the message styling and the context ring as missing dsh hooks while a session's first turn is still running.
- The Settings cards (Boxes, Session browser, Changelog, Report a problem) now give screen readers their visible title and summary as the button name, and read open or closed from the button state. They used to announce "Show Boxes" or "Hide Boxes", which did not match the text on screen.
- The selected kind in the Boxes add form (SSH, Tailscale, WireGuard, Link) now takes a deeper shade of the accent, so its label reads at 4.9:1 in light mode and 5.2:1 in dark mode instead of 3.1:1 and 3.9:1. Screen readers now hear which kind is selected.
- The "(experimental)" note beside Terminal mirror in Settings is now grey instead of the error red, which read at 4.2:1 in dark mode.
- Under the Claude look, a button's text in Settings, the plugin panel and the Claude update and sign-in cards now takes a deeper accent on hover and keyboard focus, and so do the composer's slash-command and file chips. Measured at 4.9:1 to 6.0:1 in light and dark mode; the plain orange read 2.8:1 to 4.5:1. The selected kind in the Boxes add form keeps its fill under the pointer.
- A phone notice no longer carries a token or a private key that Claude read from a file. GitHub, npm, AWS, Slack, Anthropic and other `sk-` keys, Bearer headers and private key blocks read as `<token>` or `<private key>` in the title and the detail, on the webhook and in Web Push, whether or not secret masking is on. The problem report masks the same shapes.
- The webhook no longer follows a redirect to another port on the same host. A redirect from `http` to `https` on the default ports is still followed.
- The Rewind tab's labels and its confirmation, and prompt recall, no longer show the notes dsh adds to a prompt: the time note of dsh 0.2.3-alpha.4 ("Time sampled while preparing turn 1, step 1: …") and the note after a model switch ("[model changed: …]"). A restored session keeps the time note apart from a slash command's arguments.
- Log in from Settings works again with Claude Code 2.1.339, which prints its sign-in link on claude.ai instead of claude.com; the button used to wait 15 seconds and then fail.
- A box with no Claude Code installed is now named `Oh My Claude (Claude Code not found)` in the model picker, and its model list points to Settings → Oh My Claude → Boxes instead of telling you to log in. That row shows the install command for the box's system with a Copy button. A Claude Code that is installed but cannot start, such as an npm install whose `node` is not on the PATH dsh runs with, is named `Oh My Claude (Claude Code cannot start)`, and both the model list and the Boxes row show the shell's error.
- Claude Code installed after dsh started is found on the next Retry, Settings refresh or turn, without restarting dsh. The same holds when the `claude` that was found moves.
- A turn whose `claude` cannot start now ends with the reason, such as `spawn /home/you/.local/bin/claude ENOENT`, instead of `claude exited -1: no output`.
- `claude` installed through pnpm, mise, asdf, fnm or nvm is found when dsh runs without your shell's PATH, as a service or from the macOS Dock.
- A `claude` path with a space in it no longer reads as "not on PATH" in Settings, and Log in works with it.
- A `command` setting that starts with `~/` now starts Claude Code on this box; it failed with ENOENT, since nothing expanded the `~`.
- Log in errors ("login did not start", "invalid code", "no login in progress") are shown in Chinese when dsh is set to Chinese.
- On Windows, where there is no `script`, Log in runs `claude auth login` over plain pipes, and on any box whose `script` ends before printing the link (Apple's refuses a socket stdin) it tries plain pipes once.
- When Claude Code refuses to run a `git` or `bwrap` that moved or was newly installed, a card above the composer offers Accept, which runs `claude accept-program` with the path Claude Code named on the machine the session runs on, and Show what changed. After Accept, send the message again: it starts a fresh Claude Code process.
- The README and docs/configuration.md no longer point to `~/.dsh/settings.yaml`, which dsh 0.2.3 imports once and renames. They say where dsh now sets the default model and the subagent models. The terminal install steps no longer name a `dsh-web.service` unit that dsh does not ship.
- A Claude session whose turn has ended but whose Claude subagents are still working now shows its running spinner in the Claude look's accent in the sidebar, as it does while its own turn runs. The running subagent rows in the session panel's Subagents list take the accent too. A subagent on another provider keeps dsh's grey.
- A Claude session no longer gets a second Claude process when a side question, a recap or a compaction starts one while a turn is starting it too. The second process used to run outside the Claude processes list, never ended when idle, and wrote into the same session.
- A Claude process that holds a session-only scheduled task (CronCreate) or a `/loop` wake is no longer ended when idle, which lost the task. It now stays until the task is deleted or due, and the Claude processes view lists it as Background. A dsh restart keeps the task; if dsh stays down longer than `processIdleMs` (at least five minutes), the keeper ends Claude and the task with it. When the process cap needs room, such a process is ended only after every process that holds nothing.
- A Claude process whose turn failed before it started is no longer kept from the idle reaper and the process cap until the session's next turn.
- The Tasks tab now lists a session's own scheduled tasks (CronCreate), named by their job id. It listed none before. Only the tasks the session's running Claude process made are listed, since they end with it; a task cancelled with CronDelete, a one-shot task that has fired, or one past the 30-day expiry is left out.
- A finished subagent's process is no longer ended by the idle sweep while a new turn on it is starting.
- A side question, recap or compaction that has to wait for memory before it can start Claude now gives up after 30 seconds, and a compaction's Stop ends the wait. Other Claude sessions on the box used to queue behind that wait for up to the full wait time.
- Searching Claude transcripts finds a word that holds a quote mark or a backslash, a word with a capital `İ` (as in `İstanbul`), and an accented or Cyrillic word when dsh-web runs under a C locale. The quick file filter in front of the search read these words differently from the transcripts and skipped the files that held them, and a repeat search kept skipping them until the file changed. The filter now runs under a UTF-8 locale when the box has one.
- Settings → Lighter subagents lists the plugins installed in every account's Claude config dir on this box, not only the default one, and switches off the MCP plugins installed in an extra account's own config dir for that account's subagents. Both used to read the default Claude home only.
- A Claude Code slash command that no Claude session has listed for 30 days leaves dsh's command menu at the next restart. The saved list of bridged commands used to keep every name it had ever seen, including commands from a project that was since deleted.
- The plugin's one-turn helper calls to Claude Code (a session title made on the title model, a compaction summary) no longer send an extra request for a session title of their own. Under the plugin's entrypoint, Claude Code 2.1.339 asked the model to title every new session, even one that keeps no transcript.
- A Claude session no longer hangs in compaction when a message reached Claude Code just as its turn ended. Claude Code runs that message as a turn of its own before `/compact`, and a dsh tool it called there waited on dsh, which waited on the compaction, until dsh restarted. dsh's compaction now waits until that turn has run. Thanks to @panzport (#411)

## [1.7.5] - 2026-12-07

dsh: runs on 0.2.3-alpha.3 through 0.2.3-alpha.4; built and tested on 0.2.3-alpha.4.

### Fixed

- A turn Claude starts on its own, when a background task it launched finishes, now shows while it runs: the session is marked running in the sidebar and its output streams. dsh used to show the session idle for the whole turn and then the reply all at once.
- On dsh 0.2.3-alpha.4, which replaced the session panel button's running dot with a glow circling the button, the glow takes the Claude look's accent in a Claude session, as the dot did. The running spinner beside a Claude session in the sidebar and in the conversation, which 0.2.3-alpha.4 draws differently, is in the accent again too. 0.2.3-alpha.3 keeps both as before.
- The first Claude turn after dsh starts no longer logs React error #185 in an open tab. The plugin adds Claude Code's slash commands to dsh's menu one at a time, 25 ms apart, instead of about 200 in one go: each one made the tab reload every session's command list, and the burst overran React. The full list reaches the menu within about five seconds.
- `mcp__dsh__wait_agent` called from a Claude session answers again on dsh 0.2.3-alpha.4 instead of failing with `Cannot read properties of undefined (reading 'ids')`. The bridge now gives each tool call it runs itself the root call id dsh's tool expects.
- Claude is no longer told that dsh's subagent tools take `run_in_background: false` for an inline answer when they have no such field. The guidance now says the tool returns the child's name at once and the answer arrives as a completion notice.

## [1.7.4] - 2026-12-04

dsh: runs on 0.2.3-alpha.3; built and tested on 0.2.3-alpha.3.

### Changed

- A finished dsh subagent or team member gives its Claude process back a minute after its last turn, instead of holding it for 30 minutes like a session you work in. Each one keeps its own Claude Code and MCP servers running; on the box this was measured on, that came to about 380 MB each, so 20 finished workers held about 6 GB. Messaged again later, it resumes from its transcript in a few seconds. The minutes are a new field, Settings → Oh My Claude → Finished subagents (1 by default).
- Starting many subagents at once no longer slows the Sessions tab and the other session lookups: requests that arrive together share one read of dsh's sessions, and a burst of new sessions drops the kept list once more after the last one instead of once per session. With 20 spawned at once the session list took about 205 ms instead of 25 ms.
- In a Claude session, the dot dsh puts on the session panel's button while background jobs or subagents run takes the Claude look's accent instead of dsh's blue, like the running glyph already does. It follows the working-row colour switch.
- The Sessions tab, the Restore list and prompt recall in a new session come up faster. Listing transcripts used to read the start of every transcript on each open; it now reads only the ones that changed since the last list, and reads them all in the background 20 seconds after dsh starts, so an open after that is quick even right after a restart. Measured on a box with 2,125 transcripts: the Sessions tab's list in about 20 ms instead of 1.5 s, one project's in a few milliseconds instead of 310 ms.
- Searching transcripts in the Sessions tab answers in about 15 ms after the first search in a workspace, instead of about 4 seconds every time, and that holds across dsh restarts. A search keeps the searchable text of the transcripts it read, about 1% of their size, saves it under the plugin's state directory (`search-records.json`, readable by you only) and reads again only the transcripts that changed since; the others are only checked with grep for the word, which across every project on a box with 4.9 GB of transcripts takes about 1.5 s.
- Settings, files, tasks, status, history and recall requests that name a project or session answer about 90 ms sooner. Each one used to read every dsh session record; that list is now kept until dsh makes a session, or for up to 30 seconds.
- The Tasks tab's list of earlier subagents opens without reading the session's whole transcript when the session never ran a subagent.
- A search across every project is complete and quick once the background read after the first one finishes, seconds later. Matches past the 400 a search reads are read in the background after it answers, and a transcript grep found without the word is not grepped again for that word until it changes. Measured over 2,138 transcripts: the first search 10.8 s, one 20 seconds later 134 ms with all 1,438 matches, where it used to take four searches to settle at 175 ms.
- Server text on a dsh no browser tab has reported a language to reads dsh's settings at most once a second, instead of on every string.
- A running Claude turn costs the browser far less. The working line's spinner and figures replaced their text nodes on every frame, and Chrome answered each one by restyling the whole chat item; they now change the text in place. At phone speed a running session went from about 8.9 s of work in 10 idle seconds to 4.1 s (3.3 s without the plugin), and typing 60 characters from 9.1 s to 4.0 s (3.1 s without it).
- Typing in the composer no longer re-reads every prompt the session has sent to colour `ultrathink`, and no longer looks up the speed figure on every keystroke.

### Fixed

- The working line that stands in above the composer once you scroll up now sits at the same height as dsh's own working line at the bottom of the chat. It was 6px lower, so the line jumped a little each time one replaced the other.
- The context card above the composer goes away as soon as the session's context is compacted. dsh compacts either after a turn or at the start of the next one, before its first step, and in both cases the card kept the full figure it had read before: after a turn until the next one, and at a turn's start until that turn ended, however long it ran. The plugin now tells the session's tabs when a compaction finishes, and the card drops at once, mid-turn included.

## [1.7.3] - 2026-12-03

dsh: runs on 0.2.3-alpha.3; built and tested on 0.2.3-alpha.3.

### Added

- Settings → Oh My Claude → Lighter subagents, a switch that is off by default: make each dsh subagent's Claude lighter by loading only dsh's tools or the MCP servers you tick, switching chosen Claude Code plugins off in subagents, and, on Linux with systemd, starting subagent keepers in a slice you set limits on. Your own sessions keep everything. Off by default.

- A Claude processes section in the Diagnostics tab lists every live Claude process with its session, state, age, idle time and memory (its own and its child processes'), shows the box's free memory, and ends idle processes one at a time or all at once. A process mid-turn ends only after a second, confirming click.

- Settings → Oh My Claude has an optional "Wait for free memory before starting Claude" switch, off by default. Turned on, a new local Claude Code process waits while starting it would leave the machine with less free memory than a reserve you set (default 3 GB, capped at 8% of the machine's memory), so a burst of sessions or subagents cannot start more processes than the machine holds. The session's status line says it is waiting, Stop ends the wait, and after the longest wait (default 10 minutes) the turn stops with an error naming the free memory. The block shows the machine's free memory and lets you tune the reserve, the per-process estimate and the wait; changes apply to the next process with no restart. Works on Linux, macOS and Windows.

- The Tasks tab lists running tasks first, each on two lines like the Claude processes list (state dot, title, tokens, Output and Stop, then "Running 2 min" or "Done 1 min ago"), and shows how many tokens each background task or subagent has used, and how many the session's background work has used in total, so a subagent swarm's cost is visible while it runs. The figures are the ones Claude Code reports with each task update; no extra requests are made.

- When Claude Code ends while background work is still running (a crash, an eviction to make room for another session, a respawn after a model change), a card above the composer names the tasks that were stopped, until your next message. Your own Stop raises no card. Before, they vanished from the Tasks tab without a word.

- Phone notices: choose which events send one (a turn finishes, a turn ends with an error, Claude waits for an approval, asks a question, or has a plan to review). Every event stays on until you turn it off, so a box already set up keeps sending what it sent. A turn that ends with an error now says so instead of "finished".

- Phone notices can include the question Claude asked, or the last line of its reply. Off by default; Settings says that text goes to the push service and the webhook.

### Changed

- When dsh asks to compact a Claude session while Claude Code is mid-turn, the row now says plainly that Claude Code compacts with its own /compact once the turn ends, and those compaction rows, and the errors for a turn already running, a stopped Claude Code process and a removed remote workspace, read in Chinese when dsh shows Chinese.

- Each session's keeper, the small process that holds Claude across a dsh restart, now uses less memory: about 13 MB of its own instead of 14 MB when it starts, and 17 MB instead of 28 MB after relaying a long session's output. It starts Node in a memory-saving mode, at the cost of a little more CPU per line it passes on.

- Ctrl+R's workspace and machine-wide history, and Up in an empty composer, open fast after the first time. Each transcript's prompts and each session log's are kept until the file changes, so an unchanged history no longer reads and re-folds up to 30 transcripts on every request (on a box with 88 MB of recent transcripts: 1.7 s, during which every live session's stream paused, down to a few milliseconds). The kept prompts are capped at a few tens of MB.

- Settings → Phone notices now says what a push and the webhook receive and who can read them, and warns when the webhook is plain http to an address on the internet.

- The webhook follows a redirect only to its own host; one to another host ends the send.

### Fixed

- A message sent while Claude works now reaches Claude together with the line dsh-message-context adds naming who sent it and from which chat, and with a recall plugin's notes. It used to go to Claude the moment it arrived, before those plugins ran, so the sender line followed one model call later as a separate message, which Claude read as empty or took for the header of the next message. A message from someone other than you (a Telegram or Matrix chat, for example) now waits until Claude's running tool returns, then goes in one piece: the sender line, the words, then the notes. Your own typed messages still go at once unless a plugin is seen adding notes to them; from then until dsh restarts, they wait too. Waiting costs one model call. Thanks to @soffits (#375)

- Accessibility and language fixes. Ctrl+R's history search is now a proper combobox: a screen reader reads each prompt as the arrows reach it and hears how many match. The update card no longer animates its countdown bar when the system asks for reduced motion, and that setting now takes effect without a reload. Switches and box colour swatches take a tap over 24 px without looking any bigger. The text the server writes (the plan review dialog, login failures, model errors) now follows the language dsh shows even when no language was picked in Settings, and the "Claude isn't running" and shield errors are translated. Small accent-coloured text is a shade darker in light mode so it stays readable.

- A Claude session restarted in place (a model switch, a retry) now survives the next dsh restart. The previous Claude's keeper lingers 3 seconds after its Claude ends, and on its way out it wrote its own exit over the new keeper's record and deleted the new keeper's socket. The next dsh start then read the session as ended and dropped the live Claude, or could not reach it. A busy box made the overlap more likely.

- A wake, restart or limit notice no longer falls back to the old message format when the plugin cannot read the session's log version. dsh 0.2.3 refuses that format and fails the turn the notice opens; every notice now uses the form current dsh accepts.

- A device can only subscribe through a real browser push service: Google's FCM, Mozilla's autopush, Apple's web push or Microsoft's WNS, on its push path, with no port or user name in the address. Any other host under the same company domain (Google Cloud Storage, for one) was accepted before.

- Claude no longer reads a subagent's report, a background job's line or another notice that arrives while it is working as a message from you. Claude Code 2.1.333 passes any unmarked mid-turn message on as "The user sent a new message"; the plugin now marks the text you did not type, and Claude Code hands it over as coming from another source. Messages you type mid-turn are unchanged.

- The second opinion no longer sends new files that look like secrets to the reviewing model. A `.env` (not `.env.example`), a key or certificate store (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.keystore`), an SSH private key (its `.pub` still goes), `.npmrc`, `.netrc`, `.pgpass`, `credentials.json`, `kubeconfig`, or any file holding a private key block stays on the box, and so does a symbolic link's target or a file reached through a linked folder outside the workspace. The card lists each file it left out and why.

- A subagent that finishes a turn and then waits on agents it started (Claude Code 2.1.333 and later) is no longer shown as completed. Its Tasks row stays running, its block in the transcript says it is waiting on its agents, and the update no longer wakes an idle session.

- The plugin's state no longer grows with every session ever made. The cost rows of sessions deleted from dsh are dropped once per start (capped at 3,000 sessions), and a turn end no longer re-reads the whole cost file before writing it.

- Branching a Claude session at an earlier turn now rewinds Claude to exactly that turn. The copy of Claude's history was cut by counting prompts, and the count drifted: in testing, 21 of 23 branches kept turns from after the branch point, so the branched Claude remembered work its conversation did not show. The cut now follows the branch point's last tool call.

- A branched Claude session no longer keeps a later turn whose prompt repeats one from before the branch point, such as a second "ok" or "continue". Each prompt the branch kept now matches one turn in Claude's history, so the repeat ends the copy.

- The usage meter's history is no longer wiped when its file cannot be read for a moment (too many open files, a permission or disk error). Only a missing file starts a fresh history; any other failed read is retried, and nothing is written over the file until a read succeeds.

- A session rebuilt from its Claude transcript (restored after its dsh session was deleted, or reseeded) now shows the messages you sent while Claude was working, each opening the exchange Claude's answer to it belongs to. In testing, a third of a session's prompts went missing that way. dsh's own notices, which reach Claude the same way, stay out. This works for messages sent from this version on; older transcripts do not record which messages were yours.

- Reopening a session from the Restore tab no longer adds a turn the session already has. A slash command sent bare (dsh's session context or model-change note attached to it), a model switch, an image sent alone, and Claude Code's compaction summary each read as new, and the turn was appended a second time with all of Claude's steps in it. A session restored or mirrored from a terminal transcript no longer shows the compaction summary as a message you sent, and the steps after a compaction stay in the turn they belong to.

- Up in an empty composer and Ctrl+R's history bring back every message you sent in a Claude session. A message sent while Claude was working, with or without a pasted image, was skipped, and a prompt with a pasted image came back with the long note about where the image was saved attached to it. Both now read each Claude session's prompts from dsh's own session log, which holds them as typed, in this session's history, the workspace and machine-wide history, and a new session's recall of the workspace's latest session.

## [1.7.2] - 2026-11-30

dsh: runs on 0.2.3-alpha.3; built and tested on 0.2.3-alpha.3.

### Changed

- The Node the plugin declares is 24.9, up from 22.15. Nothing changes for anyone running dsh: dsh 0.2.2 and later already need Node 24.9, so the old figure promised a Node the plugin never ran on.
- Needs dsh 0.2.3-alpha.3 or newer. That dsh changed how plugins read its tool list, and the plugin now reads it the new way, so a box on an older dsh is not offered this release.

### Fixed

- On dsh 0.2.3-alpha.3 Claude sessions see dsh's tools again (subagents, background jobs, the user's MCP servers and the rest). dsh removed the call the plugin used to list them, so Claude Code reported "listing their tools failed" for the dsh server and every dsh tool was missing from the turn.
- On dsh 0.2.3-alpha.3 Claude is no longer offered dsh's `apply_patch` beside its own Edit. That dsh turns `apply_patch` on by default, and the plugin hides dsh's file tools only by name, so the new one came through and could run two patches at once.
- The cost pill's accessible name starts with the figures it shows, so voice control can find it by what is on screen; the breakdown follows, as before.
- A test file run on its own (`bun src/x.test.ts`) no longer writes into the live state dir under `~/.local/state/dsh-oh-my-claude`. Without `DSH_OMC_STATE_DIR` it gets a temp dir, removed when the run exits; before, only `bun run test` set the variable, so a single-file run could add test sessions and resume lines to the running plugin's files. Thanks to @soffits (#359)

## [1.7.1] - 2026-11-27

dsh: runs on 0.2.2-alpha.2 through 0.2.3-alpha.2; built and tested on 0.2.3-alpha.2.

### Added

- The plan usage popover shows how earlier windows ended: a strip of bars under each 5-hour and weekly window with the typical figure, recorded per login on the box. Point at, tap or arrow through a bar for its date.
- A second opinion on Claude's changes. Pick a model from dsh's other providers under Settings → Oh My Claude → Second opinion, and after each Claude turn that changes files a card above the composer offers that model's review of the turn's diff, with Send to Claude on each finding. Off by default; each review uses the picked provider's tokens.
- Test gate: switch it on for a workspace in Settings and save a test command, and before Claude ends a turn there in Auto or Bypass mode the plugin runs it. While the tests fail Claude keeps fixing, up to three tries by default; a card above the composer shows the run and, when the tries run out, offers Rewind. Off by default.
- Phone notices. With the switch on in Settings, a finished turn, an approval, a question or a plan review reaches your phone or another computer with no dsh tab open, through Web Push (no app and no account; the push service only sees ciphertext) or a webhook (plain JSON to the URL you set) such as ntfy, Home Assistant or n8n. A notice waits a minute by default and goes out only if you have not answered or sent a new message by then. Off by default.

### Changed

- On a phone, the plugin's buttons, tabs and fields are big enough to tap, MCP server and skill rows wrap so names stay readable, the panel grows taller, and the cost pill shows the session total instead of a cut-off figure. History search, which needs Ctrl+R, can be opened from the Rewind tab on a touch screen. The desktop look is unchanged.
- When dsh restarts a Claude session with `--resume`, a tool call a hook held back in the last session no longer runs on its own. Claude Code 2.1.328 started running such calls on resume; the plugin now switches that off for every Claude it starts, here and over SSH, since a restart is not someone choosing to carry on.
- In plan mode, Claude can now call dsh 0.2.3's `list_session` and `list_workspace`, which only list session and workspace names.
- With reduced motion turned on in the system, the Claude Code update card's closing bar no longer animates. The card still closes after ten seconds, and hovering or focusing it still holds it open.
- An added model with a context size of 200K or less now also tells Claude Code it is not a 1M model. From Claude Code 2.1.323 a model name the CLI does not know is taken for a 1M model, so a 200K model behind a proxy could miss its compaction and fail turns.

### Fixed

- Dates and times the plugin shows (plan resets, update history, task runs, box and device lists) now follow dsh's language setting instead of the browser's.
- Prompt history search (Ctrl+R) tells a screen reader which prompt the arrow keys picked.
- The usage popover no longer says a window resets "in 2 h 60 min"; minutes that round up to the hour carry into it.
- The cost dialog's labels and footnote read at WCAG AA contrast in light mode; dark mode looks as it did.
- Rebuilding a Claude transcript from dsh's log no longer leaves every older copy behind. Each rebuild moved the previous transcript aside as `<id>.jsonl.replaced-<time>` and kept it forever; now the two newest copies of that transcript stay and older ones are deleted.
- The cost pill now follows a login change made in Boxes, Accounts or another tab, switching between plan and API pricing without a page refresh.
- Tighter trust edges between sessions, servers and boxes. A session opened with `open_session` now starts with a line saying which session sent its first message, as `prompt_session` already did, so it no longer reads as typed by you. An MCP server's sign-in link opens only when it is an http or https page. The tool bridge compares its key in constant time. Replies from another box are read up to 16 MB and refused past that. An SSH box's Claude login token now reaches the box on the connection's input instead of its command line, so it no longer shows in `ps` on either machine.
- The plan usage no longer turns up in another plugin's popover. The context ring was matched by any dialog button whose own svg held two circles, so a plugin button with a two-circle icon could be taken for it, get the usage block and be read out as "N% of context used". The ring is now the button whose second circle carries `stroke-dasharray`, which dsh's meter draws its reading with. Thanks to @soffits (#346)

## [1.7.0] - 2026-11-22

dsh: runs on 0.2.2-alpha.2 through 0.2.3-alpha.2; built and tested on 0.2.3-alpha.2.

### Changed

- The accounts guide now says to move a hand-written mount into Settings before updating from dsh's Plugins page. With a second mount written by hand in `cordis.patch.yml`, Update on dsh 0.2.2-rc.5 stops at "Could not remove" and leaves the plugin uninstalled. An account added from Settings has no row in the patch, and the same update goes through. To get the plugin back, install `dsh-oh-my-claude` again from Add plugin and choose Enable now. Thanks to @taseenb (#341)

### Fixed

- With a plugin that puts its own login in front of every dsh route, such as @xgone/dsh-remote, Claude sessions got none of dsh's tools: the CLI's MCP client carries no login cookie, so the gate answered the bridge with 403 and Claude Code listed the `dsh` server as needing authentication. Once dsh's web server is up, the bridge now checks that its own route answers, and when something else answers instead it serves new Claude sessions from its own 127.0.0.1 port, as it already did under DSH Desktop. A dsh with no such gate keeps the web server route. Thanks to @msyzzm (#338)
- A session could be named after raw JSON such as `{"title":"..."}` or just "```json" when its title came from the quick one-shot title call, which runs while the session's Claude is still starting. That call now unwraps a JSON answer or a code fence before dsh takes the first line as the name.
- On dsh 0.2.3, a session in engine mode (`systemPrompt: dsh`) lost most of dsh's system prompt at the first change to it, such as a model switch. dsh 0.2.3 sends a changed prompt as only the parts that moved, and the plugin read that as the whole prompt, so Claude Code was started again with one changed paragraph. The plugin now folds the parts together the way dsh does. dsh 0.2.2 sends whole prompts, and nothing changes there.
- Recalling a session's first prompt with Up brought it back with dsh's session details attached, a `<system-reminder>` block nobody typed, and the Rewind tab could show that block in the first row's label. Both now show only what was typed.
- On dsh 0.2.3, plan mode lets Claude call `cordis_inspect`, the read-only tool that replaces `cordis_inspect_list` and `cordis_inspect_query`.

## [1.6.10] - 2026-11-21

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.5; built and tested on 0.2.2-rc.5.

### Fixed

- On a dsh whose web server checks logins itself (current dsh master, which removed `connection.requestRejection`), the switches on the Oh My Claude card in Settings flipped back as soon as they were clicked, the usage, status, accounts and changelog panels stayed empty, and Claude sessions under plain `dsh web` could not reach dsh's tools. Every plugin route answered an empty 400 and the MCP bridge a 401. The routes now leave the login check to dsh when it does it, and still make it themselves on an older dsh. The MCP bridge route tells dsh it needs no login cookie, since the CLI has none; its own key and dsh's host check still guard it. Thanks to @fancn (#334)
- A mount configured with `configDir: ~/.claude`, the default dir written out, failed every turn on macOS with "Claude Code is not logged in" while Boxes showed it logged in. Handed that dir, Claude Code looks for its login under a Keychain name of its own and misses the one `claude auth login` saved. The plugin now hands Claude Code a config dir only when it is not the default, as its own Settings calls already did, so its sessions now read MCP servers and project trust from `~/.claude.json`, as a terminal does; a server added from inside such a session before this fix is in `~/.claude/.claude.json` and needs adding again. With `ownTranscripts` on, sessions on macOS now find the login too. Thanks to @taseenb (#328)

## [1.6.9] - 2026-11-20

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.5; built and tested on 0.2.2-rc.5.

### Added

- Accounts in Settings → Boxes. Add account, under This box, takes a name and a config dir and mounts a second Claude Code login at once, with no dsh restart and no edit to `cordis.patch.yml`. Each account has a row showing who is logged in, with Log in, Log out and Remove; it appears in the model picker under its name and its sessions get dsh's tools. A mount written by hand in `cordis.patch.yml` is listed too. Thanks to @taseenb (#328)
- Box colours. Each box tints its Claude model names in the model picker and in the composer's model chip, so a session shows which box or account it runs on. Boxes nobody picked a colour for get a shade of the accent; a colour can be picked from the swatch beside each name in Boxes, or from the Box colours list under Customize.

### Fixed

- After a hot reload of the plugin, every session that was already open logged `command "compact" is already registered in this scope` at its next turn. The agent-scoped `/compact` lives under the agent and outlasts the instance that mounted it, so the new instance mounted a second one. It now finds the first, and the typed `/compact` marks the instance mounted now, so dsh's own compaction check stands down instead of compacting a second time on top of the CLI's. Thanks to @soffits (#332)
- A session switched to Claude after another provider made tool calls in it no longer fails every turn with `400 ... tool_use.id: String should match pattern`. Call ids the API refuses, such as the `call_…|fc_…` ids of Responses-API models, are rewritten to ones it takes when the history is handed to Claude. Thanks to @ThirteenCh13 (#325)
- `open_session` called without a prompt now fails before creating anything. It used to open a new session whose first message was the text "undefined". Thanks to @soffits (#326)
- A second account mounted with its own `providerId` works on macOS. Its sessions keep their state one folder deeper, which made the keeper's socket path 107 bytes, past the 103 macOS allows, so every turn failed with "keeper ... did not answer". A socket path that will not fit now goes in a short private folder (the login's runtime dir, or the per-user temp dir). A keeper that cannot listen also ends its Claude process instead of leaving it running, and the error now carries the keeper's own reason. Thanks to @taseenb (#328)
- Logging This box out no longer stops the sessions of a second account that has its own config dir, and the Models block and the new-session default name that account instead of showing a second "This box".
- Plugin and MCP server changes made in a session on a second account (a toggle, an uninstall, a marketplace add or remove, an MCP server add or remove) now land in that account's config dir. They used to change This box's `~/.claude`, while the panel kept showing the account's settings unchanged.
- The Access menu stays on its button while Claude writes a long answer. With the menu open, each streamed line scrolled the chat and Chrome carried the menu up with it, until it left the screen.

## [1.6.8] - 2026-11-19

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.5; built and tested on 0.2.2-rc.5.

### Fixed

- A Claude process that keeps working through a dsh restart no longer burns its turn on refused dsh calls. Until its turn was continued, dsh had no agent for the session and the bridge answered every call with "no live agent for session", so the model retried a few times and ended the turn reporting that its tools were gone. The bridge now holds such a call (from a session whose Claude process this plugin still runs) until dsh has the agent again, for up to three minutes, and the post-restart reconnect waits while the bridge has a call of the session open, so it no longer cuts the held call. A session dsh never brings back waits once; its later calls are refused at once. Thanks to @soffits (#323)

## [1.6.7] - 2026-11-18

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.5; built and tested on 0.2.2-rc.5.

### Fixed

- A restart no longer wakes a session whose turn had already ended. When the plugin reattached to a Claude process that kept running, a finished background job queued in it was enough to send the "dsh restarted and reattached ... Continue where you are" notice, and a subagent its parent had interrupted went back to the task it was told to drop. Only a turn that was still running when dsh went down is resumed now; after a Stop, an abort or a finished turn the session stays attached and is not told to continue. A reply Claude finished on its own while dsh was away still shows, under the background-task notice, and a turn still running when dsh went down is woken even when its Claude is reattached late. Thanks to @soffits (#321)
- A restart no longer throws away what a reattached Claude wrote while dsh was away when anything in its start settings had changed (an instructions file edit is enough). The turn that exists to show that output replaced the process first, so the reply was lost and the turn came out blank; it now keeps the process and the next prompt replaces it. Thanks to @soffits (#321)

### Changed

- The notice that opens a turn when Claude replies on its own after a background task now says it comes from Oh My Claude, that nobody sent a message, and names the task that finished by the description it started with. The old one-line notice read like an empty message from someone when a model went back through the session's history. Thanks to @soffits (#320)

## [1.6.6] - 2026-11-17

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.4; built and tested on 0.2.2-rc.4.

### Fixed

- The prompt history search (Ctrl+R in the composer) shows what you type again. The scope button beside the search box took the whole line, which squeezed the box down to its magnifier, so typed text was hidden.
- Pages with long sessions stay lighter on slow devices during a turn. The stylesheet carried the rainbow and quote colours for the composer all the time, and while any such rule is in the page the browser works out highlight styles for every element on each style pass, which doubled the cost of every pass on a phone. The colours are now added only while something on screen uses them.
- Typing in the composer costs less with many sessions in the sidebar. Every render asked which session is open by walking all of dsh's sessions, and typing re-renders a dozen components per keystroke; on a phone-speed CPU that walk was about 35 ms of each character. The answer is now kept until dsh's session list changes, and the once-a-second session-notice check skips its walk the same way.
- After a dsh restart, a kept Claude process whose session has no open tab keeps its working `dsh` tools. The plugin used to send Claude Code a reconnect while dsh had no agent for the session yet; it failed, and Claude Code then marked a connection that would have worked as failed until the next turn. The reconnect now waits until dsh has the session's agent, and otherwise is made at the next turn as before. Thanks to @soffits (#313)
- A Claude session no longer flickers to dsh's blue and back while dsh catches up after a reconnect. On a slow phone link, or when the box is busy, dsh briefly reloads a session's model information; the plugin read that gap as "not a Claude session" every second until it filled, sometimes for several seconds. It now keeps the session's last known model until dsh says otherwise.
- The composer's stop button is the Claude colour from the moment a turn starts. It used to show dsh's blue for up to a second after pressing send, until a once-a-second pass repainted it; the colour now comes from a stylesheet rule.
- A message waiting beside the plugin's wake notice now reaches Claude. When Claude finished a background task and an Agent Team notice (or another plugin's message, or the reconnect notice) arrived in the same batch, the turn only showed Claude's reply and dropped the rest, because only a message typed by a person counted. A side question dropped such a message the same way. Anything not yet sent now goes on to a normal turn; messages Claude already got live are still not sent twice, and context dsh adds before a step (such as its time line after ten idle minutes) does not count. Thanks to @3161906213 (#311)
- The Claude usage panel no longer shows "usage endpoint rate limited" when it has seen figures before. The route keeps the last good reply and its 429 backoff on disk, so a dsh restart does not start blind, and while the endpoint is limited or unreachable it answers those figures marked as of their time instead of an error. Repeated 429s back off longer, up to 15 minutes unless Anthropic asks for more. A logged-out box shows that, not the old figures. The page no longer forces a refresh on every poll: it asks the route's five-minute cache, and tabs and sessions share one fetch, so several tabs or computers cost the account's usage budget one read per five minutes. Thanks to @soffits (#308)
- A Claude process kept across a dsh restart gets its `dsh` tools back. It was adopted before the tool bridge mounted, so the reconnect gave up at once and a subagent that had called a dsh tool while dsh was down stayed without one ("MCP server 'dsh' has disconnected"). The reconnect now waits for the bridge and stays owed until it lands, and the next turn makes it before its prompt goes out. Thanks to @soffits (#307)
- The context ring's popup shows the Claude usage block again while a subagent is running. dsh's subagent button also opens a dialog, and its activity dot made it look like the ring, so the plugin claimed that button instead: the real popup opened as dsh's own, and the subagent button was read out as "N% of context used".

## [1.6.5] - 2026-11-16

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.3; built and tested on 0.2.2-rc.3.

### Fixed

- A session whose Claude transcript is gone (cleared from `~/.claude/projects`, moved aside after a refusal) no longer restarts with the whole history flattened into one prompt. The plugin writes dsh's log as a Claude Code transcript, each message, reply, tool call and result as its own turn, and resumes it, sending only the new turn. Flattened, Claude read the conversation as one long block of text from the user, mostly tool output: replies to someone writing another language slipped into English for hours afterwards. Thanks to @soffits (#299).
- A restart no longer leaves blank turns behind. When the reattached process had output to show, the plugin queued a background-task notice and a "reattached" notice, and if a turn for another waiting message started first it showed that output itself. dsh still opened a turn for each notice afterwards, and they showed up as "Execution requested" rows with nothing under them. A prompt turn now takes back the notices still queued for output it already drew. Thanks to @soffits (#300).
- A dsh tool call that ran inside the bridge no longer shows up as text at the top of Claude's reply ("⤷ list_agents (ran in bridge)" followed by the whole result). It is drawn as the same tool row a relayed call gets, or folded into reasoning on a dsh that takes no tool rows from a provider. Fewer calls end up there too: Claude Code starts a call as soon as its block is written, and the second of two parallel calls used to arrive after the first had already ended the step, so it ran in the bridge. The step now waits until the whole message is in, and each relayed call is matched to its block by the tool_use id Claude Code puts on the request rather than by position, which had marked the wrong call as drawn and drawn the right one twice. Thanks to @soffits (#296).
- A subagent cut off by a dsh restart, or whose kept Claude finished while dsh was away, now continues: the wake goes through its parent with `subagents.sendMessage`, since dsh refuses to resume a subagent's session directly ("owned by subagent routing"), and the parent's own restart notice names the children already continued so it does not dispatch them again. Two wakes arriving together send one message. Thanks to @soffits (#297).

## [1.6.4] - 2026-11-14

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.3; built and tested on 0.2.2-rc.3.

### Added

- Run Claude as dsh's engine only for the dsh modes (agent presets) you tick in Settings. A session started in such a mode gets dsh's system prompt and tools, none of your Claude Code settings, prompts sent as written and thinking as summaries, and every other session stays as it is. Each mode has its own What it changes, so any change can be left out for one mode and kept for another. Thanks to @soffits (#286, #287)
- `refusalAsFailure: true` ends a turn Claude refused, or one a safety classifier stopped with no fallback model, as a failure with code `REFUSAL` instead of a normal stop, so a fallback plugin can carry the turn on another model. The refused attempt draws nothing, so the fallback can still retry it. The session's Claude transcript is then moved aside, never deleted, and the next Claude turn starts a fresh Claude session from dsh's log instead of resuming a conversation whose last word was the refusal. Off by default. Thanks to @soffits (#288)
- More config keys for running Claude Code as dsh's engine, all off by default. `verbatimPrompts: true` sends dsh's prompts as written (`client_composed`, as the Agent SDK sets it), so Claude Code expands no `@path`, runs no slash command and adds none of its own reminders to a prompt dsh already composed. `isolate: true` keeps the user's Claude settings, MCP servers and hooks out (`--setting-sources ''`, `--strict-mcp-config`) and passes the plugin's own instead, with auto memory, away summaries, commit attribution, telemetry and the other side channels off; dsh's copies of CLAUDE.md and of a skill body are then kept, since Claude Code no longer adds its own. `replayToolTextLimit` sets how much of each tool input and result a history replayed as text keeps (2,000 characters as before, 0 for all of it). `thinkingDisplay: summarized` or `highlights` passes `--thinking-display`, so dsh's reasoning rows show Claude's thinking instead of staying blank in `-p` mode; the flag is passed even though Claude Code 2.1.323 leaves it out of `--help`. Thanks to @soffits (#287)
- Four config keys for a dsh that uses Claude Code as its model engine and keeps its own harness. All default to what the plugin did before. `systemPrompt: dsh` sends dsh's system prompt in place of Claude Code's (`--system-prompt`, with the dsh tool guidance after it and the CLI's prompt snapshot off), so a persona or harness guidance set in dsh reaches Claude; a changed prompt starts a fresh process that resumes the conversation. `builtinTools` picks Claude Code's own tools (`--tools`), and a dsh file tool whose Claude Code counterpart is left out is offered over the bridge instead, run by dsh with its own cards, sandbox and approvals. `toolLoading: dsh` loads up front the bridged tools dsh itself loads up front, instead of Claude Code deferring every one behind ToolSearch. `followToolSet: true` restarts a session's Claude before its next turn when the dsh tools the bridge offers changed, since Claude Code lists them only once, at start. Thanks to @soffits (#286)
- `prompt_session` can switch the target session's model and thinking level before it sends the message, with optional `provider`, `model` and `reasoningEffort`. A long job can move to a stronger model for a hard step and back to a lighter one after, without opening a new session and losing its context. The session stays on the new model until it is switched again. Only that session changes: the default for new sessions stays as it was. Switching to a model dsh does not list, or to an effort the model does not take, is refused before anything is sent. Thanks to @huananhuxu-debug (#278)

### Fixed

- Claude sees the image when it calls a dsh tool that returns one, such as `read_image`, over the bridge. Only the text of a relayed result went back, so Claude got a line about an image it never saw. The images in dsh's result now follow the text as MCP image content. Thanks to @soffits (#285)
- Claude gets dsh's tools on a dsh web started with `--host <address>`. A server bound to one address answers only there, and the bridge always called 127.0.0.1, so the connection was refused and Claude ran with none of dsh's tools. The bridge now uses the address dsh web is bound to. Thanks to @soffits (#282)
- A dsh tool Claude calls that runs longer than five minutes, a subagent above all, no longer fails on Claude's side with "sent no response or progress for 300s". Claude Code 2.1.323 aborts an MCP call that stays silent that long whatever `MCP_TOOL_TIMEOUT` says, and a relayed dsh tool is silent until it is done. The `dsh` server entry now carries its own `timeout`, the same hour the plugin already sets. Thanks to @soffits (#283)
- A second dsh process booting the same profile, even a short-lived one such as `dsh web --help`, no longer takes the keepers the running server is attached to. The keeper serves whichever dsh connects last, so the server lost every live Claude and its running turns failed with "claude exited -1 while dsh ran its tool call". Each attach now records the process that made it, and adoption leaves a keeper alone while another live dsh holds it. Thanks to @soffits (#284)
- A hot reload of the plugin (a profile edit to its row, a toggle, a code update) no longer ends the turns that are running. The new instance killed every session's Claude as an "older keeper", so the running turn failed with "claude exited -1: no output", and a few seconds later an event built on the old instance threw from a timer and took dsh down. Keepers outlive a reload now, the step in flight reaches dsh through the new instance, and a step that still dies is resumed by the new instance without anyone typing. Thanks to @soffits (#284)
- Claude's tool calls show as tool rows again on a dsh installed with `npm install -g`. That install starts dsh through the `bin/dsh` link, and the plugin's check for dsh's session format looked for dsh next to the link instead of next to the file it points at. The check failed, and every tool call was drawn as plain text in the reply. Thanks to @soffits (#280)
- Another plugin's status label no longer picks up the running row's gradient. The Desktop tab's "Watching" label, for one, turned blue. The turn-status styling matched every polite `role="status"` region on the page; it now only claims one inside the conversation. Thanks to @soffits (#289)

## [1.6.3] - 2026-11-12

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.2; built and tested on 0.2.2-rc.2.

### Changed

- A router on an ssh box is that box's own. Each box is now asked where its Claude Code sends its requests, so CC Switch on this PC has no say over a box's model menu, and a router on a box gets what a local one gets: its names in the menu with Claude's rows set aside, its turns kept out of the Claude cost totals, the panel login kept from it, and the window set in Settings sent along. A box needs `curl` for the plugin to tell a router from a proxy that forwards to Anthropic.
- In plan mode Claude can list and read the terminals you run in dsh's side panel, which dsh 0.2.2-rc.2 adds as `user_terminal_list` and `user_terminal_read`. Both only read, so they join the tools plan mode allows. dsh ships the terminal panel in `@deepseek-ai/dsh-experimental-terminal-bundle`, so the two tools exist only on a profile that mounts it.

### Fixed

- `/compact` typed in a Claude session no longer ends with "This turn failed: content.filter is not a function". The compaction itself went through; the line Claude Code writes when it finishes was read as a tool result. Thanks to @huananhuxu-debug (#273)

## [1.6.2] - 2026-11-11

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.1; built and tested on 0.2.2-rc.1.

### Added

- In its last two weeks, the day your Claude sign-in ends shows under the account name in the plan usage popover (Claude Code 2.1.318 and later report it). Claude Code warns about it only in a terminal, so a dsh session learned of it from a failed turn.
- Add your own rows to the model picker, for a model that neither Anthropic's list nor Claude Code's lineup has, such as a name a local router like CC Switch sends to another model. Settings → Oh My Claude → Models in the picker has an Add a model form: the id passed to `claude --model`, and optionally the name the picker shows and a context window, picked from the common sizes or typed exactly. An added model shows once among the box's rows, with its size and a Remove on the row; the size can be changed there. Claude Code is started with that size, so the session compacts where the model really ends, not at an assumed 200,000. Each box keeps its own list and every browser sees it. `customModels` in the plugin config does the same for an install set up by file, and also takes effort levels. A model that only a `modelPicker.options` row in `settings.json` names now reports a context window to dsh as well (200,000 unless the catalog knows it), which dsh asks for before a session switches to it. Thanks to @chopstick1009 (#259).
- The model menu follows a router. With Claude Code going through a router that renames its aliases, such as CC Switch with routing on, the menu lists the router's models and sets Claude's own aside; with the router off it lists Claude's and sets aside the models you added for the router, which Anthropic would refuse. Switching the router while dsh is open updates open menus and Settings within a few seconds, no reload, and a session that was already running moves to the new destination on its next turn. Settings → Oh My Claude → Models in the picker says which state each box is in, marks the rows that are set aside, and has a switch to keep Claude's own models listed while routed. A gateway that renames nothing keeps every Claude row. Each of the router's rows has a context size you can set on the row: Claude Code otherwise runs it against the size of the Claude model the slot is named after (1M for Sonnet), which a local model overflows long before a compaction. Unset, it runs at 200,000. A turn a router answered is not priced: Claude Code attaches Claude's API rate to every turn whoever answers it, so a free local turn showed up as dollars in the session's cost. Those turns are tagged with the router they went through, counted for time and tokens, and left out of the money. Your plan's usage figures were never affected, since they come from Anthropic's own counter. A turn on a model that needs the router while it is off fails with a sentence that says so. A 401 on a turn that sent a router's or gateway's key (one set in a settings file's `env`) no longer marks the box logged out or asks you to log in again: the failure names the endpoint that refused the key and, when the address and the key come from two different settings files, says which ones. An error a router answers with is shown as the router's, with its own words kept, so a provider it cannot reach no longer reads as Claude failing.
- Claude can send a follow-up into a session it opened, and read the answer back. `prompt_session` queues a message behind the session's running turn or steers it into that turn; the session keeps its own model and context, so a correction does not cost a fresh session. The message arrives marked with the session that sent it. `wait_session` waits until the session goes idle or needs input and returns its latest replies, with the cursor to continue from. Thanks to @huananhuxu-debug (#255).

### Changed

- A Claude command or skill typed while a turn runs waits in dsh's queue for the turn to end. Edit that row so it no longer starts with `/name` and it now goes into the running turn as a steer, when dsh's "Send behavior while busy" setting is Steer; before, it stayed queued and the only way to steer it was to delete the row and type it again. With the setting on Queue it stays queued. A steer edited into a Claude command or skill line now waits in the queue for the end of the turn. The note a command leaves in the chat says it is queued when a turn is running; it said "sent to Claude Code" for a line that was still waiting and could be edited or removed.
- The spark button beside the composer no longer shows an orange dot on a new session whose workspace has Claude transcripts to restore. It looked like an unread-message mark, and it came back in every new session for the same transcripts. The panel still opens on Restore there. Thanks to @chopstick1009 (#264).
- When dsh has nobody to answer a permission request, the plugin logs a warning that names the tool and the session, once per session. The request used to be refused with nothing recorded, which made the DSH Desktop case in #202 hard to trace. Thanks to @BHX233 (#202).
- The limit that resets every five hours is called the "5-hour limit" where a turn reports hitting it, the name Claude Code has used since 2.1.312. It read "session limit".

### Fixed

- An approval, a question or a plan review left open no longer ends with Claude being killed after half an hour or an hour of waiting. The idle timer treated the silence as a stalled process; it now waits for as long as the dialog is open.
- While a router such as CC Switch is on, what belongs to the Claude account is left alone in four more places. A workspace keeps the Claude model it last ran, where a routed turn used to replace it with the router's name and the next new session opened on the wrong model. A Claude model's remembered context window is no longer overwritten by the figure a router reported for it. A wait for Claude's limit to lift no longer wakes the session on the router's model. And a login made in the panel is not put in the environment of a Claude process on this box that talks to a router.
- Models hidden in Settings before the hide switches became per box (1.5.10) are hidden again. Their entries were kept and no longer read, so those models came back into the picker with nothing showing them as hidden.
- The hide switch works for a model whose id holds a slash, an at sign or `[1m]`, such as `qwen/qwen3-coder`. The switch flipped back on and the model stayed listed.
- With the permission mode on Auto, a subagent's report is shown on its task line and on the Agent row. Claude Code hands the report to the parent as a message there, and both places showed only the note that says so ("This agent's report was delivered to you as a message").
- Stopping a turn while Claude was still handing several dsh tools over at once no longer leaves one of those calls unanswered and its request open.
- After a dsh restart, a kept Claude session that had moved into plan mode is treated as in plan mode again from its next turn. It was read as the mode it was launched in until the mode next changed, so the plan-mode refusals did not apply.
- A Claude alias that a router renamed keeps that name in dsh's model picker and in Settings. CC Switch and similar tools set `ANTHROPIC_DEFAULT_SONNET_MODEL_NAME` and its siblings to say which model `sonnet` really reaches, Claude Code's own picker shows the name, and dsh's read "Claude Sonnet 5" regardless.
- "Proxy reaches Anthropic" is now decided by the base URL Claude Code really uses. A base URL in `settings.json` outranks an exported one for the CLI, and the plugin asked only the exported one: with a router in `settings.json` and a forwarding proxy in the environment, Claude Code was told its router was Anthropic and assumed a 1M window for models that do not have one.
- In a permission mode that asks, a tool call waiting for your approval is no longer refused when Claude starts a subagent in the same step, or when a subagent's report or another message reaches the session while another call of that step finishes. The approval used to be cancelled before anyone could answer it. The subagent now starts, and the message is shown, once the dialog is answered.
- A subagent Claude starts beside one of its own tools is no longer refused with "claude turn ended before dsh could run the tool" when a message reached the session a moment earlier.
- A turn the API throttled, which happens with many subagents running at once, no longer reads "You've hit your usage limit" and then ends as "This turn failed: no user message". It ends with Claude Code's own message, "Server is temporarily limiting requests (not your usage limit)". A real limit that names no reset time is no longer retried into the same "no user message" failure either.
- Starting several Claude sessions or subagents at the same moment no longer ends some of them at once with "claude exited 143: no output". The cap on live Claude processes could evict one that had just been started for a turn, before that turn began.
- On an SSH box, Chinese text, accented letters and other characters outside ASCII no longer arrive now and then as "�". A character whose bytes were split across two reads from the box was decoded in halves, and a session reattached after that could resume from the middle of a line.
- The key that guards the plugin's tool bridge is no longer on the command line of every Claude process, where any user of the machine could read it with `ps`. It reaches Claude Code through the process environment, and the plugin's state folder, which holds that environment for kept processes along with saved logins, is closed to other users at each start.
- A message sent while Claude runs several tools at once no longer cuts the step at the first tool to finish. The slower tools showed "still running" and their output arrived later as loose text, a subagent started in the same batch could run without its card, and a tool inside a Claude Code agent could end the step under the agent. The step now waits for the whole batch.
- Forking a session at an earlier turn no longer cuts Claude's copy of the conversation short when a skill ran or a background task reported before that turn. Those rows were counted as prompts you had typed.
- With the keeper switched off, and on Windows, a prompt sent within five seconds of Stop no longer dies with "claude exited 143". Stop killed a Claude process that had already stopped as asked, whenever its answer arrived after dsh had closed the step.
- An answer to a question Claude asks is no longer refused by Claude Code 2.1.321 and later when Claude had set an away timeout on that question.
- A turn whose result carried no cost figure no longer makes the next turn's cost read as the whole session's.
- A subagent Claude starts in the same step as `open_session` no longer has its result shown twice when the new session is slow to open. The step also no longer pauses a second and a half before the subagent starts.
- The Sessions card in Settings says "1 prompt" for a session with a single prompt, not "1 prompts".
- Screen readers now read out the outcome of a save or check in Settings: the settings editor's "Saved at" line and a refused save, the starter's Saved note, Check now in Claude updates, and a failed tool rows or terminal sync switch.
- The update pill beside the Oh My Claude heading in Settings goes away as soon as you turn the Update notice switch off, and comes back when you turn it on again, without reopening Settings.
- After a save in the settings.json editor in Settings, the CLAUDE.md row and the Claude updates channel show the new values at once. A channel picked in Claude updates, or a change from the Tune tab, now shows in the settings.json editor too, unless an edit is open there.
- Switching a Claude session to a non-Claude model after picking a permission mode from the shield no longer leaves a Claude mode name on dsh's own access control.
- Spinner verbs changed in the settings.json editor in Settings show on the next working line, without reloading the tab.
- In the Tune tab, pressing Enter to pick a candidate in a Chinese or other IME no longer adds a half-typed permission rule or saves a half-typed text setting.
- The "This box" choice in Claude updates follows a switch of dsh's language right away.
- A dsh box added or removed from Settings in another tab or on another device shows in this tab's Boxes and Sessions cards once you come back to it, without reopening Settings.
- With `permissionMode` set to a fixed mode, picking Plan on Read Only, Accept edits on Workspace Write or Bypass on Full access in the access menu no longer snaps back to the configured mode, and clicking the Auto row a session is already in no longer widens dsh's access to Full access. The default `dsh` setting works as before. Thanks to @namastex888 and @automagik-genie, whose Omni fork exposed it.
- Changing the scope in the settings.json editor twice in quick succession can no longer show the previous scope's file under the new scope.
- A dismissed or answered aside no longer comes back for up to half a minute when a background check lands just after it closed, and an approval prompt can no longer raise a second desktop notification the same way.
- In plan mode Claude could run dsh's shell, start subagents and use dsh's other tools that change things, without being asked, although plan mode promises nothing changes. Those calls are now refused and Claude is told to finish the plan and leave plan mode first. Tools that only read, such as listing jobs or reading a session's replies, still work in plan mode.
- While a router such as CC Switch is switched on, the context ring no longer turns amber or red and no limit notice shows above the composer for a plan limit that is close or reached. Routed turns do not spend the plan, and the warning named a Claude model the session was not using. The plan windows still show when you open the ring.
- The Native tool rows and Terminal sync switches in Settings, and the starter above a new session's composer, show a change made in another tab or on another device once you come back to the tab. Spinner verbs edited outside the tab are picked up the same way, and the update pill no longer shows an offer from before the Update notice switch was flipped in another tab.
- Adding a dsh box in Settings while the saved box list could not be read no longer replaces every saved box with the new one. The card says the list was not read and saves nothing.

## [1.6.1] - 2026-11-09

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.1; built and tested on 0.2.2-rc.1.

### Added

- `open_session` takes a `reasoningEffort` beside `provider` and `model`, so Claude can open a session on another model at a thinking level other than that provider's default. Thanks to @huananhuxu-debug (#250).

### Changed

- The update pill opens Oh My Claude on dsh's Plugins page, where dsh's own Update button installs the new release, and closes Settings or the panel on the way. The update command is still one click away on the copy button beside it. DSH Desktop, which had no pill because its CLI has no command to copy, now shows one that opens the Plugins page.

### Fixed

- Reloading or updating the plugin while a Claude session was open could exit the whole dsh host with `cannot get required service "sessions" in inactive context`. The plugin instance being replaced still reacted when its Claude process ended, after dsh had already shut it down. The fix lives in the version being replaced, so updating from 1.6.0 or older with a Claude session open can still restart dsh once; nothing is lost, and updates from 1.6.1 on are safe. Thanks to @huananhuxu-debug (#251).

## [1.6.0] - 2026-11-08

dsh: runs on 0.2.2-alpha.2 through 0.2.2-rc.1; built and tested on 0.2.2-rc.1. On dsh 0.2.0 or 0.2.1, stay on 1.5.14 (npm tag `dsh-0.2.1`).

### Added

- A plugin release your dsh is too old for is no longer silent: the update pill shows "1.6.0 needs dsh 0.2.2-alpha.2" (the release and the dsh it needs, both read from npm), with no command to copy until dsh is updated.
- A switch under Settings → Oh My Claude, Keep Claude running across dsh restarts. On, as before, Claude Code runs under a keeper and survives a restart. Off, it runs inside dsh through its subprocess seam and ends with dsh, along with everything it started; on an SSH box or a remote workspace the far `claude` ends with the ssh connection. Thanks to @fancn (#241).

### Changed

- `spawn` has no default in the config any more. Unset, or `keeper`, the new switch decides; `node` or `dsh` still wins and shows the switch locked.
- Under `spawn: dsh` the plugin passes the credential-shaped variables dsh runs with (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `GH_TOKEN` and the rest) through dsh's environment scrub, and puts the installer folders on `PATH`, so Claude starts and logs in as it does under a keeper. Thanks to @fancn (#241).
- The selection bar is gone; Ask moved into dsh's own selection popover (dsh 0.2.2), beside its Quote text. dsh shows one plugin's popover per selection, so the plugin draws dsh's Quote text there itself, doing what dsh's does: the passage goes into the composer as dsh's quote chip. Ask turns the popover into a question box (Enter asks, Shift+Enter starts a new line, Escape closes) that stays beside the passage as the chat scrolls, and sends the passage as an aside, as before. Both buttons take the Claude accent in a Claude session. On a phone or tablet, where the device's own selection toolbar covers dsh's popover, the same two buttons sit in a row above the composer instead. The plugin's own Quote, which wrote the passage as Markdown into the draft, is gone. The Settings switch is now "Ask about a selection" and hides only Ask. Thanks to @fancn (#242).
- The plugin now needs dsh 0.2.2-alpha.2 or newer, the first dsh with the selection popover and its quote chip: `engines.dsh` and the `@deepseek-ai/dsh-llm` peer range both start there. On dsh 0.2.0 or 0.2.1, stay on 1.5.14.
- A quote in a message you sent now shows as dsh's own quote chip (dsh 0.2.2); the plugin no longer lays its own quote block over the message. The composer still dims quoted lines while you type, now by dsh's own rule: `>5 items` and a `>` line inside a code fence count, a lone `>` does not, and a chip in the composer is skipped.
- dsh's compaction of a Claude session runs Claude Code's own `/compact` and takes its summary. dsh measures the prompt the CLI reports, which its one-shot summary of dsh's own copy never lowered, so past its threshold it compacted before every step (33 one-shot summaries in one team member's turns). A compaction asked for mid-turn waits until the session is idle, a subagent's or team member's until its next turn starts, and a compaction the CLI makes on its own reaches dsh's copy without another model call. Switch: `cliCompaction`, on by default. Thanks to @fancn (#243).

### Fixed

- A keeper no dsh has attached to for `processIdleMs` (30 minutes by default, never under 5 minutes), while Claude writes nothing, now ends its Claude. Keepers used to run until someone killed them. Thanks to @fancn (#241).
- An idle Claude process is ended after `processIdleMs` on its own, checked every 30 seconds, unless a background task is still running. It used to wait until another session started one. Thanks to @fancn (#241).
- A dsh restart no longer wakes an idle session with "dsh restarted and reattached" over a frame that was not Claude's output, such as a reply to a control request that arrived late. Thanks to @fancn (#241).
- DSH Web and DSH Desktop on one machine reattach only to their own Claude processes and leave each other's restart nudges alone; the one that started later used to take over the other's sessions. Thanks to @fancn (#241).
- `open_session` with a provider and model reports an error when the new session has no model route to set, instead of opening it on dsh's default model without a word, and archives the empty session it created. Thanks to @tusharcora (#240).
- On Windows, restoring a transcript from the ✻ panel opens it. The plugin could not read dsh's session-format catalog from a Windows path, so it wrote the session in a format dsh refuses. Native tool rows and the session-log repair, which read the same catalog, now work on Windows too. Thanks to @kiluahh (#246).
- A restore that fails now shows why under its row; the click used to look like it did nothing.

## [1.5.14] - 2026-11-05

dsh: runs on 0.2.0-rc.1 through 0.2.2-rc.1; built and tested on 0.2.2-rc.1.

### Fixed

- The cost pill keeps working on the dsh after 0.2.2-rc.1. That build drops the positioning hook its dialog was placed with, and the pill would crash on render and disappear. The dialog is now placed with CSS anchor positioning, the way that build places its own stat dialogs, and opens in the same place on 0.2.2-rc.1. Thanks to @fancn (#236).
- The context ring's hover tooltip shows the Claude usage line and the CLI's context count again. dsh 0.2.2-alpha.3 moved that tooltip to the end of the page, and the plugin no longer recognised it as the ring's. Thanks to @fancn (#236).
- `open_session` from Claude opens the new session on the provider and model it names again. On dsh 0.2 it failed with `selectForNextRequest is not a function` whenever both were given, and left an empty session behind. The pick applies to that session only; the default model for new sessions is unchanged.
- dsh's Back-to-bottom button can be clicked again while Claude's working line shows above the composer. On dsh 0.2.2 the composer area is drawn over the button, so the line covered it and took the click.
- Under a code-mode agent preset (dsh's `ptc`), Claude gets only `run_code` from dsh, as the preset intends, instead of every dsh tool one by one, and is told to reach subagents from its programs. Thanks to @tusharcora (#234).
- A Claude session that sat idle when dsh restarted is no longer woken with "dsh restarted and reattached … Continue where you are." Reattaching re-sends the CLI its `initialize`, and the CLI answers that with a snapshot of its background tasks; the plugin read the snapshot as output written while dsh was away and opened a turn for it, one model call per idle session per restart. A session that could not be woken (a dsh subagent's) kept the snapshot unread instead: the plugin retried the wake every 2 s for a minute, and the keeper replayed the snapshot after the next restart, one more each time. The snapshot is now used on arrival, so neither happens. A session that did work while dsh was away, a reply or a background task that finished, is still woken to show it. Thanks to @fancn (#232).

### Removed

- The plugin no longer asks dsh for `@deepseek-ai/dsh-client-runtime`, a package dsh has deleted. dsh skipped the missing name, so nothing changes on screen. Thanks to @zhu1090093659 for spotting it in the community index review.

## [1.5.13] - 2026-11-04

dsh: runs on 0.2.0-rc.1 through 0.2.2-rc.1; built and tested on 0.2.2-rc.1.

### Added

- Default for new Claude sessions, in Settings → Oh My Claude: a model and an effort for a blank Claude session whose workspace remembers nothing, with a checkbox to also pull workspaces that never ran Claude onto it. A provider picked by hand on the blank still wins, and a workspace that has run Claude still opens on what it last ran while Remember model per workspace is on.
- Diagnostics names any effort level the Models API reports that the plugin does not offer yet, with the models that carry it. A new level stays out of the picker until a plugin update adds it, and until now nothing said one had appeared.
- Remember model per workspace now remembers the effort as well as the model, so a workspace last run on Opus at high reopens on Opus at high.
- The history search card closes when the page loses focus and on Esc wherever the keyboard is in the page, not only from its own field. A browser that takes Ctrl+S for itself (Zen, Arc) moved the keyboard to its sidebar and left the card open with no way out.
- Ctrl+Down and Ctrl+Up cycle the history search's scope alongside Ctrl+S. Zen and Arc take Ctrl+S at the browser level to toggle their sidebar, so the card never saw it there; no browser binds Ctrl with an arrow. The scope pill on the card stays clickable too, and the tooltip, the card's key line and the Settings description name both.
- The quote chip dsh 0.2.2 puts in the composer ("Quote text" on a selected passage) and in the sent bubble's preview takes the Claude accent in a Claude session, as file mentions and reference chips already do; it stays dsh's blue elsewhere. Part of the prose and composer theme groups, so the existing switches cover it.

### Fixed

- Saving a skill, memory file, CLAUDE.md or settings file larger than about 96 KB to an SSH box works. The content went out inside the ssh command line, and Linux refuses a single argument past 128 KiB (`spawn E2BIG`); it now goes on ssh's input.
- A dsh subagent no longer changes the model a workspace remembers. A child session shares its parent's folder, so a review or helper running on Sonnet moved the next new session in that workspace onto Sonnet.
- A state file broken by a hand edit is kept as `<file>.corrupt-<time>` before the plugin writes over it. Until now one typo in a file such as the switches store read as empty, and the next save wiped every entry in it.
- The box lists (SSH boxes, remote workspaces) are written through a temporary file, so a crash mid-save cannot leave them truncated and unmount every box.
- The cost dialog can be reached from the keyboard: opening it moves focus inside, Tab reaches the Warn at field, and Escape returns to the pill. Its tooltip closes when the pill goes away and keeps up with the figure while open. It now appears the way dsh's own stat tooltips do: after a short hover delay, with dsh's fade, and never for a tap on a phone, where it used to sit on top of the dialog the tap opened.
- Escape aimed at a dialog opened over the history search card goes to that dialog instead of closing the card.
- A restored session no longer shows Claude Code's background-task notices as messages you sent. Newer Claude Code queues each `<task-notification>` on the same rows as a prompt typed while Claude was busy, and the import read every one as typed text, so a session that ran background commands opened with bubbles of task-id markup in your name. Sessions restored before this keep the bubbles they already have.
- The ✻ panel on a new session opens on Restore every time, not only when the workspace's transcript list had already arrived. The list is read when the session appears, and a click on the flower that beat the answer opened the panel on whatever tab was used last, so the default looked random (Memory one time, Restore the next). While the list is still unknown, Restore wins; a workspace with nothing to restore still opens on the last tab.
- The cost pill's dialog opens above the pill again on dsh 0.2.2-alpha.3. That dsh gives its composer seat `will-change: transform`, which makes the seat the containing block for anything fixed-positioned inside it, and the dialog, rendered beside the pill, took its viewport coordinates from the seat's corner and drew 770px below the pill, off the bottom of the screen. The dialog is now portaled to the document body the way dsh's own stat dialogs are.
- Hovering the cost pill shows its breakdown (session total, last turn, turns, time to first token) in a tooltip; dsh's own stat pills show none, so the figure was readable only through the dialog.

## [1.5.12] - 2026-11-02

dsh: runs on 0.2.0-rc.1 through 0.2.2-alpha.2; built and tested on 0.2.2-alpha.2.

### Added

- Prompt recall in the composer: Up in an empty box brings back the session's last prompt, Up again older ones, Down newer ones and back to empty, as in the Claude Code terminal. Typing a character ends the walk, so an edit is never stepped away from, and the arrows move the caret again. A session that has not sent anything yet recalls from the workspace's latest transcript. Recall copies the text into the box and never touches earlier turns or Rewind. Off switch under Settings → Oh My Claude ("Prompt recall").

- History search in the composer: Ctrl+R opens a card above the box that filters the prompts typed before, in this session, the workspace or everywhere on the box (Ctrl+S cycles). Enter sends the row, Tab writes it into the composer, Esc closes. Off switch under Settings → Oh My Claude ("History search").
- Esc Esc in an empty, idle composer opens the Rewind tab on the session's latest prompt, preview and all, the way the terminal's double Escape opens /rewind on the last message; after the rewind that prompt is back in the composer to edit and resend. Off switch under Settings → Oh My Claude ("Edit last prompt").
- Stop all on the Tasks tab, once two or more of Claude's shell tasks or subagents run.
- The three composer gestures (prompt recall, history search, edit last prompt) are listed in dsh's own Keyboard shortcuts dialog (Settings → General → Edit shortcuts) while they are on.

### Changed

- The prompt recall, history search and edit last prompt switches sit together under one Shortcuts heading in Settings → Oh My Claude, and each description opens on the keys it takes.

### Fixed

- Rewind rows on dsh 0.2.2 no longer carry dsh's runtime-context block after the prompt: dsh now writes "This snapshot supersedes earlier runtime-context snapshots." on the marker line and the cut had looked for the bare marker.

## [1.5.11] - 2026-10-29

dsh: runs on 0.2.0-rc.1 through 0.2.2-alpha.2; built and tested on 0.2.2-alpha.2.

### Added

- The Tasks tab keeps a background task after it ends. A task that completed, failed or was stopped used to vanish the moment the CLI reported it, Output button included; it now stays with its end and how long ago, for the last ten ended tasks of a session, so a background command's tail can still be read.
- The Tasks tab lists the subagents a session already ran, under Earlier subagents, newest first and described by the Task call that started them, with Open to read the whole run back. The CLI folds a subagent's work away once it ends and dsh's subagent list covers only dsh's own children; the transcripts stay on disk beside the session's, and this reads them.
- The summary Claude Code writes when it compacts its context shows in the chat, folded under the "Context compacted by Claude Code" line. The CLI never puts it on the stream, only into the transcript, so the plugin reads it back from there; dsh's own compaction row already expanded to its summary, and now Claude's does too.
- The working line above the composer says "compacting context" beside its clock while Claude Code compacts, the way it names a running dsh tool. The chat's own compacting line sits inside a folded Think row, so a minute of silence had nothing visible to explain it.
- Diagnostics keeps a hook run log: the last hundred hooks the session's CLI finished, newest first, with outcome, exit code and output a click away. The terminal shows a hook's result once and drops it.

### Changed

- The line the chat shows while Claude Code compacts its own context now says so ("Claude Code is compacting its context…"), so it reads apart from dsh's own compaction row when both run in one turn.

### Fixed

- A typed `/compact` in a Claude session compacts Claude Code's context, the same as the Compact button on the context card. It used to run dsh's own `/compact`, which condenses dsh's copy of the conversation that Claude never reads, so Claude's context stayed as it was. The plugin now mounts its own `compact` under the session's agent, which dsh's registry lets shadow the global one for that agent only; after a switch to another model the same command runs dsh's compaction, so nothing is lost.
- `/claude-goal`, `/claude-plan`, `/claude-export`, `/claude-feedback` and `/claude-permission` are in the slash menu again. dsh owns the bare names, and on dsh 0.2.2 its registry keeps a second registration of the same name without complaint, so the bridge's copies sat behind dsh's and Claude Code's versions had no name.
- Stop no longer kills the Claude Code process. The turn's cleanup read a stopped turn as a dead process and killed it, so every Stop cost a respawn on the next prompt, and a stopped compaction left the CLI's "Compaction canceled." queued in the transcript, which the respawned CLI replayed as two lines of text at the end of the next turn. The CLI answers the interrupt and stays in the session, which is what the interrupt is for, and the frames it sends between the interrupt and its answer (its own "Compaction canceled." among them) are dropped with the answer instead of opening the next turn.
- Stopping a compaction no longer opens a second turn. The CLI answers an interrupt after dsh has already closed the turn, and a stopped `/compact` answers with a plain result, which the plugin read as a finished background task and sent back to Claude as a wake-up. The answer to an interrupt is now left alone.
- On dsh 0.2.2-alpha.2, switching a session to another Claude model failed with "Cannot switch to claude-code/…: context compaction failed: no context capacity" and dropped the message you had typed. That dsh prices a model switch against the target's context window, and the plugin withheld the window from dsh's compaction on purpose since 1.1.x, to keep it from compacting on top of Claude Code's own. The window is reported now; dsh's compaction can run again on a Claude session, only once its own measure of the session passes about 80% of the window.

## [1.5.10] - 2026-10-28

dsh: runs on 0.2.0-rc.1 through 0.2.2-alpha.2; built and tested on 0.2.2-alpha.2.

### Added

- Settings gains a Models block with a switch per model, one group per box. Switch one off and it leaves that box's model picker in every browser, with no config file to edit, and the open picker follows at once; a box added over SSH keeps its own list, so it can show a model this box hides. A session already on it keeps running, a model released later shows up on its own, and a model `hiddenModels` hides is shown locked. Matching is the same as `hiddenModels`, so a dated id goes with its family and a longer version is left alone.

- A skill or custom command only Claude Code has runs in a session on another model. Typed as `/name` in a DeepSeek or local-model chat, it used to be refused with "works in Claude Code sessions"; now the line goes to that model with the skill's instructions, read from the same `SKILL.md` or command file Claude Code would expand, in the shape dsh uses for its own skills. Skills dsh serves itself run as before. A switch in Settings, "Claude Code skills on every model", turns it off box-wide. Thanks to @namastex888, whose Omni fork made this change.

### Fixed

- Logging in to Claude Code on an SSH box from the Boxes card works when this box's `claude` is configured or resolved as an absolute path. The login ran that local path on the remote box, which answered `No such file or directory`; it now runs the configured command name there, as every other remote call does.
- An SSH box whose Claude Code is logged out reads as "not logged in" in the Boxes card, with its version, instead of `Command failed: ssh …`. The box's three probes travel in one ssh script, `claude auth status` exits 1 when logged out, and the plugin dropped the script's whole output on that exit code. ssh's own "Shared connection to <host> closed." no longer shows under a box row either.
- On macOS, the usage panel shows your plan usage instead of "needs a Claude Code login". Thanks to @fancn (#208). Claude Code keeps the macOS login in the Keychain, not in `~/.claude/.credentials.json`, and the plugin only read the file. It now falls back to the Keychain when the file is missing or its token has expired, for the default `~/.claude` login, also with `ownTranscripts` on. The Models API read gets the same fallback, so on macOS the model picker now also lists what that API returns.

## [1.5.9] - 2026-10-27

dsh: runs on 0.2.0-rc.1 through 0.2.1-rc.4; built and tested on 0.2.1-rc.4.

### Added

- A `hiddenModels` key hides models from the picker. `config: { hiddenModels: [claude-opus-5] }` hides Opus 5 and its dated ids, and leaves `claude-opus-5-5` alone. It is a deny list, so a model released later still shows up. It changes only this plugin's picker. settings.json's `availableModels` is an allowlist that also narrows the terminal CLI, and every new model has to be added to it by hand. A session already on a hidden model keeps running. Opened while idle, it moves to the newest listed model of the same family, if there is one. Thanks to @windybirth (#196, #197).

### Fixed

- On DSH Desktop, Claude's permission requests reach the approval dialog again. The plugin asked dsh without naming the tool call, and Desktop's approval bridge only answers requests that name one, so every request came back "unavailable" within milliseconds and no dialog opened. Thanks to @BHX233 (#202).
- When you switch back to Claude after another model ran part of a session, Claude sees the prompts, replies and tool calls from those turns. The plugin used to send only what followed the last reply, and that reply was the other model's, so Claude never saw them. The other model's tool calls go over as text, with each input and output capped at 2,000 characters. Thanks to @namastex888, whose Omni fork made this change.
- A reply Claude finished while dsh was restarting now shows up once dsh is back. The old dsh read those lines on its way down and dropped them, so the new one had nothing to replay. The keeper now holds each line until the plugin confirms it, and replays the rest when the plugin reattaches. Thanks to @namastex888, whose Omni fork made this change.
- Claude Code's privacy switches (`DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `DISABLE_AUTOUPDATER`, `DISABLE_BUG_COMMAND`, `DO_NOT_TRACK`), set in dsh's environment, now reach Claude on an SSH box, in a remote workspace, and in a process the plugin keeps alive across dsh restarts. A local Claude already inherited them. The other three start from the remote machine's shell and got none of them. Thanks to @namastex888, whose Omni fork made this change.
- Restoring an archived session from the Restore or Sessions tab takes you to it every time. The plugin opened the session before dsh's workspace list stopped calling it archived, and dsh drops the view of an archived session. About half the time the session came back in the sidebar and the view stayed put.
- Restoring a session started with `claude` in a terminal opens it again. On dsh 0.2.1 the plugin's adopt call created a new empty session, so the restored one landed in the sidebar and never opened.
- Switching models in an open session no longer restarts Claude when the API is slow to confirm the model. The plugin gave up after 5 seconds and Claude Code waits up to 15, so a switch that was about to work started a fresh process.
- The Rewind tab used to say every file goes back. It now says what a rewind restores, which is the files Claude changed with its edit tools. Changes made by shell commands or by hand stay.

## [1.5.8] - 2026-10-26

dsh: runs on 0.2.0-rc.1 through 0.2.1-rc.4; built and tested on 0.2.1-rc.4.

### Fixed

- On Windows, a command configured as an absolute path (`C:\...\claude.exe`) read as "not on PATH" and "not logged in" even though `--version` and `auth status` answered. The status probe asked `where` about it, and `where` takes the drive letter's colon for its `path:pattern` syntax and exits 2 with "Invalid pattern". A path is now its own answer. Thanks to @windybirth (#191, #192).
- A skill dsh serves runs again when you type it in a session on another model, such as `/mint` in a local-model chat. Since 1.5.7 the plugin's copy of the command caught the line and refused it, because it registers every skill Claude Code lists. It now refuses only when dsh has no skill of that name. Thanks to @namastex888, whose Omni fork found it.
- On Windows, Claude Code installed with `npm i -g @anthropic-ai/claude-code` is found when the plugin's `command` is the default `claude`. The lookup took npm's extension-less `#!/bin/sh` shim, which Windows cannot run, so every spawn failed and Settings showed "not logged in". A bare name now matches only `claude.exe`, and npm's folder answers with the binary under its `node_modules`. Thanks to @windybirth (#191).

## [1.5.7] - 2026-10-24

dsh: runs on 0.2.0-rc.1 through 0.2.1-rc.3; built and tested on 0.2.1-rc.3.

### Fixed

- Installing from the repository (`github:lcestou/dsh-oh-my-claude`, as the README describes) works again. pnpm refused it with `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`, because the package asked to run a build on install. The build is already in the repository, so that step is gone. Thanks to @namastex888, whose Omni fork made the same change.
- The plugin's slash commands (`/btw`, `/temporary`, `/ultracode` and the Claude Code commands it bridges) refuse in a session that runs on another provider, and say which. Before, the bridged line went to that model as a message and the toggles reported a change nothing used. A session nobody picked a model for counts as running on dsh's default model, the way dsh itself routes it. Thanks to @namastex888, whose Omni fork found it.

## [1.5.6] - 2026-10-23

dsh: runs on 0.2.0-rc.1 through 0.2.1-rc.3; built and tested on 0.2.1-rc.3.

### Changed

- The model picker lists the models your Claude Code offers. Older models from the built-in list or the Models API that Claude Code no longer offers are left out, so a model Anthropic retires leaves the picker when Claude Code drops it. A session still on such a model keeps working. Opened while idle, it moves to the newest listed model of the same family, as it already did when the CLI renamed a row. Adding a model's full id to `modelPicker.options` in settings.json keeps it listed. Answers the question @namastex888 asked on #183.

### Fixed

- A usage window that is full no longer shows "at this pace the cap lands at …". The cap has already landed, so the row shows only when the window resets. This covers the 5-hour, weekly and per-model (Fable) windows.
- A `modelPicker.options` row written without the `claude-` prefix (`opus-4-5`) keeps its effort levels, so a session on it no longer fails its turns when an effort is set.
- A model newer than the built-in list is named from its id ("Claude Opus 5.5") when the Models API cannot be read, instead of the CLI's bare "Opus". The context window a session reports is kept across restarts.
- A box that has not run a Claude session yet lists the models its Claude Code offers, not the built-in table, which predates Opus, Sonnet and Haiku 5.5. That table was the first listing whenever there was no `cli-models.json` from an earlier session and no login file the Models API could use (on macOS Claude Code keeps the login in the Keychain). Now the first listing of a boot starts one short-lived `claude -p`, sends it `list_models` and nothing else, so no model is called. It waits at most 5 seconds and saves the answer for the next boot. A CLI that is missing or logged out leaves the listing as it was, and an ssh box still learns its models from its first session. Thanks to @namastex888 (#183).
- A CLI row for a model newer than the built-in table keeps its own id and name. Rows matched a known model by prefix, so Opus 5.5 (`claude-opus-5-5`) showed up under Opus 5's id as "Claude Opus 5". Only the same id, or that id with a date suffix, matches now. Thanks to @namastex888 (#183).

## [1.5.5] - 2026-10-22

dsh: runs on 0.2.0-rc.1 through 0.2.1-rc.2; built and tested on 0.2.1-rc.2.

### Added

- Each plan window in the context ring popover says where it is heading at the current rate: the percent it ends at, or the time the cap lands, with the weekday once that is more than a day away. Nothing shows in the first 5 % of a window, when any first call reads as a runaway rate.
- A context nudge above the composer once a session's window is 75 % full: how full, what the next prompt carries, and a Compact button that sends Claude's own `/compact` as the next prompt. Dismiss keeps it down until the next 10 %. On by default; Settings → Oh My Claude → "Compact nudge" turns it off, and a picker under it moves the threshold.
- A Run button on every shell code block Claude writes (`bash`, `sh`, `zsh`, `shell`, `console`, `shellsession`). It writes the snippet into the composer as a prompt, fenced under "Run this:", and leaves the sending to you, so it runs through Claude's own Bash tool and dsh's approval; nothing runs from the click itself.
- Session names travel both ways. A name typed into dsh's sidebar reaches Claude Code before the next prompt (`rename_session`), so `claude --resume` lists it; a name the CLI reports (`session_title_changed`, a name someone set, never its generated title) renames the dsh session. dsh's own generated or fallback titles are not sent, so they never overwrite the CLI's.
- The MCP tab shows a tool count on each server row.
- A model the API lists that the installed Claude Code's picker does not, released after every model the CLI offers, carries "Newer than the installed Claude Code; update the CLI to unlock it" in the picker.
- Settings → Oh My Claude → "Suggested next prompt": after each reply, Claude's own guess at your next prompt appears above the composer with Use, which writes it into the box, and Send, which sends it as it is; it folds away while you type something else and comes back if you clear the box. On by default, as in the Claude Code terminal, and the switch turns it off; it costs one small model call per turn, nearly all of it cache reads, and the CLI sends a guess only when it has one it trusts.
- Claude's background tasks and subagents are listed on the panel's Tasks tab while they run, each with Stop; a shell or Monitor task also has Output, the last 8 KiB it wrote.
- A subagent's row in the chat shows each step the CLI reports for it ("Running Count lines in src/process.ts"), not only the tool name, plus the CLI's own one-line progress summary when it writes one, while the turn that started the subagent runs.
- When Claude Code is billing an `ANTHROPIC_API_KEY` from dsh's environment instead of your login, the session says so in one line at its start.

### Fixed

- The plugin's `resume.log` under its state directory is trimmed to its newest 2 MB once it passes 4 MB; it grew without bound before.
- Suggestions keep coming once a plan window passes its 75% warning. The CLI mutes its guesses there (and after twenty in a row nobody took, which over stream-json is all of them); the plugin now starts each session with the CLI's own override for both. A limit that is reached still mutes them.
- On a phone the suggestion card's Use, Send and close stay together on one line under the text, instead of Use on the text's line and the other two dropping alone.
- The suggestion card no longer flashes back for a moment when you send your own message over it: a fold now outlasts the typing by a beat and holds while the turn runs, until the server clears the guess.
- A new session now gets suggestions from its second reply on. The request that switches them on was reaching the CLI a beat after the first prompt, inside the first turn, and the CLI then never suggested anything for that session; it goes out ahead of the first prompt now.
- Claude's multiple-choice questions keep the preview text of each option (a mockup, a snippet), shown under the question. It was dropped before.
- The panel's Restore tab no longer shows the previous workspace's transcripts for a moment after a switch to a new session in another workspace.
- A slash command typed in the composer takes the plugin's accent again on dsh 0.2.1-rc.2, which draws it as a chip of its own; it had gone back to dsh's blue.

## [1.5.4] - 2026-10-19

dsh: runs on 0.2.0-rc.1 through 0.2.1-rc.2; built and tested on 0.2.1-rc.2.

### Added

- On dsh 0.2.1-alpha.5 and later, Claude's model names take the plugin's accent in the composer's model picker: the trigger, the menu's current value and every Claude row. Other providers' rows are unchanged, dsh's own badges on them still show, and an older dsh draws the picker as before.

### Changed

- Claude look's Customize fold has two more checkboxes, split out of "Links, rules and quotes": one for the composer's command text, chips and cursor, and one for Claude's model names in the model picker. Each can now be turned off on its own. If you had turned "Links, rules and quotes" off, both new ones start off too.

### Fixed

- When dsh cannot reach anyone to approve a tool, or the request is cancelled, Claude is told that nobody refused it and not to retry in a loop, instead of the bare words `approval unavailable`. One reported session retried for half an hour. Thanks to @echobeijingecho for the report and the patch it grew from (#170).
- dsh's Plugins page lists the plugin as "Oh My Claude" with its description, in English and Chinese, instead of the npm package name.
- The Add workspace dialog can open an empty folder on an SSH box, or one with no hidden files, when the box's login shell is zsh (the default on macOS). Listing such a folder failed with `no matches found: *` and left Open disabled.
- On DSH Desktop, Claude sees the dsh tools again. There the MCP bridge is served from the plugin's own listener on 127.0.0.1 instead of only from dsh's web server: Desktop gates every web server route behind its browser-access check, which answered the CLI's MCP requests with 403, so no dsh tool ever reached Claude. The web server route stays registered as a fallback, and the listener rebinds its remembered port across restarts, so a keeper-mode Claude that outlived dsh keeps both its URL and its key. Plain `dsh web` has no such gate and is unchanged. Thanks to @sulingqingQAQ (#165).

## [1.5.3] - 2026-10-08

dsh: runs on 0.2.0-rc.1 through 0.2.1-alpha.1; built and tested on 0.2.1-alpha.1.

### Added

- `/ultracode` turns Claude Code's ultracode on or off for a session without relaunching it. `/ultracode status` says what Claude Code confirmed, including when the session's model does not offer it.

### Changed

- Changing the effort level on a running session no longer relaunches Claude Code. The switch is made inside the running process, the way a model change already was, so the next message starts without the relaunch and the session keeps its MCP connections. A Claude Code too old for the request, or a model without effort levels, is relaunched as before.
- The Restore tab leaves out sessions that hold only commands Claude Code answers by itself, such as `/usage` or `/model`, with no conversation. Opening one failed, since there was nothing to restore.
- The Memory tab says where it looked. An empty list names the directory it read, so a list that is empty because Claude has written nothing can be told from one read from the wrong place. A list that could not be fetched shows the failure instead of reading as empty.

### Fixed

- A session that began with a slash command or a skill has a title in the Restore tab: the command and what was typed after it, as in `/design-pass A Skills tab in the panel`. It used to list as Untitled with an id, because the command is not stored as a typed prompt.
- Restoring a session that began with a slash command or a skill brings back its opening message, `/skill` and the words typed after it. The restored chat used to start at Claude's reply.
- A turn's cost is its own after Claude Code is relaunched. Claude Code carries a session's running cost and API time from one process to the next, and the first turn after a relaunch, or after dsh restarted, was stored with the whole session's figure. One turn that cost $11.25 was recorded as $580.71, which inflated the cost readout, the cost dialog and the spend line.
- Turn costs stored before that fix are corrected once, the first time the plugin starts. A turn stored with the session's running total is put back to its own share, from the totals Claude Code wrote into the transcript and from the turns around it. Where neither says where the session stood, the turn is cut to its own length at the rate its figure implies, which is an estimate. The figures as they were are kept beside the records in `turns.json.before-repair`.
- A session whose Claude Code was still running when dsh restarted no longer has its next turn stored with the session's total. The stored records were read after the running processes were picked up, so the plugin took the session for a new one.
- The tokens-per-second reading on a Claude session is output over the time Claude Code spent waiting on the API. dsh's own figure assumes one model call per step; a Claude step is many calls with tools run between them, and the reading came out several times too high, when it showed at all.
- Reopening a restored session no longer risks a second copy of a message that was sent with an attached file, and it now brings in slash commands typed at a terminal since the session was stored. The check for what the session already holds compared text exactly, and dsh and Claude Code space the same message differently.
- A title in the Restore tab shows an attached file by its name, where it used to show the opening words of the note dsh sends Claude about the file. A session interrupted before its first prompt is no longer titled `[Request interrupted by user]`.

- On dsh 0.2.1 with Performance & usage set to Compact, the cost readout sits with dsh's stats and looks like them. dsh 0.2.1 draws each stat as its own entry in the composer dock, and in Compact the readout landed after the context meter in the meter's style.

## [1.5.2] - 2026-10-01

dsh: runs on 0.2.0-rc.1 through 0.2.0-rc.2; built and tested on 0.2.0-rc.2.

### Fixed

- On Windows the Memory, Instructions, Skills, MCP, Rewind and Restore tabs and the workspace search answer for a session opened in a drive path (`C:\work\repo`). Every one of them refused the directory with a 400, and Plugins, Diagnostics and the feature switches silently lost their project and local scopes. The managed settings and managed CLAUDE.md are read from the CLI's own directory for the OS (`C:\Program Files\ClaudeCode`, `/Library/Application Support/ClaudeCode`), and a `configDir` given as a drive path is no longer joined onto the working directory. Thanks to @Clemens66666 (#145).
- The Memory tab lists the memories Claude actually wrote. Claude Code keys auto-memory by repository, so a session opened in a linked worktree or in a subdirectory shares the main checkout's memory; the tab looked under the session's own directory and showed an empty list. It also follows `autoMemoryDirectory` from the managed and user settings. Thanks to @Clemens66666 (#146).
- A session opened in a subdirectory of a repository, or in a linked worktree, reads the files the CLI reads. The Settings editor's local scope, the feature switches and the plugin roster use the `settings.local.json` at the repository's root, where the CLI keeps it, and still count the session directory's own file below it. The MCP tab lists local-scope servers, which the CLI files under the repository's root, and project servers from a `.mcp.json` in any directory above the session's. The Skills tab lists project skills from each directory up to the repository's root. Before, all four looked only in the session's own directory.
- A workspace whose path is longer than 200 characters resumes its Claude session and lists its transcripts and memory. Claude Code shortens such a directory name and adds a hash, and the plugin looked for the unshortened name.
- On a Windows host the workspace search works without `grep`, and session rows, workspace names and saved-memory lines show the last part of a `C:\...` path instead of the whole of it.
- On a Windows box where Claude Code runs commands through its PowerShell tool, a command shows as a shell card with its text, the approval dialog shows the command instead of its arguments as JSON, and the suggested permission rule covers that command (`PowerShell(git status *)`) instead of the whole tool. Only `Bash` was handled before.
- The note that tells Claude which dsh tools to use names only the tools the session has. It used to name `mcp__dsh__bash` on Windows, where dsh offers `mcp__dsh__pwsh`, and `mcp__dsh__list_subagent_models` and preset subagent tools in sessions that have neither, so Claude went looking for them and fell back to a native background shell dsh cannot see. Thanks to @Clemens66666 (#147).

## [1.5.1] - 2026-09-29

dsh: runs on 0.2.0-rc.1 through 0.2.0-rc.2; built and tested on 0.2.0-rc.2.

### Fixed

- dsh's context meter on a Claude session shows how full Claude's context really is. It used to add up every API call in a step, and each call resends the whole context, so a session at 740k of 1M read as 3.7M and the meter sat at 100%. dsh's session token pill now counts each step's context once instead of once per call; the Claude cost dialog still lists every call's tokens.
- On dsh 0.2.0-rc.2 a finished Claude turn shows its closing line again (`✻ Sautéed for 3m 27s · done 10:13 AM`) instead of dsh's "Completed in 1s". rc.2 reworded the label the plugin reads the duration from.

## [1.5.0] - 2026-09-28

dsh: runs on 0.2.0-rc.1 through 0.2.0-rc.1; built and tested on 0.2.0-rc.1.

### Changed

- Requires dsh 0.2 (`>=0.2.0-rc.1 <0.3.0`). dsh 0.1.7 keeps 1.4.1, served on the `dsh-0.1.7` npm tag.

### Fixed

- The plugin loads on dsh 0.2. dsh 0.2 refuses a plugin whose dsh peer range leaves out the running version, and the old `^0.1.5-rc.1` range stopped at 0.1.x.
- On dsh 0.2 the working line (verb, spinner, time and tokens) takes the place of dsh's "Deep diving" line under the running turn. The copy above the composer shows only once you scroll that line out of view. Before, dsh 0.2 left the plugin no header to draw in, so the copy sat under dsh's own line for the whole turn.
- On a phone the permission button shows only its shield and chevron, as dsh's own does, so the composer's buttons stay on one row. Before, its shortened label pushed the model button onto a second row. It also takes dsh 0.2's smaller corner radius.
- Send now on the steer card no longer flashes the edit box. While Claude is cut short the message shows dimmed, without its buttons, until it goes out.
- After Update in Settings > Boxes, the box's row shows the new Claude Code version at once. It kept the old one for up to a minute, and Refresh did not help, since the version came from a cached probe.

## [1.4.1] - 2026-09-27

dsh: runs on 0.1.5-rc.1 through 0.1.7-rc.2; built and tested on 0.1.7-rc.2.

### Fixed

- A message with a file or image that you send while Claude works shows on the steer card, both
  while Claude runs its own tools and while it waits on a dsh tool. Before, only text messages
  were listed. You can edit its text, remove it or send it now, and the files stay on it through
  an edit.
- A limit card you dismiss stays hidden until the limit resets, and a reset shows on the whole
  minute (1:00 PM, not 12:59 PM). The usage API names a slightly different instant on every
  read, so a dismissed card came back after the next message.
- The limit card above the composer says a limit is reached only when it is at 100%. The API
  flags a limit as critical before it is full (a model's weekly limit at 91%), and the card used
  to read "limit reached" then; it now reads "Fable weekly limit 91% used".
- The working line above the composer no longer shows beside the new turn's header for a moment
  when you send after a turn that ended with its header scrolled away.
- A file or image you send while Claude runs one of its own tools reaches Claude with that
  tool's result, like a text message does. Before, Claude answered the tool first and then the
  message as a reply of its own.
- A file or image sent on its own while Claude works reaches Claude at its next tool call, not
  after the turn ends.
- An image sent while Claude waits on a dsh tool (a subagent, a background job) reaches Claude.
  Before, only its text did.
- A file path in Claude's answer (the button that opens the file in the sidebar) takes the Claude
  accent instead of dsh's link blue, like links already do.
- The composer's text cursor is the Claude accent in a Claude session instead of dsh's blue.
- A triple click in the chat selects the whole paragraph again. The selection bar used to appear
  after the double click and move the chat, so the third click landed on other text; it now waits
  until the clicking is done, and no longer shows mid-drag either.
- The working line above the composer no longer flashes for a moment when you send a message,
  before the new turn's header appears.
- The working line no longer shows twice for a moment when the turn's header scrolls back into
  view or the turn ends, which on a phone happened on most turns.
- The Rewind tab lists each prompt as you typed it. A prompt sent right after an access change
  led with dsh's own note ("The approval policy changed from ...") and carried dsh's runtime
  context after it.

## [1.4.0] - 2026-09-24

dsh: runs on 0.1.5-rc.1 through 0.1.7-rc.2; built and tested on 0.1.7-rc.2.

### Added

- A Send now button on each waiting message in the steer card. It does what Claude Code's own
  send-now key (Ctrl+Enter) does: stops what Claude is doing and sends the message as the next
  turn instead of waiting for the current step to end. Needs dsh 0.1.7; on an older dsh the button
  says it cannot and leaves the message waiting.
- Quoted lines (`> …` at the start of a line) read as a quote in your sent messages, laid out
  like the quotes in Claude's replies (indented, with the accent bar), and dimmed in the composer
  as you type. Fenced code and a `>` mid-line are left alone.
- A finished Claude turn keeps a closing line in its header instead of dsh's "Took 27s", the way
  the terminal ends a turn: `✻ Crunched for 27s · done 3:21 AM`, in grey, with the CLI's own
  closing verbs. A stopped turn reads `Interrupted · What should Claude do instead?`.
- Select text in a Claude chat and a bar docks on the composer. Quote puts the passage into your
  message as a Markdown quote; Ask sends it as a side question whose answer appears in the aside
  card without adding a turn, and a blank question asks Claude to explain it. Settings → Oh My
  Claude → Selection bar turns it off. Needs dsh 0.1.7.
- The steer card (the "Waiting for Claude" card above the composer) has a Send all now button: with
  more than one message waiting, it sends them all at once, next to Edit all.
- Claude's working line (spinner, verb, figures) repeats above the composer once the turn's own
  header has scrolled off screen or is not drawn. dsh 0.1.7 keeps that line in the turn header,
  which a long run of tool cards pushes out of view, and on a long turn the header sits above the
  "Load earlier" fold and is not drawn at all. It is on by default; a switch in Settings > Oh My
  Claude turns it off for someone who wants only dsh's header line.
- Chinese. Everything the plugin draws follows dsh's language setting (Settings → General →
  Language), or the browser's language when none is picked, and switches without a reload. The
  plan review dialog, the not logged in tag and the login message follow the stored setting. A
  Chinese README sits beside the English one.
- Claude's tool headers in the chat use the words dsh puts on its own tool cards when the stored
  language is Chinese (读取, 写入, 编辑, 网页搜索, 网页获取, 更新任务清单, with 输出 and 失败 on
  the result rows). Bash, Grep, Glob and MCP tool names stay as dsh shows them, in English. The
  status lines the plugin writes into the chat (compaction, retries, model fallbacks, usage limits,
  denied tool calls, "more lines" on long output) and the `/btw` replies follow it too.
- The usage panel, the context breakdown and the usage report in Settings read in Chinese too,
  including the sentences Claude Code and the usage API send in English. A sentence from a newer
  Claude Code shows as sent until it is added.
- A card above the composer lists the messages you steered in while Claude works, until Claude
  reads them, with Edit, Remove and Edit all (every waiting message as one, as Claude Code's up
  arrow does). Nothing goes out while the editor is open. A message Claude already has is left
  alone and the card says so. Queue mode keeps dsh's own editing.
- A Chinese set of working verbs for the turn status line, in the same cheeky spirit as Claude
  Code's English ones (炼丹中, 憋大招中, 叽里咕噜中). Your own `spinnerVerbs` in Claude Code's
  settings still apply on top of them, or replace them.

- The plugin carries its own mark and its own name into dsh's Plugins page, where dsh 0.1.7 draws a
  card per installed plugin. Before this it took the default artwork every plugin without one gets.

### Changed

- The Node the plugin declares is 22.15, up from 20.11. Nothing changes for anyone running dsh:
  the plugin runs in dsh's own process, and dsh's session store already reads and writes its logs
  with `node:zlib`'s zstd, which first shipped in Node 22.15. The plugin's session repair reads
  the same logs the same way.
- `tools/dsh-session-repair.ts` now imports the repair from the plugin and no longer needs the
  `zstd` binary; node 22.15 or newer is required for `node:zlib`'s zstd, which dsh itself imports
  (its package.json declares no engines range).
- The working line follows the CLI's own status line more closely: the shimmer sweeps left to
  right while a request is out and right to left while a reply streams, and breathes in place while
  a tool runs; the spinner glyph eases the way the CLI's does; the bracket after the verb stays away
  for the first 16 seconds of a turn with nothing to say; the warm and stall tints drop the moment
  their cause ends instead of fading, and a slow request after a tool no longer reads as a stall; the
  verb list matches Claude Code 2.1.280 (`Kerfuffling`, `Transmogrifying`, American spellings); the
  45-second thinking word is the CLI's `deep in thought`.
- The tab no longer asks the server on timers for the status row, the steer card, the
  waiting-for-you notice, the idle chip, the cost line and the permission capsule. One event stream
  per tab carries them (server-sent events on `GET /dsh-oh-my-claude/events`), so a steer card
  appears the moment the steer is queued, a prompt opened in a background session is announced
  even in a hidden tab, and a running session's page makes 18 requests a minute instead of 206
  (a blank session 4 instead of 80; measured on dsh 0.1.7-alpha.2, 2026-09-23). The old timers stay on as a safety net: every 30 s while the stream is up,
  at their old rates while it is down. A hint flipped in another browser reaches this one at once.
- The list rows in the ✻ panel's tabs (transcripts to restore, memory files, instructions, prompts
  to rewind to, changed files) no longer sit in their own hairline box; like dsh's rows they are
  bare at rest and tint under the pointer.
- Less work per frame and per poll. The status line no longer forces a style recalc or walks the
  page eight times a second; the row mask for withheld context re-runs only when rows are added,
  not on every streamed chunk; the cost pill, the send-button tint and the panel's fit-above
  measurement search a small root instead of the whole page; a hidden tab makes no status request
  and paints no spinner. On the server, the hints file is parsed once per change, a box's runtime
  status is remembered for a minute (three processes, or three ssh connections per box, per ask
  before), the three ssh probes of a box run over one connection, and the steer card's poll no
  longer reads the whole session log each second.
- The Claude permission control, the Add workspace dialog with its box dropdown, and the orange
  mark on a running Claude session's sidebar row now sit in dsh's own slots
  (`conversation.input.permission`, the two directory-flow holes, and the session row's action
  strip) instead of rewriting dsh's DOM. The permission menu is drawn by the plugin, so it no longer
  depends on dsh's menu markup, and the row mark follows the session id rather than the row title.
  The old DOM paths stay as the fallback on a dsh that refuses the slot.
- The Add workspace dialog with the box dropdown appears only once an SSH box is saved. With none,
  the sidebar "+" and the hero's Add workspace open dsh's own dialog, and saving the first box
  swaps ours in without a reload.
- The inline-or-rows choice for Claude's tool activity moved from the Tune tab to Settings > Oh My
  Claude, as a Native tool rows switch. It configures the bridge, not Claude Code, which is what
  Tune is for.
- Native rows are the default on dsh 0.1.7 and later. There the text streams live between dsh's
  own tool cards and the rows survive a reload, so Claude's tool activity looks like every other
  provider's in dsh. Inline stays the default before 0.1.7, where a step's text lands only when it
  settles. A mode picked in Settings > Oh My Claude, or a `toolsInline` set in the config, still wins; and a dsh that
  stops loading rows locks the switch and the plugin writes inline on its own.
- Remember model per workspace remembers the Claude too, not only which Claude model. dsh 0.1.7
  makes each workspace's blank session ahead of time on the deployment default with no selection
  of its own, so a workspace that always ran Claude opened on llama and the memory, which only
  ever changed the model, had nothing to act on. A new session now opens on the box and model the
  workspace last ran Claude on; a blank you have switched by hand is left as you set it. The first
  Claude turn in a workspace after this update records the mount, and it sticks from then on.
### Fixed

- Ask on selected text and `/btw` work on a session whose Claude process was stopped for being
  idle: the process starts again with the conversation and answers, instead of "send a prompt
  first". A session with no turn since dsh started still needs one.
- The cost pill stays in the footer after switching back from a subagent. With no stats row on
  screen yet it could attach itself beside the Oh My Claude button in the composer, grey, until a
  refresh.
- In a Claude session, a slash command or skill typed in the composer and its `@` file chips take
  the Claude accent instead of dsh's blue, matching the chips in sent messages.
- A Claude Code session restored into dsh opens on the model it last ran and the access it ran
  under (a bypass session gets Full access), instead of dsh's default model and Workspace access.
  A model Claude Code has since retired lands on the newest one of the same family.
- The Claude Code update card is about the Claude Code you picked. It followed the box a session's
  turns run on, which in a remote workspace is that box whichever model is selected, so a session
  deliberately set to this machine's Claude was offered the other one's update. It now reads the
  model picker, switches with it on the next poll, and its Update button acts on the box the card
  names. No extra request and no extra probe: the poll was already running and the server answers
  from the updater its own half-hourly tick keeps fresh.
- A switch in the Tune tab reads as you set it at once; it showed off until the panel was opened
  again.
- A session switched from Claude to another provider drops the Claude permission control and the
  composer button at once; they stayed until a refresh.
- Opening a session from the Restore tab now folds in the turns its Claude Code transcript gained
  since the session was last in dsh (a session driven from the terminal used to stop at the turn
  count it had when first restored). A stored log dsh refuses for a reason the plugin cannot mend
  gets a Reseed from transcript button on the panel's Diagnostics tab; the old log is kept as
  `.bak`.
- dsh's Back-to-bottom button no longer rises when the working line above the composer appears;
  it stays where it was, and the line leaves the button's corner free so the two never overlap.
- A session log dsh refuses to load for one of the three known reasons (an unadvertised tool row
  from rows mode before 2026-09-22, a restore seeded without its system head in 1.3.1 and earlier, a Stop
  that left a tool call open in 1.3.1 and earlier) is repaired by the plugin itself: at start, when the
  session is opened from the Restore tab, and when a restart wakes it. The original is kept beside
  the log as `.bak`, the panel's Runtime line says what was repaired, and a refusal the plugin does
  not recognise is reported there instead of a silent failure to open.
- dsh's Session statistics for a Claude session: time to first token now runs to the first byte
  of Claude's response, and tokens per second counts the think, where before a silent think or
  a step ending in a tool call left dsh with no first token at all (a 23 s step read as 23 s to
  first token and 3,980 tokens a second). The user guide says what each figure covers here.
- The Claude Code update card shows only in a session that runs on Claude Code; a session on
  another provider drew it too.
- On a phone the permission capsule by the composer ends in an ellipsis instead of breaking into
  a second line under its chevron.
- Durations past an hour read `1h 40m 42s` in the working line and the cost dialog, not
  `100m 42s`.
- The dark theme's shimmer is the CLI's dark value; it used the light one on both.
- On a phone the working line above the composer starts where the chat text does; it began
  32 px further left, past the composer's edge.
- The steer card now lists a message typed while Claude is inside a dsh tool (a subagent, a relayed
  job or shell). Edit and Remove work there; Send now waits for the tool to end, and the card says
  so. Before, such a message showed nowhere until the tool ended.
- The working verb in the turn header stays through a plugin reload. A rebuild or an upgrade
  landing during a turn used to hand the header back to dsh's own "Deep diving…" until the next
  turn; the working line above the composer was never affected.
- On dsh 0.1.7 (session format v4) the plugin's own wake, restart, reconnect and usage-limit
  notices failed the turn they opened with *format v4 message requires a producer-owned source
  kind*, so every session nudged after a dsh restart died on its first turn until someone typed.
  The notice now carries the source kind v4 expects; v3 logs keep the old shape.
- A Stop pressed while one of Claude's own tools (Bash, Read…) was running left that tool's call
  open in the session log, and dsh refused the whole session on the next load (*Failed to load
  history … step/end leaves unresolved tool call*). The placeholder result now lands on every way a
  step can end, including the Stop, and `tools/dsh-session-repair.ts` closes the open calls in a
  log already refused for it.
- A session restored from a Claude Code transcript stays loadable after its first live turn. The
  restore seeded the log without the system-prompt entry dsh keeps as the log's first line; dsh's
  loop wrote one on the first live turn further down, and from the next reload on (a dsh-web
  restart, a phone or second browser opening the session) dsh refused the whole log with "system/
  message requires a protected first surface head". The seed now writes that head first, and
  `tools/dsh-session-repair.ts --check --all` finds and mends every session restored before this
  release, whether dsh has refused it yet or not.
- Opening a transcript whose session dsh already has on disk no longer fails with a 500. When the
  running catalog had dropped a session but its log was still on disk (a load that failed once, a
  log put back by hand), clicking it in Restore tried to recreate it and dsh answered `session "…"
  already exists`. It now attaches and opens the stored log instead, so the session comes back
  rather than erroring.
- The Restore tab reaches every transcript in a workspace. It showed eight and left the rest to
  the search box, with nothing saying more existed; now a Show more line under the eight brings
  twenty at a time and says how many are left. Searching starts the list short again.
- A running DeepSeek or llama session's sidebar glyph stays dsh's blue while a Claude session is
  open. It went orange with the rest, since the rule reached every running glyph on the page; the
  sidebar rows now take the orange only from the mark on a running Claude row, and turn it on and
  off the instant the row's state flips rather than on the next one-second pass.
- The permission capsule shows the mode Claude is running in, not the last pick. Picking Bypass on
  a session whose process started in another mode used to get the CLI's refusal as raw text, and a
  later look showed Bypass while every tool call was still being denied. Bypass is now stored for
  the next turn, which respawns the process in it, and the menu says "Bypass · full access takes
  effect on the next turn" until then. A transcript opened from the terminal keeps the permission
  mode it ran under instead of the workspace default. When dsh's approval prompts are switched
  off, a denied tool call tells Claude that dsh auto-denied it and nobody was asked, instead of
  "the user denied this action".
- A step that hands dsh a tool call no longer ends while one of Claude's own tools is still
  running beside it. Claude firing Bash and a dsh tool in one message left the Bash call without
  a result row in that step, and dsh refused the whole session log on the next load ("step/end
  leaves unresolved tool call"). The step now waits up to ten seconds for those results and
  closes any still running with a placeholder row, so the log always loads. The same placeholder
  now also closes native tool calls left open when the turn ends without a dsh tool call at all,
  including the process dying mid-step (a server restart, a crash), so that path can no longer
  strand a call and break the log either.
- Buttons and rows in the ✻ panel and in Settings > Oh My Claude tint their background under the
  pointer, the way dsh's own rows do, instead of turning their border orange. In dark mode the
  faint hairline going orange read as a border appearing on whatever was hovered, on every tab.
  The orange border is now the keyboard focus ring only.
- The permission capsule no longer catches clicks far above and below itself. Its label had a
  line height of 260 px inside a 28 px button, so a click in the composer near it opened the menu.
- The status line under a turn that was stopped or failed no longer keeps going, and no longer
  comes back with a new verb after it is taken down. dsh leaves such a turn's group open, and the
  line was rewired on every frame; a group whose sentence has stopped changing is done and stays
  done.
- Settings > General > Permission is dsh's own again. dsh 0.1.7 draws the same permission control
  there as in the composer, and the access shield adopted it too: its six Claude rows appeared in
  that dropdown and the row kept reading "Full access" whatever was picked. The shield now only
  touches the control inside its own composer.
- An SSH box reports its own Claude Code again. Every box probe was run with this box's resolved
  path to `claude`, which does not exist there, so a box read as "no claude", its version as
  unknown, and the update card offered a release it could not compare against. The box is named the
  binary as configured, the way its turns already were.
- A session in a remote workspace runs again when the plugin's own mount is the local one. The
  turn carried this box's absolute path to `claude` to the far box, where it does not exist, and
  failed with `claude exited 127`. The far box is named the binary as configured and finds its own.
- Picking a permission mode marks the menu at once. The pick used to sit on the old mode for the
  second or so the change takes, which read as a click that had not landed; a change that fails
  now puts the real mode back.
- The result of a tool dsh ran for Claude is read back on dsh 0.1.7, which answers it as a message
  of its own rather than a block inside a user message. Without this the relay saw no result and
  the turn waited on one that had already arrived.
- A transcript brought in through Import is readable on dsh 0.1.7. Its log was stamped version 3
  while 0.1.7 writes and expects version 4, and that dsh refuses a file whose name and header
  disagree. The version is read from dsh itself now.
- The plugin's own text follows the language setting on dsh 0.1.7 again. That release replaced the
  settings read the server used, so every server sentence stayed English whatever the setting said.
- Unarchiving a session on dsh 0.1.7 uses the method that release added for it; the internals the
  older path reached for are private there.
- The cost reads last in dsh's stats row again, in dsh's own pill shape. dsh 0.1.7 draws each stat
  as a plain pill rather than a button inside an anchor, which left the cost wearing an icon's
  style: a bordered box with the mark stacked above the figure. Switching Performance and usage
  between Compact and Detailed rebuilds that row, and the rebuilt stats landed after the cost,
  putting it first; it moves back to the end and re-copies dsh's pill style when that happens.
- The turn status line is back on dsh 0.1.7. That release moved the visible line into the button
  heading each turn's process group and left the old row for screen readers only, so the verb,
  spinner and figures were still being drawn, into a node one pixel tall that nobody could see.
  The line now goes in the button beside dsh's own sentence, which is hidden while it is up and
  comes back the moment the turn ends. The elapsed time in the bracket is read from the turn itself
  rather than off dsh's clock, which 0.1.7 folded into that same sentence.
- Changes, MCP and Diagnostics no longer ask the CLI for anything in a session nobody has prompted
  yet. There is no Claude running to answer, so the tabs say so straight away instead of firing
  three requests that can only be refused, and the permission readout says it in words rather than
  showing the refusal as an error.
- The cost card and the panel's menus are solid again on dsh 0.1.7, which made its menu fill
  translucent and put the blur behind it. Without that blur the cards read as see-through over the
  chat.
- Runs on dsh 0.1.7-alpha.1, which renamed every sized icon export in its primitives package. On
  0.1.7 the old names arrived as undefined and React threw where they were drawn, so the composer
  cards, the Oh My Claude panel, the directory browser and the add-workspace box list all went
  missing at once. Each icon now resolves to whichever name the installed dsh has, and 0.1.5 and
  0.1.6 keep working.
- The Claude look no longer drops off new sessions until a refresh. One passing error from dsh's
  session list could switch off the plugin's page code for the rest of the tab's life; now only a
  real unload does.
- Tool headers in the chat no longer show up now and then as a plain line with the code block
  open under it until the tab is reloaded. A paragraph dsh reused for a header was never picked up.
- Runs under DSH Desktop. The plugin finds `claude` in the usual install folders when dsh starts
  with a short PATH, as an app opened from the macOS Dock does, and the update pill no longer
  offers a `dsh plugin` command Desktop refuses; Desktop updates plugins from its own page.
- On Windows the plugin starts Claude as a plain child instead of through the keeper, which needs a
  Unix socket and `systemd-run`, so turns no longer fail there.
- Turns no longer fail with "keeper did not answer" on a Linux box where `systemd-run` is installed
  but cannot reach the user session (a container, WSL, some SSH logins). The keeper now starts as a
  detached process there.

## [1.3.1] - 2026-09-21

dsh: runs on 0.1.5-rc.1 through 0.1.6-alpha.2; built and tested on 0.1.6-alpha.2.

### Changed

- Every tab of the panel keeps the same inset on all four sides, the one dsh's slash menu uses,
  with the same section labels, 13 px text on a steady line height, and the thin Settings rule
  under open folds.
  The MCP add form and the New skill form take the panel's field look.
- The Skills tab opens with its groups folded, so user, project and plugin skills and Skill costs
  all show at once. A search opens them to show its matches.

### Fixed

- Scrolling to the end of a panel tab no longer scrolls the chat behind the panel.
- Clicking outside the panel to close it no longer sends focus back to the ✻ button, which lit up
  its tooltip. Escape still returns focus there.

## [1.3.0] - 2026-09-21

### Added

- On a box that has never used the plugin, a small bubble above ✻ says what lives behind it. It goes
  for good on the first open or its ×, and a box that already used the plugin never shows it.
- Plan limit warnings. When a limit the session's model counts against is close, the usage ring
  turns amber, and red once it is reached, with a one-line notice above the composer saying which
  limit and when it resets. The grading is Anthropic's own, a per-model limit such as the weekly
  Fable one only counts in a session on that model, and a model or limit added later is covered
  without an update. On by default, with a Customize fold in Settings to keep only the ring or only
  the notice; the notice can be dismissed until the limit resets.
- The Tasks tab shows dsh's own goal next to Claude Code's: the current one with its phase, rounds
  and, when blocked, the reason, and a Past goals fold with every earlier goal the session had and
  how it ended. It is read from dsh's session log, and it shows whether or not Claude is running.
  Claude Code's own goal appears beside it only when the CLI holds one.
- The Diagnostics tab opens with a line reading how many of this plugin's assumptions about dsh's
  own markup still hold. Every dsh upgrade that has broken the plugin broke it silently, by moving
  something a selector pointed at, and the cost was never the fix but the days before anyone
  noticed. A break now shows the first time the panel is opened, and names what stopped working.
- The session browser can search inside transcripts, not only their titles. Type a phrase, press
  Search transcripts, and the list narrows to the sessions that said it, with a snippet under each.
  The scope dropdown covers this workspace or every workspace on the box. It searches your messages
  and Claude's replies; tool output is not searched, and the status line says so.
- A one-line nudge under the Settings heading, with the repo's live star count and a link to it.
  The `×` hides it for good on the box, which also stops the count being read.
- A session that stops to ask you something now raises a notice, the way one that finishes a turn
  already did. A permission dialog or an MCP question keeps the CLI's stream open, so the session
  still reads as running and nothing fired; a prompt on a tab you were not looking at could sit
  unnoticed. The notice says whether Claude wants approval, an answer, or a look at a plan.
- An MCP server that needs signing in can be signed in from the MCP tab. The row carries a Log in
  button that opens the server's sign-in page in a new tab and then watches for the server to come
  back; before this the only way through was `/mcp` in a terminal. The sign-in has to finish in a
  browser on the box Claude Code runs on, which the row now says.
- The Skills tab's Skill costs fold now shows a sortable table instead of Claude Code's raw
  `/skill-doctor` text. Click a column heading to reorder; it opens on the last seven days' tokens,
  largest first. Cells sort by the magnitude they name, so 188.5m ranks above 54.3m. A report whose
  header is not the six known columns still shows as raw text.
- Concise joins the output styles the Tune tab offers. It is one of Claude Code's four built-in
  styles and the only one the row left out; it makes Claude answer tersely and skip the preamble.
- The Plugins roster names a plugin that loaded with a warning, under the block that names one that
  failed. A warning is the CLI's own wording for a plugin it took but had to work around, such as a
  default folder the manifest shadows. The list refreshes when the session next starts, since the
  CLI reports no warning count on a reload.
- The Skills tab can now add, edit and remove skills, not only list them. New skill writes a template `SKILL.md` and opens it for editing; Edit and Remove act on your own and the project's skills, while a plugin's stay read-only. A change reaches the running session at once, so a new skill's slash command works without restarting Claude.
- **What else drives your usage**, a fold in the Skills tab: which skills, subagents, plugins and
  MCP servers drove this machine's sessions over the last 24 hours and 7 days, and Claude Code's
  own sentences about how the work was shaped. It reads Claude Code's `/usage` on the box, so the
  figures match what `claude` reports in a terminal; the answer is kept on disk, so opening it is
  instant, and a Refresh control reads again.
- The Claude Code update card links the version it offers to that release's entry on
  code.claude.com's changelog, in a new tab, so what changed is one click from the offer.
- The Plugins roster names any plugin the Claude Code CLI could not load, with the reason, in a
  red block above the plugin rows. The block clears once a plugin reload reports no errors left;
  until then it shows what the session's last start found.
- A model fallback now surfaces in the session. When Claude's safeguards flag a message and re-run
  it on another model, the transcript shows a line naming the model that answered and the category
  that flagged the request, and a desktop notice says the same when the turn ends in a background
  tab. The model picker moves onto the answering model when the switch sticks for the rest of the
  conversation, matching the app, and stays put when the fallback was a one-off or a subagent's.
- A Skills tab in the panel gathers every skill the CLI can reach, grouped into User, Project and
  Plugin sections, and folds in Claude Code's own `/skill-doctor` report of what each costs in
  context and how often you have used it. The report runs the command as a throwaway one-shot, so no
  message reaches the model and it costs no usage. This replaces the Skill costs card that sat in
  Settings and the skills list that sat under the Instructions tab.

### Changed

- Claude Code update settings moved out of the Tune tab into Settings, under the Claude Code updates
  switch they depend on: the release channel, Update on its own, Check now and the run history.
  They sit behind one Options line that shows the current choices and opens on a click, and show
  at all only while the switch is on. With more than one box, a picker chooses which box they apply
  to. The Tune tab now holds only how Claude answers.
- The panel's tabs work from the keyboard. The strip is one stop in the tab order, the arrow keys,
  Home and End move between tabs, and opening the panel moves focus into it rather than leaving
  Tab to walk the page behind.
- The two dock cards, the Claude Code update card and a side question, have a real fold button in
  their header with Copy and close beside it, where the whole header used to be a clickable div
  holding buttons, which a screen reader cannot use. The side question's chevron now sits before
  Copy. The update card also stops its countdown to closing while it has keyboard focus.
- The Restore, Skills and Session browser searches look like dsh's own: its magnifier inside the
  field, the base layer behind it, 32 px tall. The Restore and Skills ones had been squeezed to
  17 px.
- A session with no title shows as `Untitled · <id>` in Restore and the Session browser, not as a
  bare date, and the Settings card that lists every session is called Session browser, not
  Archived Sessions.
- A new session's MCP tab says Claude starts on your first message, in muted text, instead of a red
  "no live Claude process".
- The chips dsh draws in a sent bubble, a skill it knows such as `/ic-logos` and a file
  mention, take the Claude look's accent under the "Links, rules and quotes" group instead of
  dsh's blue, so a sent skill reads in the same colour as the rest of the Claude chrome.
- A Claude command or skill run from dsh's slash menu (`/claude-<name>`) shows in the transcript
  as the bubble the person sent, `/name arguments`, instead of a collapsed context row. The row
  was easy to miss when reading back where a turn started.
- Each turn read the session's whole event log twice, front to back, to find the open turn and
  step and the last todo list; both reads now start from the tail and stop at the first hit, so a
  long session pays for a few events instead of all of them. The model-selection lookup used on
  a continue-after-limit does the same.

### Fixed

- The restore pulse on ✻ could fire a second time in the same tab, because marking one hint as seen
  dropped the others the tab had already read.
- The dsh hooks line in Diagnostics no longer turns amber on a blank session. It checked for the
  context ring, which dsh only draws once a session has context.
- The ✻ panel no longer runs under dsh's top strip in a short window. On a new session the
  composer sits mid-screen, and the panel sized itself to reach the top of the window, while dsh's
  conversation area starts 40 px lower and clipped its first rows, the Restore search among them.
  It now stops 8 px short of whatever clips it.
- Adding your first ssh box in Settings now switches Add workspace over to the box picker straight
  away. The picker read the box list once when the page loaded, so a box added afterwards did not
  show up until the tab was refreshed. It now rereads the list when Settings saves it, and when the
  tab comes back into view.
- The terminal mirror no longer replays exchanges it already showed after dsh restarts. Two saves
  of where it had read up to could land at once, and the older one could win, so the next start
  read from an earlier point and posted those exchanges into the session again. Saves now run one
  at a time, in the order they were made.
- A skill both dsh and Claude Code know now reaches Claude once instead of twice. dsh stops sending its own copy when the CLI lists that skill's name, because Claude Code injects the body itself. A skill only dsh knows still reaches Claude, since that copy is the only one.
- The effort picker now honours settings.json `maxEffortLevel`, so it lists only the levels the CLI will run. Before this it offered every level a model supports and the CLI quietly clamped a pick above the cap, so the picker showed an effort the turn never used.
- The percentage dsh prints beside the context ring, visible on a phone, said 100% while the
  ring and the usage panel said 58%. dsh draws that text from the same pressure figure that pins
  the ring for a Claude Code session; the plugin already corrected the ring and its label, and now
  corrects the text too.
- Under the default `spawn: keeper`, a Stop or idle timeout sent the CLI a SIGTERM and nothing
  more, so a `claude` wedged inside an uninterruptible tool outlived both; the keeper now follows
  with a SIGKILL after five seconds, as the plain spawner already did.
- The Claude Code update card stays folded once folded. The fold lived in the card's own
  state, so switching sessions remounted it open; it is now kept on the box for that release,
  beside the dismissal, and a fold made in one tab reaches every other tab and session on the
  box within a few seconds. A newer release opens the card again.
- Stop, then send again within a few seconds: the new turn no longer fails with the CLI's
  `[ede_diagnostic] result_type=user` text. When a steer had been forwarded to the CLI before the
  Stop, the plugin still waited to park the step on it, read the CLI's interrupt echo as that
  boundary, and left the interrupted turn's error result for the next prompt to read first. The
  interrupt now clears the park flag; the CLI runs the forwarded steer as a turn of its own, and
  its reply arrives the way a background reply does. An error there is dropped the way a
  background error is.
- A request could make ssh run a command on the machine hosting dsh. Two Tailscale routes passed
  a host from the request straight into `ssh`, and a host of `-oProxyCommand=<command>` is read
  by ssh as an option that runs the command before connecting anywhere. Anyone who could sign in
  to dsh could do it, outside every permission mode Claude has. The host is now always a
  destination, never an option, for every ssh call the plugin makes.
- The saved-boxes file, which holds each remote dsh's sign-in token, was readable by every
  account on the machine. It is now readable by its owner only.
- Memory no longer grows for as long as dsh runs. Several records kept per Claude session were
  never removed, so a box that opens a few hundred sessions a week carried every one until dsh
  restarted. They now go with the session's process.
- Every form field in the panel and in Settings has a name a screen reader announces. Most had
  only a placeholder, which disappears as soon as someone types.

### Removed

- The `/tailscale/peers` route, which nothing called; the add-box form reads `/tailscale/status`,
  whose reply carries the peers.

## [1.2.1] - 2026-09-18

dsh: runs on 0.1.5-rc.1 through 0.1.6-alpha.2; built and tested on 0.1.6-alpha.2.

### Added

- The update pill reads the newer release's dsh floor off the registry and stays quiet when this
  box's dsh does not reach it, so an update never replaces a working plugin with one built for a
  newer dsh. The box's own dsh channel brings the newer dsh in its own time. `/status` names the
  box's dsh and this build's floor.

### Fixed

- The dsh context card's block sizes, its CLAUDE.md row and the session notices watcher find the
  open session again on dsh 0.1.6-alpha.2. All three still read the list snapshot's `current`,
  which that dsh removed, so the card showed no sizes and no CLAUDE.md count, the return recap
  never fired, and the title's waiting mark did not clear for the session on screen.
- An attached image over 2000px on a side no longer breaks the turn once a conversation holds
  more than twenty images. The API caps each image at 2000px from the twenty-first on, the CLI
  answered "an image in the conversation could not be processed and was removed", and a wide
  screenshot in a long design session hit it twice in five minutes. Such an image now goes by
  path, and the note under the prompt says to Read it, which scales it; smaller images still
  ride inline as before. Matches the 2000px the CLI applies to everything it ingests itself.
- A keeper whose socket path is over Linux's 108-byte limit now says so in keeper.log and exits
  before spawning Claude, instead of failing to listen with `EADDRINUSE` and leaving dsh to report
  "keeper did not answer". Only a state dir nested very deep reaches it.

## [1.2.0] - 2026-09-18

### Added

- The status row names the dsh tool a turn is waiting on: `running job_output for 151s`, after the
  clock and the token count. While dsh ran a tool for Claude the bracket used to empty down to the
  clock, and the count restarted from zero when the result came back; both now hold through the
  wait.

- A switch for the footer cost readout, in the plugin's settings, on unless it is turned off. The
  turn records behind it are kept either way, so the figure is whole again the moment the switch
  comes back.

- Proxy reaches Anthropic, a setting for a box whose `ANTHROPIC_BASE_URL` is a proxy in front of
  api.anthropic.com. Claude Code assumes 200k for its 1M models behind any other host (and stops
  compacting Fable); on such a box, sessions start with the CLI's own flag for a proxy that
  forwards, and the context popover names it when it sees a session in that state. A session
  already running follows on its next message.

  Auto, On or Off, and Auto is the default: it asks the base URL once per dsh run, with no key
  attached, and takes Anthropic's own authentication error and request id as the answer. A proxy
  that forwards passes both through, a gateway routing to another provider does not, and a proxy
  that cannot be reached is left alone rather than assumed. On and Off are answers a person gave,
  so detection never overrides one. Nothing changes without a base URL.
- A Changelog card in Settings → Oh My Claude, above Report a problem and collapsed. It lists what
  the last five versions added, changed and fixed, read from the plugin's own `CHANGELOG.md` when
  the card opens, with the installed version marked. The file now ships in the npm package; an
  install from before this has no copy, and the card says so with a link to the file on GitHub.
- A card above the composer when a newer Claude Code is out for the box a session runs on, with an
  Update button that runs `claude update` there from dsh, an Always update link, and a dismiss that
  holds until the next release. The same button sits on each Boxes row in Settings. Under Tune: a
  Release channel row, an Update on its own switch and the history of runs; in Settings, a switch
  for the whole feature. A headless `claude -p` never updates itself, so until now a box relied on
  the terminal for it.

### Changed

- The icon tile on dsh's changed-files card takes the accent colour in a Claude session, with the
  links and rules group; it stayed dsh's blue beside an orange chat.

- The proxy control takes its width from the word it shows, so Off and On sit narrower than Auto
  instead of every state holding the widest one's box.

- The cost pill reads `$28.84 · $7.78 last`; the cached-token count that used to close it has moved
  into the panel behind it. dsh's own neighbouring pill already reports the session's tokens and
  cache hit rate, and ours was the longest pill in the row.

- The cost panel is capped at 320px rather than 440px, so the API-rate footnote wraps instead of
  setting the panel's width. It stood half again as wide as dsh's stats panel beside it.

### Fixed

- The first turn after a dsh-web restart no longer fails with `UNSUPPORTED_REASONING_EFFORT`
  when an effort is selected, and the effort menu is back for every model. The model lineup the
  CLI answered was kept on disk under one key and read back under another, so after a restart
  every row seeded with no effort levels until a live process answered again, which the failed
  turn never let happen.
- The context meter's breakdown request no longer prints a red 409 in the browser console on
  every session switch. The route answers 200 with `ok: false` when the session is mid-turn or
  has no live process, which is what the client already read.
- A dsh-web restart no longer logs you out of the desktop. A keeper whose Claude failed to start
  (the binary missing, or its folder gone) recorded no Claude pid, the plugin read that back as
  `-1`, and the next start's cleanup asked whether "pid -1" was alive and then sent it SIGTERM.
  On Linux `-1` means every process you own, so the signal reached your login session's own
  manager, which ended the session (2026-09-17, 20:18). Only a positive pid is treated as a
  process now.
- The Remote workspaces card in Settings shows a workspace the moment it is added from the Add
  workspace dialog. It used to list it only after a page reload.
- Removing an ssh box removes the workspaces pinned to it, from the sidebar and from the card. They
  used to stay in the sidebar with no box behind them. The box's row says how many workspaces go
  with it before you confirm. Their sessions stay, under Ungrouped, and say why they cannot run
  until the same folder is pinned again.
- A remote workspace deleted from the sidebar's own menu no longer comes back in the Settings card.
  dsh deletes it in its own list and never told the plugin, which kept its record; the plugin now
  checks its records against dsh's list and drops the ones dsh no longer has.
- A file or image attached in a session that runs on an ssh box can be read there. Claude used to be
  handed a path on this PC. The attachment is now copied to the box over ssh first, into
  `~/.local/state/dsh-oh-my-claude/attachments/`, and Claude gets that path.

- A session left idle long enough for dsh to unload it is woken again when Claude finishes a
  background task on its own. dsh 0.1.6 answers a cold resume with `{ agent }` where 0.1.5 answered
  the agent, the plugin read the wrapper as the agent, and every such wake failed; the reply sat
  unseen until the next typed message. Both shapes are read now.

- A child's report and a subagent's finish notice now reach Claude when they land mid-turn. A
  message dsh spliced into a running step a few seconds after a typed steer was forwarded only if a
  person typed it; a child's `send_message`, a settlement notice or a job's finish line in the same
  step was claimed by dsh and never written to the CLI, and the session went quiet while Claude
  polled a log for a report that had already arrived (three times on 2026-09-16). Every text
  message dsh delivers mid-step now goes over stdin the way a typed steer does, marked by its id so
  it is read once; one carrying a file or image waits for the next tool result, as a typed one does.

- A message sent seconds before Claude called a dsh tool no longer strands the turn. The message
  set a flag that parks the step at the next tool result so dsh can draw it; when that next tool
  was a dsh tool, dsh had already drawn the message, the park landed on an empty inbox, and dsh
  closed the turn while Claude kept working. From then on its subagents and jobs ran with no card
  and no text, the header still counting them, until the next message resumed the turn and the
  missing work appeared all at once beneath it (twice on 2026-09-16). The flag is now cleared at
  every step dsh opens.

- Settings written at the same moment no longer drop one another. The hints store is
  read-modify-write, and two requests that overlapped both read the file before either wrote it, so
  the second put back a map from before the first and every key it had added was gone. A store of
  eight switches came back holding one. Requests are applied in turn now, and the file is replaced
  atomically, so a crash mid-write cannot truncate it either. Two browsers on the same box, which
  is what box-wide settings invite, was all it took.

- The cost readout sits in dsh's footer row as a pill again on dsh 0.1.6-alpha.2, which stopped
  marking that row. It had fallen back to the older shape and rendered as loose text behind a bar,
  outside the row; as a pill it also takes dsh's own phone behaviour, shortening to the icon alone.

- The Claude usage block and the context breakdown are back in dsh's context-meter panel on dsh
  0.1.6-alpha.2, which moved that panel out of the ring's own corner of the page and into a
  portal on `<body>`. The ring's hover bubble was never affected.

- The Oh My Claude control, the access shield and the Claude look all come back on dsh
  0.1.6-alpha.2. dsh moved two things the plugin reads: the open session left the session list
  snapshot (`current`) for the main view's own retention, and session navigation left the Session
  Controller (`sessions.open`) for `uiWorkspace.openSession`. Both old and new shapes are read, so
  the same build serves dsh 0.1.5 and 0.1.6.

- The context popover and the line under dsh's ring write a million-token window as `1M`; it read
  `1000k`.
- Opus 5 and Opus 4.8 are listed at 1M before a session has answered, as Claude Code 2.1.274's own
  table has them. A session's own answer still outranks the table.

- A new session no longer opens on a model id the picker cannot name. A workspace remembers the
  model it last ran, and Claude Code renames its picker rows between releases (2.1.274 lists Fable
  as `claude-fable-5-1` where 2.1.273 listed `claude-fable-5-1[1m]`), so the remembered id could be
  one no menu has and the composer showed `claude-code/claude-fable-5-1[1m]`. The remembered id is
  now answered as the form the lineup still offers, or not at all, and a session already on a
  renamed id is moved to the living form when it is opened (once its turn, if any, has ended).

- The Claude Code update card above the composer folds like a side-question card: a header line
  with the label, a chevron and the close at the far right, and the sentence and buttons under
  it, hidden on a click on the header and back on the next. On a phone the sentence takes its own
  line and the buttons the next; it used to squeeze the text into a column a few words wide beside
  the Update button.
- A file or image attached to a message sent while a turn runs now reaches Claude: the message
  waits for the CLI's next tool result (or the next prompt, when no tool call follows) and arrives
  whole, with the file's `[File …]` handle. It used to arrive as its text alone and was then
  marked as delivered, so the attachment never came.
- The ✻ button comes up the moment a Claude model is picked on a new session, instead of on the
  first keystroke in the composer.
- The model picker names its rows one way: a CLI row that lands on a model the plugin knows takes
  that model's name ("Claude Opus 5 (1M context)" rather than "Opus (1M context)" above a second
  "Claude Opus 5"), and carries the CLI's own blurb under it. The CLI's lineup is kept on disk per
  box, so a fresh dsh-web lists the same rows before any session has run there, rather than a
  lineup without the 1M variants that showed a session's raw model id in the composer seat.

- The Boxes rows in Settings keep their buttons centred on the row and beside the text: a row with
  three buttons (Log out, Update, Remove) wraps its status line at a separator instead of dropping
  the buttons under it, and the status dot stays on the first line.
- Buttons in the Settings section and the ✻ panel take the accent colour on hover and focus, as
  the login card's already did; the buttons carry their border inline, so no hover rule had ever
  reached them.

## [1.1.2] - 2026-09-15

### Fixed

- The six Claude permission rows reach dsh's access-shield menu again on dsh 0.1.6, which renders
  that menu into a portal on `document.body` instead of inline under its trigger. The plugin looked
  in one of those two places, so the upgrade left the shield offering dsh's own three presets and no
  way to pick a Claude mode. It now looks in both, so dsh 0.1.5 keeps working. dsh places a
  portalled menu by its height, measured once when it opens, so the plugin asks for a second
  measurement after the six rows are in and the menu lands where dsh's own menus do.
- A session in a remote workspace no longer opens with Claude asking you to restart a tool server.
  The dsh MCP bridge is served on this box's loopback port, which a `claude` running over SSH cannot
  reach, and the switch that skipped it was per provider while a remote workspace makes a session
  remote under the local provider. A turn that runs on a box now skips the bridge and its
  system-prompt guidance together. `dshTools` stays on for local sessions, and the docs stop
  advising you to turn it off box-wide.
- Installing the plugin no longer prints four unmet peer dependency warnings. dsh supplies its own
  packages to a plugin through a shared fallback directory, so pnpm running in the profile is right
  that they are absent and wrong that it is a problem. The dsh peers are marked optional, which is
  how dsh's larger plugins declare theirs.

## [1.1.1] - 2026-09-14

### Fixed

- The turn usage pill appears on turns that used tools. dsh proves a turn's token total by folding one usage sample per step, and the plugin reported usage once per turn, on the result frame. A single-step turn had its sample and drew the pill. A turn that ran tools left most of its steps without one, and dsh drops a total it cannot prove, so the pill went missing on 13 turns of a 27-turn session. Each step now reports what it spent, summed from the per-message counts Claude Code streams while the turn runs.
- Tokens per second, on the turn and in the session statistics. Both folds count a step's decode time only when that step also carries usage, so a turn's whole output was divided by one step's decode window. The same session reads 57 tok/s where it read 183.
- Reasoning tokens in the usage popover. Claude Code reports them with every message and the plugin dropped them, so that row never appeared.
- The running dots take the accent colour wherever dsh draws them, including the subagent list. They stayed blue outside the turn status row because dsh sets the colour on the element itself, which beats a value inherited from the page.

## [1.1.0] - 2026-09-14

### Added

- Bug report command, a spend guard, model remembered per workspace, Markdown export of a transcript, and a status line when a box answers 5xx.
- Claude look: a switch that turns the orange off, per group, and an accent colour of your choosing.
- Five more panel actions, including a return recap and Ask about the diff.
- A dsh context card in Settings, off by default. A fresh box sends your prompt and the CLAUDE.md files Claude Code loads on its own, and nothing else. Turn the switch on to send dsh's workspace instructions and skill catalog, and the card shows what each block cost on the last turn.

### Changed

- The context breakdown is drawn the way dsh draws its own meter, with a filled bar across the
  window, a colour per category and a legend row each, plus the model the percentage is measured
  against. It replaces dsh's readout in that popover rather than sitting above it, so there is one
  set of numbers instead of two that disagree.
- The README is a front page now. The manual moved to `docs/`.
- Archive filters run edge to edge with the rows they filter.
- Claude Code compacts its own context, so the plugin stops reporting a context window to dsh's compactor. dsh no longer compacts on top of it.
- The compaction line says what the context came down to and how long it took, where the CLI reports them.

### Fixed

- The ring beside the send button filled to 100% during any long turn. dsh fills it from the prompt
  side of the last usage sample, which Claude Code reports with every API call of the turn summed
  into it, so a turn of a hundred calls reads as millions of tokens. The arc and its label now follow
  the CLI's own occupancy, the same figure the popover shows.
- dsh's context ring read a session at a fifth of its real fill. The window reported to dsh was the
  one the model can hold, while Claude Code runs several of them against a smaller one until 1M is
  turned on, so an Opus 5 session 83% of the way to compaction showed as 17%. The window is now taken
  from the session itself, so it is right for a model released after this build and follows a model
  switched mid-session, including a session left on the mount's default model.
- The cost pill billed every turn for the whole session again. Claude Code's `total_cost_usd` and `duration_api_ms` are running totals for the process, not the turn's own figures, and the pill summed them, so a session of 50 turns read as many times its real cost and "last turn" was the running total rather than the last turn. The turn's own share is now taken where the record is written, so the pill, the cost dialog and the `/turns` route all agree with `/cost`. Records written before this fix still hold the old numbers.
- The context breakdown counted the compaction buffer as conversation. Rows are classified on the CLI's own `kind` field, which is what tells free space and the compaction reserve apart from content; the English row names it used to match are explicitly not for this.
- Plan usage dropped every window the endpoint marks `is_active: false`, which is how a live account's own 5-hour and weekly windows arrive. The two survived by falling back to the legacy fields that repeat them; a per-model weekly row, which has no legacy twin, disappeared.
- The keeper test left a keeper and its child alive on every run. They accumulated.

## [1.0.0] - 2026-09-11

First npm release, as `dsh-oh-my-claude`.

### Added

- npm badge in the README header, storefront screenshots, and a notice when a newer plugin is on npm.

### Changed

- Login reads as the CLI's own, the model picker only offers what the box can run, and Settings takes dsh's shape.
- The turn status bracket uses dsh's clock face and an ellipsis instead of overflow.

### Fixed

- Panel login stores the token when `setup-token` finishes without printing a code.

## [0.26.0] - 2026-09-11

### Added

- Terminal mirror, off by default and experimental: turns taken in a terminal that picked the session up with `claude /resume` land in the dsh session as they happen.
- The running turn's figures in the status row, with the CLI's colour ramps, its stall tint, an eased count, and thought-for and effort.
- Ultrathink painted in the CLI's rainbow, in the composer and in the bracket. Ultracode gets purple.
- A queued message is coloured while it waits.
- Attached images are described to Claude by path.
- Auto mode now reports what its classifier blocked, separately from approval denials.

### Fixed

- Reading a transcript skips system-sourced user rows.
- Every language dsh highlights gets a fence, and plugin MCP servers are named after themselves.

## [0.25.0] - 2026-09-10

The public-launch pass, most of it about matching dsh's own surfaces.

### Added

- The Add workspace dialog uses a port of dsh's directory browser.
- Search in the session browser and the Restore tab.
- Log this box in from the panel, the same way an SSH box logs in, without opening a browser tab.
- The MIT licence, and a Playwright check for the MCP connector presets.
- Bridged commands take attachments and hand Claude a path to each file.

### Changed

- The cost pill gets dsh's hover, click and tap behaviour, leads with Claude's spark, and stops rewriting itself every frame.
- The composer button draws as dsh's own disc on hover and opens the panel over the composer, like the slash menu.
- Inline tool headers use dsh's dot and summary colour. The Changes tab colours its line counts.
- Configured MCP servers show their scope, and skills are listed.

### Fixed

- The tab strip holds still when a tab goes bold.
- A model with no alias keeps its plain id in the picker.
- A blank session leads to Restore, and the starter stays on one row.

## [0.24.2] - 2026-09-09

### Fixed

- The repaired session log writes its header as its own zstd frame.

## [0.24.1] - 2026-09-09

### Fixed

- Session logs stay loadable under dsh 0.1.5's versioned format.

## [0.24.0] - 2026-09-05

The largest release. Five days, 182 commits.

### Added

- One Oh My Claude control with a tabbed panel, replacing five composer buttons. Tabs: Permissions, Tune, Diagnostics, Tasks, MCP, memory, plugins, CLAUDE.md.
- Cost in dsh's footer stats row, with cached tokens and a per-session total that survives a restart.
- An access shield that looks like dsh's, listing Claude's own modes and setting dsh's preset underneath.
- Waiting out a usage limit and continuing the task, using the CLI's own limit text and reset clock.
- Remote workspaces over SSH, an archive that reaches them, and a far-side hold so an SSH session survives a dsh restart. Tailscale and WireGuard as box kinds.
- Claude Code tools rendered inline and in order, with dsh's icons, click-to-expand folding, and a cap on verbose bodies.
- `/btw`, a side question answered off-transcript in a card docked to the composer.
- Export and import of Claude transcripts from the archive.
- Claude's own spark in place of the ✻ stand-in, and Claude's orange on links, checkboxes and workflow-run members in a Claude session.
- Bridged Claude commands under their own names, surviving a dsh restart.
- The model catalog cached to disk, so a fetch outage still lists real models.

### Changed

- `Translator` split into `translator.ts`; the composer panel into `panel.tsx` and `shared.ts`.
- The client's DOM watchers scan once per frame instead of once per added node.
- The owner's working notes left the repository, and local and third-party references were scrubbed from the published files.

### Fixed

- A respawn into a session's keeper directory reaches the new keeper, not the dying one.
- Four translator faults: orphan results, a swallowed limit notice, MultiEdit, unbounded headers.
- Five faults in a resumed transcript.
- Three ways a session could hang with no deadline.
- Every state file lands through a rename.
- The login is masked on every surface that names it.

## [0.23.0] - 2026-09-05

### Added

- An MCP servers popover with status and a reconnect, which also reconnects after a keeper reattach.
- The model picker leads with the CLI's own `list_models` catalog.
- MCP elicitation answered through dsh's question UI.

## [0.22.0] - 2026-09-05

### Added

- Keeper mode: Claude outlives a dsh restart.
- The command bridge, putting Claude's slash commands in dsh as `/claude-<name>`.
- Native tool rows for Claude Code tool calls, and Claude-style turn status.
- A memory panel for Claude's auto-memory files, and rewind with file checkpointing on for every child.
- Model switching in place with `set_model` instead of a respawn.
- A Changes popover showing the CLI's working-tree diff, and a context breakdown in the context-meter popover.
- Per-turn accounting chip, multi-account mounts, background commands as dsh jobs, an idle watchdog with an Extend control, and a plan review panel with secret redaction.

### Changed

- The plugin is called Oh My Claude.

## [0.21.0] - 2026-09-05

### Added

- Claude Code's TodoWrite mirrored into dsh's todo panel.

## [0.20.0] - 2026-09-05

### Added

- Compaction is announced the moment it starts, in the reasoning lane.
- The cross-box session list pages, 10 per box, with Load more and Load all.

## [0.19.0] - 2026-09-05

### Added

- A usage line in the ring's hover tooltip, reading every limit kind, naming the login and box it belongs to.

### Fixed

- The login email is masked on screen, and the usage endpoint backs off after a 429.

## [0.18.0] - 2026-09-05

### Added

- Claude plan usage inside the context-meter popover.

## [0.17.0] - 2026-09-05

### Changed

- The plugin is strict TypeScript.

## [0.16.0] - 2026-09-04

### Added

- One session list across boxes, filtered by box, workspace and origin.

## [0.15.0] - 2026-09-04

### Added

- Sessions a dsh restart interrupted get a nudge, so they finish on their own.

## [0.14.0] - 2026-09-04

### Added

- Claude Code starts through dsh's subprocess seam on request. The panel names the binary and says when it is logged out.

## [0.13.0] - 2026-09-04

### Added

- Boxes: a saved list of other dsh servers to hop between.

## [0.12.0] - 2026-09-04

### Added

- The panel shows which `claude`, which account and which machine it talks to.

## [0.11.0] - 2026-09-04

### Added

- A `settings.json` editor in the Claude Code panel, behind an Edit button.

## [0.10.0] - 2026-09-04

### Added

- dsh-started Claude sessions appear in the session browser, and archived ones can be restored.

## [0.9.0] - 2026-09-03

### Added

- Interrupt, parallel relays, forks, steer replies and hot reload.
- Claude Code compaction shows in the session.

### Fixed

- The dsh session wakes when Claude replies on its own, and still wakes after dsh unloads an idle agent.
- A rate-limit warning is no longer treated as a rate limit.
- CLAUDE.md that Claude Code loads itself is no longer forwarded on top.
- A plugin hot reload no longer takes dsh down.

## [0.8.0] - 2026-09-03

### Added

- dsh tool calls made by Claude Code relay into dsh's own loop.

## [0.7.0] - 2026-09-03

### Added

- `open_session` opens a top-level dsh session from Claude Code.

## [0.6.0] - 2026-09-03

### Added

- dsh's tools are served to Claude Code over MCP.

## [0.5.0] - 2026-09-03

### Added

- Claude Code terminal sessions open from Settings.

## [0.4.0] - 2026-09-03

### Added

- A persistent Claude process, with approvals and questions relayed to dsh.

## [0.3.0] - 2026-09-03

First working version: the Claude Code CLI driven as a dsh provider over stream-json.
