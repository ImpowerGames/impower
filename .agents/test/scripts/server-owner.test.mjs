import "./fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnDetached } from "../../../scripts/detached-launch.mjs";
import { OWNER_VARIABLE, currentOwner, joinRecord, ownerWatch, pidAlive, processStartedMs } from "../../../scripts/process-table.mjs";
import { probeServers, serverRows } from "../../skills/clean-worktrees/clean-worktrees.mjs";
import { stopDesktop } from "../../skills/drive-vscode-web/desktop.mjs";
import { selfStopArgs, spawnServer } from "../../skills/drive-vscode-web/driver.mjs";
import { spawnOwned } from "../../skills/drive-vscode-web/owned-process.mjs";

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
  '  if (request.url.split("?")[0] !== "/") { response.end("ok"); return; }',
  '  response.setHeader("content-type", "text/html; charset=utf-8");',
  '  response.setHeader("content-length", 11);',
  '  response.end("<p>caf\u00e9</p>", "latin1", () => console.log("page sent"));',
  '}).listen(Number(process.argv[2]), "127.0.0.1");',
].join("\n"));

const SECONDS = 3;
async function serve(name, owners, { recorded = true } = {}) {
  const file = path.join(scratch, `${name}.json`);
  const log = path.join(scratch, `${name}.log`);
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const pid = track(spawnServer({ logPath: log, cwd: scratch, args: [entry, String(port)] }, owners, {
    openSync: fs.openSync,
    closeSync: fs.closeSync,
    spawnDetached: (command, args, options) => spawnDetached(command, [...selfStopArgs(file, owners, SECONDS), ...args.slice(args.indexOf(entry))], options),
  }));
  if (recorded) fs.writeFileSync(file, JSON.stringify({ url, pid, owners }));
  await until(() => fetch(`${url}/up`).then(() => true, () => false), 60_000, `${name} never answered`);
  return { file, pid, url, output: () => fs.readFileSync(log, "utf8") };
}

