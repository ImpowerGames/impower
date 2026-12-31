import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHECK_SCRATCH_NAME, PLAYWRIGHT_SCRATCH_NAME, SCRATCH_NAME, githubCacheDir, vscodeDataDir } from "../skills/drive-web-editor/scratch-locations.mjs";
import { systemTemp } from "../skills/drive-web-editor/worktree-temp.mjs";
import { CMDLET_PARAMETERS, COMMON_PARAMETERS } from "./powershell-parameters.mjs";
import { copyOperation } from "./repository-copies.mjs";
import { baseName, isShellCommandString, programBefore, readCommand } from "./typed-issue-hook.mjs";

const windows = process.platform === "win32";
const sourceCheckout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const UNKNOWN = "\0";
const POWERSHELL_TEXT = /(?<!\\)\$env:|(?:^|\()\[(?:System\.)?IO\.|^@["']\r?\n|(?:^|[>=])[A-Z]:\\\w/i;
const POWERSHELL_COMMAND = /^(?:add|clear|compress|convert|convertfrom|convertto|copy|expand|export|foreach|format|get|import|invoke|join|measure|move|new|out|pop|push|read|remove|rename|resolve|select|set|sort|split|start|stop|tee|test|wait|where|write)-[a-z]+$/i;
const POWERSHELL_WORD = String.raw`(?:'[^']*'|"(?:[^"\x60]|\x60[\s\S])*"|\$\{[^}]*\}|[^\s'"(){};|&,<>])+`;
const JOIN_PATH = new RegExp(String.raw`((?<![\w\])$])\$?\(\s*)?\bjoin-path((?:[ \t]+${POWERSHELL_WORD})+)([ \t]*\))?`, "gi");
const COMBINE = new RegExp(String.raw`((?<![\w\])$])\$?\(\s*)?\[(?:System\.)?IO\.Path\]::Combine\((\s*${POWERSHELL_WORD}(?:\s*,\s*${POWERSHELL_WORD})*)\s*\)(\s*\))?`, "gi");
const TEMP_PATH = /((?<![\w\])$])\$?\(\s*)?\[(?:System\.)?IO\.Path\]::GetTempPath\(\)(\s*\))?/gi;
const JOINED = new RegExp(String.raw`(?<![\w'"\]).:$])((?=["'$])${POWERSHELL_WORD})\s*\+\s*((?=["'$])${POWERSHELL_WORD})`, "g");
const WRAPPED = new RegExp(String.raw`(?<![\w\])$])\$?\(\s*((?=["'$])${POWERSHELL_WORD})\s*\)`, "g");
const MENTIONS = /te?mp|\/var\/folders\//i;
const RUNNER_SCRATCH = /^claude(?:-\d+)?$/i;
const RUNNER_SCRATCH_DEPTH = 4;
const CODEX_HOME_NAME = /^impower-codex-home-./;
const SHARED_NAMES = new Set([vscodeDataDir(""), githubCacheDir("")]);
const ENVIRONMENT = ["TMPDIR", "TEMP", "TMP", "HOME", "USERPROFILE", "LOCALAPPDATA"];

const every = { operands: "all" };
const destination = { operands: "last", directory: true };
const BASH_WRITERS = new Map([
  ["tee", every],
  ["touch", { operands: "all", values: ["-d", "-t", "-r", "--date", "--reference"] }],
  ["mkdir", { operands: "all", values: ["-m", "--mode"] }],
  ["cp", { ...destination, values: ["-S", "--suffix"], outputs: ["-t", "--target-directory"] }],
  ["mv", { ...destination, values: ["-S", "--suffix"], outputs: ["-t", "--target-directory"] }],
  ["ln", { ...destination, values: ["-S", "--suffix"], outputs: ["-t", "--target-directory"] }],
  ["install", { ...destination, values: ["-S", "--suffix", "-m", "--mode", "-o", "--owner", "-g", "--group"], outputs: ["-t", "--target-directory"] }],
  ["rsync", { ...destination, values: ["-e", "--rsh", "-f", "--filter", "--exclude", "--include"] }],
  ["scp", { ...destination, values: ["-c", "-F", "-i", "-J", "-l", "-o", "-P", "-S"] }],
  ["zip", { operands: "first" }],
  ["curl", { outputs: ["-o", "--output", "--output-dir"], directory: true, hereOnly: /^(?:-[A-Za-z]*O|--remote-name(?:-all)?)$/ }],
  ["wget", { outputs: ["-O", "-o", "-P", "--output-document", "--output-file", "--directory-prefix"], directory: true, here: ["--spider"] }],
  ["unzip", { outputs: ["-d"], directory: true, here: ["-l", "-t", "-p", "-v", "-Z"] }],
  ["sort", { outputs: ["-o", "--output"] }],
]);
const GIT_WRITERS = new Map([
  ["archive", { outputs: ["-o", "--output"] }],
  ["format-patch", { outputs: ["-o", "--output-directory"], directory: true, here: ["--stdout"] }],
  ["diff", { outputs: ["--output"] }],
  ["show", { outputs: ["--output"] }],
  ["log", { outputs: ["--output"] }],
  ["init", { operands: "all", directory: true, values: ["-b", "--initial-branch", "--template", "--object-format", "--ref-format"], outputs: ["--separate-git-dir"], here: [] }],
]);
const GIT_VALUES = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env", "--attr-source"]);
const GH_DOWNLOAD = { outputs: ["-D", "--dir", "-O", "--output"], values: ["-n", "--name", "-p", "--pattern", "-R", "--repo", "-A", "--archive"], directory: true, here: [] };
const POWERSHELL_WRITERS = new Map([
  ["out-file", { targets: ["-filepath", "-literalpath"], position: 0 }],
  ["set-content", { targets: ["-path", "-literalpath"], position: 0 }],
  ["add-content", { targets: ["-path", "-literalpath"], position: 0 }],
  ["tee-object", { targets: ["-filepath", "-literalpath"], position: 0 }],
  ["new-item", { targets: ["-path"], position: 0, name: "-name" }],
  ["mkdir", { targets: ["-path"], position: 0, name: "-name" }],
  ["copy-item", { targets: ["-destination"], position: 1, directory: true, here: true }],
  ["move-item", { targets: ["-destination"], position: 1, directory: true, here: true }],
  ["export-csv", { targets: ["-path", "-literalpath"], position: 0 }],
  ["export-clixml", { targets: ["-path", "-literalpath"], position: 0 }],
  ["start-transcript", { targets: ["-path", "-literalpath", "-outputdirectory"], position: 0, directory: true }],
  ["compress-archive", { targets: ["-destinationpath"], position: 1 }],
  ["expand-archive", { targets: ["-destinationpath"], position: 1, directory: true, here: true }],
  ["invoke-webrequest", { targets: ["-outfile"], directory: true }],
  ["invoke-restmethod", { targets: ["-outfile"], directory: true }],
  ["start-process", { targets: ["-redirectstandardoutput", "-redirectstandarderror"] }],
]);
const POWERSHELL_ALIASES = new Map([
  ["tee", "tee-object"], ["sc", "set-content"], ["ac", "add-content"], ["ni", "new-item"], ["md", "mkdir"],
  ["cp", "copy-item"], ["copy", "copy-item"], ["cpi", "copy-item"], ["mv", "move-item"], ["move", "move-item"], ["mi", "move-item"],
  ["epcsv", "export-csv"], ["iwr", "invoke-webrequest"], ["irm", "invoke-restmethod"], ["saps", "start-process"], ["start", "start-process"],
]);
const PARAMETERS = new Map([...CMDLET_PARAMETERS].map(([cmdlet, row]) => [cmdlet, `${row} ${COMMON_PARAMETERS}`.split(" ").map((entry) => ({ names: entry.replace("?", "").split("/"), isSwitch: entry.endsWith("?") }))]));
const LOCATION = new Set(["cd", "chdir", "sl", "pushd", "set-location", "push-location"]);
const DECLARATIONS = new Set(["export", "declare", "local", "readonly", "typeset"]);
const SCRIPT_RUNNER = /^(?:node|python[\d.]*|py|deno|bun|tsx|ts-node|perl|ruby)$/;
const TOOL_RUNNER = /^(?:npx|npm|pnpm|yarn|tsc|esbuild|playwright|ffmpeg|magick|cargo)$/;
const RUNNER_VALUES = new Set(["-r", "--require", "--import", "--loader", "--experimental-loader", "--max-old-space-size", "--stack-size", "--conditions", "-C", "--env-file", "--input-type", "-W", "-X"]);
const CODE_FLAG = /^(?:-[a-z]*[ec]|-p|-pe|--eval|--print)$/i;
const OUTPUT_FLAG = /^-(?:o$|-out)/i;
const DOT_NET_WRITE = /::(?:WriteAll\w+|AppendAll\w+|AppendText|Create|CreateText|OpenWrite|CreateDirectory)$|StreamWriter\]::new$/i;
const DOT_NET_COPY = /::(?:Copy|Move|CreateFromDirectory|ExtractToDirectory)$|\.DownloadFile$/i;
const LITERAL = String.raw`[rbu]?(["'\x60])((?:(?!\1).)+)\1`;
const CODE_WRITES = [
  new RegExp(String.raw`\b(?:writeFile|appendFile|mkdir|mkdtemp|makedirs|createWriteStream|outputFile|touch)(?:Sync)?\s*\(\s*` + LITERAL, "g"),
  new RegExp(String.raw`\bopen(?:Sync)?\s*\(\s*` + LITERAL + String.raw`\s*,\s*(?:mode\s*=\s*)?["'][wax]`, "g"),
  new RegExp(String.raw`\bPath\s*\(\s*` + LITERAL + String.raw`\s*\)\s*\.(?:write_\w+|mkdir|touch)\b`, "g"),
  new RegExp(String.raw`\b(?:copyFile|cp|rename|copy|copytree|move)(?:Sync)?\s*\([^,()]+,\s*` + LITERAL, "g"),
];

