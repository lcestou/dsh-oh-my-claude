// Offline self-check: DSH_OMC_STATE_DIR=$(mktemp -d /tmp/omc-test.XXXXXX) bun src/adapter/notify-choices.test.ts.
// Which notices go out (per-event switches, a box that only ever had `notifyOn`), the opt-in
// detail line, the push endpoint allowlist, and the webhook's redirect rule.
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { deliver, lastLine, maskedDetail, Notifier, noteFor, questionOf } from "./notify.js";
import type { Note, NotifyRequest } from "./notify.js";
import { addDevice, validateDevice, writeNotifyConfig } from "../notify-store.js";
import {
  DETAIL_KEY,
  eventWanted,
  isPrivateHost,
  NOTIFY_EVENTS,
  skipKey,
  webhookInClear,
} from "../notify-events.js";

const quiet = () => {};

/** Poll `cond` every 5 ms for up to 2 s; a fixed sleep flakes under a loaded suite. */
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !cond(); i++) {
    await sleep(5);
  }
}

/** A delay-0 notifier over `hints` whose sends land in the returned array. */
function rig(hints: Record<string, boolean | number>) {
  const sent: Array<Note> = [];

  const n = new Notifier({
    dir: "/nonexistent",
    hints: async () => hints,
    send: async (_dir, note) => {
      sent.push(note);

      return { webhook: "none", sent: 0, failed: 0, removed: 0 };
    },
  });

  return { n, sent };
}

/** A request for session `id` with `event`, carrying a detail line. */
const req = (id: string, event: NotifyRequest["event"]): NotifyRequest => ({
  sessionId: id,
  event,
  tool: event === "approval" ? "Bash" : undefined,
  detail: () => "Which branch should I use?",
  still: () => true,
  title: () => "Fix the build",
  cwd: () => undefined,
  isChild: async () => false,
  log: quiet,
});

// A box set up before the per-event choice existed: only `notifyOn`. Every event still sends.
{
  const { n, sent } = rig({ notifyOn: true, notifyDelayMs: 0 });

  for (const e of NOTIFY_EVENTS) {
    n.schedule(req(`old-${e}`, e));
  }

  await until(() => sent.length === NOTIFY_EVENTS.length);
  assert.deepEqual(
    sent.map((s) => s.event).toSorted(),
    [...NOTIFY_EVENTS].toSorted(),
    "no per-event keys stored: every event sends, as before",
  );
  assert.ok(
    sent.every((s) => s.detail === undefined),
    "detail is off by default: no question or reply text leaves the box",
  );
}

// Finished and failed switched off: only the prompts that wait on the person go out.
{
  const { n, sent } = rig({
    notifyOn: true,
    notifyDelayMs: 0,
    [skipKey("finished")]: true,
    [skipKey("failed")]: true,
  });

  for (const e of NOTIFY_EVENTS) {
    n.schedule(req(`pick-${e}`, e));
  }

  await until(() => sent.length >= 3);
  await sleep(30);
  assert.deepEqual(
    sent.map((s) => s.event).toSorted(),
    ["approval", "plan", "question"],
    "a skipped event sends nothing; the rest still send",
  );
}

// An event switched off after it was armed is not sent: the hints are read again at send time.
{
  const hints: Record<string, boolean | number> = { notifyOn: true, notifyDelayMs: 0 };
  const { n, sent } = rig(hints);
  hints[skipKey("question")] = true;
  n.schedule(req("late", "question"));
  await sleep(50);
  assert.equal(sent.length, 0, "skip read at send time stops a pending notice");
}

// Detail on: the question text rides along, trimmed to one line.
{
  const { n, sent } = rig({ notifyOn: true, notifyDelayMs: 0, [DETAIL_KEY]: true });
  n.schedule({ ...req("d", "question"), detail: () => "  Which branch\nshould I use?  " });
  await until(() => sent.length > 0);
  assert.equal(sent[0]?.detail, "Which branch should I use?", "detail is one line");
}

{
  assert.equal(skipKey("finished"), "notifySkipFinished");
  assert.equal(eventWanted({}, "failed"), true, "absent key: wanted");
  assert.equal(eventWanted({ notifySkipFailed: 1 }, "failed"), true, "non-boolean: wanted");
  assert.equal(eventWanted({ notifySkipFailed: true }, "failed"), false);
  assert.equal(noteFor("failed", "s", "T").message, "Claude's turn ended with an error.");
  assert.equal(noteFor("question", "s", "T", undefined, "x".repeat(500)).detail?.length, 200);
}

