import { type LoadAudioPlayerParams } from "../../../../spark-engine/src/game/modules/audio/types/LoadAudioPlayerParams";
import {
  assetItemKey,
  type AssetItem,
  type AssetPriority,
} from "../../../../spark-engine/src/game/modules/assets/types/AssetItem";
import { type AssetsProgressParams } from "../../../../spark-engine/src/game/modules/assets/types/AssetsProgressParams";
import { type LoadAssetsResult } from "../../../../spark-engine/src/game/modules/assets/types/LoadAssetsResult";
import { type TrimmedLayer } from "../morph/layerTrim";
import { type PictureFileTraits } from "../morph/pictureFileTraits";
import {
  type AssetCacheDeps,
  type AssetCacheOptions,
  type DrawingPool,
  type FontFaceLike,
  type ImageTarget,
  type LayerFile,
  type ResidentPicture,
  type WarmHandle,
} from "./assetCacheTypes";
import { DrawingsAhead, type ForecastChange } from "./DrawingsAhead";
import { loadPinnedBytesExcept, pinnedBytesExcept } from "./pinnedBytes";
import { fileOf, isLayer, PredictionList } from "./PredictionList";

export type * from "./assetCacheTypes";

export const DEFAULT_DECODE_TIMEOUT_MS = 1500;
export const DEFAULT_LOAD_TIMEOUT_MS = 60_000;

export const DEFAULT_MAX_CONCURRENT = 6;
export const DEFAULT_EXPRESS_SLOTS = 2;
export const MAX_LOAD_ATTEMPTS = 3;
export const FAILED_RETRY_COOLDOWN_MS = 5000;

const KIB = 1024;
const MIB = 1024 * KIB;
const MIN_IMAGE_BYTES = 256 * KIB;
const SVG_BYTES = 1 * MIB;

export type DerivedPins = (asked?: ReadonlySet<string>) => Iterable<string>;

type EntryState = "queued" | "loading" | "resident" | "failed";

const audioSourceOf = (item: AssetItem): string | undefined =>
  item.kind === "audio" ? item.params.src : undefined;

interface Entry {
  key: string;
  item: AssetItem;
  file: string;
  state: EntryState;
  priority: AssetPriority;
  pins: Set<string>;
  gatePins: Set<string>;
  bytes: number;
  lastUsed: number;
  wantedAt: number;
  attempts: number;
  failedAt: number;
  givenUp: boolean;
  predicted: boolean;
  express: boolean;
  noticed: boolean;
  slot?: "gate" | "background";
  stale: boolean;
  image?: ImageTarget;
  warm?: WarmHandle;
  font?: FontFaceLike;
  audio?: AudioBuffer;
  videoUrl?: string;
  waiters: Array<() => void>;
  traits?: PictureFileTraits;
  trimmed?: TrimmedLayer;
  inspecting?: Promise<void>;
}

interface Tracked {
  pin: string;
  keys: string[];
}

export const isSvgFile = (src: string): boolean =>
  /\.svg(\?|$)|^data:image\/svg\+xml[;,]/i.test(src) || src.includes("attributes=");

const isSvg = (item: AssetItem): boolean =>
  item.kind === "image" && isSvgFile(item.src);

const isFilteredSvg = (item: AssetItem): boolean =>
  item.kind === "image" && item.src.includes("attributes=");

const isPredictedFilter = (entry: Entry): boolean =>
  entry.priority >= 2 && isFilteredSvg(entry.item);

const bytesOf = (entries: readonly Entry[]): number =>
  entries.reduce((total, { bytes }) => total + bytes, 0);

export class AssetCache {
  protected _entries = new Map<string, Entry>();

  protected _queues: Entry[][] = [[], [], [], []];

  protected _inFlight = 0;

  protected _inFlightBackground = 0;

  protected _inFlightGate = 0;

  protected _loading = new Set<Entry>();

  protected _hinted: Entry[] = [];

  protected _prediction = new PredictionList();

  protected _drawings = new DrawingsAhead();

  protected _pumping = false;

  protected _tick = 1;

  protected _bytes = 0;

  protected _maxConcurrent: number;

  protected _expressSlots: number;

  protected _predictBytes: number;

  protected _loadBytes: number;

  protected _trimLayers: boolean;

  protected _whole = new Set<string>();

  protected _decodeTimeoutMs: number;

  protected _loadTimeoutMs: number;

  protected _derivedPins: DerivedPins = () => [];
  protected _handedOffPins?: DerivedPins;

  protected _tracked = new Map<string, Tracked[]>();

  protected _progressListeners = new Set<(p: AssetsProgressParams) => void>();

  constructor(
    protected _deps: AssetCacheDeps,
    options: AssetCacheOptions = {},
  ) {
    this._maxConcurrent = Math.max(
      1,
      Math.floor(options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT) || 1,
    );
    this._expressSlots = Math.min(
      this._maxConcurrent - 1,
      Math.max(0, Math.floor(options.expressSlots ?? DEFAULT_EXPRESS_SLOTS) || 0),
    );
    this._predictBytes = Math.max(0, options.predictBytes ?? 0);
    this._loadBytes = Math.max(0, options.loadBytes ?? 0);
    this._trimLayers = options.trimLayers ?? true;
    this._decodeTimeoutMs = Math.max(
      0,
      options.decodeTimeoutMs ?? DEFAULT_DECODE_TIMEOUT_MS,
    );
    this._loadTimeoutMs = Math.max(
      0,
      options.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS,
    );
  }

