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
  waiting(line: object): boolean;
  tracking(): boolean;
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
    const outer = this._failed;
    this._failed = false;
    try {
      const value = work();
      return { value, failed: this._failed };
    } finally {
      this._failed = outer;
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

interface LineReads {
  read: boolean;
  moved: Map<string, boolean>;
  envs: Map<string, Map<StreamNode, { env: ScopeEnv; failed: boolean }>>;
  branches: Map<string, Map<object, { chosen?: number; failed: boolean }>>;
  labels: Map<ElementNode, { key: TemplateLabel; env: ScopeEnv; value?: string }[]>;
  bound: ScopeEnv[];
}

const noReads = (): LineReads => ({
  read: false,
  moved: new Map(),
  envs: new Map(),
  branches: new Map(),
  labels: new Map(),
  bound: [],
});

const NO_PARAMS: ScopeEnv = Object.freeze({});

const LABELS: readonly TemplateLabel[] = ["variant", "speaker"];

const hasValues = (env: ScopeEnv): ScopeEnv =>
  Object.fromEntries(Object.entries(env).filter(([, value]) => value != null));

export class TemplatedScopes {
  protected _shown = noReads();

  protected _now?: LineReads;

  protected _ahead = new Set<LineReads>();

  protected _lines = new WeakMap<object, LineReads>();

  protected _loaded = false;

  constructor(protected _reads: ScopeReads) {}

  forLine<T>(line: object, work: () => T): T {
    const outer = this._now;
    this._now = this.readsOf(line);
    try {
      return work();
    } finally {
      this._now = outer;
    }
  }

  sameLine(copy: object, line: object): void {
    const known = this._lines.get(line);
    if (known) {
      this._lines.set(copy, known);
    }
  }

  readAhead(line: object, layouts: readonly string[]): void {
    this.forLine(line, () => {
      const reads = this.now;
      if (reads.read) {
        return;
      }
      reads.read = true;
      this._reads.quietly(() => layouts.forEach((layout) => this.readAll(layout)));
    });
  }

  due<T extends object>(line: T | undefined): T | undefined {
    const known = line && this._lines.get(line);
    this.drop(this._shown);
    this._shown = known && this._ahead.delete(known) ? known : noReads();
    return line;
  }

  forgetAhead(): void {
    this._ahead.forEach((reads) => this.drop(reads));
    this._ahead.clear();
  }

  release(): void {
    this.drop(this._shown);
    this.forgetAhead();
    this._lines = new WeakMap();
    this._shown = noReads();
  }

  loaded(): void {
    this.release();
    this._loaded = true;
  }

  reset(): void {
    this.release();
    this._loaded = false;
  }

  envOf(layout: string, node: StreamNode, mounted: ScopeEnv | undefined): ScopeEnv {
    const loops = this.pathsTo(layout, node).some((path) => path.some((step) => step.kind === "loop"));
    if (!this.moved(layout) && !(mounted && loops)) {
      return mounted ?? NO_PARAMS;
    }
    const read = this.kept(this.now.envs, layout, node, () => {
      const { value, failed } = this._reads.quietly(() => this.showingEnv(layout, node));
      const env = value ?? NO_PARAMS;
      return { env: mounted ? env : hasValues(env), failed };
    });
    return read.failed ? (mounted ?? NO_PARAMS) : read.env;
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
    const labels = this.now.labels.get(template) ?? [];
    const known = labels.find((label) => label.key === key && label.env === env);
    if (known && !this._reads.tracking()) {
      return known.value;
    }
    const resolved = this._reads.resolve(prop, env);
    const value = resolved == null || resolved === "" ? undefined : String(resolved);
    const others = labels.filter((label) => label !== known);
    this.now.labels.set(template, [...others, { key, env, value }]);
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
    const read = this.kept(this.now.branches, layout, node, () => {
      const { value, failed } = this._reads.quietly(() => this.showingBranch(paths, node));
      return { chosen: value, failed };
    });
    return read.failed ? mounted() : read.chosen;
  }

  mounted(layout: string): void {
    if (!this.now.moved.has(layout)) {
      this.now.moved.set(layout, false);
    }
  }

  protected get now(): LineReads {
    return this._now ?? this._shown;
  }

  protected readsOf(line: object): LineReads {
    const known = this._lines.get(line);
    if (known && this._ahead.has(known)) {
      return known;
    }
    if (!this._reads.waiting(line)) {
      return this._shown;
    }
    const reads = noReads();
    this._ahead.add(reads);
    this._lines.set(line, reads);
    return reads;
  }

  protected readAll(layout: string): void {
    const { owners, regions } = templatedPaths(this._reads.sparkle(), layout);
    this.now.moved.set(layout, true);
    regions.forEach((_paths, node) =>
      this.branchOf(layout, node as IfNode | MatchNode | ForNode, () => undefined),
    );
    owners.forEach((_paths, node) => {
      const owner = node as StreamNode;
      const envOf = () => this.envOf(layout, owner, undefined);
      owner.templates.forEach((template) =>
        LABELS.forEach((key) => {
          const known = this.now.labels.get(template) ?? [];
          if (this._reads.quietly(() => this.labelOf(template, key, envOf)).failed) {
            this.now.labels.set(template, known);
          }
        }),
      );
    });
  }

  protected drop(reads: LineReads): void {
    reads.bound.splice(0).forEach((env) => this._reads.releaseEnv(env));
  }

  protected moved(layout: string): boolean {
    const { moved } = this.now;
    let known = moved.get(layout);
    if (known === undefined) {
      known = this._loaded || this._reads.moved(layout);
      moved.set(layout, known);
    }
    return known;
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
    this.now.bound.push(env);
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
