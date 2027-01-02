import { ownEntry } from "../../../core/utils/ownEntry";
import { writtenParam } from "@impower/sparkdown/src/compiler/syntax";
import type { Binding } from "@impower/sparkdown/src/compiler/types";
import type { CallRecord, Deps, HostFieldPath, ValueMap, Vm } from "@impower/sparkdown/src/vm";
import { QuietReads } from "../utils/templatedScopes";
import { ScopeRefArena } from "./ScopeRefArena";
import {
  argumentOf,
  isStoryRef,
  noDeps,
  resultOf,
  type ReactiveDeps,
  type ReactiveEnv,
  type StoryRef,
} from "./storyValues";

const READS_ONLY_GLOBALS = /^{?[\w\s.+\-*/%<>=~]+}?$/;

const STRING_LITERALS = /"[^"\\\n]*"|'[^'\\\n]*'/g;

const PAUSED = "the story is paused inside a line";

const WRITING_TEXT = "Error writing a value as text";

type Called = ReturnType<Vm["callTracked"]>;

type Written = ReturnType<Vm["textTracked"]>;

export interface VmBindingPort {
  vm(): Vm;
  tree(): { globals: Set<string>; computed: boolean } | undefined;
  building(): { writes: boolean } | undefined;
  noteCall(record: CallRecord): void;
  diagnosticsAt(record: CallRecord, binding: Binding | undefined): CallRecord;
  report(message: string): void;
  reported(): number;
}

export class VmBindingRuntime {
  readonly refs: ScopeRefArena<ReactiveEnv>;

  protected readonly _quiet = new QuietReads();

  protected _reads?: ReactiveDeps;

  protected _passesNil = false;

  protected _watch?: { reported: number; touched: boolean };

  constructor(protected readonly _port: VmBindingPort) {
    this.refs = new ScopeRefArena({
      hold: (ref) => _port.vm().holdRef(ref),
      release: (ref) => _port.vm()?.releaseRef(ref),
    });
  }

  get tracking(): boolean {
    return this._reads !== undefined;
  }

  tracked<T>(work: () => T): { value: T; deps: ReactiveDeps } {
    const outer = this._reads;
    const deps = noDeps();
    this._reads = deps;
    try {
      return { value: work(), deps };
    } finally {
      this._reads = outer;
      if (outer) {
        deps.globals.forEach((name) => outer.globals.add(name));
        deps.tables.forEach((table) => outer.tables.add(table));
      }
    }
  }

  protected _traps = false;

  protected _spares?: () => boolean;

  passingNil<T>(work: () => T): T {
    const outer = this._passesNil;
    this._passesNil = true;
    try {
      return work();
    } finally {
      this._passesNil = outer;
    }
  }

  evaluate(binding: Binding, env?: ReactiveEnv): unknown {
    const exprId = binding?.exprId;
    if (!exprId) {
      return undefined;
    }
    const tree = this._port.tree();
    if (tree && !READS_ONLY_GLOBALS.test((binding.source ?? "(").replace(STRING_LITERALS, "0"))) {
      tree.computed = true;
    }
    const what = `Error evaluating \`${binding.source ?? exprId}\``;
    const params = binding.params ?? [];
    const unset = params.find((name) => ownEntry(env, name) == null);
    if (unset !== undefined && !this._passesNil) {
      if (this._port.vm().hasFunction(exprId)) {
        this.fail(what, `\`${writtenParam(unset)}\` has no value`);
      }
      return undefined;
    }
    const call = (trapped: boolean) =>
      this.attempt(what, () =>
        this._port.vm().callTracked(exprId, params.map((name) => argumentOf(ownEntry(env, name))), { trapped }),
      );
    const spares = this._spares;
    let called = call(this._traps || spares !== undefined);
    if (spares && called && !called.ok && called.failure.kind === "raised") {
      if (this.sparing(undefined, spares)) {
        this.noteReads(called.failure.reads);
        this.noteCall(called.failure);
        return undefined;
      }
      called = call(this._traps);
    }
    if (called?.ok) {
      this.noteReads(called.reads);
      this.noteCall(called);
      return resultOf(called.values[0]);
    }
    if (called) {
      this.noteFailedCall(what, called.failure);
    }
    return undefined;
  }

  runHandler(name: string, event: ValueMap): void {
    const what = `Error running handler \`${name}\``;
    let called: Called;
    try {
      called = this._port.vm().callTracked(name, [{ kind: "value", value: event }]);
    } catch (e) {
      this.reportError(what, e);
      return;
    }
    if (called.ok) {
      this.noteCall(called);
    } else if (called.failure.kind === "raised") {
      this.noteCall(called.failure);
    } else if (called.failure.kind === "paused") {
      this.reportError(what, PAUSED);
    }
  }

  writtenText(value: number | StoryRef, binding?: Binding): string {
    const written: Written | undefined = this.attempt(WRITING_TEXT, () =>
      this._port.vm().textTracked(typeof value === "number" ? { kind: "value", value } : value),
    );
    if (!written) {
      return "";
    }
    if (written.ok) {
      this.noteReads(written.reads);
      this.noteCall(written);
      return written.text;
    }
    const { failure } = written;
    if (failure.kind === "raised") {
      this.noteFailedBinding();
      this.noteReads(failure.reads);
      this.noteCall(this._port.diagnosticsAt(failure, binding));
    } else {
      this.fail(WRITING_TEXT, failure.kind === "paused" ? PAUSED : "the value is no longer held by the story");
    }
    return "";
  }

