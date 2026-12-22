import { clearMarkOf, marksClear, refusedClear, templateSignature, type ViewTreeElement } from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, PropValue } from "@impower/sparkdown/src/compiler/types";
import type { Deps } from "@impower/sparkdown/src/vm";
import type { Game } from "../../../core/classes/Game";
import { pending } from "../../../core/classes/presenters/streamRuns";
import { initialLayouts, layoutEvents, routeLine } from "../../../core/classes/presenters/textLayouts";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { ClearReading, Instructions } from "../../../core/types/Instructions";
import type { Element } from "../classes/helpers/Element";
import type { ContentKind, LayoutCatalog } from "../inspect/LayoutCatalog";
import type { LineText } from "../state/UIStateStore";
import type { CastEntry } from "../types/CastState";
import { ClearPlaces, type ClearPlace } from "./liveClearPlaces";
import { RefusedProps } from "./refusedProps";
import type { ScopeEnv, TemplatedScopes } from "./templatedScopes";

export interface PlaceLink {
  outer?: PlaceLink;
  call?: ElementNode;
  pass?: string;
  entry?: true;
}

export interface LiveClearReads {
  game(): Game;
  catalog(): LayoutCatalog;
  scopes(): TemplatedScopes;
  resolve(prop: PropValue, env: ScopeEnv): unknown;
  text(value: unknown): string;
  quietly<T>(read: () => T): { value: T; failed: boolean };
  tracked<T>(read: () => T): { value: T; deps: { globals: ReadonlySet<string>; tables: ReadonlySet<unknown> } };
  elementPath(el: Element): string | undefined;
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

const covers = (name: string, target: string): boolean => {
  const words = name.split(" ");
  return target.split(" ").every((word) => words.includes(word));
};

export class LiveClears {
  protected _refused: RefusedProps;

  protected _known?: { sparkle: unknown; places: ClearPlaces };

  protected _now: Record<string, ClearReading | null> = {};

  protected _on = new Set<string>();

  protected _written = new WeakSet<Element>();

  protected _mounted = new WeakMap<Element, { node: ElementNode; place: PlaceLink | undefined }>();

  constructor(protected _reads: LiveClearReads) {
    this._refused = new RefusedProps(() => this._reads.game());
  }

  reset(): void {
    this._refused.forget();
    this.settle();
  }

  settle(clears: Record<string, ClearReading | null> = {}): void {
    this._now = clears;
    this._on = new Set(
      Object.entries(clears).flatMap(([key, reading]) => (reading?.on ?? []).map((pass) => `${key}${pass}`)),
    );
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
    const live = this.liveKey(el);
    return [...new Set([path, live].filter((key) => key !== undefined))];
  }

  live(el: Element): boolean {
    return this.liveKey(el) !== undefined;
  }

  liveKey(el: Element): string | undefined {
    const mounted = this._mounted.get(el);
    if (!mounted) {
      return undefined;
    }
    const calls: ElementNode[] = [];
    let passes = "";
    let inEntry = true;
    for (let at = mounted.place; at; at = at.outer) {
      if (at.call) {
        calls.unshift(at.call);
      }
      if (inEntry && at.pass) {
        passes = `${at.pass}${passes}`;
      }
      inEntry &&= !at.entry;
    }
    const place = this.places.at(mounted.node, calls);
    return place && `${place.key}${place.byPass ? passes : EVERY_PASS}`;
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
    return clearMarkOf(node) === "live"
      ? [...this.places.all()].some(
          (place) => place.kind === "stream" && place.owner === key && this.onKeys(place).length > 0,
        )
      : marksClear(node);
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
    if (!marks.unmarked && marks.live.every((place) => this.offKeys(place)?.every((key) => gone.includes(key)))) {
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
    const clears = this.readIn(views, beat.clears ?? {});
    for (const [key, reading] of Object.entries(clears)) {
      const place = this.places.get(key);
      if (!reading) {
        clears[key] = place ? this.readShown(place) : { on: [], off: [EVERY_PASS] };
      } else if (place && reading.got && this.shows(place)) {
        this.report(place, reading.got);
      }
    }
    beat.clears = clears;
    this.settle(clears);
    return routed === beat ? beat : { ...routed, clears };
  }

  resume(shown: Record<string, ClearReading | null> = {}): void {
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

  protected reading({ key }: ClearPlace): ClearReading | null | undefined {
    return Object.hasOwn(this._now, key) ? this._now[key] : undefined;
  }

  protected onKeys(place: ClearPlace): string[] {
    return (this.reading(place)?.on ?? []).map((pass) => `${place.key}${pass}`);
  }

  protected offKeys(place: ClearPlace): string[] | undefined {
    return this.reading(place)?.off.map((pass) => `${place.key}${pass}`);
  }

  protected all(place: ClearPlace): boolean {
    return this.reading(place)?.off.length === 0;
  }

  protected readIn(
    views: readonly string[],
    known: Readonly<Record<string, ClearReading | null>>,
  ): Record<string, ClearReading | null> {
    const clears = { ...known };
    for (const place of this.places.all()) {
      if (!Object.hasOwn(clears, place.key) && views.some((view) => place.views.has(view))) {
        clears[place.key] = this.read(place);
      }
    }
    return clears;
  }

  protected read(place: ClearPlace): ClearReading | null {
    const { value, failed } = this._reads.quietly(() => this._reads.scopes().apart(() => this.readPasses(place, "every")));
    return failed ? null : value;
  }

  protected readShown(place: ClearPlace): ClearReading {
    const reading = this._reads.scopes().apart(() => this.readPasses(place, "showing"));
    if (reading.got) {
      this.report(place, reading.got);
    }
    return { ...reading, off: [...reading.off, EVERY_PASS] };
  }

  protected readPasses(place: ClearPlace, choice: "showing" | "every"): ClearReading {
    const reading: ClearReading = { on: [], off: [] };
    if (!place.readsScope && choice === "every") {
      this.readPass(place, reading, NO_ENV, EVERY_PASS);
      return reading;
    }
    for (const { path, owner } of place.paths) {
      for (const { env, pass } of this._reads.scopes().passesAt(path, owner, choice)) {
        const at = place.byPass ? pass : EVERY_PASS;
        if (!reading.on.includes(at) && !reading.off.includes(at)) {
          this.readPass(place, reading, env, at);
        }
        if (!place.byPass) {
          return reading;
        }
      }
    }
    return reading;
  }

  protected readPass(place: ClearPlace, reading: ClearReading, env: ScopeEnv, pass: string): void {
    const value = this._reads.resolve(place.prop, env);
    if (value === true) {
      reading.on.push(pass);
      return;
    }
    reading.off.push(pass);
    if (value != null && value !== false) {
      reading.got = [...new Set([...(reading.got ?? []), this._reads.text(value)])];
    }
  }

  protected shows(place: ClearPlace): boolean {
    const scopes = this._reads.scopes();
    return this._reads.quietly(() => scopes.apart(() => place.paths.some(({ path }) => scopes.showsAt(path)))).value;
  }

  protected report(place: ClearPlace, got: readonly string[]): void {
    for (const value of got) {
      this._refused.report(place.key, refusedClear(value), place.prop);
    }
  }
}
