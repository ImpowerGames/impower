import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import {
  clearMarkOf,
  marksClear,
  type LayoutTreeElement,
  type LayoutTreePath,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, ForNode, PropValue } from "@impower/sparkdown/src/compiler/types";
import type { Deps } from "@impower/sparkdown/src/vm";
import type { Game } from "../../../core/classes/Game";
import { pending } from "../../../core/classes/presenters/streamRuns";
import { initialLayouts, layoutEvents, routeLine } from "../../../core/classes/presenters/textLayouts";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { ClearReading, Instructions } from "../../../core/types/Instructions";
import type { Element } from "../classes/helpers/Element";
import type { ContentKind, ElementPlace, LayoutCatalog, PlacesIn } from "../inspect/LayoutCatalog";
import type { ClearShownBy, LineText, OpenLayout, UIState } from "../state/UIStateStore";
import type { CastEntry } from "../types/CastState";
import type { StreamEntry } from "../types/StreamState";
import { isStoryRef } from "../reactive/storyValues";
import { ClearPlaces, type ClearPlace } from "./liveClearPlaces";
import { LoopItems, type LoopEntry } from "./loopItems";
import { refusedClear, UNREAD_CLEAR } from "./refusedPropMessages";
import { RefusedProps } from "./refusedProps";
import type { PathChoice, ScopeEnv, TemplatedScopes } from "./templatedScopes";

export interface PlaceLink {
  outer?: PlaceLink;
  call?: ElementNode;
  pass?: string;
  entry?: true;
  within?: PlaceLink;
}

interface DrawnElement {
  key: string;
  pass: string;
  nth: number;
}

export interface LiveClearReads {
  game(): Game;
  state(): UIState;
  catalog(): LayoutCatalog;
  scopes(): TemplatedScopes;
  resolve(prop: PropValue, env: ScopeEnv): unknown;
  forEntries(node: ForNode, env: ScopeEnv): readonly LoopEntry[];
  text(value: unknown): string;
  trapped<T>(read: () => T): { value: T; failed: boolean };
  tracked<T>(read: () => T): { value: T; deps: { globals: ReadonlySet<string>; tables: ReadonlySet<unknown> } };
  elementPath(el: Element): string | undefined;
  elements(target: string): Element[];
  mounted(): boolean;
  layouts(): readonly OpenLayout[];
}

export interface CastMarks {
  written: boolean;
  unmarked: boolean;
  live: readonly ClearPlace[];
  drawn: readonly ClearPlace[];
}

export interface StreamClear {
  entries: readonly StreamEntry[];
  emptied: readonly string[];
}

export const refillCast = (entry: CastEntry, written: string): void => {
  const emptied = entry.emptied?.filter((key) => key !== written);
  if (emptied?.length) {
    entry.emptied = emptied;
  } else {
    delete entry.emptied;
  }
  delete entry.places?.[written];
  if (Object.keys(entry.places ?? {}).length === 0) {
    delete entry.places;
  }
};

const NO_ENV: ScopeEnv = Object.freeze({});

const EVERY_PASS = "";

const NO_PASSES: ClearReading = { on: [], off: [] };

const passesUpTo = (
  place: PlaceLink | undefined,
  through: "entry" | "every",
  ends: (link: PlaceLink) => boolean = () => false,
): { passes: string; entry: boolean } => {
  let passes = "";
  for (let at = place; at && !ends(at); at = at.outer) {
    const inner = at.within ? passesUpTo(at.within, through, ({ call }) => call !== undefined) : undefined;
    passes = `${inner?.passes ?? ""}${at.pass ?? ""}${passes}`;
    if (through === "entry" && (at.entry || inner?.entry)) {
      return { passes, entry: true };
    }
  }
  return { passes, entry: false };
};

const callsOf = (place: PlaceLink | undefined): ElementNode[] => {
  const calls: ElementNode[] = [];
  for (let at = place; at; at = at.outer) {
    if (at.call) {
      calls.unshift(at.call);
    }
  }
  return calls;
};

const entryOf = ({ key, pass, nth }: DrawnElement): string => `${key}|~${nth}${pass}`;

const entriesOf = (drawn: DrawnElement): string[] => [drawn.key, `${drawn.key}${drawn.pass}`, entryOf(drawn)];

