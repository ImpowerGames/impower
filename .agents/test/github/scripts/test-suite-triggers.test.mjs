import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const text = fs.readFileSync(path.join(root, ".github", "workflows", "test-suite.yml"), "utf8");
const lines = text.split(/\r?\n/);

const block = (start, indent) => {
  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() && line.length - line.trimStart().length <= indent) break;
    out.push(line);
  }
  return out;
};
const topLevel = (key) => {
  const at = lines.findIndex((line) => line === `${key}:`);
  assert.ok(at >= 0, `test-suite.yml has a top-level ${key}`);
  return block(at, 0);
};
const scalar = (body, key, indent) => body.find((line) => line.startsWith(`${" ".repeat(indent)}${key}:`))?.slice(indent + key.length + 1).trim() ?? null;

const on = topLevel("on");
const triggers = Object.fromEntries(on.filter((line) => /^ {2}\S/.test(line)).map((line) => [line.trim().replace(/:.*$/, ""), line.trim().replace(/^[^:]+:\s*/, "")]));
assert.deepEqual(Object.keys(triggers).sort(), ["pull_request", "push", "workflow_dispatch"], "the suite runs for pull requests, pushes and manual dispatch only");
const prTypes = /^\[(.*)\]$/.exec(scalar(block(on.findIndex((line) => line === "  pull_request:") + lines.indexOf("on:") + 1, 2), "types", 4) ?? "")?.[1].split(",").map((t) => t.trim());
assert.deepEqual(prTypes?.sort(), ["opened", "ready_for_review", "reopened", "synchronize"], "ready_for_review, which is not a default type, is listed beside the default types");
assert.equal(scalar(block(on.findIndex((line) => line === "  push:") + lines.indexOf("on:") + 1, 2), "branches", 4), "[main]", "a push runs the suite on main only");

const jobsAt = lines.indexOf("jobs:");
const jobs = {};
for (let i = jobsAt + 1; i < lines.length; i++) {
  const match = /^ {2}([\w-]+):\s*$/.exec(lines[i]);
  if (!match) continue;
  const body = block(i, 2);
  const needs = scalar(body, "needs", 4);
  jobs[match[1]] = { if: scalar(body, "if", 4), needs: needs === null ? [] : needs.startsWith("[") ? needs.slice(1, -1).split(",").map((n) => n.trim()) : [needs] };
}
assert.deepEqual(Object.keys(jobs), ["changes", "vitest", "luau-corpus-gate", "test-suite"]);

