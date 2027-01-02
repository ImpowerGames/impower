import { ownEntry } from "../../../core/utils/ownEntry";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { type SceneAssets } from "@impower/sparkdown/src/compiler/types";
import { type LoadInstruction } from "../../../core/types/Instruction";
import { type Instructions } from "../../../core/types/Instructions";
import { GiveUpAssetsMessage } from "../classes/messages/GiveUpAssetsMessage";
import { LoadAssetsMessage } from "../classes/messages/LoadAssetsMessage";
import { PrefetchAssetsMessage } from "../classes/messages/PrefetchAssetsMessage";
import { ReleaseAssetsMessage } from "../classes/messages/ReleaseAssetsMessage";
import { type AssetItemResolver, type PredictedMedia } from "../resolve/AssetItemResolver";
import { assetItemKey, type AssetItem } from "../types/AssetItem";
import { type AssetsProgressParams } from "../types/AssetsProgressParams";
import { type LoadAssetsResult } from "../types/LoadAssetsResult";
import { loadingBeats } from "../utils/loadingBeats";

const EMPTY_RESULT: LoadAssetsResult = { loaded: [], failed: [], pinned: [] };

export interface AssetTransportHost {
  readonly destroyed: boolean;
  readonly silent: boolean;
  readonly previewing: boolean;
  readonly skipping: boolean;
  readonly timed: boolean;
  readonly media: PredictedMedia;
  readonly sceneAssets: Record<string, SceneAssets> | undefined;
  hasWorld(name: string): boolean;
  loadWorld(name: string): Promise<unknown>;
  beginLoading(transition: string | undefined, scene: string | undefined): void;
  updateLoading(progress: { loaded: number; total: number }): void;
  endLoading(): Promise<void>;
  nextTriggerId(): number;
  enableTrigger(id: number): void;
  readonly epoch: number;
  now(): number;
  setTimeout(handler: () => void, timeoutMs: number): unknown;
  emit<M extends string, P, R>(
    msg: RequestMessage<M, P, R> | NotificationMessage<M, P>,
  ): Promise<R>;
}

const MIN_PREVIEW_WAIT_SECONDS = 0.1;

const PREVIEW_UPDATE_GAP_MS = 1000;

interface CollectedLoadPlan {
  names: string[];
  pins: string[];
  tasks: Promise<unknown>[];
  transition: string | undefined;
}

export interface PredictedBatch {
  items: AssetItem[];
  priority: 1 | 2 | 3;
  lines?: number[];
}

export class AssetPinCoordinator {
  protected readonly _resolver: AssetItemResolver;

  protected readonly _host: AssetTransportHost;

  protected readonly _loadPins = new Set<string>();

  protected readonly _layoutPins = new Set<string>();

  protected readonly _retiringPins = new Set<string>();

  protected _retiredLayouts = 0;

  protected readonly _pendingBeatPins = new Set<string>();

  protected readonly _keptBeatPins = new Set<string>();

  protected _reachedLoads: string[] = [];

  protected _shownLoads: string[] = [];

  protected _predicted: string | undefined = "[]";

  protected _predictedAfter?: number;

  protected _linesShown = 0;

  protected _hinted: string | undefined;

  protected _hintAnswer: string | undefined;

  protected _restorePending = false;

  protected _previewWait?: {
    epoch: number;
    since: number;
    waits: number;
    lastEnded: number;
  };

  protected _previewGates = 0;

  protected readonly _previewPins = new Set<string>();

  protected readonly _abandonedPins = new Set<string>();

  protected readonly _progress = new Map<
    string,
    { loaded: number; failed: number; total: number }
  >();

  protected _activeLoadPins: string[] | null = null;

  protected readonly _warned = new Set<string>();

  constructor(resolver: AssetItemResolver, host: AssetTransportHost) {
    this._resolver = resolver;
    this._host = host;
  }

  isSceneLoaded(flow: string): boolean {
    return this._loadPins.has(flow) || this._shownLoads.includes(flow);
  }

  showReachedLoads(): void {
    this._shownLoads = this._reachedLoads;
    this._reachedLoads = [];
  }

  get layoutPins(): Set<string> {
    return this._layoutPins;
  }