{
  assert.equal(
    lastLine("Done.\n\n- Tests pass.\n"),
    "Tests pass.",
    "last non-blank line, list mark off",
  );
  assert.equal(lastLine("Run:\n```sh\nbun test\n```"), "bun test", "fence marks skipped");
  assert.equal(lastLine("Run:\n~~~sh\nbun test\n~~~"), "bun test", "tilde fences skipped too");
  assert.equal(lastLine(undefined), undefined);
  assert.equal(lastLine("\n  \n"), undefined);
  assert.equal(questionOf({ questions: [{ question: "Which?", options: [] }] }), "Which?");
  assert.equal(questionOf({ questions: "nope" }), undefined, "another shape reads as none");
}

// The push endpoint allowlist: exact push-service hosts, default port, no userinfo.
{
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const keys = { p256dh: ua.getPublicKey().toString("base64url"), auth: "AAAAAAAAAAAAAAAAAAAAAA" };
  const ok = (endpoint: string) => validateDevice({ endpoint, keys }) !== null;

  for (const real of [
    "https://fcm.googleapis.com/fcm/send/abc:APA91b",
    "https://fcm.googleapis.com/wp/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAAA",
    "https://updates.push.services.mozilla.com/wpush/v1/gAAAAA",
    "https://web.push.apple.com/QGxxxx",
    "https://wns2-bl2p.notify.windows.com/w/?token=BQYAAAB",
    "https://fcm.googleapis.com:443/fcm/send/x",
  ]) {
    assert.ok(ok(real), `a real browser endpoint is accepted: ${real}`);
  }

  for (const bad of [
    // The 2026-12-01 audit's probe cases.
    "https://storage.googleapis.com/attacker-bucket/x",
    "https://fcm.googleapis.com:8443/x",
    "https://user:pw@fcm.googleapis.com/x",
    "https://evil.mozilla.com.attacker.net/x",
    // Hosts the old suffix list let through.
    "https://www.googleapis.com/fcm/send/x",
    "https://attacker.mozilla.com/wpush/v2/x",
    // Right host, path outside the push API.
    "https://fcm.googleapis.com/v1/projects/x/messages:send",
    "https://updates.push.services.mozilla.com/admin",
    "https://wns2-bl2p.notify.windows.com/other",
    "https://web.push.apple.com:8443/x",
    "http://fcm.googleapis.com/fcm/send/x",
  ]) {
    assert.ok(!ok(bad), `refused: ${bad}`);
  }
}

// The webhook never follows a redirect to another host; a same-host hop (http to https) is taken.
{
  const dir = await mkdtemp(join(tmpdir(), "omc-notify-hook-"));
  const seen: Array<string> = [];

  /** A stand-in fetch: `/away` redirects off the host, `/up` redirects to its https twin. */
  const fake: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : new Request(input).url;
    seen.push(`${url} ${init?.redirect ?? "follow"}`);

    if (url.endsWith("/away")) {
      return new Response(null, {
        status: 302,
        headers: { location: "https://elsewhere.example/x" },
      });
    }

    if (url === "https://hook.example/down") {
      return new Response(null, { status: 302, headers: { location: "http://hook.example/down" } });
    }

    if (url === "http://hook.example/up") {
      return new Response(null, { status: 308, headers: { location: "https://hook.example/up" } });
    }

    if (url === "https://hook.example/port") {
      return new Response(null, {
        status: 307,
        headers: { location: "https://hook.example:9999/x" },
      });
    }

    if (url === "https://hook.example/explicit") {
      return new Response(null, {
        status: 307,
        headers: { location: "https://hook.example:443/ok" },
      });
    }

    return new Response(null, { status: 200 });
  };

  const note: Note = { event: "finished", session: "s", title: "T", message: "M" };
  await writeNotifyConfig(dir, { webhookUrl: "https://hook.example/away", openUrl: null });
  const away = await deliver(dir, note, quiet, fake);
  assert.equal(away.webhook, "HTTP 302", "a redirect to another host is not followed");
  assert.ok(!seen.some((s) => s.startsWith("https://elsewhere.example")), "nothing sent there");
  assert.ok(
    seen.every((s) => s.endsWith(" manual")),
    "fetch never follows on its own",
  );

  await writeNotifyConfig(dir, { webhookUrl: "http://hook.example/up", openUrl: null });
  const up = await deliver(dir, note, quiet, fake);
  assert.equal(up.webhook, "ok", "a same-host upgrade to https is followed");

  await writeNotifyConfig(dir, { webhookUrl: "https://hook.example/down", openUrl: null });
  seen.length = 0;
  const down = await deliver(dir, note, quiet, fake);
  assert.equal(down.webhook, "HTTP 302", "an https webhook is never followed down to http");
  assert.ok(!seen.some((s) => s.startsWith("http://")), "nothing sent in clear");

  // Another port on the same hostname is another service: not followed.
  await writeNotifyConfig(dir, { webhookUrl: "https://hook.example/port", openUrl: null });
  seen.length = 0;
  const port = await deliver(dir, note, quiet, fake);
  assert.equal(port.webhook, "HTTP 307", "a redirect to another port is not followed");
  assert.ok(!seen.some((s) => s.includes(":9999")), "nothing sent to the other port");

  // The default port written out is the same host.
  await writeNotifyConfig(dir, { webhookUrl: "https://hook.example/explicit", openUrl: null });
  const explicit = await deliver(dir, note, quiet, fake);
  assert.equal(explicit.webhook, "ok", "https://host:443 is the saved host");
}

