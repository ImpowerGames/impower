import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { spawnDetached as spawnDetachedProcess } from "../../../scripts/detached-launch.mjs";
import { writeExclusive, readJson, alive, currentIdentity } from "../../scripts/review-job-store.mjs";
import { processIdentity, reviewerSlotCount } from "../../../scripts/reviewer-slots.mjs";
import { admissionSlots, poolSlotLimit } from "../../../scripts/test-suite-process.mjs";
import { modelId, readReviewerDefaults, routeVendor, writerEfforts } from "../../scripts/reviewer-defaults.mjs";
import { agyAppDataDir, agyTranscript, byteOrderMark } from "../../scripts/native-reviewer.mjs";
import { writerRoutes } from "../../scripts/writer-route-preflight.mjs";
import { mainCheckout } from "../../scripts/review-job-root.mjs";
import { ticketFolder, writerJobRootOf } from "../../scripts/writer-job-root.mjs";
import { liveDeps, removeJobDir, usersOf } from "../clean-worktrees/clean-worktrees.mjs";
import { githubCacheDir } from "../drive-web-editor/scratch-locations.mjs";
import { readRepos, reviewThread, ticketsRepo } from "../../repos.mjs";
import { ACCOUNT_PULL_METADATA_QUERY, requestAccountPullMetadata } from "../../hooks/typed-issue-hook.mjs";
import { answerText, fallbackCommitted, ghTracker, listRequests, readDataLine, requestFacts, stamp } from "../ask-maintainer/maintainer-request.mjs";
import { autoCheckpoint, ensureSaved } from "./checkpoint.mjs";
import { runWatch, WATCH_DEFAULTS } from "./watch.mjs";
import { assertLiveWatch, samePath, startWatch } from "./watch-liveness.mjs";

const WATCH_GATED = new Set(["claim", "launch", "start-check", "open", "resume", "release", "result"]);
import { runParallel } from "./gh-parallel.mjs";
import { approvalOf, approverLogin } from "../review-pr/approval.mjs";
import { SUITE_FILE, SUITE_WORKFLOW, classifyChecks, countedChecks, rollupChecks, suiteRunsOf } from "./suite-run.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const RECORD_VERSION = 2;
export const BEFORE_RENAME = {
  skill: "orchestrate-feature",
  commit: "b3dd72d54c9a821731f8b7795b05e692547ad0f6",
  stateBranch: (issue) => `orchestrate-state/feature-${issue}`,
  get how() { return `continue that run from a checkout of commit ${this.commit}, the last commit before the rename, with its .agents/skills/${this.skill} helpers; this version does not read it`; },
};

export const readWriterDefaults = (repo = repoRoot) => JSON.parse(fs.readFileSync(path.join(repo, ".claude", "writer-defaults.json"), "utf8"));
export const DETACHED_ROUTES = new Set(["claude-cli", "agy-cli"]);

function resolveModelId(name) {
  try { return modelId(name, readReviewerDefaults(repoRoot)); }
  catch (error) { if (error.code === "ENOENT") return name; throw error; }
}

export function resolveWriterModel(harness, override, defaults, { invocation, accepted } = {}) {
  if (override !== undefined) {
    const resolved = resolveModelId(override);
    if (/fable/i.test(resolved) && override !== accepted && !/\bfable\b/i.test(invocation ?? "")) throw new Error(`Writer model ${override} is refused: the invocation never names Fable. Name the model of every launch, and name Fable only when the user asked for it`);
    if (typeof resolved !== "string" || !routeVendor(resolved) || !defaults.routes[routeVendor(resolved)]) throw new Error(`Writer model ${override} has no supported writer route`);
    return { model: resolved, source: "invocation" };
  }
  const entry = defaults.orchestrators[harness];
  if (!entry) throw new Error(`--harness must be one of ${Object.keys(defaults.orchestrators).join(", ")}`);
  return { model: entry.model, source: `${harness} orchestrator default` };
}

export function resolveTicketWriters(specs, invocation, defaults) {
  if (specs === undefined) return undefined;
  const writers = {};
  for (const spec of specs) {
    const match = /^#?(\d+)=([\w.\[\]-]+):([a-z]+)$/.exec(spec ?? "");
    if (!match) throw new Error(`--ticket-writer ${JSON.stringify(spec)} must be <ticket>=<model>:<effort>, such as 3012=claude-fable-5-2:xhigh`);
    const [, ticket, rawModel, effort] = match;
    if (Object.hasOwn(writers, ticket)) throw new Error(`--ticket-writer names #${ticket} twice`);
    if (!new RegExp(`#${ticket}(?!\\d)`).test(invocation ?? "")) throw new Error(`--ticket-writer for #${ticket} is refused: the invocation never names #${ticket}, and only the maintainer's own request assigns a ticket its writer`);
    const model = resolveModelId(rawModel);
    if (!routeVendor(model) || !defaults.routes[routeVendor(model)]) throw new Error(`Writer model ${rawModel} for #${ticket} has no supported writer route`);
    if (!writerEfforts(model).includes(effort)) throw new Error(`Effort ${effort} for #${ticket} is not one ${model} runs at: ${writerEfforts(model).join(", ")}`);
    writers[ticket] = { model, effort, source: "invocation" };
  }
  return writers;
}

export const ticketWriterOf = (record, number, ticketEffort) => record.ticketWriters?.[number] ?? { model: record.writer.model, effort: writerEffortOf(ticketEffort) };

export function routeOptions(model, defaults) {
  const routes = defaults.routes[routeVendor(model)];
  if (!routes) throw new Error(`No writer routes for ${model}`);
  return routes.map((r) => {
    if (!Object.hasOwn(writerRoutes, r.route)) throw new Error(`Writer default route ${r.route} is unknown to the route preflight`);
    if (defaults.retiredRoutes?.[r.route]) throw new Error(`Writer default route ${r.route} is also listed as retired`);
    return { route: r.route, selfCheck: r.selfCheck };
  });
}
export const retiredReason = (route, defaults) => (defaults.retiredRoutes?.[route] ? `${route} is retired as a dispatch route: ${defaults.retiredRoutes[route]}` : null);

export const PERMISSION_MODES = ["default", "acceptEdits", "plan", "auto", "bypassPermissions"];
export const BYPASS = "bypassPermissions";
const modeBlock = (record) => (record.coordinator.permissionMode === BYPASS ? null : `the coordinator runs in ${record.coordinator.permissionMode ?? "an unrecorded"} permission mode, not ${BYPASS}: writers launch in the coordinator's own mode, and writers on agent-launch tooling need bypass because auto mode's classifier refuses their edits; switch this session to bypass permissions, then record it with init --coordinator-mode ${BYPASS}`);

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const COORDINATOR_IDS = { claude: [new RegExp(`^local_${UUID}$`, "i"), "the desktop app's session id, local_<uuid>"], codex: [new RegExp(`^${UUID}$`, "i"), "the Codex thread id, a bare <uuid>"], antigravity: [new RegExp(`^${UUID}$`, "i"), "the Antigravity conversation id, a bare <uuid>"] };
export function checkCoordinatorId(harness, id) {
  const [shape, name] = COORDINATOR_IDS[harness] ?? [];
  if (!shape) throw new Error(`--harness must be one of ${Object.keys(COORDINATOR_IDS).join(", ")}`);
  if (!shape.test(id ?? "")) throw new Error(`--coordinator must be this session's own id, ${name}, which its writers message; ${JSON.stringify(id ?? "")} is not one, and a path, a directory name or a scratchpad id reaches no session`);
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+){1,3}$/;
export function orchestrationTitle(issue, slug) {
  if (!SLUG.test(slug ?? "")) throw new Error(`--slug must be two to four lowercase words from the parent issue's title joined by hyphens, such as resumable-feature-orchestration; ${JSON.stringify(slug ?? "")} is not`);
  return `ORCH #${issue}: ${slug.replaceAll("-", " ")}`;
}

export const writerEffortOf = (name) => ({ Low: "low", Medium: "medium", High: "high" })[name] ?? null;

export const WRITER_DISK = 6 * 2 ** 30;
export const WRITER_MEMORY = 2 * 2 ** 30;
const perWriter = `${WRITER_MEMORY / 2 ** 30} GiB per writer`;
export const writerPlaces = (totalMemory) => Math.max(0, Math.floor(totalMemory / WRITER_MEMORY));
export function defaultConcurrency({ totalMemory }) {
  const limit = writerPlaces(totalMemory);
  return { limit, basis: `${limit} writer places by total memory at ${perWriter}, the same machine-wide places every run on this host shares; reviews wait for the ${reviewerSlotCount} machine-wide reviewer slots and test runs for the ${admissionSlots} test-suite reservation slots, at most ${poolSlotLimit} of them for writers, so writers beyond those slots queue during review and tests; admission also checks available memory and disk` };
}
export const freeBytesAt = (dir) => { const s = fs.statfsSync(dir); return s.bavail * s.bsize; };

export function linuxWriterMemory(meminfo, overcommit) {
  const bytes = (name) => Number(new RegExp(`^${name}:[ \\t]+(\\d+) kB$`, "m").exec(meminfo)?.[1]) * 1024;
  const mode = overcommit.trim();
  if (!["0", "1", "2"].includes(mode)) throw new Error("Linux overcommit policy is unreadable");
  return {
    physicalAvailableBytes: bytes("MemAvailable"),
    commitHeadroomBytes: mode === "2" ? bytes("CommitLimit") - bytes("Committed_AS") : null,
    source: `Linux /proc memory counters, overcommit mode ${mode}`,
  };
}

function writerMemory() {
  const sample = { sampledAt: new Date().toISOString(), totalBytes: os.totalmem() };
  try {
    if (process.platform === "win32") {
      const script = "$ErrorActionPreference = 'Stop'; Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory | Select-Object AvailableBytes,CommitLimit,CommittedBytes | ConvertTo-Json -Compress";
      const counters = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, timeout: 10000 }));
      const { AvailableBytes, CommitLimit, CommittedBytes } = counters;
      if (![AvailableBytes, CommitLimit, CommittedBytes].every((value) => Number.isSafeInteger(value) && value >= 0)) throw new Error("Windows returned invalid memory counters");
      return { ...sample, physicalAvailableBytes: AvailableBytes, commitHeadroomBytes: CommitLimit - CommittedBytes, source: "Windows memory performance counters" };
    }
    if (process.platform === "linux") {
      return { ...sample, ...linuxWriterMemory(fs.readFileSync("/proc/meminfo", "utf8"), fs.readFileSync("/proc/sys/vm/overcommit_memory", "utf8")) };
    }
    return { ...sample, physicalAvailableBytes: os.freemem(), commitHeadroomBytes: null, source: `${process.platform} free memory; direct commit unavailable` };
  } catch (error) {
    return { ...sample, error: error.message };
  }
}

export function observeWriterMachine(record) {
  const records = [], diagnostics = [];
  const directory = path.dirname(pointerFile(record.checkout, record.repository, record.issue));
  const unknown = (pointerPath, recordPath, error) => diagnostics.push({
    pointerPath, recordPath, reason: error.code ?? error.message,
    next: "Locate the run record with its coordinator and preserve the pointer while ownership is unknown",
  });
  try {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.name.endsWith(".json")) continue;
      const pointerPath = path.join(directory, entry.name);
      let recordPath = null;
      try {
        const pointer = readJson(pointerPath);
        recordPath = pointer.record;
        if (typeof recordPath !== "string" || !path.isAbsolute(recordPath)) throw new Error("Pointer does not name an absolute run record");
        records.push({ recordPath, record: readRecord(recordPath) });
      } catch (error) { unknown(pointerPath, recordPath, error); }
    }
  } catch (error) {
    unknown(directory, null, error);
  }
  return { host: os.hostname(), scope: { gitCommonDirectory: path.dirname(directory) }, records, diagnostics, resources: writerMemory() };
}

const writerUUID = new RegExp(`^${UUID}$`, "i");
const desktopWriterSession = new RegExp(`^local_${UUID}$`, "i");
function writerPlace(record, number, own) {
  const { owner, pending } = own;
  const h = owner?.handle;
  if (h?.host && h.kind === "process" && h.pid && h.start) return JSON.stringify(["process", h.host, h.pid, h.start]);
  if (h?.host && ["session", "task"].includes(h.kind) && writerUUID.test(h.id ?? "")) return JSON.stringify(["session", h.host, h.id.toLowerCase()]);
  if (h?.host && h.kind === "session" && desktopWriterSession.test(h.id ?? "")) return JSON.stringify(["desktop-session", h.host, h.id.toLowerCase()]);
  const host = h?.host ?? pending?.host, assignment = owner?.launchId ?? pending?.launchId;
  if (host && writerUUID.test(assignment ?? "")) return JSON.stringify(["assignment", host, assignment.toLowerCase()]);
  return JSON.stringify(["ticket", record.runId, Number(number)]);
}

function machineLoad(record, machine, { observations, host, identify, starting }) {
  const runs = new Map(machine.records.map((entry) => [entry.record.runId, entry]));
  const localPath = runs.get(record.runId)?.recordPath ?? record.checkout;
  runs.set(record.runId, { recordPath: localPath, record });
  const diagnostics = [...machine.diagnostics];
  const states = new Map();
  const startingTicket = record.tickets[starting];
  const startingPlace = startingTicket?.pending && writerPlace(record, starting, startingTicket);
  const identities = new Map();
  const identityOf = (pid) => {
    if (!pid) return null;
    if (!identities.has(pid)) {
      let identity;
      try { identity = identify(pid); } catch {}
      identities.set(pid, identity);
    }
    return identities.get(pid);
  };
  const matches = (identity) => Boolean(identity?.start && identityOf(identity.pid)?.start === identity.start);
  const order = ["foreign", "retained", "unknown", "pending", "executing"];
  for (const [id, entry] of runs) {
    const local = id === record.runId;
    const seen = (local ? observations : observations.runs?.[id]) ?? {};
    for (const [number, own] of Object.entries(entry.record.tickets ?? {})) {
      const { owner, pending } = own;
      if (!owner && !pending) continue;
      const key = writerPlace(entry.record, number, own);
      const h = owner?.handle;
      const writerHost = h?.host ?? pending?.host;
      let state = "unknown";
      let processEvidence;
      if (writerHost && writerHost !== host) state = "foreign";
      else if (writerHost && pending) {
        if (key === startingPlace) continue;
        else if (local) state = "pending";
      } else if (writerHost && h?.kind === "process") {
        const child = seen.writerChildren?.[number];
        if (matches(h)) {
          state = "executing";
          processEvidence = { pid: h.pid, start: h.start };
        } else if (child?.host === host && h.start && child.wrapper?.pid === h.pid && child.wrapper?.start === h.start && child.process?.pid !== h.pid && matches(child.process)) {
          state = "executing";
          processEvidence = { pid: child.process.pid, start: child.process.start };
        }
      } else if (writerHost && h) {
        const observed = (h.kind === "task" ? seen.tasks : seen.sessions)?.[h.id]?.state;
        if (observed === "running") state = "executing";
        else if (["completed", "idle"].includes(observed)) state = "retained";
      }
      if (state === "unknown") diagnostics.push({
        recordPath: entry.recordPath, ticket: Number(number), reason: pending ? "Pending start without observed execution" : "Writer execution is unknown",
        next: pending ? "Ask the owning coordinator to reconcile the start or withdraw it with evidence" : "Obtain a scoped runner observation, confirm the recorded process identity, or supply a positively observed writer child",
      });
      const observedKey = processEvidence ? JSON.stringify(["process", writerHost, processEvidence.pid, processEvidence.start]) : key;
      const writer = states.get(observedKey) ?? { identity: JSON.parse(observedKey), state, references: [] };
      writer.references.push({ runId: id, recordPath: entry.recordPath, ticket: Number(number), state, ...(processEvidence && { process: processEvidence }), ...(observedKey !== key && { recordedIdentity: JSON.parse(key) }) });
      if (order.indexOf(state) > order.indexOf(writer.state)) writer.state = state;
      states.set(observedKey, writer);
    }
  }
  const counts = Object.fromEntries(order.map((state) => [state, 0]));
  const writers = [...states.values()];
  for (const { state } of writers) counts[state]++;
  return { host, scope: machine.scope, ...counts, writers, unknownRecords: machine.diagnostics.length, resources: machine.resources, diagnostics };
}

const SOURCE_START = 2 ** 29;
const PHYSICAL_RESERVE = 3 * SOURCE_START;
const COMMIT_RESERVE = 9 * SOURCE_START;
function machineRoom(load) {
  const { totalBytes, physicalAvailableBytes, commitHeadroomBytes, error } = load.resources;
  if (!Number.isFinite(totalBytes) || !Number.isFinite(physicalAvailableBytes) || (commitHeadroomBytes !== null && !Number.isFinite(commitHeadroomBytes))) {
    return { room: 0, reason: `Cannot measure writer admission memory: ${error ?? "invalid counters"}; obtain a fresh resource sample` };
  }
  const physical = Math.floor((physicalAvailableBytes - PHYSICAL_RESERVE) / SOURCE_START);
  const commit = commitHeadroomBytes === null ? Infinity : Math.floor((commitHeadroomBytes - COMMIT_RESERVE) / SOURCE_START);
  const total = writerPlaces(totalBytes);
  const places = total - load.executing - load.pending;
  const occupied = load.writers.filter(({ state }) => ["executing", "pending"].includes(state));
  const holders = () => occupied.map(({ identity, references }) => `${identity.join("/")} (${references.map(({ recordPath, ticket }) => `${recordPath} #${ticket}`).join(", ")})`).join("; ") || "no writer";
  return {
    room: Math.max(0, Math.min(physical, commit, places)),
    reason: physical <= 0 ? "Available physical memory is below 2 GiB" : commit <= 0 ? "Direct commit headroom is below 5 GiB" : places <= 0 ? `Machine writer places are full: all ${total} by total memory at ${perWriter} are held by ${holders()}` : null,
  };
}

export function checkMachineStart(record, machine, { observations = {}, host = os.hostname(), identify = processIdentity, starting, freeBytes = Infinity } = {}) {
  if (!machine) return;
  const load = machineLoad(record, machine, { observations, host, identify, starting });
  const { room, reason } = machineRoom(load);
  if (freeBytes < WRITER_DISK) throw new Error("Free disk is below 6 GiB; plan again before starting a writer");
  if (!room) throw new Error(`${reason}; plan again before starting a writer`);
  return load;
}

export function readRecord(file) {
  const record = readJson(file);
  if (record?.version === 1 && Number.isSafeInteger(record.revision) && typeof record.coordinator?.session === "string") throw new Error(`${file} is a version 1 run record of ${BEFORE_RENAME.skill}: ${BEFORE_RENAME.how}`);
  if (record?.version !== RECORD_VERSION || !Number.isSafeInteger(record.revision) || typeof record.coordinator?.session !== "string") throw new Error(`${file} is not a version ${RECORD_VERSION} issue run record`);
  return record;
}

function writeAtomic(file, value) {
  const temp = `${file}.${randomUUID()}.tmp`;
  writeExclusive(temp, value);
  fs.renameSync(temp, file);
}

export function acquire(file, identify = processIdentity) {
  const lock = `${file}.lock`, token = randomUUID();
  try { writeExclusive(lock, { token, identity: currentIdentity() }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`${lockState(file, identify)}; nothing was changed`);
  }
  const release = () => {
    let held;
    try { held = readJson(lock).token === token; } catch { held = false; }
    if (held) fs.unlinkSync(lock);
  };
  if (fs.existsSync(`${lock}.recovery`)) { release(); throw new Error(`Recovery of ${lock} is in progress or was interrupted; nothing was changed`); }
  return release;
}

export function updateRecord(file, { expectRevision, coordinator }, mutate, { identify = processIdentity } = {}) {
  const release = acquire(file, identify);
  try {
    const record = readRecord(file);
    if (record.retired) throw new Error(`Issue #${record.issue}'s run retired at ${record.retired.time}; its record takes no further changes`);
    if (record.revision !== expectRevision) throw new Error(`The run record is at revision ${record.revision}, not ${expectRevision}; plan again from the current record`);
    if (record.coordinator.session !== coordinator) throw new Error(`Issue #${record.issue} is coordinated by ${record.coordinator.session} on ${record.coordinator.host}; ${coordinator} may not change its run record`);
    let pointer;
    try { pointer = readJson(pointerFile(record.checkout, repositoriesOf(record).tickets, record.issue)); } catch { pointer = null; }
    if (!pointer || path.resolve(pointer.record) !== path.resolve(file)) throw new Error(`The coordinator pointer for issue #${record.issue} ${pointer ? `names ${pointer.record} (coordinator ${pointer.coordinator})` : "is missing or unreadable"}; this record no longer coordinates the parent issue`);
    const next = structuredClone(record);
    const output = mutate(next);
    next.revision = record.revision + 1;
    next.updated = new Date().toISOString();
    writeAtomic(file, next);
    return { record: next, output };
  } finally { release(); }
}

function lockState(file, identify) {
  const lock = `${file}.lock`;
  let owner;
  try { owner = readJson(lock); } catch { return `The lock ${lock} is unreadable; preserve it and inspect it`; }
  let running;
  try { running = alive(owner.identity, identify); } catch (error) { return `The lock ${lock} names an owner whose state is unknown (${error.message}); preserve it`; }
  return running ? `Process ${owner.identity.pid} holds ${lock}; retry after it exits` : `The lock ${lock} was left by process ${owner.identity.pid}, which has exited; run recover-lock --record ${file}`;
}

export function recoverLock(file, { identify = processIdentity } = {}) {
  const lock = `${file}.lock`, marker = `${lock}.recovery`;
  try { writeExclusive(marker, { identity: currentIdentity() }); }
  catch (error) { if (error.code === "EEXIST") throw new Error(`Another recovery of ${lock} is running or was interrupted (${marker}); inspect it before removing it by hand`); throw error; }
  try {
    if (!fs.existsSync(lock)) return "no lock";
    const owner = readJson(lock);
    if (alive(owner.identity, identify)) throw new Error(`Process ${owner.identity.pid} still holds ${lock}`);
    if (readJson(lock).token !== owner.token) throw new Error(`${lock} changed during recovery; nothing was removed`);
    fs.unlinkSync(lock);
    return `removed the lock of exited process ${owner.identity.pid}`;
  } finally { fs.unlinkSync(marker); }
}

const log = (record, event, details) => record.log.push({ time: new Date().toISOString(), event, ...details });
const ticketOf = (record, number) => (record.tickets[number] ??= { owner: null, pending: null, history: [], results: [] });

export function pointerFile(checkout, repository, issue) {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: checkout, encoding: "utf8", windowsHide: true }).trim();
  return path.join(common, "orchestrate-issues", `${repository.replace(/[^A-Za-z0-9.-]+/g, "_")}-${issue}.json`);
}

export function startRepositories(repository, repos = readRepos()) {
  const tickets = ticketsRepo(repos);
  return tickets !== repos.code && sameRepository(repository, repos.code) ? { ticketsRepository: tickets } : {};
}

export function repositoriesOf({ repository, ticketsRepository }) {
  const tickets = ticketsRepository ?? repository, split = tickets !== repository;
  const repos = { code: repository, internal: tickets, cutover: split };
  return Object.freeze({
    code: repository, tickets, split,
    thread: (pr, ticket) => reviewThread(split ? { pr, ticket } : { pr }, repos),
    commentUrl: (thread, comment) => `https://github.com/${thread.repo}/${split ? "issues" : "pull"}/${thread.number}#issuecomment-${comment}`,
  });
}
export const sameRepository = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export const closingIn = (refs, tickets, code) => (refs ?? []).filter((r) => sameRepository(r.repository?.name ? `${r.repository.owner?.login}/${r.repository.name}` : code, tickets));

