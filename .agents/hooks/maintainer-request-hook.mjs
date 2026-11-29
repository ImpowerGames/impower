import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readRepos, ticketsRepo } from "../repos.mjs";
import { RequestIndexUnreadable, isAnswered, openRequestIndex } from "../skills/ask-maintainer/request-index.mjs";
import { baseName, isShellCommandString, programBefore, readCommand } from "./typed-issue-hook.mjs";

const TOOL = "node .agents/skills/ask-maintainer/maintainer-request.mjs";
const MUTATING_ISSUE_ACTIONS = new Set(["comment", "edit", "close", "reopen", "delete", "lock", "unlock", "pin", "unpin", "transfer"]);
const PUBLISHING = { issue: new Set(["create", "new", "comment", "edit", "close", "reopen"]), pr: new Set(["create", "new", "comment", "edit", "review", "close", "merge", "reopen"]) };
const TEXT_FLAGS = new Set(["-b", "--body", "-t", "--title", "-c", "--comment", "--subject"]);
const FILE_FLAGS = new Set(["-F", "--body-file"]);
const GH_VALUE_FLAGS = new Set([
  "-R", "--repo", "-b", "--body", "-F", "--body-file", "-t", "--title", "-c", "--comment", "-r", "--reason", "-l", "--label", "-a", "--assignee",
  "-m", "--milestone", "-p", "--project", "-T", "--template", "-B", "--base", "-H", "--head", "--subject", "--add-label", "--remove-label",
  "--add-assignee", "--remove-assignee", "--add-project", "--remove-project", "--add-reviewer", "--remove-reviewer", "--duplicate-of", "--hostname",
  "--match-head-commit", "--recover", "--type", "--author-email", "-q", "--jq", "--json",
]);
const GH_API_VALUE_FLAGS = new Set(["-H", "--header", "-p", "--preview", "-q", "--jq", "-t", "--template", "--cache", "--hostname", "-X", "--method", "--input"]);
const GH_API_FIELD_FLAGS = new Set(["-f", "--raw-field", "-F", "--field"]);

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

function ghParse(args) {
  const group = args.findIndex((a) => !a.text.startsWith("-"));
  const api = group >= 0 && args[group].text.toLowerCase() === "api";
  return parseArgs(args, api ? new Set([...GH_API_VALUE_FLAGS, ...GH_API_FIELD_FLAGS]) : GH_VALUE_FLAGS);
}

function normalizeRepo(value) {
  const v = value.trim().replace(/^=/, "").replace(/\/+$/, "").replace(/\.git$/i, "").toLowerCase();
  return /(?:^|[/:])([^/:]+\/[^/:]+)$/.exec(v)?.[1] ?? v;
}

const sameRepo = (a, b) => typeof a === "string" && typeof b === "string" && normalizeRepo(a) === normalizeRepo(b);

