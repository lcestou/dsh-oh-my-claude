import type { JsonReply, readBody, SshBox } from "../sessions.js";
import type { RouteHandler } from "./context.js";
/** What the group needs from the session routes. */
export interface BoxFoldersCtx {
    ROUTE_PREFIX: string;
    json: JsonReply;
    readBody: typeof readBody;
    /** The saved boxes; only one of these is asked, so the route cannot ssh anywhere else. */
    sshBoxes: () => Promise<Array<SshBox>>;
    /** Runs `change` on the box list as saved, one save at a time, then writes what it returns, applies
     *  its rules and tells the open pages. Undefined from `change` writes nothing. */
    updateBoxes: (change: (boxes: Array<SshBox>) => Array<SshBox> | undefined) => Promise<void>;
    /** Runs a command and answers what it printed, with `error` set when it failed. */
    run: (cmd: string, args: Array<string>, env?: NodeJS.ProcessEnv, cwd?: string, timeout?: number) => Promise<{
        out: string;
        error?: string;
    }>;
}
/** The two routes. A change is `{ host, add: rule }` or `{ host, remove: here }`, never a whole
 *  list: looking a folder up can take as long as the box takes to answer, and what another tab saved
 *  meanwhile has to survive. */
export declare function boxFoldersRoutes(c: BoxFoldersCtx): RouteHandler;
