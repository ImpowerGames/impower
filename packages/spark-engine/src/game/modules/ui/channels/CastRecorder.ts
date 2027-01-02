import {
  chooseCastTemplate,
  clearMarkOf,
  findTemplate,
  getContextEntry,
  getImageOwner,
  layoutCasts,
  templateSignature,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, SparkProgram, StreamNode } from "@impower/sparkdown/src/compiler/types";
import { collectLayerNames, finishedProgramView } from "@impower/sparkdown/src/compiler/validators";
import { hashText } from "@impower/sparkdown/src/morph/hash";
import type { ImageInstruction, LayoutInstruction, TextInstruction, WithInstruction } from "../../../core/types/Instruction";
import type { Instructions } from "../../../core/types/Instructions";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import { pageKey } from "../../../core/utils/pageKey";
import { picturesInOrder } from "../../../core/utils/picturesInOrder";
import type { UIContext } from "../media/PictureResolver";
import { showingName } from "../navigation/layoutPaths";
import type { UIState, UIStateStore } from "../state/UIStateStore";
import type { CastEntry, CastLine, CastState } from "../types/CastState";
import { PAGE_SCROLLER, type PageEntry } from "../types/PageState";
import { castTakers, takersDrawn, type CastContent, type CastElement } from "../utils/castTakers";
import { heldPose, withEntries, type AnimationContext } from "../utils/lineAnimations";
import { refillCast, type CastMarks, type LiveClears } from "../utils/liveClears";
import { pictureShown, type PictureView } from "../utils/pictureSequence";
import { holdsWords, lineEntry, streamAt, streamKey } from "../utils/streamTemplate";
import type { ScopeEnv, TemplatedScopes } from "../utils/templatedScopes";
import type { ImageChannel } from "./ImageChannel";
import type { PageChannel } from "./PageChannel";

export interface CastWrite {
  key: string;
  only?: "marked" | "unmarked";
  id: number;
  kind: "image" | "text";
  target: string;
  image?: ImageInstruction[] | null;
  text?: TextInstruction[] | null;
  view?: PictureView;
  exits?: boolean;
  shown?: number;
  dropped?: CastEntry;
}

export interface CastRecorderPort {
  sparkle(): SparkProgram["sparkle"];
  context(): UIContext;
  mountedEnv(key: string): ScopeEnv | undefined;
  showingAt(layout: string): string;
  showingsAfter(events: readonly LayoutInstruction[]): readonly string[];
  showingsClosedBy(events: readonly LayoutInstruction[]): ReadonlySet<string>;
}


type Looks<T> = Record<string, Record<string, T>>;

interface CastBeat {
  readonly key: string;
  readonly cast: CastState;
  readonly node: StreamNode;
  readonly instructions: Instructions;
  readonly speaker: string | undefined;
  readonly texts: readonly [target: string, events: TextInstruction[]][];
  readonly showing: CastLine[];
  readonly opened: readonly string[];
  readonly context: AnimationContext;
  readonly arrived: Set<number>;
  readonly hidden: Set<number>;
  readonly touched: Set<string>;
  readonly framings: Looks<string>;
  readonly poses: Looks<WithInstruction[]>;
  readonly pictures: Map<string, Map<CastEntry, ImageInstruction[]>>;
  readonly writes: CastWrite[];
}

type CastNow = Pick<CastBeat, "key" | "cast" | "node">;

const showsAsset = (event: ImageInstruction): boolean => event.control === "show" && Boolean(event.assets?.length);

const keepLook = <T>(looks: Looks<T>, owner: string, target: string, value: T | undefined): void => {
  const targets = ownEntry(looks, owner);
  if (value !== undefined) {
    setOwnEntry(looks, owner, { ...targets, [target]: value });
  } else if (targets) {
    delete targets[target];
  }
};

const heldLooks = <T>(looks: Looks<T>): Looks<T> | undefined => {
  const held = Object.entries(looks).filter(([, targets]) => Object.keys(targets).length > 0);
  return held.length > 0 ? Object.fromEntries(held) : undefined;
};

export class CastRecorder {
  protected _before = new Map<string, { beat: number; key: string; state: string }>();

  protected _loaded = false;

  protected _resumed = false;

  protected _layers = new WeakMap<object, Set<string>>();

