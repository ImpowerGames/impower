import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { spawnDetached } from "../../scripts/detached-launch.mjs";

const self = fileURLToPath(import.meta.url);
const handoff = path.join(path.dirname(self), "agent-handoff.mjs");
const UNSAFE = /["'%^&|<>!`$\r\n]/;

function createThroughWmi(commandLine, cwd, exec) {
  const script = `$s = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:LAUNCH_COMMAND; CurrentDirectory = $env:LAUNCH_CWD; ProcessStartupInformation = $s }; "$($r.ReturnValue) $($r.ProcessId)"`;
  const reply = exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, env: { ...process.env, LAUNCH_COMMAND: commandLine, LAUNCH_CWD: cwd } }).trim();
  return reply.split(" ").map(Number);
}

export async function startCoordinator(plan, jobDir, io = {}) {
  const { spawn: runSpawn = spawn, exec = execFileSync, platform = process.platform } = io;
  if (!path.isAbsolute(plan) || !path.isAbsolute(jobDir)) throw new Error("The plan and the job directory must be absolute paths");
  if (!fs.statSync(jobDir).isDirectory()) throw new Error(`${jobDir} is not a directory`);
  const { worktree } = JSON.parse(fs.readFileSync(plan, "utf8"));
  if (typeof worktree !== "string" || !path.isAbsolute(worktree)) throw new Error(`${plan} names no absolute worktree`);
  const name = path.basename(plan, path.extname(plan));
  const stdout = path.join(jobDir, `${name}.coordinator.out.log`);
  const stderr = path.join(jobDir, `${name}.coordinator.err.log`);
  if (platform === "win32") {
    for (const value of [process.execPath, handoff, plan, worktree, stdout, stderr]) {
      if (UNSAFE.test(value)) throw new Error(`${value} holds a character the command line would interpret`);
    }
  }
  const created = [];
  let out, err, child;
  try {
    out = fs.openSync(stdout, "wx");
    created.push(stdout);
    err = fs.openSync(stderr, "wx");
    created.push(stderr);
    if (platform === "win32") {
      fs.closeSync(out);
      fs.closeSync(err);
      out = err = undefined;
      const quoted = [process.execPath, handoff, plan].map((a) => `"${a}"`).join(" ");
      const commandLine = `cmd.exe /d /s /c "${quoted} 1> "${stdout}" 2> "${stderr}""`;
      const [code, pid] = createThroughWmi(commandLine, worktree, exec);
      if (code !== 0 || !Number.isInteger(pid) || pid <= 0) throw new Error(`Win32_Process.Create returned ${code}`);
      return { pid, stdout, stderr };
    }
    child = spawnDetached(process.execPath, [handoff, plan], { cwd: worktree, stdio: ["ignore", out, err] }, { spawn: runSpawn, platform });
    await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    child.unref();
    return { pid: child.pid, stdout, stderr };
  } catch (error) {
    if (child?.pid === undefined) {
      for (const fd of [out, err]) if (fd !== undefined) fs.closeSync(fd);
      out = err = undefined;
      for (const file of created) fs.rmSync(file, { force: true });
    }
    throw error;
  } finally {
    for (const fd of [out, err]) if (fd !== undefined) fs.closeSync(fd);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === self.toLowerCase()) {
  if (process.argv.length !== 4) {
    console.error("Usage: node .agents/scripts/start-coordinator.mjs <absolute-plan.json> <absolute-job-dir>");
    process.exit(2);
  }
  startCoordinator(process.argv[2], process.argv[3]).then(
    (result) => console.log(JSON.stringify(result)),
    (error) => { console.error(`start-coordinator: ${error.message}`); process.exit(1); },
  );
}
