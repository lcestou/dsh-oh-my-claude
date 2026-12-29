/**
 * Hold: a Claude Code process on an SSH box that outlives the ssh that started it, so a dsh restart
 * here leaves the far Claude running and the new dsh reattaches, the way the local keeper does.
 *
 * Nothing runs on the far side but the CLI (the owner's ruling for SSH boxes). The CLI is started
 * under `setsid` with a FIFO as stdin, opened read-write so it never sees EOF between our
 * connections, and a file as stdout. Attaching is one ssh that pumps its stdin into the FIFO and
 * tails the file from the first byte no turn here has used; output written while nobody was attached
 * sits in the file, which is the keeper's buffer without the keeper. Liveness is the pid; the exit
 * code lands in a file when the CLI ends, and the tail ends with it (`--pid`).
 *
 * The handle here is what `ClaudeProcess` talks to. A dropped ssh (network, suspend) is not an
 * exit: the handle reattaches from the offset and the process code never learns. Only the exit
 * line, or a far dir that is gone, ends it.
 *
 * Layout under the far `$HOME/.local/state/dsh-oh-my-claude/hold/<name>/`: `in` (FIFO), `out.log`,
 * `err.log`, `pid` (the session leader; its pgid, for the kill), `born` (its start time),
 * `exit` (the CLI's exit code).
 */
import { isPromptLine, isRec, isResultLine } from "./decode.js";
import { createHash, randomBytes } from "node:crypto";
import { PassThrough, Writable } from "node:stream";
import { readLines } from "./read-lines.js";
import { CLOSE_FAR_STATE } from "./remote-fs.js";
import { StringDecoder } from "node:string_decoder";
import {
  CHILD_ENV,
  FAR_TOKEN_READ,
  farEnvPairs,
  farTokenLine,
  forwardedEnv,
  nodeSpawner,
  shq,
  sshArgs,
  isStoredProcessSpec,
} from "./process.js";
import type { ClaudeProcessSpec, FarEnv, SubprocessHandle } from "./process.js";

/** Under the far `$HOME`; unquoted in the scripts so the far shell expands it. */
const HOLD_ROOT = '"$HOME"/.local/state/dsh-oh-my-claude/hold';

/** First line of an attach: everything before it is a login shell's banner, not the CLI. */
export const READY = "OMC-HOLD-READY";

/** Last line of an attach that saw the CLI end; the rest of the line is its exit code. */
export const EXIT = "OMC-HOLD-EXIT ";

/** A line of the CLI's stderr, replayed after the exit so the failure row has something to say. */
export const ERR = "OMC-HOLD-ERR ";

/** On an attach's stderr, where it cannot land inside a line of the CLI's: the number after it, and
 *  every message before that one, is in the CLI's stdin. */
export const GOT = "OMC-HOLD-GOT ";

/** The attach script's exit status when the far dir is not there (a `rm` on the box, or never made). */
export const GONE = 44;

/** How far a hold's `out.log` has been used by turns here, in bytes. A line read but not used is
 *  still the next dsh's to read: this one may be closing, or gone before anybody answered it. */
export interface HoldPosition {
  /** Everything before this was used: the attach after a restart tails from here. */
  offset: number;
  /** Used stretches after `offset`, `[from, to)`, in order: what follows an open approval. The next
   *  dsh reads past them. */
  ahead: Array<[number, number]>;
}

/** `position` with the line at `[from, to)` used as well; stretches that touch become one. */
export function markUsed(position: HoldPosition, from: number, to: number): HoldPosition {
  let { offset } = position;
  const ahead: Array<[number, number]> = [];
  const all: HoldPosition["ahead"] = [...position.ahead, [from, to]];

  for (const [start, end] of all.toSorted((a, b) => a[0] - b[0])) {
    const last = ahead.at(-1);

    if (start <= offset) {
      offset = Math.max(offset, end);
    } else if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      ahead.push([start, end]);
    }
  }

  return { offset, ahead };
}

/** One message to Claude as an attach sends it: numbered, so the box can confirm it. `client` names
 *  the handle that numbered it, since the dsh after a restart counts from 1 again. */
