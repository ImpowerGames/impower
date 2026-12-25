import fs from "node:fs";
import path from "node:path";

export const SERVER_WORKER = "sparkdown-language-server";

const IMAGE_RE = /\.(png|apng|jpeg|jpg|gif|bmp|svg|webp)$/i;

function listFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, out);
    else out.push(full);
  }
  return out;
}

export function readProjectLine(projectDir, file, line) {
  const full = path.join(projectDir, ...file.split("/"));
  if (!fs.existsSync(full)) throw new Error(`${projectDir} has no ${file}`);
  return fs.readFileSync(full, "utf8").split(/\r?\n/)[line - 1] ?? null;
}

export function defaultOptions(projectDir, lineText, word) {
  const around = tokenAt(lineText ?? "", word);
  if (!around) return [];
  const prefix = around.token.slice(0, lineText.indexOf(word) - around.start);
  const stems = listFiles(projectDir)
    .filter((f) => IMAGE_RE.test(f))
    .map((f) => path.basename(f).replace(/\.[^.]+$/, ""));
  return [...new Set(stems)].filter((s) => s.startsWith(prefix) && s !== around.token).sort();
}

export const DIAGNOSTICS_DEFAULTS = { file: "main.sd", samples: 10, warmup: 2, timeout: 60_000, settle: 1500 };

export function diagnosticsUsage(editor) {
  return [
    "diagnostics options:",
    ...(editor === "web"
      ? [
          "  --project <dir-or-zip>  the project to measure; seeded into a browser profile of this run's own",
          "  --fixture               generate the fixture project (scripts/bench/preview-fixture.mjs) instead",
        ]
      : ["  --project <folder>      refuse unless the server `up` started serves this folder"]),
    "  --file <path>           the script to edit, relative to the project (default main.sd)",
    "  --line <N>              the line of --file, counting from one (--fixture on main.sd: its target line)",
    "  --word <text>           the word on that line each sample replaces",
    "  --options <a,b,...>     what each sample types over the word, in turn (one value alternates with the word)",
    `  --samples <K>           measured samples (default ${DIAGNOSTICS_DEFAULTS.samples})`,
    `  --warmup <W>            discarded samples first (default ${DIAGNOSTICS_DEFAULTS.warmup})`,
    `  --timeout <ms>          how long one sample may wait for the project compile and its type check (default ${DIAGNOSTICS_DEFAULTS.timeout})`,
    `  --settle <ms>           the language server must have sent and received nothing for this long before a sample types (default ${DIAGNOSTICS_DEFAULTS.settle})`,
    "  --json <file>           also write the full report, with every sample's events",
    "  --shot <file>           save a screenshot of the editor on the first measured edited sample",
    "  --headed                run a visible browser instead of headless",
  ];
}

function value(args, i, name) {
  const v = args[i + 1];
  if (v == null || v === "" || v.startsWith("--")) throw new Error(`${name} needs a value`);
  return v;
}

