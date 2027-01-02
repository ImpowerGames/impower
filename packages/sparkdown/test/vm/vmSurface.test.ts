import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";
import type { ProgramAddress } from "../../src/compiler/types/programAddress";
import {
  formatLiteral,
  parseLiteral,
  type Literal as ProgramLiteral,
} from "../../src/program/startingValueLiterals";
import type {
  Argument,
  Beat,
  Choice,
  CreateVm,
  DeclarationDiagnostic,
  Deps,
  Ending,
  Host,
  Literal,
  PackedProgram,
  ProgramUpdate,
  SnapshotId,
  Stop,
  Value,
  ValueRef,
  Verdict,
  Vm,
  VmDebug,
  VmProgram,
  VmReactive,
  VmRunning,
  VmSavedPositions,
  VmSaves,
  VmSaveValues,
  VmSearch,
  VmSnapshots,
  VmValues,
  VmWriteTracking,
} from "../../src/vm";
import { plainText } from "../../src/display/storyParts";

const fixedHost = (
  lines: string[],
  busy: (at: ProgramAddress | null) => void,
): Host => {
  let calls = 0;
  return {
    log: (_level, text) => {
      lines.push(text);
    },
    unixTime: () => 0,
    clock: () => 0,
    localOffset: () => 0,
    toggleConsole: () => {},
    progress: (at) => {
      calls += 1;
      if (calls % 256 === 0) {
        busy(at);
      }
    },
  };
};

const firstDeclarationDiagnostic = (
  createVm: CreateVm,
  program: PackedProgram,
  host: Host,
): DeclarationDiagnostic | string | null => {
  const created = createVm(program, host, { saveHistory: 16 });
  if (!created.ok) {
    return created.failure.kind === "unknownFunction"
      ? created.failure.name
      : created.failure.message;
  }
  return (
    created.diagnostics.find((diagnostic) => diagnostic.severity === "error") ??
    created.diagnostics[0] ??
    null
  );
};

const updateProgram = (
  vm: VmProgram,
  update: ProgramUpdate,
): "carried" | "rerun" | "refused" => {
  const set = vm.setProgram(update);
  return set.ok ? set.declarations : "refused";
};

const play = (
  vm: VmRunning,
  show: (beat: Beat) => void,
  pick: (choices: readonly Choice[]) => number,
): Ending | null => {
  const started = vm.start({ kind: "flow", name: "start", args: [1, "two"] });
  if (!started.ok) {
    return null;
  }
  for (;;) {
    const { stop, diagnostics, steps } = vm.run({ steps: 10_000, callDepth: 5_000 });
    if (steps === 0 && diagnostics.length > 0) {
      vm.end();
    }
    switch (stop.kind) {
      case "beat":
        show(stop.beat);
        break;
      case "choices":
        if (stop.caption) {
          show(stop.caption);
        }
        if (!vm.choose(pick(stop.choices)).ok) {
          return null;
        }
        break;
      case "chose":
        break;
      case "ended":
        if (stop.last) {
          show(stop.last);
        }
        return stop.ending;
      case "stepLimit":
      case "depthLimit":
        vm.end();
        return "error";
      case "breakpoint":
      case "decision":
      case "left":
        break;
      default:
        return unreachable(stop);
    }
  }
};

const unreachable = (stop: never): never => stop;

const freshStart = (vm: VmRunning, seed: number): boolean => {
  if (!vm.standing().untouched) {
    vm.reset(seed);
  }
  return vm.start({ kind: "beginning" }).ok;
};

const drewWhile = (vm: VmRunning, work: () => void): boolean => {
  const before = vm.counts();
  work();
  const { draws, ambientReads } = vm.counts();
  return draws !== before.draws || ambientReads !== before.ambientReads;
};

const greet = (vm: VmRunning, name: string): Value => {
  if (!vm.hasFunction("greet") || vm.standing().status === "paused") {
    return null;
  }
  const called = vm.call("greet", [name, { formal: true }]);
  return called.ok ? (called.values[0] ?? null) : called.failure.kind;
};

const showLoading = (vm: VmValues, progress: number): boolean =>
  vm.setHostField(["game", "loading", "progress"], progress).ok;

const definedNames = (vm: VmValues, namespace: string): string[] =>
  vm
    .defines()
    .filter((define) => define.type !== null && define.levels.length > 0)
    .filter((define) => define.within.includes(namespace))
    .map((define) => define.name);

const ownFieldsOf = (vm: VmValues, global: string): string[] => {
  const found = vm.defineOf([global]);
  if (!found.ok) {
    return found.failure.kind === "notTable" ? [String(found.failure.depth)] : [];
  }
  const define = vm
    .defines()
    .find((candidate) => candidate.type === found.type && candidate.name === found.name);
  return Object.keys(define?.levels[0] ?? {});
};

