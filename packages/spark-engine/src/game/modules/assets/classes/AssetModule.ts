import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types/ProgramAddress";
import { Module } from "../../../core/classes/Module";
import { type LoadInstruction } from "../../../core/types/Instruction";
import { type Instructions } from "../../../core/types/Instructions";
import {
  AssetPinCoordinator,
  type AssetTransportHost,
} from "../pins/AssetPinCoordinator";
import {
  SceneAssetPredictor,
  type PicturePreviewPort,
} from "../predict/SceneAssetPredictor";
import {
  AssetItemResolver,
  type AssetCatalogPort,
  type AssetFontEntry,
  type AssetVideoEntry,
} from "../resolve/AssetItemResolver";
import { type AssetItem } from "../types/AssetItem";
import type { AssetsBuiltins, AssetsConfig } from "../types/AssetsBuiltins";
import { AssetsProgressMessage } from "./messages/AssetsProgressMessage";
import { ConfigureAssetsMessage } from "./messages/ConfigureAssetsMessage";
import { DrawAheadMessage } from "./messages/DrawAheadMessage";
import { type LoadAssetsMessageMap } from "./messages/LoadAssetsMessage";

export interface AssetsState {}

export type AssetsMessageMap = LoadAssetsMessageMap;

const MEGABYTE = 1024 * 1024;

export class AssetModule extends Module<
  AssetsState,
  AssetsMessageMap,
  AssetsBuiltins
