import {
  clearMarkOf,
  marksClear,
  refusedClear,
  templateSignature,
  UNREAD_CLEAR,
  type ViewTreeElement,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, ForNode, PropValue } from "@impower/sparkdown/src/compiler/types";
import type { Deps } from "@impower/sparkdown/src/vm";
import type { Game } from "../../../core/classes/Game";
import { pending } from "../../../core/classes/presenters/streamRuns";
import { initialLayouts, layoutEvents, routeLine } from "../../../core/classes/presenters/textLayouts";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { ClearReading, Instructions } from "../../../core/types/Instructions";
import type { Element } from "../classes/helpers/Element";
import type { ContentKind, LayoutCatalog } from "../inspect/LayoutCatalog";
import type { LineText, OpenLayout, UIState } from "../state/UIStateStore";
import type { CastEntry } from "../types/CastState";
import { ClearPlaces, inDrawnOrder, type ClearPlace } from "./liveClearPlaces";
import { LoopItems, type LoopEntry } from "./loopItems";
import { RefusedProps } from "./refusedProps";
import type { PathChoice, ScopeEnv, TemplatedScopes } from "./templatedScopes";

export interface PlaceLink {
  outer?: PlaceLink;
  call?: ElementNode;
  pass?: string;
  entry?: true;
  within?: PlaceLink;
}

interface DrawnKey {
  key: string;
  pass: string;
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

const passesUpTo = (place: PlaceLink | undefined, ends: (link: PlaceLink) => boolean): { passes: string; entry: boolean } => {
  let passes = "";
  for (let at = place; at && !ends(at); at = at.outer) {
    const inner = at.within ? passesUpTo(at.within, ({ call }) => call !== undefined) : undefined;
    passes = `${inner?.passes ?? ""}${at.pass ?? ""}${passes}`;
    if (at.entry || inner?.entry) {
      return { passes, entry: true };
    }
  }
  return { passes, entry: false };
};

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

  protected _mounted = new WeakMap<Element, { node: ElementNode; place: PlaceLink | undefined }>();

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

  mount(el: Element, node: ElementNode, place: PlaceLink | undefined): void {
    const mark = clearMarkOf(node);
    if (mark === "live") {
      this._mounted.set(el, { node, place });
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

  refilled(cleared: readonly string[], target: string): string[] {
    const [name, index] = target.split("#") as [string, string];
    const keysOf = (of: string): DrawnKey[] =>
      this._reads
        .elements(of)
        .map((el) => ({ key: this._reads.elementPath(el) ?? "", pass: this.placeOf(el)?.passes ?? "" }));
    const mounted = this._reads.mounted();
    const drawn = mounted ? keysOf(name) : this.drawnKeys(name);
    const filled = mounted ? keysOf(target) : drawn.slice(Number(index), Number(index) + 1);
    const gone = new Set(filled.flatMap(({ key, pass }) => [key, `${key}${pass}`]));
    const others = drawn
      .filter(({ key }) => gone.has(key) && cleared.includes(key))
      .map(({ key, pass }) => `${key}${pass}`);
    return [...new Set([...cleared, ...others])].filter((key) => !gone.has(key));
  }

  protected drawnKeys(name: string): DrawnKey[] {
    const { places } = this;
    const layouts = this._reads.layouts();
    const views = ["main", ...layouts.map((layout) => layout.name)];
    const drawn = this.trapped(() =>
      [...new Set(this._reads.catalog().numberedPaths(name, layouts))].flatMap((key, order) =>
        places.pathsTo(key, views).flatMap((path) =>
          [...this._reads.scopes().showingAt(path)].map(({ pass, turns }) => ({ key, path, turns, pass, order })),
        ),
      ),
    ).value;
    return drawn.sort(inDrawnOrder).map(({ key, pass }) => ({ key, pass: places.get(key) ? pass : "" }));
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
    const calls: ElementNode[] = [];
    for (let at = mounted.place; at; at = at.outer) {
      if (at.call) {
        calls.unshift(at.call);
      }
    }
    const place = this.places.at(mounted.node, calls);
    return place && { place, passes: passesUpTo(mounted.place, () => false).passes };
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

  marksLine(element: Pick<ViewTreeElement, "node" | "path">): boolean {
    const place = this.any ? this.places.atPath(element) : undefined;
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

  stream(node: ElementNode, key: string): boolean {
    if (clearMarkOf(node) !== "live") {
      return marksClear(node);
    }
    const places = [...this.places.all()].filter((place) => place.kind === "stream" && place.owner === key);
    places.forEach((place) => this.warnRefused(place));
    return places.some((place) => this.onKeys(place).length > 0);
  }

  castPlaces(key: string, template: ElementNode | undefined, target: string): ClearPlace[] {
    if (!this.any || !template) {
      return [];
    }
    const signature = templateSignature(template);
    return [...this.places.all()].filter(
      (place) =>
        place.owner === key &&
        place.template !== undefined &&
        templateSignature(place.template) === signature &&
        covers(place.name, target),
    );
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
    if (!marks.unmarked && marks.live.every((place) => this.allGone(place, gone))) {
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

  emptiedCast(entry: CastEntry, written: string, el: Element): boolean {
    return (
      (this.written(el) && (entry.emptied?.includes(written) ?? false)) ||
      (entry.places?.[written]?.includes(this.liveKey(el) ?? "") ?? false)
    );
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
    let before = [...ui.openedLayoutsAfter([]), ...(ui.initialLayoutsOpened ? [] : initialLayouts(game))];
    for (const beat of beats) {
      const routed = this._reads.scopes().apart(() => routeLine(game, beat, prior));
      prior.push(...layoutEvents(routed));
      const after = ui.openedLayoutsAfter(prior);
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
    const views = [...ui.openedLayoutsAfter([]), ...ui.openedLayoutsAfter(layoutEvents(routed))];
    const known = beat.clears ?? {};
    const clears = this.readIn(views, known);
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
    const read = this.any ? this.readIn(this._reads.game().module.ui.openedLayoutsAfter([]), shown) : {};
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

  protected allGone(place: ClearPlace, gone: readonly string[]): boolean {
    const { on, off } = this.reading(place) ?? NO_PASSES;
    return on.length + off.length > 0 && off.every((pass) => gone.includes(`${place.key}${pass}`));
  }

  protected all(place: ClearPlace): boolean {
    const { on, off } = this.reading(place) ?? NO_PASSES;
    return on.length > 0 && off.length === 0;
  }

  protected readIn(
    views: readonly string[],
    known: Readonly<Record<string, ClearReading>>,
  ): Record<string, ClearReading> {
    const clears = { ...known };
    for (const place of this.places.all()) {
      if (!Object.hasOwn(clears, place.key) && views.some((view) => place.views.has(view))) {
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
    if (place.prop.kind === "content" && !shows()) {
      reading.off.push(pass);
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
    } else if (value != null && value !== false && shows()) {
      reading.got = [...new Set([...(reading.got ?? []), this._reads.text(value)])];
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
      this._refused.report(place.key, UNREAD_CLEAR, place.prop);
      return;
    }
    this.raise(place);
  }

  protected raise(place: ClearPlace): void {
    this._reads.scopes().apart(() => {
      for (const { env } of this.passes(place, "showing")) {
        this._reads.resolve(place.prop, env);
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
      this._refused.report(place.key, refusedClear(value), place.prop);
    }
  }
}
