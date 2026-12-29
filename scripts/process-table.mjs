import fs from "node:fs";
import { spawn } from "node:child_process";

export const OWNER_VARIABLE = "IMPOWER_DRIVER_OWNER_PID";
export const OWNER_EXIT_SECONDS = 30 * 60;
const START_TOLERANCE_MS = 2_000;
const IDENTITY_RECHECK_MS = 5 * 60_000;

export function pidAlive(pid, kill = process.kill) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function processStartedMs(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return Promise.resolve(null);
  const win = process.platform === "win32";
  const [cmd, args] = win
    ? ["powershell", ["-NoProfile", "-Command", `([DateTimeOffset](Get-Process -Id ${pid}).StartTime).ToUnixTimeMilliseconds()`]]
    : ["ps", ["-o", "lstart=", "-p", String(pid)]];
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", () => resolve(null));
    p.on("close", (code) => {
      const text = out.trim();
      const ms = win ? Number(text) : Date.parse(text);
      resolve(code === 0 && text !== "" && Number.isFinite(ms) ? ms : null);
    });
  });
}

const sameStart = (a, b) => a == null || b == null || Math.abs(a - b) <= START_TOLERANCE_MS;
const sameOwner = (a, b) => a.pid === b.pid && a.session === b.session && a.person === b.person && sameStart(a.startedMs, b.startedMs);

export async function currentOwner({ session, env = process.env, alive = pidAlive, started = processStartedMs } = {}) {
  const pid = Number(env[OWNER_VARIABLE] || env.CLAUDE_PID) || null;
  if (pid && alive(pid)) return { pid, startedMs: await started(pid) };
  return session ? { session } : { person: true };
}

const LOCK_WAIT_MS = 5_000;
const LOCK_STALE_MS = 3_000;
async function locked(file, action) {
  const lock = `${file}.lock`;
  for (const deadline = Date.now() + LOCK_WAIT_MS; ; ) {
    try {
      fs.closeSync(fs.openSync(lock, "wx"));
      break;
    } catch (error) {
      if (!["EEXIST", "EPERM", "EACCES"].includes(error.code)) throw error;
      let age = 0;
      try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch {}
      if (age > LOCK_STALE_MS) fs.rmSync(lock, { force: true });
      else if (Date.now() > deadline) throw new Error(`${lock} is held, so this session could not be recorded as using the servers; retry, or remove it if no driver is running`);
      else await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  try { return action(); }
  finally { fs.rmSync(lock, { force: true }); }
}

export async function joinRecord(file, record, mine) {
  if (!record?.owners || record.owners.some((owner) => sameOwner(owner, mine))) return false;
  return locked(file, () => {
    let current;
    try { current = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
    if (current.pid !== record.pid || current.startedAt !== record.startedAt || !Array.isArray(current.owners)) return false;
    if (current.owners.some((owner) => sameOwner(owner, mine))) return false;
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...current, owners: [...current.owners, mine] }, null, 2));
    fs.renameSync(tmp, file);
    return true;
  });
}

export function ownerWatch(file, initial, { alive = pidAlive, started = processStartedMs, now = Date.now, read = (from) => JSON.parse(fs.readFileSync(from, "utf8")).owners } = {}) {
  let owners = initial;
  const verified = new Map();
  const present = async (owner) => {
    if (owner.person) return true;
    if (!owner.pid || !alive(owner.pid)) return false;
    if (!owner.startedMs) return true;
    const key = `${owner.pid}:${owner.startedMs}`;
    const last = verified.get(key);
    if (last !== undefined && now() - last < IDENTITY_RECHECK_MS) return true;
    const current = await started(owner.pid);
    if (current === null) return alive(owner.pid);
    if (!sameStart(current, owner.startedMs)) return false;
    verified.set(key, now());
    return true;
  };
  return async () => {
    try {
      const recorded = read(file);
      if (Array.isArray(recorded)) owners = recorded;
    } catch {}
    for (const owner of owners) if (await present(owner)) return true;
    return false;
  };
}

export function windowsProcessTable() {
  const script = "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $(if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks } else { '-' }) }";
  return new Promise((resolve, reject) => {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", reject);
    p.on("close", (code) => {
      const rows = out.split(/\r?\n/).filter(Boolean).map((line) => {
        const [pid, ppid, start] = line.trim().split(" ");
        return { pid: Number(pid), ppid: Number(ppid), start: /^\d+$/.test(start ?? "") ? start : null };
      });
      if (code !== 0 || !rows.length || rows.some((row) => !Number.isSafeInteger(row.pid) || !Number.isSafeInteger(row.ppid))) reject(new Error(`the process census failed (exit ${code})`));
      else resolve(rows);
    });
  });
}

export function treeSurvivors(before, after, root) {
  const rootRow = before.find((row) => row.pid === root);
  if (!rootRow) return null;
  const key = (row) => `${row.pid}:${row.start}`;
  const notAfter = (a, b) => a.start === null || b.start === null || BigInt(a.start) <= BigInt(b.start);
  const rows = [...before, ...after];
  const byPid = new Map();
  for (const row of rows) byPid.set(row.pid, [...(byPid.get(row.pid) ?? []), row]);
  const parentOf = (row) => {
    let parent = null;
    for (const other of byPid.get(row.ppid) ?? []) {
      if (key(other) === key(row) || !notAfter(other, row)) continue;
      if (!parent || (parent.start !== null && other.start !== null && BigInt(other.start) > BigInt(parent.start))) parent = other;
    }
    return parent;
  };
  const tree = new Set([key(rootRow)]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of rows) {
      if (tree.has(key(row))) continue;
      const parent = parentOf(row);
      if (!parent || !tree.has(key(parent))) continue;
      tree.add(key(row));
      grew = true;
    }
  }
  const memberPids = new Set([...tree].map((member) => Number(member.split(":")[0])));
  return after.filter((row) => tree.has(key(row)) || (memberPids.has(row.pid) && (row.start === null || tree.has(`${row.pid}:null`))));
}

export function linuxProcesses({ io = fs, uid = process.getuid?.() } = {}) {
  const rows = [];
  for (const name of io.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const owner = io.statSync(`/proc/${name}`).uid;
      let stat;
      try { stat = io.readFileSync(`/proc/${name}/stat`, "utf8"); }
      catch (error) {
        if ((error.code === "EACCES" || error.code === "EPERM") && owner !== uid) {
          rows.push({ pid: Number(name), uid: owner, unreadable: true });
          continue;
        }
        throw error;
      }
      const fields = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/);
      rows.push({ pid: Number(name), parent: Number(fields[1]), group: Number(fields[2]), session: Number(fields[3]), state: fields[0], start: fields[19], uid: owner });
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error;
    }
  }
  return rows;
}
