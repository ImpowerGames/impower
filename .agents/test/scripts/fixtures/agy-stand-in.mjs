import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

let text = "";
for await (const chunk of process.stdin) text += chunk;
const argv = JSON.parse(process.env.FIXTURE_ARGV);
const model = argv[argv.indexOf("--model") + 1], effort = argv[argv.indexOf("--effort") + 1];
const conversationId = randomUUID();
const emit = (row) => console.log(JSON.stringify(row));
const init = { event: "init", conversation_id: conversationId, init: { model, cwd: process.cwd(), permission_mode: argv.includes("--dangerously-skip-permissions") ? "always-proceed" : "default" } };
const result = (status, response, error) => ({ event: "result", result: { conversation_id: conversationId, status, response, ...(error ? { error } : {}) } });
const transcript = (planned) => {
  const directory = path.join(process.env.ANTIGRAVITY_APP_DATA_DIR, "brain", conversationId, ".system_generated", "logs");
  fs.mkdirSync(directory, { recursive: true });
  const rows = [{ type: "USER_INPUT", content: "prompt" }, { type: "PLANNER_RESPONSE", model: planned }, { type: "PLANNER_RESPONSE", model: planned }];
  fs.writeFileSync(path.join(directory, "transcript.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
};

if (text.startsWith("Reviewer route probe")) {
  if (process.env.FIXTURE_PROBE === "invalid-model") {
    console.error(`error: invalid model selection (--model "${model}" --effort "${effort}"): --effort is not supported for model ${model}`);
    emit(init);
    emit(result("ERROR", "", "invalid model selection"));
    process.exit(1);
  }
  if (process.env.FIXTURE_PROBE === "chatty") {
    emit(init);
    emit(result("SUCCESS", "I can explain the rate limit"));
    process.exit(0);
  }
  if (process.env.FIXTURE_PROBE === "quota") {
    emit(init);
    emit(result("ERROR", "", "RESOURCE_EXHAUSTED: quota reached"));
    console.error("Shutting down the agent session.");
    process.exit(1);
  }
  emit(init);
  emit({ event: "step_update", step: { type: "PLANNER_RESPONSE" } });
  emit(result("SUCCESS", "OK"));
  process.exit(0);
}

const hooksFile = path.join(process.cwd(), ".agents", "hooks.json");
const hooks = JSON.parse(fs.readFileSync(hooksFile, "utf8"));
const [command] = Object.values(hooks).flatMap((set) => set.PreToolUse).flatMap((group) => group.hooks).map((hook) => hook.command);
const ask = (name, args) => {
  const event = { conversationId, cwd: process.cwd(), hookEventName: "PreToolUse", modelName: `${model}-${effort}`, stepIdx: 1, toolCall: { id: "call-1", name, args } };
  const child = spawnSync(command, { cwd: path.dirname(hooksFile), shell: true, input: JSON.stringify(event), encoding: "utf8", windowsHide: true });
  return { status: child.status, stdout: child.stdout.trim() };
};
const hookAnswers = {
  vitest: ask("run_command", { CommandLine: "npx vitest run", WaitMsBeforeAsync: 5000 }),
  subagent: ask("invoke_subagent", { Prompt: "review this" }),
  status: ask("run_command", { CommandLine: "git status", WaitMsBeforeAsync: 5000 }),
};
fs.writeFileSync(process.env.FIXTURE_CAPTURE, JSON.stringify({ cwd: process.cwd(), hooks, hookAnswers }));

const head = /reviewed head=([0-9a-f]{40})/.exec(text)[1];
const token = /End your posted report with the line `([^`]+)`/.exec(text)[1];
const completion = /Write (.*?) with the editor tool/.exec(text)[1];
fs.writeFileSync(completion, JSON.stringify({ head, next: null, commentIds: [Number(process.env.FIXTURE_COMMENT_ID)], summary: "Posted the review report" }));
if (process.env.FIXTURE_MODE === "posted-then-quota") {
  fs.writeFileSync(process.env.FIXTURE_CAPTURE, JSON.stringify({ cwd: process.cwd(), hooks, hookAnswers, token }));
  transcript(`${model}-${effort}`);
  emit(init);
  emit(result("ERROR", "", "RESOURCE_EXHAUSTED: quota reached"));
  console.error("Shutting down the agent session.");
  process.exit(1);
}
const report = `### Adversarial review (${model})\n\nRound 1; reviewed head ${head}.\n\nNo findings.\n\n${token}\n`;
transcript(process.env.FIXTURE_MODE === "wrong-effort" ? `${model}-low` : `${model}-${effort}`);
emit(init);
emit({ event: "step_update", step: { type: "PLANNER_RESPONSE" } });
emit(result("SUCCESS", report));
