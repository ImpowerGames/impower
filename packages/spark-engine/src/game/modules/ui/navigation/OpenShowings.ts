import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import type { OpenLayout, UIStateStore } from "../state/UIStateStore";
import { pathKey, samePath, showingName } from "./layoutPaths";
import type { MountedLayouts } from "./MountedLayouts";
import {
  besidePage,
  keysClosedBy,
  openKeys,
  openLayoutsAfter,
  openNames,
  screensClosedAfter,
  standingLayouts,
} from "./openLayouts";

export interface OpenShowingParts {
  readonly store: Pick<UIStateStore, "recordOpen" | "state">;
  readonly catalog: Pick<LayoutCatalog, "indexedPlace" | "pathsTo" | "tree">;
  readonly layouts: Pick<MountedLayouts, "named">;
}

export class OpenShowings {
  protected _afterBeat: readonly OpenLayout[] | undefined;

  constructor(protected readonly _parts: OpenShowingParts) {}

  get reached(): readonly OpenLayout[] {
    return this._afterBeat ?? this.open() ?? [];
  }

  reach(layouts: readonly OpenLayout[] | undefined): void {
    this._afterBeat = layouts;
  }

  open(): OpenLayout[] | undefined {
    const { store, catalog } = this._parts;
    return standingLayouts(store.state.layout, catalog.tree);
  }

  record(instructions: readonly LayoutInstruction[]): void {
    this._parts.store.recordOpen(this.layoutsAfter(instructions), this.screensClosedAfter(instructions));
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

  screensClosedAfter(instructions: readonly LayoutInstruction[]): string[] {
    const { store, catalog } = this._parts;
    return screensClosedAfter(store.state.screensClosed, instructions, catalog.tree) ?? [];
  }

  openLayoutsAfter(instructions: readonly LayoutInstruction[]): readonly OpenLayout[] {
    return [{ path: ["main"] }, ...(this.layoutsAfter(instructions) ?? [])];
  }

  openedLayoutsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return ["main", ...openNames(this.layoutsAfter(instructions), this._parts.catalog.tree)];
  }

  showingsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return ["main", ...openKeys(this.layoutsAfter(instructions), this._parts.catalog.tree)];
  }

  lineShowingsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return ["main", ...openKeys(besidePage(this.layoutsAfter(instructions)), this._parts.catalog.tree)];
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
