import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/messages";
import { CompilerRestartedError } from "@impower/sparkdown/src/workspace/classes/SparkdownWorkspace";
import { CompletionsAtMessage } from "@impower/sparkdown/src/typecheck/typecheckMessages";
import { HeldAnalysis } from "@impower/sparkdown/test/typecheck/heldAnalysis";
import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { silentConnection, TestWorkspace } from "./languageServerWorker";

const seedsOr = (usual: string): number[] =>
  (process.env["SEQUENCE_SEEDS"] ?? usual).split(",").flatMap((range) => {
    const [first = 1, last = first] = range.split("-").map(Number);
    return Array.from({ length: last - first + 1 }, (_, at) => first + at);
  });
const STEPS = 14;
const SLOW = 501;
const SETTLE = 120_000;
const LIMIT = 300_000;
const MAIN = "file:///project/main.sd";
const NESTED_MAIN = "file:///project/part/main.sd";
const FILES = [
  MAIN,
  NESTED_MAIN,
  "file:///project/second.sd",
  "file:///project/part/second.sd",
  "file:///project/tools.luau",
  "file:///project/part/tools.luau",
  "file:///project/.notes/second.sd",
];
const COUNTED_FILES = [...FILES, "file:///project/part/.notes/second.sd"];
const FIELDS = ["size", "name", "wide", "long", "deep", "seen"];

interface Script {
  field: string;
  run: string;
}

interface Question {
  uri: string;
  moves: number;
  announced: boolean;
  possible: Set<string>;
  isKept: boolean;
  isSlow: boolean;
  looked?: string;
  asked?: string;
}

interface Rest {
  moves: number;
  clock: number;
  files: Map<string, { answers: string; isKnown: boolean; isFresh: boolean }>;
}

type Runs = ReadonlyMap<string, string>;

interface Compiled {
  uri: string;
  runs: Runs;
  versions: ReadonlyMap<string, number>;
  changes: number;
}

const isLuau = (uri: string) => uri.endsWith(".luau");
const isNested = (uri: string) => uri.includes("/part/");
const isMain = (uri: string) => uri.endsWith("/main.sd");
const isHidden = (uri: string) => uri.includes("/.");
const runsOf = (uri: string) => {
  if (isLuau(uri)) return [""];
  if (isHidden(uri)) return ["", isNested(uri) ? "../../tools" : "../tools"];
  return isNested(uri) ? ["", "tools", "tools"] : ["", "tools", "part/tools", "part/tools"];
};
const languageOf = (uri: string) => (isLuau(uri) ? "sparkdown-luau" : "sparkdown");
const short = (uri: string) => uri.replace("file:///project/", "");
const placeOf = (uri: string) => (isLuau(uri) ? { line: 2, character: 6 } : { line: 6, character: 10 });
const localOf = (uri: string) => (isLuau(uri) ? { line: 1, character: 6 } : { line: 5, character: 8 });
const textOf = (uri: string, { field, run }: Script) =>
  (isLuau(uri)
    ? ["--!strict", `local place = { ${field} = 1 }`, "place.", ""]
    : [
        "---",
        "typecheck: strict",
        "---",
        run && `run "${run}"`,
        `scene ${short(uri).replace(/\W/g, "_")}`,
        `  local place = { ${field} = 1 }`,
        "  & place.",
        "end",
        "",
      ]
  ).join("\n");

const runIn = (text: string) => /^run "(.+)"/m.exec(text)?.[1] ?? "";

const folderOf = (uri: string) => uri.slice(0, uri.lastIndexOf("/") + 1);

const nearestMain = (uri: string, runs: Runs) =>
  [NESTED_MAIN, MAIN].find((main) => runs.has(main) && uri.startsWith(folderOf(main)));

const entryOf = (script: string, runs: Runs) => (isHidden(script) ? undefined : nearestMain(script, runs)) ?? script;