const scoreOf = (vm: VmValues): Value => {
  const read = vm.global("score");
  if (!read.ok) {
    return read.failure.kind;
  }
  return vm.setGlobal("score", read.value).ok ? read.value : null;
};

const checkpoint = (vm: VmSnapshots, kept: SnapshotId[], budget: number): SnapshotId => {
  const snapshot = vm.captureBeat(kept.length % 50 === 0 ? "keyframe" : "delta");
  if (!kept.includes(snapshot)) {
    kept.push(snapshot);
  }
  while (kept.length > 1 && (vm.snapshotsSize(kept) ?? 0) > budget) {
    const needed = new Set(kept.flatMap((id) => vm.snapshotNeeds(id) ?? []));
    const at = kept.findIndex((id) => id !== snapshot && !needed.has(id));
    if (at < 0) {
      break;
    }
    kept.splice(at, 1).forEach((id) => vm.releaseSnapshot(id));
  }
  return snapshot;
};

const rewindOneBeat = (vm: VmSnapshots): string | null => {
  const record = vm.history().at(-2);
  if (!record || !record.waited || !vm.canRestore(record.snapshot, "exact")) {
    return "nothing to rewind to";
  }
  const restored = vm.restore(record.snapshot, "exact");
  if (restored.ok) {
    return null;
  }
  return restored.failure.kind === "unplaced"
    ? restored.failure.flow
    : restored.failure.kind;
};

const saveAndLoad = (vm: VmSaves, gameVersion: string): string | null => {
  const written = vm.toSave(gameVersion);
  if (!written.ok) {
    return written.failure.kind;
  }
  const parsed = vm.parseSave(written.save);
  if (!parsed.ok || parsed.header.gameVersion !== gameVersion) {
    return "unreadable";
  }
  const checked = vm.checkSave(written.save);
  if (!checked.ok) {
    return checked.failure.message;
  }
  const loaded = vm.loadSave(written.save, { watched: written.watched });
  if (!loaded.ok) {
    return loaded.failure.message;
  }
  const raised = loaded.diagnostics.map((diagnostic) => diagnostic.message);
  const retaken = loaded.chose
    ? [`took ${plainText(loaded.chose.choices[loaded.chose.index]?.parts ?? [])}`]
    : [];
  return loaded.report.exact && raised.length === 0 && retaken.length === 0
    ? null
    : [...loaded.report.warnings, ...raised, ...retaken].join("\n");
};

const headerOf = (vm: VmSaves, save: string): string => {
  const parsed = vm.parseSave(save);
  if (parsed.ok) {
    return parsed.header.gameVersion;
  }
  return parsed.failure.kind === "newerFormat"
    ? `format ${parsed.failure.format}`
    : parsed.failure.message;
};

const checkpointSave = (vm: VmSaves, snapshot: SnapshotId): string | null => {
  if (!vm.canSaveAt(snapshot)) {
    return null;
  }
  const written = vm.toSaveAt(snapshot, "1.0", "beat");
  return written.ok ? written.save : null;
};

const editSave = (
  vm: VmProgram,
  host: Host,
  save: string,
  key: string,
  text: string,
): string | null => {
  const parsed = parseLiteral(text);
  if (!parsed.ok) {
    return null;
  }
  const scratch: VmSaves & VmSaveValues = vm.sibling(host).vm;
  const loaded = scratch.loadSave(save);
  if (!loaded.ok) {
    return scratch.loadSaveValues(save).ok
      ? scratch
          .saveValues()
          .values.map((held) => `${held.key} = ${formatLiteral(held.value)}`)
          .join("\n")
      : null;
  }
  const durable = scratch.savedKey(key) ?? key;
  const applied = scratch.applySaveValues([
    { key: scratch.placeSavedKey(durable) ?? key, value: parsed.value },
  ]);
  if (applied.skipped.length > 0) {
    return null;
  }
  const written = scratch.toSave(loaded.report.header.gameVersion);
  return written.ok ? written.save : null;
};

const carryExecuted = (
  from: VmSavedPositions,
  to: VmSavedPositions,
  executed: readonly ProgramAddress[],
): ProgramAddress[] =>
  executed.flatMap((address) => {
    const saved = from.savedInstruction(address);
    const placed = saved === null ? null : to.placeSavedInstruction(saved);
    return placed === null ? [] : [placed];
  });

const savedLineStillThere = (
  vm: VmSavedPositions,
  address: ProgramAddress,
): boolean => {
  const saved = vm.savedStatement(address);
  return saved !== null && vm.placeSavedStatement(saved) !== null;
};