  request(
    items: AssetItem[],
    priority: 0 | 1,
    pin: string,
  ): Promise<LoadAssetsResult> {
    if (items.length === 0 || this._host.destroyed) {
      return Promise.resolve(EMPTY_RESULT);
    }
    return this._host.emit(
      LoadAssetsMessage.type.request({ items, priority, pin }),
    );
  }

  prefetch(items: AssetItem[], priority: 2 | 3): void {
    if (items.length === 0 || this._host.destroyed) {
      return;
    }
    void this._host.emit(
      PrefetchAssetsMessage.type.notification({ items, priority }),
    );
  }

  protected listed(
    batches: readonly PredictedBatch[],
  ): PredictedBatch[] {
    const listed: PredictedBatch[] = [
      ...batches,
      ...this._shownLoads.flatMap((name) => {
        const entry = ownEntry(this._host.sceneAssets, name);
        return entry
          ? [{ items: this.sceneLoadItems(entry), priority: 2 as const }]
          : [];
      }),
    ];
    return listed
      .filter(({ items }) => items.length > 0)
      .map(({ items, priority, lines }) => ({ items, priority, lines }));
  }

  hasPredicted(batches: readonly PredictedBatch[]): boolean {
    return JSON.stringify(this.listed(batches)) === this._predicted;
  }

  countShownLine(): void {
    this._linesShown += 1;
  }

  shownLines(entering = false): { linesShown?: number } {
    if (this._host.previewing) {
      return {};
    }
    const linesShown = this._linesShown + (entering ? 1 : 0);
    return linesShown > 0 ? { linesShown } : {};
  }

  predict(batches: readonly PredictedBatch[], entering = false): void {
    const predicted = this.listed(batches);
    const list = JSON.stringify(predicted);
    const { linesShown } = this.shownLines(entering);
    const counted = predicted.length === 0 || linesShown === this._predictedAfter;
    if (this._host.destroyed || (list === this._predicted && counted)) {
      return;
    }
    this._predicted = list;
    this._predictedAfter = linesShown;
    if (predicted.length === 0) {
      predicted.push({ items: [], priority: 2 });
    }
    predicted.forEach(({ items, priority, lines }, index) => {
      void this._host.emit(
        PrefetchAssetsMessage.type.notification({
          items,
          priority,
          replace: index === 0,
          ...(lines ? { lines } : {}),
          ...(index < predicted.length - 1 ? { more: true } : {}),
          ...(index === 0 && linesShown ? { linesShown } : {}),
        }),
      );
    });
  }

  acceptHint(batches: readonly PredictedBatch[]): boolean {
    const hinted = JSON.stringify(batches);
    const answered =
      this._hintAnswer === undefined || this._hintAnswer === this._predicted;
    if (this.hasPredicted(batches) || (hinted === this._hinted && answered)) {
      return false;
    }
    this.forgetPrediction();
    this._hinted = hinted;
    return true;
  }

  answerHint(): void {
    this._hintAnswer ??= this._predicted;
  }

  forgetPrediction(): void {
    this._predicted = undefined;
    this._hinted = undefined;
    this._hintAnswer = undefined;
  }

  release(pins: string[], drop: boolean): void {
    if (pins.length === 0 || this._host.destroyed) {
      return;
    }
    for (const pin of pins) {
      this._progress.delete(pin);
    }
    void this._host.emit(
      ReleaseAssetsMessage.type.notification({ pins, drop }),
    );
  }

  protected giveUp(pin: string): void {
    if (this._host.destroyed) {
      return;
    }
    void this._host.emit(GiveUpAssetsMessage.type.notification({ pin }));
  }

  releaseAbandoned(pins?: string[]): void {
    const going = (pins ?? [...this._abandonedPins]).filter((pin) =>
      this._abandonedPins.delete(pin),
    );
    if (going.length > 0) {
      this.release(going, false);
    }
  }

  releaseAbandonedGates(): void {
    this.releaseAbandoned();
  }

  warnOnce(key: string, message: string): void {
    if (this._warned.has(key)) {
      return;
    }
    this._warned.add(key);
    console.warn(`spark-engine: ${message}`);
  }

