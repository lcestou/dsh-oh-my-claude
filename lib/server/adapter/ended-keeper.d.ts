import type { SubprocessHandle } from "../process.js";
/** Remove the folder of an ended keeper and its socket, and leave a line in resume.log saying how it
 *  ended. An end nobody asked for takes the last lines of the keeper's own log with it: they are the
 *  only record of why. Never rejects. */
export declare function dropEndedKeeper(dir: string, stateDir: string, orphanKilled?: boolean): Promise<void>;
/** Once the handle's process is over, drop its folder. A handle also ends when only its connection
 *  did (dsh going down, another dsh taking over), so a keeper or Claude still running keeps the
 *  folder, and the next dsh start looks at it. */
export declare function dropWhenOver(handle: SubprocessHandle, dir: string, stateDir: string, lingerMs?: number): SubprocessHandle;