export interface SentLine {
  client: string;
  n: number;
  line: string;
}

/** What went to Claude, as a restart has to know it. The handle changes it in place. */
export interface HoldMail {
  /** Messages the box has not confirmed, oldest first. They go out again on each new connection:
   *  a dying ssh takes them for up to a minute before it notices. */
  unsent: Array<SentLine>;
  /** A user message was handed over and no result has been used since, so Claude has it or gets it
   *  from `unsent`: dsh's own log must not send it a second time. */
  prompted: boolean;
  /** When it was asked to end, in ms, if it was. Nothing is sent to it any more. */
  ending?: number;
}

/** Whether the user message Claude was last given has no used result yet: it is Claude's already, or
 *  waits in `unsent`. The second is asked too, as a result of an older turn clears `prompted`. */
export const promptHanded = (mail: HoldMail): boolean =>
  mail.prompted || mail.unsent.some(({ line }) => isPromptLine(line));

/** How long an End is tried on a box that never answers before it is given up. */
export const END_TRIES_MS = 7 * 24 * 60 * 60 * 1000;

/** The signal a hold ends with when `END_TRIES_MS` ran out. */
export const UNREACHED = "hold-unreached";

/** What this box remembers about a hold, enough to reattach after a restart. One being ended is kept
 *  under its own name in holds.json, apart from the session's next Claude, so the dsh after a
 *  restart goes on ending it. */
export interface HoldRecord extends HoldPosition, HoldMail {
  sessionId: string;
  host: string;
  /** The far dir's basename under HOLD_ROOT. */
  name: string;
  command: string;
  args: Array<string>;
  /** The far cwd the CLI was started in. */
  cwd: string;
  procSpec: ClaudeProcessSpec;
  startedAt: number;
  /** The dsh that started it (spawn-mode.ts `keeperOwner`); another dsh on the box leaves it alone. */
  owner?: string;
}

/** One far dir per spawn, never reused: a respawn must not tail the log of the CLI it replaced. */
export function holdName(providerId: string, sessionId: string, stamp = Date.now()): string {
  const h = createHash("sha256").update(`${providerId}:${sessionId}`).digest("hex").slice(0, 16);

  return `${h}-${stamp.toString(36)}`;
}

/** A hold's directory on the box, shell-quoted for the script it goes into. */
const dirOf = (name: string) => `${HOLD_ROOT}/${shq(name)}`;

/**
 * Shell: `b` is the start time the leader was recorded with, `n` the one `$p` has now (both from
 * /proc, field 22). They differ once a reboot handed the pid to somebody else. `b` is empty for a
 * hold an older plugin started, `n` when no such process runs.
 */
const BORN = `b=$(cat "$d"/born 2>/dev/null); n=$(cut -d' ' -f22 "/proc/$p/stat" 2>/dev/null); `;

/**
 * Start the CLI on the box and answer its pid. `setsid` puts it in a session of its own, so the
 * ssh's hangup never reaches it; backgrounded from a non-interactive shell it is not a group leader,
 * so `setsid` execs rather than forks and `$!` is the leader itself. The inner `sh` holds the FIFO
 * open read-write for the CLI and records the exit code after it. A pid that cannot be written (a
 * full disk) refuses the start: the CLI would run on with nothing able to find it.
 */