const numbered = (drawn: readonly Omit<DrawnElement, "nth">[]): DrawnElement[] => {
  const met = new Map<string, number>();
  return drawn.map(({ key, pass }) => {
    const nth = met.get(`${key}${pass}`) ?? 0;
    met.set(`${key}${pass}`, nth + 1);
    return { key, pass, nth };
  });
};

const withoutElement = (cleared: readonly string[], filled: DrawnElement, alike: readonly DrawnElement[]): string[] => {
  const gone = new Set(entriesOf(filled));
  const others = alike
    .map((drawn) => ({ own: entryOf(drawn), entries: entriesOf(drawn) }))
    .filter(({ own, entries }) => own !== entryOf(filled) && entries.some((entry) => gone.has(entry) && cleared.includes(entry)));
  return [...new Set([...cleared.filter((entry) => !gone.has(entry)), ...others.map(({ own }) => own)])];
};

const contentAsWritten = (prop: Extract<PropValue, { kind: "content" }>): string =>
  prop.content.map((part) => (part.kind === "literal" ? part.text : part.binding.source)).join("");

const covers = (name: string, target: string): boolean => {
  const words = name.split(" ");
  return target.split(" ").every((word) => words.includes(word));
};

export class LiveClears {
  protected _refused: RefusedProps;

  protected _known?: { sparkle: unknown; places: ClearPlaces };

  protected _items = new LoopItems((value) => this._reads.text(value));

  protected _now: Record<string, ClearReading> = {};

  protected _on = new Set<string>();

  protected _written = new WeakSet<Element>();

  protected _mounted = new WeakMap<Element, { node: ElementNode; place: PlaceLink | undefined; base: string }>();

  constructor(protected _reads: LiveClearReads) {
    this._refused = new RefusedProps(() => this._reads.game());
  }

  reset(): void {
    this._refused.forget();
    this._items.restart(this._reads.state().loopItems?.next);
    this.settle();
  }

  settle(clears: Record<string, ClearReading> = {}): void {
    this._now = clears;
    this._on = new Set(Object.entries(clears).flatMap(([key, { on }]) => on.map((pass) => `${key}${pass}`)));
  }

  loaded(): void {
    this.settle();
    const items = this._reads.state().loopItems;
    this._items.restart(items?.next);
    for (const [key, order] of Object.entries(items?.order ?? {})) {
      const place = this.places.get(key);
      if (place) {
        this._items.walk(() => this.walk(place), order);
      }
    }
  }

  loopPasses(node: ForNode, env: ScopeEnv, entries: readonly LoopEntry[]): string[] {
    return this.places.looped
      ? this._items.passes(node, entries, () => this._reads.forEntries(node, env))
      : entries.map(() => EVERY_PASS);
  }

  slotPlace(outer: PlaceLink | undefined, within: PlaceLink | undefined): PlaceLink | undefined {
    return this.places.looped ? { outer, within } : outer;
  }

  mount(el: Element, node: ElementNode, place: PlaceLink | undefined, base: string): void {
    const mark = clearMarkOf(node);
    if (mark === "live") {
      this._mounted.set(el, { node, place, base });
    } else if (mark) {
      this._written.add(el);
    }
  }

  written(el: Element): boolean {
    return this._written.has(el);
  }

  marks(el: Element): boolean {
    return this._written.has(el) || this._on.has(this.liveKey(el) ?? "");
  }

  keysOf(el: Element): string[] {
    const path = this._reads.elementPath(el);
    const at = this.placeOf(el);
    return [
      ...new Set([path, at?.place.key, at && `${at.place.key}${at.passes}`].filter((key) => key !== undefined)),
    ];
  }

  emptiedIn(el: Element, cleared: ReadonlySet<string>): boolean {
    if (this.keysOf(el).some((key) => cleared.has(key))) {
      return true;
    }
    const path = this._reads.elementPath(el);
    if (path === undefined || ![...cleared].some((entry) => entry.startsWith(`${path}|~`))) {
      return false;
    }
    const drawn = this.alike(el).get(el);
    return drawn !== undefined && cleared.has(entryOf(drawn));
  }

  refilled(cleared: readonly string[], target: string): string[] {
    if (this._reads.mounted()) {
      const el = this._reads.elements(target)[0];
      return el ? this.refilledElement(cleared, el) : [...cleared];
    }
    const drawn = this.drawnInReplay(target);
    const filled = drawn[Number(target.split("#")[1])];
    return filled ? withoutElement(cleared, filled, drawn.filter(({ key }) => key === filled.key)) : [...cleared];
  }

