import { shownText } from "@impower/sparkdown/src/display/storyParts";
import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import { chunkOfAddress } from "@impower/sparkdown/src/program/ProgramChunk";
import { parseLiteral } from "@impower/sparkdown/src/program/startingValueLiterals";
import type {
  Frame as StoryFrame,
  Literal,
  TableEntry,
  ValueRef,
  VariableScope,
  Vm,
} from "@impower/sparkdown/src/vm";
import type { ProgramView } from "../program/ProgramView";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { HeldStop } from "../types/HeldStop";
import type { ScriptLocation } from "../types/ScriptLocation";
import type { StackFrame } from "../types/StackFrame";
import type { Thread } from "../types/Thread";
import type { Variable, VariablePresentationHint } from "../types/Variable";

export interface DebugHost {
  readonly defines: object;
  readonly executingLocation: ScriptLocation | null;
  readonly awaiting: ScriptLocation | null;
  readonly endedAt: DocumentLocation | null;
  lastExecutedAddress(): ProgramAddress | undefined;
}

export type DebugVm = Pick<
  Vm,
  | "entries"
  | "frames"
  | "functionName"
  | "setEntry"
  | "setVariable"
  | "standing"
  | "threads"
  | "variables"
>;

interface VariableOrigin {
  scope: "vars" | "temps";
  threadId?: number;
  frameId?: number;
  path: string[];
}

const FIRST_VARIABLE_REF = 2000;

