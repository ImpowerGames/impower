import type { RangeSet } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import { evaluatedIn, PassWorkCounter } from "../diagnostics/passWork";
import { profile } from "../diagnostics/profile";
import { wordingOf } from "../diagnostics/wordedDiagnostics";
import type { SparkdownAnnotation } from "../documents/SparkdownAnnotation";
import type { PlacedOutcome, Range } from "../types/diagnosticTypes";
import type { SparkProgram } from "../types/programTypes";
import {
  tableKeyId,
  type FactPlace,
  type GroupOutcome,
  type GroupValidator,
  type Outcome,
  type ProjectCheck,
  type ProjectInputs,
  type ProjectItem,
  type ProjectLocation,
  type ProjectOutcome,
  type ProjectReadView,
  type StatementValidator,
} from "./contracts";
import type { OpaquePass } from "./OpaquePass";
import {
  evaluationName,
  replayEvaluation,
  type Replayed,
} from "./validationReplay";
import {
  buildRunnerSnapshot,
  deepFreeze,
  distinct,
  freezeProjectOutcome,
  now,
  READ_ENTRY,
  READ_GET,
  READ_HAS,
  READ_NAMES,
  READ_TYPES,
  sameStructure,
  STRICT,
  ValidationSession,
  type Evaluation,
  type Layer,
  type PlaceRead,
  type RecordedRead,
  type ValidationContext,
} from "./validationSession";
import {
  shiftOutcomes,
  walkAnnotations,
  walkNodes,
  type CollectFacts,
  type ResultEntry,
  type ValidatedDocument,
} from "./validationWalkers";

export {
  evaluationName,
  READ_ENTRY,
  READ_GET,
  READ_HAS,
  READ_NAMES,
  READ_TYPES,
  replayEvaluation,
  ValidationSession,
};
export type {
  Evaluation,
  PlacedOutcome,
  RecordedRead,
  Replayed,
  ValidatedDocument,
};

export interface ProjectPlace extends ProjectItem {
  uri: string;
}

export interface ValidationScripts {
  readonly project?: ProjectPlace;
  readonly uris: readonly string[];
  path?(uri: string): string;
  document(uri: string): ValidatedDocument | undefined;
  tree(uri: string): Tree | undefined;
  annotations(
    uri: string,
    name: string,
  ): RangeSet<SparkdownAnnotation<unknown>> | undefined;
}

export interface ReconcileStep {
  name: string;
  reconcile(outcomes: readonly PlacedOutcome[]): void;
}

export interface FieldPass {
  name: string;
  fill(program: SparkProgram, read: ProjectReadView): void;
}

export type CheckStep =
  | OpaquePass
  | StatementValidator<any, any>
  | GroupValidator<any>
  | ProjectCheck<any>
  | ReconcileStep;

export interface ValidationRun {
  program: SparkProgram;
  commit: boolean;
  fill: readonly OpaquePass[];
  fields?: readonly FieldPass[];
  check: readonly CheckStep[];
  scripts: () => ValidationScripts;
  context: () => ValidationContext | undefined;
  authored?: () => ValidationContext | undefined;
  locate?: (at: object) => ProjectLocation | undefined;
  inputs: () => ProjectInputs;
  profilerId?: string;
}

export interface OpenSessionOptions {
  readonly commit: boolean;
  readonly context: ValidationContext | undefined;
  readonly authored: ValidationContext | undefined;
  readonly inputs: () => ProjectInputs;
}

export interface FinishRunPlan {
  readonly program: SparkProgram;
  readonly commit: boolean;
  readonly check: readonly CheckStep[];
  readonly scripts: () => ValidationScripts;
  readonly locate?: (at: object) => ProjectLocation | undefined;
  readonly initialPasses?: readonly {
    name: string;
    evaluated: number;
    reused: number;
    ms: number;
  }[];
  readonly profilerId?: string;
}

