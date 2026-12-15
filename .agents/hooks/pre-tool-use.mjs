import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HARNESSES = ["claude", "codex", "antigravity"];
const ANTIGRAVITY_SHELL = "powershell";
const ANTIGRAVITY_SUBAGENT_TOOLS = new Set(["invoke_subagent", "define_subagent", "manage_subagents", "browser_subagent", "swarm", "schedule"]);
const ANTIGRAVITY_UNCHECKED_TOOLS = new Set(["run_workflow"]);
const ANTIGRAVITY_TASK_ACTIONS = new Set(["list", "status", "kill"]);
const ANTIGRAVITY_PATH_KEYS = ["Path", "TargetFile", "AbsolutePath", "NotebookPath", "FilePath", "File"];

function eventCwd(payload) {
  return typeof payload.cwd === "string" && payload.cwd ? payload.cwd : undefined;
}

function patchFiles(command) {
  const files = [];
  let file = null, hunk = null;
  for (const line of command.split(/\r?\n/)) {
    const header = /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/.exec(line);
    if (header) {
      const target = header[2].trimEnd();
      if (header[1] === "Move to") {
        if (file) file.path = target;
        continue;
      }
      hunk = null;
      file = header[1] === "Delete File" ? null : header[1] === "Add File" ? { path: target, added: [] } : { path: target, source: target, hunks: [] };
      if (file) files.push(file);
    } else if (file && hunk && line.trimEnd() === "*** End of File") hunk.eof = true;
    else if (!file || line.startsWith("*** ")) continue;
    else if (file.added) {
      if (line.startsWith("+")) file.added.push(line.slice(1));
    } else if (line.startsWith("@@")) {
      if (!hunk || hunk.lines.length) file.hunks.push((hunk = { anchors: [], lines: [] }));
      const anchor = line.slice(2).trim();
      if (anchor) hunk.anchors.push(anchor);
    } else if (/^[ +-]/.test(line)) {
      if (!hunk) file.hunks.push((hunk = { anchors: [], lines: [] }));
      hunk.lines.push({ op: line[0], text: line.slice(1) });
    }
  }
  return files.map(({ added, ...rest }) => (added ? { ...rest, content: added.length ? added.join("\n") + "\n" : "" } : rest));
}

const stringsIn = (value, skip) =>
  typeof value === "string" ? [value]
  : Array.isArray(value) ? value.flatMap((item) => stringsIn(item, new Set()))
  : value && typeof value === "object" ? Object.entries(value).filter(([key]) => !skip.has(key)).flatMap(([, item]) => stringsIn(item, new Set()))
  : [];

function argText(args, key, tool) {
  if (typeof args?.[key] !== "string") throw new Error(`the ${tool} call has no readable ${key}`);
  return args[key];
}

function currentText(file, cwd) {
  try { return fs.readFileSync(path.resolve(cwd ?? process.cwd(), file), "utf8"); }
  catch (error) { if (error.code === "ENOENT") return ""; throw new Error(`the file the call changes could not be read (${error.message})`); }
}

function replacedTogether(before, edits) {
  const lf = (text) => text.replace(/\r\n/g, "\n");
  const original = lf(before);
  const ranges = [];
  for (const edit of edits) {
    const target = lf(edit.old_string);
    const first = target ? original.indexOf(target) : -1;
    if (first < 0) return null;
    for (let at = first; at >= 0; at = original.indexOf(target, at + target.length)) ranges.push({ at, end: at + target.length, text: lf(edit.new_string) });
  }
  ranges.sort((a, b) => a.at - b.at);
  let after = "", from = 0;
  for (const range of ranges) {
    if (range.at < from) return null;
    after += original.slice(from, range.at) + range.text;
    from = range.end;
  }
  return after + original.slice(from);
}

const replacement = (tool) => (chunk) => ({ old_string: argText(chunk, "TargetContent", tool), new_string: argText(chunk, "ReplacementContent", tool), replace_all: chunk.AllowMultiple === true });
const everyString = (args, tool, pathKey) => {
  const texts = stringsIn(args, new Set([pathKey, "toolSummary"]));
  if (!texts.length) throw new Error(`the ${tool} call has no readable content`);
  return { edits: texts.map((text) => ({ new_string: text })) };
};