// `https://user:password@host/topic` is how a password-protected ntfy is often written. fetch refuses
// such an address and quotes it, password included, so the pair travels as a header instead.
{
  const dir = await mkdtemp(join(tmpdir(), "omc-notify-basic-"));
  const seen: Array<string> = [];

  /** A stand-in fetch: the first address answers with a move on its own host, the second takes it. */
  const fake: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : new Request(input).url;
    seen.push(`${url} ${new Headers(init?.headers).get("authorization")}`);

    return seen.length === 1
      ? new Response(null, { status: 307, headers: { location: "/moved" } })
      : new Response(null, { status: 200 });
  };

  const note: Note = { event: "finished", session: "s", title: "T", message: "M" };
  await writeNotifyConfig(dir, { webhookUrl: "https://me:p%40ss@hook.example/t", openUrl: null });
  const sent = await deliver(dir, note, () => {}, fake);
  const basic = `Basic ${Buffer.from("me:p@ss").toString("base64")}`;
  assert.equal(sent.webhook, "ok");
  assert.deepEqual(seen, [
    `https://hook.example/t ${basic}`,
    `https://hook.example/moved ${basic}`,
  ]);

  // A bare `%` is a password people really have; it is no escape, so it goes out as written.
  await writeNotifyConfig(dir, {
    webhookUrl: "https://m%C3%A9:100%pw@hook.example/t",
    openUrl: null,
  });
  assert.equal((await deliver(dir, note, () => {}, fake)).webhook, "ok");
  assert.equal(
    seen.at(-1),
    `https://hook.example/t Basic ${Buffer.from("mé:100%pw").toString("base64")}`,
  );
}

// What leaves the box has tokens masked, whatever `redactSecrets` says: the title and the detail
// both reach the webhook's `title`, `message` and `detail` and the push body.
{
  const dir = await mkdtemp(join(tmpdir(), "omc-notify-mask-"));
  await writeNotifyConfig(dir, { webhookUrl: "https://hook.example/m", openUrl: null });
  let sent = "";

  /** A stand-in fetch that keeps the webhook body. */
  const fake: typeof fetch = async (_input, init) => {
    sent = typeof init?.body === "string" ? init.body : "";

    return new Response(null, { status: 200 });
  };

  const gh = `ghp_${"a".repeat(36)}`;
  const npm = `npm_${"b".repeat(36)}`;

  const note = noteFor(
    "question",
    "s",
    `Use ${gh} please`,
    undefined,
    `Set NPM_TOKEN=${npm} and AWS AKIAABCDEFGHIJKLMNOP`,
  );

  await deliver(dir, note, quiet, fake);
  assert.ok(!sent.includes(gh), "a GitHub token in the title does not leave the box");
  assert.ok(!sent.includes(npm), "an npm token in the detail does not leave the box");
  assert.ok(!sent.includes("AKIAABCDEFGHIJKLMNOP"), "an AWS key id does not leave the box");
  assert.match(JSON.parse(sent).detail, /<token>/);
}

