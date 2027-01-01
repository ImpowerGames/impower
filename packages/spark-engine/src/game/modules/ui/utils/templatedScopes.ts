import { ownEntry } from "../../../core/utils/ownEntry";
import {
  canHide,
  componentBody,
  controlFlowBodies,
  fillsOf,
  isCast,
  isStream,
  isTemplated,
  liveEntryProps,
  liveStreamProps,
  templatedPaths,
  layoutStreams,
  type EntryPropName,
  type StreamPropName,
  type LayoutTreePath,
  type LineRegion,
  type TemplateLabel,
  lineName,
} from "@impower/sparkdown/src/compiler/syntax";
import type {
  Binding,
  BodyNode,
  ComponentNode,
  ElementNode,
  ForNode,
  IfNode,
  MatchNode,
  PropValue,
  SparkProgram,
  StreamNode,
} from "@impower/sparkdown/src/compiler/types";
import type { Deps } from "@impower/sparkdown/src/vm";
import type { Instructions, SurroundingReads } from "../../../core/types/Instructions";
import { callBase, placeName, slotPlace, type ElementPlace } from "../inspect/LayoutCatalog";
import { showingName } from "../navigation/layoutPaths";
import type { LoopEntry } from "./loopItems";
import type { BranchingNode } from "./mountedBranch";

export type ScopeEnv = Record<string, unknown>;

export interface ScopeReads {
  sparkle(): SparkProgram["sparkle"] | undefined;
  moved(layout: string): boolean;
  showingOf(name: string): string;
  waiting(): readonly Instructions[];
  tracking(): boolean;
  resolve(prop: PropValue, env: ScopeEnv): unknown;
  text(value: unknown): string;
  quietly<T>(read: () => T): { value: T; failed: boolean };
  trapped<T>(read: () => T): { value: T; failed: boolean };
  sparing<T>(spares: () => boolean, read: () => T): T;
  tracked<T>(read: () => T): { value: T; deps: { globals: ReadonlySet<string>; tables: ReadonlySet<unknown> } };
  vm(): { takeChanges(): Deps; restoreChanges(changes: Deps): void };
  bindParams(component: ComponentNode, call: ElementNode, caller: ScopeEnv, env: ScopeEnv): void;
  selectBranch(node: IfNode | MatchNode, env: ScopeEnv): number;
  forEntries(node: ForNode, env: ScopeEnv): [unknown, unknown][];
  loopPasses(node: ForNode, env: ScopeEnv, entries: readonly LoopEntry[]): string[];
  bindLoop(node: ForNode, env: ScopeEnv, key: unknown, value: unknown): void;
  holdEntries(entries: [unknown, unknown][]): () => void;
  releaseEnv(env: ScopeEnv): void;
  updateClears(line: Instructions, changed: Deps): void;
  nodePath(node: ElementNode): string | undefined;
}

interface Frame {
  env: ScopeEnv;
  pass: string;
  caller?: Frame;
}

interface DrawnFrom {
  env: ScopeEnv;
  pass: string;
  layout: string;
  base: string | undefined;
  slots?: ReadonlyMap<string, { children: readonly BodyNode[]; from: DrawnFrom }>;
}

interface BranchReads {
  globals: ReadonlySet<string>;
  tables: ReadonlySet<unknown>;
}

export type HasEntry = (owner: StreamNode, template: number) => boolean;

export interface StandingBranch {
  paths: readonly LayoutTreePath[];
  chosen: number | undefined;
  deps?: BranchReads;
}

const changedAny = ({ globals, tables }: Deps): boolean => globals.length > 0 || tables.length > 0;

const readsAny = ({ globals, tables }: BranchReads, changed: Deps): boolean =>
  changed.globals.some((name) => globals.has(name)) || changed.tables.some((table) => tables.has(table));

export type PathChoice = "showing" | "every";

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

export type LiveValue = string | number;

type LiveKey = TemplateLabel | StreamPropName | EntryPropName;

interface LiveProp {
  element: ElementNode;
  key: LiveKey;
  names: string[];
}

