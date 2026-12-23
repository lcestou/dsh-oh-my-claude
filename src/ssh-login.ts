// Relay a Claude Code login for a box to the panel. `claude auth login` under a PTY prints the
// sign-in URL and reads a pasted code when the sign-in page cannot reach it (CLI 2.1.26x: "Paste code
// here if prompted"); on a box with a browser it opens the tab itself and the approval reaches it
// over loopback, no code. Either way it writes the CLI's own credentials file on that box, so the
// terminal there and every Claude the plugin starts share one login. This box runs it under `script`
// (no ssh to lend a PTY); a box rides `ssh -tt`. The panel hands the URL to the browser, submits a
// pasted code with a carriage return (the Ink prompt submits on CR, not newline), and once the
// process exits asks the box's own `claude auth status` whether the login took. The host always
// comes from the saved ssh-box list, never a request body, so this cannot ssh to an arbitrary
// target. Tokens from the earlier `setup-token` flow still live under `ssh-tokens/` on boxes that
// logged in that way; they are read and injected until Log out forgets them, never minted again.
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { serverText } from "./locale.js";
import { shqCommand, sshArgs } from "./process.js";

/** The one `spawn` overload the login uses: piped stdio, so a fake needs only this shape. */
type SpawnFn = (
  command: string,
  args: ReadonlyArray<string>,
  options: SpawnOptions,
) => ChildProcess;

interface LoginProc {
  child: ReturnType<SpawnFn>;
  out: string;
  url?: string;
  done: boolean;
  startedAt: number;
  /** Set once the exited process has been checked against the box; answered from then on. */
  outcome?: LoginOutcome;
}

const logins = new Map<string, LoginProc>();

/** How long a started login may sit unfinished before its process is killed. */
const LOGIN_TTL_MS = 10 * 60_000;

// Claude Code 2.1.339 prints its sign-in link on claude.ai; older releases used claude.com. The
// link counts only once the character after it has arrived: output split mid-link would otherwise
// keep the cut-off half. A control character (a terminal escape) ends the link too.
// oxlint-disable-next-line no-control-regex -- the escape and bell bytes are what end a link in terminal output.
const URL_RE = /https:\/\/claude\.(?:ai|com)\/[^\s'"\u0000-\u001f]+(?=[\s'"\u0000-\u001f])/;

// A minted token is ~100 chars, so the length floor is what tells a whole token from the first few
// bytes of one: stdout arrives in chunks, and a prefix like `sk-ant-oat01-P` matches an open-ended
// pattern just as happily as the real thing. A partial that reaches the box is a year-long 401.
const TOKEN_RE = /sk-ant-oat01-[A-Za-z0-9_-]{40,}/;

/** The same shape, whole-string, for a token read back off disk. */
const TOKEN_ONLY_RE = /^sk-ant-oat01-[A-Za-z0-9_-]{40,}$/;

/** A path segment safe from a host string: lowercase alnum, other runs to one dash, bounded. */
const slug = (s: string): string =>
  s
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 64) || "x";

/** The host string that means the box this plugin runs on; its token sits beside the ssh ones. */
export const THIS_BOX = "";

/**
 * Per-box token file: `<stateDir>/ssh-tokens/<slug(host)>`, private. This box's own login is
 * `.this-box`, a name a slug can never produce, so no saved ssh box can collide with it.
 */
export function sshTokenPath(stateDir: string, host: string): string {
  return join(stateDir, "ssh-tokens", host === THIS_BOX ? ".this-box" : slug(host));
}

/** A token file's content, or undefined when there is none. Anything that is not a whole token reads
 *  as no login. The spawn env, the hold script and the panel's login badge all route through here,
 *  so a truncated file left by an older build stops being injected and stops being reported as
 *  logged in, in one place. */
function tokenIn(path: string): string | undefined {
  try {
    const t = readFileSync(path, "utf8").trim();

    return TOKEN_ONLY_RE.test(t) ? t : undefined;
  } catch {
    return undefined;
  }
}

