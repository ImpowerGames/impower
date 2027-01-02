import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import type { OpenLayout, UIStateStore } from "../state/UIStateStore";
import { pathKey, samePath, showingName } from "./layoutPaths";
import { ALWAYS_OPEN_LAYOUTS } from "./layoutTree";
import type { ShownClears } from "../utils/ShownClears";
import type { MountedLayouts } from "./MountedLayouts";
import {
  besidePage,
  keysClosedBy,
  nextOpenLayouts,
  openKeys,
  openLayoutsAfter,
  openNames,
  standingLayouts,
} from "./openLayouts";

export interface OpenShowingParts {
  readonly store: Pick<UIStateStore, "recordOpen" | "state">;
  readonly catalog: Pick<LayoutCatalog, "indexedPlace" | "pathsTo" | "rootOf" | "tree">;
  readonly layouts: Pick<MountedLayouts, "named">;
  readonly shownClears: Pick<ShownClears, "beginLine" | "moved" | "settleLine">;
}

export class OpenShowings {
  protected _afterBeat: readonly OpenLayout[] | undefined;

  constructor(protected readonly _parts: OpenShowingParts) {}

  get reached(): readonly OpenLayout[] {
    return this._afterBeat ?? this.open() ?? [];
  }

  reach(layouts: readonly OpenLayout[] | undefined): void {
    this._afterBeat = layouts;
    this._parts.shownClears.beginLine(Boolean(layouts));
  }

  open(): OpenLayout[] | undefined {
    const { store, catalog } = this._parts;
    return standingLayouts(store.state.layout, catalog.tree);
  }

  record(instructions: readonly LayoutInstruction[]): void {
    const { store, catalog, shownClears } = this._parts;
    let open = this.open();
    for (const e of instructions) {
      const next = nextOpenLayouts(open, e, catalog.tree);
      if (next !== open) {
        shownClears.moved(this.rootsIn(open), this.rootsIn(next));
      }
      open = next;
    }
    shownClears.settleLine(this.rootsIn(open));
    store.recordOpen(open);
  }

  rootsIn(open: readonly OpenLayout[] = []): string[] {
    const { catalog } = this._parts;
    return open.flatMap(({ path }) => catalog.tree.showings(path).flatMap(({ root }) => catalog.rootOf(root) ?? []));
  }

  note(instructions: readonly LayoutInstruction[]): void {
    this.record(instructions);
    const open = this._parts.store.state.layout ?? [];
    if (
      this._afterBeat?.length === open.length &&
      this._afterBeat.every(({ path }, index) => samePath(path, open[index]!.path))
    ) {
      this._afterBeat = undefined;
    }
  }

  openLayoutsAfter(instructions: readonly LayoutInstruction[]): readonly OpenLayout[] {
    return [...ALWAYS_OPEN_LAYOUTS.map((name) => ({ path: [name] })), ...(this.layoutsAfter(instructions) ?? [])];
  }

  openedLayoutsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return [...ALWAYS_OPEN_LAYOUTS, ...openNames(this.layoutsAfter(instructions))];
  }

  showingsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return [...ALWAYS_OPEN_LAYOUTS, ...openKeys(this.layoutsAfter(instructions), this._parts.catalog.tree)];
  }

  lineShowingsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return [...ALWAYS_OPEN_LAYOUTS, ...openKeys(besidePage(this.layoutsAfter(instructions)), this._parts.catalog.tree)];
  }

  autoShowingsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return openKeys(this.layoutsAfter(instructions)?.filter(({ auto }) => auto), this._parts.catalog.tree);
  }

  showingsClosedBy(own: readonly LayoutInstruction[], prior: readonly LayoutInstruction[] = []): ReadonlySet<string> {
    const { tree } = this._parts.catalog;
    const moves = own.filter(({ control }) => control !== LayoutVerb.clear);
    if (moves.length === 0) {
      return new Set();
    }
    const named = moves.filter(
      ({ control, name }) => control === LayoutVerb.close && tree.pathsTo(name).some((path) => path.length === 1),
    );
    return new Set([...named.map(({ name }) => name), ...keysClosedBy(this.layoutsAfter(prior), moves, tree)]);
  }

  showingOf(name: string): string {
    const { catalog, layouts } = this._parts;
    const paths = catalog.pathsTo(name);
    const open = paths.length > 1 ? this.showingsAfter([]).find((key) => showingName(key) === name) : undefined;
    return open ?? layouts.named(name)[0]?.key ?? (paths[0] ? pathKey(paths[0]) : name);
  }

  showingAt(layout: string): string {
    return layout.includes("/") ? layout : this.showingOf(layout);
  }

  showingsOf(name: string): string[] {
    const open = this.showingsAfter([]).filter((key) => showingName(key) === name);
    const showings = new Set([...open, ...this._parts.layouts.named(name).map(({ key }) => key)]);
    return showings.size > 0 ? [...showings] : [this.showingOf(name)];
  }

  picturePlace(target: string): string | null | undefined {
    return this._parts.catalog.indexedPlace(target, this.reached, "all");
  }

  protected layoutsAfter(instructions: readonly LayoutInstruction[]): OpenLayout[] | undefined {
    return openLayoutsAfter(this.open(), instructions, this._parts.catalog.tree);
  }
}
