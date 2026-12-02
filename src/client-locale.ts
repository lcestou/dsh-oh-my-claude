// The language the browser shows, kept on the box so the server writes its few on-screen strings
// (plan review, login failures, custom-model errors) in the same language. The client posts it to
// `POST /client-locale`; the file under the plugin's state dir carries it across a dsh restart, so
// the first header after a restart is not English for a Chinese reader.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isRec, stringOf } from "./decode.js";
import { setClientLocale } from "./locale.js";
import { writeJson } from "./state.js";

/** Where the last reported language lives, under the plugin's state dir. */
export const clientLocaleFile = (stateDir: string): string => join(stateDir, "client-locale.json");

/** A BCP 47-shaped tag (`zh`, `zh-CN`, `en-US`), lower-cased; undefined for anything else, which a
 *  route answers with 400. The shape check is the trust boundary: the value lands in a file. */
export function parseLocaleTag(value: string | undefined): string | undefined {
  return value && /^[a-z]{2,3}(-[a-z0-9]{1,8}){0,3}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}

/** How many reports this process has taken. A read of the file that a report overtook holds an
 *  older language and must not overwrite the newer one. */
let reports = 0;

/** Use `tag` for the server's text from now on and write it to the state dir. A failed write
 *  still leaves the live value set; only the next restart forgets it. */
export async function saveClientLocale(stateDir: string, tag: string): Promise<void> {
  reports++;
  setClientLocale(tag);
  await writeJson(clientLocaleFile(stateDir), { locale: tag });
}

/** Read the last reported language back at startup. A missing or unreadable file leaves the
 *  server on dsh's stored preference, as before any client spoke; a client that reported while
 *  the read was in flight keeps its word. */
export async function loadClientLocale(stateDir: string): Promise<void> {
  const before = reports;

  try {
    const raw: unknown = JSON.parse(await readFile(clientLocaleFile(stateDir), "utf8"));
    const tag = parseLocaleTag(isRec(raw) ? stringOf(raw.locale) : undefined);

    if (tag && reports === before) {
      setClientLocale(tag);
    }
  } catch {
    // No file yet, or a damaged one: dsh's stored preference decides until a client posts.
  }
}