/** Every token seen per state dir, for `knownSshTokens`. */
const seen = new Map<string, Set<string>>();

/**
 * Every box's login token this process could have handed to a Claude, for the session log's mask.
 * The files are read on the first call only: a token saved later is added when `readSshToken` hands
 * it out, and one removed since stays, because a Claude started with it may still be running.
 */
export function knownSshTokens(stateDir: string): ReadonlySet<string> {
  let known = seen.get(stateDir);

  if (known === undefined) {
    known = new Set();
    seen.set(stateDir, known);
    const dir = join(stateDir, "ssh-tokens");
    let names: Array<string> = [];

    try {
      names = readdirSync(dir);
    } catch {
      // No box was ever logged in this way.
    }

    for (const name of names) {
      const token = tokenIn(join(dir, name));

      if (token !== undefined) {
        known.add(token);
      }
    }
  }

  return known;
}

/** The stored login token for a host, or undefined if the box was never logged in from the panel. */
export function readSshToken(stateDir: string, host: string): string | undefined {
  const token = tokenIn(sshTokenPath(stateDir, host));

  if (token !== undefined && !knownSshTokens(stateDir).has(token)) {
    seen.get(stateDir)?.add(token);
  }

  return token;
}

/** Remove the host's stored SSH token. A token already gone is not an error. */
export function deleteSshToken(stateDir: string, host: string): void {
  try {
    rmSync(sshTokenPath(stateDir, host));
  } catch {
    // Already gone: nothing to remove.
  }
}

/** The last non-empty line, for a terse error without dumping the whole PTY buffer (which carries the
 * OAuth state and the minted token, neither of which we log). The token is masked rather than
 * trusted to be elsewhere in the buffer: `setup-token` can print it and then fail to exit, and that
 * line is exactly what the timeout branch reports, a live year-long token sent to the browser as
 * an error string and into whatever logged the reply. */
function lastLine(s: string): string {
  const lines = s
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  return (lines.at(-1) ?? "").replace(TOKEN_RE, "sk-ant-oat01-***");
}

/** A process to start: the binary, its argument list, and names added to its environment. */
export interface Invocation {
  command: string;
  args: Array<string>;
  env?: Record<string, string>;
}

/** The CLI opens the sign-in URL itself through the desktop's opener. The panel shows the link
 *  too; these keep a headless box from erroring on an opener with no display. */
const QUIET_OPENER = { BROWSER: "true", DISPLAY: "", WAYLAND_DISPLAY: "" };

/**
 * `claude auth login` on this box over plain pipes, no PTY. Claude Code 2.1.339 prints the sign-in
 * link and reads the pasted code from a pipe (probed 2026-12-08 with a throwaway config dir: the
 * link printed, and a wrong code was answered "That doesn't look like the full code"). Windows has
 * no `script` to lend a PTY, and Apple's `script` exits on a socket stdin, so this is the way there.
 */
export const plainLogin = (command: string): Invocation => ({
  command,
  args: ["auth", "login"],
  env: QUIET_OPENER,
});

/**
 * The command line that runs `claude auth login`. On a box it rides `ssh -tt`. On this box `script`
 * (util-linux on Linux, BSD's on macOS) lends a PTY, the invocation differing between the two;
 * Windows has no `script` and runs the CLI over plain pipes (`plainLogin`).
 */
export function loginInvocation(
  host: string,
  command = "claude",
  platform: NodeJS.Platform = process.platform,
): Invocation {
  // Wide `stty` so the sign-in URL prints on one line.
  const line = `stty cols 400 rows 60 2>/dev/null; ${shqCommand(command)} auth login`;

  if (host !== THIS_BOX) {
    return { command: "ssh", args: ["-tt", ...sshArgs(host, line)] };
  }

  if (platform === "win32") {
    return plainLogin(command);
  }

  const quiet = `BROWSER=true DISPLAY= WAYLAND_DISPLAY= ${line}`;

  return platform === "darwin"
    ? { command: "script", args: ["-q", "/dev/null", "sh", "-c", quiet] }
    : { command: "script", args: ["-qfc", quiet, "/dev/null"] };
}

