import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { OWNER_VARIABLE, joinOwners, ownerWatch, pidAlive, processStartedMs } from "../../../scripts/process-table.mjs";
import { probeServers, serverRows } from "../../skills/clean-worktrees/clean-worktrees.mjs";
import { selfStopArgs, shareServer, spawnServer } from "../../skills/drive-vscode-web/driver.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "server-owner-"));
console.log(`scratch directory: ${scratch}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (read, ms, what) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const value = await read();
    if (value) return value;
  }
  throw new Error(`timed out after ${ms} ms: ${what}`);
};
const spawned = new Set();
const track = (pid) => (spawned.add(pid), pid);
const standIn = () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
  track(child.pid);
  return child;
};
const kill = async (child) => {
  const gone = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGKILL");
  await gone;
};

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL: ${name}\n  ${String(err.stack).split("\n").join("\n  ")}`);
  }
};
const together = (checks) => Promise.all(checks.map(([name, fn]) => check(name, fn)));

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
const entry = path.join(scratch, "entry.mjs");
fs.writeFileSync(entry, [
  'import http from "node:http";',
  "http.createServer((request, response) => {",
  '  if (request.url === "/slow") { response.write("open"); return; }',
  '  response.end("ok");',
  '}).listen(Number(process.argv[2]), "127.0.0.1");',
].join("\n"));

const SECONDS = 3;
async function serve(name, owners) {
  const file = path.join(scratch, `${name}.json`);
  const log = path.join(scratch, `${name}.log`);
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  fs.writeFileSync(file, JSON.stringify({ owners }));
  const pid = track(spawnServer({ logPath: log, cwd: scratch, args: [entry, String(port)] }, {
    openSync: fs.openSync,
    closeSync: fs.closeSync,
    spawnDetached: (command, args, options) => spawn(command, [...selfStopArgs(file, SECONDS), ...args.slice(args.indexOf(entry))], { ...options, linger: undefined, windowsHide: true }),
  }));
  fs.writeFileSync(file, JSON.stringify({ url, pid, owners }));
  await until(() => fetch(url).then(() => true, () => false), 20_000, `${name} never answered`);
  return { file, pid, url, output: () => fs.readFileSync(log, "utf8") };
}