interface LineReads {
  read: boolean;
  moved: Map<string, boolean>;
  envs: Map<string, Map<StreamNode, { env: ScopeEnv; failed: boolean }>>;
  branches: Map<string, Map<object, { chosen?: number; failed: boolean }>>;
  props: Map<ElementNode, { key: LiveKey; env: ScopeEnv; value?: LiveValue }[]>;
  shows: Map<string, Map<StreamNode, boolean>>;
  drawn: Map<string, Map<StreamNode, ReadonlySet<number>>>;
  bound: ScopeEnv[];
  decided: Map<object, { branch: number; replaced: boolean }>;
  throughReplaced: boolean;
}

const noReads = (): LineReads => ({
  read: false,
  moved: new Map(),
  envs: new Map(),
  branches: new Map(),
  props: new Map(),
  shows: new Map(),
  drawn: new Map(),
  bound: [],
  decided: new Map(),
  throughReplaced: false,
});

const NO_PARAMS: ScopeEnv = Object.freeze({});

const LABELS: readonly TemplateLabel[] = ["variant", "speaker"];

const bindingsOf = (prop: PropValue): Binding[] =>
  prop.kind === "binding"
    ? [prop.binding]
    : prop.kind === "literal"
      ? []
      : prop.content.flatMap((part) => (part.kind === "binding" ? [part.binding] : []));

const propOf = (element: ElementNode, key: LiveKey): PropValue | undefined =>
  Object.hasOwn(element.props ?? {}, key) ? element.props[key] : undefined;

const namesIn = (prop: PropValue): string[] => bindingsOf(prop).flatMap((binding) => binding.params ?? []);

const livePropsOf = (owner: StreamNode): LiveProp[] => {
  const live = (element: ElementNode, keys: readonly LiveKey[]) =>
    keys.flatMap((key) => {
      const prop = propOf(element, key);
      return prop && prop.kind !== "literal" ? [{ element, key, names: namesIn(prop) }] : [];
    });
  return [
    ...(isStream(owner) ? live(owner, liveStreamProps(owner)) : []),
    ...owner.templates.flatMap((template) =>
      live(template, isStream(owner) ? [...LABELS, ...liveEntryProps(template)] : LABELS),
    ),
  ];
};

const scalarsOf = (env: ScopeEnv): SurroundingReads["params"][number] =>
  Object.fromEntries(
    Object.entries(env).flatMap(([name, value]) =>
      typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? [[name, value]] : [],
    ),
  );

const decidedBranches = (
  nodes: readonly (IfNode | MatchNode | ForNode)[],
  { branches }: SurroundingReads,
): LineReads["decided"] =>
  new Map(
    nodes.flatMap((node, index) => {
      const branch = branches[index];
      return branch == null ? [] : [[node, { branch, replaced: false }] as const];
    }),
  );

export class TemplatedScopes {
  protected _shown = noReads();

  protected _now?: LineReads;

  protected _ahead = new Set<LineReads>();

  protected _lines = new WeakMap<Instructions, LineReads>();

  protected _loaded = false;

  constructor(protected _reads: ScopeReads) {}

  forLine<T>(line: Instructions, work: () => T): T {
    const outer = this._now;
    this._now = this.readsOf(line);
    try {
      return work();
    } finally {
      this._now = outer;
    }
  }

  apart<T>(work: () => T): T {
    const outer = this._now;
    const reads = noReads();
    this._now = reads;
    try {
      return work();
    } finally {
      this.drop(reads);
      this._now = outer;
    }
  }

  sameLine(copy: Instructions, line: Instructions): void {
    const known = this._lines.get(line);
    if (known) {
      this._lines.set(copy, known);
    }
  }

  readAhead(line: Instructions, layouts: readonly string[]): void {
    this.forLine(line, () => {
      const reads = this.now;
      if (reads.read) {
        return;
      }
      reads.read = true;
      const around = this._reads.quietly(() =>
        Object.fromEntries(
          layouts.flatMap((layout) => {
            const read = this.readAll(layout);
            return read ? [[layout, read]] : [];
          }),
        ),
      ).value;
      if (this._ahead.has(reads) && Object.keys(around).length > 0) {
        line.around = around;
      }
    });
  }