/**
 * Start `claude auth login` on `host` (THIS_BOX for the local one) and resolve with the sign-in URL
 * it prints. The process is held in `logins` under `opts.key` (the host when absent) until it
 * finishes or its time to live passes; poll and submit name the same key. A prior unfinished login
 * under that key is killed first. `opts.env` replaces the process environment: an account passes
 * its CLAUDE_CONFIG_DIR, so the CLI writes the login into that dir (on macOS, into the Keychain
 * entry named after it) and not into this box's default one. On this box, a `script` that ends
 * before any link (missing, or Apple's refusing a socket stdin) is followed by one plain-pipe try.
 */
export async function startSshLogin(
  host: string,
  spawnFn: SpawnFn = spawn,
  timeoutMs = 15_000,
  command = "claude",
  ttlMs = LOGIN_TTL_MS,
  opts: { key?: string; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform } = {},
): Promise<{ url?: string; error?: string }> {
  const key = opts.key ?? host;
  const inv = loginInvocation(host, command, opts.platform);
  const first = launchLogin(key, inv, spawnFn, ttlMs, opts.env);
  const answer = await awaitLink(first, timeoutMs);

  if (answer.url || host !== THIS_BOX || inv.command !== "script" || !first.done) {
    return answer;
  }

  return awaitLink(launchLogin(key, plainLogin(command), spawnFn, ttlMs, opts.env), timeoutMs);
}

/** Spawn `inv` as the login held under `key`, killing an unfinished one there first, and collect
 *  its output; the process ends itself after `ttlMs` if nobody finishes it. */
function launchLogin(
  key: string,
  inv: Invocation,
  spawnFn: SpawnFn,
  ttlMs: number,
  env: NodeJS.ProcessEnv | undefined,
): LoginProc {
  const prev = logins.get(key);

  if (prev && !prev.done) {
    prev.child.kill();
  }

  const base = env ?? process.env;

  const child = spawnFn(inv.command, inv.args, {
    stdio: ["pipe", "pipe", "pipe"],
    env: inv.env ? { ...base, ...inv.env } : base,
  });

  const proc: LoginProc = { child, out: "", done: false, startedAt: Date.now() };
  logins.set(key, proc);

  // A login nobody finishes would otherwise hold its PTY and the CLI for the life of the server
  // (found 2026-09-13: a check that hit the start route left one running for good).
  const ttl = setTimeout(() => {
    if (!proc.done) {
      proc.child.kill();
    }
  }, ttlMs);

  ttl.unref?.();

  /** Keep the output, catch the sign-in link once it appears, and bound the buffer. */
  const onData = (chunk: Buffer) => {
    proc.out += chunk.toString();

    if (!proc.url) {
      const match = proc.out.match(URL_RE);

      if (match) {
        proc.url = match[0];
      }
    }

    // Bound the buffer: keep the tail, which holds the last status line.
    if (proc.out.length > 40_000) {
      proc.out = proc.out.slice(-16_000);
    }
  };

  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  // `close`, not `exit`: exit fires when the process ends, while stdout may still have buffered
  // chunks to deliver; the last line the error reports should be the last one printed.
  child.on("close", () => {
    proc.done = true;
  });
  child.on("error", (err) => {
    proc.done = true;
    proc.out += `\n${String(err)}`;
  });

  return proc;
}

/** The login's sign-in link once printed, or its last line (else "did not start") when it ends or
 *  `timeoutMs` passes without one. */
