import {
  templatedPaths,
  type LayoutTreePath,
  type TemplateLabel,
} from "@impower/sparkdown/src/compiler/syntax";
import type {
  Binding,
  ComponentNode,
  ElementNode,
  ForNode,
  IfNode,
  MatchNode,
  PropValue,
  SparkProgram,
  StreamNode,
} from "@impower/sparkdown/src/compiler/types";

export type ScopeEnv = Record<string, unknown>;

export interface ScopeReads {
  sparkle(): SparkProgram["sparkle"] | undefined;
  moved(layout: string): boolean;
  paused(): boolean;
  resolve(prop: PropValue, env: ScopeEnv): unknown;
  quietly<T>(read: () => T): { value: T; failed: boolean };
  bindParams(component: ComponentNode, call: ElementNode, caller: ScopeEnv, env: ScopeEnv): void;
  selectBranch(node: IfNode | MatchNode, env: ScopeEnv): number;
  forEntries(node: ForNode, env: ScopeEnv): [unknown, unknown][];
  bindLoop(node: ForNode, env: ScopeEnv, key: unknown, value: unknown): void;
  holdEntries(entries: [unknown, unknown][]): () => void;
  releaseEnv(env: ScopeEnv): void;
}

interface Frame {
  env: ScopeEnv;
  caller?: Frame;
}

export class QuietReads {
  protected _failed?: boolean;

  read<T>(work: () => T): { value: T; failed: boolean } {
    this._failed = false;
    try {
      const value = work();
      return { value, failed: this._failed };
    } finally {
      this._failed = undefined;
    }
  }

  takes(failed: boolean): boolean {
    if (this._failed === undefined) {
      return false;
    }
    this._failed ||= failed;
    return true;
  }
}

const NO_PARAMS: ScopeEnv = Object.freeze({});

const hasValues = (env: ScopeEnv): ScopeEnv =>
  Object.fromEntries(Object.entries(env).filter(([, value]) => value != null));

export class TemplatedScopes {
  protected _moved = new Map<string, boolean>();

  protected _envs = new Map<string, Map<StreamNode, { env: ScopeEnv; unmounted: ScopeEnv; failed: boolean }>>();

  protected _branches = new Map<string, Map<object, { chosen?: number; failed: boolean }>>();

  protected _labels = new Map<ElementNode, { key: TemplateLabel; env: ScopeEnv; value: string }[]>();

  protected _bound: ScopeEnv[] = [];

  constructor(protected _reads: ScopeReads) {}

  envOf(layout: string, node: StreamNode, mounted: ScopeEnv | undefined): ScopeEnv {
    const loops = this.pathsTo(layout, node).some((path) => path.some((step) => step.kind === "loop"));
    if (!this.moved(layout) && !(mounted && loops)) {
      return mounted ?? {};
    }
    const read = this.kept(this._envs, layout, node, () => {
      const { value, failed } = this._reads.quietly(() => this.showingEnv(layout, node));
      const env = value ?? NO_PARAMS;
      return { env, unmounted: hasValues(env), failed };
    });
    if (read.failed) {
      return mounted ?? {};
    }
    return mounted ? read.env : read.unmounted;
  }

  labelOf(template: ElementNode, key: TemplateLabel, envOf: () => ScopeEnv): string | undefined {
    const prop = Object.hasOwn(template.props ?? {}, key) ? template.props[key] : undefined;
    if (!prop) {
      return undefined;
    }
    if (prop.kind === "literal") {
      return prop.value == null || prop.value === "" ? undefined : String(prop.value);
    }
    const bindings =
      prop.kind === "binding"
        ? [prop.binding]
        : prop.content.flatMap((part) => (part.kind === "binding" ? [part.binding] : []));
    const names = bindings.flatMap((binding: Binding) => binding.params ?? []);
    const env = names.length > 0 ? envOf() : NO_PARAMS;
    if (!names.every((name) => name in env)) {
      return undefined;
    }
    const labels = this._labels.get(template) ?? [];
    const known = labels.find((label) => label.key === key && label.env === env);
    if (known && this._reads.paused()) {
      return known.value;
    }
    const resolved = this._reads.resolve(prop, env);
    if (resolved == null || resolved === "") {
      return undefined;
    }
    const value = String(resolved);
    this._labels.set(template, [...labels.filter((label) => label !== known), { key, env, value }]);
    return value;
  }