export interface RunSummary {
  passes: { name: string; evaluated: number; reused: number; ms: number }[];
  compare: { ms: number; reads: number };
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

const isValidator = (step: CheckStep): step is StatementValidator<any, any> =>
  "check" in step && "items" in step;

const isReconcile = (step: CheckStep): step is ReconcileStep =>
  "reconcile" in step;

const isGroup = (step: CheckStep): step is GroupValidator<any> =>
  "facts" in step && "check" in step;

const isProjectCheck = (step: CheckStep): step is ProjectCheck<any> =>
  "keys" in step && "check" in step;

const sameFacts = (
  a: readonly unknown[],
  b: readonly unknown[],
): boolean => a.length === b.length && a.every((fact, i) => sameStructure(fact, b[i]));

const samePlace = (a: FactPlace, b: FactPlace): boolean =>
  a.uri === b.uri && a.line === b.line && a.path === b.path;

export class ProjectValidationRunner {
  readonly work = new PassWorkCounter();
  readonly strict: boolean;
  evaluations: Evaluation[] = [];
  lastRun: RunSummary = { passes: [], compare: { ms: 0, reads: 0 } };
  protected _revision = 0;
  protected _canonical: Layer = { tables: new Map(), names: new Map() };
  protected _statements = new Map<
    string,
    Map<string, Map<unknown, ResultEntry>>
  >();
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

  openSession(options: OpenSessionOptions): ValidationSession {
    this.evaluations = [];
    this._runFacts = new Map();
    if (options.commit) {
      this._revision += 1;
    }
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
    return new ValidationSession({
      host: this,
      revision: this._revision,
      commit: options.commit,
      context: options.context,
      authored: options.authored,
      readInputs: () => ({ ...options.inputs(), factKeys: keysOf }),
      canonical: this._canonical,
      overlay: options.commit
        ? undefined
        : { tables: new Map(), names: new Map() },
    });
  }

  finishRun(session: ValidationSession, plan: FinishRunPlan): void {
    const summary: RunSummary = {
      passes: [...(plan.initialPasses ?? [])],
      compare: { ms: 0, reads: 0 },
    };
    session.refreshInputs();
    const validated = plan.commit
      ? this.runCheckSteps(session, plan, summary)
      : false;
    if (validated) {
      this.sweep();
    }
    summary.compare = { ms: session.compareMs, reads: session.comparedReads };
    this.lastRun = summary;
  }

  run(plan: ValidationRun): void {
    const initialPasses: RunSummary["passes"] = [];
    const timed = (
      name: string,
      execute: () => { evaluated: number; reused: number },
    ) => {
      const started = now();
      const counts = execute();
      initialPasses.push({ name, ...counts, ms: now() - started });
    };
    for (const pass of plan.fill) {
      this.note(pass);
      timed(pass.name, () => pass.run(plan.program));
    }
    const published = plan.context();
    const context = published && { ...published };
    const session = this.openSession({
      commit: plan.commit,
      context,
      authored: plan.authored?.() ?? context,
      inputs: plan.inputs,
    });
    for (const field of plan.fields ?? []) {
      timed(field.name, () => {
        field.fill(plan.program, session.recorder([]));
        return { evaluated: 0, reused: 0 };
      });
    }
    this.finishRun(session, {
      program: plan.program,
      commit: plan.commit,
      check: plan.check,
      scripts: plan.scripts,
      locate: plan.locate,
      initialPasses,
      profilerId: plan.profilerId,
    });
  }

