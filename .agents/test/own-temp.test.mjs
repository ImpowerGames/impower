import "./scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { testShell } from "../skills/drive-web-editor/redgreen.mjs";
import { CHECK_SCRATCH_NAME, checkScratchPid } from "../skills/drive-web-editor/scratch-locations.mjs";
import { SYSTEM_TEMP_VARIABLE, TEMP_VARIABLES, systemTemp } from "../skills/drive-web-editor/worktree-temp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE = ".agents/test/scripts/fixtures/own-temp.mjs";

function neededLine(file) {
  const to = path.posix.relative(path.posix.dirname(file), FIXTURE);
  const relative = to.startsWith(".") ? to : `./${to}`;
  return file.endsWith(".sh") ? `[ -n "\${IMPOWER_CHECK_SCRATCH:-}" ] || exec node "$(dirname "$0")/${relative}" "$BASH" "$0" "$@"` : `import "${relative}";`;
}

function refusal(file, source) {
  const from = path.posix.dirname(file);
  const lines = source.split(/\r?\n/);
  if (file.endsWith(".sh")) {
    const first = lines.find((line) => line.trim() && !line.startsWith("#") && !/^set -\w+$/.test(line)) ?? "";
    const target = /^\[ -n "\$\{IMPOWER_CHECK_SCRATCH:-\}" \] \|\| exec node "\$\(dirname "\$0"\)\/([^"]+)" "\$BASH" "\$0" "\$@"$/.exec(first)?.[1];
    return target && path.posix.join(from, target) === FIXTURE ? null : `${file}: add this line as its first command, before it makes any file:\n${neededLine(file)}`;
  }
  const first = lines.find((line) => /^\s*import\b/.test(line)) ?? "";
  const target = /^import ["']([^"']+)["'];$/.exec(first)?.[1];
  return target && path.posix.join(from, target) === FIXTURE ? null : `${file}: add this line as its first import, above every other:\n${neededLine(file)}`;
}

const checks = fs.readFileSync(path.join(root, ".agents/scripts/agent-tooling-checks.txt"), "utf8").trim().split(/\r?\n/);
assert.ok(checks.length > 100, `the manifest lists ${checks.length} checks`);
const refused = checks.map((file) => refusal(file, fs.readFileSync(path.join(root, file), "utf8"))).filter(Boolean);
if (refused.length) {
  console.error(`Every check keeps its scratch in one folder of its own, which ${FIXTURE} makes and removes. These do not load it first:\n\n${refused.join("\n\n")}`);
  process.exit(1);
}

const wrapped = '[ -n "${IMPOWER_CHECK_SCRATCH:-}" ] || exec node "$(dirname "$0")/../scripts/fixtures/own-temp.mjs" "$BASH" "$0" "$@"';
for (const [file, source, accepted] of [
  ["a.test.mjs", '// agent-tooling-timeout-ms: 1000\nimport "../scripts/fixtures/own-temp.mjs";\nimport fs from "node:fs";', true],
  ["a.test.mjs", 'import fs from "node:fs";\nfs.mkdtempSync("integration-");', false],
  ["a.test.mjs", 'import fs from "node:fs";\nimport "../scripts/fixtures/own-temp.mjs";', false],
  ["a.test.mjs", 'import "./own-temp.mjs";', false],
  ["a.test.mjs", 'console.log("no import");', false],
  ["a.test.sh", `#!/usr/bin/env bash\nset -u\n${wrapped}\ndir=$(mktemp -d)`, true],
  ["a.test.sh", "#!/usr/bin/env bash\nset -u\ndir=$(mktemp -d)", false],
  ["a.test.sh", `#!/usr/bin/env bash\ndir=$(mktemp -d)\n${wrapped}`, false],
]) {
  const at = `.agents/test/skills/${file}`;
  const said = refusal(at, source);
  assert.equal(said === null, accepted, source);
  if (said) assert.equal(refusal(at, `${said.split("\n")[1]}\n${source}`), null, said);
}
assert.equal(neededLine(".agents/test/a.test.mjs"), 'import "./scripts/fixtures/own-temp.mjs";');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "own-temp-"));
assert.match(path.basename(path.dirname(scratch)), CHECK_SCRATCH_NAME, "this check runs in its own folder");
assert.equal(systemTemp(), os.tmpdir());
const outside = path.join(scratch, "outside");
fs.mkdirSync(outside);
fs.writeFileSync(path.join(outside, "kept.txt"), "kept");
const probe = path.join(scratch, "probe.mjs");
fs.writeFileSync(probe, [
  `import ${JSON.stringify(pathToFileURL(path.join(root, FIXTURE)).href)};`,
  'import fs from "node:fs";',
  'import os from "node:os";',
  'import path from "node:path";',
  "for (const parent of [os.tmpdir(), process.env.IMPOWER_SYSTEM_TMPDIR, process.env.IMPOWER_WRITER_ARTIFACT_DIR || os.tmpdir()]) {",
  '  const dir = fs.mkdtempSync(path.join(parent, "integration-"));',
  '  fs.mkdirSync(path.join(dir, "deep"));',
  '  fs.writeFileSync(path.join(dir, "deep", "read-only.txt"), "x", { mode: 0o444 });',
  '  fs.symlinkSync(process.argv[3], path.join(dir, "deep", "link"), "junction");',
  "}",
  'if (process.argv[2] === "fail") throw new Error("a failed assertion");',
  'if (process.argv[2] === "kill") process.kill(process.pid, "SIGKILL");',
  "",
].join("\n"));