  protected waitSeconds(): number {
    const limit = this._resolver.config.beat_timeout;
    if (!this._host.previewing || limit === 0) {
      return limit;
    }
    const { epoch } = this._host;
    const now = this._host.now();
    let wait = this._previewWait;
    if (
      wait?.epoch !== epoch ||
      (wait.waits === 0 && now - wait.lastEnded > PREVIEW_UPDATE_GAP_MS)
    ) {
      wait = { epoch, since: now, waits: 0, lastEnded: now };
      this._previewWait = wait;
    }
    return Math.max(
      Math.min(limit, MIN_PREVIEW_WAIT_SECONDS),
      limit - (now - wait.since) / 1000,
    );
  }

  protected async waitWithinUpdate(
    items: AssetItem[],
    pin: string,
    what: string,
  ): Promise<void> {
    const seconds = this.waitSeconds();
    const wait = this._previewWait;
    if (wait) {
      wait.waits += 1;
    }
    await this.ensureResident(items, 0, pin, seconds, what);
    if (wait) {
      wait.waits -= 1;
      wait.lastEnded = this._host.now();
    }
  }

  ensureResident(
    items: AssetItem[],
    priority: 0 | 1,
    pin: string,
    timeoutSeconds: number,
    what: string,
    wanted: () => boolean = () => true,
  ): Promise<{ timedOut: boolean; result: LoadAssetsResult | null }> {
    if (items.length === 0 || this._host.destroyed) {
      return Promise.resolve({ timedOut: false, result: EMPTY_RESULT });
    }
    return new Promise((resolve) => {
      let settled = false;
      this.request(items, priority, pin).then(
        (result) => {
          if (settled) {
            return;
          }
          settled = true;
          if (result.failed.length > 0 && wanted()) {
            this.warnOnce(
              `failed:${result.failed.join(",")}`,
              `${what}: could not load ${result.failed.join(", ")}`,
            );
          }
          resolve({ timedOut: false, result });
        },
        () => {
          if (settled) {
            return;
          }
          settled = true;
          resolve({ timedOut: false, result: null });
        },
      );
      if (timeoutSeconds > 0) {
        this._host.setTimeout(() => {
          if (settled) {
            return;
          }
          settled = true;
          this.giveUp(pin);
          if (!this._host.destroyed && wanted()) {
            console.warn(
              `spark-engine: ${what} timed out after ${Math.round(timeoutSeconds * 10) / 10}s waiting for ${items
                .map(assetItemKey)
                .join(", ")}`,
            );
          }
          resolve({ timedOut: true, result: null });
        }, timeoutSeconds * 1000);
      }
    });
  }

  prepareBeat(instructions: Instructions, playing = false): number | null {
    if (this._host.silent) {
      return null;
    }
    const names = this._resolver.imageNamesOf(instructions, this._host.timed, playing);
    const items = this._resolver.resolveImageItems(names);
    if (items.length === 0) {
      this.releaseAbandoned();
      return null;
    }
    const id = this._host.nextTriggerId();
    const pin = `beat:${id}`;
    this._pendingBeatPins.add(pin);
    void this.ensureResident(
      items,
      0,
      pin,
      this._resolver.config.beat_timeout,
      "a line's images",
    ).then(() => {
      this._host.enableTrigger(id);
    });
    this.releaseAbandoned();
    return id;
  }

  keepBeatPins(): void {
    this._pendingBeatPins.forEach((pin) => this._keptBeatPins.add(pin));
    this._pendingBeatPins.clear();
  }

  releaseKeptBeatPins(): void {
    if (this._keptBeatPins.size > 0) {
      const pins = [...this._keptBeatPins];
      this._keptBeatPins.clear();
      this.release(pins, false);
    }
  }

  releasePendingBeatPins(): void {
    this.keepBeatPins();
    this.releaseKeptBeatPins();
  }

  prepareLayout(name: string, showing = name): Promise<void> | undefined {
    if (this._host.silent || !name) {
      return undefined;
    }
    const items = this._resolver.resolveFontItems([name]);
    if (items.length === 0) {
      return undefined;
    }
    this._layoutPins.add(showing);
    return this.waitWithinUpdate(
      items,
      `layout:${showing}`,
      `layout "${name}" fonts`,
    );
  }

  releaseLayout(showing: string): void {
    if (this._layoutPins.delete(showing)) {
      this.release([`layout:${showing}`], false);
    }
  }