const stepOver = (
  vm: VmRunning & VmDebug,
  breakpoints: readonly ProgramAddress[],
): string[] => {
  vm.setWatches([
    { scope: null, name: "score" },
    { scope: "shop.buy", name: "price" },
  ]);
  const depth = vm.standing().callDepth;
  for (;;) {
    const result = vm.run({ steps: 1, breakpoints, watches: "check" });
    const hit = result.breaks.map((reached) =>
      reached.kind === "address"
        ? `breakpoint ${reached.address}`
        : `watch ${reached.watch}`,
    );
    if (hit.length > 0 || result.stop.kind !== "stepLimit") {
      return hit;
    }
    if (result.standing.callDepth <= depth) {
      return vm.threads().flatMap((thread) =>
        (vm.frames(thread.id) ?? []).map(
          (frame) => `${frame.kind} ${frame.name} at ${frame.address ?? "?"}`,
        ),
      );
    }
  }
};

const renameInFrame = (vm: VmDebug & VmValues, text: string): string[] => {
  const parsed = parseLiteral(text);
  const scope = { kind: "frame", thread: 0, frame: 0 } as const;
  const locals = vm.variables(scope) ?? [];
  if (parsed.ok) {
    vm.setVariable(scope, "name", parsed.value);
  }
  return locals.flatMap((local) => {
    if (local.value.kind === "function") {
      return [`${local.name}: ${vm.functionName(local.value.function) ?? "function"}`];
    }
    if (local.value.kind !== "table") {
      return [local.name];
    }
    const table = local.value.table;
    const fields = vm.entries(table) ?? [];
    if (parsed.ok && fields.some((field) => field.key === "name")) {
      const written = vm.setEntry(table, "name", parsed.value);
      if (!written.ok) {
        return [`${local.name}: ${written.failure.kind}`];
      }
    }
    return fields.map((field) => `${local.name}.${field.key}`);
  });
};

const searchNode = (
  vm: VmSearch & VmRunning & VmSnapshots,
  snapshot: SnapshotId,
  verdicts: readonly Verdict[],
  target: ProgramAddress,
): { key: string; steps: readonly ProgramAddress[]; taken: number } | null => {
  if (!vm.restore(snapshot).ok) {
    return null;
  }
  vm.setDecisions(verdicts);
  const result = vm.run({
    steps: 16_384,
    callbackSteps: 100_000,
    history: "skip",
    tunnelAtBase: "end",
    decisions: "pause",
    breakpoints: [target],
    recordExecuted: true,
    within: "shop",
  });
  if (result.stop.kind !== "decision") {
    vm.setDecisions([]);
    return null;
  }
  const { site, value } = result.stop;
  const fork = vm.capture("delta");
  const key = `${site}|${vm.snapshotDigest(fork)}`;
  vm.extendDecisions([{ kind: "condition", site, value: value ?? true }]);
  const next = vm.run({ steps: 16_384, history: "skip", decisions: "pause" });
  if (next.stop.kind === "choices") {
    const menu = next.stop;
    vm.extendDecisions(
      menu.choices
        .slice(0, 1)
        .map((choice): Verdict => ({
          kind: "choice",
          site: menu.site,
          choice: choice.address,
        })),
    );
  }
  return { key, steps: result.executed, taken: vm.decisionCursors().taken };
};

const targetWrote = (vm: VmWriteTracking & VmRunning): boolean => {
  vm.trackWrites("on");
  const result = vm.run({ recordBeatAddresses: true });
  const summary = vm.takeWriteSummary();
  vm.trackWrites("off");
  return (
    summary.globals.length > 0 ||
    summary.tables.length > 0 ||
    summary.captures > 0 ||
    summary.visits.length > 0 ||
    summary.calls > 0 ||
    summary.random ||
    result.draws > 0 ||
    result.ambientReads > 0
  );
};

const renderList = (
  vm: VmReactive & VmValues,
  listBinding: string,
  itemBinding: string,
  event: Value,
  shown: ValueRef[],
): { texts: string[]; reads: Deps } | null => {
  vm.trackChanges("on");
  const pending = vm.takeChanges();
  const list = vm.callTracked(listBinding, [{ kind: "value", value: event }]);
  if (!list.ok) {
    vm.restoreChanges(pending);
    switch (list.failure.kind) {
      case "raised":
        return { texts: [], reads: list.failure.reads };
      case "staleArgument":
        return {
          texts: [`argument ${list.failure.index} is stale`],
          reads: { globals: [], tables: [] },
        };
      default:
        return null;
    }
  }
  const first: ValueRef | undefined = list.values[0];
  const items =
    first?.kind === "table" ? (vm.entries(first.table) ?? []) : [];
  const texts: string[] = [];
  const globals = new Set(list.reads.globals);
  const tables = new Set(list.reads.tables);
  const kept = items.map((item) => item.value).filter((item) => vm.holdRef(item));
  shown.splice(0, shown.length, ...kept).forEach((item) => vm.releaseRef(item));
  for (const item of items) {
    const key: Argument = { kind: "value", value: item.key };
    const text = vm.callTracked(itemBinding, [key, item.value]);
    if (text.ok) {
      const value = text.values[0];
      texts.push(value?.kind === "value" ? String(value.value) : value?.kind ?? "");
      text.reads.globals.forEach((name) => globals.add(name));
      text.reads.tables.forEach((table) => tables.add(table));
    }
  }
  vm.restoreChanges(pending);
  return { texts, reads: { globals: [...globals], tables: [...tables] } };
};