export function holdStartScript(
  name: string,
  cwd: string,
  command: string,
  args: Array<string>,
  far?: FarEnv,
  base: NodeJS.ProcessEnv = process.env,
): string {
  // The privacy switches set here travel too: the far shell has none of this box's environment.
  const envPairs = [...forwardedEnv(base), ...Object.entries(CHILD_ENV), ...farEnvPairs(far)];
  const env = envPairs.map(([key, val]) => `${key}=${shq(val)}`).join(" ");
  const cli = [command, ...args].map(shq).join(" ");
  // The inner script is single-quoted for the far shell, so it takes the dir as its `$0`.
  const inner = `exec 0<>"$0"/in; env ${env} ${cli}; echo $? >"$0"/exit`;
  // The box token comes on the start ssh's stdin (`farTokenLine`), never in this script's argv;
  // exported here, the CLI under `setsid` inherits it.
  const token = farTokenLine(far) ? `${FAR_TOKEN_READ} || exit 71; ` : "";

  return (
    token +
    `d=${dirOf(name)}; mkdir -p "$d" && mkfifo "$d"/in || exit 70; ${CLOSE_FAR_STATE}; ` +
    `echo 0 >"$d"/pid; [ -s "$d"/pid ] || ` +
    `{ echo "cannot write to $d (disk full?)" >&2; rm -rf "$d"; exit 72; }; ` +
    `cd ${shq(cwd)} 2>/dev/null || cd "$HOME"; ` +
    `setsid sh -c ${shq(inner)} "$d" 1>>"$d"/out.log 2>>"$d"/err.log & ` +
    `echo "$!" >"$d"/pid; cut -d' ' -f22 "/proc/$!/stat" >"$d"/born 2>/dev/null; printf '${READY} %s\\n' "$!"`
  );
}

/**
 * Shell: messages from fd 3 into the FIFO, each confirmed on stderr. One comes as `<number> <bytes>
 * <client>`, the message with its newline, `end`; a message the connection cut short lacks its `end`
 * and is dropped whole, since half a line in the FIFO would spoil the next one. Each client has a
 * counter that drops a second copy, sent because the confirmation of the first was lost. The lock is
 * for an old connection the box has not given up on, still writing what it had received; a box
 * without `flock` goes unlocked. `dd` reads the exact size: `read` alone takes a byte at a time, and
 * an image is megabytes.
 */
const TAKE_MESSAGES =
  `exec 4>"$d"/in 5<"$d"/pid; while read -r i s k <&3; do ` +
  `x=$(dd bs="$s" count=1 iflag=fullblock <&3 2>/dev/null); read -r e <&3; ` +
  `[ "$e" = end ] || exit 0; flock 5 2>/dev/null; g=$(cat "$d/got.$k" 2>/dev/null); ` +
  `if [ "$i" -gt "\${g:-0}" ]; then printf '%s\\n' "$x" >&4 && echo "$i" >"$d/got.$k"; fi; ` +
  `flock -u 5 2>/dev/null; echo "${GOT}$i $k" >&2; done`;

/**
 * Attach: stdin into the FIFO, the log out from `offset`. `tail --pid` ends when the leader does,
 * after one last read, so the final `result` frame is never left in the file. The reader is killed
 * after, since a FIFO nobody reads would hold it on open forever. The exit line carries the code
 * the inner `sh` wrote, or 255 when the leader died without writing one (a `kill -9`).
 */
export function holdAttachScript(name: string, offset: number): string {
  return (
    `d=${dirOf(name)}; [ -f "$d"/pid ] || exit ${GONE}; p=$(cat "$d"/pid); ` +
    // A background job in a non-interactive shell reads /dev/null unless its stdin is redirected
    // explicitly (POSIX 2.9.3.1), so the ssh's stdin is duplicated to fd 3 and read from there.
    `printf '${READY}\\n'; exec 3<&0; (${TAKE_MESSAGES}) & c=$!; ` +
    // An exit file, or a leader that is not the one recorded, means the CLI is over whatever the pid
    // says: a rebooted box hands that number to a stranger, and `--pid` would follow it for good.
    `${BORN}if [ -f "$d"/exit ] || [ -n "$b" -a "$b" != "$n" ]; then tail -c +${offset + 1} "$d"/out.log; ` +
    `else tail -c +${offset + 1} -f --pid="$p" "$d"/out.log; fi; kill "$c" 2>/dev/null; ` +
    `tail -n 20 "$d"/err.log 2>/dev/null | sed 's/^/${ERR}/'; ` +
    `printf '${EXIT}%s\\n' "$(cat "$d"/exit 2>/dev/null || echo 255)"`
  );
}

/** SIGTERM the whole session (the pgid is the leader's pid), SIGKILL what is left five seconds on.
 *  `-s`, since dash as the login shell refuses `kill -TERM -- -5` and Claude ran on. */