  constructor(
    protected readonly _store: UIStateStore,
    protected readonly _page: Pick<PageChannel, "state">,
    protected readonly _pictures: Pick<ImageChannel, "recorded" | "viewAfter">,
    protected readonly _clears: Pick<LiveClears, "clearsCast" | "drawingAt" | "emptiedAt" | "emptyCast" | "placesOf">,
    protected readonly _scopes: Pick<TemplatedScopes, "drawingsAt" | "drawnTimes" | "drawsWithin" | "envOf" | "labelOf">,
    protected readonly _port: CastRecorderPort,
  ) {}

  protected get _state(): UIState {
    return this._store.state;
  }

  cast(key: string): CastState | undefined {
    return this._state.casts?.[key];
  }

  entries(layout: string, index = 0): readonly CastEntry[] {
    return this.cast(streamKey(this._port.showingAt(layout), index))?.entries ?? [];
  }

  pictureNames(): string[] {
    return Object.values(this._state.casts ?? {}).flatMap((cast) =>
      cast.entries.flatMap((entry) =>
        Object.values(entry.image ?? {}).flatMap((events) =>
          events.flatMap((e) => (e.control === "show" && e.assets?.length ? e.assets : [])),
        ),
      ),
    );
  }

  loaded(): void {
    this._loaded = true;
  }

  started(): void {
    this._resumed = this._loaded;
    this._loaded = false;
  }

  shown(key: string): void {
    const resumed = this._resumed;
    this._resumed = false;
    if (!resumed) {
      return;
    }
    const beat = this._page.state.shown ?? 0;
    for (const cast of Object.values(this._state.casts ?? {})) {
      if (cast.key === key && cast.beat === beat - 1) {
        cast.beat = beat;
      }
    }
  }

  record(instructions: Instructions): CastWrite[] {
    const sparkle = this._port.sparkle();
    const events = instructions.layout ?? [];
    const states = this._state.casts ?? {};
    const live: Record<string, CastState> = {};
    const writes: CastWrite[] = [];
    const beat = this._page.state.shown ?? 0;
    const page = pageKey(instructions);
    const showings = this._port.showingsAfter(events);
    const closed = this._port.showingsClosedBy(events);
    const opened = showings.map(showingName);
    const showing = this.linesShowing(opened);
    for (const layout of showings) {
      layoutCasts(sparkle, showingName(layout)).forEach((node, index) => {
        const key = streamKey(layout, index);
        let cast: CastState = (!closed.has(layout) && states[key]) || { entries: [], next: 0 };
        if ((cast.beat === beat && cast.key === page) || instructions.hold) {
          const before = this._before.get(key);
          if (!before || before.beat !== cast.beat || before.key !== cast.key) {
            live[key] = cast;
            return;
          }
          cast = JSON.parse(before.state) as CastState;
        } else {
          this._before.set(key, { beat, key: page, state: JSON.stringify(cast) });
        }
        this.recordCast(this.beatOf(key, cast, node, { instructions, showing, opened, writes }));
        cast.beat = beat;
        cast.key = page;
        live[key] = cast;
      });
    }
    if (Object.keys(live).length > 0) {
      this._state.casts = live;
    } else {
      delete this._state.casts;
    }
    return writes;
  }

  protected beatOf(
    key: string,
    cast: CastState,
    node: StreamNode,
    shared: Pick<CastBeat, "instructions" | "showing" | "opened" | "writes">,
  ): CastBeat {
    const { instructions } = shared;
    return {
      ...shared,
      key,
      cast,
      node,
      speaker: instructions.speaker?.character || undefined,
      texts: Object.entries(instructions.text ?? {}).filter(([target]) => !instructions.choices?.includes(target)),
      context: this._port.context() as AnimationContext,
      arrived: new Set(),
      hidden: new Set(),
      touched: new Set(),
      framings: structuredClone(cast.framings ?? {}),
      poses: structuredClone(cast.poses ?? {}),
      pictures: new Map(),
    };
  }

  protected recordCast(beat: CastBeat): void {
    this.noteSpeaker(beat);
    this.collectPictures(beat);
    this.recordPictures(beat);
    this.keepLooks(beat);
    this.recordWords(beat);
    this.emptyMarked(beat);
    this.dropEntries(beat);
    this.labelEntries(beat.cast);
  }

  protected passes({ key, instructions }: CastBeat): boolean {
    return instructions.passedLayouts?.includes(streamAt(key).layout) ?? false;
  }

