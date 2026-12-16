import type { RangeSet } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import type { Range } from "../types/SparkDiagnostic";
import type { SparkProgram } from "../types/SparkProgram";
import { sameContextEntry } from "../utils/contextReads";
import { getContextEntry } from "../utils/getContextEntry";
import { profile } from "../utils/profile";
import { evaluatedIn, PassWorkCounter, type PassWork } from "../utils/passWork";
import {
  isInputTable,
  type DerivedTable,
  type FactPlace,
  type GroupOutcome,
  type GroupValidator,
  type InputTable,
  type Outcome,
  type ProjectCheck,
  type ProjectLocation,
  type ProjectOutcome,
  type ProjectInputs,
  type ProjectItem,
  type ProjectReadView,
  type StatementValidator,
  type Table,
} from "../validators/contracts";
import type { OpaquePass } from "../validators/OpaquePass";
import { tableKeyId } from "../validators/tableKey";
import type { SparkdownAnnotation } from "./SparkdownAnnotation";
import { TreeNodeView } from "./TreeNodeView";

type Context = { [type: string]: { [name: string]: any } };

export interface ValidatedDocument {
  read(from: number, to: number): string;
  range(from: number, to: number): Range;
}

export interface ProjectPlace extends ProjectItem {
  uri: string;
}

export interface ValidationScripts {
  readonly project?: ProjectPlace;
  readonly uris: readonly string[];
  document(uri: string): ValidatedDocument | undefined;
  tree(uri: string): Tree | undefined;
  annotations(uri: string, name: string): RangeSet<SparkdownAnnotation<unknown>> | undefined;
}

export interface PlacedOutcome {
  uri: string;
  range: Range;
  validator: string;
  outcome: Outcome;
}

export interface ReconcileStep {
  name: string;
  reconcile(outcomes: readonly PlacedOutcome[]): void;
}

export interface FieldPass {
  name: string;
  fill(program: SparkProgram, read: ProjectReadView): void;
}

export type CheckStep = OpaquePass | StatementValidator<any, any> | GroupValidator<any> | ProjectCheck<any> | ReconcileStep;

export interface ValidationRun {
  program: SparkProgram;
  commit: boolean;
  fill: readonly OpaquePass[];
  fields?: readonly FieldPass[];
  check: readonly CheckStep[];
  scripts: () => ValidationScripts;
  context: () => Context | undefined;
  authored?: () => Context | undefined;
  locate?: (at: object) => ProjectLocation | undefined;
  inputs: () => ProjectInputs;
  profilerId?: string;
}

export const READ_HAS = 0;
export const READ_ENTRY = 1;
export const READ_NAMES = 2;
export const READ_TYPES = 3;
export const READ_GET = 4;

export interface RecordedRead {
  readonly op: number;
  readonly type?: string;
  readonly name?: string;
  readonly table?: Table<any, any>;
  readonly key?: unknown;
  readonly value: unknown;
}

interface TableEntry {
  readonly value: unknown;
  readonly reads: readonly RecordedRead[] | null;
  verifiedAt: number;
}

interface ResultEntry {
  readonly length: number;
  readonly outcomes: readonly Outcome[];
  readonly reads: readonly RecordedRead[];
  readonly facts: readonly (readonly [string, unknown])[];
  readonly base?: number;
  readonly marks?: readonly PlacedMark[];
  verifiedAt: number;
}

type CollectFacts = (uri: string, from: number, facts: readonly (readonly [string, unknown])[]) => void;

interface PlacedMark {
  readonly mark: SparkdownAnnotation<unknown>;
  readonly from: number;
  readonly length: number;
}

interface StatementFacts {
  readonly uri: string;
  readonly from: number;
  readonly facts: readonly (readonly [string, unknown])[];
}

interface FactAt {
  readonly uri: string;
  readonly from: number;
}

interface PlaceRead {
  readonly fact: number;
  readonly offset: number;
  readonly value: FactPlace;
}

interface ProjectEntry {
  readonly outcomes: readonly ProjectOutcome[];
  readonly reads: readonly RecordedRead[];
  verifiedAt: number;
}

interface GroupEntry {
  readonly facts: readonly unknown[];
  readonly outcomes: readonly GroupOutcome[];
  readonly reads: readonly RecordedRead[];
  readonly places: readonly PlaceRead[];
  verifiedAt: number;
}

const sameMarks = (kept: readonly PlacedMark[] | undefined, marks: readonly PlacedMark[]): boolean =>
  kept !== undefined &&
  kept.length === marks.length &&
  kept.every((item, i) => item.mark === marks[i]!.mark && item.from === marks[i]!.from && item.length === marks[i]!.length);

const bufferedStatements = new WeakMap<object, Map<number, string>>();

const structureOf = (nodes: Uint16Array, at: number): string => {
  const from = nodes[at + 1]!;
  let structure = "";
  for (let i = at; i < nodes[at + 3]!; i += 4) {
    structure += String.fromCharCode(nodes[i]!, nodes[i + 1]! - from, nodes[i + 2]! - from, nodes[i + 3]! - at);
  }
  return structure;
};

const statementIdentity = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): object | string | undefined => {
  if (node.tree) return node.tree;
  const internals = node as unknown as { context?: { buffer?: { buffer: Uint16Array } }; index?: unknown };
  const buffer = internals.context?.buffer;
  const index = internals.index;
  if (!buffer || typeof index !== "number") return undefined;
  let statements = bufferedStatements.get(buffer);
  if (!statements) {
    statements = new Map();
    bufferedStatements.set(buffer, statements);
  }
  let identity = statements.get(index);
  if (identity === undefined) {
    identity = structureOf(buffer.buffer, index) + read(node.from, node.to);
    statements.set(index, identity);
  }
  return identity;
};

