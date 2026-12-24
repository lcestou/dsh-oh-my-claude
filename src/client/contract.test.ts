// Offline self-check: bun src/client/contract.test.ts. No DOM, no server.
import assert from "node:assert/strict";
import {
  checkContract,
  contractMisses,
  contractSummary,
  DSH_CONTRACT,
  TURN_STATUS_SELECTOR,
} from "./contract.js";
import type { ContractDocument, ContractProbe } from "./contract.js";
import { RING_ARC } from "./shared.js";

/** A stand-in document: every selector answers the count this map gives it. */
const docOf = (counts: Record<string, number>): ContractDocument => ({
  querySelectorAll: (sel: string) => ({ length: counts[sel] ?? 0 }),
});

const probes: Array<ContractProbe> = [
  {
    id: "always-one",
    breaks: "a",
    scope: "always",
    kind: "role",
    selector: "#a",
    detects: "exact",
  },
  {
    id: "chat-one",
    breaks: "b",
    scope: "conversation",
    kind: "class",
    selector: "#b",
    detects: "exact",
  },
];

// Everything present: nothing missing, and the summary counts only what it checked.
{
  const r = checkContract(docOf({ "#a": 1, "#b": 3 }), probes);
  assert.deepEqual(contractMisses(r), []);
  assert.equal(contractSummary(r), "dsh hooks: 2 of 2 found");
}

// A conversation probe that finds nothing while another finds plenty is the failure this exists
// to catch: the page is rendering a conversation, so a zero is a real miss and not an empty page.
{
  const two = [
    ...probes,
    {
      id: "chat-two",
      breaks: "c",
      scope: "conversation",
      kind: "class",
      selector: "#c",
      detects: "exact",
    } as ContractProbe,
  ];

  const r = checkContract(docOf({ "#a": 1, "#c": 9 }), two);
  assert.deepEqual(
    contractMisses(r).map((m) => m.id),
    ["chat-one"],
  );
  assert.equal(contractSummary(r), "dsh hooks: 1 of 3 missing");
}

// No conversation content at all: the conversation probes calibrate each other and all skip,
// rather than every one of them reporting a breakage on a screen that simply has no chat on it.
{
  const r = checkContract(docOf({ "#a": 1 }), probes);
  assert.deepEqual(contractMisses(r), [], "a skipped probe is never a miss");
  assert.equal(r.find((x) => x.id === "chat-one")?.skipped, true);
  assert.equal(contractSummary(r), "dsh hooks: 1 of 1 found, 1 not on screen");
}

// The ring is conversation-scoped, so on a blank session it calibrates with the other conversation
// probes: none of them finds anything, so they all skip and the ring is not reported missing even
// though its selector matched zero nodes. The composer is still present on a blank session (that is
// how the first message is typed) with its Send button, so those two always-scoped probes are found and
// keep the tally from being empty. Selectors are looked up from the shipped list,
// not retyped.
{
  const composer = DSH_CONTRACT.find((p) => p.id === "composer-input")!;
  const blank = Object.fromEntries(DSH_CONTRACT.map((p) => [p.selector, 0]));
  const send = DSH_CONTRACT.find((p) => p.id === "send-button")!;
  blank[composer.selector] = 1;
  blank[send.selector] = 1;
  const r = checkContract(docOf(blank), DSH_CONTRACT);
  assert.equal(
    r.find((x) => x.id === "ring-button")?.skipped,
    true,
    "the ring skips on a blank session, it does not fail",
  );
  assert.deepEqual(
    contractMisses(r),
    [],
    "no conversation probe finds anything, so there is no miss to report",
  );
}

// With a finished turn on screen the ring is checked, so a zero beside it is a real miss. Every
// other probe and everything they wait on finds something and only the ring finds nothing: it is
// the sole miss, exactly as a live break would read.
{
  const ring = DSH_CONTRACT.find((p) => p.id === "ring-button")!;

  const counts = Object.fromEntries(
    DSH_CONTRACT.flatMap((p) => [p.selector, ...(p.needs ? [p.needs] : [])]).map((s) => [s, 1]),
  );

  counts[ring.selector] = 0;
  const r = checkContract(docOf(counts), DSH_CONTRACT);

  assert.deepEqual(
    contractMisses(r).map((m) => m.id),
    ["ring-button"],
    "with a conversation on screen the ring is checked and a zero is a real miss",
  );
}