function integer(text, name, min) {
  const n = Number(text);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be an integer of at least ${min}`);
  return n;
}

export function projectFile(file) {
  const rel = file.split("\\").join("/").replace(/^\.\//, "");
  if (!rel || rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || rel.split("/").some((part) => part === ".." || part === "" || part === ".")) {
    throw new Error(`--file is a path inside the project, such as Scripts/ui.sd: ${JSON.stringify(file)}`);
  }
  return rel;
}

export function parseDiagnosticsArgs(args, editor) {
  const out = { file: DIAGNOSTICS_DEFAULTS.file, samples: DIAGNOSTICS_DEFAULTS.samples, warmup: DIAGNOSTICS_DEFAULTS.warmup, timeout: DIAGNOSTICS_DEFAULTS.timeout, settle: DIAGNOSTICS_DEFAULTS.settle, headed: false };
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    switch (name) {
      case "--project":
        out.project = value(args, i++, name);
        break;
      case "--fixture":
        if (editor !== "web") throw new Error("--fixture belongs to the web editor's command; serve the fixture with `node scripts/bench/preview-fixture.mjs <dir>` and `up --project <dir>`");
        out.fixture = true;
        break;
      case "--file":
        out.file = projectFile(value(args, i++, name));
        break;
      case "--line":
        out.line = integer(value(args, i++, name), name, 1);
        break;
      case "--word":
        out.word = value(args, i++, name);
        break;
      case "--options":
        out.options = value(args, i++, name).split(",").filter(Boolean);
        if (!out.options.length) throw new Error("--options needs at least one value");
        break;
      case "--samples":
        out.samples = integer(value(args, i++, name), name, 1);
        break;
      case "--warmup":
        out.warmup = integer(value(args, i++, name), name, 0);
        break;
      case "--timeout":
        out.timeout = integer(value(args, i++, name), name, 1);
        break;
      case "--settle":
        out.settle = integer(value(args, i++, name), name, 0);
        break;
      case "--json":
        out.json = value(args, i++, name);
        break;
      case "--shot":
        out.shot = value(args, i++, name);
        break;
      case "--headed":
        out.headed = true;
        break;
      default:
        throw new Error(`unknown diagnostics argument ${name}`);
    }
  }
  if (out.project && out.fixture) throw new Error("--project and --fixture are exclusive");
  if (editor === "web" && !out.project && !out.fixture) throw new Error("diagnostics needs --project <dir-or-zip> or --fixture");
  const fixtureTarget = out.fixture && out.file === DIAGNOSTICS_DEFAULTS.file;
  if (!fixtureTarget && (out.line == null || out.word == null)) throw new Error("diagnostics needs --line <N> and --word <text>, except on the fixture's main.sd");
  if (out.word != null && /[\r\n]/.test(out.word)) throw new Error("--word is text on one line");
  if (out.options?.some((o) => /[\r\n]/.test(o))) throw new Error("--options are text on one line");
  return out;
}

export function replacementCycle(token, options) {
  const distinct = [...new Set(options)].filter((o) => o !== token);
  if (!distinct.length) throw new Error(`no replacement for ${token}: pass --options with a value other than ${token}`);
  return distinct.length === 1 ? [distinct[0], token] : distinct;
}

export function tokenAt(lineText, word) {
  if (typeof lineText !== "string") return null;
  const at = lineText.indexOf(word);
  if (at < 0) return null;
  let start = at;
  let end = at + word.length;
  while (start > 0 && /\w/.test(lineText[start - 1])) start--;
  while (end < lineText.length && /\w/.test(lineText[end])) end++;
  return { start, token: lineText.slice(start, end) };
}

export function installServerHook() {
  const scope = globalThis;
  if (scope.__diagnosticTiming) return { installed: false };
  const log = [];
  scope.__diagnosticTiming = log;
  const clock = () => performance.timeOrigin + performance.now();
  let handling = null;
  const record = (direction, message, t) => {
    const method = message && typeof message === "object" ? message.method : undefined;
    scope.__diagnosticTimingLast = Math.max(scope.__diagnosticTimingLast ?? -Infinity, t);
    if (direction === "out" && method === "textDocument/publishDiagnostics") {
      const messageText = (m) => (typeof m === "string" ? m : typeof m?.value === "string" ? m.value : null);
      const diagnostics = Array.isArray(message.params?.diagnostics)
        ? message.params.diagnostics.map((d) => ({
            severity: d?.severity ?? null,
            range: d?.range
              ? {
                  start: { line: d.range.start?.line ?? null, character: d.range.start?.character ?? null },
                  end: { line: d.range.end?.line ?? null, character: d.range.end?.character ?? null },
                }
              : null,
            code: d?.code ?? null,
            message: messageText(d?.message),
          }))
        : [];
      log.push({ t, method, uri: message.params?.uri, version: message.params?.version ?? null, count: diagnostics.length, diagnostics, ...(handling ? { answer: handling } : {}) });
    } else if (direction === "out" && method === "compiler/didCompile") {
      log.push({ t, method, program: message.params?.program?.uri ?? null, typeCheck: message.params?.typeCheck ?? null, scripts: { ...(message.params?.program?.scripts ?? {}) } });
    } else if (direction === "in" && method === "textDocument/didChange") {
      log.push({ t, method, uri: message.params?.textDocument?.uri, version: message.params?.textDocument?.version ?? null });
    } else if (method != null) {
      log.push({ t, method, direction });
    }
  };
  const data = Object.getOwnPropertyDescriptor(scope.MessageEvent?.prototype ?? {}, "data");
  const answers = new WeakSet();
  if (data?.get) {
    Object.defineProperty(scope.MessageEvent.prototype, "data", {
      ...data,
      get() {
        const message = data.get.call(this);
        if (message?.method !== "compiler/didCheckTypes") return message;
        const { program, typeCheck, status, message: reason, diagnostics } = message.params ?? {};
        const current = { program, typeCheck: typeCheck ?? null };
        handling = current;
        Promise.resolve().then(() => {
          if (handling === current) handling = null;
        });
        if (!answers.has(this)) {
          answers.add(this);
          const t = clock();
          scope.__diagnosticTimingLast = Math.max(scope.__diagnosticTimingLast ?? -Infinity, t);
          log.push({
            t,
            method: message.method,
            program,
            typeCheck: typeCheck ?? null,
            status: status ?? null,
            ...(reason === undefined ? {} : { reason }),
            warnings: Object.fromEntries(Object.entries(diagnostics ?? {}).map(([uri, list]) => [uri, list.length])),
          });
        }
        return message;
      },
    });
  }
  const post = scope.postMessage;
  scope.postMessage = function (message, ...rest) {
    record("out", message, clock());
    return post.call(this, message, ...rest);
  };
  scope.addEventListener("message", (event) => record("in", event.data, typeof event.timeStamp === "number" && event.timeStamp > 0 ? performance.timeOrigin + event.timeStamp : clock()));
  return { installed: true };
}

export function installPageHook() {
  if (window.__diagnosticKeys) return false;
  const keys = [];
  window.__diagnosticKeys = keys;
  window.addEventListener("keydown", (e) => keys.push({ t: performance.timeOrigin + e.timeStamp, key: e.key }), true);
  return true;
}

export function clockReading() {
  let smallest = Infinity;
  let last = performance.now();
  const until = last + 20;
  while (last < until) {
    const next = performance.now();
    if (next > last) smallest = Math.min(smallest, next - last);
    last = next;
  }
  return { now: performance.timeOrigin + performance.now(), step: smallest };
}

export const takeServerEvents = () => (globalThis.__diagnosticTiming ?? []).splice(0);
export const takePageKeys = () => (window.__diagnosticKeys ?? []).splice(0);
export const serverQuietFor = () => {
  const last = globalThis.__diagnosticTimingLast;
  return { quietMs: last == null ? null : performance.timeOrigin + performance.now() - last };
};

const ms = (n) => Math.round(n * 10) / 10;

export function sameFile(uri, file) {
  if (typeof uri !== "string") return false;
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {}
  const want = `/${file}`.toLowerCase();
  return decoded.split("\\").join("/").toLowerCase().endsWith(want);
}

const answersCompile = (answer, compile) =>
  compile.method === "compiler/didCompile" && compile.typeCheck != null && compile.typeCheck === answer.typeCheck && compile.program === answer.program;

export function classifyServerEvents(events, uri) {
  const compileOf = (event, index) => ({ index, version: event.scripts?.[uri] ?? null });
  let compile = null;
  return events.map((event, index) => {
    if (event.method === "textDocument/publishDiagnostics") {
      if (!event.answer) return { ...event, index, compile };
      const compiled = events.findIndex((candidate) => answersCompile(event.answer, candidate));
      return { ...event, index, compile: compiled < 0 ? null : compileOf(events[compiled], compiled) };
    }
    if (event.method === "compiler/didCompile") compile = compileOf(event, index);
    else if (event.method !== "compiler/didCheckTypes") compile = null;
    return { ...event, index };
  });
}

export const CLOCK_SLACK_MS = 1;

export function diagnosticsOnLine(diagnostics, line) {
  if (!Array.isArray(diagnostics)) return null;
  if (line == null) return diagnostics;
  const zeroLine = line - 1;
  return diagnostics.filter((d) => {
    const start = d?.range?.start?.line;
    const end = d?.range?.end?.line;
    if (typeof start !== "number" || typeof end !== "number") return false;
    return start <= zeroLine && end >= zeroLine;
  });
}

export function attributeDiagnosticsSample({ keys, server, file }) {
  if (!keys?.length) return { failure: "no keydown was recorded in the page" };
  const key = keys.at(-1);
  const changes = server.filter((e) => e.method === "textDocument/didChange");
  if (!changes.length) return { keys: keys.length, failure: "the language server received no textDocument/didChange after the keys" };
  const change = changes.at(-1);
  const { uri, version } = change;
  const base = { uri, version, keys: keys.length, changes: changes.length, deliveryMs: ms(change.t - key.t) };
  if (!sameFile(uri, file)) return { ...base, failure: `the edit reached ${uri}, not ${file}` };
  if (changes.some((c) => c.uri !== uri)) return { ...base, failure: `the keys changed more than one document: ${[...new Set(changes.map((c) => c.uri))].join(", ")}` };
  if (version == null) return { ...base, failure: "the last textDocument/didChange carried no version" };
  if (change.t < key.t - CLOCK_SLACK_MS) return { ...base, failure: `the last change the server received came ${ms(key.t - change.t)} ms before the last key, so the last key's change never reached it` };
  const classified = classifyServerEvents(server, uri);
  const compiles = classified.filter((e) => e.method === "compiler/didCompile");
  const compiled = compiles.find((e) => (e.scripts?.[uri] ?? -1) >= version);
  const earlierCompiles = compiles.filter((e) => e.index < (compiled?.index ?? Infinity)).length;
  const forEdit = classified.filter((e) => e.method === "textDocument/publishDiagnostics" && e.uri === uri && e.version != null && e.version >= version && !(e.compile ? (e.compile.version ?? -1) < version : e.answer));
  const project = compiled ? forEdit.find((e) => !e.answer && e.compile?.index === compiled.index) : undefined;
  const first = forEdit[0];
  const result = { ...base, earlierCompiles };
  if (!compiled) {
    return {
      ...result,
      ...(first
        ? {
            firstMs: ms(first.t - key.t),
            ...(Array.isArray(first.diagnostics) ? { firstDiagnostics: first.diagnostics } : {}),
          }
        : {}),
      failure: `no project compile of ${uri} version ${version} finished`,
    };
  }
  const projectAt = project ?? compiled;
  const firstAt = first && first.index < projectAt.index ? first : projectAt;
  const firstDiagnostics = firstAt.method === "textDocument/publishDiagnostics" && Array.isArray(firstAt.diagnostics) ? firstAt.diagnostics : null;
  const projectDiagnostics = project && Array.isArray(project.diagnostics) ? project.diagnostics : null;
  const holding = compiles.filter((e) => e.index >= compiled.index && (e.scripts?.[uri] ?? -1) >= version);
  const answer = classified.find((e) => e.method === "compiler/didCheckTypes" && holding.some((candidate) => answersCompile(e, candidate)));
  const answered = answer && holding.find((candidate) => answersCompile(answer, candidate));
  const typesFailure = !answer
    ? holding.every((e) => e.typeCheck == null)
      ? `the type warnings never arrive: the compile of ${uri} version ${version} asked for no type check`
      : `the type warnings never arrived: no compiler/didCheckTypes answered a compile of ${uri} version ${version}`
    : answer.status !== "checked"
      ? `the type warnings never arrived: the type check answered ${answer.status}${answer.reason ? `, ${answer.reason}` : ""}`
      : undefined;
  const typesPublish = answer
    ? answer.index < answered.index
      ? forEdit.find((e) => !e.answer && e.compile?.index === answered.index)
      : forEdit.find((e) => e.answer && e.index > answer.index && e.compile?.index === answered.index)
    : undefined;
  const typesAt = answer && (typesPublish ?? (answer.index < answered.index ? answered : answer));
  return {
    ...result,
    firstMs: ms(firstAt.t - key.t),
    projectMs: ms(projectAt.t - key.t),
    ...(typesFailure ? { failure: typesFailure } : { typesMs: ms(typesAt.t - key.t), typesSent: Boolean(typesPublish), typeWarnings: answer.warnings?.[uri] ?? 0 }),
    beforeProject: firstAt !== projectAt,
    projectSent: Boolean(project),
    diagnostics: project?.count ?? null,
    ...(firstDiagnostics !== null ? { firstDiagnostics } : {}),
    ...(projectDiagnostics !== null ? { projectDiagnostics } : {}),
  };
}

