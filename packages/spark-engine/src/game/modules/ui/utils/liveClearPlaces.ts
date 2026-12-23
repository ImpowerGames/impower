import {
  clearMarkOf,
  isCast,
  isStream,
  isTemplated,
  limitsLine,
  templateSignature,
  viewCasts,
  viewStreams,
  walkViewTree,
  type ViewTreeElement,
  type ViewTreePath,
  type ViewTreeStep,
} from "@impower/sparkdown/src/compiler/syntax";
import type { BodyNode, ElementNode, PropValue, SparkProgram, StreamNode } from "@impower/sparkdown/src/compiler/types";
import { callBase, type LayoutCatalog } from "../inspect/LayoutCatalog";
import { bodyChildLists } from "./bodyChildren";
import { streamKey } from "./streamTemplate";

type Sparkle = SparkProgram["sparkle"];

export type ClearPlaceKind = "element" | "stream" | "cast";

export interface ClearPlace {
  key: string;
  kind: ClearPlaceKind;
  views: Set<string>;
  prop: PropValue;
  name: string;
  owner?: string;
  template?: ElementNode;
  limited: boolean;
  readsScope: boolean;
  byPass: boolean;
  looped: boolean;
  paths: { path: ViewTreePath; owner: number }[];
}

interface ClearSpot {
  place: ClearPlace;
  calls: readonly ElementNode[];
}

interface Standing {
  base: string;
  calls: readonly ElementNode[];
  depth: number;
}

interface TemplatedOwner {
  node: StreamNode;
  length: number;
  depth: number;
  template: number;
  order: number;
}

const boundValue = (prop: PropValue): PropValue => {
  const only = prop.kind === "content" && prop.content.length === 1 ? prop.content[0] : undefined;
  return only?.kind === "binding" ? { kind: "binding", binding: only.binding } : prop;
};

const readsScope = (prop: PropValue): boolean =>
  prop.kind === "binding"
    ? (prop.binding.params?.length ?? 0) > 0
    : prop.kind === "content" && prop.content.some((part) => part.kind === "binding" && (part.binding.params?.length ?? 0) > 0);

const nameOf = (node: ElementNode): string => [node.tag, ...node.classes].join(" ");

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index]);

const sameStep = (a: ViewTreeStep, b: ViewTreeStep): boolean =>
  (a.kind === "slot" && b.kind === "slot") ||
  (a.kind !== "slot" &&
    b.kind !== "slot" &&
    a.node === b.node &&
    (a.kind !== "branch" || (b.kind === "branch" && a.branch === b.branch)) &&
    (a.kind !== "loop" || (b.kind === "loop" && a.empty === b.empty)));

export interface DrawnPlace {
  path: ViewTreePath;
  turns: readonly number[];
  order: number;
}

export const inDrawnOrder = (a: DrawnPlace, b: DrawnPlace): number => {
  let turn = 0;
  for (const [index, step] of a.path.entries()) {
    const other = b.path[index];
    if (!other || !sameStep(step, other)) {
      break;
    }
    if (step.kind === "loop" && !step.empty) {
      const apart = a.turns[turn]! - b.turns[turn]!;
      if (apart !== 0) {
        return apart;
      }
      turn += 1;
    }
  }
  return a.order - b.order;
};

const liveByRoot = new WeakMap<object, boolean>();

const holdsLive = (nodes: readonly BodyNode[] | undefined): boolean =>
  (nodes ?? []).some(
    (node) =>
      (node.kind === "element" && (clearMarkOf(node) === "live" || holdsLive(node.templates))) ||
      bodyChildLists(node).some(([, children]) => holdsLive(children)),
  );

const rootHoldsLive = (root: { children?: readonly BodyNode[] } | undefined): boolean => {
  if (!root) {
    return false;
  }
  let live = liveByRoot.get(root);
  if (live === undefined) {
    live = holdsLive(root.children);
    liveByRoot.set(root, live);
  }
  return live;
};

const programHoldsLive = (sparkle: Sparkle): boolean =>
  [sparkle?.views, sparkle?.screens, sparkle?.components].some((roots) => Object.values(roots ?? {}).some(rootHoldsLive));

export class ClearPlaces {
  protected _all = new Map<string, ClearPlace>();

  protected _spots = new Map<ElementNode, ClearSpot[]>();

  protected _looped?: boolean;

  protected _pathsIn = new Map<string, ReadonlyMap<string, readonly ViewTreePath[]>>();

  constructor(
    protected _sparkle: Sparkle | undefined,
    protected _catalog: LayoutCatalog,
  ) {
    if (_sparkle && programHoldsLive(_sparkle)) {
      Object.keys(_sparkle.views ?? {}).forEach((view) => this.collect(view));
    }
  }

  get any(): boolean {
    return this._all.size > 0;
  }

  get looped(): boolean {
    this._looped ??= [...this._all.values()].some((place) => place.looped);
    return this._looped;
  }

  all(): Iterable<ClearPlace> {
    return this._all.values();
  }

  get(key: string): ClearPlace | undefined {
    return this._all.get(key);
  }

  at(node: ElementNode, calls: readonly ElementNode[]): ClearPlace | undefined {
    return this._spots.get(node)?.find((spot) => sameList(spot.calls, calls))?.place;
  }