const callers = {
  Host: [fixedHost],
  VmProgram: [firstDeclarationDiagnostic, updateProgram],
  VmRunning: [play, freshStart, drewWhile, greet],
  VmValues: [showLoading, definedNames, ownFieldsOf, scoreOf],
  VmSnapshots: [checkpoint, rewindOneBeat],
  VmSaves: [saveAndLoad, headerOf, checkpointSave],
  VmSaveValues: [editSave],
  VmSavedPositions: [carryExecuted, savedLineStillThere],
  VmDebug: [stepOver, renameInFrame],
  VmSearch: [searchNode],
  VmWriteTracking: [targetWrote],
  VmReactive: [renderList],
};

type Extends<A, B> = [A] extends [B] ? true : false;

type Not<A extends boolean> = A extends true ? false : true;

type FailureOf<Result> =
  Extract<Result, { ok: false }> extends { failure: infer Failure }
    ? Failure
    : never;

type FailureKindOf<Result> =
  FailureOf<Result> extends { kind: infer Kind } ? Kind : never;

type RaisedBy<Result> = Extract<FailureOf<Result>, { kind: "raised" }>;

export type SurfaceTypes = [
  Extends<Vm, VmRunning & VmSaves & VmDebug & VmSearch & VmReactive>,
  Extends<ValueRef, Argument>,
  Not<Extends<Argument, ValueRef>>,
  Extends<ProgramLiteral, Literal>,
  Extends<Literal, ProgramLiteral>,
  Extends<{ score: number; tags: string[]; nested: { ok: boolean } }, Value>,
  Not<Extends<() => void, Value>>,
  Not<Extends<Map<string, number>, Value>>,
  Not<Extends<Date, Value>>,
  Extends<Stop["kind"], string>,
  Not<Extends<"wrongBase", FailureKindOf<ReturnType<CreateVm>>>>,
  Extends<"wrongBase", FailureKindOf<ReturnType<VmProgram["setProgram"]>>>,
  Not<Extends<"unplaced", FailureKindOf<ReturnType<VmSaves["parseSave"]>>>>,
  Not<Extends<"unplaced", FailureKindOf<ReturnType<VmSaveValues["loadSaveValues"]>>>>,
  Extends<"unplaced", FailureKindOf<ReturnType<VmSaves["loadSave"]>>>,
  Extends<["game", "ending", "active"], Parameters<VmValues["setHostField"]>[0]>,
  Not<Extends<["game"], Parameters<VmValues["setHostField"]>[0]>>,
  Extends<RaisedBy<ReturnType<VmReactive["callTracked"]>>, { reads: Deps }>,
  Not<Extends<RaisedBy<ReturnType<VmRunning["call"]>>, { reads: Deps }>>,
  Extends<Extract<Stop, { kind: "chose" }>, { index: number; site: number }>,
  Extends<"nanKey", FailureKindOf<ReturnType<VmDebug["setEntry"]>>>,
];

const allTrue: SurfaceTypes = [
  true, true, true, true, true, true, true, true, true, true, true,
  true, true, true, true, true, true, true, true, true, true,
];

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const SURFACE = join(REPO, "packages/sparkdown/src/vm");
const SPECIFICATION = join(REPO, "docs/engine/vm-surface.md");

const sourceOf = (file: string): ts.SourceFile =>
  ts.createSourceFile(
    file,
    readFileSync(join(SURFACE, file), "utf8"),
    ts.ScriptTarget.ESNext,
    true,
  );

const surfaceFiles = (): string[] =>
  existsSync(SURFACE)
    ? readdirSync(SURFACE)
        .filter((name) => name.endsWith(".ts"))
        .sort()
    : [];

const specification = (): string =>
  existsSync(SPECIFICATION) ? readFileSync(SPECIFICATION, "utf8") : "";

const interfacesOf = (source: ts.SourceFile): ts.InterfaceDeclaration[] =>
  source.statements.filter(ts.isInterfaceDeclaration);

const groupsOfVm = (): string[] =>
  surfaceFiles()
    .filter((file) => file === "Vm.ts")
    .flatMap((file) => interfacesOf(sourceOf(file)))
    .filter((declared) => declared.name.text === "Vm")
    .flatMap((declared) => declared.heritageClauses ?? [])
    .flatMap((clause) => clause.types.map((type) => type.expression.getText()));

interface Surface {
  readonly checker: ts.TypeChecker;
  readonly at: ts.Node;
  readonly problems: readonly string[];
  readonly types: ReadonlyMap<string, ts.Type>;
  readonly names: ReadonlySet<string>;
}

interface Member {
  readonly name: string;
  readonly method: boolean;
  readonly declaresFailure: boolean;
  readonly failures: readonly string[];
}