for (const split of [false, true]) for (const mode of ["pass", "fail", "kill"]) {
  const label = `${mode}, ${split ? "with" : "without"} ${SYSTEM_TEMP_VARIABLE}`;
  const parent = fs.mkdtempSync(path.join(scratch, "roots-"));
  const [temp, system, artifacts] = ["temp", "system", "artifacts"].map((name) => path.join(parent, name));
  for (const dir of [temp, system, artifacts]) fs.mkdirSync(dir);
  const env = { ...process.env };
  for (const name of TEMP_VARIABLES) env[name] = temp;
  delete env[SYSTEM_TEMP_VARIABLE];
  delete env.IMPOWER_WRITER_ARTIFACT_DIR;
  if (split) Object.assign(env, { [SYSTEM_TEMP_VARIABLE]: system, IMPOWER_WRITER_ARTIFACT_DIR: artifacts });
  const run = spawnSync(process.execPath, [probe, mode, outside], { env, encoding: "utf8", windowsHide: true, timeout: 120_000 });
  assert.equal(run.status === 0, mode === "pass", `${label}: ${run.stderr}`);
  if (mode === "fail") assert.match(run.stderr, /a failed assertion/, label);
  const left = [temp, system, artifacts].map((dir) => fs.readdirSync(dir).filter((name) => name !== "node-compile-cache"));
  const home = split ? 1 : 0;
  if (mode === "kill") {
    assert.equal(left[home].length, 1, `${label}: ${left[home]}`);
    assert.match(left[home][0], CHECK_SCRATCH_NAME, label);
    assert.equal(checkScratchPid(left[home][0]), run.pid, label);
    left[home] = [];
  }
  assert.deepEqual(left, [[], [], []], label);
  assert.equal(fs.readFileSync(path.join(outside, "kept.txt"), "utf8"), "kept", `${label}: a link was followed`);
}

const bash = process.env.AGENT_TOOLING_BASH || (process.platform === "win32" ? testShell() : "bash");
const shellProbe = path.join(scratch, "probe.sh");
fs.writeFileSync(shellProbe, [
  "#!/usr/bin/env bash",
  "set -u",
  `[ -n "\${IMPOWER_CHECK_SCRATCH:-}" ] || exec node "${path.join(root, FIXTURE).replaceAll(path.sep, "/")}" "$BASH" "$0" "$@"`,
  "mktemp -d",
  'exit "$1"',
  "",
].join("\n"));
for (const code of [0, 3]) {
  const temp = fs.mkdtempSync(path.join(scratch, "shell-"));
  const env = { ...process.env, [SYSTEM_TEMP_VARIABLE]: temp };
  delete env.IMPOWER_CHECK_SCRATCH;
  for (const name of TEMP_VARIABLES) env[name] = temp;
  const run = spawnSync(bash, [shellProbe.replaceAll(path.sep, "/"), String(code)], { env, encoding: "utf8", windowsHide: true, timeout: 120_000 });
  assert.equal(run.status, code, run.stderr);
  assert.match(run.stdout, /impower-check-/, "a shell check's mktemp lands in its own folder");
  assert.deepEqual(fs.readdirSync(temp).filter((name) => name !== "node-compile-cache"), []);
}

console.log(`own-temp: ${checks.length} checks keep their scratch in one folder of their own`);