  get predictBytes() {
    return this._predictBytes;
  }

  followDrawings(drawings: DrawingPool, change: ForecastChange): void {
    this._drawings.follow(drawings);
    const derived = this.maybeEvict();
    if (change !== "drawn") {
      this.admitPredicted(derived);
      this.pump();
    }
  }

  forgetDrawings(drawings: DrawingPool | undefined): void {
    this._drawings.forget(drawings);
  }

  drawingRoom(rank: number): number {
    if (this._predictBytes <= 0) {
      return Infinity;
    }
    const line = Math.floor(this._drawings.rankNow(rank));
    if (line <= this._prediction.nextLine) {
      return this._predictBytes;
    }
    const near = this.unpinned().filter(
      (e) => this._prediction.lineOf(e.key) <= line,
    );
    if (near.length === 0) {
      return this._predictBytes;
    }
    const shown = this.shownAmong(near);
    const before = near.filter((e) => !shown.has(e.key));
    return Math.max(0, this._predictBytes - bytesOf(before));
  }

  protected shownAmong(entries: readonly Entry[]): ReadonlySet<string> {
    return new Set(this._derivedPins(new Set(entries.map((e) => e.key))));
  }

  protected unpinned(): Entry[] {
    return [...this._entries.values()].filter(
      (e) => e.state === "resident" && e.pins.size === 0,
    );
  }

  get loadBytes() {
    return this._loadBytes;
  }

  get trimLayers() {
    return this._trimLayers;
  }

  protected now(): number {
    return this._deps.now ? this._deps.now() : Date.now();
  }

  get bytes() {
    return this._bytes;
  }

  get inFlightCount() {
    return this._inFlight;
  }

  get queuedCount() {
    return this._queues.reduce((n, q) => n + q.length, 0);
  }

  get residentCount() {
    let n = 0;
    for (const e of this._entries.values()) {
      if (e.state === "resident") {
        n++;
      }
    }
    return n;
  }

  get failedCount() {
    let n = 0;
    for (const e of this._entries.values()) {
      if (e.state === "failed") {
        n++;
      }
    }
    return n;
  }

  configure(options: { predictBytes?: number; loadBytes?: number; trimLayers?: boolean }): void {
    if (options.trimLayers != null && options.trimLayers !== this._trimLayers) {
      this._trimLayers = options.trimLayers;
      this._prediction.forgetDroppedBytes();
      if (!this._trimLayers) {
        for (const entry of this._entries.values()) {
          this.untrim(entry);
        }
      }
    }
    if (options.loadBytes != null && Number.isFinite(options.loadBytes)) {
      this._loadBytes = Math.max(0, options.loadBytes);
    }
    if (options.predictBytes != null && Number.isFinite(options.predictBytes)) {
      this._predictBytes = Math.max(0, options.predictBytes);
      this.admitPredicted(this.maybeEvict());
      this.pump();
    }
  }

  setAudioDecoder(
    decode: ((params: LoadAudioPlayerParams) => Promise<AudioBuffer | null>) | undefined,
  ): void {
    this._deps = { ...this._deps, decodeAudio: decode };
    for (const e of this._entries.values()) {
      if (e.state === "resident" && this.undecoded(e)) {
        this.requeue(e);
      }
    }
    this.pump();
  }

  protected undecoded(entry: Entry): boolean {
    return (
      entry.item.kind === "audio" && !entry.audio && !!this._deps.decodeAudio
    );
  }

  protected requeue(entry: Entry): void {
    entry.state = "queued";
    this._queues[entry.priority]!.push(entry);
    if (entry.gatePins.size > 0) {
      this.promoteInLane(entry);
    }
    this.demoteUnawaited(entry);
    this.discardUnwanted(entry);
  }

  handOffDerivedPins(provider: DerivedPins): void {
    if (this._derivedPins === provider) {
      const shown = [...provider()];
      const handedOff = () => shown;
      this._handedOffPins = handedOff;
      this._derivedPins = handedOff;
    }
  }

  releaseHandedOffPins(): void {
    if (this._handedOffPins && this._derivedPins === this._handedOffPins) {
      this._derivedPins = () => [];
    }
    this._handedOffPins = undefined;
  }

  clearAudioDecoder(
    decode: ((params: LoadAudioPlayerParams) => Promise<AudioBuffer | null>) | undefined,
  ): void {
    if (decode && this._deps.decodeAudio === decode) {
      this._deps = { ...this._deps, decodeAudio: undefined };
    }
  }

  setDerivedPins(provider: DerivedPins): void {
    this._derivedPins = provider;
    this._handedOffPins = undefined;
  }

  onProgress(listener: (p: AssetsProgressParams) => void): () => void {
    this._progressListeners.add(listener);
    return () => {
      this._progressListeners.delete(listener);
    };
  }

