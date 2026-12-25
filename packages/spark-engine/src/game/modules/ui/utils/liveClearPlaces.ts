import { ownEntry } from "../../../core/utils/ownEntry";
import {
  clearMarkOf,
  isCast,
  isStream,
  isTemplated,
  limitsLine,
  templateSignature,
  writtenName,
  layoutCasts,
  layoutStreams,
  walkLayoutTree,
  type LayoutTreeElement,
  type LayoutTreePath,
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
  layouts: Set<string>;
  prop: PropValue;
  name: string;
  fullName: string;
  owner?: string;
  template?: ElementNode;
  limited: boolean;
  readsScope: boolean;
  byPass: boolean;
  looped: boolean;
  paths: { path: LayoutTreePath; owner: number }[];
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
  [sparkle?.layouts, sparkle?.screens, sparkle?.components].some((roots) => Object.values(roots ?? {}).some(rootHoldsLive));

export class ClearPlaces {
  protected _all = new Map<string, ClearPlace>();

  protected _spots = new Map<ElementNode, ClearSpot[]>();

  protected _looped?: boolean;

  constructor(
    protected _sparkle: Sparkle | undefined,
    protected _catalog: LayoutCatalog,
  ) {
    if (_sparkle && programHoldsLive(_sparkle)) {
      Object.keys(_sparkle.layouts ?? {}).forEach((layout) => this.collect(layout));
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

  atPath({ node, path }: Pick<LayoutTreeElement, "node" | "path">): ClearPlace | undefined {
    return this._spots.has(node) ? this.at(node, this.standing("", path).calls) : undefined;
  }

  protected collect(layout: string): void {
    let owner: TemplatedOwner | undefined;
    walkLayoutTree(this._sparkle, layout, (element) => {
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
        this.add(layout, element, template ? owner : undefined);
      }
    });
  }

  protected add(layout: string, element: LayoutTreeElement, owner: TemplatedOwner | undefined): void {
    const { node, screen, path, template } = element;
    const root = this.rootOf(layout, screen);
    const standing = this.standing(root ?? "", path);
    const found = { layout, node, path, calls: standing.calls };
    if (template && owner && !this.leaves(path, owner)) {
      if (isCast(owner.node) && !screen) {
        const cast = layoutCasts(this._sparkle, layout).indexOf(owner.node);
        const key = `${root}:cast/${cast}/${templateSignature(template.choice)}/${owner.order}`;
        this.note({ ...found, key, kind: "cast", owner: streamKey(layout, cast), template: template.choice, from: owner.length });
      }
      return;
    }
    if (isTemplated(node)) {
      if (isStream(node) && !screen && !template) {
        const stream = layoutStreams(this._sparkle, layout).indexOf(node);
        const at = { key: `${root}:stream/${stream}`, owner: streamKey(layout, stream), from: path.length };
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
    layout: string;
    node: ElementNode;
    path: LayoutTreePath;
    calls: readonly ElementNode[];
    key: string;
    kind: ClearPlaceKind;
    owner?: string;
    template?: ElementNode;
    from: number;
  }): void {
    const { layout, node, path, calls, key, kind, owner, template, from } = found;
    const prop = boundValue(node.props["clear"]!);
    const place = this._all.get(key) ?? {
      key,
      kind,
      layouts: new Set<string>(),
      prop,
      name: writtenName(node),
      fullName: nameOf(node),
      ...(owner === undefined ? {} : { owner }),
      ...(template ? { template } : {}),
      limited: limitsLine(node),
      readsScope: readsScope(prop),
      byPass: false,
      looped: false,
      paths: [],
    };
    this._all.set(key, place);
    place.layouts.add(layout);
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

  protected rootOf(layout: string, screen: boolean): string | undefined {
    return this._catalog.rootOf(screen ? `screen:${ownEntry(this._sparkle?.layouts, layout)?.screen}` : `layout:${layout}`);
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