const evaluate = (expression, context) => {
  const source = expression
    .replace(/\$\{\{|\}\}/g, "")
    .replace(/always\(\)/g, "true")
    .replace(/'([^']*)'/g, (_, value) => JSON.stringify(value))
    .replace(/\bneeds\.([\w-]+)\.outputs\.relevant\b/g, (_, job) => JSON.stringify(context.outputs[job] ?? ""))
    .replace(/\bgithub\.([\w.]+)/g, (_, key) => JSON.stringify(key.split(".").reduce((value, part) => value?.[part], context.github) ?? null))
    .replace(/!=/g, "!==").replace(/==/g, "===").replace(/!===/g, "!==");
  assert.match(source, /^[\s\w"!=&|()._/-]*$/, `the expression ${expression} uses only what this check models`);
  return Function(`"use strict"; return (${source});`)();
};

const simulate = (github, relevant = "true") => {
  const state = {};
  const outputs = {};
  for (const [name, job] of Object.entries(jobs)) {
    const upstream = job.needs.map((n) => state[n]);
    const runs = job.if === null ? upstream.every((s) => s === "success") : (job.if.includes("always()") || upstream.every((s) => s === "success")) && Boolean(evaluate(job.if, { github, outputs }));
    state[name] = runs ? "success" : "skipped";
    if (name === "changes" && runs) outputs.changes = relevant;
  }
  return state;
};
const pr = (action, draft) => ({ event_name: "pull_request", ref: "refs/pull/7/merge", event: { action, pull_request: { draft } } });
const ran = (state) => Object.entries(state).filter(([, s]) => s === "success").map(([name]) => name);

for (const action of ["opened", "synchronize", "reopened"]) {
  assert.deepEqual(ran(simulate(pr(action, true))), [], `a draft's ${action} event runs no Test Suite job and leaves no test-suite gate`);
}
for (const [github, what] of [[pr("ready_for_review", false), "a pull request marked ready"], [pr("synchronize", false), "a push to a ready pull request"], [pr("opened", false), "a pull request opened ready"], [{ event_name: "push", ref: "refs/heads/main", event: { before: "a".repeat(40) } }, "a push to main"], [{ event_name: "workflow_dispatch", ref: "refs/heads/feat/7-x", event: {} }, "a manual dispatch on a draft's branch"]]) {
  assert.deepEqual(ran(simulate(github)), ["changes", "vitest", "luau-corpus-gate", "test-suite"], `${what} runs the full suite and its gate`);
}
assert.deepEqual(ran(simulate(pr("ready_for_review", false), "false")), ["changes", "test-suite"], "a ready pull request that touches no package still gets its gate");

const concurrency = topLevel("concurrency");
const group = scalar(concurrency, "group", 2);
const groupOf = (github) => group.replace(/\$\{\{(.*?)\}\}/g, (_, expression) => String(evaluate(expression, { github, outputs: {} })));
assert.equal(scalar(concurrency, "cancel-in-progress", 2), "true");
const ready = groupOf(pr("ready_for_review", false));
assert.equal(groupOf(pr("synchronize", false)), ready, "a push to a ready pull request cancels the run on the head it replaces");
assert.notEqual(groupOf(pr("synchronize", true)), ready, "a draft's empty run never cancels the suite of the head under review");
assert.notEqual(groupOf({ event_name: "workflow_dispatch", ref: "refs/heads/main", event: {} }), groupOf({ event_name: "push", ref: "refs/heads/main", event: {} }), "a dispatch on main never cancels main's own push run");

const detector = fs.readFileSync(path.join(root, ".github", "workflows", "changed-paths.yml"), "utf8");
assert.match(detector, /^ {10}PR_BASE: \$\{\{ github\.event\.pull_request\.base\.sha \}\}$/m, "path detection takes the pull request's base commit from the event");
assert.match(detector, /^ {10}PR_HEAD: \$\{\{ github\.event\.pull_request\.head\.sha \}\}$/m, "path detection takes the pull request's head commit from the event");
const prBranch = /if \[ "\$EVENT" = "pull_request" \]; then\n([\s\S]*?)\n {10}else/.exec(detector)?.[1] ?? "";
assert.match(prBranch, /gh api "repos\/\$GITHUB_REPOSITORY\/compare\/\$PR_BASE\.\.\.\$PR_HEAD" --jq '\.files'/, "a pull_request run lists the files between the event's own commits");
assert.doesNotMatch(detector, /pulls\/\$PR_NUMBER\/files/, "no run lists the pull request's live files, which a later push changes while an earlier run still waits");
const limitOf = (branch) => Number(/^\s*limit=(\d+)$/m.exec(branch)?.[1]);
const detect = (count, limit) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "detector-"));
  try {
    const list = path.join(dir, "changed.txt");
    fs.writeFileSync(list, Array.from({ length: count }, (_, i) => `docs/unrelated-${i}.md`).join("\n") + "\n");
    const out = execFileSync(process.execPath, [path.join(root, ".github", "scripts", "changed-paths.mjs"), "--files", list, "--count", String(count), "--limit", String(limit), "packages/**"], { encoding: "utf8", windowsHide: true, env: { ...process.env, GITHUB_OUTPUT: "" } });
    return /^relevant=(true|false)$/m.exec(out)?.[1];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const COMPARE_CAP = 300;
assert.match(detector, /^ {10}count=\$\(jq 'length' "\$records"\)$/m, "the detector counts the records the comparison returned");
assert.match(detector, /^ {10}node \.github\/scripts\/changed-paths\.mjs --files "\$list" --count "\$count" --limit "\$limit" "\$\{patterns\[@\]\}"$/m, "the detector passes the branch's limit and the returned count to the decision");
assert.equal(detect(COMPARE_CAP, limitOf(prBranch)), "true", "a pull_request comparison that returns the compare API's 300-file cap is treated as possibly incomplete, so a package file past the cap still runs the suite");
assert.equal(detect(COMPARE_CAP - 1, limitOf(prBranch)), "false", "a comparison under the cap is complete");
const pushBranch = /\n {10}else\n([\s\S]*?)\n {10}fi\n/.exec(detector)?.[1] ?? "";
assert.equal(detect(COMPARE_CAP, limitOf(pushBranch)), "true", "the push comparison treats the cap the same way");
assert.match(pushBranch, /gh api "repos\/\$GITHUB_REPOSITORY\/compare\/\$PUSH_BEFORE\.\.\.\$PUSH_HEAD" > "\$comparison"\n\s*if \[ "\$\(jq -r '\.status' "\$comparison"\)" != "ahead" \]; then\n[^\n]*\n\s*echo "relevant=true" >> "\$GITHUB_OUTPUT"; exit 0/, "a push that rewinds or diverges, whose comparison from the merge base can miss restored files, is treated as relevant");

console.log("PASS: the Test Suite skips drafts, runs on ready_for_review, on pushes to ready pull requests, on main and on dispatch, and a draft's run never cancels a ready head's run");
