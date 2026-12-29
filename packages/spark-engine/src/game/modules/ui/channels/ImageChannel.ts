import { PRESENCE_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import type { ImageInstruction } from "../../../core/types/Instruction";
import type { Instructions } from "../../../core/types/Instructions";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import type { Element } from "../classes/helpers/Element";
import { WriteImageMessage, type LineAnimation, type WriteImageInstruction } from "../classes/messages/WriteImageMessage";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatMotions } from "../compose/BeatMotions";
import type { BeatWait } from "../compose/Composition";
import type { PictureExit } from "../compose/Presence";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import type { MorphCoordinator } from "../media/MorphCoordinator";
import type { ImagePick, PictureResolver, ShownPicture } from "../media/PictureResolver";
import type { StyleImageController } from "../media/StyleImageController";
import type { UIState, UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { ImageState } from "../types/ImageState";
import { EmptiedPictures } from "../utils/EmptiedPictures";
import { keyframeScale } from "../utils/keyframeScale";
import { LaterArrivals } from "../utils/laterArrivals";
import { beatOffset, heldPose, pictureLineAnimations, withEntries, type AnimationContext } from "../utils/lineAnimations";
import type { LiveClears } from "../utils/liveClears";
import { nextPictureView, pictureHide, pictureParts, pictureShown, type PictureView } from "../utils/pictureSequence";
import type { ImagePort } from "./ImagePort";

export interface ImageParts {
  readonly store: UIStateStore;
  readonly tree: Pick<ElementTree, "clearReach" | "textElements">;
  readonly catalog: Pick<LayoutCatalog, "contentPlaces" | "markedPaths">;
  readonly clears: Pick<LiveClears, "fully" | "keysOf" | "livePaths" | "paths" | "refilled">;
  readonly pictures: PictureResolver;
  readonly morphs: Pick<MorphCoordinator, "content">;
  readonly styleImages: Pick<
    StyleImageController<BeatWait>,
    | "emptyStyleImageShows"
    | "followStyleImageShows"
    | "forgetStyleImageShows"
    | "holdStyleImages"
    | "redrawStyleImageHolders"
    | "restoreStyleImageShows"
    | "showsOwnStylePicture"
    | "styleImageReach"
    | "stylePinned"
  >;
  readonly timeline: Pick<
    PresenceTimeline,
    | "aboutToLeave"
    | "arrives"
    | "beginExit"
    | "contentsOf"
    | "dropExits"
    | "endExit"
    | "exiting"
    | "leaves"
    | "moving"
    | "presenceMark"
    | "present"
    | "settleMark"
    | "waitsToArrive"
  >;
  readonly motions: Pick<BeatMotions, "collectingPictures" | "notePicture" | "supersedeBeatPictures" | "wordsTime">;
  readonly composer: Pick<
    BeatComposer,
    "composing" | "composingBeat" | "dropLeftPictures" | "exitReport" | "flush" | "knownEmpty" | "noteContent" | "onBeat" | "sendBend"
  >;
}

interface PictureWriteOptions {
  time?: number;
  view?: PictureView;
  exits?: boolean;
  elements?: Element[];
  bends?: boolean;
  departing?: boolean;
  beat?: number;
  revealLayer?: boolean;
  tracked?: boolean;
}

interface SentEvent {
  event: ImageInstruction;
  id?: string | number;
  params: { time?: number };
}

interface SentPictures {
  before: ImageState[];
  events: SentEvent[];
}

interface PictureWrite extends PictureWriteOptions {
  target: string;
  sequence: ImageInstruction[] | null;
  instant: boolean;
  revealLayer: boolean;
  elementName?: string;
}

interface PictureReveal {
  sequence: ImageInstruction[] | null;
  animateOnly: boolean;
  revealLayer: boolean;
  moving: boolean;
  hides: "plain" | "timed" | undefined;
  later: LaterArrivals<Element>;
}

type PictureContent = NonNullable<WriteImageInstruction["content"]>;

type PictureRequest = ReturnType<typeof WriteImageMessage.type.request>;

type StyleWriteOptions = [departing?: boolean, beat?: number];

const dueAt = ({ event, params }: SentEvent): number => (params.time ?? 0) + (event.after ?? 0) * 1000;

const bringsPicture = ({ event }: SentEvent): boolean => event.control === "show" && Boolean(event.assets?.length);

const lastPicture = (events: readonly ImageState[] | undefined): ImageState | undefined =>
  events?.findLast((e) => e.control === "show" && e.assets?.length);

const presenceAttributes = (mark: Record<string, string | null>) =>
  Object.keys(mark).length > 0 ? { attributes: mark } : {};

export class ImageChannel {
  readonly overwritten = new WeakSet<Element>();

  readonly emptied = new EmptiedPictures();

  protected readonly _undrawn = new Set<string>();

  protected readonly _sent = new Map<string, SentPictures>();

  protected _clearedPictures?: Record<string, ImageState[]>;

  protected _clearedStyleShows?: Record<string, Record<string, ImageState[]>>;

  constructor(
    protected readonly _parts: ImageParts,
    protected readonly _port: ImagePort,
  ) {}

  get clearedStyleShows(): Record<string, Record<string, ImageState[]>> | undefined {
    return this._clearedStyleShows;
  }

  protected get _state(): UIState {
    return this._parts.store.state;
  }

  protected simulating(): boolean {
    return Boolean(this._port.context()?.system?.simulating);
  }

  protected pictureElements(target: string): Element[] {
    return this._parts.tree.textElements(target, "all");
  }

  forgetCleared(): void {
    this._clearedPictures = undefined;
    this._clearedStyleShows = undefined;
  }

  clearedNames(beat: Pick<Instructions, "image" | "extended">): string[] {
    const names: string[] = [];
    const cleared = this._clearedPictures;
    if (cleared) {
      for (const target of this.keptTargets(beat)) {
        for (const event of ownEntry(cleared, target) ?? []) {
          if (event.control !== "hide" && event.assets?.length) {
            names.push(...event.assets);
          }
        }
      }
    }
    return names;
  }

  protected keptTargets(beat: Pick<Instructions, "image" | "extended">): string[] {
    const cleared = this._clearedPictures;
    if (!cleared) {
      return [];
    }
    const image = beat.image ?? {};
    const targets = new Set([...Object.keys(cleared), ...Object.keys(this._clearedStyleShows ?? {})]);
    return [...targets].filter(
      (target) =>
        (beat.extended || ownEntry(image, target)) &&
        !ownEntry(image, target)?.some(
          (event) => event.control === "show" && event.assets?.length,
        ),
    );
  }

  clearTransient(targets: string[]): Promise<void> {
    const cleared: Record<string, ImageState[]> = {};
    const shows: Record<string, Record<string, ImageState[]>> = {};
    for (const target of targets) {
      const state = ownEntry(this._state.image, target);
      if (state?.length) {
        setOwnEntry(cleared, target, state);
      }
      for (const element of this._parts.styleImages.styleImageReach(target)) {
        const held = this._state.styleImage?.[element.id]?.shows;
        if (held) {
          (ownEntry(shows, target) ?? setOwnEntry(shows, target, {}))[element.id] = structuredClone(held);
        }
      }
    }
    this._clearedPictures = cleared;
    this._clearedStyleShows = shows;
    return this.clearMarked(targets);
  }

  protected saveState(target: string, sequence: ImageInstruction[] | null) {
    if (sequence) {
      const existed = Boolean(ownEntry(this._state.image, target));
      const state = this.recorded(ownEntry(this._state.image, target) ?? [], sequence);
      if (existed || state.length > 0) {
        setOwnEntry((this._state.image ??= {}), target, state);
      }
    } else {
      delete this._state.image?.[target];
    }
  }

  recorded(previous: ImageState[], sequence: ImageInstruction[]): ImageState[] {
    let state = previous;
    let travelStart = -Infinity;
    for (const event of sequence) {
      const targetingContent = Boolean(event.assets?.length);
      if (!targetingContent && event.control === "animate" && event.to) {
        const shown = state.findLast((e) => e.control === "show" && e.assets?.length);
        const start = event.after ?? 0;
        if (shown && start >= travelStart) {
          shown.at = event.to;
          travelStart = start;
        }
        if (!event.with) {
          continue;
        }
      }
      if (targetingContent) {
        if (event.control === "show") {
          travelStart = -Infinity;
          state = state.filter(
            (e) => !(e.control === "hide" && !e.assets?.length),
          );
          state = state.filter((e) => !e.assets?.length);
        }
        state.push({
          control: event.control,
          with: event.with,
          assets: event.assets,
          over: 0,
          ...(event.control === "show" && event.at ? { at: event.at } : {}),
          ...(event.morph ? { morph: event.morph } : {}),
          ...(event.speaker !== undefined ? { speaker: event.speaker } : {}),
          ...(event.loop ? { loop: true } : {}),
          ...(event.once ? { once: true } : {}),
          ...(event.mute ? { mute: true } : {}),
        });
      } else {
        if (event.control === "hide") {
          travelStart = -Infinity;
          for (const e of state) {
            delete e.at;
          }
        }
        if (event.control !== "animate") {
          state = state.filter((e) => e.assets?.length || e.control === "animate");
        }
        state.push({
          control: event.control,
          with: event.with,
          over: 0,
        });
      }
    }
    return state;
  }

  settleSent(): void {
    this._sent.clear();
  }

  protected visibleAt(target: string, from: number): ImageState | undefined {
    const sent = this._sent.get(target);
    return this.shownEvent(
      sent
        ? this.recorded(structuredClone(sent.before), sent.events.filter((e) => dueAt(e) < from).map(({ event }) => event))
        : (ownEntry(this._state.image, target) ?? []),
    );
  }

  protected openSent(target: string): void {
    const { before, events } = this._sent.get(target) ?? { before: structuredClone(ownEntry(this._state.image, target) ?? []), events: [] };
    const now = this.now();
    const pending = events.findIndex((e) => dueAt(e) >= now);
    const past = events.splice(0, pending < 0 ? events.length : pending);
    this._sent.set(target, { before: this.recorded(before, past.map(({ event }) => event)), events });
  }

  protected noteSent(target: string, sequence: ImageInstruction[], time: number | undefined, requests: PictureRequest[] = []): void {
    const events = pictureParts(sequence, false).flatMap((part, i) => {
      const { id, params } = requests[i] ?? { params: { time: part.startsWithLine ? time : this._parts.motions.wordsTime(time) } };
      return part.sequence.map((event) => ({ event, id, params }));
    });
    this._sent.get(target)?.events.push(...events);
  }

  protected takeBack(target: string, from: number, kept: (element: Element) => boolean = () => false): boolean {
    if (this.simulating()) {
      return false;
    }
    const left = this._parts.composer.dropLeftPictures(target, from);
    const sent = this._sent.get(target);
    const early = sent?.events.filter((e) => bringsPicture(e) && dueAt(e) >= from) ?? [];
    if (sent) {
      sent.events = sent.events.filter((e) => !early.includes(e));
    }
    if (early.every(({ id }) => id !== undefined && left.includes(id))) {
      return left.length > 0;
    }
    const visible = this.visibleAt(target, from);
    void this.applyChanges(target, visible ? [this.standing(visible)] : null, true, {
      elements: this.pictureElements(target).filter((el) => !kept(el)),
      revealLayer: false,
    });
    return true;
  }

  protected standing({ with: played, ...picture }: ImageState): ImageState {
    const pose = heldPose(this._port.context() as AnimationContext, withEntries({ with: played }));
    return { ...picture, ...(pose.length > 0 ? { with: pose } : {}) };
  }

  protected now(): number {
    return this._port.context()?.system?.now() ?? 0;
  }

  protected startOf(event: ImageInstruction, time: number | undefined): number {
    const line = event.startsWithLine ? time : this._parts.motions.wordsTime(time);
    return (line ?? 0) + (event.after ?? 0) * 1000;
  }

  protected withUndrawn(target: string, sequence: ImageInstruction[], before: readonly ImageState[], time: number | undefined, kept: (element: Element) => boolean): ImageInstruction[] {
    if (this.simulating()) {
      return sequence;
    }
    const opening = sequence.find((e) => e.control !== "animate");
    if (opening?.control === "hide" && !opening.assets?.length && this.takeBack(target, this.startOf(opening, time), kept)) {
      this._undrawn.add(target);
    }
    const at = this._undrawn.has(target) ? sequence.findIndex((e) => e.control === "show") : -1;
    const show = sequence[at];
    if (!show) {
      return sequence;
    }
    this._undrawn.delete(target);
    const picture = show.assets?.length
      ? undefined
      : lastPicture(this.recorded(structuredClone([...before]), sequence.slice(0, at)));
    if (!picture) {
      return sequence;
    }
    const { after, startsWithLine, place } = show;
    const drawn: ImageInstruction = {
      ...this.standing(picture),
      ...(after != null ? { after } : {}),
      ...beatOffset(show),
      ...(startsWithLine ? { startsWithLine } : {}),
      ...(place ? { place } : {}),
    };
    return [...sequence.slice(0, at), drawn, ...sequence.slice(at)];
  }

  forget(targets: readonly string[], emptied: readonly string[]): void {
    for (const target of targets) {
      this.takeBack(target, this.now());
      this._undrawn.delete(target);
      this._sent.delete(target);
      delete this._state.image?.[target];
      delete this._clearedPictures?.[target];
      delete this._clearedStyleShows?.[target];
    }
    for (const target of targets) {
      const [name, index = "*"] = target.split("#") as [string, string?];
      const named = ownEntry(this._state.styleImageNames, name);
      if (named) {
        delete named.holds[index];
        if (Object.keys(named.holds).length === 0) {
          delete this._state.styleImageNames![name];
        }
      }
    }
    if (emptied.length > 0) {
      this._state.pictureCleared = [...new Set([...(this._state.pictureCleared ?? []), ...emptied])];
    }
  }

  async restore(target: string, within?: (element: Element) => boolean) {
    if (!within) {
      this._undrawn.delete(target);
      this._sent.delete(target);
    }
    const state = ownEntry(this._state.image, target);
    if (state) {
      await this.applyChanges(
        target,
        state,
        true,
        {
          elements: this._port.placedElements(target, within).filter(
            (el) => (!within || within(el)) && !this._port.pictureEmptied(el) && !this._parts.styleImages.stylePinned(el),
          ),
        },
      );
    }
  }

  async restoreOn(target: string, element: Element, state: ImageState[] | null) {
    await this.applyChanges(target, state, true, { elements: [element], revealLayer: false });
  }

  predict(assets: string[], speaker?: string, morph?: string): WriteImageInstruction["content"] | undefined {
    return this.resolve([{ control: "show", assets, speaker, morph }], true)[0]?.content;
  }

  effectScale(event: ImageInstruction): number {
    const out = this.resolve([event], true)[0];
    const lineAnimations = out?.targetAnimations ?? [];
    const arms = [...new Set(lineAnimations.flatMap(({ arm }) => (arm == null ? [] : [arm])))];
    return arms.reduce(
      (product, arm) => product * keyframeScale(lineAnimations.filter((a) => a.arm === arm)),
      keyframeScale(out?.content?.enterAnimations ?? []) *
        keyframeScale(lineAnimations.filter(({ arm }) => arm == null)),
    );
  }

  shown(target: string): { assets: string[]; at?: string; morph?: string } | undefined {
    return this.shownIn(ownEntry(this._state.image, target) ?? []);
  }

  showing(): { target: string; content: NonNullable<WriteImageInstruction["content"]>; at?: string }[] {
    return Object.entries(this._state.image ?? {}).flatMap(([target, events]) => {
      const shown = this.shownEvent(events);
      const content = shown ? this.resolve([shown], true)[0]?.content : undefined;
      return content ? [{ target, content, ...(shown?.at ? { at: shown.at } : {}) }] : [];
    });
  }

  shownEvent(events: readonly ImageInstruction[]): ImageInstruction | undefined {
    let shown: ImageInstruction | undefined;
    for (const event of events) {
      if (event.assets?.length) {
        if (event.control === "show") {
          shown = event;
        }
      } else if (event.control === "hide") {
        shown = undefined;
      }
    }
    return shown?.assets?.length ? shown : undefined;
  }

  shownIn(events: readonly ImageInstruction[]): { assets: string[]; at?: string; morph?: string } | undefined {
    const shown = this.shownEvent(events);
    return shown?.assets?.length
      ? { assets: shown.assets, ...(shown.at ? { at: shown.at } : {}), ...(shown.morph ? { morph: shown.morph } : {}) }
      : undefined;
  }

  async clearMarked(targets: readonly string[], keepStylePictures = false) {
    await Promise.all(
      targets.map(async (target) => {
        const rendering = !this.simulating();
        const keeping = keepStylePictures && !!this._state.styleImage;
        const reached = rendering || keeping ? this._parts.tree.clearReach(target, "marked", this._state.line) : [];
        const kept = new Set(keeping ? reached.filter((element) => this._parts.styleImages.showsOwnStylePicture(element)) : []);
        const elements = rendering ? reached.filter((element) => !kept.has(element)) : [];
        const keptPaths = new Set([...kept].flatMap((element) => this._parts.clears.keysOf(element)));
        const fully = this._parts.clears.fully(target);
        if (fully) {
          this.takeBack(target, this.now(), (element) => kept.has(element));
          this._undrawn.delete(target);
          this._sent.delete(target);
          delete this._state.image?.[target];
          this._parts.styleImages.forgetStyleImageShows(target, kept);
        }
        const marked = fully ? this._parts.clears.livePaths("image", target) : this._parts.clears.paths("image", target);
        const paths = marked.filter((path) => !keptPaths.has(path));
        if (paths.length > 0) {
          this._state.pictureCleared = [...new Set([...(this._state.pictureCleared ?? []), ...paths])];
          if (!fully) {
            this._parts.styleImages.emptyStyleImageShows(target, paths);
          }
        }
        if (keeping) {
          for (const element of reached) {
            const record = this._state.styleImage?.[element.id];
            if (record?.held && !kept.has(element)) {
              delete record.held;
              record.due = true;
            }
          }
        }
        if (rendering && (kept.size === 0 || elements.length > 0)) {
          await this.applyChanges(target, null, true, { elements });
        }
      }),
    );
  }

  async restoreCleared(beat: Pick<Instructions, "image" | "extended">) {
    const cleared = this._clearedPictures;
    if (!cleared || this.simulating()) {
      return;
    }
    const targets = this.keptTargets(beat);
    const holders = this._clearedStyleShows ?? {};
    this._clearedPictures = undefined;
    this._clearedStyleShows = undefined;
    await Promise.all(
      targets.map(async (target) => {
        const state = ownEntry(cleared, target);
        this._parts.styleImages.restoreStyleImageShows(target, ownEntry(holders, target) ?? {});
        let drawn: Promise<void> | undefined;
        if (state) {
          this._state.image ??= {};
          setOwnEntry(this._state.image, target, state);
          this._sent.delete(target);
          drawn = this.applyChanges(target, state, true, { elements: this._port.withoutEmptiedLive(target) });
        }
        this._parts.styleImages.redrawStyleImageHolders(target, ownEntry(holders, target) ?? {});
        await drawn;
      }),
    );
  }

  protected nextView(e: ImageInstruction, view: PictureView): PictureView {
    return nextPictureView(e, view, (name) => this._parts.pictures.getFraming(name));
  }

  viewAfter(events: ImageInstruction[], before: PictureView = { picture: false }): PictureView {
    return events.reduce((view, e) => this.nextView(e, view), before);
  }

  protected resolve(
    sequence: ImageInstruction[],
    instant: boolean,
    view: PictureView = { picture: false },
    elementName?: string,
    revealLayer = true,
  ): WriteImageInstruction[] {
    const instructions: WriteImageInstruction[] = [];
    for (const e of sequence) {
      const before = instant || e.control !== "show" ? undefined : view.show;
      const shown = before?.assets?.map((asset) => ({ asset, pick: this._parts.pictures.imagePick(before, asset) }));
      view = this.nextView(e, view);
      const framing = view.framing;
      const out: WriteImageInstruction = { control: e.control };
      if (e.control === "animate" && e.to && view.picture && !e.assets?.length) {
        const destination = instant ? framing : this._parts.pictures.getFraming(e.to);
        out.travel = {
          ...(destination ? { framing: destination } : {}),
          timing: this._parts.pictures.getTravelTiming(e, instant),
        };
      }
      const plays = pictureLineAnimations(this._port.context() as AnimationContext, e, instant, { layerElementName: elementName, revealLayer });
      const targetAnimations: LineAnimation[] = plays.targetAnimations;
      const assets = e.assets;
      if (assets && assets.length > 0) {
        const content = this.content(e, assets, shown);
        if (plays.enterAnimations.length > 0) {
          content.enterAnimations = plays.enterAnimations;
        }
        if (plays.previousHideAnimations.length > 0) {
          content.previousHideAnimations = plays.previousHideAnimations;
        }
        if (plays.exitAnimations.length > 0) {
          content.exitAnimations = plays.exitAnimations;
        }
        out.content = content;
        if (framing) {
          out.framing = framing;
        }
      } else if (e.control === "show" && framing) {
        out.framing = framing;
      }
      if (targetAnimations.length > 0) {
        out.targetAnimations = targetAnimations;
      }
      instructions.push(out);
    }
    return instructions;
  }

  protected content(e: ImageInstruction, assets: string[], shown: ShownPicture[] | undefined): PictureContent {
    return this._parts.pictures.withPictureLooks(() => {
      const imageNames = assets.join(" ");
      const videoSrcs = assets
        .map((a) => this._parts.pictures.getVideoSrcByName(a))
        .filter((s): s is string => Boolean(s));
      const imageAssets = assets.filter(
        (a) => !this._parts.pictures.getVideoSrcByName(a),
      );
      const picks = new Map<string, ImagePick | undefined>();
      const pickOf = (a: string) => {
        if (!picks.has(a)) {
          picks.set(a, this._parts.pictures.imagePick(e, a));
        }
        return picks.get(a);
      };
      const background =
        imageAssets.length > 0
          ? imageAssets
              .map((a) => this._parts.pictures.getBackgroundImageFromString(a, undefined, pickOf(a)))
              .reverse()
              .join(", ")
          : "none";
      const srcsOf = (a: string) =>
        pickOf(a) === undefined
          ? this._parts.pictures.getImageSrcsFromValue(a)
          : this._parts.pictures.getImageAssets("", a, undefined, pickOf(a)).map((asset) => asset.src);
      const src = imageAssets.flatMap((a) => srcsOf(a))[0];
      const srcs = [
        ...new Set([
          ...imageAssets
            .flatMap((a) => srcsOf(a) ?? [])
            .filter((s) => !s.startsWith("data:")),
          ...videoSrcs.slice(0, 1),
        ]),
      ];
      const content: PictureContent = {
        background,
        imageNames,
        srcs,
      };
      if (src != null) {
        content.src = src;
      }
      const sources = [
        ...new Set(
          imageAssets.flatMap((a) => {
            const named = srcsOf(a);
            return named?.length
              ? named
              : this._parts.pictures.getImageUrlsFromBackground(this._parts.pictures.getBackgroundImageFromString(a, undefined, pickOf(a)));
          }),
        ),
      ];
      if (sources.length > 0) {
        content.sources = sources;
      }
      const videoSrc = videoSrcs[0];
      if (videoSrc) {
        content.video = {
          src: videoSrc,
          loop: !e.once,
          muted: Boolean(e.mute),
          ...this._parts.pictures.getMovieMixer(),
          ...(this._port.showsMovieStill() ? { preview: true } : {}),
        };
      }
      const morph = this._parts.morphs.content(imageAssets, pickOf, shown);
      if (morph) {
        content.morph = morph;
      }
      const pictures = this._parts.pictures.getLayeredPictures(imageAssets, pickOf, shown);
      if (pictures.length > 0) {
        content.pictures = pictures;
      }
      return content;
    });
  }

  protected async applyChanges(
    target: string,
    sequence: ImageInstruction[] | null,
    instant: boolean,
    { time, view, exits = false, elements, bends = false, departing = false, beat, revealLayer = true, tracked = false }: PictureWriteOptions = {},
  ) {
    const targetEls = elements ?? this.pictureElements(target);
    const animateOnly = this.supersede(targetEls, sequence, instant);
    if (!sequence && this._parts.composer.knownEmpty("image", targetEls)) {
      return;
    }
    if (!sequence) {
      this.emptied.add(targetEls);
    }
    const moving = !instant && this._parts.timeline.moving();
    const timed = (e: ImageInstruction) => this._port.timedPicture(e);
    const hides = sequence ? pictureHide(sequence, timed) : undefined;
    const write: PictureWrite = { target, sequence, instant, time, view, bends, departing, revealLayer, elementName: targetEls[0]?.name };
    const leaving = this.leave(write, targetEls, hides);
    const writing = targetEls.filter((el) => !leaving.includes(el));
    const later = new LaterArrivals<Element>(moving && revealLayer && !animateOnly ? (sequence ?? []) : [], time != null, this._port.context() as AnimationContext);
    const arriving = this.reveal(departing ? [] : writing, { sequence, animateOnly, revealLayer, moving, hides, later });
    if (!departing && !animateOnly) {
      this._parts.composer.noteContent("image", writing, !sequence);
    }
    if (writing.length === 0) {
      if (tracked) {
        this.noteSent(target, sequence ?? [], time);
      }
      return;
    }
    const exit = exits && !instant && sequence?.some(timed) ? this._parts.timeline.beginExit(writing) : undefined;
    this._parts.composer.flush();
    this.present(arriving, later);
    const plays = this.plays(write, writing, arriving);
    const requests = this.requests(write, writing, later, { exit, leaves: leaving.length > 0, plays });
    if (tracked) {
      this.noteSent(target, sequence ?? [], time, requests);
    }
    this.noteForBeat(write, targetEls, writing, plays);
    await Promise.all(requests.map((request) => this.send(request, exit, beat)));
  }

  protected supersede(targetEls: Element[], sequence: ImageInstruction[] | null, instant: boolean): boolean {
    if (!this._parts.motions.collectingPictures) {
      this._parts.motions.supersedeBeatPictures(targetEls);
    }
    if (instant) {
      this._parts.timeline.dropExits((el) => targetEls.includes(el));
    }
    const animateOnly = Boolean(
      sequence &&
        sequence.length > 0 &&
        sequence.every((e) => e.control === "animate" && !e.assets?.length),
    );
    if (sequence?.length && !animateOnly) {
      for (const el of targetEls) {
        this.overwritten.add(el);
      }
    }
    return animateOnly;
  }

  protected leave({ target, sequence, view, departing }: PictureWrite, targetEls: Element[], hides: PictureReveal["hides"]): Element[] {
    const leaving = targetEls.filter(
      (targetEl) =>
        !departing &&
        (!sequence || hides === "plain") &&
        this._parts.timeline.leaves(targetEl, "image", (keepShown) =>
          this.hide(target, targetEl, keepShown, sequence, view),
        ),
    );
    for (const targetEl of leaving) {
      this._port.noteHidden(targetEl, !sequence);
    }
    if (this._parts.motions.collectingPictures) {
      this._parts.motions.supersedeBeatPictures(leaving);
    }
    return leaving;
  }

  protected arrives(targetEl: Element, { revealLayer, moving, hides, later }: PictureReveal): boolean {
    return (!hides || later.opens) && (revealLayer || !this._parts.timeline.waitsToArrive(targetEl)) && this._parts.timeline.arrives(targetEl, "image", moving);
  }

  protected reveal(writing: Element[], write: PictureReveal): Element[] {
    const { sequence, animateOnly, revealLayer, moving, hides, later } = write;
    const arriving: Element[] = [];
    for (const targetEl of writing) {
      const unseen = revealLayer && this._parts.timeline.waitsToArrive(targetEl);
      const contents = this._parts.timeline.contentsOf(targetEl);
      const waits = later.waits(targetEl, this._parts.timeline.aboutToLeave(targetEl) || (contents.size > 0 && !unseen));
      if (sequence && !animateOnly) {
        this._port.noteHidden(targetEl, false);
        const arrives = this.arrives(targetEl, write) && !waits;
        if (arrives) {
          arriving.push(targetEl);
        }
        if (hides) {
          contents.delete("image");
        }
        const settles = hides && !arrives && !waits;
        this._port.updateElementUncounted(targetEl, {
          style: { display: settles && unseen ? "none" : null },
          ...presenceAttributes(
            !settles
              ? this._parts.timeline.presenceMark(targetEl, arrives, waits ? "wait" : revealLayer ? "drop" : undefined)
              : contents.size === 0
                ? this._parts.timeline.settleMark(targetEl, moving && hides === "timed")
                : {},
          ),
        });
      } else if (!sequence && this._parts.timeline.contentsOf(targetEl).size === 0 && !this._port.holdsRoom(targetEl)) {
        this._port.noteHidden(targetEl, true);
        this._port.updateElementUncounted(targetEl, {
          style: { display: "none" },
          ...presenceAttributes(this._parts.timeline.settleMark(targetEl)),
        });
      }
    }
    return arriving;
  }

  protected present(arriving: Element[], later: LaterArrivals<Element>): void {
    if (arriving.length > 0) {
      void this._parts.timeline.present(arriving, "show");
    }
    for (const ids of later.motions) {
      void this._parts.timeline.present([...ids.keys()], "show", (el) => ({ arrival: ids.get(el) }), null, this._parts.composer.composingBeat());
    }
  }

  protected plays({ sequence, instant }: PictureWrite, writing: Element[], arriving: Element[]): boolean {
    return (
      !instant &&
      (writing.some((el) => !arriving.includes(el)) ||
        Boolean(sequence?.some((e) => e.control === "animate" || this._port.timedPicture(e))))
    );
  }

  protected requests(
    { target, sequence, instant, time, view, bends, departing, revealLayer, elementName }: PictureWrite,
    writing: Element[],
    later: LaterArrivals<Element>,
    { exit, leaves, plays }: { exit: PictureExit | undefined; leaves: boolean; plays: boolean },
  ): PictureRequest[] {
    const timed = (e: ImageInstruction) => this._port.timedPicture(e);
    const parts = pictureParts(sequence ?? [], instant);
    const exitPart = parts.findLast((part) => pictureHide(part.sequence, timed)) ?? parts.at(-1);
    let partView = view;
    return parts.map((part) => {
      const at = part.startsWithLine ? time : this._parts.motions.wordsTime(time);
      const request = WriteImageMessage.type.request({
        target,
        instructions: later.into(part.sequence, this.resolve(part.sequence, instant, partView, elementName, revealLayer)),
        instant,
        ...(at != null ? { time: at } : {}),
        ...(part.startsWithLine ? { startsWithLine: true as const } : {}),
        ...(leaves || departing || this._port.namesWriteElements(target, writing)
          ? { elements: writing.map((el) => el.id) }
          : {}),
        ...(exit && part === exitPart ? { reportsExit: true } : {}),
        ...(bends && !instant ? { bends: true } : {}),
      });
      partView = this.viewAfter(part.sequence, partView);
      return this._parts.composer.onBeat(request, plays && !part.startsWithLine);
    });
  }

  protected noteForBeat(
    { target, sequence, view, revealLayer, elementName }: PictureWrite,
    targetEls: Element[],
    writing: Element[],
    plays: boolean,
  ): void {
    if (this._parts.motions.collectingPictures && !plays) {
      this._parts.motions.supersedeBeatPictures(targetEls);
    } else if (this._parts.motions.collectingPictures) {
      this._parts.motions.notePicture(writing, () =>
        WriteImageMessage.type.request({
          target,
          instructions: sequence ? this.resolve(sequence, true, view, elementName, revealLayer) : [],
          instant: true,
        }),
      );
    }
  }

  protected send(request: PictureRequest, exit: PictureExit | undefined, beat: number | undefined): Promise<unknown> {
    const written = request.params.bends && !this._parts.composer.composing
      ? this._port.settled(request.method, this._parts.composer.sendBend(request, beat))
      : this._port.emitSettled(request);
    if (exit && request.params.reportsExit) {
      const report = this._parts.composer.exitReport(request);
      void (report ? this._port.settled(request.method, report) : written).then(() => this._parts.timeline.endExit(exit));
    }
    return written;
  }

  writeTo(
    target: string,
    elements: Element[],
    sequence: ImageInstruction[] | null,
    instant: boolean,
    time?: number,
    view?: PictureView,
    exits = false,
  ) {
    return this.applyChanges(target, sequence, instant, { time, view, exits, elements });
  }

  protected hide(
    target: string,
    targetEl: Element,
    keepShown: boolean,
    sequence: ImageInstruction[] | null,
    view?: PictureView,
  ) {
    if (!keepShown) {
      this._port.updateElementUncounted(targetEl, {
        style: { display: "none" },
        attributes: { [PRESENCE_ATTRIBUTE]: null },
      });
    }
    this._parts.composer.noteContent("image", [targetEl], true);
    this._parts.composer.flush();
    void this._port.emitSettled(
      WriteImageMessage.type.request({
        target,
        instructions: sequence ? this.resolve(sequence, true, view, targetEl.name) : [],
        instant: true,
        elements: [targetEl.id],
      }),
    );
  }

  async clear(target: string) {
    this._undrawn.delete(target);
    this._sent.delete(target);
    this.saveState(target, null);
    this._parts.styleImages.forgetStyleImageShows(target);
    if (!this.simulating()) {
      await this.applyChanges(target, null, true);
    }
  }

  async clearFilled(target: string, empty: readonly string[]) {
    const emptied = this._state.pictureCleared?.filter((path) => !empty.includes(path)) ?? [];
    const elements = this.pictureElements(target).filter((el) => this._port.pictureEmptied(el, emptied));
    if (elements.length > 0) {
      await this.applyChanges(target, null, true, { elements });
    }
  }

  async clearAll(targets: string[]) {
    await Promise.all(targets.map((target) => this.clear(target)));
  }

  async write(
    target: string,
    events: ImageInstruction[],
    instant = false,
    time?: number,
    speaker?: string,
  ) {
    const view = this.viewAfter(ownEntry(this._state.image, target) ?? []);
    const pinnedViews = new Map<Element, PictureView>();
    for (const el of this._parts.styleImages.styleImageReach(target)) {
      const shows = this._state.styleImage?.[el.id]?.shows;
      if (pictureShown(shows)) {
        pinnedViews.set(el, this.viewAfter(shows!));
      }
    }
    const styled = pinnedViews.size > 0;
    let reached = view;
    const sequence = events
      .filter((event) => {
        const onlyTravels = event.control === "animate" && event.to && !event.with && !event.assets?.length;
        const kept = !onlyTravels || reached.picture || styled;
        reached = this.nextView(event, reached);
        return kept;
      })
      .map((event) =>
        event.assets?.length ? { ...event, speaker: speaker ?? "" } : event,
      );
    if (sequence.length === 0 && events.length > 0) {
      return;
    }
    const onScreen =
      pictureShown(ownEntry(this._state.image, target)) ||
      this._parts.timeline.exiting(target) ||
      sequence.some((e) => e.control === "show" && e.assets?.length);
    const drawn = this.withUndrawn(target, sequence, ownEntry(this._state.image, target) ?? [], time, (el) => pinnedViews.has(el));
    const tracked = !instant && !this.simulating();
    if (tracked) {
      this.openSent(target);
    } else {
      this._sent.delete(target);
    }
    this.saveState(target, sequence);
    const replaces = sequence.some((e) => e.assets?.length || e.control === "hide");
    if (replaces) {
      this._parts.styleImages.holdStyleImages(target);
    } else {
      this._parts.styleImages.followStyleImageShows(target, sequence);
    }
    if (this._state.pictureCleared) {
      const indexed = target.includes("#");
      const numbered = indexed ? this._port.picturePlace(target) : undefined;
      const places = new Set(
        !replaces
          ? this._parts.catalog.markedPaths(target)
          : indexed
            ? [numbered]
            : [...this._parts.catalog.contentPlaces(target, "all").values()].flat(),
      );
      const cleared = this._state.pictureCleared.filter((path) => !places.has(path.split("|")[0]));
      this._state.pictureCleared =
        replaces && indexed && numbered === undefined ? this._parts.clears.refilled(cleared, target) : cleared;
      if (this._state.pictureCleared.length === 0) {
        delete this._state.pictureCleared;
      }
    }
    if (!this.simulating()) {
      const exits = onScreen && !pictureShown(ownEntry(this._state.image, target));
      if (replaces || !styled) {
        await this.applyChanges(target, drawn, instant, { time, view, exits, tracked });
        return;
      }
      const rest = this.pictureElements(target).filter((el) => !pinnedViews.has(el));
      await Promise.all([
        ...[...pinnedViews].map(([el, own]) => this.applyChanges(target, sequence, instant, { time, view: own, elements: [el] })),
        ...(rest.length > 0 ? [this.applyChanges(target, drawn, instant, { time, view, exits, elements: rest, tracked })] : []),
      ]);
    }
  }

  styleInstructions(element: Element, picture: string, before: ImageState[], instant: boolean): WriteImageInstruction[] {
    return this.resolve([{ control: "show", assets: [picture], speaker: "" }], instant, this.viewAfter(before), element.name, false);
  }

  async writeStyle(
    target: string,
    element: Element,
    picture: string | undefined,
    before: ImageState[],
    instant: boolean,
    bends: boolean,
    ...[departing = false, beat]: StyleWriteOptions
  ) {
    if (!picture) {
      if (!pictureShown(before)) {
        return;
      }
      if (!this.simulating()) {
        await this.applyChanges(target, null, true, { elements: [element] });
      }
      return;
    }
    const view = this.viewAfter(before);
    const sequence: ImageInstruction[] = [{ control: "show", assets: [picture], speaker: "" }];
    if (!this.simulating()) {
      await this.applyChanges(target, sequence, instant, { view, elements: [element], bends, departing, beat, revealLayer: false });
    }
  }
}
