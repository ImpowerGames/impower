import "../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { decide as policyDecide } from "../../hooks/policy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const refused = [
  ["bash", "gh run rerun 12345 --failed"],
  ["bash", "gh -R ImpowerGames/impower run rerun 12345"],
  ["powershell", "gh run rerun 99999 -R ImpowerGames/impower --job 555"],
  ["bash", "gh api -X POST repos/ImpowerGames/impower/actions/runs/12345/rerun"],
  ["bash", "gh api --method POST /repos/ImpowerGames/impower/actions/runs/12345/rerun-failed-jobs"],
  ["bash", "gh api -X POST repos/ImpowerGames/impower/actions/jobs/77777/rerun"],
  ["bash", "gh api repos/ImpowerGames/impower/actions/runs/12345/rerun -f enable_debug_logging=true"],
  ["bash", "gh api -X POST repos/ImpowerGames/impower/actions/runs/12345/rerun%2Dfailed-jobs"],
  ["bash", "bash -c 'gh run rerun 12345 --failed'"],
  ["bash", "echo $(gh run rerun 12345 --failed)"],
  ["bash", "curl -X POST https://api.github.com/repos/ImpowerGames/impower/actions/runs/12345/rerun"],
  ["bash", "curl --data '{}' https://api.github.com/repos/ImpowerGames/impower/actions/runs/12345/rerun-failed-jobs"],
  ["powershell", "Invoke-RestMethod -Uri https://api.github.com/repos/ImpowerGames/impower/actions/runs/12345/rerun -Method Post"],
  ["powershell", "irm https://api.github.com/repos/ImpowerGames/impower/actions/runs/12345/rerun-failed-jobs -Method POST"],
  ["powershell", "Invoke-WebRequest -Method Post -Uri https://api.github.com/repos/ImpowerGames/impower/actions/jobs/555/rerun"],
];

for (const [shell, command] of refused) {
  const reason = policyDecide({ kind: "shell", command, shell, cwd: root });
  assert.ok(reason, `expected refusal for (${shell}): ${command}`);
  assert.match(reason, /rerun-ci\.mjs/, `expected rerun-ci.mjs guidance in: ${reason}`);
}

const allowed = [
  ["bash", "gh run view 12345 --json jobs,status,conclusion"],
  ["bash", "gh run list --branch feat/3738"],
  ["bash", "gh run watch 12345"],
  ["bash", "gh api repos/ImpowerGames/impower/actions/runs/12345"],
  ["bash", "gh api repos/ImpowerGames/impower/actions/runs/12345/attempts/1/jobs"],
  ["bash", "gh api repos/ImpowerGames/impower/actions/jobs/555/logs"],
  ["bash", "node .agents/scripts/rerun-ci.mjs --run 12345"],
  ["powershell", "Invoke-RestMethod -Uri https://api.github.com/repos/ImpowerGames/impower/actions/runs/12345"],
];

for (const [shell, command] of allowed) {
  const reason = policyDecide({ kind: "shell", command, shell, cwd: root });
  assert.equal(reason, null, `expected allow for (${shell}): ${command}, got: ${reason}`);
}

const settings = JSON.parse(fs.readFileSync(path.join(root, ".claude", "settings.json"), "utf8"));
const preHooks = (settings.hooks?.PreToolUse ?? []).flatMap((entry) => entry.hooks ?? []);
assert.ok(
  preHooks.some((h) => typeof h.command === "string" && h.command.includes(".claude/hooks/ci-rerun-hook.mjs")),
  ".claude/settings.json wires .claude/hooks/ci-rerun-hook.mjs",
);

const claudeWrapper = path.join(root, ".claude", "hooks", "ci-rerun-hook.mjs");
assert.ok(fs.existsSync(claudeWrapper), ".claude/hooks/ci-rerun-hook.mjs exists");
const child = spawnSync(
  process.execPath,
  [claudeWrapper],
  {
    cwd: root,
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh run rerun 12345 --failed" } }),
    encoding: "utf8",
    windowsHide: true,
  },
);
assert.equal(child.status, 0, child.stderr);
const out = JSON.parse(child.stdout);
assert.equal(out.hookSpecificOutput?.permissionDecision, "deny");
assert.match(out.hookSpecificOutput?.permissionDecisionReason ?? "", /rerun-ci\.mjs/);

console.log("PASS: ci-rerun-hook refuses raw CLI and REST workflow reruns and allows read-only inspection and rerun-ci.mjs");
