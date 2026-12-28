import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnDetached } from "../../../scripts/detached-launch.mjs";
import { ownerWatch, processStartedMs } from "../../../scripts/process-table.mjs";

const self = fileURLToPath(import.meta.url);
const POLL_MS = 5_000;
const FORCE_MS = 1_000;

export async function spawnOwned(command, args, options, { launch = spawnDetached, started = processStartedMs, pid = process.pid } = {}) {
  const owner = { pid, startedMs: await started(pid) };
  return launch(process.execPath, [self, JSON.stringify({ command, args, owner })], options);
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invoked.toLowerCase() === self.toLowerCase()) {
  const { command, args, owner } = JSON.parse(process.argv[2]);
  const inUse = ownerWatch(null, { read: () => [owner] });
  const child = spawn(command, args, { stdio: "inherit", windowsHide: true });
  child.on("error", (error) => {
    console.error(`owned-process: ${error.message}`);
    process.exit(1);
  });
  child.on("exit", (code) => process.exit(code ?? 1));
  if (process.platform !== "win32") process.on("SIGTERM", () => {});
  let announced = false;
  const stop = () => {
    if (!announced) console.log(`owned-process: the driver that started this (pid ${owner.pid}) is gone; stopping pid ${child.pid} and its children`);
    announced = true;
    if (process.platform === "win32") {
      execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, (error, stdout, stderr) => {
        if (error) console.log(`owned-process: taskkill exited ${error.code}: ${stderr.trim() || error.message}`);
        setTimeout(poll, POLL_MS);
      });
      return;
    }
    process.kill(-process.pid, "SIGTERM");
    setTimeout(() => process.kill(-process.pid, "SIGKILL"), FORCE_MS);
  };
  const poll = async () => {
    if (await inUse()) setTimeout(poll, POLL_MS);
    else stop();
  };
  setTimeout(poll, POLL_MS);
}
