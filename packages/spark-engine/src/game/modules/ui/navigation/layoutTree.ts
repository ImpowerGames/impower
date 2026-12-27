import { listedLayouts, MANAGED_LAYOUTS } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { ownEntry } from "../../../core/utils/ownEntry";
import { leafOf, pathKey, pathStartsWith, samePath, topOf, type LayoutPath } from "./layoutPaths";

type Sparkle = SparkProgram["sparkle"];

export { MANAGED_LAYOUTS };

export interface ShownLayout {
  path: string[];
  key: string;
  root: string;
  name: string;
  frame: boolean;
}

interface TreeIndex {
  screens: ReadonlySet<string>;
  lists: ReadonlyMap<string, readonly string[]>;
  joined: ReadonlyMap<string, readonly string[]>;
  parents: ReadonlyMap<string, readonly string[]>;
  paths: Map<string, readonly string[][]>;
  places: Map<string, readonly string[] | undefined>;
}

const NONE: readonly string[] = [];

const indexOf = (sparkle: NonNullable<Sparkle>): TreeIndex => {
  const lists = new Map<string, readonly string[]>();
  const joined = new Map<string, string[]>();
  const parents = new Map<string, string[]>();
  const joins = (name: string, parent: string) => parents.set(name, [...(parents.get(name) ?? []), parent]);
  const all = Object.entries(sparkle.layouts ?? {}).filter(([, layout]) => layout);
  const screens = new Set([...Object.keys(sparkle.screens ?? {}), ...all.flatMap(([, { screen }]) => screen ?? [])]);
  const layouts = all.filter(([name]) => !MANAGED_LAYOUTS.has(name));
  for (const [name, { screen }] of layouts) {
    if (screen) {
      joined.set(screen, [...(joined.get(screen) ?? []), name]);
      joins(name, screen);
    }
  }
  for (const [name, { children }] of layouts) {
    const listed = listedLayouts(name, children, (entry) => Boolean(ownEntry(sparkle.layouts, entry)));
    if (listed.length > 0) {
      lists.set(name, listed);
      listed.filter((entry) => !parents.get(entry)?.includes(name)).forEach((entry) => joins(entry, name));
    }
  }
  return { screens, lists, joined, parents, paths: new Map(), places: new Map() };
};

const EMPTY: TreeIndex = {
  screens: new Set(),
  lists: new Map(),
  joined: new Map(),
  parents: new Map(),
  paths: new Map(),
  places: new Map(),
};

const indexes = new WeakMap<object, TreeIndex>();

export class LayoutTree {
  constructor(protected readonly _sparkle: () => Sparkle) {}

  protected get index(): TreeIndex {
    const sparkle = this._sparkle();
    if (!sparkle) {
      return EMPTY;
    }
    let index = indexes.get(sparkle);
    if (!index) {
      index = indexOf(sparkle);
      indexes.set(sparkle, index);
    }
    return index;
  }

  isScreen(name: string): boolean {
    const { screens, layouts } = this._sparkle() ?? {};
    return Boolean(name && ownEntry(screens, name) && !ownEntry(layouts, name));
  }

  isLayout(name: string): boolean {
    return Boolean(name && ownEntry(this._sparkle()?.layouts, name));
  }

  entriesOf(name: string): readonly string[] {
    const { lists, joined } = this.index;
    return [...new Set([...(lists.get(name) ?? NONE), ...(joined.get(name) ?? NONE)])];
  }

  parentsOf(name: string): readonly string[] {
    return this.index.parents.get(name) ?? NONE;
  }

  pathsTo(name: string): readonly string[][] {
    const { paths } = this.index;
    let found = paths.get(name);
    if (!found) {
      const above = MANAGED_LAYOUTS.has(name) || !this.isLayout(name) ? [] : this.above(name, [name]);
      found = above.length > 0 || !this.isLayout(name) ? above : [[name]];
      paths.set(name, found);
    }
    return found;
  }

  pathTo(name: string): string[] | undefined {
    return MANAGED_LAYOUTS.has(name) ? undefined : this.pathsTo(name)[0];
  }

  placeOf(name: string): string[] {
    const screen = MANAGED_LAYOUTS.has(name) ? ownEntry(this._sparkle()?.layouts, name)?.screen : undefined;
    return screen ? [screen, name] : (this.pathTo(name) ?? [name]);
  }

  defaultPath(name: string): string[] {
    return this.withDefaults([name]);
  }

  withDefaults(path: LayoutPath): string[] {
    const full = [...path];
    const { lists } = this.index;
    for (let next = lists.get(leafOf(full))?.[0]; next && !full.includes(next); next = lists.get(next)?.[0]) {
      full.push(next);
    }
    return full;
  }

  listOf(name: string): readonly string[] {
    return this.index.lists.get(name) ?? NONE;
  }

  within(name: string): string[] {
    const found = new Set([name]);
    for (const at of found) {
      this.listOf(at).forEach((entry) => found.add(entry));
    }
    return [...found];
  }

  placeIn(outer: string, name: string): readonly string[] | undefined {
    const { places } = this.index;
    const key = pathKey([outer, name]);
    if (!places.has(key)) {
      places.set(key, this.firstPlace([outer], name));
    }
    return places.get(key);
  }