  entries(collection: unknown): [unknown, unknown][] {
    if (!isStoryRef(collection) || collection.kind !== "table") {
      return [];
    }
    this.noteReads({ globals: [], tables: [collection.table] });
    return (this._port.vm().entries(collection.table) ?? []).map(({ key, value }) => [String(key), resultOf(value)]);
  }

  namesOf(ref: StoryRef): Record<string, unknown> {
    if (ref.kind !== "table") {
      return {};
    }
    const define = this._port.vm().defineOf(ref.table);
    return define.ok ? { $type: define.type, $name: define.name } : Object.fromEntries(this.entries(ref));
  }

  global(name: string): ReturnType<Vm["global"]> {
    return this._port.vm().global(name);
  }

  setHostField(path: HostFieldPath, value: boolean | string | number): boolean {
    return this._port.vm()?.setHostField(path, value).ok ?? false;
  }

  bind(env: ReactiveEnv, name: string, value: unknown): void {
    this.refs.bind(env, name, value);
  }

  takeChanges(): Deps {
    return this._port.vm().takeChanges();
  }

  restoreChanges(changes: Deps): void {
    this._port.vm().restoreChanges(changes);
  }

  quietly<T>(read: () => T): { value: T; failed: boolean } {
    return this._quiet.read(read);
  }

  trapped<T>(read: () => T): { value: T; failed: boolean } {
    const outer = this._traps;
    this._traps = true;
    try {
      return this.quietly(read);
    } finally {
      this._traps = outer;
    }
  }

  sparing<T>(spares: (() => boolean) | undefined, read: () => T): T {
    const outer = this._spares;
    this._spares = spares;
    try {
      return read();
    } finally {
      this._spares = outer;
    }
  }

  withoutChanges<T>(work: () => T): T {
    const vm = this._port.vm();
    const pending = vm.takeChanges();
    const result = work();
    vm.takeChanges();
    vm.restoreChanges(pending);
    return result;
  }

  watch(): void {
    const vm = this._port.vm();
    vm.takeChanges();
    vm.trackWrites("off");
    vm.trackWrites("on");
    this._watch = { reported: this._port.reported(), touched: false };
  }

  endWatch(): { calls: boolean; writes: boolean } {
    const vm = this._port.vm();
    const changes = vm.takeChanges();
    const watch = this._watch;
    this._watch = undefined;
    const writes = vm.takeWriteSummary();
    vm.trackWrites("off");
    return {
      calls: !watch || writes.calls > 0,
      writes:
        !watch ||
        watch.touched ||
        changes.globals.length > 0 ||
        changes.tables.length > 0 ||
        writes.globals.length > 0 ||
        writes.tables.length > 0 ||
        writes.captures > 0 ||
        writes.visits.length > 0 ||
        writes.random ||
        this._port.reported() !== watch.reported,
    };
  }

  reportError(what: string, e: unknown): void {
    if (this._quiet.takes(true)) {
      return;
    }
    this._port.report(`${what}: ${e instanceof Error ? e.message : String(e)}`);
  }

  protected attempt<T>(what: string, call: () => T): T | undefined {
    try {
      return call();
    } catch (e) {
      this.fail(what, e);
      return undefined;
    }
  }

  protected fail(what: string, e: unknown): void {
    this.noteFailedBinding();
    this.reportError(what, e);
  }

  protected noteFailedCall(what: string, failure: Extract<Called, { ok: false }>["failure"]): void {
    if (failure.kind === "unknownFunction") {
      return;
    }
    if (failure.kind === "raised") {
      this.noteFailedBinding();
      this.noteReads(failure.reads);
      this.noteCall(failure);
    } else {
      this.fail(
        what,
        failure.kind === "paused" ? PAUSED : `argument ${failure.index + 1} is no longer held by the story`,
      );
    }
  }

  protected noteReads(reads: Deps): void {
    const tree = this._port.tree();
    if (tree) {
      reads.globals.forEach((name) => tree.globals.add(name));
      tree.computed ||= reads.tables.length > 0;
    }
    const into = this._reads;
    if (into) {
      reads.globals.forEach((name) => into.globals.add(name));
      reads.tables.forEach((table) => into.tables.add(table));
    }
  }

  protected noteCall(record: CallRecord): void {
    if (this._quiet.takes(record.draws > 0 || record.diagnostics.some(({ severity }) => severity === "error"))) {
      return;
    }
    if (this._watch && (record.draws > 0 || record.ambientReads > 0 || record.diagnostics.length > 0)) {
      this._watch.touched = true;
    }
    this._port.noteCall(record);
  }

  protected noteFailedBinding(): void {
    if (this._quiet.takes(true)) {
      return;
    }
    const building = this._port.building();
    if (building) {
      building.writes = true;
    }
  }
}
