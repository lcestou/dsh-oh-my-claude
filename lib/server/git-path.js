// Git writes a path with a quote, a backslash, a control character or a byte outside ASCII as a C
// string: `"\303\261.txt"` for `ñ.txt`. Claude Code passes that on in its workspace diff.
/** What git writes after the backslash for the characters that have a letter of their own. */
const LETTERS = new Map([
    ["a", 7],
    ["b", 8],
    ["t", 9],
    ["n", 10],
    ["v", 11],
    ["f", 12],
    ["r", 13],
]);
const QUOTED = String.raw `"(?:[^"\\]|\\.)*"`;
const WHOLE = new RegExp(`^${QUOTED}$`);
/** A rename with a side in quotes; git writes one without any as it is, braces included. */
const RENAME = new RegExp(`^(${QUOTED}|[^"]*) => (${QUOTED}|[^"]*)$`);
/** One quoted name as the file is called on disk, or as given when its bytes are not UTF-8: no string
 *  opens that file, and two such names must not become the same one. */
function unquote(name) {
    if (!WHOLE.test(name)) {
        return name;
    }
    const parts = name.slice(1, -1).match(/\\[0-7]{3}|\\.|[^\\]+/gs) ?? [];
    const bytes = parts.map((part) => {
        if (!part.startsWith("\\")) {
            return Buffer.from(part);
        }
        const code = part.slice(1);
        return code.length === 3
            ? Buffer.from([Number.parseInt(code, 8)])
            : Buffer.from([LETTERS.get(code) ?? code.charCodeAt(0)]);
    });
    try {
        return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(bytes));
    }
    catch {
        return name;
    }
}
/** A path from git's listing without its quoting, a rename still as `old => new`. A name that holds a
 *  quote is always quoted whole, so one that only looks like a rename is not taken for one. */
export function gitPath(path) {
    const sides = WHOLE.test(path) ? null : RENAME.exec(path);
    return sides ? `${unquote(sides[1] ?? "")} => ${unquote(sides[2] ?? "")}` : unquote(path);
}
/** A path for a line of its own in text a model reads: a name can hold a line break. */
export const pathLine = (path) => path.replaceAll(/[\r\n]+/g, " ");
//# sourceMappingURL=git-path.js.map