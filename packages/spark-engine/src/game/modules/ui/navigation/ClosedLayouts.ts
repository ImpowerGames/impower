import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { LayoutCatalog, NamesRead } from "../inspect/LayoutCatalog";
import type { UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { TextClearReason } from "../types/TextReason";
import { layoutTurn, leavingContent, type LayoutTurn } from "../utils/layoutTurn";
import type { OpenShowings } from "./OpenShowings";

export interface ClosedLayoutParts {
  readonly store: Pick<UIStateStore, "state">;
  readonly catalog: Pick<LayoutCatalog, "contentPlaces" | "indexedPlace" | "rootOf" | "tree">;
  readonly tree: Pick<ElementTree, "findElementById">;
  readonly showings: Pick<OpenShowings, "open" | "reach">;
}

export interface ClosedLayoutPort {
  sparkle(): SparkProgram["sparkle"];
  simulating(): boolean;
  clearTexts(reason: TextClearReason, targets: readonly string[]): void;
  forgetPictures(targets: readonly string[], emptied: readonly string[]): void;
}

export class ClosedLayouts {
  constructor(
    protected readonly _parts: ClosedLayoutParts,
    protected readonly _port: ClosedLayoutPort,
  ) {}

  forget(instructions: readonly LayoutInstruction[], restored: boolean): void {
    if (!this._port.sparkle()?.layouts) {
      return;
    }
    const { catalog, showings } = this._parts;
    const turn = layoutTurn(showings.open() ?? [], instructions, restored, catalog.tree);
    showings.reach(turn.reached);
    if (turn.changed.size === 0) {
      return;
    }
    this.forgetTexts(turn);
    this.forgetPictures(turn);
    this.forgetStyleImages(turn.changed);
  }

  protected forgetTexts(turn: LayoutTurn): void {
    const { text, lineText, writtenTexts } = this._parts.store.state;
    const targets = [...new Set([...Object.keys(text ?? {}), ...Object.keys(lineText ?? {})])];
    const isWritten = (target: string) => Boolean(ownEntry(writtenTexts, target));
    const written = this.leaving(targets.filter(isWritten), turn, turn.closed, "line");
    const other = this.leaving(targets.filter((target) => !isWritten(target)), turn, turn.changed, "line");
    const gone = [...written.gone, ...other.gone];
    const emptied = [...written.emptied, ...other.emptied];
    if (gone.length > 0) {
      this._port.clearTexts("layout close", gone);
    }
    if (emptied.length > 0) {
      this._port.clearTexts("layout open", emptied);
    }
  }

  protected forgetPictures(turn: LayoutTurn): void {
    const { image, styleImageNames } = this._parts.store.state;
    const held = Object.entries(styleImageNames ?? {}).flatMap(([name, { holds }]) =>
      Object.keys(holds).map((index) => (index === "*" ? name : `${name}#${index}`)),
    );
    const targets = [...new Set([...Object.keys(image ?? {}), ...held])];
    const { gone, emptied } = this.leaving(targets, turn, turn.changed, "all");
    this._port.forgetPictures(gone, emptied);
  }

  protected forgetStyleImages(changed: ReadonlySet<string>): void {
    const { store, catalog, tree } = this._parts;
    const records = store.state.styleImage;
    if (!records) {
      return;
    }
    const simulating = this._port.simulating();
    const leaving = [...changed].flatMap((root) => catalog.rootOf(root) ?? []);
    for (const [id, record] of Object.entries(records)) {
      const at = record.at;
      if (at === undefined || !leaving.some((root) => at.startsWith(`${root}/`))) {
        continue;
      }
      if (simulating || !tree.findElementById(id)) {
        delete records[id];
      } else {
        delete record.at;
      }
    }
  }

  protected contentPlaces(target: string, names: NamesRead): ReadonlyMap<string, readonly string[]> {
    const { catalog, store } = this._parts;
    const places = catalog.contentPlaces(target, names);
    const passed = names === "line" ? ownEntry(store.state.textPassed, target) : undefined;
    return passed
      ? new Map([...places].filter(([root]) => !passed.some((key) => root === `layout:${key}`)))
      : places;
  }

  protected leaving(targets: readonly string[], turn: LayoutTurn, forgotten: ReadonlySet<string>, names: NamesRead) {
    const { catalog } = this._parts;
    return leavingContent(targets, turn, forgotten, {
      contentPlaces: (target) => this.contentPlaces(target, names),
      indexedPlace: (target, layouts) => catalog.indexedPlace(target, layouts, names),
    });
  }
}
