import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/messages";
import { CompilerRestartedError } from "@impower/sparkdown/src/workspace/classes/SparkdownWorkspace";
import { CompletionsAtMessage } from "@impower/sparkdown/src/typecheck/typecheckMessages";
import { debounce } from "@impower/sparkdown/src/workspace/utils/timing/debounce";
import { HeldAnalysis } from "@impower/sparkdown/test/typecheck/heldAnalysis";
import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { silentConnection, TestWorkspace } from "./languageServerWorker";

const SEEDS = (process.env["SEQUENCE_SEEDS"] ?? "20,71,85,125,157").split(",").flatMap((range) => {
  const [first = 1, last = first] = range.split("-").map(Number);
  return Array.from({ length: last - first + 1 }, (_, at) => first + at);
});
const STEPS = 14;
const SLOW = 501;
const SETTLE = 30_000;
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
const FIELDS = ["size", "name", "wide", "long", "deep", "seen"];

interface Script {
  field: string;
  run: string;
}

interface Question {
  uri: string;
  moves: number;
  announced: boolean;
  related: Set<string>;
  looked?: string;
}

const isLuau = (uri: string) => uri.endsWith(".luau");
const isNested = (uri: string) => uri.includes("/part/");
const isMain = (uri: string) => uri.endsWith("/main.sd");
const isHidden = (uri: string) => uri.includes("/.");
const runsOf = (uri: string) => {
  if (isLuau(uri)) return [""];
  if (isHidden(uri)) return ["", "../tools"];
  return isNested(uri) ? ["", "tools"] : ["", "tools", "part/tools"];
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
    return { backend: SequenceWorkspace.held.backend, checkDeadlineMs: 60_000, queryWaitMs: 60_000, maxPrograms: FILES.length };
  }

  readonly slow = new Set<string>();
  readonly checked = new Set<string>();
  readonly removed = new Set<string>();
  readonly question = new AsyncLocalStorage<Question>();
  readonly wrong: string[] = [];
  readonly asked: Promise<unknown>[] = [];
  sending = 0;
  moves = 0;
  holdsPage = false;
  compileDue = 0;

  override debouncedCompile = ((inner) => (uri: string, force: boolean) => {
    this.compileDue = performance.now() + 60;
    return inner(uri, force);
  })(debounce((uri: string, force: boolean) => {
    this.compile(uri, force).catch((error: Error) => {
      if (!this.removed.has(uri)) this.wrong.push(error.message);
    });
  }, 30)) as never;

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
      const question = this.question?.getStore();
      if (question && type === CompileProgramMessage.type) this.compiledBy(question, params.textDocument.uri);
      if (question && type === CompletionsAtMessage) this.askedBy(question, params.program);
      try {
        return await send(type, params);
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

  protected override runChangeCompiles() {
    this.question.exit(() => super.runChangeCompiles());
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

  private related(uri: string): Set<string> {
    const isEntry = (entry: string) => !isLuau(entry) && (isHidden(entry) || (this.getMainScriptUri(entry) ?? entry) === entry);
    const main = this.getMainScriptUri(uri);
    if (!isLuau(uri)) return new Set(!main ? FILES.filter(isEntry) : isHidden(uri) ? [main, uri] : [main]);
    const reads = (entry: string) =>
      this.inner._programStates.get(entry)?.program?.scripts?.[uri] !== undefined || entry === main;
    return new Set([uri, ...FILES.filter((entry) => isEntry(entry) && reads(entry))]);
  }

  private fail(question: Question, what: string) {
    if (question.moves === this.moves) this.wrong.push(`${short(question.uri)}: ${what}`);
  }

  private compiledBy(question: Question, uri: string) {
    const name = short(uri);
    if (question.looked && isHidden(question.looked) && uri === this.getMainScriptUri(uri)) return;
    if (question.announced) this.fail(question, `was announced, but its list still had to compile ${name}`);
    if (question.looked !== uri) this.fail(question, `looked at ${question.looked && short(question.looked)}, but compiled ${name}`);
    if (!this.checked.has(uri)) this.fail(question, `waited for ${name}, which was never checked`);
    if (this.slow.has(uri)) this.fail(question, `waited for ${name}, which is slow`);
    if (!question.related.has(uri) && !this.related(question.uri).has(uri)) this.fail(question, `compiled ${name}, which has nothing to do with it`);
  }

  private askedBy(question: Question, uri: string) {
    const name = short(uri);
    if (question.looked !== uri) this.fail(question, `looked at ${question.looked && short(question.looked)}, but asked ${name}`);
    if (this.slow.has(uri) && this.inner.typeWarnings.expects(uri)) this.fail(question, `waited for the check of ${name}, which is slow`);
  }

  override async sendNotification(method: string, params: any): Promise<void> {
    if (method === "$/sparkdown/didCheckTypes" && !this.holdsPage) this.ask(params.uri, true);
  }

  ask(uri: string, announced = false) {
    const question: Question = { uri, moves: this.moves, announced, related: this.related(uri) };
    this.asked.push(
      this.question.run(question, async () => {
        const { status } = await this.completionsAt(uri, placeOf(uri));
        if (announced && status !== "ok") this.fail(question, `was announced, but its list is ${status}`);
      }),
    );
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
      debounced: performance.now() < this.compileDue ? 1 : 0,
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
  }
}

async function runSequence(seed: number): Promise<string[]> {
  const { chance, pick, upTo } = randomOf(seed);
  const held = new HeldAnalysis();
  const disk = new Map<string, Script>();
  Object.assign(SequenceWorkspace, { held, disk });
  const opened = new Map<string, Script & { version: number }>();
  const log: string[] = [];
  const running: Promise<unknown>[] = [];
  const written = (uri: string): Script => ({ field: pick(FIELDS), run: pick(runsOf(uri)) });
  for (const uri of FILES) if (chance(isMain(uri) ? 0.4 : 0.8)) disk.set(uri, written(uri));
  if (disk.size === 0) disk.set(MAIN, written(MAIN));

  const workspace = new SequenceWorkspace(silentConnection);
  const inner = workspace as any;
  workspace.start();
  const files = [...disk.keys()].map((uri) => workspace.fileOf(uri));
  await workspace.loadCompiler({ files, workspace: "file:///project" } as never);
  inner.markProjectLoaded();
  for (const file of files) inner._watchedFiles.set(file.uri, file);
  log.push(`files: ${[...disk].map(([uri, { run }]) => short(uri) + (run && ` (run ${run})`)).join(", ")}`);

  const open = (uri: string) => {
    const script = { ...disk.get(uri)!, version: 1 };
    opened.set(uri, script);
    return workspace.openTextDocument({ textDocument: { uri, languageId: languageOf(uri), version: 1, text: textOf(uri, script) } });
  };
  const write = (uri: string, change: Partial<Script>) => {
    const script = opened.get(uri)!;
    Object.assign(script, change, { version: script.version + 1 });
    return workspace.changeTextDocument({ textDocument: { uri, version: script.version }, contentChanges: [{ text: textOf(uri, script) }] });
  };
  const close = (uri: string) => {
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
    workspace.removed.add(uri);
    workspace.checked.delete(uri);
    const deleted = workspace.deleteFile(uri);
    if (wasOpen && !closesFirst) await close(uri);
    await deleted;
  };

  const restart = () => {
    workspace.checked.clear();
    const last = inner._lastCompiledUri;
    return workspace.restartCompiler().catch((error: unknown) => {
      if (!workspace.removed.has(last)) throw error;
    });
  };

  const present = () => FILES.filter((uri) => disk.has(uri));
  const absent = () => FILES.filter((uri) => !disk.has(uri));
  const openFiles = () => [...opened.keys()];
  const closedFiles = () => present().filter((uri) => !opened.has(uri));
  const other = (uri: string) => ({ field: pick(FIELDS.filter((field) => field !== (opened.get(uri) ?? disk.get(uri))?.field)) });
  const moves: { name: string; weight: number; of: () => string[]; run: (uri: string) => unknown }[] = [
    { name: "open", weight: 4, of: closedFiles, run: open },
    { name: "edit", weight: 6, of: openFiles, run: (uri) => write(uri, other(uri)) },
    { name: "change the run of", weight: 3, of: () => openFiles().filter((uri) => !isLuau(uri)), run: (uri) => write(uri, { run: pick(runsOf(uri)) }) },
    { name: "save", weight: 1, of: openFiles, run: save },
    { name: "save and close", weight: 2, of: openFiles, run: async (uri) => (await save(uri), close(uri)) },
    {
      name: "change on disk",
      weight: 3,
      of: closedFiles,
      run: (uri) => (disk.set(uri, { ...disk.get(uri)!, ...other(uri) }), workspace.changeFile(uri)),
    },
    { name: "create", weight: 4, of: absent, run: (uri) => (disk.set(uri, written(uri)), workspace.createFile(uri)) },
    { name: "delete", weight: 2, of: present, run: (uri) => remove(uri, chance(0.5)) },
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
    { name: "hold", weight: 1, of: () => ["the checks"], run: () => held.hold("check-units") },
    { name: "hold", weight: 1, of: () => ["the compiler"], run: () => ((workspace.holdsPage = true), workspace.page.hold()) },
    { name: "release", weight: 3, of: () => ["everything"], run: () => release() },
    {
      name: "make slow or fast",
      weight: 2,
      of: () => FILES,
      run: (uri) => {
        if (!workspace.slow.delete(uri)) workspace.slow.add(uri);
        if (inner.checkedPrograms.has(uri)) inner.checkedPrograms.set(uri, { lastCheckMs: 0 });
      },
    },
  ];
  const release = () => {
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
      const run = Promise.resolve(move.run(uri));
      const script = opened.get(uri) ?? disk.get(uri);
      log.push(`${move.name} ${short(uri)}${script ? ` (${script.field}${script.run && `, run ${script.run}`})` : ""}`);
      running.push(run);
      run.catch(() => {});
      const rests = !workspace.holdsPage && chance(0.5);
      if (rests) await run;
      if (rests && chance(0.3)) {
        held.release();
        await workspace.settled();
        log.push("(at rest)");
      } else {
        await pause(upTo(40));
      }
      for (const about of openFiles().filter(() => chance(0.5))) {
        log.push(`list in ${short(about)}`);
        workspace.ask(about);
        await pause(0);
      }
    }
    release();
    await Promise.all(running);
    await Promise.all(workspace.asked);
    await workspace.settled();
    log.push("all at rest");
    for (const uri of openFiles()) {
      const { status } = await workspace.typeAt(uri, localOf(uri));
      if (status !== "ok") workspace.wrong.push(`${short(uri)}: at rest, a type in it is ${status}`);
    }
    for (const uri of openFiles()) await write(uri, other(uri));
    await workspace.settled();
    for (const [uri, { field }] of opened) {
      const answer = await workspace.completionsAt(uri, placeOf(uri));
      const names = answer.status === "ok" ? answer.entries.map(({ name }) => name).join() : answer.status;
      if (names !== field) workspace.wrong.push(`${short(uri)}: after the next letter its list is ${names}, not ${field}`);
    }
  } catch (error) {
    workspace.wrong.push(error instanceof Error ? error.message : String(error));
  } finally {
    release();
    await workspace.disposeWorkers();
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

  it.each(SEEDS)(
    "asks, waits for and announces one script through random changes, seed %i",
    async (seed) => {
      expect((await runSequence(seed)).join("\n")).toBe("");
    },
    LIMIT,
  );
});