const isNamedType = (
  node: ts.Node,
): node is ts.InterfaceDeclaration | ts.TypeAliasDeclaration =>
  ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node);

const partsOf = (type: ts.Type): ts.Type[] =>
  type.isUnion() ? type.types : [type];

let builtSurface: Surface | undefined;

const surfaceTypes = (): Surface | undefined => {
  if (builtSurface || !surfaceFiles().includes("Vm.ts")) {
    return builtSurface;
  }
  const program = ts.createProgram({
    rootNames: surfaceFiles().map((file) => join(SURFACE, file)),
    options: {
      noEmit: true,
      strict: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ESNext,
      lib: ["lib.esnext.d.ts"],
      types: [],
    },
  });
  const checker = program.getTypeChecker();
  const sources = surfaceFiles().flatMap(
    (file) => program.getSourceFile(join(SURFACE, file)) ?? [],
  );
  const at = sources[0];
  if (!at) {
    return undefined;
  }
  const declared = sources.flatMap((source) =>
    source.statements.filter(isNamedType),
  );
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isMethodSignature(node) ||
      ts.isPropertySignature(node) ||
      ts.isNamedTupleMember(node)
    ) {
      names.add(node.name.getText());
    } else if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) {
      names.add(node.literal.text);
    }
    node.forEachChild(visit);
  };
  for (const statement of declared) {
    names.add(statement.name.text);
    visit(statement);
  }
  builtSurface = {
    checker,
    at,
    problems: ts
      .getPreEmitDiagnostics(program)
      .map(
        (problem) =>
          `${problem.file?.fileName ?? ""}: ${ts.flattenDiagnosticMessageText(problem.messageText, " ")}`,
      ),
    types: new Map(
      declared.map((statement) => [
        statement.name.text,
        checker.getTypeAtLocation(statement.name),
      ]),
    ),
    names,
  };
  return builtSurface;
};

const typesAfter = (
  surface: Surface,
  types: readonly ts.Type[],
  member: string,
): ts.Type[] =>
  types
    .flatMap((type) => {
      const signatures = type.getCallSignatures();
      return signatures.length > 0
        ? signatures.map((signature) => signature.getReturnType())
        : [type];
    })
    .flatMap(partsOf)
    .flatMap((type) => {
      const property = type.getProperty(member);
      return property
        ? [surface.checker.getTypeOfSymbolAtLocation(property, surface.at)]
        : [];
    });

const NO_LITERAL_OK = "(a result whose ok is not true or false)";

const NO_REQUIRED_FAILURE = "(a declined result with no required failure)";

const NO_REQUIRED_KIND = "(a failure with no required kind)";

const NOT_A_LITERAL_KIND = "(a kind that is not a string literal)";

const answersOf = (type: ts.Type): ts.Type[] => {
  const signatures = type.getCallSignatures();
  return (
    signatures.length > 0
      ? signatures.map((signature) => signature.getReturnType())
      : [type]
  ).flatMap(partsOf);
};

const requiredTypeOf = (
  surface: Surface,
  owner: ts.Type,
  name: string,
): ts.Type | undefined => {
  const property = owner.getProperty(name);
  return property && !(property.flags & ts.SymbolFlags.Optional)
    ? surface.checker.getTypeOfSymbolAtLocation(property, surface.at)
    : undefined;
};

const failuresOf = (surface: Surface, type: ts.Type): string[] => {
  const answers = answersOf(type);
  if (
    !answers.some(
      (answer) => answer.getProperty("ok") || answer.getProperty("failure"),
    )
  ) {
    return [];
  }
  return answers.flatMap((answer) => {
    const ok = requiredTypeOf(surface, answer, "ok");
    const said = ok ? surface.checker.typeToString(ok) : "";
    if (said === "true") {
      return [];
    }
    if (said !== "false") {
      return [NO_LITERAL_OK];
    }
    const failure = requiredTypeOf(surface, answer, "failure");
    if (!failure) {
      return [NO_REQUIRED_FAILURE];
    }
    return partsOf(failure).flatMap((variant) => {
      const kind = requiredTypeOf(surface, variant, "kind");
      return kind
        ? partsOf(kind).map((part) =>
            part.isStringLiteral() ? part.value : NOT_A_LITERAL_KIND,
          )
        : [NO_REQUIRED_KIND];
    });
  });
};

const membersOf = (name: string): Member[] => {
  const surface = surfaceTypes();
  const type = surface?.types.get(name);
  if (!surface || !type) {
    return [];
  }
  return surface.checker.getPropertiesOfType(type).map((property) => {
    const declarations = property.declarations ?? [];
    return {
      name: property.name,
      method: declarations.every(ts.isMethodSignature),
      declaresFailure: declarations.some((declaration) =>
        declaration.getText().includes("Failed<"),
      ),
      failures: failuresOf(
        surface,
        surface.checker.getTypeOfSymbolAtLocation(property, surface.at),
      ),
    };
  });
};