interface NameArray {
  readonly keys: readonly string[];
  readonly array: readonly string[];
}

interface Layer {
  tables: Map<Table<any, any>, Map<string, TableEntry>>;
  names: Map<string, NameArray>;
  types?: readonly string[];
}

export type Evaluation =
  | {
      kind: "validator";
      validator: StatementValidator<any, any>;
      item: unknown;
      reads: readonly RecordedRead[];
      outcomes: readonly Outcome[];
      facts: readonly (readonly [string, unknown])[];
    }
  | { kind: "table"; table: DerivedTable<any, any>; key: unknown; reads: readonly RecordedRead[]; value: unknown }
  | { kind: "project"; check: ProjectCheck<any>; key: unknown; reads: readonly RecordedRead[]; outcomes: readonly ProjectOutcome[] }
  | {
      kind: "group";
      group: GroupValidator<any>;
      key: string;
      facts: readonly unknown[];
      reads: readonly RecordedRead[];
      places: readonly PlaceRead[];
      outcomes: readonly GroupOutcome[];
    };

export interface RunSummary {
  passes: { name: string; evaluated: number; reused: number; ms: number }[];
  compare: { ms: number; reads: number };
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

const STRICT = typeof process !== "undefined" && !!process.env?.["VITEST"];

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
};

const freezeProjectOutcome = (outcome: ProjectOutcome): void => {
  for (const [key, value] of Object.entries(outcome)) {
    if (key === "place") Object.freeze(value);
    else deepFreeze(value);
  }
  Object.freeze(outcome);
};

const sameKeys = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((key, i) => key === b[i]);

const hasOwnKey = (record: object | undefined) => {
  for (const key in record) {
    if (Object.hasOwn(record, key)) return true;
  }
  return false;
};

const readKeys = new WeakMap<RecordedRead, string>();
const tableIds = new WeakMap<Table<any, any>, number>();
let nextTableId = 0;

const readKeyOf = (read: RecordedRead): string => {
  let key = readKeys.get(read);
  if (key === undefined) {
    if (read.op === READ_GET) {
      let id = tableIds.get(read.table!);
      if (id === undefined) {
        id = nextTableId;
        nextTableId += 1;
        tableIds.set(read.table!, id);
      }
      key = `${read.op}\u0000${id}\u0000${tableKeyId(read.key)}`;
    } else {
      key = `${read.op}\u0000${read.type ?? ""}\u0000${read.name ?? ""}`;
    }
    readKeys.set(read, key);
  }
  return key;
};

class DistinctReads {
  protected readonly byKey = new Map<string, RecordedRead>();

  add(reads: readonly RecordedRead[]): void {
    for (const read of reads) {
      const key = readKeyOf(read);
      if (!this.byKey.has(key)) this.byKey.set(key, read);
    }
  }

  list(): RecordedRead[] {
    return [...this.byKey.values()];
  }
}

const distinct = (reads: readonly RecordedRead[]): RecordedRead[] => {
  const found = new DistinctReads();
  found.add(reads);
  return found.list();
};

const isValidator = (step: CheckStep): step is StatementValidator<any, any> => "check" in step && "items" in step;

const isReconcile = (step: CheckStep): step is ReconcileStep => "reconcile" in step;

const isGroup = (step: CheckStep): step is GroupValidator<any> => "facts" in step && "check" in step;

const isProjectCheck = (step: CheckStep): step is ProjectCheck<any> => "keys" in step && "check" in step;

const sameFacts = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((fact, i) => sameStructure(fact, b[i]));

const samePlace = (a: FactPlace, b: FactPlace): boolean => a.uri === b.uri && a.line === b.line;

const shift = (outcomes: readonly Outcome[], by: number): Outcome[] =>
  by === 0 ? [...outcomes] : outcomes.map((outcome) => ({ ...outcome, from: outcome.from + by, to: outcome.to + by }));

class Session {
  readonly verified = new Set<object>();
  readonly names = new Map<string, readonly string[]>();
  types?: readonly string[];
  readonly computing = new Set<string>();
  compareMs = 0;
  comparedReads = 0;
  timing: "compare" | "compute" | undefined;
  timingSince = 0;
  protected _inputs?: ProjectInputs;

  constructor(
    readonly runner: ProjectValidationRunner,
    readonly revision: number,
    readonly commit: boolean,
    readonly context: Context | undefined,
    readonly authored: Context | undefined,
    readonly readInputs: () => ProjectInputs,
    readonly canonical: Layer,
    readonly overlay: Layer | undefined,
  ) {}

  refreshInputs(): void {
    this._inputs = undefined;
  }

  protected get writable(): Layer {
    return this.overlay ?? this.canonical;
  }

  isVerified(entry: { verifiedAt: number }): boolean {
    return this.commit ? entry.verifiedAt === this.revision : this.verified.has(entry);
  }

  markVerified(entry: { verifiedAt: number }): void {
    if (this.commit) entry.verifiedAt = this.revision;
    else this.verified.add(entry);
  }

  namesOf(type: string): readonly string[] {
    const memo = this.names.get(type);
    if (memo) return memo;
    const table = this.authored && Object.hasOwn(this.authored, type) ? this.authored[type] : undefined;
    const keys = Object.keys(table ?? {});
    const previous = this.overlay?.names.get(type) ?? this.canonical.names.get(type);
    let array: readonly string[];
    if (previous && sameKeys(previous.keys, keys)) {
      array = previous.array;
    } else {
      const sorted = [...keys].sort();
      array = previous && sameKeys(previous.array, sorted) ? previous.array : Object.freeze(sorted);
      this.writable.names.set(type, { keys, array });
    }
    this.names.set(type, array);
    return array;
  }