  refilledElement(cleared: readonly string[], el: Element): string[] {
    const alike = this.alike(el);
    const filled = alike.get(el);
    return filled ? withoutElement(cleared, filled, [...alike.values()]) : [...cleared];
  }

  protected alike(el: Element): Map<Element, DrawnElement> {
    const key = this._reads.elementPath(el);
    const elements = key === undefined ? [] : this._reads.elements(el.name).filter((other) => this._reads.elementPath(other) === key);
    const drawn = numbered(elements.map((other) => ({ key: key!, pass: this.placeOf(other)?.passes ?? "" })));
    return new Map(elements.map((other, index) => [other, drawn[index]!]));
  }

  drawnTree(layouts: readonly OpenLayout[]): ElementPlace[] {
    const placesIn: PlacesIn = (nodes, root, layout) => {
      const { value, failed } = this.trapped(() => this._reads.scopes().drawnPlaces(nodes, root, layout));
      return failed ? [] : value;
    };
    return this._reads.catalog().drawnTree(layouts, placesIn);
  }

  placeKeys(places: readonly ElementPlace[]): ReadonlyMap<ElementPlace, readonly string[]> {
    const placed = places.filter(({ path }) => path !== undefined);
    const drawn = this.drawnElements(placed);
    return new Map(placed.map((place, index) => [place, entriesOf(drawn[index]!)]));
  }

  contentSlots(): ReadonlySet<string> {
    return this._reads.catalog().contentSlots;
  }

  waits({ path }: ElementPlace, inSlot: boolean, shown?: ClearShownBy): boolean {
    const catalog = this._reads.catalog();
    const slot = path !== undefined && inSlot && catalog.isSlotPath(path);
    return shown ? slot && shown === "open" : slot || (path !== undefined && catalog.isMarked(path));
  }

  passKeys(path: string): string[] {
    const place = this.places.get(path);
    const { on, off } = (place && this.reading(place)) ?? { on: [EVERY_PASS], off: [] };
    return place ? [...on, ...off].map((pass) => `${path}${pass}`) : [];
  }

  drawnEntry(target: string): string | undefined {
    const el = this._reads.mounted() ? this._reads.elements(target)[0] : undefined;
    const drawn = this._reads.mounted() ? el && this.alike(el).get(el) : this.drawnInReplay(target)[Number(target.split("#")[1])];
    return drawn && entryOf(drawn);
  }

  protected drawnElements(places: readonly ElementPlace[]): DrawnElement[] {
    return numbered(places.map(({ path = "", pass = "" }) => ({ key: path, pass: this.places.get(path) ? pass : "" })));
  }

  protected drawnInReplay(target: string): DrawnElement[] {
    const scopes = this._reads.scopes();
    const placesIn: PlacesIn = (nodes, root, layout) => scopes.drawnPlaces(nodes, root, layout);
    const drawn = this.trapped(() => this._reads.catalog().drawnPlaces(target, this._reads.layouts(), placesIn)).value;
    return this.drawnElements(drawn);
  }

  live(el: Element): boolean {
    return this.liveKey(el) !== undefined;
  }

  liveKey(el: Element): string | undefined {
    const at = this.placeOf(el);
    return at && `${at.place.key}${at.place.byPass ? at.passes : EVERY_PASS}`;
  }

  protected placeOf(el: Element): { place: ClearPlace; passes: string } | undefined {
    const mounted = this._mounted.get(el);
    if (!mounted) {
      return undefined;
    }
    const place = this.places.at(mounted.node, callsOf(mounted.place), mounted.base);
    return place && { place, passes: passesUpTo(mounted.place, "every").passes };
  }

  names(): string[] {
    return [...new Set(this.elements().map(({ name }) => name))];
  }

  targets(): string[] {
    const written = this._reads.catalog().transientTargets;
    const live = this.elements().flatMap((place) => (this.reading(place)?.on.length ? [place.name] : []));
    return live.length > 0 ? [...new Set([...written, ...live])] : [...written];
  }

  paths(kind: ContentKind, target: string): readonly string[] {
    const live = this.livePaths(kind, target);
    const written = this._reads.catalog().markedPaths(target);
    return live.length > 0 ? [...written, ...live] : written;
  }

  livePaths(kind: ContentKind, target: string): string[] {
    return this.elements().flatMap((place) =>
      covers(place.name, target) && !(kind === "text" && place.limited) ? this.onKeys(place) : [],
    );
  }

