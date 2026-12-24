import {
  assetItemKey,
  type AssetItem,
} from "../../../../spark-engine/src/game/modules/assets/types/AssetItem";

import { type DrawnAhead } from "./assetCacheTypes";

export interface PredictedItem {
  key: string;
  item: AssetItem;
  priority: 1 | 2 | 3;
  line: number;
}

export interface LoadedFile {
  key: string;
  lastUsed: number;
  wantedAt: number;
}

export interface HeldFile {
  bytes: number | undefined;
  pinned: boolean;
  shown: boolean;
}

export const isLayer = (item: AssetItem): boolean =>
  item.kind === "image" && item.layer === true;

export const fileOf = (item: AssetItem): string => {
  const src = item.kind === "audio" ? (item.params.src ?? "") : item.src;
  return src.split("?")[0] ?? "";
};

export class PredictionList {
  protected _items = new Map<string, PredictedItem>();

  protected _nearestFirst?: PredictedItem[];

  protected _dropped = new Map<string, { file: string; bytes: number }>();

  protected _incomplete = false;

  get incomplete(): boolean {
    return this._incomplete;
  }

  get nextLine(): number {
    const line = this.nearestFirst[0]?.line ?? 1;
    return Number.isFinite(line) ? line : 1;
  }

  lineOf(key: string): number {
    return this._items.get(key)?.line ?? Number.POSITIVE_INFINITY;
  }

  get items(): PredictedItem[] {
    return [...this._items.values()];
  }

  get nearestFirst(): readonly PredictedItem[] {
    this._nearestFirst ??= this.items.sort((a, b) =>
      a.line === b.line ? 0 : a.line - b.line,
    );
    return this._nearestFirst;
  }

  clear(): void {
    this._items.clear();
    this._nearestFirst = undefined;
    this._incomplete = false;
  }

  add(
    items: readonly AssetItem[],
    priority: 1 | 2 | 3,
    replace: boolean,
    lines?: readonly number[],
    more = false,
  ): void {
    if (replace) {
      this.clear();
    }
    this._incomplete = more;
    items.forEach((item, index) => {
      const key = assetItemKey(item);
      const line =
        lines?.[index] ?? (priority === 1 ? 1 : Number.POSITIVE_INFINITY);
      const listed = this._items.get(key);
      if (listed) {
        listed.line = Math.min(listed.line, line);
        if (isLayer(item)) {
          listed.item = item;
        }
      } else {
        this._items.set(key, { key, item, priority, line });
      }
    });
    this._nearestFirst = undefined;
  }

  replaceSource(key: string, item: AssetItem): void {
    const listed = this._items.get(key);
    if (listed) {
      listed.item = item;
    }
    this._dropped.delete(key);
  }

  forget(key: string): void {
    this._items.delete(key);
    this._dropped.delete(key);
    this._nearestFirst = undefined;
  }

  forgetFile(file: string): void {
    for (const { key, item } of this.items) {
      if (fileOf(item) === file) {
        this.forget(key);
      }
    }
    for (const [key, dropped] of [...this._dropped]) {
      if (dropped.file === file) {
        this._dropped.delete(key);
      }
    }
  }

  noteDropped(key: string, file: string, bytes: number): void {
    this._dropped.set(key, { file, bytes });
  }

  forgetDroppedBytes(): void {
    this._dropped.clear();
  }

  dropOrder<T extends LoadedFile>(
    files: readonly T[],
    without: ReadonlySet<string>,
    tick: number,
  ): T[] {
    const byKey = new Map(files.map((file) => [file.key, file]));
    const passed = files
      .filter((file) => !this._items.has(file.key) && file.lastUsed !== tick)
      .sort((a, b) => a.lastUsed - b.lastUsed);
    const furthestFirst = this.nearestFirst
      .map(({ key }) => byKey.get(key))
      .filter((file) => file !== undefined)
      .filter((file) => without.has(file.key) && file.wantedAt !== tick)
      .reverse();
    return [...passed, ...furthestFirst];
  }

  withoutRoom(
    limit: number,
    held: (key: string) => HeldFile | undefined,
    drawings: readonly DrawnAhead[],
  ): Set<string> {
    const without = new Set<string>();
    if (limit <= 0) {
      return without;
    }
    let room = limit;
    let roomWithShown = limit;
    const nearestDrawingFirst = drawings
      .filter(({ shown }) => !shown)
      .sort((a, b) => (a.distance === b.distance ? 0 : a.distance - b.distance));
    for (const { bytes, shown } of drawings) {
      roomWithShown -= shown ? bytes : 0;
    }
    let drawn = 0;
    const { nextLine } = this;
    for (const { key, line } of this.nearestFirst) {
      for (; drawn < nearestDrawingFirst.length && nearestDrawingFirst[drawn]!.distance < line; drawn++) {
        room -= nearestDrawingFirst[drawn]!.bytes;
        roomWithShown -= nearestDrawingFirst[drawn]!.bytes;
      }
      const file = held(key);
      if (file?.pinned) {
        continue;
      }
      if (file?.shown) {
        roomWithShown -= file.bytes ?? 0;
        continue;
      }
      const droppedBytes =
        file?.bytes === undefined ? this._dropped.get(key)?.bytes : undefined;
      const bytes = file?.bytes ?? droppedBytes ?? 0;
      const fits =
        droppedBytes !== undefined
          ? droppedBytes <= Math.min(room, roomWithShown)
          : file?.bytes !== undefined
            ? bytes <= room
            : room > 0;
      if (line === nextLine || fits) {
        room -= bytes;
        roomWithShown -= bytes;
      } else {
        without.add(key);
      }
    }
    return without;
  }
}