  typesNow(): readonly string[] {
    if (this.types) return this.types;
    const found = Object.keys(this.authored ?? {})
      .filter((type) => hasOwnKey(this.authored![type]))
      .sort();
    const previous = this.overlay?.types ?? this.canonical.types;
    const array = previous && sameKeys(previous, found) ? previous : Object.freeze(found);
    if (array !== previous) this.writable.types = array;
    this.types = array;
    return array;
  }

  answer(read: RecordedRead): unknown {
    switch (read.op) {
      case READ_HAS:
        return getContextEntry(this.context, read.type!, read.name!) !== undefined;
      case READ_ENTRY:
        return getContextEntry(this.context, read.type!, read.name!);
      case READ_NAMES:
        return this.namesOf(read.type!);
      case READ_TYPES:
        return this.typesNow();
      default:
        return this.tableValue(read.table!, read.key);
    }
  }

  time(mode: "compare" | "compute" | undefined): "compare" | "compute" | undefined {
    const at = now();
    if (this.timing === "compare") this.compareMs += at - this.timingSince;
    const previous = this.timing;
    this.timing = mode;
    this.timingSince = at;
    return previous;
  }

  stillValid(reads: readonly RecordedRead[]): boolean {
    if (reads.length === 0) return true;
    const previous = this.time("compare");
    try {
      for (const read of reads) {
        this.comparedReads += 1;
        const answer = this.answer(read);
        if (answer !== read.value && !(read.op === READ_ENTRY && sameContextEntry(answer, read.value))) return false;
      }
      return true;
    } finally {
      this.time(previous);
    }
  }

  recorder(reads: RecordedRead[]): ProjectReadView {
    const view: ProjectReadView = {
      has: (type, name) => {
        const value = getContextEntry(this.context, type, name) !== undefined;
        reads.push({ op: READ_HAS, type, name, value });
        return value;
      },
      entry: (type, name) => {
        const value = getContextEntry(this.context, type, name);
        reads.push({ op: READ_ENTRY, type, name, value });
        return value;
      },
      names: (type) => {
        const value = this.namesOf(type);
        reads.push({ op: READ_NAMES, type, value });
        return value;
      },
      types: () => {
        const value = this.typesNow();
        reads.push({ op: READ_TYPES, value });
        return value;
      },
      get: <Key, Value>(table: Table<Key, Value>, key: Key): Value => {
        const value = this.tableValue(table, key);
        reads.push({ op: READ_GET, table, key, value });
        return value;
      },
    };
    return view;
  }

  tableValue<Key, Value>(table: Table<Key, Value>, key: Key): Value {
    const id = tableKeyId(key);
    const entry = this.overlay?.tables.get(table)?.get(id) ?? this.canonical.tables.get(table)?.get(id);
    if (entry && this.isVerified(entry)) {
      return entry.value as Value;
    }
    if (isInputTable(table)) {
      return this.inputValue(table, key, id, entry);
    }
    const work = this.runner.work.pass(table.name, "keys");
    if (entry && this.stillValid(entry.reads!)) {
      this.markVerified(entry);
      work.reused += 1;
      return entry.value as Value;
    }
    const cycle = `${table.name}\u0000${id}`;
    if (this.computing.has(cycle)) {
      throw new Error(`Table ${table.name} reads its own key ${id}`);
    }
    this.computing.add(cycle);
    const recorded: RecordedRead[] = [];
    let value: Value;
    const previous = this.time("compute");
    try {
      value = table.compute(key, this.recorder(recorded));
    } finally {
      this.time(previous);
      this.computing.delete(cycle);
    }
    work.evaluated += 1;
    const reads = distinct(recorded);
    if (entry && (entry.value === value || table.equal?.(entry.value as Value, value))) {
      value = entry.value as Value;
    } else if (this.runner.strict) {
      deepFreeze(value);
    }
    if (this.runner.strict) {
      Object.freeze(reads);
      this.runner.evaluations.push({ kind: "table", table, key, reads, value });
    }
    const next: TableEntry = { value, reads, verifiedAt: -1 };
    this.markVerified(next);
    this.store(table, id, next);
    return value;
  }

  protected inputValue<Key, Value>(table: InputTable<Key, Value>, key: Key, id: string, entry: TableEntry | undefined): Value {
    const value = table.input(key, (this._inputs ??= this.readInputs()));
    if (entry && (entry.value === value || table.equal?.(entry.value as Value, value))) {
      this.markVerified(entry);
      return entry.value as Value;
    }
    const next: TableEntry = { value, reads: null, verifiedAt: -1 };
    this.markVerified(next);
    this.store(table, id, next);
    return value;
  }

  protected store(table: Table<any, any>, id: string, entry: TableEntry): void {
    const layer = this.writable;
    let byKey = layer.tables.get(table);
    if (!byKey) {
      byKey = new Map();
      layer.tables.set(table, byKey);
    }
    byKey.set(id, entry);
  }
}

export class ProjectValidationRunner {
  readonly work = new PassWorkCounter();
  readonly strict: boolean;
  evaluations: Evaluation[] = [];
  lastRun: RunSummary = { passes: [], compare: { ms: 0, reads: 0 } };
  protected _revision = 0;
  protected _canonical: Layer = { tables: new Map(), names: new Map() };
  protected _statements = new Map<string, Map<string, Map<unknown, ResultEntry>>>();
  protected _items = new Map<string, WeakMap<object, ResultEntry>>();
  protected _groups = new Map<string, Map<string, GroupEntry>>();
  protected _projectChecks = new Map<string, Map<string, ProjectEntry>>();
  protected _runFacts = new Map<string, StatementFacts[]>();
  protected _suppressed = new Set<string>();

