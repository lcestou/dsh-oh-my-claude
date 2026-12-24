// The transcript routes: the event stream, the session list, open, reseed, search and the transcript readers.
// The blocks are the chain's own, in its order; the dispatch in sessions.ts calls this group first.
import { lateParts } from "./late-parts.js";
import { open, readdir, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { hostname } from "node:os";
import { basename, join } from "../host-path.js";
import { UNHANDLED } from "./context.js";
import { serverText } from "../locale.js";
import { errorText } from "../process.js";
import { isEnoent, readAt } from "../remote-fs.js";
import { grepUtf8Env } from "../grep-locale.js";
import { grepNeedle, queryWords, searchInRecords } from "../search.js";
import { listTranscripts, readTranscript, toMarkdown } from "../transcript.js";
import { sessionPromptTurns, stringBytes, transcriptPromptTurns } from "../prompt-fold-cache.js";
import { fillSearchCache, knownAbsent, loadSearchCache, markAbsent, saveSearchCacheSoon, searchCache, searchRecordsAt, } from "../search-cache.js";
import { HISTORY_MAX_FILES, HISTORY_MAX_PROMPTS, foldHistory } from "../history.js";
import { sessionPrompts, turnPrompt } from "../recall-prompts.js";
import { moveAside, restoreBak } from "../session-repair.js";
import { STATE_DIR, loadSessionRepairs, recordRepair, trace } from "../state.js";
/** Answers with a file of this PC as it is on disk, a piece at a time: a 442 MB transcript read whole
 *  took 2 GB and stopped every session for 3 s (2026-12-23). False, with nothing sent, when there is
 *  no such file. Throws when it cannot be read, while the caller can still answer with an error. */
async function streamFile(res, path, headers) {
    let file;
    try {
        file = await open(path);
    }
    catch (error) {
        if (isEnoent(error)) {
            return false;
        }
        throw error;
    }
    try {
        // Opening proves little (a folder opens too), so one byte is read before the headers go out.
        await file.read(Buffer.alloc(1), 0, 1, 0);
    }
    catch (error) {
        await file.close();
        throw error;
    }
    res.writeHead(200, headers);
    // The headers are out, so a failure (the browser left, the disk gave up) can only cut the download
    // short, which `pipeline` has done by closing both ends.
    await pipeline(file.createReadStream({ start: 0 }), res).catch(() => { });
    return true;
}
/** A transcript's user turns as history entries, each as `turnPrompt` reads it. */
const turnsOf = (turns) => turns.map(turnPrompt);
/**
 * The `n` most recently written transcript files across `dirs`, by mtime. A name and a stat per
 * file, nothing read: `listTranscripts` opens every file for its title, which on a box of two
 * thousand transcripts is a second the history card would wait for every Everywhere open
 * (measured 2026-10-31: 1 s to list, 165 ms to read the 30 newest). Subagent transcripts live in
 * each session's own subdirectory, so the top-level `.jsonl` files are all sessions. A dir that
 * cannot be read lists nothing.
 */
async function newestTranscriptFiles(dirs, n) {
    const perDir = await Promise.all(dirs.map(async (dir) => {
        const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith(".jsonl"));
        return Promise.all(names.map(async (name) => {
            const path = join(dir, name);
            const modifiedAt = await stat(path)
                .then((s) => s.mtimeMs)
                .catch(() => 0);
            return { path, modifiedAt };
        }));
    }));
    return perDir
        .flat()
        .filter((f) => f.modifiedAt > 0)
        .toSorted((a, b) => b.modifiedAt - a.modifiedAt)
        .slice(0, n);
}
/** History folds in flight, by box, scope, cwd and session, so a repeat of the same question
 *  joins the running fold rather than starting another on the loop that serves live turns. */
const historyInFlight = new Map();
/** True while a scan is in flight. Two searches at once would put two full scans on the one event
 *  loop that serves every live turn, so the second is refused with 429 rather than run. */