function requestNumber(selector, repo) {
  if (/^#?[1-9]\d*$/.test(selector ?? "")) return { number: Number(selector.replace(/^#/, "")), repo: null };
  const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+\/[^/\s]+)\/issues\/([1-9]\d*)(?:[/?#].*)?$/i.exec(selector ?? "");
  return url ? { number: Number(url[2]), repo: url[1] } : null;
}

function envRepo(seg, at) {
  for (let k = at - 1; k >= 0; k--) {
    const m = /^GH_REPO=(.*)$/s.exec(seg[k].text);
    if (m) return m[1];
  }
  return null;
}

function endpointOf(raw) {
  let path = raw.replace(/^(?:https?:\/\/)?(?:[^@/\s"']*@)?(?:api\.)?github\.com(?::\d+)?\//i, "").replace(/^https?:\/\/[^/]+\//i, "").split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
  }
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

const noncanonical = (raw) => {
  const path = raw.replace(/^(?:https?:\/\/)?[^/]*/, "").split(/[?#]/)[0];
  return /%|\/\/|(^|\/)\.\.?(\/|$)/.test(path);
};
const endpointRepo = (raw) => /^repos\/([^/]+\/[^/]+)(?:\/|$)/i.exec(endpointOf(raw))?.[1] ?? null;
const githubUrl = (value) => /^(?:https?:\/\/)?(?:[^@/\s"']*@)?(?:api\.github\.com|(?:www\.)?github\.com)(?::\d+)?\//i.test(value ?? "");

function apiTarget(raw, repo) {
  const m = /^repos\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)(?:\/|$)/i.exec(endpointOf(raw));
  return m && sameRepo(m[1], repo) ? Number(m[2]) : null;
}

function commentTarget(raw, repo) {
  const m = /^repos\/([^/]+\/[^/]+)\/issues\/comments\/([1-9]\d*)(?:\/|$)/i.exec(endpointOf(raw));
  return m && sameRepo(m[1], repo) ? Number(m[2]) : null;
}

function touches(seg, i, repo) {
  const base = baseName(seg[i]);
  const args = seg.slice(i + 1);
  if (base === "gh") {
    const parsed = ghParse(args);
    const [group, action, ...selectors] = parsed.positional.map((p, k) => (k < 2 ? p.toLowerCase() : p));
    if (group === "issue" && MUTATING_ISSUE_ACTIONS.has(action)) {
      const named = parsed.values("-R", "--repo").at(-1) ?? envRepo(seg, i);
      const targets = selectors.map((selector) => requestNumber(selector, repo)).filter((target) => target && sameRepo(target.repo ?? named, repo));
      return targets.length ? { numbers: targets.map((target) => target.number), action } : null;
    }
    if (group === "api") {
      const endpoint = parsed.positional[1] ?? "";
      const method = (parsed.values("-X", "--method").at(-1) ?? (parsed.values(...GH_API_FIELD_FLAGS, "--input").length ? "POST" : "GET")).toUpperCase();
      if (method === "GET" || method === "HEAD") return null;
      const comment = commentTarget(endpoint, repo);
      if (comment !== null) return { numbers: [], comment, action: "comment-id" };
      const number = apiTarget(endpoint, repo);
      return number === null ? null : { numbers: [number], action: "api" };
    }
    return null;
  }
  const request = base === "curl" ? curlRequest(args) : WEB_REQUEST.has(base) ? webRequest(args) : null;
  if (!request || !changes(request)) return null;
  const urls = request.urls.filter(githubUrl);
  const comment = urls.map((url) => commentTarget(url, repo)).find((n) => n !== null);
  if (comment !== undefined) return { numbers: [], comment, action: "comment-id" };
  const numbers = urls.map((url) => apiTarget(url, repo)).filter((n) => n !== null);
  return numbers.length ? { numbers, action: "api" } : null;
}

function commentReason(comment, repo) {
  return `This command changes ${repo} issue comment ${comment} by its comment id. Use \`node .agents/skills/review-pr/edit-comment.mjs <issue> ${comment} <body-file>\` to check the issue and edit that exact comment. On a maintainer request, use the ask-maintainer tool (\`${TOOL} revise|withdraw <N>\`).`;
}

const WEB_REQUEST = new Set(["invoke-restmethod", "irm", "invoke-webrequest", "iwr"]);
const CURL_SHORT_VALUE = "AbcCdDeEFHKmoQrtTuUwxXyYzP";
const CURL_LONG_VALUE = new Set(["--header", "--output", "--user", "--user-agent", "--referer", "--write-out", "--config", "--cookie", "--cookie-jar", "--cacert", "--cert", "--key", "--proxy", "--max-time", "--connect-timeout", "--retry", "--range", "--resolve", "--connect-to", "--oauth2-bearer", "--variable", "--expand-url"]);
const CURL_LONG_DATA = /^--(data(-ascii|-raw|-binary|-urlencode)?|form(-string)?|json)$/;
const CURL_SHORT_DATA = { d: "data", F: "form" };

function curlRequest(args) {
  const request = { urls: [], method: null, data: [], get: false, upload: false };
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
    } else if (CURL_LONG_DATA.test(name)) request.data.push({ kind: name === "--json" ? "json" : name.startsWith("--form") ? "form" : name === "--data-raw" ? "raw" : "data", value: value() });
    else if (CURL_LONG_VALUE.has(name) || t.startsWith("--")) {
      if (CURL_LONG_VALUE.has(name)) value();
    } else if (/^-[A-Za-z]$/.test(t)) {
      const letter = t[1];
      if (letter === "G") request.get = true;
      if (!CURL_SHORT_VALUE.includes(letter)) continue;
      const v = args[++i]?.text ?? "";
      if (CURL_SHORT_DATA[letter]) request.data.push({ kind: CURL_SHORT_DATA[letter], value: v });
      else if (letter === "X") request.method = v.toUpperCase();
      else if (letter === "T") request.upload = true;
    } else if (!t.startsWith("-")) request.urls.push(t);
  }
  return request;
}

const WEB_NAMED = { "-uri": "uri", "-method": "method", "-custommethod": "method", "-body": "body", "-infile": "infile" };

function webRequest(args) {
  const request = { urls: [], method: null, data: [], files: [], get: false, upload: false, unread: false, defaultMethod: "GET" };
  for (let k = 0; k < args.length; k++) {
    const text = args[k].text;
    if (!text.startsWith("-")) {
      request.urls.push(text);
      continue;
    }
    const name = WEB_NAMED[text.toLowerCase()];
    if (!name) continue;
    const token = args[++k];
    if (name === "uri") request.urls.push(token?.text ?? "");
    else if (name === "method") request.method = (token?.text ?? "").toUpperCase();
    else if (name === "body") {
      if (token?.quoted && !/^\$/.test(token.text)) request.data.push(token.text);
      else request.unread = true;
      request.body = true;
    } else {
      if (token && !/^\$/.test(token.text)) request.files.push(token.text);
      else request.unread = true;
      request.body = true;
    }
  }
  return request;
}

const GH_CHANGING = {
  issue: new Set([...MUTATING_ISSUE_ACTIONS, "create", "new", "develop"]),
  pr: new Set(["create", "new", "comment", "edit", "review", "close", "merge", "reopen", "ready", "lock", "unlock"]),
};
const WEB_CHANGING_PARAMETERS = ["method", "custommethod", "body", "infile", "form"];
const shortCluster = (token) => /^-[A-Za-z]./.test(token.text);
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function unmodelled(seg, i, repo) {
  const base = baseName(seg[i]);
  const args = seg.slice(i + 1);
  const slug = repo.split("/").map(escapeRegExp).join("/");
  const plain = (why, example) => `This command changes or publishes to ${repo} in a form the maintainer request guard does not model: ${why}. Only plain forms are accepted there, so the guard can tell what the command sends. Use the plain form, for example: ${example}`;
  if (base === "gh") {
    const named = new RegExp(`(?:^|^-[A-Za-z]+|[^\\w.-])${slug}(?:\\.git)?(?:$|[/#?])`, "i");
    if (!args.some((a) => !/\s/.test(a.text) && (named.test(a.text) || sameRepo(endpointRepo(a.text), repo))) && !sameRepo(envRepo(seg, i), repo)) return null;
    const at = args.findIndex((a) => ["issue", "pr", "api"].includes(a.text.toLowerCase()));
    if (at < 0) return null;
    const group = args[at].text.toLowerCase();
    const cluster = args.find(shortCluster);
    if (group === "api") {
      const scanned = scanOptions(args.slice(at + 1), GH_API_OPTIONS);
      const methods = scanned.values("-X", "--method");
      const sends = scanned.has("-f", "-F", "--field", "--raw-field", "--input");
      const example = `gh api -X PATCH repos/${repo}/issues/<N> -f state=closed`;
      const maybe = scanned.clusters.find((t) => /[XfF]/.test(t.slice(1)));
      if (maybe) return plain(`\`${maybe}\` runs short options together or attaches a value to a short option; give each flag and its value separately`, example);
      if (!(methods.some((m) => !READ_METHODS.has(m.toUpperCase())) || (!methods.length && sends))) return null;
      const odd = scanned.positional.find(noncanonical);
      if (odd) return plain(`\`${odd}\` has dot segments, doubled slashes or percent-encoding in its path; give the canonical endpoint`, example);
      return refusedForm(scanned, methods, plain, example, "-X or --method");
    }
    const action = args.slice(at + 1).find((a) => !a.text.startsWith("-"))?.text.toLowerCase();
    if (!GH_CHANGING[group].has(action) || !cluster) return null;
    return plain(`\`${cluster.text}\` runs short options together or attaches a value to a short option; give each flag and its value separately`, `gh ${group} ${action} <N> -R ${repo} --body-file <file>`);
  }
  if (base !== "curl" && !WEB_REQUEST.has(base)) return null;
  const addressed = new RegExp(`github\\.com/(?:repos/)?${slug}(?:$|[/#?])`, "i");
  if (!args.some((a) => addressed.test(a.text) || (githubUrl(a.text.replace(/^-\w+:/, "")) && sameRepo(endpointRepo(a.text.replace(/^-\w+:/, "")), repo)))) return null;
  const crooked = args.map((a) => a.text.replace(/^(-\w+:|--url=)/i, "")).find((t) => githubUrl(t) && noncanonical(t));
  if (base === "curl") {
    const scanned = scanOptions(args, CURL_OPTIONS);
    const example = `curl -X POST https://api.github.com/repos/${repo}/issues/<N>/comments -H "Authorization: Bearer <token>" --data @body.json`;
    const risky = scanned.unknown.find((t) => CURL_RISKY.test(t)) ?? scanned.clusters.find((t) => /[XdFTK]/.test(t.slice(1)));
    if (risky) return plain(`\`${risky}\` can set the request's method, body or destination in a way the guard does not read; send the body with --data or --json and the method with -X`, example);
    const methods = scanned.values("-X", "--request");
    const sends = scanned.has("-d", "--data", "--data-raw", "--data-binary", "--data-ascii", "--data-urlencode", "--json");
    if (!(methods.some((m) => !READ_METHODS.has(m.toUpperCase())) || (!methods.length && sends && !scanned.has("-G", "--get")))) return null;
    const urls = [...scanned.positional, ...scanned.values("--url")];
    if (urls.length > 1) return plain("it names more than one URL, which curl sends as several transfers; make one curl call per request", example);
    if (crooked) return plain(`\`${crooked}\` has dot segments, doubled slashes or percent-encoding in its path; give the canonical URL`, example);
    return refusedForm(scanned, methods, plain, example, "-X or --request");
  }
  const parameters = args.map((a, k) => [a.text, /^-([A-Za-z]+)(:[\s\S]*)?$/.exec(a.text), args[k + 1]?.text ?? ""]).filter(([, m]) => m);
  const example = `Invoke-RestMethod -Uri https://api.github.com/repos/${repo}/issues/<N>/comments -Method Post -Body <json>`;
  const form = parameters.find(([, m]) => m[1].length >= 2 && "form".startsWith(m[1].toLowerCase()));
  if (form) return plain(`\`${form[0]}\` sends a multipart form the guard does not read; send a JSON -Body or -InFile`, example);
  const changingName = (name) => name === "cm" || WEB_CHANGING_PARAMETERS.some((full) => full.startsWith(name));
  const ambiguous = parameters.find(([, m]) => changingName(m[1].toLowerCase()) && (m[2] !== undefined || !WEB_OPTIONS.has(m[1].toLowerCase())));
  if (ambiguous) return plain(`\`${ambiguous[0]}\` is ${ambiguous[1][2] !== undefined ? "a parameter with its value attached by a colon" : "not a full parameter name"}; give each parameter by its full name with its value separately`, example);
  const methods = parameters.filter(([, m]) => ["method", "custommethod"].includes(m[1].toLowerCase())).map(([, , value]) => value);
  if (!methods.some((m) => !READ_METHODS.has(m.toUpperCase()))) return null;
  const odd = parameters.find(([, m]) => m[2] !== undefined || !WEB_OPTIONS.has(m[1].toLowerCase()));
  if (odd) return plain(`\`${odd[0]}\` is not among the parameters the guard reads on a changing request, by full name with a separate value; use -Uri, -Method, -Body or -InFile, -Headers and -ContentType`, example);
  if (methods.length > 1) return plain("it names the method more than once; give one -Method or -CustomMethod", example);
  if (crooked) return plain(`\`${crooked}\` has dot segments, doubled slashes or percent-encoding in its path; give the canonical URL`, example);
  return null;
}

const READ_METHODS = new Set(["GET", "HEAD"]);
const GH_API_OPTIONS = { values: new Set(["-X", "--method", "-f", "-F", "--field", "--raw-field", "--input", "-H", "--header", "-q", "--jq", "-t", "--template", "-p", "--preview", "--cache", "--hostname"]), flags: new Set(["-i", "--include", "--paginate", "--slurp", "--silent", "--verbose"]) };
const CURL_OPTIONS = {
  values: new Set(["-X", "--request", "-H", "--header", "-d", "--data", "--data-raw", "--data-binary", "--data-ascii", "--data-urlencode", "--json", "--url", "-o", "--output", "-w", "--write-out", "-m", "--max-time", "--retry", "--connect-timeout", "-A", "--user-agent", "-u", "--user", "--oauth2-bearer"]),
  flags: new Set(["-s", "--silent", "-S", "--show-error", "-f", "--fail", "--fail-with-body", "-i", "--include", "-v", "--verbose", "--compressed", "-G", "--get"]),
};
const CURL_RISKY = /^(-K|--config|--request-target|-T|--upload-file|-F|--form|--form-string|--next|-:|--variable|--expand-[\w-]+|--url-query|--globoff|-g|-x|--proxy)(=|$)/;
const WEB_OPTIONS = new Set(["uri", "method", "custommethod", "body", "infile", "headers", "contenttype", "authentication", "token", "usebasicparsing", "erroraction", "statuscodevariable", "responseheadersvariable", "skiphttperrorcheck", "timeoutsec", "useragent", "outfile", "passthru"]);

function scanOptions(args, spec) {
  const options = [];
  const unknown = [];
  const clusters = [];
  const positional = [];
  for (let k = 0; k < args.length; k++) {
    const text = args[k].text;
    if (text === "--") {
      positional.push(...args.slice(k + 1).map((a) => a.text));
      break;
    }
    if (!text.startsWith("-") || text === "-") {
      positional.push(text);
      continue;
    }
    const eq = text.startsWith("--") ? text.indexOf("=") : -1;
    const name = eq > 0 ? text.slice(0, eq) : text;
    if (spec.values.has(name)) options.push([name, eq > 0 ? text.slice(eq + 1) : (args[++k]?.text ?? "")]);
    else if (spec.flags.has(name) && eq < 0) options.push([name, ""]);
    else if (/^-[A-Za-z]./.test(text)) clusters.push(text);
    else unknown.push(text);
  }
  return { options, unknown, clusters, positional, values: (...names) => options.filter(([n]) => names.includes(n)).map(([, v]) => v), has: (...names) => options.some(([n]) => names.includes(n)) };
}

function refusedForm(scanned, methods, plain, example, methodFlag) {
  const cluster = scanned.clusters[0];
  if (cluster) return plain(`\`${cluster}\` runs short options together or attaches a value to a short option; give each flag and its value separately`, example);
  const odd = scanned.unknown[0];
  if (odd) return plain(`\`${odd}\` is not among the options the guard reads on a changing request`, example);
  if (methods.length > 1) return plain(`it names the method more than once; give one ${methodFlag}`, example);
  return null;
}

function changes(request) {
  if (request.method) return !["GET", "HEAD"].includes(request.method);
  if (request.defaultMethod === "GET") return false;
  return request.upload || ((request.data.length > 0 || Boolean(request.body)) && !request.get);
}

function indexFailure(problem) {
  return `The maintainer request guard cannot check this command because ${problem}. Run \`${TOOL} list\` to build the index from GitHub, then run the command again.`;
}

const NEXT_STEP = {
  comment: `To answer the maintainer's question on it, revise the request: \`${TOOL} revise <N> <request.json> <what-changed.md>\`.`,
  edit: `To change it, revise the request: \`${TOOL} revise <N> <request.json> <what-changed.md>\`.`,
  close: `When nothing waits on it any more, withdraw it: \`${TOOL} withdraw <N> <reason>\`. Its answer is the maintainer's close, never yours.`,
  reopen: `\`${TOOL} revise <N> <request.json> <what-changed.md>\` reopens a request whose answer is unclear.`,
};

function touchReason({ number, action }, repo) {
  const next = (NEXT_STEP[action] ?? `Use the tool's commands: \`${TOOL} read|record|revise|withdraw|wait <N>\`.`).replaceAll("<N>", String(number));
  return `${repo}#${number} is a maintainer request, and only the ask-maintainer tool comments on, edits, closes or reopens one: an agent posts with the maintainer's login, so a direct comment or close would read as the maintainer's own answer. ${next} Read the answer with \`${TOOL} read ${number}\` and record it with \`${TOOL} record ${number}\`.`;
}

function localPath(file) {
  if (file === "~" || file.startsWith("~/")) return path.join(os.homedir(), file.slice(1));
  const msys = process.platform === "win32" ? /^\/([a-zA-Z])(\/.*|)$/.exec(file) : null;
  return msys ? `${msys[1]}:${msys[2] || "/"}` : file;
}

function readBodyFiles(file, cwds) {
  const local = localPath(file);
  const places = path.isAbsolute(local) ? [path.resolve(local)] : cwds.filter((cwd) => cwd !== null).map((cwd) => path.resolve(cwd, local));
  const texts = [];
  for (const place of new Set(places)) {
    try {
      texts.push(readFileSync(place, "utf8"));
    } catch {
    }
  }
  return texts;
}

const CHANGES_DIRECTORY = new Set(["cd", "chdir", "set-location", "sl"]);
const PUSHES_DIRECTORY = new Set(["pushd", "push-location"]);
const POPS_DIRECTORY = new Set(["popd", "pop-location"]);

function moveTo(cwd, args) {
  const rest = args.filter((a) => !/^-(?:LiteralPath|Path)$/i.test(a.text) && a.text !== "--");
  const target = rest[0]?.text;
  if (rest.length !== 1 || !target || target === "-" || /^[+-]\d+$/.test(target) || /[$`*?]/.test(target)) return null;
  const local = localPath(target);
  if (path.isAbsolute(local)) return path.resolve(local);
  return cwd === null ? null : path.resolve(cwd, local);
}

const union = (...lists) => [...new Set(lists.flat())];

function nextDirectory(seg, positions, place) {
  const at = [...positions].find((k) => k < seg.length && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[k].text));
  const name = at === undefined ? null : baseName(seg[at]);
  const args = at === undefined ? [] : seg.slice(at + 1);
  const moved = () => union(place.cwds, place.cwds.map((cwd) => moveTo(cwd, args)));
  if (CHANGES_DIRECTORY.has(name)) return { cwds: moved(), stack: place.stack };
  if (PUSHES_DIRECTORY.has(name)) return { cwds: moved(), stack: [...place.stack, place.cwds] };
  if (POPS_DIRECTORY.has(name)) return args.length || !place.stack.length ? { cwds: union(place.cwds, [null]), stack: [] } : { cwds: union(place.cwds, place.stack.at(-1)), stack: place.stack.slice(0, -1) };
  return place;
}

function transportValues(text) {
  const trimmed = text.trim();
  try {
    const data = JSON.parse(trimmed);
    if (data && typeof data === "object" && !Array.isArray(data)) return { texts: ["body", "title"].map((key) => data[key]).filter((value) => typeof value === "string"), raw: [] };
  } catch {
  }
  if (/^[\w.[\]-]+=[^&]*(?:&[\w.[\]-]+=[^&]*)*$/.test(trimmed)) {
    const form = new URLSearchParams(trimmed);
    return { texts: ["body", "title"].flatMap((key) => form.getAll(key)), raw: [] };
  }
  return { texts: [], raw: [text] };
}

function oneRepo(urls) {
  const repos = [...new Set(urls.map(endpointRepo).filter(Boolean).map(normalizeRepo))];
  return repos.length === 1 && urls.every((url) => endpointRepo(url)) ? repos[0] : null;
}

function publishedText(seg, i, command, cwds) {
  const base = baseName(seg[i]);
  const args = seg.slice(i + 1);
  if (base === "curl" || WEB_REQUEST.has(base)) {
    const requests = [base === "curl" ? curlRequest(args) : webRequest(args)];
    return requests
      .map((request) => ({ ...request, urls: request.urls.filter(githubUrl) }))
      .filter((request) => request.urls.length && changes(request))
      .map((request) => {
        const texts = [];
        const raw = [];
        let whole = request.unread === true;
        const scan = (payload) => {
          const values = transportValues(payload);
          texts.push(...values.texts);
          raw.push(...values.raw);
        };
        const entries = request.data.map((entry) => (typeof entry === "string" ? { kind: "body", value: entry } : entry));
        const isFile = (entry) => base === "curl" && entry.kind !== "raw" && entry.kind !== "form" && entry.value.startsWith("@");
        if (entries.some((entry) => isFile(entry) && entry.value === "@-")) whole = true;
        const places = entries.some((entry) => isFile(entry) && entry.value !== "@-") ? cwds : [null];
        let assembled = false;
        for (const cwd of places) {
          const resolved = entries.map((entry) => (!isFile(entry) ? entry.value : entry.value === "@-" ? "" : (readBodyFiles(entry.value.slice(1), [cwd])[0] ?? null)));
          if (resolved.some((value) => value === null)) continue;
          assembled = true;
          const json = [];
          const data = [];
          entries.forEach((entry, k) => {
            if (entry.kind === "json") json.push(resolved[k]);
            else if (entry.kind === "data" || entry.kind === "raw") data.push(resolved[k]);
            else scan(resolved[k]);
          });
          if (json.length) scan(json.join(""));
          if (data.length) scan(data.join("&"));
        }
        if (!assembled) whole = true;
        for (const name of request.files ?? []) {
          const found = readBodyFiles(name, cwds);
          if (!found.length) whole = true;
          found.forEach(scan);
        }
        return { texts, raw: [...raw, ...(whole ? [command] : [])], destination: oneRepo(request.urls) };
      });
  }
  const texts = [];
  const raw = [];
  let whole = false;
  let destination = null;
  const file = (name, decode) => {
    if (name === "-" || name === "@-" || name === "") {
      whole = true;
      return;
    }
    const found = readBodyFiles(name.replace(/^@/, ""), cwds);
    if (!found.length) whole = true;
    for (const text of found) {
      if (!decode) texts.push(text);
      else {
        const values = transportValues(text);
        texts.push(...values.texts);
        raw.push(...values.raw);
      }
    }
  };
  if (base === "gh") {
    const parsed = ghParse(args);
    const [group, action, selector] = parsed.positional.map((p, k) => (k < 2 ? p.toLowerCase() : p));
    if (PUBLISHING[group]?.has(action)) {
      const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+\/[^/\s]+)\/(?:issues|pull)\/\d+/i.exec(selector ?? "");
      destination = url?.[1] ?? parsed.values("-R", "--repo").at(-1) ?? envRepo(seg, i);
      texts.push(...parsed.values(...TEXT_FLAGS));
      for (const name of parsed.values(...FILE_FLAGS)) file(name, false);
    } else if (group === "api") {
      const methods = parsed.values("-X", "--method");
      if (methods.length && methods.every((m) => READ_METHODS.has(m.toUpperCase()))) return [];
      destination = endpointRepo(parsed.positional[1] ?? "");
      const input = parsed.values("--input").length > 0;
      for (const [name, value] of parsed.flags) {
        if (GH_API_FIELD_FLAGS.has(name) && !input) {
          const m = /^(body|title)=([\s\S]*)$/.exec(value);
          if (!m) continue;
          if (name !== "-f" && name !== "--raw-field" && m[2].startsWith("@")) file(m[2], false);
          else texts.push(m[2]);
        } else if (name === "--input") file(value, true);
      }
    } else return [];
  } else return [];
  return [{ texts, raw: [...raw, ...(whole ? [command] : [])], destination }];
}

function unquoted(text, quotes) {
  const prose = text
    .replace(/^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1[^\n]*$/gm, " ")
    .replace(/`[^`\n]*`/g, " ")
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line))
    .join("\n");
  if (!quotes) return prose;
  return prose
    .replace(/"[^"\n]*"/g, " ")
    .replace(/“[^”\n]*”/g, " ");
}

const VERBS = "decided|decides|approved|approves|agreed|agrees|chose|chosen|chooses|accepted|accepts|confirmed|confirms|signed\\s+off|okayed";
const HEDGE = /\b(not|never|no|yet|whether|if|to|should|would|will|may|might|can|could|must|once|until|unless|before)\b|n['’]t\b/i;

export function decisionClaim(text, login, { quotes = true } = {}) {
  const who = `(?:maintainer|${login.replace(/[-]/g, "\\-")})`;
  const plain = unquoted(text, quotes);
  const active = new RegExp(`\\b${who}(?:['’]s)?\\b((?:[ \\t]+[\\w'’-]+){0,3}?)[ \\t]+(?:${VERBS})\\b`, "gi");
  for (const m of plain.matchAll(active)) if (!HEDGE.test(m[1])) return m[0].trim();
  const fixed = [
    new RegExp(`\\b(?:${VERBS})\\b(?:[ \\t]+[\\w'’-]+){0,2}?[ \\t]+(?:by|with)[ \\t]+(?:the[ \\t]+)?${who}\\b`, "gi"),
    new RegExp(`\\bper[ \\t]+(?:the[ \\t]+)?${who}\\b`, "gi"),
    new RegExp(`\\b${who}['’]s[ \\t]+(?:decision|choice|approval|ruling|sign-off|instruction)\\b`, "gi"),
  ];
  for (const pattern of fixed) {
    for (const m of plain.matchAll(pattern)) {
      const sentence = plain.slice(0, m.index).split(/[.!?\n]/).at(-1);
      if (!PENDING.test(sentence.trim().split(/\s+/).slice(-4).join(" "))) return m[0].trim();
    }
  }
  return null;
}

const PENDING = new RegExp(`${HEDGE.source}|\\b(waiting|awaiting|pending|without|needs?|asks?|asking|requires?)\\b`, "i");

export function citedRequests(text, repos = readRepos(), destination = ticketsRepo(repos)) {
  const repo = ticketsRepo(repos);
  const [owner, name] = repo.split("/").map((part) => part.replace(/[.-]/g, (c) => `\\${c}`));
  const prefix = repos.autolinkPrefix.replace(/-/g, "\\-");
  const patterns = [
    new RegExp(`(?<![\\w./-])${prefix}([1-9]\\d*)\\b`, "g"),
    new RegExp(`(?<![\\w./-])${owner}/${name}#([1-9]\\d*)\\b`, "gi"),
    new RegExp(`(?<![\\w.-])(?:https?://)?(?:www\\.)?github\\.com/${owner}/${name}/issues/([1-9]\\d*)\\b`, "gi"),
  ];
  if (sameRepo(destination, repo)) patterns.push(/(?<![\w/&.-])#([1-9]\d*)\b/g);
  return [...new Set(patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((m) => Number(m[1]))))];
}

function claimReason(published, repos, env) {
  if (!published) return null;
  const login = repos.maintainer.login;
  const claim = [...published.texts.map((text) => decisionClaim(text, login)), ...published.raw.map((text) => decisionClaim(text, login, { quotes: false }))].find(Boolean);
  if (!claim) return null;
  const cited = [...new Set([...published.texts, ...published.raw].flatMap((text) => citedRequests(text, repos, published.destination)))];
  const repo = ticketsRepo(repos);
  const advice = `A decision is the maintainer's only when they answered a maintainer request: cite that request (after \`${TOOL} record <N>\` has read its answer), file one with \`${TOOL} file\`, or write "decided by fallback" when an agent went ahead because no answer came. Quoting an existing record in a blockquote or in quotation marks passes.`;
  if (!cited.length) return `This text claims a maintainer decision ("${claim}") and cites no answered maintainer request in ${repo}. ${advice}`;
  let index;
  try {
    index = openRequestIndex(repo, env);
    if (cited.some((number) => isAnswered(index.entry(number)))) return null;
  } catch (error) {
    if (error instanceof RequestIndexUnreadable) return indexFailure(error.message);
    throw error;
  }
  const known = cited.map((number) => [number, index.entry(number)]).filter(([, entry]) => entry);
  const states = known.length ? ` The index has ${known.map(([number, entry]) => `#${number} as ${entry.state}`).join(", ")}; \`${TOOL} read <N>\` refreshes it.` : "";
  return `This text claims a maintainer decision ("${claim}") and none of the issues it cites (${cited.map((n) => `#${n}`).join(", ")}) is an answered maintainer request in ${repo}.${states} ${advice}`;
}

export function checkCommentEdit(issue, body, repos, env) {
  const repo = ticketsRepo(repos);
  try {
    if (openRequestIndex(repo, env).entry(issue)) return touchReason({ number: issue, action: "comment" }, repo);
  } catch (error) {
    if (error instanceof RequestIndexUnreadable) return indexFailure(error.message);
    throw error;
  }
  return claimReason({ texts: [body], raw: [], destination: repo }, repos, env);
}

function decideAt(command, shell, depth, context) {
  if (typeof command !== "string" || command.length === 0 || depth > 3) return null;
  if (shell !== "powershell" && shell !== "bash") return decideAt(command, "bash", depth, context) ?? decideAt(command, "powershell", depth, context);
  const { segments, subs } = readCommand(command, shell);
  const start = context.place ?? { cwds: [context.cwd === undefined ? process.cwd() : context.cwd], stack: [] };
  let visited = start.cwds;
  for (let walk = start, k = 0; k < segments.length; k++) {
    walk = nextDirectory(segments[k].tokens, segments[k].positions, walk);
    visited = union(visited, walk.cwds);
  }
  for (const sub of subs) {
    const inner = decideAt(sub, shell, depth + 1, { ...context, place: { cwds: visited, stack: [] } });
    if (inner) return inner;
  }
  let place = start;
  for (const { tokens: seg, positions } of segments) {
    place = nextDirectory(seg, positions, place);
    const cwds = place.cwds;
    for (let i = 0; i < seg.length; i++) {
      const tok = seg[i];
      if (tok.quoted && isShellCommandString(seg, i, positions)) {
        const program = programBefore(seg, i - 1);
        const innerShell = program >= 0 && /^(pwsh|powershell)$/.test(baseName(seg[program])) ? "powershell" : program >= 0 ? "bash" : shell;
        const inner = decideAt(tok.text, innerShell, depth + 1, { ...context, place });
        if (inner) return inner;
      }
      if (!positions.has(i) || !["gh", "curl", "invoke-restmethod", "irm", "invoke-webrequest", "iwr"].includes(baseName(tok))) continue;
      const refused = unmodelled(seg, i, context.repo);
      if (refused) return refused;
      const touched = touches(seg, i, context.repo);
      if (touched?.comment !== undefined) return commentReason(touched.comment, context.repo);
      if (touched) {
        try {
          const index = openRequestIndex(context.repo, context.env);
          const number = touched.numbers.find((n) => index.entry(n));
          if (number !== undefined) return touchReason({ number, action: touched.action }, context.repo);
        } catch (error) {
          if (error instanceof RequestIndexUnreadable) return indexFailure(error.message);
          throw error;
        }
      }
      for (const published of publishedText(seg, i, command, cwds)) {
        const claim = claimReason(published, context.repos, context.env);
        if (claim) return claim;
      }
    }
  }
  return null;
}

export function decide(command, shell, { cwd, repos = readRepos(), env = process.env } = {}) {
  return decideAt(command, shell, 0, { cwd, repos, repo: ticketsRepo(repos), env });
}

export async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const payload = JSON.parse(raw);
  const tool = String(payload?.tool_name ?? "").toLowerCase();
  const command = payload?.tool_input?.command;
  const reason = decide(command, tool === "powershell" ? "powershell" : tool === "bash" ? "bash" : undefined, { cwd: typeof payload.cwd === "string" && payload.cwd ? payload.cwd : undefined });
  if (reason) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href.toLowerCase() === import.meta.url.toLowerCase()) {
  main().catch((error) => {
    console.error(`maintainer-request hook: ${error?.stack ?? error}`);
    process.exitCode = 2;
  });
}
