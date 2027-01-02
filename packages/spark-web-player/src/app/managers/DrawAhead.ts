import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { StreamMessage } from "../../../../spark-engine/src/game/core/classes/Connection";
import { BatchElementsMessage, isPlainBatch } from "../../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import type { DrawAheadPicture } from "@impower/spark-engine/src/game/modules/assets/classes/messages/DrawAheadMessage";
import { drawsOnCanvas } from "../../../../spark-engine/src/game/modules/assets/utils/drawsOnCanvas";
import { morphPlaysKey } from "../../../../spark-engine/src/game/modules/assets/utils/morphPlaysKey";
import type { AskedDrawing, MorphPlayback, PoseTexts } from "../morph/MorphPlayback";
import { standsStill } from "../utils/remainingMs";

export interface AheadDrawing {
  readonly drawn: boolean;
  readonly span?: HTMLElement;
  whenDrawn(): Promise<void>;
  dispose(): void;
}

export interface DrawAheadHost {
  overlay(): HTMLElement | undefined;
  morphs(): MorphPlayback | undefined;
  busy(): boolean;
  seconds(): number;
  box(picture: DrawAheadPicture): string;
  kinds(picture: DrawAheadPicture): string;
  mount(picture: DrawAheadPicture): AheadDrawing[];
  unmount(layers: AheadDrawing[]): void;
}

export interface DrawAheadReach {
  zoom: number;
  scale: number;
}

interface DrawAheadWork {
  key: string;
  box: string;
  drawings: Map<string, AskedDrawing>;
  texts: PoseTexts;
}

const BUSY_RETRY_MS = 100;

const HALTS_DRAWING_AHEAD = new Set([
  "ui/batch",
  "ui/reconcile-begin",
  "ui/reconcile-sweep",
  "ui/create",
  "ui/destroy",
  "ui/move",
  "ui/layout",
  "ui/theme",
  "ui/write-image",
]);

const INTERRUPTS_DRAWING_AHEAD = new Set(["ui/update", "ui/animate", "ui/presence", "ui/write-text"]);

const reachKey = (target: string, background: string) => `${target}\n${background}`;

const drawnKey = (picture: DrawAheadPicture) => `${reachKey(picture.target, picture.content.background)}\n${morphPlaysKey(picture.content)}\n${picture.zoom}\n${picture.scale}`;

const paintsAgain = ({ distance, content }: DrawAheadPicture) => distance <= 1 && !drawsOnCanvas(content);

const heldBack = (animation: Animation): boolean => {
  let el: Element | null | undefined = (animation.effect as KeyframeEffect | null)?.target;
  while (el && !(el as Element & { __sdHeldReveal?: unknown }).__sdHeldReveal) el = el.parentElement;
  return !!el;
};

const moving = (animation: Animation): boolean => {
  if (animation.playState !== "running" || standsStill(animation) || heldBack(animation)) return false;
  const end = animation.effect?.getComputedTiming?.().endTime;
  return typeof end === "number" && Number.isFinite(end);
};

export class DrawAhead {
  protected queue: DrawAheadPicture[] = [];
  protected reaches = new Map<string, DrawAheadReach>();
  protected drawn = new Map<string, { drawings: Map<string, AskedDrawing>; box: string; kinds: string; finished: boolean; texts: PoseTexts }>();
  protected listed = new Map<string, DrawAheadPicture>();
  protected unfinished?: DrawAheadWork;
  protected changed = false;
  protected run = 0;
  protected current?: { picture: DrawAheadPicture; layers: AheadDrawing[]; work: DrawAheadWork };
  protected abort?: { run: number; stopped: Promise<void>; stop: () => void };
  protected unlisten?: () => void;
  protected holds = 0;
  protected held?: DrawAheadPicture[];
  protected listedAfter = 0;
  protected epoch?: number;
  previewing = false;

  constructor(protected host: DrawAheadHost) {}

  receive(received: DrawAheadPicture[], previewing = false, linesShown = 0, epoch?: number) {
    this.halt();
    this.epoch = epoch;
    this.listedAfter = linesShown;
    this.previewing = previewing;
    this.reaches = new Map();
    for (const { target, content, zoom, scale } of received) {
      const known = this.reachOf(target, content.background);
      this.reaches.set(reachKey(target, content.background), { zoom: Math.max(zoom, known?.zoom ?? 1), scale: Math.max(scale, known?.scale ?? 1) });
    }
    const pictures = received.map((picture) => ({ ...picture, ...this.reachOf(picture.target, picture.content.background) }));
    const listed = new Map(pictures.map((picture) => [drawnKey(picture), picture]));
    const changed = listed.size !== this.listed.size || [...listed.keys()].some((key) => !this.listed.has(key));
    this.listed = listed;
    this.changed ||= changed;
    const applied = !this.host.busy();
    if (applied) this.forgetUnlisted();
    const queue = [...pictures].sort((a, b) => a.distance - b.distance);
    if (queue.length === 0 && applied) {
      this.held = undefined;
      this.claimDrawings();
      this.host.morphs()?.endForecast();
      return;
    }
    if (this.holds > 0) {
      this.held = queue;
      return;
    }
    this.start(queue);
  }

