import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { decide } from "../../../../.claude/hooks/no-fable-launch-hook.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hook = path.join(root, ".claude/hooks/no-fable-launch-hook.mjs");
const FABLE = "claude-fable-5-2";
const OPUS = "claude-opus-5-6";
const START = "mcp__ccd_session__start_session";
const HAND_OFF = "mcp__ccd_session__hand_off_to_session";
const SET_MODEL = "mcp__ccd_session_mgmt__set_session_model";
const from = (parentModel) => (tool_name, tool_input) => decide({ tool_name, tool_input }, { projectDir: root, parentModel });
const fable = from(FABLE);
const opus = from(OPUS);
const refused = (reason, pattern, label) => { assert.equal(typeof reason, "string", `refused: ${label}`); assert.match(reason, pattern, label); };
const allowed = (reason, label) => assert.equal(reason, null, `allowed: ${label}`);

for (const tool of ["Agent", "Task"]) {
  refused(fable(tool, { prompt: "x" }), /names no model/, `${tool} with no model or definition`);
  refused(fable(tool, { prompt: "x", subagent_type: "general-purpose" }), /names no model/, `${tool} whose definition pins no model`);
  allowed(fable(tool, { prompt: "x", model: "fable" }), `${tool} that names Fable`);
  allowed(fable(tool, { prompt: "x", subagent_type: "reviewer-fable-5-2" }), `${tool} whose definition pins Fable`);
  allowed(fable(tool, { prompt: "x", subagent_type: "reviewer-opus-5-5" }), `${tool} whose definition pins Opus`);
  allowed(fable(tool, { prompt: "x", model: "sonnet" }), `${tool} that names Sonnet`);
}
allowed(opus("Agent", { prompt: "x", model: "fable" }), "a subagent an Opus session starts on Fable");

for (const model of [undefined, "fable", "opus"]) refused(fable("Agent", { prompt: "x", subagent_type: "fork", ...(model && { model }) }), /fork always keeps its model/, `a subagent fork of a Fable session with model ${model}`);
allowed(opus("Agent", { prompt: "x", subagent_type: "fork", model: "opus" }), "a subagent fork of an Opus session that names a model");

for (const initiation of ["user_asked", "own_initiative"]) {
  const side = { initiation, title: "t", prompt: "p", background: "b" };
  refused(fable(START, side), /names no model/, `${initiation} with no model`);
  refused(fable(START, { ...side, preset: "fable box" }), /names no model/, `${initiation} with a preset and no model`);
  allowed(fable(START, { ...side, model: FABLE }), `${initiation} that names Fable`);
  allowed(opus(START, { ...side, model: FABLE }), `${initiation} that names Fable from an Opus session`);
  allowed(fable(START, { ...side, model: OPUS }), `${initiation} that names Opus`);
  refused(fable(START, { ...side, context: "fork" }), /fork always keeps its model/, `${initiation} fork of a Fable session`);
  refused(fable(START, { ...side, context: "fork", model: OPUS }), /fork always keeps its model/, `${initiation} fork of a Fable session that names Opus`);
  allowed(opus(START, { ...side, context: "fork" }), `${initiation} fork of an Opus session`);
}
allowed(fable(START, { initiation: "offer", title: "t" }), "an offer, which starts nothing");
allowed(fable(START, { proposal_id: "task_1" }), "starting a proposal that was checked when it was made");
refused(fable(START, { proposal_id: "task_1", prompt: "p", background: "b" }), /names no model/, "the brief of an accepted offer with no model");
allowed(fable(START, { proposal_id: "task_1", prompt: "p", background: "b", model: FABLE }), "the brief of an accepted offer that names Fable");

refused(fable(HAND_OFF, { title: "t", remaining_plan: "p" }), /fork always keeps its model/, "a hand-off from a Fable session");
allowed(opus(HAND_OFF, { title: "t", remaining_plan: "p" }), "a hand-off from an Opus session");

allowed(fable(SET_MODEL, { session_id: "self", model: FABLE }), "switching a session to Fable");
allowed(opus(SET_MODEL, { session_id: "self", model: FABLE }), "switching an Opus session to Fable");

