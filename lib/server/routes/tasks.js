import { UNHANDLED } from "./context.js";
import { serverText } from "../locale.js";
import { errorText } from "../process.js";
import { asSessionId } from "../dsh.js";
import { listSubagentRuns, readSubagentRun } from "../subagent-runs.js";
import { dshGoalsFrom, durableTasksPath, goalFrom, readDurableTasks, sessionTasksFrom, } from "../scheduled-tasks.js";
/** The tasks group of the session routes, built once per registration. Returns `UNHANDLED` when no
 *  block matched, so the dispatch tries the next group; any other return means a block answered. */
export function tasksRoutes(c) {
    return async (req, res, url) => {
        const { ROUTE_PREFIX, claudeIdOf, compactNow, ctx, json, liveTasks, projectDirAt, readBody, sessionCwd, sessionPersistence, sessionTranscript, stopTask, targetOf, taskOutput, taskTokens, processStartedAt, } = c;
        if (req.method === "GET" && url.pathname === `${ROUTE_PREFIX}/live-tasks`) {
            const sid = url.searchParams.get("session");
            if (!sid) {
                return json(res, 400, { error: "session param required" });
            }
            return json(res, 200, {
                ok: true,
                tasks: liveTasks?.(sid) ?? [],
                tokens: taskTokens?.(sid) ?? 0,
            });
        }
        if (req.method === "POST" &&
            (url.pathname === `${ROUTE_PREFIX}/live-tasks/stop` ||
                url.pathname === `${ROUTE_PREFIX}/live-tasks/output`)) {
            const { session: sid, taskId } = await readBody(req);
            if (typeof sid !== "string" || sid === "" || typeof taskId !== "string" || taskId === "") {
                return json(res, 400, { error: "session and taskId required" });
            }
            const stop = url.pathname.endsWith("/stop");
            const fn = stop ? stopTask : taskOutput;
            if (!fn) {
                return json(res, 501, { error: "not available" });
            }
            // 200 either way: the CLI's refusal (a task it no longer has, a subagent asked for
            // output) is the answer the row shows, and the client's readJson throws on a 4xx.
            return json(res, 200, await fn(sid, taskId));
        }
        if (req.method === "POST" && url.pathname === `${ROUTE_PREFIX}/compact`) {
            const { session: sid } = await readBody(req);
            if (typeof sid !== "string" || sid === "") {
                return json(res, 400, { error: "session required" });
            }
            if (!compactNow) {
                return json(res, 501, { error: "not available" });
            }
            // 200 either way, like the task routes: the refusal is the card's answer.
            return json(res, 200, await compactNow(sid));
        }
        if (req.method === "GET" &&
            (url.pathname === `${ROUTE_PREFIX}/subagent-runs` ||
                url.pathname === `${ROUTE_PREFIX}/subagent-run`)) {
            // The subagents this session already ran, from the files the CLI keeps beside its transcript;
            // one run's text as Markdown when `agent` names it. Both read the box the session runs on.
            const sid = url.searchParams.get("session");
            if (!sid) {
                return json(res, 400, { error: "session param required" });
            }
            const cwd = await sessionCwd(sid, sessionPersistence);
            if (!cwd) {
                return json(res, 404, { error: serverText("sessionNotFound") });
            }
            try {
                const { box, cwd: at } = await targetOf(url, cwd);
                const ids = [claudeIdOf(sid), sid];
                const dir = await projectDirAt(box, at, ids);
                const agent = url.searchParams.get("agent");
                if (agent === null) {
                    return json(res, 200, { ok: true, runs: await listSubagentRuns(box, dir, ids) });
                }
                const markdown = await readSubagentRun(box, dir, ids, agent);
                return markdown === null
                    ? json(res, 404, { ok: false, error: serverText("subagentNoTranscript") })
                    : json(res, 200, { ok: true, markdown });
            }
            catch (error) {
                return json(res, 500, { ok: false, error: errorText(error) });
            }
        }
        if (req.method === "GET" && url.pathname === `${ROUTE_PREFIX}/scheduled-tasks`) {
            // dsh's goal lives in its own session log, not the transcript, as `goal/change`
            // records; a session not loaded here, or an inactive scope, has none to show.
            const dshGoalsOf = (id) => {
                try {
                    return dshGoalsFrom(ctx.sessions.get(asSessionId(id))?.snapshotEvents() ?? []);
                }
                catch {
                    return [];
                }
            };
            const sid = url.searchParams.get("session");
            if (!sid) {
                return json(res, 400, { error: "session param required" });
            }
            const cwd = await sessionCwd(sid, sessionPersistence);
            if (!cwd) {
                return json(res, 404, { error: serverText("sessionNotFound") });
            }
            try {
                // The durable file and the transcript answer different halves: the file holds
                // what survives a restart, the transcript is the only record of the rest.
                const { box, cwd: at } = await targetOf(url, cwd);
                const durable = await readDurableTasks(box, at);
                const dir = await projectDirAt(box, at, [claudeIdOf(sid), sid]);
                const folded = await sessionTranscript(box, dir, sid, claudeIdOf);
                const reply = {
                    ok: true,
                    durable,
                    // Only the jobs the live process made: an earlier process's died with it.
                    session: folded ? sessionTasksFrom(folded, processStartedAt?.(sid)) : [],
                    goal: folded ? goalFrom(folded) : null,
                    dshGoals: dshGoalsOf(sid),
                    path: durableTasksPath(at),
                };
                return json(res, 200, reply);
            }
            catch (error) {
                const reply = { ok: false, error: errorText(error) };
                return json(res, 500, reply);
            }
        }
        return UNHANDLED;
    };
}
//# sourceMappingURL=tasks.js.map