const inside = (root, target) => {
  const rest = path.relative(root, target);
  return rest === ".." || rest.startsWith(`..${path.sep}`) || path.isAbsolute(rest) ? null : rest;
};

const checkoutTemp = (folder) => path.basename(folder) === ".tmp" && fs.existsSync(path.join(path.dirname(folder), ".git"));

function namedTemps() {
  const named = [systemTemp()];
  if (windows && process.env.LOCALAPPDATA) named.push(path.join(process.env.LOCALAPPDATA, "Temp"));
  if (!windows) named.push("/tmp");
  return named.filter((folder) => !checkoutTemp(folder));
}

function tempRoots() {
  const named = namedTemps();
  const physical = named.flatMap((root) => { try { return [fs.realpathSync.native(root)]; } catch { return []; } });
  const all = [...new Set([...named, ...physical].map((root) => path.resolve(root)))];
  return all.filter((root) => !all.some((outer) => { const rest = inside(outer, root); return rest && covered(rest.split(path.sep), outer); }));
}

function covered(parts, root) {
  const [name] = parts;
  if (RUNNER_SCRATCH.test(name)) return parts.length >= RUNNER_SCRATCH_DEPTH;
  if (SCRATCH_NAME.test(name) || CHECK_SCRATCH_NAME.test(name) || PLAYWRIGHT_SCRATCH_NAME.test(name) || CODEX_HOME_NAME.test(name) || SHARED_NAMES.has(name)) return true;
  const checkout = inside(root, sourceCheckout);
  return Boolean(checkout) && inside(path.join(root, checkout.split(path.sep)[0]), path.join(root, name)) === "";
}