  due<T extends Instructions | undefined>(line: T): T {
    const known = line && this.readsOf(line, line.around !== undefined);
    this.drop(this._shown);
    this._shown = known && this._ahead.delete(known) ? known : noReads();
    return line;
  }

  across(work: () => void): void {
    const lines = this._reads.waiting();
    if (lines.length === 0) {
      work();
      return;
    }
    const vm = this._reads.vm();
    const before = vm.takeChanges();
    work();
    const changed = vm.takeChanges();
    vm.restoreChanges(before);
    vm.restoreChanges(changed);
    if (changed.globals.length === 0 && changed.tables.length === 0) {
      return;
    }
    lines.forEach((line) => {
      if (line.around) {
        line.around = Object.fromEntries(
          Object.entries(line.around).map(([layout, around]) => [layout, this.updated(layout, around, changed)]),
        );
      }
      this.updateCarries(line, changed);
      this._reads.updateClears(line, changed);
    });
    this.dropAhead();
  }

  release(): void {
    this.drop(this._shown);
    this.dropAhead();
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
      return { env: value ?? NO_PARAMS, failed };
    });
    return read.failed ? (mounted ?? NO_PARAMS) : read.env;
  }

  labelOf(layout: string, template: ElementNode, key: TemplateLabel, envOf: () => ScopeEnv): string | undefined {
    const value = this.valueOf(layout, template, key, envOf);
    return value === undefined ? undefined : String(value);
  }

  valueOf(layout: string, element: ElementNode, key: LiveKey, envOf: () => ScopeEnv): LiveValue | undefined {
    const prop = propOf(element, key);
    if (!prop) {
      return undefined;
    }
    const plain = (value: unknown): LiveValue | undefined => {
      if (value == null || value === "") {
        return undefined;
      }
      if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) {
        return value;
      }
      return LABELS.some((label) => label === key) ? String(value) : this._reads.text(value);
    };
    if (prop.kind === "literal") {
      return plain(prop.value);
    }
    const names = namesIn(prop);
    const env = names.length > 0 ? envOf() : NO_PARAMS;
    if (!names.every((name) => Object.hasOwn(env, name))) {
      return undefined;
    }
    const reads = this.now.props.get(element) ?? [];
    const known = reads.find((read) => read.key === key && read.env === env);
    if (known && !this._reads.tracking()) {
      return known.value;
    }
    const value = plain(
      this._reads.sparing(() => !this.ownerShows(layout, element), () => this._reads.resolve(prop, env)),
    );
    const others = reads.filter((read) => read !== known);
    this.now.props.set(element, [...others, { key, env, value }]);
    return value;
  }

  branchOf(
    layout: string,
    node: IfNode | MatchNode | ForNode,
    mounted: () => number | undefined,
  ): number | undefined {
    const { regions } = templatedPaths(this._reads.sparkle(), showingName(layout));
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

  standingBranches(
    layout: string,
    before: ReadonlyMap<BranchingNode, StandingBranch> | undefined,
    changed: Deps,
    hasEntry: HasEntry,
  ): ReadonlyMap<BranchingNode, StandingBranch> {
    return new Map(
      this.linePaths(layout, hasEntry).map(([node, paths]) => {
        const known = before?.get(node);
        const stands =
          known !== undefined &&
          known.paths.length === paths.length &&
          known.paths.every((path, index) => path === paths[index]) &&
          !(known.deps ? readsAny(known.deps, changed) : changedAny(changed));
        return [node, stands ? known : this.standingBranch(paths, node)];
      }),
    );
  }

  savedBranches(
    layout: string,
    saved: readonly (number | null)[],
    hasEntry: HasEntry,
  ): ReadonlyMap<BranchingNode, StandingBranch> | undefined {
    const nodes = this.linePaths(layout, hasEntry);
    return nodes.length === saved.length
      ? new Map(nodes.map(([node, paths], index) => [node, { paths, chosen: saved[index] ?? undefined }]))
      : undefined;
  }

  mounted(layout: string): void {
    if (!this.now.moved.has(layout)) {
      this.now.moved.set(layout, false);
    }
  }

  *passesAt(path: LayoutTreePath, owner: number, choice: PathChoice): Generator<Pick<Frame, "env" | "pass">> {
    const outer = path.slice(0, owner);
    const from = this.firstFrame(outer, "showing") ?? (choice === "every" ? this.firstFrame(outer, choice) : undefined);
    if (from) {
      yield* this.frames(path, owner, { ...from, pass: "" }, choice);
    }
  }

  drawnPlaces(nodes: readonly BodyNode[] | undefined, base: string | undefined, layout: string): ElementPlace[] {
    return this.drawnFrom(nodes, { env: {}, pass: "", layout, base });
  }

  shows(layout: string, node: StreamNode): boolean {
    return (
      !canHide(this._reads.sparkle(), showingName(layout), node) ||
      this.kept(this.now.shows, layout, node, () => this.ownerShows(layout, node))
    );
  }

  drawnTimes(layout: string, node: StreamNode): ReadonlySet<number> {
    return this.kept(this.now.drawn, layout, node, () => {
      const paths = this.pathsTo(layout, node);
      const every = [...paths.keys()];
      if (paths.length < 2) {
        return new Set(every);
      }
      const drawn = this._reads.trapped(() => every.filter((index) => this.showsAt(paths[index]!))).value;
      return new Set(drawn?.length ? drawn : every);
    });
  }

  showsAt(path: LayoutTreePath): boolean {
    return this.firstFrame(path, "showing") !== undefined;
  }

  protected firstFrame(path: LayoutTreePath, choice: PathChoice): Frame | undefined {
    for (const frame of this.frames(path, 0, undefined, choice)) {
      return frame;
    }
    return undefined;
  }

  protected get now(): LineReads {
    return this._now ?? this._shown;
  }

  protected dropAhead(): void {
    this._ahead.forEach((reads) => this.drop(reads));
    this._ahead.clear();
  }

  protected readsOf(line: Instructions, waiting = this._reads.waiting().includes(line)): LineReads {
    const known = this._lines.get(line);
    if (known && this._ahead.has(known)) {
      return known;
    }
    if (!waiting) {
      return this._shown;
    }
    const reads = noReads();
    Object.entries(line.around ?? {}).forEach(([layout, around]) => this.bringBack(reads, layout, around));
    this._ahead.add(reads);
    this._lines.set(line, reads);
    return reads;
  }

  protected readAll(layout: string): SurroundingReads | undefined {
    const { nodes, live } = this.surroundings(layout);
    this.now.moved.set(layout, true);
    const branches = nodes.map((node) => this.branchOf(layout, node, () => undefined) ?? null);
    const props = live.map(({ node, props: of }) =>
      of.map(({ element, key }) => {
        const known = this.now.props.get(element) ?? [];
        this.now.props.set(
          element,
          known.filter((read) => read.key !== key || read.value !== undefined),
        );
        const { value, failed } = this._reads.quietly(() =>
          this.valueOf(layout, element, key, () => this.envOf(layout, node, undefined)),
        );
        if (failed) {
          this.now.props.set(element, known);
          return false;
        }
        return value ?? null;
      }),
    );
    const params = live.map(({ node, props: of }) =>
      of.some(({ names }) => names.length > 0) ? scalarsOf(this.envOf(layout, node, undefined)) : {},
    );
    const shows = branches.length > 0 ? { shows: live.map(({ node }) => this.shows(layout, node)) } : {};
    const drawn = live.map(({ node }) =>
      isCast(node) && this.pathsTo(layout, node).length > 1 ? [...this.drawnTimes(layout, node)] : null,
    );
    return branches.length > 0 || props.some((of) => of.length > 0)
      ? { branches, props, params, ...shows, ...(drawn.some((times) => times) ? { drawn } : {}) }
      : undefined;
  }

  protected surroundings(layout: string) {
    const { owners, regions } = templatedPaths(this._reads.sparkle(), showingName(layout));
    return {
      nodes: [...regions.keys()] as (IfNode | MatchNode | ForNode)[],
      live: ([...owners.keys()] as StreamNode[]).map((node) => ({ node, props: livePropsOf(node) })),
    };
  }

  protected matching(layout: string, around: SurroundingReads) {
    const { nodes, live } = this.surroundings(layout);
    return nodes.length === around.branches.length &&
      live.length === around.props?.length &&
      live.every(({ props }, index) => props.length === around.props[index]!.length)
      ? { nodes, live }
      : undefined;
  }

  protected updated(layout: string, around: SurroundingReads, changed: Deps): SurroundingReads {
    const found = this.matching(layout, around);
    if (!found) {
      return around;
    }
    const { nodes, live } = found;
    const params = [...around.params];
    const decided = decidedBranches(nodes, around);
    const branches = nodes.map((node, index) => {
      const read = this.readAfter(layout, changed, decided, () => this.branchOf(layout, node, () => undefined));
      if (!read.touched) {
        return around.branches[index]!;
      }
      const branch = read.value ?? null;
      if (branch === null) {
        decided.delete(node);
      } else {
        decided.set(node, { branch, replaced: branch !== around.branches[index] });
      }
      return branch;
    });
    const props = live.map(({ node, props: of }, owner) =>
      of.map(({ element, key }, index) => {
        const envOf = () => this.envOf(layout, node, undefined);
        const read = this.readAfter(layout, changed, decided, () => ({
          value: this.valueOf(layout, element, key, envOf),
          params: scalarsOf(envOf()),
        }));
        if (!read.touched) {
          return around.props[owner]![index]!;
        }
        params[owner] = read.value.params;
        return read.failed ? false : (read.value.value ?? null);
      }),
    );
    const shows = around.shows && live.map(({ node }, index) => {
      const read = this.readAfter(layout, changed, decided, () => this.shows(layout, node));
      return read.touched ? read.value : around.shows![index]!;
    });
    const drawn = around.drawn?.map((times, index) => {
      const read = times && this.readAfter(layout, changed, decided, () => [...this.drawnTimes(layout, live[index]!.node)]);
      return read?.touched ? read.value : times;
    });
    return { branches, props, params, ...(shows ? { shows } : {}), ...(drawn ? { drawn } : {}) };
  }

  protected updateCarries(line: Instructions, changed: Deps): void {
    for (const event of line.layout ?? []) {
      const layout = this._reads.showingOf(event.name);
      event.carry = event.carry?.map((got, index) => {
        const node = layoutStreams(this._reads.sparkle(), event.name)[index];
        if (!node || !liveStreamProps(node).includes("carry")) {
          return got;
        }
        const read = this.readAfter(layout, changed, new Map(), () =>
          this.valueOf(layout, node, "carry", () => this.envOf(layout, node, undefined)),
        );
        return read.touched && !read.failed ? (read.value ?? null) : got;
      });
    }
  }

  protected readAfter<T>(
    layout: string,
    changed: Deps,
    decided: LineReads["decided"],
    read: () => T,
  ): { value: T; failed: boolean; touched: boolean } {
    const outer = this._now;
    const reads = { ...noReads(), decided };
    reads.moved.set(layout, true);
    this._now = reads;
    try {
      const { value: tracked, failed } = this._reads.quietly(() => this._reads.tracked(read));
      const { value, deps } = tracked;
      const touched = reads.throughReplaced || readsAny(deps, changed);
      return { value, failed, touched };
    } finally {
      this.drop(reads);
      this._now = outer;
    }
  }

  protected bringBack(reads: LineReads, layout: string, around: SurroundingReads): void {
    const found = this.matching(layout, around);
    if (!found) {
      return;
    }
    const { nodes, live } = found;
    reads.read = true;
    reads.moved.set(layout, true);
    decidedBranches(nodes, around).forEach((chosen, node) => reads.decided.set(node, chosen));
    reads.branches.set(
      layout,
      new Map(nodes.map((node, index) => [node, { chosen: around.branches[index] ?? undefined, failed: false }])),
    );
    if (around.shows) {
      reads.shows.set(layout, new Map(live.map(({ node }, index) => [node, around.shows![index]!])));
    }
    reads.drawn.set(
      layout,
      new Map(
        live.flatMap(({ node }, index) => {
          const times = around.drawn?.[index];
          const uses = this.pathsTo(layout, node).length;
          return times?.every((time) => time < uses) ? [[node, new Set(times)] as const] : [];
        }),
      ),
    );
    const envs = new Map<StreamNode, { env: ScopeEnv; failed: boolean }>();
    reads.envs.set(layout, envs);
    live.forEach(({ node, props }, owner) => {
      const names = props.flatMap((prop, index) => (around.props[owner]![index] === false ? prop.names : []));
      const kept = around.params[owner] ?? {};
      const params = names.every((name) => Object.hasOwn(kept, name)) ? kept : { ...this.paramsNow(reads, layout, node), ...kept };
      const env = Object.fromEntries(props.flatMap(({ names }) => names.map((name) => [name, ownEntry(params, name)])));
      envs.set(node, { env, failed: false });
      props.forEach(({ element, key, names }, index) => {
        const value = around.props[owner]![index];
        if (value !== false) {
          const read = { key, env: names.length > 0 ? env : NO_PARAMS, value: value ?? undefined };
          reads.props.set(element, [...(reads.props.get(element) ?? []), read]);
        }
      });
    });
  }

  protected paramsNow(reads: LineReads, layout: string, node: StreamNode): ScopeEnv {
    const outer = this._now;
    this._now = reads;
    try {
      return this._reads.quietly(() => this.showingEnv(layout, node)).value ?? NO_PARAMS;
    } finally {
      this._now = outer;
    }
  }

  protected branchAt(node: IfNode | MatchNode, env: ScopeEnv): number {
    const chosen = this.now.decided.get(node);
    if (!chosen) {
      return this._reads.selectBranch(node, env);
    }
    this.now.throughReplaced ||= chosen.replaced;
    return chosen.branch;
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
    return templatedPaths(this._reads.sparkle(), showingName(layout)).owners.get(node) ?? [];
  }

  protected ownerShows(layout: string, element: ElementNode): boolean {
    const owners = [...templatedPaths(this._reads.sparkle(), showingName(layout)).owners] as [StreamNode, readonly LayoutTreePath[]][];
    const paths = owners.flatMap(([owner, of]) =>
      owner === element || owner.templates.includes(element) ? of : [],
    );
    return this._reads.trapped(() => paths.some((path) => this.showsAt(path))).value;
  }

  protected showingEnv(layout: string, node: StreamNode): ScopeEnv | undefined {
    for (const path of this.pathsTo(layout, node)) {
      for (const frame of this.frames(path)) {
        return frame.env;
      }
    }
    return undefined;
  }

  protected linePaths(layout: string, hasEntry: HasEntry): [BranchingNode, readonly LayoutTreePath[]][] {
    const { lineRegions } = templatedPaths(this._reads.sparkle(), showingName(layout));
    return ([...lineRegions] as [BranchingNode, readonly LineRegion[]][]).map(([node, regions]) => [
      node,
      regions.flatMap(({ path, template }) => (!template || hasEntry(template.owner, template.index) ? [path] : [])),
    ]);
  }

  protected standingBranch(paths: readonly LayoutTreePath[], node: BranchingNode): StandingBranch {
    return this.apart(() => {
      const { value, deps } = this._reads.tracked(
        () => this._reads.quietly(() => this.showingBranch(paths, node)).value,
      );
      return { paths, chosen: value, deps };
    });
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

  protected drawnFrom(nodes: readonly BodyNode[] | undefined, from: DrawnFrom): ElementPlace[] {
    return (nodes ?? []).flatMap((node): ElementPlace[] => {
      switch (node.kind) {
        case "if":
        case "match":
          return this.drawnFrom(controlFlowBodies(node).at(this.branchAt(node, from.env)), from);
        case "for":
          return this.drawnEach(node, from);
        case "slot": {
          const slot = from.slots?.get(node.name ?? "");
          return from.slots
            ? this.drawnFrom(slot?.children, { ...(slot?.from ?? from), pass: from.pass })
            : [slotPlace(node)];
        }
        case "element":
          return isTemplated(node) ? [] : this.drawnElement(node, from);
        default:
          return [];
      }
    });
  }

  protected drawnElement(node: ElementNode, from: DrawnFrom): ElementPlace[] {
    const components = this._reads.sparkle()?.components ?? {};
    const component = Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
    const own = this._reads.nodePath(node);
    if (!component) {
      return [
        {
          name: placeName(node, from.layout),
          written: lineName(node, from.layout),
          ...(from.base === undefined || own === undefined ? {} : { path: `${from.base}${own}` }),
          pass: from.pass,
          certain: true,
          children: this.drawnFrom(node.children, from),
        },
      ];
    }
    const env = this.bound({});
    this._reads.bindParams(component, node, from.env, env);
    return this.drawnFrom(componentBody(component, node), {
      env,
      pass: from.pass,
      layout: from.layout,
      base: from.base === undefined || own === undefined ? undefined : callBase(from.base, own, component.name),
      slots: new Map([...fillsOf(node)].map(([name, children]) => [name, { children, from }])),
    });
  }

  protected drawnEach(node: ForNode, from: DrawnFrom): ElementPlace[] {
    const entries = this._reads.forEntries(node, from.env);
    if (entries.length === 0) {
      return this.drawnFrom(node.else, from);
    }
    const release = this._reads.holdEntries(entries);
    try {
      const passes = this._reads.loopPasses(node, from.env, entries);
      return entries.flatMap(([key, value], at) => {
        const env = this.bound({ ...from.env });
        this._reads.bindLoop(node, env, key, value);
        return this.drawnFrom(node.children, { ...from, env, pass: from.pass + passes[at]! });
      });
    } finally {
      release();
    }
  }

  protected *frames(
    path: LayoutTreePath,
    index = 0,
    frame: Frame = { env: {}, pass: "" },
    choice: PathChoice = "showing",
  ): Generator<Frame> {
    const step = path[index];
    if (!step) {
      yield frame;
    } else if (step.kind === "call") {
      const env = this.bound({});
      this._reads.bindParams(step.component, step.node, frame.env, env);
      yield* this.frames(path, index + 1, { env, pass: frame.pass, caller: frame }, choice);
    } else if (step.kind === "slot") {
      if (frame.caller) {
        yield* this.frames(path, index + 1, { ...frame.caller, pass: frame.pass }, choice);
      }
    } else if (step.kind === "branch") {
      if (choice === "every" || this.branchAt(step.node, frame.env) === step.branch) {
        yield* this.frames(path, index + 1, frame, choice);
      }
    } else {
      yield* this.iterations(path, index, frame, step, choice);
    }
  }

  protected *iterations(
    path: LayoutTreePath,
    index: number,
    frame: Frame,
    { node, empty }: { node: ForNode; empty: boolean },
    choice: PathChoice,
  ): Generator<Frame> {
    const entries = this._reads.forEntries(node, frame.env);
    if (empty) {
      if (choice === "every" || entries.length === 0) {
        yield* this.frames(path, index + 1, frame, choice);
      }
      return;
    }
    const release = this._reads.holdEntries(entries);
    try {
      const passes = this._reads.loopPasses(node, frame.env, entries);
      for (const [at, [key, value]] of entries.entries()) {
        const env = this.bound({ ...frame.env });
        this._reads.bindLoop(node, env, key, value);
        yield* this.frames(path, index + 1, { ...frame, env, pass: frame.pass + passes[at]! }, choice);
      }
    } finally {
      release();
    }
  }
}
