import type { HeldPart, HeldState } from "../../../core/saves/checkpointBody";
import type { StartingDisplayMode } from "../../../core/types/StartingDisplayMode";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import type { CastState } from "../types/CastState";
import type { ImageState } from "../types/ImageState";
import type { PageState } from "../types/PageState";
import type { StreamAheadLine, StreamRunState, StreamState } from "../types/StreamState";
import type { TextState } from "../types/TextState";
import type { LoopItemsState } from "../utils/loopItems";

export interface LineLabels {
  variant?: string;
  speaker?: string;
  passed?: string[];
}

export interface CurrentLine extends LineLabels {
  targets?: string[];
}

export const sameLabels = (a: LineLabels | undefined, b: LineLabels | undefined): boolean =>
  a?.variant === b?.variant && a?.speaker === b?.speaker;

export const withoutPassed = ({ passed, targets, ...labels }: CurrentLine): LineLabels => labels;

export const lineAt = (line: CurrentLine | undefined, target: string): LineLabels | undefined => {
  if (!line?.passed) {
    return line;
  }
  const labels = withoutPassed(line);
  return line.targets?.includes(target) ? { ...labels, passed: line.passed } : labels;
};

export interface LineText extends LineLabels {
  text: TextState[];
  emptied?: string[];
}

export interface SavedBranch {
  chosen?: number;
  globals?: string[];
  tables?: true;
}

export interface SavedBranches {
  source: string;
  showings: Record<string, (SavedBranch | null)[]>;
}

export interface OpenLayout {
  path: string[];
  auto?: true;
}

interface NamedLayout {
  name: string;
  auto?: true;
}

const namedLayouts = (open: readonly (OpenLayout | NamedLayout)[] = []): NamedLayout[] =>
  open.flatMap((entry) => ("path" in entry ? [] : [entry]));

export interface StyleImageRecord {
  at?: string;
  wrote?: string;
  shows?: ImageState[];
  held?: true;
  due?: true;
  passing?: true;
}

export interface StyleImageNameState {
  holds: Record<string, string[]>;
}

export type ClearShownBy = "open" | "hide" | "show";

export interface UIState {
  text?: Record<string, TextState[]>;
  writtenTexts?: Record<string, true>;
  lineText?: Record<string, LineText[]>;
  line?: CurrentLine;
  textLine?: number;
  textPassed?: Record<string, string[]>;
  textWritten?: Record<string, number>;
  textCleared?: Record<string, number>;
  pictureCleared?: string[];
  clearShown?: Record<string, ClearShownBy>;
  loopItems?: LoopItemsState;
  image?: Record<string, ImageState[]>;
  styleImage?: Record<string, StyleImageRecord>;
  styleImageNames?: Record<string, StyleImageNameState>;
  styleConditions?: Record<string, boolean>;
  style?: Record<string, Record<string, string | null>>;
  attributes?: Record<string, Record<string, string | null>>;
  layout?: OpenLayout[];
  replayedBranches?: SavedBranches;
  displayMode?: StartingDisplayMode;
  page?: PageState;
  streams?: Record<string, StreamState>;
  streamRuns?: Record<string, StreamRunState>;
  streamAhead?: Record<string, StreamAheadLine[]>;
  casts?: Record<string, CastState>;
}

export type ContentStateKey =
  | "text"
  | "writtenTexts"
  | "lineText"
  | "line"
  | "textLine"
  | "textPassed"
  | "textWritten"
  | "textCleared"
  | "pictureCleared"
  | "clearShown"
  | "loopItems"
  | "image";

export type ScreenState = Omit<UIState, ContentStateKey | "page" | "replayedBranches"> & { page: Omit<PageState, "shown" | "beat" | "key"> };

export type ContentRecords = Pick<UIState, ContentStateKey>;

export type ImageRecords = Pick<UIState, "image" | "pictureCleared">;

export type ClearedRecords = Omit<ContentRecords, "image" | "line" | "loopItems">;

export type StyleImageRecords = Pick<UIState, "styleImage" | "styleImageNames" | "styleConditions">;

export function pickImageRecords(state: UIState): ImageRecords {
  return { image: state.image, pictureCleared: state.pictureCleared };
}

export function pickStyleImageRecords(state: UIState): StyleImageRecords {
  return {
    styleImage: state.styleImage,
    styleImageNames: state.styleImageNames,
    styleConditions: state.styleConditions,
  };
}

export function writeImageRecords(state: UIState, records: ImageRecords): void {
  const { image, pictureCleared } = structuredClone(records);
  if (image) {
    state.image = image;
  } else {
    delete state.image;
  }
  if (pictureCleared) {
    state.pictureCleared = pictureCleared;
  } else {
    delete state.pictureCleared;
  }
}

export function writeStyleImageRecords(state: UIState, records: StyleImageRecords): void {
  const { styleImage, styleImageNames, styleConditions } = structuredClone(records);
  if (styleImage) {
    state.styleImage = styleImage;
  } else {
    delete state.styleImage;
  }
  if (styleImageNames) {
    state.styleImageNames = styleImageNames;
  } else {
    delete state.styleImageNames;
  }
  if (styleConditions) {
    state.styleConditions = styleConditions;
  } else {
    delete state.styleConditions;
  }
}

const screenStateOf = (state: UIState): ScreenState => {
  const {
    text,
    writtenTexts,
    lineText,
    line,
    textLine,
    textPassed,
    textWritten,
    textCleared,
    pictureCleared,
    clearShown,
    loopItems,
    image,
    page,
    replayedBranches,
    ...screen
  } = state;
  const { shown, beat, key, ...entries } = page ?? { entries: [], current: 0 };
  return { ...screen, page: entries };
};

