import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import * as nodeModule from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const configFile = "comment-policy.json";
const config = JSON.parse(fs.readFileSync(path.join(here, configFile), "utf8"));
const directives = config.directives.filter((d) => d.form).map((d) => ({ form: new RegExp(d.form), extensions: d.extensions, throughBlock: d.throughBlock === true }));
const commentDirectives = config.directives.filter((d) => d.comment).map((d) => ({ form: new RegExp(d.comment), extensions: d.extensions, firstLines: d.firstLines, startOfLine: d.startOfLine === true }));
const licences = config.licences.map((l) => ({ form: new RegExp(l.form, "m"), file: l.file }));
const platforms = new Set(config.platforms);

const FAMILIES = {
  ".ts": "js", ".tsx": "js", ".js": "js", ".mjs": "js", ".cjs": "js",
  ".css": "css", ".html": "html",
  ".yaml": "yaml", ".yml": "yaml", ".sh": "sh", ".py": "py", ".ps1": "ps1",
  ".sd": "sd", ".rs": "rs",
};

export const rule =
  "The repository's comment rule (AGENTS.md, Repository-wide rules) allows a code comment only as a directive a tool reads, a licence or copyright notice, or a `workaround(<name>): ...` note naming a lockfile dependency or a listed platform, and in Rust also as a `///` or `//!` doc comment or a `// SAFETY: ...` note directly before an `unsafe` block or impl. " +
  "Restructure or rename the code, or fix the cause, instead of explaining it; the rationale belongs in the ticket.";

const posix = (file) => String(file).replaceAll("\\", "/").replace(/^\.\//, "");

export const generatedReason = "This file is generated from a YAML source under definitions/yaml/. Edit the matching YAML source, then regenerate both output locations with: cd definitions && npm run language";
const reviewerGeneratedReason = "This file is a generated reviewer definition. Edit .claude/reviewer-models.json or the template in .agents/scripts/generate-reviewer-agents.mjs, then regenerate with: node .agents/scripts/generate-reviewer-agents.mjs";

export function generatedFileReason(file) {
  if (typeof file !== "string") return null;
  const rel = posix(file);
  if (/(?:^|\/)language\/sparkdown(?:-luau)?\.language-(?:grammar|config|snippets)\.json$/i.test(rel)) return generatedReason;
  if (/(?:^|\/)\.claude\/agents\/reviewer-[^/]*\.md$/i.test(rel)) return reviewerGeneratedReason;
  return null;
}

export function generatedFile(file) {
  return generatedFileReason(file) !== null;
}

export function exemptPath(file) {
  const rel = posix(file);
  if (generatedFile(rel) || config.exempt.some((prefix) => (prefix.endsWith("/") ? rel.startsWith(prefix) : rel === prefix))) return true;
  const segments = config.exemptSegments?.[path.posix.extname(rel).toLowerCase()];
  return Boolean(segments && rel.split("/").slice(0, -1).some((dir) => segments.includes(dir)));
}

function familyOf(file) {
  return FAMILIES[path.posix.extname(posix(file)).toLowerCase()];
}

export function codeFile(file) {
  return Boolean(familyOf(file));
}

function lineEnd(text, i) {
  const n = text.indexOf("\n", i);
  if (n < 0) return text.length;
  return text[n - 1] === "\r" ? n - 1 : n;
}

const JS_LINE_BREAKS = new Set([10, 13, 0x2028, 0x2029]);

function jsLineEnd(text, i) {
  while (i < text.length && !JS_LINE_BREAKS.has(text.charCodeAt(i))) i++;
  return i;
}

function lineIndex(text, js) {
  const starts = [0], ends = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10) {
      ends.push(text[i - 1] === "\r" ? i - 1 : i);
      starts.push(i + 1);
    } else if (js && JS_LINE_BREAKS.has(code)) {
      ends.push(i);
      if (code === 13 && text[i + 1] === "\n") i++;
      starts.push(i + 1);
    }
  }
  ends.push(text.length);
  const lineOf = (offset) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return { starts, ends, lineOf };
}

function skipQuoted(text, i, quote, escape = "\\") {
  let j = i + 1;
  while (j < text.length && text[j] !== quote && text[j] !== "\n") j += text[j] !== escape ? 1 : text[j + 1] === "\r" && text[j + 2] === "\n" ? 3 : 2;
  return Math.min(j + 1, text.length);
}

const REGEX_AFTER_WORD = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);

const CONDITION_WORDS = new Set(["if", "while", "for", "with"]);

const EXPRESSION_WORDS = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "default", "yield", "await"]);

function blockOpens(last) {
  if (["", "=>", ")", ";", "{", "}"].includes(last)) return true;
  return /^[A-Za-z_$][\w$]*$/.test(last) && last !== "value" && !EXPRESSION_WORDS.has(last);
}

const GENERIC_ARROW = /^<(?:const\s+)?[A-Za-z_$][\w$]*\s*(?:,|=(?!>)|extends\b)/;

function scanJs(text, jsx = false) {
  const comments = [];
  const frames = [{ mode: "code", blocks: [] }];
  const parens = [];
  const notJsx = new Set();
  let regexAllowed = true, last = "", caseLabel = false, caseTernaries = 0, functionExpression = null, closedFunction = null;
  let i = text.startsWith("#!") ? lineEnd(text, 0) : 0;
  const copyFrames = (list) => list.map((f) => ({ ...f, blocks: f.blocks && [...f.blocks] }));
  const enterCode = () => {
    frames.push({ mode: "code", blocks: [] });
    regexAllowed = true;
    last = "";
  };
  const endTag = (frame) => {
    if (frame.open > 0) frame.mode = "jsxText";
    else {
      frames.pop();
      regexAllowed = false;
      last = "value";
    }
  };
  for (;;) {
    if (i >= text.length) {
      const open = frames.find((f) => f.checkpoint);
      if (!open) break;
      const saved = open.checkpoint;
      notJsx.add(saved.i);
      comments.length = saved.comments;
      frames.length = 0;
      frames.push(...copyFrames(saved.frames));
      parens.length = 0;
      parens.push(...saved.parens);
      ({ i, regexAllowed, last } = saved);
      continue;
    }
    const frame = frames[frames.length - 1];
    const c = text[i], n = text[i + 1];
    if (frame.mode === "template") {
      if (c === "\\") i += 2;
      else if (c === "`") {
        frames.pop();
        regexAllowed = false;
        last = "value";
        i++;
      } else if (c === "$" && n === "{") {
        enterCode();
        i += 2;
      } else i++;
      continue;
    }
    if (frame.mode === "jsxText") {
      if (c === "{") {
        enterCode();
        i++;
      } else if (c === "<") {
        frame.mode = "jsxTag";
        frame.closing = n === "/";
        if (!frame.closing) frame.open++;
        i += frame.closing ? 2 : 1;
      } else i++;
      continue;
    }
    if (frame.mode === "jsxTag") {
      if (c === "/" && (n === "/" || n === "*")) {
        const close = n === "/" ? jsLineEnd(text, i) : text.indexOf("*/", i + 2);
        const end = close < 0 ? text.length : n === "/" ? close : close + 2;
        comments.push({ start: i, end });
        i = end;
      } else if (c === "'" || c === '"') {
        const close = text.indexOf(c, i + 1);
        i = close < 0 ? text.length : close + 1;
      } else if (c === "{") {
        enterCode();
        i++;
      } else if (c === "/" && n === ">") {
        frame.open--;
        i += 2;
        endTag(frame);
      } else if (c === ">") {
        if (frame.closing) frame.open--;
        i++;
        endTag(frame);
      } else i++;
      continue;
    }
    if (c === "<" && jsx && regexAllowed && !notJsx.has(i) && /[A-Za-z>]/.test(n ?? "") && !GENERIC_ARROW.test(text.slice(i, i + 80))) {
      const checkpoint = { i, comments: comments.length, frames: copyFrames(frames), parens: [...parens], regexAllowed, last };
      frames.push({ mode: "jsxTag", open: 1, closing: false, checkpoint });
      i++;
      continue;
    }
    const word = /[A-Za-z0-9_$]/.test(c);
    if (c === "/" && n === "/") {
      const end = jsLineEnd(text, i);
      comments.push({ start: i, end });
      i = end;
    } else if (c === "/" && n === "*") {
      const close = text.indexOf("*/", i + 2);
      const end = close < 0 ? text.length : close + 2;
      comments.push({ start: i, end });
      i = end;
    } else if (c === "'" || c === '"') {
      i = skipQuoted(text, i, c);
      regexAllowed = false;
      last = "value";
    } else if (c === "`") {
      frames.push({ mode: "template" });
      i++;
    } else if (c === "/" && regexAllowed) {
      let j = i + 1, inClass = false;
      while (j < text.length && !JS_LINE_BREAKS.has(text.charCodeAt(j)) && (inClass || text[j] !== "/")) {
        if (text[j] === "\\") j++;
        else if (text[j] === "[") inClass = true;
        else if (text[j] === "]") inClass = false;
        j++;
      }
      const runsIntoComment = text[j + 1] === "/" || text[j + 1] === "*";
      if (text[j] === "/" && !(runsIntoComment && /\s/.test(text[i + 1]))) {
        j++;
        while (/[A-Za-z]/.test(text[j] ?? "")) j++;
        i = j;
        regexAllowed = false;
        last = "value";
      } else {
        i++;
        regexAllowed = true;
        last = "/";
      }
    } else if (word) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_$]/.test(text[j])) j++;
      const expressionPosition = regexAllowed;
      const previous = last;
      last = text.slice(i, j);
      regexAllowed = REGEX_AFTER_WORD.has(last) && text[i - 1] !== ".";
      if (last === "function" && text[i - 1] !== ".") functionExpression = expressionPosition;
      else if (previous !== "function" && previous !== "*") functionExpression = null;
      if (text[i - 1] !== "." && (last === "case" || (last === "default" && /^\s*:/.test(text.slice(j, j + 40))))) {
        caseLabel = true;
        caseTernaries = 0;
      }
      i = j;
    } else if (/\s/.test(c)) {
      i++;
    } else if (c === "}" && !frame.blocks.length && frames.length > 1) {
      frames.pop();
      i++;
    } else if ((c === "+" || c === "-") && n === c) {
      i += 2;
    } else if (c === "?" && (n === "?" || (n === "." && !/\d/.test(text[i + 2] ?? "")))) {
      i += 2;
      regexAllowed = n === "?";
      last = c + n;
    } else {
      if (c === "{") frame.blocks.push(last === ")" && closedFunction === true ? false : blockOpens(last));
      if (c === "}") regexAllowed = frame.blocks.pop() ?? true;
      else if (c === "(") {
        parens.push({ condition: CONDITION_WORDS.has(last), fn: functionExpression });
        regexAllowed = true;
      } else if (c === ")") {
        const closed = parens.pop();
        regexAllowed = closed?.condition ?? false;
        closedFunction = closed?.fn ?? null;
      } else regexAllowed = c !== "]";
      if (c !== "*") functionExpression = null;
      last = c === ">" && text[i - 1] === "=" ? "=>" : c;
      if (caseLabel && c === "?") caseTernaries++;
      else if (caseLabel && c === ":") {
        if (caseTernaries > 0) caseTernaries--;
        else {
          caseLabel = false;
          last = ";";
        }
      }
      i++;
    }
  }
  return comments;
}

