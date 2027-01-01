import { ownEntry } from "../../../core/utils/ownEntry";
import { hashText } from "@impower/sparkdown/src/morph/hash";
import {
  callsAlong,
  CONTENT_TAGS,
  CUTSCENE_LAYOUT,
  holdsElement,
  isContent,
  isEmptyContent,
  isTemplated,
  limitsLine,
  clearMarkOf,
  componentBody,
  kindWithin,
  lineName,
  matchesSelector,
  walkLayoutTree,
  writtenKind,
} from "@impower/sparkdown/src/compiler/syntax";
import type { BodyNode, ComponentNode, ElementNode, SlotNode, SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { readSparkleSelector, SHOWING_STATE } from "../../../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { pathKey } from "../navigation/layoutPaths";
import { ALWAYS_OPEN_LAYOUTS, layoutTreeOf, MANAGED_LAYOUTS } from "../navigation/layoutTree";
import type { OpenLayout } from "../state/UIStateStore";
import { isPagePlace } from "../types/PageState";
import { bodyChildLists } from "../utils/bodyChildren";
import { FontReferences, LayoutFontSources, type FontTable } from "./layoutFonts";

export interface LayoutCatalogContext {
  readonly layout?: Record<string, any>;
  readonly style?: Record<string, any>;
  readonly font?: FontTable;
}

export interface LayoutCatalogPort {
  sparkle(): SparkProgram["sparkle"];
  context(): LayoutCatalogContext | undefined;
}

const ALWAYS_OPEN_ROOTS = ALWAYS_OPEN_LAYOUTS.map((name) => `layout:${name}`);

export type ContentKind = "text" | "image";

export type NamesRead = "line" | "all";

export interface ElementPlace {
  name?: string;
  written?: string;
  path?: string;
  pass?: string;
  certain: boolean;
  lists?: true;
  children: ElementPlace[];
}

export const placeName = (node: ElementNode, around: string): string =>
  isContent(node) ? lineName(node, around) : [node.tag, ...node.classes].join(" ");

export const slotPlace = (slot: SlotNode): ElementPlace => ({
  certain: true,
  ...(slot.entries?.length ? { lists: true } : {}),
  children: [],
});

interface Placement {
  calls: readonly ElementNode[];
  outside: boolean;
  arounds: Set<string>;
}

interface Inside {
  layout: string;
  around: string;
}

interface ShownRoot {
  root: string;
  inside: Map<string, ShownRoot>;
}

export type PlacesIn = (
  nodes: readonly BodyNode[] | undefined,
  root: string | undefined,
  layout: string,
) => ElementPlace[];

const CONTENT_OF: Record<ContentKind, readonly string[]> = { text: ["text", "stroke"], image: ["image", "mask"] };

const ownsContent = (
  kind: ContentKind,
  nodes: readonly BodyNode[] | undefined,
  components: Record<string, ComponentNode>,
): boolean =>
  (nodes ?? []).some((node) => {
    if (node.kind === "slot") {
      return true;
    }
    if (node.kind !== "element") {
      return bodyChildLists(node).some(([, children]) => ownsContent(kind, children, components));
    }
    if (ownEntry(components, node.tag)) {
      return true;
    }
    return (
      [node.tag, ...node.classes].some((name) => CONTENT_OF[kind].includes(name)) &&
      (!!node.content?.length || !!node.params?.length || node.children.length > 0)
    );
  });

const holdsVideo = (node: BodyNode, layout: string): boolean =>
  layout === CUTSCENE_LAYOUT && node.kind === "element" && node.tag === "image";

const sameCalls = (a: readonly ElementNode[], b: readonly ElementNode[]): boolean =>
  a.length === b.length && a.every((call, index) => call === b[index]);

const isStruct = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function nodeShape(
  node: BodyNode,
  components: Readonly<Record<string, ComponentNode | undefined>>,
  calls: readonly string[],
): unknown {
  if (node.kind === "element" && isTemplated(node)) {
    return [node.kind, node.tag, node.classes];
  }
  const kind = node.kind === "element" ? writtenKind(node) : undefined;
  const head =
    node.kind === "element"
      ? [node.tag, node.classes, clearMarkOf(node), ...(kind ? [kind] : [])]
      : ["name" in node ? (node.name ?? null) : null];
  const lists = bodyChildLists(node).map(([suffix, children]) => [
    suffix,
    (children ?? []).map((child) => nodeShape(child, components, calls)),
  ]);
  const comp = node.kind === "element" ? ownEntry(components, node.tag) : undefined;
  const body =
    comp && !calls.includes(comp.name)
      ? comp.children.map((child) => nodeShape(child, components, [...calls, comp.name]))
      : null;
  return [node.kind, ...head, lists, body];
}

export function callBase(base: string, path: string, component: string): string {
  return `${base}${path}>${component}`;
}

function bodyShape(
  nodes: readonly BodyNode[] | undefined,
  components: Readonly<Record<string, ComponentNode | undefined>>,
): string {
  return JSON.stringify((nodes ?? []).map((node) => nodeShape(node, components, [])));
}

const keysByWord = (keys: Iterable<string>): Map<string, string[]> => {
  const index = new Map<string, string[]>();
  for (const key of keys) {
    for (const word of new Set(key.split(" "))) {
      let list = index.get(word);
      if (!list) {
        list = [];
        index.set(word, list);
      }
      list.push(key);
    }
  }
  return index;
};

const keysCovering = (index: ReadonlyMap<string, readonly string[]>, target: string): string[] => {
  const words = target.split(" ");
  let fewest: readonly string[] | undefined;
  for (const word of words) {
    const keys = index.get(word) ?? [];
    if (!fewest || keys.length < fewest.length) {
      fewest = keys;
    }
  }
  return (fewest ?? []).filter(
    (key) => key === target || words.every((w) => key.split(" ").includes(w)),
  );
};

interface WatchedConditions {
  showing: ReadonlySet<string>;
  line: ReadonlySet<string>;
}

const watchedConditions = (styles: Record<string, unknown> | undefined): WatchedConditions => {
  const showing = new Set<string>();
  const line = new Set<string>();
  const read = (key: string, afterCombinator: boolean) => {
    const reading = readSparkleSelector(key, { afterCombinator });
    for (const { state, name } of reading.gameWideStates) {
      if (state === SHOWING_STATE) {
        showing.add(name);
      } else {
        line.add(state);
      }
    }
    return reading;
  };
  const scan = (block: Record<string, unknown>, afterCombinator: boolean) => {
    for (const [key, inner] of Object.entries(block)) {
      if (key.startsWith("$") || !isStruct(inner) || "$name" in inner) {
        continue;
      }
      const reading = read(key, afterCombinator);
      if (!reading.refused) {
        scan(inner, reading.afterCombinator);
      }
    }
  };
  for (const [name, style] of Object.entries(styles ?? {})) {
    read(name, false);
    if (isStruct(style)) {
      scan(style, false);
    }
  }
  return { showing, line };
};

export class LayoutCatalog {
  protected _contentSlots = new Set<string>();

  protected _clearOnContinue = new Set<string>();

  protected _mayClear = new Set<string>();

  protected _slotPaths = new Set<string>();

  protected _ownPaths: Record<ContentKind, Set<string>> = { text: new Set(), image: new Set() };

  protected _clearPaths = new Map<string, string[]>();

  protected _unmarkedKeys = new Set<string>();

  protected readonly _nodePaths = new WeakMap<object, string>();

  protected _roots = new Map<string, string>();

  protected _placements = new Map<string, ReadonlyMap<ElementNode, readonly Placement[]>>();

  protected _showingStyles?: unknown;

  protected _showingWatched: ReadonlySet<string> = new Set();

  protected _lineWatched: ReadonlySet<string> = new Set();

  protected _markedPathsOf = new Map<string, readonly string[]>();

  protected _fullyMarkedOf = new Map<string, boolean>();

  protected _allMarkedPaths: ReadonlySet<string> | undefined;

  protected _clearKeysByWord: Map<string, string[]> | undefined;

  protected _unmarkedKeysByWord: Map<string, string[]> | undefined;

  protected _placeTrees: ReadonlyMap<string, readonly ElementPlace[]> | undefined;

  protected _placesOf = new Map<string, ReadonlyMap<string, readonly string[]>>();

  readonly tree = layoutTreeOf(() => this.sparkle);

  constructor(protected readonly _port: LayoutCatalogPort) {}

  protected get sparkle(): SparkProgram["sparkle"] {
    return this._port.sparkle();
  }

  protected get context(): LayoutCatalogContext | undefined {
    return this._port.context();
  }

  get contentSlots(): ReadonlySet<string> {
    return this._contentSlots;
  }

  get transientTargets(): ReadonlySet<string> {
    return this._clearOnContinue;
  }

  get ownPaths(): Readonly<Record<ContentKind, ReadonlySet<string>>> {
    return this._ownPaths;
  }

  parentsOf(name: string): readonly string[] {
    return this.tree.parentsOf(name);
  }

  pathsTo(name: string): readonly string[][] {
    return this.tree.pathsTo(name);
  }

  defaultPath(name: string): string[] {
    return this.tree.defaultPath(name);
  }

  rootOf(place: string): string | undefined {
    return this._roots.get(place);
  }

  nodePath(node: object): string | undefined {
    return this._nodePaths.get(node);
  }

  pathAt(place: string, node: ElementNode, calls: readonly ElementNode[]): string | undefined {
    const components = this.sparkle?.components ?? {};
    const root = this.rootOf(place);
    const path = this.nodePath(node);
    if (root === undefined || path === undefined) {
      return undefined;
    }
    const base = calls.reduce((at, call) => callBase(at, this.nodePath(call) ?? "", ownEntry(components, call.tag)?.name ?? call.tag), root);
    return `${base}${path}`;
  }

  isSlotPath(path: string): boolean {
    return this._slotPaths.has(path);
  }

  isMarked(path: string): boolean {
    this._allMarkedPaths ??= new Set([...this._clearPaths.values()].flat());
    return this._allMarkedPaths.has(path);
  }

  rebuild(): void {
    this._contentSlots = new Set();
    for (const structName of Object.keys(this.context?.layout || {})) {
      if (structName && !structName.startsWith("$")) {
        const layout = this.context?.layout?.[structName];
        if (layout) {
          this.initLayout(layout);
        }
      }
    }
    this._clearOnContinue = new Set();
    this._mayClear = new Set();
    this._clearPaths = new Map();
    this._unmarkedKeys = new Set();
    this._markedPathsOf = new Map();
    this._fullyMarkedOf = new Map();
    this._clearKeysByWord = undefined;
    this._unmarkedKeysByWord = undefined;
    this._allMarkedPaths = undefined;
    this._slotPaths = new Set();
    this._ownPaths = { text: new Set(), image: new Set() };
    this._roots = new Map();
    this._placements = new Map();
    const sparkle = this.sparkle;
    const components = sparkle?.components ?? {};
    this._placesOf = new Map();
    this._placeTrees = undefined;
    const collect = (places: readonly string[], nodes: readonly BodyNode[] | undefined, layout: string) => {
      const shape = hashText(bodyShape(nodes, components));
      for (const place of places) {
        const root = `${place}@${shape}`;
        this._roots.set(place, root);
        this.collectMarks(nodes, root, "", [], layout);
      }
    };
    for (const [name, layout] of Object.entries(sparkle?.layouts ?? {})) {
      if (layout) {
        collect(this.rootsOf(name), layout.children, name);
      }
    }
  }

  protected placementOf(node: ElementNode, layout: string, calls: readonly ElementNode[]): Placement | undefined {
    let placements = this._placements.get(layout);
    if (!placements) {
      const found = new Map<ElementNode, Placement[]>();
      walkLayoutTree(this.sparkle, layout, ({ node: element, path, around, template }) => {
        const known = found.get(element) ?? [];
        found.set(element, known);
        const along = callsAlong(path);
        let placement = known.find((other) => sameCalls(other.calls, along));
        if (!placement) {
          placement = { calls: along, outside: false, arounds: new Set() };
          known.push(placement);
        }
        placement.outside ||= !template;
        placement.arounds.add(around);
      });
      placements = found;
      this._placements.set(layout, placements);
    }
    return placements.get(node)?.find((placement) => sameCalls(placement.calls, calls));
  }

  protected rootsOf(name: string): string[] {
    return this.pathsTo(name).map((path) => `layout:${pathKey(path)}`);
  }

  protected collectMarks(
    nodes: readonly BodyNode[] | undefined,
    base: string,
    path: string,
    calls: readonly ElementNode[],
    around: string,
  ): void {
    const components = this.sparkle?.components ?? {};
    (nodes ?? []).forEach((node, index) => {
      const here = `${path}/${index}`;
      if (node.kind === "element") {
        if (isTemplated(node)) {
          return;
        }
        this._nodePaths.set(node, here);
        const comp = ownEntry(components, node.tag);
        if (comp) {
          if (!calls.some(({ tag }) => tag === node.tag)) {
            this.collectMarks(
              componentBody(comp, node),
              callBase(base, here, comp.name),
              "",
              [...calls, node],
              around,
            );
          }
        } else {
          const name = lineName(node, around);
          const outside = this.placementOf(node, around, calls)?.outside;
          if (node.children.some((child) => isEmptyContent(child) && !holdsVideo(child, around))) {
            this._slotPaths.add(`${base}${here}`);
            if (isContent(node) && outside) {
              this._contentSlots.add(name);
            }
          }
          for (const kind of ["text", "image"] as const) {
            if (ownsContent(kind, node.children, components)) {
              this._ownPaths[kind].add(`${base}${here}`);
            }
          }
          const mark = name ? clearMarkOf(node) : undefined;
          if (mark === true && outside !== false) {
            this._clearPaths.set(name, [...(this._clearPaths.get(name) ?? []), `${base}${here}`]);
          }
          if (outside && mark) {
            this._mayClear.add(name);
          }
          if (outside && mark === true) {
            this._clearOnContinue.add(name);
          } else if (outside && mark === false && !limitsLine(node)) {
            this._unmarkedKeys.add(name);
          }
        }
      }
      for (const [suffix, children] of bodyChildLists(node)) {
        this.collectMarks(children, base, `${here}${suffix}`, calls, around);
      }
    });
  }

  protected elementPlaces(
    nodes: readonly BodyNode[] | undefined,
    base: string | undefined,
    path: string,
    calls: readonly ElementNode[],
    certain: boolean,
    at: Inside,
  ): ElementPlace[] {
    const components = this.sparkle?.components ?? {};
    return (nodes ?? []).flatMap((node, index): ElementPlace[] => {
      const here = `${path}/${index}`;
      const inside = (known: boolean) =>
        bodyChildLists(node).flatMap(([suffix, children]) =>
          this.elementPlaces(children, base, `${here}${suffix}`, calls, known, { ...at, around: kindWithin(node, at.around) }),
        );
      if (node.kind === "slot") {
        return calls.length === 0 ? [{ ...slotPlace(node), certain }] : [];
      }
      if (node.kind !== "element") {
        return inside(false);
      }
      if (isTemplated(node)) {
        return this.elementPlaces(node.templates, undefined, "", calls, false, at);
      }
      const comp = ownEntry(components, node.tag);
      if (comp) {
        const fills = inside(false);
        return calls.some(({ tag }) => tag === node.tag)
          ? fills
          : [
              ...this.elementPlaces(
                componentBody(comp, node),
                base === undefined ? undefined : callBase(base, here, comp.name),
                "",
                [...calls, node],
                certain && fills.length === 0,
                at,
              ),
              ...fills,
            ];
      }
      const placement = this.placementOf(node, at.layout, calls);
      const around = !placement || placement.arounds.has(at.around) ? at.around : [...placement.arounds][0]!;
      const page = isPagePlace(at.layout, placeName(node, around));
      return [
        {
          name: page ? "" : placeName(node, around),
          written: page ? "" : lineName(node, around),
          ...(base === undefined || placement?.outside === false ? {} : { path: `${base}${here}` }),
          certain,
          children: inside(certain),
        },
      ];
    });
  }

  protected initLayout(layout: Record<string, unknown>): void {
    for (const [key, value] of Object.entries(layout)) {
      if (key.startsWith("$") || !isStruct(value) || ["stream", "cast"].includes(key.split(" ")[0]!)) {
        continue;
      }
      if (
        Object.entries(value).some(
          ([child, content]) =>
            !child.startsWith("$") &&
            child.split(" ").some((word) => CONTENT_TAGS.has(word)) &&
            isStruct(content) &&
            Object.keys(content).every((k) => k.startsWith("$")),
        )
      ) {
        this._contentSlots.add(key);
      }
      this.initLayout(value);
    }
  }

  showingWatched(): ReadonlySet<string> {
    const styles = this.context?.style;
    if (styles !== this._showingStyles) {
      this._showingStyles = styles;
      const { showing, line } = watchedConditions(styles);
      this._showingWatched = showing;
      this._lineWatched = line;
    }
    return this._showingWatched;
  }

  lineWatched(): ReadonlySet<string> {
    this.showingWatched();
    return this._lineWatched;
  }

  layoutRootLineName(layoutName: string): string {
    return this._mayClear.has(layoutName) || this.layoutHolds(layoutName, [layoutName]) ? "" : layoutName;
  }

  layoutHolds(
    layoutName: string,
    elements: readonly string[],
    outsideCasts = false,
  ): boolean {
    return holdsElement(this.sparkle, layoutName, new Set(elements), outsideCasts);
  }

  protected placeTrees(): ReadonlyMap<string, readonly ElementPlace[]> {
    this._placeTrees ??= this.treesOf((nodes, root, layout) => this.elementPlaces(nodes, root, "", [], true, { layout, around: layout }));
    return this._placeTrees;
  }

  protected treesOf(placesIn: PlacesIn, wanted?: ReadonlySet<string>): Map<string, readonly ElementPlace[]> {
    const sparkle = this.sparkle;
    const trees = new Map<string, readonly ElementPlace[]>();
    const add = (roots: readonly string[], layout: string, nodes: readonly BodyNode[] | undefined) => {
      const name = this.layoutRootLineName(layout);
      for (const root of roots) {
        if (!wanted || wanted.has(root)) {
          trees.set(root, [{ name, certain: true, children: placesIn(nodes, this._roots.get(root), layout) }]);
        }
      }
    };
    for (const [name, layout] of Object.entries(sparkle?.layouts ?? {})) {
      if (layout && (ALWAYS_OPEN_LAYOUTS.includes(name) || !MANAGED_LAYOUTS.has(name))) {
        add(this.rootsOf(name), name, layout.children);
      }
    }
    return trees;
  }

  protected placesNamed(
    name: string,
    places: readonly ElementPlace[],
    names: NamesRead,
    found: ElementPlace[] = [],
  ): ElementPlace[] {
    const matches = ({ name: own, written = own }: ElementPlace) =>
      [written, ...(names === "all" ? [own] : [])].some((words) => words !== undefined && matchesSelector(words, name));
    found.push(...places.filter(matches));
    for (const place of places) {
      this.placesNamed(name, place.children, names, found);
    }
    return found;
  }

  contentPlaces(target: string, names: NamesRead): ReadonlyMap<string, readonly string[]> {
    const name = target.split("#")[0]!;
    const key = `${names}|${name}`;
    let places = this._placesOf.get(key);
    if (!places) {
      const found = new Map<string, readonly string[]>();
      for (const [root, tree] of this.placeTrees()) {
        const named = this.placesNamed(name, tree, names);
        if (named.length > 0) {
          found.set(
            root,
            named.flatMap(({ path }) => path ?? []),
          );
        }
      }
      places = found;
      this._placesOf.set(key, places);
    }
    return places;
  }

  protected openPlaces(layouts: readonly OpenLayout[], trees: ReadonlyMap<string, readonly ElementPlace[]>): ElementPlace[] {
    return this.shownRoots(layouts).flatMap((shown) => this.shownPlaces(shown, trees));
  }

  protected shownRoots(layouts: readonly OpenLayout[]): ShownRoot[] {
    const tops = new Map<string, ShownRoot>(ALWAYS_OPEN_ROOTS.map((root) => [root, { root, inside: new Map() }]));
    for (const { path } of layouts) {
      let inside = tops;
      for (const { root } of this.tree.showings(path).filter(({ name }) => this.tree.isLayout(name))) {
        const shown: ShownRoot = inside.get(root) ?? { root, inside: new Map() };
        inside.set(root, shown);
        inside = shown.inside;
      }
    }
    return [...tops.values()];
  }

  protected shownPlaces({ root, inside }: ShownRoot, trees: ReadonlyMap<string, readonly ElementPlace[]>): readonly ElementPlace[] {
    const tree = trees.get(root) ?? [];
    const hosted = [...inside.values()].flatMap((shown) => this.shownPlaces(shown, trees));
    if (hosted.length === 0) {
      return tree;
    }
    let placed = false;
    const fill = (places: readonly ElementPlace[]): ElementPlace[] =>
      places.flatMap((place) => {
        if (place.name !== undefined) {
          return [{ ...place, children: fill(place.children) }];
        }
        if (placed || !place.lists) {
          return [];
        }
        placed = true;
        return hosted.map((layout) => (place.certain ? layout : { ...layout, certain: false }));
      });
    const filled = fill(tree);
    return placed ? filled : filled.map((root) => ({ ...root, children: [...root.children, ...hosted] }));
  }

  indexedPlace(
    target: string,
    layouts: readonly OpenLayout[],
    names: NamesRead = "line",
  ): string | null | undefined {
    const { places, certain } = this.numberedPlaces(target, this.openPlaces(layouts, this.placeTrees()), names);
    if (!certain) {
      return undefined;
    }
    const place = places[Number(target.split("#")[1])];
    return place ? place.path : null;
  }

  drawnPlaces(target: string, layouts: readonly OpenLayout[], placesIn: PlacesIn): ElementPlace[] {
    const open = layouts.flatMap(({ path }) => this.tree.showings(path).map(({ root }) => root));
    const trees = this.treesOf(placesIn, new Set([...ALWAYS_OPEN_ROOTS, ...open]));
    return this.numberedPlaces(target, this.openPlaces(layouts, trees), "all").places;
  }

  protected numberedPlaces(
    target: string,
    open: readonly ElementPlace[],
    names: NamesRead,
  ): { places: ElementPlace[]; certain: boolean } {
    const name = target.split("#")[0]!;
    const matches = this.placesNamed(name, open, names);
    const named = matches.filter((place) => place.name === name || place.written === name);
    return {
      places:
        named.length > 0
          ? named
          : matches.filter((place) => !place.name?.split(" ").some((word) => CONTENT_TAGS.has(word))),
      certain: matches.every(({ certain }) => certain),
    };
  }

  markedPaths(target: string): readonly string[] {
    let paths = this._markedPathsOf.get(target);
    if (!paths) {
      this._clearKeysByWord ??= keysByWord(this._clearPaths.keys());
      paths = keysCovering(this._clearKeysByWord, target).flatMap(
        (key) => this._clearPaths.get(key)!,
      );
      this._markedPathsOf.set(target, paths);
    }
    return paths;
  }

  fullyMarked(target: string): boolean {
    let fully = this._fullyMarkedOf.get(target);
    if (fully === undefined) {
      this._unmarkedKeysByWord ??= keysByWord(this._unmarkedKeys);
      fully = keysCovering(this._unmarkedKeysByWord, target).length === 0;
      this._fullyMarkedOf.set(target, fully);
    }
    return fully;
  }

  fontNames(layoutName: string): string[] {
    const fonts = this.context?.font;
    if (!fonts || !Object.keys(fonts).some((name) => !name.startsWith("$"))) {
      return [];
    }
    const sparkle = this.sparkle;
    const layout = ownEntry(sparkle?.layouts, layoutName);
    const sources = new LayoutFontSources(sparkle?.components ?? {});
    const always = ALWAYS_OPEN_LAYOUTS.includes(layoutName) ? layoutName : "main";
    for (const name of ["layouts", always, layoutName]) {
      sources.names.add(name);
    }
    sources.visit(layout?.children);
    const references = new FontReferences(fonts);
    const styles = this.context?.style ?? {};
    for (const name of sources.names) {
      const style = ownEntry(styles, name);
      if (style) {
        references.scan(style);
      }
    }
    for (const [key, value] of sources.props) {
      references.scan(value, key);
    }
    return references.names();
  }
}