export const holdKillScript = (name: string): string =>
  `d=${dirOf(name)}; p=$(cat "$d"/pid 2>/dev/null) || exit 0; ` +
  // A dead leader's group can still hold the CLI, and its number is not given out while it does.
  `${BORN}[ -n "$b" -a -n "$n" -a "$b" != "$n" ] && exit 0; ` +
  `kill -s TERM -- -"$p" 2>/dev/null; sleep 5; kill -s KILL -- -"$p" 2>/dev/null; true`;

/** Remove the far dir: only after the exit line, so the log of a live CLI is never taken away. */
export const holdCleanScript = (name: string): string => `rm -rf ${dirOf(name)}`;

/** One line of an attach, sorted: the banner before READY, the CLI's output, stderr, the exit. */
export type HoldLine =
  | { kind: "ready" }
  | { kind: "out"; line: string }
  | { kind: "err"; line: string }
  | { kind: "exit"; code: number };

/** Classifies one line from an attach stream: before the session is ready it recognizes only the
 *  READY banner and drops everything else, and once ready it reads exit, stderr and output lines,
 *  defaulting an unreadable exit code to 255. */
export function parseHoldLine(line: string, ready: boolean): HoldLine | undefined {
  if (!ready) {
    return line === READY ? { kind: "ready" } : undefined;
  }

  if (line.startsWith(EXIT)) {
    const code = Number.parseInt(line.slice(EXIT.length), 10);

    return { kind: "exit", code: Number.isNaN(code) ? 255 : code };
  }

  if (line.startsWith(ERR)) {
    return { kind: "err", line: line.slice(ERR.length) };
  }

  return { kind: "out", line };
}

/** How long to wait before reattaching after the ssh dropped without an exit line, by try. */
export const reattachDelay = (attempt: number): number => Math.min(2000 * 2 ** attempt, 15_000);

/** Runs one script on the box; the default is this plugin's `ssh`. A seam for the test. */
export type RunOnBox = (script: string) => SubprocessHandle;

/** The real `RunOnBox`: the script runs on `host` over this plugin's ssh options. */
export const sshRunner =
  (host: string): RunOnBox =>
  (script) =>
    nodeSpawner("ssh", sshArgs(host, script), ".");

/** Put one message on a connection, in the frame `TAKE_MESSAGES` reads. The size counts the newline. */
const sendLine = (ssh: SubprocessHandle, { client, n, line }: SentLine) =>
  ssh.stdin.write(`${n} ${Buffer.byteLength(line, "utf8") + 1} ${client}\n${line}\nend\n`);

/**
 * The handle `ClaudeProcess` talks to. Attaches now, reattaches after the last line it read whenever
 * the ssh ends without an exit line, and reports the CLI's exit only from that line or from a far
 * dir that is gone. `onUsed` gets the position each time a line is acknowledged as used, which is
 * where a restart resumes; lines `from` already names as used are not handed over again. `mail` is
 * changed in place, and `onMail` says so: `true` for a message just handed over, which must be on
 * file at once, `false` for a change that can wait. An End that no ssh could deliver for
 * `END_TRIES_MS` ends the handle with `UNREACHED`.
 */