  protected noteSpeaker(beat: CastBeat): void {
    const { cast, instructions, speaker, texts } = beat;
    if (texts.length === 0 || this.passes(beat)) {
      return;
    }
    if (!speaker) {
      delete cast.latest;
      return;
    }
    cast.latest = speaker;
    if (instructions.variant) {
      setOwnEntry((cast.variants ??= {}), speaker, instructions.variant);
    } else {
      delete cast.variants?.[speaker];
    }
  }

  protected collectPictures(beat: CastBeat): void {
    const { key, cast, node, instructions, speaker, hidden, framings, poses } = beat;
    for (const [target, event] of picturesInOrder(instructions)) {
      if (!node.templates.some((template) => this.holds(template, target, key, "image"))) {
        this.collectForCharacter(beat, target, event);
        continue;
      }
      if (event.assets?.length) {
        const owner = this.ownerOf(event.assets[0]!);
        if (this.holdsFor(beat, owner, target, "image")) {
          this.collect(beat, target, this.entryOf(beat, owner), {
            ...event,
            speaker: speaker ?? "",
          });
        }
        continue;
      }
      for (const entry of cast.entries) {
        if (!this.holdsFor(beat, entry.speaker, target, "image")) {
          continue;
        }
        this.collect(beat, target, entry, event);
        if (event.control === "hide") {
          hidden.add(entry.id);
        }
      }
      if (event.control === "hide") {
        for (const kept of [...Object.values(framings), ...Object.values(poses)]) {
          delete kept[target];
        }
      }
    }
  }

  protected collectForCharacter(beat: CastBeat, character: string, event: ImageInstruction): void {
    if (!this.namesCharacter(character)) {
      return;
    }
    const entry = beat.cast.entries.find((e) => e.speaker === character);
    if (entry) {
      this.collectForEntry(beat, entry, event);
    }
    if (event.control === "hide") {
      delete beat.framings[character];
      delete beat.poses[character];
    }
  }

  protected collectForEntry(beat: CastBeat, entry: CastEntry, event: ImageInstruction): void {
    const targets = new Set(
      Object.keys(entry.image ?? {}).filter((target) => this.holdsContent(entry, "image", target)),
    );
    for (const [target, sequences] of beat.pictures) {
      if (sequences.get(entry)?.some(showsAsset)) {
        targets.add(target);
      }
    }
    for (const target of targets) {
      this.collect(beat, target, entry, event);
    }
    if (event.control === "hide") {
      beat.hidden.add(entry.id);
    }
  }

  protected collect(beat: CastBeat, target: string, entry: CastEntry, event: ImageInstruction): void {
    const sequences = beat.pictures.get(target) ?? new Map<CastEntry, ImageInstruction[]>();
    beat.pictures.set(target, sequences);
    const sequence = sequences.get(entry) ?? [];
    sequences.set(entry, [...sequence, this.withKeptLook(beat, target, entry, event, sequence)]);
  }

  protected withKeptLook(
    { context, framings, poses }: CastBeat,
    target: string,
    entry: CastEntry,
    event: ImageInstruction,
    sequence: ImageInstruction[],
  ): ImageInstruction {
    const entries = withEntries(event);
    const posing = entries.some((w) => Boolean(ownEntry(context?.animation, w.name)));
    if (!showsAsset(event) || (event.at && posing)) {
      return event;
    }
    let written = event;
    const resolved = this._pictures.recorded(structuredClone(ownEntry(entry.image, target) ?? []), sequence);
    const shown = pictureShown(resolved) ? resolved.findLast(showsAsset) : undefined;
    const at = shown ? shown.at : ownEntry(ownEntry(framings, entry.speaker), target);
    if (!event.at && at) {
      written = { ...written, at };
    }
    const pose = shown
      ? heldPose(context, withEntries(shown))
      : (ownEntry(ownEntry(poses, entry.speaker), target) ?? []);
    if (!posing && pose.length > 0) {
      written = { ...written, with: [...entries, ...pose] };
    }
    return written;
  }