try {
  await check("an owner is the launcher named for it, then the session's process, then the session alone, then a person", async () => {
    const live = { alive: () => true, started: async () => 500 };
    assert.deepEqual(await joinOwners([], { session: "s", env: { [OWNER_VARIABLE]: "7", CLAUDE_PID: "8" }, ...live }), [{ pid: 7, startedMs: 500 }]);
    assert.deepEqual(await joinOwners([], { session: "s", env: { CLAUDE_PID: "8" }, ...live }), [{ pid: 8, startedMs: 500 }]);
    assert.deepEqual(await joinOwners([], { session: "s", env: {}, ...live }), [{ session: "s" }]);
    assert.deepEqual(await joinOwners([], { session: null, env: {}, ...live }), [{ person: true }]);
    assert.deepEqual(await joinOwners([], { session: "s", env: { CLAUDE_PID: "8" }, ...live, alive: () => false }), [{ session: "s" }]);
  });

  await check("a second session joins the owners once and never displaces the first", async () => {
    const live = { alive: () => true, started: async () => 500 };
    const first = await joinOwners([], { env: { CLAUDE_PID: "8" }, ...live });
    const both = await joinOwners(first, { env: { CLAUDE_PID: "9" }, ...live });
    assert.deepEqual(both.map((owner) => owner.pid), [8, 9]);
    assert.equal(await joinOwners(both, { env: { CLAUDE_PID: "8" }, ...live }), null);
    const written = [];
    await shareServer({ url: "u", owners: first }, { joinOwners: async () => both, writeState: (record) => written.push(record) });
    await shareServer({ url: "u", owners: both }, { joinOwners: async () => null, writeState: (record) => written.push(record) });
    await shareServer({ url: "u" }, { joinOwners: async () => assert.fail("a record without owners belongs to an older launch"), writeState: () => {} });
    assert.deepEqual(written, [{ url: "u", owners: both }]);
  });

  await check("an owner counts as gone only when its process is gone or its pid belongs to a later process", async () => {
    const watch = (owners, over = {}) => ownerWatch("", { read: () => owners, alive: () => true, started: async () => 500, ...over })();
    const owner = { pid: 7, startedMs: 500 };
    assert.equal(await watch([owner]), true);
    assert.equal(await watch([owner], { alive: () => false }), false);
    assert.equal(await watch([owner], { started: async () => 90_000 }), false, "a reused pid is not the owner");
    assert.equal(await watch([owner], { started: async () => null }), true, "an unreadable start time does not verify the owner gone");
    assert.equal(await watch([{ pid: 7, startedMs: null }]), true);
    assert.equal(await watch([{ session: "s" }]), false);
    assert.equal(await watch([{ person: true }]), true);
    assert.equal(await watch([{ pid: 1, startedMs: 1 }, owner], { alive: (pid) => pid === 7 }), true, "one live owner is enough");
    let readable = true;
    const remembered = ownerWatch("", { read: () => { if (!readable) throw new Error("gone"); return [owner]; }, alive: () => true, started: async () => 500 });
    assert.equal(await remembered(), true);
    readable = false;
    assert.equal(await remembered(), true, "an unreadable record keeps the last known owners");
  });

  await together([
    ["a VS Code web server outlives its quiet time while its session runs, and stops itself once the session is killed", async () => {
      const owner = standIn();
      const server = await serve("owned", [{ pid: owner.pid, startedMs: await processStartedMs(owner.pid) }]);
      await sleep(SECONDS * 3000);
      assert.ok(pidAlive(server.pid), `the server stopped while its session ran:\n${server.output()}`);
      await kill(owner);
      await until(() => !pidAlive(server.pid), 20_000, `the server kept running after its session was killed:\n${server.output()}`);
      assert.match(server.output(), /self-stop: no session that used this server is running and no page has been open/);

      const worktree = path.join(scratch, "worktree");
      const driver = path.join(worktree, ".agents", "skills", "drive-vscode-web");
      fs.mkdirSync(driver, { recursive: true });
      fs.writeFileSync(path.join(driver, "driver.mjs"), "");
      fs.copyFileSync(server.file, path.join(driver, ".state.json"));
      const rows = (alive) => serverRows(probeServers(worktree, {
        exists: fs.existsSync, readFile: (file) => fs.readFileSync(file, "utf8"), pidAlive: alive, sessionStates: () => [], exec: () => ({ out: "", err: "the driver could not run" }),
      }));
      assert.equal(rows(() => true).length, 1, "the same record with a live server must keep the worktree");
      assert.deepEqual(rows(pidAlive), [], "clean-worktrees must not keep the worktree for a server that stopped itself");
    }],
    ["a VS Code web server whose session is gone stays while a second session or a person uses it", async () => {
      const other = standIn();
      const second = await serve("second", [{ session: "ended" }, { pid: other.pid, startedMs: await processStartedMs(other.pid) }]);
      const person = await serve("person", [{ session: "ended" }, { person: true }]);
      await sleep(SECONDS * 3000);
      assert.ok(pidAlive(second.pid), second.output());
      assert.ok(pidAlive(person.pid), person.output());
    }],
    ["requests keep an unowned VS Code web server running, including one still being answered, and it stops after them", async () => {
      const server = await serve("requests", [{ session: "ended" }]);
      for (let i = 0; i < 8; i++) {
        await sleep(1000);
        await fetch(server.url).then((response) => response.text());
      }
      const abort = new AbortController();
      await fetch(`${server.url}/slow`, { signal: abort.signal });
      await sleep(SECONDS * 2000);
      assert.ok(pidAlive(server.pid), `the server stopped during a response:\n${server.output()}`);
      abort.abort();
      await until(() => !pidAlive(server.pid), 20_000, "the server kept running without requests");
    }],
    ...(["win32", "linux"].includes(process.platform) ? [["a desktop launch and its children stay while the driver runs and end once the driver is killed", async () => {
      const pids = path.join(scratch, "desktop-pids.txt");
      const record = "require('fs').appendFileSync(process.env.PIDS, process.pid + ' ')";
      const tree = `${record}; require('child_process').spawn(process.execPath, ['-e', "${record}; setInterval(() => {}, 1000)"], { stdio: 'ignore', windowsHide: true }); setInterval(() => {}, 1000)`;
      const driver = path.join(scratch, "driver-stand-in.mjs");
      const module = pathToFileURL(fileURLToPath(new URL("../../skills/drive-vscode-web/owned-process.mjs", import.meta.url))).href;
      fs.writeFileSync(driver, [
        `import { spawnOwned } from ${JSON.stringify(module)};`,
        `const child = await spawnOwned(process.execPath, ["-e", ${JSON.stringify(tree)}], { stdio: "ignore" });`,
        "console.log(child.pid);",
        "setInterval(() => {}, 1000);",
      ].join("\n"));
      const child = spawn(process.execPath, [driver], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true, env: { ...process.env, PIDS: pids } });
      track(child.pid);
      let out = "";
      child.stdout.on("data", (data) => (out += data));
      const wrapper = track(Number(await until(() => /^(\d+)/.exec(out)?.[1], 20_000, "the driver launched nothing")));
      const members = await until(() => {
        const found = fs.existsSync(pids) ? fs.readFileSync(pids, "utf8").trim().split(" ").map(Number) : [];
        return found.length === 2 && found.map(track);
      }, 20_000, "the desktop tree did not start");
      await sleep(12_000);
      assert.deepEqual([wrapper, ...members].filter((pid) => !pidAlive(pid)), [], "the tree ended while its driver ran");
      await kill(child);
      await until(() => ![wrapper, ...members].some((pid) => pidAlive(pid)), 25_000, `the tree outlived its driver: ${[wrapper, ...members].filter((pid) => pidAlive(pid))}`);
    }]] : []),
  ]);
} finally {
  for (const pid of spawned) {
    if (!pidAlive(pid)) continue;
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else try { process.kill(pid, "SIGKILL"); } catch {}
  }
  await sleep(300);
  try {
    fs.rmSync(scratch, { recursive: true, force: true });
  } catch (err) {
    console.log(`could not remove ${scratch} (${err.code}); preserve it for recovery`);
  }
}

if (failures) {
  console.log(`${failures} failing`);
  process.exit(1);
}
console.log("all passed");
process.exit(0);
