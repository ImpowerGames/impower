import { pathToFileURL } from "node:url";
import { baseName, isShellCommandString, programBefore, readCommand } from "./typed-issue-hook.mjs";

const RERUN_TOOL = "node .agents/scripts/rerun-ci.mjs";
const GH_VALUE_FLAGS = new Set(["-R", "--repo", "-j", "--job", "--hostname"]);
const GH_API_VALUE_FLAGS = new Set(["-H", "--header", "-p", "--preview", "-q", "--jq", "-t", "--template", "--cache", "--hostname", "-X", "--method", "--input"]);
const GH_API_FIELD_FLAGS = new Set(["-f", "--raw-field", "-F", "--field"]);
const WEB_REQUEST = new Set(["invoke-restmethod", "irm", "invoke-webrequest", "iwr"]);
const READ_METHODS = new Set(["GET", "HEAD"]);
const CURL_SHORT_VALUE = "AbcCdDeEFHKmoQrtTuUwxXyYzP";
const CURL_LONG_VALUE = new Set(["--header", "--output", "--user", "--user-agent", "--referer", "--write-out", "--config", "--cookie", "--cookie-jar", "--cacert", "--cert", "--key", "--proxy", "--max-time", "--connect-timeout", "--retry", "--range", "--resolve", "--connect-to", "--oauth2-bearer", "--variable", "--expand-url"]);
const CURL_LONG_DATA = /^--(data(-ascii|-raw|-binary|-urlencode)?|form(-string)?|json)$/;
const CURL_SHORT_DATA = new Set(["d", "F"]);

const flagName = (t) => (t.startsWith("--") ? t.split("=")[0].toLowerCase() : t.startsWith("-") && t.length > 1 ? t.slice(0, 2) : null);

function flagValue(args, i) {
  const t = args[i].text;
  const eq = t.indexOf("=");
  if (t.startsWith("--") && eq > 0) return [t.slice(eq + 1), 1];
  if (!t.startsWith("--") && t.length > 2) return [t.slice(2).replace(/^=/, ""), 1];
  return [args[i + 1]?.text ?? "", 2];
}

function parseArgs(args, valueFlags) {
  const flags = [];
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i].text;
    if (t === "--") {
      positional.push(...args.slice(i + 1).map((a) => a.text));
      break;
    }
    const name = flagName(t);
    if (name === null || t === "-") {
      positional.push(t);
      continue;
    }
    if (valueFlags.has(name)) {
      const [value, used] = flagValue(args, i);
      flags.push([name, value]);
      i += used - 1;
    } else flags.push([name, ""]);
  }
  return { flags, positional, values: (...names) => flags.filter(([n]) => names.includes(n)).map(([, v]) => v) };
}