  fully(target: string): boolean {
    return (
      this._reads.catalog().fullyMarked(target) &&
      this.elements().every((place) => place.limited || !covers(place.name, target) || this.all(place))
    );
  }

  marksLine(element: Pick<LayoutTreeElement, "node" | "path">, showing: string): boolean {
    const place = this.any ? this.places.atPath(element, showing) : undefined;
    return place ? this.all(place) : marksClear(element.node);
  }

  empty(written: readonly LineText[] | undefined, target: string): void {
    const keys = this.elements().flatMap((place) =>
      place.limited && covers(place.name, target) ? this.onKeys(place) : [],
    );
    if (keys.length === 0) {
      return;
    }
    for (const line of written ?? []) {
      line.emptied = [...new Set([...(line.emptied ?? []), ...keys])];
    }
  }

  emptied(el: Element, line: LineText): boolean {
    return line.emptied !== undefined && line.emptied.includes(this.liveKey(el) ?? "");
  }

  streamAfter(node: ElementNode, key: string, entries: readonly StreamEntry[]): StreamClear {
    if (clearMarkOf(node) !== "live") {
      return { entries: marksClear(node) ? [] : entries, emptied: [] };
    }
    const places = [...this.places.all()].filter((place) => place.kind === "stream" && place.owner === key);
    places.forEach((place) => this.warnRefused(place));
    const emptied = places.flatMap((place) => this.onKeys(place));
    if (emptied.length === 0) {
      return { entries, emptied };
    }
    const holding = places.filter((place) => this.hasPasses(place));
    const staying = entries.flatMap((entry) => {
      const left = [...new Set([...(entry.left ?? []), ...emptied])];
      if (holding.every((place) => this.allGone(place, left))) {
        return [];
      }
      return [left.length === entry.left?.length ? entry : { ...entry, left }];
    });
    return { entries: staying, emptied };
  }

  placesOf(elements: readonly Pick<LayoutTreeElement, "node" | "path">[], showing: string): ClearPlace[] {
    const places = this.any ? elements.map((element) => this.places.atPath(element, showing)) : [];
    return [...new Set(places.filter((place) => place !== undefined))];
  }

  clearsCast({ written, live }: CastMarks): boolean {
    return written || live.some((place) => this.onKeys(place).length > 0);
  }

  emptyCast(entry: CastEntry, written: string, marks: CastMarks): "none" | "some" | "all" {
    if (!this.clearsCast(marks)) {
      return "none";
    }
    const before = entry.places?.[written] ?? [];
    const gone = [...new Set([...before, ...marks.live.flatMap((place) => this.onKeys(place))])];
    if (!marks.unmarked && marks.drawn.every((place) => this.allGone(place, gone))) {
      refillCast(entry, written);
      return "all";
    }
    const marked = marks.written && !entry.emptied?.includes(written);
    if (marked) {
      (entry.emptied ??= []).push(written);
    }
    if (gone.length > before.length) {
      (entry.places ??= {})[written] = gone;
    }
    return marked || gone.length > before.length ? "some" : "none";
  }

  emptiedAt(entry: CastEntry, written: string, element: Pick<LayoutTreeElement, "node" | "path">, showing: string, passes: readonly string[]): boolean {
    if (clearMarkOf(element.node) !== "live") {
      return marksClear(element.node) && (entry.emptied?.includes(written) ?? false);
    }
    const gone = entry.places?.[written] ?? [];
    const [place] = this.placesOf([element], showing);
    return place !== undefined && passes.every((pass) => gone.includes(`${place.key}${place.byPass ? pass : EVERY_PASS}`));
  }

  drawingAt(path: LayoutTreePath, pass: string): string {
    return this.drawing(this.places.callsTo(path), pass);
  }

  drawingOf(place: PlaceLink | undefined): string {
    return this.drawing(callsOf(place), passesUpTo(place, "every").passes);
  }

  protected drawing(calls: readonly ElementNode[], passes: string): string {
    return `${calls.map((call) => this._reads.catalog().nodePath(call) ?? "").join(">")}${passes}`;
  }

  emptiedCast(entry: CastEntry, written: string, el: Element): boolean {
    return (
      (this.written(el) && (entry.emptied?.includes(written) ?? false)) ||
      (entry.places?.[written]?.some((key) => key === this.liveKey(el) || key === this.everyDrawingKey(el)) ?? false)
    );
  }