  constructor(options: { strict?: boolean } = {}) {
    this.strict = options.strict ?? STRICT;
  }

  get suppressedCodes(): ReadonlySet<string> {
    return this._suppressed;
  }

  run(plan: ValidationRun): void {
    const summary: RunSummary = { passes: [], compare: { ms: 0, reads: 0 } };
    this.evaluations = [];
    this._runFacts = new Map();
    let validated = false;
    const timed = (name: string, run: () => { evaluated: number; reused: number }) => {
      const started = now();
      const counts = run();
      summary.passes.push({ name, ...counts, ms: now() - started });
    };
    for (const pass of plan.fill) {
      this.note(pass);
      timed(pass.name, () => pass.run(plan.program));
    }
    if (plan.commit) {
      this._revision += 1;
    }
    const published = plan.context();
    const context = published && { ...published };
    const factKeys = new Map<string, Set<string>>();
    const keysOf = (validator: string): ReadonlySet<string> => {
      let keys = factKeys.get(validator);
      if (!keys) {
        const statements = this._runFacts.get(validator);
        if (!statements) {
          throw new Error(`The facts of ${validator} were read before it ran`);
        }
        keys = new Set();
        for (const { facts } of statements) {
          for (const [key] of facts) keys.add(key);
        }
        factKeys.set(validator, keys);
      }
      return keys;
    };
    const session = new Session(
      this,
      this._revision,
      plan.commit,
      context,
      plan.authored?.() ?? context,
      () => ({ ...plan.inputs(), factKeys: keysOf }),
      this._canonical,
      plan.commit ? undefined : { tables: new Map(), names: new Map() },
    );
    for (const field of plan.fields ?? []) {
      timed(field.name, () => {
        field.fill(plan.program, session.recorder([]));
        return { evaluated: 0, reused: 0 };
      });
    }
    session.refreshInputs();
    if (plan.commit) {
      let outcomes: PlacedOutcome[] = [];
      let scripts: ValidationScripts | undefined;
      const steps = plan.check;
      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i]!;
        if (isReconcile(step)) {
          const placed = outcomes;
          outcomes = [];
          profile("start", plan.profilerId, step.name, plan.program.uri);
          timed(step.name, () => {
            step.reconcile(placed);
            return { evaluated: 0, reused: 0 };
          });
          profile("end", plan.profilerId, step.name, plan.program.uri);
        } else if (isProjectCheck(step)) {
          scripts ??= plan.scripts();
          const found = scripts;
          const placed = outcomes;
          profile("start", plan.profilerId, step.name, plan.program.uri);
          timed(step.name, () => this.runProjectCheck(session, step, found, placed, plan.locate));
          profile("end", plan.profilerId, step.name, plan.program.uri);
        } else if (isGroup(step)) {
          scripts ??= plan.scripts();
          const found = scripts;
          const placed = outcomes;
          this.note(step);
          profile("start", plan.profilerId, step.name, plan.program.uri);
          timed(step.name, () => this.runGroup(session, step, found, placed));
          profile("end", plan.profilerId, step.name, plan.program.uri);
        } else if (isValidator(step)) {
          const group: StatementValidator<any, any>[] = [];
          for (; i < steps.length && isValidator(steps[i]!); i += 1) {
            group.push(steps[i] as StatementValidator<any, any>);
          }
          i -= 1;
          scripts ??= plan.scripts();
          const found = scripts;
          const placed = outcomes;
          for (const validator of group) this.note(validator);
          const phase = group.map((validator) => validator.name).join("+");
          profile("start", plan.profilerId, phase, plan.program.uri);
          const started = now();
          const counts = this.runValidators(session, group, found, placed);
          validated = true;
          const ms = (now() - started) / group.length;
          profile("end", plan.profilerId, phase, plan.program.uri);
          for (const validator of group) summary.passes.push({ name: validator.name, ...counts.get(validator)!, ms });
        } else {
          this.note(step);
          timed(step.name, () => step.run(plan.program));
        }
      }
    }
    if (validated) {
      this.sweep();
    }
    summary.compare = { ms: session.compareMs, reads: session.comparedReads };
    this.lastRun = summary;
  }

  protected sweep(): void {
    for (const byKey of this._canonical.tables.values()) {
      for (const [id, entry] of byKey) {
        if (entry.verifiedAt !== this._revision) byKey.delete(id);
      }
    }
  }

  snapshot(): ReadonlyMap<string, readonly unknown[]> {
    const leaves = new Map<string, readonly unknown[]>();
    leaves.set("revision", [this._revision]);
    leaves.set("types", [this._canonical.types]);
    for (const [type, found] of this._canonical.names) {
      leaves.set(`names\u0000${type}`, [found.array, found.keys]);
    }
    for (const [table, byKey] of this._canonical.tables) {
      for (const [id, entry] of byKey) {
        leaves.set(`table\u0000${table.name}\u0000${id}`, [entry, entry.value, entry.reads, entry.verifiedAt, ...(entry.reads ?? []).map((read) => read.value)]);
      }
    }
    for (const [validator, byUri] of this._statements) {
      for (const [uri, byKey] of byUri) {
        let index = 0;
        for (const [key, entry] of byKey) {
          leaves.set(`statement\u0000${validator}\u0000${uri}\u0000${index}`, [key, entry, entry.verifiedAt, ...entry.outcomes, ...entry.reads.map((read) => read.value)]);
          index += 1;
        }
      }
    }
    for (const [check, byKey] of this._projectChecks) {
      for (const [key, entry] of byKey) {
        leaves.set(`project\u0000${check}\u0000${key}`, [entry, entry.verifiedAt, ...entry.outcomes, ...entry.reads.map((read) => read.value)]);
      }
    }
    for (const [group, byKey] of this._groups) {
      for (const [key, entry] of byKey) {
        leaves.set(`group\u0000${group}\u0000${key}`, [entry, entry.verifiedAt, ...entry.facts, ...entry.outcomes, ...entry.reads.map((read) => read.value)]);
      }
    }
    return leaves;
  }

  protected note(step: { suppresses?: readonly string[] }): void {
    for (const code of step.suppresses ?? []) this._suppressed.add(code);
  }

  protected evaluate(
    session: Session,
    validator: StatementValidator<any, any>,
    item: unknown,
    itemFrom: number,
    length: number,
  ): ResultEntry {
    const recorded: RecordedRead[] = [];
    const facts: [string, unknown][] = [];
    const outcomes = validator.check(item, session.recorder(recorded), (key: string, fact: unknown) => {
      facts.push([key, fact]);
    });
    const reads = distinct(recorded);
    for (const outcome of outcomes) {
      if (outcome.kind === "suppress" && !validator.suppresses?.includes(outcome.code)) {
        throw new Error(`Validator ${validator.name} returned a suppress outcome for ${outcome.code}, which it does not name in suppresses`);
      }
    }
    const relative = shift(outcomes, -itemFrom);
    if (this.strict) {
      if (reads.length === 0 && outcomes.some((outcome) => outcome.kind === "diagnostic")) {
        throw new Error(`Validator ${validator.name} reported without reading the project: that report belongs to a LocalSyntaxRule or a ScriptRule`);
      }
      deepFreeze(outcomes);
      deepFreeze(relative);
      deepFreeze(facts);
      Object.freeze(reads);
      this.evaluations.push({ kind: "validator", validator, item, reads, outcomes, facts });
    }
    const entry: ResultEntry = { length, outcomes: relative, reads, facts, base: itemFrom, verifiedAt: -1 };
    session.markVerified(entry);
    return entry;
  }

  protected reusable(session: Session, entry: ResultEntry | undefined, length: number): entry is ResultEntry {
    if (!entry || entry.length !== length) return false;
    if (session.isVerified(entry)) return true;
    if (!session.stillValid(entry.reads)) return false;
    session.markVerified(entry);
    return true;
  }

  protected runValidators(
    session: Session,
    group: readonly StatementValidator<any, any>[],
    scripts: ValidationScripts,
    placed: PlacedOutcome[],
  ): Map<StatementValidator<any, any>, { evaluated: number; reused: number }> {
    const states = group.map((validator) => {
      const work = this.work.pass(validator.name, "statements");
      let items = this._items.get(validator.name);
      if (!items) {
        items = new WeakMap();
        this._items.set(validator.name, items);
      }
      const collected: StatementFacts[] = [];
      this._runFacts.set(validator.name, collected);
      const collect: CollectFacts = (uri, from, facts) => {
        if (facts.length > 0) collected.push({ uri, from, facts });
      };
      return {
        validator,
        work,
        before: { evaluated: work.evaluated, reused: work.reused },
        previousByUri: this._statements.get(validator.name),
        nextByUri: new Map<string, Map<unknown, ResultEntry>>(),
        items,
        collect,
      };
    });
    const nodeStates = states.filter((state) => state.validator.items !== "project" && "nodes" in state.validator.items);
    const project = scripts.project;
    const projectDocument = project && scripts.document(project.uri);
    if (project && projectDocument) {
      const key = `${project.from}:${project.to}`;
      const item: ProjectItem = { from: project.from, to: project.to };
      for (const state of states) {
        if (state.validator.items !== "project") continue;
        const kept = state.previousByUri?.get(project.uri)?.get(key);
        let entry: ResultEntry;
        if (this.reusable(session, kept, project.to - project.from)) {
          state.work.reused += 1;
          entry = kept;
        } else {
          evaluatedIn(state.work, project.uri);
          entry = this.evaluate(session, state.validator, item, 0, project.to - project.from);
        }
        state.nextByUri.set(project.uri, new Map([[key, entry]]));
        state.collect(project.uri, 0, entry.facts);
        for (const outcome of entry.outcomes) {
          placed.push({
            uri: project.uri,
            range: projectDocument.range(outcome.from, outcome.to),
            validator: state.validator.name,
            outcome,
          });
        }
      }
    }
    for (const uri of scripts.uris) {
      const document = scripts.document(uri);
      const tree = scripts.tree(uri);
      if (!document || !tree) continue;
      const placer = (validator: string) => (outcomes: readonly Outcome[], offset: number) => {
        for (const outcome of outcomes) {
          placed.push({ uri, range: document.range(offset + outcome.from, offset + outcome.to), validator, outcome });
        }
      };
      for (const state of states) {
        const items = state.validator.items;
        if (items === "project") continue;
        const next = new Map<unknown, ResultEntry>();
        state.nextByUri.set(uri, next);
        if ("annotations" in items) {
          const set = scripts.annotations(uri, items.annotations);
          if (set) {
            this.walkAnnotations(session, state.validator, state.work, uri, document, tree, set, state.items, state.previousByUri?.get(uri), next, placer(state.validator.name), state.collect);
          }
        }
      }
      if (nodeStates.length > 0) {
        this.walkNodes(
          session,
          nodeStates.map((state) => ({
            validator: state.validator,
            work: state.work,
            previous: state.previousByUri?.get(uri),
            next: state.nextByUri.get(uri)!,
            place: placer(state.validator.name),
            collect: state.collect,
          })),
          uri,
          document,
          tree,
        );
      }
    }
    const counts = new Map<StatementValidator<any, any>, { evaluated: number; reused: number }>();
    for (const state of states) {
      this._statements.set(state.validator.name, state.nextByUri);
      counts.set(state.validator, {
        evaluated: state.work.evaluated - state.before.evaluated,
        reused: state.work.reused - state.before.reused,
      });
    }
    return counts;
  }

  protected runProjectCheck(
    session: Session,
    step: ProjectCheck<any>,
    scripts: ValidationScripts,
    placed: PlacedOutcome[],
    locate: ((at: object) => ProjectLocation | undefined) | undefined,
  ): { evaluated: number; reused: number } {
    const work = this.work.pass(step.name, "keys");
    const before = { evaluated: work.evaluated, reused: work.reused };
    const previous = this._projectChecks.get(step.name);
    const next = new Map<string, ProjectEntry>();
    const keys = step.keys(session.recorder([]));
    const reported = new Set<string>();
    const report = (uri: string, range: Range, outcome: ProjectOutcome) => {
      const id = JSON.stringify([uri, range, outcome.kind, "code" in outcome ? outcome.code : "", "message" in outcome ? outcome.message : ""]);
      if (reported.has(id)) return;
      reported.add(id);
      placed.push({ uri, range, validator: step.name, outcome });
    };
    for (const key of keys) {
      const id = tableKeyId(key);
      if (next.has(id)) continue;
      const kept = previous?.get(id);
      let entry: ProjectEntry;
      if (kept && (session.isVerified(kept) || session.stillValid(kept.reads))) {
        session.markVerified(kept);
        work.reused += 1;
        entry = kept;
      } else {
        work.evaluated += 1;
        const recorded: RecordedRead[] = [];
        const was = session.time("compute");
        let outcomes: ProjectOutcome[];
        try {
          outcomes = step.check(key, session.recorder(recorded));
        } finally {
          session.time(was);
        }
        if (outcomes.some((outcome) => outcome.kind === "suppress")) {
          throw new Error(`Project check ${step.name} returned a suppress outcome, which only a validator naming its code in suppresses may return`);
        }
        const reads = distinct(recorded);
        if (this.strict) {
          outcomes.forEach(freezeProjectOutcome);
          Object.freeze(outcomes);
          Object.freeze(reads);
          this.evaluations.push({ kind: "project", check: step, key, reads, outcomes });
        }
        entry = { outcomes, reads, verifiedAt: -1 };
        session.markVerified(entry);
      }
      next.set(id, entry);
      for (const outcome of entry.outcomes) {
        const place = outcome.place;
        if ("uri" in place) {
          report(place.uri, { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, outcome);
          continue;
        }
        const location = locate?.(place.at);
        const document = location && scripts.document(location.uri);
        if (!location || !document) continue;
        let from = place.within ? location.from + place.within.from : location.from;
        let to = place.within ? location.from + place.within.to : location.to;
        if (place.word !== undefined) {
          const at = document.read(from, to).lastIndexOf(place.word);
          if (at >= 0) {
            from += at;
            to = from + place.word.length;
          }
        }
        report(location.uri, document.range(from, to), outcome);
      }
    }
    this._projectChecks.set(step.name, next);
    return { evaluated: work.evaluated - before.evaluated, reused: work.reused - before.reused };
  }

  protected runGroup(
    session: Session,
    group: GroupValidator<any>,
    scripts: ValidationScripts,
    placed: PlacedOutcome[],
  ): { evaluated: number; reused: number } {
    const statements = this._runFacts.get(group.facts.name);
    if (!statements) {
      throw new Error(`Group validator ${group.name} runs before ${group.facts.name}, the statement validator whose facts it groups`);
    }
    const work = this.work.pass(group.name, "keys");
    const before = { evaluated: work.evaluated, reused: work.reused };
    const byKey = new Map<string, { facts: unknown[]; at: FactAt[] }>();
    for (const { uri, from, facts } of statements) {
      for (const [key, fact] of facts) {
        let found = byKey.get(key);
        if (!found) byKey.set(key, (found = { facts: [], at: [] }));
        found.facts.push(fact);
        found.at.push({ uri, from });
      }
    }
    const placeOf = (at: FactAt | undefined, offset: number): FactPlace => {
      if (!at) return { uri: "", line: -1 };
      const document = scripts.document(at.uri);
      return { uri: at.uri, line: document ? document.range(at.from + offset, at.from + offset).start.line : -1 };
    };
    const previous = this._groups.get(group.name);
    const next = new Map<string, GroupEntry>();
    for (const [key, { facts, at }] of byKey) {
      const kept = previous?.get(key);
      let entry: GroupEntry;
      if (
        kept &&
        sameFacts(kept.facts, facts) &&
        kept.places.every((read) => samePlace(placeOf(at[read.fact], read.offset), read.value)) &&
        (session.isVerified(kept) || session.stillValid(kept.reads))
      ) {
        session.markVerified(kept);
        work.reused += 1;
        entry = kept;
      } else {
        work.evaluated += 1;
        entry = this.evaluateGroup(session, group, key, facts, (fact, offset) => placeOf(at[fact], offset));
      }
      next.set(key, entry);
      for (const outcome of entry.outcomes) {
        const from = at[outcome.fact]!;
        const document = scripts.document(from.uri);
        if (!document) continue;
        placed.push({
          uri: from.uri,
          range: document.range(from.from + outcome.from, from.from + outcome.to),
          validator: group.name,
          outcome,
        });
      }
    }
    this._groups.set(group.name, next);
    return { evaluated: work.evaluated - before.evaluated, reused: work.reused - before.reused };
  }

  protected evaluateGroup(
    session: Session,
    group: GroupValidator<any>,
    key: string,
    facts: readonly unknown[],
    placeOf: (fact: number, offset: number) => FactPlace,
  ): GroupEntry {
    const recorded: RecordedRead[] = [];
    const places: PlaceRead[] = [];
    const place = (fact: number, offset = 0): FactPlace => {
      const value = placeOf(fact, offset);
      places.push({ fact, offset, value });
      return value;
    };
    const previous = session.time("compute");
    let outcomes: GroupOutcome[];
    try {
      outcomes = group.check(key, facts, session.recorder(recorded), place);
    } finally {
      session.time(previous);
    }
    for (const outcome of outcomes) {
      if (!Number.isInteger(outcome.fact) || outcome.fact < 0 || outcome.fact >= facts.length) {
        throw new Error(`Group validator ${group.name} reported at fact ${outcome.fact} of key ${key}, which has ${facts.length}`);
      }
      if (outcome.kind === "suppress" && !group.suppresses?.includes(outcome.code)) {
        throw new Error(`Group validator ${group.name} returned a suppress outcome for ${outcome.code}, which it does not name in suppresses`);
      }
    }
    const reads = distinct(recorded);
    if (this.strict) {
      deepFreeze(outcomes);
      Object.freeze(reads);
      Object.freeze(places);
      this.evaluations.push({ kind: "group", group, key, facts, reads, places, outcomes });
    }
    const entry: GroupEntry = { facts, outcomes, reads, places, verifiedAt: -1 };
    session.markVerified(entry);
    return entry;
  }

  protected walkAnnotations(
    session: Session,
    validator: StatementValidator<any, any>,
    work: PassWork,
    uri: string,
    document: ValidatedDocument,
    tree: Tree,
    set: RangeSet<SparkdownAnnotation<unknown>>,
    items: WeakMap<object, ResultEntry>,
    previous: Map<unknown, ResultEntry> | undefined,
    next: Map<unknown, ResultEntry>,
    place: (outcomes: readonly Outcome[], offset: number) => void,
    collectFacts: CollectFacts,
  ): void {
    const collectItem = (entry: ResultEntry, itemFrom: number) => collectFacts(uri, itemFrom - (entry.base ?? 0), entry.facts);
    const cur = set.iter();
    const collect = (end: number): PlacedMark[] => {
      const found: PlacedMark[] = [];
      while (cur.value && cur.from < end) {
        found.push({ mark: cur.value, from: cur.from, length: cur.to - cur.from });
        cur.next();
      }
      return found;
    };
    const itemEntry = (item: PlacedMark, statementFrom: number): ResultEntry => {
      const kept = items.get(item.mark);
      if (this.reusable(session, kept, item.length)) {
        return kept;
      }
      const from = item.from - statementFrom;
      const written = document.read(item.from, item.from + item.length);
      const entry = this.evaluate(session, validator, { from, to: from + item.length, value: item.mark.type, written }, from, item.length);
      items.set(item.mark, entry);
      return entry;
    };
    for (let node = tree.topNode.firstChild; ; node = node.nextSibling) {
      for (const item of collect(node ? node.from : Number.POSITIVE_INFINITY)) {
        const kept = items.get(item.mark);
        const entry = itemEntry(item, item.from);
        if (entry === kept) work.reused += 1;
        else evaluatedIn(work, uri);
        place(entry.outcomes, item.from);
        collectItem(entry, item.from);
      }
      if (!node) break;
      const found = collect(node.to);
      if (found.length === 0) continue;
      const marks = found.map((item) => ({ mark: item.mark, from: item.from - node.from, length: item.length }));
      const key = marks[0]!.mark;
      const length = node.to - node.from;
      const kept = previous?.get(key) ?? next.get(key);
      if (kept && sameMarks(kept.marks, marks) && this.reusable(session, kept, length)) {
        work.reused += 1;
        next.set(key, kept);
        place(kept.outcomes, node.from);
        for (const item of found) {
          const entry = items.get(item.mark);
          if (entry) collectItem(entry, item.from);
        }
        continue;
      }
      const outcomes: Outcome[] = [];
      const reads = new DistinctReads();
      const facts: (readonly [string, unknown])[] = [];
      let evaluated = false;
      for (const item of found) {
        const before = items.get(item.mark);
        const entry = itemEntry(item, node.from);
        evaluated ||= entry !== before;
        outcomes.push(...shift(entry.outcomes, item.from - node.from));
        reads.add(entry.reads);
        facts.push(...entry.facts);
        collectItem(entry, item.from);
      }
      if (evaluated) evaluatedIn(work, uri);
      else work.reused += 1;
      const entry: ResultEntry = { length, outcomes, reads: reads.list(), facts, marks, verifiedAt: -1 };
      session.markVerified(entry);
      next.set(key, entry);
      place(outcomes, node.from);
    }
  }

  protected walkNodes(
    session: Session,
    states: readonly {
      validator: StatementValidator<any, any>;
      work: PassWork;
      previous: Map<unknown, ResultEntry> | undefined;
      next: Map<unknown, ResultEntry>;
      place: (outcomes: readonly Outcome[], offset: number) => void;
      collect: CollectFacts;
    }[],
    uri: string,
    document: ValidatedDocument,
    tree: Tree,
  ): void {
    const read = (from: number, to: number) => document.read(from, to);
    for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
      const key = statementIdentity(node, read);
      const length = node.to - node.from;
      const rebuilt: { state: (typeof states)[number]; outcomes: Outcome[]; reads: RecordedRead[]; facts: (readonly [string, unknown])[] }[] = [];
      for (const state of states) {
        const kept = key === undefined ? undefined : (state.previous?.get(key) ?? state.next.get(key));
        if (key !== undefined && this.reusable(session, kept, length)) {
          state.work.reused += 1;
          state.next.set(key, kept);
          state.place(kept.outcomes, node.from);
          state.collect(uri, node.from, kept.facts);
        } else {
          evaluatedIn(state.work, uri);
          rebuilt.push({ state, outcomes: [], reads: [], facts: [] });
        }
      }
      if (rebuilt.length === 0) continue;
      const byName = new Map<string, (typeof rebuilt)[number][]>();
      for (const target of rebuilt) {
        const items = target.state.validator.items as { nodes: readonly string[] };
        for (const name of items.nodes) {
          let targets = byName.get(name);
          if (!targets) {
            targets = [];
            byName.set(name, targets);
          }
          targets.push(target);
        }
      }
      const statement = node;
      const cursor = node.cursor();
      let depth = 0;
      for (;;) {
        const targets = byName.get(cursor.name);
        if (targets) {
          const view = TreeNodeView.within(cursor.node, statement, depth, read);
          for (const target of targets) {
            const entry = this.evaluate(session, target.state.validator, view, 0, view.to - view.from);
            target.outcomes.push(...entry.outcomes);
            target.reads.push(...entry.reads);
            target.facts.push(...entry.facts);
          }
        }
        if (cursor.firstChild()) {
          depth += 1;
          continue;
        }
        while (depth > 0 && !cursor.nextSibling()) {
          cursor.parent();
          depth -= 1;
        }
        if (depth === 0) break;
      }
      for (const target of rebuilt) {
        const entry: ResultEntry = { length, outcomes: target.outcomes, reads: distinct(target.reads), facts: target.facts, verifiedAt: -1 };
        session.markVerified(entry);
        if (key !== undefined) target.state.next.set(key, entry);
        target.state.place(target.outcomes, node.from);
        target.state.collect(uri, node.from, target.facts);
      }
    }
  }
}

