import type { ImageInstruction } from "../../../core/types/Instruction";
import type { Instructions } from "../../../core/types/Instructions";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { Element } from "../classes/helpers/Element";
import type { BeatWait } from "../compose/Composition";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { PicturePlace } from "../media/pictureChanges";
import type { StyleImageController } from "../media/StyleImageController";
import { collectNodes, firstLiveOfGroup, makeScope, type CastEntryView, type MountedCast } from "../reactive/reactiveRegions";
import type { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import type { ElementTree } from "../tree/ElementTree";
import type { CastEntry, CastState, EmptiedContent } from "../types/CastState";
import type { ElementState } from "../types/ElementState";
import type { LiveClears } from "../utils/liveClears";
import { pictureHide, pictureShown } from "../utils/pictureSequence";
import type { ScopeEnv } from "../utils/templatedScopes";
import type { CastRecorder, CastWrite } from "./CastRecorder";
import type { ImageChannel } from "./ImageChannel";
import type { TextChannel } from "./TextChannel";

export interface CastParts {
  readonly recorder: CastRecorder;
  readonly tree: Pick<ElementTree, "attached" | "entryTargets" | "writeCandidates">;
  readonly reconciler: Pick<ReactiveTreeReconciler, "destroyGroup" | "mountChildren" | "removeGroup">;
  readonly timeline: Pick<PresenceTimeline, "afterExits" | "arrive" | "arrivesInGroup" | "comesBack" | "dropExits" | "exitsWithin" | "moving" | "styled">;
  readonly clears: Pick<LiveClears, "emptiedCast">;
  readonly styleImages: Pick<StyleImageController<BeatWait>, "followStyleImageElements" | "holdStyleImageElements">;
  readonly image: Pick<ImageChannel, "shown" | "shownIn" | "writeTo">;
  readonly text: Pick<TextChannel, "writeElements">;
}

export interface CastPort {
  simulating(): boolean;
  timedPicture(event: ImageInstruction): boolean;
  updateElement(element: Element, state: ElementState): void;
}

type LaterHide = Required<Pick<CastWrite, "target" | "exits">> & { image: ImageInstruction[] };

export class CastChannel {
  protected _mounted = new Map<string, MountedCast[]>();

  protected _pending = new Map<string, CastWrite>();

  protected _hides = new Map<string, ImageInstruction[]>();

  protected _left = new WeakMap<MountedCast, Map<number, string>>();

  constructor(
    protected readonly _parts: CastParts,
    protected readonly _port: CastPort,
  ) {}

  get active(): boolean {
    return this._mounted.size > 0;
  }

  setMountsAside(): () => void {
    const mounted = this._mounted;
    this._mounted = new Map();
    return () => {
      this._mounted = mounted;
    };
  }

  mountedEnv(key: string): ScopeEnv | undefined {
    return this._mounted.get(key)?.find((mount) => this._parts.tree.attached(mount.element))?.scope.env;
  }

  entries(layout: string, index = 0): readonly CastEntry[] {
    return this._parts.recorder.entries(layout, index);
  }

  standing(target: string, asset: string): PicturePlace[] {
    const { recorder, image, tree } = this._parts;
    const owner = recorder.ownerOf(asset);
    const places = this.live().flatMap(({ key }): PicturePlace[] => {
      const entry = recorder.cast(key)?.entries.find(({ speaker }) => speaker === owner);
      const holds = recorder.holdsPicture(key, owner, target);
      return holds ? [{ key, owner, shown: image.shownIn(ownEntry(entry?.image, target) ?? []) }] : [];
    });
    const plain = places.length === 0 || tree.writeCandidates(target, "all").length > 0;
    return plain ? [...places, { key: "", owner: "", shown: image.shown(target) }] : places;
  }

  pictureNames(): string[] {
    return this._parts.recorder.pictureNames();
  }

  forget(): void {
    this.dropPending();
  }

  unmount(): void {
    this._mounted.clear();
    this.dropPending();
  }

  loaded(): void {
    this._parts.recorder.loaded();
  }

  started(): void {
    this._parts.recorder.started();
  }

  shown(key: string): void {
    this._parts.recorder.shown(key);
  }

  record(instructions: Instructions): void {
    const writes = this._parts.recorder.record(instructions);
    if (this._port.simulating()) {
      return;
    }
    for (const [target, events] of Object.entries(instructions.image ?? {})) {
      const hides = events.filter((e) => this.hides([e]));
      if (hides.length > 0) {
        this._hides.set(target, [...(this._hides.get(target) ?? []), ...hides]);
      }
    }
    for (const write of writes) {
      this._pending.set(`${write.key}|${write.id}|${write.kind}|${write.target}`, write);
    }
  }

  mounted(mount: MountedCast): void {
    const mounts = (this._mounted.get(mount.key) ?? []).filter((m) => this._parts.tree.attached(m.element));
    mounts.push(mount);
    this._mounted.set(mount.key, mounts);
    if (!this._port.simulating()) {
      this.render(mount, true);
    }
  }

  show(instant: boolean, time?: number): void {
    const hides = new Map(this._hides);
    const pending = this.takePending();
    if (this._port.simulating()) {
      return;
    }
    for (const mount of this.live()) {
      if (!instant) {
        this.renderLeaving(mount, pending, hides, time);
      }
      this.render(mount, instant, time, pending);
    }
  }

  showText(): void {
    const pending = this.takePending();
    if (this._port.simulating()) {
      return;
    }
    for (const mount of this.live()) {
      for (const entry of this._parts.recorder.cast(mount.key)?.entries ?? []) {
        const view = mount.views.get(entry.id);
        if (view) {
          const writes = pending.filter((write) => write.key === mount.key && write.id === entry.id);
          this.sync(view, entry, writes, true, undefined, false, ["text"]);
        }
      }
    }
  }

  restore(): void {
    this.dropPending();
    if (this._port.simulating()) {
      return;
    }
    for (const mount of this.live()) {
      this.render(mount, true, undefined, [], true);
    }
  }

  rewrite(mount: MountedCast, id: number, view: CastEntryView): void {
    const cast = this._parts.recorder.cast(mount.key);
    const entry = cast?.entries.find((e) => e.id === id);
    if (entry) {
      this.mark(view, entry, cast);
      this.sync(view, entry, [], true, undefined, true);
    } else if (view.leaving) {
      this.mark(view, view.leaving, cast);
      this.sync(view, view.leaving, [], true, undefined, true, ["text"]);
    }
  }

  protected takePending(): CastWrite[] {
    const pending = [...this._pending.values()];
    this.dropPending();
    return pending;
  }

  protected dropPending(): void {
    this._pending.clear();
    this._hides.clear();
  }

  protected live(): MountedCast[] {
    const all: MountedCast[] = [];
    for (const [key, mounts] of [...this._mounted]) {
      const live = mounts.filter((m) => this._parts.tree.attached(m.element));
      if (live.length === 0) {
        this._mounted.delete(key);
        continue;
      }
      this._mounted.set(key, live);
      all.push(...live);
    }
    return all;
  }

  protected renderLeaving(
    mount: MountedCast,
    pending: CastWrite[],
    hides: ReadonlyMap<string, ImageInstruction[]>,
    time?: number,
  ): void {
    const cast = this._parts.recorder.cast(mount.key);
    const entries = cast?.entries ?? [];
    const own = pending.filter((write) => write.key === mount.key && !entries.some(({ id }) => id === write.id));
    const dropped = new Map(own.flatMap(({ id, dropped }) => (dropped ? [[id, dropped] as const] : [])));
    const timed = new Set(own.filter((write) => this.hidesInTime(write)).map(({ id }) => id));
    const drawn = new Set([...entries, ...[...timed].map((id) => dropped.get(id))].map((entry) => entry?.speaker));
    for (const entry of entries) {
      const view = mount.views.get(entry.id);
      if (view) {
        const writes = pending.filter((write) => write.key === mount.key && write.id === entry.id);
        this.takeHides(view, entry, this.laterHides(view, entry, hides), writes, time);
      }
    }
    for (const id of new Set([...mount.views.keys(), ...timed])) {
      if (entries.some((entry) => entry.id === id)) {
        continue;
      }
      const running = mount.views.get(id);
      const last = dropped.get(id) ?? running?.entry;
      if (last && running?.leaving && !timed.has(id) && drawn.has(last.speaker)) {
        this.remove(mount, id, running, true);
        continue;
      }
      const writes = own.filter((write) => write.id === id);
      const entry = timed.has(id) ? last : running && last && this.stillLeaving(running, last, writes, hides, time);
      if (!entry) {
        delete running?.leaving;
        continue;
      }
      this.leave(mount, id, this.draw(mount, entry, cast, writes, false, time), entry);
    }
  }

  protected render(
    mount: MountedCast,
    instant: boolean,
    time?: number,
    pending: CastWrite[] = [],
    rewrite = false,
  ): void {
    const cast = this._parts.recorder.cast(mount.key);
    const entries = cast?.entries ?? [];
    const ids = new Set(entries.map((entry) => entry.id));
    for (const [id, view] of [...mount.views]) {
      if (!ids.has(id) && (instant || !view.leaving)) {
        this.remove(mount, id, view, Boolean(view.leaving));
      }
    }
    for (const entry of entries) {
      if (this.leftDrawing(mount, entry)) {
        continue;
      }
      const writes = pending.filter((write) => write.key === mount.key && write.id === entry.id);
      delete this.draw(mount, entry, cast, writes, instant, time, rewrite).leaving;
    }
  }

  protected leftDrawing(mount: MountedCast, entry: CastEntry): boolean {
    const known = this._left.get(mount) ?? new Map<number, string>();
    this._left.set(mount, known);
    const { left } = entry;
    if (!left) {
      known.delete(entry.id);
      return false;
    }
    const signature = JSON.stringify(left);
    const drawn = mount.views.get(entry.id);
    if (!drawn && known.get(entry.id) === signature) {
      return true;
    }
    const view = drawn ?? this.build(mount, entry);
    const gone = this.emptiedIn(view, entry, left);
    if (gone) {
      known.set(entry.id, signature);
    }
    if (!drawn) {
      this._parts.reconciler.destroyGroup(view.group);
    } else if (gone) {
      this.remove(mount, entry.id, drawn);
    }
    return gone;
  }

  protected emptiedIn(view: CastEntryView, entry: CastEntry, left: EmptiedContent): boolean {
    const nodes = collectNodes(view.group);
    const holding = [
      ...Object.entries(entry.image ?? {}).flatMap(([target, events]) => (pictureShown(events) ? [["image", target] as const] : [])),
      ...Object.entries(entry.text ?? {}).flatMap(([target, events]) => (events.length > 0 ? [["text", target] as const] : [])),
    ];
    const elements = holding.flatMap(([kind, target]) =>
      this.elementsFor(nodes, kind, target).map((el) => [`${kind}|${target}`, el] as const),
    );
    return elements.length > 0 && elements.every(([written, el]) => this._parts.clears.emptiedCast(left, written, el));
  }

  protected elementsFor(nodes: readonly Element[], kind: CastWrite["kind"], target: string): Element[] {
    return this._parts.tree.entryTargets(nodes, target, kind === "text" ? "line" : "all");
  }

  protected followingEntry(mount: MountedCast, entry: CastEntry): Element | null {
    const entries = this._parts.recorder.cast(mount.key)?.entries ?? [];
    const at = entries.findIndex(({ id }) => id === entry.id);
    for (const { id } of at < 0 ? [] : entries.slice(at + 1)) {
      const first = firstLiveOfGroup(mount.views.get(id)?.group ?? []);
      if (first) {
        return first;
      }
    }
    return null;
  }

  protected draw(
    mount: MountedCast,
    entry: CastEntry,
    cast: CastState | undefined,
    writes: CastWrite[],
    instant: boolean,
    time?: number,
    rewrite = false,
  ): CastEntryView {
    const { timeline } = this._parts;
    let view = mount.views.get(entry.id);
    const byStyle = !view && !instant && timeline.moving() && timeline.styled("show", [mount.element]);
    if (!view) {
      view = this.build(mount, entry);
      mount.views.set(entry.id, view);
      if (!instant) {
        timeline.arrivesInGroup(collectNodes(view.group));
      }
      timeline.comesBack({ owner: mount, key: entry.speaker }, collectNodes(view.group), byStyle);
    }
    view.entry = entry;
    const sent = instant ? writes : writes.map((write) => this.hidingAgain(view, write));
    for (const write of sent.filter(({ kind }) => kind === "image")) {
      if (this.hidesInTime(write)) {
        view.timed.add(write.target);
      } else {
        view.timed.delete(write.target);
      }
    }
    this.mark(view, entry, cast);
    this.sync(view, entry, sent, instant, time, rewrite);
    if (byStyle) {
      timeline.arrive(collectNodes(view.group));
    }
    return view;
  }

  protected hidesInTime({ exits, image }: CastWrite): boolean {
    return Boolean(exits && image) && this.hides(image!) === "timed";
  }

  protected hides(events: readonly ImageInstruction[]): "plain" | "timed" | undefined {
    return pictureHide(events, (e) => this._port.timedPicture(e));
  }

  protected hidingAgain(view: CastEntryView, write: CastWrite): CastWrite {
    const { timeline, tree } = this._parts;
    if (write.exits || !write.image || this.hides(write.image) !== "timed" || !view.timed.has(write.target)) {
      return write;
    }
    const elements = tree.entryTargets(collectNodes(view.group), write.target, "all");
    if (!timeline.exitsWithin(elements)) {
      return write;
    }
    timeline.dropExits((el) => elements.includes(el));
    return { ...write, exits: true };
  }

  protected stillLeaving(
    view: CastEntryView,
    entry: CastEntry,
    writes: readonly CastWrite[],
    hides: ReadonlyMap<string, ImageInstruction[]>,
    time?: number,
  ): CastEntry | undefined {
    const later = this.laterHides(view, entry, hides);
    const ends = later.filter(({ exits }) => !exits).length === view.timed.size;
    if (ends || !this._parts.timeline.exitsWithin(collectNodes(view.group))) {
      return undefined;
    }
    this.takeHides(view, entry, later, writes, time);
    return later.some(({ exits }) => exits) ? { ...entry } : entry;
  }

  protected laterHides(view: CastEntryView, entry: CastEntry, hides: ReadonlyMap<string, ImageInstruction[]>): LaterHide[] {
    return [...view.timed].flatMap((target) => {
      const image = [...(hides.get(entry.speaker) ?? []), ...(hides.get(target) ?? [])];
      return image.length > 0 ? [{ target, image, exits: image.every((e) => this.hides([e]) === "timed") }] : [];
    });
  }

  protected takeHides(view: CastEntryView, entry: CastEntry, later: readonly LaterHide[], writes: readonly CastWrite[], time?: number): void {
    const { timeline, tree } = this._parts;
    for (const { target, image, exits } of later) {
      const elements = tree.entryTargets(collectNodes(view.group), target, "all");
      const written = writes.some((write) => write.kind === "image" && write.target === target);
      if (written || !timeline.exitsWithin(elements)) {
        continue;
      }
      const drop = () => timeline.dropExits((el) => elements.includes(el));
      const hide = () => this.apply(view, entry, { id: entry.id, kind: "image", target, image, view: { picture: true }, exits }, false, time);
      if (exits) {
        drop();
        hide();
      } else {
        view.timed.delete(target);
        hide();
        drop();
      }
    }
  }

  protected leave(mount: MountedCast, id: number, view: CastEntryView, entry: CastEntry): void {
    if (view.leaving === entry) {
      return;
    }
    view.leaving = entry;
    const leaves = this._parts.timeline.afterExits(collectNodes(view.group), (cut) => {
      if (view.leaving === entry && mount.views.get(id) === view && this._parts.tree.attached(mount.element)) {
        this.remove(mount, id, view, cut);
      }
    });
    if (!leaves) {
      this.remove(mount, id, view);
    }
  }

  protected remove(mount: MountedCast, id: number, view: CastEntryView, cut = false): void {
    mount.views.delete(id);
    if (cut) {
      this._parts.reconciler.destroyGroup(view.group);
    } else {
      this._parts.reconciler.removeGroup(view.group, false, undefined, { owner: mount, key: view.entry?.speaker });
    }
  }

  protected build(mount: MountedCast, entry: CastEntry): CastEntryView {
    const { slots, base, place: outer } = mount.scope;
    const scope = makeScope(mount.scope.env, { slots, base, place: { outer, entry: true } });
    const template = this._parts.recorder.templateOf(mount.node, entry, mount.key);
    const group = template ? this._parts.reconciler.mountChildren(mount.element, [template], scope, this.followingEntry(mount, entry)) : [];
    return { group, scope, timed: new Set(), written: new Map(), marks: "" };
  }

  protected mark(view: CastEntryView, entry: CastEntry, cast: CastState | undefined): void {
    const attributes = {
      "data-speaker": entry.speaker,
      "data-variant": entry.variant ?? null,
      "data-latest": cast?.latest === entry.speaker ? "" : null,
    };
    const roots = collectNodes(view.group);
    const marks = `${JSON.stringify(attributes)}|${roots.map((root) => root.id).join(" ")}`;
    if (view.marks === marks) {
      return;
    }
    view.marks = marks;
    for (const root of roots) {
      this._port.updateElement(root, { attributes });
    }
  }

  protected sync(
    view: CastEntryView,
    entry: CastEntry,
    writes: CastWrite[],
    instant: boolean,
    time?: number,
    force = false,
    kinds: readonly CastWrite["kind"][] = ["image", "text"],
  ): void {
    const signature = (key: string, held: unknown) =>
      `${JSON.stringify(held)}${entry.emptied?.includes(key) ? "|emptied" : ""}${entry.places?.[key]?.join() ?? ""}`;
    const now = new Set<string>();
    for (const write of writes.filter((queued) => kinds.includes(queued.kind))) {
      const key = `${write.kind}|${write.target}`;
      now.add(key);
      const held = ownEntry<unknown>(entry[write.kind], write.target);
      this.apply(view, entry, write, instant, time, write.kind === "image" ? ((held as ImageInstruction[] | undefined) ?? null) : undefined);
      if (held) {
        view.written.set(key, signature(key, held));
      } else {
        view.written.delete(key);
      }
    }
    for (const kind of kinds) {
      for (const [target, held] of Object.entries(entry[kind] ?? {})) {
        const key = `${kind}|${target}`;
        if (now.has(key)) {
          continue;
        }
        now.add(key);
        if (!force && view.written.get(key) === signature(key, held)) {
          continue;
        }
        if (entry.emptied?.includes(key) || entry.places?.[key]) {
          this.apply(view, entry, { id: entry.id, kind, target, [kind]: held, only: "unmarked" }, true);
          this.apply(view, entry, { id: entry.id, kind, target, [kind]: null, only: "marked" }, true);
        } else {
          this.apply(view, entry, { id: entry.id, kind, target, [kind]: held }, true);
        }
        view.written.set(key, signature(key, held));
      }
    }
    for (const key of [...view.written.keys()]) {
      const [kind, target] = key.split("|") as [CastWrite["kind"], string];
      if (!now.has(key) && kinds.includes(kind)) {
        this.apply(view, entry, { id: entry.id, kind, target, [kind]: null }, true);
        view.written.delete(key);
      }
    }
  }

  protected apply(
    view: CastEntryView,
    entry: CastEntry,
    write: Omit<CastWrite, "key">,
    instant: boolean,
    time?: number,
    holds?: ImageInstruction[] | null,
  ): void {
    const { clears, styleImages, image, text } = this._parts;
    const elements = this.elementsFor(collectNodes(view.group), write.kind, write.target).filter(
      (el) => !write.only || clears.emptiedCast(entry, `${write.kind}|${write.target}`, el) === (write.only === "marked"),
    );
    const first = elements[0];
    if (!first) {
      return;
    }
    if (write.kind === "image") {
      if (holds !== undefined) {
        if (write.image && !write.image.some((e) => e.assets?.length || e.control === "hide")) {
          styleImages.followStyleImageElements(elements, write.image);
        } else {
          styleImages.holdStyleImageElements(elements, holds);
        }
      }
      void image.writeTo(
        write.target,
        elements,
        write.image ?? null,
        instant,
        time,
        write.view,
        write.exits,
      );
      return;
    }
    void text.writeElements(
      first.id,
      elements,
      write.text ?? null,
      instant,
      time,
      instant ? 0 : (write.shown ?? 0),
    );
  }
}
