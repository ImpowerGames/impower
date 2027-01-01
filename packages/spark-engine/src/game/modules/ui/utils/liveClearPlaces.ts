import {
  clearMarkOf,
  isCast,
  isStream,
  isTemplated,
  limitsLine,
  lineName,
  templateSignature,
  layoutCasts,
  layoutStreams,
  walkLayoutTree,
  type LayoutTreeElement,
  type LayoutTreePath,
} from "@impower/sparkdown/src/compiler/syntax";
import type { BodyNode, ElementNode, PropValue, SparkProgram, StreamNode } from "@impower/sparkdown/src/compiler/types";
import { callBase, type LayoutCatalog } from "../inspect/LayoutCatalog";
import { MANAGED_LAYOUTS } from "../navigation/layoutTree";
import { bodyChildLists } from "./bodyChildren";
import { streamKey } from "./streamTemplate";

type Sparkle = SparkProgram["sparkle"];

export type ClearPlaceKind = "element" | "stream" | "cast";

export interface ClearPlace {
  key: string;
  everyDrawing?: string;
  reported: string;
  kind: ClearPlaceKind;
  layouts: Set<string>;
  prop: PropValue;
  name: string;
  owner?: string;
  limited: boolean;
  readsScope: boolean;
  byPass: boolean;
  looped: boolean;
  paths: { path: LayoutTreePath; owner: number }[];
}

interface ClearSpot {
  place: ClearPlace;
  root: string;
  calls: readonly ElementNode[];
}

interface Showing {
  name: string;
  key: string;
  root: string | undefined;
}

const sitsIn = (root: string, base: string): boolean => base === root || base.startsWith(`${root}/`);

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


const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index]);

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
  [sparkle?.layouts, sparkle?.components].some((roots) => Object.values(roots ?? {}).some(rootHoldsLive));

export class ClearPlaces {
  protected _all = new Map<string, ClearPlace>();

  protected _spots = new Map<ElementNode, ClearSpot[]>();

  protected _looped?: boolean;

  protected _drawnAgain?: readonly string[];

  constructor(
    protected _sparkle: Sparkle | undefined,
    protected _catalog: LayoutCatalog,
  ) {
    if (_sparkle && programHoldsLive(_sparkle)) {
      const { tree } = _catalog;
      Object.keys(_sparkle.layouts ?? {})
        .flatMap((name) => (MANAGED_LAYOUTS.has(name) ? [tree.placeOf(name)] : tree.pathsTo(name)))
        .forEach((path) => {
          const { name, key, root } = tree.showings(path).at(-1)!;
          this.collect({ name, key, root: _catalog.rootOf(root) });
        });
    }
  }

  get any(): boolean {
    return this._all.size > 0;
  }

  get looped(): boolean {
    this._looped ??= [...this._all.values()].some((place) => place.looped);
    return this._looped;
  }

  get drawnAgain(): readonly string[] {
    const all = [...this._all.values()];
    this._drawnAgain ??= all
      .filter(
        (place) =>
          place.kind === "cast" &&
          place.readsScope &&
          (all.some((other) => other !== place && other.everyDrawing === place.everyDrawing) ||
            place.paths.some(({ path, owner }) => path.slice(0, owner).some((step) => step.kind === "loop" && !step.empty))),
      )
      .map(({ key }) => key);
    return this._drawnAgain;
  }

  all(): Iterable<ClearPlace> {
    return this._all.values();
  }

  get(key: string): ClearPlace | undefined {
    return this._all.get(key);
  }

  at(node: ElementNode, calls: readonly ElementNode[], base: string): ClearPlace | undefined {
    return this._spots.get(node)?.find((spot) => sitsIn(spot.root, base) && sameList(spot.calls, calls))?.place;
  }

  atPath({ node, path }: Pick<LayoutTreeElement, "node" | "path">, showing: string): ClearPlace | undefined {
    const spots = this._spots.get(node);
    if (!spots) {
      return undefined;
    }
    const { calls } = this.standing("", path);
    return spots.find((spot) => spot.place.layouts.has(showing) && sameList(spot.calls, calls))?.place;
  }