export const prRef = (names, pr) => (names.split ? `${names.code}#${pr}` : `#${pr}`);
export const qualifyPrs = (names, text) => (names.split ? String(text).replace(/\b(PRs?) (#\d+(?:(?:, |,? and )#\d+)*)/g, (_, word, list) => `${word} ${list.replace(/#(\d+)/g, `${names.code}#$1`)}`) : text);

export const DISCOVERY_TYPES = ["fix", "feat", "perf", "docs", "test", "refactor", "ci", "chore"];

export const AUTHORITY = { reviewRounds: "the coordinator decides review rounds, extensions and acceptance of unreviewed corrections, published on the review thread through review-checkpoint.mjs", merge: "the maintainer merges ready PRs", diskRecovery: "the guarded clean-worktrees classifier's merged-and-removable entries only, on blocked disk headroom or after a confirmed merge, plus worktrees and safely deletable branches this run created and no longer needs, each recorded here" };
export const MERGE_GRANT = "the coordinator merges this parent issue's PRs that pass integration.mjs's merge gate, with an expected-head merge call and never a bypass of branch protection";
export const MERGING = ["coordinator", "maintainer"];
export const STOP_AT_READY = /stop(?:s|ping)? at (?:the )?ready|do(?:n't| not) merge|without merging|leave (?:the )?merg|maintainer merges/i;
export const stopsAtReady = (text) => STOP_AT_READY.test(String(text ?? "").replace(/[-_]+/g, " "));
export const SHELL_REWRITTEN = /^[A-Za-z]:[\\/]/;
export function mergingFor(invocation, merging = "maintainer") {
  if (SHELL_REWRITTEN.test(String(invocation ?? ""))) throw new Error(`The request "${invocation}" was rewritten by the shell: Git Bash turns a leading slash into its install path. Pass it intact with MSYS_NO_PATHCONV=1 before the command, or run the command through PowerShell`);
  if (!MERGING.includes(merging)) throw new Error(`--merging must be ${MERGING.join(" or ")}: coordinator when the request explicitly asks to orchestrate the parent issue, maintainer when it stops at ready PRs`);
  if (merging === "coordinator" && stopsAtReady(invocation)) throw new Error(`The request "${invocation}" asks to stop at ready PRs or not to merge; record --merging maintainer`);
  return merging;
}
export const authorityFor = (merging = "maintainer") => (merging === "coordinator" ? { ...AUTHORITY, merge: MERGE_GRANT } : AUTHORITY);
export const coordinatorMerges = (record) => record.invocation?.merging === "coordinator" && record.authority?.merge === MERGE_GRANT && !stopsAtReady(record.invocation?.text);
export function applyInvocation(file, { coordinator, invocation, merging, ticketWriters }) {
  const record = readRecord(file);
  const sameText = record.invocation?.text === invocation && record.invocation?.merging === merging;
  if (sameText && (ticketWriters === undefined || isDeepStrictEqual(ticketWriters, record.ticketWriters ?? {}))) return { record, changed: false };
  const { record: next } = updateRecord(file, { expectRevision: record.revision, coordinator }, (r) => {
    r.log.push({ time: new Date().toISOString(), event: "invocation", coordinator, replaced: { text: r.invocation?.text, merging: r.invocation?.merging, ...(r.ticketWriters && { ticketWriters: r.ticketWriters }) }, merging, ...(ticketWriters && { ticketWriters }) });
    r.invocation = { ...r.invocation, text: invocation, merging };
    r.authority = authorityFor(merging);
    if (ticketWriters && Object.keys(ticketWriters).length) r.ticketWriters = ticketWriters;
    else delete r.ticketWriters;
  });
  return { record: next, changed: true };
}

export function applyCoordinatorMode(file, { coordinator, permissionMode, title }) {
  const record = readRecord(file);
  const switched = permissionMode !== undefined && record.coordinator.permissionMode !== permissionMode, titled = title !== undefined && !record.title;
  if (!switched && !titled) return record;
  return updateRecord(file, { expectRevision: record.revision, coordinator }, (r) => {
    if (switched) r.log.push({ time: new Date().toISOString(), event: "coordinator-mode", from: r.coordinator.permissionMode ?? null, to: permissionMode });
    if (switched) r.coordinator.permissionMode = permissionMode;
    if (titled) r.title = title;
  }).record;
}

export const CHECK_IN_MINUTES = 30;
export const scheduleCommand = (file) => {
  if (file.includes("'")) throw new Error(`The run record path ${file} holds a single quote, which the recorded schedule command cannot carry; keep the record under a path without one`);
  return `node .agents/skills/orchestrate-issues/issue-run.mjs schedule --record '${file}'`;
};
export function scheduleSpec(record, file, defaults) {
  const capability = defaults.orchestrators[record.coordinator.harness]?.checkIn ?? null;
  const minute = record.issue % CHECK_IN_MINUTES;
  return {
    interval: CHECK_IN_MINUTES, cron: `${minute},${minute + CHECK_IN_MINUTES} * * * *`, recurring: true,
    prompt: `Orchestrate-issues check-in for issue #${record.issue}, run record ${file}: run the wake routine in .agents/skills/orchestrate-issues/references/writer-reports.md, act on what it finds, and record the outcome with issue-run.mjs checked-in.`,
    command: scheduleCommand(file), capability: capability?.capability ?? null, expiresAfterDays: capability?.expiresAfterDays ?? null,
  };
}
export function runnerInstance(capability, { env = process.env, identify = processIdentity } = {}) {
  const name = capability?.instance?.pidEnv;
  if (!name) return null;
  const pid = Number(env[name]);
  if (!Number.isSafeInteger(pid) || pid < 1) return { unknown: `${name} is ${env[name] === undefined ? "unset" : `${JSON.stringify(env[name])}, not a process id`}` };
  try { return identify(pid) ?? { unknown: `runner process ${pid} from ${name} is not running` }; } catch (error) { return { unknown: `runner process ${pid} from ${name} could not be probed: ${error.message}` }; }
}
const sameInstance = (a, b) => Boolean(a?.start && b?.start && a.pid === b.pid && a.start === b.start);
export function trackingOf(capability, { job, session, env = process.env }) {
  const confirm = capability?.confirm;
  if (!confirm || (confirm.where && env[confirm.where.env] !== confirm.where.equals)) return "unavailable";
  const line = confirm.line.replace("{session}", session).replace("{job}", job);
  const found = confirm.logs.some((log) => {
    try { return fs.readFileSync(log.replace(/%(\w+)%/g, (_, name) => env[name] ?? ""), "utf8").includes(line); } catch { return false; }
  });
  return found ? "confirmed" : "unconfirmed";
}
const checkInCapability = (record, defaults) => defaults.orchestrators[record.coordinator.harness]?.checkIn ?? null;
export function recordCheckIn(record, { job, none, file, defaults, env = process.env, identify = processIdentity }) {
  if (Boolean(job) === Boolean(none)) throw new Error("Record the check-in with --job <the job id the runner returned>, or with --none <why the runner cannot schedule one>");
  const spec = scheduleSpec(record, file, defaults), since = new Date();
  const days = job ? spec.expiresAfterDays : null;
  const capability = checkInCapability(record, defaults);
  const instance = job ? runnerInstance(capability, { env, identify }) : null;
  const tracked = job ? trackingOf(capability, { job, session: record.coordinator.session, env }) : null;
  record.checkIn = { interval: spec.interval, cron: spec.cron, prompt: spec.prompt, command: spec.command, job: job ?? null, none: none ?? null, state: job ? "scheduled" : "none", since: since.toISOString(), expires: days ? new Date(since.getTime() + days * 86400000).toISOString() : null, instance, tracked };
  log(record, "check-in-scheduled", { job: job ?? null, none: none ?? null, instance, tracked });
}
export function checkedIn(record, { outcome }) {
  if (!outcome) throw new Error("--outcome must say what the check-in did, or \"no change\"");
  log(record, "check-in", { outcome });
}
function checkInStatus(record, now, { defaults, env, identify }) {
  const c = record.checkIn;
  const status = baseCheckInStatus(c, now);
  if (status.state !== "scheduled") return status;
  const capability = checkInCapability(record, defaults);
  const rearm = (why, state = "rearm") => ({ state, job: c.job, next: `job ${c.job} ${why}; remove it with ${capability.remove}, create it again with ${c.command}, and record the new job with check-in --job <id>` });
  const current = runnerInstance(capability, { env, identify });
  if (current?.unknown) return rearm(`may have outlived its runner process, which cannot be identified now (${current.unknown}), and is re-armed from a shell where ${capability.instance.pidEnv} names the runner process`, "unidentified");
  if (current && !sameInstance(current, c.instance)) return rearm(`was armed by ${c.instance?.start ? `runner process ${c.instance.pid}` : "an unidentified runner process"}, not this one (${current.pid}), and the runner stops tracking a job across a restart`);
  const days = capability?.trackedForDays;
  if (days && c.since && now > Date.parse(c.since) + days * 86400000) return rearm(`was armed at ${c.since}, more than ${days} days ago, past the runner's tracking window`);
  if (c.tracked === "unconfirmed" && trackingOf(capability, { job: c.job, session: record.coordinator.session, env }) !== "confirmed") return rearm("is not confirmed as tracked by the runner", "unconfirmed");
  return status;
}
function baseCheckInStatus(c, now) {
  if (!c) return { state: "missing", next: `schedule the periodic check-in now: run issue-run.mjs schedule --record <this run record>, create the job it prints with your runner's scheduling capability, and record it with check-in --job <id>, or --none <reason> when the runner has none` };
  if (c.state === "none") return { state: "none", next: `the runner schedules no check-in (${c.none}); run the wake routine at the start of every turn` };
  if (!c.job) return { state: "recreate", next: `the check-in ended with the previous coordinator; recreate it with ${c.command} and record it with check-in --job <id>` };
  if (c.expires && now > Date.parse(c.expires)) return { state: "expired", next: `job ${c.job} expired at ${c.expires}; create it again with ${c.command} and record the new job with check-in --job <id>` };
  return { state: "scheduled", job: c.job, interval: c.interval };
}

export function carriedRun(prev, { file, record, defaults }) {
  const spec = scheduleSpec(record, file, defaults);
  return {
    ...(prev.checkIn && { checkIn: { ...prev.checkIn, interval: spec.interval, cron: spec.cron, prompt: spec.prompt, command: spec.command, job: null, state: "recreate on this coordinator's runner", since: null, expires: null, instance: null, tracked: null } }),
    ...(prev.title && { title: prev.title }),
  };
}

export function initRecord(options, { defaults = readWriterDefaults(), freeBytes, totalMemory = os.totalmem(), host = os.hostname(), identify = processIdentity } = {}) {
  const { record: file, checkout, repository, ticketsRepository, issue, coordinator, harness, invocation } = options;
  for (const [name, value] of Object.entries({ record: file, checkout })) if (typeof value !== "string" || !path.isAbsolute(value)) throw new Error(`--${name} must be an absolute path`);
  scheduleCommand(file);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "")) throw new Error("--repo must be owner/name");
  if (ticketsRepository !== undefined && (!/^[\w.-]+\/[\w.-]+$/.test(ticketsRepository) || sameRepository(ticketsRepository, repository))) throw new Error("The tickets repository must be another owner/name than --repo");
  if (!Number.isSafeInteger(issue) || issue <= 0) throw new Error("--issue must be the parent issue's issue number");
  if (!coordinator) throw new Error("--coordinator must name the coordinator's session");
  if (!invocation) throw new Error("--invocation must quote the user's request that invoked the skill");
  const merging = mergingFor(invocation, options.merging);
  if (!options.coordinatorModel || !writerEfforts(options.coordinatorModel).includes(options.coordinatorEffort)) throw new Error("--coordinator-model and --coordinator-effort must be the coordinator's own metadata");
  if (options.coordinatorMode !== undefined && !PERMISSION_MODES.includes(options.coordinatorMode)) throw new Error(`--coordinator-mode must be the coordinator's own permission mode: ${PERMISSION_MODES.join(", ")}`);
  const title = options.slug === undefined ? undefined : orchestrationTitle(issue, options.slug);
  const writer = resolveWriterModel(harness, options.writerModel, defaults, { invocation });
  const ticketWriters = resolveTicketWriters(options.ticketWriter, invocation, defaults);
  let concurrency = defaultConcurrency({ totalMemory });
  const diskAdmits = Math.floor((freeBytes ?? freeBytesAt(checkout)) / WRITER_DISK);
  if (options.concurrency !== undefined) {
    if (!Number.isSafeInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 8) throw new Error("--concurrency must be 1 to 8");
    concurrency = { limit: options.concurrency, basis: `invocation override (default would be ${concurrency.limit}: ${concurrency.basis})` };
  }
  const pointer = pointerFile(checkout, ticketsRepository ?? repository, issue);
  const self = { session: coordinator, host, harness, model: options.coordinatorModel, effort: options.coordinatorEffort, ...(options.coordinatorMode !== undefined && { permissionMode: options.coordinatorMode }), since: new Date().toISOString() };
  const fresh = (carried = {}) => {
    const assigned = ticketWriters ?? carried.ticketWriters;
    return {
    version: RECORD_VERSION, revision: 1, runId: randomUUID(), repository, ...(ticketsRepository !== undefined && { ticketsRepository }), issue, checkout, coordinator: self,
    invocation: { text: invocation, merging, ...(options.writerModel !== undefined && { writerModel: options.writerModel }), ...(options.concurrency !== undefined && { concurrency: options.concurrency }) },
    authority: authorityFor(merging),
    writer, ...(assigned && Object.keys(assigned).length && { ticketWriters: assigned }), concurrency, tickets: carried.tickets ?? {}, ...(carried.flakes && Object.keys(carried.flakes).length && { flakes: carried.flakes }), diskRecoveries: carried.diskRecoveries ?? [], previousCoordinators: carried.previousCoordinators ?? [], ...(carried.filed && { filed: carried.filed }), ...(carried.filedDismissed && { filedDismissed: carried.filedDismissed }),
    ...(title && { title }), ...carried.run,
    log: [{ time: self.since, event: carried.tickets ? "takeover" : "init", coordinator, writer: writer.model, ...(assigned && Object.keys(assigned).length && { ticketWriters: assigned }), concurrency: concurrency.limit }],
    };
  };
  fs.mkdirSync(path.dirname(pointer), { recursive: true });
  const releasePointer = acquire(pointer, identify);
  try {
    let existing;
    try { existing = readJson(pointer); } catch (error) { if (error.code !== "ENOENT") throw new Error(`The coordinator pointer ${pointer} is unreadable; preserve it and inspect it`); }
    if (!existing) {
      writeExclusive(file, fresh());
      writeAtomic(pointer, { record: file, coordinator, host, since: self.since });
      return { action: "init", record: readRecord(file), pointer, diskAdmits };
    }
    if (existing.coordinator === coordinator && existing.record === file) {
      applyInvocation(file, { coordinator, invocation, merging, ticketWriters });
      return { action: "resume", record: applyCoordinatorMode(file, { coordinator, permissionMode: options.coordinatorMode, title }), pointer };
    }
    if (!options.takeover) throw new Error(`Issue #${issue} already has coordinator ${existing.coordinator} on ${existing.host} (record ${existing.record}); a second coordinator would duplicate writers. Continue in that session, or confirm it ended and run init --takeover with an observation of it`);
    const prior = ownerStatus({ handle: { kind: "session", id: existing.coordinator } }, options.observations ?? {}, { host, identify });
    if (prior.status !== "exited") throw new Error(`Takeover refused: the previous coordinator ${existing.coordinator} is ${prior.status} (${prior.reason})`);
    const releaseOld = acquire(existing.record, identify);
    try {
      const old = readRecord(existing.record);
      if (!sameRepository(repositoriesOf(old).tickets, ticketsRepository ?? repository)) throw new Error(`Takeover refused: the run's tickets live in ${repositoriesOf(old).tickets}, but this takeover would read them from ${ticketsRepository ?? repository}; the cutover switch in .agents/repos.json moved since the run started, so finish the run where it started`);
      writeExclusive(file, fresh({ tickets: old.tickets, flakes: old.flakes, ticketWriters: old.ticketWriters, diskRecoveries: old.diskRecoveries, filed: old.filed, filedDismissed: old.filedDismissed, previousCoordinators: [...old.previousCoordinators, { ...old.coordinator, record: existing.record, ended: prior.reason }], run: carriedRun(old, { file, record: { issue, coordinator: self }, defaults }) }));
      writeAtomic(pointer, { record: file, coordinator, host, since: self.since });
    } finally { releaseOld(); }
    return { action: "takeover", record: readRecord(file), pointer };
  } finally { releasePointer(); }
}

const EXITED = new Set(["archived", "absent", "completed", "failed", "stopped"]);
const processCensus = () => { const r = liveDeps.processes(); return r.ok ? r.list : null; };
export function ownerStatus(owner, observations = {}, { host = os.hostname(), identify = processIdentity, census = processCensus } = {}) {
  const handle = owner.handle;
  const foreign = Boolean(handle.host) && handle.host !== host;
  if (handle.kind === "process") {
    if (handle.host !== host) {
      const seen = observations.processes?.[handle.pid];
      const writerGone = !handle.launchDir || seen?.launchDirUnused === true;
      if (seen?.host === handle.host && seen.start === handle.start && (seen.state === "exited" || EXITED.has(seen.state))) return writerGone ? { status: "exited", reason: `process ${handle.pid} on ${handle.host} was observed ${seen.state} there${handle.launchDir ? ", with no process naming its launch directory" : ""}${seen.source ? ` (${seen.source})` : ""}` } : { status: "unknown", reason: `process ${handle.pid} on ${handle.host} was observed ${seen.state}, but not that no process there still names its launch directory ${handle.launchDir}; observe that on ${handle.host} (launchDirUnused)` };
      if (seen?.host === handle.host && seen.start === handle.start && seen.state === "running") return { status: "live", reason: `process ${handle.pid} on ${handle.host} was observed running there` };
      return { status: "unknown", reason: `process ${handle.pid} runs on ${handle.host}; this host cannot observe it` };
    }
    let now = null;
    let observedExit = false;
    if (handle.pid != null) {
      try {
        now = identify(handle.pid);
      } catch (error) {
        const seen = observations.processes?.[handle.pid];
        observedExit = typeof handle.start === "string" && Boolean(handle.start.trim())
          && seen?.host === handle.host && seen.start === handle.start && seen.state === "exited";
        if (!observedExit) return { status: "unknown", reason: `process ${handle.pid} could not be probed: ${error.message}` };
      }
    }
    if (now && !handle.start) return { status: "unknown", reason: `process ${handle.pid} has no recorded start identity` };
    if (now && now.start === handle.start) return { status: "live", reason: `process ${handle.pid} started ${handle.start} is running` };
    if (handle.launchDir) {
      let list;
      try { list = census(); } catch { list = null; }
      if (!Array.isArray(list)) return { status: "unknown", reason: `process ${handle.pid} is gone, but the process census failed, so a writer naming ${handle.launchDir} may still run` };
      const users = usersOf(handle.launchDir, list, process.pid);
      if (users.length) return { status: "live", reason: `process ${users.map((p) => p.pid).join(", ")} still names launch directory ${handle.launchDir}` };
    }
    const disposition = observedExit ? "was observed to exit" : now ? "now belongs to another process" : "is gone";
    return { status: "exited", reason: `process ${handle.pid} ${disposition}${handle.launchDir ? " and no process names its launch directory" : ""}` };
  }
  const seen = (handle.kind === "session" ? observations.sessions : observations.tasks)?.[handle.id];
  if (!seen) return { status: "unknown", reason: `no observation of ${handle.kind} ${handle.id}; read its state before deciding` };
  if (foreign && seen.host !== handle.host) return { status: "unknown", reason: `${handle.kind} ${handle.id} belongs to ${handle.host}; an observation from ${seen.host ?? "this host"} proves nothing about it, so observe it on ${handle.host}` };
  if (seen.state === "running") return { status: "live", reason: `${handle.kind} ${handle.id} is running` };
  if (seen.state === "idle" && handle.kind === "session") return { status: "waiting", reason: `session ${handle.id} ended its turn; read its report or answer it` };
  if (EXITED.has(seen.state)) return { status: "exited", reason: `${handle.kind} ${handle.id} is ${seen.state}` };
  return { status: "unknown", reason: `${handle.kind} ${handle.id} is ${seen.state}, which does not prove it stopped` };
}

export const branchTicket = (branch) => Number(/(?:^|\/)[a-z]+\/(\d+)-[^/]*$/.exec(branch ?? "")?.[1]) || null;
export const ownsPull = (p, n, split, ticketCreated = null) => {
  const refs = p.closingIssuesReferences ?? [], branch = branchTicket(p.headRefName);
  const closes = (k) => refs.some((r) => r.number === k);
  if (!split) return closes(n) || branch === n;
  const predates = Boolean(ticketCreated && p.createdAt) && Date.parse(p.createdAt) < Date.parse(ticketCreated);
  return refs.length === 0 ? branch === n && !predates : closes(n) && (branch === n || !closes(branch));
};

export function parseWorktrees(text) {
  return text.split(/\r?\n\r?\n/).map((block) => Object.fromEntries(block.split(/\r?\n/).filter(Boolean).map((line) => { const i = line.indexOf(" "); return i < 0 ? [line, true] : [line.slice(0, i), line.slice(i + 1)]; }))).filter((w) => w.worktree).map((w) => ({ path: w.worktree, head: w.HEAD ?? null, branch: typeof w.branch === "string" ? w.branch.replace(/^refs\/heads\//, "") : null }));
}

export const fieldOptions = (values) => { const option = (name) => values.find((v) => v.issue_field_name === name)?.single_select_option?.name ?? null; return { effort: option("Effort"), priority: option("Priority") }; };

export function conditionalCache(dir = githubCacheDir()) {
  const fileOf = (key) => path.join(dir, `${createHash("sha256").update(key).digest("hex")}.json`);
  return {
    get: (key) => {
      try {
        const entry = JSON.parse(fs.readFileSync(fileOf(key), "utf8"));
        return entry?.key === key && typeof entry.etag === "string" && entry.etag && Array.isArray(entry.body) ? entry : null;
      } catch { return null; }
    },
    set: (key, etag, body) => {
      const file = fileOf(key), temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(temp, JSON.stringify({ key, etag, body }));
        fs.renameSync(temp, file);
        return null;
      } catch (error) {
        try { fs.rmSync(temp, { force: true }); } catch {}
        return { file, message: error.message };
      }
    },
  };
}

export function parseHttp(out) {
  const text = String(out ?? ""), gap = /\r?\n\r?\n/.exec(text);
  const head = gap ? text.slice(0, gap.index) : text;
  const [first = "", ...lines] = head.split(/\r?\n/);
  const headers = Object.fromEntries(lines.map((line) => { const i = line.indexOf(":"); return i < 0 ? null : [line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim()]; }).filter(Boolean));
  return { status: Number(/^HTTP\/[\d.]+ (\d{3})\b/.exec(first)?.[1]) || null, headers, body: gap ? text.slice(gap.index + gap[0].length) : "" };
}
const notModified = (out) => parseHttp(out).status === 304;

export function githubClient(names, checkout, { run = (cmd, args) => execFileSync(cmd, args, { cwd: checkout, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 }), parallel = (jobs) => runParallel(jobs, { cwd: checkout }), cache = conditionalCache() } = {}) {
  const { code, tickets, split, thread } = repositoriesOf(names);
  const pagesArgs = (args) => ["api", "--paginate", "--slurp", ...args];
  const pagesOf = (out) => JSON.parse(out).flat();
  const pages = (args) => pagesOf(run("gh", pagesArgs(args)));
  let allowance = null, cacheFailure = null;
  const noteAllowance = (headers) => {
    const remaining = Number(headers["x-ratelimit-remaining"]), reset = Number(headers["x-ratelimit-reset"]);
    if (!Number.isFinite(remaining) || !Number.isFinite(reset)) return;
    allowance = { remaining, used: Number(headers["x-ratelimit-used"]) || null, limit: Number(headers["x-ratelimit-limit"]) || null, reset, resetsAt: new Date(reset * 1000).toISOString() };
  };
  const conditional = (endpoint) => (n) => {
    const key = `repos/${tickets}/issues/${n}/${endpoint}`, hit = cache.get(key);
    return {
      args: ["api", "-i", ...(hit ? ["-H", `If-None-Match: ${hit.etag}`] : []), `${key}?per_page=100`],
      parse: (out) => {
        const response = parseHttp(out);
        noteAllowance(response.headers);
        if (response.status === 304 && hit) return hit.body;
        if (response.status !== 200) return pages([key]);
        const body = JSON.parse(response.body);
        if (!Array.isArray(body) || /rel="next"/.test(response.headers.link ?? "")) return pages([key]);
        if (response.headers.etag) cacheFailure ??= cache.set(key, response.headers.etag, body) ?? null;
        return body;
      },
    };
  };
  const reads = {
    subIssues: { conditional: conditional("sub_issues") },
    blockedBy: { conditional: conditional("dependencies/blocked_by") },
    timeline: { args: (n) => pagesArgs([`repos/${tickets}/issues/${n}/timeline`]), parse: pagesOf },
    fields: {
      args: (n) => pagesArgs(["-H", "X-GitHub-Api-Version: 2026-03-10", `repos/${tickets}/issues/${n}/issue-field-values`]),
      parse: (out) => fieldOptions(pagesOf(out)),
    },
    comments: { args: ([pr, ticket]) => { const t = thread(pr, ticket); return pagesArgs([`repos/${t.repo}/issues/${t.number}/comments`]); }, parse: pagesOf },
    checks: { args: (pr) => ["pr", "view", String(pr), "--repo", code, "--json", "statusCheckRollup"], parse: (out) => { const rollup = JSON.parse(out).statusCheckRollup; return rollupChecks(rollup, suiteRunsOf(rollup, (id) => JSON.parse(run("gh", ["api", `repos/${code}/actions/runs/${id}`])))); } },
    reviews: { args: (pr) => pagesArgs([`repos/${code}/pulls/${pr}/reviews?per_page=100`]), parse: pagesOf },
  };
  const fetched = new Map();
  const keyOf = (kind, key) => `${kind}:${JSON.stringify(key)}`;
  const request = (kind, key) => (reads[kind].conditional ? reads[kind].conditional(key) : { args: reads[kind].args(key), parse: reads[kind].parse });
  const runAccepting304 = (args) => {
    try { return run("gh", args); } catch (error) {
      if (notModified(error.stdout)) return String(error.stdout);
      if (args[1] === "-i") noteAllowance(parseHttp(error.stdout).headers);
      throw error;
    }
  };
  const read = (kind, key) => {
    const k = keyOf(kind, key);
    if (fetched.has(k)) { const { out, parse } = fetched.get(k); fetched.delete(k); return parse(out); }
    const r = request(kind, key);
    return r.parse(runAccepting304(r.args));
  };
  const prefetch = (requests) => {
    const wanted = [...new Map(Object.entries(requests).flatMap(([kind, keys]) => keys.map((key) => [keyOf(kind, key), [kind, key]]))).values()].filter(([kind, key]) => !fetched.has(keyOf(kind, key))).map(([kind, key]) => [kind, key, request(kind, key)]);
    const results = parallel(wanted.map(([, , r]) => ["gh", r.args]));
    wanted.forEach(([kind, key, r], i) => {
      if (results[i]?.ok || (reads[kind].conditional && notModified(results[i]?.stdout))) fetched.set(keyOf(kind, key), { out: results[i].stdout, parse: r.parse });
      else if (reads[kind].conditional) noteAllowance(parseHttp(results[i]?.stdout).headers);
    });
  };
  const fields = "number,state,isDraft,headRefName,headRefOid,baseRefName,closingIssuesReferences,mergeCommit,createdAt";
  let account, listing, mainCommits = null;
  const listAccountPulls = () => {
    const responses = JSON.parse(requestAccountPullMetadata(ACCOUNT_PULL_METADATA_QUERY, (query) => run("gh", ["api", "graphql", "--paginate", "--slurp", "-f", `query=${query}`])));
    if (!Array.isArray(responses) || !responses.length) throw new Error("The account pull request listing returned no pages");
    const found = new Map();
    const cursors = new Set();
    const text = (value) => typeof value === "string" && value.trim().length > 0;
    let total = 0;
    for (const [index, response] of responses.entries()) {
      const viewer = response?.data?.viewer, connection = viewer?.pullRequests;
      if (!response || (Object.hasOwn(response, "errors") && (!Array.isArray(response.errors) || response.errors.length)) || !text(viewer?.login) || !Array.isArray(connection?.nodes) || !Number.isSafeInteger(connection.totalCount) || connection.totalCount < 0 || typeof connection.pageInfo?.hasNextPage !== "boolean") throw new Error("The account pull request listing returned an incomplete page");
      const { hasNextPage, endCursor } = connection.pageInfo;
      if ((endCursor !== null && !text(endCursor)) || (hasNextPage && !text(endCursor)) || (index < responses.length - 1 && !hasNextPage) || (endCursor !== null && cursors.has(endCursor))) throw new Error("The account pull request listing returned invalid pagination");
      if (endCursor !== null) cursors.add(endCursor);
      account ??= viewer.login;
      if (account !== viewer.login) throw new Error("The account changed during pull request discovery");
      total = Math.max(total, connection.totalCount);
      for (const p of connection.nodes) {
        if (!p || !Number.isSafeInteger(p.number) || p.number <= 0 || !/^[\w.-]+\/[\w.-]+$/.test(p.repository?.nameWithOwner ?? "") || !["OPEN", "CLOSED", "MERGED"].includes(p.state) || typeof p.isDraft !== "boolean" || !text(p.headRefName) || !text(p.headRefOid) || !text(p.baseRefName) || !text(p.createdAt) || !Number.isFinite(Date.parse(p.createdAt)) || !Object.hasOwn(p, "author") || (p.author !== null && !text(p.author?.login)) || !Object.hasOwn(p, "mergeCommit") || (p.mergeCommit !== null && !text(p.mergeCommit?.oid))) throw new Error("The account pull request listing returned an incomplete pull request");
        if (!Array.isArray(p.closingIssuesReferences?.nodes) || typeof p.closingIssuesReferences.pageInfo?.hasNextPage !== "boolean") throw new Error("The account pull request listing returned incomplete closing references");
        for (const ref of p.closingIssuesReferences.nodes) {
          const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)$/.exec(ref?.url ?? "");
          if (!Number.isSafeInteger(ref?.number) || ref.number <= 0 || !match || Number(match[3]) !== ref.number) throw new Error("The account pull request listing returned an invalid closing reference");
        }
        found.set(`${p.repository.nameWithOwner.toLowerCase()}#${p.number}`, p);
      }
    }
    let truncated = responses.at(-1).data.viewer.pullRequests.pageInfo.hasNextPage || found.size !== total;
    const pulls = [...found.values()].filter((p) => sameRepository(p.repository.nameWithOwner, code));
    if (pulls.some((p) => p.closingIssuesReferences.pageInfo.hasNextPage)) truncated = true;
    return {
      pulls: pulls.map(({ repository, closingIssuesReferences, ...p }) => ({
        ...p,
        closingIssuesReferences: closingIssuesReferences.nodes.map((r) => {
          const [, owner, name] = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)$/.exec(r.url);
          return { number: r.number, url: r.url, repository: { name, owner: { login: owner } } };
        }),
      })),
      truncated,
    };
  };
  const accountPulls = (n) => {
    listing ??= listAccountPulls();
    const found = new Map((listing.truncated ? [] : listing.pulls).map((p) => [p.number, p]));
    if (listing.truncated) {
      const heads = DISCOVERY_TYPES.map((type) => `head:${type}/${n}-`).join(" ");
      for (const search of [heads, String(n)]) for (const p of JSON.parse(run("gh", ["pr", "list", "--repo", code, "--author", "@me", "--state", "all", "--search", search, "--limit", "100", "--json", `${fields},author`]))) found.set(p.number, p);
    }
    return [...found.values()].sort((a, b) => b.number - a.number)
      .filter((p) => p.author?.login === account)
      .map(({ author, ...p }) => ({ ...p, closingIssuesReferences: closingIn(p.closingIssuesReferences, tickets, code) }))
      .filter((p) => ownsPull(p, n, true));
  };
  return {
    issue: (n) => JSON.parse(run("gh", ["api", `repos/${tickets}/issues/${n}`])),
    subIssues: (n) => read("subIssues", n),
    timeline: (n) => read("timeline", n),
    blockedBy: (n) => read("blockedBy", n),
    fields: (n) => read("fields", n),
    prefetch,
    allowance: (n) => {
      if (n !== undefined) { allowance = null; try { read("subIssues", n); } catch (error) { if (!allowance) throw error; } }
      return allowance;
    },
    cacheFailure: () => cacheFailure,
    pull: (n) => JSON.parse(run("gh", ["pr", "view", String(n), "--repo", code, "--json", fields])),
    pulls: (n) => (split ? accountPulls(n) : JSON.parse(run("gh", ["pr", "list", "--repo", code, "--state", "all", "--search", String(n), "--limit", "100", "--json", fields]))),
    comments: (pr, ticket) => read("comments", [pr, ticket]),
    checks: (pr) => read("checks", pr),
    reviews: (pr) => read("reviews", pr),
    fetchMain: () => { run("git", ["fetch", "-q", "origin", "main"]); mainCommits = null; return run("git", ["rev-parse", "origin/main"]).trim(); },
    onMain: (sha) => {
      mainCommits ??= new Set(run("git", ["rev-list", "origin/main"]).split("\n").map((s) => s.trim()).filter(Boolean));
      return mainCommits.has(sha) || (!/^[0-9a-f]{40}$/.test(sha) && spawnSync("git", ["merge-base", "--is-ancestor", sha, "origin/main"], { cwd: checkout, windowsHide: true }).status === 0);
    },
    mergedAt: (pr) => JSON.parse(run("gh", ["api", `repos/${code}/pulls/${pr}`])).merged_at ?? null,
    worktrees: () => parseWorktrees(run("git", ["worktree", "list", "--porcelain"])),
    parentOf: (n) => {
      try { return JSON.parse(run("gh", ["api", `repos/${tickets}/issues/${n}/parent`]))?.number ?? null; }
      catch (error) {
        if (/HTTP 404|No parent issue found/i.test(`${error?.stderr ?? ""} ${error?.message ?? ""}`)) return null;
        throw error;
      }
    },
    mainRuns: (branch) => JSON.parse(run("gh", ["run", "list", "--repo", code, "--workflow", SUITE_FILE, "--branch", branch, "--event", "push", "--limit", "10", "--json", "databaseId,headSha,status,conclusion,createdAt,url"])).map((r) => ({ id: r.databaseId, headSha: r.headSha, status: r.status, conclusion: r.conclusion, createdAt: r.createdAt, url: r.url })),
    mainRunJobs: (id) => pages([`repos/${code}/actions/runs/${id}/jobs?per_page=100`]).flatMap((p) => p.jobs ?? []).map((j) => ({ name: j.name, conclusion: j.conclusion })),
  };
}

export const MAIN_BRANCH = "main";
export const MAIN_WORKFLOW = SUITE_WORKFLOW;
const GREEN_RUN = new Set(["SUCCESS", "NEUTRAL"]);
const FAILED_JOB = new Set(["failure", "timed_out", "cancelled", "startup_failure", "action_required"]);
export function mainVerdict(runs) {
  if (!Array.isArray(runs)) return { verdict: "none", reason: typeof runs === "string" ? runs : "main's workflow runs could not be read" };
  const sorted = [...runs].sort((a, b) => (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0));
  const decided = sorted.find((r) => String(r.status).toLowerCase() === "completed" && !["cancelled", "skipped"].includes(String(r.conclusion).toLowerCase()));
  if (!decided) return { verdict: "none", reason: sorted.length ? `no completed, uncancelled push run of ${MAIN_WORKFLOW} on ${MAIN_BRANCH}` : `no push run of ${MAIN_WORKFLOW} on ${MAIN_BRANCH}` };
  const green = GREEN_RUN.has(String(decided.conclusion).toUpperCase());
  return { verdict: green ? "green" : "red", head: decided.headSha ?? null, run: decided.id ?? null, conclusion: decided.conclusion ?? null, url: decided.url ?? null, createdAt: decided.createdAt ?? null };
}
const firstLine = (error) => String(error.stderr || error.message).trim().split("\n")[0];
export function failedJobsOf(client, run) {
  try { return client.mainRunJobs(run).filter((j) => FAILED_JOB.has(String(j.conclusion).toLowerCase())).map((j) => j.name); }
  catch (error) { return `the jobs of run ${run} could not be read: ${firstLine(error)}`; }
}
export function mainState(client) {
  let runs;
  try { runs = client.mainRuns(MAIN_BRANCH); } catch (error) { runs = `${MAIN_BRANCH}'s workflow runs could not be read: ${firstLine(error)}`; }
  const verdict = mainVerdict(runs);
  return verdict.verdict === "red" ? { ...verdict, failedJobs: failedJobsOf(client, verdict.run) } : verdict;
}

const mergedAt = (op, sha) => op.kind === "merge" && op.state === "confirmed" && typeof sha === "string" && sha.length >= 7 && (String(op.mergeCommit ?? "").startsWith(sha) || sha.startsWith(String(op.mergeCommit ?? "-")) || String(op.evidence ?? "").includes(sha));
export function repairCandidates(snapshot, failedJobs) {
  if (!Array.isArray(failedJobs) || !failedJobs.length) return [];
  return (snapshot?.tickets ?? []).flatMap((t) => (t.prs ?? []).filter((p) => p.state === "OPEN" && failedJobs.every((name) => classifyChecks(countedChecks(p.checks ?? [], { pr: p.number, head: p.head }), []).some((c) => c.workflow === SUITE_WORKFLOW && c.name === name && c.result === "passed"))).map((p) => ({ ticket: t.number, pr: p.number, head: p.head ?? null })));
}
export function redMain(record, mainCi, snapshot = null) {
  if (mainCi?.verdict !== "red") return null;
  const merge = (record.operations ?? []).find((o) => mergedAt(o, mainCi.head));
  const jobs = Array.isArray(mainCi.failedJobs) ? (mainCi.failedJobs.length ? mainCi.failedJobs.join(", ") : "none read") : mainCi.failedJobs ?? "not read";
  const run = `${MAIN_WORKFLOW} push run ${mainCi.run} on ${mainCi.head}${mainCi.url ? ` (${mainCi.url})` : ""}, failing jobs: ${jobs}`;
  const fix = merge ? repairCandidates(snapshot, mainCi.failedJobs) : [];
  const named = fix.length ? `; open PRs in this run whose checks pass every failing job, to confirm with the gate: ${fix.map((f) => `#${f.pr} for #${f.ticket}`).join(", ")}` : "; no open PR in this run passes every failing job yet";
  if (!merge) return { action: "hold-merges", owned: false, run: mainCi.run, head: mainCi.head, url: mainCi.url ?? null, failedJobs: mainCi.failedJobs ?? null, reason: `${MAIN_BRANCH} is red at a commit this run did not merge (${run}); hold only this run's merges, which the gate refuses unless one is a repair; dispatch, answer writers and decide checkpoints as on a green ${MAIN_BRANCH}, pause no writer for it and do not wait on the maintainer: the coordinator whose run merged it owns the fix` };
  return { action: "repair-main", owned: true, run: mainCi.run, head: mainCi.head, url: mainCi.url ?? null, failedJobs: mainCi.failedJobs ?? null, merge: { operation: merge.id, ticket: merge.ticket ?? null, pr: merge.pr ?? null }, fix, reason: `${MAIN_BRANCH} is red at ${short9(mainCi.head)}, this run's merge of PR #${merge.pr} for #${merge.ticket} (${run}); before any ticket action, find or dispatch the fix (an open ticket or PR that repairs the failing jobs, a revert of that merge, or a new ticket), merge it as soon as it is reviewed and green, and message every other coordinator on the machine${named}` };
}
const short9 = (sha) => String(sha ?? "none").slice(0, 9);

export const MAX_SUB_ISSUE_DEPTH = 8;

const CLOSING_REFERENCE = /\b(?:clos(?:e|es|ed)|fix(?:es|ed)?|resolv(?:e|es|ed))\s*:?\s+(?:https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)|(?:([\w.-]+\/[\w.-]+))?#(\d+))/gi;
export function closingReferences(body) {
  const seen = new Map();
  const visible = String(body ?? "").replace(/<!--[\s\S]*?-->/g, "");
  for (const m of visible.matchAll(CLOSING_REFERENCE)) {
    const repository = m[1] ?? m[3] ?? null, number = Number(m[2] ?? m[4]);
    const key = `${repository ?? ""}#${number}`;
    if (!seen.has(key)) seen.set(key, { number, repository });
  }
  return [...seen.values()];
}
const PR_PREFERENCE = { MERGED: 0, OPEN: 1 };
const byPreference = (a, b) => (PR_PREFERENCE[a.state] ?? 2) - (PR_PREFERENCE[b.state] ?? 2);
const viablePr = (p) => p.state === "MERGED" || p.state === "OPEN";

const knownCount = (summary, ...names) => (summary && names.every((name) => Number.isSafeInteger(summary[name])) ? Math.max(...names.map((name) => summary[name])) : null);
export const hasNoSubIssues = (issue) => knownCount(issue?.sub_issues_summary, "total") === 0;
export const hasNoBlockers = (issue) => knownCount(issue?.issue_dependencies_summary, "blocked_by", "total_blocked_by") === 0;

export function walkSubIssues(issue, client, { tickets = null, split = false, pullsOf = pullsFilter(client, tickets, split), root = null, issues = new Map() } = {}) {
  const nodes = [];
  const isBug = (c) => (c.type?.name ?? null) === "Bug";
  const listedSubs = new Map();
  if (root) issues.set(issue, root);
  const needsList = (n) => !listedSubs.has(n) && !hasNoSubIssues(issues.get(n));
  const subsOf = (n) => {
    if (!listedSubs.has(n)) {
      const subs = hasNoSubIssues(issues.get(n)) ? [] : client.subIssues(n);
      for (const s of subs) issues.set(s.number, s);
      listedSubs.set(n, subs);
    }
    return listedSubs.get(n);
  };
  if (client.prefetch) {
    for (let level = [issue], depth = 0; level.length && depth <= MAX_SUB_ISSUE_DEPTH; depth++) {
      const listing = level.filter(needsList);
      if (listing.length) client.prefetch({ subIssues: listing });
      level = [...new Set(level.flatMap((n) => subsOf(n).map((s) => s.number)))].filter((n) => !listedSubs.has(n));
    }
  }
  const visit = (parent, depth) => {
    for (const sub of subsOf(parent)) {
      const children = subsOf(sub.number);
      const closes = closingReferences(sub.body).filter((r) => r.repository === null || (tickets !== null && sameRepository(r.repository, tickets))).map((r) => r.number);
      nodes.push({ number: sub.number, title: sub.title, state: sub.state, stateReason: sub.state_reason ?? null, closedAt: sub.closed_at ?? null, type: sub.type?.name ?? null, parent, depth, children: children.map((c) => ({ number: c.number, bug: isBug(c) })), closes });
      if (children.length && depth < MAX_SUB_ISSUE_DEPTH) visit(sub.number, depth + 1);
    }
  };
  visit(issue, 1);
  const listed = new Map(nodes.map((n) => [n.number, n]));
  const claims = new Map();
  const claimOf = (n) => { if (!claims.has(n)) claims.set(n, { pr: [], body: [] }); return claims.get(n); };
  for (const s of nodes) {
    s.ownPrs = pullsOf(s.number).filter((p) => branchTicket(p.headRefName) === s.number && viablePr(p)).sort(byPreference);
    for (const p of s.ownPrs) for (const r of p.closingIssuesReferences ?? []) if (r.number !== s.number && listed.has(r.number)) claimOf(r.number).pr.push({ ticket: s.number, pr: p.number, state: p.state });
    for (const n of s.closes) if (n !== s.number && listed.has(n) && !claimOf(n).body.includes(s.number)) claimOf(n).body.push(s.number);
  }
  const distinct = (xs) => [...new Set(xs)].sort((a, b) => a - b);
  const resolved = new Map(nodes.map((node) => {
    if (node.ownPrs.length) return [node.number, { kind: "own" }];
    const k = claims.get(node.number) ?? { pr: [], body: [] };
    const byPr = distinct(k.pr.map((x) => x.ticket));
    if (byPr.length > 1) return [node.number, { kind: "conflict", tickets: byPr }];
    if (byPr.length === 1) { const best = k.pr.filter((x) => x.ticket === byPr[0]).sort(byPreference)[0]; return [node.number, { kind: "pr", ticket: best.ticket, pr: best.pr }]; }
    const byBody = distinct(k.body.filter((x) => x !== node.parent));
    if (byBody.length > 1) return [node.number, { kind: "conflict", tickets: byBody }];
    if (byBody.length === 1) return [node.number, { kind: "body", ticket: byBody[0] }];
    return [node.number, null];
  }));
  for (const node of nodes) {
    const claimedElsewhere = (c) => { const r = resolved.get(c.number); return Boolean(r && (r.kind === "conflict" || ((r.kind === "pr" || r.kind === "body") && r.ticket !== node.number))); };
    const allBugs = node.children.length > 0 && node.type !== null && node.type !== "Bug" && node.children.every((c) => c.bug);
    const ownResolution = resolved.get(node.number);
    node.delivers = allBugs && !(ownResolution && ownResolution.kind !== "own") && node.children.every((c) => !claimedElsewhere(c));
    node.container = node.children.length > 0 && !node.delivers;
    if (node.container && node.depth >= MAX_SUB_ISSUE_DEPTH) node.truncated = true;
  }
  const deliveredItself = (c) => { const r = resolved.get(c.number); return Boolean((r && r.kind !== "own") || (!r && c.type === "Bug" && listed.get(c.parent)?.delivers)); };
  const cannotDeliver = (ticket) => { const c = listed.get(ticket); return c.container ? "a container, planned through its own sub-issues" : deliveredItself(c) ? "itself delivered by another slice or contested" : null; };
  return nodes.map(({ children, closes, depth, delivers, ownPrs, ...node }) => {
    const r = resolved.get(node.number);
    if (node.container) return r && r.kind !== "own" ? { ...node, claimedContainer: r.kind === "conflict" ? { tickets: r.tickets } : { ticket: r.ticket, via: r.kind } } : node;
    if (r?.kind === "own") return node;
    if (r?.kind === "conflict") return { ...node, deliveryConflict: r.tickets };
    if (r?.kind === "pr" || r?.kind === "body") {
      const why = cannotDeliver(r.ticket);
      if (why) return { ...node, claimInvalid: { ticket: r.ticket, via: r.kind, reason: why } };
      return { ...node, deliveredBy: r.kind === "pr" ? { ticket: r.ticket, via: "pr", pr: r.pr } : { ticket: r.ticket, via: "body", pr: null } };
    }
    if (listed.get(node.parent)?.delivers && node.type === "Bug") return { ...node, deliveredBy: { ticket: node.parent, via: "sub-issue", pr: null } };
    return node;
  });
}

export const runStartedAt = (record) => [...(record.previousCoordinators ?? []), record.coordinator].map((c) => c?.since).filter(Boolean).sort()[0] ?? null;

export const HISTORY = "closed before the run, delivered outside it";
export function closedBeforeRun(record, t) {
  const start = runStartedAt(record), own = record.tickets?.[t.number] ?? {};
  if (t.state !== "closed" || t.stateReason !== "completed" || !t.closedAt || !start || !(Date.parse(t.closedAt) + 1000 <= Date.parse(start))) return false;
  if (own.owner || own.pending || t.worktrees?.length) return false;
  return !(t.prs ?? []).some((p) => branchTicket(p.branch) === t.number && (p.state === "OPEN" || p.state === "MERGED"));
}

export function recordedDelivery(record, t) {
  const d = record.tickets?.[t.number]?.delivery;
  if (!d || t.container || t.state !== "closed" || !t.closedAt || t.closedAt !== d.closedAt) return null;
  return t.stateReason === (d.notPlanned ? "not_planned" : d.duplicateOf ? "duplicate" : "completed") ? d : null;
}

export const deliveryText = (d) => (d.pull ? `delivered by ${d.pull.repository}#${d.pull.number}, merged as ${d.pull.mergeCommit} on its default branch when recorded` : d.duplicateOf ? `a duplicate of #${d.duplicateOf}, which is delivered` : d.notPlanned ? "confirmed as not planned" : "delivered without code") + ` (evidence ${d.evidence}; maintainer request #${d.maintainerRequest.request})`;

function resolvedDeliveries(record, tickets) {
  const byNumber = new Map(tickets.map((t) => [t.number, t]));
  const candidates = new Map(tickets.map((t) => [t.number, recordedDelivery(record, t)]).filter(([, d]) => d));
  const resolved = new Map();
  const delivered = (n) => { const c = byNumber.get(n); return Boolean(c && ((c.state === "closed" && c.delivered) || resolved.has(n) || closedBeforeRun(record, c))); };
  for (let changed = true; changed;) {
    changed = false;
    for (const [n, d] of candidates) if (!resolved.has(n) && (!d.duplicateOf || delivered(d.duplicateOf))) { resolved.set(n, d); changed = true; }
  }
  return resolved;
}

export function deliveryIdentities(record, snapshot) {
  return Object.fromEntries(withDeliveries(record, snapshot).tickets.filter((t) => t.recordedDelivery).map((t) => [t.number, `${t.recordedDelivery.closedAt} ${t.recordedDelivery.time}`]).sort(([a], [b]) => a - b));
}

export function withDeliveries(record, snapshot) {
  if (!snapshot?.tickets || snapshot.deliveriesApplied) return snapshot;
  const recorded = resolvedDeliveries(record, snapshot.tickets);
  const tickets = snapshot.tickets.map((t) => ({
    ...t,
    ...(recorded.has(t.number) && !t.delivered && { delivered: true, recordedDelivery: recorded.get(t.number) }),
    blockers: (t.blockers ?? []).map((b) => (recorded.has(b.number) && !b.delivered ? { ...b, delivered: true } : b)),
  }));
  return { ...snapshot, tickets, deliveriesApplied: true };
}

export function externalDelivery(record, { ticket: number, snapshot, evidence, pull, duplicateOf, duplicateMarked, notPlanned, maintainerRequest }) {
  if (!isTicketNumber(number)) throw new Error("--ticket must be the delivered sub-issue's number");
  if (!/^https:\/\/\S+$/.test(evidence ?? "")) throw new Error("--evidence must be the URL where the delivery's acceptance evidence is published");
  if (snapshot?.repository !== record.repository || snapshot.issue?.number !== record.issue) throw new Error("--snapshot must be a snapshot of this run's parent issue");
  const t = snapshot.tickets.find((x) => x.number === number);
  if (!t) throw new Error(`#${number} is not a sub-issue of #${record.issue} in the snapshot of ${snapshot.observedAt}`);
  if (t.container) throw new Error(`#${number} has sub-issues of its own, which are delivered individually`);
  if (notPlanned && (pull || duplicateOf !== undefined)) throw new Error("--not-planned is exclusive with --pr and --duplicate-of");
  if (pull && duplicateOf !== undefined) throw new Error("--pr and --duplicate-of are exclusive: a duplicate is delivered by its canonical ticket");
  const reason = notPlanned ? "not_planned" : duplicateOf !== undefined ? "duplicate" : "completed";
  if (t.state !== "closed" || t.stateReason !== reason) throw new Error(`GitHub shows #${number} ${t.state}${t.stateReason ? ` (${t.stateReason})` : ""} in the snapshot of ${snapshot.observedAt}; a recorded delivery needs it closed as ${reason}`);
  if (t.delivered) throw new Error(`#${number} already has its merged deliverable on origin/main`);
  const prior = record.tickets?.[number]?.delivery;
  if (prior && prior.closedAt === t.closedAt) throw new Error(`#${number}'s delivery for its closure at ${t.closedAt} was already recorded at ${prior.time}`);
  if (duplicateOf !== undefined) {
    if (duplicateMarked !== duplicateOf) throw new Error(`GitHub's closure of #${number} names ${Number.isSafeInteger(duplicateMarked) ? `#${duplicateMarked}` : "no canonical issue"} as its original, not #${duplicateOf}`);
    const canonical = withDeliveries(record, snapshot).tickets.find((x) => x.number === duplicateOf);
    if (!canonical) throw new Error(`#${duplicateOf} is not a sub-issue of #${record.issue}; record the canonical ticket's delivery in the run that holds it`);
    if (canonical.number === number) throw new Error(`#${number} cannot be a duplicate of itself`);
    if (!(canonical.state === "closed" && canonical.delivered) && !closedBeforeRun(record, canonical)) throw new Error(`#${duplicateOf} is not delivered: record its delivery first`);
  }
  if (pull) {
    if (!pull.repository || !isTicketNumber(pull.number)) throw new Error("--repo and --pr must name the delivering pull request");
    if (pull.state !== "MERGED" || !/^[0-9a-f]{40}$/.test(pull.mergeCommit ?? "")) throw new Error(`${pull.repository}#${pull.number} reads back ${pull.state ?? "unknown"}, not merged`);
    if (pull.base !== pull.defaultBranch) throw new Error(`${pull.repository}#${pull.number} merged into ${pull.base}, not ${pull.repository}'s default branch ${pull.defaultBranch}`);
    if (pull.onDefault !== true) throw new Error(`${pull.repository}#${pull.number}'s merge commit ${pull.mergeCommit} is not on ${pull.defaultBranch}`);
  }
  heldRequest(record, maintainerRequest, number, { what: "external-delivery", kinds: ["decision", "task"] });
  const answer = recordedAnswer(maintainerRequest, number, { what: "external-delivery", kinds: ["decision", "task"] });
  const own = (record.tickets[number] ??= {});
  own.delivery = { ...(pull && { pull: { repository: pull.repository, number: pull.number, mergeCommit: pull.mergeCommit, url: pull.url ?? null } }), ...(duplicateOf !== undefined && { duplicateOf }), ...(notPlanned && { notPlanned: true }), evidence, closedAt: t.closedAt, maintainerRequest: { request: answer.request, url: answer.url, state: answer.state, answer: answer.text }, ...(prior && { replaces: { closedAt: prior.closedAt, time: prior.time } }), observedAt: snapshot.observedAt, time: new Date().toISOString() };
  log(record, "external-delivery", { ticket: number, ...(pull && { pull: `${pull.repository}#${pull.number}` }), ...(duplicateOf !== undefined && { duplicateOf }), ...(notPlanned && { notPlanned: true }), request: answer.request });
  return own.delivery;
}

export function finishedContainers(record, snapshot) {
  snapshot = withDeliveries(record, snapshot);
  const tickets = snapshot.tickets ?? [], childrenOf = new Map();
  for (const t of tickets) { if (!childrenOf.has(t.parent)) childrenOf.set(t.parent, []); childrenOf.get(t.parent).push(t); }
  const subIssuesFinished = (c) => !c.truncated && (childrenOf.get(c.number) ?? []).length > 0 && childrenOf.get(c.number).every(finished);
  function finished(t) {
    if (closedBeforeRun(record, t)) return true;
    if (!t.container) return t.state === "closed" && Boolean(t.delivered);
    return t.state === "closed" && t.stateReason === "completed" && subIssuesFinished(t);
  }
  const containers = tickets.filter((t) => t.container);
  return { ready: new Set(containers.filter((t) => t.state !== "closed" && subIssuesFinished(t)).map((t) => t.number)), closed: new Set(containers.filter(finished).map((t) => t.number)) };
}

const plannedNodes = (nodes) => nodes.filter((t) => !t.container || t.truncated);

const pullsFilter = (client, tickets = null, split = false) => {
  const cache = new Map(), created = new Map();
  const refsOf = (p) => (tickets === null ? (p.closingIssuesReferences ?? []).filter((r) => !r.repository?.name) : closingIn(p.closingIssuesReferences, tickets, tickets));
  const createdOf = (n) => { if (!created.has(n)) created.set(n, client.issue?.(n)?.created_at ?? null); return created.get(n); };
  const owns = (p, n) => ownsPull(p, n, split, split && p.closingIssuesReferences.length === 0 && branchTicket(p.headRefName) === n && p.createdAt ? createdOf(n) : null);
  return (n) => {
    if (!cache.has(n)) cache.set(n, client.pulls(n).map((p) => ({ ...p, closingIssuesReferences: refsOf(p) })).filter((p) => owns(p, n)));
    return cache.get(n);
  };
};

const labelNames = (issue) => (issue.labels ?? []).map((label) => (typeof label === "string" ? label : label?.name));

export function maintainerRequest({ labels } = readRepos().maintainer) {
  const names = new Set([labels.decision, labels.task]);
  return (issue) => labelNames(issue).some((name) => names.has(name));
}

export function wentAheadRequest({ labels } = readRepos().maintainer) {
  return (issue) => labelNames(issue).includes(labels.decidedWithoutYou);
}

export const requestMet = (blocker) => Boolean(blocker.request && (blocker.state === "closed" || blocker.wentAhead));

export const requestOwner = (record) => `orchestrate-issues #${record.issue}`;
const ASK_TOOL = ".agents/skills/ask-maintainer/maintainer-request.mjs";
const fileRequest = (record, ticket, kind) => `file a maintainer ${kind} request with ${ASK_TOOL} file, naming #${ticket} in its tickets and "${requestOwner(record)}" as its owner`;
const fileFirst = (record, ticket, kind) => `${fileRequest(record, ticket, kind)}, then pass its number with --maintainer-request`;

export function heldRequest(record, facts, ticket, { what, kinds = ["decision", "task"] }) {
  if (!facts) throw new Error(`${what} waits on the maintainer only through a filed request: ${fileFirst(record, ticket, kinds.length === 1 ? kinds[0] : "decision or task")}`);
  if (typeof facts !== "object" || !Number.isSafeInteger(facts.number)) throw new Error(`${what} takes a maintainer request's number, not typed text: ${fileFirst(record, ticket, kinds.length === 1 ? kinds[0] : "decision or task")}`);
  if (!kinds.includes(facts.kind)) throw new Error(`#${facts.number} is a maintainer ${facts.kind} request; ${what} needs a ${kinds.join(" or ")} request`);
  if (!facts.tickets.includes(ticket)) throw new Error(`Maintainer request #${facts.number} does not hold up #${ticket} (it blocks ${facts.tickets.map((n) => `#${n}`).join(", ") || "no ticket"}); ${fileFirst(record, ticket, facts.kind)}`);
  if (facts.holding !== ticket || facts.holds !== true) throw new Error(`GitHub does not block #${ticket} on maintainer request #${facts.number}, although the request names it, so the request holds nothing; ${fileFirst(record, ticket, facts.kind)}`);
  if (facts.owner !== requestOwner(record)) throw new Error(`Maintainer request #${facts.number} is owned by ${JSON.stringify(facts.owner)}, not by this run (${JSON.stringify(requestOwner(record))}), so this run would never read its answer or take its fallback; ${fileFirst(record, ticket, facts.kind)}`);
  if (facts.state === "withdrawn") throw new Error(`Maintainer request #${facts.number} was withdrawn; ${fileFirst(record, ticket, facts.kind)}`);
  return { number: facts.number, url: facts.url, title: facts.title, kind: facts.kind };
}

export const fallbackTaken = (facts) => Boolean(facts?.state === "went-ahead" && facts.wentAhead?.option && facts.wentAhead.at);
const fallbackOption = (marker) => `${marker.option}${marker.name ? ` · ${marker.name}` : ""}`;

export function recordedAnswer(facts, ticket, { what, kinds = ["decision"], fallback = false }) {
  if (typeof facts !== "object" || facts === null || !Number.isSafeInteger(facts.number)) throw new Error(`${what} takes the number of an answered maintainer request with --maintainer-request, never typed decision text: the words it carries are read from the request`);
  if (!kinds.includes(facts.kind)) throw new Error(`#${facts.number} is a maintainer ${facts.kind} request; ${what} needs a ${kinds.join(" or ")} request`);
  if (!facts.tickets.includes(ticket)) throw new Error(`Maintainer request #${facts.number} does not hold up #${ticket} (it blocks ${facts.tickets.map((n) => `#${n}`).join(", ") || "no ticket"}), so its answer is not a decision about it`);
  if (fallback && fallbackTaken(facts)) return { request: facts.number, url: facts.url, state: "went-ahead", text: `Maintainer request #${facts.number} has no answer from the maintainer; the run went ahead with its fallback ${fallbackOption(facts.wentAhead)} at ${stamp(facts.wentAhead.at)}. This is not the maintainer's decision: they may still keep or change it, and a change is acted on when it is recorded.` };
  if (!facts.answered && fallbackTaken(facts)) throw new Error(`Maintainer request #${facts.number} went ahead with its fallback, which is not the maintainer's decision; ${what} needs the maintainer's own answer, so it waits until they keep or change the fallback`);
  if (!facts.answered) throw new Error(`Maintainer request #${facts.number} has no answer yet: it is ${facts.state}; wait for it, reply to a question with revise, or take its fallback, as ask-maintainer describes`);
  if (!facts.recorded) throw new Error(`Maintainer request #${facts.number}'s answer is not recorded; run ${ASK_TOOL} record ${facts.number} before acting on it`);
  return { request: facts.number, url: facts.url, state: facts.state, text: answerText(facts) };
}

export function takeSnapshot({ repository, issue, tickets: ticketsRepository = repository, scope = null, flakeNumbers = [], repos = readRepos(), approver = approverLogin(repos) }, client) {
  const originMain = client.fetchMain();
  const worktrees = client.worktrees();
  const pullsOf = pullsFilter(client, ticketsRepository, repositoriesOf({ repository, ticketsRepository }).split);
  const mergedOnMain = (p) => Boolean(p.state === "MERGED" && p.mergeCommit?.oid && client.onMain(p.mergeCommit.oid));
  const delivered = (n) => pullsOf(n).some(mergedOnMain);
  const isRequest = maintainerRequest();
  const wentAhead = wentAheadRequest();
  const parent = client.issue(issue);
  const issues = new Map();
  const walked = walkSubIssues(issue, client, { tickets: ticketsRepository, pullsOf, root: parent, issues });
  const members = scope === null ? null : new Set(walked.filter((t) => t.number === scope || t.deliveredBy?.ticket === scope).map((t) => t.number));
  const inScope = (n) => members === null || members.has(n);
  const read = walked.map((t) => t.number).filter(inScope);
  const blocked = read.filter((n) => !hasNoBlockers(issues.get(n)));
  const fieldValues = (n) => (Array.isArray(issues.get(n)?.issue_field_values) ? issues.get(n).issue_field_values : null);
  const details = members === null ? read : [];
  const openPrs = details.flatMap((n) => pullsOf(n).filter((p) => p.state === "OPEN").map((p) => [p.number, n]));
  client.prefetch?.({ blockedBy: blocked, fields: details.filter((n) => !fieldValues(n)), comments: openPrs, checks: openPrs.map(([pr]) => pr), reviews: openPrs.map(([pr]) => pr) });
  const tickets = walked.map((node) => {
    const n = node.number, full = inScope(n), detailed = members === null;
    const prs = pullsOf(n).map((p) => ({ number: p.number, state: p.state, isDraft: p.isDraft, branch: p.headRefName, head: p.headRefOid, base: p.baseRefName, mergeCommit: p.mergeCommit?.oid ?? null, closes: (p.closingIssuesReferences ?? []).map((r) => r.number), ...(p.state === "MERGED" && { onMain: mergedOnMain(p) }), ...(p.state === "OPEN" && detailed && { checks: client.checks(p.number), approved: approvalOf(client.reviews(p.number), { login: approver, head: p.headRefOid }) !== null }) }));
    if (node.state === "open" && node.stateReason === "reopened" && full) {
      const landed = prs.filter((p) => p.onMain && p.closes.includes(n));
      if (landed.length && client.mergedAt) {
        const reopens = (client.timeline(n) ?? []).filter((e) => e.event === "reopened").map((e) => Date.parse(e.created_at)).filter(Number.isFinite);
        const lastReopen = reopens.length ? Math.max(...reopens) : null;
        for (const p of landed) { const merged = Date.parse(client.mergedAt(p.number) ?? ""); p.reopenedAfter = lastReopen !== null && Number.isFinite(merged) && lastReopen > merged; }
      }
    }
    const { effort, priority } = !detailed ? { effort: null, priority: null } : fieldValues(n) ? fieldOptions(fieldValues(n)) : client.fields(n);
    return {
      ...node, effort, priority,
      delivered: node.state === "closed" && prs.some((p) => p.onMain),
      blockers: full && !hasNoBlockers(issues.get(n)) ? client.blockedBy(n).map((b) => (isRequest(b) ? { number: b.number, state: b.state, delivered: false, request: true, ...(b.state === "open" && wentAhead(b) && fallbackCommitted(b, client.timeline(b.number)) && { wentAhead: true }) } : { number: b.number, state: b.state, delivered: b.state === "closed" && delivered(b.number) })) : [],
      prs, worktrees: worktrees.filter((w) => branchTicket(w.branch) === n),
    };
  });
  const byNumber = new Map(tickets.map((t) => [t.number, t]));
  for (const t of tickets) {
    if (!t.deliveredBy) continue;
    const s = byNumber.get(t.deliveredBy.ticket);
    if (t.deliveredBy.pr === null) t.deliveredBy.pr = s.prs.filter((p) => branchTicket(p.branch) === s.number && viablePr(p)).sort(byPreference)[0]?.number ?? null;
    const pr = t.deliveredBy.pr === null ? null : s.prs.find((p) => p.number === t.deliveredBy.pr);
    t.deliveredBy.merged = Boolean(pr && pr.state === "MERGED" && pr.mergeCommit && client.onMain(pr.mergeCommit));
    t.delivered = t.state === "closed" && t.deliveredBy.merged;
  }
  for (const t of tickets) for (const b of t.blockers) { const x = byNumber.get(b.number); if (x?.deliveredBy) b.delivered = x.delivered; }
  const treeNumbers = new Set(tickets.map((t) => t.number));
  const wantedFlakes = [...new Set((flakeNumbers ?? []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0 && !treeNumbers.has(n)))].filter((n) => scope === null || scope === n);
  const flakes = wantedFlakes.map((n) => {
    const raw = client.issue(n);
    const parentNumber = typeof client.parentOf === "function" ? client.parentOf(n) : raw.parent ?? null;
    const prs = pullsOf(n).map((p) => ({ number: p.number, state: p.state, isDraft: p.isDraft, branch: p.headRefName, head: p.headRefOid, base: p.baseRefName, mergeCommit: p.mergeCommit?.oid ?? null, closes: (p.closingIssuesReferences ?? []).map((r) => r.number), ...(p.state === "MERGED" && { onMain: mergedOnMain(p) }), ...(p.state === "OPEN" && scope === null && { checks: client.checks(p.number), approved: approvalOf(client.reviews(p.number), { login: approver, head: p.headRefOid }) !== null }) }));
    const { effort, priority } = scope !== null ? { effort: null, priority: null } : Array.isArray(raw.issue_field_values) ? fieldOptions(raw.issue_field_values) : client.fields(n);
    return {
      number: n,
      title: raw.title ?? "",
      state: String(raw.state ?? "open").toLowerCase(),
      stateReason: raw.state_reason ?? null,
      closedAt: raw.closed_at ?? null,
      type: raw.type?.name ?? null,
      labels: labelNames(raw),
      parent: parentNumber,
      container: false,
      effort,
      priority,
      delivered: String(raw.state ?? "").toLowerCase() === "closed" && prs.some((p) => p.onMain),
      blockers: !hasNoBlockers(raw) ? client.blockedBy(n).map((b) => (isRequest(b) ? { number: b.number, state: b.state, delivered: false, request: true } : { number: b.number, state: b.state, delivered: b.state === "closed" && delivered(b.number) })) : [],
      prs,
      worktrees: worktrees.filter((w) => branchTicket(w.branch) === n),
    };
  });
  return { repository, issue: { number: issue, state: parent.state, title: parent.title, type: parent.type?.name ?? null, criteria: parseCriteria(parent.body), acceptanceSha256: acceptanceHash(parent.body) }, observedAt: new Date().toISOString(), originMain, ...(scope !== null && { scope: { ticket: scope } }), ...(client.mainRuns && { mainCi: mainState(client) }), tickets, ...(flakes.length ? { flakes } : {}) };
}

const scopeLine = (t) => [`#${t.number}`, t.state, ...(t.state === "closed" ? [t.stateReason, t.closedAt].filter(Boolean) : [])].join(" ");

export function readIssueScope({ issue, tickets = null, split = false }, client) {
  const slices = plannedNodes(walkSubIssues(issue, client, { tickets, split, root: client.issue(issue) })).map(scopeLine);
  return { slices: slices.sort(), acceptanceSha256: acceptanceHash(client.issue(issue).body) };
}
export const snapshotScope = (snapshot) => ({ slices: plannedNodes(snapshot.tickets).map(scopeLine).sort(), acceptanceSha256: snapshot.issue.acceptanceSha256 ?? null });

function openPending(owner) {
  const o = owner.opened, last = o?.steps?.at(-1);
  if (!o || o.session || !last || last.state === "failed") return null;
  const app = `local_${o.sessionId}`;
  if (last.state === "requested") return `the open of session ${o.sessionId} was requested; confirm ${app} in the app's session list and record it with opened --session ${app}`;
  return `the open of session ${o.sessionId} has ${last.state === "intent" ? "no recorded outcome" : `an uncertain outcome (${last.reason})`}; look for ${app} in the app's session list and record it with opened if it is there, and never run open again`;
}

function transcriptOf(owner) {
  const handle = owner.handle;
  if (handle.kind === "process") return handle.launchDir ? path.join(handle.launchDir, "out.jsonl") : `process ${handle.pid}'s output`;
  return `${handle.kind} ${handle.id}`;
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const STRICT_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
function fencedLines(lines, { strict = false } = {}) {
  const pattern = strict ? STRICT_FENCE : FENCE;
  let fence = null, comment = false;
  return lines.map((line) => {
    if (comment) { if (line.includes("-->")) comment = false; return true; }
    if (!strict && !fence && /^\s{0,3}<!--/.test(line)) {
      comment = !line.slice(line.indexOf("<!--") + 4).includes("-->");
      return true;
    }
    const marker = pattern.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && (!strict || !marker[2].trim())) fence = null;
      return true;
    }
    if (!marker || (strict && marker[1][0] === "`" && marker[2].includes("`"))) return false;
    fence = marker[1];
    return true;
  });
}
const headingLevels = (lines) => { const fenced = fencedLines(lines); return lines.map((l, i) => (fenced[i] ? 0 : /^(#{1,6})\s/.exec(l)?.[1].length ?? 0)); };
export function acceptanceSection(body) {
  const lines = String(body ?? "").split(/\r?\n/), levels = headingLevels(lines);
  const start = lines.findIndex((l, i) => levels[i] > 0 && /^#{1,6}\s+Acceptance criteria\s*$/i.test(l.trim()));
  if (start < 0) return null;
  const end = levels.findIndex((level, i) => i > start && level > 0 && level <= levels[start]);
  return lines.slice(start + 1, end < 0 ? undefined : end);
}
export const acceptanceHash = (body) => { const s = acceptanceSection(body); return s === null ? null : createHash("sha256").update(s.map((l) => l.trimEnd()).join("\n").trim()).digest("hex"); };
const LIST_MARKER = String.raw`^\s*(?:>\s*)*(?:[-+*]|\d{1,9}[.)])`;
const LIST_ITEM = new RegExp(String.raw`${LIST_MARKER}\s`);
const TASK_ITEM = new RegExp(String.raw`${LIST_MARKER}\s+\[[ xX]\]\s+(.*\S)\s*$`);
export function parseCriteria(body) {
  const items = [];
  let open = false;
  const section = acceptanceSection(body) ?? [], fenced = fencedLines(section);
  for (const [i, l] of section.entries()) {
    if (fenced[i]) { open = false; continue; }
    const m = TASK_ITEM.exec(l);
    if (m) { items.push([m[1]]); open = true; continue; }
    if (open && /^\s+\S/.test(l) && !LIST_ITEM.test(l)) { items.at(-1).push(l.trim()); continue; }
    if (/\S/.test(l)) open = false;
  }
  return items.map((parts, i) => ({ index: i + 1, text: parts.join(" ") }));
}
const sameCriteria = (a, b) => JSON.stringify(a.map((c) => c.text ?? c.criterion)) === JSON.stringify(b.map((c) => c.text ?? c.criterion));

export function verificationGaps(record, snapshot, { running = null } = {}) {
  const v = (record.verifications ?? []).at(-1);
  if (v?.verdict !== "complete") return ["the latest verification is not complete"];
  snapshot = withDeliveries(record, snapshot);
  const gaps = [];
  if (JSON.stringify(deliveryIdentities(record, snapshot)) !== JSON.stringify(v.deliveries ?? {})) gaps.push("the recorded deliveries changed since the verification");
  if (snapshot.originMain !== v.mainSha) gaps.push(`origin/main is ${snapshot.originMain}, not the verified ${v.mainSha}`);
  if (!Array.isArray(snapshot.issue?.criteria) || !sameCriteria(snapshot.issue.criteria, v.criteria) || snapshot.issue.acceptanceSha256 !== v.acceptanceSha256) gaps.push("the parent issue's acceptance criteria changed");
  const slices = (snapshot.tickets ?? []).filter((t) => !t.container);
  const list = (ns) => [...ns].sort((a, b) => a - b).map((n) => `#${n}`).join(", ");
  if (list(slices.map((t) => t.number)) !== list(v.tickets ?? [])) gaps.push(`the parent issue's slices are ${list(slices.map((t) => t.number)) || "none"}, not the verified ${list(v.tickets ?? []) || "none"}`);
  for (const t of slices) if (!(t.state === "closed" && t.delivered) && !closedBeforeRun(record, t)) gaps.push(`#${t.number} is no longer closed with its deliverable on main`);
  const open = (record.operations ?? []).filter((o) => o.id !== running && OPEN_OPERATION.has(o.state));
  if (open.length) gaps.push(`${open.map((o) => (o.kind === "close" ? `closing issue #${o.pr} (${o.id})` : `${o.kind} ${o.id} of PR #${o.pr}`)).join(", ")} ${open.length > 1 ? "are" : "is"} unsettled; settle it with checkpoint.mjs reconcile-operations`);
  gaps.push(...filedActions(record).map((f) => `#${f.number} ${f.unplaced ? "was triaged separate with no umbrella it was attached under; triage it again with issue-run.mjs triage --under, or record maintainer" : f.action === "triage-filed" ? "was filed during the run and has no triage outcome; triage it with issue-run.mjs triage" : `is named as filed in #${f.from}'s writer's report but not recorded; confirm it with issue-run.mjs filed and triage it, or dismiss it with GitHub's evidence`}`));
  return gaps;
}
export const verificationHolds = (record, snapshot) => verificationGaps(record, snapshot).length === 0;

export function remainingFor(record, complete) {
  if (complete) return ["Every slice is delivered (merged on main, or recorded with the maintainer's confirmation) and the parent issue's acceptance criteria were verified on main; close the parent issue with integration.mjs close-issue if it is still open, and give the final report."];
  return [
    `Review rounds, extensions and acceptance of unreviewed corrections are the coordinator's decision; the coordinator publishes each decision with review-checkpoint.mjs on ${repositoriesOf(record).split ? "the slice's ticket, its review thread" : "the PR"}.`,
    coordinatorMerges(record)
      ? "A PR ready and approved at its current head merges only through integration.mjs's merge gate; a ready PR without that approval is still under review. Required CI must pass, current main's relevant push Test Suite state must not be red, and no coordinator maintainer or repair hold may be in force. The PR head need only contain current main if branch protection requires it. Main's post-merge push run checks the combination that lands. Dependent tickets become eligible once a blocker's merge commit is on origin/main."
      : "PRs ready and approved at their current head wait for the maintainer to merge them, since the invocation stops at finished pull requests; a ready PR without that approval is still under review; dependent tickets become eligible only once a blocker's merged deliverable is on origin/main.",
    "The run record is local to this coordinator's machine; another machine, account or harness continues only from a checkpoint saved on the parent issue's state branch, and work a writer has not pushed or snapshotted stays on its own host.",
    "Once every slice is delivered (merged on main, or recorded with external-delivery), the parent issue's own acceptance criteria are verified on main with integration.mjs verify-issue; the parent issue is complete only when that verification passes, never from merged PRs alone. A parent whose body has no \"Acceptance criteria\" section is refused there, with the section to add named, and stays open.",
    ...(record.operations ?? []).filter((o) => o.kind === "close" && OPEN_OPERATION.has(o.state)).map((o) => `Closing issue #${o.pr} (${o.id}) is ${o.state}: settle it with checkpoint.mjs reconcile-operations from a fresh snapshot before any other attempt.`),
    ...filedActions(record).map((f) => `#${f.number} (${f.action}): ${f.reason}.`),
  ];
}

const OPEN_OPERATION = new Set(["intent", "uncertain"]);
export const DECIDERS = ["maintainer", "coordinator"];

export const waitKey = (entry) => (entry.action === "await-maintainer" ? `pr:${entry.pr}` : `reason:${createHash("sha256").update(entry.reason).digest("hex").slice(0, 16)}`);
const waitKind = (entry) => (entry.action === "await-maintainer" ? "task" : entry.action === "decision-needed" && entry.decides === "maintainer" ? "decision" : null);

function askMaintainer(record, snapshot, tickets) {
  const byNumber = new Map(snapshot.tickets.map((t) => [t.number, t]));
  for (const entry of tickets) {
    const triage = Object.hasOwn(entry, "triageRequest");
    const triageRequest = entry.triageRequest ?? null;
    delete entry.triageRequest;
    const kind = waitKind(entry);
    if (!kind) continue;
    const key = waitKey(entry);
    const asked = triage ? triageRequest : (record.tickets?.[entry.number]?.waits ?? []).filter((w) => w.key === key).at(-1)?.request ?? null;
    const what = kind === "task" ? `a maintainer task request asking the maintainer to merge PR #${entry.pr}` : "a maintainer decision request asking the question this reason raises";
    const fileIt = `${fileRequest(record, entry.number, kind)} (${what}), then record it with issue-run.mjs asked --plan <this plan> --ticket ${entry.number} --maintainer-request <its number>, and the plan names it here`;
    if (!asked) {
      entry.maintainerRequest = { file: kind, key, ...(kind === "task" && { pr: entry.pr }), ...(triage && { triage: true }) };
      entry.reason += `; the maintainer has no request for it yet: ${fileIt}`;
      continue;
    }
    const blocker = (byNumber.get(entry.number)?.blockers ?? []).find((b) => b.request && b.number === asked.number);
    if (!blocker) {
      entry.maintainerRequest = { file: kind, key, ...(kind === "task" && { pr: entry.pr }), ...(triage && { triage: true }), unlinked: asked.number };
      entry.reason += `; its maintainer request #${asked.number} no longer blocks it on GitHub, so it holds nothing: ${fileIt}`;
      continue;
    }
    const state = blocker.state === "closed" ? `is closed: read it, then record its answer and act on it; only when read reports it withdrawn, unclear or will not be done, reopen an unclear one with revise or ${fileIt.replace(", and the plan names it here", ", which reads it again before replacing it")}` : blocker.wentAhead ? "went ahead without the maintainer: act on its fallback, and record their answer once they keep or change it" : "is open: the maintainer has not answered";
    entry.maintainerRequest = { filed: { number: asked.number, state: blocker.state, ...(blocker.wentAhead && { wentAhead: true }) }, ...(!triage && { key }) };
    entry.reason += `; maintainer request #${asked.number} ${state}`;
  }
}

function askedWait(record, number, entry) {
  const asking = entry.maintainerRequest ?? {};
  if (asking.file) return { kind: asking.file, key: asking.key, pr: asking.pr };
  const closed = asking.filed?.state === "closed" ? asking.filed.number : null;
  if (closed === null) throw new Error(`The plan does not ask for a maintainer request for #${number}${asking.filed ? `: it already waits on #${asking.filed.number}` : ""}`);
  const tied = (record.tickets?.[number]?.waits ?? []).filter((w) => w.key === asking.key).at(-1);
  if (!asking.key || tied?.request.number !== closed) throw new Error(`The plan entry's wait for #${number} is not tied to maintainer request #${closed} in the record; plan again`);
  return { kind: tied.request.kind ?? (entry.action === "await-maintainer" ? "task" : "decision"), key: tied.key, pr: tied.pr, closed };
}

const ended = (facts) => ENDED.includes(facts?.state) || facts?.holds === false;
const endedText = "only a request read as withdrawn, unclear or will not be done, or one GitHub no longer blocks the ticket on, is replaced";

function replaceRaised(record, number, outcome, { maintainerRequest, previousRequest }) {
  const old = outcome.maintainerRequest ?? null;
  if (old && (previousRequest?.number !== old.number || !ended(previousRequest))) throw new Error(`#${number} was raised with the maintainer in request #${old.number}, which is ${previousRequest?.number === old.number ? previousRequest.state : "unread"}; record its answer and act on it: ${endedText}`);
  const filed = heldRequest(record, maintainerRequest, number, { what: `Replacing the request #${number} was raised with`, kinds: ["decision"] });
  record.filed[number].outcome = { ...outcome, maintainerRequest: filed, ...(old && { replaced: [...(outcome.replaced ?? []), old] }) };
  log(record, "asked", { ticket: number, triage: true, maintainerRequest: filed.number, ...(old && { replaced: old.number }) });
  return { request: filed.number };
}

export function asked(record, { plan: planFile, ticket: number, maintainerRequest, previousRequest }) {
  const outcome = record.filed?.[number]?.outcome;
  if (outcome?.kind === "maintainer") return replaceRaised(record, number, outcome, { maintainerRequest, previousRequest });
  if (!planFile) throw new Error(`--plan must name the plan whose entry for #${number} asks for a maintainer request`);
  const entry = planEntry(readPlan(planFile, record), number, ["decision-needed", "await-maintainer"]);
  const wait = askedWait(record, number, entry);
  if (wait.closed !== undefined && (previousRequest?.number !== wait.closed || !ended(previousRequest))) throw new Error(`#${number} waits on maintainer request #${wait.closed}, which is ${previousRequest?.number === wait.closed ? previousRequest.state : "closed"}; record its answer and act on it: ${endedText}`);
  const filed = heldRequest(record, maintainerRequest, number, { what: `Recording the request #${number}'s ${entry.action} entry waits on`, kinds: [wait.kind] });
  const ticket = ticketOf(record, number);
  (ticket.waits ??= []).push({ key: wait.key, action: entry.action, ...(wait.pr && { pr: wait.pr }), request: filed, time: new Date().toISOString() });
  log(record, "asked", { ticket: number, key: wait.key, maintainerRequest: filed.number, ...(wait.closed !== undefined && { replaced: wait.closed }) });
  return { request: filed.number };
}

export const finishedPull = (pr) => pr?.state === "OPEN" && pr.isDraft === false && pr.approved === true;
const reviewState = (pr) => (pr.isDraft ? "draft" : "ready and unapproved");
function readyAction(record, pr, why = "") {
  const op = (record.operations ?? []).find((o) => o.pr === pr.number && o.kind !== "close" && OPEN_OPERATION.has(o.state));
  if (op) return ["reconcile-pending", `${op.kind} ${op.id} of PR #${pr.number} at ${op.expectHead} is ${op.state}; settle it with checkpoint.mjs reconcile-operations from a fresh snapshot before any retry`];
  if (!finishedPull(pr)) return null;
  if (coordinatorMerges(record)) return ["merge-gate", `PR #${pr.number} is ready and approved at ${pr.head}${why}; run integration.mjs gate, and merge only when it admits that head`];
  return ["await-maintainer", `PR #${pr.number} is ready and approved at ${pr.head}${why}; the invocation stops at finished pull requests, so the maintainer merges it`];
}

const latestWriterStart = (owner) => Date.parse(owner.resumes?.at(-1)?.time ?? owner.since);
const reportedSince = (own) => (own.results ?? []).some((r) => Date.parse(r.time) >= latestWriterStart(own.owner));

function idleReleaseReport(own, status, observations) {
  const owner = own.owner;
  if (status.status !== "waiting" || owner.handle.kind !== "session" || owner.mismatch || owner.resuming || own.pending || openPending(owner) || openRequests(own).length) return null;
  if (owner.brief?.state === "intent" || owner.contact?.state === "intent") return null;
  const observedHost = observations?.sessions?.[owner.handle.id]?.host;
  if (observedHost && owner.handle.host && observedHost !== owner.handle.host) return null;
  const last = own.results?.at(-1);
  const reportedAt = Date.parse(last?.time);
  if (!(reportedAt >= latestWriterStart(owner)) || !isTicketNumber(last.report?.pr)) return null;
  const deliveries = [owner.brief, owner.contact, ...requestsForOwner(own).map((r) => r.answer)];
  if (deliveries.some((d) => d?.state === "delivered" && !(reportedAt > Date.parse(d.time)))) return null;
  return last.report;
}

const writerPull = (owner, report, number, branch) => number === report.pr && (!owner.branch || owner.branch === branch);

export const writerKnownEnded = (own) => !own.owner && !own.pending && Boolean(own.history?.some((h) => h.released || h.ended || h.priorEnded));

export const MAX_ACTIVE_FLAKES_PER_RUN = 1;

export function registerFlake(record, { ticket: number, source = "ci", runId = null, pr = null }) {
  if (!isTicketNumber(number)) throw new Error("--ticket must be the flake Bug's positive issue number");
  if (number === record.issue) throw new Error(`#${number} is this run's parent issue, not a cross-tree flake Bug`);
  const existing = (record.flakes ??= {})[number];
  if (existing) return existing;
  const entry = {
    ticket: number,
    source,
    ...(runId !== null && { runId }),
    ...(pr !== null && { pr }),
    addedAt: new Date().toISOString(),
  };
  record.flakes[number] = entry;
  log(record, "flake-registered", entry);
  return entry;
}

function externalFlakeOwner(record, number, machine) {
  for (const entry of machine?.records ?? []) {
    if (!entry?.record || entry.record.runId === record.runId) continue;
    const other = entry.record;
    const t = other.tickets?.[number];
    if (t?.owner || t?.pending) {
      return `coordinator ${other.coordinator?.session ?? other.runId} (issue #${other.issue}) already owns a writer or pending start on #${number}`;
    }
  }
  return null;
}

export const RANKED_ACTIONS = new Set(["dispatch", "adopt-pr", "adopt-worktree"]);

export function planDispatch({ record, snapshot, observations = {}, preflights = [], freeBytes, defaults, host = os.hostname(), identify = processIdentity, now = Date.now(), env = process.env, machine, artifactScanMs = ARTIFACT_SCAN_MS }) {
  if (snapshot.repository !== record.repository || snapshot.issue.number !== record.issue) throw new Error("The snapshot is of another repository or parent issue");
  snapshot = withDeliveries(record, snapshot);
  const routes = routeOptions(record.writer.model, defaults);
  const tickets = [], eligible = [], existingWork = [];
  const sweep = { read: [], notRead: [] };
  const interval = (record.checkIn?.interval ?? CHECK_IN_MINUTES) * 60000;
  const heldPlaces = new Set();
  const holdPlace = (number, own) => heldPlaces.add(writerPlace(record, number, own));
  const add = (ticket, action, reason, { decides, ...extra } = {}) => {
    if (action === "decision-needed" && !DECIDERS.includes(decides)) throw new Error(`#${ticket.number}'s decision-needed entry names no decider`);
    const assigned = record.ticketWriters?.[ticket.number];
    const entry = { number: ticket.number, title: ticket.title, effort: assigned?.effort ?? writerEffortOf(ticket.effort), ...(assigned && { model: assigned.model }), action, reason, ...(action === "decision-needed" && { decides }), ...extra };
    tickets.push(entry);
    return entry;
  };
  const chooseRoute = (t) => {
    const { model, effort } = ticketWriterOf(record, t.number, t.effort);
    const verdictOf = (route) => preflights.filter((p) => p.route === route && p.model === model).flatMap((p) => p.verdicts).find((v) => v.ticket === t.number && v.effort === effort);
    const reasons = [];
    for (const r of routeOptions(model, defaults)) {
      const v = verdictOf(r.route);
      if (!v) { reasons.push(`${r.route}: no preflight result for ${model} at ${effort}`); continue; }
      if (v.verdict !== "available" && v.verdict !== "confirmed") { reasons.push(`${r.route}: ${v.reason}`); continue; }
      return { model, effort, chosen: { ...r, launch: v.launch }, reasons };
    }
    for (const route of new Set(preflights.map((p) => p.route))) if (retiredReason(route, defaults)) reasons.push(retiredReason(route, defaults));
    return { model, effort, chosen: null, reasons };
  };
  const startWith = (choice) => ({ route: choice.chosen.route, model: choice.model, effort: choice.effort, ...(choice.chosen.launch && { launch: choice.chosen.launch }) });
  const unlaunchable = modeBlock(record);
  const pendingNext = (p) => {
    if (p.host && p.host !== host) return `${p.operation} ${p.launchId} on ${p.route} was claimed on ${p.host} and has no recorded outcome; settle it on that host (reconcile there, or withdraw --observed-on ${p.host} with what was observed there) before any retry`;
    const retired = retiredReason(p.route, defaults);
    return `launch ${p.launchId} on ${p.route} has no confirmed outcome; ${DETACHED_ROUTES.has(p.route) ? "run reconcile" : `find the started writer and record it with launched, or withdraw with evidence that none started${retired ? `, and never retry it there, since ${retired}` : ""}`} before any retry`;
  };
  const historic = new Set(snapshot.tickets.filter((t) => closedBeforeRun(record, t)).map((t) => t.number));
  const containers = finishedContainers(record, snapshot);
  const met = (b) => b.delivered || requestMet(b) || historic.has(b.number) || containers.closed.has(b.number);
  const undelivered = (t) => t.blockers.filter((b) => !met(b));
  const blockerState = (b) => (b.request ? "an open maintainer request" : b.state === "closed" ? "closed, but no merged deliverable is on origin/main" : "open");
  const waitingFor = (blockers) => `waiting for ${blockers.map((b) => `#${b.number} (${blockerState(b)})`).join(", ")}`;
  const parentOf = new Map(snapshot.tickets.map((t) => [t.number, t.parent]));
  const heldContainers = new Set();
  const heldAncestor = (t) => { for (let p = t.parent; p !== undefined && p !== snapshot.issue.number; p = parentOf.get(p)) if (heldContainers.has(p)) return p; return null; };
  const heldDeliverers = new Map();
  for (const t of snapshot.tickets) {
    if (!t.deliveredBy) continue;
    const own = record.tickets[t.number] ?? {};
    if (own.owner || own.pending || (t.worktrees.length && !writerKnownEnded(own))) {
      if (!heldDeliverers.has(t.deliveredBy.ticket)) heldDeliverers.set(t.deliveredBy.ticket, []);
      heldDeliverers.get(t.deliveredBy.ticket).push(t.number);
    }
  }
  const heldDelivery = (n) => heldDeliverers.get(n) ?? null;
  const blockedDeliverers = new Map();
  const deliveredBySlice = new Map(snapshot.tickets.filter((t) => t.deliveredBy).map((t) => [t.number, t.deliveredBy.ticket]));
  for (const t of snapshot.tickets) {
    if (!t.deliveredBy || t.delivered || historic.has(t.number)) continue;
    const s = t.deliveredBy.ticket;
    for (const b of t.blockers) {
      if (met(b) || b.number === s || deliveredBySlice.get(b.number) === s) continue;
      if (!blockedDeliverers.has(s)) blockedDeliverers.set(s, []);
      blockedDeliverers.get(s).push({ ticket: t.number, blocker: b });
    }
  }
  const blockedDelivery = (n) => blockedDeliverers.get(n) ?? null;
  const triageHold = (t) => {
    const triaged = record.filed?.[t.number]?.outcome;
    if (triaged?.kind === "maintainer") return { action: "decision-needed", decides: "maintainer", triageRequest: triaged.maintainerRequest ?? null, reason: `filed during the run and raised with the maintainer: "${triaged.question}"; no writer starts on it until their answer is recorded with triage or interim` };
    if (triaged?.kind !== "completes") return null;
    const fixOf = snapshot.tickets.find((x) => x.number === triaged.slice);
    if (!fixOf) return { action: "decision-needed", decides: "coordinator", reason: `it completes #${triaged.slice}'s fix (${triaged.reason}), but #${triaged.slice} is not in the parent's tree, so whether its PR made the proper fix is unknown; re-triage the ticket or restore #${triaged.slice}` };
    if (met(fixOf)) return null;
    return { action: "wait-dependency", waitingFor: [fixOf.number], reason: `it completes #${fixOf.number}'s fix (${triaged.reason}); ${triaged.interim ? `the maintainer accepted #${fixOf.number}'s narrow fix as an interim, so this ticket removes it once #${fixOf.number}'s PR has merged` : `#${fixOf.number}'s writer makes the proper fix in its PR with a closing reference to #${t.number}, which delivers it`}` };
  };
  const blockedText = (list) => list.map((x) => `#${x.ticket}, which its PR delivers, waits for #${x.blocker.number} (${blockerState(x.blocker)})`).join("; ");
  const statuses = new Map();
  const statusOf = (n, owner) => { if (!statuses.has(n)) statuses.set(n, ownerStatus(owner, observations, { host, identify })); return statuses.get(n); };
  for (const t of snapshot.tickets) {
    const own = record.tickets[t.number] ?? {};
    const open = t.prs.filter((p) => p.state === "OPEN");
    if (t.deliveryConflict && !t.recordedDelivery) {
      const reserves = Boolean(own.owner || own.pending || (t.worktrees.length && !writerKnownEnded(own)));
      if (reserves) holdPlace(t.number, own);
      add(t, "decision-needed", `${t.deliveryConflict.map((n) => `#${n}`).join(" and ")} both claim it (by an open or merged PR or a body closing reference), so which slice delivers it is the maintainer's decision; it is not dispatched meanwhile${reserves ? ", and its writer, pending start or worktree keeps a place until it is settled" : ""}`, { decides: "maintainer", deliveryConflict: t.deliveryConflict, ...(reserves && { reserves: true }) });
      continue;
    }
    if (t.claimInvalid && !t.recordedDelivery) {
      const c = t.claimInvalid, reserves = Boolean(own.owner || own.pending || (t.worktrees.length && !writerKnownEnded(own)));
      if (reserves) holdPlace(t.number, own);
      add(t, "decision-needed", `#${c.ticket}'s ${c.via === "pr" ? "PR" : "body"} claims it, but #${c.ticket} cannot deliver it (${c.reason}); remove the closing reference or move the work to a slice that delivers it, since it is not dispatched meanwhile${reserves ? ", and its writer, pending start or worktree keeps a place until it is settled" : ""}`, { decides: "maintainer", claimInvalid: c, ...(reserves && { reserves: true }) });
      continue;
    }
    if (t.deliveredBy) {
      const d = t.deliveredBy, by = `#${d.ticket}'s PR${d.pr ? ` #${d.pr}` : ""}`;
      const how = { "sub-issue": `a Bug under slice #${d.ticket}`, body: `#${d.ticket}'s body claims it with a closing keyword`, pr: "that PR closes it" }[d.via];
      if (own.owner || own.pending) { holdPlace(t.number, own); add(t, "decision-needed", `the record holds a writer or pending start for it, but ${by} delivers it (${how}); settle that writer, since the ticket is never dispatched, and #${d.ticket} waits until it is settled`, { decides: "coordinator", deliveredBy: d }); continue; }
      if (t.worktrees.length && !writerKnownEnded(own)) { holdPlace(t.number, own); add(t, "adopt-worktree", `worktree ${t.worktrees.map((w) => w.path).join(", ")} holds work on it although ${by} delivers it (${how}); find that writer and record it with adopt, then release it once it ends, and #${d.ticket} waits until it is settled`, { worktrees: t.worktrees, reserves: true, deliveredBy: d }); continue; }
      if (t.state === "closed" && !t.delivered && closedBeforeRun(record, t)) { add(t, "done", HISTORY, { history: true }); continue; }
      if (t.state === "closed") { add(t, t.delivered ? "done" : "decision-needed", t.recordedDelivery ? deliveryText(t.recordedDelivery) : t.delivered ? `delivered by ${by}, merged on origin/main` : `closed without a merged deliverable on origin/main, although ${by} delivers it; confirm whether the ticket is complete`, { decides: "maintainer", deliveredBy: d }); continue; }
      if (d.merged) { add(t, "decision-needed", `${by} is merged on origin/main, but GitHub left it open, so that PR's body may lack its closing reference; close it by hand once the merge delivers it, or confirm what remains`, { decides: "coordinator", deliveredBy: d }); continue; }
      add(t, "delivered-by", `${by} delivers it (${how}): it is never dispatched and holds no writer place, and it is done once that PR's merge commit is on origin/main and GitHub has closed it`, { deliveredBy: d });
      continue;
    }
    if (t.container && t.claimedContainer) {
      const c = t.claimedContainer;
      const existing = !own.owner && !own.pending && (open.length || t.worktrees.length) && !writerKnownEnded(own);
      const holds = Boolean(own.owner || own.pending || existing);
      if (holds) { heldContainers.add(t.number); holdPlace(t.number, own); }
      const work = existing ? `; existing work on it (${[...open.map((p) => `PR #${p.number}`), ...t.worktrees.map((w) => w.path)].join(", ")}) may still have a writer, so find it and record it with adopt, and its sub-issues wait until it is settled` : holds ? "; its recorded writer or pending start keeps a place and holds its sub-issues until settled" : "";
      add(t, "decision-needed", `${c.tickets ? `${c.tickets.map((n) => `#${n}`).join(" and ")} both claim it` : `#${c.ticket}'s ${c.via === "pr" ? "PR" : "body"} claims it`}, but it has sub-issues of its own, which are planned individually; remove the closing reference, or settle which slice carries that work${work}`, { decides: "maintainer", claimedContainer: c, ...(holds && { reserves: true }), ...(existing && { worktrees: t.worktrees, ...(open.length && { pr: open[0].number }) }) });
      continue;
    }
    if (t.container) {
      if (own.owner || own.pending) {
        heldContainers.add(t.number);
        holdPlace(t.number, own);
        const held = own.owner ? `writer ${own.owner.handle.id ?? own.owner.handle.pid} (${statusOf(t.number, own.owner).status})` : `pending ${own.pending.operation} ${own.pending.launchId}`;
        add(t, "decision-needed", `the ticket gained sub-issues while ${held} holds it; settle that writer before its sub-issues are dispatched`, { decides: "coordinator" });
      } else if (open.length || t.worktrees.length) {
        const reserves = !writerKnownEnded(own);
        if (reserves) { holdPlace(t.number, own); heldContainers.add(t.number); }
        const action = open.length ? "adopt-pr" : "adopt-worktree";
        add(t, action, `the ticket gained sub-issues while existing work on it (${[...open.map((p) => `PR #${p.number}`), ...t.worktrees.map((w) => w.path)].join(", ")}) may still have a writer; find that writer and record it with adopt, then settle it before its sub-issues are dispatched`, { ...(open.length && { pr: open[0].number, rounds: open[0].rounds, branch: open[0].branch }), worktrees: t.worktrees, container: true, continueBlocked: "the ticket is now a container; its sub-issues are planned individually" });
      } else if (t.truncated) add(t, "decision-needed", "its sub-issues nest deeper than GitHub's limit, so the snapshot could not read them", { decides: "maintainer" });
      else if (containers.ready.has(t.number)) {
        const unmet = record.containers?.[t.number];
        add(t, "close-container", unmet ? `every sub-issue is delivered, but it stays open: the check on main ${unmet.mainSha} found ${unmet.unmet.map((c) => `"${c.criterion}" unmet (${c.gap})`).join("; ")}; check its criteria on main again once that is true` : "every sub-issue is delivered; check its acceptance criteria on main and close it with integration.mjs close-container", unmet ? { unmet: unmet.unmet, checkedOn: unmet.mainSha } : {});
      } else add(t, "container", containers.closed.has(t.number) ? "closed with every sub-issue delivered" : "its own sub-issues are planned individually");
      continue;
    }
    if (t.state === "closed" && !t.delivered && closedBeforeRun(record, t)) { add(t, "done", HISTORY, { history: true }); continue; }
    if (t.state === "closed") {
      if (own.owner || own.pending) holdPlace(t.number, own);
      if (own.pending) { add(t, "reconcile-pending", `closed, but ${pendingNext(own.pending)}`, { pending: own.pending }); continue; }
      const lingering = !own.owner && !own.pending && t.worktrees.length > 0 && !writerKnownEnded(own);
      if (lingering) holdPlace(t.number, own);
      const base = t.recordedDelivery ? `closed, ${deliveryText(t.recordedDelivery)}` : t.delivered ? "closed with its merged deliverable on origin/main" : `closed${t.stateReason === "not_planned" ? " as not planned" : ""} without a merged deliverable on origin/main; confirm whether the ticket is complete${t.stateReason === "not_planned" ? " or stays not planned" : ""}`;
      if (own.owner?.resuming) { add(t, "reconcile-pending", `${base}; resume ${own.owner.resuming.id} of its writer has no recorded outcome; run reconcile before anything else, since the resumed writer may still run`, { owner: { route: own.owner.route, launchId: own.owner.launchId ?? null, sessionId: sessionOf(own.owner), handle: own.owner.handle, status: statusOf(t.number, own.owner).status } }); continue; }
      if (own.owner && statusOf(t.number, own.owner).status === "exited") { add(t, "release", `${base}; its writer ended (${statusOf(t.number, own.owner).reason}): read its transcript, then record release with that evidence`, { owner: { route: own.owner.route, launchId: own.owner.launchId ?? null, sessionId: sessionOf(own.owner), handle: own.owner.handle, status: "exited" }, transcript: { from: transcriptOf(own.owner) } }); continue; }
      const report = own.owner && idleReleaseReport(own, statusOf(t.number, own.owner), observations);
      if (report && t.delivered && t.prs.some((p) => p.onMain && writerPull(own.owner, report, p.number, p.branch))) {
        add(t, "release", `${base}; its session ended its turn and its final report names merged PR #${report.pr}: record release with the transcript evidence`, { owner: { route: own.owner.route, launchId: own.owner.launchId ?? null, sessionId: sessionOf(own.owner), handle: own.owner.handle, status: "waiting" }, transcript: { from: transcriptOf(own.owner) } });
        continue;
      }
      add(t, t.delivered ? "done" : "decision-needed", lingering ? `${base}; its worktree ${t.worktrees.map((w) => w.path).join(", ")} remains and its writer is not settled in the record, so it keeps a place: find that writer and record it with adopt, then release it once it ends, or remove the merged worktree through clean-worktrees, which refuses a tree a process still uses` : base, { ...(!t.delivered && { decides: "maintainer" }), ...(lingering && { worktrees: t.worktrees, reserves: true }) });
      continue;
    }
    if (own.pending) {
      holdPlace(t.number, own);
      const p = own.pending;
      if (p.host && p.host !== host) { add(t, "blocked-owner-unknown", pendingNext(p), { pending: p }); continue; }
      add(t, "reconcile-pending", pendingNext(p), { pending: p });
      continue;
    }
    if (own.owner) {
      const s = statusOf(t.number, own.owner);
      const transcript = ["waiting", "exited"].includes(s.status) ? { from: transcriptOf(own.owner) } : null;
      const extra = { owner: { route: own.owner.route, launchId: own.owner.launchId ?? null, sessionId: sessionOf(own.owner), handle: own.owner.handle, status: s.status }, ...(transcript && { transcript }), ...(open.length === 1 && { pr: open[0].number, rounds: open[0].rounds }) };
      if (own.owner.mismatch) { holdPlace(t.number, own); add(t, "stop-writer", `the writer does not run the requested route: ${own.owner.mismatch}; stop it and keep its evidence, never substitute`, extra); continue; }
      const opening = openPending(own.owner) ?? (own.owner.resuming && `resume ${own.owner.resuming.id} of session ${own.owner.sessionId} has no recorded outcome (${own.owner.resuming.reason ?? "it may have started"}); run reconcile, which looks for a process naming ${own.owner.resuming.launchDir}, and never resume again before it`);
      if (opening) { holdPlace(t.number, own); add(t, "reconcile-pending", opening, extra); continue; }
      const asked = openRequests(own);
      const resumable = s.status === "exited" && DETACHED_ROUTES.has(own.owner.route) && own.owner.handle.kind === "process";
      if (asked.length && (s.status !== "exited" || resumable)) { holdPlace(t.number, own); add(t, "answer-request", `${asked.map((r) => requestNext(r, ["waiting", "exited"].includes(s.status))).join("; ")}${resumable ? `; its turn has ended, so deliver the answer by resuming its session: record answer, write the message it prints to a file, run resume with that file as the prompt, then record answered` : ""}`, { ...extra, requests: asked }); continue; }
      if (own.owner.coordinator && own.owner.coordinator !== record.coordinator.session && s.status !== "exited") {
        holdPlace(t.number, own);
        const c = own.owner.contact;
        add(t, c?.state === "intent" ? "reconcile-pending" : "update-contact", c?.state === "intent" ? `contact notice ${c.deliveryId} to the writer has no recorded outcome and may still be queued; ${s.status === "waiting" ? "if its transcript shows it, record contacted with that evidence; otherwise " : ""}wait, or resend with contact --retry` : `the writer was briefed to report to ${own.owner.coordinator}, not this coordinator ${record.coordinator.session}; record contact, send the notice it prints, then record contacted`, extra);
        continue;
      }
      const brief = own.owner.brief;
      if (brief && !own.owner.acknowledged && s.status !== "exited") {
        if (brief.state === "intent") { holdPlace(t.number, own); add(t, "reconcile-pending", `brief delivery ${brief.deliveryId} of assignment ${own.owner.launchId} has no recorded outcome and may still be queued; ${s.status === "waiting" ? "if the writer's transcript shows the assignment, record delivered with that evidence; otherwise " : ""}wait, or resend with deliver --retry, which the brief tells the writer to ignore once a copy has arrived`, extra); continue; }
        if (now - Date.parse(brief.time) > interval) {
          holdPlace(t.number, own);
          const check = { waiting: `its turn has ended, so read its transcript at ${transcriptOf(own.owner)} and record acknowledged if it shows one; otherwise resend`, live: "it is running, so its transcript is not read: resend", unknown: `its state is unknown (${s.reason}), so establish it first; then resend` }[s.status];
          add(t, "settle-delivery", `no acknowledgement of assignment ${own.owner.launchId} arrived within ${interval / 60000} minutes of brief delivery ${brief.deliveryId}: confirm that ${record.coordinator.session} is this session's own id; ${check} with deliver --retry, send that copy to the writer, and record delivered`, extra);
          continue;
        }
      }
      const ready = s.status === "exited" && open.length === 1 ? readyAction(record, open[0], `; ${s.reason}`) : null;
      if (ready) { add(t, ready[0], ready[1], extra); continue; }
      if (resumable && !reportedSince(own)) { holdPlace(t.number, own); add(t, "collect-report", `${s.reason}; its turn ended with no final report recorded since its last start: read its transcript at ${transcriptOf(own.owner)}, then record its report with result and release it, record its request and answer it by resume, or, when it stopped with work left (a wait on a background task), resume it with a prompt to continue`, extra); continue; }
      holdPlace(t.number, own);
      const action = { live: "observe", waiting: "collect-report", unknown: "blocked-owner-unknown", exited: "release" }[s.status];
      const advice = { live: "", waiting: "", unknown: "; establish its state before any replacement", exited: "; read its transcript, then record release with that evidence before a new writer continues" }[s.status];
      add(t, action, s.reason + advice, extra);
      continue;
    }
    if (open.length > 1) { holdPlace(t.number, own); add(t, "decision-needed", `open PRs ${open.map((p) => `#${p.number}`).join(", ")} all belong to this ticket`, { decides: "maintainer" }); continue; }
    if (open.length === 1) {
      const pr = open[0];
      const ready = readyAction(record, pr);
      if (ready) {
        const reserves = !writerKnownEnded(own);
        if (reserves) holdPlace(t.number, own);
        const [action, reason] = ready;
        add(t, action, `${reason}${reserves ? "; its writer is not settled in the record and may still be running, so find it and record it with adopt, then release it once it ends" : ""}`, { pr: pr.number, branch: pr.branch, worktrees: t.worktrees, ...(reserves && { reserves: true }) });
        continue;
      }
      const reserves = !writerKnownEnded(own);
      if (reserves) holdPlace(t.number, own);
      existingWork.push({ t, reserves, entry: add(t, "adopt-pr", `${reviewState(pr)} PR #${pr.number} at ${pr.head} is under review; find its writer and record it with adopt, or, once that writer is known to have ended, claim --operation continue so a new writer continues the PR`, { pr: pr.number, branch: pr.branch, worktrees: t.worktrees }) });
      continue;
    }
    const landedAll = t.prs.filter((p) => p.state === "MERGED" && p.onMain && (p.closes ?? []).includes(t.number) && !p.reopenedAfter), landed = landedAll[0];
    const followUps = t.worktrees.filter((x) => !landedAll.some((p) => p.branch === x.branch));
    if (landed && !followUps.length) { if (t.worktrees.length && !writerKnownEnded(own)) holdPlace(t.number, own); add(t, "decision-needed", `its PR #${landed.number} is merged with ${landed.mergeCommit} on origin/main and closes it, but GitHub has not closed it; close it by hand with that merge as evidence, never dispatch or continue it${t.worktrees.length ? `, and remove its merged worktree ${t.worktrees.map((w) => w.path).join(", ")} through clean-worktrees once its writer has ended` : ""}`, { decides: "coordinator", pr: landed.number, mergeCommit: landed.mergeCommit, ...(t.worktrees.length && { worktrees: t.worktrees }) }); continue; }
    if (followUps.length) { const reserves = !writerKnownEnded(own); if (reserves) holdPlace(t.number, own); existingWork.push({ t, reserves, entry: add(t, "adopt-worktree", `worktree ${followUps.map((w) => w.path).join(", ")} already holds this ticket's work; find its writer and record it with adopt, or, once that writer is known to have ended, claim --operation continue`, { worktrees: followUps }) }); continue; }
    if (!t.effort) { add(t, "assign-effort", "the ticket has no Effort value: estimate one, publish and read it back through the issue-fields procedure, then snapshot and plan again"); continue; }
    if (!writerEffortOf(t.effort)) { add(t, "decision-needed", `Effort ${t.effort} has no writer effort`, { decides: "maintainer" }); continue; }
    const hold = triageHold(t);
    if (hold) { add(t, hold.action, hold.reason, { ...(hold.decides && { decides: hold.decides }), ...(hold.triageRequest !== undefined && { triageRequest: hold.triageRequest }), ...(hold.waitingFor && { waitingFor: hold.waitingFor }) }); continue; }
    const waiting = undelivered(t);
    if (waiting.length) { add(t, "wait-dependency", waitingFor(waiting), { waitingFor: waiting.map((b) => b.number) }); continue; }
    const held = heldAncestor(t);
    if (held !== null) { add(t, "wait-dependency", `its parent #${held} is still held by a writer; settle that writer before its sub-issues are dispatched`, { waitingFor: [held] }); continue; }
    const holding = heldDelivery(t.number);
    if (holding) { add(t, "wait-dependency", `${holding.map((n) => `#${n}`).join(", ")}, which its PR delivers, ${holding.length > 1 ? "hold" : "holds"} a writer or work of its own; settle that before #${t.number} is dispatched`, { waitingFor: holding }); continue; }
    const blockedBy = blockedDelivery(t.number);
    if (blockedBy) { add(t, "wait-dependency", blockedText(blockedBy), { waitingFor: [...new Set(blockedBy.map((x) => x.blocker.number))] }); continue; }
    eligible.push(t);
  }
  const listed = new Set(snapshot.tickets.map((t) => t.number));
  const flakeSet = new Set(Object.keys(record.flakes ?? {}).map(Number));
  for (const [n, own] of Object.entries(record.tickets)) {
    if (listed.has(Number(n)) || flakeSet.has(Number(n)) || (!own.owner && !own.pending)) continue;
    holdPlace(Number(n), own);
    tickets.push({ number: Number(n), action: "decision-needed", decides: "coordinator", reason: "the record holds a writer or pending start for a ticket that is no longer one of the parent issue's sub-issues; settle it before reusing its capacity" });
  }
  const flakes = [], eligibleFlakes = [];
  const reposConfig = readRepos();
  let activeFlakeWriters = 0;
  for (const n of flakeSet) {
    const own = record.tickets[n] ?? {};
    if (own.owner || own.pending) {
      activeFlakeWriters++;
      holdPlace(n, own);
    }
  }
  const addFlake = (t, action, reason, extra = {}) => {
    const assigned = record.ticketWriters?.[t.number];
    const entry = { number: t.number, title: t.title, lane: "flake", parent: t.parent ?? null, effort: assigned?.effort ?? writerEffortOf(t.effort), ...(assigned && { model: assigned.model }), action, reason, ...extra };
    flakes.push(entry);
    return entry;
  };
  for (const t of snapshot.flakes ?? []) {
    if (!flakeSet.has(t.number)) continue;
    const own = record.tickets[t.number] ?? {};
    const open = (t.prs ?? []).filter((p) => p.state === "OPEN");
    if (t.parent !== reposConfig.testFlakesUmbrella) {
      addFlake(t, "decision-needed", `#${t.number} is ${t.parent ? `parented under #${t.parent}` : "unparented"}, not a sub-issue of the standing Test Flakes umbrella #${reposConfig.testFlakesUmbrella}; cross-tree flake lane admits only sub-issues of #${reposConfig.testFlakesUmbrella}`, { decides: "coordinator" });
      continue;
    }
    if (t.type !== "Bug" || !(t.labels ?? []).includes(reposConfig.flakeLabel)) {
      addFlake(t, "decision-needed", `#${t.number} must have issue type Bug and carry label "${reposConfig.flakeLabel}" (found type=${t.type ?? "none"}, labels=[${(t.labels ?? []).join(", ")}])`, { decides: "coordinator" });
      continue;
    }
    if (t.state === "closed") {
      if (own.pending) { addFlake(t, "reconcile-pending", `closed, but ${pendingNext(own.pending)}`, { pending: own.pending }); continue; }
      if (own.owner && statusOf(t.number, own.owner).status === "exited") { addFlake(t, "release", `closed; its flake writer ended (${statusOf(t.number, own.owner).reason}): read its transcript, then record release`, { owner: { route: own.owner.route, launchId: own.owner.launchId ?? null, sessionId: sessionOf(own.owner), handle: own.owner.handle, status: "exited" }, transcript: { from: transcriptOf(own.owner) } }); continue; }
      const report = own.owner && idleReleaseReport(own, statusOf(t.number, own.owner), observations);
      if (report && t.delivered && t.prs.some((p) => p.onMain && writerPull(own.owner, report, p.number, p.branch))) {
        addFlake(t, "release", `closed with merged PR #${report.pr} on origin/main; record release`, { owner: { route: own.owner.route, launchId: own.owner.launchId ?? null, sessionId: sessionOf(own.owner), handle: own.owner.handle, status: "waiting" }, transcript: { from: transcriptOf(own.owner) } });
        continue;
      }
      addFlake(t, t.delivered || t.stateReason === "completed" ? "done" : "decision-needed", t.delivered ? "closed with its merged flake fix on origin/main" : `closed (${t.stateReason ?? "unknown"}) without a merged PR on origin/main`, { ...(!t.delivered && t.stateReason !== "completed" && { decides: "coordinator" }) });
      continue;
    }
    if (own.pending) {
      addFlake(t, own.pending.host && own.pending.host !== host ? "blocked-owner-unknown" : "reconcile-pending", pendingNext(own.pending), { pending: own.pending });
      continue;
    }
    if (own.owner) {
      const s = statusOf(t.number, own.owner);
      const transcript = ["waiting", "exited"].includes(s.status) ? { from: transcriptOf(own.owner) } : null;
      const extra = { owner: { route: own.owner.route, launchId: own.owner.launchId ?? null, sessionId: sessionOf(own.owner), handle: own.owner.handle, status: s.status }, ...(transcript && { transcript }), ...(open.length === 1 && { pr: open[0].number }) };
      const ready = s.status === "exited" && open.length === 1 ? readyAction(record, open[0], `; ${s.reason}`) : null;
      if (ready) { addFlake(t, ready[0], ready[1], extra); continue; }
      const action = { live: "observe", waiting: "collect-report", unknown: "blocked-owner-unknown", exited: "release" }[s.status];
      addFlake(t, action, s.reason, extra);
      continue;
    }
    const otherOwner = externalFlakeOwner(record, t.number, machine);
    if (otherOwner) {
      addFlake(t, "owned-elsewhere", `${otherOwner}; single-owner deduplication leaves it with that coordinator rather than launching a duplicate writer`);
      continue;
    }
    if (open.length === 1 && writerKnownEnded(own)) {
      const ready = readyAction(record, open[0]);
      if (ready) { addFlake(t, ready[0], ready[1], { pr: open[0].number, branch: open[0].branch, worktrees: t.worktrees }); continue; }
    }
    if (open.length >= 1) {
      addFlake(t, "owned-elsewhere", `open PR ${open.map((p) => `#${p.number}`).join(", ")} already exists on GitHub for flake Bug #${t.number}; do not launch a duplicate writer`, { pr: open[0].number });
      continue;
    }
    if (!t.effort) {
      addFlake(t, "assign-effort", "the flake Bug has no Effort value: estimate one, publish and read it back through the issue-fields procedure, then snapshot and plan again");
      continue;
    }
    if (!writerEffortOf(t.effort)) {
      addFlake(t, "decision-needed", `Effort ${t.effort} has no writer effort`, { decides: "maintainer" });
      continue;
    }
    eligibleFlakes.push(t);
  }
  askMaintainer(record, snapshot, tickets);
  const free = freeBytes ?? Infinity;
  const room = Math.min(record.concurrency.limit, Math.floor(free / WRITER_DISK));
  const active = heldPlaces.size;
  const load = machine && machineLoad(record, machine, { observations, host, identify });
  const shared = load && machineRoom(load);
  for (const { t, entry, reserves } of existingWork.sort((a, b) => a.t.number - b.t.number)) {
    const waiting = undelivered(t);
    if (!writerEffortOf(t.effort)) { entry.continueBlocked = t.effort ? `Effort ${t.effort} has no writer effort` : "the ticket has no Effort value; assign one through the issue-fields procedure and plan again"; continue; }
    if (triageHold(t)) { entry.continueBlocked = triageHold(t).reason; continue; }
    if (waiting.length) { entry.continueBlocked = waitingFor(waiting); continue; }
    if (heldAncestor(t) !== null) { entry.continueBlocked = `its parent #${heldAncestor(t)} is still held by a writer`; continue; }
    if (heldDelivery(t.number)) { entry.continueBlocked = `${heldDelivery(t.number).map((n) => `#${n}`).join(", ")}, which its PR delivers, still holds a writer or work of its own`; continue; }
    if (blockedDelivery(t.number)) { entry.continueBlocked = blockedText(blockedDelivery(t.number)); continue; }
    const choice = chooseRoute(t);
    const others = active - (reserves ? 1 : 0);
    if (!choice.chosen) entry.continueBlocked = choice.reasons.join("; ");
    else if (unlaunchable) entry.continueBlocked = unlaunchable;
    else if (others >= room) entry.continueBlocked = `${others} other writers, held or possibly running on existing work, fill the limit of ${record.concurrency.limit}`;
    else if (shared?.room === 0) entry.continueBlocked = shared.reason;
    else entry.continueWith = startWith(choice);
  }
  const capacityNow = Math.max(0, Math.min(room - active, shared?.room ?? Infinity));
  const diskFull = Math.floor(free / WRITER_DISK) <= active;
  const full = capacityNow > 0 ? null
    : diskFull ? "free disk does not admit another writer; the plan's disk entry sizes the run's artifact parents, and the coordinator may run the bounded disk recovery"
    : room <= active ? `${active} distinct writer places are held against a limit of ${record.concurrency.limit}`
    : shared.reason;
  for (const t of eligible) {
    const choice = chooseRoute(t), { model, effort, chosen, reasons } = choice;
    if (!chosen) { add(t, "blocked-route", `no supported route runs ${model} at ${effort}: ${reasons.join("; ")}`); continue; }
    if (unlaunchable) { add(t, "blocked-route", unlaunchable); continue; }
    if (full) { add(t, "wait-capacity", full); continue; }
    add(t, "dispatch", `every blocker is delivered, merged on origin/main or recorded with external-delivery`, startWith(choice));
  }
  const parentDispatched = tickets.filter((t) => t.action === "dispatch").length;
  const flakeCapacityLeft = Math.max(0, capacityNow - parentDispatched);
  let plannedFlakeDispatches = 0;
  for (const t of eligibleFlakes) {
    if (activeFlakeWriters + plannedFlakeDispatches >= MAX_ACTIVE_FLAKES_PER_RUN) {
      addFlake(t, "wait-flake-capacity", `flake lane is capped at ${MAX_ACTIVE_FLAKES_PER_RUN} active flake writer per coordinator so flakes never starve the parent run`);
      continue;
    }
    const choice = chooseRoute(t), { model, effort, chosen, reasons } = choice;
    if (!chosen) { addFlake(t, "blocked-route", `no supported route runs ${model} at ${effort}: ${reasons.join("; ")}`); continue; }
    if (unlaunchable) { addFlake(t, "blocked-route", unlaunchable); continue; }
    if (full || plannedFlakeDispatches >= flakeCapacityLeft) {
      addFlake(t, "wait-capacity", full ?? "remaining writer capacity is reserved for ready parent-tree slices");
      continue;
    }
    plannedFlakeDispatches++;
    addFlake(t, "dispatch", `unowned flake Bug under standing Test Flakes umbrella #${reposConfig.testFlakesUmbrella}`, startWith(choice));
  }
  if (record.handoff) {
    const why = `a planned handoff stopped new dispatch at ${record.handoff.since}`;
    for (const t of [...tickets, ...flakes]) {
      if (t.action === "dispatch") Object.assign(t, { action: "wait-handoff", reason: why });
      if (t.continueWith) { delete t.continueWith; t.continueBlocked = why; }
    }
  }
  for (const [n, own] of Object.entries(record.tickets)) {
    if (!own.owner) continue;
    const s = statusOf(Number(n), own.owner);
    if (["waiting", "exited"].includes(s.status)) sweep.read.push({ ticket: Number(n), from: transcriptOf(own.owner) });
    else sweep.notRead.push({ ticket: Number(n), reason: s.status === "live" ? "running; a running writer cannot be waiting on the coordinator" : s.reason });
  }
  const waiters = new Map();
  for (const t of snapshot.tickets) {
    if (t.state !== "open") continue;
    const on = new Set(undelivered(t).map((b) => b.number));
    if (t.deliveredBy) on.add(t.deliveredBy.ticket);
    for (const x of blockedDelivery(t.number) ?? []) on.add(x.blocker.number);
    for (const n of on) { if (!waiters.has(n)) waiters.set(n, []); waiters.get(n).push(t.number); }
  }
  const dependentsOf = (n) => {
    const seen = new Set([n]), queue = [n];
    while (queue.length) for (const w of waiters.get(queue.pop()) ?? []) if (!seen.has(w)) { seen.add(w); queue.push(w); }
    return seen.size - 1;
  };
  const byNumber = new Map(snapshot.tickets.map((t) => [t.number, t]));
  tickets.sort((a, b) => a.number - b.number);
  for (const entry of tickets) {
    const delivers = snapshot.tickets.filter((x) => x.deliveredBy?.ticket === entry.number).map((x) => x.number);
    if (delivers.length) entry.delivers = delivers;
    if (RANKED_ACTIONS.has(entry.action)) Object.assign(entry, { priority: byNumber.get(entry.number).priority ?? null, dependents: dependentsOf(entry.number) });
  }
  flakes.sort((a, b) => a.number - b.number);
  const complete = verificationHolds(record, snapshot) && tickets.every((t) => ["done", "container"].includes(t.action));
  const main = redMain(record, snapshot.mainCi, snapshot);
  const remaining = remainingFor(record, complete);
  return {
    ...(main && { main }),
    repository: record.repository, issue: record.issue, parent: { type: snapshot.issue.type ?? null, title: snapshot.issue.title ?? null }, runId: record.runId, revision: record.revision, coordinator: record.coordinator.session,
    writer: record.writer, ...(record.ticketWriters && { ticketWriters: record.ticketWriters }), concurrency: { limit: record.concurrency.limit, basis: record.concurrency.basis, active, capacityNow, ...(load && { machine: load }) }, ...(diskFull && { disk: { free, artifacts: artifactUsage(record, artifactScanMs) } }),
    routes, tickets, ...(flakes.length ? { flakes } : {}), filed: filedActions(record), sweep, checkIn: checkInStatus(record, now, { defaults, env, identify }), remaining: main?.owned ? [main.reason, ...remaining] : remaining, complete,
  };
}

const BRANCH = /^(?:[a-z]+\/)?(?:fix|feat|perf|docs|test|refactor|ci)\/(\d+)-[a-z0-9]+(?:-[a-z0-9]+)*$/;

function readPlan(planFile, record) {
  const plan = readJson(planFile);
  if (plan.runId !== record.runId || plan.repository !== record.repository || plan.issue !== record.issue) throw new Error(`The plan was made for another run (${plan.runId ?? "none"}, coordinator ${plan.coordinator}); plan again from this run's record`);
  if (plan.revision !== record.revision) throw new Error(`The plan was made at revision ${plan.revision}; plan again from revision ${record.revision}`);
  return plan;
}

function planEntry(plan, number, actions) {
  const entry = [...(plan.tickets ?? []), ...(plan.flakes ?? [])].find((t) => t.number === number);
  if (!entry || !actions.includes(entry.action)) throw new Error(`The plan's action for #${number} is ${entry?.action ?? "missing"}, not ${actions.join(" or ")}`);
  return entry;
}

function assertFree(ticket, number) {
  if (ticket.owner) throw new Error(`#${number} is already owned by ${ticket.owner.handle.kind} ${ticket.owner.handle.id ?? ticket.owner.handle.pid}; one writer per ticket`);
  if (ticket.pending) throw new Error(`#${number} already has pending ${ticket.pending.operation} ${ticket.pending.launchId}; reconcile it first`);
}

const CLAIM_ACTIONS = { dispatch: ["dispatch"], continue: ["adopt-pr", "adopt-worktree"] };
export function claim(record, { plan, ticket: number, worktree, branch, artifactParent, operation = "dispatch", evidence, host = os.hostname(), defaults = readWriterDefaults(), machine, observations, freeBytes }) {
  if (artifactParent !== undefined) throw new Error("claim takes no --artifact-parent: the writer's launch, resume and private directories go in the ticket's folder beside the main checkout");
  if (!Object.hasOwn(CLAIM_ACTIONS, operation)) throw new Error(`--operation must be ${Object.keys(CLAIM_ACTIONS).join(", ")}`);
  const planned = readPlan(plan, record);
  if (operation === "dispatch" && planned.concurrency.capacityNow === 0) {
    const { active, limit } = planned.concurrency;
    const why = active < limit && planned.tickets.find((t) => t.action === "wait-capacity")?.reason;
    throw new Error(`The plan admits no new writer: ${active} writer places are held against a limit of ${limit}${why ? `, and ${why}` : ""}; plan again once a place frees`);
  }
  const entry = planEntry(planned, number, CLAIM_ACTIONS[operation]);
  if (entry.lane === "flake") {
    const other = externalFlakeOwner(record, number, machine);
    if (other) throw new Error(`Flake Bug #${number} cannot be claimed: ${other}`);
    const activeFlakes = Object.keys(record.flakes ?? {}).map(Number).filter((n) => n !== number && (record.tickets[n]?.owner || record.tickets[n]?.pending));
    if (activeFlakes.length >= MAX_ACTIVE_FLAKES_PER_RUN) {
      throw new Error(`Flake lane already holds active flake writer #${activeFlakes[0]}; at most ${MAX_ACTIVE_FLAKES_PER_RUN} active flake writer is permitted per coordinator`);
    }
  }
  if (!path.isAbsolute(worktree ?? "")) throw new Error("--worktree must be an absolute path");
  let start = entry, continues = null;
  if (operation === "continue") {
    if (!evidence) throw new Error("--evidence must say how the previous writer is known to have ended");
    if (!entry.continueWith) throw new Error(`#${number} has no route to continue on: ${entry.continueBlocked}`);
    start = entry.continueWith;
    const found = entry.worktrees?.find((w) => path.resolve(w.path) === path.resolve(worktree));
    if (entry.action === "adopt-worktree" && !found) throw new Error(`--worktree must be one the plan found for #${number}: ${entry.worktrees.map((w) => w.path).join(", ")}`);
    if (!found && fs.existsSync(worktree)) throw new Error(`${worktree} exists but holds no work the plan found for #${number}`);
    const existing = entry.branch ?? found?.branch;
    if (branch !== existing) throw new Error(`--branch must be the existing branch ${existing}`);
    continues = { pr: entry.pr ?? null, rounds: entry.rounds ?? 0, worktreeExists: Boolean(found), evidence };
  } else {
    if (Number(BRANCH.exec(branch ?? "")?.[1]) !== number) throw new Error(`--branch must be <type>/${number}-<slug>`);
    if (fs.existsSync(worktree)) throw new Error(`${worktree} already exists; adopt the work in it instead of starting a second writer`);
  }
  const sameTree = Object.entries(record.tickets).find(([n, t]) => Number(n) !== number && [t.owner, t.pending].some((o) => o && path.resolve(o.worktree) === path.resolve(worktree)));
  if (sameTree) throw new Error(`${worktree} is assigned to #${sameTree[0]}`);
  if (retiredReason(start.route, defaults)) throw new Error(`${retiredReason(start.route, defaults)}; plan again`);
  checkMachineStart(record, machine, { observations, host, freeBytes });
  const ticket = ticketOf(record, number);
  assertFree(ticket, number);
  const permissionMode = routeVendor(start.model) === "claude" ? record.coordinator.permissionMode ?? null : null;
  ticket.pending = { operation: "dispatch", launchId: randomUUID(), route: start.route, model: start.model, effort: start.effort, coordinator: record.coordinator.session, ...(permissionMode && { permissionMode }), worktree, branch, artifactParent: ticketFolder(record.checkout, number), host, reportFields: [...REPORT_FIELDS], ...(continues && { continues }), time: new Date().toISOString() };
  if (entry.lane === "flake" && record.flakes?.[number]) {
    record.flakes[number].claimed = true;
    record.flakes[number].claimedAt = ticket.pending.time;
  }
  log(record, { dispatch: "dispatch-intent", continue: "continue-intent" }[operation], { ticket: number, ...(entry.lane === "flake" && { lane: "flake" }), route: start.route, launchId: ticket.pending.launchId, ...(continues && { continues }) });
  return ticket.pending;
}

const settledStart = (pending, fields) => ({ pending, ...fields, ...(pending.continues && { priorEnded: pending.continues.evidence }) });

const BRIEFED = /coordinated by coordinator session (\S+?) on /;
const toldCoordinator = (pending, text, record) => (typeof text === "string" && BRIEFED.exec(text)?.[1]) || pending.coordinator || record.coordinator.session;
const sentBrief = (via, text) => ({ state: "delivered", via, ...(text !== undefined && { text }), deliveryId: randomUUID().slice(0, 8), attempts: 1, time: new Date().toISOString() });
const ownerFrom = (pending, handle, brief, coordinator) => ({ route: pending.route, model: pending.model, effort: pending.effort, coordinator, ...(pending.permissionMode && { permissionMode: pending.permissionMode }), worktree: pending.worktree, branch: pending.branch, artifactParent: pending.artifactParent, launchId: pending.launchId, ...(pending.reportFields && { reportFields: pending.reportFields }), handle, verified: false, ...(brief && { brief: { ...brief, coordinator } }), ...(pending.continues && { continues: pending.continues }), since: new Date().toISOString() });

function assertStartable(record, pending, host) {
  if (record.handoff) throw new Error(`A planned handoff stopped new starts at ${record.handoff.since}; nothing was started`);
  if (pending.host && pending.host !== host) throw new Error(`This start was claimed on ${pending.host}; it runs, or is settled, only on that host`);
}

export function checkExternalStart(record, ticket, { assignment, ownerHandle, observations, observe = observeWriterMachine, host = os.hostname(), freeBytes = freeBytesAt(record.checkout) } = {}) {
  const own = record.tickets[ticket] ?? {};
  if (assignment !== undefined && ownerHandle !== undefined) throw new Error("Use either --assignment or --owner-handle");
  if (assignment === undefined && ownerHandle === undefined) {
    const pending = own.pending;
    if (!pending || pending.operation !== "dispatch" || DETACHED_ROUTES.has(pending.route)) throw new Error(`#${ticket} has no pending external dispatch`);
    assertStartable(record, pending, host);
    return { launchId: pending.launchId, machine: checkMachineStart(record, observe(record), { starting: ticket, observations, host, freeBytes }) };
  }

  const owner = own.owner;
  const handle = owner?.handle;
  const matchingOwner = assignment !== undefined
    ? writerUUID.test(assignment) && owner?.launchId === assignment
    : Boolean(owner?.adopted && !owner.launchId && ownerHandle && handle?.id === ownerHandle);
  if (own.pending || !matchingOwner || owner.route !== "codex-app" || !["task", "session"].includes(handle?.kind) || !handle.id) {
    throw new Error(`#${ticket} has no matching retained native assignment`);
  }
  assertStartable(record, handle, host);
  if (handle.host !== host || (record.coordinator.host && record.coordinator.host !== host)) throw new Error(`#${ticket}'s native continuation needs the recorded local host`);
  const blocked = modeBlock(record);
  if (blocked) throw new Error(blocked);
  if (owner.mismatch || owner.resuming) throw new Error(`#${ticket}'s retained native owner needs reconciliation before another turn`);
  const seen = (handle.kind === "task" ? observations?.tasks : observations?.sessions)?.[handle.id];
  const recordedMode = owner.permissionMode ?? owner.acknowledged?.confirmed?.permissionMode;
  const ended = handle.kind === "task" ? "completed" : "idle";
  if (seen?.state !== ended || seen.host !== host || seen.assignment !== assignment || seen.revision !== record.revision
      || seen.model !== owner.model || seen.effort !== owner.effort || seen.permissionMode !== BYPASS || (recordedMode && seen.permissionMode !== recordedMode)) {
    throw new Error(`#${ticket} needs a current ended-turn observation for its exact native owner, assignment, revision, model, effort and permission mode`);
  }
  const machine = checkMachineStart(record, observe(record), { observations, host, freeBytes });
  if (machine.writers.some(({ references }) => references.some((ref) => ref.runId === record.runId && ref.ticket === ticket) && references.some((ref) => ref.state === "executing"))) {
    throw new Error(`#${ticket}'s native owner still has observed execution; reconcile before continuing`);
  }
  return { ...(assignment !== undefined && { launchId: assignment }), handle, machine };
}
function assertObservedOn(pending, number, host, observedOn, action) {
  const claimedOn = pending.host;
  if (claimedOn && claimedOn !== host && observedOn !== claimedOn) throw new Error(`#${number}'s start was claimed on ${claimedOn}; ${action} it only with evidence observed there, naming that host with --observed-on ${claimedOn}`);
}

export function launched(record, { ticket: number, handleKind, handle, observedOn, host = os.hostname() }) {
  const ticket = ticketOf(record, number);
  if (!ticket.pending) throw new Error(`#${number} has no pending start to confirm`);
  assertObservedOn(ticket.pending, number, host, observedOn, "confirm");
  if (DETACHED_ROUTES.has(ticket.pending.route)) throw new Error("A detached CLI writer is started with launch and confirmed with reconcile");
  if (!["session", "task"].includes(handleKind) || !handle) throw new Error("--handle-kind must be session or task, with --handle naming it");
  ticket.owner = ownerFrom(ticket.pending, { kind: handleKind, id: handle, host: ticket.pending.host ?? host }, sentBrief("start"), toldCoordinator(ticket.pending, undefined, record));
  log(record, "launched", { ticket: number, launchId: ticket.pending.launchId, handle: ticket.owner.handle });
  ticket.pending = null;
  return ticket.owner;
}

export function adopt(record, { plan, ticket: number, handleKind, handle, pid, session, route, model, effort, worktree, branch, host = os.hostname(), identify = processIdentity }) {
  const entry = planEntry(readPlan(plan, record), number, ["adopt-pr", "adopt-worktree", "await-maintainer", "merge-gate", "done", "decision-needed"]);
  if (["done", "decision-needed"].includes(entry.action) && !entry.reserves) throw new Error(`The plan's action for #${number} is ${entry.action} with no unsettled writer to adopt`);
  if (!Object.hasOwn(writerRoutes, route) || typeof model !== "string" || !writerEfforts(model).includes(effort)) throw new Error("--route, --model and --effort must describe the existing writer");
  if (!path.isAbsolute(worktree ?? "")) throw new Error("--worktree must be the existing writer's absolute worktree path");
  const found = entry.worktrees?.find((w) => path.resolve(w.path) === path.resolve(worktree));
  if ((entry.action === "adopt-worktree" || ["done", "decision-needed"].includes(entry.action)) && !found) throw new Error(`--worktree must be one the plan found for #${number}: ${entry.worktrees.map((w) => w.path).join(", ")}`);
  const ticket = ticketOf(record, number);
  assertFree(ticket, number);
  let h;
  if (handleKind === "process") {
    const identity = identify(Number(pid));
    if (!identity) throw new Error(`Process ${pid} is not running; it cannot own #${number}`);
    h = { kind: "process", ...identity, host };
    if (session !== undefined && !new RegExp(`^${UUID}$`, "i").test(session)) throw new Error("--session must be the adopted process's session id");
  } else if (["session", "task"].includes(handleKind) && handle) h = { kind: handleKind, id: handle, host };
  else throw new Error("--handle-kind must be session, task or process");
  ticket.owner = { route, model, effort, ...(entry.effort && { requestedEffort: entry.effort }), worktree, branch: branch ?? entry.branch ?? found?.branch ?? null, artifactParent: null, handle: h, ...(h.kind === "process" && session && { sessionId: session }), verified: false, adopted: { pr: entry.pr ?? null, rounds: entry.rounds ?? 0 }, since: new Date().toISOString() };
  log(record, "adopted", { ticket: number, handle: h, pr: entry.pr ?? null, rounds: entry.rounds ?? 0 });
  return ticket.owner;
}

export function withdraw(record, { ticket: number, evidence, observedOn, host = os.hostname() }) {
  const ticket = ticketOf(record, number);
  if (!ticket.pending) throw new Error(`#${number} has nothing pending`);
  if (!evidence) throw new Error("--evidence must say why no writer started (the observation that found none)");
  assertObservedOn(ticket.pending, number, host, observedOn, "withdraw");
  log(record, "withdrawn", { ticket: number, launchId: ticket.pending.launchId, evidence, ...(observedOn && { observedOn }) });
  ticket.history.push(settledStart(ticket.pending, { withdrawn: evidence, ...(observedOn && { observedOn }) }));
  ticket.pending = null;
  if (record.flakes?.[number] && !(ticket.history ?? []).some((h) => h.released || h.ended)) {
    delete record.flakes[number].claimed;
    delete record.flakes[number].claimedAt;
  }
}

export function verify(record, { ticket: number, preflight: file }) {
  const ticket = ticketOf(record, number), owner = ticket.owner;
  if (!owner) throw new Error(`#${number} has no owner to verify`);
  const result = readJson(file);
  if (result.route !== owner.route || result.model !== owner.model) throw new Error(`The confirmation is for ${result.route} ${result.model}, not ${owner.route} ${owner.model}`);
  const requested = owner.requestedEffort ?? owner.effort;
  const verdict = result.verdicts?.find((v) => v.ticket === number && v.effort === requested);
  if (verdict?.verdict === "confirmed") { owner.verified = true; if (!owner.mismatchBy || owner.mismatchBy === "preflight") { delete owner.mismatch; delete owner.mismatchBy; } }
  else if (verdict?.verdict === "blocked") { owner.verified = false; recordMismatch(owner, "preflight", verdict.reason); }
  else throw new Error(`The confirmation has no observed verdict for #${number} at the ticket's effort ${requested}`);
  log(record, owner.verified ? "verified" : "mismatch", { ticket: number, ...(owner.mismatch && { reason: owner.mismatch }) });
  return owner;
}

function verifyIdleDelivery(record, ticket, owner, report, client) {
  const names = repositoriesOf(record);
  const issue = client.issue(ticket);
  if (issue.state !== "closed") return null;
  const pull = client.pull(report.pr);
  const scopedPull = { ...pull, closingIssuesReferences: closingIn(pull.closingIssuesReferences, names.tickets, names.code) };
  if (!writerPull(owner, report, pull.number, pull.headRefName) || !ownsPull(scopedPull, ticket, names.split, issue.created_at) || pull.state !== "MERGED" || !pull.mergeCommit?.oid) return null;
  client.fetchMain();
  return client.onMain(pull.mergeCommit.oid) ? `ticket #${ticket} is closed and PR #${report.pr} is merged on origin/main` : null;
}

export function release(record, { ticket: number, observations, evidence, host = os.hostname(), identify = processIdentity, clientFor = githubClient }) {
  const ticket = ticketOf(record, number), owner = ticket.owner;
  if (!owner) throw new Error(`#${number} has no owner to release`);
  if (owner.resuming) throw new Error(`Resume ${owner.resuming.id} of #${number}'s writer has no recorded outcome, and the resumed writer may still run; settle it with reconcile before release`);
  const s = ownerStatus(owner, observations, { host, identify });
  const report = evidence?.trim() && idleReleaseReport(ticket, s, observations);
  const delivered = report && verifyIdleDelivery(record, number, owner, report, clientFor(record, record.checkout));
  if (s.status !== "exited" && !delivered) throw new Error(`#${number}'s writer is ${s.status} (${s.reason}); only a writer observed to have ended is released`);
  const reason = delivered ? `session ${owner.handle.id} ended its turn; ${delivered}` : s.reason;
  const closed = openRequests(ticket);
  for (const r of closed) r.closed = { time: new Date().toISOString(), reason: "its writer was released" };
  noteSession(owner);
  ticket.history.push({ owner, released: `${reason}${evidence ? `; ${evidence}` : ""}`, time: new Date().toISOString() });
  ticket.owner = null;
  log(record, "released", { ticket: number, reason, ...(closed.length && { closedRequests: closed.map((r) => r.id) }) });
}

function noteSession(owner) {
  const session = owner && sessionOf(owner);
  if (session) {
    owner.sessionId = session;
    if (owner.route === "agy-cli") owner.conversationId = session;
  }
}

export function sessionOf(owner) {
  if (owner?.sessionId) return owner.sessionId;
  if (owner?.handle?.kind !== "process" || !owner.handle.launchDir) return null;
  try { return streamSession(owner.handle.launchDir); } catch { return null; }
}

export function recordSessions(file) {
  const record = readRecord(file);
  const owners = (r) => Object.values(r.tickets ?? {}).map((t) => t?.owner).filter(Boolean);
  if (record.retired || !owners(record).some((o) => !o.sessionId && sessionOf(o))) return record;
  return updateRecord(file, { expectRevision: record.revision, coordinator: record.coordinator.session }, (r) => {
    for (const owner of owners(r)) if (!owner.sessionId && sessionOf(owner)) { noteSession(owner); log(r, "session-recorded", { launchId: owner.launchId ?? null, sessionId: owner.sessionId }); }
  }).record;
}

export const writerIdentities = (record) => Object.entries(record.tickets ?? {}).flatMap(([number, t]) => (t?.owner ? [{ ticket: Number(number), launchId: t.owner.launchId ?? null, sessionId: sessionOf(t.owner), launchDir: t.owner.handle?.launchDir ?? null }] : []));

export function writerSession(record, { ticket: number, writer, session, evidence }) {
  if (!new RegExp(`^${UUID}$`, "i").test(session ?? "") || !evidence) throw new Error("--session must be the writer's session id and --evidence say where it was read");
  const ticket = ticketOf(record, number);
  const o = [ticket.owner, ...(ticket.history ?? []).map((h) => h.owner)].find((x) => x?.handle?.kind === "process" && String(x.launchId ?? x.handle.pid) === String(writer));
  if (!o) throw new Error(`#${number} has no writer ${writer} held by its process (give its assignment id, or the process id of one adopted by its process)`);
  if (o.sessionId && o.sessionId !== session) throw new Error(`#${number}'s writer ${writer} is already recorded as session ${o.sessionId}`);
  o.sessionId = session;
  o.sessionEvidence = evidence;
  log(record, "writer-session", { ticket: number, writer: String(writer), session, evidence });
}

export const REPORT_FIELDS = ["model", "effort", "permissionMode", "pr", "reviewedHead", "rounds", "findings", "verification", "ci", "filed", "next"];
const reportFieldsOf = (ticket) => (ticket.owner ?? ticket.history?.at(-1)?.owner)?.reportFields ?? REPORT_FIELDS.filter((f) => f !== "filed");

function recordMismatch(owner, by, reason) {
  if (owner.mismatch && owner.mismatchBy !== by) return;
  owner.mismatch = reason;
  owner.mismatchBy = by;
}

function confirmationGap(owner, { model, effort, permissionMode }, wantedEffort = owner.effort) {
  const wantedMode = owner.permissionMode ?? null;
  if (model === owner.model && effort === wantedEffort && (!wantedMode || permissionMode === wantedMode)) return null;
  return `${model} at ${effort}${permissionMode ? ` in ${permissionMode}` : ""}, not ${owner.model} at ${wantedEffort}${wantedMode ? ` in ${wantedMode}` : ""}`;
}

export function acknowledged(record, { ticket: number, model, effort, permissionMode, evidence }) {
  const owner = ticketOf(record, number).owner;
  if (!owner) throw new Error(`#${number} has no writer to have acknowledged`);
  if (!model || !effort || !evidence) throw new Error("--model and --effort must give what the writer confirmed from its own metadata, and --evidence where its acknowledgement was read");
  const confirmed = { model, effort, permissionMode: permissionMode ?? null };
  noteSession(owner);
  owner.acknowledged = { time: new Date().toISOString(), confirmed, evidence, ...(owner.brief && { deliveryId: owner.brief.deliveryId }) };
  const gap = confirmationGap(owner, confirmed, owner.requestedEffort ?? owner.effort);
  if (gap) recordMismatch(owner, "acknowledgement", `the writer confirmed ${gap}`);
  log(record, "acknowledged", { ticket: number, confirmed, ...(gap && { mismatch: owner.mismatch }) });
}

const ownerId = (owner) => owner?.launchId ?? owner?.handle?.id ?? owner?.handle?.pid ?? null;
const handleId = (owner) => owner?.handle?.id ?? owner?.handle?.pid ?? null;
const requestsForOwner = (own) => (own.requests ?? []).filter((r) => own.owner && (r.owner === ownerId(own.owner) || r.owner === handleId(own.owner)));
const openRequests = (own) => requestsForOwner(own).filter((r) => !r.closed && r.answer?.state !== "delivered");
function requestNext(r, ended) {
  if (r.answer?.state === "intent") return `answer ${r.answer.deliveryId} to request ${r.id} has no recorded outcome and may still be queued; ${ended ? "if the writer's transcript shows it, record answered with that evidence; otherwise " : ""}wait, or resend with answer --retry, which tells the writer to ignore a second copy`;
  if (r.relayed?.maintainerRequest) return `request ${r.id} "${r.text}" was relayed to ${r.relayed.to} at ${r.relayed.time} as maintainer request #${r.relayed.maintainerRequest.number} (${r.relayed.maintainerRequest.url}); once ${ASK_TOOL} read shows it answered, record it there, then record answer with the recorded words and send it`;
  if (r.relayed) return `request ${r.id} "${r.text}" was relayed to ${r.relayed.to} at ${r.relayed.time}; once they decide, record answer and send it`;
  return `the writer asked ${r.id}: "${r.text}"; decide or relay it, then record answer, send it and record answered`;
}
const findRequest = (record, number, id) => {
  const ticket = ticketOf(record, number), r = ticket.requests?.find((q) => q.id === id);
  if (!r) throw new Error(`#${number} has no request ${id}`);
  if (r.closed) throw new Error(`Request ${id} closed: ${r.closed.reason}`);
  return r;
};
export function request(record, { ticket: number, text, source }) {
  if (!text || !source) throw new Error("--text must quote the writer's request and --source say where it was read");
  const ticket = ticketOf(record, number);
  if (!ticket.owner) throw new Error(`#${number} has no writer to have asked`);
  noteSession(ticket.owner);
  const id = randomUUID().slice(0, 8);
  (ticket.requests ??= []).push({ id, owner: ownerId(ticket.owner), time: new Date().toISOString(), text, source, relayed: null, answer: null });
  log(record, "request", { ticket: number, id });
  return { id };
}
const ENDED = ["withdrawn", "unclear", "will-not-do"];
export function relay(record, { ticket: number, request: id, to = "the maintainer", maintainerRequest, relayedBefore }) {
  const r = findRequest(record, number, id);
  if (!/\bmaintainer\b/i.test(to ?? "")) throw new Error(`--to names who decides, and only the maintainer decides what the coordinator does not: give --to "the maintainer", not ${JSON.stringify(to)}`);
  if (r.answer) throw new Error(`Request ${id} already has an answer at ${r.answer.state}`);
  const filed = heldRequest(record, maintainerRequest, number, { what: `Relaying request ${id} to the maintainer` });
  const before = r.relayed?.maintainerRequest ?? null;
  if (before && before.number !== filed.number) {
    if (relayedBefore?.number !== before.number) throw new Error(`Request ${id} is relayed as maintainer request #${before.number}; relaying it as #${filed.number} needs #${before.number}'s state, which the command reads`);
    if (!ENDED.includes(relayedBefore.state) && relayedBefore.holds !== false) throw new Error(`Request ${id} is relayed as maintainer request #${before.number}, which is ${relayedBefore.state}; it moves to another request only once #${before.number} is withdrawn, closed as not planned or no longer blocks #${number}, so an open question or a recorded answer is never set aside`);
  }
  r.relayed = { time: new Date().toISOString(), to, maintainerRequest: filed, ...(before && before.number !== filed.number && { replaced: [...(r.relayed.replaced ?? []), before] }) };
  log(record, "relayed", { ticket: number, id, to, maintainerRequest: filed.number });
}
const coordinatorName = (record) => `coordinator session ${record.coordinator.session}${record.title ? ` (title ${JSON.stringify(record.title)})` : ""}`;
function reportContact(record, owner, defaults = readWriterDefaults()) {
  const how = defaults.routes[routeVendor(owner.model)]?.find((r) => r.route === owner.route)?.reports?.[record.coordinator.harness];
  if (!how?.mechanism) return `${how?.unsupported ?? "this route cannot message it"}; report in your transcript, and ${defaults.reportFallback}`;
  if (record.coordinator.harness !== "claude") return how.mechanism;
  if (!record.title) throw new Error("The coordinator has no recorded ListAgents title; run init to record its title before briefing writers");
  return `${how.mechanism}. Resolve ${JSON.stringify(record.title)} with ListAgents before sending; if multiple matches are ambiguous, or the recorded title is missing or renamed, stop and report the address blocker in your transcript rather than guessing. Cross-check the coordinator identity ${record.coordinator.session} and host ${record.coordinator.host} against your assignment; do not send to the session id`;
}
const contactLine = (record, owner, defaults) => `Your coordinator is now session ${record.coordinator.session} on ${record.coordinator.host}, title ${JSON.stringify(record.title ?? null)}; send every further report, blocker and question using this contact instruction: ${reportContact(record, owner, defaults)}. This holds even if you set the rest of this message aside as a copy you already have.`;

export function assertExtensionPublished(record, number, text) {
  const quoted = (record.tickets[number]?.requests ?? []).flatMap((q) => [q.text, q.answer?.quoted]).filter((t) => typeof t === "string" && t).sort((a, b) => b.length - a.length);
  const words = quoted.reduce((left, t) => left.split(t).join(" "), String(text ?? ""));
  const limit = Math.max(0, ...[...words.matchAll(/\breviewRoundLimit\W{0,3}(?:(?:to|of|is)\s+)?(\d+)/gi)].map((m) => Number(m[1])));
  if (limit <= 3) return;
  const decisions = (record.tickets[number]?.checkpoints ?? []).filter((d) => d.state === "published" || d.state === "intent");
  const latest = decisions.at(-1);
  if (latest?.state === "published" && latest.kind === "extend" && latest.limit >= limit) return;
  throw new Error(`This message to #${number}'s writer sets reviewRoundLimit ${limit}, and the latest decision for #${number} is ${latest ? `${latest.id}, ${latest.kind}${latest.kind === "extend" ? ` to ${latest.limit}` : ""}, ${latest.state}` : "none"}, not a published extension to ${limit}. An extension past round 3 exists only as a published checkpoint decision: run review-checkpoint.mjs decide --kind extend, post it, record published, then send the writer the decision's text`);
}

function answerWords(number, r, { text, maintainerRequest }) {
  const relayed = r.relayed?.maintainerRequest;
  if (!relayed) {
    if (maintainerRequest) throw new Error(`Request ${r.id} was not relayed to the maintainer as a filed request; relay it with --maintainer-request first`);
    if (!text) throw new Error("--text must give the answer");
    return { words: text };
  }
  if (!maintainerRequest || maintainerRequest.number !== relayed.number) throw new Error(`Request ${r.id} was relayed as maintainer request #${relayed.number}; answer it with --maintainer-request ${relayed.number}, whose recorded answer is the words sent, and give only your own instructions with --text`);
  const recorded = recordedAnswer(maintainerRequest, number, { what: `Answering request ${r.id}`, kinds: ["decision", "task"], fallback: true });
  return { words: text ? `${recorded.text}\nThe coordinator adds: ${text}` : recorded.text, quoted: recorded.text };
}

export function answer(record, { ticket: number, request: id, text, retry = false, maintainerRequest }) {
  const r = findRequest(record, number, id);
  if (r.answer?.state === "delivered") throw new Error(`Request ${id} was already answered at ${r.answer.time}`);
  if (r.answer?.state === "intent" && !retry) throw new Error(`Answer ${r.answer.deliveryId} to request ${id} has no recorded outcome; settle it from the writer's transcript, or resend with --retry`);
  if (!r.answer && retry) throw new Error(`Request ${id} has no answer to retry`);
  const { words, quoted } = retry ? { words: r.answer.text, quoted: r.answer.quoted } : answerWords(number, r, { text, maintainerRequest });
  if (!retry) assertExtensionPublished(record, number, text);
  const owner = ticketOf(record, number).owner, to = record.coordinator.session;
  r.answer = { state: "intent", text: words, ...(quoted && { quoted }), deliveryId: randomUUID().slice(0, 8), attempts: (r.answer?.attempts ?? 0) + 1, time: new Date().toISOString(), to };
  log(record, "answer-intent", { ticket: number, id, deliveryId: r.answer.deliveryId, attempt: r.answer.attempts });
  const contactNote = owner ? `\n${contactLine(record, owner)}` : "";
  return { message: `Answer to your request ${id}, which asked: "${r.text}" (delivery ${r.answer.deliveryId}):\n${words}\nIf you already received an answer to request ${id}, ignore this copy.${contactNote}` };
}
export function answered(record, { ticket: number, request: id, evidence }) {
  const r = findRequest(record, number, id);
  if (r.answer?.state !== "intent") throw new Error(`Request ${id}'s answer is at ${r.answer?.state ?? "no step"}; record answer before sending it`);
  r.answer = { ...r.answer, state: "delivered", time: new Date().toISOString(), ...(evidence && { evidence }) };
  const owner = ticketOf(record, number).owner;
  if (owner?.coordinator && r.answer.to) moveContact(owner, r.answer.to);
  log(record, "answered", { ticket: number, id, deliveryId: r.answer.deliveryId });
}

function moveContact(owner, to) {
  if (owner.brief && !owner.brief.coordinator && owner.coordinator) owner.brief.coordinator = owner.coordinator;
  owner.coordinator = to;
}

export function contact(record, { ticket: number, retry = false, defaults = readWriterDefaults() }) {
  const owner = ticketOf(record, number).owner, to = record.coordinator.session;
  if (!owner?.coordinator) throw new Error(`#${number} has no writer this run briefed`);
  if (owner.coordinator === to) throw new Error(`#${number}'s writer already reports to ${to}`);
  if (owner.contact?.state === "intent" && !retry) throw new Error(`Contact notice ${owner.contact.deliveryId} to #${number}'s writer has no recorded outcome; settle it from the writer's transcript, or resend with --retry`);
  if (retry && owner.contact?.state !== "intent") throw new Error(`#${number} has no contact notice to retry`);
  owner.contact = { state: "intent", to, deliveryId: randomUUID().slice(0, 8), attempts: (owner.contact?.attempts ?? 0) + 1, time: new Date().toISOString() };
  log(record, "contact-intent", { ticket: number, to, deliveryId: owner.contact.deliveryId, attempt: owner.contact.attempts });
  return { message: `Assignment ${owner.launchId} (contact notice ${owner.contact.deliveryId}): your coordinator is now session ${to} on ${record.coordinator.host}, which took over from ${owner.coordinator}. ${contactLine(record, owner, defaults)} A second copy of this notice says the same and needs nothing more.` };
}
export function contacted(record, { ticket: number, evidence }) {
  const owner = ticketOf(record, number).owner;
  if (owner?.contact?.state !== "intent") throw new Error(`#${number}'s contact notice is at ${owner?.contact?.state ?? "no step"}; record contact before sending it`);
  owner.contact = { ...owner.contact, state: "delivered", time: new Date().toISOString(), ...(evidence && { evidence }) };
  moveContact(owner, owner.contact.to);
  log(record, "contacted", { ticket: number, to: owner.contact.to, deliveryId: owner.contact.deliveryId });
}
export function result(record, { ticket: number, report: file }) {
  const report = readJson(file);
  const ticket = ticketOf(record, number);
  const missing = reportFieldsOf(ticket).filter((f) => report?.[f] === undefined);
  if (missing.length) throw new Error(`The writer's report lacks ${missing.join(", ")}; ask the writer for them`);
  if (report.filed !== undefined) checkFiledField(report.filed);
  ticket.results.push({ time: new Date().toISOString(), report });
  if (ticket.owner) noteSession(ticket.owner);
  const gap = ticket.owner && confirmationGap(ticket.owner, report);
  if (gap) recordMismatch(ticket.owner, "report", `the writer reported ${gap}`);
  log(record, "result", { ticket: number, pr: report.pr, reviewedHead: report.reviewedHead, ...(gap && { mismatch: ticket.owner.mismatch }) });
  const named = filedNumbers(report.filed).filter((n) => !record.filed?.[n]);
  if (report.filed === undefined) return { filed: `the report lists no filed tickets; read what #${number}'s writer filed from GitHub (its PR report's Notes for reviewers, and tickets whose provenance line names #${number}'s PR) and record each with filed` };
  if (named.length) return { filed: `the report names ${named.map((n) => `#${n}`).join(", ")} as filed; confirm each on GitHub and record it with filed` };
}

export const FILED_OUTCOMES = ["completes", "needed", "separate", "maintainer"];

const isTicketNumber = (n) => Number.isSafeInteger(n) && n > 0;
export function checkFiledField(value) {
  if (typeof value === "string" && /^none\.?$/i.test(value.trim())) return;
  if (Array.isArray(value) && value.every((x) => isTicketNumber(x) || (typeof x === "object" && x !== null && isTicketNumber(x.number)))) return;
  throw new Error(`The report's filed field must be "None" or a list of entries, each a ticket number or { "number": N, "reading": "<how it relates to the fix>" }, not ${JSON.stringify(value)}; ask the writer for it in that shape`);
}
export const filedNumbers = (value) => (Array.isArray(value) ? [...new Set(value.map((x) => (typeof x === "object" && x !== null ? x.number : x)).filter(isTicketNumber))] : []);

const filedEntry = (record, number) => {
  const entry = record.filed?.[number];
  if (!entry) throw new Error(`#${number} is not recorded as filed during the run; record it with filed first`);
  return entry;
};

export function filed(record, { filed: number, ticket: from, pr, source, reading }) {
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error("--filed must be the filed ticket's number");
  if (!source) throw new Error("--source must say where GitHub confirms the ticket was filed during the run (the PR report's Notes for reviewers, or the ticket's provenance line)");
  if (number === record.issue) throw new Error(`#${number} is the parent issue`);
  if (from !== undefined && from === number) throw new Error(`#${number} cannot have been filed from its own fix`);
  if (record.filed?.[number]) throw new Error(`#${number} was already recorded as filed at ${record.filed[number].time}`);
  if (record.filedDismissed?.[number]) throw new Error(`#${number} was dismissed at ${record.filedDismissed[number].time} as no ticket a writer filed or reused (${record.filedDismissed[number].evidence})`);
  (record.filed ??= {})[number] ={ number, from: from ?? null, pr: pr ?? null, source, reading: reading ?? null, time: new Date().toISOString(), outcome: null };
  log(record, "filed", { filed: number, from: from ?? null, pr: pr ?? null });
}

export function dismiss(record, { filed: number, ticket: from, evidence }) {
  if (!isTicketNumber(number) || !evidence) throw new Error("--filed must be the number the report names and --evidence say what GitHub shows: that it is no ticket the writer filed or reused");
  if (record.filed?.[number]) throw new Error(`#${number} is recorded as filed during the run; triage it instead`);
  const named = Object.entries(record.tickets ?? {}).filter(([, t]) => (t.results ?? []).some((r) => filedNumbers(r.report?.filed).includes(number))).map(([n]) => Number(n));
  if (!named.length) throw new Error(`No writer's report names #${number} as filed`);
  if (from !== undefined && !named.includes(from)) throw new Error(`#${from}'s writer's report does not name #${number}; ${named.map((n) => `#${n}`).join(", ")} ${named.length > 1 ? "do" : "does"}`);
  (record.filedDismissed ??= {})[number] = { number, from: from ?? named[0], evidence, time: new Date().toISOString() };
  log(record, "filed-dismissed", { filed: number, from: from ?? named[0] });
}

const raisedRequest = (outcome) => (outcome?.kind === "maintainer" ? outcome.maintainerRequest ?? null : null);
export function releaseRaised(raised, maintainerRequest, number, what, { fallback = false } = {}) {
  const release = `#${number} waits on the maintainer's answer in request #${raised.number}; ${what} only once that answer is recorded${fallback ? ", its fallback is taken" : ""} or the request is withdrawn, passing --maintainer-request ${raised.number}`;
  if (typeof maintainerRequest !== "object" || maintainerRequest === null || maintainerRequest.number !== raised.number) throw new Error(`${release}${maintainerRequest?.number ? `, not #${maintainerRequest.number}` : ""}`);
  if (maintainerRequest.state === "withdrawn") return { request: raised.number, state: "withdrawn" };
  return recordedAnswer(maintainerRequest, number, { what: release, fallback });
}

export function triage(record, { filed: number, outcome: kind, slice, under, reason, question, maintainerRequest }) {
  const entry = filedEntry(record, number);
  if (!FILED_OUTCOMES.includes(kind)) throw new Error(`--outcome must be ${FILED_OUTCOMES.join(", ")}`);
  const raised = raisedRequest(entry.outcome);
  const released = kind !== "maintainer" && raised ? releaseRaised(raised, maintainerRequest, number, `triage it as ${kind}`) : null;
  const heldSlice = entry.outcome?.slice;
  if (kind === "maintainer" && raised && (maintainerRequest?.number !== raised.number || (heldSlice !== undefined && slice !== heldSlice))) throw new Error(`#${number} waits on the maintainer's answer in request #${raised.number}${heldSlice !== undefined ? `, holding #${heldSlice}'s PR` : ""}; raising it again keeps that request${heldSlice !== undefined ? ` and --slice ${heldSlice}` : ""}. Replace the request with asked, or release the hold first by triaging it as another outcome with the request's recorded answer or withdrawal`);
  if (kind !== "maintainer" && !raised && maintainerRequest !== undefined) throw new Error("--maintainer-request belongs to --outcome maintainer, which raises the ticket with the maintainer, or to re-triaging a ticket raised with a request, which names that request");
  let outcome;
  if (kind === "completes") {
    if (!Number.isSafeInteger(slice) || !reason) throw new Error("--slice must name the slice whose fix the ticket completes, and --reason say how (the same root cause, code it would replace or remove, or a workaround it names)");
    outcome = { kind, slice, reason };
  } else if (kind === "needed") {
    if (!Number.isSafeInteger(under) || !reason) throw new Error("--under must name the issue in the parent's tree it was attached under, and --reason what of the parent's goal or criteria needs it");
    outcome = { kind, under, reason };
  } else if (kind === "separate") {
    if (!Number.isSafeInteger(under) || !reason) throw new Error("--under must name the umbrella outside the parent's tree it was attached under, and --reason say why the ticket is separate work; when no umbrella exists, record maintainer instead");
    outcome = { kind, under, reason };
  } else {
    if (!question) throw new Error("--question must give the question raised with the maintainer");
    if (slice !== undefined && !Number.isSafeInteger(slice)) throw new Error("--slice must be the number of the slice whose PR holds on the answer");
    const filedRequest = heldRequest(record, maintainerRequest, number, { what: `Raising #${number} with the maintainer`, kinds: ["decision"] });
    outcome = { kind, question, maintainerRequest: filedRequest, ...(slice !== undefined && { slice }) };
  }
  const previous = entry.outcome;
  entry.outcome = { ...outcome, ...(released && { released: { request: released.request, state: released.state } }), time: new Date().toISOString() };
  log(record, "triaged", { filed: number, outcome: kind, ...(previous && { replaced: previous.kind }) });
}

export function interim(record, { filed: number, maintainerRequest }) {
  const entry = filedEntry(record, number);
  const o = entry.outcome;
  if (!o || !(o.kind === "completes" || (o.kind === "maintainer" && o.slice !== undefined))) throw new Error(`#${number} is not triaged as completing a slice's fix`);
  const raised = raisedRequest(o);
  if (raised && Number.isSafeInteger(maintainerRequest?.number) && maintainerRequest.number !== raised.number) throw new Error(`#${number} was raised with the maintainer in request #${raised.number}; only that request's recorded answer accepts the narrow fix as an interim, not #${maintainerRequest.number}`);
  const recorded = recordedAnswer(maintainerRequest, number, { what: "interim" });
  const time = new Date().toISOString();
  entry.outcome = { kind: "completes", slice: o.slice, reason: o.reason ?? o.question, interim: { request: recorded.request, url: recorded.url, state: recorded.state, decision: recorded.text, time }, time };
  log(record, "interim", { filed: number, slice: o.slice, maintainerRequest: recorded.request });
}

export const completingTickets = (record, slice) => Object.values(record.filed ?? {}).filter((e) => e.outcome && (e.outcome.kind === "completes" || e.outcome.kind === "maintainer") && e.outcome.slice === slice && !e.outcome.interim);

export function filedActions(record) {
  const out = [];
  for (const e of Object.values(record.filed ?? {})) {
    if (!e.outcome) out.push({ number: e.number, action: "triage-filed", reason: `filed during the run${e.from ? ` from #${e.from}'s fix${e.pr ? ` (PR #${e.pr})` : ""}` : " by the coordinator"}, with no triage outcome; read it against the PR it came from and record triage`, ...(e.from && { from: e.from }) });
    else if (e.outcome.kind === "separate" && !isTicketNumber(e.outcome.under)) out.push({ number: e.number, action: "triage-filed", unplaced: true, reason: "triaged separate with no umbrella it was attached under; attach it under the open umbrella whose Scope covers it and record triage again with --under, or record maintainer when no umbrella exists", ...(e.from && { from: e.from }) });
  }
  const named = new Map();
  for (const [n, t] of Object.entries(record.tickets ?? {})) for (const r of t.results ?? []) for (const f of filedNumbers(r.report?.filed)) if (!record.filed?.[f] && !record.filedDismissed?.[f] && !named.has(f)) named.set(f, Number(n));
  for (const [f, from] of named) out.push({ number: f, action: "confirm-filed", reason: `#${from}'s writer reports it filed it; confirm on GitHub that it was filed during the run, then record it with filed and triage it, or, when GitHub shows the writer neither filed nor reused it, record dismiss with that evidence`, from });
  return out.sort((a, b) => a.number - b.number);
}

const ARTIFACT_DIR = /^(writer|launch|resume)-(\d+)-/;
const recordedParentsOf = (own) => [own.owner, own.pending, ...(own.history ?? []).map((h) => h.owner ?? h.pending)].map((o) => o?.artifactParent).filter((p) => typeof p === "string" && path.isAbsolute(p));

function artifactParentsOf(record, numbers) {
  const root = writerJobRootOf(mainCheckout(record.checkout));
  const parents = [...numbers.flatMap((number) => recordedParentsOf(record.tickets[number])), ...numbers.map((number) => path.join(root, `issue-${number}`))];
  return parents.reduce((seen, p) => (seen.some((q) => samePath(q, p)) ? seen : [...seen, p]), []);
}


const isArtifactDir = (entry) => entry.isDirectory() && !entry.isSymbolicLink() && ARTIFACT_DIR.test(entry.name);

const ARTIFACT_SCAN_MS = 60000;
const sizeNotes = ({ unread, partial }) => ({ ...(unread && { unread }), ...(partial && { partial }) });

function treeSize(root, until) {
  let bytes = 0, unread = 0;
  const queue = [root];
  while (queue.length) {
    if (Date.now() >= until) return { bytes, unread, partial: true };
    const at = queue.pop();
    try {
      const stat = fs.lstatSync(at);
      if (stat.isDirectory()) for (const name of fs.readdirSync(at)) queue.push(path.join(at, name));
      else if (stat.isFile()) bytes += stat.size;
    } catch (error) { if (error.code !== "ENOENT") unread++; }
  }
  return { bytes, unread, partial: false };
}

function artifactUsage(record, scanMs) {
  const until = Date.now() + scanMs;
  const usage = [];
  for (const parent of artifactParentsOf(record, Object.keys(record.tickets ?? {}))) {
    let entries;
    try { entries = fs.readdirSync(parent, { withFileTypes: true }); }
    catch (error) { if (error.code !== "ENOENT") usage.push({ parent, unlisted: error.code ?? error.message }); continue; }
    let bytes = 0, unread = 0, partial = false;
    const perTicket = new Map();
    for (const entry of entries) {
      const size = treeSize(path.join(parent, entry.name), until);
      partial ||= size.partial;
      bytes += size.bytes;
      unread += size.unread;
      const number = isArtifactDir(entry) ? Number(ARTIFACT_DIR.exec(entry.name)[2]) : null;
      if (record.tickets[number]) perTicket.set(number, (perTicket.get(number) ?? 0) + size.bytes);
    }
    const tickets = [...perTicket].map(([number, size]) => ({ ticket: number, bytes: size, held: Boolean(record.tickets[number].owner || record.tickets[number].pending) })).sort((a, b) => b.bytes - a.bytes);
    usage.push({ parent, bytes, ...sizeNotes({ unread, partial }), tickets });
  }
  return usage;
}

function streamed(pending, number) {
  if (!pending?.artifactParent) return false;
  try { return fs.statSync(path.join(launchDirOf(pending, number), "out.jsonl")).size > 0; } catch (error) { return error.code !== "ENOENT"; }
}

function unreportedWriter(ticket, number) {
  const starts = (ticket.history ?? []).flatMap(({ owner, pending }) => (owner
    ? [latestWriterStart(owner), Date.parse(owner.unconfirmedResume?.time)].map((time) => ({ time, id: owner.launchId ?? "adopted" }))
    : streamed(pending, number) ? [{ time: Date.parse(pending.time), id: pending.launchId }] : []));
  const last = starts.filter((s) => !Number.isNaN(s.time)).reduce((a, b) => (a && a.time > b.time ? a : b), null);
  return !last || (ticket.results ?? []).some((r) => Date.parse(r.time) >= last.time) ? null : last.id;
}

export function cleanArtifacts(record, { ticket: number, evidence, processes = liveDeps.processes, remove = removeJobDir }) {
  const ticket = ticketOf(record, number);
  if (ticket.owner) throw new Error(`#${number} still has a writer; release it before its artifacts go`);
  if (ticket.pending) throw new Error(`#${number} has a pending start; settle it before its artifacts go`);
  const unreported = unreportedWriter(ticket, number);
  if (unreported && !evidence?.trim()) throw new Error(`#${number}'s last writer (${unreported}) has no report recorded since it started, and its artifacts may hold the only copy; record the report with result, or pass --evidence saying where its outcome is kept`);
  const parents = artifactParentsOf(record, [number]);
  const listing = processes();
  const removed = [], kept = [];
  for (const parent of parents) {
    let entries;
    try { entries = fs.readdirSync(parent, { withFileTypes: true }); }
    catch (error) { if (error.code === "ENOENT") continue; kept.push({ dir: parent, reason: `could not be listed (${error.code ?? error.message})` }); continue; }
    for (const entry of entries) {
      if (!isArtifactDir(entry)) continue;
      const kind = ARTIFACT_DIR.exec(entry.name);
      if (Number(kind[2]) !== number) continue;
      const dir = path.join(parent, entry.name);
      if (kind[1] === "writer") {
        let owner;
        try { owner = JSON.parse(fs.readFileSync(path.join(dir, "owner.json"), "utf8")); }
        catch (error) { kept.push({ dir, reason: `its owner.json could not be read (${error.code ?? error.message})` }); continue; }
        if (owner?.issue !== number) { kept.push({ dir, reason: `its owner.json names #${owner?.issue}` }); continue; }
      }
      if (!listing.ok) { kept.push({ dir, reason: `the processes on this machine could not be listed (${listing.err})` }); continue; }
      const users = usersOf(dir, listing.list, process.pid);
      if (users.length) { kept.push({ dir, reason: `its path is on the command line of pid ${users.map((p) => p.pid).join(", ")}` }); continue; }
      try { remove(dir); removed.push(dir); }
      catch (error) { kept.push({ dir, reason: `removal failed (${error.code ?? error.message}); the directory is ${fs.existsSync(dir) ? "still there" : "gone"}` }); }
    }
  }
  const until = Date.now() + ARTIFACT_SCAN_MS;
  for (const k of kept) if (fs.existsSync(k.dir)) { const size = treeSize(k.dir, until); Object.assign(k, { bytes: size.bytes, ...sizeNotes(size) }); }
  log(record, "artifacts-cleaned", { ticket: number, removed, kept, ...(unreported && { unreported, evidence }) });
  return { removed, kept };
}

export function diskRecovery(record, { removed, branch, classifier }) {
  if (!removed || !classifier) throw new Error("--removed and --classifier must name the removed path and the classifier's merged-and-removable row");
  record.diskRecoveries.push({ time: new Date().toISOString(), removed, branch: branch ?? null, classifier });
  log(record, "disk-recovery", { removed });
}

const UNSAFE = /["'%^&|<>!`$\r\n]/;
export function checkLaunchArgs(args, pending) {
  for (const arg of args) if (UNSAFE.test(arg)) throw new Error(`Launch argument ${JSON.stringify(arg)} holds a character the command line would interpret`);
  const only = (flag) => { const at = args.flatMap((a, i) => (a === flag ? [i] : [])); if (at.length !== 1) throw new Error(`The launch needs exactly one ${flag}`); return args[at[0] + 1]; };
  if (only("--model") !== pending.model) throw new Error(`The launch's --model must be ${pending.model}`);
  if (only("--effort") !== pending.effort) throw new Error(`The launch's --effort must be ${pending.effort}`);
  if (pending.route === "agy-cli") {
    if (only("--output-format") !== "stream-json") throw new Error("The launch's --output-format must be stream-json");
    if (!args.includes("--dangerously-skip-permissions")) throw new Error("The launch needs --dangerously-skip-permissions");
    return;
  }
  if (!pending.permissionMode) throw new Error("The claim recorded no permission mode; withdraw it and claim again");
  if (only("--permission-mode") !== pending.permissionMode) throw new Error(`The launch's --permission-mode must be ${pending.permissionMode}, the mode the claim requested`);
}

function agyLaunchCwd(record, worktree) {
  return worktree && fs.existsSync(worktree) ? worktree : record.checkout;
}

function assertAgyWorktreeHooks(cwd) {
  if (!fs.existsSync(path.join(cwd, ".agents", "hooks.json"))) {
    throw new Error(`Worktree ${cwd} lacks .agents/hooks.json; agy-cli refuses to launch without the repository hook policy`);
  }
}

function createThroughWmi(commandLine, cwd, exec) {
  const script = `$s = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:LAUNCH_COMMAND; CurrentDirectory = $env:LAUNCH_CWD; ProcessStartupInformation = $s }; "$($r.ReturnValue) $($r.ProcessId)"`;
  const reply = exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, env: { ...process.env, LAUNCH_COMMAND: commandLine, LAUNCH_CWD: cwd } }).trim();
  return reply.split(" ").map(Number);
}

export function startDetachedWriter({ executable, args, cwd, launchDir }, { exec = execFileSync, platform = process.platform } = {}) {
  const prompt = path.join(launchDir, "prompt.txt"), out = path.join(launchDir, "out.jsonl"), err = path.join(launchDir, "err.log");
  if (platform === "win32") {
    const quoted = [executable, ...args].map((a) => `"${a}"`).join(" ");
    const commandLine = `cmd.exe /d /s /c "${quoted} < "${prompt}" 1> "${out}" 2> "${err}""`;
    const [code, pid] = createThroughWmi(commandLine, cwd, exec);
    if (code !== 0) return { started: false, reason: `Win32_Process.Create returned ${code}` };
    return { started: true, pid };
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^CLAUDE/i.test(key)));
  const quote = (a) => `'${a}'`;
  const child = spawnDetachedProcess("/bin/sh", ["-c", `${[executable, ...args].map(quote).join(" ")} < ${quote(prompt)} > ${quote(out)} 2> ${quote(err)}; echo $? > ${quote(path.join(launchDir, "exit.txt"))}`], { cwd, env, stdio: "ignore" });
  child.unref();
  return { started: true, pid: child.pid };
}

export const launchDirOf = (pending, number) => path.join(pending.artifactParent, `launch-${number}-${pending.launchId}`);

export function launch(record, { ticket: number, executable, args = [], prompt, host = os.hostname(), identify = processIdentity, spawner = startDetachedWriter, observe, observations }) {
  const ticket = ticketOf(record, number), pending = ticket.pending;
  if (!pending || pending.operation !== "dispatch" || !DETACHED_ROUTES.has(pending.route)) throw new Error(`#${number} has no pending detached CLI dispatch to launch`);
  assertStartable(record, pending, host);
  if (pending.route === "agy-cli") {
    const blocked = modeBlock(record);
    if (blocked) throw new Error(blocked);
  }
  if (!path.isAbsolute(executable ?? "") || UNSAFE.test(executable) || !path.isAbsolute(prompt ?? "")) throw new Error("--executable and --prompt must be absolute paths");
  checkLaunchArgs(args, pending);
  const cwd = pending.route === "agy-cli" ? agyLaunchCwd(record, pending.worktree) : record.checkout;
  if (pending.route === "agy-cli") assertAgyWorktreeHooks(cwd);
  const launchDir = launchDirOf(pending, number);
  if (UNSAFE.test(launchDir) || UNSAFE.test(cwd)) throw new Error(`${launchDir} holds a character the command line would interpret`);
  if (fs.existsSync(launchDir)) throw new Error(`Launch ${pending.launchId} was already attempted; reconcile it`);
  if (observe) checkMachineStart(record, observe(record), { starting: number, observations, host, identify, freeBytes: freeBytesAt(record.checkout) });
  fs.mkdirSync(launchDir, { recursive: true });
  fs.copyFileSync(prompt, path.join(launchDir, "prompt.txt"));
  let outcome;
  try { outcome = spawner({ executable, args: [...args, "--add-dir", launchDir], cwd, launchDir }); }
  catch (error) { throw new Error(`The outcome of launch ${pending.launchId} is uncertain (${error.message}); it stays pending, and reconcile settles it before any retry`); }
  if (!outcome.started) {
    log(record, "launch-failed", { ticket: number, launchId: pending.launchId, reason: outcome.reason });
    ticket.history.push(settledStart(pending, { failed: outcome.reason }));
    ticket.pending = null;
    return { started: false, reason: outcome.reason };
  }
  const identity = identify(outcome.pid);
  const sent = fs.readFileSync(path.join(launchDir, "prompt.txt"), "utf8");
  ticket.owner = ownerFrom(pending, { kind: "process", pid: outcome.pid, start: identity?.start ?? null, host, launchDir }, sentBrief("prompt", sent), toldCoordinator(pending, sent, record));
  noteSession(ticket.owner);
  log(record, "launched", { ticket: number, launchId: pending.launchId, handle: ticket.owner.handle });
  ticket.pending = null;
  return { started: true, owner: ticket.owner };
}

const step = (holder, name, state, detail = {}) => { (holder.steps ??= []).push({ step: name, state, time: new Date().toISOString(), ...detail }); };
const lastOpenStep = (owner) => owner?.opened?.steps?.at(-1) ?? null;

export function streamInitSession(text, label = "stream") {
  for (const line of String(text ?? "").replace(byteOrderMark, "").split(/\r?\n/)) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row?.type === "system" && row.subtype === "init") {
      if (!new RegExp(`^${UUID}$`, "i").test(row.session_id ?? "")) throw new Error(`The init line of ${label} names no session id`);
      return row.session_id;
    }
    if (row?.event === "init") {
      if (!new RegExp(`^${UUID}$`, "i").test(row.conversation_id ?? "")) throw new Error(`The init line of ${label} names no conversation id`);
      return row.conversation_id;
    }
  }
  return null;
}

export function streamSession(launchDir, use = "open") {
  const out = path.join(launchDir ?? "", "out.jsonl");
  if (!launchDir || !fs.existsSync(out)) throw new Error(`No stream at ${out}; the ${use} reads the writer's session from it, and only a detached CLI writer has one`);
  const session = streamInitSession(fs.readFileSync(out, "utf8"), out);
  if (session) return session;
  throw new Error(`${out} has no init line naming the writer's session`);
}

export function agyStreamOutcome(launchDir) {
  const out = path.join(launchDir ?? "", "out.jsonl");
  if (!launchDir || !fs.existsSync(out)) return { outcome: "not running", conversationId: null };
  const text = fs.readFileSync(out, "utf8").replace(byteOrderMark, "");
  if (!text.trim()) return { outcome: "not running", conversationId: null };
  let conversationId = null;
  let resultRow = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row?.event === "init" && new RegExp(`^${UUID}$`, "i").test(row.conversation_id ?? "")) conversationId = row.conversation_id;
    if (row?.event === "result") resultRow = row;
  }
  if (!resultRow) return { outcome: "unconfirmed", conversationId };
  const status = resultRow.result?.status ?? "ERROR";
  if (status === "SUCCESS") return { outcome: "started and ended", status, conversationId };
  return { outcome: "failed", status, ...(resultRow.result?.error && { error: String(resultRow.result.error).slice(0, 300) }), conversationId };
}

function savedIntent(file, coordinator, intent, number, afterIntent) {
  if (!afterIntent) return;
  try { afterIntent(); }
  catch (error) {
    updateRecord(file, { expectRevision: intent.record.revision, coordinator }, (r) => { step(ticketOf(r, number).owner.opened, "open", "failed", { reason: `not run: ${error.message}` }); });
    throw error;
  }
}

export function runHandoff({ executable, sessionId, cwd }, { exec = execFileSync, platform = process.platform } = {}) {
  if (platform !== "win32") throw new Error(`handing a session to the desktop app is verified only on Windows, not ${platform}`);
  const commandLine = `cmd.exe /d /c ""${executable}" --desktop --resume ${sessionId}"`;
  const [code, pid] = createThroughWmi(commandLine, cwd, exec);
  return code === 0 ? { requested: true, pid } : { requested: false, reason: `Win32_Process.Create returned ${code}` };
}

export function openWriter(file, { coordinator, expectRevision, ticket: number, executable, runner = runHandoff, host = os.hostname(), identify = processIdentity, census = processCensus, afterIntent }) {
  const preview = readRecord(file);
  if (preview.tickets?.[number]?.owner?.route !== "agy-cli") {
    if (!path.isAbsolute(executable ?? "") || UNSAFE.test(executable)) throw new Error("--executable must be the absolute Claude CLI path");
  }
  const intent = updateRecord(file, { expectRevision, coordinator }, (r) => {
    if (r.handoff) throw new Error(`A planned handoff stopped new work at ${r.handoff.since}; nothing was opened`);
    const owner = ticketOf(r, number).owner;
    if (owner?.route === "agy-cli") {
      const session = owner.sessionId ?? sessionOf(owner);
      const transcript = session ? agyTranscript(agyAppDataDir(), session) : "<ANTIGRAVITY_APP_DATA_DIR>/brain/<conversationId>/.system_generated/logs/transcript.jsonl";
      const out = owner.handle?.launchDir ? path.join(owner.handle.launchDir, "out.jsonl") : null;
      throw new Error(`#${number}'s agy-cli Gemini writer has no desktop session; read its transcript at ${transcript}${out ? ` or stream at ${out}` : ""}`);
    }
    if (owner?.route !== "claude-cli" || owner.handle.kind !== "process") throw new Error(`#${number} has no detached claude-cli writer to open`);
    if (owner.handle.host && owner.handle.host !== host) throw new Error(`#${number}'s writer runs on ${owner.handle.host}; open it there`);
    const s = ownerStatus(owner, {}, { host, identify, census });
    if (s.status !== "exited") throw new Error(`#${number}'s writer is ${s.status} (${s.reason}); only an idle writer, whose turn has ended, is opened in the app`);
    const last = lastOpenStep(owner);
    if (last && last.state !== "failed") throw new Error(`#${number}'s writer was already opened (open ${last.state}); settle that open, and never run it twice`);
    owner.opened = { sessionId: streamSession(owner.handle.launchDir), steps: owner.opened?.steps ?? [] };
    step(owner.opened, "open", "intent");
  });
  savedIntent(file, coordinator, intent, number, afterIntent);
  const sessionId = intent.record.tickets[number].owner.opened.sessionId;
  let outcome;
  try { outcome = runner({ executable, sessionId, cwd: intent.record.checkout }); }
  catch (error) { outcome = { requested: false, uncertain: true, reason: error.message }; }
  const done = updateRecord(file, { expectRevision: intent.record.revision, coordinator }, (r) => {
    const opened = ticketOf(r, number).owner.opened;
    step(opened, "open", outcome.requested ? "requested" : outcome.uncertain ? "uncertain" : "failed", outcome.requested ? {} : { reason: outcome.reason });
    log(r, "open", { ticket: number, sessionId, requested: Boolean(outcome.requested) });
  });
  return { revision: done.record.revision, sessionId, ...outcome };
}

export function opened(record, { ticket: number, session }) {
  const owner = ticketOf(record, number).owner, last = lastOpenStep(owner);
  if (!last || !["requested", "intent", "uncertain"].includes(last.state) || owner.opened.session) throw new Error(`#${number} has no open to confirm${last ? ` (open ${last.state})` : ""}`);
  const expected = `local_${owner.opened.sessionId}`;
  if (session !== expected) throw new Error(`--session must be ${expected}, the app's id for the session that was opened`);
  owner.opened.session = session;
  step(owner.opened, "open", "confirmed", { session, ...(last.state !== "requested" && { after: `open ${last.state}` }) });
  log(record, "opened", { ticket: number, session });
}

export function deliver(record, { ticket: number, retry = false }) {
  const owner = ticketOf(record, number).owner;
  if (record.handoff) throw new Error(`A planned handoff stopped new starts at ${record.handoff.since}; the brief to #${number}'s writer waits for the next coordinator`);
  if (!retry) throw new Error("The brief went with the writer's start; resend it with deliver --retry");
  if (!owner?.brief) throw new Error(`#${number} has no writer this coordinator briefed; an existing writer adopted with its work already has its assignment`);
  if (owner.acknowledged) throw new Error(`#${number}'s writer acknowledged its brief at ${owner.acknowledged.time}`);
  const to = record.coordinator.session;
  const text = typeof owner.brief.text === "string" ? namingCoordinator(owner, record, owner.brief.text) : undefined;
  owner.brief = { ...owner.brief, ...(text !== undefined && { text, coordinator: to }), to, state: "intent", deliveryId: randomUUID().slice(0, 8), attempts: (owner.brief.attempts ?? 1) + 1, time: new Date().toISOString() };
  log(record, "brief-intent", { ticket: number, handle: owner.handle, deliveryId: owner.brief.deliveryId, attempt: owner.brief.attempts });
  if (typeof owner.brief.text !== "string") return { message: null, resend: `the start kept no copy of the brief; send the writer its start prompt again by its route's own means, naming assignment ${owner.launchId}, then record delivered` };
  return { message: `${assignmentHeader(owner)}\n${owner.brief.text}` };
}
export function delivered(record, { ticket: number, evidence }) {
  const owner = ticketOf(record, number).owner;
  if (owner?.brief?.state !== "intent") throw new Error(`#${number}'s brief is at ${owner?.brief?.state ?? "no step"}; record deliver before sending it`);
  owner.brief = { ...owner.brief, state: "delivered", time: new Date().toISOString(), ...(evidence && { evidence }) };
  log(record, "brief-delivered", { ticket: number, handle: owner.handle, deliveryId: owner.brief.deliveryId });
}

const resumeDirOf = (owner, number, id) => path.join(owner.artifactParent, `resume-${number}-${id}`);
export function resumeWriter(file, { coordinator, expectRevision, ticket: number, executable, args = [], prompt, host = os.hostname(), identify = processIdentity, census = processCensus, spawner = startDetachedWriter, afterIntent, observe, observations }) {
  if (!path.isAbsolute(executable ?? "") || UNSAFE.test(executable) || !path.isAbsolute(prompt ?? "")) throw new Error("--executable and --prompt must be absolute paths");
  const admit = (record) => {
    if (!observe) return;
    const load = checkMachineStart(record, observe(record), { observations, host, identify, freeBytes: freeBytesAt(record.checkout) });
    if (load.writers.some(({ references }) => references.some((ref) => ref.runId === record.runId && ref.ticket === number && ref.state === "executing"))) {
      throw new Error(`#${number}'s writer still has observed execution; reconcile before resuming`);
    }
  };
  const intent = updateRecord(file, { expectRevision, coordinator }, (r) => {
    if (r.handoff) throw new Error(`A planned handoff stopped new work at ${r.handoff.since}; nothing was resumed`);
    const owner = ticketOf(r, number).owner;
    if (!owner || !DETACHED_ROUTES.has(owner.route) || owner.handle.kind !== "process" || !owner.artifactParent) throw new Error(`#${number} has no detached CLI writer to resume`);
    if (owner.handle.host && owner.handle.host !== host) throw new Error(`#${number}'s writer runs on ${owner.handle.host}; resume it there`);
    if (owner.resuming) throw new Error(`Resume ${owner.resuming.id} has no recorded outcome; settle it with reconcile, and never resume again before it`);
    const s = ownerStatus(owner, {}, { host, identify, census });
    if (s.status !== "exited") throw new Error(`#${number}'s writer is ${s.status} (${s.reason}); only a writer whose turn has ended is resumed`);
    const isAgy = owner.route === "agy-cli";
    if (isAgy) {
      const blocked = modeBlock(r);
      if (blocked) throw new Error(blocked);
    }
    const chosen = args.find((a) => (isAgy
      ? /^(-r|--resume|-c|--continue|--conversation)(=.*)?$/
      : /^(-r|--resume|-c|--continue|--session-id|--fork-session|--from-pr|--teleport|--cloud|--environment|--bg|--background|--remote-control|--no-session-persistence|--desktop)(=.*)?$/
    ).test(a));
    if (chosen) throw new Error(isAgy ? `The resume supplies --conversation with the conversation id the writer's stream names; drop ${chosen} from --arg` : `The resume supplies --resume with the session the writer's stream names; drop ${chosen} from --arg`);
    checkLaunchArgs(args, owner);
    assertExtensionPublished(r, number, fs.readFileSync(prompt, "utf8"));
    const cwd = isAgy ? agyLaunchCwd(r, owner.worktree) : r.checkout;
    if (isAgy) assertAgyWorktreeHooks(cwd);
    const sessionId = owner.sessionId ?? streamSession(owner.handle.launchDir, "resume");
    const id = randomUUID();
    const launchDir = resumeDirOf(owner, number, id);
    if (UNSAFE.test(launchDir) || UNSAFE.test(cwd)) throw new Error(`${launchDir} holds a character the command line would interpret`);
    admit(r);
    owner.sessionId = sessionId;
    if (isAgy) owner.conversationId = sessionId;
    const moved = owner.coordinator && owner.coordinator !== r.coordinator.session ? r.coordinator.session : null;
    owner.resuming = { id, launchDir, cwd, route: owner.route, time: new Date().toISOString(), contactNote: contactLine(r, owner), ...(moved && { contactTo: moved }) };
    log(r, "resume-intent", { ticket: number, id, sessionId });
  });
  const { id, launchDir, cwd, route, contactNote } = intent.record.tickets[number].owner.resuming;
  if (afterIntent) {
    try { afterIntent(); }
    catch (error) {
      updateRecord(file, { expectRevision: intent.record.revision, coordinator }, (r) => { const o = ticketOf(r, number).owner; log(r, "resume-failed", { ticket: number, id, reason: `not run: ${error.message}` }); delete o.resuming; });
      throw error;
    }
  }
  try {
    admit(intent.record);
  } catch (error) {
    const refused = updateRecord(file, { expectRevision: intent.record.revision, coordinator }, (r) => {
      delete ticketOf(r, number).owner.resuming;
      log(r, "resume-failed", { ticket: number, id, reason: `not run: ${error.message}` });
    });
    return { revision: refused.record.revision, id, started: false, reason: error.message };
  }
  fs.mkdirSync(launchDir, { recursive: true });
  const text = fs.readFileSync(prompt, "utf8");
  fs.writeFileSync(path.join(launchDir, "prompt.txt"), contactNote && !text.includes(contactNote) ? `${text.replace(/\s*$/, "")}\n${contactNote}\n` : text);
  let outcome;
  const sessionFlag = route === "agy-cli" ? "--conversation" : "--resume";
  try { outcome = spawner({ executable, args: [...args, sessionFlag, intent.record.tickets[number].owner.sessionId, "--add-dir", launchDir], cwd: cwd ?? intent.record.checkout, launchDir }); }
  catch (error) { outcome = { started: false, uncertain: true, reason: error.message }; }
  const done = updateRecord(file, { expectRevision: intent.record.revision, coordinator }, (r) => {
    const o = ticketOf(r, number).owner;
    if (outcome.uncertain) { o.resuming = { ...o.resuming, reason: outcome.reason }; log(r, "resume-uncertain", { ticket: number, id, reason: outcome.reason }); return; }
    const contactTo = o.resuming.contactTo;
    delete o.resuming;
    if (!outcome.started) { log(r, "resume-failed", { ticket: number, id, reason: outcome.reason }); return; }
    if (contactTo) moveContact(o, contactTo);
    const identity = identify(outcome.pid);
    o.handle = { kind: "process", pid: outcome.pid, start: identity?.start ?? null, host, launchDir };
    (o.resumes ??= []).push({ id, time: new Date().toISOString(), launchDir });
    log(r, "resumed", { ticket: number, id, handle: o.handle });
  });
  return { revision: done.record.revision, id, ...outcome };
}

function reconcileActiveAgy(record, owner, number, { host, census, identify }) {
  if (owner.handle.host && owner.handle.host !== host) throw new Error(`Writer on ${owner.handle.host}; reconcile it on that host`);
  const s = ownerStatus(owner, {}, { host, identify, census });
  if (s.status === "live") return { outcome: "running", owner };
  if (s.status !== "exited") throw new Error(`#${number}'s writer state is ${s.status} (${s.reason}); reconcile again`);
  const stream = agyStreamOutcome(owner.handle.launchDir);
  noteSession(owner);
  if (stream.outcome === "started and ended") {
    log(record, "reconciled", { ticket: number, outcome: stream.outcome, status: stream.status, conversationId: stream.conversationId });
    return { outcome: stream.outcome, status: stream.status, conversationId: stream.conversationId, owner };
  }
  if (stream.outcome === "failed") {
    log(record, "reconciled", { ticket: number, outcome: stream.outcome, status: stream.status, ...(stream.error && { error: stream.error }), conversationId: stream.conversationId });
    return { outcome: stream.outcome, status: stream.status, ...(stream.error && { error: stream.error }), conversationId: stream.conversationId, owner };
  }
  log(record, "reconciled", { ticket: number, outcome: "unconfirmed", conversationId: stream.conversationId });
  return { outcome: "unconfirmed", conversationId: stream.conversationId, owner };
}

export function reconcile(record, { ticket: number, host = os.hostname(), census = processCensus, identify = processIdentity }) {
  const ticket = ticketOf(record, number), pending = ticket.pending;
  noteSession(ticket.owner);
  if (!pending && ticket.owner?.resuming) return reconcileResume(record, ticket.owner, number, { host, census, identify });
  if (!pending && ticket.owner?.route === "agy-cli") return reconcileActiveAgy(record, ticket.owner, number, { host, census, identify });
  if (!pending) throw new Error(`#${number} has nothing pending`);
  if (!DETACHED_ROUTES.has(pending.route)) throw new Error(`A ${pending.route} start is confirmed with launched or withdrawn with evidence`);
  if (pending.host && pending.host !== host) throw new Error(`Launch ${pending.launchId} was claimed on ${pending.host}; reconcile it on that host`);
  const launchDir = launchDirOf(pending, number);
  if (!fs.existsSync(launchDir)) {
    ticket.history.push(settledStart(pending, { withdrawn: "no launch directory exists, so nothing was started", ended: "nothing was started" }));
    log(record, "reconciled", { ticket: number, launchId: pending.launchId, outcome: "not started" });
    ticket.pending = null;
    return { outcome: "not started" };
  }
  const processes = census();
  if (!Array.isArray(processes)) throw new Error("The process census failed; the launch stays pending");
  const users = usersOf(launchDir, processes, process.pid);
  if (users.length) {
    const writer = users.find((p) => !users.some((q) => q.pid === p.ppid)) ?? users[0];
    const identity = identify(writer.pid);
    if (!identity) throw new Error(`Process ${writer.pid} names the launch but exited during the census; reconcile again`);
    const prompt = path.join(launchDir, "prompt.txt");
    const sent = fs.existsSync(prompt) ? fs.readFileSync(prompt, "utf8") : undefined;
    ticket.owner = ownerFrom(pending, { kind: "process", ...identity, host, launchDir }, sentBrief("prompt", sent), toldCoordinator(pending, sent, record));
    noteSession(ticket.owner);
    log(record, "reconciled", { ticket: number, launchId: pending.launchId, outcome: "running", handle: ticket.owner.handle });
    ticket.pending = null;
    return { outcome: "running", owner: ticket.owner };
  }
  const output = path.join(launchDir, "out.jsonl");
  if (pending.route === "agy-cli") {
    const stream = agyStreamOutcome(launchDir);
    if (stream.outcome === "started and ended" || stream.outcome === "failed") {
      const prompt = path.join(launchDir, "prompt.txt");
      const sent = fs.existsSync(prompt) ? fs.readFileSync(prompt, "utf8") : undefined;
      ticket.owner = ownerFrom(pending, { kind: "process", pid: null, start: null, host, launchDir }, sentBrief("prompt", sent), toldCoordinator(pending, sent, record));
      noteSession(ticket.owner);
      log(record, "reconciled", { ticket: number, launchId: pending.launchId, outcome: stream.outcome, status: stream.status, ...(stream.error && { error: stream.error }), conversationId: stream.conversationId, handle: ticket.owner.handle });
      ticket.pending = null;
      return { outcome: stream.outcome, status: stream.status, ...(stream.error && { error: stream.error }), conversationId: stream.conversationId, owner: ticket.owner };
    }
    const reason = stream.outcome === "unconfirmed" ? `stream ${output} ended without a result row (unconfirmed)` : "not running";
    ticket.history.push(settledStart(pending, { withdrawn: `no process names ${launchDir} (${reason}); read its output before dispatching again`, ended: `the process census found no process naming ${launchDir}` }));
    log(record, "reconciled", { ticket: number, launchId: pending.launchId, outcome: stream.outcome, ...(stream.conversationId && { conversationId: stream.conversationId }) });
    ticket.pending = null;
    return stream.outcome === "unconfirmed" ? { outcome: "unconfirmed", conversationId: stream.conversationId } : { outcome: "not running" };
  }
  const outcome = fs.existsSync(output) && fs.statSync(output).size > 0 ? "started and ended" : "not running";
  if (outcome === "started and ended") {
    const prompt = path.join(launchDir, "prompt.txt");
    const sent = fs.existsSync(prompt) ? fs.readFileSync(prompt, "utf8") : undefined;
    ticket.owner = ownerFrom(pending, { kind: "process", pid: null, start: null, host, launchDir }, sentBrief("prompt", sent), toldCoordinator(pending, sent, record));
    log(record, "reconciled", { ticket: number, launchId: pending.launchId, outcome, handle: ticket.owner.handle });
    ticket.pending = null;
    return { outcome, owner: ticket.owner };
  }
  ticket.history.push(settledStart(pending, { withdrawn: `no process names ${launchDir} (${outcome}); read its output before dispatching again`, ended: `the process census found no process naming ${launchDir}` }));
  log(record, "reconciled", { ticket: number, launchId: pending.launchId, outcome });
  ticket.pending = null;
  return { outcome };
}

function reconcileResume(record, owner, number, { host, census, identify }) {
  const { id, launchDir, contactTo, time } = owner.resuming;
  if (owner.handle.host && owner.handle.host !== host) throw new Error(`Resume ${id} ran on ${owner.handle.host}; reconcile it on that host`);
  const processes = census();
  if (!Array.isArray(processes)) throw new Error("The process census failed; the resume stays unsettled");
  const users = usersOf(launchDir, processes, process.pid);
  delete owner.resuming;
  if (users.length) {
    const writer = users.find((p) => !users.some((q) => q.pid === p.ppid)) ?? users[0];
    const identity = identify(writer.pid);
    if (!identity) throw new Error(`Process ${writer.pid} names the resume but exited during the census; reconcile again`);
    owner.handle = { kind: "process", ...identity, host, launchDir };
    noteSession(owner);
    (owner.resumes ??= []).push({ id, time: new Date().toISOString(), launchDir });
    if (contactTo) moveContact(owner, contactTo);
    log(record, "reconciled", { ticket: number, resume: id, outcome: "running", handle: owner.handle });
    return { outcome: "running", owner };
  }
  if (owner.route === "agy-cli") {
    const stream = agyStreamOutcome(launchDir);
    if (stream.outcome === "started and ended" || stream.outcome === "failed") {
      owner.handle = { ...owner.handle, launchDir };
      noteSession(owner);
      (owner.resumes ??= []).push({ id, time: new Date().toISOString(), launchDir });
      if (contactTo) moveContact(owner, contactTo);
      log(record, "reconciled", { ticket: number, resume: id, outcome: stream.outcome, status: stream.status, ...(stream.error && { error: stream.error }), conversationId: stream.conversationId });
      return { outcome: stream.outcome, status: stream.status, ...(stream.error && { error: stream.error }), conversationId: stream.conversationId, owner };
    }
    if (stream.outcome === "unconfirmed") owner.unconfirmedResume = { id, time, launchDir };
    log(record, "reconciled", { ticket: number, resume: id, outcome: stream.outcome, ...(stream.conversationId && { conversationId: stream.conversationId }) });
    return stream.outcome === "unconfirmed" ? { outcome: "unconfirmed", conversationId: stream.conversationId } : { outcome: "not running" };
  }
  const output = path.join(launchDir, "out.jsonl");
  const outcome = fs.existsSync(output) && fs.statSync(output).size > 0 ? "started and ended" : "not running";
  if (outcome === "started and ended") { owner.handle = { ...owner.handle, launchDir }; (owner.resumes ??= []).push({ id, time: new Date().toISOString(), launchDir }); if (contactTo) moveContact(owner, contactTo); }
  log(record, "reconciled", { ticket: number, resume: id, outcome });
  return { outcome };
}

const assignmentHeader = (owner) => `Assignment ${owner.launchId} (${sessionOf(owner) ? `CLI session ${sessionOf(owner)}, ` : ""}delivery ${owner.brief.deliveryId}). If you have already received assignment ${owner.launchId}, ignore this copy and carry on with the first.`;

export function brief(record, planFile, number, decisions = [], defaults = readWriterDefaults()) {
  const owner = record.tickets[number]?.owner;
  if (owner?.brief?.text) {
    if (decisions.length) throw new Error(`#${number}'s brief was already delivered; a resend repeats it as stored, so send a later decision to the writer as an answer instead`);
    return `${assignmentHeader(owner)}\n${namingCoordinator(owner, record, owner.brief.text, defaults)}`;
  }
  return briefBody(record, planFile, number, decisions.map((facts) => recordedAnswer(facts, number, { what: "brief" }).text), defaults);
}

function namingCoordinator(owner, record, text, defaults = readWriterDefaults()) {
  const from = owner.brief?.coordinator ?? owner.coordinator, to = record.coordinator.session;
  const original = text.split("\n").filter((line) => !line.startsWith("Your coordinator is now session ") && !line.startsWith("Coordinator contact: ")).map((line) => {
    if (owner.route === "codex-app" && record.coordinator.harness === "codex" && /^(You cannot message|Since you cannot message)/.test(line)) return `Use the current coordinator contact instruction below for ${line.startsWith("You cannot") ? "your first acknowledgement, naming your assignment and confirmed model and effort" : "every report, blocker and question"}.`;
    return line;
  }).join("\n");
  const renamed = from && from !== to ? original.split(from).join(to) : original;
  const updated = renamed.replace(/coordinator session ([\w-]+) \(title "(?:\\.|[^"\\])*"\)/g, (_, session) => session === to ? coordinatorName(record) : _);
  return `${updated.replaceAll("SendMessage with to set to that session id", "SendMessage using the current contact instruction below")}\n${contactLine(record, owner, defaults)}`;
}

function briefBody(record, planFile, number, decisions, defaults) {
  const plan = readJson(planFile), entry = [...(plan.tickets ?? []), ...(plan.flakes ?? [])].find((t) => t.number === number);
  const ticket = record.tickets[number], work = ticket?.pending ?? ticket?.owner;
  if (!entry || !work) throw new Error(`#${number} has no claimed or owned work to brief`);
  const vendorRoutes = defaults.routes[routeVendor(work.model)] ?? [];
  const route = vendorRoutes.find((r) => r.route === work.route) ?? (ticket.owner?.adopted && vendorRoutes[0] ? { ...vendorRoutes[0], route: work.route, selfCheck: "read your own model, effort and permission mode as .agents/skills/RUNNERS.md describes for your runner" } : null);
  if (!route) throw new Error(`${retiredReason(work.route, defaults) ?? `${work.route} is not a configured route for ${work.model}`}; it has no brief`);
  const adopted = ticket.owner?.adopted ?? work.continues;
  const place = !work.continues || work.continues.worktreeExists ? `in ${work.worktree}` : `on a worktree at ${work.worktree} checked out from the existing origin branch`;
  const coordinator = coordinatorName(record);
  const how = route.reports?.[record.coordinator.harness] ?? { unsupported: `no message from ${work.route} to a ${record.coordinator.harness} coordinator is configured` };
  const mode = work.permissionMode ? ` in permission mode ${work.permissionMode}` : "";
  const confirmed = work.permissionMode ? "model, effort and permission mode" : "model and effort";
  const { tickets, split } = repositoriesOf(record);
  const parent = entry.lane === "flake" ? `standing Test Flakes umbrella #${entry.parent ?? readRepos().testFlakesUmbrella}` : `${plan.parent?.type ?? "issue"} #${record.issue}`;
  return [
    `${work.launchId ? `Assignment ${work.launchId}. ` : ""}You are the writer for ${tickets} ticket #${number} (${entry.title}), a sub-issue of ${parent}, coordinated by ${coordinator} on ${record.coordinator.host}.`,
    `Route: ${work.route}, model ${work.model} at effort ${work.effort}${mode}. Before any work and before building any reviewer plan, confirm your own ${confirmed}: ${route.selfCheck}. If any of them differs, stop and report the mismatch as a blocker; never substitute another model, effort or mode.`,
    `Coordinator contact: ${reportContact(record, work, defaults)}.`,
    how.mechanism
      ? `Your first act after reading this brief: send ${coordinator} an acknowledgement naming ${work.launchId ? `assignment ${work.launchId}` : `ticket #${number}`} and the ${confirmed} you confirmed (${how.mechanism}). A brief left unacknowledged for one check-in interval is treated as undelivered.`
      : `You cannot message ${coordinator}: ${how.unsupported}. Write your acknowledgement, naming ${work.launchId ? `assignment ${work.launchId}` : `ticket #${number}`} and the ${confirmed} you confirmed, as your first message instead; ${defaults.reportFallback}.`,
    ...(route.turns ? [route.turns] : []),
    `Run the resolve-issue skill for #${number} exactly as written.`,
    ...(entry.delivers?.length ? [`Your PR also delivers ${entry.delivers.map((n) => `#${n}`).join(", ")} (sub-issues of #${number}, or tickets its body or PR closes), never dispatched to another writer, so the PR body carries a closing reference for each of them beside the one for #${number}, and GitHub closes them with it when it merges.`] : []),
    adopted ? `Continue the existing work ${place} on branch ${work.branch}${adopted.pr ? ` and its PR #${adopted.pr}` : ""}.` : `Create your worktree at ${work.worktree} on branch ${work.branch} from origin/main, as resolve-issue's worktree setup describes. Never work on main or in another ticket's worktree.`,
    `Allocate your private artifact directory with resolve-issue's allocator, naming with --scratch the scratch directory your runner gave your own session (leave it out when it gave none), and keep every artifact in the directory it returns.`,
    `The design of record is the body of ${parent}, as its template structures it, together with the decisions below. Settled decisions:${decisions.length ? "" : " none beyond the ticket and that body."}`,
    ...decisions.map((d) => `- ${d}`),
    "Review: run review-pr with the repository's reviewer defaults. Review rounds and acceptance of unreviewed corrections are the coordinator's decision: whenever you need another round past the default cap, think remaining unreviewed corrections can be accepted, or need another decision from the user, report the PR's state to the coordinator and end your turn.",
    "Post an adjudication on the PR's review thread for every reviewer report, including reports with no findings. Put Adjudication in the first line and name the report's comment ID, round and reviewed head. Explicitly record no findings for a clean report and address any unverified concerns or coverage gaps.",
    "After every reviewer launch, read the launcher's exit and its <plan name>.coordinator.err.log at once, in the job directory you gave start-coordinator (the launch-state directory that holds the plan and its journal), and keep reading both until the journal appears: a plan refused at validation writes its error only there and no journal, so a journal watcher would wait for nothing, and a reviewer CLI that is slow to answer --version delays both by up to 180 seconds. Treat a refusal as a correction to make now.",
    `The coordinator answers with a decision it publishes on ${split ? `your ticket in ${tickets}, the PR's review thread` : "the PR"}. Launch a further round past the default cap under its published extend decision, with reviewRoundLimit and extendedReviewAuthorization matching that decision. Never waive your own review or post a coordinator decision: accepting unreviewed corrections is the coordinator's decision alone, and under it the PR stays unapproved until the coordinator acts.`,
    "Your review jobs keep their own ownership, round counts, freezes and process-exit checks, and the machine-wide reviewer and test reservations stay authoritative. The coordinator holds no lock on your worktree.",
    "Never merge, and never approve the PR before the review gates pass.",
    `The root-cause fix of #${number}'s own defect is never filed: it belongs in your PR even when it crosses subsystems, and only an unsettled behavior decision turns it into a question to ${coordinator}, never a ticket. Every filing prompt you or your outstanding-work sweep send names ${parent} as the coordinated parent, and each filed ticket states how it relates to that parent's goal and to the fix it came from.`,
    `Final report, as fields: ${REPORT_FIELDS.join(", ")} (your model, effort and permission mode as you read them yourself; the PR number; the last independently reviewed commit; rounds used per reviewer route; outstanding findings or None; the verification evidence; the state of each CI check on the final head; the tickets you, your filing routes or review-pr filed or reused, as a list of { number, reading } entries giving your reading of how each relates to your fix, or None; your next action), plus each follow-up you proposed in your handoff without filing and any changes after the reviewed commit.`,
    how.mechanism
      ? `Send every report, blocker and question to ${coordinator} using the coordinator contact instruction (${how.mechanism}), then end your turn after delivery or the stated transcript fallback.`
      : `Since you cannot message ${coordinator}, end each decision point with the report, blocker or question as your turn's last message; ${defaults.reportFallback}.`,
  ].join("\n");
}

const FLAGS = new Set(["takeover", "retry", "notPlanned"]);
export function parseArgs(argv) {
  const [command, ...rest] = argv, options = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument ${arg}`);
    const key = arg.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (FLAGS.has(key)) { options[key] = true; continue; }
    if (i + 1 >= rest.length) throw new Error(`${arg} needs a value`);
    const value = rest[++i];
    if (key === "arg" || key === "decision" || key === "maintainerRequest" || key === "ticketWriter") (options[key] ??= []).push(value);
    else if (Object.hasOwn(options, key)) throw new Error(`${arg} given twice`);
    else options[key] = value;
  }
  return { command, options };
}

const integer = (value, name) => { const n = Number(value); if (!Number.isSafeInteger(n)) throw new Error(`--${name} must be an integer`); return n; };
const absolute = (value, name) => { if (typeof value !== "string" || !path.isAbsolute(value)) throw new Error(`--${name} must be an absolute path`); return value; };
const readOptional = (file) => (file ? readJson(absolute(file, "file")) : undefined);

const SIDE_EFFECTS = new Set(["launch", "open", "resume"]);

const TYPED_DECISION = "takes no typed decision text: file the question with ask-maintainer, record its answer with maintainer-request.mjs record, and pass the request's number with --maintainer-request, whose recorded words are carried";
export const requestsTracker = (record) => ghTracker(repositoriesOf(record).tickets);

export function readMergedPull(repository, pr) {
  const gh = (args) => JSON.parse(execFileSync("gh", args, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }));
  const p = gh(["pr", "view", String(pr), "-R", repository, "--json", "state,mergeCommit,baseRefName,url"]);
  const defaultBranch = gh(["repo", "view", repository, "--json", "defaultBranchRef"]).defaultBranchRef?.name ?? null;
  const mergeCommit = p.mergeCommit?.oid ?? null;
  const onDefault = Boolean(mergeCommit && defaultBranch) && ["identical", "behind"].includes(gh(["api", `repos/${repository}/compare/${defaultBranch}...${mergeCommit}`]).status);
  return { repository, number: pr, state: p.state, mergeCommit, base: p.baseRefName, defaultBranch, onDefault, url: p.url };
}

export function proseLines(body) {
  const lines = String(body ?? "").split(/\r?\n/), hidden = fencedLines(lines);
  return lines.filter((_, i) => !hidden[i]);
}

export function duplicateMark(events) {
  let latest = null, mark = null;
  for (const e of events) {
    if (e.event === "commented") { const found = proseLines(e.body).map((line) => /^Duplicate of #(\d+)\b/.exec(line)).find(Boolean); latest = found ? Number(found[1]) : null; }
    else if (e.event === "closed") { mark = e.state_reason === "duplicate" ? latest : null; latest = null; }
    else if (e.event === "reopened") { mark = null; latest = null; }
  }
  return mark;
}

export function main(argv, { defaults = readWriterDefaults(), github, runners = {}, repos, clientFor = githubClient, requestsFor = requestsTracker, pullFor = readMergedPull, liveness = {} } = {}) {
  const { command, options: o } = parseArgs(argv);
  if (WATCH_GATED.has(command)) { const file = absolute(o.record, "record"); assertLiveWatch(readRecord(file), file, liveness); }
  const transition = () => `${command}${o.ticket ? ` of #${o.ticket}` : ""}`;
  if (SIDE_EFFECTS.has(command)) ensureSaved(absolute(o.record, "record"), { coordinator: o.coordinator, github });
  const saveIntent = () => ensureSaved(absolute(o.record, "record"), { coordinator: o.coordinator, github });
  const checkpointAfter = (file) => { const c = autoCheckpoint(file, { coordinator: o.coordinator, transition: transition(), github }); return c ? { checkpoint: c } : {}; };
  const mutate = (fn) => {
    const file = absolute(o.record, "record");
    const { record, output } = updateRecord(file, { expectRevision: integer(o.expectRevision, "expect-revision"), coordinator: o.coordinator }, (r) => fn(r));
    return { revision: record.revision, ...(output && typeof output === "object" ? { result: output } : {}), ...checkpointAfter(file) };
  };
  const number = () => integer(o.ticket, "ticket");
  const requestNumbers = () => (o.maintainerRequest ?? []).map((value) => integer(String(value).replace(/^#/, ""), "maintainer-request"));
  const requestsOf = (holding = null) => { const numbers = requestNumbers(); if (!numbers.length) return []; const tracker = requestsFor(readRecord(absolute(o.record, "record"))); return numbers.map((n) => requestFacts(n, { tracker, holding })); };
  const oneRequest = (holding = null) => { if ((o.maintainerRequest?.length ?? 0) > 1) throw new Error("--maintainer-request given twice"); return requestsOf(holding)[0]; };
  switch (command) {
    case "init": {
      if (!o.merging) throw new Error(`--merging must record who merges: ${MERGING.join(" or ")}`);
      checkCoordinatorId(o.harness, o.coordinator);
      if (!PERMISSION_MODES.includes(o.coordinatorMode)) throw new Error(`--coordinator-mode must be this session's own permission mode: ${PERMISSION_MODES.join(", ")}`);
      orchestrationTitle(o.issue, o.slug);
      const done = initRecord({ ...o, issue: integer(o.issue, "issue"), repository: o.repo, ticketsRepository: startRepositories(o.repo, repos ?? readRepos()).ticketsRepository, concurrency: o.concurrency === undefined ? undefined : integer(o.concurrency, "concurrency"), observations: readOptional(o.observations) }, { defaults });
      return { action: done.action, revision: done.record.revision, pointer: done.pointer, title: done.record.title ?? null, permissionMode: done.record.coordinator.permissionMode, writer: done.record.writer, ...(done.record.ticketWriters && { ticketWriters: done.record.ticketWriters }), concurrency: done.record.concurrency, ...(done.diskAdmits !== undefined && { diskAdmitsNow: done.diskAdmits }), ...(modeBlock(done.record) && { dispatchBlocked: modeBlock(done.record) }) };
    }
    case "schedule": { const file = absolute(o.record, "record"); return scheduleSpec(readRecord(file), file, defaults); }
    case "snapshot": {
      const record = recordSessions(absolute(o.record, "record"));
      const client = clientFor(record, record.checkout);
      const snap = takeSnapshot({ repository: record.repository, issue: record.issue, tickets: repositoriesOf(record).tickets, flakeNumbers: Object.keys(record.flakes ?? {}).map(Number) }, client);
      fs.writeFileSync(absolute(o.out, "out"), JSON.stringify(snap, null, 2) + "\n");
      return { revision: record.revision, tickets: snap.tickets.length, ...(snap.flakes?.length ? { flakes: snap.flakes.length } : {}), originMain: snap.originMain, writers: writerIdentities(record), subIssueAllowance: client.allowance?.() ?? null, ...(client.cacheFailure?.() && { conditionalCacheFailure: client.cacheFailure() }) };
    }
    case "allowance": {
      const record = readRecord(absolute(o.record, "record"));
      const client = clientFor(record, record.checkout);
      const allowance = client.allowance(record.issue);
      if (!allowance) throw new Error(`The sub_issues read of #${record.issue} returned no X-Ratelimit-Remaining and X-Ratelimit-Reset headers`);
      return { subIssueAllowance: allowance, ...(client.cacheFailure() && { conditionalCacheFailure: client.cacheFailure() }) };
    }
    case "plan": {
      const record = recordSessions(absolute(o.record, "record"));
      const plan = planDispatch({ record, snapshot: readJson(absolute(o.snapshot, "snapshot")), observations: readOptional(o.observations), preflights: (o.preflight ? o.preflight.split(",") : []).map((f) => readJson(absolute(f, "preflight"))), freeBytes: freeBytesAt(record.checkout), defaults, machine: observeWriterMachine(record) });
      if (o.out) fs.writeFileSync(absolute(o.out, "out"), JSON.stringify(plan, null, 2) + "\n");
      const checkpoint = autoCheckpoint(absolute(o.record, "record"), { coordinator: record.coordinator.session, transition: "a new plan", github, plan, onlyIfChanged: true });
      return { ...plan, writers: writerIdentities(record), ...(checkpoint && { checkpoint }) };
    }
    case "claim": return mutate((r) => claim(r, { plan: absolute(o.plan, "plan"), ticket: number(), worktree: o.worktree, branch: o.branch, artifactParent: o.artifactParent, operation: o.operation, evidence: o.evidence, machine: observeWriterMachine(r), observations: readOptional(o.observations), freeBytes: freeBytesAt(r.checkout) }));
    case "launch": return mutate((r) => launch(r, { ticket: number(), executable: o.executable, args: o.arg ?? [], prompt: o.prompt, observe: observeWriterMachine, observations: readOptional(o.observations) }));
    case "start-check": {
      const file = absolute(o.record, "record");
      const record = readRecord(file);
      const ticket = number();
      if (record.coordinator.session !== o.coordinator || record.revision !== integer(o.expectRevision, "expect-revision")) throw new Error("Run ownership or revision changed; plan again before starting the writer");
      const pointer = readJson(pointerFile(record.checkout, repositoriesOf(record).tickets, record.issue));
      if (path.resolve(pointer.record) !== path.resolve(file)) throw new Error("This record no longer coordinates the parent issue");
      return checkExternalStart(record, ticket, { assignment: o.assignment, ownerHandle: o.ownerHandle, observations: readOptional(o.observations) });
    }
    case "open": return { ...openWriter(absolute(o.record, "record"), { coordinator: o.coordinator, expectRevision: integer(o.expectRevision, "expect-revision"), ticket: number(), executable: o.executable, afterIntent: saveIntent, runner: runners.open }), ...checkpointAfter(absolute(o.record, "record")) };
    case "opened": return mutate((r) => opened(r, { ticket: number(), session: o.session }));
    case "resume": return { ...resumeWriter(absolute(o.record, "record"), { coordinator: o.coordinator, expectRevision: integer(o.expectRevision, "expect-revision"), ticket: number(), executable: o.executable, args: o.arg ?? [], prompt: o.prompt, afterIntent: saveIntent, observe: observeWriterMachine, observations: readOptional(o.observations), ...(runners.resume && { spawner: runners.resume }) }), ...checkpointAfter(absolute(o.record, "record")) };
    case "contact": return mutate((r) => contact(r, { ticket: number(), retry: Boolean(o.retry), defaults }));
    case "contacted": return mutate((r) => contacted(r, { ticket: number(), evidence: o.evidence }));
    case "acknowledged": return mutate((r) => acknowledged(r, { ticket: number(), model: o.model, effort: o.effort, permissionMode: o.permissionMode, evidence: o.evidence }));
    case "deliver": return mutate((r) => deliver(r, { ticket: number(), retry: Boolean(o.retry) }));
    case "delivered": return mutate((r) => delivered(r, { ticket: number(), evidence: o.evidence }));
    case "request": return mutate((r) => request(r, { ticket: number(), text: o.text, source: o.source }));
    case "asked": {
      const filed = oneRequest(number());
      const record = readRecord(absolute(o.record, "record"));
      const plan = o.plan === undefined ? undefined : absolute(o.plan, "plan");
      const raised = record.filed?.[number()]?.outcome?.kind === "maintainer" ? record.filed[number()].outcome.maintainerRequest?.number : undefined;
      const waitingOn = raised ?? (plan ? readJson(plan).tickets?.find((t) => t.number === number())?.maintainerRequest?.filed : undefined);
      const previous = typeof waitingOn === "number" ? waitingOn : waitingOn?.state === "closed" ? waitingOn.number : undefined;
      const previousRequest = filed && previous !== undefined ? requestFacts(previous, { tracker: requestsFor(record), holding: number() }) : undefined;
      return mutate((r) => asked(r, { plan, ticket: number(), maintainerRequest: filed, previousRequest }));
    }
    case "relay": {
      const filed = oneRequest(number());
      const before = readRecord(absolute(o.record, "record")).tickets?.[number()]?.requests?.find((q) => q.id === o.request)?.relayed?.maintainerRequest?.number;
      const relayedBefore = filed && Number.isSafeInteger(before) && before !== filed.number ? requestFacts(before, { tracker: requestsFor(readRecord(absolute(o.record, "record"))), holding: number() }) : undefined;
      return mutate((r) => relay(r, { ticket: number(), request: o.request, to: o.to, maintainerRequest: filed, relayedBefore }));
    }
    case "answer": { const filed = oneRequest(); return mutate((r) => answer(r, { ticket: number(), request: o.request, text: o.text, retry: Boolean(o.retry), maintainerRequest: filed })); }
    case "answered": return mutate((r) => answered(r, { ticket: number(), request: o.request, evidence: o.evidence }));
    case "launched": return mutate((r) => launched(r, { ticket: number(), handleKind: o.handleKind, handle: o.handle, observedOn: o.observedOn }));
    case "check-in": { const file = absolute(o.record, "record"); return mutate((r) => recordCheckIn(r, { job: o.job, none: o.none, file, defaults })); }
    case "checked-in": return mutate((r) => checkedIn(r, { outcome: o.outcome }));
    case "adopt": return mutate((r) => adopt(r, { plan: absolute(o.plan, "plan"), ticket: number(), handleKind: o.handleKind, handle: o.handle, pid: o.pid, session: o.session, route: o.route, model: o.model, effort: o.effort, worktree: o.worktree, branch: o.branch }));
    case "reconcile": return mutate((r) => reconcile(r, { ticket: number() }));
    case "withdraw": return mutate((r) => withdraw(r, { ticket: number(), evidence: o.evidence, observedOn: o.observedOn }));
    case "verify": return mutate((r) => verify(r, { ticket: number(), preflight: absolute(o.preflight, "preflight") }));
    case "writer-session": return mutate((r) => writerSession(r, { ticket: number(), writer: o.writer, session: o.session, evidence: o.evidence }));
    case "release": return mutate((r) => release(r, { ticket: number(), observations: readOptional(o.observations) ?? {}, evidence: o.evidence, clientFor }));
    case "result": return mutate((r) => result(r, { ticket: number(), report: absolute(o.report, "report") }));
    case "disk-recovery": return mutate((r) => diskRecovery(r, { removed: o.removed, branch: o.branch, classifier: o.classifier }));
    case "clean-artifacts": return mutate((r) => cleanArtifacts(r, { ticket: number(), evidence: o.evidence }));
    case "flake": return mutate((r) => registerFlake(r, { ticket: number(), source: o.source ?? "ci", runId: o.run === undefined ? null : integer(o.run, "run"), pr: o.pr === undefined ? null : integer(o.pr, "pr") }));
    case "filed": return mutate((r) => filed(r, { filed: integer(o.filed, "filed"), ticket: o.ticket === undefined ? undefined : number(), pr: o.pr === undefined ? undefined : integer(o.pr, "pr"), source: o.source, reading: o.reading }));
    case "external-delivery": {
      if ((o.repo === undefined) !== (o.pr === undefined)) throw new Error("--repo and --pr go together: they name the pull request that delivered the ticket");
      const pull = o.pr === undefined ? undefined : pullFor(o.repo, integer(o.pr, "pr"));
      const request = oneRequest(number());
      const snapshot = readJson(absolute(o.snapshot, "snapshot"));
      const duplicateMarked = o.duplicateOf === undefined ? undefined : (() => { const record = readRecord(absolute(o.record, "record")); return duplicateMark(clientFor(record, record.checkout).timeline(number())); })();
      return mutate((r) => externalDelivery(r, { ticket: number(), snapshot, evidence: o.evidence, pull, duplicateOf: o.duplicateOf === undefined ? undefined : integer(o.duplicateOf, "duplicate-of"), duplicateMarked, notPlanned: Boolean(o.notPlanned), maintainerRequest: request }));
    }
    case "dismiss": return mutate((r) => dismiss(r, { filed: integer(o.filed, "filed"), ticket: o.ticket === undefined ? undefined : number(), evidence: o.evidence }));
    case "triage": { const filed = oneRequest(integer(o.filed, "filed")); return mutate((r) => triage(r, { filed: integer(o.filed, "filed"), outcome: o.outcome, slice: o.slice === undefined ? undefined : integer(o.slice, "slice"), under: o.under === undefined ? undefined : integer(o.under, "under"), reason: o.reason, question: o.question, maintainerRequest: filed })); }
    case "interim": {
      if (o.decision || o.evidence) throw new Error(`interim ${TYPED_DECISION}`);
      const filed = oneRequest();
      return mutate((r) => interim(r, { filed: integer(o.filed, "filed"), maintainerRequest: filed }));
    }
    case "brief": {
      if (o.decision) throw new Error(`brief ${TYPED_DECISION}`);
      return brief(readRecord(absolute(o.record, "record")), absolute(o.plan, "plan"), number(), requestsOf(), defaults);
    }
    case "recover-lock": return { result: recoverLock(absolute(o.record, "record")) };
    case "watch": {
      const file = absolute(o.record, "record");
      const work = absolute(o.workDir, "work-dir");
      const pass = (extra) => [...extra, "--record", file];
      const observe = () => {
        main(pass(["snapshot", "--out", path.join(work, "watch-snapshot.json")]), { defaults, github, repos, clientFor, requestsFor });
        const plan = main(pass(["plan", "--snapshot", path.join(work, "watch-snapshot.json"), "--out", path.join(work, "watch-plan.json"), ...(o.observations ? ["--observations", o.observations] : []), ...(o.preflight ? ["--preflight", o.preflight] : [])]), { defaults, github, repos, clientFor, requestsFor });
        const record = readRecord(file);
        const groups = listRequests(requestsFor(record), repos ?? readRepos(), { owner: requestOwner(record) });
        const requests = Object.entries(groups).flatMap(([group, list]) => list.map((issue) => ({ number: issue.number, group, fallback: readDataLine(issue.body ?? "")?.fallback ?? null })));
        return { plan, requests };
      };
      const recordQuiet = (outcome) => {
        const record = readRecord(file);
        updateRecord(file, { expectRevision: record.revision, coordinator: o.coordinator }, (r) => checkedIn(r, { outcome }));
        autoCheckpoint(file, { coordinator: o.coordinator, transition: "a quiet watch check", github });
      };
      const intervalMinutes = o.intervalMinutes === undefined ? undefined : Number(o.intervalMinutes);
      if (!samePath(work, path.dirname(file))) throw new Error(`--work-dir must be the record's folder, ${path.dirname(file)}, where the gate reads the heartbeat`);
      return startWatch({ workDir: work, record: file, intervalMinutes: intervalMinutes ?? WATCH_DEFAULTS.intervalMinutes, ...liveness, run: (beat) => runWatch({ observe: liveness.observe ?? observe, recordQuiet: liveness.recordQuiet ?? recordQuiet, beat, now: liveness.now, sleep: liveness.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms))), intervalMinutes, maxHours: o.maxHours === undefined ? undefined : Number(o.maxHours) }) });
    }
    default: throw new Error("Usage: issue-run.mjs init|snapshot|allowance|plan|watch|claim|launch|launched|acknowledged|deliver|delivered|request|relay|asked|answer|answered|adopt|reconcile|withdraw|verify|writer-session|release|result|open|opened|resume|contact|contacted|schedule|check-in|checked-in|disk-recovery|clean-artifacts|flake|filed|dismiss|triage|interim|brief|recover-lock --option value ...");
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const output = await main(process.argv.slice(2));
    console.log(typeof output === "string" ? output : JSON.stringify(output, null, 2));
    if (output?.checkpoint?.saved === false) { console.error(`The record changed locally, but its checkpoint was not saved: ${output.checkpoint.reason}`); process.exitCode = 3; }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
