import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const driver = path.join(root, ".agents/skills/drive-web-editor/driver.mjs");
const fixtures = path.join(here, "fixtures/styleImageEditFlash");
const start = path.join(here, "probes/boxFramesStart.js");
const read = path.join(here, "probes/boxFramesRead.js");

const run = (args) =>
  spawnSync(process.execPath, [driver, ...args], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const report = (args) => {
  const result = run(args);
  const text = result.stdout ?? "";
  try {
    return JSON.parse(text.slice(text.indexOf("{")));
  } catch {
    throw new Error(`driver ${args[0]} printed no report (exit ${result.status}): ${(result.stderr || text).slice(-2000)}`);
  }
};

const edits = (column, line = 24) => [0, 1, 2].flatMap((i) => ["--insert", `${line}:${column + i}=${"xyz"[i]}`]);

const cases = [
  {
    name: "edits of a dialogue line under a style-drawn box",
    args: ["ui", "--project", path.join(fixtures, "edit"), "--scrub", "24", "--probe", start, ...edits(12), "--probe", read],
    lines: [],
  },
  {
    name: "edits and PLAY with a style-drawn #clear box",
    args: [
      "ui", "--project", path.join(fixtures, "clear"), "--scrub", "24",
      "--probe", start, ...edits(16), "--probe", read,
      "--play", "start", "--probe", start, "--advance", "2", "--probe", read, "--play", "stop",
    ],
    lines: ["Second line.", "Third line."],
  },
  {
    name: "edits of an extended beat after a partially marked #clear box's line picture was cleared",
    args: ["ui", "--project", path.join(fixtures, "partial-extended"), "--scrub", "35", "--probe", start, ...edits(22, 35), "--probe", read],
    lines: [],
  },
];

const problems = (testCase, result) => {
  const found = [];
  const failed = (result.failed ?? []).filter((reason) => !String(reason).startsWith("the script editor never settled"));
  if (failed.length) {
    found.push(`driver steps failed: ${JSON.stringify(failed)}`);
  }
  for (const step of result.steps ?? []) {
    if (step.insert && !(step.inserted && step.textMatches)) {
      found.push(`insert at ${JSON.stringify(step.insert)} did not land`);
    }
    const probe = step.probe ? step.result : undefined;
    if (probe && "started" in probe && !(probe.started && probe.box && probe.pictures > 0)) {
      found.push(`recording started without a drawn box: ${JSON.stringify(probe)}`);
    }
    if (probe && "read" in probe) {
      if (!probe.read || probe.frames < 60) {
        found.push(`too few frames recorded: ${JSON.stringify(probe)}`);
      } else if (probe.blankFrames > 0) {
        found.push(`${probe.blankFrames} of ${probe.frames} frames showed the box without its picture, first ${JSON.stringify(probe.firstBlank)}`);
      }
    }
  }
  const visible = (result.steps ?? []).flatMap((step) => (step.clicks ?? []).map((click) => click.visible ?? ""));
  for (const line of testCase.lines) {
    if (!visible.some((text) => text.includes(line))) {
      found.push(`PLAY never reached "${line}"`);
    }
  }
  return found;
};

run(["down"]);
const up = spawnSync(process.execPath, [driver, "up", "--keep"], { cwd: root, stdio: "ignore" });
if (up.status !== 0) {
  console.error(`driver up failed (exit ${up.status}); run it by hand to see why`);
  process.exit(1);
}
const answering = () => /^UP\b/m.test(run(["status"]).stdout ?? "");
for (let stable = 0, tries = 0; stable < 3 && tries < 60; tries += 1) {
  stable = answering() ? stable + 1 : 0;
  await new Promise((resolve) => setTimeout(resolve, 5000));
}
run(["ui", "--project", path.join(fixtures, "edit"), "--scrub", "24"]);
const outcomes = [];
try {
  for (const testCase of cases) {
    let found;
    let frames = [];
    try {
      const result = report(testCase.args);
      found = problems(testCase, result);
      frames = (result.steps ?? []).filter((step) => step.probe && step.result && "read" in step.result).map((step) => [step.result.frames, step.result.blankFrames]);
    } catch (error) {
      found = [String(error?.message ?? error)];
    }
    outcomes.push({ name: testCase.name, passed: found.length === 0, frames, problems: found });
  }
} finally {
  run(["down"]);
}
console.log(JSON.stringify(outcomes, null, 2));
for (const outcome of outcomes) {
  console.log(`${outcome.passed ? "PASS" : "FAIL"}  ${outcome.name}${outcome.passed ? "" : `: ${outcome.problems.join("; ")}`}`);
}
process.exit(outcomes.every((outcome) => outcome.passed) ? 0 : 1);