export function holdHandle(
  run: RunOnBox,
  name: string,
  from: HoldPosition,
  onUsed: (position: HoldPosition) => void,
  onExit?: (signal: string | null) => void,
  mail: HoldMail = { unsent: [], prompted: false },
  onMail: (added: boolean) => void = () => {},
): SubprocessHandle {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let lastSent = 0;
  const client = randomBytes(6).toString("hex");
  let current: SubprocessHandle | undefined;
  let ready = false;
  let ended = false;
  let killed = false;
  /** Whether the attached ssh keeps dsh running; each new attach starts with the last word on it. */
  let held = true;
  let attempt = 0;
  let used: HoldPosition = { offset: from.offset, ahead: from.ahead };
  // Kept apart from `used`, which can pass a stretch before its lines arrive here.
  const usedBefore = from.ahead;
  /** Where the next attach of this handle starts: after the last line read, used or not. */
  let offset = from.offset;
  /** Each line handed over and not used yet, by its index on this handle: its bytes in the log. */
  const unused = new Map<number, [number, number]>();
  /** The indexes in `unused` that are a turn's `result`. */
  const results = new Set<number>();
  let lineIndex = 0;
  /** `lineIndex` when a prompt was last handed over: a result before it ends an older turn. */
  let promptedFrom = 0;
  let resolveDone: ((v: { exitCode: number | null; signal: string | null }) => void) | undefined;

  const done = new Promise<{ exitCode: number | null; signal: string | null }>((r) => {
    resolveDone = r;
  });

  const settle = (code: number | null, signal: string | null) => {
    if (ended) {
      return;
    }

    ended = true;
    stdout.end();
    stderr.end();
    onExit?.(signal);
    resolveDone?.({ exitCode: code, signal });
  };

  /** Try again after `ms`, unless this is an End that has been tried for long enough. */
  const retry = (fn: () => void, ms: number) => {
    if (mail.ending !== undefined && Date.now() - mail.ending > END_TRIES_MS) {
      settle(-1, UNREACHED);
    } else {
      setTimeout(fn, ms).unref();
    }
  };

  const attach = () => {
    if (ended) {
      return;
    }

    ready = false;
    const ssh = run(holdAttachScript(name, offset));
    current = ssh;

    if (!held) {
      ssh.holdOpen?.(false);
    }

    ssh.stdin.on("error", () => {});
    // Anything else here is ssh's own noise (a host key note, "Connection closed").
    readLines(ssh.stderr, (line) => {
      if (!line.startsWith(GOT)) {
        return;
      }

      const [n, by] = line.slice(GOT.length).split(" ");
      const left = mail.unsent.filter((m) => m.client !== by || m.n > Number(n));

      if (left.length < mail.unsent.length) {
        mail.unsent = left;
        onMail(false);
      }
    });
    // Split on newlines by hand rather than readline: a dropped ssh can end mid-line, and readline
    // would hand that fragment over as a line, which would be counted as one the file does not
    // hold and shown as an event the CLI never wrote. A fragment stays here, uncounted; the next
    // attach re-reads it whole from the last full line's offset.
    let rest = "";
    // A character's bytes can arrive split across two chunks; decoded chunk by chunk each half
    // became U+FFFD, and the three bytes counted for it pushed `offset` past what the file holds.
    const decoder = new StringDecoder("utf8");
    ssh.stdout.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
      let at = 0;
      // Only the new text is searched: `rest` has no newline, and can be megabytes of one line.
      let nl = text.indexOf("\n");

      while (nl !== -1) {
        const raw = rest + text.slice(at, nl);
        rest = "";
        onLine(raw);
        at = nl + 1;
        nl = text.indexOf("\n", at);
      }

      rest += text.slice(at);
    });

    const onLine = (raw: string) => {
      if (ended) {
        return;
      } // the streams are closed; a late line has nowhere to go

      const parsed = parseHoldLine(raw, ready);

      if (parsed === undefined) {
        return;
      }

      if (parsed.kind === "ready") {
        ready = true;
        attempt = 0;

        for (const message of killed ? [] : mail.unsent) {
          sendLine(ssh, message);
        }

        return;
      }

      if (parsed.kind === "out") {
        // The file holds each line plus its newline; count what the file holds, not what the
        // terminal showed, so the next attach starts on a line boundary.
        const start = offset;
        offset += Buffer.byteLength(raw, "utf8") + 1;

        if (usedBefore.some(([a, b]) => a <= start && offset <= b)) {
          return;
        }

        if (raw.includes('"type":"result"') && isResultLine(raw)) {
          results.add(lineIndex);
        }

        unused.set(lineIndex++, [start, offset]);
        // The reader breaks lines at a bare CR too, and the indexes it acknowledges would shift.
        stdout.write(`${raw.replaceAll("\r", " ")}\n`);

        return;
      }

      if (parsed.kind === "err") {
        stderr.write(`${parsed.line}\n`);

        return;
      }

      settle(parsed.code, null);
    };

    // Fire and forget: the attach returns at once, and the ssh's end decides what comes next.
    void (async () => {
      const outcome = await ssh.done;

      if (ended || current !== ssh) {
        return;
      }

      current = undefined;

      if (outcome.exitCode === GONE) {
        stderr.write("hold: the far session directory is gone\n");
        settle(-1, "hold-gone");

        return;
      }

      // No exit line: the ssh went, not the CLI. Come back from where we were.
      retry(attach, reattachDelay(attempt++));
    })();
  };

  const stdin = new Writable({
    write(chunk, _enc, cb) {
      for (const line of String(chunk).split("\n")) {
        if (line === "" || killed || ended) {
          continue;
        }

        const message = { client, n: ++lastSent, line };
        mail.unsent.push(message);

        if (isPromptLine(line)) {
          mail.prompted = true;
          promptedFrom = lineIndex;
        }

        if (current && ready) {
          sendLine(current, message);
        }

        onMail(true);
      }

      cb();
    },
  });

  /** Send the kill, and again until it reaches the box: the script itself always exits 0, so any
   *  other end is the ssh's, and a kill lost with the network left Claude running there for good. */
  const sendKill = (tries: number) => {
    // A separate ssh: the attached one is busy tailing, and the exit line arrives through it.
    const k = run(holdKillScript(name));
    k.stdin.on("error", () => {});
    k.stdin.end();
    k.stdout.on("data", () => {});
    k.stderr.on("data", () => {});
    void (async () => {
      const { exitCode } = await k.done;

      if (!ended && exitCode !== 0) {
        retry(() => sendKill(tries + 1), reattachDelay(tries));
      }
    })();
  };

  attach();

  return {
    stdin,
    stdout,
    stderr,
    done,
    ack: (index) => {
      const span = unused.get(index);

      if (span && !ended) {
        unused.delete(index);
        used = markUsed(used, ...span);

        if (results.delete(index) && index >= promptedFrom) {
          mail.prompted = false;
        }

        onUsed(used);
      }
    },
    terminate: () => {
      if (killed || ended) {
        return;
      }

      killed = true;
      mail.ending ??= Date.now();
      mail.unsent = [];
      sendKill(0);
    },
    holdOpen: (on) => {
      held = on;
      current?.holdOpen?.(on);
    },
  };
}