// A probe with `needs` runs only once that selector matches: skipped while it does not, a real
// miss once it does and the probe's own selector finds nothing. It never vouches for the
// conversation either, since it counts zero on most pages that show one.
{
  const waiting: ContractProbe = {
    id: "waits",
    breaks: "w",
    scope: "conversation",
    kind: "data",
    selector: "#w",
    needs: "#running",
    detects: "exact",
  };

  const idle = checkContract(docOf({ "#a": 1, "#b": 1 }), [...probes, waiting]);
  assert.equal(idle.find((x) => x.id === "waits")?.skipped, true, "skipped until its need is met");
  assert.deepEqual(contractMisses(idle), []);

  const running = checkContract(docOf({ "#a": 1, "#b": 1, "#running": 1 }), [...probes, waiting]);
  assert.deepEqual(
    contractMisses(running).map((m) => m.id),
    ["waits"],
    "with its need met, a zero is a miss",
  );

  const alone = checkContract(docOf({ "#w": 2, "#running": 1 }), [probes[1]!, waiting]);
  assert.equal(
    alone.find((x) => x.id === "chat-one")?.skipped,
    true,
    "a probe with `needs` does not vouch for the conversation",
  );
}

// The running marks and the to-bottom slot are drawn only in some state, so each says what it
// waits on; and the running marks match on dsh's attributes, never its element type or hashed
// class, which is what broke them when alpha.4 swapped the svg for a span and the dot for a glow.
{
  for (const id of ["running-row", "running-panel-subagent", "panel-glow", "to-bottom-slot"]) {
    const probe = DSH_CONTRACT.find((p) => p.id === id);
    assert.ok(probe?.needs, `${id} names what it waits on`);
    assert.notEqual(probe.needs, probe.selector, `${id} does not wait on its own selector`);
  }

  for (const id of ["running-row", "running-panel-subagent", "panel-glow"]) {
    const sel = DSH_CONTRACT.find((p) => p.id === id)!.selector;
    assert.ok(!/class\*=|\bsvg\b|_spinner|_glow/.test(sel), `${id} matches on attributes: ${sel}`);
  }
}

// A Claude session that waits for an answer: dsh draws its warning dot in place of the running
// glyph, and Diagnostics counted that as a hook dsh had moved.
{
  const page = docOf({
    '[role="treeitem"][data-omc-claude]': 1,
    '[role="treeitem"][data-omc-claude] [data-state="warning"]': 1,
  });

  const row = checkContract(page).find((r) => r.id === "running-row");
  assert.equal(row?.skipped, true, "a row waiting for an answer owes no running glyph");
}

// A session in its first turn: dsh has drawn the prompt, its anchor and the running status line,
// and none of the prose, ring, cost stat or closing row a finished turn leaves. Measured live on
// dsh 0.2.3-alpha.3 and alpha.4 (2026-12-08), where those five read as missing before they waited
// on a finished turn. Nothing is a miss.
{
  const by = (id: string) => DSH_CONTRACT.find((p) => p.id === id)!.selector;

  const r = checkContract(
    docOf({
      [by("composer-input")]: 1,
      [by("send-button")]: 1,
      [by("turn-status")]: 1,
      [by("chat-anchor-key")]: 3,
      [by("text-interaction-surface")]: 1,
    }),
    DSH_CONTRACT,
  );

  assert.deepEqual(contractMisses(r), [], "a first turn in progress is not a broken page");

  // Later in that turn the cost stat and the ring appear; the closing row is still not due.
  const later = checkContract(
    docOf({
      [by("composer-input")]: 1,
      [by("send-button")]: 1,
      [by("turn-status")]: 1,
      [by("chat-anchor-key")]: 3,
      [by("text-interaction-surface")]: 1,
      [by("composer-stat")]: 2,
      [by("ring-button")]: 1,
    }),
    DSH_CONTRACT,
  );

  assert.deepEqual(
    contractMisses(later),
    [],
    "the cost stat mid first turn asks for no closing row",
  );
  assert.equal(r.find((x) => x.id === "chat-anchor-key")?.skipped, false, "still checked");
}

// The closing-row probe waits on the sent prompt's anchor key by substring. Keys read off a live dsh
// 0.2.3-alpha.4 page (2026-12-08) put the turn number first, then the kind: only the prompt's own
// keys carry `:input-message`, and they do.
{
  const needs = DSH_CONTRACT.find((p) => p.id === "turn-process")?.needs ?? "";
  const needle = /data-chat-anchor-key\*="([^"]+)"/.exec(needs)?.[1] ?? "";

  const live = [
    "13:input-messagebb37be2c-ad1b-4dd4-b440-647e5a46e33e",
    'group:["process","13:input-message56783647-5fbd-40ad-872c-5b1b46e0f407",null]',
    "12:turn-process1",
    "14:assistant-step1:1",
    "9:turn-tail1",
  ];

  assert.equal(needle, ":input-message", "the probe waits on the prompt's anchor key");
  assert.deepEqual(
    live.filter((k) => k.includes(needle)),
    live.slice(0, 2),
    "which only the prompt's keys carry",
  );
}