const ANTIGRAVITY_FILE_TOOLS = {
  write_file: (args, tool, pathKey, cwd) => {
    const added = argText(args, "Content", tool);
    return { content: (args.Append === true ? currentText(args[pathKey], cwd) : "") + added, added: [added] };
  },
  write_to_file: (args, tool) => ({ content: argText(args, typeof args.CodeContent === "string" ? "CodeContent" : "Content", tool) }),
  edit_file: (args, tool, pathKey, cwd) => {
    if (args.Edits !== undefined && (!Array.isArray(args.Edits) || !args.Edits.length || !args.Edits.every((edit) => edit && typeof edit === "object"))) throw new Error(`the ${tool} call has no readable Edits`);
    const edits = (args.Edits ?? [args]).map((edit) => ({ old_string: argText(edit, "Target", tool), new_string: argText(edit, "Replacement", tool), replace_all: true }));
    const after = replacedTogether(currentText(args[pathKey], cwd), edits);
    return after === null ? { edits } : { content: after, added: edits.map((edit) => edit.new_string) };
  },
  replace_file_content: (args, tool) => ({ edits: [replacement(tool)(args)] }),
  multi_replace_file_content: (args, tool) => {
    if (!Array.isArray(args.ReplacementChunks) || !args.ReplacementChunks.length || !args.ReplacementChunks.every((chunk) => chunk && typeof chunk === "object")) throw new Error(`the ${tool} call has no readable ReplacementChunks`);
    return { edits: args.ReplacementChunks.map(replacement(tool)) };
  },
  sed_file: everyString,
  notebook_edit: everyString,
};

function normalizeAntigravity(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("the tool event is not an object");
  const call = payload.toolCall;
  if (!call || typeof call !== "object" || typeof call.name !== "string") throw new Error("the tool event has no readable toolCall");
  const tool = call.name;
  const args = call.args && typeof call.args === "object" && !Array.isArray(call.args) ? call.args : {};
  const cwd = eventCwd(payload);
  if (ANTIGRAVITY_UNCHECKED_TOOLS.has(tool)) throw new Error(`${tool} runs a script the hook cannot read; run its commands through run_command`);
  if (tool === "manage_task" && (!ANTIGRAVITY_TASK_ACTIONS.has(args.Action) || args.Input !== undefined)) throw new Error(`manage_task may only list, check or kill a task (found Action ${JSON.stringify(args.Action)}${args.Input !== undefined ? " with Input" : ""}); input to a running task is not checked against the shell policy, so run the command through run_command`);
  if (tool === "run_command") return { kind: "shell", command: argText(args, "CommandLine", tool), shell: ANTIGRAVITY_SHELL, cwd };
  const read = ANTIGRAVITY_FILE_TOOLS[tool];
  if (!read) return { kind: ANTIGRAVITY_SUBAGENT_TOOLS.has(tool) ? "subagent" : "other", tool };
  const pathKey = ANTIGRAVITY_PATH_KEYS.find((key) => typeof args[key] === "string" && args[key]);
  if (!pathKey) throw new Error(`the ${tool} call has no readable path (${ANTIGRAVITY_PATH_KEYS.join(", ")})`);
  const { added, ...fields } = read(args, tool, pathKey, cwd);
  const file = { path: args[pathKey], ...fields };
  const contents = added ?? (typeof file.content === "string" ? [file.content] : file.edits.map((edit) => edit.new_string));
  return { kind: "edit", paths: [file.path], contents, files: [file], cwd };
}

