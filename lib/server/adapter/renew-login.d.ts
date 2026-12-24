import type { SubprocessHandle } from "../process.js";
/** Start Claude for the few seconds it takes to answer one question about its usage, without a prompt
 *  and so without using any: with a token that ran out it renews that first (CLI 2.1.357). Answers
 *  whether it replied in time; the caller reads the login again either way. Never rejects. */
export declare function renewLogin(start: (args: Array<string>) => SubprocessHandle, timeoutMs?: number): Promise<boolean>;
