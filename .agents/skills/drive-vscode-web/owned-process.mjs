import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnDetached } from "../../../scripts/detached-launch.mjs";
import { ownerWatch, processStartedMs, treeSurvivors, windowsProcessTable } from "../../../scripts/process-table.mjs";

const self = fileURLToPath(import.meta.url);
const POLL_MS = 5_000;
const FORCE_MS = 1_000;
const STOP_ATTEMPTS = 24;

export async function spawnOwned(command, args, options, { launch = spawnDetached, started = processStartedMs, pid = process.pid } = {}) {
  const owner = { pid, startedMs: await started(pid) };
  return launch(process.execPath, [self, JSON.stringify({ command, args, owner })], options);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let seen = null;
async function stopWindows(root) {
  const now = await windowsProcessTable();
  seen ??= now;
  let left = treeSurvivors(seen, now, root) ?? [];
  for (let attempt = 0; left.length && attempt < STOP_ATTEMPTS; attempt++) {
    await Promise.all(left.map((row) => new Promise((resolve) => execFile("taskkill", ["/PID", String(row.pid), "/F"], { windowsHide: true }, resolve))));
    await wait(attempt ? POLL_MS : FORCE_MS);
    left = treeSurvivors(seen, await windowsProcessTable(), root) ?? [];
    for (const row of left) if (!seen.some((old) => old.pid === row.pid && old.start === row.start)) seen.push(row);
  }
  if (left.length) console.log(`owned-process: still running after ${STOP_ATTEMPTS} attempts: ${left.map((row) => row.pid).join(", ")}`);
  process.exit(left.length ? 1 : 0);
}

async function stopGroup() {
  process.kill(-process.pid, "SIGTERM");
  await wait(FORCE_MS);
  process.kill(-process.pid, "SIGKILL");
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invoked.toLowerCase() === self.toLowerCase()) {
  const { command, args, owner } = JSON.parse(process.argv[2]);
  const inUse = ownerWatch(null, [owner]);
  const child = spawn(command, args, { stdio: "inherit", windowsHide: true });
  let stopping = false;
  child.on("error", (error) => {
    console.error(`owned-process: ${error.message}`);
    process.exit(1);
  });
  child.on("exit", (code) => {
    if (!stopping) process.exit(code ?? 1);
  });
  if (process.platform !== "win32") process.on("SIGTERM", () => {});
  const stop = async () => {
    stopping = true;
    console.log(`owned-process: the driver that started this (pid ${owner.pid}) is gone; stopping pid ${child.pid} and its children`);
    try {
      await (process.platform === "win32" ? stopWindows(child.pid) : stopGroup());
    } catch (error) {
      console.log(`owned-process: the stop failed (${error.message}); retrying`);
      setTimeout(stop, POLL_MS);
    }
  };
  const poll = async () => {
    if (await inUse()) setTimeout(poll, POLL_MS);
    else stop();
  };
  setTimeout(poll, POLL_MS);
}