const workflow = (body) => ({ script: `export const meta = { name: "w", description: "d" }\n${body}` });
const unnamed = workflow('await agent("a", { label: "x" })');
const mixed = workflow(`await agent("a", { model: "${FABLE}" })\nawait agent("b")`);
const named = workflow(`await agent("a", { model: "${FABLE}" })\nawait agent("b", { model: "sonnet" })`);
refused(fable("Workflow", unnamed), /names no model/, "a workflow agent with no model");
refused(fable("Workflow", mixed), /names no model/, "one workflow agent on Fable beside one with no model");
refused(fable("Workflow", workflow('await agent("a", { model: "sonnet", agentType: "fork" })')), /or forks/, "a workflow agent that forks a Fable session");
allowed(fable("Workflow", named), "a workflow whose every agent names a model, one of them Fable");
allowed(opus("Workflow", named), "the same workflow from an Opus session");
allowed(opus("Workflow", unnamed), "an unnamed workflow agent in an Opus session, which runs on Opus");

for (const tool of ["Bash", "PowerShell"]) for (const command of [
  `claude -p --model ${FABLE}`,
  "claude --model=fable",
  `node issue-run.mjs init --writer-model ${FABLE}`,
  `cat > t.mjs <<'EOF'\nrun(["--model", "x"]); // --model ${FABLE}\nEOF`,
]) allowed(fable(tool, { command }), `${tool}: ${command}`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "no-fable-hook-"));
try {
  const agents = path.join(tmp, ".claude", "agents");
  fs.mkdirSync(agents, { recursive: true });
  fs.writeFileSync(path.join(agents, "same-model.md"), "---\nname: same-model\nmodel: inherit\n---\nx\n");
  refused(decide({ tool_name: "Agent", tool_input: { prompt: "x", subagent_type: "same-model" } }, { projectDir: tmp, parentModel: FABLE }), /names no model/, "a subagent whose definition inherits the session's model");
  const transcript = path.join(tmp, "transcript.jsonl");
  const run = (tool_name, tool_input, model) => {
    fs.writeFileSync(transcript, `${JSON.stringify({ message: { model } })}\n`);
    return spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name, tool_input, transcript_path: transcript }), encoding: "utf8", windowsHide: true, env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  };
  for (const [tool, input] of [["Agent", { prompt: "x" }], [START, { initiation: "own_initiative", prompt: "p" }], [START, { initiation: "user_asked", prompt: "p", context: "fork" }], [HAND_OFF, {}], ["Workflow", unnamed]]) {
    const result = run(tool, input, FABLE);
    assert.equal(result.status, 2, `${tool} exits with the refusal status`);
    assert.match(result.stderr, /would run on Fable by default/, tool);
    assert.match(result.stderr, /Name the model of every launch \(Opus, Sonnet or Haiku\), and name Fable only when the user asked for it/, tool);
    assert.doesNotMatch(result.stderr, /Opus and below|never start a Fable/, tool);
  }
  for (const [tool, input] of [["Agent", { prompt: "x", model: "fable" }], ["Agent", { prompt: "x", subagent_type: "reviewer-fable-5-2" }], [HAND_OFF, {}]]) {
    const result = run(tool, input, tool === HAND_OFF ? OPUS : FABLE);
    assert.deepEqual([result.status, result.stderr], [0, ""], `${tool} passes silently`);
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

const settings = JSON.parse(fs.readFileSync(path.join(root, ".claude/settings.json"), "utf8"));
const wired = settings.hooks.PreToolUse.filter(({ hooks }) => hooks.some(({ command }) => command.includes("no-fable-launch-hook.mjs")));
assert.equal(wired.length, 1, "the hook is registered once");
const matches = (tool) => new RegExp(`^(?:${wired[0].matcher})$`).test(tool);
for (const tool of ["Agent", "Task", "Workflow", START, HAND_OFF]) assert.ok(matches(tool), `the hook runs on ${tool}`);
for (const tool of ["Bash", "PowerShell", SET_MODEL]) assert.ok(!matches(tool), `the hook has nothing to check on ${tool}`);

console.log("PASS: unnamed launches, forks and hand-offs from a Fable session are refused; launches that name Fable are allowed");