const stats = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? { min: s[0], median: s[Math.floor(s.length / 2)], max: s.at(-1) } : null;
};

export function summarizeDiagnostics(samples) {
  const passed = samples.filter((s) => !s.failure);
  return {
    samples: samples.length,
    failures: samples.length - passed.length,
    firstMs: stats(passed.map((s) => s.firstMs)),
    projectMs: stats(passed.map((s) => s.projectMs)),
    typesMs: stats(passed.map((s) => s.typesMs)),
    deliveryMs: stats(passed.map((s) => s.deliveryMs)),
    beforeProject: passed.filter((s) => s.beforeProject).length,
    projectNotResent: passed.filter((s) => !s.projectSent).length,
    typesNotResent: passed.filter((s) => !s.typesSent).length,
  };
}

export function clockCheck(before, server, after) {
  const skew = server.now < before.now ? before.now - server.now : server.now > after.now ? server.now - after.now : 0;
  return {
    resolutionMs: Math.round(Math.max(before.step, after.step, server.step) * 1000) / 1000,
    roundTripMs: ms(after.now - before.now),
    skewMs: ms(skew),
  };
}

export function verdict(summary) {
  if (!summary.firstMs) return "no sample passed";
  if (summary.beforeProject === 0) return "no diagnostics arrived before the project compile's in any sample";
  return `diagnostics arrived before the project compile's in ${summary.beforeProject} of ${summary.samples - summary.failures} samples`;
}

