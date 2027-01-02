import type { ImageInstruction } from "../../../core/types/Instruction";
import { setOwnEntry } from "../../../core/utils/ownEntry";
import type { ContentKind, LayoutCatalog } from "../inspect/LayoutCatalog";
import type { ClearShownBy, UIState } from "../state/UIStateStore";
import type { LiveClears } from "./liveClears";

export interface ShownClearReads {
  state(): UIState;
  catalog(): Pick<LayoutCatalog, "contentPlaces" | "isMarked" | "markedIn">;
  clears(): Pick<LiveClears, "drawnEntry" | "passKeys" | "paths">;
  picturePlace(target: string): string | null | undefined;
  openRoots(): readonly string[];
  watched(): boolean;
}

const placeOf = (key: string): string => key.split("|")[0]!;

const isUnder = (key: string, roots: readonly string[]): boolean => roots.some((root) => key.startsWith(`${root}/`));

const withoutOrder = (key: string): string => key.replace(/\|~\d+/, "");

const shownBy = (sequence: readonly ImageInstruction[]): ClearShownBy | undefined => {
  const last = sequence.findLast((e) => e.assets?.length || e.control !== "animate");
  if (!last) {
    return undefined;
  }
  return last.control === "hide" && !last.assets?.length ? "hide" : "show";
};

export class ShownClears {
  protected _hiddenByLine: Set<string> | undefined;

  constructor(protected readonly _reads: ShownClearReads) {}

  beginLine(movesLayouts: boolean): void {
    this._hiddenByLine = movesLayouts ? new Set() : undefined;
  }

  settleLine(open: readonly string[]): void {
    this.note([...(this._hiddenByLine ?? [])].filter((key) => isUnder(key, open)), "hide");
    this._hiddenByLine = undefined;
  }

  moved(before: readonly string[], after: readonly string[]): void {
    if (!this._reads.watched()) {
      return;
    }
    const closed = before.filter((root) => !after.includes(root));
    const opened = after.filter((root) => !before.includes(root));
    this.drop((key) => isUnder(key, [...closed, ...opened]));
    this.note(opened.flatMap((root) => this._reads.catalog().markedIn(root)), "open");
  }

  wrote(target: string, sequence: readonly ImageInstruction[]): void {
    const by = shownBy(sequence);
    if (!by || !this._reads.watched()) {
      return;
    }
    const keys = this.reached(target);
    const saved = (key: string) => by === "show" && this._reads.catalog().isMarked(placeOf(key));
    this.drop((key) => keys.includes(key) && saved(key));
    this.note(keys.filter((key) => !saved(key)), by);
    keys.forEach((key) => (by === "hide" ? this._hiddenByLine?.add(key) : this._hiddenByLine?.delete(key)));
  }

  cleared(target: string, kind: ContentKind): void {
    const shown = this._reads.state().clearShown;
    if (!shown && !this._hiddenByLine?.size) {
      return;
    }
    const paths = this._reads.clears().paths("image", target);
    const reached = (key: string) => paths.includes(withoutOrder(key)) || paths.includes(placeOf(key));
    [...(this._hiddenByLine ?? [])].filter(reached).forEach((key) => this._hiddenByLine?.delete(key));
    this.drop((key) => !(kind === "text" && shown?.[key] === "show") && reached(key));
  }

  protected reached(target: string): string[] {
    const catalog = this._reads.catalog();
    const clears = this._reads.clears();
    const indexed = target.includes("#");
    const place = indexed ? this._reads.picturePlace(target) : undefined;
    if (indexed && place === undefined) {
      const entry = clears.drawnEntry(target);
      return entry && (catalog.isMarked(placeOf(entry)) || clears.passKeys(placeOf(entry)).length > 0) ? [entry] : [];
    }
    const roots = this._reads.openRoots();
    const paths = indexed ? [place ?? []].flat() : [...catalog.contentPlaces(target, "all").values()].flat();
    return paths.filter((path) => isUnder(path, roots)).flatMap((path) => (catalog.isMarked(path) ? [path] : clears.passKeys(path)));
  }

  protected note(keys: readonly string[], by: ClearShownBy): void {
    if (keys.length > 0) {
      const shown = (this._reads.state().clearShown ??= {});
      keys.forEach((key) => setOwnEntry(shown, key, by));
    }
  }

  protected drop(drops: (key: string) => boolean): void {
    const state = this._reads.state();
    const shown = state.clearShown;
    if (!shown) {
      return;
    }
    Object.keys(shown).filter(drops).forEach((key) => delete shown[key]);
    if (Object.keys(shown).length === 0) {
      delete state.clearShown;
    }
  }
}