// The workspace folder joins the title; never the full path.
{
  // A token-shaped folder name is masked like the title.
  const gh = `ghp_${"a".repeat(36)}`;
  assert.ok(!noteFor("finished", "s", "T", undefined, undefined, `/w/${gh}`).title.includes(gh));

  // Only the start of a long reply is masked, since 200 characters of it are shown. A secret that
  // straddles that point goes whole, also when a masked key before it moves it into the 200.
  const key = `-----BEGIN PRIVATE KEY-----${"A".repeat(3950)}-----END PRIVATE KEY-----`;
  const jwt = `eyJ${"a".repeat(60)}.eyJ${"b".repeat(60)}.${"c".repeat(60)}`;
  assert.equal(
    noteFor("question", "s", "T", undefined, `${key} then ${jwt} end`).detail,
    "<private key> then",
  );
  assert.equal(noteFor("question", "s", "T", undefined, "。".repeat(9000)).detail?.length, 200);

  // Cuts fall between code points, never inside a surrogate pair.
  const emoji = "😀".repeat(300);
  assert.ok(
    !/[\uD800-\uDBFF]$/.test(noteFor("question", "s", `x${emoji}`, undefined, emoji).title),
  );
  assert.ok(
    !/[\uD800-\uDBFF]$/.test(noteFor("question", "s", "T", undefined, `x${emoji}`).detail ?? ""),
  );

  const n = noteFor("finished", "s", "Fix tests", undefined, undefined, "/home/al/Projects/shop");
  assert.equal(n.title, "Fix tests · shop");
  assert.equal(
    noteFor("finished", "s", undefined, undefined, undefined, String.raw`C:\w\shop`).title,
    "Claude Code session · shop",
  );
  assert.equal(
    noteFor("finished", "s", "Fix tests", undefined, undefined, undefined).title,
    "Fix tests",
  );
  assert.equal(
    noteFor("finished", "s", "x".repeat(500), undefined, undefined, "/a/shop").title.length,
    120,
  );
  assert.ok(
    noteFor("finished", "s", "x".repeat(500), undefined, undefined, "/a/shop").title.endsWith(
      " · shop",
    ),
  );
}

{
  for (const h of ["localhost", "127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.5", "[::1]"]) {
    assert.ok(isPrivateHost(h), `private: ${h}`);
  }

  for (const h of ["homeassistant.local", "100.101.1.2", "fd12:3456::1", "nas.lan"]) {
    assert.ok(isPrivateHost(h), `private: ${h}`);
  }

  for (const h of ["ntfy.sh", "8.8.8.8", "172.32.0.1", "100.128.0.1", "example.com"]) {
    assert.ok(!isPrivateHost(h), `public: ${h}`);
  }

  assert.equal(webhookInClear("http://ntfy.sh/topic"), true, "plain http to the internet warns");
  assert.equal(webhookInClear("https://ntfy.sh/topic"), false);
  assert.equal(webhookInClear("http://192.168.1.10:8123/api/webhook/x"), false, "LAN http is fine");
  assert.equal(webhookInClear("not a url"), false);
}

// A device saved under the old suffix list is skipped at send time; a real FCM one still gets it.
{
  const dir = await mkdtemp(join(tmpdir(), "omc-notify-stale-"));
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const p256dh = ua.getPublicKey().toString("base64url");
  const auth = "AAAAAAAAAAAAAAAAAAAAAA";
  // addDevice stores what it is given; the row stands in for one validated before the list tightened.
  await addDevice(dir, {
    endpoint: "https://storage.googleapis.com/bucket/x",
    p256dh,
    auth,
    added: 1,
  });
  await addDevice(dir, {
    endpoint: "https://fcm.googleapis.com/fcm/send/ok",
    p256dh,
    auth,
    added: 2,
  });
  const hit: Array<string> = [];
  const logged: Array<string> = [];

  /** A stand-in fetch that records each URL and answers 201. */
  const fake: typeof fetch = async (input) => {
    hit.push(typeof input === "string" ? input : new Request(input).url);

    return new Response(null, { status: 201 });
  };

  const note: Note = { event: "finished", session: "s", title: "T", message: "M" };
  const report = await deliver(dir, note, (_l, m) => logged.push(m), fake);
  assert.deepEqual(hit, ["https://fcm.googleapis.com/fcm/send/ok"], "off-list device gets nothing");
  assert.equal(report.sent, 1);
  assert.equal(report.failed, 1, "the skipped row counts as failed");
  assert.ok(
    logged.some((m) => m.includes("storage.googleapis.com")),
    "the skip is logged",
  );
}

// Detail passes the secret mask when masking is on, a question as much as a reply.
{
  const mask = (x: string) => x.replaceAll("hunter2", "***");
  const question = () => "Use password hunter2?";

  assert.equal(maskedDetail(question, mask)?.(), "Use password ***?");
  assert.equal(maskedDetail(question, undefined)?.(), "Use password hunter2?");
  assert.equal(maskedDetail(undefined, mask), undefined);
  assert.equal(maskedDetail(() => undefined, mask)?.(), undefined);
}

console.log("notify-choices: ok");