  arrives(msg: RequestMessage | NotificationMessage, received: boolean) {
    const halts = HALTS_DRAWING_AHEAD.has(msg.method);
    if (!halts && !INTERRUPTS_DRAWING_AHEAD.has(msg.method)) return;
    const batch = BatchElementsMessage.type.isNotification(msg);
    const startsLine = batch && !isPlainBatch(msg.params);
    const { epoch } = msg as StreamMessage;
    const sameDisplay = epoch === this.epoch && (this.previewing ? epoch !== undefined : batch || msg.method === "ui/write-image");
    if (halts && !received && (startsLine || !sameDisplay)) this.halt();
    else this.interrupt();
  }

  hold() {
    this.holds += 1;
    if (this.holds > 1) return;
    const queue = this.current ? [this.current.picture, ...this.queue] : this.queue;
    this.halt();
    this.held = queue.length > 0 ? queue : undefined;
  }

  release() {
    if (this.holds === 0) return;
    this.holds -= 1;
    if (this.holds > 0) return;
    const queue = this.held;
    this.held = undefined;
    if (queue) this.start(queue);
  }

  protected forgetUnlisted() {
    for (const key of [...this.drawn.keys()]) if (!this.listed.has(key)) this.drawn.delete(key);
    if (this.unfinished && !this.listed.has(this.unfinished.key)) this.unfinished = undefined;
  }

  protected claimDrawings() {
    const claims: { drawings: Map<string, AskedDrawing>; distance: number }[] = [];
    for (const [key, picture] of this.listed) {
      const box = this.host.box(picture);
      for (const work of [this.drawn.get(key), this.unfinished?.key === key ? this.unfinished : undefined]) {
        if (work?.box === box) claims.push({ drawings: work.drawings, distance: picture.distance });
      }
    }
    const morphs = this.host.morphs();
    if (morphs) {
      morphs.keptPoseText = this.keptText;
      morphs.listedAfter = this.listedAfter;
    }
    morphs?.beginForecast(claims, this.changed, [...this.listed.values()].filter(({ content }) => drawsOnCanvas(content)).map(({ distance }) => distance));
    this.changed = false;
  }

  protected keptText = (key: string): string | undefined => {
    for (const work of [this.current?.work, this.unfinished, ...this.drawn.values()]) {
      const text = work?.texts.get(key);
      if (text !== undefined) return text;
    }
    return undefined;
  };

  interrupt() {
    if (!this.current) return;
    const queue = [this.current.picture, ...this.queue];
    this.halt();
    this.start(queue);
  }

  protected start(queue: DrawAheadPicture[]) {
    this.queue = queue;
    let stop = () => {};
    const stopped = new Promise<void>((resolve) => (stop = resolve));
    this.abort = { run: this.run, stopped, stop };
    this.listen();
    void this.drawAll(this.run);
  }

  reachOf(target: string, background: string): DrawAheadReach | undefined {
    return this.reaches.get(reachKey(target, background));
  }

  halt() {
    this.run += 1;
    this.queue = [];
    this.held = undefined;
    this.abort?.stop();
    this.abort = undefined;
    const morphs = this.host.morphs();
    if (this.current) {
      const { layers, work } = this.current;
      for (const [key, bytes] of morphs?.recording ?? []) work.drawings.set(key, bytes);
      this.unfinished = work;
      this.stopRecording(morphs);
      this.host.unmount(layers);
      this.current = undefined;
    }
    this.unlisten?.();
    this.unlisten = undefined;
  }

  dispose() {
    this.halt();
    this.reaches.clear();
    this.drawn.clear();
    this.listed.clear();
    this.unfinished = undefined;
    this.changed = false;
    const morphs = this.host.morphs();
    if (morphs?.keptPoseText === this.keptText) morphs.keptPoseText = undefined;
    morphs?.dropForecasts();
  }