// A screen where nothing can be checked says so rather than claiming everything is well.
{
  const r = checkContract(docOf({}), [probes[1]!]);
  assert.equal(contractSummary(r), "dsh hooks: nothing to check on this screen");
}

// An always-scoped probe is never calibrated away: it is missing whatever else the page holds.
{
  const r = checkContract(docOf({ "#b": 4 }), probes);
  assert.deepEqual(
    contractMisses(r).map((m) => m.id),
    ["always-one"],
  );
}

// The shipped list: every entry is distinct, and every selector is one the plugin really uses.
{
  const ids = DSH_CONTRACT.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique so a report can be diffed");

  for (const p of DSH_CONTRACT) {
    assert.ok(p.selector.length > 0, `${p.id} has a selector`);
    assert.ok(p.breaks.length > 0, `${p.id} says what breaks`);
  }
}

// A loose selector cannot tell the right node from any node, which is how every past dsh break
// went: the thing kept its name and moved. Every probe that claims `exact` must therefore use the
// selector its feature uses, and the ring is the one that was wrong: `button[aria-haspopup]`
// matched 28 nodes on a live page against 1 for the arc.
{
  const ring = DSH_CONTRACT.find((p) => p.id === "ring-button");
  assert.ok(ring, "the ring probe is in the list");
  assert.ok(
    ring.selector.includes("circle"),
    "the ring probe names the arc, not merely a button that opens a dialog",
  );
  // dsh's subagent button opens a dialog too, and while a subagent runs its activity dot nests two
  // circles in a span. Only circles directly in the button's own svg are the ring (2026-11-16).
  assert.equal(ring.selector, RING_ARC, "the probe checks the selector the reader uses");
  assert.ok(
    RING_ARC.endsWith("> svg > circle + circle[stroke-dasharray]"),
    "the arc sits directly in the button's svg and carries the meter's dash array",
  );

  for (const probe of DSH_CONTRACT) {
    assert.ok(
      probe.detects === "exact" || probe.detects === "presence",
      `${probe.id} says what a green answer is worth`,
    );
  }
}

// The turn-status writer claims a polite status region only inside the conversation: another
// plugin's status label (a sidebar tab) has the same two attributes and must keep its own look.
{
  assert.ok(
    TURN_STATUS_SELECTOR.startsWith("[data-chat-flow] "),
    "the turn-status selector is scoped to the conversation",
  );
  const turn = DSH_CONTRACT.find((p) => p.id === "turn-status");
  assert.ok(turn, "the turn-status probe is in the list");
  assert.equal(turn.selector, TURN_STATUS_SELECTOR, "the probe watches what the writer claims");
}

// Each of these gone while what it hangs on is still drawn is named; on a page that has not drawn
// that yet it is not. Counts read off a scratch dsh 0.3.0-rc.4 (2026-12-22): a finished turn with a
// shell block, and the same session mid first turn.
{
  const added: Record<string, number> = {
    "send-button": 1,
    "code-banner": 1,
    "chat-row-kind": 7,
    "chat-row-key": 8,
    "turn-clock": 1,
    "conversation-frame": 1,
  };

  const page: Record<string, number> = {};

  for (const probe of DSH_CONTRACT) {
    page[probe.selector] = added[probe.id] ?? 1;

    if (probe.needs !== undefined) {
      page[probe.needs] = 1;
    }
  }

  assert.deepEqual(contractMisses(checkContract(docOf(page))), []);

  for (const id of Object.keys(added)) {
    const probe = DSH_CONTRACT.find((p) => p.id === id);
    assert.ok(probe?.needs, `${id} waits for what it hangs on`);
    assert.deepEqual(
      contractMisses(checkContract(docOf({ ...page, [probe.selector]: 0 }))).map((r) => r.id),
      [id],
    );
    assert.deepEqual(
      contractMisses(
        checkContract(docOf({ ...page, [probe.selector]: 0, [probe.needs]: 0 })),
      ).filter((r) => r.id === id),
      [],
    );
  }
}

console.log("contract ok");