  atPath({ node, path }: Pick<ViewTreeElement, "node" | "path">): ClearPlace | undefined {
    return this._spots.has(node) ? this.at(node, this.standing("", path).calls) : undefined;
  }

  pathsTo(key: string, views: readonly string[]): ViewTreePath[] {
    const paths: ViewTreePath[] = [];
    for (const path of views.flatMap((view) => this.elementPaths(view).get(key) ?? [])) {
      if (!paths.some((known) => sameList(known, path))) {
        paths.push(path);
      }
    }
    return paths;
  }

  protected elementPaths(view: string): ReadonlyMap<string, readonly ViewTreePath[]> {
    let paths = this._pathsIn.get(view);
    if (!paths) {
      const found = new Map<string, ViewTreePath[]>();
      walkViewTree(this._sparkle, view, ({ node, screen, path, template }) => {
        const root = this.rootOf(view, screen);
        const own = this._catalog.nodePath(node);
        if (!template && root !== undefined && own !== undefined) {
          const key = `${this.standing(root, path).base}${own}`;
          found.set(key, [...(found.get(key) ?? []), path]);
        }
      });
      this._pathsIn.set(view, found);
      paths = found;
    }
    return paths;
  }

  protected collect(view: string): void {
    let owner: TemplatedOwner | undefined;
    walkViewTree(this._sparkle, view, (element) => {
      const { node, template, path } = element;
      if (!template) {
        owner = isTemplated(node)
          ? { node, length: path.length, depth: this.standing("", path).depth, template: -1, order: 0 }
          : undefined;
      } else if (owner && owner.template !== template.index) {
        owner.template = template.index;
        owner.order = 0;
      } else if (owner) {
        owner.order += 1;
      }
      if (clearMarkOf(node) === "live") {
        this.add(view, element, template ? owner : undefined);
      }
    });
  }

  protected add(view: string, element: ViewTreeElement, owner: TemplatedOwner | undefined): void {
    const { node, screen, path, template } = element;
    const root = this.rootOf(view, screen);
    const standing = this.standing(root ?? "", path);
    const found = { view, node, path, calls: standing.calls };
    if (template && owner && !this.leaves(path, owner)) {
      if (isCast(owner.node) && !screen) {
        const cast = viewCasts(this._sparkle, view).indexOf(owner.node);
        const key = `${root}:cast/${cast}/${templateSignature(template.choice)}/${owner.order}`;
        this.note({ ...found, key, kind: "cast", owner: streamKey(view, cast), template: template.choice, from: owner.length });
      }
      return;
    }
    if (isTemplated(node)) {
      if (isStream(node) && !screen && !template) {
        const stream = viewStreams(this._sparkle, view).indexOf(node);
        const at = { key: `${root}:stream/${stream}`, owner: streamKey(view, stream), from: path.length };
        this.note({ ...found, ...at, kind: "stream" });
      }
      return;
    }
    const own = this._catalog.nodePath(node);
    if (root !== undefined && own !== undefined) {
      this.note({ ...found, key: `${standing.base}${own}`, kind: "element", from: 0 });
    }
  }

  protected note(found: {
    view: string;
    node: ElementNode;
    path: ViewTreePath;
    calls: readonly ElementNode[];
    key: string;
    kind: ClearPlaceKind;
    owner?: string;
    template?: ElementNode;
    from: number;
  }): void {
    const { view, node, path, calls, key, kind, owner, template, from } = found;
    const prop = boundValue(node.props["clear"]!);
    const place = this._all.get(key) ?? {
      key,
      kind,
      views: new Set<string>(),
      prop,
      name: nameOf(node),
      ...(owner === undefined ? {} : { owner }),
      ...(template ? { template } : {}),
      limited: limitsLine(node),
      readsScope: readsScope(prop),
      byPass: false,
      looped: false,
      paths: [],
    };
    this._all.set(key, place);
    place.views.add(view);
    if (!place.paths.some((known) => sameList(known.path, path))) {
      place.paths.push({ path, owner: from });
      place.looped ||= path.slice(from).some((step) => step.kind === "loop" && !step.empty);
      place.byPass = place.readsScope && place.looped;
    }
    const spots = this._spots.get(node) ?? [];
    if (!spots.some((spot) => sameList(spot.calls, calls))) {
      this._spots.set(node, [...spots, { place, calls }]);
    }
  }

  protected rootOf(view: string, screen: boolean): string | undefined {
    return this._catalog.rootOf(screen ? `screen:${this._sparkle?.views?.[view]?.screen}` : `layout:${view}`);
  }

  protected leaves(path: ViewTreePath, owner: TemplatedOwner): boolean {
    return path
      .slice(owner.length)
      .some((step, index) => step.kind === "slot" && this.standing("", path.slice(0, owner.length + index + 1)).depth < owner.depth);
  }

  protected standing(root: string, path: ViewTreePath): Standing {
    let at: Standing = { base: root, calls: [], depth: 0 };
    const callers: Standing[] = [];
    for (const step of path) {
      if (step.kind === "call") {
        callers.push(at);
        at = {
          base: callBase(at.base, this._catalog.nodePath(step.node) ?? "", step.component.name),
          calls: [...at.calls, step.node],
          depth: at.depth + 1,
        };
      } else if (step.kind === "slot") {
        at = callers.pop() ?? at;
      }
    }
    return at;
  }
}