const sameStructure = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && sameStructure((a as any)[key], (b as any)[key]));
};

const readId = (op: number, ...args: unknown[]) => [op, ...args.map((arg) => tableKeyId(arg))].join("\u0000");

export interface Replayed {
  matches: boolean;
  replayed: unknown;
  recorded: unknown;
}

export const evaluationName = (evaluation: Evaluation): string =>
  evaluation.kind === "table"
    ? evaluation.table.name
    : evaluation.kind === "group"
      ? evaluation.group.name
      : evaluation.kind === "project"
        ? evaluation.check.name
        : evaluation.validator.name;

export const replayEvaluation = (evaluation: Evaluation): Replayed => {
  const answers = new Map<string, unknown>();
  const tables = new Map<Table<any, any>, string>();
  const tableId = (table: Table<any, any>) => {
    let id = tables.get(table);
    if (id === undefined) {
      id = `${tables.size}`;
      tables.set(table, id);
    }
    return id;
  };
  for (const read of evaluation.reads) {
    const id =
      read.op === READ_GET ? readId(read.op, tableId(read.table!), read.key) : readId(read.op, read.type ?? "", read.name ?? "");
    answers.set(id, read.value);
  }
  const replayedName = evaluationName(evaluation);
  const answer = (id: string, call: string) => {
    if (!answers.has(id)) {
      throw new Error(`Replay of ${replayedName} called ${call}, which the run it replays did not`);
    }
    return answers.get(id);
  };
  const view: ProjectReadView = {
    has: (type, name) => answer(readId(READ_HAS, type, name), `has(${type}, ${name})`) as boolean,
    entry: (type, name) => answer(readId(READ_ENTRY, type, name), `entry(${type}, ${name})`),
    names: (type) => answer(readId(READ_NAMES, type, ""), `names(${type})`) as readonly string[],
    types: () => answer(readId(READ_TYPES, "", ""), "types()") as readonly string[],
    get: <Key, Value>(table: Table<Key, Value>, key: Key) =>
      answer(readId(READ_GET, tableId(table), key), `get(${table.name}, ${tableKeyId(key)})`) as Value,
  };
  if (evaluation.kind === "table") {
    const replayed = evaluation.table.compute(evaluation.key, view);
    const matches =
      Object.is(replayed, evaluation.value) ||
      (evaluation.table.equal ? evaluation.table.equal(evaluation.value, replayed) : sameStructure(replayed, evaluation.value));
    return { matches, replayed, recorded: evaluation.value };
  }
  if (evaluation.kind === "project") {
    const outcomes = evaluation.check.check(evaluation.key, view);
    return { matches: sameStructure(outcomes, evaluation.outcomes), replayed: outcomes, recorded: evaluation.outcomes };
  }
  if (evaluation.kind === "group") {
    const places = new Map(evaluation.places.map((read) => [`${read.fact}\u0000${read.offset}`, read.value]));
    const place = (fact: number, offset = 0): FactPlace => {
      const id = `${fact}\u0000${offset}`;
      if (!places.has(id)) {
        throw new Error(`Replay of ${replayedName} asked for the place of fact ${fact} at ${offset}, which the run it replays did not`);
      }
      return places.get(id)!;
    };
    const outcomes = evaluation.group.check(evaluation.key, evaluation.facts, view, place);
    return { matches: sameStructure(outcomes, evaluation.outcomes), replayed: outcomes, recorded: evaluation.outcomes };
  }
  const facts: [string, unknown][] = [];
  const outcomes = evaluation.validator.check(evaluation.item, view, (key: string, fact: unknown) => {
    facts.push([key, fact]);
  });
  const replayed = { outcomes, facts };
  const recorded = { outcomes: evaluation.outcomes, facts: evaluation.facts };
  return { matches: sameStructure(replayed, recorded), replayed, recorded };
};