  protected recordPictures(beat: CastBeat): void {
    const { key, context, framings, poses, pictures, arrived, writes } = beat;
    for (const [target, sequences] of pictures) {
      for (const [entry, sequence] of sequences) {
        const before = ownEntry(entry.image, target) ?? [];
        const view = this._pictures.viewAfter(before);
        const onScreen = pictureShown(before) || sequence.some(showsAsset);
        const after = this._pictures.recorded(before, sequence);
        if (pictureShown(after)) {
          const shown = after.findLast(showsAsset);
          const pose = heldPose(context, withEntries(shown ?? {}));
          keepLook(framings, entry.speaker, target, shown?.at || undefined);
          keepLook(poses, entry.speaker, target, pose.length > 0 ? pose : undefined);
        }
        setOwnEntry((entry.image ??= {}), target, after);
        if (sequence.some(showsAsset) && pictureShown(after)) {
          arrived.add(entry.id);
        }
        this.noteWritten(beat, entry, "image", target);
        writes.push({
          key,
          id: entry.id,
          kind: "image",
          target,
          image: sequence,
          view,
          exits: onScreen && !pictureShown(after),
        });
      }
    }
  }

  protected keepLooks({ cast, framings, poses }: CastBeat): void {
    const keptFramings = heldLooks(framings);
    if (keptFramings) {
      cast.framings = keptFramings;
    } else {
      delete cast.framings;
    }
    const keptPoses = heldLooks(poses);
    if (keptPoses) {
      cast.poses = keptPoses;
    } else {
      delete cast.poses;
    }
  }

  protected recordWords(beat: CastBeat): void {
    const { key, instructions, speaker, texts, arrived, writes } = beat;
    if (!speaker || this.passes(beat)) {
      return;
    }
    for (const [target, events] of texts) {
      if (!this.holdsFor(beat, speaker, target, "text")) {
        continue;
      }
      if (!holdsWords(events) && this._clears.clearsCast(this.marks(this.templateFor(beat, speaker), key, target, "text"))) {
        continue;
      }
      const entry = this.entryOf(beat, speaker);
      setOwnEntry((entry.text ??= {}), target, events);
      if (holdsWords(events)) {
        arrived.add(entry.id);
      }
      this.noteWritten(beat, entry, "text", target);
      writes.push({
        key,
        id: entry.id,
        kind: "text",
        target,
        text: events,
        shown: ownEntry(instructions.extended, target) ?? 0,
      });
    }
  }

  protected emptyMarked(beat: CastBeat): void {
    const { cast, instructions, opened, touched } = beat;
    if (instructions.extended) {
      return;
    }
    for (const entry of cast.entries) {
      for (const kind of ["image", "text"] as const) {
        for (const target of Object.keys(entry[kind] ?? {})) {
          if (
            touched.has(`${entry.id}|${kind}|${target}`) ||
            !this.holdsContent(entry, kind, target) ||
            this.onScreen(ownEntry(entry.lines, target), opened)
          ) {
            continue;
          }
          this.emptyContent(beat, entry, kind, target);
        }
      }
    }
  }

  protected emptyContent({ key, node, writes }: CastBeat, entry: CastEntry, kind: CastWrite["kind"], target: string): void {
    const emptied = this._clears.emptyCast(
      entry,
      `${kind}|${target}`,
      this.marks(this.templateOf(node, entry, key), key, target, kind),
    );
    if (emptied === "all") {
      delete entry[kind]?.[target];
      delete entry.lines?.[target];
    }
    if (emptied !== "none") {
      writes.push({ key, id: entry.id, kind, target, [kind]: null, ...(emptied === "some" ? { only: "marked" } : {}) });
    }
  }

  protected dropEntries({ key, cast, node, arrived, hidden, touched, writes }: CastBeat): void {
    const spoke = (entry: CastEntry) =>
      Object.keys(entry.text ?? {}).some((target) => touched.has(`${entry.id}|text|${target}`));
    const before = cast.entries;
    cast.entries = before.filter((entry) =>
      hidden.has(entry.id)
        ? this.showsPicture(entry) || spoke(entry)
        : !this.empty(entry) || arrived.size === 0 || arrived.has(entry.id),
    );
    if (arrived.size > 0) {
      for (const entry of cast.entries.filter(({ id }) => !arrived.has(id))) {
        this.leaveDrawings(entry, node, key);
      }
    }
    for (const write of writes) {
      const dropped = before.find((entry) => write.key === key && entry.id === write.id && !cast.entries.includes(entry));
      if (dropped) {
        write.dropped = dropped;
      }
    }
  }