const holds = (entry: string, script: string, runs: Runs) =>
  entry === script ||
  (!isLuau(script) &&
    script.startsWith(folderOf(entry)) &&
    !isHidden(script.slice(folderOf(entry).length - 1)) &&
    folderOf(nearestMain(script, runs) ?? "").length <= folderOf(entry).length);

const scriptsBy = (runs: Runs, isMatch: (entry: string) => boolean) =>
  new Set([...runs.keys()].filter((entry) => !isLuau(entry) && entryOf(entry, runs) === entry && isMatch(entry)));

const reads = (entry: string, uri: string, runs: Runs) =>
  holds(entry, uri, runs) ||
  [...runs].some(([script, run]) => run && new URL(`${run}.luau`, script).href === uri && holds(entry, script, runs));

const readersOf = (luau: string, runs: Runs) => scriptsBy(runs, (entry) => reads(entry, luau, runs));

function answering(uri: string, runs: Runs, readers = readersOf(uri, runs)): string[] {
  if (!isLuau(uri)) return [entryOf(uri, runs)];
  const main = nearestMain(uri, runs);
  if (main && readers.has(main)) return [main];
  return readers.size > 0 ? [...readers].sort() : [uri];
}

function randomOf(seed: number) {
  let state = seed * 0x9e3779b9;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!;
  return { chance: (share: number) => next() < share, pick, upTo: (most: number) => Math.floor(next() * (most + 1)) };
}

class CheckTimes extends Map<string, { lastCheckMs: number }> {
  constructor(
    private readonly slow: Set<string>,
    private readonly looked: (uri: string) => void,
  ) {
    super();
  }

  override get(uri: string) {
    this.looked(uri);
    return super.get(uri);
  }

  override set(uri: string, _checked: { lastCheckMs: number }) {
    return super.set(uri, { lastCheckMs: this.slow?.has(uri) ? SLOW : 0 });
  }
}

class SequenceWorkspace extends TestWorkspace {
  static held: HeldAnalysis;
  static disk: Map<string, Script>;

  protected override _mirrorDocumentTexts = true;

  protected override get typeAnalysis() {
    return { backend: SequenceWorkspace.held.backend, checkDeadlineMs: 60_000, queryWaitMs: 60_000, maxPrograms: COUNTED_FILES.length };
  }

  readonly slow = new Set<string>();
  readonly checked = new Set<string>();
  readonly removed = new Set<string>();
  readonly question = new AsyncLocalStorage<Question>();
  readonly wrong: string[] = [];
  readonly asked: Promise<unknown>[] = [];
  sending = 0;
  moves = 0;
  moving = 0;
  holdsPage = false;
  compileDue?: ReturnType<typeof setTimeout>;
  now: () => Runs = () => new Map();
  versions: () => ReadonlyMap<string, number> = () => new Map();
  readonly told = new Map<string, string>();
  readonly compiled = new Map<string, { runs: Runs; held?: Runs; at: number }>();
  readonly results = new WeakMap<object, Compiled>();
  readonly mains = new Map<string, Compiled>();
  changes = 0;
  changing = 0;
  readonly touched = new Map<string, number>();
  clock = 0;
  rest?: Rest;
  counted?: string[];

  override debouncedCompile = ((uri: string, force: boolean) => {
    clearTimeout(this.compileDue);
    this.compileDue = setTimeout(() => {
      this.compileDue = undefined;
      this.compile(uri, force).catch((error: Error) => {
        if (!this.removed.has(uri)) this.wrong.push(error.message);
      });
    }, 30);
  }) as never;

  private get inner() {
    return this as any;
  }

  start() {
    Object.assign(this.inner, {
      _checkedPrograms: new CheckTimes(this.slow, (uri) => {
        const question = this.question.getStore();
        if (question) question.looked = uri;
      }),
      _scriptFilePattern: /\.(sd|luau)$/,
    });
  }