function scanCss(text) {
  const comments = [];
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      const end = close < 0 ? text.length : close + 2;
      comments.push({ start: i, end });
      i = end;
    } else if (c === "'" || c === '"') i = skipQuoted(text, i, c);
    else i++;
  }
  return comments;
}

const RAW_TEXT_ELEMENTS = new Set(["script", "style", "textarea", "title"]);

function scanHtml(text) {
  const comments = [];
  const lower = text.toLowerCase();
  for (let i = 0; i < text.length; ) {
    if (text.startsWith("<!--", i)) {
      const close = text.indexOf("-->", i + 4);
      const end = close < 0 ? text.length : close + 3;
      comments.push({ start: i, end });
      i = end;
    } else if (text[i] === "<" && /[A-Za-z/]/.test(text[i + 1] ?? "")) {
      const name = /^\/?([A-Za-z][\w-]*)/.exec(text.slice(i + 1, i + 64))?.[1]?.toLowerCase() ?? "";
      const closing = text[i + 1] === "/";
      let j = i + 1;
      while (j < text.length && text[j] !== ">") {
        if (text[j] === '"' || text[j] === "'") {
          const close = text.indexOf(text[j], j + 1);
          j = close < 0 ? text.length : close + 1;
        } else j++;
      }
      i = j + 1;
      if (!closing && RAW_TEXT_ELEMENTS.has(name)) {
        const close = lower.indexOf(`</${name}`, i);
        i = close < 0 ? text.length : close;
      }
    } else i++;
  }
  return comments;
}

function scanPy(text) {
  const comments = [];
  let i = text.startsWith("#!") ? lineEnd(text, 0) : 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "#") {
      const end = lineEnd(text, i);
      comments.push({ start: i, end });
      i = end;
    } else if (c === "'" || c === '"') {
      const triple = c.repeat(3);
      if (text.startsWith(triple, i)) {
        let j = i + 3;
        while (j < text.length && !text.startsWith(triple, j)) j += text[j] === "\\" ? 2 : 1;
        i = Math.min(j + 3, text.length);
      } else i = skipQuoted(text, i, c);
    } else i++;
  }
  return comments;
}

function dedent(line, indent) {
  return line.slice(Math.min(indent, /^ */.exec(line)[0].length));
}