const SCRIPT_LIBRARY_NAMES: readonly string[] = ["debug.info", "debug.traceback"];

const QUALIFIED_NAME = /^[A-Za-z_]\w*(\(\))?(\.[A-Za-z_]\w*(\(\))?)+$/;

const resolves = (surface: Surface, name: string): boolean | undefined => {
  const [head = "", ...rest] = name.replace(/\(.*?\)/g, "").split(".");
  const named = surface.types.get(head);
  const vm = surface.types.get("Vm");
  const start = named ? [named] : vm ? typesAfter(surface, [vm], head) : [];
  if (start.length === 0) {
    if (QUALIFIED_NAME.test(name)) {
      return SCRIPT_LIBRARY_NAMES.includes(name) ? undefined : false;
    }
    return rest.length === 0 && surface.names.has(head) ? true : undefined;
  }
  return (
    rest.reduce((types, member) => typesAfter(surface, types, member), start)
      .length > 0
  );
};

interface MappingRow {
  readonly names: readonly string[];
  readonly destination: string;
}

interface MappingTable {
  readonly rows: readonly MappingRow[];
  readonly malformed: readonly string[];
}

const namesIn = (cell: string): string[] =>
  [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]!);

const tableOf = (section: string): MappingTable => {
  const rows: MappingRow[] = [];
  const malformed: string[] = [];
  for (const line of section.split("\n")) {
    if (!line.startsWith("|")) {
      continue;
    }
    const cells = /^\| ([^|]+) \| ([^|]+) \|$/.exec(line);
    if (!cells) {
      malformed.push(line);
    } else if (!/^-+$/.test(cells[1]!) && cells[2] !== "Goes to") {
      rows.push({ names: namesIn(cells[1]!), destination: cells[2]! });
    }
  }
  return { rows, malformed };
};

const saysWhere = (destination: string, surface: Surface): boolean => {
  const named = namesIn(destination).map((name) => resolves(surface, name));
  if (named.includes(false)) {
    return false;
  }
  if (destination.startsWith("Program root")) {
    return true;
  }
  if (destination.startsWith("No counterpart:")) {
    return destination.slice("No counterpart:".length).trim().length > 0;
  }
  return named[0] === true;
};

const sectionsOf = (text: string, level: string): Map<string, string> => {
  const sections = new Map<string, string>();
  let heading: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith(`${level} `)) {
      heading = line.slice(level.length + 1).trim();
      sections.set(heading, "");
    } else if (heading !== undefined && !line.startsWith("## ")) {
      sections.set(heading, `${sections.get(heading)}${line}\n`);
    } else {
      heading = undefined;
    }
  }
  return sections;
};

const FAILURES: Record<string, readonly string[]> = {
  createVm: ["malformed", "unknownFunction"],
  setProgram: ["malformed", "unknownFunction", "wrongBase"],
  reseed: ["drawn", "touched"],
  start: ["unknownAddress", "unknownFlow"],
  choose: ["noMenu", "noSuchChoice"],
  call: ["paused", "raised", "unknownFunction"],
  global: ["unknownGlobal"],
  setGlobal: ["constant", "unknownGlobal"],
  setHostField: ["notTable", "unknownGlobal"],
  defineOf: ["notDefined", "notTable", "staleTable", "unknownGlobal"],
  restore: ["staleSnapshot", "unplaced"],
  loadSnapshot: ["staleSnapshot", "unloadable"],
  toSave: ["noBeatStart", "outOfMemory"],
  toSaveAt: ["outOfMemory", "staleSnapshot", "unrestorable"],
  parseSave: ["newerFormat", "unreadable"],
  checkSave: ["newerFormat", "unplaced", "unreadable"],
  loadSave: ["newerFormat", "unplaced", "unreadable"],
  loadSaveValues: ["newerFormat", "unreadable"],
  setVariable: ["boundElsewhere", "constant", "noSuchFrame", "unknownVariable"],
  setEntry: ["frozen", "nanKey", "staleTable"],
  callTracked: ["paused", "raised", "staleArgument", "unknownFunction"],
  textTracked: ["paused", "raised", "staleArgument"],
};

