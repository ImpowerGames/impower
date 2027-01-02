import { createVideoInstance, type MovieSource } from "../../../../spark-dom/src/utils/createVideoElement";
import { isAdvanceKey } from "../../../../spark-engine/src/game/core/utils/isAdvanceKey";
import { CUTSCENE_SHOWN, type PlayCutsceneParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PlayCutsceneMessage";
import type { Animation } from "../../../../spark-engine/src/game/modules/ui/types/Animation";
import { HANDLER_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import { NOT_STYLES, readInlineStyle, writeInlineStyle } from "../utils/inlineStyles";
import { isEditableTarget } from "../utils/isEditableTarget";

type OverlayWithCutscene = HTMLElement & { __sdCutscene?: Cutscene };

interface PreviewReplay {
  id: number;
  cutscene?: Cutscene;
}

export interface CutsceneHost {
  overlay(): HTMLElement | undefined;
  disposed(): boolean;
  element(id: string): HTMLElement | null | undefined;
  videoSrc(fileSrc: string): string;
  startMovie(video: HTMLVideoElement): void;
  releaseMovies(root: Element): void;
  confirmMovie(video: HTMLVideoElement): void;
  animate(element: HTMLElement, animation: Animation): { playing: globalThis.Animation[]; finished: Promise<unknown> };
}

const isPicture = (child: Element): boolean =>
  child.querySelector(".object") !== null || !["", "none"].includes((child as HTMLElement).style.backgroundImage);

const showsStill = (shown: Cutscene, root: HTMLElement, { src, loop, muted }: MovieSource): boolean =>
  shown.still &&
  shown.root === root &&
  shown.video.getAttribute("src") === src &&
  shown.video.loop === loop &&
  shown.video.muted === muted;

const animatedProperties = (animation: globalThis.Animation): string[] =>
  ((animation.effect as KeyframeEffect | null)?.getKeyframes?.() ?? []).flatMap((keyframe) =>
    Object.keys(keyframe).filter((name) => !NOT_STYLES.includes(name)),
  );

class RootMotion {
  protected _playing: globalThis.Animation[] = [];

  protected _started: globalThis.Animation[] = [];

  protected readonly _written = new Map<string, string>();

  constructor(
    protected readonly _root: HTMLElement,
    protected readonly _animate: CutsceneHost["animate"],
  ) {}

  async play(animation: Animation): Promise<void> {
    const { playing, finished } = this._animate(this._root, animation);
    this._playing = playing;
    this._started.push(...playing);
    playing.flatMap(animatedProperties).forEach((name) => this.keep(name));
    await finished.catch(() => {});
    if (this._playing === playing) {
      this._playing = [];
    }
  }

  hide(): void {
    this.keep("opacity");
    this._root.style.opacity = "0";
  }

  stop(): void {
    for (const animation of this._playing) {
      try {
        animation.commitStyles();
      } catch {
      }
      animation.cancel();
    }
    this._playing = [];
  }

  restore(): void {
    this._playing = [];
    this._started.forEach((animation) => animation.cancel());
    this._started = [];
    this._written.forEach((value, name) => writeInlineStyle(this._root, name, value));
    this._written.clear();
  }

  protected keep(name: string): void {
    if (!this._written.has(name)) {
      this._written.set(name, readInlineStyle(this._root, name));
    }
  }
}

interface CutsceneOwner {
  isCurrent(cutscene: Cutscene): boolean;
  release(cutscene: Cutscene): void;
}

class Cutscene {
  readonly video: HTMLVideoElement;

  readonly over: Promise<void>;

  replay?: PreviewReplay;

  protected _ended = false;

  protected _frozen = false;

  protected _settle = () => {};

  constructor(
    readonly root: HTMLElement,
    readonly span: HTMLElement,
    readonly still: boolean,
    readonly motion: RootMotion,
    protected readonly _owner: CutsceneOwner,
  ) {
    this.video = span.querySelector("video")!;
    this.over = new Promise((resolve) => {
      this._settle = resolve;
    });
  }

  get ended(): boolean {
    return this._ended;
  }

  get frozen(): boolean {
    return this._frozen;
  }

  end(immediate = false): void {
    this._ended = true;
    this.motion.stop();
    if (immediate || this.still) {
      this._owner.release(this);
    }
    this._settle();
  }

  freeze(): void {
    this._frozen = true;
    this.stopListening();
    this.halt();
  }

  halt(): void {
    delete (this.video as { __sdMovie?: boolean }).__sdMovie;
    this.video.pause();
  }

  listen(): void {
    this.root.addEventListener("pointerdown", this.onPointerDown);
    this.root.ownerDocument.addEventListener("keydown", this.onKeyDown);
    this.video.addEventListener("ended", this.onEnded);
  }

  stopListening(): void {
    this.root.removeEventListener("pointerdown", this.onPointerDown);
    this.root.ownerDocument.removeEventListener("keydown", this.onKeyDown);
    this.video.removeEventListener("ended", this.onEnded);
  }

  protected handles(press: PointerEvent): boolean {
    const path = press.composedPath();
    const pressed = path.slice(0, path.indexOf(this.root) + 1) as Element[];
    const labelled = pressed.find((element): element is HTMLLabelElement => element.localName === "label")?.control;
    const control = labelled?.closest(`[${HANDLER_ATTRIBUTE}]`);
    return pressed.some((element) => element.hasAttribute(HANDLER_ATTRIBUTE)) || (control != null && this.root.contains(control));
  }

  protected onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || !this._owner.isCurrent(this)) {
      return;
    }
    e.stopPropagation();
    if (!this.handles(e)) {
      e.preventDefault();
      this.end();
    }
  };

  protected onKeyDown = (e: KeyboardEvent): void => {
    if (!isAdvanceKey(e) || !this._owner.isCurrent(this)) {
      return;
    }
    const target = this.root.contains(e.target as Node | null) ? (e.target as Element) : null;
    if (!isEditableTarget(target)) {
      e.preventDefault();
    }
    e.stopPropagation();
    if (e.key === "Enter" && !this._ended) {
      target?.closest("button")?.click();
    }
    this.end();
  };

  protected onEnded = (): void => {
    if (!this.video.loop) {
      this.end();
    }
  };
}