  protected override startCompilerWorker() {
    super.startCompilerWorker();
    this.holdsPage = false;
    const send = this.page.sendRequest.bind(this.page) as (type: unknown, params: any) => Promise<any>;
    this.page.sendRequest = (async (type: unknown, params: any) => {
      this.sending++;
      this.tell(params);
      let compiled: { runs: Runs; held?: Runs; at: number } | undefined;
      const { versions, changes } = { versions: this.versions(), changes: this.changing > 0 ? NaN : this.changes };
      if (type === CompileProgramMessage.type) {
        const { uri } = params.textDocument;
        compiled = { runs: new Map(this.told), held: this.compiled.get(uri)?.held, at: ++this.clock };
        this.compiled.set(uri, compiled);
        if (!isLuau(uri)) this.counted?.push(uri);
      }
      const question = this.question?.getStore();
      if (question && type === CompileProgramMessage.type) this.compiledBy(question, params.textDocument.uri);
      if (question && type === CompletionsAtMessage) this.askedBy(question, params.program);
      try {
        const answer = await send(type, params);
        if (compiled) this.results.set(answer.program, { uri: params.textDocument.uri, runs: compiled.runs, versions, changes });
        return answer;
      } catch (error) {
        if (error instanceof CompilerRestartedError) throw error;
        const about = short(params?.textDocument?.uri ?? params?.file?.uri ?? "");
        const by = question ? `, asked for ${short(question.uri)}` : "";
        throw new Error(`${(type as { method?: string }).method ?? type} ${about}${by}: ${(error as Error).message}`);
      } finally {
        this.sending--;
      }
    }) as never;
  }

  protected override trackFileUpdate<T>(uri: string, update: () => Promise<T>): Promise<T> {
    this.changes++;
    this.changing++;
    const done = super.trackFileUpdate(uri, async () => update().finally(() => this.changing--));
    void done.catch(() => {}).then(() => this.touchAll());
    return done;
  }

  protected override runChangeCompiles() {
    this.question.exit(() => super.runChangeCompiles());
  }

  protected override onAcceptedCompile(result: Parameters<TestWorkspace["onAcceptedCompile"]>[0]) {
    const compiled = this.results.get(result.program)!;
    this.mains.set(compiled.uri, compiled);
    this.accepted(compiled.uri, compiled.runs);
    super.onAcceptedCompile(result);
  }

  protected override publishCheckedTypes(answer: Parameters<TestWorkspace["publishCheckedTypes"]>[0]) {
    this.checked.add(answer.program);
    super.publishCheckedTypes(answer);
  }

  override async loadFile({ uri }: { uri: string }) {
    return this.fileOf(uri) as never;
  }

  fileOf(uri: string) {
    const [, name, ext] = /([^/]+)\.(\w+)$/.exec(uri)!;
    const script = SequenceWorkspace.disk.get(uri) ?? { field: "gone", run: "" };
    return { uri, type: "script", name, ext, text: textOf(uri, script), version: 1, languageId: languageOf(uri) };
  }

  private tell(params: any) {
    const text: string | undefined = params?.file?.text ?? params?.contentChanges?.[0]?.text;
    const uri: string = params?.file?.uri ?? params?.textDocument?.uri;
    if (params?.files) {
      this.told.clear();
      for (const file of params.files) this.told.set(file.uri, runIn(file.text));
    } else if (text !== undefined && (params.file || this.told.has(uri))) {
      this.told.set(uri, runIn(text));
    } else if (params?.file) {
      this.told.delete(uri);
    }
    if (params?.file) this.touchAll();
  }

  private accepted(uri: string, runs: Runs) {
    const compiled = this.compiled.get(uri);
    if (compiled) compiled.held = runs;
    if (isMain(uri)) for (const script of runs.keys()) if (script !== uri && holds(uri, script, runs)) this.compiled.delete(script);
  }

  private seenReaders(luau: string, isHeld = false): Set<string> {
    const now = this.now();
    return new Set(
      [...this.compiled].flatMap(([entry, { runs, held }]) => {
        const seen = isHeld ? held : runs;
        return seen?.has(luau) && !isLuau(entry) && now.has(entry) && entryOf(entry, now) === entry && readersOf(luau, seen).has(entry) ? [entry] : [];
      }),
    );
  }