  releaseLayoutsExcept(kept: ReadonlySet<string>): void {
    const going = [...this._layoutPins].filter((showing) => !kept.has(showing));
    going.forEach((showing) => this._layoutPins.delete(showing));
    this.release(going.map((showing) => `layout:${showing}`), false);
  }

  retireLayout(name: string, showing = name): string | undefined {
    if (!this._layoutPins.delete(showing)) {
      return undefined;
    }
    this._retiredLayouts += 1;
    const pin = `layout:${showing}:retiring:${this._retiredLayouts}`;
    this._retiringPins.add(pin);
    void this.request(this._resolver.resolveFontItems([name]), 0, pin).catch(
      () => {},
    );
    this.release([`layout:${showing}`], false);
    return pin;
  }

  releaseRetiredLayout(pin: string): void {
    if (this._retiringPins.delete(pin)) {
      this.release([pin], false);
    }
  }

  async gateRestore(names: string[]): Promise<void> {
    const items = this._resolver
      .resolveImageItems(names)
      .filter((item) => this._host.timed || item.kind !== "video");
    this._restorePending = true;
    await this.waitWithinUpdate(items, "restore", "restore");
  }

  completeRestore(): void {
    if (this._restorePending) {
      this._restorePending = false;
      this.release(["restore"], false);
    }
  }

  gatePreviewBeat(
    instructions: Instructions | null,
    loadAudio?: (
      timeoutSeconds: number,
      wanted: () => boolean,
    ) => Promise<unknown> | undefined,
    playing = false,
  ): {
    settled: Promise<unknown>;
    release: () => void;
    abandon: () => void;
  } | null {
    if (this._host.silent) {
      return null;
    }
    const items = instructions
      ? this._resolver
          .resolveImageItems(
            this._resolver.imageNamesOf(instructions, this._host.timed, playing),
          )
          .filter((item) => this._host.timed || item.kind !== "video")
      : [];
    const waitSeconds = this.waitSeconds();
    this._previewWait = undefined;
    let abandoned = false;
    const audio = loadAudio?.(waitSeconds, () => !abandoned);
    if (items.length === 0 && !audio) {
      this.releaseAbandoned();
      return null;
    }
    this._previewGates += 1;
    const pin = `preview:${this._previewGates}`;
    if (items.length > 0) {
      this._previewPins.add(pin);
    }
    const pictures = this.ensureResident(
      items,
      0,
      pin,
      waitSeconds,
      "preview",
      () => this._previewPins.has(pin),
    );
    const settled = Promise.all([pictures, audio]);
    this.releaseAbandoned();
    return {
      settled,
      release: () => {
        if (this._previewPins.delete(pin)) {
          this.release([pin], false);
        }
      },
      abandon: () => {
        abandoned = true;
        if (this._previewPins.delete(pin)) {
          this._abandonedPins.add(pin);
          void pictures.then(() => this.releaseAbandoned([pin]));
        }
      },
    };
  }

  dropUnstackedScenePins(scene: string, stack: readonly string[]): void {
    const keep = new Set([scene, ...stack]);
    const drop = [...this._loadPins].filter((flow) => !keep.has(flow));
    if (drop.length > 0) {
      for (const flow of drop) {
        this._loadPins.delete(flow);
      }
      this.release(
        drop.map((flow) => `load:${flow}`),
        true,
      );
    }
  }

  protected sceneLoadItems(entry: SceneAssets): AssetItem[] {
    const { load_distance } = this._resolver.config;
    const beats =
      load_distance > 0
        ? loadingBeats(entry).slice(0, load_distance)
        : loadingBeats(entry);
    return this._resolver.itemsForBeats(beats, this._host.media);
  }

  protected enqueueSceneLoad(
    name: string,
    entry: SceneAssets,
    pins: string[],
    tasks: Promise<unknown>[],
  ): void {
    if (this._host.previewing) {
      this._reachedLoads.push(name);
      return;
    }
    const items = this.sceneLoadItems(entry);
    if (items.length === 0) {
      return;
    }
    const pin = `load:${name}`;
    this._loadPins.add(name);
    pins.push(pin);
    tasks.push(
      this.request(items, 1, pin).then((result) => {
        if (result.pinned.length < result.loaded.length) {
          this.warnOnce(
            `budget:${name}`,
            `scene "${name}" exceeds load_cache_size; the rest streams as it is reached`,
          );
        }
        if (result.failed.length > 0) {
          this.warnOnce(
            `failed:${result.failed.join(",")}`,
            `load ${name}: could not load ${result.failed.join(", ")}`,
          );
        }
      }),
    );
  }