  protected everyDrawingKey(el: Element): string | undefined {
    const everyDrawing = this.placeOf(el)?.place.everyDrawing;
    return everyDrawing && `${everyDrawing}${passesUpTo(this._mounted.get(el)?.place, "entry").passes}`;
  }

  noteQueued(beats: readonly Instructions[]): void {
    if (!this.any) {
      return;
    }
    const last = beats.at(-1);
    const due = beats.filter((beat) => !beat.clears && !(beat === last && pending(beat)));
    if (due.length === 0) {
      return;
    }
    const game = this._reads.game();
    const { ui } = game.module;
    const prior: LayoutInstruction[] = [];
    let before = ui.showingsAfter(
      ui.initialLayoutsOpened ? [] : initialLayouts(game).map((name) => ({ control: LayoutVerb.open, name })),
    );
    for (const beat of beats) {
      const routed = this._reads.scopes().apart(() => routeLine(game, beat, prior));
      prior.push(...layoutEvents(routed));
      const after = ui.showingsAfter(prior);
      if (due.includes(beat)) {
        beat.clears = this.readIn([...before, ...after], {});
      }
      before = after;
    }
  }

  show(beat: Instructions, routed: Instructions): Instructions {
    if (!this.any) {
      this.settle();
      return routed;
    }
    const { ui } = this._reads.game().module;
    const layouts = [...ui.showingsAfter([]), ...ui.showingsAfter(layoutEvents(routed))];
    const known = beat.clears ?? {};
    const clears = this.readIn(layouts, known);
    beat.clears = clears;
    this.settle(clears);
    this.noteItems();
    for (const place of this.places.all()) {
      if (this.reading(place)?.failed) {
        this.reportFailed(place, Object.hasOwn(known, place.key));
      }
      if (place.kind !== "stream") {
        this.warnRefused(place);
      }
    }
    return routed === beat ? beat : { ...routed, clears };
  }

  resume(shown: Record<string, ClearReading> = {}): void {
    const read = this.any ? this.readIn(this._reads.game().module.ui.showingsAfter([]), shown) : {};
    this.settle(Object.fromEntries(Object.entries(read).filter(([key]) => !Object.hasOwn(shown, key))));
  }

  end(): void {
    if (this.any) {
      this.resume();
    }
  }

  update(line: Instructions, changed: Deps): void {
    const { clears } = line;
    if (!clears) {
      return;
    }
    line.clears = Object.fromEntries(
      Object.entries(clears).map(([key, reading]) => {
        const place = this.places.get(key);
        if (!place) {
          return [key, reading];
        }
        const { value, deps } = this._reads.tracked(() => this.read(place));
        const touched =
          changed.globals.some((name) => deps.globals.has(name)) || changed.tables.some((table) => deps.tables.has(table));
        return [key, touched ? value : reading];
      }),
    );
  }

  protected get places(): ClearPlaces {
    const sparkle = this._reads.game().program?.sparkle;
    if (!this._known || this._known.sparkle !== sparkle) {
      this._known = { sparkle, places: new ClearPlaces(sparkle, this._reads.catalog()) };
    }
    return this._known.places;
  }

  protected get any(): boolean {
    return this.places.any;
  }

  protected elements(): ClearPlace[] {
    return this.any ? [...this.places.all()].filter(({ kind }) => kind === "element") : [];
  }

  protected reading({ key }: ClearPlace): ClearReading | undefined {
    return Object.hasOwn(this._now, key) ? this._now[key] : undefined;
  }

  protected onKeys(place: ClearPlace): string[] {
    return (this.reading(place)?.on ?? []).map((pass) => `${place.key}${pass}`);
  }

  protected hasPasses(place: ClearPlace): boolean {
    const { on, off } = this.reading(place) ?? NO_PASSES;
    return on.length + off.length > 0;
  }

  protected allGone(place: ClearPlace, gone: readonly string[]): boolean {
    const { off } = this.reading(place) ?? NO_PASSES;
    return this.hasPasses(place) && off.every((pass) => gone.includes(`${place.key}${pass}`));
  }

  protected all(place: ClearPlace): boolean {
    const { on, off } = this.reading(place) ?? NO_PASSES;
    return on.length > 0 && off.length === 0;
  }

  protected readIn(
    layouts: readonly string[],
    known: Readonly<Record<string, ClearReading>>,
  ): Record<string, ClearReading> {
    const clears = { ...known };
    for (const place of this.places.all()) {
      if (!Object.hasOwn(clears, place.key) && layouts.some((layout) => place.layouts.has(layout))) {
        clears[place.key] = this.read(place);
      }
    }
    return clears;
  }