  turnedTo(path: LayoutPath, name: string): string[] | undefined {
    if (path.includes(name)) {
      return undefined;
    }
    for (let depth = path.length; depth > 0; depth -= 1) {
      const place = this.placeIn(path[depth - 1]!, name);
      if (place) {
        return [...path.slice(0, depth), ...place.slice(1)];
      }
    }
    return undefined;
  }

  placeUnder(preferred: string, name: string): string[] | undefined {
    const paths = this.pathsTo(name);
    const [first] = paths;
    if (paths.length < 2 || this.index.joined.get(topOf(first!))?.includes(name)) {
      return first;
    }
    const inside = paths.find((path) => path.slice(0, -1).includes(preferred));
    return inside ? [...inside.slice(0, inside.indexOf(preferred)), ...this.placeIn(preferred, name)!] : first;
  }

  inFrame(path: LayoutPath): boolean {
    return path.length > 1 && this.framesLayouts(topOf(path)) && !this.listOf(topOf(path)).includes(path[1]!);
  }

  tradesScreen(name: string, asked: LayoutPath | undefined): boolean {
    const at = asked?.indexOf(name) ?? -1;
    return this.framesLayouts(name) && (at < 0 || (at === 0 && this.inFrame(asked!)));
  }

  unitOf(path: LayoutPath): string[] {
    return path.slice(0, this.inFrame(path) ? 2 : 1);
  }

  unitName(path: LayoutPath): string {
    return leafOf(this.unitOf(path));
  }

  sameUnit(a: LayoutPath, b: LayoutPath): boolean {
    return samePath(this.unitOf(a), this.unitOf(b));
  }

  leadsTo(outer: LayoutPath, path: LayoutPath): boolean {
    return pathStartsWith(path, outer) && this.sameUnit(outer, path);
  }

  showings(path: LayoutPath): ShownLayout[] {
    const framed = this.inFrame(path);
    return path.map((name, index) => {
      const at = path.slice(0, index + 1);
      const frame = framed && index === 0;
      const key = frame ? `screen:${name}` : pathKey(MANAGED_LAYOUTS.has(name) ? [name] : at);
      return { path: at, key, root: frame ? key : `layout:${key}`, name, frame };
    });
  }

  keyOf(path: LayoutPath): string {
    return this.showings(path)[path.length - 1]!.key;
  }

  keysOf(path: LayoutPath): string[] {
    return this.showings(path).flatMap(({ key, frame }) => (frame ? [] : [key]));
  }

  shownWith(name: string): string[] {
    const shown = this.pathsTo(name).flatMap((path) => this.showings(this.withDefaults(path)));
    return [...new Set([name, ...shown.flatMap((layout) => (layout.frame ? [] : [layout.name]))])];
  }

  opened(name: string, to: readonly string[] | undefined): string[] | undefined {
    const [first, ...rest] = to ?? [];
    if (first === undefined) {
      return this.pathTo(name);
    }
    const asked = [...(this.pathsTo(first).find((path) => path.at(-2) === name) ?? this.pathTo(first) ?? [])];
    for (const next of rest) {
      if (asked.length === 0 || asked.includes(next) || !this.listOf(leafOf(asked)).includes(next)) {
        break;
      }
      asked.push(next);
    }
    return asked.length > 0 ? asked : undefined;
  }

  standing(path: LayoutPath): string[] | undefined {
    const leaf = leafOf(path);
    if (MANAGED_LAYOUTS.has(leaf)) {
      return this.isLayout(leaf) ? this.placeOf(leaf) : undefined;
    }
    const framed = this.inFrame(path);
    if (!this.pathsTo(topOf(path)).some((known) => known.length === 1) && !framed) {
      return this.leafPath(path);
    }
    const kept = path.slice(0, 1);
    for (const next of path.slice(1)) {
      const beside = framed && kept.length === 1 ? this.index.joined.get(topOf(path)) : this.listOf(leafOf(kept));
      if (!beside?.includes(next)) {
        break;
      }
      kept.push(next);
    }
    if (kept.length === 1 && path.length > 1 && (framed || !this.isLayout(topOf(path)))) {
      return this.leafPath(path);
    }
    const full = this.withDefaults(kept);
    return samePath(full, path) ? [...path] : full;
  }

  protected firstPlace(path: LayoutPath, name: string): string[] | undefined {
    for (const entry of this.listOf(leafOf(path))) {
      const at = [...path, entry];
      const place = entry === name ? at : path.includes(entry) ? undefined : this.firstPlace(at, name);
      if (place) {
        return place;
      }
    }
    return undefined;
  }

  protected framesLayouts(name: string): boolean {
    return this.index.screens.has(name);
  }

  protected leafPath(path: LayoutPath): string[] | undefined {
    const known = this.pathTo(leafOf(path));
    return known && this.withDefaults(known);
  }

  protected above(name: string, below: readonly string[]): string[][] {
    return this.parentsOf(name).flatMap((parent) => {
      if (below.includes(parent)) {
        return [];
      }
      const top = this.inFrame([parent, name]) || this.parentsOf(parent).length === 0;
      const higher = top ? [[parent]] : this.above(parent, [parent, ...below]);
      return higher.map((path) => [...path, name]);
    });
  }
}

export const layoutTreeOf = (sparkle: () => Sparkle): LayoutTree => new LayoutTree(sparkle);
