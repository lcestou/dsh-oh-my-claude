// Which plan windows count against a session, for the page's warnings and for the server's waits.

/** A name's words, lowercased: `claude-fable-5-1` gives claude, fable, 5, 1. */
const words = (s: string): Array<string> =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Whether a window counts against a session on `model`. One not scoped to a model counts against
 *  every session; one scoped to a model counts when every word of that model's name is a whole word
 *  of the session's model id (`Fable` in `claude-fable-5-1`), so a short name cannot match inside
 *  a longer one. Never when the session's model is unknown. */
export function bindsModel(
  w: { label: string; model?: string },
  model: string | undefined,
): boolean {
  if (w.model === undefined) {
    return true;
  }

  if (!model) {
    return false;
  }

  const have = new Set(words(model));
  const need = words(w.model);

  return need.length > 0 && need.every((x) => have.has(x));
}