const INVENTORY: Record<string, readonly string[]> = {
  "Story members used outside the VM": [
    "root",
    "state",
    "variablesState",
    "canContinue",
    "Continue",
    "ContinueAsync",
    "asyncContinueComplete",
    "CancelAsyncContinue",
    "continueShowedSomething",
    "ResetState",
    "stateIsPristine",
    "stepCount",
    "stepLimit",
    "currentParts",
    "currentDisplayInstructions",
    "currentChoices",
    "processEscapes",
    "collapseWhitespace",
    "ChooseChoiceIndex",
    "ChooseChoice",
    "ChoosePathString",
    "ChooseAddress",
    "currentAddress",
    "previousAddress",
    "stackAddresses",
    "flowName",
    "debugFrames",
    "HasFunction",
    "EvaluateFunction",
    "onError",
    "onExecute",
    "executedLog",
    "beatLog",
    "onMakeChoice",
    "onEvaluateCondition",
    "simulator",
    "pauseBeforeEvaluatingConditions",
    "pausedBeforeCondition",
    "pausedConditionValue",
    "keepBeatSnapshots",
    "history",
    "snapshots",
    "capture",
    "captureBeat",
    "canRestore",
    "restore",
    "saveOfSnapshot",
    "toSave",
    "loadSave",
    "checkSave",
  ],
  "Further story members used outside the VM": [
    "ContinueMaximally",
    "ChooseStart",
    "resetSeed",
    "ending",
    "endedAt",
    "endsTunnelAtBase",
    "tunnelEndedAt",
    "startsAwayFromStoryStart",
    "loadProgramSnapshot",
    "loadSaveValues",
    "editedSave",
    "declarationsCarried",
    "declarationsFor",
    "callsMade",
    "currentErrors",
    "currentWarnings",
    "snapshots",
    "history",
    "saveHistory",
    "rewindBeats",
    "declarations",
    "reactiveDeps",
  ],
  "Story members with no caller outside the VM": [
    "ResetErrors",
    "currentText",
    "currentTags",
    "CallLuauFunction",
    "CallLuauFunctionProtected",
    "Error",
    "ErrorFrom",
    "Warning",
    "AddError",
    "CallStackTrace",
    "CallFrameCount",
    "CallFramePath",
    "CallFrameName",
    "FunctionLabel",
    "errorMessageFormatter",
    "errorCalledByBuiltin",
  ],
  "Reached through `state`": [
    "variablesState",
    "callStack",
    "ForceEnd",
    "callstackDepth",
    "visitLog",
    "storySeed",
    "previousRandom",
    "visitsMade",
    "cellsRead",
    "cellsWritten",
    "beatSnapshot",
    "position",
    "LoadJson",
    "toJson",
    "ResetErrors",
    "generatedChoices",
  ],
  "Reached through `variablesState`": [
    "beginReactiveRead",
    "endReactiveRead",
    "takeReactiveChanges",
    "restoreReactiveChanges",
    "recordReactiveTableChange",
    "reactiveDepsEnabled",
    "TakeWrites",
    "trackWrites",
    "writeWatch",
    "WriteBarrier",
    "GetVariableWithName",
    "GetGlobalVariableValue",
    "GlobalVariableExistsWithName",
    "SetGlobal",
    "ValueAtVariablePointer",
    "BindingOf",
    "BindingThrough",
    "globalEntries",
    "callStack",
    "_globalVariables",
  ],
  "Reached on the call stack": [
    "currentThread",
    "currentElementIndex",
    "ThreadWithIndex",
    "_threads",
    "Thread.threadIndex",
    "Thread.callstack",
    "Element.temporaryScopes",
  ],
  "Lookups called on `story.root`": [
    "branchAt",
    "sceneAt",
    "sceneOf",
    "position",
    "addressAt",
    "labelOf",
    "optionEntriesOn",
    "optionAt",
    "declarations",
    "locationOf",
    "durableAddress",
    "placeDurableAddress",
    "statementSave",
    "placesStatement",
    "countOfFormKey",
    "countFormKey",
    "globalsDeclaredBy",
    "carryStoreListing",
  ],
  "VM classes imported outside the VM": [
    "NullValue",
    "ObjectValue",
    "VariablePointerValue",
    "InkObject",
    "PushPopType",
    "StepLimitExceeded",
    "ErrorType",
    "CallStack",
    "VariableBinding",
    "WriteWatch",
    "AbstractValue",
    "BoolValue",
    "StringValue",
    "IntValue",
    "FloatValue",
    "ObjectValue[]",
    "ProgramSnapshot",
  ],
  "What the VM asks of its environment": [
    "console.log",
    "StdLib.ts:2589",
    "Date.now",
    "StdLib.ts:4437",
    "StdLib.ts:4493",
    "performance.now",
    "StdLib.ts:4427-4429",
    "Date",
    "StdLib.ts:816-835",
    "ProgramStoryState.ts:396",
    "tostring(table)",
    "StdLib.ts:116-126",
    "evaluation.ts:132-147",
    "Math.random",
    "MethodDispatch.ts:511",
  ],
  "Module-level state and functions": [
    "ambientReads",
    "storyDraws",
    "executionWatch.listener",
    "programSnapshotDigest",
    "applyStartValues",
    "applySaveValueChanges",
    "buildDefinesContext",
  ],
};

