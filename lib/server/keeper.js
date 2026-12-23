/**
 * Keeper: owns one Claude Code process outside dsh's process tree so a dsh restart never touches
 * it. dsh attaches over a unix socket, sends stdin lines, receives stdout lines; while nobody is
 * attached the keeper buffers Claude's output (bounded) and replays it on the next attach. Started
 * as `node keeper.js <dir>` where `<dir>/spec.json` holds { command, args, cwd, env, sessionId }.
 * Runs under its own systemd user scope when the adapter can arrange it, so a service restart's
 * cgroup kill does not reach it. Line protocol, JSON per line:
 *   client → keeper: { t: "hello", acks? } | { t: "in", line } | { t: "ack", n } | { t: "kill" }
 *   keeper → client: { t: "out", line, n } | { t: "err", line } | { t: "exit", code, signal } | { t: "hello", pid, claudePid, buffered }
 * A client that says `acks: true` acknowledges each stdout line `n` once a turn has actually used
 * it. Until then the keeper keeps the line, and replays every one not acknowledged to the next
 * client: a dsh that is shutting down still reads Claude's output (it stays attached until it
 * exits) but no turn uses it, and without this the reply it read was gone after the restart
 * (automagik#62). A client without acks gets the old behavior: a line it was sent is gone.
 */
import { isPromptLine, isRec, isResultLine } from "./decode.js";
import { readLines } from "./read-lines.js";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync, } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { SOCKET_PATH_MAX } from "./keeper-socket.js";
const BUFFER_LINES = 20_000; // ~ a long tool-heavy turn; older lines drop with a notice line
/** True when spec.json holds what a spawn cannot do without: the command and its args. The rest is
 *  taken as spawnKeeper wrote it, as the file was read before. */
const isKeeperSpec = (v) => isRec(v) && typeof v.command === "string" && Array.isArray(v.args);
/** The keeper process body, run in the directory `spawnKeeper` prepared. Exits with code 78
 *  before spawning Claude when the socket path would not fit in `sun_path`, and with 78 after
 *  ending Claude when the socket will not bind for any other reason. */
