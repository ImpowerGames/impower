import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";

const VARIABLE = "IMPOWER_TEST_GITHUB";
const CLOSED_AT = "2026-01-02T03:04:05Z";

const STATE = /^(\d+)\.json$/;
const states = (dir) => fs.readdirSync(dir).map((name) => Number(STATE.exec(name)?.[1] ?? 0));

export function publishGithub(dir, state) {
  const file = path.join(dir, `${Math.max(0, ...states(dir)) + 1}.json`);
  fs.writeFileSync(`${file}.next`, JSON.stringify(state));
  fs.renameSync(`${file}.next`, file);
}

export const fakeGithub = (dir, source = process.env) => ({
  NODE_OPTIONS: `${source.NODE_OPTIONS ?? ""} --import=${import.meta.url}`.trim(),
  [VARIABLE]: dir,
});

function reply(args) {
  const dir = process.env[VARIABLE];
  const { fails, pulls = [], tickets = {} } = JSON.parse(fs.readFileSync(path.join(dir, `${Math.max(...states(dir))}.json`), "utf8"));
  if (fails) return { status: 1, out: "", err: "gh: not signed in" };
  const [where, search] = args[1].split("?");
  const number = Number(/\/(\d+)$/.exec(where)?.[1]);
  const pull = pulls.find((p) => p.number === number);
  if (/^repos\/\{owner\}\/\{repo\}\/pulls\/\d+$/.test(where) && pull) return { status: 0, out: [pull.state === "open" ? "open" : "closed", pull.state === "merged" ? CLOSED_AT : "-", pull.sha, pull.branch].join("\t"), err: "" };
  if (/^repos\/\{owner\}\/\{repo\}\/issues\/\d+$/.test(where) && pull) return { status: 0, out: `${pull.state === "open" ? "open" : "closed"} PR`, err: "" };
  if (/\/issues\/\d+$/.test(where) && tickets[number]) return { status: 0, out: tickets[number], err: "" };
  if (/\/pulls$/.test(where)) {
    const query = new URLSearchParams(search);
    const found = pulls.filter((p) => query.get("head") === `acme:${p.branch}` && (query.get("state") === "all" || p.state !== "open"));
    const closed = query.get("state") === "closed";
    return { status: 0, out: found.map((p) => (closed ? [p.number, p.sha, p.state === "merged" ? CLOSED_AT : "-", CLOSED_AT].join("\t") : `${p.number} ${p.branch}`)).join("\n"), err: "" };
  }
  return { status: 1, out: "", err: `fake gh has no answer for ${args.join(" ")}` };
}

const { spawn, spawnSync } = childProcess;
childProcess.spawnSync = function (command, args, options) {
  if (command !== "gh" || !process.env[VARIABLE]) return spawnSync.apply(this, arguments);
  const { status, out, err } = reply(args);
  return { status, stdout: out, stderr: err };
};
childProcess.spawn = function (command, args, options) {
  if (command !== "gh" || !process.env[VARIABLE]) return spawn.apply(this, arguments);
  const { status, out, err } = reply(args);
  const say = "const [status, out, err] = process.argv.slice(1); process.stdout.write(out); process.stderr.write(err); process.exitCode = Number(status);";
  return spawn(process.execPath, ["-e", say, "--", String(status), out, err], { ...options, windowsHide: true });
};
syncBuiltinESMExports();