  protected leaveDrawings(entry: CastEntry, node: StreamNode, key: string): void {
    if (!entry.emptied && !entry.places) {
      return;
    }
    const template = this.templateOf(node, entry, key);
    const { layout } = streamAt(key);
    const emptied = new Map<string, boolean>();
    for (const kind of ["image", "text"] as const) {
      for (const target of Object.keys(entry[kind] ?? {}).filter((held) => this.holdsContent(entry, kind, held))) {
        for (const [drawing, passes] of this.takersByDrawing(template, target, key, kind)) {
          const drawn = takersDrawn([...passes.keys()], target, (element) => passes.get(element)!.length > 0).filter(
            (element) => passes.get(element)!.length > 0,
          );
          if (drawn.length > 0) {
            const gone = drawn.every((element) =>
              this._clears.emptiedAt(entry, `${kind}|${target}`, element, layout, passes.get(element)!),
            );
            emptied.set(drawing, gone && emptied.get(drawing) !== false);
          }
        }
      }
    }
    const left = emptied.size > 1 ? [...emptied].flatMap(([drawing, gone]) => (gone ? [drawing] : [])) : [];
    if (left.length > 0) {
      entry.left = [...new Set([...(entry.left ?? []), ...left])];
    }
  }

  protected takersByDrawing(
    template: ElementNode | undefined,
    target: string,
    key: string,
    content: CastContent,
  ): Map<string, Map<CastElement, string[]>> {
    const drawings = new Map<string, Map<CastElement, string[]>>();
    for (const element of this.takers(template, target, key, content)) {
      const { path, owner } = element;
      for (const { pass, within } of this._scopes.drawingsAt(path, owner)) {
        const drawing = this._clears.drawingAt(path.slice(0, owner), pass);
        const passes = drawings.get(drawing) ?? new Map<CastElement, string[]>();
        drawings.set(drawing, passes.set(element, [...(passes.get(element) ?? []), ...within]));
      }
    }
    return drawings;
  }

  protected labelEntries(cast: CastState): void {
    for (const entry of cast.entries) {
      const variant = ownEntry(cast.variants, entry.speaker);
      if (variant) {
        entry.variant = variant;
      } else {
        delete entry.variant;
      }
    }
  }

  protected entryOf({ key, cast, node, arrived }: CastBeat, owner: string): CastEntry {
    let entry = cast.entries.find((e) => e.speaker === owner);
    if (!entry) {
      const template = this.chosen(node, owner, key);
      entry = { id: cast.next, speaker: owner, template, templateKey: templateSignature(node.templates[template]!) };
      cast.next += 1;
      cast.entries.push(entry);
      arrived.add(entry.id);
    }
    return entry;
  }

  protected noteWritten({ showing, touched }: CastBeat, entry: CastEntry, kind: CastWrite["kind"], target: string): void {
    touched.add(`${entry.id}|${kind}|${target}`);
    if (entry.left && this.holdsContent(entry, kind, target)) {
      delete entry.left;
    }
    refillCast(entry, `${kind}|${target}`);
    if (showing.length > 0) {
      setOwnEntry((entry.lines ??= {}), target, showing);
    } else {
      delete entry.lines?.[target];
    }
  }

  protected showsPicture(entry: CastEntry): boolean {
    return Object.keys(entry.image ?? {}).some((target) => this.holdsContent(entry, "image", target));
  }

  protected namesCharacter(target: string): boolean {
    const sparkle = this._port.sparkle();
    const context = this._port.context();
    if (!sparkle || !getContextEntry(context, "character", target)) {
      return false;
    }
    let layers = this._layers.get(sparkle);
    if (!layers) {
      layers = collectLayerNames(finishedProgramView({ context, sparkle }));
      this._layers.set(sparkle, layers);
    }
    return !layers.has(target);
  }

  protected chosen(node: StreamNode, owner: string, key: string): number {
    const envOf = () => this._scopes.envOf(streamAt(key).layout, node, this._port.mountedEnv(key));
    return chooseCastTemplate(node, owner, (template, label) =>
      this._scopes.labelOf(streamAt(key).layout, template, label, envOf),
    );
  }

  templateOf(
    node: StreamNode,
    entry: Pick<CastEntry, "speaker" | "template" | "templateKey">,
    key: string,
  ): ElementNode | undefined {
    const saved = entry.templateKey !== undefined ? findTemplate(node.templates, entry.template, entry.templateKey) : undefined;
    return saved ?? node.templates[this.chosen(node, entry.speaker, key)];
  }