  protected listen() {
    const doc = this.host.overlay()?.ownerDocument;
    if (!doc) return;
    const input = () => this.halt();
    const options = { capture: true, passive: true } as const;
    doc.addEventListener("pointerdown", input, options);
    doc.addEventListener("keydown", input, options);
    this.unlisten = () => {
      doc.removeEventListener("pointerdown", input, options);
      doc.removeEventListener("keydown", input, options);
    };
  }

  protected stopped(run: number): Promise<void> {
    return this.abort?.run === run ? this.abort.stopped : Promise.resolve();
  }

  protected timer(ms: number): { done: Promise<void>; cancel: () => void } {
    const view = this.host.overlay()?.ownerDocument.defaultView ?? globalThis;
    let handle: ReturnType<typeof setTimeout> | undefined;
    const done = new Promise<void>((resolve) => (handle = view.setTimeout(resolve, ms)));
    return { done, cancel: () => view.clearTimeout(handle) };
  }

  protected async wait(ms: number, run: number): Promise<void> {
    const timer = this.timer(ms);
    await Promise.race([timer.done, this.stopped(run)]);
    timer.cancel();
  }

  protected async settled(run: number): Promise<boolean> {
    for (;;) {
      if (run !== this.run) return false;
      if (this.host.busy()) {
        await this.wait(BUSY_RETRY_MS, run);
        continue;
      }
      const overlay = this.host.overlay();
      const running = overlay?.getAnimations?.({ subtree: true }).filter(moving) ?? [];
      if (running.length === 0) return true;
      await Promise.race([Promise.all(running.map((animation) => animation.finished.catch(() => undefined))), this.stopped(run)]);
    }
  }

  protected stopRecording(morphs: MorphPlayback | undefined) {
    if (!morphs) return;
    morphs.recording = undefined;
    morphs.poseTexts = undefined;
  }

  protected async painted(run: number) {
    const view = this.host.overlay()?.ownerDocument.defaultView;
    if (view?.requestAnimationFrame) await Promise.race([new Promise<void>((resolve) => view.requestAnimationFrame(() => resolve())), this.stopped(run)]);
    await this.wait(0, run);
  }

  protected keeps(picture: DrawAheadPicture, known: { drawings: Map<string, AskedDrawing>; finished: boolean }, morphs: MorphPlayback | undefined): boolean {
    return !paintsAgain(picture) && known.finished && morphs?.retain(known.drawings, picture.distance) === true;
  }

  protected async applied(run: number): Promise<boolean> {
    await this.painted(run);
    while (run === this.run && this.host.busy()) await this.wait(BUSY_RETRY_MS, run);
    return run === this.run;
  }

  protected async drawAll(run: number) {
    if (!(await this.applied(run))) return;
    this.forgetUnlisted();
    this.claimDrawings();
    while (this.queue.length > 0) {
      if (!(await this.settled(run)) || run !== this.run) return;
      const picture = this.queue.shift();
      if (!picture) break;
      const key = drawnKey(picture);
      const box = this.host.box(picture);
      const kinds = this.host.kinds(picture);
      const morphs = this.host.morphs();
      const known = this.drawn.get(key);
      const stopped = this.unfinished?.key === key ? this.unfinished : undefined;
      if (stopped) this.unfinished = undefined;
      if (known?.box === box && known.kinds === kinds && this.keeps(picture, known, morphs)) continue;
      const work = stopped?.box === box ? stopped : { key, box, drawings: new Map(), texts: new Map() };
      const recording = new Map<string, AskedDrawing>();
      if (morphs) {
        morphs.recording = recording;
        morphs.poseTexts = work.texts;
      }
      const layers = this.host.mount(picture);
      if (layers.length === 0) {
        this.stopRecording(morphs);
        continue;
      }
      this.current = { picture, layers, work };
      const seconds = this.host.seconds();
      const timer = seconds > 0 ? this.timer(seconds * 1000) : undefined;
      await Promise.race([
        Promise.all(layers.map((layer) => layer.whenDrawn())),
        this.stopped(run),
        ...(timer ? [timer.done] : []),
      ]);
      timer?.cancel();
      if (run !== this.run) return;
      const finished = layers.every((layer) => layer.drawn);
      this.current = undefined;
      this.host.unmount(layers);
      this.stopRecording(morphs);
      const drawings = finished ? recording : new Map([...(known?.box === box ? known.drawings : []), ...work.drawings, ...recording]);
      this.drawn.set(key, { drawings, box, kinds, finished, texts: work.texts });
      await this.wait(0, run);
    }
    if (run !== this.run) return;
    this.unlisten?.();
    this.unlisten = undefined;
    this.host.morphs()?.endForecast();
  }
}
