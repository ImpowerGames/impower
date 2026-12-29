import "../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const agentsDir = path.join(root, ".agents");
const { antigravityAnswer, normalize } = await import("../../hooks/pre-tool-use.mjs");

const config = JSON.parse(fs.readFileSync(path.join(agentsDir, "hooks.json"), "utf8"));
const groups = Object.values(config);
assert.equal(groups.length, 1, ".agents/hooks.json registers one named hook set");
const [hooks] = groups;
const entryOf = (event) => {
  assert.ok(Array.isArray(hooks[event]) && hooks[event].length === 1, `${event} has one matcher group`);
  const [group] = hooks[event];
  assert.equal(group.matcher, "", `${event} matches every tool`);
  assert.equal(group.hooks.length, 1);
  const [hook] = group.hooks;
  assert.equal(hook.type, "command");
  assert.ok(Number.isInteger(hook.timeout) && hook.timeout >= 10, `${event} names a timeout`);
  const [invocation, fallback] = hook.command.split(" || ");
  if (event === "PreToolUse") {
    const echoed = /^echo (\{.*\})$/.exec(fallback ?? "");
    assert.ok(echoed, "the pre-tool command answers a deny when node cannot run the entry");
    const answer = JSON.parse(echoed[1]);
    assert.equal(answer.decision, "deny");
    assert.doesNotMatch(answer.reason, /[&|<>^%!]/, "the fallback reason holds no character cmd.exe would interpret");
  } else assert.equal(fallback, undefined);
  const words = invocation.split(" ");
  assert.equal(words[0], "node");
  assert.equal(words.at(-1), "antigravity", `${event} selects the antigravity adapter`);
  const script = path.resolve(agentsDir, words[1]);
  assert.ok(fs.existsSync(script), `${event} command resolves from the .agents directory: ${script}`);
  return { hook, script };
};
const pre = entryOf("PreToolUse");
assert.equal(pre.script, path.join(agentsDir, "hooks", "pre-tool-use.mjs"));
const post = entryOf("PostToolUse");
assert.equal(post.script, path.join(agentsDir, "hooks", "post-tool-use.mjs"));

const run = (input) => spawnSync(pre.hook.command, { cwd: agentsDir, shell: true, input: typeof input === "string" ? input : JSON.stringify(input), encoding: "utf8", windowsHide: true });
const verdict = (input) => {
  const child = run(input);
  assert.equal(child.status, 0, `the Antigravity entry always exits 0: ${child.stderr}`);
  if (!child.stdout.trim()) return null;
  const answer = JSON.parse(child.stdout);
  assert.deepEqual(Object.keys(answer).sort(), ["decision", "reason"], child.stdout);
  assert.equal(answer.decision, "deny");
  assert.ok(typeof answer.reason === "string" && answer.reason.length > 0);
  return answer.reason;
};

const payload = (name, args, extra = {}) => ({
  artifactDirectoryPath: "C:/agy-home/brain/0b7c9a52-6f0e-4f43-9a5e-1d2f3a4b5c6d",
  conversationId: "0b7c9a52-6f0e-4f43-9a5e-1d2f3a4b5c6d",
  cwd: root,
  hookEventName: "PreToolUse",
  lastUserInput: "probe",
  modelName: "gemini-4-neon-low",
  rootConversationId: "0b7c9a52-6f0e-4f43-9a5e-1d2f3a4b5c6d",
  stepIdx: 2,
  toolCall: { args, id: "call_5409207554506892630", name },
  transcriptPath: "C:/agy-home/brain/0b7c9a52-6f0e-4f43-9a5e-1d2f3a4b5c6d/.system_generated/logs/transcript_full.jsonl",
  workspacePaths: [root],
  ...extra,
});
const named = (reason, pattern, label) => assert.match(reason ?? "", pattern, label);
const shell = (CommandLine) => payload("run_command", { CommandLine, WaitMsBeforeAsync: 5000, toolSummary: "probe" });
const bs = String.fromCharCode(92);
const nul = String.fromCharCode(0);
const target = path.join(root, "notes", "antigravity-probe.txt");
const generated = path.join(root, "packages", "sparkdown", "language", "sparkdown.language-grammar.json");

