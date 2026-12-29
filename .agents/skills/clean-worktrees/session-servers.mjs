import fs from "node:fs";
import path from "node:path";
import { pidAlive } from "../../../scripts/process-table.mjs";
import { SESSION_VARIABLES, checkoutStateFiles } from "../drive-web-editor/session-dir.mjs";

const DOWN_TIMEOUT_MS = 120_000;
const CENSUS_TIMEOUT_MS = 20_000;
const START_TOLERANCE_MS = 2_000;
const WEB_EDITOR = ".agents/skills/drive-web-editor";
const VSCODE_WEB = ".agents/skills/drive-vscode-web";

const portOf = (address) => Number(address.slice(address.lastIndexOf(":") + 1));
const isLoopback = (address) => /^\[?(?:127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)\]?$/.test(address.slice(0, address.lastIndexOf(":")));

export function parseConnections(text, platform = process.platform) {
  const rows = [];
  let pid = NaN;
  for (const line of text.split(/\r?\n/)) {
    if (platform === "darwin") {
      if (line.startsWith("p")) pid = Number(line.slice(1));
      const ends = line.startsWith("n") ? line.slice(1).split("->") : [];
      if (ends.length === 2) rows.push({ local: ends[0], peer: ends[1], pid });
      continue;
    }
    const cells = line.trim().split(/\s+/);
    if (platform === "win32") {
      if (cells[0] === "TCP" && cells[3] === "ESTABLISHED") rows.push({ local: cells[1], peer: cells[2], pid: Number(cells[4]) });
    } else if (cells[0] === "ESTAB" && cells.length >= 5) rows.push({ local: cells[3], peer: cells[4], pid: Number(/pid=(\d+)/.exec(line)?.[1] ?? NaN) });
  }
  return rows;
}

const CENSUS = {
  win32: ["netstat", ["-ano"]],
  linux: ["ss", ["-Htnap"]],
  darwin: ["lsof", ["-nP", "-iTCP", "-sTCP:ESTABLISHED", "-Fpn"]],
};

function readConnections(deps) {
  const census = CENSUS[process.platform];
  if (!census) return null;
  const r = deps.exec(census[0], census[1], undefined, CENSUS_TIMEOUT_MS);
  const nothingOpen = process.platform === "darwin" && r.status === 1 && !r.out && !r.err;
  return r.status === 0 || nothingOpen ? parseConnections(r.out) : null;
}

function treeOf(root, list) {
  const tree = new Map(list.filter((p) => p.pid === root).map((p) => [p.pid, p]));
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of list) {
      const parent = tree.get(p.ppid);
      if (!parent || tree.has(p.pid) || (p.age != null && parent.age != null && p.age > parent.age)) continue;
      tree.set(p.pid, p);
      grew = true;
    }
  }
  return tree;
}

export function clientsOf(ports, tree, connections) {
  return connections.filter((c) => (ports.includes(portOf(c.peer)) && isLoopback(c.peer) && !tree.has(c.pid)) || (ports.includes(portOf(c.local)) && !isLoopback(c.peer)));
}

export function isOnlyOwner(owners, mine) {
  if (!mine || !Array.isArray(owners) || !owners.length) return false;
  return owners.every((owner) => {
    if (!owner || owner.person) return false;
    if (owner.pid || mine.pid) return owner.pid === mine.pid && owner.startedMs != null && mine.startedMs != null && Math.abs(owner.startedMs - mine.startedMs) <= START_TOLERANCE_MS;
    return Boolean(owner.session) && owner.session === mine.session;
  });
}

const namesOwner = (owner) => (owner?.person ? "a person" : owner?.pid ? `pid ${owner.pid}` : owner?.session ? `session ${owner.session}` : "an owner that cannot be checked");

function recordsIn(worktree) {
  const files = [
    ...checkoutStateFiles(worktree).map((file) => ({ file, driver: WEB_EDITOR })),
    { file: path.join(worktree, WEB_EDITOR, ".state.json"), driver: WEB_EDITOR },
    { file: path.join(worktree, VSCODE_WEB, ".state.json"), driver: VSCODE_WEB },
  ];
  const records = [];
  for (const { file, driver } of files) {
    try {
      records.push({ file, driver, server: JSON.parse(fs.readFileSync(file, "utf8")) });
    } catch (err) {
      if (err.code !== "ENOENT") records.push({ file, driver, server: null });
    }
  }
  return records;
}

const portsOf = (server) => [server.port, ...Object.values(server.ports ?? {})].filter((p) => Number.isInteger(p));

function downEnv(server) {
  const env = { ...process.env };
  for (const name of SESSION_VARIABLES) delete env[name];
  if (server.session) env.IMPOWER_DRIVER_SESSION = server.session;
  return env;
}

export function stopSessionServers(worktree, mine, deps) {
  for (const { file, driver, server } of recordsIn(worktree)) {
    const name = path.basename(driver);
    if (!server) return `the ${name} state file ${file} could not be read, so whose server it records cannot be told`;
    if (!pidAlive(server.pid)) continue;
    const at = `its ${name} server (pid ${server.pid}${server.url ? `, ${server.url}` : ""})`;
    if (!isOnlyOwner(server.owners, mine)) return `${at} is not only this session's: its record names ${Array.isArray(server.owners) && server.owners.length ? server.owners.map(namesOwner).join(", ") : "no owner"}`;
    const ports = portsOf(server);
    if (!ports.length) return `${at} records no port, so whether a browser is connected to it cannot be told`;
    const processes = deps.processes();
    const connections = readConnections(deps);
    if (!processes.ok || !connections) return `whether a browser is connected to ${at} could not be read`;
    const clients = clientsOf(ports, treeOf(server.pid, processes.list), connections);
    if (clients.length) return `${at} still has a browser or another program connected (${clients.map((c) => (Number.isInteger(c.pid) ? `pid ${c.pid}` : c.peer)).join(", ")})`;
    const stopped = deps.runNode([path.join(worktree, driver, "driver.mjs"), "down"], { env: downEnv(server), timeout: DOWN_TIMEOUT_MS });
    if (stopped.status !== 0 || pidAlive(server.pid)) return `${at} could not be stopped: ${stopped.out || stopped.err || `exit ${stopped.status}`}`;
    deps.log(`stopped ${at}, which only this session used`);
  }
  return null;
}
