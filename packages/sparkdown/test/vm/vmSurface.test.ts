import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";
import type { ProgramAddress } from "../../src/compiler/types/ProgramAddress";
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
  DeclarationIssue,
  Deps,
  Ending,
  Host,
  ImageId,
  Literal,
  PackedProgram,
  ProgramUpdate,
  Stop,
  Value,
  ValueRef,
  Verdict,
  Vm,
  VmDebug,
  VmImages,
  VmProgram,
  VmReactive,
  VmRunning,
  VmSavedPositions,
  VmSaves,
  VmSaveValues,
  VmSearch,
  VmValues,
  VmWriteTracking,
} from "../../src/vm";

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
    progress: (at) => {
      calls += 1;
      if (calls % 256 === 0) {
        busy(at);
      }
    },
  };
};

const firstDeclarationIssue = (
  createVm: CreateVm,
  program: PackedProgram,
  host: Host,
): DeclarationIssue | string | null => {
  const created = createVm(program, host, { saveHistory: 16 });
  if (!created.ok) {
    return created.failure.kind === "unknownFunction"
      ? created.failure.name
      : created.failure.message;
  }
  return (
    created.issues.find((issue) => issue.severity === "error") ??
    created.issues[0] ??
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
    const { stop, issues, steps } = vm.run({ steps: 10_000, callDepth: 5_000 });
    if (steps === 0 && issues.length > 0) {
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

const scoreOf = (vm: VmValues): Value => {
  const read = vm.global("score");
  if (!read.ok) {
    return read.failure.kind;
  }
  return vm.setGlobal("score", read.value).ok ? read.value : null;
};

const checkpoint = (vm: VmImages, kept: ImageId[], budget: number): ImageId => {
  const image = vm.captureBeat(kept.length % 50 === 0 ? "keyframe" : "delta");
  if (!kept.includes(image)) {
    kept.push(image);
  }
  while (kept.length > 1 && (vm.imagesSize(kept) ?? 0) > budget) {
    const needed = new Set(kept.flatMap((id) => vm.imageNeeds(id) ?? []));
    const at = kept.findIndex((id) => id !== image && !needed.has(id));
    if (at < 0) {
      break;
    }
    kept.splice(at, 1).forEach((id) => vm.releaseImage(id));
  }
  return image;
};

const rewindOneBeat = (vm: VmImages): string | null => {
  const record = vm.history().at(-2);
  if (!record || !record.waited || !vm.canRestore(record.image, "exact")) {
    return "nothing to rewind to";
  }
  const restored = vm.restore(record.image, "exact");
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
  const raised = loaded.issues.map((issue) => issue.message);
  return loaded.report.exact && raised.length === 0
    ? null
    : [...loaded.report.warnings, ...raised].join("\n");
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

const checkpointSave = (vm: VmSaves, image: ImageId): string | null => {
  if (!vm.canSaveAt(image)) {
    return null;
  }
  const written = vm.toSaveAt(image, "1.0", "beat");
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
    if (local.value.kind !== "table") {
      return [local.name];
    }
    const table = local.value.table;
    const fields = vm.entries(table) ?? [];
    if (parsed.ok && fields.some((field) => field.key === "name")) {
      vm.setEntry(table, "name", parsed.value);
    }
    return fields.map((field) => `${local.name}.${field.key}`);
  });
};

const searchNode = (
  vm: VmSearch & VmRunning & VmImages,
  image: ImageId,
  verdicts: readonly Verdict[],
  target: ProgramAddress,
): { key: string; steps: readonly ProgramAddress[]; taken: number } | null => {
  if (!vm.restore(image).ok) {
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
  const key = `${site}|${vm.imageDigest(fork)}`;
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
    return list.failure.kind === "staleArgument" && list.failure.index === 0
      ? { texts: [], reads: { globals: [], tables: [] } }
      : null;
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
  VmProgram: [firstDeclarationIssue, updateProgram],
  VmRunning: [play, greet],
  VmValues: [showLoading, definedNames, scoreOf],
  VmImages: [checkpoint, rewindOneBeat],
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

type FailureKindOf<Result> =
  Extract<Result, { ok: false }> extends { failure: { kind: infer Kind } }
    ? Kind
    : never;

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
];

const allTrue: SurfaceTypes = [
  true, true, true, true, true, true, true, true, true,
  true, true, true, true, true, true, true, true,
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

const operationsOf = (name: string): string[] =>
  surfaceFiles()
    .flatMap((file) => interfacesOf(sourceOf(file)))
    .filter((declared) => declared.name.text === name)
    .flatMap((declared) => declared.members)
    .filter(ts.isMethodSignature)
    .map((member) => member.name.getText());

interface Member {
  readonly name: string;
  readonly method: boolean;
  readonly failures: readonly string[];
}

const isNamedType = (
  node: ts.Node,
): node is ts.InterfaceDeclaration | ts.TypeAliasDeclaration =>
  ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node);

const partsOf = (type: ts.Type): ts.Type[] =>
  type.isUnion() ? type.types : [type];

const failuresOf = (
  checker: ts.TypeChecker,
  type: ts.Type,
  at: ts.Node,
): string[] => {
  const typesOf = (owner: ts.Type, name: string): ts.Type[] => {
    const property = owner.getProperty(name);
    return property
      ? partsOf(checker.getTypeOfSymbolAtLocation(property, at))
      : [];
  };
  return type
    .getCallSignatures()
    .flatMap((signature) => partsOf(signature.getReturnType()))
    .flatMap((result) => typesOf(result, "failure"))
    .flatMap((failure) => typesOf(failure, "kind"))
    .flatMap((kind) => (kind.isStringLiteral() ? [kind.value] : []));
};

const declaredIn = <Found>(
  file: string,
  name: string,
  read: (checker: ts.TypeChecker, type: ts.Type, at: ts.Node) => Found[],
): Found[] => {
  if (!surfaceFiles().includes(file)) {
    return [];
  }
  const program = ts.createProgram({
    rootNames: [join(SURFACE, file)],
    options: { noEmit: true, noLib: true, types: [] },
  });
  const checker = program.getTypeChecker();
  const statements: readonly ts.Statement[] =
    program.getSourceFile(join(SURFACE, file))?.statements ?? [];
  return statements
    .filter(isNamedType)
    .filter((declared) => declared.name.text === name)
    .flatMap((declared) =>
      read(checker, checker.getTypeAtLocation(declared.name), declared),
    );
};

const membersOf = (file: string, name: string): Member[] =>
  declaredIn(file, name, (checker, type, at) =>
    checker.getPropertiesOfType(type).map((property) => ({
      name: property.name,
      method: (property.declarations ?? []).every(ts.isMethodSignature),
      failures: failuresOf(
        checker,
        checker.getTypeOfSymbolAtLocation(property, at),
        at,
      ),
    })),
  );

interface SurfaceNames {
  readonly names: ReadonlySet<string>;
  readonly members: ReadonlyMap<string, ReadonlySet<string>>;
}

const surfaceNames = (): SurfaceNames => {
  const own = new Map<string, Set<string>>();
  const bases = new Map<string, string[]>();
  for (const file of surfaceFiles()) {
    for (const statement of sourceOf(file).statements.filter(isNamedType)) {
      const held = new Set<string>();
      const visit = (node: ts.Node): void => {
        if (
          ts.isMethodSignature(node) ||
          ts.isPropertySignature(node) ||
          ts.isNamedTupleMember(node)
        ) {
          held.add(node.name.getText());
        } else if (
          ts.isLiteralTypeNode(node) &&
          ts.isStringLiteral(node.literal)
        ) {
          held.add(node.literal.text);
        }
        node.forEachChild(visit);
      };
      visit(statement);
      own.set(statement.name.text, held);
      bases.set(
        statement.name.text,
        ts.isInterfaceDeclaration(statement)
          ? (statement.heritageClauses ?? []).flatMap((clause) =>
              clause.types.map((type) => type.expression.getText()),
            )
          : [],
      );
    }
  }
  const withInherited = (name: string): Set<string> =>
    new Set([
      ...(own.get(name) ?? []),
      ...(bases.get(name) ?? []).flatMap((base) => [...withInherited(base)]),
    ]);
  const members = new Map(
    [...own.keys()].map((name) => [name, withInherited(name)] as const),
  );
  return {
    names: new Set([...members].flatMap(([name, held]) => [name, ...held])),
    members,
  };
};

interface MappingRow {
  readonly member: string;
  readonly destination: string;
}

const rowsOf = (section: string): MappingRow[] =>
  section
    .split("\n")
    .flatMap((line) => {
      const cells = /^\| ([^|]*) \| (.*) \|$/.exec(line);
      return cells ? [{ member: cells[1]!, destination: cells[2]! }] : [];
    })
    .filter((row) => !/^-+$/.test(row.member) && row.destination !== "Goes to");

const saysWhere = (destination: string, surface: SurfaceNames): boolean => {
  if (destination.startsWith("Program root")) {
    return true;
  }
  if (destination.startsWith("No counterpart:")) {
    return destination.slice("No counterpart:".length).trim().length > 0;
  }
  const first = /`([^`]+)`/.exec(destination)?.[1];
  if (first === undefined) {
    return false;
  }
  const [head = "", ...rest] = first.replace(/\(.*?\)/g, "").split(".");
  const members = surface.members.get(head);
  return members
    ? rest.every((part) => members.has(part))
    : [head, ...rest].every((part) => surface.names.has(part));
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

const firstCellNames = (section: string): Set<string> => {
  const names = new Set<string>();
  for (const line of section.split("\n")) {
    const cell = /^\| ([^|]*) \|/.exec(line)?.[1] ?? "";
    for (const match of cell.matchAll(/`([^`]+)`/g)) {
      names.add(match[1]!);
    }
  }
  return names;
};