  protected collect(showing: Showing): void {
    let owner: TemplatedOwner | undefined;
    walkLayoutTree(this._sparkle, showing.name, (element) => {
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
        this.add(showing, element, template ? owner : undefined);
      }
    });
  }

  protected add(showing: Showing, element: LayoutTreeElement, owner: TemplatedOwner | undefined): void {
    const { node, path, template } = element;
    const { name: layout, key: at, root } = showing;
    const standing = this.standing(root ?? "", path);
    const found = { showing, root: root ?? "", node, around: element.around, path, calls: standing.calls };
    if (template && owner) {
      if (isCast(owner.node)) {
        const cast = layoutCasts(this._sparkle, layout).indexOf(owner.node);
        const leaves = this.leaves(path, owner);
        const from = leaves ? `${standing.base.slice(root?.length)}${this._catalog.nodePath(node) ?? ""}` : "";
        const everyDrawing = `${root}:cast/${cast}/${templateSignature(template.choice)}/${owner.order}${from}`;
        const drawnBy =
          leaves || !readsScope(boundValue(node.props["clear"]!))
            ? ""
            : this.standing("", path.slice(0, owner.length)).base;
        const key = drawnBy === "" ? everyDrawing : `${everyDrawing}@${drawnBy}`;
        this.note({ ...found, key, everyDrawing, kind: "cast", owner: streamKey(at, cast), from: owner.length });
      }
      return;
    }
    if (isTemplated(node)) {
      if (isStream(node) && !template) {
        const stream = layoutStreams(this._sparkle, layout).indexOf(node);
        const key = `${root}:stream/${stream}`;
        this.note({ ...found, key, kind: "stream", owner: streamKey(at, stream), from: path.length });
      }
      return;
    }
    const own = this._catalog.nodePath(node);
    if (root !== undefined && own !== undefined) {
      this.note({ ...found, key: `${standing.base}${own}`, kind: "element", from: 0 });
    }
  }

  protected note(found: {
    showing: Showing;
    root: string;
    node: ElementNode;
    around: string;
    path: LayoutTreePath;
    calls: readonly ElementNode[];
    key: string;
    everyDrawing?: string;
    kind: ClearPlaceKind;
    owner?: string;
    from: number;
  }): void {
    const { showing, root, node, around, path, calls, key, everyDrawing, kind, owner, from } = found;
    const name = lineName(node, around);
    if (!name) {
      return;
    }
    const prop = boundValue(node.props["clear"]!);
    const reported = everyDrawing ?? key;
    const place = this._all.get(key) ?? {
      key,
      ...(everyDrawing === undefined ? {} : { everyDrawing }),
      reported: root === showing.root ? `${showing.name}${reported.slice(root.length)}` : reported,
      kind,
      layouts: new Set<string>(),
      prop,
      name,
      ...(owner === undefined ? {} : { owner }),
      limited: limitsLine(node),
      readsScope: readsScope(prop),
      byPass: false,
      looped: false,
      paths: [],
    };
    this._all.set(key, place);
    place.layouts.add(showing.key);
    if (!place.paths.some((known) => sameList(known.path, path))) {
      place.paths.push({ path, owner: from });
      const loopsFrom = kind === "cast" && place.readsScope ? 0 : from;
      place.looped ||= path.slice(loopsFrom).some((step) => step.kind === "loop" && !step.empty);
      place.byPass = place.readsScope && place.looped;
    }
    const spots = this._spots.get(node) ?? [];
    if (!spots.some((spot) => spot.root === root && sameList(spot.calls, calls))) {
      this._spots.set(node, [...spots, { place, root, calls }]);
    }
  }

  protected leaves(path: LayoutTreePath, owner: TemplatedOwner): boolean {
    return path
      .slice(owner.length)
      .some((step, index) => step.kind === "slot" && this.standing("", path.slice(0, owner.length + index + 1)).depth < owner.depth);
  }

  protected standing(root: string, path: LayoutTreePath): Standing {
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