  picture(src: string): ResidentPicture | undefined {
    const e = this._entries.get(src);
    const image = e?.state === "resident" ? e.image : undefined;
    const width = image?.naturalWidth ?? 0;
    const height = image?.naturalHeight ?? 0;
    if (!image || !e?.traits || !(width > 0 && height > 0)) {
      return undefined;
    }
    const trimmed = e.trimmed;
    if (trimmed && trimmed.width === width && trimmed.height === height) {
      return { ...e.traits, image: trimmed.image, width, height, box: trimmed.box };
    }
    return { ...e.traits, image, width, height };
  }

  isResident(key: string): boolean {
    return this._entries.get(key)?.state === "resident";
  }

  residentFonts(asked?: ReadonlySet<string>): Map<string, string[]> {
    const fonts = new Map<string, string[]>();
    for (const { state, item, key } of this._entries.values()) {
      if (state === "resident" && item.kind === "font" && (!asked || asked.has(key))) {
        fonts.set(item.family, [...(fonts.get(item.family) ?? []), key]);
      }
    }
    return fonts;
  }

  has(key: string): boolean {
    return this._entries.has(key);
  }

  stateOf(key: string): EntryState | undefined {
    return this._entries.get(key)?.state;
  }

  pinsOf(key: string): string[] {
    return [...(this._entries.get(key)?.pins ?? [])];
  }

  getAudio(key: string, src?: string): AudioBuffer | undefined {
    const e = this._entries.get(key);
    if (src !== undefined && e && audioSourceOf(e.item) !== src) {
      return undefined;
    }
    return e?.state === "resident" ? e.audio : undefined;
  }