  protected runCheckSteps(
    session: ValidationSession,
    plan: FinishRunPlan,
    summary: RunSummary,
  ): boolean {
    const timed = (
      name: string,
      execute: () => { evaluated: number; reused: number },
    ) => {
      const started = now();
      const counts = execute();
      summary.passes.push({ name, ...counts, ms: now() - started });
    };
    let validated = false;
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
        profile("start", plan.profilerId, step.name, plan.program.uri);
        timed(step.name, () =>
          this.runProjectCheck(session, step, scripts!, outcomes, plan.locate),
        );
        profile("end", plan.profilerId, step.name, plan.program.uri);
      } else if (isGroup(step)) {
        scripts ??= plan.scripts();
        this.note(step);
        profile("start", plan.profilerId, step.name, plan.program.uri);
        timed(step.name, () =>
          this.runGroup(session, step, scripts!, outcomes),
        );
        profile("end", plan.profilerId, step.name, plan.program.uri);
      } else if (isValidator(step)) {
        const group: StatementValidator<any, any>[] = [];
        for (; i < steps.length && isValidator(steps[i]!); i += 1) {
          group.push(steps[i] as StatementValidator<any, any>);
        }
        i -= 1;
        scripts ??= plan.scripts();
        for (const validator of group) this.note(validator);
        const phase = group.map((validator) => validator.name).join("+");
        profile("start", plan.profilerId, phase, plan.program.uri);
        const started = now();
        const counts = this.runValidators(session, group, scripts, outcomes);
        validated = true;
        const ms = (now() - started) / group.length;
        profile("end", plan.profilerId, phase, plan.program.uri);
        for (const validator of group) {
          summary.passes.push({ name: validator.name, ...counts.get(validator)!, ms });
        }
      } else {
        this.note(step);
        timed(step.name, () => step.run(plan.program));
      }
    }
    return validated;
  }

  protected sweep(): void {
    for (const byKey of this._canonical.tables.values()) {
      for (const [id, entry] of byKey) {
        if (entry.verifiedAt !== this._revision) byKey.delete(id);
      }
    }
  }

  snapshot(): ReadonlyMap<string, readonly unknown[]> {
    return buildRunnerSnapshot({
      revision: this._revision,
      canonical: this._canonical,
      statements: this._statements,
      projectChecks: this._projectChecks,
      groups: this._groups,
    });
  }

  protected note(step: { suppresses?: readonly string[] }): void {
    for (const code of step.suppresses ?? []) this._suppressed.add(code);
  }

  protected evaluate(
    session: ValidationSession,
    validator: StatementValidator<any, any>,
    item: unknown,
    itemFrom: number,
    length: number,
  ): ResultEntry {
    const recorded: RecordedRead[] = [];
    const facts: [string, unknown][] = [];
    const outcomes = validator.check(
      item,
      session.recorder(recorded),
      (key: string, fact: unknown) => {
        facts.push([key, fact]);
      },
    );
    const reads = distinct(recorded);
    for (const outcome of outcomes) {
      if (
        outcome.kind === "suppress" &&
        !validator.suppresses?.includes(outcome.code)
      ) {
        throw new Error(
          `Validator ${validator.name} returned a suppress outcome for ${outcome.code}, which it does not name in suppresses`,
        );
      }
    }
    const relative = shiftOutcomes(outcomes, -itemFrom);
    if (this.strict) {
      if (
        reads.length === 0 &&
        outcomes.some((outcome) => outcome.kind === "diagnostic")
      ) {
        throw new Error(
          `Validator ${validator.name} reported without reading the project: that report belongs to a LocalSyntaxRule or a ScriptRule`,
        );
      }
      deepFreeze(outcomes);
      deepFreeze(relative);
      deepFreeze(facts);
      Object.freeze(reads);
      this.evaluations.push({
        kind: "validator",
        validator,
        item,
        reads,
        outcomes,
        facts,
      });
    }
    const entry: ResultEntry = {
      length,
      outcomes: relative,
      reads,
      facts,
      base: itemFrom,
      verifiedAt: -1,
    };
    session.markVerified(entry);
    return entry;
  }

  protected reusable(
    session: ValidationSession,
    entry: ResultEntry | undefined,
    length: number,
  ): entry is ResultEntry {
    if (!entry || entry.length !== length) return false;
    if (session.isVerified(entry)) return true;
    if (!session.stillValid(entry.reads)) return false;
    session.markVerified(entry);
    return true;
  }

  protected runValidators(
    session: ValidationSession,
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
    this.runProjectScopedValidators(session, states, scripts, placed);
    this.runScriptScopedValidators(session, states, scripts, placed);
    const counts = new Map<
      StatementValidator<any, any>,
      { evaluated: number; reused: number }
    >();
    for (const state of states) {
      this._statements.set(state.validator.name, state.nextByUri);
      counts.set(state.validator, {
        evaluated: state.work.evaluated - state.before.evaluated,
        reused: state.work.reused - state.before.reused,
      });
    }
    return counts;
  }

  protected runProjectScopedValidators(
    session: ValidationSession,
    states: readonly {
      validator: StatementValidator<any, any>;
      work: ReturnType<PassWorkCounter["pass"]>;
      previousByUri: Map<string, Map<unknown, ResultEntry>> | undefined;
      nextByUri: Map<string, Map<unknown, ResultEntry>>;
      collect: CollectFacts;
    }[],
    scripts: ValidationScripts,
    placed: PlacedOutcome[],
  ): void {
    const project = scripts.project;
    const projectDocument = project && scripts.document(project.uri);
    if (!project || !projectDocument) return;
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
        entry = this.evaluate(
          session,
          state.validator,
          item,
          0,
          project.to - project.from,
        );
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

  protected runScriptScopedValidators(
    session: ValidationSession,
    states: readonly {
      validator: StatementValidator<any, any>;
      work: ReturnType<PassWorkCounter["pass"]>;
      previousByUri: Map<string, Map<unknown, ResultEntry>> | undefined;
      nextByUri: Map<string, Map<unknown, ResultEntry>>;
      items: WeakMap<object, ResultEntry>;
      collect: CollectFacts;
    }[],
    scripts: ValidationScripts,
    placed: PlacedOutcome[],
  ): void {
    const nodeStates = states.filter(
      (state) =>
        state.validator.items !== "project" && "nodes" in state.validator.items,
    );
    const callbacks = {
      reusable: (
        s: ValidationSession,
        entry: ResultEntry | undefined,
        length: number,
      ): entry is ResultEntry => this.reusable(s, entry, length),
      evaluate: (
        s: ValidationSession,
        validator: StatementValidator<any, any>,
        item: unknown,
        itemFrom: number,
        length: number,
      ) => this.evaluate(s, validator, item, itemFrom, length),
    };
    for (const uri of scripts.uris) {
      const document = scripts.document(uri);
      const tree = scripts.tree(uri);
      if (!document || !tree) continue;
      const placer =
        (validator: string) =>
        (outcomes: readonly Outcome[], offset: number) => {
          for (const outcome of outcomes) {
            placed.push({
              uri,
              range: document.range(offset + outcome.from, offset + outcome.to),
              validator,
              outcome,
            });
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
            walkAnnotations({
              session,
              validator: state.validator,
              work: state.work,
              uri,
              document,
              tree,
              set,
              items: state.items,
              previous: state.previousByUri?.get(uri),
              next,
              place: placer(state.validator.name),
              collectFacts: state.collect,
              callbacks,
            });
          }
        }
      }
      if (nodeStates.length > 0) {
        walkNodes({
          session,
          states: nodeStates.map((state) => ({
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
          callbacks,
        });
      }
    }
  }

  protected runProjectCheck(
    session: ValidationSession,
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
      const { code, message } = outcome.kind === "diagnostic" ? wordingOf(outcome) : { code: "code" in outcome ? outcome.code : "", message: "" };
      const id = JSON.stringify([uri, range, outcome.kind, code, message]);
      if (reported.has(id)) return;
      reported.add(id);
      placed.push({ uri, range, validator: step.name, outcome });
    };
    for (const key of keys) {
      const id = tableKeyId(key);
      if (next.has(id)) continue;
      const kept = previous?.get(id);
      const entry =
        kept && (session.isVerified(kept) || session.stillValid(kept.reads))
          ? (session.markVerified(kept), (work.reused += 1), kept)
          : ((work.evaluated += 1), this.evaluateProjectKey(session, step, key));
      next.set(id, entry);
      this.placeProjectOutcomes(entry.outcomes, scripts, locate, report);
    }
    this._projectChecks.set(step.name, next);
    return {
      evaluated: work.evaluated - before.evaluated,
      reused: work.reused - before.reused,
    };
  }

  protected evaluateProjectKey(
    session: ValidationSession,
    step: ProjectCheck<any>,
    key: unknown,
  ): ProjectEntry {
    const recorded: RecordedRead[] = [];
    const was = session.time("compute");
    let outcomes: ProjectOutcome[];
    try {
      outcomes = step.check(key, session.recorder(recorded));
    } finally {
      session.time(was);
    }
    if (outcomes.some((outcome) => outcome.kind === "suppress")) {
      throw new Error(
        `Project check ${step.name} returned a suppress outcome, which only a validator naming its code in suppresses may return`,
      );
    }
    const reads = distinct(recorded);
    if (this.strict) {
      outcomes.forEach(freezeProjectOutcome);
      Object.freeze(outcomes);
      Object.freeze(reads);
      this.evaluations.push({ kind: "project", check: step, key, reads, outcomes });
    }
    const entry: ProjectEntry = { outcomes, reads, verifiedAt: -1 };
    session.markVerified(entry);
    return entry;
  }

  protected placeProjectOutcomes(
    outcomes: readonly ProjectOutcome[],
    scripts: ValidationScripts,
    locate: ((at: object) => ProjectLocation | undefined) | undefined,
    report: (uri: string, range: Range, outcome: ProjectOutcome) => void,
  ): void {
    for (const outcome of outcomes) {
      const place = outcome.place;
      if ("uri" in place) {
        report(
          place.uri,
          { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          outcome,
        );
        continue;
      }
      const location = locate?.(place.at);
      const document = location && scripts.document(location.uri);
      if (!location || !document) continue;
      let from = location.from;
      let to = location.to;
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

  protected runGroup(
    session: ValidationSession,
    group: GroupValidator<any>,
    scripts: ValidationScripts,
    placed: PlacedOutcome[],
  ): { evaluated: number; reused: number } {
    const statements = this._runFacts.get(group.facts.name);
    if (!statements) {
      throw new Error(
        `Group validator ${group.name} runs before ${group.facts.name}, the statement validator whose facts it groups`,
      );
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
      const path = scripts.path?.(at.uri);
      return {
        uri: at.uri,
        ...(path === undefined ? {} : { path }),
        line: document
          ? document.range(at.from + offset, at.from + offset).start.line
          : -1,
      };
    };
    const previous = this._groups.get(group.name);
    const next = new Map<string, GroupEntry>();
    for (const [key, { facts, at }] of byKey) {
      const kept = previous?.get(key);
      let entry: GroupEntry;
      if (
        kept &&
        sameFacts(kept.facts, facts) &&
        kept.places.every((read) =>
          samePlace(placeOf(at[read.fact], read.offset), read.value),
        ) &&
        (session.isVerified(kept) || session.stillValid(kept.reads))
      ) {
        session.markVerified(kept);
        work.reused += 1;
        entry = kept;
      } else {
        work.evaluated += 1;
        entry = this.evaluateGroup(session, group, key, facts, (fact, offset) =>
          placeOf(at[fact], offset),
        );
      }
      next.set(key, entry);
      for (const outcome of entry.outcomes) {
        const from = at[outcome.fact]!;
        const document = scripts.document(from.uri);
        if (!document) continue;
        placed.push({
          uri: from.uri,
          range: document.range(
            from.from + outcome.from,
            from.from + outcome.to,
          ),
          validator: group.name,
          outcome,
        });
      }
    }
    this._groups.set(group.name, next);
    return {
      evaluated: work.evaluated - before.evaluated,
      reused: work.reused - before.reused,
    };
  }

  protected evaluateGroup(
    session: ValidationSession,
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
      if (
        !Number.isInteger(outcome.fact) ||
        outcome.fact < 0 ||
        outcome.fact >= facts.length
      ) {
        throw new Error(
          `Group validator ${group.name} reported at fact ${outcome.fact} of key ${key}, which has ${facts.length}`,
        );
      }
      if (
        outcome.kind === "suppress" &&
        !group.suppresses?.includes(outcome.code)
      ) {
        throw new Error(
          `Group validator ${group.name} returned a suppress outcome for ${outcome.code}, which it does not name in suppresses`,
        );
      }
    }
    const reads = distinct(recorded);
    if (this.strict) {
      deepFreeze(outcomes);
      Object.freeze(reads);
      Object.freeze(places);
      this.evaluations.push({
        kind: "group",
        group,
        key,
        facts,
        reads,
        places,
        outcomes,
      });
    }
    const entry: GroupEntry = {
      facts,
      outcomes,
      reads,
      places,
      verifiedAt: -1,
    };
    session.markVerified(entry);
    return entry;
  }
}
