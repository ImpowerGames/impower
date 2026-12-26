import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const FABLE = /fable/i;
const UNNAMED = "names no model, so from a Fable session it would run on Fable by default";
const FORK = "forks a Fable session, and a fork always keeps its model, so it would run on Fable by default. Start a fresh subagent or session instead";
const RULE = "Name the model of every launch (Opus, Sonnet or Haiku), and name Fable only when the user asked for it.";

function pinnedModel(type, projectDir) {
  if (typeof type !== "string" || !/^[\w.-]+$/.test(type)) return null;
  try {
    const text = fs.readFileSync(path.join(projectDir, ".claude", "agents", `${type}.md`), "utf8");
    return text.match(/^---[\s\S]*?^model:\s*(\S+)/m)?.[1] ?? null;
  } catch { return null; }
}

export function launcherModel(transcriptPath) {
  try {
    const lines = fs.readFileSync(transcriptPath, "utf8").trimEnd().split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const model = lines[i].match(/"model":"([^"]+)"/)?.[1];
      if (model) return model;
    }
  } catch {}
  return null;
}

export function decide(payload, { projectDir = process.env.CLAUDE_PROJECT_DIR ?? ".", parentModel } = {}) {
  const tool = payload?.tool_name ?? "";
  const input = payload?.tool_input ?? {};
  const parentIsFable = () => FABLE.test(parentModel ?? launcherModel(payload?.transcript_path) ?? "");
  if (tool === "Agent" || tool === "Task") {
    if (input.subagent_type === "fork" && parentIsFable()) return FORK;
    if (input.model) return null;
    const pinned = pinnedModel(input.subagent_type, projectDir);
    return pinned && pinned !== "inherit" ? null : UNNAMED;
  }
  if (/hand_off_to_session$/.test(tool)) return parentIsFable() ? FORK : null;
  if (/start_session$/.test(tool)) {
    if (input.initiation === "offer") return null;
    if (input.proposal_id && !input.prompt) return null;
    if (input.context === "fork") return parentIsFable() ? FORK : null;
    return input.model ? null : UNNAMED;
  }
  if (tool === "Workflow") {
    const script = input.script ?? (input.scriptPath ? (() => { try { return fs.readFileSync(input.scriptPath, "utf8"); } catch { return ""; } })() : "");
    const agents = (script.match(/\bagent\s*\(/g) ?? []).length;
    const models = (script.match(/\bmodel\s*:/g) ?? []).length;
    if ((agents > models || /fork/.test(script)) && parentIsFable()) return "has a workflow agent that names no model, or forks, so it would run on Fable by default. Pass a model on every agent() call";
  }
  return null;
}

export async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const reason = decide(JSON.parse(raw || "{}"));
  if (reason) {
    process.stderr.write(`no-fable hook: this launch ${reason}. ${RULE}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href.toLowerCase() === import.meta.url.toLowerCase()) {
  main().catch((error) => { console.error(error); process.exitCode = 2; });
}