  protected read(place: ClearPlace): ClearReading {
    const reading: ClearReading = { on: [], off: [] };
    if (!place.readsScope) {
      this.readPass(place, reading, NO_ENV, EVERY_PASS, () => this.shows(place));
    } else if (this.readPasses(place, reading, "showing")) {
      reading.off.push(EVERY_PASS);
      reading.failed = true;
    } else if (place.byPass || reading.on.length + reading.off.length === 0) {
      this.readPasses(place, reading, "every");
    }
    return reading;
  }

  protected readPasses(place: ClearPlace, reading: ClearReading, choice: PathChoice): boolean {
    return this.trapped(() => {
      for (const { env, pass } of this.passes(place, choice)) {
        if (!reading.on.includes(pass) && !reading.off.includes(pass)) {
          this.readPass(place, reading, env, pass, () => choice === "showing");
        }
      }
    }).failed;
  }

  protected readPass(place: ClearPlace, reading: ClearReading, env: ScopeEnv, pass: string, shows: () => boolean): void {
    if (place.prop.kind === "content") {
      reading.off.push(pass);
      this.refuse(reading, `\`${contentAsWritten(place.prop)}\``, shows);
      return;
    }
    const { value, failed } = this._reads.trapped(() => this._reads.resolve(place.prop, env));
    if (!failed && value === true) {
      reading.on.push(pass);
      return;
    }
    reading.off.push(pass);
    if (failed) {
      reading.failed = reading.failed || shows() || undefined;
    } else if (value != null && value !== false) {
      this.refuse(reading, isStoryRef(value) ? `a ${value.kind}` : `\`${this._reads.text(value)}\``, shows);
    }
  }

  protected refuse(reading: ClearReading, got: string, shows: () => boolean): void {
    if (shows()) {
      reading.got = [...new Set([...(reading.got ?? []), got])];
    }
  }

  protected *passes(place: ClearPlace, choice: PathChoice): Generator<{ env: ScopeEnv; pass: string }> {
    const scopes = this._reads.scopes();
    const shown = place.paths.filter(({ path, owner }) => scopes.showsAt(path.slice(0, owner)));
    for (const { path, owner } of shown.length > 0 ? shown : place.paths) {
      for (const { env, pass } of scopes.passesAt(path, owner, choice)) {
        yield { env, pass: place.byPass ? pass : EVERY_PASS };
        if (!place.byPass) {
          return;
        }
      }
    }
  }

  protected trapped<T>(read: () => T): { value: T; failed: boolean } {
    return this._reads.trapped(() => this._reads.scopes().apart(read));
  }

  protected reportFailed(place: ClearPlace, readEarlier: boolean): void {
    if (readEarlier && !this._reads.trapped(() => this.raise(place)).failed) {
      this._refused.report(place.reported, UNREAD_CLEAR, place.prop);
      return;
    }
    this.raise(place);
  }

  protected raise(place: ClearPlace): void {
    this._reads.scopes().apart(() => {
      for (const { env } of this.passes(place, "showing")) {
        if (place.prop.kind !== "content") {
          this._reads.resolve(place.prop, env);
        }
      }
    });
  }

  protected shows(place: ClearPlace): boolean {
    return this.trapped(() => place.paths.some(({ path }) => this._reads.scopes().showsAt(path))).value;
  }

  protected walk(place: ClearPlace): boolean {
    return this.trapped(() => {
      for (const { path, owner } of place.paths) {
        [...this._reads.scopes().passesAt(path, owner, "every")];
      }
    }).failed;
  }

  protected noteItems(): void {
    const state = this._reads.state();
    if (this._items.next === 1) {
      delete state.loopItems;
      return;
    }
    let failed = false;
    const orders = [...this.places.all()]
      .filter(({ looped }) => looped)
      .map((place) => [
        place.key,
        this._items.walk(() => {
          failed = this.walk(place) || failed;
        }),
      ] as const);
    if (!failed) {
      this._items.keep(new Set(orders.flatMap(([, order]) => order)));
    }
    state.loopItems = {
      next: this._items.next,
      order: Object.fromEntries(orders.filter(([, order]) => order.length > 0)),
    };
  }

  protected warnRefused(place: ClearPlace): void {
    for (const value of this.reading(place)?.got ?? []) {
      this._refused.report(place.reported, refusedClear(value), place.prop);
    }
  }
}