export const HOW_TAKEN = [
  "The clock starts at the keydown of the last key a sample types, read in the page as performance.timeOrigin + event.timeStamp.",
  "The language server's events are read in its own worker: its postMessage is wrapped and a message listener added; a sent message is stamped performance.timeOrigin + performance.now() as it is posted, and a received one performance.timeOrigin + event.timeStamp, before the server's own listener handles it.",
  "first: the first textDocument/publishDiagnostics for the edited file carrying the edit's version or later, leaving out one sent for a compile of an older version or while the server handled an older compile's compiler/didCheckTypes.",
  "project: the publishDiagnostics that follows the compiler/didCompile whose program holds the edit's version; when the server sends none because the file's diagnostics and version are unchanged, the didCompile itself. It stops before the type warnings.",
  "types: the publishDiagnostics the server sends while it handles the compiler/didCheckTypes answering that compile; when the server sends none because the file's diagnostics are unchanged, the moment the server reads the didCheckTypes. That answer comes from the compiler's worker, so it is stamped when the server first reads its MessageEvent's data.",
  "delivery: from the key to the language server receiving the edit's textDocument/didChange.",
];

export const typesCheckedInServer = () => {
  const log = globalThis.__diagnosticTiming ?? [];
  let change = null;
  for (let i = log.length - 1; i >= 0 && !change; i--) if (log[i].method === "textDocument/didChange") change = log[i];
  if (!change) return false;
  const compiles = log.filter((e) => e.method === "compiler/didCompile" && (e.scripts?.[change.uri] ?? -1) >= change.version);
  return compiles.some((c) => c.typeCheck == null || log.some((e) => e.method === "compiler/didCheckTypes" && e.typeCheck === c.typeCheck && e.program === c.program));
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function deadline(promise, ms, message) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

async function waitFor(check, timeout, every = 50) {
  const until = Date.now() + timeout;
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= until) return false;
    await sleep(every);
  }
}