  protected collectLoadPlan(
    loads: readonly LoadInstruction[],
  ): CollectedLoadPlan {
    const sceneAssets = this._host.sceneAssets ?? {};
    const tasks: Promise<unknown>[] = [];
    const pins: string[] = [];
    const names: string[] = [];
    let transition: string | undefined;
    for (const load of loads) {
      const name = load.name;
      if (!name) {
        continue;
      }
      transition ??= load.using;
      const entry = ownEntry(sceneAssets, name);
      const hasWorld = this._host.hasWorld(name);
      if (!entry && !hasWorld) {
        this.warnOnce(
          `load:${name}`,
          `load: nothing named "${name}" (no scene or world)`,
        );
        continue;
      }
      names.push(name);
      if (entry) {
        this.enqueueSceneLoad(name, entry, pins, tasks);
      }
      if (hasWorld && !this._host.previewing) {
        tasks.push(this._host.loadWorld(name));
      }
    }
    return { names, pins, tasks, transition };
  }

  protected awaitLoadCompletion(
    id: number,
    plan: CollectedLoadPlan,
    loadTimeout: number,
  ): void {
    this._activeLoadPins = plan.pins;
    this._host.beginLoading(plan.transition, plan.names[0]);
    let finished = false;
    const finish = () => {
      if (finished) {
        return;
      }
      finished = true;
      if (this._activeLoadPins === plan.pins) {
        this._activeLoadPins = null;
      }
      if (this._host.destroyed) {
        return;
      }
      this._host.endLoading().then(
        () => this._host.enableTrigger(id),
        () => this._host.enableTrigger(id),
      );
    };
    if (plan.tasks.length === 0) {
      finish();
      return;
    }
    if (loadTimeout > 0) {
      this._host.setTimeout(() => {
        if (!finished) {
          if (!this._host.destroyed) {
            console.warn(
              `spark-engine: load timed out after ${loadTimeout}s; continuing`,
            );
          }
          finish();
        }
      }, loadTimeout * 1000);
    }
    Promise.all(plan.tasks).then(finish, finish);
  }

  runLoad(loads: LoadInstruction[]): number {
    const id = this._host.nextTriggerId();
    if (this._host.silent) {
      this._host.enableTrigger(id);
      return id;
    }
    const plan = this.collectLoadPlan(loads);
    if (this._host.previewing || this._host.skipping) {
      this._host.enableTrigger(id);
      return id;
    }
    this.awaitLoadCompletion(id, plan, this._resolver.config.load_timeout);
    return id;
  }

  recordProgress(params: AssetsProgressParams): void {
    const { pin, loaded, failed, total } = params;
    const active = this._activeLoadPins;
    if (!active || !active.includes(pin)) {
      return;
    }
    this._progress.set(pin, { loaded, failed, total });
    let loadedSum = 0;
    let totalSum = 0;
    for (const p of active) {
      const progress = this._progress.get(p);
      if (progress) {
        loadedSum += progress.loaded + progress.failed;
        totalSum += progress.total;
      }
    }
    this._host.updateLoading({
      loaded: loadedSum,
      total: totalSum,
    });
  }

  releaseAll(): void {
    const pins = [
      ...(this._restorePending ? ["restore"] : []),
      ...this._pendingBeatPins,
      ...this._keptBeatPins,
      ...this._previewPins,
      ...this._abandonedPins,
      ...[...this._loadPins].map((flow) => `load:${flow}`),
      ...[...this._layoutPins].map((name) => `layout:${name}`),
      ...this._retiringPins,
    ];
    if (pins.length > 0) {
      this.release(pins, false);
    }
    this._restorePending = false;
    this._pendingBeatPins.clear();
    this._keptBeatPins.clear();
    this._previewPins.clear();
    this._abandonedPins.clear();
    this._loadPins.clear();
    this._reachedLoads = [];
    this._shownLoads = [];
    this._layoutPins.clear();
    this._retiringPins.clear();
    this._progress.clear();
    this._warned.clear();
    this._activeLoadPins = null;
  }
}