export class CutscenePlayback implements CutsceneOwner {
  protected readonly _shown = new Set<Cutscene>();

  protected _tracksReplays = false;

  protected _pendingReplay?: PreviewReplay;

  protected _heldReplay?: PreviewReplay;

  protected _outgoing?: Cutscene;

  constructor(protected readonly _host: CutsceneHost) {}

  beginReplay(playId?: number): void {
    this._tracksReplays = true;
    this.cancelReplay();
    if (playId != null) {
      this._pendingReplay = { id: playId };
    }
  }

  cancelReplay(playId = this._pendingReplay?.id): void {
    const pending = this._pendingReplay;
    if (!pending || pending.id !== playId) {
      return;
    }
    this._pendingReplay = undefined;
    pending.cutscene?.end(true);
  }

  confirmDisplay(playId: number | undefined, repeating: boolean, playsCutscene = false): void {
    const previous = this.standing;
    let placed = true;
    if (playId != null) {
      const pending = this._pendingReplay;
      if (pending?.id !== playId) {
        return;
      }
      this._pendingReplay = undefined;
      this._heldReplay = pending;
      if (pending.cutscene) {
        this._host.confirmMovie(pending.cutscene.video);
      } else {
        placed = !playsCutscene;
      }
    } else {
      if (repeating) {
        return;
      }
      this._heldReplay = undefined;
    }
    this._outgoing = previous;
    if (placed) {
      this.endOutgoing();
    } else {
      previous?.freeze();
    }
  }

  clearReplays(): void {
    this.cancelReplay();
    this.confirmDisplay(undefined, false);
  }

  end(immediate = false): void {
    this.endOutgoing();
    this.current?.end(immediate);
  }

  takeDown(): void {
    const taken = new Set(this._shown);
    const inFront = new Set<Cutscene>();
    for (let next = this.current; next && !inFront.has(next); next = this.current) {
      inFront.add(next);
      taken.add(next);
      next.end(true);
    }
    this.clearReplays();
    taken.forEach(({ root }) => root.remove());
  }

  removing(element: Element): void {
    for (const cutscene of [...this._shown]) {
      if (element.contains(cutscene.root)) {
        cutscene.end(true);
      } else if (element.contains(cutscene.span)) {
        this.seat(cutscene, element);
      }
    }
  }

  placed(image: Element): void {
    for (const cutscene of this._shown) {
      if (cutscene.root.contains(image) && !this.isSeated(cutscene)) {
        this.seat(cutscene);
      }
    }
  }

  holds(element: Element): boolean {
    return [...this._shown].some(({ span }) => span === element);
  }

  async play(params: PlayCutsceneParams): Promise<void> {
    const replay = this.replayOf(params.playId);
    if (params.playId != null && this._tracksReplays && !replay) {
      return;
    }
    if (!replay || replay !== this._pendingReplay) {
      this.endOutgoing();
    }
    const overlay = this._host.overlay() as OverlayWithCutscene | undefined;
    const root = this._host.element(params.element);
    if (!overlay || !root || this._host.disposed()) {
      return;
    }
    const source: MovieSource = {
      src: this._host.videoSrc(params.src),
      fileSrc: params.src,
      loop: params.loop,
      muted: params.muted,
      preview: params.preview,
    };
    const shown = overlay.__sdCutscene;
    if (source.preview && shown && showsStill(shown, root, source)) {
      this.seat(shown);
      return;
    }
    const behind = this.makeWay(overlay, replay);
    const span = createVideoInstance(overlay.ownerDocument, source);
    const cutscene = new Cutscene(root, span, Boolean(params.preview), new RootMotion(root, this._host.animate), this);
    this.show(overlay, cutscene, replay, behind);
    if (!cutscene.still) {
      await this.perform(cutscene, params, behind !== undefined);
    }
  }