  answers(uri: string) {
    return answering(uri, this.now());
  }

  known(uri: string, isHeld = false) {
    const now = this.now();
    if (isLuau(uri)) return answering(uri, now, this.seenReaders(uri, isHeld));
    const isSeen = (entry: string) => this.compiled.get(entry)?.[isHeld ? "held" : "runs"]?.has(uri) ?? false;
    const holders = scriptsBy(now, (entry) => isSeen(entry) && holds(entry, uri, now));
    return isHidden(uri) || nearestMain(uri, now) || holders.has(uri) || holders.size === 0 ? this.answers(uri) : [...holders];
  }

  private possible(uri: string) {
    return [...this.answers(uri), ...this.known(uri), ...this.known(uri, true)];
  }

  touch(uri: string) {
    const now = this.now();
    const about = [...this.seenReaders(uri), ...COUNTED_FILES.filter((entry) => reads(entry, uri, now))];
    for (const entry of about) this.touched.set(entry, ++this.clock);
  }

  touchAll() {
    for (const entry of COUNTED_FILES) this.touched.set(entry, ++this.clock);
  }

  forget(uri: string) {
    this.removed.add(uri);
    this.mains.delete(uri);
    this.checked.delete(uri);
    this.compiled.delete(uri);
  }

  private isFresh(entry: string) {
    return this.checked.has(entry) && (this.compiled.get(entry)?.at ?? 0) > (this.touched.get(entry) ?? 0);
  }

  private questionIn(uri: string, announced: boolean): Question {
    const { rest, moves } = this;
    const answers = this.answers(uri);
    const before = rest && moves - rest.moves <= 1 ? rest.files.get(uri) : undefined;
    const isSame = before?.answers === answers.join();
    const isTouched = answers.some((entry) => (this.touched.get(entry) ?? 0) > (rest?.clock ?? 0));
    return {
      uri,
      moves,
      announced,
      possible: new Set(this.possible(uri)),
      isKept: isSame && before!.isFresh && !isTouched && !this.holdsPage,
      isSlow:
        isSame &&
        before!.isKnown &&
        (isTouched || !before!.isFresh) &&
        answers.every((entry) => this.slow.has(entry) && this.checked.has(entry)),
    };
  }

  private fail(question: Question, what: string) {
    if (question.moves === this.moves) this.wrong.push(`${short(question.uri)}: ${what}`);
  }

  private isPossible(question: Question, uri: string) {
    return question.possible.has(uri) || this.possible(question.uri).includes(uri);
  }

  private compiledBy(question: Question, uri: string) {
    const name = short(uri);
    if (question.announced) this.fail(question, `was announced, but its list still had to compile ${name}`);
    if (question.isKept) this.fail(question, `nothing that answers for it changed, but its list compiled ${name}`);
    if (question.isSlow) this.fail(question, `its script is slow and out of date, but its list compiled ${name}`);
    if (question.looked && isHidden(question.looked) && isMain(uri) && question.looked.startsWith(folderOf(uri))) return;
    if (question.looked !== uri) this.fail(question, `looked at ${question.looked && short(question.looked)}, but compiled ${name}`);
    if (!this.checked.has(uri)) this.fail(question, `waited for ${name}, which was never checked`);
    if (this.slow.has(uri)) this.fail(question, `waited for ${name}, which is slow`);
    if (!this.isPossible(question, uri)) this.fail(question, `compiled ${name}, but ${this.answers(question.uri).map(short)} answers for it`);
  }

  private askedBy(question: Question, uri: string) {
    const name = short(uri);
    question.asked = uri;
    if (question.looked !== uri) this.fail(question, `looked at ${question.looked && short(question.looked)}, but asked ${name}`);
    if (this.slow.has(uri) && this.inner.typeWarnings.expects(uri)) this.fail(question, `waited for the check of ${name}, which is slow`);
    if (!this.isPossible(question, uri)) this.fail(question, `asked ${name}, but ${this.answers(question.uri).map(short)} answers for it`);
  }