  protected templateFor({ key, cast, node }: CastNow, owner: string): ElementNode | undefined {
    return this.templateOf(node, cast.entries.find((e) => e.speaker === owner) ?? { speaker: owner }, key);
  }

  ownerOf(asset: string): string {
    return getImageOwner(this._port.context(), asset) ?? (asset.split("@")[0] || asset);
  }

  protected linesShowing(opened: readonly string[]): CastLine[] {
    const lines: CastLine[] = Object.entries(this._state.streams ?? {})
      .map(([key, stream]) => ({ key, index: stream.current, entry: lineEntry(stream)?.id }))
      .filter((line) => line.entry !== undefined);
    const page = this._state.page;
    if (page && opened.includes(PAGE_SCROLLER)) {
      page.entries.forEach((entry, index) => {
        if (index >= page.current) {
          const length = this.pageText(entry).length;
          lines.push({ key: PAGE_SCROLLER, index, length, hash: this.pageLine(entry, length) });
        }
      });
    }
    return lines;
  }

  protected pageText(entry: PageEntry): string {
    return (entry.text ?? []).map((t) => t.text).join("");
  }

  protected pageLine(entry: PageEntry, length: number): string {
    return hashText(`${entry.kind}|${entry.speaker ?? ""}|${this.pageText(entry).slice(0, length)}`);
  }

  protected onScreen(lines: CastLine[] | undefined, opened: readonly string[]): boolean {
    return (lines ?? []).some((line) => {
      if (line.key === PAGE_SCROLLER) {
        const entry = this._state.page?.entries[line.index];
        return (
          opened.includes(PAGE_SCROLLER) &&
          entry !== undefined &&
          line.hash === this.pageLine(entry, line.length ?? 0)
        );
      }
      const stream = this._state.streams?.[line.key];
      if (stream === undefined) {
        return false;
      }
      return line.entry !== undefined
        ? stream.after?.id === line.entry || stream.entries.some((entry) => entry.id === line.entry)
        : (stream.cleared ?? 0) === line.cleared && stream.entries.length > line.index;
    });
  }

  protected holdsContent(entry: CastEntry, kind: CastWrite["kind"], target: string): boolean {
    return kind === "image"
      ? pictureShown(ownEntry(entry.image, target))
      : (ownEntry(entry.text, target)?.length ?? 0) > 0;
  }

  protected empty(entry: CastEntry): boolean {
    return (
      !this.showsPicture(entry) &&
      !Object.keys(entry.text ?? {}).some((target) => this.holdsContent(entry, "text", target))
    );
  }

  holdsPicture(key: string, owner: string, target: string): boolean {
    const node = this.castAt(key);
    const cast = this.cast(key) ?? { entries: [], next: 0 };
    return node !== undefined && this.holdsFor({ key, cast, node }, owner, target, "image");
  }

  protected castAt(key: string): StreamNode | undefined {
    const { layout, index } = streamAt(key);
    return layoutCasts(this._port.sparkle(), showingName(layout))[index];
  }

  protected holdsFor(beat: CastNow, owner: string, target: string, content: CastContent): boolean {
    return this.holds(this.templateFor(beat, owner), target, beat.key, content);
  }

  holds(template: ElementNode | undefined, target: string, key: string, content: CastContent): boolean {
    return this.takers(template, target, key, content).length > 0;
  }

  protected marks(template: ElementNode | undefined, key: string, target: string, content: CastContent): CastMarks {
    const takers = this.takers(template, target, key, content);
    const drawn = takersDrawn(takers, target, ({ path, owner }) => this._scopes.drawsWithin(path, owner));
    const { layout } = streamAt(key);
    return {
      written: takers.some(({ node }) => clearMarkOf(node) === true),
      unmarked: drawn.some(({ node }) => clearMarkOf(node) === false),
      live: this._clears.placesOf(takers, layout),
      drawn: this._clears.placesOf(drawn, layout),
    };
  }

  protected takers(template: ElementNode | undefined, target: string, key: string, content: CastContent): CastElement[] {
    const { layout } = streamAt(key);
    const among = { cast: this.castAt(key), template };
    return castTakers(this._port.sparkle(), showingName(layout), among, target, content, (node) =>
      this._scopes.drawnTimes(layout, node),
    );
  }
}