function uncovered(target, roots, directory) {
  if (target === null) return false;
  return roots.some((root) => {
    const rest = inside(root, target);
    if (rest === null) return false;
    return rest === "" ? directory : !covered(rest.split(path.sep), root);
  });
}

function closing(text, open) {
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    if (text[at] === "(") depth++;
    else if (text[at] === ")" && --depth === 0) return at;
  }
  return text.length;
}

function expand(raw, shell, vars) {
  const bash = shell === "bash";
  let out = "", quote = null;
  for (let at = 0; at < raw.length; at++) {
    const c = raw[at], next = raw[at + 1] ?? "";
    if (quote === "'") {
      if (c === "'") quote = null;
      else out += c;
    } else if (c === "'" && !quote) quote = "'";
    else if (c === '"') quote = quote ? null : '"';
    else if (bash && c === "\\") {
      if (quote && !'"\\$`\n'.includes(next)) out += c;
      else { at++; if (next !== "\n") out += next; }
    } else if (c === "`") {
      if (bash) {
        const end = raw.indexOf("`", at + 1);
        out += UNKNOWN;
        at = end < 0 ? raw.length : end;
      } else { at++; out += next; }
    } else if (c === "$" && next === "(") {
      const end = closing(raw, at + 1), simple = bash ? null : /^\s*\$((?:env:)?\w+)\s*$/i.exec(raw.slice(at + 2, end));
      out += simple ? vars.get(simple[1].toLowerCase()) ?? UNKNOWN : UNKNOWN;
      at = end;
    } else if (c === "$") {
      const found = (bash ? /^\$(?:\{(\w+)\}|([A-Za-z_]\w*)|\{[^}]*\}|[\d$?#@*!-])/ : /^\$(?:\{((?:env:)?\w+)\}|((?:env:)?\w+))/i).exec(raw.slice(at));
      if (!found) { out += c; continue; }
      const name = found[1] ?? found[2];
      const fallback = bash ? /^\$\{(\w+):?[-=]([^}]*)\}$/.exec(found[0]) : null, trimmed = bash ? /^\$\{(\w+)%%?\/\}$/.exec(found[0]) : null;
      if (fallback) out += vars.get(fallback[1]) || expand(fallback[2], shell, vars);
      else if (trimmed) out += vars.get(trimmed[1])?.replace(/[\\/]$/, "") ?? UNKNOWN;
      else out += (name && vars.get(bash ? name : name.toLowerCase())) ?? UNKNOWN;
      at += found[0].length - 1;
    } else if (c === "~" && at === 0 && !quote && /^(?:[\\/]|$)/.test(next)) out += os.homedir();
    else out += c;
  }
  return out.replace(/%(TEMP|TMP|LOCALAPPDATA|USERPROFILE)%/gi, (whole, name) => process.env[name.toUpperCase()] ?? whole);
}

function locate(text, dir) {
  if (!text) return null;
  let target = windows ? text.replace(/\\/g, "/").replace(/^\/([A-Za-z])(?=\/|$)/, "$1:/") : text;
  if (windows) target = target.replace(/^\/tmp(?=\/|$)/i, () => process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Temp") : tempRoots()[0] ?? systemTemp());
  if (!path.isAbsolute(target)) {
    if (dir === null || target.startsWith(UNKNOWN) || /^[A-Za-z][\w+.-]*:/.test(target)) return null;
    target = `${dir}/${target}`;
  }
  return path.resolve(target);
}

function redirects(token, raw, shell, next) {
  const found = [], escape = shell === "bash" ? "\\" : "`";
  if (shell === "powershell" && /^@["']\r?\n/.test(raw)) return found;
  let quote = null;
  for (let at = 0; at < raw.length; at++) {
    const c = raw[at];
    if (quote) {
      if (c === escape && quote === '"') at++;
      else if (c === quote) quote = null;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === escape) at++;
    else if (c === ">") {
      while (raw[at + 1] === ">") at++;
      if (raw[at + 1] === "&") at++;
      const rest = raw.slice(at + 1);
      if (raw[at] === "&" && /^[\d-]/.test(rest)) break;
      found.push(rest ? { raw: rest, start: token.start + at + 1 } : next(token));
      break;
    }
  }
  return found.filter(Boolean);
}

function readArguments(args, { values = [], outputs = [] }) {
  const operands = [], written = [];
  let ended = false;
  for (let at = 0; at < args.length; at++) {
    const { text, raw } = args[at];
    if (ended || text === "-" || !text.startsWith("-")) { operands.push(raw); continue; }
    if (text === "--") { ended = true; continue; }
    if (text.startsWith("--")) {
      const equal = text.indexOf("="), flag = equal < 0 ? text : text.slice(0, equal);
      if (outputs.includes(flag)) written.push(equal < 0 ? args[++at]?.raw : raw.slice(raw.indexOf("=") + 1));
      else if (equal < 0 && values.includes(flag)) at++;
      continue;
    }
    for (let k = 1; k < text.length; k++) {
      const flag = `-${text[k]}`, output = outputs.includes(flag);
      if (!output && !values.includes(flag)) continue;
      const attached = k + 1 < text.length;
      const value = attached ? raw.slice(raw.indexOf(text.slice(0, k + 1)) + k + 1) : args[++at]?.raw;
      if (output) written.push(value);
      break;
    }
  }
  return { operands, written: written.filter(Boolean) };
}

function bashTargets(args, spec) {
  const { operands, written } = readArguments(args, spec);
  if (spec.operands === "all") written.push(...operands);
  if (spec.operands === "first" && operands.length) written.push(operands[0]);
  if (spec.operands === "last" && !written.length && operands.length > 1) written.push(operands.at(-1));
  const texts = args.map((arg) => arg.text);
  const here = spec.hereOnly ? texts.some((text) => spec.hereOnly.test(text)) : spec.here && !texts.some((text) => spec.here.includes(text) || text === "--help");
  if (here && !written.length) return [{ raw: ".", directory: true }];
  return written.map((raw) => ({ raw, directory: spec.directory }));
}

function tarTargets(args) {
  const options = { values: ["-f", "-C", "-T", "-X", "-b", "-I", "--file", "--directory", "--files-from", "--exclude-from", "--use-compress-program"] };
  const valueOf = (...names) => readArguments(args, { outputs: names, values: options.values.filter((name) => !names.includes(name)) }).written.at(-1);
  const { operands } = readArguments(args, options);
  const texts = args.map((arg) => arg.text), bundled = /^[a-z]+$/i.test(texts[0] ?? "") ? texts[0] : "";
  const modes = bundled + texts.filter((text) => /^-[A-Za-z]/.test(text)).map((text) => text.replace(/[fCTXbI].*$/s, "")).join("");
  if (/x/.test(modes) || texts.includes("--extract")) return [{ raw: valueOf("-C", "--directory") ?? ".", directory: true }];
  if (/c/.test(modes) || texts.includes("--create")) return [{ raw: valueOf("-f", "--file") ?? (/f/.test(bundled) ? operands[1] : null) }];
  return [];
}

function mktempTargets(args) {
  const { operands, written } = readArguments(args, { outputs: ["-p"], values: ["--suffix"] });
  const texts = args.map((arg) => arg.text);
  if (texts.some((text) => /^-[a-z]*u[a-z]*$/.test(text) || text === "--dry-run")) return [];
  const named = args.find((arg) => arg.text.startsWith("--tmpdir="));
  const parent = written[0] ?? (named ? named.raw.slice(named.raw.indexOf("=") + 1) : null);
  const inTemp = texts.some((text) => /^-[a-z]*t[a-z]*$/.test(text) || text === "--tmpdir");
  if (parent) return [{ raw: parent, directory: true }];
  return operands.length && !inTemp ? [{ raw: operands[0] }] : [{ raw: '"$TMPDIR"', directory: true }];
}

function copyTargets(program, args) {
  const read = (token, offset = 0) => {
    const raw = token.raw.slice(offset);
    return raw ? { raw, directory: false } : null;
  };
  const copy = copyOperation(program, args, read);
  if (!copy) return [];
  return copy.form === "clone" ? copy.destinations.map((written) => written ?? { raw: ".", directory: true }) : [copy.destination].filter(Boolean);
}

function gitBases(args) {
  const bases = [];
  for (let at = 0; args[at]?.text.startsWith("-"); at += GIT_VALUES.has(args[at].text) ? 2 : 1) if (args[at].text === "-C" && args[at + 1]) bases.push(args[at + 1].raw);
  return bases;
}

function gitTargets(args) {
  let at = 0;
  while (args[at]?.text.startsWith("-")) at += GIT_VALUES.has(args[at].text) ? 2 : 1;
  const command = args[at]?.text, rest = args.slice(at + 1);
  if (command === "bundle" && rest[0]?.text === "create") return bashTargets(rest.slice(1), { operands: "first" });
  const spec = GIT_WRITERS.get(command);
  return spec ? bashTargets(rest, spec) : copyTargets("git", args);
}

function ghTargets(args) {
  if (["run", "release"].includes(args[0]?.text) && args[1]?.text === "download") return bashTargets(args.slice(2), GH_DOWNLOAD);
  return copyTargets("gh", args);
}

function parameterOf(cmdlet, given, targets) {
  const all = PARAMETERS.get(cmdlet) ?? [];
  const exact = all.find(({ names }) => names.includes(given));
  if (exact) return exact;
  const matches = all.filter(({ names }) => names.some((name) => name.startsWith(given)));
  return matches.find(({ names }) => targets.includes(`-${names[0]}`)) ?? matches.find(({ isSwitch }) => !isSwitch) ?? matches[0] ?? { names: [given], isSwitch: false };
}

function powershellTargets(cmdlet, args, spec) {
  const positional = [], found = [];
  let name = null, sourced = 0;
  for (let at = 0; at < args.length; at++) {
    const { text, raw, quoted } = args[at];
    if (quoted && !raw.startsWith("-") || !/^-[A-Za-z]/.test(text)) { positional.push(raw); continue; }
    const colon = text.indexOf(":"), given = (colon < 0 ? text.slice(1) : text.slice(1, colon)).toLowerCase();
    const { names, isSwitch } = parameterOf(cmdlet, given, spec.targets), flag = `-${names[0]}`;
    if (isSwitch) continue;
    const value = colon < 0 ? args[++at]?.raw : raw.slice(raw.indexOf(":") + 1);
    if (spec.targets.includes(flag)) found.push(value);
    else if (flag === spec.name) name = value;
    else if (/^-(?:path|literalpath)$/.test(flag)) sourced = 1;
  }
  const position = spec.position - (spec.position ? sourced : 0);
  if (!found.length && positional[position]) found.push(positional[position]);
  if (name) return [{ raw: found[0] ?? ".", child: name }];
  if (spec.here && !found.length && !positional.some((raw) => raw.startsWith("@"))) return [{ raw: ".", directory: true }];
  return found.filter(Boolean).map((raw) => ({ raw: raw.replace(/,$/, ""), directory: spec.directory }));
}

function quotedSpans(text) {
  const spans = [];
  for (let at = 0; at < text.length; at++) {
    const here = /^@(["'])\r?\n/.exec(text.slice(at, at + 4));
    if (here) {
      const end = text.indexOf(`\n${here[1]}@`, at + 2);
      spans.push({ start: at, end: end < 0 ? text.length : end + 3, literal: true });
    } else if (text[at] === "'") {
      const end = text.indexOf("'", at + 1);
      spans.push({ start: at, end: end < 0 ? text.length : end + 1, literal: true });
    } else if (text[at] === '"') {
      let end = at + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "`" ? 2 : 1;
      spans.push({ start: at, end: end + 1, literal: false });
    } else {
      if (text[at] === "`") at++;
      continue;
    }
    at = spans.at(-1).end - 1;
  }
  return spans;
}

const unquotedWord = (word) => word.replace(/'([^']*)'|"((?:[^"`]|`[\s\S])*)"/g, (whole, single, double) => single === undefined ? double : single.replace(/[$`"]/g, "`$&"));

function joinArguments(text) {
  const named = { path: null, child: null }, rest = [];
  const words = text.match(new RegExp(POWERSHELL_WORD, "g"));
  for (let at = 0; at < words.length; at++) {
    const flag = /^-([A-Za-z]+)(?::([\s\S]*))?$/.exec(words[at]);
    if (!flag) { rest.push(words[at]); continue; }
    const name = flag[1].toLowerCase();
    if ("resolve".startsWith(name)) continue;
    const value = flag[2] || words[++at];
    if ("path".startsWith(name) || name === "pspath") named.path = value;
    else if ("childpath".startsWith(name)) named.child = value;
    else if ("additionalchildpath".startsWith(name)) rest.push(value);
  }
  const parts = [named.path ?? rest.shift(), named.child ?? rest.shift(), ...rest];
  return parts.slice(0, 2).every(Boolean) ? parts : null;
}

function plainPaths(text) {
  for (let pass = 0; pass < 5; pass++) {
    const spans = quotedSpans(text), before = text;
    const rewrite = (pattern, split) => {
      const changed = text.replace(pattern, (whole, open = "", inner, close = "", at) => {
        const span = spans.find(({ start, end }) => at >= start && at < end), wrapped = open && close;
        if (span && (span.literal || !wrapped || !open.startsWith("$"))) return whole;
        const parts = split(inner);
        if (!parts) return whole;
        const joined = parts.map(unquotedWord).join("/");
        return (wrapped ? "" : open) + (span ? joined : `"${joined}"`) + (wrapped ? "" : close);
      });
      const same = changed === text;
      text = changed;
      return same;
    };
    const outside = (at, spans) => !spans.some(({ start, end }) => at > start && at < end);
    if (rewrite(JOIN_PATH, joinArguments) && rewrite(COMBINE, (inner) => inner.match(new RegExp(POWERSHELL_WORD, "g")))) {
      text = text.replace(TEMP_PATH, (whole, open = "", close = "", at) => {
        const span = spans.find(({ start, end }) => at > start && at < end), wrapped = open && close;
        if (span) return span.literal || !wrapped || !open.startsWith("$") ? whole : "${env:TEMP}/";
        return (wrapped ? "" : open) + '"${env:TEMP}/"' + (wrapped ? "" : close);
      });
      if (text === before) text = text.replace(JOINED, (whole, left, right, at) => outside(at, spans) ? `"${[left, right].map((word) => unquotedWord(word.replace(/^\$((?:env:)?\w+)$/i, "$${$1}"))).join("")}"` : whole);
      if (text === before) text = text.replace(WRAPPED, (whole, word, at) => outside(at, spans) ? word : whole);
    }
    if (text === before) break;
  }
  return text;
}

function readsAsPowerShell(command) {
  return readCommand(command, "bash").segments.some(({ tokens, positions }) => {
    const name = baseName(tokens[Math.max(...positions)] ?? tokens[0]);
    if (POWERSHELL_COMMAND.test(name) || (POWERSHELL_ALIASES.has(name) && !BASH_WRITERS.has(name))) return true;
    if (/^\$\w+(?:=|$)/.test(tokens[0].text) && /^\$\w+\s*=/.test(command.slice(tokens[0].start))) return true;
    return tokens.some((token) => POWERSHELL_TEXT.test(command.slice(token.start, token.end).replace(/("(?:[^"\\]|\\[\s\S])*")|'[^'\n]*'/g, "$1")));
  });
}

function codeTargets(code) {
  return CODE_WRITES.flatMap((call) => [...code.matchAll(call)].map((match) => match[2]));
}

function runnerTargets(program, args, tool, { shell, vars, dir }) {
  const found = [];
  let script = tool || !SCRIPT_RUNNER.test(program);
  for (let at = 0; at < args.length; at++) {
    const { text, raw } = args[at], flag = /^--?[\w-]+/.exec(text)?.[0];
    const inline = script ? null : /^--(?:eval|print)=/.exec(text);
    if (inline || (!script && CODE_FLAG.test(text) && args[at + 1])) {
      script = true;
      const code = inline ? raw.slice(raw.indexOf("=") + 1) : args[++at].raw;
      found.push(...codeTargets(expand(code, shell, vars)).map((literal) => ({ literal, directory: /[\\/]$/.test(literal) })));
      continue;
    }
    if (!script && RUNNER_VALUES.has(text)) { at++; continue; }
    if (!flag && !script) { script = true; continue; }
    const equal = flag ? raw.indexOf("=") : -1;
    if (flag && equal < 0) continue;
    const value = expand(raw.slice(equal + 1), shell, vars);
    if (!/^(?:[\\/]|[A-Za-z]:[\\/])/.test(value)) continue;
    const target = locate(value, dir);
    const output = OUTPUT_FLAG.test(flag ?? (args[at - 1]?.text ?? ""));
    if (output || (!value.includes(UNKNOWN) && !fs.existsSync(target))) found.push({ literal: value, directory: output });
  }
  return found;
}

function parentheses(command, tokens) {
  const found = [];
  let at = 0;
  for (const token of [...tokens, { start: command.length, end: command.length }]) {
    for (; at < token.start; at++) if (command[at] === "(" || command[at] === ")") found.push({ at, step: command[at] === "(" ? 1 : -1 });
    at = Math.max(at, token.end);
  }
  return found;
}

function leavesSubshell(marks, from, to) {
  let depth = 0;
  return marks.some(({ at, step }) => at >= from && at < to && (depth += step) < 0);
}

function rawText(command, token, shell) {
  const computed = command.startsWith("$(", token.end) || (shell === "bash" && command[token.end] === "`");
  return command.slice(token.start, token.end) + (computed ? "$()" : "");
}

function assign(tokens, command, shell, vars) {
  const next = new Map(vars);
  const raws = tokens.map((token) => rawText(command, token, shell));
  if (shell === "powershell") {
    const head = /^\$(env:\w+|\w+)\s*(=?)/i.exec(raws[0] ?? "");
    if (!head || (!head[2] && !raws[1]?.startsWith("="))) return next;
    const source = command.slice(tokens[0].start, tokens.at(-1).end), value = source.slice(source.indexOf("=") + 1).trim();
    next.set(head[1].toLowerCase(), value ? expand(value, shell, vars) : UNKNOWN);
    return next;
  }
  for (const [at, raw] of raws.entries()) {
    const found = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(raw);
    if (!found) { if (at === 0 && DECLARATIONS.has(raw)) continue; break; }
    next.set(found[1], expand(found[2], shell, next));
  }
  return next;
}

function refusal(target, form) {
  const shown = target.replaceAll(UNKNOWN, "…").split(path.sep).join("/");
  return `${form} at ${shown} is refused, because it leaves a file or folder directly in the system temp folder, where no cleanup finds it. Write it in your artifactDir, the directory writer-artifacts.mjs printed at your preflight ('<main checkout>.writer-jobs/issue-<N>/writer-<N>-<suffix>'), or, when you have none, in the scratch directory your runner named for this session; a reviewer or filer uses its own job directory. Name it by its quoted absolute path. Reading from the system temp folder stays allowed. See "Private writer allocation" in .agents/skills/resolve-issue/references/publishing.md.`;
}

function inspect(text, shell, state, depth) {
  if (depth > 3) return null;
  const command = shell === "bash" ? text.replaceAll("{}", "__") : plainPaths(text);
  const { roots } = state;
  const { segments, subs } = readCommand(command, shell);
  const tokens = segments.flatMap((segment) => segment.tokens);
  const moves = [], stack = [], nestedAt = [];
  let marks = null, cursor = 0;
  for (const sub of subs) {
    const at = command.indexOf(sub, cursor);
    nestedAt.push({ sub, at: at < 0 ? cursor : at });
    if (at >= 0) cursor = at + sub.length;
  }
  let vars = state.vars;
  const dirAt = (at) => {
    const move = moves.findLast((candidate) => shell === "powershell" || !leavesSubshell(marks ??= parentheses(command, tokens), candidate.end, at));
    return move ? move.dir : state.dir;
  };
  for (const [index, { tokens: segment, positions }] of segments.entries()) {
    const own = segment.map((token) => ({ ...token, raw: rawText(command, token, shell) }));
    const at = Math.max(...positions), program = own[at], start = own[0].start;
    const name = program ? baseName(program) : "";
    const scoped = assign(segment, command, shell, vars);
    const persists = !program || at === segment.length - 1 && /^[A-Za-z_]\w*=/.test(program.raw) || DECLARATIONS.has(name) || shell === "powershell";
    const usable = persists ? scoped : vars;
    const judge = (found, form, dir = dirAt(start)) => {
      for (const { raw, literal, child, directory = false } of found) {
        if (!raw && !literal) continue;
        const text = literal ?? expand(raw, shell, usable) + (child ? `/${expand(child, shell, usable)}` : "");
        const target = locate(text, dir);
        if (uncovered(target, roots, directory)) return refusal(target, form);
      }
      return null;
    };
    const following = (token) => {
      const next = own[own.findIndex((candidate) => candidate.start === token.start) + 1];
      if (next) return next;
      const after = command[token.end] === "|" ? segments[index + 1]?.tokens[0] : null;
      return after ? { raw: rawText(command, after, shell), start: after.start } : null;
    };
    for (const token of own) {
      const reason = judge(token.group ? [] : redirects(token, token.raw, shell, following), "Output redirected to a file");
      if (reason) return reason;
    }
    for (const [k, token] of own.entries()) {
      if (!token.quoted || !isShellCommandString(segment, k, positions)) continue;
      const before = programBefore(segment, k - 1), child = before >= 0 ? baseName(segment[before]) : "";
      const inner = /^(?:pwsh|powershell|cmd)$/.test(child) ? "powershell" : "bash";
      const reason = inspect(token.text, inner, { ...state, vars: inner === shell ? usable : initialVars(inner), dir: dirAt(start) }, depth + 1);
      if (reason) return reason;
      readCommand(command, shell);
    }
    for (const { sub, at: position } of nestedAt.filter((found) => found.at >= start && found.at <= own.at(-1).end)) {
      const reason = inspect(sub, shell, { ...state, vars: usable, dir: dirAt(position) }, depth + 1);
      if (reason) return reason;
    }
    if (persists) vars = scoped;
    if (!program) continue;
    const args = [];
    for (let k = at + 1; k < own.length; k++) {
      if (/^(?:\d*|&|\*)[<>]/.test(own[k].raw)) { if (/[<>]$/.test(own[k].raw)) k++; continue; }
      args.push(own[k]);
    }
    if (LOCATION.has(name)) {
      const joined = args.find((arg) => /^-(?:literal)?path:/i.test(arg.text));
      const operand = joined ? joined.raw.slice(joined.raw.indexOf(":") + 1) : args.filter((arg) => !/^-/.test(arg.text)).at(-1)?.raw;
      if (name.startsWith("push")) stack.push(dirAt(start));
      moves.push({ end: own.at(-1).end, dir: operand ? locate(expand(operand, shell, usable), dirAt(start)) : os.homedir() });
      continue;
    }
    if (name === "popd" || name === "pop-location") {
      moves.push({ end: own.at(-1).end, dir: stack.length ? stack.pop() : null });
      continue;
    }
    const form = `A ${name} write`;
    const last = own.at(-1), opens = command.slice(last.end).trimStart().startsWith("(");
    const nested = opens ? segments[index + 1] : null;
    if (/^new-temporaryfile$/i.test(name) || own.some((token) => /::GetTempFileName$/i.test(token.text) && !token.quoted)) return refusal(systemTemp(), "A new temporary file");
    const copies = DOT_NET_COPY.test(last.text);
    if (nested && (copies || DOT_NET_WRITE.test(last.text)) && !last.quoted) {
      const words = command.slice(nested.tokens[0].start, nested.tokens.at(-1).end).match(new RegExp(POWERSHELL_WORD, "g")) ?? [];
      const reason = judge([{ raw: words[copies ? 1 : 0], directory: copies }], "A .NET file write");
      if (reason) return reason;
    }
    let found = [];
    const cmdlet = POWERSHELL_ALIASES.get(name) ?? name, spec = shell === "powershell" ? POWERSHELL_WRITERS.get(cmdlet) : null;
    if (spec) {
      found = powershellTargets(cmdlet, args, spec);
    } else if (BASH_WRITERS.has(name)) found = bashTargets(args, BASH_WRITERS.get(name));
    else if (name === "mktemp") found = mktempTargets(args);
    else if (name === "tar") found = tarTargets(args);
    else if (name === "dd") found = args.filter((arg) => arg.raw.startsWith("of=")).map((arg) => ({ raw: arg.raw.slice(3) }));
    else if (name === "git") found = gitTargets(args);
    else if (name === "gh") found = ghTargets(args);
    else {
      const tool = TOOL_RUNNER.test(name) || own.slice(0, at).some((token) => baseName(token) === "npx");
      if (tool || SCRIPT_RUNNER.test(name)) found = runnerTargets(name, args, tool, { shell, vars: usable, dir: dirAt(start) });
    }
    const reason = judge(name === "mktemp" && scoped !== vars ? found.map((target) => ({ ...target, raw: undefined, literal: expand(target.raw, shell, scoped) })) : found, form, name === "git" ? gitBases(args).reduce((dir, base) => locate(expand(base, shell, usable), dir), dirAt(start)) : undefined);
    if (reason) return reason;
  }
  return null;
}

function initialVars(shell) {
  const values = ENVIRONMENT.map((name) => [name, process.env[name] ?? (/^TE?MP/.test(name) ? systemTemp() : undefined)]).filter(([, value]) => value);
  return new Map(values.map(([name, value]) => [shell === "bash" ? name : `env:${name.toLowerCase()}`, value]));
}

function mentioned(text, roots) {
  const lower = text.toLowerCase();
  return MENTIONS.test(text) || roots.some((root) => (path.basename(root).toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).every((word) => lower.includes(word)));
}

export function decide(command, shell, cwd = process.cwd()) {
  if (typeof command !== "string") return null;
  const roots = tempRoots();
  if (!mentioned(command, roots) && !mentioned(cwd, roots)) return null;
  if (shell !== "bash" && shell !== "powershell") return decide(command, readsAsPowerShell(command) ? "powershell" : "bash", cwd);
  return inspect(command, shell, { vars: initialVars(shell), dir: path.resolve(cwd), roots }, 0);
}
