import { STREAM_RESERVED_ATTRIBUTE, STREAM_STACK_ATTRIBUTE, type StreamSettings } from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { StreamRun } from "../../../core/classes/presenters/streamRuns";
import type { Instructions } from "../../../core/types/Instructions";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { Element } from "../classes/helpers/Element";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatMotions } from "../compose/BeatMotions";
import type { BeatWait } from "../compose/Composition";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { SwapGroups } from "../compose/SwapGroups";
import { showingName } from "../navigation/layoutPaths";
import type { MountedLayouts } from "../navigation/MountedLayouts";
import { collectNodes, type MountedStream, type ReactiveScope, type StreamEntryView } from "../reactive/reactiveRegions";
import type { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import { isWithin, type ElementTree } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";
import type { Presented } from "../types/Presented";
import type { DrawnStream, StreamEntry, StreamState } from "../types/StreamState";
import { entryClock, type LineClock } from "../utils/lineClock";
import type { LiveClears } from "../utils/liveClears";
import type { LiveStreamSettings } from "../utils/liveStreamSettings";
import { streamIn, type StreamAt } from "../utils/streamTemplate";
import type { ScopeEnv } from "../utils/templatedScopes";
import type { HeldRooms } from "./HeldRooms";
import type { EntryPlace, StreamEntryViews } from "./StreamEntryViews";
import type { SavedEntryField, StreamRecorder } from "./StreamRecorder";
import type { TextChannel } from "./TextChannel";

export interface StreamParts {
  readonly recorder: StreamRecorder;
  readonly views: StreamEntryViews;
  readonly rooms: Pick<HeldRooms, "hold" | "holdEachLine" | "holdOnce" | "keeps" | "rewriteNext">;
  readonly layouts: Pick<MountedLayouts, "get">;
  readonly tree: Pick<ElementTree, "attached" | "entryTargets" | "insideStream">;
  readonly reconciler: Pick<ReactiveTreeReconciler, "destroyGroup" | "removeGroup">;
  readonly timeline: Pick<PresenceTimeline, "arrivesInGroup" | "contentsOf" | "finishLeaves" | "moving" | "styled">;
  readonly motions: Pick<BeatMotions, "moveLayout" | "onTurn" | "resumeTime" | "stage">;
  readonly composer: Pick<BeatComposer, "composeDisplay" | "composingBeat" | "holds">;
  readonly swaps: Pick<SwapGroups, "pagesWait">;
  readonly clears: Pick<LiveClears, "end" | "liveKey" | "targets">;
  readonly settings: Pick<LiveStreamSettings, "stackAtMount">;
  readonly text: Pick<TextChannel, "change" | "empty" | "writeElements">;
}

export interface StreamPort {
  simulating(): boolean;
  storyLag(): number;
  partTargetLive(element: Element): boolean;
  updateElement(element: Element, state: ElementState): void;
}

interface Showing {
  instant: boolean;
  time?: number;
  clock?: LineClock;
  lag?: number;
}

interface StreamPass {
  readonly mount: MountedStream;
  readonly stream: DrawnStream | undefined;
  readonly presented: Showing | undefined;
  readonly instant: boolean;
  readonly rewriteFrom: number | undefined;
  readonly arriving: boolean;
  readonly fresh: boolean;
  readonly current: number;
  readonly entries: readonly StreamEntry[];
  readonly started: number;
  readonly signatures: readonly string[];
  joining?: boolean;
}

const epochOf = (stream: DrawnStream | undefined): string =>
  `${stream?.cleared ?? 0}.${stream?.emptiedHere ?? 0}:`;

const signatureOf = (stream: DrawnStream | undefined, entry: StreamEntry): string => {
  const { carried: _carried, from: _from, left: _left, ...shown } = entry;
  return `${epochOf(stream)}${shown.id}:${JSON.stringify(shown)}`;
};

const idOf = (signature: string): string | undefined => signature.split(":", 2)[1];

const contentOf = (signature: string): string =>
  signature.slice(signature.indexOf(":", signature.indexOf(":") + 1) + 1);

export class StreamChannel {
  protected _mounted = new Map<string, MountedStream[]>();

  protected _reveals = new Map<string, Presented>();

  protected _typing = new Map<StreamEntryView, Presented>();

  protected _typed = new WeakSet<Presented>();

  protected _presented?: Omit<Presented, "complete"> & { instant: boolean };

  constructor(
    protected readonly _parts: StreamParts,
    protected readonly _port: StreamPort,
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

  mountedScope(key: string): ReactiveScope | undefined {
    return this._mounted.get(key)?.find((mount) => this._parts.tree.attached(mount.element))?.scope;
  }

  entries(layout: string, index = 0): readonly StreamEntry[] {
    return this._parts.recorder.entries(layout, index);
  }

  runLines(layout: string, index = 0, turns = false): number {
    return this._parts.recorder.runLines(layout, index, turns);
  }

  resolvedTemplate(node: StreamNode, entry: StreamEntry, at: StreamAt): ElementNode | undefined {
    return this._parts.recorder.resolvedTemplate(node, entry, at);
  }

  envOf(layout: string, template: ElementNode): ScopeEnv {
    return this._parts.recorder.envOf(layout, template);
  }

  scopeEnv(node: StreamNode, at: StreamAt): ScopeEnv {
    return this._parts.recorder.scopeEnv(node, at);
  }

  templateFor(node: StreamNode, instructions: Instructions, at: StreamAt): number {
    return this._parts.recorder.templateFor(node, instructions, at);
  }

  entryKeys(field: SavedEntryField, target: string): Set<string> {
    return this._parts.recorder.entryKeys(field, target);
  }

  saveEntryStyle(target: string, style: Record<string, string | null> | null, waiting: boolean): void {
    this._parts.recorder.saveEntry("styles", target, style, waiting);
  }

  saveEntryAttributes(target: string, attributes: Record<string, string | null> | null, waiting: boolean): void {
    this._parts.recorder.saveEntry("attributes", target, attributes, waiting);
  }

  typed(): void {
    for (const [view, reveal] of this._typing) {
      this._typed.add(reveal);
      if (collectNodes(view.group).some((root) => this._parts.tree.attached(root))) {
        this._parts.views.mark(view, "data-typing", null);
      }
    }
    this._typing.clear();
  }

  loaded(): void {
    this._reveals.clear();
    this._typing.clear();
    this._parts.recorder.loaded();
  }

  started(): void {
    this._parts.recorder.started();
  }

  shown(key: string): void {
    this._parts.recorder.shown(key);
  }

  record(instructions: Instructions, run?: StreamRun): void {
    this._presented = undefined;
    for (const { key, stack } of this._parts.recorder.record(instructions, run)) {
      this.restack(key, stack);
    }
  }

  protected restack(key: string, stack: StreamSettings["stack"]): void {
    const bottom = stack === "bottom";
    for (const mount of this._mounted.get(key) ?? []) {
      if (mount.bottom === bottom) {
        continue;
      }
      mount.bottom = bottom;
      this._port.updateElement(mount.element, { attributes: { [STREAM_STACK_ATTRIBUTE]: bottom ? "bottom" : null } });
      for (const view of mount.entries) {
        if (view.reserved) {
          this._parts.views.mark(view, STREAM_RESERVED_ATTRIBUTE, bottom ? "" : null);
        }
      }
    }
  }

  mounted(stream: MountedStream): void {
    const mounts = this.attachedMounts(stream.key);
    mounts.push(stream);
    this._mounted.set(stream.key, mounts);
    if (!this._port.simulating()) {
      this.render(stream, this._presented, 0);
    }
  }

  protected attachedMounts(key: string): MountedStream[] {
    return (this._mounted.get(key) ?? []).filter((mount) => this._parts.tree.attached(mount.element));
  }

  forget(): void {
    this._mounted.clear();
    this._parts.recorder.forgetClosing();
    this._typing.clear();
  }

  rewriteHeld(affected: (el: Element) => boolean): void {
    this._parts.rooms.rewriteNext(affected);
    this.hold();
  }

  keepsRoom(el: Element): boolean {
    return this._parts.rooms.keeps(el);
  }

  hold(settled?: Element): void {
    this._parts.rooms.hold(settled);
  }

  holdOnce(): void {
    this._parts.rooms.holdOnce();
  }

  holdEachLine(): void {
    this._parts.rooms.holdEachLine();
  }

  waits(el: Element): boolean {
    if (!this._parts.tree.insideStream(el)) {
      return true;
    }
    return [...this._mounted.values()].flat().some((mount) => {
      const view = this.waiting(mount);
      return view !== undefined && collectNodes(view.group).some((root) => isWithin(el, root));
    });
  }

  protected drawingOf(mount: MountedStream): string {
    return this._parts.clears.liveKey(mount.element) ?? "";
  }

  protected streamOf(mount: MountedStream, stream = this._parts.recorder.stream(mount.key)): DrawnStream | undefined {
    return stream && streamIn(stream, this.drawingOf(mount));
  }

  protected waiting(mount: MountedStream): StreamEntryView | undefined {
    const stream = this.streamOf(mount);
    if (!stream || stream.entries.length - (stream.reserved ?? 0) <= stream.current) {
      return undefined;
    }
    return mount.entries[stream.current];
  }

  show(instant: boolean, time?: number): void {
    this._presented = { instant, time, lag: this._port.storyLag() };
    this.sync(this._presented, undefined, !instant, true);
    this.hold();
    if (!this._port.simulating() && this._parts.recorder.ended) {
      this.clearEnded();
    }
  }

  restore(): void {
    this._parts.recorder.forgetClosing();
    for (const [key, mounts] of this._mounted) {
      const mount = mounts.find(({ element }) => this._parts.tree.attached(element));
      if (mount) {
        this.restack(key, this._parts.settings.stackAtMount(mount.node, mount.at, mount.scope.env));
      }
    }
    this._presented = { instant: true };
    this.sync(this._presented, 0);
    this.hold();
  }

  protected sync(presented: Showing, rewriteFrom?: number, arriving = false, fresh = false): void {
    if (this._port.simulating()) {
      return;
    }
    for (const [key, mounts] of [...this._mounted]) {
      const live = mounts.filter((m) => this._parts.tree.attached(m.element));
      if (live.length === 0) {
        this._mounted.delete(key);
        continue;
      }
      this._mounted.set(key, live);
      for (const mount of live.filter((m) => this._port.partTargetLive(m.element))) {
        this.render(mount, presented, rewriteFrom, arriving, fresh);
      }
    }
  }

  protected render(
    mount: MountedStream,
    presented?: Showing,
    rewriteFrom?: number,
    arriving = false,
    fresh = false,
    recorded?: StreamState,
  ): void {
    if (mount.awaitingLeave) {
      return;
    }
    const stream = this.streamOf(mount, recorded);
    const current = stream?.current ?? 0;
    const entries = (stream?.entries ?? []).slice(0, presented ? undefined : current);
    const pass: StreamPass = {
      mount,
      stream,
      presented,
      instant: presented?.instant ?? true,
      rewriteFrom,
      arriving,
      fresh,
      current,
      entries,
      started: entries.length - (presented ? (stream?.reserved ?? 0) : 0),
      signatures: entries.map((entry) => signatureOf(stream, entry)),
    };
    const views = this.keepViews(pass);
    if (!views) {
      return;
    }
    const { kept, shown } = views;
    mount.entries.length = kept;
    mount.rendered.length = kept;
    this.showReserved(pass, kept);
    this.rewriteShown(pass, kept);
    for (let i = kept; i < entries.length; i += 1) {
      this.addEntry(pass, i, shown);
    }
    this.dropReveals(mount);
    this.markLatest(pass);
    this.markRepeated(pass);
  }

  protected keepViews(pass: StreamPass): { kept: number; shown: number } | undefined {
    const { mount, stream, presented, fresh, entries, signatures } = pass;
    const epoch = epochOf(stream);
    if (mount.rendered.some((signature) => !signature.startsWith(epoch))) {
      const beat = this._parts.composer.composingBeat();
      const carried = this.carryOver(mount, entries, signatures, beat);
      if (beat && carried.waits) {
        this.renderOnTurn(pass, beat);
        return undefined;
      }
      if (carried.continues !== undefined) {
        this.continueInPlace(mount, carried.continues, presented, fresh);
      }
      return carried;
    }
    const shown = mount.entries.length;
    let kept = 0;
    while (kept < entries.length && kept < mount.rendered.length && mount.rendered[kept] === signatures[kept]) {
      kept += 1;
    }
    for (let i = shown - 1; i >= kept; i -= 1) {
      this._parts.reconciler.destroyGroup(mount.entries[i]!.group);
    }
    return { kept, shown };
  }

  protected renderOnTurn(pass: StreamPass, beat: BeatWait): void {
    const { mount, presented, instant, rewriteFrom, arriving, fresh, entries, started, current } = pass;
    const { views, timeline } = this._parts;
    const origins =
      arriving && !instant && timeline.moving()
        ? views.holdOrigins(mount, entries.slice(0, started))
        : new Set<Element>();
    this.enterOnTurn(beat, mount, !instant && started > current, () => views.releaseOrigins(origins), (settled) => {
      const shownNow = settled ? { instant: true } : (this._presented ?? presented);
      const growing = mount.growing?.reused ? mount.growing.index : undefined;
      mount.growing = undefined;
      if (growing !== undefined) {
        this.continueInPlace(mount, growing, shownNow, fresh);
      }
      this.render(mount, shownNow, rewriteFrom, arriving && !settled, fresh);
    });
  }

  protected animates({ mount, arriving }: StreamPass): boolean {
    const { timeline } = this._parts;
    return arriving && timeline.moving() && timeline.styled("show", [mount.element]);
  }

  protected enter(pass: StreamPass, index: number, view: StreamEntryView, starts: boolean, hidden = false): void {
    const { views, timeline } = this._parts;
    const entry = pass.entries[index]!;
    const joins = !pass.instant && entry.id === pass.stream?.joined?.id;
    const arrives = joins || starts;
    const origin = arrives && pass.arriving && timeline.moving() ? views.originOf(pass.mount, entry, view) : undefined;
    const animates = arrives && this.animates(pass);
    const place: EntryPlace = joins && (origin || animates) ? "joins" : starts && pass.joining ? "follows" : "starts";
    pass.joining ||= place === "joins";
    if (origin && place !== "follows") {
      views.travel(view, origin);
    }
    if (animates || hidden || place === "follows") {
      views.arrive(view, place, animates, hidden, origin);
    }
  }

  protected stageFollowing({ mount, joining }: StreamPass, index: number, view = mount.entries[index]!): void {
    const { composer, motions } = this._parts;
    if (joining && composer.composingBeat()) {
      motions.stage(collectNodes(view.group));
    }
  }

  protected showReserved(pass: StreamPass, kept: number): void {
    const { views } = this._parts;
    const { mount, started } = pass;
    for (let i = 0; i < Math.min(kept, started); i += 1) {
      const view = mount.entries[i]!;
      if (!view.reserved) {
        continue;
      }
      view.reserved = false;
      if (mount.bottom) {
        views.mark(view, STREAM_RESERVED_ATTRIBUTE, null);
      }
      this.showKept(pass, i, view);
    }
  }

  protected showKept(pass: StreamPass, index: number, view: StreamEntryView): void {
    const { mount, presented, instant, rewriteFrom, current } = pass;
    const starts = !instant && index >= current;
    this.stageFollowing(pass, index, view);
    if (starts) {
      this.write(mount, index, pass.entries[index]!, { complete: false, time: presented?.time, clock: presented?.clock, lag: presented?.lag });
    } else if (!instant || index < (rewriteFrom ?? current)) {
      this.write(mount, index, pass.entries[index]!, { complete: true });
    }
    this.enter(pass, index, view, starts, true);
  }

  protected rewriteShown({ mount, instant, rewriteFrom, current, entries, started }: StreamPass, kept: number): void {
    if (!instant) {
      return;
    }
    for (let i = rewriteFrom ?? current; i < Math.min(kept, started); i += 1) {
      this.write(mount, i, entries[i]!, { complete: true });
      this._parts.views.applySaved(mount, mount.entries[i]!, entries[i]!);
    }
  }

  protected addEntry(pass: StreamPass, index: number, shown: number): void {
    const { views } = this._parts;
    const { mount, started } = pass;
    const entry = pass.entries[index]!;
    const view = views.build(mount, entry);
    mount.entries.push(view);
    mount.rendered.push(pass.signatures[index]!);
    if (!pass.instant) {
      this._parts.timeline.arrivesInGroup(collectNodes(view.group));
    }
    if (index < started) {
      views.restate(view, null);
    }
    views.applySaved(mount, view, entry);
    if (entry.carried) {
      views.mark(view, "data-carried", "");
    }
    if (index >= started) {
      view.reserved = true;
      views.restate(view, "hidden", mount.bottom);
      this.write(mount, index, entry, { complete: false, held: true });
      return;
    }
    this.stageFollowing(pass, index);
    const atOnce = this.revealAdded(pass, index, entry);
    if (index >= shown) {
      this.enter(pass, index, view, !atOnce);
    }
  }

  protected revealAdded({ mount, presented, fresh, current }: StreamPass, index: number, entry: StreamEntry): boolean {
    const { time, clock, lag } = presented ?? {};
    const reveal = this._reveals.get(this.revealKey(mount, index));
    const shownBefore = reveal ? reveal.complete : !presented || index < current;
    const atOnce = Boolean(presented?.instant) || shownBefore;
    this.write(
      mount,
      index,
      entry,
      atOnce ? { complete: true } : (reveal ?? { complete: false, time, clock, lag }),
      undefined,
      fresh && (!reveal || (reveal.time === time && reveal.lag === lag)),
    );
    return atOnce;
  }

  protected dropReveals(mount: MountedStream): void {
    const live = new Set(mount.rendered.map((_, i) => this.revealKey(mount, i)));
    for (const key of this._reveals.keys()) {
      if (key.startsWith(this.revealsOf(mount)) && !live.has(key)) {
        this._reveals.delete(key);
      }
    }
  }

  protected markLatest({ mount, started }: StreamPass): void {
    const latest = mount.entries[Math.min(mount.entries.length, started) - 1];
    if (latest === mount.latest) {
      return;
    }
    if (mount.latest && mount.entries.includes(mount.latest)) {
      this._parts.views.mark(mount.latest, "data-latest", null);
    }
    if (latest) {
      this._parts.views.mark(latest, "data-latest", "");
    }
    mount.latest = latest;
  }

  protected markRepeated({ mount, entries }: StreamPass): void {
    mount.entries.forEach((view, index) => {
      const speaker = entries[index]?.speaker;
      const repeated = Boolean(speaker) && entries[index - 1]?.speaker === speaker;
      if (repeated !== Boolean(view.repeated)) {
        view.repeated = repeated;
        this._parts.views.mark(view, "data-speaker-repeated", repeated ? "" : null);
      }
    });
  }

  protected carryOver(
    mount: MountedStream,
    entries: readonly StreamEntry[],
    signatures: readonly string[],
    beat?: BeatWait,
  ): { kept: number; shown: number; waits: boolean; continues?: number } {
    const { views: drawn, reconciler, composer } = this._parts;
    const leading = entries.findIndex((entry) => !entry.carried);
    const count = leading < 0 ? entries.length : leading;
    const viewOf = new Map(mount.rendered.map((signature, index) => [idOf(signature), index]));
    const found = signatures.slice(0, count).map((signature) => viewOf.get(idOf(signature)));
    const keeps = new Set(
      found.every((index): index is number => index !== undefined) ? found : [],
    );
    const views = [...keeps].map((index) => mount.entries[index]!);
    const previous = [...keeps].map((index) => mount.rendered[index]!);
    const inTurn = beat !== undefined && !(beat.wordless && entries.length === 0) && keeps.size < mount.entries.length && this._parts.swaps.pagesWait(mount.element);
    let waits = false;
    for (let i = mount.entries.length - 1; i >= 0; i -= 1) {
      const leaving = keeps.has(i) ? [] : reconciler.removeGroup(mount.entries[i]!.group, inTurn);
      if (leaving.length > 0) {
        waits = inTurn;
        composer.holds.addCleared(beat, showingName(mount.at.layout), leaving);
      }
    }
    mount.entries.splice(0, mount.entries.length, ...views);
    mount.rendered.splice(0, mount.rendered.length, ...signatures.slice(0, views.length));
    const extended = views.length - 1;
    const grows = extended >= 0 && contentOf(signatures[extended]!) !== contentOf(previous[extended]!);
    const before = grows ? (JSON.parse(contentOf(previous[extended]!)) as StreamEntry) : undefined;
    const reused =
      before !== undefined &&
      before.speaker === entries[extended]!.speaker &&
      before.variant === entries[extended]!.variant;
    if (waits) {
      if (before) {
        mount.growing = { index: extended, shown: before, reused };
        if (!reused) {
          const signature = signatures[extended]!;
          mount.rendered[extended] = signature.slice(0, signature.indexOf(":") + 1);
        }
      }
      return { kept: views.length, shown: 0, waits };
    }
    for (const view of views) {
      drawn.mark(view, "data-carried", "");
    }
    if (reused) {
      return { kept: views.length, shown: 0, waits, continues: extended };
    }
    if (grows) {
      reconciler.destroyGroup(views[extended]!.group);
      return { kept: extended, shown: extended + 1, waits };
    }
    return { kept: views.length, shown: 0, waits };
  }

  protected continueInPlace(
    mount: MountedStream,
    index: number,
    presented: Showing | undefined,
    fresh: boolean,
  ): void {
    const entry = this.streamOf(mount)?.entries[index];
    const view = mount.entries[index];
    if (!entry || !view) {
      return;
    }
    this.write(
      mount,
      index,
      entry,
      presented?.instant ?? true
        ? { complete: true }
        : { complete: false, time: presented?.time, clock: presented?.clock, lag: presented?.lag },
      undefined,
      fresh,
    );
    this._parts.views.applySaved(mount, view, entry);
  }

  protected enterOnTurn(beat: BeatWait, mount: MountedStream, words: boolean, release: () => void, resume: (settled: boolean) => void): void {
    const { views, tree, motions } = this._parts;
    mount.awaitingLeave = true;
    motions.onTurn(beat, words, (settled) => {
      mount.awaitingLeave = false;
      if (!tree.attached(mount.element)) {
        release();
        return;
      }
      const entries = this.streamOf(mount)?.entries ?? [];
      mount.entries.forEach((view, index) => {
        if (entries[index]?.carried) {
          views.mark(view, "data-carried", "");
        }
      });
      resume(settled);
      release();
    });
  }

  remounted(
    replaced: (el: Element) => boolean,
    rebuilt: (el: Element) => boolean,
    holdsRebuilt: (el: Element) => boolean,
  ): void {
    for (const mount of [...this._mounted.values()].flat()) {
      if (replaced(mount.element)) {
        continue;
      }
      const restored = holdsRebuilt(mount.element) ? rebuilt : undefined;
      mount.entries.forEach((view, index) => this.rewriteEntry(mount, view, index, replaced, restored));
    }
  }

  protected rewriteEntry(
    mount: MountedStream,
    view: StreamEntryView,
    index: number,
    replaced: (el: Element) => boolean,
    restored: ((el: Element) => boolean) | undefined,
  ): void {
    const { views } = this._parts;
    const stream = this.streamOf(mount);
    const shown = mount.awaitingLeave && mount.growing?.index === index ? mount.growing.shown : undefined;
    const entry = shown ?? stream?.entries[index];
    if (!entry || (!shown && mount.rendered[index] !== signatureOf(stream, entry))) {
      return;
    }
    if (restored) {
      views.applySaved(mount, view, entry, restored);
    }
    const reveal = (!shown && this._reveals.get(this.revealKey(mount, index))) || { complete: true };
    if (!this.write(mount, index, entry, reveal, replaced)) {
      return;
    }
    if (view === mount.latest) {
      views.mark(view, "data-latest", "");
    }
    if (mount.awaitingLeave ? view.carried : entry.carried) {
      views.mark(view, "data-carried", "");
    }
    if (view.repeated) {
      views.mark(view, "data-speaker-repeated", "");
    }
    if (this._typing.has(view)) {
      views.mark(view, "data-typing", "");
    }
  }

  end(): void {
    const { recorder, composer } = this._parts;
    const joined = recorder.end();
    if (this._port.simulating() || !recorder.ended) {
      return;
    }
    composer.composeDisplay(() => {
      this.clearEnded();
      for (const [key, stream] of joined) {
        this.joinNow(key, stream);
      }
    });
  }

  protected clearEnded(): void {
    const { clears, text } = this._parts;
    clears.end();
    void text.change("line clear", clears.targets());
    this.finishLeaves(this.outsideStreams());
  }

  joinBeforeClose(layout: string, instant: boolean): Promise<unknown> | undefined {
    const { recorder, layouts, clears, text, motions } = this._parts;
    const joined = recorder.takeClosing(layout);
    const root = layouts.get(layout)?.element;
    if (instant || joined.length === 0 || !root || this._port.simulating()) {
      return undefined;
    }
    const outside = this.outsideStreams();
    const within = (el: Element) => isWithin(el, root) && outside(el);
    this.finishLeaves(within);
    for (const target of clears.targets()) {
      text.empty(target, within);
    }
    let travels = false;
    for (const [key, stream] of joined) {
      this.joinNow(key, stream);
      travels = this.travelJoined(key, stream) || travels;
    }
    return travels ? motions.moveLayout() : undefined;
  }

  protected travelJoined(key: string, stream: StreamState): boolean {
    const { views, composer, timeline } = this._parts;
    const entry = stream.joined;
    if (!entry || !composer.composingBeat() || !timeline.moving()) {
      return false;
    }
    let travels = false;
    for (const mount of this.attachedMounts(key)) {
      const index = mount.rendered.findIndex((signature) => Number(idOf(signature)) === entry.id);
      const view = index < 0 ? undefined : mount.entries[index];
      const origin = view && views.originOf(mount, entry, view);
      if (origin) {
        views.travel(view, origin);
        travels = true;
      }
    }
    return travels;
  }

  protected joinNow(key: string, stream: StreamState): void {
    const kept = new Set(stream.entries.map((entry) => entry.id));
    for (const mount of this.attachedMounts(key)) {
      for (let i = mount.entries.length - 1; i >= 0; i -= 1) {
        if (!kept.has(Number(idOf(mount.rendered[i] ?? "")))) {
          this._parts.reconciler.destroyGroup(mount.entries[i]!.group);
          mount.entries.splice(i, 1);
          mount.rendered.splice(i, 1);
        }
      }
      this.render(mount, { instant: true }, undefined, false, false, stream);
    }
  }

  protected outsideStreams(): (el: Element) => boolean {
    const mounts = [...this._mounted.values()].flat().map((mount) => mount.element);
    return (el) => !mounts.some((mount) => isWithin(el, mount));
  }

  protected finishLeaves(within: (el: Element) => boolean): void {
    this._parts.timeline.finishLeaves("text", within);
  }

  retime(from: number, clock: LineClock): void {
    for (const reveal of [...this._reveals.values(), this._presented]) {
      if (reveal?.time === from) {
        reveal.time = clock.line;
        reveal.clock = entryClock(clock);
        reveal.lag = this._port.storyLag();
      }
    }
  }

  protected revealKey(mount: MountedStream, index: number): string {
    return `${this.revealsOf(mount)}${index}\n${mount.rendered[index]}`;
  }

  protected revealsOf(mount: MountedStream): string {
    return `${mount.key}\n${this.drawingOf(mount)}\n`;
  }

  protected write(
    mount: MountedStream,
    index: number,
    entry: StreamEntry,
    reveal: Presented,
    replaced?: (el: Element) => boolean,
    fresh = false,
  ): boolean {
    const { views, tree, timeline, text, motions } = this._parts;
    this._reveals.set(this.revealKey(mount, index), reveal);
    const instant = reveal.complete;
    const view = mount.entries[index]!;
    const roots = collectNodes(view.group);
    let wrote = false;
    for (const [target, events] of Object.entries(entry.text)) {
      const elements = tree.entryTargets(roots, target);
      const first = elements[0];
      if (!first || (replaced && !elements.some(replaced))) {
        continue;
      }
      for (const el of elements) {
        timeline.contentsOf(el).add("text");
      }
      wrote = true;
      void text.writeElements(
        first.id,
        elements,
        events,
        instant,
        motions.resumeTime(reveal, fresh),
        instant ? 0 : (ownEntry(entry.shown, target) ?? 0),
        false,
        reveal.held === true,
        reveal.clock,
      );
    }
    views.writeAvatar(view, roots, entry, replaced);
    const typing = wrote && !instant && reveal.held !== true && !this._typed.has(reveal);
    if (typing !== this._typing.has(view)) {
      if (typing) {
        this._typing.set(view, reveal);
      } else {
        this._typing.delete(view);
      }
      views.mark(view, "data-typing", typing ? "" : null);
    }
    return wrote;
  }
}