  whenLoaded(key: string): Promise<void> {
    const e = this._entries.get(key);
    if (e?.state !== "queued" && e?.state !== "loading") {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      e.waiters.push(resolve);
    });
  }

  getVideoUrl(src: string): string | undefined {
    const e = this._entries.get(src);
    return e?.state === "resident" ? e.videoUrl : undefined;
  }

  touch(key: string): void {
    const e = this._entries.get(key);
    if (e) {
      e.lastUsed = this._tick;
    }
  }

  tick(): void {
    this._tick++;
  }

  request(
    items: AssetItem[],
    priority: AssetPriority,
    pin: string,
    pinBudget?: number,
  ): Promise<LoadAssetsResult> {
    this.tick();
    const entries: Entry[] = [];
    const unawaited: string[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const entry = this.want(item, priority);
      if (!entry || seen.has(entry.key)) {
        continue;
      }
      seen.add(entry.key);
      entry.pins.add(pin);
      if (
        priority === 0 &&
        entry.state !== "resident" &&
        this.hasGivenUp(entry.key)
      ) {
        unawaited.push(entry.key);
        continue;
      }
      if (priority === 0) {
        entry.gatePins.add(pin);
        if (entry.state === "loading") {
          entry.priority = 0;
        }
        this.promoteInLane(entry);
      } else if (entry.priority === 1) {
        this.promoteInLane(entry);
      }
      entries.push(entry);
    }
    const tracked = this._tracked.get(pin) ?? [];
    tracked.push({ pin, keys: entries.map((e) => e.key) });
    this._tracked.set(pin, tracked);
    this.emitProgress(pin);
    const isLoadPin = pin.startsWith("load:");
    const budget =
      pinBudget != null && pinBudget > 0
        ? pinBudget
        : isLoadPin && this._loadBytes > 0
          ? this._loadBytes
          : Number.POSITIVE_INFINITY;
    const settle = (): LoadAssetsResult => {
      const loaded: string[] = [];
      const failed: string[] = [...unawaited];
      const pinned: string[] = [];
      let pinnedBytes = isLoadPin
        ? loadPinnedBytesExcept(this._entries.values(), pin)
        : pinnedBytesExcept(this._entries.values(), pin);
      for (const e of entries) {
        const held = this._entries.get(e.key) === e;
        if (held && e.state === "resident") {
          loaded.push(e.key);
          if (pinnedBytes + e.bytes <= budget) {
            pinnedBytes += e.bytes;
            pinned.push(e.key);
          } else {
            e.pins.delete(pin);
            e.gatePins.delete(pin);
          }
        } else {
          failed.push(e.key);
          e.pins.delete(pin);
          e.gatePins.delete(pin);
        }
      }
      this.maybeEvict();
      return { loaded, failed, pinned };
    };
    const pending = entries.filter(
      (e) => e.state !== "resident" && e.state !== "failed",
    );
    const inspecting = entries.flatMap((e) =>
      e.state === "resident" && e.inspecting && !e.givenUp ? [this.bounded(e.inspecting)] : [],
    );
    if (pending.length === 0 && inspecting.length === 0) {
      this.pump();
      return Promise.resolve(settle());
    }
    return new Promise((resolve) => {
      let remaining = pending.length + inspecting.length;
      const done = () => {
        remaining--;
        this.emitProgress(pin);
        if (remaining === 0) {
          resolve(settle());
        }
      };
      for (const e of pending) {
        e.waiters.push(() => {
          if (e.inspecting) {
            void this.bounded(e.inspecting).then(done);
          } else {
            done();
          }
        });
      }
      for (const inspection of inspecting) {
        void inspection.then(done);
      }
      this.pump();
    });
  }

  prefetch(items: AssetItem[], priority: AssetPriority): void {
    this.tick();
    for (const item of items) {
      const entry = this.want(item, priority);
      if (entry) {
        entry.noticed = true;
      }
    }
    this.pump();
  }

  predict(
    items: AssetItem[],
    priority: 1 | 2 | 3,
    replace: boolean,
    lines?: readonly number[],
    more = false,
    linesShown?: number,
  ): void {
    this.tick();
    const completes = this._prediction.incomplete && !more;
    this._prediction.add(items, priority, replace, lines, more);
    if (replace) {
      this._drawings.predicted(linesShown);
    }
    const passed = replace
      ? [...this._entries.values()].filter((e) => e.predicted)
      : [];
    for (const e of passed) {
      e.predicted = false;
      e.express = false;
    }
    this.admitPredicted(completes ? this.maybeEvict() : undefined);
    for (const e of passed) {
      if (e.state === "queued" && e.priority === 1 && !e.express && e.pins.size === 0) {
        this.demote(e);
      } else {
        this.discardUnwanted(e);
      }
    }
    this.pump();
  }

  protected admitPredicted(derived?: ReadonlySet<string>): void {
    const without = this.predictedWithoutRoom(derived);
    for (const { key, item, priority } of this._prediction.items) {
      const held = this._entries.get(key);
      const withheld = without.has(key) && (!held || held.state === "queued");
      if (withheld && held?.predicted) {
        held.predicted = false;
        held.express = false;
        this.discardUnwanted(held);
      }
      const listedAsLayer = isLayer(item) && held && !isLayer(held.item);
      if (withheld || (held?.predicted && !listedAsLayer)) {
        continue;
      }
      const entry = this.ensure(item, priority);
      if (!entry) {
        continue;
      }
      entry.predicted = true;
      entry.express = priority === 1;
      if (entry.state === "queued" && entry.priority >= 2) {
        this.dequeue(entry);
        const lane = this._queues[entry.priority]!;
        const end = lane.findIndex((e) => !e.predicted);
        lane.splice(end < 0 ? lane.length : end, 0, entry);
      }
    }
  }

  protected predictedWithoutRoom(derived?: ReadonlySet<string>): Set<string> {
    const drawings = this._drawings.list();
    const withoutRoom = (shown?: ReadonlySet<string>) =>
      this._prediction.withoutRoom(
        this._predictBytes,
        (key) => {
          const entry = this._entries.get(key);
          return entry && {
            bytes: entry.state === "resident" ? entry.bytes : undefined,
            pinned: entry.pins.size > 0,
            shown: shown?.has(key) === true,
          };
        },
        drawings,
      );
    const without = withoutRoom(derived);
    return derived || without.size === 0 ? without : withoutRoom(this.shownAmong(this.unpinned()));
  }

  hint(items: AssetItem[]): void {
    this.tick();
    const passed = this._hinted;
    this._hinted = [];
    for (const item of items) {
      const entry = this.want(item, 0);
      if (entry && !entry.givenUp) {
        this._hinted.push(entry);
      }
    }
    for (const e of passed) {
      this.demoteUnawaited(e);
    }
    this.pump();
  }

  giveUp(pin: string): void {
    for (const e of this._entries.values()) {
      if (
        !e.gatePins.has(pin) ||
        e.state === "failed" ||
        (e.state === "resident" && !e.inspecting)
      ) {
        continue;
      }
      e.givenUp = true;
      e.gatePins.delete(pin);
      if (e.gatePins.size > 0) {
        continue;
      }
      if (e.state === "queued") {
        this.dequeue(e);
        e.priority = 2;
        this._queues[2]!.push(e);
      } else if (e.state === "loading") {
        e.priority = 2;
        this.freeSlot(e);
      }
    }
    this.pump();
  }

  hasGivenUp(key: string): boolean {
    const e = this._entries.get(key);
    if (e?.state === "resident") {
      return e.givenUp && !!e.inspecting;
    }
    return !!e && (e.givenUp || e.state === "failed");
  }

  release(pins: string[], drop: boolean): void {
    const set = new Set(pins);
    for (const pin of pins) {
      this._tracked.delete(pin);
    }
    const derived = drop ? new Set(this._derivedPins()) : null;
    for (const e of [...this._entries.values()]) {
      let touched = false;
      for (const pin of set) {
        if (e.pins.delete(pin)) {
          touched = true;
        }
        e.gatePins.delete(pin);
      }
      if (touched && !drop) {
        this.demoteUnawaited(e);
      }
      if (
        !touched ||
        !drop ||
        e.pins.size > 0 ||
        derived!.has(e.key) ||
        (e.givenUp && e.state !== "resident")
      ) {
        continue;
      }
      this._prediction.forget(e.key);
      if (e.state === "queued") {
        this.dequeue(e);
        this.remove(e);
        for (const w of e.waiters.splice(0)) {
          w();
        }
      } else if (e.state === "loading") {
        this.remove(e);
        for (const w of e.waiters.splice(0)) {
          w();
        }
      } else if (e.state === "resident" || e.state === "failed") {
        this.remove(e);
      }
    }
    this.pump();
  }

  clearFailures(): void {
    for (const e of [...this._entries.values()]) {
      if (e.state === "failed") {
        this._prediction.forget(e.key);
        this.remove(e);
      }
    }
  }

  evictFile(src: string | null | undefined): void {
    if (!src) {
      return;
    }
    const file = src.split("?")[0]!;
    this._prediction.forgetFile(file);
    const shown = new Set(this._derivedPins());
    for (const e of [...this._entries.values()]) {
      if (e.file !== file) {
        continue;
      }
      if (e.state === "queued") {
        this.dequeue(e);
      }
      if (shown.has(e.key)) {
        e.trimmed = undefined;
      }
      this.remove(e);
      for (const w of e.waiters.splice(0)) {
        w();
      }
    }
    this.pump();
  }

  stats() {
    const bytes = { image: 0, font: 0, audio: 0, video: 0, total: 0 };
    let resident = 0;
    let loading = 0;
    let failed = 0;
    const pins = new Set<string>();
    for (const e of this._entries.values()) {
      if (e.state === "resident") {
        resident++;
        bytes[e.item.kind] += e.bytes;
        bytes.total += e.bytes;
      } else if (e.state === "loading") {
        loading++;
      } else if (e.state === "failed") {
        failed++;
      }
      for (const pin of e.pins) {
        pins.add(pin);
      }
    }
    let pinnedBytes = 0;
    for (const e of this._entries.values()) {
      if (e.state === "resident" && e.pins.size > 0) {
        pinnedBytes += e.bytes;
      }
    }
    return {
      resident,
      loading,
      queued: this.queuedCount,
      failed,
      bytes,
      pinnedBytes,
      predictBytes: this._predictBytes,
      loadBytes: this._loadBytes,
      pins: [...pins].sort(),
      keys: [...this._entries.keys()],
    };
  }

  dispose(): void {
    this._prediction.clear();
    for (const e of [...this._entries.values()]) {
      if (e.state === "queued") {
        this.dequeue(e);
      }
      this.remove(e);
      for (const w of e.waiters.splice(0)) {
        w();
      }
    }
    this._tracked.clear();
  }

  protected want(item: AssetItem, priority: AssetPriority): Entry | null {
    const entry = this.ensure(item, priority);
    if (entry) {
      entry.wantedAt = this._tick;
    }
    return entry;
  }

  protected ensure(item: AssetItem, priority: AssetPriority): Entry | null {
    const key = assetItemKey(item);
    if (!key || (item.kind !== "audio" && item.src.startsWith("data:"))) {
      return null;
    }
    let entry = this._entries.get(key);
    if (entry && audioSourceOf(entry.item) !== audioSourceOf(item)) {
      if (entry.state === "queued") {
        this.dequeue(entry);
      }
      this.remove(entry);
      this._prediction.replaceSource(key, item);
      for (const w of entry.waiters.splice(0)) {
        w();
      }
      entry = undefined;
    }
    if (entry) {
      entry.lastUsed = this._tick;
      if (item.kind === "image" && item.layer && entry.item.kind === "image" && !entry.item.layer) {
        entry.item = item;
      }
      if (entry.state === "resident") {
        this.promote(entry);
      }
      const retry =
        entry.state === "failed" &&
        this.now() - entry.failedAt >= FAILED_RETRY_COOLDOWN_MS;
      if (retry) {
        entry.givenUp = true;
      }
      const lane = entry.givenUp && priority === 0 ? 2 : priority;
      if (entry.state === "queued" && lane < entry.priority) {
        this.dequeue(entry);
        entry.priority = lane;
        this._queues[lane]!.push(entry);
      } else if (retry) {
        entry.state = "queued";
        entry.attempts = 0;
        entry.priority = lane;
        this._queues[lane]!.push(entry);
      }
      return entry;
    }
    entry = {
      key,
      item,
      file: fileOf(item),
      state: "queued",
      priority,
      pins: new Set(),
      gatePins: new Set(),
      bytes: 0,
      lastUsed: this._tick,
      wantedAt: 0,
      attempts: 0,
      failedAt: 0,
      givenUp: false,
      predicted: false,
      express: false,
      noticed: false,
      stale: false,
      waiters: [],
    };
    this._entries.set(key, entry);
    this._queues[priority]!.push(entry);
    return entry;
  }

  protected dequeue(entry: Entry): void {
    const queue = this._queues[entry.priority]!;
    const index = queue.indexOf(entry);
    if (index >= 0) {
      queue.splice(index, 1);
    }
  }

  protected remove(entry: Entry): void {
    if (entry.state === "loading") {
      entry.stale = true;
      this._loading.delete(entry);
      entry.gatePins.clear();
      if (entry.warm) {
        try {
          entry.warm.remove();
        } catch {
        }
        entry.warm = undefined;
      }
    }
    if (entry.state === "resident") {
      this._bytes -= entry.bytes;
      this.releasePlatform(entry);
    }
    this._entries.delete(entry.key);
  }

  protected releasePlatform(entry: Entry): void {
    if (entry.font) {
      try {
        this._deps.fonts?.delete(entry.font);
      } catch {
      }
    }
    if (entry.videoUrl) {
      this._deps.revokeObjectURL?.(entry.videoUrl);
    }
    if (entry.warm) {
      try {
        entry.warm.remove();
      } catch {
      }
    }
    this.closeTrimmed(entry);
    entry.image = undefined;
    entry.traits = undefined;
    entry.warm = undefined;
    entry.font = undefined;
    entry.audio = undefined;
    entry.videoUrl = undefined;
  }

  protected emitProgress(pin: string): void {
    const tracked = this._tracked.get(pin);
    if (!tracked || this._progressListeners.size === 0) {
      return;
    }
    let loaded = 0;
    let failed = 0;
    let total = 0;
    for (const t of tracked) {
      for (const key of t.keys) {
        total++;
        const state = this._entries.get(key)?.state;
        if (state === "resident") {
          loaded++;
        } else if (state === "failed" || state === undefined) {
          failed++;
        }
      }
    }
    const params = { pin, loaded, failed, total };
    for (const listener of this._progressListeners) {
      listener(params);
    }
  }

  protected gatePending(): boolean {
    for (const e of this._queues[0]!) {
      if (e.gatePins.size > 0) {
        return true;
      }
    }
    for (const e of this._loading) {
      if (e.gatePins.size > 0) {
        return true;
      }
    }
    return false;
  }

  protected predictedFilterHeld(): boolean {
    return (
      [...this._loading].some((e) => isPredictedFilter(e) && !e.givenUp) ||
      this._hinted.some(
        (e) =>
          this._entries.get(e.key) === e &&
          !e.givenUp &&
          (e.state === "queued" || e.state === "loading"),
      )
    );
  }

  protected filtersFull(): boolean {
    let filters = 0;
    for (const e of this._loading) {
      if (isFilteredSvg(e.item) && !e.givenUp) {
        filters++;
      }
    }
    return filters >= this._maxConcurrent;
  }

  protected expressFiltersHeld(): boolean {
    return this.filtersFull() || this._queues[0]!.some((e) => isFilteredSvg(e.item));
  }

  protected discardUnwanted(entry: Entry): void {
    if (
      entry.state !== "queued" ||
      entry.pins.size > 0 ||
      entry.predicted ||
      entry.noticed ||
      entry.givenUp ||
      this._hinted.includes(entry) ||
      this._entries.get(entry.key) !== entry
    ) {
      return;
    }
    this.dequeue(entry);
    this.remove(entry);
    for (const w of entry.waiters.splice(0)) {
      w();
    }
  }

  protected demoteUnawaited(entry: Entry): void {
    if (
      entry.priority !== 0 ||
      entry.gatePins.size > 0 ||
      this._hinted.includes(entry) ||
      this._entries.get(entry.key) !== entry
    ) {
      return;
    }
    if (entry.state === "queued") {
      this.demote(entry);
    } else if (entry.state === "loading") {
      entry.priority = this.restingPriority(entry);
      this.freeSlot(entry);
    }
  }

  protected demote(entry: Entry): void {
    this.dequeue(entry);
    entry.priority = this.restingPriority(entry);
    this._queues[entry.priority]!.push(entry);
    this.discardUnwanted(entry);
  }

  protected restingPriority(entry: Entry): 1 | 2 {
    return entry.pins.size > 0 || entry.express ? 1 : 2;
  }

  protected promoteInLane(entry: Entry): void {
    if (entry.state !== "queued" || entry.priority > 1) {
      return;
    }
    const lane = this._queues[entry.priority]!;
    const from = lane.indexOf(entry);
    if (from < 0) {
      return;
    }
    const pinned = (e: Entry) =>
      entry.priority === 0 ? e.gatePins.size > 0 : e.pins.size > 0;
    let to = 0;
    while (to < from && pinned(lane[to]!)) {
      to++;
    }
    if (to < from) {
      lane.splice(from, 1);
      lane.splice(to, 0, entry);
    }
  }

  protected canStart(entry: Entry): boolean {
    const priority = entry.priority;
    if (isFilteredSvg(entry.item) && this.filtersFull()) {
      return false;
    }
    if (priority === 0) {
      const lane =
        entry.gatePins.size > 0
          ? this._maxConcurrent
          : this._maxConcurrent - this._expressSlots;
      return this._inFlightGate < lane;
    }
    if (priority >= 2 && this.gatePending()) {
      return false;
    }
    if (entry.express && isFilteredSvg(entry.item) && this.expressFiltersHeld()) {
      return false;
    }
    if (isPredictedFilter(entry) && this.predictedFilterHeld()) {
      return false;
    }
    return this._inFlightBackground < this._maxConcurrent - this._expressSlots;
  }

  protected nextToStart(queue: Entry[]): number {
    const head = queue[0];
    if (!head || this.canStart(head)) {
      return head ? 0 : -1;
    }
    const held =
      this.filtersFull() ||
      (head.express
        ? this.expressFiltersHeld()
        : head.priority > 0 && this.predictedFilterHeld());
    return held && isFilteredSvg(head.item)
      ? queue.findIndex((e) => !isFilteredSvg(e.item) && this.canStart(e))
      : -1;
  }

  protected pump(): void {
    if (this._pumping) {
      return;
    }
    this._pumping = true;
    try {
      let started = true;
      while (started) {
        started = false;
        for (let priority = 0; priority < this._queues.length; priority++) {
          const queue = this._queues[priority]!;
          const next = this.nextToStart(queue);
          if (next < 0) {
            continue;
          }
          this.start(queue.splice(next, 1)[0]!);
          started = true;
          break;
        }
      }
    } finally {
      this._pumping = false;
    }
  }

  protected freeSlot(entry: Entry): void {
    if (entry.slot === "background") {
      this._inFlightBackground--;
    } else if (entry.slot === "gate") {
      this._inFlightGate--;
    }
    entry.slot = undefined;
  }

  protected start(entry: Entry): void {
    entry.state = "loading";
    this._inFlight++;
    if (entry.priority > 0) {
      entry.slot = "background";
      this._inFlightBackground++;
    } else {
      entry.slot = "gate";
      this._inFlightGate++;
    }
    this._loading.add(entry);
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (ok: boolean, bytes: number) => {
      if (done) {
        return;
      }
      done = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      this._loading.delete(entry);
      this._inFlight--;
      this.freeSlot(entry);
      if (entry.stale || this._entries.get(entry.key) !== entry) {
        this.releasePlatform(entry);
        this.pump();
        return;
      }
      if (ok && this.undecoded(entry)) {
        this.requeue(entry);
      } else if (ok) {
        if (entry.item.kind === "image" && entry.item.layer && !isSvg(entry.item)) {
          bytes = this.imageBytes(entry);
        }
        entry.state = "resident";
        entry.givenUp = false;
        entry.bytes = bytes;
        entry.lastUsed = this._tick;
        this._bytes += bytes;
        this.promote(entry);
        for (const w of entry.waiters.splice(0)) {
          w();
        }
        this.admitPredicted(this.maybeEvict());
      } else {
        entry.attempts++;
        this.releasePlatform(entry);
        if (entry.attempts < MAX_LOAD_ATTEMPTS) {
          entry.state = "queued";
          if (
            entry.priority === 0 &&
            entry.gatePins.size === 0 &&
            !this._hinted.includes(entry)
          ) {
            this.demote(entry);
          } else {
            this._queues[entry.priority]!.push(entry);
            if (entry.gatePins.size > 0) {
              this.promoteInLane(entry);
            }
            this.discardUnwanted(entry);
          }
        } else {
          entry.state = "failed";
          entry.failedAt = this.now();
          for (const w of entry.waiters.splice(0)) {
            w();
          }
        }
      }
      this.pump();
    };
    try {
      this.load(entry).then(
        (bytes) => finish(bytes != null, bytes ?? 0),
        () => finish(false, 0),
      );
      if (this._loadTimeoutMs > 0) {
        timer = setTimeout(() => {
          timer = undefined;
          if (!done) {
            entry.attempts = MAX_LOAD_ATTEMPTS - 1;
            finish(false, 0);
          }
        }, this._loadTimeoutMs);
      }
    } catch {
      finish(false, 0);
    }
  }

  protected load(entry: Entry): Promise<number | null> {
    const item = entry.item;
    switch (item.kind) {
      case "image":
        return this.loadImage(entry, item.src);
      case "font":
        return this.loadFont(entry, item);
      case "audio":
        return this.loadAudio(entry, item.params);
      case "video":
        return this.loadVideo(entry, item.src);
    }
  }

  protected loadImage(entry: Entry, src: string): Promise<number | null> {
    return new Promise((resolve) => {
      const target = this._deps.createImage();
      entry.image = target;
      const warm = this._deps.warmImage?.(src);
      entry.warm = warm;
      target.onload = () => {
        const estimate = () => {
          if (isSvg(entry.item)) {
            return SVG_BYTES;
          }
          return this.imageBytes(entry);
        };
        const settle = () => {
          const item = entry.item;
          if (item.kind !== "image" || !item.layer || !this._deps.inspectImage) {
            resolve(estimate());
            return;
          }
          void this.inspect(entry).then((file) => {
            this.adopt(entry, file);
            resolve(estimate());
          });
        };
        let decode: Promise<void> | undefined;
        try {
          decode = target.decode?.();
        } catch {
          decode = undefined;
        }
        if (decode && typeof decode.then === "function") {
          let settled = false;
          let timer: ReturnType<typeof setTimeout> | undefined;
          const done = () => {
            if (!settled) {
              settled = true;
              if (timer !== undefined) {
                clearTimeout(timer);
              }
              settle();
            }
          };
          decode.then(done, done);
          timer = setTimeout(done, this._decodeTimeoutMs);
        } else {
          settle();
        }
      };
      target.onerror = () => resolve(null);
      target.src = src;
    });
  }

  protected bounded(inspection: Promise<void>): Promise<void> {
    if (!(this._loadTimeoutMs > 0)) {
      return inspection;
    }
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this._loadTimeoutMs);
      void inspection.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  protected promote(entry: Entry): void {
    const item = entry.item;
    if (item.kind !== "image" || !item.layer || entry.traits || entry.inspecting || !entry.image || !this._deps.inspectImage) {
      return;
    }
    entry.inspecting = this.inspect(entry).then((file) => {
      if (this._entries.get(entry.key) === entry && entry.image) {
        this.adopt(entry, file);
        this.recount(entry);
        entry.givenUp = false;
      } else {
        file.trimmed?.image.close?.();
      }
      entry.inspecting = undefined;
    });
  }

  protected inspect(entry: Entry): Promise<LayerFile> {
    const inspect = this._deps.inspectImage;
    const item = entry.item;
    const unread: LayerFile = { animated: false, profile: false, unread: true };
    if (!inspect || item.kind !== "image") {
      return Promise.resolve(unread);
    }
    return inspect(item.src, this._trimLayers && !this._whole.has(entry.key)).then(
      (file) => file ?? unread,
      () => unread,
    );
  }

  protected adopt(entry: Entry, file: LayerFile): void {
    const { trimmed, ...traits } = file;
    entry.traits = traits;
    this.closeTrimmed(entry);
    const width = entry.image?.naturalWidth ?? 0;
    const height = entry.image?.naturalHeight ?? 0;
    if (!trimmed) {
      return;
    }
    if (!this._trimLayers || this._whole.has(entry.key) || this._entries.get(entry.key) !== entry || trimmed.width !== width || trimmed.height !== height) {
      trimmed.image.close?.();
      return;
    }
    entry.trimmed = trimmed;
  }

  keepWhole(srcs: Iterable<string>): void {
    let changed = false;
    for (const src of srcs) {
      this._whole.add(src);
      const entry = this._entries.get(src);
      if (entry?.trimmed) {
        this.untrim(entry);
        changed = true;
      }
    }
    if (changed) {
      this.maybeEvict();
    }
  }

  protected untrim(entry: Entry): void {
    if (!entry.trimmed) {
      return;
    }
    entry.trimmed = undefined;
    this.recount(entry);
  }

  protected closeTrimmed(entry: Entry): void {
    const trimmed = entry.trimmed;
    entry.trimmed = undefined;
    trimmed?.image.close?.();
  }

  protected imageBytes(entry: Entry): number {
    const box = entry.trimmed?.box;
    if (box) {
      return Math.max(MIN_IMAGE_BYTES, box.width * box.height * 4);
    }
    const w = entry.image?.naturalWidth ?? 0;
    const h = entry.image?.naturalHeight ?? 0;
    return Math.max(MIN_IMAGE_BYTES, w * h * 4);
  }

  protected recount(entry: Entry): void {
    if (entry.state !== "resident" || isSvg(entry.item)) {
      return;
    }
    const bytes = this.imageBytes(entry);
    this._bytes += bytes - entry.bytes;
    entry.bytes = bytes;
  }

  protected async loadFont(
    entry: Entry,
    item: Extract<AssetItem, { kind: "font" }>,
  ): Promise<number | null> {
    const { fetchBytes, createFontFace, fonts } = this._deps;
    if (!fetchBytes || !createFontFace || !fonts) {
      return 0;
    }
    const { bytes } = await fetchBytes(item.src);
    const face = createFontFace(item.family, bytes, {
      weight: item.weight,
      style: item.style,
      stretch: item.stretch,
      display: item.display,
      unicodeRange: item.unicodeRange,
    });
    fonts.add(face);
    entry.font = face;
    await face.load?.();
    return bytes.byteLength;
  }

  protected async loadAudio(
    entry: Entry,
    params: LoadAudioPlayerParams,
  ): Promise<number | null> {
    const decode = this._deps.decodeAudio;
    if (!decode) {
      return 0;
    }
    const buffer = await decode(params);
    if (!buffer) {
      return null;
    }
    entry.audio = buffer;
    return buffer.length * buffer.numberOfChannels * 4;
  }

  protected async loadVideo(entry: Entry, src: string): Promise<number | null> {
    const { fetchBytes, createObjectURL } = this._deps;
    if (!fetchBytes || !createObjectURL) {
      return 0;
    }
    const { bytes, type } = await fetchBytes(src);
    const blob = new Blob([bytes], { type });
    entry.videoUrl = createObjectURL(blob);
    return blob.size;
  }

  protected maybeEvict(): ReadonlySet<string> | undefined {
    if (this._predictBytes <= 0 || this._prediction.incomplete) {
      return undefined;
    }
    const resident = this.unpinned();
    const drawnBytes = this._drawings.bytes();
    if (drawnBytes + bytesOf(resident) <= this._predictBytes) {
      return undefined;
    }
    const derived = this.shownAmong(resident);
    const pool = resident.filter((e) => !derived.has(e.key));
    let poolBytes = drawnBytes + bytesOf(pool);
    if (poolBytes <= this._predictBytes) {
      return derived;
    }
    const without = this.predictedWithoutRoom(derived);
    for (const e of this._prediction.dropOrder(pool, without, this._tick)) {
      if (poolBytes <= this._predictBytes) {
        break;
      }
      poolBytes -= e.bytes;
      this._prediction.noteDropped(e.key, e.file, e.bytes);
      this.remove(e);
    }
    if (poolBytes > this._predictBytes) {
      this._drawings.makeRoom();
    }
    return derived;
  }
}