const evaluationRecord = (
  values: ReadonlyMap<string, unknown>,
): Record<string, unknown> => {
  const record: Record<string, unknown> = Object.create(null);
  for (const [key, value] of values) {
    Object.defineProperty(record, key, {
      value: value instanceof Map ? evaluationRecord(value) : value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return record;
};

const literalOf = (text: string): Literal => {
  const parsed = parseLiteral(text);
  if (!parsed.ok) {
    throw new Error(
      `${parsed.error.charAt(0).toUpperCase()}${parsed.error.slice(1)}.`,
    );
  }
  return parsed.value;
};

const listedOrder = (entries: readonly TableEntry[]): TableEntry[] => {
  const byKey = new Map(
    entries.flatMap((entry) =>
      typeof entry.key === "number" ? [[entry.key, entry] as const] : [],
    ),
  );
  const listed: TableEntry[] = [];
  for (let i = 1; byKey.has(i); i += 1) {
    listed.push(byKey.get(i)!);
  }
  const inArray = new Set(listed);
  return [...listed, ...entries.filter((entry) => !inArray.has(entry))];
};

const visibleFrameCount = (
  frames: readonly { address: ProgramAddress | null }[],
): number => {
  const top = frames.at(-1);
  const caller = frames.at(-2);
  return top && caller && top.address !== null && top.address === caller.address
    ? frames.length - 1
    : frames.length;
};

const displayValueOf = (value: unknown): string => {
  if (value === undefined) {
    return "undefined";
  }
  if (value === null) {
    return "null";
  }
  if (typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.length}]`;
  }
  return Object.keys(value).some((k) => !k.startsWith("$")) ? "{...}" : "{}";
};

const displayTypeOf = (value: unknown): string => {
  if (value === undefined) {
    return "undefined";
  }
  if (value === null) {
    return "null";
  }
  if (typeof value !== "object") {
    return typeof value;
  }
  if (Array.isArray(value)) {
    return "array";
  }
  return "$type" in value && typeof value.$type === "string"
    ? value.$type
    : "object";
};

export class DebugInspector {
  protected readonly _vm: DebugVm;

  protected readonly _view: ProgramView;

  protected readonly _host: DebugHost;

  protected _stop: HeldStop | null = null;

  protected _announcedStop = false;
  get announcedStop(): boolean {
    return this._announcedStop;
  }

  protected _nextObjectVariableRef = FIRST_VARIABLE_REF;

  protected _objectVariableRefMap = new Map<number, object>();

  protected _tableVariableRefs = new Map<number, number>();

  protected _objectVariableOrigins = new Map<number, VariableOrigin>();

  constructor(vm: DebugVm, view: ProgramView, host: DebugHost) {
    this._vm = vm;
    this._view = view;
    this._host = host;
  }

  holdStop(stop: HeldStop): void {
    this._stop = stop;
  }

  stopHeldAt(
    runMoves: number,
    address: ProgramAddress | undefined,
  ): HeldStop | null {
    const stop = this._stop;
    return stop !== null && stop.runMoves === runMoves && stop.address === address
      ? stop
      : null;
  }

  beginStep(): void {
    this._announcedStop = false;
  }

  announceStop(): void {
    this._announcedStop = true;
  }

  stoppedDepth(): number {
    const depth = this._vm.standing().callDepth;
    const thread = this.currentThread();
    const frames = thread === null ? null : this._vm.frames(thread);
    return frames && visibleFrameCount(frames) < frames.length
      ? depth - 1
      : depth;
  }

  getEvaluationContext(threadId?: number, frameId?: number, named?: string): any {
    return evaluationRecord(this.getEvaluationValues(threadId, frameId, named));
  }

  getEvaluationValues(
    threadId?: number,
    frameId?: number,
    named?: string,
  ): Map<string, unknown> {
    const context = new Map<string, unknown>();
    const read = (ref: ValueRef): unknown =>
      named === undefined && ref.kind === "table"
        ? undefined
        : this.plainValue(ref);
    for (const global of this._vm.variables({ kind: "globals" }) ?? []) {
      if (named !== undefined && global.name !== named) {
        continue;
      }
      const value = read(global.value);
      if (value !== undefined) {
        context.set(global.name, value);
      }
    }
    const asked = threadId != null ? this.frameScope(threadId, frameId) : null;
    const current = this.frameScope();
    const locals =
      (asked && this._vm.variables(asked)) ??
      (current && this._vm.variables(current)) ??
      [];
    for (const local of locals) {
      if (named !== undefined && local.name !== named) {
        continue;
      }
      const value = read(local.value);
      if (value !== undefined) {
        context.set(local.name, value);
      } else {
        context.delete(local.name);
      }
    }
    return context;
  }

  protected plainValue(
    ref: ValueRef,
    within: ReadonlySet<number> = new Set(),
  ): unknown {
    if (ref.kind === "value") {
      return ref.value;
    }
    if (ref.kind === "text") {
      return shownText(ref.text);
    }
    if (ref.kind === "function") {
      return this._vm.functionName(ref.function) ?? undefined;
    }
    const path = new Set(within).add(ref.table);
    const table = new Map<string, unknown>();
    const entries = this._vm.entries(ref.table) ?? [];
    const textKeys = new Set(
      entries.flatMap((entry) =>
        typeof entry.key === "string" ? [entry.key] : [],
      ),
    );
    for (const entry of entries) {
      const value = entry.value;
      if (value.kind === "table" && (path.has(value.table) || path.size > 8)) {
        continue;
      }
      if (typeof entry.key === "number" && textKeys.has(String(entry.key))) {
        continue;
      }
      const plain = this.plainValue(value, path);
      if (plain !== undefined) {
        table.set(String(entry.key), plain);
      }
    }
    return table;
  }

  protected currentThread(): number | null {
    return this._vm.threads().find((thread) => thread.current)?.id ?? null;
  }

  protected frameScope(
    threadId?: number,
    frameId?: number,
  ): Extract<VariableScope, { kind: "frame" }> | null {
    const thread = threadId ?? this.currentThread();
    const frames = thread === null ? null : this._vm.frames(thread);
    if (thread === null || !frames) {
      return null;
    }
    return { kind: "frame", thread, frame: frameId ?? frames.length - 1 };
  }

  protected debugFrames(thread: number): StoryFrame[] | null {
    const frames = this._vm.frames(thread);
    if (!frames) {
      return null;
    }
    const top = frames.at(-1);
    const { status } = this._vm.standing();
    if (
      !top ||
      frames.length !== 1 ||
      top.address !== null ||
      thread !== this.currentThread() ||
      (status !== "stopped" && status !== "choosing")
    ) {
      return [...frames];
    }
    const ran = this._host.lastExecutedAddress();
    if (ran === undefined) {
      return [...frames];
    }
    const root = this._view.root;
    const flow = root.position(chunkOfAddress(ran))?.sequence.flow ?? -1;
    const scope = flow < 0 ? "global decl" : root.labelOf(flow);
    const name = flow < 0 ? scope : root.shownLabelOf(flow);
    return [...frames.slice(0, -1), { ...top, name, scope }];
  }

  getVarVariables(): Variable[] {
    return this.globalVariables(true);
  }

  getBuiltinVariables(): Variable[] {
    return this.globalVariables(false);
  }

  protected globalVariables(story: boolean): Variable[] {
    const declared = this._view.storyGlobalNames();
    return (this._vm.variables({ kind: "globals" }) ?? [])
      .filter((global) => declared.has(global.name) === story)
      .map((global) =>
        this.refInfo(
          global.name,
          global.value,
          {
            kind: "data",
            visibility: "public",
          },
          undefined,
          story ? { scope: "vars", path: [global.name] } : undefined,
        ),
      );
  }

  getDefineVariables(): Variable[] {
    const variables: Variable[] = [];
    for (const [type, structs] of Object.entries(this._host.defines)) {
      if (type !== "system") {
        variables.push(
          this.getVariableInfo(type, structs, {
            kind: "interface",
            visibility: "public",
          }),
        );
      }
    }
    return variables;
  }

  setVariable(
    scope: "vars" | "temps",
    name: string,
    text: string,
    threadId?: number,
    frameId?: number,
  ): Variable {
    const value = literalOf(text);
    const target: VariableScope | null =
      scope === "vars" ? { kind: "globals" } : this.frameScope(threadId, frameId);
    const set = target
      ? this._vm.setVariable(target, name, value)
      : ({ ok: false, failure: { kind: "noSuchFrame" } } as const);
    if (!set.ok) {
      switch (set.failure.kind) {
        case "boundElsewhere":
          throw new Error(`Change ${name} where it is declared.`);
        case "constant":
          throw new Error(`${name} is a constant.`);
        default:
          throw new Error(
            scope === "vars"
              ? `${name} is not a story value.`
              : `${name} is not a local value in this frame.`,
          );
      }
    }
    const written = this._vm
      .variables(target!)
      ?.find((variable) => variable.name === name);
    return this.refInfo(
      name,
      written?.value ?? { kind: "value", value: null },
      {
        kind: "data",
        visibility: scope === "vars" ? "public" : "private",
      },
      target!.kind === "frame"
        ? this._vm.frames(target!.thread)?.[target!.frame]?.scope
        : undefined,
      { scope, threadId, frameId, path: [name] },
    );
  }

  setChildVariable(varRef: number, key: string, text: string): Variable {
    const origin = this._objectVariableOrigins.get(varRef);
    if (!origin) {
      throw new Error("Only story and local values can be changed.");
    }
    const value = literalOf(text);
    const table = this.originTable(origin);
    const where = origin.path.join(".");
    const entries = table === null ? null : this._vm.entries(table);
    if (table === null || !entries) {
      throw new Error(`${where} is no longer a table.`);
    }
    const entry = entries.find((e) => String(e.key) === key);
    if (!entry) {
      throw new Error(`${key} is not in ${where}.`);
    }
    const set = this._vm.setEntry(table, entry.key, value);
    if (!set.ok) {
      throw new Error(
        set.failure.kind === "frozen"
          ? `${where} is read-only.`
          : `${where} is no longer a table.`,
      );
    }
    const written = this._vm
      .entries(table)
      ?.find((e) => e.key === entry.key)?.value;
    return this.refInfo(
      key,
      written ?? { kind: "value", value: null },
      {
        kind: "property",
        visibility: "public",
      },
      undefined,
      { ...origin, path: [...origin.path, key] },
    );
  }

  protected originTable(origin: VariableOrigin): number | null {
    const [name, ...fields] = origin.path;
    const scope: VariableScope | null =
      origin.scope === "vars"
        ? { kind: "globals" }
        : this.frameScope(origin.threadId, origin.frameId);
    let ref: ValueRef | null =
      (scope && this._vm.variables(scope)?.find((v) => v.name === name)?.value) ??
      null;
    for (const field of fields) {
      ref =
        ref?.kind === "table"
          ? (this._vm.entries(ref.table)?.find((e) => String(e.key) === field)
              ?.value ?? null)
          : null;
    }
    return ref?.kind === "table" ? ref.table : null;
  }

  getTempVariables(threadId?: number, frameId?: number): Variable[] {
    const scope = this.frameScope(threadId, frameId);
    if (!scope) {
      return [];
    }
    const scopePath = this._vm.frames(scope.thread)?.[scope.frame]?.scope;
    return (this._vm.variables(scope) ?? []).map((local) =>
      this.refInfo(
        local.name,
        local.value,
        {
          kind: "data",
          visibility: "private",
        },
        scopePath,
        { scope: "temps", threadId, frameId, path: [local.name] },
      ),
    );
  }

  getChildVariables(varRef: number): Variable[] {
    const table = this._tableVariableRefs.get(varRef);
    if (table !== undefined) {
      const origin = this._objectVariableOrigins.get(varRef);
      return listedOrder(this._vm.entries(table) ?? []).map((entry) =>
        this.refInfo(
          String(entry.key),
          entry.value,
          {
            kind: "property",
            visibility: "public",
          },
          undefined,
          origin ? { ...origin, path: [...origin.path, String(entry.key)] } : undefined,
        ),
      );
    }
    const variables: Variable[] = [];
    const value = this._objectVariableRefMap.get(varRef);
    if (typeof value === "object" && Array.isArray(value)) {
      value.forEach((v, index) => {
        variables.push(
          this.getVariableInfo(index.toString(), v, {
            kind: "property",
            visibility: "public",
          }),
        );
      });
    } else if (typeof value === "object" && value) {
      const record = value as Record<string, unknown>;
      for (const k of Object.keys(record)) {
        if (!k.startsWith("$")) {
          variables.push(
            this.getVariableInfo(k, record[k], {
              kind: "property",
              visibility: "public",
            }),
          );
        }
      }
    } else {
      variables.push(
        this.getVariableInfo("", value, {
          kind: "property",
          visibility: "public",
        }),
      );
    }
    return variables;
  }

  getValueVariables(value: any): Variable[] {
    return [
      this.getVariableInfo("", value, {
        kind: "property",
        visibility: "public",
      }),
    ];
  }

  protected refInfo(
    name: string,
    ref: ValueRef,
    presentationHint: VariablePresentationHint,
    scopePath?: string,
    origin?: VariableOrigin,
  ): Variable {
    if (ref.kind === "value") {
      return this.getVariableInfo(name, ref.value, presentationHint, scopePath);
    }
    if (ref.kind === "text") {
      return this.getVariableInfo(name, shownText(ref.text), presentationHint, scopePath);
    }
    if (ref.kind === "function") {
      return {
        scopePath,
        name,
        value: this._vm.functionName(ref.function) ?? "function",
        type: "function",
        variablesReference: 0,
        indexedVariables: 0,
        namedVariables: 0,
        presentationHint,
      };
    }
    const count = this._vm.entries(ref.table)?.length ?? 0;
    const variablesReference = this._nextObjectVariableRef++;
    this._tableVariableRefs.set(variablesReference, ref.table);
    if (origin) {
      this._objectVariableOrigins.set(variablesReference, origin);
    }
    return {
      scopePath,
      name,
      value: count > 0 ? "{...}" : "{}",
      type: "object",
      variablesReference,
      indexedVariables: 0,
      namedVariables: count,
      presentationHint,
    };
  }

  getVariableInfo(
    name: string,
    value: unknown,
    presentationHint?: VariablePresentationHint,
    scopePath?: string,
  ): Variable {
    let variablesReference = 0;
    let indexedVariables = 0;
    let namedVariables = 0;
    if (typeof value === "object" && value !== null) {
      variablesReference = this._nextObjectVariableRef++;
      this._objectVariableRefMap.set(variablesReference, value);
      if (Array.isArray(value)) {
        indexedVariables = value.length;
      } else {
        namedVariables = Object.keys(value).length;
      }
    }
    return {
      scopePath,
      name,
      value: displayValueOf(value),
      type: displayTypeOf(value),
      variablesReference,
      indexedVariables,
      namedVariables,
      presentationHint,
    };
  }

  clearVariableReferences(): void {
    this._objectVariableRefMap.clear();
    this._tableVariableRefs.clear();
    this._objectVariableOrigins.clear();
    this._nextObjectVariableRef = FIRST_VARIABLE_REF;
  }

  getThreads(): Thread[] {
    return this._vm.threads().map(({ id }) => ({
      id,
      name: this.debugFrames(id)?.at(-1)?.name || "<unknown thread>",
    }));
  }

  getStackTrace(
    threadId: number,
    startFrame: number = 0,
    levels?: number,
  ): { stackFrames: StackFrame[]; totalFrames: number } {
    const stackFrames: StackFrame[] = [];
    const allFrames = this.debugFrames(threadId);
    if (!allFrames) {
      return { stackFrames, totalFrames: 0 };
    }
    const frames = allFrames.slice(0, visibleFrameCount(allFrames));
    const top = frames.length - 1 - Math.max(0, startFrame);
    const bottom = levels ? Math.max(0, top - levels + 1) : 0;
    const executing = this._host.executingLocation;
    const ran =
      executing && executing[0] >= 0
        ? executing
        : this._view.scriptLocationOf(this._host.lastExecutedAddress());
    const current = threadId === this.currentThread();
    const awaiting = current ? this._host.awaiting : null;
    const endedAt = current ? this._host.endedAt : null;
    for (let i = top; i >= bottom; i--) {
      const f = frames[i]!;
      const location =
        (i === frames.length - 1 ? awaiting : null) ??
        this._view.scriptLocationOf(f.address) ??
        ran;
      const isFunction = f.kind === "function";
      stackFrames.push({
        id: i,
        name: f.name || (isFunction ? "<unknown function>" : "<unknown tunnel>"),
        moduleId: isFunction ? "function" : "tunnel",
        presentationHint: "normal",
        location:
          (i === frames.length - 1 ? endedAt : null) ??
          this._view.documentLocation(location),
      });
    }
    return { stackFrames, totalFrames: frames.length };
  }
}