const fileTools = {
  write_file: (file, text) => ({ Content: text, Overwrite: true, Path: file }),
  edit_file: (file, text) => ({ Path: file, Replacement: text, Target: "hello" }),
  write_to_file: (file, text) => ({ CodeContent: text, Overwrite: true, TargetFile: file }),
  replace_file_content: (file, text) => ({ TargetFile: file, TargetContent: "hello", ReplacementContent: text, StartLine: 1, EndLine: 1, AllowMultiple: false }),
  multi_replace_file_content: (file, text) => ({ TargetFile: file, ReplacementChunks: [{ TargetContent: "hello", ReplacementContent: "world", StartLine: 1, EndLine: 1, AllowMultiple: false }, { TargetContent: "x", ReplacementContent: text, StartLine: 2, EndLine: 2, AllowMultiple: false }] }),
  sed_file: (file, text) => ({ TargetFile: file, Expression: `s/hello/${text}/` }),
  notebook_edit: (file, text) => ({ NotebookPath: file, CellId: "1", NewSource: text, EditMode: "replace" }),
};

for (const [label, command, pattern] of [
  ["a raw Vitest run", "npx vitest run", /vitest|test-suite/i],
  ["a shared stash mutation", "git stash push -m probe", /stash/i],
  ["an untyped issue creation", "gh issue create --title probe --body probe -R ImpowerGames/impower-internal", /type/i],
  ["a doubled backslash", `node -e "console.log(1)" 'a${bs}${bs}b'`, /backslash/i],
]) {
  assert.match(verdict(shell(command)) ?? "", pattern, `run_command: ${label} is denied`);
  assert.equal(normalize(shell(command), "antigravity").shell, "powershell", "run_command is read as Windows PowerShell");
}
for (const command of ["git status", "node --version", `node -e "console.log(1)" 'a${bs}b'`]) assert.equal(verdict(shell(command)), null, `run_command: ${command} is permitted`);

for (const [tool, args] of Object.entries(fileTools)) {
  assert.match(verdict(payload(tool, args(target, `const SEP = "${nul}";`))) ?? "", /control byte/, `${tool}: written content holding a raw control byte is denied`);
  assert.match(verdict(payload(tool, args(generated, "{}"))) ?? "", /generated|YAML|yaml/, `${tool}: a generated language definition is denied`);
  assert.equal(verdict(payload(tool, args(target, "plain words"))), null, `${tool}: an ordinary write is permitted`);
  const request = normalize(payload(tool, args(target, "plain words")), "antigravity");
  assert.equal(request.kind, "edit", tool);
  assert.deepEqual(request.paths, [target], tool);
  assert.ok(request.contents.includes("plain words") || request.contents.some((text) => typeof text === "string" && text.includes("plain words")), tool);
}

for (const tool of ["read_file", "search_web", "send_message"]) assert.equal(verdict(payload(tool, { Path: target })), null, `${tool} is neither a shell command nor a file write`);
for (const Action of ["list", "status", "kill"]) assert.equal(verdict(payload("manage_task", { Action, TaskId: "task-1" })), null, `manage_task may ${Action} a task`);
named(verdict(payload("manage_task", { Action: "send_input", TaskId: "task-1", Input: "npx vitest run\n" })), /manage_task may only list, check or kill a task \(found Action "send_input" with Input\)/, "input sent to a running task is denied");
named(verdict(payload("manage_task", { Action: "status", TaskId: "task-1", Input: "npx vitest run\n" })), /found Action "status" with Input/, "Input on a read-only action is denied");
named(verdict(payload("manage_task", { TaskId: "task-1" })), /found Action undefined/, "a manage_task call with no Action is denied");