> {
  protected _destroyed = false;

  protected readonly _resolver: AssetItemResolver;

  protected readonly _pins: AssetPinCoordinator;

  protected readonly _predictor: SceneAssetPredictor;

  constructor(game: AssetModule["_game"]) {
    super(game);
    this._resolver = new AssetItemResolver(this.createCatalogPort());
    this._pins = new AssetPinCoordinator(this._resolver, this.createTransportHost());
    this._predictor = new SceneAssetPredictor(this._resolver, this.createPreviewPort());
  }

  protected createCatalogPort(): AssetCatalogPort {
    const self = this;
    return {
      getImageSrcsByName: (name) => self._game.module.ui.getImageSrcsByName(name),
      layeredImageFiles: (name) => self._game.module.ui.layeredImageFiles(name),
      getFontNamesForLayout: (name) => self._game.module.ui.getFontNamesForLayout(name),
      clearedPictureNames: (beat) => self._game.module.ui.clearedPictureNames(beat),
      resolveAudioLoadParams: (ch, names) => self._game.module.audio.resolveLoadParams(ch, names),
      get videos() {
        return (self.context as Record<string, unknown>)?.["video"] as
          | Record<string, AssetVideoEntry | undefined>
          | undefined;
      },
      get fonts() {
        return (self.context as Record<string, unknown>)?.["font"] as
          | Record<string, AssetFontEntry | undefined>
          | undefined;
      },
      get rawAssetsConfig() {
        return self.context.config?.["assets"];
      },
    };
  }

  protected createTransportHost(): AssetTransportHost {
    const self = this;
    return {
      get destroyed() { return self._destroyed; },
      get silent() { return self.silent; },
      get previewing() { return self.previewing; },
      get timed() { return self.timed; },
      get sceneAssets() { return self._game.program.sceneAssets; },
      hasWorld: (name) => {
        const worlds = (self.context as Record<string, any>)?.["world"];
        return Boolean(typeof worlds?.[name]?.src === "string" && worlds[name].src);
      },
      loadWorld: (name) => self._game.module.world.loadWorld(name),
      beginLoading: (tr, scene) => self._game.module.ui.beginLoading(tr, scene),
      updateLoading: (progress) => self._game.module.ui.updateLoading(progress),
      endLoading: () => self._game.module.ui.endLoading(),
      nextTriggerId: () => self.nextTriggerId(),
      enableTrigger: (id) => self.enableTrigger(id),
      get epoch() { return self._game.connection.epoch; },
      now: () => self.context.system.now(),
      setTimeout: (fn, ms) => self.context.system.setTimeout(fn, ms),
      emit: (msg) => self.emit(msg),
    };
  }

  protected createPreviewPort(): PicturePreviewPort {
    const self = this;
    return {
      get program() { return self._game.program; },
      get locator() { return self._game.locator; },
      get context() { return self.context as object; },
      get layerFallback() {
        return (self.context.config as Record<string, any> | undefined)?.[
          "interpreter"
        ]?.["fallbacks"]?.["layer"] as string | undefined;
      },
      isSceneLoadPinned: (flow) => self._pins.hasLoadPin(flow),
      shown: (target) => self._game.module.ui.image.shown(target),
      stylePictures: () => self._game.module.ui.stylePictures(),
      getFraming: (name) => self._game.module.ui.getFraming(name),
      effectScale: (event) => self._game.module.ui.image.effectScale(event),
      predictPicture: (assets) => self._game.module.ui.image.predict(assets),
    };
  }

  protected get _layoutPins(): Set<string> {
    return this._pins.layoutPins;
  }

  protected get _previewWindow(): { flow: string; index: number } | null {
    return this._predictor.previewWindow;
  }

  protected set _previewWindow(value: { flow: string; index: number } | null) {
    this._predictor.previewWindow = value;
  }

  override getStored() {
    return [];
  }

  get config(): AssetsConfig {
    return this._resolver.config;
  }

  protected get silent(): boolean {
    return this._destroyed || Boolean(this.context.system.simulating);
  }

  protected get previewing(): boolean {
    return Boolean(this.context.system.previewing);
  }

  protected get timed(): boolean {
    return !this.previewing;
  }

  protected get anchorAddress(): ProgramAddress | null | undefined {
    const previewing = this.context.system.previewing;
    return typeof previewing === "number" ? previewing : this._game.executingAddress;
  }

  protected previewAnchorIn(scene: string): ProgramAddress | undefined {
    const anchor = this.anchorAddress;
    return anchor != null && this._game.sceneOf(anchor) === scene ? anchor : undefined;
  }

  resolveImageItems(names: Iterable<string>): AssetItem[] {
    return this._resolver.resolveImageItems(names);
  }

  resolveAudioItems(names: Iterable<string>): AssetItem[] {
    return this._resolver.resolveAudioItems(names);
  }

  resolveFontItems(layoutNames: Iterable<string>): AssetItem[] {
    return this._resolver.resolveFontItems(layoutNames);
  }

  releaseAbandonedGates(): void {
    this._pins.releaseAbandonedGates();
  }

  prepareBeat(instructions: Instructions): number | null {
    return this._pins.prepareBeat(instructions);
  }

  prepareLayout(name: string): Promise<void> | undefined {
    return this._pins.prepareLayout(name);
  }

  releaseLayout(name: string): void {
    this._pins.releaseLayout(name);
  }

  retireLayout(name: string): string | undefined {
    return this._pins.retireLayout(name);
  }

  releaseRetiredLayout(pin: string): void {
    this._pins.releaseRetiredLayout(pin);
  }

  notice(kind: "image" | "audio", names: string[]): void {
    if (this.silent || names.length === 0) {
      return;
    }
    if (kind === "image") {
      if (this._game.holdingFlush) {
        return;
      }
      const items = this.resolveImageItems(names).filter(
        (item) => this.timed || item.kind !== "video",
      );
      this._pins.prefetch(items, 2);
    } else if (this.timed) {
      this._pins.prefetch(this.resolveAudioItems(names), 2);
    }
  }

  protected predictFrom(
    flow: string,
    address: ProgramAddress | null | undefined,
    inclusive: boolean,
  ): void {
    for (const batch of this._predictor.predictFrom(flow, address, inclusive, this.timed)) {
      this._pins.prefetch(batch.items, batch.priority);
    }
  }

  protected predictAround(
    flow: string,
    address: ProgramAddress | null | undefined,
    wholeScene: boolean,
  ): void {
    for (const batch of this._predictor.predictAround(flow, address, wholeScene, this.timed)) {
      this._pins.prefetch(batch.items, batch.priority);
    }
  }

  onBeatSettled(): void {
    if (this.silent) {
      return;
    }
    const flow = this._game.sceneTracker.current;
    const entry = flow ? this._game.program.sceneAssets?.[flow] : undefined;
    const previewing = this.previewing;
    const pictures =
      flow && entry
        ? this._predictor.drawAheadPictures(flow, entry, {
            previewing,
            previewAnchor: previewing ? this.previewAnchorIn(flow) : undefined,
            executingAddress: this._game.executingAddress,
          })
        : [];
    void this.emit(DrawAheadMessage.type.notification({ pictures }));
  }

  onBeatDisplayed(): void {
    this._pins.releasePendingBeatPins();
    if (this.silent) {
      return;
    }
    const flow = this._game.sceneTracker.current;
    if (!flow) {
      return;
    }
    if (this.previewing) {
      this.predictAround(flow, this.previewAnchorIn(flow), false);
    } else {
      this.predictFrom(flow, this._game.executingAddress, false);
    }
  }

  runLoad(loads: LoadInstruction[]): number {
    return this._pins.runLoad(loads);
  }

  override async onConnected(): Promise<void> {
    this._destroyed = false;
    if (this.silent) {
      return;
    }
    const config = this.config;
    void this.emit(
      ConfigureAssetsMessage.type.notification({
        predictBytes: Math.max(0, config.predict_cache_size) * MEGABYTE,
        loadBytes: Math.max(0, config.load_cache_size) * MEGABYTE,
        trimLayers: config.trim_layers,
        beatTimeout: config.beat_timeout,
      }),
    );
    await this._pins.gateRestore(this._game.module.ui.restoredPictureNames());
  }

  async onRedisplay(shown: string[]): Promise<void> {
    this._destroyed = false;
    if (this.silent) {
      return;
    }
    const showing = new Set(shown);
    const names = this._game.module.ui
      .restoredPictureNames()
      .filter((name) => !showing.has(name));
    if (names.length === 0) {
      return;
    }
    await this._pins.gateRestore(names);
  }

  onSceneMapChanged(): void {
    this._predictor.clearPreviewWindow();
  }

  override async onRestore(): Promise<void> {
    this._pins.completeRestore();
  }

  gatePreviewBeat(instructions: Instructions | null, playing = false) {
    return this._pins.gatePreviewBeat(instructions, (timeoutSeconds, wanted) =>
      this._game.module.audio.whenBeatAudioLoaded(
        instructions?.audio,
        playing,
        timeoutSeconds,
        wanted,
      ),
    );
  }

  override onEnterScene(scene: string, _previous: string | null, stack: string[]): void {
    if (this.silent) {
      return;
    }
    this._pins.dropUnstackedScenePins(scene, stack);
    if (this.previewing) {
      this.predictAround(scene, this.previewAnchorIn(scene), true);
    } else {
      this.predictFrom(scene, this._game.executingAddress, true);
    }
  }

  override onProgramUpdate(): void {
    this._predictor.resetProgramCache();
    this._resolver.clearFontCache();
  }

  override onReceiveNotification(msg: NotificationMessage): void {
    if (AssetsProgressMessage.type.isNotification(msg)) {
      this._pins.recordProgress(msg.params);
    }
  }

  override onDestroy(): void {
    this._pins.releaseAll();
    this._resolver.clearFontCache();
    this._predictor.clearPreviewWindow();
    this._destroyed = true;
  }
}
