import { foldLayoutTree, limitsLine, showsLine } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { Instructions } from "../../../core/types/Instructions";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import type { BeatWait } from "../compose/Composition";
import type { UIContext } from "../media/PictureResolver";
import type { StyleImageController } from "../media/StyleImageController";
import { showingName } from "../navigation/layoutPaths";
import { sameLabels, withoutPassed, type CurrentLine, type LineLabels, type LineText, type UIStateStore } from "../state/UIStateStore";
import type { LiveClears } from "../utils/liveClears";

export interface LineTextParts {
  readonly store: Pick<UIStateStore, "state">;
  readonly clears: Pick<LiveClears, "marksLine">;
  readonly styleImages: Pick<StyleImageController<BeatWait>, "noteStyleConditions">;
}

export interface LineTextPort {
  context(): UIContext | undefined;
  sparkle(): SparkProgram["sparkle"];
  replaying(): boolean;
  showings(): string[];
}

export class LineTexts {
  protected _source?: ScriptLocation;
  get source(): ScriptLocation | undefined {
    return this._source;
  }

  constructor(
    protected readonly _parts: LineTextParts,
    protected readonly _port: LineTextPort,
  ) {}

  noteLine(instructions: Instructions): void {
    this._source = instructions.source;
    const { store, styleImages } = this._parts;
    const system = this._port.context()?.system;
    if (!store.state.styleConditions || (!system?.simulating && (!system?.composeBeats || this._port.replaying()))) {
      styleImages.noteStyleConditions();
    }
    const targets = Object.keys(instructions.text ?? {}).filter((target) => !instructions.choices?.includes(target));
    if (targets.length === 0) {
      if (store.state.line?.passed) {
        store.state.line = withoutPassed(store.state.line);
      }
      return;
    }
    const line: CurrentLine = {};
    if (instructions.variant) line.variant = instructions.variant;
    if (instructions.speaker?.character) line.speaker = instructions.speaker.character;
    if (instructions.passedLayouts) {
      line.passed = [...instructions.passedLayouts];
      line.targets = targets;
    }
    if (line.variant || line.speaker) {
      store.state.line = line;
    } else {
      delete store.state.line;
    }
  }

  replace(target: string): void {
    const current = this._parts.store.state.line;
    this.keep(target, (line) => !sameLabels(line, current) && this.held(target, line, true));
  }

  prune(): void {
    const layouts = Object.keys(this._port.sparkle()?.layouts ?? {});
    for (const target of Object.keys(this._parts.store.state.lineText ?? {})) {
      this.keep(target, (line) => this.held(target, line, false) || !this.held(target, line, false, layouts));
    }
  }

  held(target: string, line: LineLabels, unmarked: boolean, layouts?: readonly string[]): boolean {
    const sparkle = this._port.sparkle();
    if (target.includes(" ") || !sparkle?.layouts) {
      return true;
    }
    return (layouts ?? this._port.showings().filter((showing) => !line.passed?.includes(showing))).some((showing) =>
      foldLayoutTree(
        sparkle,
        showingName(showing),
        (element) =>
          limitsLine(element.node) &&
          !(unmarked && this._parts.clears.marksLine(element, showing)) &&
          showsLine(element, target, line, { boundShows: true }),
        "some",
      ),
    );
  }

  keep(target: string, keep: (line: LineText) => boolean): void {
    const { state } = this._parts.store;
    const saved = state.lineText;
    const written = ownEntry(saved, target);
    if (!saved || !written) {
      return;
    }
    const kept = written.filter(keep);
    if (kept.length > 0) {
      setOwnEntry(saved, target, kept);
    } else {
      delete saved[target];
    }
    if (Object.keys(saved).length === 0) {
      delete state.lineText;
    }
  }
}