export function normalize(payload, harness) {
  if (!HARNESSES.includes(harness)) throw new Error(`Supply the hook adapter: ${HARNESSES.join(", ")}`);
  if (harness === "antigravity") return normalizeAntigravity(payload);
  if (!payload || typeof payload !== "object") throw new Error("Expected a tool event object");
  const tool = String(payload.tool_name ?? "").toLowerCase();
  const input = payload.tool_input;
  if (tool === "apply_patch") {
    if (typeof input?.command !== "string") throw new Error("Patch event is missing command text");
    const paths = [...input.command.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)\r?$/gm)].map((m) => m[1].trimEnd());
    const contents = input.command.split(/\r?\n/).filter((line) => line.startsWith("+")).map((line) => line.slice(1));
    return { kind: "edit", paths, contents, files: patchFiles(input.command), cwd: eventCwd(payload) };
  }
  if (tool === "write" || tool === "edit" || tool === "multiedit") {
    if (typeof input?.file_path !== "string") throw new Error("Edit event is missing file_path");
    const contents = [input.content, input.new_string, ...(Array.isArray(input.edits) ? input.edits.map((e) => e?.new_string) : [])];
    const file = typeof input.content === "string" ? { path: input.file_path, content: input.content } : { path: input.file_path, edits: Array.isArray(input.edits) ? input.edits : [input] };
    return { kind: "edit", paths: [input.file_path], contents, files: [file], cwd: eventCwd(payload) };
  }
  if (tool === "bash" || tool === "powershell") {
    if (typeof input?.command !== "string") throw new Error("Shell event is missing command text");
    return { kind: "shell", command: input.command, shell: harness === "claude" ? tool : undefined, cwd: eventCwd(payload) };
  }
  return { kind: "other" };
}

const SUBAGENT_REASON = "A launcher-started reviewer runs alone: subagent, swarm and schedule tools are refused for it, so do the work in this session.";
const refusal = (reason) => JSON.stringify({ decision: "deny", reason });
const unchecked = (error) => refusal(`Repository hook could not check this operation, so it is refused: ${error?.message ?? error}`);

async function antigravityPolicy() {
  const [{ decide }, { gate, antigravityEvent }, { ruleReason }] = await Promise.all([import("./policy.mjs"), import("./session-title.mjs"), import("./doubled-backslash-hook.mjs")]);
  return { decide, gate, antigravityEvent, ruleReason };
}

export async function antigravityAnswer(raw, { policy, reviewer = false } = {}) {
  try {
    let payload;
    try { payload = JSON.parse(raw); } catch (error) { throw new Error(`the tool event is not JSON (${error.message})`); }
    const request = normalize(payload, "antigravity");
    if (reviewer && request.kind === "subagent") return refusal(SUBAGENT_REASON);
    const { decide, gate, antigravityEvent, ruleReason } = await antigravityPolicy();
    const reason = (policy ?? decide)(request) ?? (request.kind === "shell" ? ruleReason(request.command) : null) ?? (reviewer ? null : gate(antigravityEvent(payload), "antigravity"));
    return reason ? refusal(reason) : "";
  } catch (error) {
    return unchecked(error);
  }
}

async function readInput() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  return raw;
}

export async function main(harness = process.argv[2], options = process.argv.slice(3)) {
  if (harness === "antigravity") {
    const unknown = options.filter((option) => option !== "--reviewer");
    if (unknown.length) { process.stdout.write(unchecked(new Error(`unknown hook option ${unknown.join(" ")}`))); return; }
    let raw;
    try { raw = await readInput(); } catch (error) { process.stdout.write(unchecked(new Error(`the tool event could not be read (${error.message})`))); return; }
    process.stdout.write(await antigravityAnswer(raw, { reviewer: options.includes("--reviewer") }));
    return;
  }
  const [{ decide }, { gate }] = await Promise.all([import("./policy.mjs"), import("./session-title.mjs")]);
  const payload = JSON.parse(await readInput());
  const reason = decide(normalize(payload, harness)) ?? gate(payload, harness);
  if (reason) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
}

const entryPath = (file) => { try { return fs.realpathSync(file).toLowerCase(); } catch { return null; } };
if (process.argv[1] && entryPath(process.argv[1]) === entryPath(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    if (process.argv[2] === "antigravity") process.stdout.write(unchecked(error));
    else { console.error(`Repository hook could not check this operation: ${error.message}`); process.exitCode = 2; }
  });
}