  override async sendNotification(method: string, params: any): Promise<void> {
    if (method === "$/sparkdown/didCheckTypes" && !this.holdsPage) this.ask(params.uri, true);
  }

  ask(uri: string, announced = false) {
    const question = this.questionIn(uri, announced);
    const asked = this.question.run(question, async () => {
      const { status } = await this.completionsAt(uri, placeOf(uri));
      if (announced && status !== "ok") this.fail(question, `was announced, but its list is ${status}`);
      if (question.isKept && status !== "ok") this.fail(question, `nothing that answers for it changed, but its list is ${status}`);
      return { ...question, status };
    });
    this.asked.push(asked);
    return asked;
  }

  askType(uri: string) {
    const { moves } = this;
    const isKnown = this.moving === 0 && this.answers(uri).some((entry) => this.known(uri).includes(entry));
    const asked = this.typeAt(uri, localOf(uri)).then(({ status }) => {
      if (isKnown && moves === this.moves && status !== "ok") this.wrong.push(`${short(uri)}: a type in it is ${status}, and nothing changed meanwhile`);
    });
    this.asked.push(asked);
    return asked;
  }

  async endOfEdit(luau: string) {
    const [main] = this.answers(luau);
    const isNearest = main === nearestMain(luau, this.now());
    if (!isMain(main!) || (!isNearest && !this.known(luau, true).includes(main!))) return;
    const { asked, status } = await this.ask(luau);
    if (asked !== main || status !== "ok") {
      this.wrong.push(`${short(luau)}: after an edit its list is ${status} from ${asked && short(asked)}, not from ${short(main!)}`);
    }
  }

  private isCurrent(main: string): boolean {
    const compiled = this.mains.get(main);
    const now = this.versions();
    return (
      compiled?.changes === this.changes &&
      [...compiled.versions].every(([uri, version]) => !reads(main, uri, compiled.runs) || (now.get(uri) ?? version) === version)
    );
  }

  private compiledForEdit(luau: string): string[] {
    const now = this.now();
    const main = nearestMain(luau, now);
    const starts = (entry: string) => (isHidden(entry) ? nearestMain(entry, now) : undefined);
    const readers = [...this.seenReaders(luau, true)];
    const withMain = main && !this.isCurrent(main) && !readers.some((entry) => entry === main || starts(entry) === main) ? [main, ...readers] : readers;
    return withMain.flatMap((entry) => [starts(entry) ?? [], entry].flat()).sort();
  }

  async countEdit(luau: string, edit: () => Promise<unknown>) {
    const expected = this.compiledForEdit(luau);
    const counted: string[] = (this.counted = []);
    await edit();
    await this.settled();
    this.counted = undefined;
    if (counted.sort().join() !== expected.join()) {
      this.wrong.push(`${short(luau)}: an edit in it compiled ${counted.map(short).join(", ") || "nothing"}, not ${expected.map(short).join(", ") || "nothing"}`);
    }
  }

  busy(): string[] {
    const { inner } = this;
    const checks = [...inner.typeWarnings.pending].flatMap(([uri, { program }]) => (inner.programCurrent(program) ? [uri] : []));
    return Object.entries({
      requests: this.sending,
      [`compiles of ${[...inner._compiles.started].map(({ root }: { root: string }) => short(root))}`]: inner._compiles.running,
      [`edits of ${[...inner._pendingChangeCompileUris].map(short)}, waited for ${[...inner._compiles.waiting.keys()].map(short)}`]:
        inner._pendingChangeCompileUris.size,
      files: inner._fileUpdatesByUri.size,
      [`checks of ${checks.map(short)}`]: checks.length,
      luau: inner._luauDocumentCompiles.size + (inner._luauDocumentRuns?.size ?? 0),
      debounced: this.compileDue === undefined ? 0 : 1,
    }).flatMap(([name, count]) => (count > 0 ? [name] : []));
  }