try {
  const live = { alive: () => true, started: async () => 500 };
  await check("an owner is the launcher named for it, then the session's process, then the session alone, then a person", async () => {
    assert.deepEqual(await currentOwner({ session: "s", env: { [OWNER_VARIABLE]: "7", CLAUDE_PID: "8" }, ...live }), { pid: 7, startedMs: 500 });
    assert.deepEqual(await currentOwner({ session: "s", env: { CLAUDE_PID: "8" }, ...live }), { pid: 8, startedMs: 500 });
    assert.deepEqual(await currentOwner({ session: "s", env: {}, ...live }), { session: "s" });
    assert.deepEqual(await currentOwner({ session: null, env: {}, ...live }), { person: true });
    assert.deepEqual(await currentOwner({ session: "s", env: { CLAUDE_PID: "8" }, ...live, alive: () => false }), { session: "s" });
  });

  await check("a session joins a record once, joins again on a reused pid, and never touches a newer launch's record", async () => {
    const file = path.join(scratch, "join.json");
    const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
    const record = { url: "u", pid: 1, startedAt: 10, owners: [{ pid: 8, startedMs: 500 }] };
    fs.writeFileSync(file, JSON.stringify(record));
    assert.equal(await joinRecord(file, record, { pid: 8, startedMs: 500 }), false);
    assert.equal(await joinRecord(file, record, { pid: 8, startedMs: 900_000 }), true, "a later process on an ended owner's pid is a new owner");
    assert.deepEqual(read(), { ...record, owners: [{ pid: 8, startedMs: 500 }, { pid: 8, startedMs: 900_000 }] });
    fs.writeFileSync(file, JSON.stringify({ ...record, pid: 2, startedAt: 99 }));
    assert.equal(await joinRecord(file, record, { pid: 9, startedMs: 1 }), false);
    assert.deepEqual(read(), { ...record, pid: 2, startedAt: 99 });
    fs.rmSync(file);
    assert.equal(await joinRecord(file, record, { pid: 9, startedMs: 1 }), false);
    assert.equal(fs.existsSync(file), false, "joining must not bring back a record `down` removed");
    assert.equal(await joinRecord(file, { url: "u" }, { person: true }), false, "a record without owners belongs to an older launch");
  });

  await check("sessions that join at the same moment, each from the same old reading, are all recorded", async () => {
    const file = path.join(scratch, "join-together.json");
    const record = { url: "u", pid: 1, startedAt: 10, owners: [{ pid: 1, startedMs: 1 }] };
    fs.writeFileSync(file, JSON.stringify(record));
    const module = pathToFileURL(fileURLToPath(new URL("../../../scripts/process-table.mjs", import.meta.url))).href;
    const at = Date.now() + 2500;
    const code = (pid) => `import { joinRecord } from ${JSON.stringify(module)}; await new Promise((r) => setTimeout(r, ${at} - Date.now())); await joinRecord(${JSON.stringify(file)}, ${JSON.stringify(record)}, { pid: ${pid}, startedMs: ${pid} });`;
    const pids = Array.from({ length: 8 }, (_, i) => 100 + i);
    const codes = await Promise.all(pids.map((pid) => new Promise((resolve) => spawn(process.execPath, ["--input-type=module", "-e", code(pid)], { stdio: "inherit", windowsHide: true }).once("exit", resolve))));
    assert.deepEqual(codes, pids.map(() => 0));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).owners.map((owner) => owner.pid).sort((a, b) => a - b), [1, ...pids]);
    assert.deepEqual(fs.readdirSync(scratch).filter((name) => /join-together.*[.](lock|tmp)$/.test(name)), []);
  });

  await check("an owner counts as gone only when its process is gone or its pid belongs to a later process", async () => {
    const watch = (owners, over = {}) => ownerWatch("", [], { read: () => owners, alive: () => true, started: async () => 500, ...over })();
    const owner = { pid: 7, startedMs: 500 };
    assert.equal(await watch([owner]), true);
    assert.equal(await watch([owner], { alive: () => false }), false);
    assert.equal(await watch([owner], { started: async () => 90_000 }), false, "a reused pid is not the owner");
    assert.equal(await watch([owner], { started: async () => null }), true, "an unreadable start time does not verify the owner gone");
    assert.equal(await watch([{ pid: 7, startedMs: null }]), true);
    assert.equal(await watch([{ session: "s" }]), false);
    assert.equal(await watch([{ person: true }]), true);
    assert.equal(await watch([{ pid: 1, startedMs: 1 }, owner], { alive: (pid) => pid === 7 }), true, "one live owner is enough");
    let time = 0;
    let start = 500;
    const reused = ownerWatch("", [owner], { read: () => [owner], alive: () => true, started: async () => start, now: () => time });
    assert.equal(await reused(), true);
    start = 90_000;
    time = 6 * 60_000;
    assert.equal(await reused(), false, "an owner's identity is read again after five minutes");
    const unread = (owners) => ownerWatch("", owners, { read: () => { throw new Error("not written yet"); }, alive: () => true, started: async () => 500 })();
    assert.equal(await unread([owner]), true, "the owner named at launch counts before the record can be read");
    assert.equal(await unread([{ session: "s" }]), false);
    let readable = true;
    const remembered = ownerWatch("", [], { read: () => { if (!readable) throw new Error("gone"); return [owner]; }, alive: () => true, started: async () => 500 });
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
      await until(() => !pidAlive(server.pid), 60_000, `the server kept running after its session was killed:\n${server.output()}`);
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
      const person = await serve("person", [{ person: true }], { recorded: false });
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
      await until(() => !pidAlive(server.pid), 60_000, "the server kept running without requests");
    }],
    ["an open workbench page keeps an unowned VS Code web server running until the page closes", async () => {
      const server = await serve("page", [{ session: "ended" }]);
      const response = await fetch(`${server.url}/?folder=x`);
      const html = await response.text();
      const source = /<script>new EventSource[(]"([^"]+)"[)]<[/]script>$/.exec(html)?.[1];
      assert.ok(source, `the page holds no connection open: ${html}`);
      assert.ok(html.startsWith("<p>caf"), html);
      assert.equal(Number(response.headers.get("content-length")), Buffer.byteLength(html) - (html.includes("\ufffd") ? 2 : 0));
      await until(() => server.output().includes("page sent"), 5_000, "the page's own end callback never ran");
      const abort = new AbortController();
      const held = await fetch(server.url + source, { signal: abort.signal });
      assert.match(held.headers.get("content-type"), /event-stream/);
      await sleep(SECONDS * 3000);
      assert.ok(pidAlive(server.pid), `the server stopped while a page was open:\n${server.output()}`);
      abort.abort();
      await until(() => !pidAlive(server.pid), 60_000, "the server kept running after the page closed");
    }],
    ...(["win32", "linux"].includes(process.platform) ? [["a desktop launch and its children stay while the driver runs and end once the driver is killed", async () => {
      const pids = path.join(scratch, "desktop-pids.txt");
      const record = "require('fs').appendFileSync(process.env.PIDS, process.pid + ' ')";
      const tree = `${record}; require('child_process').spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); ${record}; setInterval(() => {}, 1000)"], { stdio: 'ignore', windowsHide: true }); setInterval(() => {}, 1000)`;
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
      const wrapper = track(Number(await until(() => /^(\d+)/.exec(out)?.[1], 60_000, "the driver launched nothing")));
      const members = await until(() => {
        const found = fs.existsSync(pids) ? fs.readFileSync(pids, "utf8").trim().split(" ").map(Number) : [];
        return found.length === 2 && found.map(track);
      }, 60_000, "the desktop tree did not start");
      await sleep(12_000);
      assert.deepEqual([wrapper, ...members].filter((pid) => !pidAlive(pid)), [], "the tree ended while its driver ran");
      await kill(child);
      await until(() => ![wrapper, ...members].some((pid) => pidAlive(pid)), 60_000, `the tree outlived its driver: ${[wrapper, ...members].filter((pid) => pidAlive(pid))}`);
    }], ["the driver's own shutdown still stops everything a desktop launch started", async () => {
      const pids = path.join(scratch, "shutdown-pids.txt");
      const record = "require('fs').appendFileSync(process.env.PIDS, process.pid + ' ')";
      const tree = `${record}; require('child_process').spawn(process.execPath, ['-e', "${record}; setInterval(() => {}, 1000)"], { stdio: 'ignore', windowsHide: true }); setInterval(() => {}, 1000)`;
      const child = await spawnOwned(process.execPath, ["-e", tree], { stdio: "ignore", env: { ...process.env, PIDS: pids } });
      track(child.pid);
      const members = await until(() => {
        const found = fs.existsSync(pids) ? fs.readFileSync(pids, "utf8").trim().split(" ").map(Number) : [];
        return found.length === 2 && found.map(track);
      }, 60_000, "the desktop tree did not start");
      await stopDesktop({ pid: child.pid, startedMs: await processStartedMs(child.pid) });
      await until(() => !members.some((pid) => pidAlive(pid)), 60_000, "the shutdown left part of the tree running");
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