function main(dir) {
    // spec.json is written by this plugin's spawnKeeper from a typed object moments earlier; one
    // that is not throws here, before anything is spawned, as a JSON error did.
    const parsed = JSON.parse(readFileSync(join(dir, "spec.json"), "utf8"));
    if (!isKeeperSpec(parsed)) {
        throw new TypeError("spec.json is not a keeper spec");
    }
    const spec = parsed;
    const sockPath = spec.sock ?? join(dir, "keeper.sock");
    const infoPath = join(dir, "keeper.json");
    mkdirSync(dir, { recursive: true });
    if (existsSync(sockPath)) {
        unlinkSync(sockPath);
    }
    process.on("SIGHUP", () => { }); // the launching terminal or service may hang up; we stay
    process.on("SIGTERM", () => { }); // only an explicit kill message ends Claude
    const logPath = join(dir, "keeper.log");
    const log = (line) => {
        try {
            appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`);
        }
        catch {
            // The log is diagnostics only; a failed append must not end the keeper.
        }
    };
    // A socket path past sun_path (SOCKET_PATH_MAX: 107 on Linux, 103 on macOS) does not fail as
    // a length error: listen answers EADDRINUSE or EINVAL, and dsh reads the silence as "keeper did
    // not answer". Refuse before Claude is spawned, with the cause where it is looked for
    // (2026-09-18: a scratch DSH_OMC_STATE_DIR under a session scratchpad, 159 bytes). spawnKeeper
    // moves a too-deep socket to a short directory, so this is left for a box with none.
    const sockBytes = Buffer.byteLength(sockPath);
    if (sockBytes > SOCKET_PATH_MAX) {
        log(`socket path is ${sockBytes} bytes, over the ${SOCKET_PATH_MAX}-byte unix socket limit: ${sockPath}`);
        process.exit(78); // EX_CONFIG
    }
    let endedBy = null;
    let exit;
    // A keeper that dies takes Claude with it: the next boot cannot reattach to a child whose
    // pipes belonged to a dead keeper, so it kills the orphan and the session loses its process
    // (2026-09-06 23:43: `read ECONNRESET` from the socket dsh dropped mid-restart, exit 70,
    // healthy Claude killed as an orphan). So: log, and stay up as long as the child is up.
    process.on("uncaughtException", (e) => {
        log(`uncaughtException: ${e?.stack ?? e}`);
        if (exit) {
            endedBy = "keeper-crash";
            try {
                writeInfo();
            }
            catch {
                // the log line above is the record; never let the crash handler itself throw
            }
            process.exit(70);
        }
    });
    process.on("unhandledRejection", (r) => {
        log(`unhandledRejection: ${r instanceof Error ? r.stack : String(r)}`);
    });
    // Fixed at start: writeInfo runs again on crash and on child exit, and a `Date.now()` in there
    // would date the *record*, not the keeper. Boot sorts keeper dirs by this field and kills the
    // ones it does not adopt, so a keeper writing its exit could outrank a live one and get it killed.
    const startedAt = Date.now();
    const child = spawn(spec.command, spec.args, {
        cwd: spec.cwd,
        env: spec.env,
        stdio: ["pipe", "pipe", "pipe"],
    });
    // A `claude` that is not on the box's PATH emits `error`, never `exit`. With no listener the
    // throw would land in the uncaughtException handler above, which stays up while `exit` is unset,
    // leaving a keeper with no child still listening on its socket, taking prompts nothing reads, and
    // surviving every restart. Report it as the exit it is.
    child.on("error", (e) => {
        if (exit) {
            return;
        } // `close` can follow `error`; the first one to land owns the record
        exit = { code: -1, signal: null };
        endedBy ??= "child";
        log(`childSpawnError: ${e.message}`);
        writeInfo();
        // Ahead of `exit`, so the turn's error names the cause (`spawn claude ENOENT`), not "no output".
        send({ t: "err", line: e.message });
        send({ t: "exit", code: -1, signal: null });
        setTimeout(() => process.exit(0), 3000).unref();
    });
    child.stdin.on("error", () => { });
    child.stdout.on("error", (e) => log(`stdout error: ${e.message}`));
    child.stderr.on("error", (e) => log(`stderr error: ${e.message}`));
    let client;
    /** Whether the attached client acknowledges the stdout lines it uses. */
    let clientAcks = false;
    /** Whether the attached client has said hello, which is what it gets the replay for. A dsh still
     *  booting says it late, and a line sent before that overtook every older one in the replay. */
    let greeted = false;
    const buffer = [];
    /** Stdout lines sent to an acknowledging client and not acknowledged yet, by number, in order. */
    const unacked = new Map();
    /** Numbers of the lines in `unacked` that end a turn. */
    const results = new Set();
    /** A user message reached Claude and no result has been used since, as `HoldMail.prompted` says
     *  for a box: the next dsh must not send it again out of its own log. Only for a client that
     *  acknowledges, as nothing would clear it for another. */
    let prompted = false;
    /** Any user message ever reached this Claude. A dsh that dies while it starts one takes the
     *  prompt with it. */
    let heard = false;
    /** The last stdout line there was when that message was written. A result up to it ends an older
     *  turn, one Claude ran on its own, and says nothing about this message. */
    let promptedAfter = 0;
    let lastOut = 0;
    let dropped = 0;
    const attached = () => client !== undefined && !client.destroyed;
    /** Whether a line written now goes straight to the client; until its hello it waits its turn. */
    const live = () => attached() && greeted;
    let orphanTimer;
    /**
     * Nobody attached and Claude silent for `orphanMs`: the dsh that started this keeper is gone for
     * good (stopped, or the other app on a shared state dir), so end Claude rather than hold it
     * forever (#241: keepers 15 to 20 hours old, one for a finished subagent session). Each stdout
     * line while detached restarts the wait, so a turn still producing output while dsh is down
     * finishes. Closing stdin is how `claude -p` ends cleanly (exit 0 in 0.4 s on 2.1.318); SIGTERM
     * and then SIGKILL catch one that does not. Wrong for a silent tool that runs longer than
     * `orphanMs` while dsh is down: that turn is cut, and the next prompt resumes the transcript.
     */
    const endOrphan = () => {
        if (attached() || exit) {
            return;
        }
        log(`orphan: nobody attached and no output for ${spec.orphanMs} ms, ending claude`);
        endedBy = "orphan";
        child.stdin.end();
        setTimeout(() => {
            if (!exit) {
                child.kill("SIGTERM");
            }
        }, 5000).unref();
        setTimeout(() => {
            if (!exit) {
                child.kill("SIGKILL");
            }
        }, 10_000).unref();
    };
    /** Restart the orphan wait; nothing while a dsh is attached, after Claude exited, or with no
     *  orphanMs (a spec from an older plugin). */
    const armOrphan = () => {
        clearTimeout(orphanTimer);
        if (spec.orphanMs && !attached() && !exit) {
            orphanTimer = setTimeout(endOrphan, spec.orphanMs);
        }
    };
    armOrphan();
    const send = (msg) => {
        const line = `${JSON.stringify(msg)}\n`;
        if (live()) {
            client?.write(line);
            return;
        }
        if (buffer.length >= BUFFER_LINES) {
            buffer.shift();
            dropped++;
        }
        buffer.push(line);
    };
    // A stdout line goes out numbered. Detached, it waits in `unacked` like a sent one, so a replay
    // keeps one order; sent to a client that acknowledges, it stays until acknowledged.
    const sendOut = (text) => {
        const ends = text.includes('"type":"result"') && isResultLine(text);
        const line = `${JSON.stringify({ t: "out", line: text, n: ++lastOut })}\n`;
        if (live()) {
            client?.write(line);
        }
        else {
            armOrphan();
        }
        if (live() && !clientAcks) {
            return;
        }
        if (unacked.size >= BUFFER_LINES) {
            const oldest = unacked.keys().next().value;
            if (oldest !== undefined) {
                used(oldest);
            }
            dropped++;
        }
        unacked.set(lastOut, line);
        if (ends) {
            results.add(lastOut);
        }
    };
    /** Set by this keeper's first write of keeper.json; until then the file is the previous keeper's. */
    let claimed = false;
    /**
     * True when a newer keeper has taken this directory: a respawn reuses it while this one lingers
     * after its Claude, and the new keeper's first act is writing its own pid into keeper.json. From
     * then on keeper.json and the socket path are the new keeper's. A file that is missing or does not
     * parse counts as still ours, so a keeper alone in its directory always records its exit. False
     * until `claimed`.
     */
    const superseded = () => {
        if (!claimed) {
            return false;
        }
        try {
            const rec = JSON.parse(readFileSync(infoPath, "utf8"));
            return isRec(rec) && typeof rec.pid === "number" && rec.pid !== process.pid;
        }
        catch {
            return false;
        }
    };
    /** Write this keeper's record, unless a newer keeper owns keeper.json by now: overwriting its
     *  record with this one's exit made the next dsh boot read the directory as dead and drop the
     *  live Claude in it. */
    const writeInfo = () => {
        if (superseded()) {
            log("keeper.json belongs to a newer keeper; not overwriting it");
            return;
        }
        writeFileSync(`${infoPath}.tmp`, JSON.stringify({
            pid: process.pid,
            claudePid: child.pid,
            sessionId: spec.sessionId,
            startedAt,
            exit: exit ?? null,
            // Why Claude ended, for the boot that finds this keeper dead: "client" means a kill
            // message from dsh, "child" means Claude exited on its own.
            endedBy,
            prompted,
            heard,
        }));
        // Renamed into place: a dsh that boots while it is written would drop a half-written record's
        // keeper, and Claude with it.
        renameSync(`${infoPath}.tmp`, infoPath);
        claimed = true;
    };
    /** Record that Claude has a prompt, or that its answer was used. */
    const setPrompted = (now) => {
        if (prompted === now) {
            return;
        }
        prompted = now;
        try {
            writeInfo();
        }
        catch (error) {
            log(`keeper.json: ${error instanceof Error ? error.message : String(error)}`);
        }
    };
    /** Forget stdout line `n`: a turn used it, or the buffer has no room for it. */
    const used = (n) => {
        unacked.delete(n);
        if (results.delete(n) && n > promptedAfter) {
            setPrompted(false);
        }
    };
    log(`start pid=${process.pid} claudePid=${child.pid}`);
    writeInfo();
    // The dsh that started this keeper gave up on it (`dropKeeper` in process.ts), before the record
    // above could tell it which Claude to end.
    if (!existsSync(join(dir, "spec.json"))) {
        log("called off while starting; ending Claude");
        child.kill("SIGKILL");
        process.exit(0);
    }
    readLines(child.stdout, sendOut);
    readLines(child.stderr, (line) => send({ t: "err", line }));
    // `close`, not `exit`: `exit` fires before stdout and stderr are drained, and the reader above
    // emits their remaining lines after it. dsh ends its stream on `t:"exit"`, so a turn whose final
    // `result` frame is still in the pipe would lose it and end as "claude exited 0: no output".
    child.on("close", (code, signal) => {
        if (exit) {
            return;
        } // a spawn error already reported this child; do not report it twice
        exit = { code, signal };
        endedBy ??= "child";
        log(`childExit code=${code} signal=${signal}`);
        writeInfo();
        send({ t: "exit", code, signal });
        // Give an attached client time to read the exit, then leave.
        setTimeout(() => process.exit(0), 3000).unref();
    });
    const server = createServer((sock) => {
        // One client at a time: a new dsh replaces the old (which is gone anyway after a restart).
        if (client && !client.destroyed) {
            client.destroy();
        }
        client = sock;
        clientAcks = false;
        greeted = false;
        clearTimeout(orphanTimer);
        sock.on("error", () => { });
        log(`attach buffered=${buffer.length} unacked=${unacked.size} dropped=${dropped}`);
        sock.on("close", () => {
            if (client === sock) {
                client = undefined;
                log(`detach buffered=${buffer.length} unacked=${unacked.size} dropped=${dropped}`);
                armOrphan();
            }
        });
        readLines(sock, (raw) => {
            // The only client is this plugin's attachKeeper; fields are checked before use.
            let got;
            try {
                got = JSON.parse(raw);
            }
            catch {
                return;
            }
            if (!isRec(got)) {
                return;
            }
            const msg = got;
            if (msg.t === "hello") {
                clientAcks = msg.acks === true;
                greeted = true;
                sock.write(`${JSON.stringify({ t: "hello", pid: process.pid, claudePid: child.pid, buffered: buffer.length + unacked.size, dropped })}\n`);
                if (dropped > 0) {
                    sock.write(`${JSON.stringify({ t: "err", line: `keeper: ${dropped} output lines dropped while detached` })}\n`);
                }
                // What no turn used yet (sent to the client before, or waiting while detached), then the
                // rest. A client without acks takes them as delivered.
                for (const l of unacked.values()) {
                    sock.write(l);
                }
                if (!clientAcks) {
                    unacked.clear();
                    results.clear();
                }
                for (const l of buffer) {
                    sock.write(l);
                }
                buffer.length = 0;
                dropped = 0;
                if (exit) {
                    sock.write(`${JSON.stringify({ t: "exit", ...exit })}\n`);
                }
            }
            else if (msg.t === "ack" && typeof msg.n === "number") {
                if (client === sock) {
                    used(msg.n);
                }
            }
            else if (msg.t === "in" && typeof msg.line === "string") {
                if (!exit) {
                    child.stdin.write(msg.line);
                    if (isPromptLine(msg.line)) {
                        promptedAfter = lastOut;
                        heard = true;
                        setPrompted(clientAcks);
                    }
                }
            }
            else if (msg.t === "kill") {
                log(`kill`);
                if (!exit) {
                    endedBy = "client";
                    child.kill("SIGTERM");
                    // The same escalation the plain spawner does (process.ts): a claude inside an
                    // uninterruptible tool ignores SIGTERM, and under a keeper nothing else would end it.
                    const hard = setTimeout(() => {
                        if (!exit) {
                            log("kill: no exit after SIGTERM, SIGKILL");
                            child.kill("SIGKILL");
                        }
                    }, 5000);
                    hard.unref?.();
                }
            }
        });
    });
    server.on("error", (e) => {
        log(`server error: ${e.message}`);
        // Claude is already running, and with no socket nothing can ever reach it: it would sit there
        // until the orphan timer while dsh reports "keeper did not answer" (#328 on macOS).
        if (!server.listening) {
            log(`cannot listen on ${sockPath}; ending Claude`);
            child.kill("SIGTERM");
            process.exit(78);
        }
    });
    server.listen(sockPath);
    process.on("exit", (code) => {
        log(`exit code=${code} claudeExit=${JSON.stringify(exit ?? null)} endedBy=${endedBy}`);
        // After a respawn into this directory the path is the new keeper's socket; removing it left
        // the live keeper unreachable to the next attach (a dsh restart's adoption).
        if (superseded()) {
            return;
        }
        try {
            unlinkSync(sockPath);
        }
        catch {
            // Already gone: nothing to remove.
        }
    });
}
const dir = process.argv[2];
if (!dir) {
    process.stderr.write("usage: keeper.js <dir>\n");
    process.exit(2);
}
main(dir);
//# sourceMappingURL=keeper.js.map