  async settled() {
    const until = performance.now() + SETTLE;
    for (let quiet = 0; quiet < 3; ) {
      const busy = this.busy();
      quiet = busy.length > 0 ? 0 : quiet + 1;
      if (performance.now() > until) throw new Error(`it never came to rest: ${busy.join(", ")}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const files = [...this.now().keys()].map((uri) => {
      const answers = this.answers(uri);
      const known = this.known(uri).join();
      return [uri, { answers: answers.join(), isKnown: known === answers.join(), isFresh: answers.every((entry) => this.isFresh(entry)) }] as const;
    });
    this.rest = { moves: this.moves, clock: this.clock, files: new Map(files) };
  }

  async stop() {
    clearTimeout(this.compileDue);
    this.compileDue = undefined;
    this.inner._pendingChangeCompileUris.clear();
    clearTimeout(this.inner._changeCompileTimer);
    for (const uri of [...this.inner._luauDocumentCompiles.keys()]) this.inner.cancelLuauDocument(uri);
    await this.disposeWorkers();
  }
}

async function runSequence(seed: number, countsCompiles = false): Promise<string[]> {
  const { chance, pick, upTo } = randomOf(seed);
  const all = countsCompiles ? COUNTED_FILES : FILES;
  const held = new HeldAnalysis();
  const disk = new Map<string, Script>();
  Object.assign(SequenceWorkspace, { held, disk });
  const opened = new Map<string, Script & { version: number }>();
  const log: string[] = [];
  const running: Promise<unknown>[] = [];
  const written = (uri: string): Script => ({ field: pick(FIELDS), run: pick(runsOf(uri)) });
  for (const uri of all) if (chance(isMain(uri) ? 0.5 : 0.8)) disk.set(uri, written(uri));
  if (disk.size === 0) disk.set(MAIN, written(MAIN));

  const workspace = new SequenceWorkspace(silentConnection);
  const inner = workspace as any;
  workspace.now = () => new Map(all.flatMap((uri) => (disk.has(uri) || opened.has(uri) ? [[uri, (opened.get(uri) ?? disk.get(uri))!.run]] : [])));
  workspace.versions = () => new Map(all.flatMap((uri) => (disk.has(uri) || opened.has(uri) ? [[uri, opened.get(uri)?.version ?? 1]] : [])));
  workspace.start();
  const files = [...disk.keys()].map((uri) => workspace.fileOf(uri));
  await workspace.loadCompiler({ files, workspace: "file:///project" } as never);
  inner.markProjectLoaded();
  for (const file of files) inner._watchedFiles.set(file.uri, file);
  log.push(`files: ${[...disk].map(([uri, { run }]) => short(uri) + (run && ` (run ${run})`)).join(", ")}`);

  const open = (uri: string) => {
    const script = { ...disk.get(uri)!, version: 1 };
    opened.set(uri, script);
    workspace.touch(uri);
    return workspace.openTextDocument({ textDocument: { uri, languageId: languageOf(uri), version: 1, text: textOf(uri, script) } });
  };
  const write = (uri: string, change: Partial<Script>) => {
    const script = opened.get(uri)!;
    workspace.touch(uri);
    Object.assign(script, change, { version: script.version + 1 });
    return workspace.changeTextDocument({ textDocument: { uri, version: script.version }, contentChanges: [{ text: textOf(uri, script) }] });
  };
  const close = (uri: string) => {
    workspace.touch(uri);
    opened.delete(uri);
    return workspace.closeTextDocument({ textDocument: { uri } });
  };
  const save = (uri: string) => {
    const { field, run } = opened.get(uri)!;
    disk.set(uri, { field, run });
    return workspace.changeFile(uri);
  };
  const remove = async (uri: string, closesFirst: boolean) => {
    const wasOpen = opened.has(uri);
    if (wasOpen && closesFirst) await close(uri);
    disk.delete(uri);
    workspace.forget(uri);
    workspace.touchAll();
    const deleted = workspace.deleteFile(uri);
    if (wasOpen && !closesFirst) await close(uri);
    await deleted;
  };
  const reopen = async (uri: string) => {
    const script = { ...opened.get(uri)!, ...other(uri) };
    disk.set(uri, script);
    workspace.forget(uri);
    workspace.touchAll();
    await workspace.deleteFile(uri);
    await open(uri);
    await workspace.createFile(uri);
  };

  const restart = () => {
    workspace.checked.clear();
    workspace.mains.clear();
    workspace.touchAll();
    const last = inner._lastCompiledUri;
    return workspace.restartCompiler().catch((error: unknown) => {
      if (!workspace.removed.has(last)) throw error;
    });
  };

  const present = () => all.filter((uri) => disk.has(uri));
  const absent = () => all.filter((uri) => !disk.has(uri));
  const openFiles = () => [...opened.keys()];
  const closedFiles = () => present().filter((uri) => !opened.has(uri));
  const other = (uri: string) => ({ field: pick(FIELDS.filter((field) => field !== (opened.get(uri) ?? disk.get(uri))?.field)) });
  const moves: { name: string; weight: number; of: () => string[]; run: (uri: string) => unknown }[] = [
    { name: "open", weight: 4, of: closedFiles, run: open },
    { name: "edit", weight: 6, of: openFiles, run: (uri) => write(uri, other(uri)) },
    { name: "edit", weight: 3, of: () => openFiles().filter(isLuau), run: (uri) => write(uri, other(uri)) },
    { name: "change the run of", weight: 3, of: () => openFiles().filter((uri) => !isLuau(uri)), run: (uri) => write(uri, { run: pick(runsOf(uri)) }) },
    { name: "save", weight: 1, of: openFiles, run: save },
    { name: "save and close", weight: 2, of: openFiles, run: async (uri) => (await save(uri), close(uri)) },
    {
      name: "change on disk",
      weight: 3,
      of: closedFiles,
      run: (uri) => (disk.set(uri, { ...disk.get(uri)!, ...other(uri) }), workspace.touchAll(), workspace.changeFile(uri)),
    },
    { name: "create", weight: 4, of: absent, run: (uri) => (disk.set(uri, written(uri)), workspace.touchAll(), workspace.createFile(uri)) },
    { name: "delete", weight: 2, of: present, run: (uri) => remove(uri, chance(0.5)) },
    { name: "delete", weight: 2, of: () => present().filter(isMain), run: (uri) => remove(uri, chance(0.5)) },
    { name: "delete and open again, never closed,", weight: 2, of: openFiles, run: reopen },
    {
      name: "move",
      weight: 2,
      of: () => openFiles().filter((uri) => absent().some((to) => to.split("/").at(-1) === uri.split("/").at(-1))),
      run: async (uri) => {
        const { field } = opened.get(uri)!;
        const to = absent().find((free) => free.split("/").at(-1) === uri.split("/").at(-1))!;
        const left = remove(uri, chance(0.5));
        disk.set(to, { field, run: "" });
        const created = workspace.createFile(to);
        await Promise.all([left, created, open(to)]);
      },
    },
    { name: "restart", weight: 1, of: () => ["the compiler"], run: () => restart() },
    { name: "hold", weight: 1, of: () => ["the checks"], run: () => ((holdsChecks = true), held.hold("check-units")) },
    { name: "hold", weight: 1, of: () => ["the compiler"], run: () => ((workspace.holdsPage = true), workspace.page.hold()) },
    { name: "release", weight: 3, of: () => ["everything"], run: () => release() },
    {
      name: "make slow or fast",
      weight: 2,
      of: () => all,
      run: (uri) => {
        if (!workspace.slow.delete(uri)) workspace.slow.add(uri);
        if (inner.checkedPrograms.has(uri)) inner.checkedPrograms.set(uri, { lastCheckMs: 0 });
      },
    },
  ];
  const countEdits = async () => {
    for (const uri of openFiles().filter(isLuau)) {
      const { field } = opened.get(uri)!;
      log.push(`count the compiles of an edit in ${short(uri)}`);
      await workspace.countEdit(uri, () => write(uri, { field: FIELDS[(FIELDS.indexOf(field) + 1) % FIELDS.length]! }));
    }
  };
  let holdsChecks = false;
  const release = () => {
    holdsChecks = false;
    held.release();
    workspace.holdsPage = false;
    workspace.page.release();
  };
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  try {
    await open(pick(present()));
    if (chance(0.7)) await workspace.settled();
    for (let step = 0; step < STEPS; step++) {
      const able = moves.flatMap((move) => (move.of().length > 0 ? Array.from({ length: move.weight }, () => move) : []));
      const move = pick(able);
      const uri = pick(move.of());
      workspace.moves++;
      const editsLuau = move.name === "edit" && isLuau(uri);
      workspace.moving++;
      const run = Promise.resolve(move.run(uri)).finally(() => workspace.moving--);
      const script = opened.get(uri) ?? disk.get(uri);
      log.push(`${move.name} ${short(uri)}${script ? ` (${script.field}${script.run && `, run ${script.run}`})` : ""}`);
      running.push(run);
      run.catch(() => {});
      const rests = !workspace.holdsPage && chance(0.5);
      if (rests) await run;
      if (rests && chance(editsLuau ? 0.7 : 0.4)) {
        holdsChecks = false;
        held.release();
        await workspace.settled();
        log.push("(at rest)");
        if (editsLuau) await workspace.endOfEdit(uri);
        if (countsCompiles) await countEdits();
      } else {
        await pause(upTo(40));
      }
      for (const about of openFiles().filter(() => chance(0.5))) {
        log.push(`list in ${short(about)}`);
        void workspace.ask(about);
        await pause(0);
      }
      for (const about of openFiles().filter(() => !holdsChecks && !workspace.holdsPage && chance(0.2))) {
        log.push(`type in ${short(about)}`);
        await workspace.askType(about);
      }
    }
    release();
    await Promise.all(running);
    await Promise.all(workspace.asked);
    await workspace.settled();
    log.push("all at rest");
    if (countsCompiles) await countEdits();
    for (const uri of openFiles()) {
      const { status } = await workspace.typeAt(uri, localOf(uri));
      if (status !== "ok") workspace.wrong.push(`${short(uri)}: at rest, a type in it is ${status}`);
    }
    for (const uri of openFiles()) await write(uri, other(uri));
    await workspace.settled();
    for (const uri of openFiles().filter(isLuau)) await workspace.endOfEdit(uri);
    for (const [uri, { field }] of opened) {
      const answer = await workspace.completionsAt(uri, placeOf(uri));
      const names = answer.status === "ok" ? answer.entries.map(({ name }) => name).join() : answer.status;
      if (names !== field) workspace.wrong.push(`${short(uri)}: after the next letter its list is ${names}, not ${field}`);
    }
  } catch (error) {
    workspace.wrong.push(error instanceof Error ? error.message : String(error));
  } finally {
    release();
    await workspace.stop();
  }
  return workspace.wrong.length > 0 ? [`seed ${seed}`, ...log, "wrong:", ...new Set(workspace.wrong)] : [];
}

describe("types in a project that changes (I-596)", () => {
  beforeEach(() => {
    vi.stubGlobal("self", globalThis);
    for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(seedsOr("105,114,154"))(
    "asks, waits for and announces one script through random changes, seed %i",
    async (seed) => {
      expect((await runSequence(seed)).join("\n")).toBe("");
    },
    LIMIT,
  );

  it.each(seedsOr("1779,1883"))(
    "compiles each script that reads a Luau file once for an edit in it, and no other, through random changes, seed %i",
    async (seed) => {
      expect((await runSequence(seed, true)).join("\n")).toBe("");
    },
    LIMIT,
  );
});