let searching = false;
/** The most path characters one grep call is handed; see `pathRuns`. */
const GREP_ARGS_CHARS = 24_000;
/** `paths` in order, cut into runs whose lengths (plus a separator each) stay within `max`; a path
 *  longer than `max` on its own is a run by itself. */
export function pathRuns(paths, max) {
    const runs = [];
    let current = [];
    let size = 0;
    for (const path of paths) {
        if (current.length > 0 && size + path.length + 1 > max) {
            runs.push(current);
            current = [];
            size = 0;
        }
        current.push(path);
        size += path.length + 1;
    }
    if (current.length > 0) {
        runs.push(current);
    }
    return runs;
}
/** The transcripts group of the session routes, built once per registration. Returns `UNHANDLED` when no
 *  block matched, so the dispatch tries the next group; any other return means a block answered. */
export function transcriptsRoutes(c) {
    return async (req, res, url) => {
        const { ROUTE_PREFIX, SEARCH_LIMIT, SEARCH_MAX_FILES, boxTranscripts, cacheBoxTranscript, claudeIdOf, dshSessionsFor, events, filesMentioning, firstTranscript, headerOf, heal, importedDir, json, listAllTranscripts, openTranscript, openTranscriptOnce, permissionModes, pickFor, projectDir, projectDirAt, projectsDir, readBody, routeHost, run, sessionPersistence, startedIds, targetOf, transcriptDirs, validCwd, validDshId, validId, withoutSubagents, workspaceAt, workspaceRegistry, } = c;
        // The event stream: one long GET per tab, see src/events.ts. `session` scopes the
        // per-session kinds; tab-wide kinds reach every stream. The response stays open.
        if (req.method === "GET" && url.pathname === `${ROUTE_PREFIX}/events`) {
            if (!events) {
                return json(res, 404, { error: "events not available" });
            }
            const session = url.searchParams.get("session");
            const { late } = events;
            // The parts that need a read: the adapter's (starter, test-gate run, system prompt) and the
            // routes' own (feature switches, the Claude update card, the trust check).
            events.hub.attach(res, session, events.snapshot(session), [
                ...(late ? [() => late(session)] : []),
                ...lateParts(c, session),
            ]);
            return;
        }
        if (req.method === "GET" && url.pathname === `${ROUTE_PREFIX}/sessions`) {
            const cwd = url.searchParams.get("cwd") ?? "";
            const all = url.searchParams.get("all") === "1";
            if (!all && !validCwd(cwd)) {
                return json(res, 400, { error: "cwd must be an absolute path" });
            }
            if (all) {
                const owned = dshSessionsFor(await c.sessionList(), null, claudeIdOf, new Set(workspaceRegistry()?.archivedSessionIds ?? []));
                const hidden = new Set([...(await startedIds())].filter((id) => !owned.has(id)));
                const found = [
                    ...(await listAllTranscripts(projectsDir, hidden)),
                    // Imported ones live outside `projects/`, and say so, so a row that came from
                    // another box is not mistaken for one this CLI ran.
                    ...(importedDir
                        ? (await listTranscripts(importedDir, hidden)).map((s) => ({
                            ...s,
                            imported: true,
                        }))
                        : []),
                ];
                const items = withoutSubagents(found.map((s) => {
                    const d = owned.get(s.id);
                    return d ? { ...s, dsh: d } : s;
                }));
                return json(res, 200, { host: hostname(), sessions: items });
            }
            // Transcripts of dsh sessions (started here or opened from here) are listed with
            // their dsh id so the panel opens the existing session. Ones the adapter started
            // for a dsh session that no longer exists are hidden.
            const owned = dshSessionsFor(await c.sessionList(), cwd, claudeIdOf, new Set(workspaceRegistry()?.archivedSessionIds ?? []));
            const hidden = new Set([...(await startedIds())].filter((id) => !owned.has(id)));
            // A remote workspace ran its turns on its box, so that is where its transcripts are;
            // the box lister answers for the whole box and the real remote path picks this
            // workspace's out. Locally there is only the empty placeholder dir.
            const ws = workspaceAt(cwd);
            const seen = ws
                ? [await boxTranscripts(ws, hidden)]
                : await Promise.all(projectDir(cwd).map((dir) => listTranscripts(dir, hidden).catch(() => [])));
            const items = withoutSubagents(seen.flat().map((s) => {
                const d = owned.get(s.id);
                return d ? { ...s, dsh: d } : s;
            }));
            return json(res, 200, { sessions: items });
        }
        if (req.method === "POST" && url.pathname === `${ROUTE_PREFIX}/open`) {
            const { cwd, id } = await readBody(req);
            if (!validCwd(cwd) || !validId(id)) {
                return json(res, 400, { error: "cwd and id required" });
            }
            const onBox = workspaceAt(cwd);
            if (onBox !== undefined) {
                await cacheBoxTranscript(onBox, id);
            }
            const opened = await openTranscript(routeHost, transcriptDirs(cwd), cwd, id, claudeIdOf, workspaceRegistry(), heal, pickFor(cwd));
            // The CLI stamps every prompt row with the mode it ran under, so a session brought
            // in from a terminal keeps its mode instead of the workspace default. A session dsh
            // already knows keeps whatever was picked in dsh.
            if (!opened.existed && opened.permissionMode && permissionModes) {
                await permissionModes.restore(opened.id, opened.permissionMode);
            }
            return json(res, 200, opened);
        }
        if (req.method === "POST" && url.pathname === `${ROUTE_PREFIX}/reseed`) {
            // The person's click on the panel's refused line: move the log dsh cannot load out
            // of the way, keep it as .bak, and seed the session again from its transcript.
            // Never automatic: the old log's dsh-only rows live on in the .bak only.
            const { id } = await readBody(req);
            if (!validDshId(id)) {
                return json(res, 400, { error: "id required" });
            }
            const record = (await loadSessionRepairs(STATE_DIR)).logs[id];
            if (record === undefined || record.verdict !== "unknown") {
                return json(res, 404, { error: serverText("noRefusedLog") });
            }
            const header = (await sessionPersistence.list()).map(headerOf).find((h) => h.id === id);
            const cwd = header?.cwd;
            if (!cwd) {
                return json(res, 404, { error: serverText("sessionNotListed") });
            }
            const dirs = transcriptDirs(cwd);
            const folded = await firstTranscript(dirs, claudeIdOf(id));
            if (folded === undefined || folded.turns.length === 0) {
                return json(res, 409, { error: serverText("noTranscriptToReseed") });
            }
            const bak = moveAside(record.path);
            await trace(`reseed ${id}: log moved to ${bak}`);
            let opened;
            try {
                opened = await openTranscriptOnce(routeHost, dirs, cwd, id, claudeIdOf, workspaceRegistry(), heal, claudeIdOf(id), pickFor(cwd));
            }
            catch (error) {
                // The seed did not land: put the log back where it was so the click can be tried
                // again, and answer the failure. The record stays `unknown`.
                restoreBak(record.path, bak);
                await trace(`reseed ${id}: seed failed, log restored: ${errorText(error)}`);
                throw error;
            }
            await recordRepair(STATE_DIR, id, {
                ...record,
                verdict: "reseeded",
                bak,
                at: Date.now(),
            });
            // The transcript id rides along: the tab's open helper posts that id to `/open` and
            // adopts the session under its dsh id, the way the Restore tab's rows do.
            return json(res, 200, { ...opened, transcriptId: claudeIdOf(id) });
        }
        // History: the typed prompts the composer's Ctrl+R searches, newest first, for one of three
        // scopes. `session` is this session's own prompts (a session that has none yet reads the
        // workspace's newest, the way a fresh terminal has its project's history); `workspace` is this
        // workspace's newest transcripts, `box` every project dir's. Each transcript a dsh session
        // owns is read from that session's log, the rest are folded. The client filters; the route
        // only reads, so one read serves every keystroke until the next turn ends.
        if (req.method === "GET" && url.pathname === `${ROUTE_PREFIX}/history`) {
            const sid = url.searchParams.get("session") ?? "";
            const cwd = url.searchParams.get("cwd") ?? "";
            const scope = url.searchParams.get("scope") ?? "session";
            if (!validCwd(cwd)) {
                return json(res, 400, { error: "cwd must be an absolute path" });
            }
            if (scope !== "session" && scope !== "workspace" && scope !== "box") {
                return json(res, 400, { error: "scope must be session, workspace or box" });
            }
            // The id names a file under the project dir; only a dsh id or a transcript uuid may.
            if (sid !== "" && !validDshId(sid) && !validId(sid)) {
                return json(res, 400, { error: "session must be a dsh session id or a transcript id" });
            }
            const { box, cwd: at } = await targetOf(url, cwd);
            // A remote box's transcripts live there, and only the session scope reads through the
            // box's own reader; the workspace and box walks list this box's dirs alone, so on a
            // remote session they are refused rather than answered with this box's history.
            // Truthy, not defined: the local mount carries `sshHost: ""` from its config, the way
            // `claudeHomeOf` reads it; `!== undefined` called every local session remote (2026-11-02).
            const remote = Boolean(box.sshHost);
            if (scope !== "session" && remote) {
                return json(res, 400, { error: serverText("historyLocalOnly") });
            }
            const fold = async () => {
                let prompts = [];
                let files = 0;
                // A transcript a dsh session owns is read from that session's log instead, at every
                // scope: the log holds messages sent mid-turn that the transcript does not (see
                // `recall-prompts.ts`). A transcript no dsh session owns (a terminal run) is folded.
                const owners = dshSessionsFor(await c.sessionList().catch(() => []), null, claudeIdOf);
                /** The prompts of the dsh session `id` names (a dsh or transcript id), read from its
                 *  log with the terminal-only ones of `turns` (its transcript's); those turns' own when
                 *  no log has any. A dsh id
                 *  `list()` did not return is still tried as itself, as before owners were looked up. */
                const promptsOf = async (id, turns) => {
                    const owner = owners.get(id)?.id ?? (validDshId(id) ? id : undefined);
                    const own = owner === undefined ? [] : await sessionPrompts(sessionPersistence, owner, turns);
                    return own.length > 0 || turns === undefined ? own : turnsOf(turns);
                };
                // A session whose transcript is gone (moved aside by a repair, never written) still has
                // its log; only a session with neither falls through to the workspace's newest below.
                if (scope === "session" && sid) {
                    const dir = await projectDirAt(box, at, [claudeIdOf(sid), sid]);
                    const own = await sessionPromptTurns(box, dir, sid, claudeIdOf);
                    prompts = await promptsOf(sid, own);
                    files = own !== undefined || prompts.length > 0 ? 1 : 0;
                }
                // A remote session with no transcript yet answers nothing: the walk below is local.
                if (files === 0 && !remote) {
                    // The roots' children are the project dirs (see the search route below); a root
                    // itself lists nothing.
                    const dirs = scope === "box"
                        ? (await Promise.all(projectsDir.map(async (root) => (await readdir(root, { withFileTypes: true }).catch(() => []))
                            .filter((entry) => entry.isDirectory())
                            .map((entry) => join(root, entry.name))))).flat()
                        : projectDir(cwd);
                    const newest = await newestTranscriptFiles(dirs, scope === "session" ? 1 : HISTORY_MAX_FILES);
                    // The file alone: a subagent's own transcript holds no typed prompt, so the fan-out
                    // `readTranscript` does for them is skipped here. One file at a time: the parsing is one
                    // thread's work either way, and 30 at once held every file's rows in memory together
                    // (1.3 GB against 0.8 for a workspace of 944 MB, 2026-12-22).
                    for (const f of newest) {
                        const turns = await transcriptPromptTurns(box, f.path);
                        if (turns !== undefined) {
                            prompts.push(...(await promptsOf(basename(f.path, ".jsonl"), turns)));
                            files += 1;
                        }
                    }
                }
                return { prompts: foldHistory(prompts).slice(0, HISTORY_MAX_PROMPTS), files };
            };
            // One fold per question at a time: a second tab, or Ctrl+S cycled back before the first
            // answer landed, waits on the fold already running instead of stacking another.
            const key = [url.searchParams.get("box") ?? "", scope, cwd, sid].join("\n");
            let pending = historyInFlight.get(key);
            if (pending === undefined) {
                pending = fold().finally(() => historyInFlight.delete(key));
                historyInFlight.set(key, pending);
            }
            return json(res, 200, await pending);
        }
        if (req.method === "GET" && url.pathname === `${ROUTE_PREFIX}/search`) {
            const q = url.searchParams.get("q") ?? "";
            const cwd = url.searchParams.get("cwd") ?? "";
            const scope = url.searchParams.get("scope") ?? "workspace";
            const trimmed = q.trim();
            if (trimmed.length < 2) {
                return json(res, 400, { error: "query must be at least 2 characters" });
            }
            if (scope === "workspace" && !validCwd(cwd)) {
                return json(res, 400, { error: "cwd must be an absolute path" });
            }
            // A remote workspace ran its turns on its box, so its transcripts live there; this
            // route only reaches this box, so an empty list would read as "nothing found".
            // Only the workspace scope is refused: a box-wide scan walks this box's own
            // project directories and never reads `cwd`, so refusing it because the panel's
            // workspace filter happens to name a remote one blocks a search that would work.
            if (scope === "workspace" && workspaceAt(cwd) !== undefined) {
                return json(res, 400, { error: serverText("searchLocalOnly") });
            }
            if (searching) {
                return json(res, 429, { error: serverText("searchRunning") });
            }
            searching = true;
            const start = Date.now();
            try {
                // scope=workspace walks this workspace's own project dir. scope=box walks every
                // project dir on the box, which means the CHILDREN of the projects roots and not
                // the roots themselves: `projectsDir` holds the roots, one per Claude home, and
                // `listTranscripts` lists one project dir, never a tree. Passing a root straight
                // through made grep recurse and find files while the listing came back empty, so
                // every hit was dropped for want of a title and a box-wide search always said
                // nothing. Caught live on 2026-09-20: 379 files scanned, 0 hits.
                const dirs = scope === "box"
                    ? (await Promise.all(projectsDir.map(async (root) => (await readdir(root, { withFileTypes: true }).catch(() => []))
                        .filter((entry) => entry.isDirectory())
                        .map((entry) => join(root, entry.name))))).flat()
                    : projectDir(cwd);
                // Join each hit to its listing row so id, title and modifiedAt come from the
                // directory's `listTranscripts`, not a re-parse of the file.
                // `withoutSubagents` is what the browser's own list applies, so a search cannot
                // return a row the list would never show and Open could not reach.
                const meta = new Map();
                const listed = [];
                for (const dir of dirs) {
                    for (const item of withoutSubagents(await listTranscripts(dir).catch(() => []))) {
                        // By path: one id can sit in two project dirs (the mirror home and the real one), and
                        // each copy is stamped with its own row.
                        const path = join(dir, `${item.id}.jsonl`);
                        meta.set(path, item);
                        listed.push(path);
                    }
                }
                const words = queryWords(trimmed);
                const hits = [];
                let scanned = 0;
                /** Adds `path`'s hit, if its records hold one; a file with no listing row is not shown. */
                const scan = (path, records) => {
                    scanned += 1;
                    const hit = searchInRecords(records, words);
                    // No listing row means the browser would not show this session either: a subagent's
                    // own transcript, or a file outside the directories it lists.
                    const listing = meta.get(path);
                    if (hit === undefined || listing === undefined) {
                        return;
                    }
                    const entry = {
                        id: listing.id,
                        title: listing.title,
                        modifiedAt: listing.modifiedAt,
                        count: hit.count,
                        when: hit.when,
                        role: hit.role,
                        snippet: hit.snippet,
                    };
                    if (listing.cwd) {
                        entry.cwd = listing.cwd;
                    }
                    hits.push(entry);
                };
                // A transcript read for an earlier search answers from its kept records while its mtime
                // and size, from the listing, still hold. Only the rest are read, and grep narrows those
                // with a literal first: `-F` keeps a regex-heavy query literal, `-i` case-insensitive,
                // `-l` lists names. Grep runs under a UTF-8 locale when the box has one (`grepUtf8Env`),
                // so `-i` folds Cyrillic and accents too, and `grepNeedle` picks the piece of a word it
                // can match in raw JSONL. With no such piece, the longest word filters the files in JS
                // instead, as on a box with no grep. A non-zero exit with empty output is "nothing matched", a normal empty answer rather than an
                // error. Named files rather than `-r` over the dirs, so the subagent transcripts and
                // tool results under each session are never read only to be dropped.
                const stale = [];
                const grepEnv = await grepUtf8Env(run);
                const grepWord = grepNeedle(words, grepEnv !== undefined);
                // What the JS filter looks for when grep cannot help, and the key the absent words are
                // kept under: the JS filter's own, so a grep piece and a JS word never share one.
                const jsWord = JSON.stringify(words.reduce((longest, w) => (w.length > longest.length ? w : longest), "")).slice(1, -1);
                const absentKey = grepWord === "" ? `js:${jsWord}` : grepWord;
                /** The stamp the listing gave `path`, which kept records and absent words are keyed on. */
                const stampOf = (path) => {
                    const item = meta.get(path);
                    return item === undefined ? "" : `${item.modifiedAt}:${item.bytes}`;
                };
                // The records saved before this process started, read on the first search.
                await loadSearchCache();
                for (const path of listed) {
                    const kept = searchCache.get(path, stampOf(path));
                    if (kept) {
                        scan(path, kept);
                    }
                    else if (!knownAbsent(path, stampOf(path), absentKey)) {
                        stale.push(path);
                    }
                }
                const files = [];
                // In runs short enough for any command line (Windows takes 32,767 characters), since a
                // box-wide first search names every transcript. A box with no grep to run (a Windows
                // host) narrows the files here instead.
                for (const chunk of pathRuns(stale, GREP_ARGS_CHARS)) {
                    const grep = grepWord === ""
                        ? undefined
                        : await run("grep", ["-ilF", "--", grepWord, ...chunk], grepEnv);
                    const noGrep = grep === undefined || grep.error?.includes("spawn grep ENOENT") === true;
                    const found = noGrep
                        ? await filesMentioning(chunk, grepWord === "" ? jsWord : grepWord)
                        : grep.out.split("\n").filter((line) => line.length > 0);
                    const hit = new Set(found);
                    files.push(...found);
                    // Only a grep that ran to the end says a file lacks the word: 0 or 1, every file read. A
                    // timeout's or an unreadable file's short list would hide a match until the file changed.
                    if (noGrep || grep.exit === 0 || grep.exit === 1) {
                        for (const path of chunk) {
                            if (!hit.has(path)) {
                                markAbsent(path, stampOf(path), absentKey);
                            }
                        }
                    }
                }
                let readAny = false;
                // Newest first, so a search with more matches than it reads reads the newest.
                files.sort((a, b) => (meta.get(b)?.modifiedAt ?? 0) - (meta.get(a)?.modifiedAt ?? 0));
                for (const file of files.slice(0, SEARCH_MAX_FILES)) {
                    const item = meta.get(file);
                    const records = await searchRecordsAt(file);
                    if (records === undefined || item === undefined) {
                        continue;
                    }
                    searchCache.set(file, `${item.modifiedAt}:${item.bytes}`, records, stringBytes(records.map((r) => r.text)));
                    scan(file, records);
                    readAny = true;
                }
                if (readAny) {
                    saveSearchCacheSoon();
                }
                // The matches past the cap are read in the background, so the next search has them all.
                fillSearchCache(files.slice(SEARCH_MAX_FILES).map((path) => ({ path, stamp: stampOf(path) })));
                // Newest first, so the 100-hit cap keeps the sessions the list shows at the top.
                hits.sort((a, b) => b.modifiedAt - a.modifiedAt);
                return json(res, 200, {
                    hits: hits.slice(0, SEARCH_LIMIT),
                    scanned,
                    grepped: stale.length,
                    tookMs: Date.now() - start,
                    truncated: files.length > SEARCH_MAX_FILES || hits.length > SEARCH_LIMIT,
                });
            }
            finally {
                searching = false;
            }
        }
        // Export: the transcript exactly as it sits on disk, so a re-import is byte-identical.
        // It follows the session's own box, which is how a row from an SSH box downloads.
        if (req.method === "GET" && url.pathname === `${ROUTE_PREFIX}/transcript`) {
            const id = url.searchParams.get("id");
            const cwd = url.searchParams.get("cwd") ?? "";
            if (!validId(id)) {
                return json(res, 400, { error: "id required" });
            }
            const { box, cwd: at } = await targetOf(url, cwd);
            const dirs = box.sshHost
                ? [join(await projectDirAt(box, at, [id]), `${id}.jsonl`)]
                : transcriptDirs(at).map((d) => join(d, `${id}.jsonl`));
            const headers = {
                "content-type": "application/x-ndjson; charset=utf-8",
                "content-disposition": `attachment; filename="${id}.jsonl"`,
                "cache-control": "no-store",
            };
            for (const path of dirs) {
                if (!box.sshHost) {
                    if (await streamFile(res, path, headers)) {
                        return;
                    }
                    continue;
                }
                const read = await readAt(box, path);
                if (read !== null) {
                    res.writeHead(200, headers);
                    res.end(read.text);
                    return;
                }
            }
            return json(res, 404, { error: serverText("transcriptNotFound") });
        }
        // Same lookup as /transcript, answered as one Markdown document for reading or sharing
        // rather than the raw rows. readTranscript folds the file and attaches subagent
        // transcripts behind their Task calls, so the export reads as the session did.
        if (req.method === "GET" && url.pathname === `${ROUTE_PREFIX}/transcript.md`) {
            const id = url.searchParams.get("id");
            const cwd = url.searchParams.get("cwd") ?? "";
            if (!validId(id)) {
                return json(res, 400, { error: "id required" });
            }
            const { box, cwd: at } = await targetOf(url, cwd);
            const dirs = box.sshHost
                ? [join(await projectDirAt(box, at, [id]), `${id}.jsonl`)]
                : transcriptDirs(at).map((d) => join(d, `${id}.jsonl`));
            try {
                for (const path of dirs) {
                    const folded = await readTranscript(box, path);
                    if (folded === undefined) {
                        continue;
                    }
                    res.writeHead(200, {
                        "content-type": "text/markdown; charset=utf-8",
                        "content-disposition": `attachment; filename="${id}.md"`,
                        "cache-control": "no-store",
                    });
                    res.end(toMarkdown(folded));
                    return;
                }
            }
            catch (error) {
                // A box that cannot be reached throws; that is not "no such transcript".
                return json(res, 502, { error: errorText(error) });
            }
            return json(res, 404, { error: serverText("transcriptNotFound") });
        }
        return UNHANDLED;
    };
}
//# sourceMappingURL=transcripts.js.map