const multi = normalize(payload("edit_file", { Path: target, Edits: [{ Target: "a", Replacement: "plain words" }, { Target: "b", Replacement: "more words" }] }), "antigravity");
assert.deepEqual(multi.files[0].edits, [{ old_string: "a", new_string: "plain words", replace_all: true }, { old_string: "b", new_string: "more words", replace_all: true }], "edit_file's Edits form is read edit by edit, each replacing every occurrence");
assert.equal(verdict(payload("edit_file", { Path: target, Edits: [{ Target: "a", Replacement: "plain words" }] })), null, "an ordinary multi-edit is permitted");
named(verdict(payload("edit_file", { Path: target, Edits: [{ Target: "a", Replacement: "plain" }, { Target: "b", Replacement: `const SEP = "${nul}";` }] })), /control byte/, "a multi-edit holding a raw control byte in a later edit is denied");
named(verdict(payload("edit_file", { Path: target, Edits: [] })), /could not check.*Edits/, "an empty Edits list is denied");
named(verdict(payload("edit_file", { Path: target, Edits: [{ Target: "a" }] })), /could not check.*Replacement/, "an edit without its replacement is denied");
assert.equal(normalize(payload("edit_file", { Path: target, Target: "a", Replacement: "b" }), "antigravity").files[0].edits[0].replace_all, true, "edit_file replaces every occurrence of its Target");
assert.equal(verdict(payload("sed_file", { TargetFile: target, Operations: [{ Pattern: "foo", Replacement: "bar" }] })), null, "a call whose arguments hold an array of objects is read");
for (const [tool, args] of [["sed_file", { TargetFile: target }], ["sed_file", { TargetFile: target, Operations: 123 }], ["notebook_edit", { NotebookPath: target }]]) named(verdict(payload(tool, args)), /could not check.*no readable content/, `${tool} with a path and no readable content is denied`);
named(verdict(payload("multi_replace_file_content", { TargetFile: target, ReplacementChunks: [] })), /could not check.*ReplacementChunks/, "an empty ReplacementChunks list is denied");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-hook-"));
fs.mkdirSync(path.join(scratch, ".git"));
fs.mkdirSync(path.join(scratch, ".agents", "hooks"), { recursive: true });
fs.copyFileSync(path.join(agentsDir, "hooks", "comment-policy.json"), path.join(scratch, ".agents", "hooks", "comment-policy.json"));
try {
  const code = path.join(scratch, "probe.mjs");
  fs.writeFileSync(code, 'const label = "TOKEN";\nexport const value = TOKEN;\n');
  named(verdict(payload("edit_file", { Path: code, Target: "TOKEN", Replacement: "/* a rationale comment */ 1" })), /comment/i, "a comment edit_file writes at a later occurrence of its Target is denied");
  const appended = path.join(scratch, "appended.mjs");
  fs.writeFileSync(appended, "// a rationale comment\nexport const a = 1;\n");
  assert.equal(normalize(payload("write_file", { Path: appended, Append: true, Content: "x\n" }), "antigravity").files[0].content, "// a rationale comment\nexport const a = 1;\nx\n", "an appending write_file is read as the file it leaves");
  named(verdict(payload("write_file", { Path: appended, Append: true, Content: "// a rationale comment\n" })), /comment/i, "appending a copy of an existing comment is denied");
  assert.equal(normalize(payload("write_file", { Path: path.join(scratch, "new.mjs"), Append: true, Content: "x\n" }), "antigravity").files[0].content, "x\n", "appending to a missing file writes the content alone");
  const linked = path.join(scratch, "linked.mjs");
  fs.writeFileSync(linked, 'export const a = 1;\nexport const u = "https://example.invalid";\n');
  const chained = payload("edit_file", { Path: linked, Edits: [{ Target: "export const a = 1;", Replacement: "// a rationale comment\nexport const a = 1;" }, { Target: "//", Replacement: "/" }] });
  assert.equal(normalize(chained, "antigravity").files[0].content, '// a rationale comment\nexport const a = 1;\nexport const u = "https:/example.invalid";\n', "every Target of an Edits list is found in the file as it was before the call, as the CLI does");
  named(verdict(chained), /comment/i, "a later edit cannot hide a comment an earlier edit writes");
  const held = path.join(scratch, "held.mjs");
  fs.writeFileSync(held, `export const SEP = "${nul}";\n`);
  assert.equal(verdict(payload("write_file", { Path: held, Append: true, Content: "export const b = 2;\n" })), null, "appending plain text to a file that already holds a control byte is permitted");
  assert.equal(verdict(payload("edit_file", { Path: held, Target: "export const SEP", Replacement: "export const SEPARATOR" })), null, "editing such a file without writing a control byte is permitted");
  named(verdict(payload("write_file", { Path: held, Append: true, Content: `export const NUL = "${nul}";\n` })), /control byte/, "appending a control byte is denied");
  if (process.platform === "win32") {
    const link = path.join(scratch, "linked-hooks");
    fs.symlinkSync(path.dirname(pre.script), link, "junction");
    const through = spawnSync(process.execPath, [path.join(link, "pre-tool-use.mjs"), "antigravity"], { cwd: scratch, input: JSON.stringify(shell("npx vitest run")), encoding: "utf8", windowsHide: true });
    assert.match(JSON.parse(through.stdout || "{}").reason ?? "", /vitest|test-suite/i, "the entry runs when started through a directory junction");
    fs.unlinkSync(link);
  }
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }

named(verdict(payload("run_workflow", { Description: "x", Script: "import subprocess" })), /could not check.*run_workflow/, "run_workflow, whose script the hook cannot read, is denied in every session");

named(verdict("{broken"), /could not check.*JSON/i, "a malformed payload is denied with its cause");
named(verdict(""), /could not check.*JSON/i, "an empty payload is denied with its cause");
named(verdict(JSON.stringify([1])), /could not check.*object/i, "a payload that is not an object is denied");
named(verdict({ ...payload("run_command", {}), toolCall: undefined }), /could not check.*toolCall/i, "a missing toolCall is denied with its cause");
named(verdict(payload("run_command", { WaitMsBeforeAsync: 5000 })), /could not check.*CommandLine/i, "a run_command without CommandLine is denied");
named(verdict(payload("run_command", null)), /could not check.*CommandLine/i, "a run_command without args is denied");
for (const tool of Object.keys(fileTools)) named(verdict(payload(tool, { Content: "x" })), /could not check.*path/i, `${tool} without a readable path is denied`);
named(verdict(payload("write_file", { Path: target })), /could not check.*content/i, "a write_file without content is denied");
named(verdict(payload("edit_file", { Path: target, Target: "a" })), /could not check.*Replacement/i, "an edit_file without its replacement is denied");

const thrown = await antigravityAnswer(JSON.stringify(shell("git status")), { policy: () => { throw new Error("policy exploded"); } });
named(JSON.parse(thrown).reason, /could not check.*policy exploded/, "an exception inside the policy is denied with its message");
assert.deepEqual(Object.keys(JSON.parse(thrown)).sort(), ["decision", "reason"]);
assert.equal(await antigravityAnswer(JSON.stringify(shell("git status"))), "", "a permitted call prints nothing");
for (const tool of ["invoke_subagent", "define_subagent", "manage_subagents", "browser_subagent", "swarm", "schedule"]) {
  assert.equal(await antigravityAnswer(JSON.stringify(payload(tool, { Prompt: "x" }))), "", `${tool} is not a shell command or a file write in a writer session`);
  assert.match(JSON.parse(await antigravityAnswer(JSON.stringify(payload(tool, { Prompt: "x" })), { reviewer: true })).reason, /subagent/, `${tool} is denied to a launcher-started reviewer`);
}
if (process.platform === "win32") {
  const missing = spawnSync(pre.hook.command.replace("hooks/pre-tool-use.mjs", "hooks/absent-entry.mjs"), { cwd: agentsDir, shell: true, input: JSON.stringify(shell("git status")), encoding: "utf8", windowsHide: true });
  assert.match(JSON.parse(missing.stdout.trim()).reason, /node could not run/, "under cmd.exe, as the CLI runs hooks, an entry node cannot run is answered with a deny");
}
const unknownOption = spawnSync(process.execPath, [pre.script, "antigravity", "--bogus"], { input: JSON.stringify(shell("git status")), encoding: "utf8", windowsHide: true });
assert.equal(unknownOption.status, 0);
assert.match(JSON.parse(unknownOption.stdout).reason, /unknown hook option/, "an unknown entry option is denied rather than ignored");
assert.throws(() => normalize(shell("git status"), "unknown"), /adapter/);

const commentListingDocs = [
  "skills/references/publishing.md",
  "skills/review-pr/references/adjudication.md",
  "skills/review-pr/references/later-rounds.md",
  "skills/review-pr/references/reviewer-prompt.md",
];
const listingPattern = /gh api repos\/(?:<tickets>|REPO)\/issues\/(?:<T>|T)\/comments --paginate --jq '[^']+'/;
const listingForms = commentListingDocs.map((rel) => {
  const text = fs.readFileSync(path.join(agentsDir, rel), "utf8");
  const match = listingPattern.exec(text);
  assert.ok(match, `${rel} documents the paginated comment-listing command`);
  return match[0].replace("repos/REPO/issues/T/", "repos/<tickets>/issues/<T>/");
});
for (let i = 1; i < listingForms.length; i++) {
  assert.equal(listingForms[i], listingForms[0], `${commentListingDocs[i]} matches ${commentListingDocs[0]}'s comment-listing command`);
}
const concreteListing = listingForms[0].replace("<tickets>", "ImpowerGames/impower-internal").replace("<T>", "3211");
assert.equal(verdict(shell(concreteListing)), null, "the documented comment-listing command is allowed by the Antigravity adapter");

console.log("PASS: Antigravity hooks file, adapter shapes, JSON deny answers and deny on failure");