export async function waitServerQuiet(adapter, quietMs, timeout) {
  return waitFor(async () => {
    const { quietMs: quiet } = await adapter.evaluateServer(serverQuietFor);
    return quiet == null || quiet >= quietMs;
  }, timeout, 100);
}

export async function readClock(adapter) {
  const before = await adapter.evaluatePage(clockReading);
  const server = await adapter.evaluateServer(clockReading);
  const after = await adapter.evaluatePage(clockReading);
  return clockCheck(before, server, after);
}

export const latestChangeInServer = () => {
  const log = globalThis.__diagnosticTiming ?? [];
  for (let i = log.length - 1; i >= 0; i--) if (log[i].method === "textDocument/didChange") return `${log[i].uri} ${log[i].version}`;
  return null;
};

export const EDIT_HOLD_FLOOR_MS = 250;

export async function waitEditChecked(adapter, settleMs, timeout) {
  const until = Date.now() + timeout;
  const hold = Math.max(settleMs, EDIT_HOLD_FLOOR_MS);
  for (;;) {
    const left = until - Date.now();
    if (left <= 0 || !(await waitFor(() => adapter.evaluateServer(typesCheckedInServer), left))) return false;
    const seen = await adapter.evaluateServer(latestChangeInServer);
    await sleep(hold);
    if ((await adapter.evaluateServer(latestChangeInServer)) === seen && (await adapter.evaluateServer(typesCheckedInServer))) return true;
  }
}

