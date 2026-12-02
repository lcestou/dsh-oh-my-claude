// Tells the server which language this browser shows, so the text the server builds (the plan
// review dialog, login failures, custom-model errors) arrives in the same one. dsh's stored
// preference alone missed a browser that never picked a language and follows its own Chinese:
// the client drew Chinese and the server wrote English beside it.
import { activeLocale, onLocaleSwitch } from "./i18n.js";
import { ROUTE } from "./shared.js";

/** Post the active language. A failed post is dropped: the server keeps the last language it
 *  heard, or dsh's stored one. */
const send = () => {
  fetch(`${ROUTE}/client-locale`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ locale: activeLocale() }),
  }).catch(() => {});
};

/** Post the active language now and again on each switch; returns the unsubscribe. */
export function reportLocale(): () => void {
  send();

  return onLocaleSwitch(send);
}
