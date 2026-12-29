import {
  PRESENCE_ATTRIBUTE,
  STREAM_FROM_ATTRIBUTE,
  STREAM_ORIGIN_ATTRIBUTE,
  STREAM_RESERVED_ATTRIBUTE,
} from "@impower/sparkdown/src/compiler/syntax";
import type { Element } from "../classes/helpers/Element";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatMotions } from "../compose/BeatMotions";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { MountedLayouts } from "../navigation/MountedLayouts";
import { collectNodes, makeScope, type MountedStream, type StreamEntryView } from "../reactive/reactiveRegions";
import type { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import type { ElementTree } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";
import type { MotionPhase } from "../types/OwnedMotion";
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

export interface StreamEntryParts {
  readonly recorder: Pick<StreamRecorder, "avatarOf" | "originWord" | "resolvedTemplate" | "stream">;
  readonly layouts: Pick<MountedLayouts, "get">;
  readonly tree: Pick<ElementTree, "answersTo" | "attached" | "searchForAll">;
  readonly reconciler: Pick<ReactiveTreeReconciler, "mountChildren">;
  readonly timeline: Pick<PresenceTimeline, "presenceMark" | "present">;
  readonly motions: Pick<BeatMotions, "afterLeave" | "own" | "stage">;
  readonly composer: Pick<BeatComposer, "afterSent" | "composingBeat" | "follow">;
  readonly image: Pick<ImageChannel, "writeStyle">;
}

export interface StreamEntryPort {
  updateElement(element: Element, state: ElementState): void;
  updateElementUncounted(element: Element, state: ElementState): void;
}

export class StreamEntryViews {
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

  protected unhide(view: StreamEntryView): void {
    for (const root of collectNodes(view.group)) {
      this._port.updateElement(root, { style: { visibility: null } });
    }
  }

  showReserved(view: StreamEntryView): void {
    const { composer, motions } = this._parts;
    const show = () => this.unhide(view);
    const beat = composer.composingBeat();
    if (!beat) {
      show();
      return;
    }
    motions.own(beat, {
      phase: "arrive",
      start: () => {
        show();
        return Promise.resolve();
      },
      finish: () => {},
      settle: show,
    });
  }

  arrive(view: StreamEntryView, phase: MotionPhase = "arrive"): void {
    const { composer, motions, timeline } = this._parts;
    const roots = collectNodes(view.group);
    for (const root of roots) {
      this._port.updateElement(root, { attributes: timeline.presenceMark(root, true) });
    }
    const joins = phase === "move";
    motions.stage(roots);
    const beat = composer.composingBeat();
    if (!beat) {
      if (joins) {
        this.unhide(view);
      }
      void timeline.present(roots, "show", undefined, null);
      return;
    }
    motions.own(beat, {
      phase,
      ahead: true,
      start: () => {
        if (joins) {
          this.unhide(view);
        }
        return timeline.present(collectNodes(view.group), "show", undefined, null, beat);
      },
      finish: () => {},
      settle: () => {
        if (joins) {
          this.unhide(view);
        }
        for (const root of collectNodes(view.group)) {
          this._port.updateElement(root, { attributes: { [PRESENCE_ATTRIBUTE]: null } });
        }
      },
    });
  }

  travel(mount: MountedStream, view: StreamEntryView, entry: StreamEntry): boolean {
    const own = new Set(collectNodes(view.group));
    const origin = this.originOf(mount, entry, own);
    if (!origin) {
      return false;
    }
    for (const el of own) {
      this._port.updateElement(el, { style: { visibility: null }, attributes: { [STREAM_FROM_ATTRIBUTE]: origin.id } });
    }
    this.unmarkAfterCompose(own, STREAM_FROM_ATTRIBUTE);
    return true;
  }

  holdOrigins(mount: MountedStream, entries: readonly StreamEntry[]): Set<Element> {
    const origins = new Set(
      entries
        .flatMap((entry) => (entry.carried ? [] : [this.originOf(mount, entry, new Set())]))
        .filter((origin): origin is Element => origin !== undefined),
    );
    for (const origin of origins) {
      this._port.updateElement(origin, { attributes: { [STREAM_ORIGIN_ATTRIBUTE]: "" } });
    }
    return origins;
  }

  releaseOrigins(origins: ReadonlySet<Element>): void {
    this.unmarkAfterCompose(origins, STREAM_ORIGIN_ATTRIBUTE);
  }

  protected unmarkAfterCompose(elements: ReadonlySet<Element>, attribute: string): void {
    const { composer, motions, tree } = this._parts;
    composer.afterSent((number) =>
      motions.afterLeave(() =>
        composer.follow(number, () => {
          for (const el of elements) {
            if (tree.attached(el)) {
              this._port.updateElement(el, { attributes: { [attribute]: null } });
            }
          }
        }),
      ),
    );
  }

  protected originOf(mount: MountedStream, entry: StreamEntry, own: ReadonlySet<Element>): Element | undefined {
    const word = this._parts.recorder.originWord(mount.node, entry, mount.at);
    const root = this._parts.layouts.get(mount.at.layout)?.element;
    return word && root ? firstNamed(root, word, own) : undefined;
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