describe("the story VM's surface", () => {
  test("has an example caller for the host and for every group of Vm", () => {
    expect(allTrue.every(Boolean)).toBe(true);
    expect(groupsOfVm().length).toBeGreaterThan(0);
    expect(Object.keys(callers).sort()).toEqual(["Host", ...groupsOfVm()].sort());
    for (const examples of Object.values(callers)) {
      expect(examples.length).toBeGreaterThan(0);
    }
  });

  test("imports no VM module", () => {
    expect(surfaceFiles()).toContain("Vm.ts");
    const outside = surfaceFiles().flatMap((file) =>
      ts
        .preProcessFile(readFileSync(join(SURFACE, file), "utf8"), true, true)
        .importedFiles.map((imported) => imported.fileName)
        .filter(
          (specifier) =>
            !/^\.\/[A-Za-z]+$/.test(specifier) &&
            specifier !== "../compiler/types/programAddress",
        )
        .map((specifier) => `${file} -> ${specifier}`),
    );
    expect(outside).toEqual([]);
  });

  test("declares types only, and none of them is any", () => {
    expect(surfaceFiles()).toContain("Vm.ts");
    const found: string[] = [];
    for (const file of surfaceFiles()) {
      const source = sourceOf(file);
      for (const statement of source.statements) {
        const typeOnly =
          ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement) ||
          (ts.isImportDeclaration(statement) &&
            statement.importClause?.isTypeOnly === true) ||
          (ts.isExportDeclaration(statement) && statement.isTypeOnly);
        if (!typeOnly) {
          found.push(`${file}: ${statement.getText().split("\n")[0]}`);
        }
      }
      const visit = (node: ts.Node): void => {
        if (node.kind === ts.SyntaxKind.AnyKeyword) {
          found.push(`${file}: any in ${node.parent.getText()}`);
        }
        node.forEachChild(visit);
      };
      visit(source);
    }
    expect(found).toEqual([]);
  });

  test("is specified operation by operation", () => {
    expect(surfaceFiles()).toContain("Vm.ts");
    const text = specification();
    const specified = [...text.matchAll(/^#### `([A-Za-z]+)\(/gm)].map(
      (match) => match[1]!,
    );
    const surface = surfaceTypes();
    expect(surface?.problems).toEqual([]);
    const members = membersOf("Vm");
    const operations = members.map((member) => member.name);
    expect(operations.length).toBeGreaterThan(0);
    expect(members.filter((member) => !member.method)).toEqual([]);
    expect([...operations].sort()).toEqual(
      groupsOfVm()
        .flatMap(membersOf)
        .map((member) => member.name)
        .sort(),
    );
    expect([...specified].sort()).toEqual([...operations, "createVm"].sort());
    const createVm = surface?.types.get("CreateVm");
    const fallible = [
      ...members,
      {
        name: "createVm",
        declaresFailure: true,
        failures: surface && createVm ? failuresOf(surface, createVm) : [],
      },
    ].filter((member) => member.declaresFailure || member.failures.length > 0);
    expect(
      Object.fromEntries(
        fallible.map((member) => [member.name, [...member.failures].sort()]),
      ),
    ).toEqual(FAILURES);
    const entries = [...sectionsOf(text, "####")];
    const entryOf = (operation: string): string =>
      entries.find(([heading]) => heading.startsWith(`\`${operation}(`))?.[1] ??
      "";
    expect(
      fallible.flatMap((member) =>
        member.failures
          .filter((kind) => !entryOf(member.name).includes(`\`${kind}\``))
          .map((kind) => `${member.name}: ${kind}`),
      ),
    ).toEqual([]);
    const host = sectionsOf(text, "##").get("Host") ?? "";
    const hostFunctions = membersOf("Host");
    expect(hostFunctions.length).toBeGreaterThan(0);
    for (const operation of hostFunctions) {
      expect(host).toContain(`\`${operation.name}(`);
    }
    for (const file of surfaceFiles().filter((name) => /^Vm[A-Z]/.test(name))) {
      expect(text).toContain(`Declared in \`${file}\``);
    }
  });

  test("maps every member of the inventory to a declared name, the program root or a reason", () => {
    const mapping = specification().split(/^## Mapping\r?$/m)[1] ?? "";
    const tables = new Map(
      [...sectionsOf(mapping, "###")].map(
        ([heading, section]) => [heading, tableOf(section)] as const,
      ),
    );
    const missing: string[] = [];
    for (const [heading, members] of Object.entries(INVENTORY)) {
      const mapped = new Set(
        (tables.get(heading)?.rows ?? []).flatMap((row) => row.names),
      );
      for (const member of members) {
        if (!mapped.has(member)) {
          missing.push(`${heading}: ${member}`);
        }
      }
    }
    expect(missing).toEqual([]);
    expect([...tables.values()].flatMap((table) => table.malformed)).toEqual([]);
    const surface = surfaceTypes();
    const rows = [...tables.values()].flatMap((table) => table.rows);
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows
        .filter((row) => !surface || !saysWhere(row.destination, surface))
        .map((row) => `${row.names.join(", ")} | ${row.destination}`),
    ).toEqual([]);
  });
});