const contentRecordsOf = (state: UIState): ContentRecords => {
  const { text, writtenTexts, lineText, line, textLine, textPassed, textWritten, textCleared, pictureCleared, clearShown, loopItems, image } =
    state;
  return {
    text,
    writtenTexts,
    lineText,
    line,
    textLine,
    textPassed,
    textWritten,
    textCleared,
    pictureCleared,
    clearShown,
    loopItems,
    image,
  };
};

export class UIStateStore {
  state: UIState = {};

  protected readonly _passing = new Map<string, StyleImageRecord | undefined>();

  protected _imageRecordsBeforeWrite?: ImageRecords;

  get passing(): number {
    return this._passing.size;
  }

  saved(): UIState {
    const records = this.state.styleImage;
    if (!this._passing.size || !records) {
      return this.state;
    }
    const styleImage = { ...records };
    this.putBack(styleImage);
    return { ...this.state, styleImage };
  }

  held(): HeldState {
    const state = { ...this.saved() };
    const parts: HeldPart[] = [];
    if (state.page) {
      parts.push({ path: ["page", "entries"], items: state.page.entries });
      state.page = { ...state.page, entries: [] };
    }
    if (state.streams) {
      const streams = { ...state.streams };
      for (const [key, stream] of Object.entries(streams)) {
        const rest = { ...stream, entries: [] };
        parts.push({ path: ["streams", key, "entries"], items: stream.entries });
        for (const field of ["styles", "attributes"] as const) {
          if (stream[field]) {
            parts.push({ path: ["streams", key, field], items: { ...stream[field] } });
            rest[field] = {};
          }
        }
        streams[key] = rest;
      }
      state.streams = streams;
    }
    if (state.streamAhead) {
      parts.push(...Object.entries(state.streamAhead).map(([key, items]) => ({ path: ["streamAhead", key], items })));
      state.streamAhead = {};
    }
    return { state, parts };
  }

  saveTargetState(
    bucket: "style" | "attributes",
    target: string,
    patch: Record<string, string | null> | null,
  ): void {
    const map = (this.state[bucket] ??= {});
    const state = ownEntry(map, target) ?? setOwnEntry(map, target, {});
    if (patch) {
      for (const [k, v] of Object.entries(patch)) {
        if (v) {
          setOwnEntry(state, k, v);
        } else {
          delete state[k];
        }
      }
    } else {
      setOwnEntry(map, target, {});
    }
  }

  recordOpen(layout: OpenLayout[] | undefined): void {
    if (layout) {
      this.state.layout = layout;
    }
  }

  loaded(): string[] | undefined {
    this.forgetPassing();
    const named = namedLayouts(this.state.layout);
    if (named.length === 0) {
      return undefined;
    }
    this.state.layout = [];
    return named.filter(({ auto }) => auto).map(({ name }) => name);
  }

  imageRecords(): ImageRecords {
    return structuredClone(pickImageRecords(this.state));
  }

  restoreImageRecords(records: ImageRecords): void {
    writeImageRecords(this.state, records);
  }

  noteImageRecordsBeforeWrite(): void {
    this._imageRecordsBeforeWrite ??= this.imageRecords();
  }

  takeImageRecordsBeforeWrite(): ImageRecords | undefined {
    const records = this._imageRecordsBeforeWrite;
    this._imageRecordsBeforeWrite = undefined;
    return records;
  }

  savedTargets(): string[] {
    return [...new Set([...Object.keys(this.state.text ?? {}), ...Object.keys(this.state.image ?? {})])];
  }

  styleImageRecords(): StyleImageRecords {
    return structuredClone(pickStyleImageRecords(this.saved()));
  }

  restoreStyleImageNames(names: Omit<StyleImageRecords, "styleImage">): void {
    writeStyleImageRecords(this.state, { styleImage: this.state.styleImage, ...names });
  }

  screenState(): ScreenState {
    return screenStateOf(this.state);
  }

  contentRecords(): ContentRecords {
    return contentRecordsOf(this.state);
  }

  clearedRecords(): ClearedRecords {
    const { image, line, loopItems, ...records } = contentRecordsOf(this.state);
    return structuredClone(records);
  }

  restoreClearedRecords(records: ClearedRecords): void {
    Object.assign(this.state, records);
    for (const key of Object.keys(records) as (keyof ClearedRecords)[]) {
      if (records[key] === undefined) {
        delete this.state[key];
      }
    }
  }

  markPassing(id: string): void {
    if (!this._passing.has(id)) {
      this._passing.set(id, structuredClone(this.state.styleImage?.[id]));
    }
  }

  keepPassing(id: string): void {
    this._passing.delete(id);
  }

  keepPassingIn(live: { has(id: string): boolean }): void {
    for (const id of [...this._passing.keys()]) {
      if (!live.has(id)) {
        this._passing.delete(id);
      }
    }
  }

  forgetPassing(): void {
    this._passing.clear();
  }

  revertPassing(): void {
    if (this.state.styleImage) {
      this.putBack(this.state.styleImage);
    }
    this._passing.clear();
  }

  protected putBack(records: Record<string, StyleImageRecord>): void {
    for (const [id, prior] of this._passing) {
      if (prior) {
        records[id] = prior;
      } else {
        delete records[id];
      }
    }
  }
}