const AUTO_PAIR_OPENERS = new Set(["[", "{", "(", '"', "'", "`", "<"]);

export function splitAutoPairSegments(text) {
  const segments = [];
  let plain = "";
  for (const ch of text) {
    if (AUTO_PAIR_OPENERS.has(ch)) {
      if (plain) {
        segments.push(plain);
        plain = "";
      }
      segments.push(ch);
    } else {
      plain += ch;
    }
  }
  if (plain) segments.push(plain);
  return segments;
}

export async function typeOption(adapter, text, { prefix, suffix, hasSelection = false, timeout = 500 } = {}) {
  const hasOpener = [...text].some((ch) => AUTO_PAIR_OPENERS.has(ch));
  if (!hasOpener || !adapter.press) {
    await adapter.type(text);
    return;
  }
  if (hasSelection) {
    await adapter.press("Backspace");
    if (adapter.peekLine) {
      await waitFor(async () => (await adapter.peekLine()) === prefix + suffix, timeout, 15);
    }
  }
  let typed = "";
  for (const segment of splitAutoPairSegments(text)) {
    await adapter.type(segment);
    typed += segment;
    if (segment.length === 1 && AUTO_PAIR_OPENERS.has(segment) && adapter.peekLine) {
      const expectedPrefix = prefix + typed;
      let actual = null;
      await waitFor(async () => {
        actual = await adapter.peekLine();
        return typeof actual === "string" && actual.startsWith(expectedPrefix) && actual.endsWith(suffix);
      }, timeout, 15);
      if (typeof actual === "string" && actual.startsWith(expectedPrefix) && actual.endsWith(suffix)) {
        const extra = actual.length - expectedPrefix.length - suffix.length;
        if (extra > 0) {
          for (let k = 0; k < extra; k++) await adapter.press("Delete");
          await waitFor(async () => (await adapter.peekLine()) === expectedPrefix + suffix, timeout, 15);
        }
      }
    }
  }
}

