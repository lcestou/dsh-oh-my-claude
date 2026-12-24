// One request for the parts of a page that ask for the same thing as they are drawn.

/** The reads begun in the current task, by address. */
const begun = new Map<string, Promise<Response>>();

/**
 * `fetch(url)` that callers in one task share, each with a body of its own to read. Opening Settings
 * drew five parts that each asked for the model list. Shared for that one task only, never for as
 * long as the read is out: a read asked for after a save must not get an answer from before it.
 */
export const sameRead = async (url: string): Promise<Response> => {
  let read = begun.get(url);

  if (read === undefined) {
    read = fetch(url);
    begun.set(url, read);
    setTimeout(() => begun.delete(url), 0);
  }

  const answer = await read;

  return answer.clone();
};