function awaitLink(proc: LoginProc, timeoutMs: number): Promise<{ url?: string; error?: string }> {
  return new Promise((resolve) => {
    const tick = setInterval(() => {
      if (proc.url) {
        clearInterval(tick);
        resolve({ url: proc.url });
      } else if (proc.done || Date.now() - proc.startedAt > timeoutMs) {
        clearInterval(tick);
        resolve({ error: lastLine(proc.out) || serverText("loginNotStarted") });
      }
    }, 250);
  });
}

/** Kill and forget the login held under `key`, if one is running: Remove calls it so an account
 *  taken off the list cannot still finish a login into its dir. A key with nothing held is a no-op. */
export function cancelSshLogin(key: string): void {
  const proc = logins.get(key);

  if (proc && !proc.done) {
    proc.child.kill();
  }

  logins.delete(key);
}

/** How a login ended: `done` once the box's own `claude auth status` says logged in after the
 *  process exited, or not, with the CLI's last line as the error. */
export interface LoginOutcome {
  done: boolean;
  error?: string;
}

/** A poll's answer: still running, or the outcome. */
export type LoginPoll = { pending: true } | ({ pending: false } & LoginOutcome);

/** Asks the box whether it is logged in now: the one proof a login took, run after the process
 *  exits. The routes hand in `claude auth status` on that box; tests hand in a stub. */
export type VerifyLogin = () => Promise<boolean>;

/** What a held login has come to: undefined while it runs; the verified outcome once it has exited.
 *  Verified once and kept, so a poll and a submit that both see the finished login get the same
 *  answer without asking the box twice. */
async function loginOutcome(
  proc: LoginProc,
  verify: VerifyLogin,
): Promise<LoginOutcome | undefined> {
  if (!proc.done) {
    return undefined;
  }

  if (!proc.outcome) {
    const ok = await verify().catch(() => false);
    proc.outcome = ok
      ? { done: true }
      : { done: false, error: lastLine(proc.out) || serverText("loginNotCompleted") };
  }

  return proc.outcome;
}

/**
 * Whether the held login has finished by itself. On a box with a browser the approval reaches the
 * CLI over loopback and it exits with no code pasted, so the panel cannot wait on a paste that never
 * comes: it asks this every few seconds after showing the link.
 */
export async function pollSshLogin(host: string, verify: VerifyLogin): Promise<LoginPoll> {
  const proc = logins.get(host);

  if (!proc) {
    return { pending: false, done: false, error: serverText("loginNotRunning") };
  }

  const out = await loginOutcome(proc, verify);

  return out ? { pending: false, ...out } : { pending: true };
}

/**
 * Write the pasted code to the held login process, submit it with a carriage return, and wait for
 * the process to finish; then the box says whether the login took. A login that exits without one
 * reads honestly as an error rather than claiming success. A login that already finished on its
 * own answers with its outcome: the code was never needed.
 */
export function submitSshLoginCode(
  host: string,
  code: string,
  verify: VerifyLogin,
  timeoutMs = 30_000,
): Promise<LoginOutcome> {
  const proc = logins.get(host);

  if (!proc) {
    return Promise.resolve({ done: false, error: serverText("loginNotRunning") });
  }

  // A newline in the code would submit early / inject a second line.
  if (/[\r\n]/.test(code) || code.length > 512) {
    return Promise.resolve({ done: false, error: serverText("loginBadCode") });
  }

  return (async () => {
    const early = await loginOutcome(proc, verify);

    if (early) {
      return early;
    }

    // Type the code, then submit with CR, because the Ink prompt ignores a bare newline.
    proc.child.stdin?.write(code.trim());
    setTimeout(() => proc.child.stdin?.write("\r"), 500);
    const submittedAt = Date.now();

    for (;;) {
      await sleep(250);
      const out = await loginOutcome(proc, verify);

      if (out) {
        return out;
      }

      if (Date.now() - submittedAt > timeoutMs) {
        proc.child.kill();

        return { done: false, error: lastLine(proc.out) || serverText("loginNotCompleted") };
      }
    }
  })();
}