function endpointOf(raw) {
  let path = String(raw ?? "").replace(/^(?:https?:\/\/)?(?:[^@/\s"']*@)?(?:api\.)?github\.com(?::\d+)?\//i, "").replace(/^https?:\/\/[^/]+\//i, "").split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {}
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

const isRerunEndpoint = (raw) => /^repos\/[^/]+\/[^/]+\/actions\/(?:runs|jobs)\/[^/]+\/rerun(?:-[a-z-]+)?$/i.test(endpointOf(raw));

function curlRequest(args) {
  const request = { urls: [], method: null, data: false, get: false, upload: false };
  for (let i = 0; i < args.length; i++) {
    const t = args[i].text;
    const eq = t.startsWith("--") ? t.indexOf("=") : -1;
    const name = eq > 0 ? t.slice(0, eq) : t;
    const value = () => (eq > 0 ? t.slice(eq + 1) : (args[++i]?.text ?? ""));
    if (name === "--request") request.method = value().toUpperCase();
    else if (name === "--url") request.urls.push(value());
    else if (name === "--get") request.get = true;
    else if (name === "--upload-file") {
      value();
      request.upload = true;
    } else if (CURL_LONG_DATA.test(name)) {
      value();
      request.data = true;
    } else if (CURL_LONG_VALUE.has(name) || t.startsWith("--")) {
      if (CURL_LONG_VALUE.has(name)) value();
    } else if (/^-[A-Za-z]+$/.test(t)) {
      for (let c = 1; c < t.length; c++) {
        const letter = t[c];
        if (letter === "G") request.get = true;
        if (!CURL_SHORT_VALUE.includes(letter)) continue;
        const v = c + 1 < t.length ? t.slice(c + 1) : (args[++i]?.text ?? "");
        if (CURL_SHORT_DATA.has(letter)) request.data = true;
        else if (letter === "X") request.method = v.toUpperCase();
        else if (letter === "T") request.upload = true;
        break;
      }
    } else if (!t.startsWith("-")) request.urls.push(t);
  }
  return request;
}

function webRequest(args) {
  const request = { urls: [], method: null, body: false };
  for (let k = 0; k < args.length; k++) {
    const text = args[k].text;
    if (!text.startsWith("-")) {
      request.urls.push(text);
      continue;
    }
    const m = /^-([A-Za-z]+)(?::([\s\S]*))?$/.exec(text);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const attached = m[2];
    const next = () => (attached !== undefined ? attached : (args[++k]?.text ?? ""));
    if ("uri".startsWith(key)) request.urls.push(next());
    else if ("method".startsWith(key) || "custommethod".startsWith(key) || key === "cm") request.method = next().toUpperCase();
    else if ("body".startsWith(key) || "infile".startsWith(key) || "form".startsWith(key)) {
      next();
      request.body = true;
    }
  }
  return request;
}

function rerunReason() {
  return `Direct GitHub Actions reruns (\`gh run rerun\` and \`POST .../actions/{runs,jobs}/.../rerun*\`) are refused so flaky test failures are never erased without a filed Bug. Run \`${RERUN_TOOL} --run <run-id-or-url>\` (or \`${RERUN_TOOL} --run <run-id-or-url> --infra --reason "<pre-Vitest outage>"\` when step conclusions confirm a runner failure before Vitest).`;
}

function matchesRerun(seg, i) {
  const base = baseName(seg[i]);
  const args = seg.slice(i + 1);
  if (base === "gh") {
    const firstPos = args.findIndex((a) => !a.text.startsWith("-"));
    const isApi = firstPos >= 0 && args[firstPos].text.toLowerCase() === "api";
    if (!isApi) {
      const parsed = parseArgs(args, GH_VALUE_FLAGS);
      const [group, action] = parsed.positional.map((p) => p.toLowerCase());
      if (group === "run" && action === "rerun") return rerunReason();
      return null;
    }
    const parsed = parseArgs(args, new Set([...GH_API_VALUE_FLAGS, ...GH_API_FIELD_FLAGS]));
    const endpoint = parsed.positional[1] ?? "";
    const clusteredPost = args.some((a) => /^-[A-Za-z]{2,}/.test(a.text) && /[XfF]/.test(a.text.slice(1)));
    const method = (parsed.values("-X", "--method").at(-1) ?? (parsed.values(...GH_API_FIELD_FLAGS, "--input").length || clusteredPost ? "POST" : "GET")).toUpperCase();
    if (!READ_METHODS.has(method) && isRerunEndpoint(endpoint)) return rerunReason();
    if (args.some((a) => isRerunEndpoint(a.text)) && (!READ_METHODS.has(method) || clusteredPost)) return rerunReason();
    return null;
  }
  if (base === "curl") {
    const req = curlRequest(args);
    const mutating = req.method ? !READ_METHODS.has(req.method) : (req.upload || (req.data && !req.get));
    if (mutating && req.urls.some(isRerunEndpoint)) return rerunReason();
    return null;
  }
  if (WEB_REQUEST.has(base)) {
    const req = webRequest(args);
    const mutating = req.method ? !READ_METHODS.has(req.method) : false;
    if (mutating && req.urls.some(isRerunEndpoint)) return rerunReason();
    return null;
  }
  return null;
}

function decideAt(command, shell, depth) {
  if (typeof command !== "string" || command.length === 0 || depth > 3) return null;
  if (shell !== "powershell" && shell !== "bash") return decideAt(command, "bash", depth) ?? decideAt(command, "powershell", depth);
  const { segments, subs } = readCommand(command, shell);
  for (const sub of subs) {
    const inner = decideAt(sub, shell, depth + 1);
    if (inner) return inner;
  }
  for (const { tokens: seg, positions } of segments) {
    for (let i = 0; i < seg.length; i++) {
      const tok = seg[i];
      if (tok.quoted && isShellCommandString(seg, i, positions)) {
        const program = programBefore(seg, i - 1);
        const innerShell = program >= 0 && /^(pwsh|powershell)$/.test(baseName(seg[program])) ? "powershell" : program >= 0 ? "bash" : shell;
        const inner = decideAt(tok.text, innerShell, depth + 1);
        if (inner) return inner;
      }
      if (!positions.has(i) || !["gh", "curl", "invoke-restmethod", "irm", "invoke-webrequest", "iwr"].includes(baseName(tok))) continue;
      const reason = matchesRerun(seg, i);
      if (reason) return reason;
    }
  }
  return null;
}

export function decide(command, shell) {
  return decideAt(command, shell, 0);
}

export async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const payload = JSON.parse(raw);
  const tool = String(payload?.tool_name ?? "").toLowerCase();
  const command = payload?.tool_input?.command;
  const reason = decide(command, tool === "powershell" ? "powershell" : tool === "bash" ? "bash" : undefined);
  if (reason) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href.toLowerCase() === import.meta.url.toLowerCase()) {
  main().catch((error) => {
    console.error(`ci-rerun hook: ${error?.stack ?? error}`);
    process.exitCode = 2;
  });
}