const INVENTORY: Record<string, readonly string[]> = {
  "Members of `StoryEngine` used outside the VM": [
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
    "currentStyledText",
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
    "keepBeatImages",
    "history",
    "images",
    "capture",
    "captureBeat",
    "canRestore",
    "restore",
    "saveOfImage",
    "toSave",
    "loadSave",
    "checkSave",
  ],
  "Members used outside the VM that `StoryEngine` does not declare": [
    "ContinueMaximally",
    "ChooseStart",
    "resetSeed",
    "ending",
    "endedAt",
    "endsTunnelAtBase",
    "tunnelEndedAt",
    "startsAwayFromStoryStart",
    "pausedJumpValue",
    "loadImage",
    "loadSaveValues",
    "editedSave",
    "declarationsCarried",
    "declarationsFor",
    "callsMade",
    "currentErrors",
    "currentWarnings",
    "images",
    "history",
    "saveHistory",
    "rewindBeats",
    "declarations",
    "reactiveDeps",
  ],
  "Members of `StoryEngine` with no caller outside the VM": [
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
    "beatImage",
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
    "ProgramImage",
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
    "imageDigest",
    "startStoryAt",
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
            specifier !== "../compiler/types/ProgramAddress",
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
    const text = specification();
    const specified = [...text.matchAll(/^#### `([A-Za-z]+)\(/gm)].map(
      (match) => match[1]!,
    );
    const members = membersOf("Vm.ts", "Vm");
    const operations = members.map((member) => member.name);
    expect(operations.length).toBeGreaterThan(0);
    expect(members.filter((member) => !member.method)).toEqual([]);
    expect([...operations].sort()).toEqual(
      groupsOfVm().flatMap(operationsOf).sort(),
    );
    expect([...specified].sort()).toEqual([...operations, "createVm"].sort());
    const entries = [...sectionsOf(text, "####")];
    const entryOf = (operation: string): string =>
      entries.find(([heading]) => heading.startsWith(`\`${operation}(`))?.[1] ??
      "";
    const failing = [
      ...members,
      {
        name: "createVm",
        failures: declaredIn("VmProgram.ts", "CreateVm", failuresOf),
      },
    ].filter((member) => member.failures.length > 0);
    expect(failing.length).toBeGreaterThan(1);
    expect(
      failing.flatMap((member) =>
        member.failures
          .filter((kind) => !entryOf(member.name).includes(`\`${kind}\``))
          .map((kind) => `${member.name}: ${kind}`),
      ),
    ).toEqual([]);
    const host = sectionsOf(text, "##").get("Host") ?? "";
    const hostFunctions = membersOf("Host.ts", "Host");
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
    const sections = sectionsOf(mapping, "###");
    const missing: string[] = [];
    for (const [heading, members] of Object.entries(INVENTORY)) {
      const mapped = firstCellNames(sections.get(heading) ?? "");
      for (const member of members) {
        if (!mapped.has(member)) {
          missing.push(`${heading}: ${member}`);
        }
      }
    }
    expect(missing).toEqual([]);
    const surface = surfaceNames();
    const rows = [...sections.values()].flatMap(rowsOf);
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows
        .filter((row) => !saysWhere(row.destination, surface))
        .map((row) => `${row.member} | ${row.destination}`),
    ).toEqual([]);
  });
});
