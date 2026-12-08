// Dev-only check: the computed colours the Claude look paints, dark and light, as JSON on stdout.
// Run it on `main` before a theme change and again after; the two documents must agree in RGB
// (alpha within 0.01) with no hints set. Point PLAYWRIGHT_ROOT at any project with Playwright
// installed; arg 1 is the dsh launch token, arg 2 (or PW_WORKSPACE) the workspace row to expand.
import { dshUrl, launch } from "./pw.js";

const token = process.argv[2];
const wsName = process.argv[3] ?? process.env.PW_WORKSPACE ?? "oh-my-claude";
const b = await launch();

type Reads = Record<string, string>;

/** Read the computed colours the Claude look paints for one color scheme, dark or light, and return
 *  them as JSON so a theme change can be diffed before and after.
 */
async function readScheme(colorScheme: "dark" | "light"): Promise<Reads> {
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, colorScheme });
  const p = await ctx.newPage();
  // `load`, not `networkidle`: two event streams stay open on a fresh dsh and idle never comes.
  await p.goto(dshUrl(token), { waitUntil: "load" });
  await p.waitForTimeout(2500);

  // Expand the workspace (collapsed in a fresh profile), then open its first session row.
  const ws = p
    .locator('[role="treeitem"]')
    .filter({ hasText: new RegExp(`^${wsName}$`) })
    .first();

  if (await ws.count()) {
    await ws.click({ force: true });
    await p.waitForTimeout(1200);
  }

  const rows = p.locator('[role="treeitem"]');
  const n = await rows.count();

  for (let i = 0; i < n; i++) {
    const t = (await rows.nth(i).innerText()).trim();

    if (t !== wsName && t !== "") {
      await rows.nth(i).click({ force: true });
      break;
    }
  }

  await p.waitForTimeout(3000);

  const inChat = await p.evaluate(() => {
    const body = document.body;

    if (!body.hasAttribute("data-omc-claude")) {
      return { claude: "no" };
    }

    // Probes: the sheet's markdown rules match `[class*="_markdown"]`, so a synthetic host takes
    // them without needing a message that happens to contain a link, a quote and a rule.
    const host = document.createElement("div");
    host.className = "omc_markdown_probe";
    host.setAttribute("data-omc-theme-probe", "");
    // The quote chip twice, on the two wrappers dsh gives it: a sent bubble's text node, and the
    // composer's decorator. Synthetic, so the read does not need a quote to have been sent.
    host.innerHTML =
      '<a href="#">l</a><blockquote>q</blockquote><hr><input type="checkbox">' +
      '<div data-message-bubble><span data-slot="conversation.user.text.node"><span data-quote-preview>q</span></span></div>' +
      "<div data-composer-input><span data-composer-quote><span data-quote-preview>q</span></span></div>";
    body.append(host);
    const missing = "missing";

    const css = (el: Element | null, prop: string) =>
      el ? getComputedStyle(el).getPropertyValue(prop).trim() : missing;

    const status = document.querySelector('[role="status"][aria-live="polite"]');
    const tab = document.querySelector('[role="tablist"] > [role="tab"][aria-selected="true"]');
    // dsh's send button: the primary button whose ancestry holds the composer box. Found the way
    // the plugin finds it, not by the plugin's own mark, which is gone in the off state.
    const box = document.querySelector("[contenteditable]");

    const send =
      Array.from(document.querySelectorAll<HTMLElement>('button[class*="_primary"]')).find((el) => {
        for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
          if (box && a.contains(box)) {
            return true;
          }
        }

        return false;
      }) ?? null;

    const out = {
      claude: "yes",
      linkColor: css(host.querySelector("a"), "color"),
      linkUnderline: css(host.querySelector("a"), "text-decoration-color"),
      quoteBar: css(host.querySelector("blockquote"), "border-left-color"),
      ruleBg: css(host.querySelector("hr"), "background-color"),
      checkboxAccent: css(host.querySelector("input"), "accent-color"),
      quoteChipColor: css(
        host.querySelector("[data-message-bubble] [data-quote-preview]"),
        "color",
      ),
      composerQuoteColor: css(
        host.querySelector("[data-composer-quote] [data-quote-preview]"),
        "color",
      ),
      statusRowBg: css(status, "background-image"),
      viewTabColor: css(tab, "color"),
      sendFill: css(send, "background-color"),
      // StateDot's running glyph: an svg on dsh 0.2.3-alpha.3, a span on alpha.4; the pair is on both.
      ongoingDot: css(
        document.querySelector('[data-state="ongoing"][aria-hidden="true"]'),
        "color",
      ),
    };

    host.remove();

    return out;
  });

  const reads: Reads = {};
  Object.assign(reads, inChat);
  // The panel: open it from the composer button and read its surface and the spark's fill.
  const spark = p.locator('button[aria-label="Oh My Claude"]').first();

  if (await spark.count()) {
    await spark.click({ force: true });
    await p.waitForTimeout(800);
    Object.assign(
      reads,
      await p.evaluate(() => {
        const missing = "missing";

        const css = (el: Element | null, prop: string) =>
          el ? getComputedStyle(el).getPropertyValue(prop).trim() : missing;

        const panel = document.querySelector("[data-omc-panel]");
        const btn = document.querySelector('button[aria-label="Oh My Claude"]');
        const tabOn = panel?.querySelector('[role="tab"][aria-selected="true"]') ?? null;

        return {
          panelBg: css(panel, "background-color"),
          panelBorder: css(panel, "border-top-color"),
          panelTabRule: css(tabOn, "border-bottom-color"),
          sparkButtonColor: css(btn, "color"),
          sparkFill: css(btn?.querySelector("svg") ?? null, "fill"),
        };
      }),
    );
  }

  await ctx.close();

  return reads;
}

const out = { dark: await readScheme("dark"), light: await readScheme("light") };

console.log(JSON.stringify(out, null, 2));

await b.close();