  isCurrent(cutscene: Cutscene): boolean {
    return this.current === cutscene;
  }

  release(cutscene: Cutscene): void {
    cutscene.stopListening();
    if (!this._shown.delete(cutscene)) {
      return;
    }
    if (this._outgoing === cutscene) {
      this._outgoing = undefined;
    }
    if (cutscene.replay?.cutscene === cutscene) {
      cutscene.replay.cutscene = undefined;
    }
    this._host.releaseMovies(cutscene.span);
    cutscene.span.remove();
    cutscene.motion.restore();
    const overlay = this._host.overlay() as OverlayWithCutscene | undefined;
    if (overlay?.__sdCutscene !== cutscene) {
      return;
    }
    overlay.__sdCutscene = this.standing;
    if (overlay.__sdCutscene?.ended) {
      overlay.__sdCutscene.end(true);
    } else if (!overlay.__sdCutscene) {
      overlay.style.removeProperty(CUTSCENE_SHOWN);
    }
  }

  protected endOutgoing(): void {
    const outgoing = this._outgoing;
    this._outgoing = undefined;
    outgoing?.end(true);
  }

  protected get standing(): Cutscene | undefined {
    return this._heldReplay?.cutscene ?? this._outgoing;
  }

  protected get current(): Cutscene | undefined {
    return (this._host.overlay() as OverlayWithCutscene | undefined)?.__sdCutscene;
  }

  protected replayOf(playId: number | undefined): PreviewReplay | undefined {
    return playId == null ? undefined : [this._pendingReplay, this._heldReplay].find((replay) => replay?.id === playId);
  }

  protected makeWay(overlay: OverlayWithCutscene, replay: PreviewReplay | undefined): Cutscene | undefined {
    const pending = this._pendingReplay;
    const held = this._heldReplay;
    const other = replay && (replay === held ? pending?.cutscene : this.standing);
    const lasting = other?.ended ? undefined : other;
    const behind = replay === held ? lasting : undefined;
    const preserved = replay === pending ? lasting : undefined;
    replay?.cutscene?.end(true);
    if (preserved && overlay.__sdCutscene === preserved) {
      preserved.motion.restore();
    } else if (!behind) {
      this.current?.end(true);
    }
    return behind;
  }

  protected show(
    overlay: OverlayWithCutscene,
    cutscene: Cutscene,
    replay: PreviewReplay | undefined,
    behind: Cutscene | undefined,
  ): void {
    this._shown.add(cutscene);
    this.seat(cutscene, undefined, behind?.span);
    overlay.style.setProperty(CUTSCENE_SHOWN, "visible");
    if (replay) {
      cutscene.replay = replay;
      replay.cutscene = cutscene;
      if (replay === this._heldReplay) {
        this._host.confirmMovie(cutscene.video);
      }
    }
    if (!behind) {
      overlay.__sdCutscene = cutscene;
    }
  }

  protected async perform(cutscene: Cutscene, { mixer, mixerGain, enter, exit }: PlayCutsceneParams, behind: boolean): Promise<void> {
    const { video, motion } = cutscene;
    (video as { __sdMixer?: unknown }).__sdMixer = { mixer, mixerGain };
    cutscene.listen();
    if (enter && !behind) {
      if (enter.keyframes.some((keyframe) => keyframe != null && "opacity" in keyframe)) {
        motion.hide();
      }
      await motion.play(enter);
      if (!cutscene.ended) {
        motion.restore();
      }
    }
    if (!cutscene.ended && !cutscene.frozen) {
      this._host.startMovie(video);
    }
    await cutscene.over;
    if (!this._shown.has(cutscene)) {
      return;
    }
    cutscene.halt();
    if (this._shown.size > 1) {
      this.release(cutscene);
    } else if (exit && this.isCurrent(cutscene)) {
      await motion.play(exit);
      this.release(cutscene);
    } else {
      cutscene.stopListening();
    }
  }

  protected isFree = (image: Element): boolean => !Array.from(image.children).some((child) => !this.holds(child) && isPicture(child));

  protected isSeated({ root, span }: Cutscene): boolean {
    const image = span.parentElement;
    return image !== null && image !== root && root.contains(image);
  }

  protected seat({ root, span }: Cutscene, leaving?: Element, before?: HTMLElement): void {
    const images = Array.from(root.querySelectorAll<HTMLElement>(".image")).filter((image) => !leaving?.contains(image));
    const place = images.find(this.isFree) ?? images[0];
    span.style.display = place ? "" : "none";
    const parent = place ?? root;
    const next = before?.parentElement === parent ? before : null;
    if (span.parentElement !== parent) {
      parent.insertBefore(span, next);
    }
  }
}
