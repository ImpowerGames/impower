import {
  PRESENCE_ATTRIBUTE,
  STREAM_FROM_ATTRIBUTE,
  STREAM_ORIGIN_ATTRIBUTE,
  STREAM_RESERVED_ATTRIBUTE,
} from "@impower/sparkdown/src/compiler/syntax";
import type { Element } from "../classes/helpers/Element";
import { LayoutMotionMessage } from "../classes/messages/LayoutMotionMessage";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatMotions } from "../compose/BeatMotions";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { MountedLayouts } from "../navigation/MountedLayouts";
import { collectNodes, makeScope, type MountedStream, type StreamEntryView } from "../reactive/reactiveRegions";
import type { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import type { ElementTree } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";
import type { StreamEntry } from "../types/StreamState";
import { firstNamed, lineLabelled } from "../utils/streamTemplate";
import type { ImageChannel } from "./ImageChannel";
import type { SavedEntryField, StreamRecorder } from "./StreamRecorder";

const AVATAR_ELEMENT = "avatar";

export type EntryMark =
  | "data-latest"
  | "data-carried"
  | "data-typing"
  | "data-speaker-repeated"
  | typeof STREAM_RESERVED_ATTRIBUTE;

export type EntryPlace = "joins" | "follows" | "starts";

export interface StreamEntryParts {
  readonly recorder: Pick<StreamRecorder, "avatarOf" | "originWord" | "resolvedTemplate" | "stream">;
  readonly layouts: Pick<MountedLayouts, "get">;
  readonly tree: Pick<ElementTree, "answersTo" | "attached" | "searchForAll">;
  readonly reconciler: Pick<ReactiveTreeReconciler, "mountChildren">;
  readonly timeline: Pick<PresenceTimeline, "presenceMark" | "present">;
  readonly motions: Pick<BeatMotions, "afterLeave" | "leadTime" | "own">;
  readonly composer: Pick<BeatComposer, "afterSent" | "ask" | "composingBeat" | "enterGroup" | "follow">;
  readonly image: Pick<ImageChannel, "writeStyle">;
}

export interface StreamEntryPort {
  updateElement(element: Element, state: ElementState): void;
  updateElementUncounted(element: Element, state: ElementState): void;
}

export class StreamEntryViews {
  protected _origins = new WeakMap<Element, number>();

  constructor(
    protected readonly _parts: StreamEntryParts,
    protected readonly _port: StreamEntryPort,
  ) {}

  build(mount: MountedStream, entry: StreamEntry): StreamEntryView {
    const { recorder, reconciler } = this._parts;
    const scope = makeScope(mount.scope.env, {
      slots: mount.scope.slots,
      base: mount.scope.base,
      place: { outer: mount.scope.place, entry: true },
      labels: { parent: mount.element, entry },
    });
    const template = recorder.resolvedTemplate(mount.node, entry, mount.at);
    const group = template
      ? reconciler.mountChildren(mount.element, [lineLabelled(template, entry)], scope, null)
      : [];
    return { group, scope };
  }

  mark(view: StreamEntryView, attribute: EntryMark, value: string | null): void {
    if (attribute === "data-carried") {
      view.carried = value !== null;
    }
    for (const root of collectNodes(view.group)) {
      this._port.updateElement(root, { attributes: { [attribute]: value } });
    }
  }

  restate(view: StreamEntryView, visibility: "hidden" | null, reserved = false): void {
    for (const root of collectNodes(view.group)) {
      this._port.updateElement(root, {
        style: { visibility },
        attributes: reserved ? { "data-latest": null, [STREAM_RESERVED_ATTRIBUTE]: "" } : { "data-latest": null },
      });
    }
  }

  arrive(view: StreamEntryView, place: EntryPlace, animates: boolean, hidden: boolean, origin?: Element): void {
    const { composer, motions, timeline } = this._parts;
    const beat = composer.composingBeat();
    const waits = beat !== undefined && place === "follows";
    if (animates) {
      this.updateAll(view, (root) => ({ attributes: timeline.presenceMark(root, true) }));
    }
    if (waits) {
      this.updateAll(view, () => ({ style: { visibility: "hidden" } }));
    }
    const show = () => {
      if (hidden || waits) {
        this.updateAll(view, () => ({ style: { visibility: null } }));
      }
    };
    const enter = () => {
      show();
      return animates ? timeline.present(collectNodes(view.group), "show", undefined, null, beat) : Promise.resolve();
    };
    if (!beat) {
      if (origin && place === "follows") {
        this.travel(view, origin);
      }
      void enter();
      return;
    }
    const follow = waits && origin ? this.followFrom(beat.number, view, origin) : undefined;
    motions.own(beat, {
      phase: place === "joins" ? "leave" : "arrive",
      ...(place === "starts" ? { together: true } : { ahead: true }),
      start: follow ? () => follow.start(enter) : enter,
      finish: () => {},
      settle: () => {
        follow?.end();
        show();
        if (animates) {
          this.updateAll(view, () => ({ attributes: { [PRESENCE_ATTRIBUTE]: null } }));
        }
      },
    });
  }

  protected updateAll(view: StreamEntryView, state: (root: Element) => ElementState): void {
    for (const root of collectNodes(view.group)) {
      this._port.updateElement(root, state(root));
    }
  }

  travel(view: StreamEntryView, origin: Element): void {
    const own = collectNodes(view.group);
    this.startFrom(own, origin);
    this.afterCompose(() => this.unmarkFrom(own));
  }

  protected startFrom(own: readonly Element[], origin: Element): void {
    for (const el of own) {
      this._port.updateElement(el, { style: { visibility: null }, attributes: { [STREAM_FROM_ATTRIBUTE]: origin.id } });
    }
  }

  protected unmarkFrom(own: readonly Element[]): void {
    for (const el of own.filter((each) => this._parts.tree.attached(each))) {
      this._port.updateElement(el, { attributes: { [STREAM_FROM_ATTRIBUTE]: null } });
    }
  }

  protected followFrom(
    beat: number,
    view: StreamEntryView,
    origin: Element,
  ): { start: (enter: () => Promise<unknown>) => Promise<unknown>; end: () => void } {
    const { composer, motions, tree } = this._parts;
    let held = true;
    const end = () => {
      if (held) {
        held = false;
        this.releaseOrigin(origin);
      }
    };
    this.holdOrigin(origin);
    return {
      start: (enter) => {
        const own = tree.attached(origin) ? collectNodes(view.group) : [];
        let played: Promise<unknown>[] = [];
        composer.enterGroup(() => {
          this.startFrom(own, origin);
          played = [enter(), composer.ask(LayoutMotionMessage.type.request({}))];
          return [];
        }, motions.leadTime(), beat);
        composer.follow(beat, () => {
          this.unmarkFrom(own);
          end();
        });
        return Promise.all(played);
      },
      end,
    };
  }

  protected holdOrigin(origin: Element): void {
    const holds = this._origins.get(origin) ?? 0;
    this._origins.set(origin, holds + 1);
    if (holds === 0) {
      this._port.updateElement(origin, { attributes: { [STREAM_ORIGIN_ATTRIBUTE]: "" } });
    }
  }

  protected releaseOrigin(origin: Element): void {
    const holds = (this._origins.get(origin) ?? 0) - 1;
    if (holds > 0) {
      this._origins.set(origin, holds);
      return;
    }
    this._origins.delete(origin);
    if (this._parts.tree.attached(origin)) {
      this._port.updateElement(origin, { attributes: { [STREAM_ORIGIN_ATTRIBUTE]: null } });
    }
  }

  holdOrigins(mount: MountedStream, entries: readonly StreamEntry[]): Set<Element> {
    const origins = new Set(
      entries
        .flatMap((entry) => (entry.carried ? [] : [this.originOf(mount, entry)]))
        .filter((origin): origin is Element => origin !== undefined),
    );
    origins.forEach((origin) => this.holdOrigin(origin));
    return origins;
  }

  releaseOrigins(origins: ReadonlySet<Element>): void {
    this.afterCompose(() => origins.forEach((origin) => this.releaseOrigin(origin)));
  }

  protected afterCompose(work: () => void): void {
    const { composer, motions } = this._parts;
    composer.afterSent((number) => motions.afterLeave(() => composer.follow(number, work)));
  }

  originOf(mount: MountedStream, entry: StreamEntry, view?: StreamEntryView): Element | undefined {
    const word = this._parts.recorder.originWord(mount.node, entry, mount.at);
    const root = this._parts.layouts.get(mount.at.layout)?.element;
    return word && root ? firstNamed(root, word, new Set(view ? collectNodes(view.group) : [])) : undefined;
  }

  applySaved(
    mount: MountedStream,
    view: StreamEntryView,
    index: number,
    within?: (element: Element) => boolean,
  ): void {
    this.applyField("styles", mount, view, index, within);
    this.applyField("attributes", mount, view, index, within);
  }

  protected applyField(
    field: SavedEntryField,
    mount: MountedStream,
    view: StreamEntryView,
    index: number,
    within?: (element: Element) => boolean,
  ): void {
    const stream = this._parts.recorder.stream(mount.key);
    const id = stream?.entries[index]?.id;
    const savedMap = id === undefined ? undefined : stream?.[field]?.[id];
    if (!savedMap) {
      return;
    }
    const roots = collectNodes(view.group);
    for (const [target, saved] of Object.entries(savedMap)) {
      const patch = Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, v || null]));
      for (const el of this.matching(roots, target)) {
        if (within && !within(el)) {
          continue;
        }
        if (field === "styles") {
          this._port.updateElement(el, { style: patch });
        } else {
          this._port.updateElementUncounted(el, { attributes: patch });
        }
      }
    }
  }

  protected matching(roots: readonly Element[], target: string): Element[] {
    const { tree } = this._parts;
    return roots.flatMap((root) =>
      tree.answersTo(root, target) ? [root, ...tree.searchForAll(root, target)] : tree.searchForAll(root, target),
    );
  }

  writeAvatar(
    view: StreamEntryView,
    roots: readonly Element[],
    entry: StreamEntry,
    replaced?: (el: Element) => boolean,
  ): void {
    const avatar = this._parts.recorder.avatarOf(entry);
    const elements = this.matching(roots, AVATAR_ELEMENT);
    const stale = replaced ? elements.filter(replaced) : view.avatar === avatar ? [] : elements;
    view.avatar = avatar;
    for (const el of stale) {
      void this._parts.image.writeStyle(AVATAR_ELEMENT, el, avatar || undefined, [], true, false);
    }
  }
}
