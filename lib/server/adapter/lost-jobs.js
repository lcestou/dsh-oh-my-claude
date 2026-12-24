// The dsh background jobs of each session that have not ended yet, on disk. dsh keeps its jobs in
// memory only: a restart ends them, and the session that waits for the finish notice is never told.
// What is still listed here at the next boot is what was lost, a crash of dsh included.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRec, numberValue, stringOf } from "../decode.js";
/** How long a lost job is worth telling: later, its session has moved on or is gone. */
const KEPT_MS = 24 * 60 * 60 * 1000;
/** The longest command kept: enough to know the job by, and the session's own log has the rest. */
const LABEL_LIMIT = 160;
/** Beside the busy file, so each mounted account keeps its own. */
const fileIn = (dir) => join(dir, "open-jobs.json");
/** Every job on file, or nothing when the file is missing or damaged. */
export function readJobs(dir) {
    const jobs = {};
    try {
        const stored = JSON.parse(readFileSync(fileIn(dir), "utf8"));
        for (const [sessionId, rows] of isRec(stored) ? Object.entries(stored) : []) {
            const mine = [];
            for (const row of Array.isArray(rows) ? rows : []) {
                const id = isRec(row) ? stringOf(row.id) : undefined;
                const pid = isRec(row) ? numberValue(row.pid) : undefined;
                if (!isRec(row) || id === undefined || pid === undefined) {
                    continue;
                }
                const lostAt = numberValue(row.lostAt);
                const job = { id, label: stringOf(row.label) ?? "", pid };
                mine.push(lostAt === undefined ? job : { ...job, lostAt });
            }
            jobs[sessionId] = mine;
        }
    }
    catch {
        // none written, or cut short: nothing to tell
    }
    return jobs;
}
/** Synchronous, so a job's start is on file before dsh can go down. Commands can name private
 *  things, so only the owner of the account may read it. */
function store(dir, jobs) {
    mkdirSync(dir, { recursive: true });
    const tmp = `${fileIn(dir)}.tmp-${process.pid}`;
    const kept = Object.fromEntries(Object.entries(jobs).filter(([, rows]) => rows.length > 0));
    writeFileSync(tmp, JSON.stringify(kept), { mode: 0o600 });
    renameSync(tmp, fileIn(dir));
}
/** Whether a `job/settled` line is an end its session knows of. Not when dsh ended the job because it
 *  closed the session, and not when a signal did, which reads `producer`: at a restart that is
 *  systemd stopping the job beside dsh. */
export const jobEnded = ({ cause, status }) => status !== "killed" || cause === "kill";
/** The jobs a session's log shows an end for that needs no telling. Beside `jobEnded` that is a job a
 *  signal ended whose notice dsh put in the inbox, and one dsh ended as it closed a subagent
 *  (`child`) that was done: its parent has the report, and a message would start it again. Whether
 *  it was done is read as of that end, since a cut one may have finished by the time this looks. */
export function endedJobs(events, child = false) {
    const ended = new Set();
    const signalled = new Set();
    let done = false;
    for (const { type, data } of events) {
        if (type === "turn/start") {
            done = false;
        }
        else if (type === "turn/end") {
            done = isRec(data) && isRec(data.reason) && data.reason.kind === "completed";
        }
        else if (type === "agent/inbox/spliced" && signalled.size > 0) {
            const inserted = JSON.stringify(data);
            for (const id of signalled) {
                if (inserted.includes(id)) {
                    ended.add(id);
                }
            }
        }
        else if (type === "job/settled" && isRec(data)) {
            const id = stringOf(data.jobId);
            if (id === undefined) {
                continue;
            }
            if (jobEnded(data) || (child && done && data.cause === "teardown")) {
                ended.add(id);
            }
            else if (data.cause === "producer") {
                signalled.add(id);
            }
        }
    }
    return ended;
}
/** Write down a job that has started. */
export function noteJob(dir, sessionId, id, command) {
    const jobs = readJobs(dir);
    const line = command.trim().replaceAll(/\s+/g, " ");
    const label = line.length > LABEL_LIMIT ? `${line.slice(0, LABEL_LIMIT)}…` : line;
    const rest = (jobs[sessionId] ?? []).filter((job) => job.id !== id);
    store(dir, { ...jobs, [sessionId]: [...rest, { id, label, pid: process.pid }] });
}
/** Drop jobs that ended, or that their session has been told about. */
export function forgetJobs(dir, sessionId, ids) {
    const jobs = readJobs(dir);
    const mine = jobs[sessionId] ?? [];
    const rest = mine.filter((job) => !ids.includes(job.id));
    if (rest.length !== mine.length) {
        store(dir, { ...jobs, [sessionId]: rest });
    }
}
/** Whether a process with this id runs. One of another account counts, as it cannot be signalled. */
function runs(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return isRec(error) && error.code === "EPERM";
    }
}
/** The jobs whose dsh is gone, by session, stamped on first sight and dropped after a day. A second
 *  dsh on this state folder that still runs keeps its own.
 *  shortcut: a dsh is known by its pid alone, so one whose pid was taken again is told only once
 *  that process ends; store the start time beside it if that ever shows. */
export function lostJobs(dir, now = Date.now()) {
    const jobs = readJobs(dir);
    const lost = {};
    let changed = false;
    for (const [sessionId, rows] of Object.entries(jobs)) {
        const kept = rows.flatMap((job) => {
            if (job.pid === process.pid || runs(job.pid)) {
                return [job];
            }
            const lostAt = job.lostAt ?? now;
            changed ||= job.lostAt === undefined || now - lostAt >= KEPT_MS;
            return now - lostAt < KEPT_MS ? [{ ...job, lostAt }] : [];
        });
        jobs[sessionId] = kept;
        const gone = kept.filter((job) => job.lostAt !== undefined);
        if (gone.length > 0) {
            lost[sessionId] = gone;
        }
    }
    if (changed) {
        try {
            store(dir, jobs);
        }
        catch {
            // A full disk: the next look stamps them. dsh awaits a caller as it opens a session.
        }
    }
    return lost;
}
/** How the notice starts; `isLostJobsText` knows it by this. */
const LOST_HEAD = "[Oh My Claude] Lost in the dsh restart, not finished:";
/** What a session reads about its lost jobs. */
export function lostJobsText(jobs) {
    const rows = jobs.map(({ id, label }) => `- ${id}: ${label}`).join("\n");
    return `${LOST_HEAD}\n${rows}\nNo finish notice will come, and nothing runs ${jobs.length === 1 ? "it" : "them"} again. Check what is on disk before you decide whether to start ${jobs.length === 1 ? "it" : "them"} again.`;
}
/** Whether a message is that notice. It is said once, so unlike this plugin's other notices it has
 *  to outlive a second restart while it waits in a queue. */
export const isLostJobsText = (text) => text.startsWith(LOST_HEAD);
//# sourceMappingURL=lost-jobs.js.map