/** One `[from, to)` pair of `HoldPosition.ahead`, as holds.json gives it back. */
const isStretch = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number");

/** One message of `HoldMail.unsent`, as holds.json gives it back. */
const isSentLine = (v: unknown): v is SentLine =>
  isRec(v) && typeof v.client === "string" && typeof v.n === "number" && typeof v.line === "string";

/** A holds.json value with every field a reattach needs, or nothing. */
export function asHoldRecord(raw: unknown): HoldRecord | undefined {
  if (!isRec(raw)) {
    return undefined;
  }

  // A non-null object from this plugin's own file; each field is checked before use
  const r = raw;

  if (
    typeof r.sessionId !== "string" ||
    typeof r.host !== "string" ||
    typeof r.name !== "string" ||
    typeof r.command !== "string" ||
    !Array.isArray(r.args) ||
    typeof r.cwd !== "string" ||
    !isStoredProcessSpec(r.procSpec) ||
    typeof r.offset !== "number" ||
    typeof r.startedAt !== "number"
  ) {
    return undefined;
  }

  const record: HoldRecord = {
    sessionId: r.sessionId,
    host: r.host,
    name: r.name,
    command: r.command,
    args: r.args.filter((a): a is string => typeof a === "string"),
    cwd: r.cwd,
    // Written by holdOn from a ClaudeProcessSpec; a stale shape only mis-keys a respawn.
    procSpec: r.procSpec,
    offset: r.offset,
    // Absent in a record an older plugin wrote, whose offset is all it knew.
    ahead: Array.isArray(r.ahead) ? r.ahead.filter(isStretch) : [],
    // As are these: whatever the old dsh had not delivered went with it.
    unsent: Array.isArray(r.unsent) ? r.unsent.filter(isSentLine) : [],
    prompted: r.prompted === true,
    startedAt: r.startedAt,
    owner: typeof r.owner === "string" ? r.owner : undefined,
  };

  if (typeof r.ending === "number") {
    record.ending = r.ending;
  }

  return record;
}
