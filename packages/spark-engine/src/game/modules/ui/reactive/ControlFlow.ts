import { bindCallerParams, componentArguments } from "@impower/sparkdown/src/compiler/syntax";
import type {
  BodyNode,
  ComponentNode,
  ElementNode,
  ForNode,
  IfNode,
  MatchNode,
} from "@impower/sparkdown/src/compiler/types";
import { isTruthy, type PropResolver } from "./PropResolver";
import { isStoryRef, refKey, sameResult, type ReactiveEnv } from "./storyValues";
import type { VmBindingRuntime } from "./VmBindingRuntime";

export function branchChildren(
  node: IfNode | MatchNode,
  selected: number,
): BodyNode[] {
  if (selected < 0) {
    return node.else ?? [];
  }
  return node.kind === "if"
    ? node.branches[selected]!.children
    : node.cases[selected]!.children;
}

export function keyForEntry(
  node: ForNode,
  entryKey: unknown,
  value: unknown,
): unknown {
  if (node.bindings.length >= 2) {
    return entryKey;
  }
  return isStoryRef(value) ? refKey(value) : value;
}

export class ControlFlow {
  constructor(
    protected readonly _bindings: VmBindingRuntime,
    protected readonly _props: PropResolver,
  ) {}

  selectBranch(node: IfNode | MatchNode, env: ReactiveEnv): number {
    if (node.kind === "if") {
      return this._bindings.passingNil(() =>
        node.branches.findIndex(({ condition }) => isTruthy(this._bindings.evaluate(condition, env))),
      );
    }
    const value = this._bindings.evaluate(node.expr, env);
    for (let i = 0; i < node.cases.length; i += 1) {
      if (sameResult(this._bindings.evaluate(node.cases[i]!.value, env), value)) {
        return i;
      }
    }
    return -1;
  }

  forEntries(
    node: ForNode,
    env: ReactiveEnv,
  ): [unknown, unknown][] {
    if (node.numeric) {
      return this.numericEntries(node.numeric, env);
    }
    if (node.each) {
      return this._bindings.entries(this._bindings.evaluate(node.each, env));
    }
    return [];
  }

  protected numericEntries(
    numeric: NonNullable<ForNode["numeric"]>,
    env: ReactiveEnv,
  ): [unknown, unknown][] {
    const from = Number(this._bindings.evaluate(numeric.from, env));
    const to = Number(this._bindings.evaluate(numeric.to, env));
    const step = numeric.step ? Number(this._bindings.evaluate(numeric.step, env)) : 1;
    const entries: [unknown, unknown][] = [];
    if (
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      !Number.isFinite(step) ||
      step === 0
    ) {
      return entries;
    }
    const CAP = 100000;
    if (step > 0) {
      for (let i = from; i <= to && entries.length < CAP; i += step) {
        entries.push([i, i]);
      }
    } else {
      for (let i = from; i >= to && entries.length < CAP; i += step) {
        entries.push([i, i]);
      }
    }
    return entries;
  }

  bindLoopVars(
    bindings: string[],
    env: ReactiveEnv,
    key: unknown,
    value: unknown,
  ): void {
    if (bindings.length === 1) {
      this._bindings.bind(env, bindings[0]!, value);
    } else if (bindings.length >= 2) {
      this._bindings.bind(env, bindings[0]!, key);
      this._bindings.bind(env, bindings[1]!, value);
    }
  }

  applyComponentParams(
    comp: ComponentNode,
    node: ElementNode,
    callerEnv: ReactiveEnv,
    env: ReactiveEnv,
  ): void {
    const params = comp.params ?? [];
    const given = componentArguments(node);
    for (let i = 0; i < params.length; i += 1) {
      const arg = given[i];
      this._bindings.bind(env, params[i]!, arg ? this._props.resolveProp(arg, callerEnv) : undefined);
    }
    bindCallerParams(node, callerEnv, (name, value) => this._bindings.bind(env, name, value));
  }
}