function scanSh(text, indent = 0) {
  const comments = [];
  const to = text.length;
  let heredocs = [];
  const quoted = (j) => {
    while (j < to && text[j] !== '"') {
      if (text[j] === "\\") j += 2;
      else if (text[j] === "$" && text[j + 1] === "(" && text[j + 2] !== "(") j = code(j + 2, true);
      else j++;
    }
    return j + 1;
  };
  const logicalPrevious = (i) => {
    let k = i - 1;
    for (;;) {
      if (text[k] === "\n" && text[k - 1] === "\\") k -= 2;
      else if (text[k] === "\n" && text[k - 1] === "\r" && text[k - 2] === "\\") k -= 3;
      else return k < 0 ? null : text[k];
    }
  };
  const arithmeticEnd = (j) => {
    let level = 0;
    for (; j < to; j++) {
      if (text[j] === "(") level++;
      else if (text[j] === ")" && --level === 0) return j + 1;
    }
    return to;
  };
  const code = (i, nested) => {
    let depth = 0, cases = 0;
    while (i < to) {
      const c = text[i];
      const previous = logicalPrevious(i);
      const wordStart = previous === null || /[\s;&|()<>]/.test(previous);
      const keyword = wordStart ? /^(case|esac)(?![\w-])/.exec(text.slice(i, i + 5))?.[1] : undefined;
      if (keyword) {
        cases += keyword === "case" ? 1 : -1;
        i += keyword.length;
      } else if (text.startsWith("$((", i) || (wordStart && text.startsWith("((", i))) i = arithmeticEnd(c === "$" ? i + 1 : i);
      else if (c === ")" && cases > 0 && depth === 0) i++;
      else if (c === "\\") i += 2;
      else if (c === "'") {
        const close = text.indexOf("'", i + 1);
        i = close < 0 ? to : close + 1;
      } else if (c === "$" && text[i + 1] === "'") {
        let j = i + 2;
        while (j < to && text[j] !== "'") j += text[j] === "\\" ? 2 : 1;
        i = j + 1;
      } else if (c === '"') i = quoted(i + 1);
      else if (c === "#" && wordStart) {
        const end = lineEnd(text, i);
        comments.push({ start: i, end });
        i = end;
      } else if (c === "(") {
        depth++;
        i++;
      } else if (c === ")") {
        if (nested && depth === 0) return i + 1;
        depth--;
        i++;
      } else if (text.startsWith("<<", i) && text[i + 2] !== "<") {
        const m = /^<<(-?)[ \t]*(['"]?)([A-Za-z_][\w]*)\2/.exec(text.slice(i, i + 200));
        if (m) heredocs.push({ dash: Boolean(m[1]), word: m[3] });
        i += m ? m[0].length : 2;
      } else if (c === "\n" && heredocs.length) {
        i++;
        for (const { dash, word } of heredocs) {
          while (i < to) {
            const end = lineEnd(text, i);
            const line = text.slice(i, end);
            i = Math.min(text.indexOf("\n", end) + 1 || to, to);
            const own = dedent(line, indent);
            if ((dash ? own.replace(/^\t+/, "") : own) === word) break;
          }
        }
        heredocs = [];
      } else i++;
    }
    return i;
  };
  code(text.startsWith("#!") ? lineEnd(text, 0) : 0, false);
  return comments;
}

function yamlRecords(text) {
  const records = [];
  let start = 0;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    const indent = /^ */.exec(line)[0].length;
    const item = /^ *((?:- +)*)/.exec(line);
    const col = item[0].length;
    const entry = /^("[^"]*"|'[^']*'|[^\s#'"][^#]*?)\s*:(?:\s+(.*)|$)/.exec(line.slice(col));
    records.push({
      start,
      indent,
      col,
      dashCol: item[1] ? indent + item[1].lastIndexOf("-") : -1,
      blank: !line.trim() || line.trim().startsWith("#"),
      key: entry ? entry[1].replace(/^(['"])(.*)\1$/, "$2") : null,
      value: entry ? (entry[2] ?? "").replace(/\s+#.*$/, "").trim() : "",
    });
    start += raw.length + 1;
  }
  return records;
}

const RUN_SCANNERS = { sh: scanSh, bash: scanSh, pwsh: scanPs1, powershell: scanPs1, python: scanPy };

function runShell(records, index) {
  const col = records[index].col;
  const shellName = (record) => /^['"]?([^\s'"]+)/.exec(record.value)?.[1].toLowerCase() ?? "";
  const startsItem = (r) => r.dashCol === col - 2 && r.col === col;
  let first = index;
  for (let k = startsItem(records[index]) ? -1 : index - 1; k >= 0; k--) {
    const r = records[k];
    if (r.blank) continue;
    if (r.indent < col && !startsItem(r)) break;
    first = k;
    if (startsItem(r)) break;
  }
  let last = index;
  for (let k = index + 1; k < records.length && (records[k].blank || records[k].indent >= col); k++) last = k;
  for (let k = first; k <= last; k++) if (records[k].col === col && records[k].key === "shell") return shellName(records[k]);
  const parentOf = (k, below) => {
    for (let p = k - 1; p >= 0; p--) if (!records[p].blank && records[p].key !== null && records[p].col < below) return p;
    return -1;
  };
  const child = (parent, key) => {
    const parentIndent = parent < 0 ? -1 : records[parent].indent;
    let childCol = null;
    for (let k = parent + 1; k < records.length; k++) {
      const r = records[k];
      if (r.blank) continue;
      if (r.indent <= parentIndent && !(parent >= 0 && r.dashCol >= 0 && r.col > records[parent].col)) break;
      childCol ??= r.col;
      if (r.col === childCol && r.key === key) return k;
    }
    return -1;
  };
  const defaultShell = (mapping) => {
    const defaults = child(mapping, "defaults");
    const run = defaults < 0 ? -1 : child(defaults, "run");
    const shell = run < 0 ? -1 : child(run, "shell");
    return shell < 0 ? null : shellName(records[shell]);
  };
  const steps = parentOf(first, col);
  const job = steps < 0 ? -1 : parentOf(steps, records[steps].col);
  return (job >= 0 ? defaultShell(job) : null) ?? defaultShell(-1) ?? "sh";
}

function foldedComments(text, from, to, indent, scan) {
  const lines = [];
  for (let k = from; k < to; ) {
    const stop = lineEnd(text, k);
    lines.push({ start: k, end: stop, text: text.slice(k, stop) });
    k = Math.min(text.indexOf("\n", stop) + 1 || to, to);
  }
  const indentOf = (line) => /^ */.exec(line)[0].length;
  let value = "";
  const origin = [];
  lines.forEach((line, n) => {
    const blank = !line.text.trim();
    for (let k = line.start + (blank ? line.text.length : Math.min(indent, indentOf(line.text))); k < line.end; k++) {
      value += text[k];
      origin.push(k);
    }
    const next = lines[n + 1];
    const folds = next && !blank && next.text.trim() && indentOf(line.text) <= indent && indentOf(next.text) <= indent;
    value += folds ? " " : "\n";
    origin.push(line.end);
  });
  return scan(value, 0).map((c) => ({ start: origin[c.start], end: origin[c.end - 1] + 1 }));
}

function scanYaml(text) {
  const comments = [];
  let i = 0, quote = null, records = null, flow = 0;
  const valueStart = (code) => {
    const before = code.trimEnd(), last = before.slice(-1), spaced = before.length < code.length;
    if (!before.trim()) return true;
    if (spaced && (last === ":" || /^\s*(?:-\s+)*[-?]$/.test(before))) return true;
    if (flow === 0) return false;
    if (/[[{,]/.test(last)) return true;
    const lead = before.slice(0, -1);
    if (last === ":") return /["'\]}]$/.test(lead.trimEnd());
    return last === "?" && spaced && /(?:^|[[{,])\s*$/.test(lead);
  };
  while (i < text.length) {
    const lineStart = i;
    const end = lineEnd(text, i);
    const next = Math.min(text.indexOf("\n", end) + 1 || text.length, text.length);
    let code = "";
    for (let j = i; j < end; j++) {
      const c = text[j];
      if (quote) {
        if (quote === '"' && c === "\\") j++;
        else if (c === quote && quote === "'" && text[j + 1] === "'") j++;
        else if (c === quote) quote = null;
        code += c;
      } else if (c === "#" && (j === i || /\s/.test(text[j - 1]))) {
        comments.push({ start: j, end });
        break;
      } else {
        if ((c === "'" || c === '"') && valueStart(code)) quote = c;
        else if ((c === "[" || c === "{") && valueStart(code)) flow++;
        else if ((c === "]" || c === "}") && flow > 0) flow--;
        code += c;
      }
    }
    i = next;
    if (quote) continue;
    records ??= yamlRecords(text);
    const block = blockScalarComments(text, lineStart, i, code, records);
    if (!block) continue;
    comments.push(...block.comments);
    i = block.end;
  }
  return comments;
}

function blockScalarComments(text, lineStart, i, code, records, keyLineStart = lineStart) {
  const header = /^(\s*(?:-\s+)*)(?:(?:[^\s#][^#]*?)?:\s+)?(?:[!&]\S*\s+)*([|>])([-+1-9]*)\s*$/.exec(code);
  if (!header) return null;
  const comments = [];
  const parent = /^(\s*)(?:-\s+)*/.exec(code)[0].length + (/:\s+(?:[!&]\S*\s+)*[|>]/.test(code) ? 0 : -1);
  const indicator = /[1-9]/.exec(header[3]);
  const indentOf = (line) => /^ */.exec(line)[0].length;
  let content = indicator ? Math.max(parent, 0) + Number(indicator[0]) : null;
  let blockEnd = i;
  while (blockEnd < text.length) {
    const lineStop = lineEnd(text, blockEnd);
    const line = text.slice(blockEnd, lineStop);
    if (line.trim()) {
      content ??= indentOf(line) > parent ? indentOf(line) : Infinity;
      if (indentOf(line) < content) break;
    }
    blockEnd = Math.min(text.indexOf("\n", lineStop) + 1 || text.length, text.length);
  }
  const index = records.findIndex((r) => r.start === keyLineStart);
  const scan = records[index]?.key === "run" ? RUN_SCANNERS[runShell(records, index)] : undefined;
  const indent = Number.isFinite(content) ? content : 0;
  if (scan && header[2] === ">") comments.push(...foldedComments(text, i, blockEnd, indent, scan));
  else if (scan) for (const c of scan(text.slice(i, blockEnd), indent)) comments.push({ start: c.start + i, end: c.end + i });
  return { comments, end: blockEnd };
}

function scanYamlLexed(yaml, text) {
  const comments = [];
  const control = new Set([yaml.CST.DOCUMENT, yaml.CST.FLOW_END, yaml.CST.SCALAR]);
  let offset = 0, records = null, keep = null, keyLine = null;
  const lineOfOffset = (at) => text.lastIndexOf("\n", at - 1) + 1;
  for (const token of new yaml.Lexer().lex(text)) {
    if (control.has(token)) continue;
    const type = yaml.CST.tokenType(token);
    if (type === "map-value-ind") keyLine = lineOfOffset(offset);
    else if (!["space", "newline", "comment", "anchor", "tag", "block-scalar-header"].includes(type)) keyLine = null;
    if (keep === "header" && type === "newline") keep = "content";
    else if (keep === "content") keep = "after";
    else if (keep === "after" && type !== "comment" && type !== "newline" && type !== "space") keep = null;
    if (type === "comment") comments.push({ start: offset, end: offset + token.length, afterKeep: keep === "after" });
    else if (type === "block-scalar-header") {
      keep = token.includes("+") ? "header" : null;
      const lineStart = lineOfOffset(offset);
      const stop = lineEnd(text, offset);
      const next = Math.min(text.indexOf("\n", stop) + 1 || text.length, text.length);
      records ??= yamlRecords(text);
      const block = blockScalarComments(text, lineStart, next, text.slice(lineStart, offset + token.length), records, keyLine ?? lineStart);
      if (block) comments.push(...block.comments);
    }
    offset += token.length;
  }
  return comments;
}

function scanPs1(text, indent = 0, literals = null) {
  const comments = [];
  const literal = (start, end) => {
    literals?.push({ start, end });
    return end;
  };
  const hereClose = (j, quote) => {
    if (text[j] !== "\n") return -1;
    let k = j + 1;
    while (k - j - 1 < indent && text[k] === " ") k++;
    return text.startsWith(quote + "@", k) ? k + 2 : -1;
  };
  const expandable = (j, here) => {
    while (j < text.length) {
      const close = here ? hereClose(j, '"') : -1;
      if (close >= 0) return close;
      if (!here && text[j] === '"' && text[j + 1] !== '"') return j + 1;
      if (text[j] === "`" || (!here && text[j] === '"')) j += 2;
      else if (text[j] === "$" && text[j + 1] === "(") j = code(j + 2, true);
      else j++;
    }
    return text.length;
  };
  const code = (i, nested) => {
    let depth = 0;
    while (i < text.length) {
      const c = text[i];
      const tokenStart = i === 0 || /[\s;|&(){}]/.test(text[i - 1]);
      if (c === "<" && text[i + 1] === "#" && tokenStart) {
        const close = text.indexOf("#>", i + 2);
        const end = close < 0 ? text.length : close + 2;
        comments.push({ start: i, end });
        i = end;
      } else if (c === "#" && tokenStart) {
        const end = lineEnd(text, i);
        comments.push({ start: i, end });
        i = end;
      } else if (c === "`") i = literal(i, i + 2);
      else if (c === "@" && text[i + 1] === "'" && /^\r?\n/.test(text.slice(i + 2, i + 4))) {
        let line = text.indexOf("\n", i + 2);
        while (line >= 0 && hereClose(line, "'") < 0) line = text.indexOf("\n", line + 1);
        i = literal(i, line < 0 ? text.length : hereClose(line, "'"));
      } else if (c === "@" && text[i + 1] === '"' && /^\r?\n/.test(text.slice(i + 2, i + 4))) i = literal(i, expandable(i + 2, true));
      else if (c === "'") {
        let j = i + 1;
        while (j < text.length && !(text[j] === "'" && text[j + 1] !== "'")) j += text[j] === "'" ? 2 : 1;
        i = literal(i, j + 1);
      } else if (c === '"') i = literal(i, expandable(i + 1, false));
      else if (c === "(") {
        depth++;
        i++;
      } else if (c === ")") {
        if (nested && depth === 0) return i + 1;
        depth--;
        i++;
      } else i++;
    }
    return i;
  };
  code(0, false);
  return comments;
}

function longBracketLevel(text, i) {
  if (text[i] !== "[") return null;
  let j = i + 1;
  while (j < text.length && text[j] === "=") j++;
  return text[j] === "[" ? { level: j - i - 1, contentStart: j + 1 } : null;
}

function skipLongBracket(text, contentStart, level) {
  const close = `]${"=".repeat(level)}]`;
  const end = text.indexOf(close, contentStart);
  return end < 0 ? text.length : end + close.length;
}

const SD_LUAU_LINE_KEYWORD = /^(?:var|const|temp|local|external|type|export[ \t]+type)(?![A-Za-z0-9_])/;
const SD_LUAU_BLOCK_KEYWORD = /^(?:local[ \t]+)?function(?![A-Za-z0-9_])/;
const SD_HOT_COMMENT = /^--!(?:strict|nonstrict|nocheck|native|optimize|nolint)(?![A-Za-z0-9_])/;

function scanSd(text) {
  const comments = [];
  const frames = [{ mode: "story" }];
  let lineStart = 0;
  let i = 0;
  const wordAt = (pos) => {
    let j = pos;
    while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j++;
    return { word: text.slice(pos, j), end: j };
  };
  while (i < text.length) {
    const frame = frames[frames.length - 1];
    const c = text[i], n = text[i + 1];
    if (frame.mode === "luauInterp") {
      if (c === "\\") i += 2;
      else if (c === "`") {
        frames.pop();
        i++;
      } else if (c === "{") {
        frames.push({ mode: "luauBrace" });
        i++;
      } else i++;
      continue;
    }
    if (frame.mode === "story") {
      if (c === "\n") {
        i++;
        lineStart = i;
        continue;
      }
      if (i === lineStart) {
        let j = i;
        while (j < text.length && (text[j] === " " || text[j] === "\t")) j++;
        const slice = text.slice(j, j + 32);
        if (text[j] === "~") {
          frames.push({ mode: "luauLine" });
          i = j + 1;
          continue;
        }
        if (SD_LUAU_BLOCK_KEYWORD.test(slice)) {
          const m = SD_LUAU_BLOCK_KEYWORD.exec(slice);
          frames.push({ mode: "luauBlock", blocks: ["function"], expectExpr: false });
          i = j + m[0].length;
          continue;
        }
        if (SD_LUAU_LINE_KEYWORD.test(slice)) {
          const m = SD_LUAU_LINE_KEYWORD.exec(slice);
          frames.push({ mode: "luauLine" });
          i = j + m[0].length;
          continue;
        }
        if (SD_HOT_COMMENT.test(slice)) {
          const end = lineEnd(text, j);
          comments.push({ start: j, end });
          i = end;
          continue;
        }
      }
      if (c === "\\" && n && n !== "\r" && n !== "\n") {
        i += 2;
      } else if (c === "/" && n === "/" && (i + 2 >= text.length || /[ \t\r\n]/.test(text[i + 2]))) {
        const end = lineEnd(text, i);
        comments.push({ start: i, end });
        i = end;
      } else if (c === "/" && n === "*") {
        const close = text.indexOf("*/", i + 2);
        const end = close < 0 ? text.length : close + 2;
        comments.push({ start: i, end });
        i = end;
      } else if (c === "{") {
        frames.push({ mode: "luauBrace" });
        i++;
      } else {
        i++;
      }
      continue;
    }
    if (c === "\n") {
      i++;
      lineStart = i;
      if (frame.mode === "luauLine") frames.pop();
      continue;
    }
    if (c === "-" && n === "-") {
      const lb = longBracketLevel(text, i + 2);
      const end = lb ? skipLongBracket(text, lb.contentStart, lb.level) : lineEnd(text, i);
      comments.push({ start: i, end });
      i = end;
    } else if (c === '"' || c === "'") {
      i = skipQuoted(text, i, c);
      if (frame.mode === "luauBlock") frame.expectExpr = false;
    } else if (c === "`") {
      if (frame.mode === "luauBlock") frame.expectExpr = false;
      frames.push({ mode: "luauInterp" });
      i++;
    } else if (c === "[") {
      const lb = longBracketLevel(text, i);
      if (lb) {
        i = skipLongBracket(text, lb.contentStart, lb.level);
        if (frame.mode === "luauBlock") frame.expectExpr = false;
      } else {
        if (frame.mode === "luauBlock") frame.expectExpr = true;
        i++;
      }
    } else if (c === "{") {
      if (frame.mode === "luauBlock") frame.expectExpr = false;
      frames.push({ mode: "luauBrace" });
      i++;
    } else if (c === "}") {
      if (frame.mode === "luauBrace") frames.pop();
      i++;
    } else if (c === "(") {
      if (frame.mode === "luauBlock") frame.expectExpr = false;
      frames.push({ mode: "luauParen" });
      i++;
    } else if (c === ")") {
      if (frame.mode === "luauParen") frames.pop();
      i++;
    } else if (frame.mode === "luauBlock" && /[A-Za-z_]/.test(c)) {
      const { word, end } = wordAt(i);
      const standalone = i === 0 || !/[A-Za-z0-9_.:]/.test(text[i - 1]);
      if (standalone && (word === "function" || word === "do" || word === "repeat")) {
        frame.blocks.push(word);
        frame.expectExpr = false;
      } else if (standalone && word === "if") {
        frame.blocks.push(frame.expectExpr ? "if-expr" : "if-stmt");
        frame.expectExpr = true;
      } else if (standalone && word === "then") {
        frame.expectExpr = frame.blocks[frame.blocks.length - 1] === "if-expr";
      } else if (standalone && word === "else") {
        if (frame.blocks[frame.blocks.length - 1] === "if-expr") {
          frame.blocks.pop();
          frame.expectExpr = true;
        } else {
          frame.expectExpr = false;
        }
      } else if (standalone && word === "end") {
        while (frame.blocks[frame.blocks.length - 1] === "if-expr") frame.blocks.pop();
        frame.blocks.pop();
        frame.expectExpr = false;
        if (!frame.blocks.length) frames.pop();
      } else if (standalone && word === "until") {
        while (frame.blocks[frame.blocks.length - 1] === "if-expr") frame.blocks.pop();
        if (frame.blocks[frame.blocks.length - 1] === "repeat") frame.blocks.pop();
        frame.expectExpr = true;
        if (!frame.blocks.length) frames.pop();
      } else if (standalone && (word === "return" || word === "and" || word === "or" || word === "not" || word === "elseif")) {
        frame.expectExpr = true;
      } else {
        frame.expectExpr = false;
      }
      i = end;
    } else if (frame.mode === "luauBlock") {
      if (c === "." && n === ".") {
        frame.expectExpr = true;
        i += 2;
      } else {
        if (/[=,+*/%^<>~#:?-]/.test(c)) frame.expectExpr = true;
        else if (/[0-9;\]]/.test(c)) frame.expectExpr = false;
        i++;
      }
    } else {
      i++;
    }
  }
  return comments;
}

const RUST_WORD = /[\p{L}\p{N}_]+/uy;
const RUST_CHARACTER = /'(?:\\(?:u\{[^}]*\}|x..|[^])|[^\\'])'/uy;
const RUST_RAW_STRING = /(?:r|br|cr)(#*)"/y;

function matchAt(pattern, text, i) {
  pattern.lastIndex = i;
  return pattern.exec(text);
}

function rustBlockCommentEnd(text, i) {
  let depth = 0;
  while (i < text.length) {
    if (text.startsWith("/*", i)) {
      depth++;
      i += 2;
    } else if (text.startsWith("*/", i)) {
      i += 2;
      if (--depth === 0) return i;
    } else i++;
  }
  return text.length;
}

function scanRs(text, literals = null) {
  const comments = [];
  let i = /^#!(?!\s*\[)/.test(text) ? lineEnd(text, 0) : 0;
  const literal = (end) => {
    literals?.push({ start: i, end });
    i = end;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      const end = text[i + 1] === "/" ? lineEnd(text, i) : rustBlockCommentEnd(text, i);
      comments.push({ start: i, end });
      i = end;
      continue;
    }
    const raw = matchAt(RUST_RAW_STRING, text, i);
    if (raw) {
      const close = text.indexOf(`"${raw[1]}`, i + raw[0].length);
      literal(close < 0 ? text.length : close + 1 + raw[1].length);
    } else if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      literal(Math.min(j + 1, text.length));
    } else {
      const character = matchAt(RUST_CHARACTER, text, i);
      if (character) literal(i + character[0].length);
      else i += matchAt(RUST_WORD, text, i)?.[0].length ?? 1;
    }
  }
  return comments;
}

const SCANNERS = { rs: scanRs, js: scanJs, css: scanCss, html: scanHtml, py: scanPy, sh: scanSh, yaml: scanYaml, ps1: scanPs1, sd: scanSd };

const defaultRoot = path.resolve(here, "../..");
const moduleCaches = { typescript: new Map(), yaml: new Map() };

function resolveFrom(base, name) {
  try {
    nodeModule.enableCompileCache?.();
    const require = nodeModule.createRequire(path.join(base, "package.json"));
    const resolved = require.resolve(name);
    if (path.relative(base, resolved).startsWith("..")) return null;
    return require(resolved);
  } catch {
    return null;
  }
}

function loadModule(name, root) {
  const cache = moduleCaches[name];
  if (cache.has(root)) return cache.get(root);
  let loaded = resolveFrom(root, name);
  if (!loaded) {
    const main = mainCheckout(root);
    if (main && path.resolve(main) !== path.resolve(root)) loaded = resolveFrom(main, name);
  }
  cache.set(root, loaded);
  return loaded;
}

function mainCheckout(root) {
  const result = spawnSync("git", ["-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", windowsHide: true, timeout: 15000 });
  return result.status === 0 && result.stdout.trim() ? path.dirname(path.resolve(result.stdout.trim())) : null;
}

export function loadTypescript(root = defaultRoot) {
  return loadModule("typescript", root);
}

export function loadYaml(root = defaultRoot) {
  const yaml = loadModule("yaml", root);
  return yaml?.Lexer && yaml.CST?.tokenType ? yaml : null;
}

function scanTypescript(ts, text, file) {
  const extension = path.posix.extname(posix(file)).toLowerCase();
  const kind = extension === ".tsx" ? ts.ScriptKind.TSX : extension === ".ts" ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const source = ts.createSourceFile(posix(file), text, ts.ScriptTarget.Latest, false, kind);
  const { SyntaxKind } = ts;
  const regexStarts = new Set(), templateStarts = new Set(), literalEnds = new Map();
  const visit = (node, parent) => {
    if (node.kind === SyntaxKind.RegularExpressionLiteral) regexStarts.add(node.getStart(source));
    else if (node.kind === SyntaxKind.TemplateMiddle || node.kind === SyntaxKind.TemplateTail) templateStarts.add(node.getStart(source));
    else if (node.kind === SyntaxKind.JsxText || (node.kind === SyntaxKind.StringLiteral && parent?.kind === SyntaxKind.JsxAttribute)) literalEnds.set(node.kind === SyntaxKind.JsxText ? node.pos : node.getStart(source), node.end);
    ts.forEachChild(node, (child) => visit(child, node));
  };
  visit(source);
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, kind === ts.ScriptKind.TSX || kind === ts.ScriptKind.JS ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard, text);
  const tokenStart = () => (scanner.getTokenStart ?? scanner.getTokenPos).call(scanner);
  const moveTo = (position) => (scanner.resetTokenState ?? scanner.setTextPos).call(scanner, position);
  const comments = [];
  for (let token = scanner.scan(); token !== SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    const start = tokenStart();
    if (literalEnds.has(start)) moveTo(literalEnds.get(start));
    else if (token === SyntaxKind.SingleLineCommentTrivia || token === SyntaxKind.MultiLineCommentTrivia) comments.push({ start, end: scanner.getTextPos() });
    else if ((token === SyntaxKind.SlashToken || token === SyntaxKind.SlashEqualsToken) && regexStarts.has(start)) scanner.reScanSlashToken();
    else if (token === SyntaxKind.CloseBraceToken && templateStarts.has(start)) scanner.reScanTemplateToken(false);
  }
  return comments;
}

function scanFamily(text, file, family, options) {
  if (family === "yaml") {
    const yaml = options.scanner === "fallback" ? null : loadYaml(options.root ?? defaultRoot);
    if (yaml) return { scanner: "the yaml package's lexer", comments: scanYamlLexed(yaml, text) };
    return { scanner: "the fallback YAML scanner, since yaml does not resolve from this checkout or its main checkout", comments: scanYaml(text) };
  }
  if (family !== "js") return { scanner: `the ${family} scanner`, comments: SCANNERS[family](text) };
  const ts = options.scanner === "fallback" ? null : loadTypescript(options.root ?? defaultRoot);
  if (ts) return { scanner: `TypeScript ${ts.version}`, comments: scanTypescript(ts, text, file) };
  return { scanner: "the fallback JavaScript scanner, since typescript does not resolve from this checkout or its main checkout", comments: scanJs(text, /\.tsx$/i.test(posix(file))) };
}

export function scanComments(text, file, options = {}) {
  const family = familyOf(file);
  if (!family) return [];
  const { starts, ends, lineOf } = lineIndex(text, family === "js");
  const { scanner, comments } = scanFamily(text, file, family, options);
  return comments
    .sort((a, b) => a.start - b.start)
    .map(({ start, end, afterKeep }) => {
      const line = lineOf(start), endLine = lineOf(Math.max(start, end - 1));
      const lineStart = starts[line];
      return { start, end, line: line + 1, endLine: endLine + 1, column: start - lineStart, lineStart, lineStop: ends[endLine], text: text.slice(start, end), scanner, ...(afterKeep ? { afterKeep } : {}) };
    });
}

export function bodyLines(comment) {
  const longLuau = /^--\[(=*)\[/.exec(comment);
  const delimited = longLuau
    ? [longLuau[0], `]${longLuau[1]}]`]
    : [["/*", "*/"], ["<!--", "-->"], ["<#", "#>"], ["//", ""], ["--", ""], ["#", ""]].find(([open]) => comment.startsWith(open));
  let body = comment.slice(delimited[0].length);
  if (delimited[1] && body.endsWith(delimited[1])) body = body.slice(0, -delimited[1].length);
  return body.split(/\r?\n/).map((line) => line.trim().replace(/^\*+(?!\/)\s*/, "").trim()).filter(Boolean);
}

const dependencyCache = new Map();

function dependencies(root) {
  if (dependencyCache.has(root)) return dependencyCache.get(root);
  const found = { external: new Set(), workspace: new Set() };
  const listed = spawnSync("git", ["-C", root, "ls-files", "-z", "--", "*package-lock.json"], { encoding: "utf8", windowsHide: true });
  const lockfiles = listed.status === 0 ? listed.stdout.split("\0").filter((f) => path.posix.basename(f) === "package-lock.json") : ["package-lock.json"];
  for (const lockfile of lockfiles) {
    let lock;
    try {
      lock = JSON.parse(fs.readFileSync(path.join(root, lockfile), "utf8"));
    } catch {
      continue;
    }
    for (const [key, entry] of Object.entries(lock.packages ?? {})) {
      const marker = key.lastIndexOf("node_modules/");
      if (marker < 0) {
        if (key) found.workspace.add(path.posix.basename(key));
        if (entry?.name) found.workspace.add(entry.name);
        continue;
      }
      const name = key.slice(marker + "node_modules/".length);
      if (entry?.link) {
        found.workspace.add(name);
        found.workspace.add(name.replace(/^@[^/]+\//, ""));
      } else found.external.add(name);
    }
  }
  for (const [name, sourced] of cargoPackages(root)) (sourced ? found.external : found.workspace).add(name);
  dependencyCache.set(root, found);
  return found;
}

function cargoPackages(root) {
  let lock;
  try {
    lock = fs.readFileSync(path.join(root, "Cargo.lock"), "utf8");
  } catch {
    return [];
  }
  return lock.split(/^\[\[package\]\]\r?$/m).slice(1).map((entry) => [/^name = "([^"]+)"/m.exec(entry)?.[1], /^source = "/m.test(entry)]);
}

function workaroundNameReason(name, root) {
  if (platforms.has(name.toLowerCase())) return null;
  const { external, workspace } = dependencies(root);
  if (external.has(name)) return null;
  if (workspace.has(name)) return `\`${name}\` is a package of this repository, and a quirk of the repository's own code is a defect to fix or ticket, never a workaround to record beside the code`;
  return `\`${name}\` is neither a dependency in a package-lock.json or the Cargo.lock nor a platform listed in .agents/hooks/${configFile}`;
}

function licenceNotice(lines) {
  const body = lines.join("\n");
  return licences.some(({ form }) => form.test(body));
}

const POWERSHELL_HELP_ARGUMENT = new Map([
  ["SYNOPSIS", false], ["DESCRIPTION", false], ["PARAMETER", true], ["EXAMPLE", false], ["INPUTS", false], ["OUTPUTS", false],
  ["NOTES", false], ["LINK", false], ["COMPONENT", false], ["ROLE", false], ["FUNCTIONALITY", false],
  ["FORWARDHELPTARGETNAME", true], ["FORWARDHELPCATEGORY", true], ["REMOTEHELPRUNSPACE", true], ["EXTERNALHELP", true],
]);
const POWERSHELL_HELP = "comment-based help Get-Help reads";

function powershellHelp(text) {
  if (!text.startsWith("<#") || !text.endsWith("#>")) return false;
  let keywords = 0;
  for (const raw of text.slice(2, -2).split(/\r?\n/)) {
    const line = raw.trim();
    const keyword = /^\.([A-Za-z]+)(?:[ \t]+(\S.*))?$/.exec(line);
    if (!keyword) {
      if (line && !keywords) return false;
      continue;
    }
    const argument = POWERSHELL_HELP_ARGUMENT.get(keyword[1].toUpperCase());
    if (argument === undefined || argument !== Boolean(keyword[2])) return false;
    keywords++;
  }
  return keywords > 0;
}

function structureOf(text, scan) {
  const literals = [];
  const chars = text.split("");
  const blank = (spans, fill) => {
    for (const { start, end } of spans) for (let i = start; i < end && i < chars.length; i++) if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = fill;
  };
  blank(scan(text, literals), " ");
  blank(literals, "_");
  return chars.join("");
}

const powershellStructure = (text) => structureOf(text, (source, literals) => scanPs1(source, 0, literals));

const RUST_DOC = "a doc comment rustdoc reads";
const RUST_SAFETY = "a safety note Clippy reads";

function opensUnsafe(code, end) {
  const gap = /^[ \t]*\r?\n[ \t]*(?=\S)/.exec(code.slice(end));
  if (!gap) return false;
  const start = end + gap[0].length;
  let depth = 0, generics = 0;
  for (let i = start; i < code.length; i++) {
    const c = code[i];
    const structPattern = c === "{" && /\blet\b[^=]*$/.test(code.slice(start, i));
    if (c === "{" && !structPattern) return /(?<![\w#])unsafe\s*$/.test(code.slice(start, i));
    if (c === "i" && depth === 0 && /(?<![\w#])unsafe\s+$/.test(code.slice(start, i)) && /^impl\b/.test(code.slice(i, i + 5))) return true;
    if (c === "(" || c === "[" || structPattern) depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "<"&& /[\w:]/.test(code[i - 1])) generics++;
    else if (c === ">" && generics > 0 && !/[-=]/.test(code[i - 1])) generics--;
    const ends = c === ";" || (c === "," && generics === 0 && /^[ \t]*\r?\n/.test(code.slice(i + 1)));
    if (depth < 0 || (depth === 0 && ends)) return false;
  }
  return false;
}

function judgeSafetyNotes(text, comments, single) {
  let code = null;
  comments.forEach((note, k) => {
    if (note.reason !== RUST_SAFETY) return;
    const members = [note];
    for (const next of comments.slice(k + 1)) {
      const last = members[members.length - 1];
      if (!single(next) || next.reason === RUST_DOC || next.line !== last.endLine + 1 || next.column !== note.column) break;
      members.push(next);
    }
    if (single(note) && opensUnsafe((code ??= structureOf(text, scanRs)), members[members.length - 1].end)) {
      for (const member of members.slice(1)) if (member.kind === "refused") Object.assign(member, { kind: "directive", reason: `continues the safety note on line ${note.line}` });
    } else Object.assign(note, { kind: "refused", reason: "a safety note anywhere but on the lines directly before an `unsafe` block or impl" });
  });
}

function openingBrace(code, from) {
  let depth = 0;
  for (let i = from - 1; i >= 0; i--) {
    if (code[i] === "}") depth++;
    else if (code[i] === "{" && depth-- === 0) return i;
  }
  return -1;
}

function opensFunction(code, brace) {
  let i = brace - 1;
  while (i >= 0 && /\s/.test(code[i])) i--;
  if (code[i] === ")") {
    for (let depth = 0; i >= 0; i--) {
      if (code[i] === ")") depth++;
      else if (code[i] === "(" && --depth === 0) break;
    }
    if (i < 0) return false;
    i--;
    while (i >= 0 && /\s/.test(code[i])) i--;
  }
  return /(?:^|[\s;])(?:function|filter|workflow)[ \t]+[^\s{}()]+$/i.test(code.slice(0, i + 1));
}

function powershellHelpPlaced(code, comment) {
  const before = code.slice(0, comment.start);
  const after = code.slice(comment.end);
  if (!before.trim() || !after.trim()) return true;
  if (/^[ \t]*(?:\r?\n[ \t]*){1,2}(?:function|filter|workflow)[ \t]/i.test(after)) return true;
  const open = openingBrace(code, comment.start);
  if (open < 0 || !opensFunction(code, open)) return false;
  return !before.slice(open + 1).trim() || /^\s*\}/.test(after);
}

const JS_DOC_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);

function jsdocTypescript(file, options) {
  if (!JS_DOC_EXTENSIONS.has(path.posix.extname(posix(file)).toLowerCase())) return null;
  return options.scanner === "fallback" ? null : loadTypescript(options.root ?? defaultRoot);
}

function readTag(ts, tag) {
  const { SyntaxKind: K } = ts;
  if (tag.kind === K.JSDocParameterTag || tag.kind === K.JSDocPropertyTag || tag.kind === K.JSDocReturnTag) return Boolean(tag.typeExpression);
  const read = ["JSDocTypeTag", "JSDocTypedefTag", "JSDocTemplateTag", "JSDocCallbackTag", "JSDocSatisfiesTag", "JSDocThisTag", "JSDocEnumTag", "JSDocImportTag", "JSDocOverloadTag", "JSDocAugmentsTag", "JSDocImplementsTag", "JSDocPrivateTag", "JSDocProtectedTag", "JSDocPublicTag", "JSDocReadonlyTag", "JSDocOverrideTag", "JSDocDeprecatedTag", "JSDocClassTag"];
  return read.some((name) => K[name] !== undefined && tag.kind === K[name]);
}

function jsdocTags(ts, comment) {
  const source = ts.createSourceFile("probe.js", `${comment}\nvar probe;`, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const docs = source.statements[0]?.jsDoc;
  const doc = docs?.[docs.length - 1];
  if (!doc || doc.end !== comment.length) return null;
  const prose = typeof doc.comment === "string" ? doc.comment : (doc.comment ?? []).map((part) => source.text.slice(part.pos, part.end)).join("");
  const tags = (doc.tags ?? []).map((tag) => ({
    read: readTag(ts, tag),
    text: source.text.slice(tag.getStart(source), tag.end).replace(/\s+$/, "").replace(/(?:\r\n|[\n\r])[ \t]*\*$/, "").replace(/\s+$/, ""),
  }));
  return { prose: prose.trim(), tags };
}

function jsdocKeptTags(comment, file, options) {
  if (!comment.startsWith("/**")) return null;
  const ts = jsdocTypescript(file, options);
  if (!ts) return /(?:^|\s)@[A-Za-z]/.test(comment) && JS_DOC_EXTENSIONS.has(path.posix.extname(posix(file)).toLowerCase()) ? { whole: true } : null;
  const parsed = jsdocTags(ts, comment);
  const kept = parsed?.tags.filter((t) => t.read).map((t) => t.text) ?? [];
  return kept.length ? { kept } : null;
}

export function classifyComment(text, file, options = {}) {
  const root = options.root ?? defaultRoot;
  const rel = posix(file);
  if (exemptPath(rel)) return { kind: "exempt", reason: `${rel} is under a path the rule exempts` };
  const extension = path.posix.extname(rel).toLowerCase();
  if (!FAMILIES[extension]) return { kind: "exempt", reason: `${extension || rel} is not a code file type the rule covers` };
  if (extension === ".rs" && /^\/\/(?:\/(?!\/)|!)/.test(text)) return { kind: "directive", reason: RUST_DOC };
  const lines = bodyLines(text);
  if (!lines.length) return { kind: "refused", reason: "an empty comment" };
  if (licenceNotice(lines)) return { kind: "licence", reason: "a licence or copyright notice" };
  if (/^workaround\b/i.test(lines[0])) {
    const marker = /^workaround\(([^()\s]+)\):\s*\S/.exec(lines[0]);
    if (!marker) return { kind: "refused", reason: "a workaround note takes the form `workaround(<name>): <what the dependency or platform does wrong, with the version or link that retires the note>`" };
    const reason = workaroundNameReason(marker[1], root);
    return reason ? { kind: "refused", reason } : { kind: "workaround", reason: `a workaround note for \`${marker[1]}\`` };
  }
  if (extension === ".rs") {
    if (/^\/\/ SAFETY:\s*\S/.test(text)) return { kind: "directive", reason: RUST_SAFETY };
    return { kind: "refused", reason: "none of a `///` or `//!` doc comment, a `// SAFETY: ...` note and a `workaround(<name>):` note" };
  }
  if (text.startsWith("/**")) {
    const ts = jsdocTypescript(rel, options);
    const parsed = ts && jsdocTags(ts, text);
    if (parsed?.tags.length && !parsed.prose && parsed.tags.every((t) => t.read)) return { kind: "directive", reason: "JSDoc tags TypeScript reads" };
  }
  if (extension === ".ps1" && powershellHelp(text)) return { kind: "directive", reason: POWERSHELL_HELP };
  const commentDirective = commentDirectives.find((d) => (!d.extensions || d.extensions.includes(extension)) && d.form.test(text));
  if (commentDirective) return { kind: "directive", reason: "a directive a tool reads", ...(commentDirective.firstLines && { firstLines: commentDirective.firstLines }), ...(commentDirective.startOfLine && { startOfLine: true }) };
  if (lines.every((line) => directiveLine(line, extension))) return { kind: "directive", reason: "a directive a tool reads" };
  return { kind: "refused", reason: "neither a directive a tool reads nor a `workaround(<name>):` note" };
}

function directiveLine(line, extension) {
  return directives.some((d) => (!d.extensions || d.extensions.includes(extension)) && d.form.test(line));
}

function throughBlockLine(line, extension) {
  return line !== undefined && directives.some((d) => d.throughBlock && (!d.extensions || d.extensions.includes(extension)) && d.form.test(line));
}

export function judgeComments(text, file, options = {}) {
  const comments = scanComments(text, file, options);
  const single = (c) => !c.text.startsWith("/*") && !c.text.startsWith("<") && !/^--\[=*\[/.test(c.text) && c.line === c.endLine && !text.slice(c.lineStart, c.start).trim();
  const extension = path.posix.extname(posix(file)).toLowerCase();
  let previous = null, block = null, structure = null;
  for (const comment of comments) {
    Object.assign(comment, classifyComment(comment.text, file, options));
    if (comment.reason === POWERSHELL_HELP && !powershellHelpPlaced((structure ??= powershellStructure(text)), comment)) Object.assign(comment, { kind: "refused", reason: "comment-based help where Get-Help does not read it" });
    if (comment.firstLines && comment.line > comment.firstLines) Object.assign(comment, { kind: "refused", reason: `a directive its tool reads only in a file's first ${comment.firstLines} lines` });
    if (comment.startOfLine && comment.column !== 0) Object.assign(comment, { kind: "refused", reason: "a directive its tool reads only at the start of a line" });
    if (block && single(comment) && comment.line === previous.endLine + 1) {
      if (comment.kind === "refused") Object.assign(comment, { kind: "directive", reason: `continues the directive on line ${block.line}, whose reader takes the rest of its comment block` });
    } else block = null;
    if (!block && comment.kind === "directive" && single(comment) && throughBlockLine(bodyLines(comment.text)[0], extension)) block = comment;
    if (comment.kind === "refused" && previous?.kind === "workaround" && single(comment) && single(previous) && comment.line === previous.endLine + 1 && comment.column === previous.column) {
      comment.kind = "workaround";
      comment.reason = `continues the workaround note on line ${previous.line}`;
    }
    previous = comment;
  }
  judgeSafetyNotes(text, comments, single);
  const runs = [];
  for (const comment of comments) {
    const run = runs[runs.length - 1], last = run?.[run.length - 1];
    if (!single(comment) || comment.reason === RUST_DOC) continue;
    if (last && comment.line === last.endLine + 1 && comment.column === last.column) run.push(comment);
    else runs.push([comment]);
  }
  for (const run of runs) {
    const paragraphs = [];
    let current = null;
    for (const comment of run) {
      if (!bodyLines(comment.text).length) {
        paragraphs.push({ separator: comment });
        current = null;
      } else if (current) current.members.push(comment);
      else paragraphs.push((current = { members: [comment] }));
    }
    for (const p of paragraphs) {
      if (!p.members) continue;
      p.licence = p.members.length > 1 ? licenceNotice(p.members.flatMap((c) => bodyLines(c.text))) : p.members[0].kind === "licence";
      if (p.licence) for (const c of p.members) if (c.kind === "refused") Object.assign(c, { kind: "licence", reason: `part of the licence notice on line ${p.members[0].line}` });
    }
    paragraphs.forEach((p, k) => {
      if (!p.separator) return;
      const before = paragraphs.slice(0, k).reverse().find((q) => q.members);
      const after = paragraphs.slice(k + 1).find((q) => q.members);
      if (before?.licence && after?.licence) Object.assign(p.separator, { kind: "licence", reason: `separates the licence notice on line ${before.members[0].line}` });
    });
  }
  return comments;
}

export function refusedComments(text, file, options = {}) {
  return judgeComments(text, file, options)
    .filter((c) => c.kind === "refused")
    .map(({ line, endLine, text: comment, reason, scanner }) => ({ line, endLine, text: comment, reason, scanner }));
}

function emptyJsxContainers(text, file, options) {
  const extension = path.posix.extname(posix(file)).toLowerCase();
  if (familyOf(file) !== "js" || extension === ".ts") return [];
  const ts = options.scanner === "fallback" ? null : loadTypescript(options.root ?? defaultRoot);
  if (!ts) return [];
  const { SyntaxKind } = ts;
  const source = ts.createSourceFile(posix(file), text, ts.ScriptTarget.Latest, false, extension === ".tsx" ? ts.ScriptKind.TSX : ts.ScriptKind.JS);
  const blank = (node) => !node || node.kind !== SyntaxKind.JsxText || !text.slice(node.pos, node.end).trim();
  const found = [];
  const visit = (node) => {
    if (node.kind === SyntaxKind.JsxElement || node.kind === SyntaxKind.JsxFragment) {
      const children = node.children;
      children.forEach((child, k) => {
        if (child.kind === SyntaxKind.JsxExpression && !child.expression && !child.dotDotDotToken && blank(children[k - 1]) && blank(children[k + 1])) found.push({ start: child.getStart(source), end: child.end });
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

export function stripComments(text, file, options = {}) {
  const judged = judgeComments(text, file, options);
  const refused = judged.filter((c) => c.kind === "refused");
  if (!refused.length) return text;
  const family = familyOf(file);
  if (family === "html") {
    let out = "", at = 0;
    for (const c of refused) {
      out += text.slice(at, c.start);
      at = c.end;
    }
    return out + text.slice(at);
  }
  const cuts = [];
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const removals = [];
  for (const c of refused) {
    const jsdoc = family === "js" ? jsdocKeptTags(c.text, file, options) : null;
    if (jsdoc?.whole) continue;
    if (!jsdoc) {
      removals.push(c);
      continue;
    }
    const kept = jsdoc.kept;
    const before = text.slice(c.lineStart, c.start);
    const alone = /^[ \t]*$/.test(before);
    const pad = alone ? before : "";
    const breaks = /[\n\r\u2028\u2029]/.test(c.text);
    const single = kept.length === 1 && !/[\n\r]/.test(kept[0]) && (alone || !breaks);
    const block = kept.map((tag) => tag.split(/\r\n|[\n\r]/).map((line, k) => (k ? line : `${pad} * ${line}`)).join(eol)).join(eol);
    const replacement = single ? `/** ${kept[0]} */` : `/**${eol}${block}${eol}${pad} */`;
    cuts.push({ from: c.start, to: c.end, replacement, rewrite: true });
  }
  const removed = new Uint8Array(text.length);
  for (const c of removals) removed.fill(1, c.start, c.end);
  const code = (from, to) => {
    for (let k = from; k < to; k++) if (!removed[k] && !/\s/.test(text[k])) return true;
    return false;
  };
  const { starts, ends, lineOf } = lineIndex(text, family === "js");
  const nextLine = (offset) => starts[lineOf(offset) + 1] ?? text.length;
  for (const c of removals) {
    const leading = code(c.lineStart, c.start), following = code(c.end, c.lineStop);
    if (!leading && !following) cuts.push({ from: c.lineStart, to: nextLine(c.lineStop), whole: true, afterKeep: c.afterKeep });
    else if (!following) {
      let from = c.start;
      while (from > c.lineStart && /[ \t]/.test(text[from - 1])) from--;
      cuts.push({ from, to: c.end });
    } else if (!["js", "sd", "rs"].includes(family) && leading) {
      cuts.push({ from: c.start, to: c.end });
    } else {
      let from = c.start, to = c.end;
      while (to < text.length && /[ \t]/.test(text[to])) to++;
      if (leading) while (from > c.lineStart && /[ \t]/.test(text[from - 1])) from--;
      const joins = leading && !/[([{]/.test(text[from - 1]) && !/[)\]},;]/.test(text[to]);
      const breaks = leading && (/[\n\r]/.test(c.text) || [0x2028, 0x2029].some((code) => c.text.includes(String.fromCharCode(code))));
      cuts.push({ from, to, replacement: breaks ? "\n" : joins ? " " : "" });
    }
  }
  for (const box of family === "js" ? emptyJsxContainers(text, file, options) : []) {
    const inside = judged.filter((c) => c.start > box.start && c.end < box.end);
    if (!inside.length || inside.some((c) => !removals.includes(c))) continue;
    const first = lineOf(box.start), last = lineOf(box.end - 1);
    if (text.slice(starts[first], box.start).trim() || text.slice(box.end, ends[last]).trim()) continue;
    cuts.push({ from: starts[first], to: nextLine(box.end - 1), whole: true });
  }
  cuts.sort((a, b) => a.from - b.from);
  const strength = (replacement) => ["", " ", "\n"].indexOf(replacement ?? "");
  const merged = [];
  for (const cut of cuts) {
    const last = merged[merged.length - 1];
    if (last && (cut.from < last.to || (cut.from === last.to && !cut.rewrite && !last.rewrite))) {
      last.to = Math.max(last.to, cut.to);
      last.whole ||= cut.whole;
      last.afterKeep ||= cut.afterKeep;
      if (strength(cut.replacement) > strength(last.replacement)) last.replacement = cut.replacement;
    } else merged.push({ ...cut });
  }
  const blankLine = (k) => k >= 0 && k < starts.length && !text.slice(starts[k], ends[k]).trim();
  const lineText = (k) => (k >= 0 && k < starts.length ? text.slice(starts[k], ends[k]) : "");
  for (const cut of merged) {
    if (!cut.whole) continue;
    if (cut.afterKeep) {
      while (cut.to < text.length && blankLine(lineOf(cut.to))) cut.to = nextLine(cut.to);
      continue;
    }
    const first = lineOf(cut.from);
    const after = cut.to < text.length ? lineOf(cut.to) : -1;
    const blankBefore = first === 0 || blankLine(first - 1);
    if (blankBefore && after >= 0 && blankLine(after)) cut.to = nextLine(cut.to);
    else if (cut.to >= text.length && first > 0 && blankLine(first - 1)) cut.from = starts[first - 1];
    else if (first > 0 && /[{([]\s*$/.test(lineText(first - 1)) && after >= 0 && blankLine(after)) cut.to = nextLine(cut.to);
    else if (first > 0 && blankLine(first - 1) && after >= 0 && /^\s*[})\]]/.test(lineText(after))) cut.from = starts[first - 1];
  }
  let out = "", at = 0;
  for (const cut of merged) {
    if (cut.to <= at) continue;
    out += text.slice(at, Math.max(at, cut.from)) + (cut.replacement ?? "");
    at = cut.to;
  }
  return out + text.slice(at);
}

function checkoutRoot(file) {
  for (let dir = path.dirname(file); ; ) {
    if (fs.existsSync(path.join(dir, ".git"))) return fs.existsSync(path.join(dir, ".agents/hooks", configFile)) ? dir : null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function applyEdits(before, edits) {
  let after = before;
  for (const edit of edits) {
    const oldText = String(edit?.old_string ?? "").replace(/\r\n/g, "\n");
    const newText = String(edit?.new_string ?? "").replace(/\r\n/g, "\n");
    if (!oldText) {
      if (after) return null;
      after = newText;
      continue;
    }
    const index = after.indexOf(oldText);
    if (index < 0) return null;
    after = edit.replace_all ? after.split(oldText).join(newText) : after.slice(0, index) + newText + after.slice(index + oldText.length);
  }
  return after;
}

function findLines(lines, wanted, from) {
  const fits = (at, same) => wanted.every((line, k) => same(lines[at + k] ?? "", line));
  for (const same of [(a, b) => a === b, (a, b) => a.trimEnd() === b.trimEnd(), (a, b) => a.trim() === b.trim()]) {
    for (let at = from; at + wanted.length <= lines.length; at++) if (fits(at, same)) return at;
  }
  return -1;
}

function applyHunks(before, hunks) {
  const lines = before.split("\n");
  let cursor = 0;
  for (const hunk of hunks) {
    for (const anchor of hunk.anchors) {
      const found = findLines(lines, [anchor], cursor);
      if (found < 0) return null;
      cursor = found + 1;
    }
    const old = hunk.lines.filter((l) => l.op !== "+").map((l) => l.text);
    const replacement = hunk.lines.filter((l) => l.op !== "-").map((l) => l.text);
    const end = lines.length - (lines[lines.length - 1] === "" ? 1 : 0);
    const at = !old.length ? end : hunk.eof ? (findLines(lines.slice(0, end), old, Math.max(cursor, end - old.length)) === end - old.length ? end - old.length : -1) : findLines(lines, old, cursor);
    if (at < 0) return null;
    lines.splice(at, old.length, ...replacement);
    cursor = at + replacement.length;
  }
  return lines.join("\n");
}

const commentKey = (comment) => comment.text.replace(/\s+/g, " ").trim();

function introducedRefusal(before, after, rel, root) {
  const existing = new Map();
  for (const c of scanComments(before, rel, { root })) existing.set(commentKey(c), (existing.get(commentKey(c)) ?? 0) + 1);
  return judgeComments(after, rel, { root }).find((c) => {
    const key = commentKey(c);
    if (existing.get(key) > 0) {
      existing.set(key, existing.get(key) - 1);
      return false;
    }
    return c.kind === "refused";
  });
}

function fragmentRefusal(lines, rel, root) {
  const removed = new Map();
  for (const l of lines) if (l.op === "-") removed.set(l.text.trim(), (removed.get(l.text.trim()) ?? 0) + 1);
  const shown = lines.filter((l) => l.op !== "-");
  const introduced = new Set();
  shown.forEach((l, index) => {
    const key = l.text.trim();
    if (l.op !== "+" || !key) return;
    if (removed.get(key) > 0) removed.set(key, removed.get(key) - 1);
    else introduced.add(index + 1);
  });
  return judgeComments(shown.map((l) => l.text).join("\n"), rel, { root }).find((c) => {
    if (c.kind !== "refused") return false;
    for (let line = c.line; line <= c.endLine; line++) if (introduced.has(line)) return true;
    return false;
  });
}

export function introducedCommentReason(files, cwd = process.cwd()) {
  for (const file of files ?? []) {
    if (typeof file?.path !== "string") continue;
    const absolute = path.resolve(cwd, file.path);
    const root = checkoutRoot(absolute);
    if (!root) continue;
    const rel = posix(path.relative(root, absolute));
    if (!familyOf(rel) || exemptPath(rel)) continue;
    let before = "";
    try {
      before = fs.readFileSync(path.resolve(cwd, file.source ?? file.path), "utf8").replace(/\r\n/g, "\n");
    } catch {}
    const after =
      typeof file.content === "string" ? file.content.replace(/\r\n/g, "\n")
      : Array.isArray(file.edits) ? applyEdits(before, file.edits)
      : Array.isArray(file.hunks) ? applyHunks(before, file.hunks)
      : null;
    let offending = null, where = rel;
    if (after !== null) {
      offending = introducedRefusal(before, after, rel, root);
      if (offending) where = `${rel}:${offending.line}`;
    } else {
      const fragments = Array.isArray(file.hunks) ? file.hunks.map((h) => h.lines) : (file.edits ?? []).map((e) => String(e?.new_string ?? "").split(/\r?\n/).map((text) => ({ op: "+", text })));
      for (const fragment of fragments) if ((offending = fragmentRefusal(fragment, rel, root))) break;
    }
    if (!offending) continue;
    const excerpt = offending.text.split(/\r?\n/)[0].trim();
    return `${rule} This edit adds a comment the rule refuses at ${where}: \`${excerpt.length > 120 ? excerpt.slice(0, 117) + "..." : excerpt}\` (${offending.reason}; scanned with ${offending.scanner}).`;
  }
  return null;
}