export async function runDiagnosticSamples(options, adapter, report) {
  const lineText = await adapter.readLine();
  report.lineText = lineText;
  if (lineText == null) throw new Error(`${options.file} has no line ${options.line} in the editor`);
  const around = tokenAt(lineText, options.word);
  if (!around) throw new Error(`"${options.word}" is not on line ${options.line} of ${options.file}: ${JSON.stringify(lineText)}`);
  const cycle = replacementCycle(around.token, options.options);
  report.token = around.token;
  report.options = cycle;
  const prefix = lineText.slice(0, around.start);
  const suffix = lineText.slice(around.start + around.token.length);
  const expectLine = (text) => prefix + text + suffix;
  let current = around.token;
  const total = options.warmup + options.samples;
  let shotTaken = false;
  const measuredHasEdited = Array.from({ length: options.samples }, (_, k) => cycle[(options.warmup + k) % cycle.length]).some((opt) => opt !== around.token);
  try {
    for (let i = 0; i < total; i++) {
      const option = cycle[i % cycle.length];
      await adapter.dismiss();
      await adapter.selectToken(around.start, current.length);
      const quiet = await waitServerQuiet(adapter, options.settle, options.timeout);
      await adapter.evaluateServer(takeServerEvents);
      await adapter.evaluatePage(takePageKeys);
      await typeOption(adapter, option, { prefix, suffix, hasSelection: current.length > 0 });
      current = option;
      const checked = await waitEditChecked(adapter, options.settle, options.timeout);
      const server = await adapter.evaluateServer(takeServerEvents);
      const keys = await adapter.evaluatePage(takePageKeys);
      const sample = { index: i + 1, warmup: i < options.warmup, option, ...attributeDiagnosticsSample({ keys, server, file: options.file }), events: { keys, server } };
      if (!quiet) sample.notQuiet = `the language server was still busy ${options.timeout} ms after the previous sample`;
      if (!checked && !sample.failure) sample.failure = `no project compile of the edit and its type check finished within ${options.timeout} ms`;
      adapter.progress?.(`sample ${i + 1}/${total}${sample.warmup ? " (warm-up)" : ""}: ${sample.failure ?? `first ${sample.firstMs} ms, project ${sample.projectMs} ms, types ${sample.typesMs} ms`}${quiet ? "" : "; the server never went quiet before it"}`);
      const after = adapter.peekLine ? await adapter.peekLine() : await adapter.readLine();
      if (after !== expectLine(option)) {
        if (typeof after === "string" && after.startsWith(prefix) && after.endsWith(suffix) && after.length >= prefix.length + suffix.length) {
          current = after.slice(prefix.length, after.length - suffix.length);
        }
        sample.failure ??= `line ${options.line} reads ${JSON.stringify(after)} after typing ${JSON.stringify(option)}, not ${JSON.stringify(expectLine(option))}`;
        report.samples.push(sample);
        break;
      }
      const wantsShot =
        Boolean(options.shot) &&
        !shotTaken &&
        !sample.failure &&
        typeof adapter.screenshot === "function" &&
        (measuredHasEdited ? !sample.warmup && option !== around.token : (!sample.warmup || i === options.warmup - 1) && (option !== around.token || i === total - 1));
      if (wantsShot) {
        await adapter.dismiss();
        await adapter.screenshot(options.shot);
        report.screenshot = path.resolve(options.shot);
        report.screenshotSample = sample.index;
        report.screenshotOption = option;
        shotTaken = true;
      }
      report.samples.push(sample);
    }
  } finally {
    try {
      if (current !== around.token) {
        await adapter.dismiss();
        await adapter.selectToken(around.start, current.length);
        await typeOption(adapter, around.token, { prefix, suffix, hasSelection: current.length > 0 });
        await adapter.dismiss();
        await waitEditChecked(adapter, options.settle, options.timeout);
      }
      report.restored = await adapter.readLine();
      report.restoredMatches = report.restored === lineText;
    } catch (error) {
      report.restoreError = String(error?.message ?? error);
      report.restoredMatches = false;
    }
  }
}

export function summarizeLineDiagnostics(samples, line) {
  const byOption = {};
  for (const sample of samples) {
    if (sample.failure || sample.option == null) continue;
    const first = diagnosticsOnLine(sample.firstDiagnostics, line);
    const project = diagnosticsOnLine(sample.projectDiagnostics, line);
    if (first === null && project === null) continue;
    byOption[sample.option] = {
      ...(first !== null ? { first } : {}),
      ...(project !== null ? { project } : {}),
    };
  }
  return Object.keys(byOption).length ? byOption : null;
}

export function finishReport(report) {
  const measured = report.samples.filter((s) => !s.warmup);
  report.summary = summarizeDiagnostics(measured);
  report.summary.warmupFailures = report.samples.filter((s) => s.warmup && s.failure).length;
  const lineDiagnostics = summarizeLineDiagnostics(measured.length ? measured : report.samples, report.line);
  if (lineDiagnostics) report.summary.lineDiagnostics = lineDiagnostics;
  report.verdict = verdict(report.summary);
  report.howTaken = HOW_TAKEN;
  return {
    ...report,
    samples: report.samples.map(({ events, firstDiagnostics, projectDiagnostics, ...rest }) => ({
      ...rest,
      ...(Array.isArray(firstDiagnostics) ? { firstDiagnostics: diagnosticsOnLine(firstDiagnostics, report.line) } : {}),
      ...(Array.isArray(projectDiagnostics) ? { projectDiagnostics: diagnosticsOnLine(projectDiagnostics, report.line) } : {}),
    })),
  };
}

export function runFailed(report) {
  return Boolean(report.error || report.restoredMatches === false || report.samples.some((s) => s.failure));
}