  branchOf(
    layout: string,
    node: IfNode | MatchNode | ForNode,
    mounted: () => number | undefined,
  ): number | undefined {
    const { regions } = templatedPaths(this._reads.sparkle(), layout);
    const paths = regions.get(node);
    if (!paths || !this.moved(layout)) {
      return mounted();
    }
    const read = this.kept(this._branches, layout, node, () => {
      const { value, failed } = this._reads.quietly(() => this.showingBranch(paths, node));
      return { chosen: value, failed };
    });
    return read.failed ? mounted() : read.chosen;
  }

  mounted(layout: string): void {
    if (!this._moved.has(layout)) {
      this._moved.set(layout, false);
    }
  }

  ran(waiting: boolean): void {
    if (!waiting) {
      this.release();
    }
  }

  release(): void {
    this._moved.clear();
    this._labels.clear();
    this._envs.clear();
    this._branches.clear();
    this._bound.splice(0).forEach((env) => this._reads.releaseEnv(env));
  }

  protected moved(layout: string): boolean {
    let moved = this._moved.get(layout);
    if (moved === undefined) {
      moved = this._reads.moved(layout);
      this._moved.set(layout, moved);
    }
    return moved;
  }

  protected kept<K extends object, V>(
    all: Map<string, Map<K, V>>,
    layout: string,
    node: K,
    read: () => V,
  ): V {
    const inLayout = all.get(layout) ?? new Map<K, V>();
    all.set(layout, inLayout);
    const known = inLayout.get(node);
    if (known !== undefined) {
      return known;
    }
    const value = read();
    inLayout.set(node, value);
    return value;
  }

  protected pathsTo(layout: string, node: StreamNode): readonly LayoutTreePath[] {
    return templatedPaths(this._reads.sparkle(), layout).owners.get(node) ?? [];
  }

  protected showingEnv(layout: string, node: StreamNode): ScopeEnv | undefined {
    for (const path of this.pathsTo(layout, node)) {
      for (const frame of this.frames(path)) {
        return frame.env;
      }
    }
    return undefined;
  }

  protected showingBranch(
    paths: readonly LayoutTreePath[],
    node: IfNode | MatchNode | ForNode,
  ): number | undefined {
    const chosen = new Set<number>();
    for (const path of paths) {
      for (const { env } of this.frames(path)) {
        chosen.add(
          node.kind === "for"
            ? this._reads.forEntries(node, env).length > 0
              ? 0
              : -1
            : this._reads.selectBranch(node, env),
        );
      }
    }
    return chosen.size === 1 ? [...chosen][0] : undefined;
  }

  protected bound(env: ScopeEnv): ScopeEnv {
    this._bound.push(env);
    return env;
  }

  protected *frames(path: LayoutTreePath, index = 0, frame: Frame = { env: {} }): Generator<Frame> {
    const step = path[index];
    if (!step) {
      yield frame;
    } else if (step.kind === "call") {
      const env = this.bound({});
      this._reads.bindParams(step.component, step.node, frame.env, env);
      yield* this.frames(path, index + 1, { env, caller: frame });
    } else if (step.kind === "slot") {
      if (frame.caller) {
        yield* this.frames(path, index + 1, frame.caller);
      }
    } else if (step.kind === "branch") {
      if (this._reads.selectBranch(step.node, frame.env) === step.branch) {
        yield* this.frames(path, index + 1, frame);
      }
    } else {
      yield* this.iterations(path, index, frame, step);
    }
  }

  protected *iterations(
    path: LayoutTreePath,
    index: number,
    frame: Frame,
    { node, empty }: { node: ForNode; empty: boolean },
  ): Generator<Frame> {
    const entries = this._reads.forEntries(node, frame.env);
    if (empty) {
      if (entries.length === 0) {
        yield* this.frames(path, index + 1, frame);
      }
      return;
    }
    const release = this._reads.holdEntries(entries);
    try {
      for (const [key, value] of entries) {
        const env = this.bound({ ...frame.env });
        this._reads.bindLoop(node, env, key, value);
        yield* this.frames(path, index + 1, { ...frame, env });
      }
    } finally {
      release();
    }
  }
}
