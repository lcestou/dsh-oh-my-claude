# Developing

Working on the plugin: install from a checkout, the lint contract, the gate and the browser checks. Back to the [README](../README.md).

## From a checkout

Install from a checkout instead of npm: `dsh plugin --profile web add link:/path/to/oh-my-claude`. The source is strict TypeScript under `src/`; dsh loads the compiled output in `lib/`, so run `bun install` once and `bun run build` after every edit. `lib/client.js` hot-reloads into every open tab the moment it is written; a change under `lib/server` needs a restart of `dsh web`. `lib/server` comes from `tsc`, `lib/client.js` from `bun build` of `src/client/index.tsx`; both are committed, so a plain install has them. `bun run validate` runs the whole gate: format, lint (oxlint with the anti-slop rules in `tools/oxlint`), tests, dead code, build, typecheck and a conflict-marker scan.

## Where the code lives

The server entry is `src/adapter.ts`, with its helper modules under `src/adapter/`: types, config, catalog, accounts, asides, transcript-watch, prompt, cli, cli-compaction, claude-only, custom-models, engine-mode, isolate, lane, late-snapshot (the stream snapshot part that needs a read, and the reply builders it shares with the starter, test-gate run and system-prompt routes), reload, routing, box-route, second-opinion, seed, skill-line, spawn-mode, turn, wake-subagent, mcp-allow (the subagent MCP and plugin trim, read from `src/subagent-hints.ts`), load (the Claude processes view: states, the OS process match, memory), class (the ClaudeCodeAdapter class, whole), ssh-boxes, accept-program, memory-gate, test-gate, notify, web-push, opinion-secrets, stopped-tasks, trust, access (which mode a session's dsh access allows), cut-turn, lost-jobs, stop-settle, limit-waits (sessions a limit stopped, and how they go on), failed-step (keeps the text of a turn that fails) and waiting-messages. The HTTP routes are route groups under `src/routes/` (accept-program, accounts, context, controls, files, load, memory, notify, push-sw, second-opinion, settings, status, subagent-limits, tasks, test-gate, transcripts, trust, and late-parts: the stream snapshot parts the routes read, with the reply builders they share), dispatched from `src/sessions.ts`, which also keeps the box routes (SSH boxes, remote workspaces, Tailscale and WireGuard status). The client entry is `src/client/index.tsx`: its imports, the session spinners and `apply()`. Each feature it mounts has a file beside it (the cost line, the context meter, the turn status, the Settings card, the dock and its cards, the selection popover, the Run button and the rest), and the panel's tab switch is `src/client/panel.tsx` with one file per tab under `src/client/panel/` (a tab's section with its own file beside it, such as `processes.tsx` and its pure row helpers in `processes-rows.ts`). Tests sit beside the modules they test and the suite runs them recursively.

Both entries keep the exports they had before the code moved into these files, re-exported from the module that owns each symbol, so tests and tools import them as they always did. The entries only import and mount: new behaviour goes in a module beside the others, and `bun run validate` fails the gate when `src/adapter.ts` or `src/client/index.tsx` passes 800 lines.

## What this plugin may lean on in dsh

Two kinds of coupling, and only one of them is safe.

**Named slots fail loudly.** dsh exposes 83 of them and this plugin mounts into twelve. If dsh
renames one, the plugin does not load and says which service it waited for: ugly, immediate, and
nothing is half-broken. Prefer a slot wherever one exists. dsh publishes no slot reference, so the
list is derived from the installed bundles: grep dsh's `dsh-client-ui-*` packages for
`slots.register` and `slots.inject`.

A name that looks like a slot is not one until something calls `slots.register` or `slots.inject`
with it. `status.running` and its siblings read like slots and are status labels.

**Selectors over dsh's own markup fail silently, and always have.** Every dsh upgrade that has
broken this plugin broke it the same way: the thing kept its name and changed its shape.
`resolveAgent` went from answering an `Agent` to answering `{ agent } | { error }`. The
access-shield menu moved to a portal on `document.body`. A chat anchor key gained a leading kind,
so `*=":input-message"` matched nothing. Nothing threw, nothing logged, and one was found days
later by grepping a log for a line that had stopped appearing.

Two rules follow. Accept both shapes when you learn of one, which is what those fixes did. And add
a probe to `src/client/contract.ts` for any selector a feature depends on, so Diagnostics reports
it missing the first time the panel opens after an upgrade. A probe must be structural: one that
depends on what someone typed cries wolf, which is why the skill-chip hook is not in that list. A
mark dsh draws only in some state (a running row, a finished turn, a scrolled-up chat) gets a
`needs` selector naming what guarantees dsh drew it, and skips until that matches.

Prefer dsh's `data-*` attributes and ARIA pairs over its hashed class fragments and over element
types. dsh 0.2.3-alpha.4 turned the running glyph from an svg into a span and the panel toggle's
dot into a glow, with no upgrade guide; the colour rules keyed on `svg` and `_glow` would have
gone grey. They now match `[data-state="ongoing"][aria-hidden="true"]` inside the conversation
or a marked row, and the toggle's last `aria-hidden` child.

**Anything that floats renders through `createPortal(…, bodyLayer())`,** never beside the
element it hangs from and never straight into `document.body`. `bodyLayer()`
(`src/client/body-layer.ts`) is one element at the end of the body that stays there. dsh's sheets
make Chrome restyle the whole conversation for each element added to the composer, and for a child of
the body removed from in front of another: about 4,000 elements, a quarter of a second on a phone.
Inside the layer only the new element is styled. The layer sits under dsh's phone drawer, menus and
dialogs, so a card needs no z-index of its own. A card hung on the composer or a pill also calls
`hideWithAnchor`, or it stays open off the screen when an approval takes the composer's place.

The portal itself is about position. A fixed-positioned node takes its coordinates from the nearest ancestor
with a transform, filter, `will-change: transform` or `contain`, and dsh's composer seat gained
`will-change: transform` in 0.2.2-alpha.3 without any hook or type changing: the cost dialog,
rendered beside the pill inside that seat, kept its correct viewport coordinates and drew 770px
below the pill. dsh's own dialogs portal to the body and were untouched. `tools/playwright/cost-pill.ts`
opens the cost dialog and fails it when its box leaves the viewport, which is the only kind of
check that sees this class of break.

## Lint contract

Read before writing code. Lint runs from `oxlint.config.ts`: [`@cloudflare/oxlint-config`](https://github.com/cloudflare/oxlint-config) with its type-aware rules, nkzw's anti-slop rules as `quality/*`, and the local `anti-slop/*` plugin under `tools/oxlint/`. Every finding fails the build. [`tools/oxlint/README.md`](../tools/oxlint/README.md) lists the layers and each exemption with its reason.

- No `any`, and no unsafe use of a value typed `any` (`typescript/no-unsafe-*`): type the value where it comes from. Parsed JSON is decoded with checks in its boundary module, never cast.
- `typescript/no-unsafe-type-assertion` rejects an `as` that narrows a type, with or without a `SAFETY` comment. Check the value instead.
- Every promise is handled: awaited, given a `.catch` that does something, or marked `void` with a comment saying why fire-and-forget is right (`no-floating-promises`, `no-misused-promises`).
- `curly`, `Array<T>` and blank lines between statements (`anti-slop/require-readable-spacing`) are fixed by `oxlint --fix`; `bun run validate` formats, and the lint names what is left.

- Every `as` assertion the type-aware rules still allow needs a `// SAFETY: <the invariant that makes it true>` comment on the line directly above it. Prefer a type guard or a narrower type so no assertion is needed. No `as X as Y` chains, no `as unknown as`.
- No `typeof x === "string"` style runtime checks in `src/adapter.ts`, `src/adapter/` and `src/client/` (test files and the listed server modules are exempt). Use the existing narrowing helpers (`isJsonObject`, `textOf`, schema parsing) or a typed field.
- No conditional empty-object spread (`...(cond ? { a } : {})`). Assign the property in a separate statement when present.
- No `unknown` parameters, returns or type aliases in `src/adapter.ts` and `src/adapter/`; name the shape.
- Do not widen a known literal (`const x: string = "bash"`); let inference keep the literal.
- No `_prefixed` identifiers (`no-underscore-dangle`), no shadowed names (`no-shadow`), no unused variables.
- Exemptions in `oxlint.config.ts` are per rule, not per file. The I/O modules (`process.ts`, `sessions.ts`, `state.ts` and the rest) parse payloads this plugin does not own, so four rules (runtime `typeof`, `unknown` parameters and returns, loose dictionaries) are turned off for them, but each rule names only the files that actually need it, not one blanket list. Turning all four off everywhere hid 19 file-and-rule pairs that pass without help. Before adding a file to one of those lists, check it fails without it.
- TypeScript, always. Every new script, tool and helper is `.ts`, `tools/` included. No `.js`, no `.mjs`, and no JSDoc types standing in for real ones: JSDoc is checked by nothing here and drifts silently, and one stray `.mjs` leaves the next reader working out which rules apply to which file. If something genuinely has to be served raw as JavaScript, say why at the top of it.
- Semantic ids and roles in markup. Client code gives what it emits a stable, meaningful `id` or `data-*` hook (`data-omc-turn-status`, not a generated class) and the right ARIA role, and selects on those. dsh's own DOM is not ours to depend on: a hashed class name changes on any dsh upgrade, and a check that selects one then fails for a reason unrelated to this plugin.
- Every function, method, class and React component has a `/** … */` comment directly above it that says what its name does not: the case it gets wrong, what it assumes, what it returns or throws on failure, or why it exists. A comment that restates the name is noise and does not count. `anti-slop/require-doc-comment` fails the build on a named function, class, class method or top-level function const with no `/** */` above it. It can only check that a comment exists; whether it says anything is still the reviewer's call. It covers `src/` and `tools/`. Callbacks and functions nested inside another function are left to their enclosing function's comment, and test files are exempt.
- Every form field has an accessible name. `anti-slop/require-field-label` fails the build on an `input`, `select` or `textarea` with no `aria-label`, no `aria-labelledby`, no `id` for a `<label>` to point at, and no wrapping `<label>`. A `placeholder` is not a name: it disappears as someone types and screen readers do not announce it. The upstream `jsx-a11y/control-has-associated-label` skips `<input>` on purpose, which is why this rule exists.
- The `jsx-a11y` rules run in the gate: a button with no name, an image with no `alt`, an invalid link, an unknown ARIA attribute and the rest fail the build. A few sites switch one rule off on the next line, and each says why in the directive itself. A `role="status"` notice stays a `div`, because `<output>` is for form results. A popover keeps `role="dialog"`, because a `<dialog>` is hidden unless opened and brings its own position and box. An editor the person just opened takes focus with `autoFocus`. Add a new one only with a reason of that kind, not to quiet the rule.
- Every string a person reads ships in English and Chinese. The plugin follows dsh's language setting (Settings → General → Language). On-screen text goes through `t("<area>.<name>")` from `src/client/i18n.ts`, with the English and the Chinese added to that area's file under `src/client/i18n/`; a component that renders `t()` text calls `useLocale()` first so a language switch re-renders it. Server text that reaches the screen goes through `serverText()` in `src/locale.ts`. What Claude or the CLI reads (prompts, messages the plugin sends, command bodies), code tokens, file names and product names stay English. Use dsh's own Chinese terms for shared concepts (会话, 工作区, 设置, 子智能体, 技能) and "你" rather than "您". A word dsh's own `common` namespace already has (Copy, Cancel, Close, Save, Loading…, Retry, Delete, Edit, Search…) is borrowed, not copied: call `t("<dsh key>")`, add its English to `src/client/i18n/dsh-common.ts`, and leave it out of the plugin's dictionaries, so the lookup falls through to dsh's own text. `src/client/i18n.test.ts` fails the gate on a key missing either language or with different `{placeholders}` in the two, and `src/client/i18n-coverage.test.ts` fails it on on-screen text that skips `t()` (JSX text, a literal `aria-label`, `title`, `placeholder`, `alt` or `label`, a literal among children, or a label written into the DOM by hand); a string that really must stay as written goes in its `ALLOWED` list with the reason. Code that finds one of dsh's own controls by its text matches both languages. A change to the README goes into `README.zh.md` too.
- Run `bun run validate` after each edit, not once at the end: the first run tells you which rule you are fighting, and it formats in place before it checks anything.
- `bun run test` runs `tools/run-tests.ts`: one process per test file, eight at a time. Each file gets a throwaway `HOME`, a `claude` on `PATH` that exits 1, no `ANTHROPIC_*`, `CLAUDE_CODE_*` or `CLAUDE_CONFIG_DIR`, and a fresh `DSH_OMC_STATE_DIR`. So no test can start the installed CLI or send the login to Anthropic; a test that needs a CLI answer fakes it. A file still running after `OMC_TEST_TIMEOUT_MS` (default 300000) is killed and fails. Only failing files print, each in full. `bun tools/run-tests.ts src/x.test.ts` runs chosen files the same way. Wait on a file, socket or child process by polling for the result, not with a fixed sleep.
- The suite runs under a fresh `DSH_OMC_STATE_DIR` (the runner sets it), and `STATE_DIR` follows it. A test file run on its own (`bun src/x.test.ts`) or under `bun test` gets a temp dir of its own when the variable is unset, removed when the run exits. Either way a test never rewrites the running plugin's files under `~/.local/state/dsh-oh-my-claude`. Any new store must build its path from `STATE_DIR`, never from `homedir()` on its own.

## Client bundle safety

dsh hot-reloads `lib/client.js` the moment `bun run build` writes it, into every open tab. A wrong service name in `export const inject` leaves the plugin `pending (waiting for service: …)` and every panel it owns disappears (2026-09-05: `models` instead of `modelDirectories`). After any client build, run the headless check and read its first line:

```sh
TOKEN=$(grep -ao 'token=[A-Za-z0-9_-]*' ~/.local/state/dsh/web.log | tail -1 | cut -d= -f2)
PLAYWRIGHT_ROOT=/path/to/a/project/with/playwright bun tools/playwright/peek.ts "$TOKEN"
```

`-a` reads the log as text: once it holds a binary byte, plain `grep -o` prints only "binary file matches", the token comes back empty, and every route answers 401. `peek.ts` prints the sidebar text; a `Failed to load plugins` line means roll back with `git show main:lib/client.js > lib/client.js` and rebuild.

## Browser checks

The scripts under `tools/playwright/` are development checks only; nothing in the plugin needs Playwright, which is why it is not a dependency. `tools/playwright/pw.ts` resolves the borrowed install at run time and declares the slice of its API these scripts use.

- `tour.ts <token>` takes the README's screenshots and `panel-tabs.gif` itself, into `docs/media/` (ffmpeg on PATH). Shoot a throwaway session: the panel floats over the chat, and the text behind it lands in the shot. `DSH_ORIGIN=http://127.0.0.1:3086` points it, and every other check here, at a scratch dsh, which keeps the staged session out of the box's own sidebar; `PW_SESSION` and `PW_WORKSPACE` name the row to open. The clip records the tabs Memory, Rewind, Changes, Asides and back to Memory, and the gif is cut so its first and last frames are the same settled tab, which is what makes the loop seamless.
- `turn-status.ts <token> <out.png>` and `restore-button.ts <token> <out.png>` screenshot the two DOM features.
- `dock-status.ts <token> [out.png]` needs a Claude session running right now: it opens it, scrolls the working line under the turn into view and expects the dock line gone, then scrolls to the top so that line is off screen and expects the dock line with the same verb (none when the `dockStatusOff` switch is off, which it reports).
- `restyle-marks.ts <token>` needs a Claude session running right now (`PW_SESSION` names it). It fails if the plugin's sheets hold a `body:has()` or `_card` `:has()` rule, if the dock strip's height sits on the body, or if the marks that replaced those rules are missing: `data-omc-dock-shown` on the body and the strip's height on dsh's Back-to-bottom slot while the strip is up, `data-omc-bottom-button` on the strip while dsh's button is drawn, and `data-omc-cost-open` on the body while the cost dialog is open. Each of the old rules made the browser restyle the whole page whenever dsh drew a button.
- `starter-row.ts <token>` types into a blank session and fails if the starter dock changes height when the Save draft chip appears.
- `keyword-paint.ts <token>` types `ultracode` and `ultrathink` into the composer and reads the highlight registry back.
- `update-pill.ts <token> <dir>` rewrites the box's own status reply so npm appears to hold a newer plugin, then clicks the copy button and reads the clipboard, and clicks the pill and checks it closed Settings and opened the plugin's page in dsh's Plugins panel, at a desktop and a phone width.
- `context-rows.ts <token> <session pattern> <workspace>` opens a session and reads the computed display of every chat row, so it can tell a folded row from one that was never logged.
- `context-assumed.ts <token>` stubs the `/context` reply with and without `assumedBehind`, opens the ring popover each time, and fails unless the proxy note appears in the first and not in the second.
- `add-workspace.ts <token>` clicks dsh's sidebar "+" and fails if dsh's own directory dialog answers instead of ours, which is how the takeover reads when it stops engaging. `DSH_ORIGIN` runs it through a reverse proxy instead of loopback, and `DSH_HMR=1` adds a second click after a client rebuild, so a tab left open across a plugin build is covered too.
- `remote-ws-sync.ts <token>` pins a throwaway workspace on the first saved ssh box and checks three things: the open Settings card lists it with no reload, a delete from dsh's sidebar menu leaves no row behind in the card, and a removal through the route leaves the open card. It needs one saved ssh box and removes what it made, also after a run that died half way.
- `axe.ts <token> [session title]` runs axe-core's WCAG 2.2 AA rules over the plugin's own elements in one Claude session: English and Chinese, light and dark, desktop and phone width, with the cost dialog closed and open and the usage popover open. dsh's markup is left out, so every finding is the plugin's. `AXE_CORE` names an `axe.min.js` from any `npm install axe-core` folder, the way `PLAYWRIGHT_ROOT` names Playwright.
- `cost-pill.ts`, `usage-popover.ts`, `shield-rows.ts`, `mcp-preset.ts`, `login-card.ts`, `starter-switch.ts`, `composer-shots.ts`, `terminal-mirror.ts`, `history-width.ts` and `qol.ts` each drive one feature the same way; the header comment of each says what it asserts.

Everything under `tools/` is TypeScript (the scripts run with `bun`, the oxlint plugin is loaded by oxlint, under whatever `node` is on PATH, so its imports name the `.ts` files outright: a `.js` specifier only resolves when that node is Bun), and `tools/**/*.ts` is in the `tsconfig.json` include, so `bun run typecheck` covers all of it. That is what keeps a rename in `src/` from leaving `live-cli-check.ts` probing the wrong thing, and a null `boundingBox()` from reaching a screenshot crop.

## The gate

```sh
bun run validate
```

One command for the whole gate, in phases, because the steps are not interchangeable. Formatting runs first and it writes: formatting is a fix, not a finding, and failing a run on it before anything else has run wastes the pass. Lint, the tests, the lint rules' own tests (`bun run test:rules`) and `fallow`'s dead-code pass then run together: they share no state and never write, so serialising them only costs wall-clock. The build comes next, and typecheck last, after it, since `tsc` reads the `.d.ts` files the build emits, so the order is a real dependency rather than a preference. After the build the gate reads back every `require` in `lib/client.js`: dsh serves the client only React and its own `@deepseek-ai/dsh-client-*` packages, so any other package has to be bundled in, or the client fails to load in the browser while every other check passes. A conflict-marker scan closes it out: `git grep` over tracked files only, so ignored directories drop out for free and a stray blob in someone's local cache cannot fail the gate. `lib/` is excluded because it is generated from `src/`, where a real marker would already have been caught. Each step is quiet when it passes and prints its output only when it fails; the run ends with a per-step table.

Lint, format and typecheck all cover `src/` and `tools/`: the dev scripts are held to the same compiler and the same rules as the plugin, so a check script cannot rot into a different dialect from the code it checks. `tools/` has exemptions of its own, on the same per-rule terms as `src/`: two of the oxlint plugin's rules read their options from the lint config as untyped JSON; `cli-compaction-check.ts` decodes dsh's JSON-RPC, session logs and package files; `dsh-session-repair.ts`, `probe-notice-source.ts` and `playwright/pw.ts` load dsh's or Playwright's modules by path and check the one function they call; and every script under `tools/` may print, since the terminal is where it reports. `src/session-repair.ts` carries the same three exemptions the repair tool once had: its row types carry an index signature because it rewrites dsh's session logs and has to pass through every field it does not read. `src/test-dsh.ts`, the stand-in for dsh the suites drive the routes and the restore against, keeps `typeof` for the untyped values its fakes receive. It and `src/test-context.ts`, which builds the typed fakes for the suites, are test-only and left out of `lib/` and the npm package.

Dead code is `fallow`, configured in `.fallowrc.json`, and it is report-only, never `fallow fix`. Run it alone with `bun run deadcode`. Every suppression in that file names the blind spot it covers, and the two biggest are structural rather than sloppy: nothing in the repo imports `tools/` (they are optional dev checks, so each one is declared an entry point), and the tool-facing half of the API is reached through `lib/`, which is ignored because it is build output. `src/adapter.ts` is declared an entry point for the same reason one step up: dsh imports `name`, `inject` and `apply` from it by name through the Cordis protocol, so nothing in this repo references them. An auto-fix reading either as dead would delete the `tools/` scripts wholesale. Two findings are left standing on purpose, each with its reason beside it in the config: `SubprocessHandle` is defined twice because `dsh.ts` mirrors dsh's own type verbatim while `process.ts` declares the narrower seam the node spawner can also answer. An import cycle fails the gate: the six that ran through `adapter.ts` went when its helpers moved under `src/adapter/`, so the rule is an error, not the warning it was while they stood.

The tests sit beside their modules under `src/` and run recursively. The suite is a glob rather than a list, so a new test file runs from the moment it is written. Covers config defaults, model resolution, session id derivation, config-dir resolution, turn selection, argument building, stream-json translation including native tool rows, the catalog fallback, the box settings proxy, the remote-fs scripts and their local branch, the transcript conversion (turn folding, tool result pairing, listing filters), session-list paging, the restore filter and the spinner verb helpers. UI checks that need a browser are the Playwright scripts above.

The suite fakes the CLI, so it cannot see a box whose `claude` is older than this one. `tools/live-cli-check.ts` closes that gap against the real binaries:

```sh
bun tools/live-cli-check.ts          # every flag the plugin would send is a flag that binary has
bun tools/live-cli-check.ts --live   # also runs one real turn per target, which spends tokens
```

It checks the local `claude` plus every box a remote workspace names, using the same argument builder, the same SSH invocation and the same stored box login the plugin spawns with. An unreachable host is skipped; a flag the target does not have is a failure. Development check only, like Playwright.

`tools/effort-switch-check.ts` does the same for the effort switch, which rests on a control request Claude Code does not document:

```sh
DSH_OMC_STATE_DIR=$(mktemp -d) bun tools/effort-switch-check.ts   # no prompt is sent, so nothing is spent
```

It starts a real `claude -p`, hands it to the adapter as the process it drives, asks for each effort level, and after each one reads the level back from the CLI and compares the pid. Run it after a Claude Code update.

`tools/cli-compaction-check.ts` runs `cliCompaction` ([Compaction](how-it-works.md#compaction)) on a real dsh and a real `claude`:

```sh
bun run build && bun tools/cli-compaction-check.ts --dsh desktop       # DSH Desktop's own runtime; spends tokens
bun tools/cli-compaction-check.ts --dsh /path/to/deepseek-harness/apps/cli/lib/bin.js --only s1,s2
```

Each scenario links this checkout into dsh's `acp` profile under throwaway `DSH_HOME`, `DSH_OMC_STATE_DIR` and cwd directories, where one dsh process serves several turns over stdio, and runs claude-haiku-4-5 with compaction-basic's threshold lowered. dsh starts with a pared-down environment, since run from inside a Claude Code session the rest would make the CLI it spawns a child of that session. A prompt carrying a long log pushes the context past the threshold: a user message, which dsh's tool-result pruner leaves alone. s1 crosses it in a turn's last step and expects one `/compact` at the next turn's start, the same check's second ask refused, and dsh holding the CLI's summary. s2 crosses it mid-turn, a dsh tool call splitting the turn, and expects the request refused and one `/compact` once the session is idle. s3 lowers Claude Code's own threshold below dsh's with `CLAUDE_CODE_AUTO_COMPACT_WINDOW` and expects the CLI's summary reused with no model call. s4 to s6 pick another model through ACP's config option: sonnet before the turn that compacts, deepseek-flash (with a dummy key, since only the compaction ahead of its request matters), and sonnet with a threshold only the switch itself crosses, which dsh 0.2.2 prices and 0.2.1 does not. s7 and s8 fork a subagent and a team member (the latter on a dsh shipping the experimental agent-team bundle) that cross the threshold in their own turn, and expect nothing run on them once idle, the parent told at once, and one `/compact` at the start of a later turn when they are woken; s9 forks one that inherits a parent past the threshold and expects the one-shot summarizer before its CLI starts. s3, s7 and s8 read files into the context, so they run the CLI under the plugin's `isolate`: a hook from the box's own Claude Code setup that refuses a large Read would keep the files out and the threshold uncrossed. s2 and s7 to s9 also mount a web server, the session controller and what it needs, so the plugin's MCP bridge comes up and Claude can call dsh tools, and keep Claude Code's own Agent, Task and SendMessage from the CLI so the model spawns dsh's children. dsh's session logs, the plugin's `resume.log` and the CLI's transcripts are read after each run; a precondition the run did not reach (a pick ACP keeps out of the log, a dsh build without `send_message`) reports INCONCLUSIVE rather than a verdict. The keepers, the directories and the transcripts it made are removed after; `--keep` leaves the directories. Run it after a dsh or Claude Code update.

Three checks under `tools/playwright/` watch things that only happen on a live dsh:

```sh
bun tools/playwright/status-row-live.ts "$TOKEN"   # runs one real turn, which spends tokens
bun tools/playwright/spend-line.ts "$TOKEN"
bun tools/playwright/compact-card-live.ts "$TOKEN" # two Haiku turns, about 200k tokens in all
```

`status-row-live.ts` opens a new session, sends one prompt, and samples the working line. Part-way through it stops that session's `claude` process for sixteen seconds, which is what a silent API looks like from here, and reports whether the line took the stall tint and whether "thought for Ns" was seen. The session stays in the sidebar. `spend-line.ts` sets the spend warning to one cent, reads the cost pill, and puts the setting back. `compact-card-live.ts` adds a 200k-window row for Claude Haiku 5.5 and sets the context card to 50 %, opens a session on that row, and sends a turn that carries the session past dsh's compaction threshold but stays under Claude Code's own, with a dsh tool call in the middle. dsh asks for the compaction mid-turn and runs it once the turn is over; the check samples the card and the plugin's `resume.log` and fails unless the card showed after the turn and was gone within 10 seconds of that compaction. It puts the box's own added models and the card's threshold back as it found them; the session stays in the sidebar.

Links in the README and under `docs/` are checked by `bun tools/check-links.ts`: every link into this repo resolves to a file, every fragment to a heading by GitHub's slug rule, and every page under `docs/` is linked from somewhere.

## Repairing session logs

`tools/dsh-session-repair.ts` is the command-line front over `src/session-repair.ts`, the repair the plugin runs on its own; from a checkout it mends a session log that dsh 0.1.5's format migration refuses, one a restore seeded without its system head before 1.3.2, and one a Stop left with a tool call open before 1.3.2; the user-facing note is [Failed to load history after a dsh upgrade](how-it-works.md#failed-to-load-history-after-a-dsh-upgrade). It proves every repaired log through dsh's own migration chain before writing it and keeps a `.bak` beside each.

`bun tools/mirror-check.ts [--dsh <prefix>]` type-checks the hand-written service mirrors in `src/dsh.ts` against the installed dsh's own declarations and exits 1 on drift. The plugin pins only `dsh-llm`, `dsh-brand` and cordis as dev types, so a changed return shape anywhere else keeps the gate green and fails at runtime: both server breaks so far (`resolveAgent` answering `{ agent } | { error }`, `ToolsService.schemas()` removed) were of that kind. It compiles one generated file under `node_modules/.cache/` with this repo's `tsc`, assigning dsh's type to each mirror the plugin reads and each mirror the plugin builds to dsh's type, with parameters compared both ways. `LOOSE` in the script lists the few places the check reads a mirror more loosely than it is written, each with the TypeScript rule that makes it necessary; `PAIRS` lists what is checked. It needs the installed dsh, so it is not part of the gate.

`bun tools/upgrade-sweep.ts <token> [--dsh <prefix>] [--turn]` runs the checks for a dsh upgrade in one go against a scratch dsh (`DSH_ORIGIN`, `PW_WORKSPACE`, `PLAYWRIGHT_ROOT` as for the browser checks) and prints one table: `probe-notice-source.ts`, `mirror-check.ts`, then `tools/playwright/contract-live.ts`, the Diagnostics contract on the newest session of the workspace that has a finished turn. `--turn` adds `tools/playwright/running-marks.ts`, which spends one Haiku turn: Claude starts a 150 second job through dsh's bash tool and runs a 25 second command itself, and the check reads the computed colour of the sidebar row's running glyph, the session panel's job row and the toggle's glow (or alpha.3's dot, with the panel shut) against `--omc-accent`, runs the contract again while they show, and plants a running glyph outside the conversation that must keep dsh's colour. Exit 1 when any step fails. Each script also runs on its own.

`bun tools/probe-notice-source.ts` asks the installed dsh whether it still accepts every message source the plugin appends (the wake and restart notices, a typed prompt), by restoring a synthetic log the way dsh loads a session. Run it after a dsh upgrade: the plugin compiles against an older dsh-llm's types, so a format rule dsh adds at runtime never fails the build. 0.1.7's v4 refused the notices while the gate stayed green.
