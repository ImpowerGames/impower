import { LAYOUT_VERBS, LayoutVerb, isLayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { PRESENCE_ATTRIBUTE, templatesReadScope } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { AssetModule } from "../../assets/classes/AssetModule";
import type { Element } from "../classes/helpers/Element";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatMotions } from "../compose/BeatMotions";
import { onceGone } from "../compose/departures";
import type { Departure, ElementEffect, StandingPlace } from "../compose/Presence";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { VmBindingRuntime } from "../reactive/VmBindingRuntime";
import type { OpenLayout } from "../state/UIStateStore";
import { isWithin, type ElementTree } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";
import {
  animationsEnd,
  beatOffset,
  layoutAnimations,
  layoutArrivesByStyle,
  layoutTransitionParts,
  withEntries,
  withTiming,
  type AnimationContext,
  type LayoutClauses,
} from "../utils/lineAnimations";
import { openedName, opensInside } from "../utils/openPath";
import type { LayoutMounts } from "./LayoutMounts";
import { leafOf, pathKey, pathStartsWith, samePath, sameTop, topOf, type LayoutPath } from "./layoutPaths";
import { MANAGED_LAYOUTS, OPENED_IN_PLAY, type LayoutTree, type ShownLayout } from "./layoutTree";
import type { MountedLayout, MountedLayouts } from "./MountedLayouts";
import { askedPath, nextOpenLayouts, openKeys } from "./openLayouts";

type NavigatorContext = AnimationContext & { readonly system: { previewing?: unknown; simulating?: unknown } };

export interface LayoutNavigatorPort {
  context(): NavigatorContext;
  sparkle(): SparkProgram["sparkle"];
  assets():
    | Pick<
        AssetModule,
        "prepareLayout" | "releaseLayout" | "releaseLayoutsExcept" | "releaseRetiredLayout" | "retireLayout"
      >
    | undefined;
  replaying(): boolean;
  reactive(): boolean;
  loading(): boolean;
  epoch(): number;
  superseded(epoch: number): boolean;
  open(): OpenLayout[] | undefined;
  recordOpen(instructions: LayoutInstruction[]): void;
  toggle(name: string, shown: boolean): void;
  updateElement(element: Element, state: ElementState): void;
  updateElementUncounted(element: Element, state: ElementState): void;
  destroyElement(element: Element): void;
  hideUnwritten(root: Element): void;
  reveal(): void;
  live(element: Element): boolean;
  restoreIn(root: Element): Promise<void>[];
  joinBeforeClose(showing: string, instant: boolean): Promise<unknown> | undefined;
  scopesMounted(showing: string): void;
  warn(message: string): void;
}

export interface LayoutMove {
  clauses?: LayoutClauses[];
  instant?: boolean;
  routed?: boolean;
  awaitsFonts?: boolean;
  parts?: ElementEffect[];
  byGame?: { root: ElementState };
}

interface PendingOpen {
  path: LayoutPath;
  prepared: readonly ShownLayout[];
  epoch: number;
  cancelled: boolean;
  cancel: () => void;
  abandoned: Promise<void>;
  done: () => void;
}

interface RestoreWait {
  prepared: readonly ShownLayout[];
  epoch: number;
  dropped: Promise<void>;
  drop: () => void;
}

interface LeavingLayout extends Departure {
  path: LayoutPath;
  element: Element;
  pins: readonly string[];
}

interface LayoutStep {
  e: LayoutInstruction;
  path: LayoutPath | undefined;
}

interface Departures {
  closing: MountedLayout[];
  pending: PendingOpen[];
  leaving: LeavingLayout[];
}

const code = (word: string) => "`" + word + "`";

export class LayoutNavigator {
  protected readonly _pending = new Set<PendingOpen>();

  protected readonly _restoring = new Set<RestoreWait>();

  protected readonly _leaving = new Set<LeavingLayout>();

  protected readonly _mountWaiters = new Map<string, Array<() => void>>();

  protected readonly _work = new Set<Promise<void>>();

  protected readonly _unknownVerbs = new Set<string>();

  constructor(
    protected readonly _mounted: MountedLayouts,
    protected readonly _mounts: LayoutMounts,
    protected readonly _tree: LayoutTree,
    protected readonly _stage: {
      bindings: Pick<VmBindingRuntime, "withoutChanges">;
      composer: Pick<BeatComposer, "composing" | "composingBeat" | "holds" | "ownMount" | "releaseMount">;
      motions: Pick<BeatMotions, "own">;
      timeline: Pick<
        PresenceTimeline,
        | "animateElements"
        | "arrive"
        | "arrivesInGroup"
        | "comesBack"
        | "dropHeldBack"
        | "endAnimations"
        | "isLeavingRoot"
        | "layoutsLeavingWithin"
        | "leavesAtOnce"
        | "looksOf"
        | "moving"
        | "noteLeavingRoot"
        | "retireLayout"
        | "waitsForLeaving"
      >;
      styleImages: { forgetStyleImagePlaces(): void };
      elements: Pick<ElementTree, "attached" | "findElements"> & { screenEdits: number };
    },
    protected readonly _port: LayoutNavigatorPort,
  ) {}

  get waiting(): boolean {
    return this._pending.size > 0;
  }

  get hiddenRoots(): Set<Element> {
    return new Set(this.aheadTops().map(({ element }) => element));
  }

  shown(showing: MountedLayout | undefined): showing is MountedLayout {
    return showing !== undefined && !showing.ahead;
  }

  dropUnsettled(which: "all" | "superseded"): void {
    const past = ({ epoch }: { epoch: number }) => which === "all" || this._port.superseded(epoch);
    const forgotten = [...this._pending].filter(past);
    this.cancel(forgotten);
    forgotten.forEach(({ done }) => done());
    const restoring = [...this._restoring].filter(past);
    restoring.forEach(({ drop }) => drop());
    this._leaving.forEach((leaving) => this.gone(leaving));
    this.aheadTops().forEach((showing) => this.discard(showing));
    [...forgotten, ...restoring].forEach(({ prepared }) => this.forget(prepared));
  }

  releaseClosed(): void {
    this._port
      .assets()
      ?.releaseLayoutsExcept(
        new Set([...this._mounted.keys(), ...openKeys(this._port.open(), this._tree), ...this.wantedKeys()]),
      );
  }

  settled(): Promise<void> | null {
    return this._work.size === 0 ? null : Promise.allSettled([...this._work]).then(() => undefined);
  }

  whenMounted(name: string): Promise<void> {
    if (this._mounted.named(name).length > 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this._mountWaiters.set(name, [...(this._mountWaiters.get(name) ?? []), resolve]);
    });
  }

  premountOpened(events: readonly LayoutInstruction[]): void {
    const sparkle = this._port.sparkle();
    if (!this._port.reactive() || !sparkle?.layouts || this._port.replaying()) {
      return;
    }
    for (const { path } of this.stepsOf(events)) {
      if (path && this._mounts.missing(path).some(({ name }) => templatesReadScope(sparkle, name))) {
        this.mountAhead(path);
      }
    }
  }

  standAhead(name: string): void {
    if (!this._port.reactive()) {
      return;
    }
    const path = this._tree.withDefaults(this._tree.placeOf(name));
    if (this._mounts.missing(path).length > 0) {
      this.mountAhead(path);
    }
    this.setAhead(
      this._mounts
        .drawn(path)
        .flatMap(({ key }) => this._mounted.get(key) ?? [])
        .filter((showing) => this.shown(showing)),
    );
  }

  protected mountAhead(path: LayoutPath): void {
    const mounted = this._stage.bindings.withoutChanges(() => this._mounts.mount(path));
    this._port.hideUnwritten(mounted[0]!.element);
    this.setAhead(mounted);
    mounted.forEach((showing) => this._port.scopesMounted(showing.key));
  }

  protected setAhead(showings: readonly MountedLayout[]): void {
    const [top] = showings;
    if (top && !top.parent?.ahead) {
      this._port.updateElement(top.element, { style: { visibility: "hidden" } });
    }
    showings.forEach((showing) => {
      showing.ahead = true;
    });
  }

  async openLayout(name: string, move: LayoutMove = {}): Promise<void> {
    const asked = this._tree.placeOf(name);
    if (!this.showsPath(asked)) {
      await this.open(this._tree.withDefaults(asked), move);
    }
  }

  async open(
    path: LayoutPath,
    { clauses, instant = false, routed = false, awaitsFonts = true, parts = [], byGame }: LayoutMove = {},
  ): Promise<void> {
    const leaf = leafOf(path);
    if (!this._port.reactive()) {
      path.forEach((name) => this._port.toggle(name, true));
      return;
    }
    const { system } = this._port.context();
    if (!byGame && OPENED_IN_PLAY.has(leaf) && (system.previewing || system.simulating)) {
      return;
    }
    const arriving = this.arriving(path);
    if (arriving.length === 0) {
      return;
    }
    const fonts = this.prepare(arriving);
    const place = this.standing(path);
    const wait = awaitsFonts && fonts ? this.beginWait(path, arriving) : undefined;
    if (wait) {
      try {
        await Promise.race([fonts, wait.abandoned]);
      } catch (error) {
        this.abandon(wait);
        throw error;
      }
      if (!this._pending.has(wait)) {
        return;
      }
      if (wait.cancelled || this._port.superseded(wait.epoch) || (leaf === "loading" && !this._port.loading())) {
        this.abandon(wait);
        return;
      }
      const stands = this.standing(path);
      if (!samePath(stands, place) || this.arriving(path).length === 0) {
        const opening = this.open(stands, { clauses, instant, routed, parts, byGame });
        this.abandon(wait);
        await opening;
        return;
      }
    }
    const mounted = this.arrive(path, routed, wait, byGame?.root);
    await this.enter(mounted, { clauses, instant, routed, parts });
  }

  async closeLayout(name: string, move: LayoutMove = {}): Promise<void> {
    if (!this._port.reactive()) {
      this._port.toggle(name, false);
      return;
    }
    this.cancel([...this._pending].filter(({ path }) => topOf(path) === name));
    this.finishAtOnce([...this._leaving].filter(({ path }) => topOf(path) === name), move);
    const showing = this._mounted.get(name);
    if (showing) {
      await this.close(showing, move);
    }
  }

  async closeShowings(keys: readonly string[], move: LayoutMove = {}): Promise<void> {
    const inside = ({ path }: { path: LayoutPath }) => this._tree.keysOf(path).some((key) => keys.includes(key));
    this.cancel([...this._pending].filter(inside));
    this.finishAtOnce([...this._leaving].filter(inside), move);
    const closing = new Set(keys.flatMap((key) => this._mounted.get(key) ?? []));
    await Promise.all(
      [...closing].filter(({ parent }) => !parent || !closing.has(parent)).map((showing) => this.close(showing, move)),
    );
  }

  strays(): string[] {
    const open = new Set(openKeys(this._port.open(), this._tree));
    return [...this._mounted.keys()].filter((key) => !MANAGED_LAYOUTS.has(key) && !open.has(key));
  }

  unmounted(): string[][] {
    return (this._port.open() ?? []).flatMap(({ path }) => (this._mounts.missing(path).length > 0 ? [path] : []));
  }

  restore(paths: readonly LayoutPath[]): Promise<void> {
    this._port.recordOpen([]);
    return this.track(
      Promise.all(paths.map((path) => this.open(path, { instant: true, routed: true }))).then(() => undefined),
    );
  }

  applyLayoutInstructions(instructions: LayoutInstruction[], instant: boolean): Promise<void> {
    return this.track(this.runLayoutInstructions(instructions, instant));
  }

  protected track(work: Promise<void>): Promise<void> {
    this._work.add(work);
    const settled = () => {
      this._work.delete(work);
    };
    work.then(settled, settled);
    return work;
  }

  protected async runLayoutInstructions(layout: LayoutInstruction[], instant: boolean): Promise<void> {
    const instructions = layout.filter((e) => {
      if (!isLayoutVerb(e.control)) {
        this.reportUnknownVerb(e.control as never);
        return false;
      }
      return e.control !== LayoutVerb.clear;
    });
    const steps = this.stepsOf(instructions);
    this._port.recordOpen(instructions);
    if (this._port.replaying()) {
      return;
    }
    if (instructions.some((e) => !e.auto)) {
      this._stage.elements.screenEdits += 1;
    }
    if (!instant && layout.some((e) => e.wait)) {
      const clears = layout.flatMap((e) => (e.control === LayoutVerb.clear ? [e.name] : []));
      this._stage.composer.holds.begin(this._stage.composer.composingBeat(), layout.some((e) => e.holdsWords), clears);
    }
    await Promise.all(steps.map((step) => this.take(step, instant)));
  }

  protected take(step: LayoutStep, instant: boolean): Promise<void> {
    const { elements } = this._stage;
    if (!step.e.auto) {
      return this.takeOwn(step, instant);
    }
    const edits = elements.screenEdits;
    const done = this.takeOwn(step, instant);
    elements.screenEdits = edits;
    return done;
  }

  protected takeOwn({ e, path }: LayoutStep, instant: boolean): Promise<void> {
    const step = { e, path: path && this.standing(path) };
    const clauses: LayoutClauses[] = [
      { ...(e.using ? { using: e.using } : {}), after: e.after, ...beatOffset(e), over: e.over, ease: e.ease },
      ...withEntries(e).map((entry) => ({ with: entry.name, ...withTiming(entry) })),
    ];
    const { parts, ridesArrival } = this.transitionParts(step, clauses, instant);
    if (!ridesArrival) {
      this.playParts(parts);
    }
    const move = { clauses, instant, routed: Boolean(e.auto) };
    if (e.control === LayoutVerb.open) {
      return this.openInside(step, { ...move, parts: ridesArrival ? parts : [] });
    }
    return this.closeLayout(e.name, move);
  }

  protected async openInside({ e, path }: LayoutStep, move: LayoutMove): Promise<void> {
    if (!this._port.reactive()) {
      await this.open(path ?? [openedName(e)], move);
      return;
    }
    if (!path) {
      return;
    }
    const { closing, pending, leaving } = this.replacedBy(path);
    this.finishAtOnce(leaving, move);
    this.dropPassed(path);
    this.cancel(pending);
    await Promise.all([...closing.map((showing) => this.close(showing, move)), this.open(path, move)]);
  }

  protected stepsOf(instructions: readonly LayoutInstruction[]): LayoutStep[] {
    let open = this._port.open();
    return instructions.map((e): LayoutStep => {
      open = nextOpenLayouts(open, e, this._tree);
      if (e.control !== LayoutVerb.open) {
        return { e, path: undefined };
      }
      const asked = askedPath(e, this._tree);
      const shows = asked && open?.find(({ path }) => pathStartsWith(path, asked));
      const alone = !asked && !opensInside(e) && this._tree.isLayout(e.name) ? this._tree.placeOf(e.name) : undefined;
      return { e, path: shows?.path ?? alone };
    });
  }

  protected replacedBy(path: LayoutPath): Departures {
    const keys = new Set(this._tree.keysOf(path));
    const besides = (at: LayoutPath) => sameTop(at, path) && !pathStartsWith(path, at);
    return {
      closing: [...this._mounted.values()].filter(
        (showing) => besides(showing.path) && keys.has(pathKey(showing.path.slice(0, -1))) && this.shown(showing),
      ),
      pending: [...this._pending].filter((open) => besides(open.path) && !pathStartsWith(open.path, path)),
      leaving: [...this._leaving].filter((left) => besides(left.path)),
    };
  }

  protected departingLayouts({ e, path }: LayoutStep): { closing: MountedLayout[]; changes: boolean } {
    const changed = ({ closing, pending }: Omit<Departures, "leaving">) => closing.length > 0 || pending.some(({ cancelled }) => !cancelled);
    if (e.control === LayoutVerb.close) {
      const showing = this._mounted.get(e.name);
      const closing = this.shown(showing) ? [showing] : [];
      const pending = [...this._pending].filter((open) => topOf(open.path) === e.name);
      return { closing, changes: changed({ closing, pending }) };
    }
    const replaced = path ? this.replacedBy(path) : { closing: [], pending: [] };
    return { closing: replaced.closing, changes: !opensInside(e) || changed(replaced) || !this.showsPath(path) };
  }

  protected standing(path: LayoutPath): LayoutPath {
    return this._tree.standing(path) ?? path;
  }

  protected arriving(path: LayoutPath): ShownLayout[] {
    return this._mounts.drawn(path).filter(({ key }) => !this.shown(this._mounted.get(key)));
  }

  protected showsPath(path: LayoutPath | undefined): boolean {
    return path !== undefined && this.shown(this._mounted.get(pathKey(path)));
  }

  protected transitionParts(
    step: LayoutStep,
    clauses: LayoutClauses[],
    instant: boolean,
  ): { parts: ElementEffect[]; ridesArrival: boolean } {
    const none = { parts: [], ridesArrival: false };
    if (instant || !this._port.reactive()) {
      return none;
    }
    const written = layoutTransitionParts(this._port.context(), clauses, instant);
    if (written.length === 0) {
      return none;
    }
    const { closing, changes } = this.departingLayouts(step);
    const ridesArrival =
      step.e.control === LayoutVerb.open &&
      closing.length === 0 &&
      (!opensInside(step.e) || !this.showsPath(step.path));
    if (!changes) {
      return { parts: [], ridesArrival };
    }
    const departing = new Set(closing.map(({ element }) => element));
    const surrounds = new Set(
      [...this._mounted.values()].filter(({ hosts }) => hosts).map(({ element }) => element),
    );
    const persists = (element: Element): boolean => {
      for (let at: Element | null | undefined = element; at; at = at.parent) {
        if (departing.has(at) || surrounds.has(at)) {
          return false;
        }
      }
      return this._port.live(element);
    };
    const arms = [...new Set(written.flatMap(({ arm }) => (arm ? [arm] : [])))];
    const parts = arms.flatMap((arm) =>
      this._stage.elements
        .findElements(arm, false)
        .filter(persists)
        .map((element) => ({ element, animations: written.filter((part) => part.arm === arm) })),
    );
    return { parts, ridesArrival };
  }

  protected playParts(effects: ElementEffect[]): void {
    if (effects.length === 0) {
      return;
    }
    const { timeline, composer, motions } = this._stage;
    effects.forEach(({ element }) => composer.holds.add(composer.composingBeat(), element));
    const playing = timeline.animateElements(effects);
    const beat = composer.composingBeat();
    if (beat) {
      motions.own(beat, {
        phase: "arrive",
        started: playing,
        start: () => playing,
        finish: () => {},
        settle: () => this.endParts(effects),
      });
    }
  }

  protected endParts(parts: readonly ElementEffect[]): void {
    this._stage.timeline.endAnimations(parts.map(({ element }) => element).filter((element) => this._port.live(element)));
  }

  mountRestored(restored: LayoutPath, mount: (path: LayoutPath) => void): Promise<boolean> | undefined {
    const path = this.standing(restored);
    const missing = this._mounts.missing(path);
    if (missing.length === 0) {
      return undefined;
    }
    const fonts = this.prepare(missing);
    if (fonts) {
      return this.mountWhenReady(path, missing, fonts, mount);
    }
    mount(path);
    return undefined;
  }

  protected async mountWhenReady(
    path: LayoutPath,
    missing: readonly ShownLayout[],
    fonts: Promise<unknown>,
    mount: (path: LayoutPath) => void,
  ): Promise<boolean> {
    const wait = this.beginRestore(missing);
    let moved: Promise<boolean> | undefined;
    try {
      await Promise.race([fonts, wait.dropped]);
      if (!this._restoring.has(wait) || this._port.superseded(wait.epoch)) {
        return false;
      }
      if (samePath(this.standing(path), path)) {
        mount(path);
      } else {
        moved = this.mountRestored(path, mount);
      }
    } finally {
      if (this._restoring.delete(wait)) {
        this.forget(missing);
      }
    }
    return (await moved) ?? true;
  }

  protected beginRestore(prepared: readonly ShownLayout[]): RestoreWait {
    let resolve = () => {};
    const dropped = new Promise<void>((done) => {
      resolve = done;
    });
    const wait: RestoreWait = {
      prepared,
      epoch: this._port.epoch(),
      dropped,
      drop: () => {
        this._restoring.delete(wait);
        resolve();
      },
    };
    this._restoring.add(wait);
    return wait;
  }

  protected prepare(showings: readonly ShownLayout[]): Promise<unknown> | undefined {
    const assets = this._port.assets();
    const fonts = showings.flatMap(({ name, key }) => assets?.prepareLayout(name, key) ?? []);
    return fonts.length > 1 ? Promise.all(fonts) : fonts[0];
  }

  protected beginWait(path: LayoutPath, prepared: readonly ShownLayout[]): PendingOpen {
    let cancel = () => {};
    const abandoned = new Promise<void>((resolve) => {
      cancel = resolve;
    });
    const { composer } = this._stage;
    let release = () => {};
    const mount = new Promise<void>((resolve) => {
      release = () => {
        composer.releaseMount(mount);
        resolve();
      };
    });
    const wait: PendingOpen = {
      path,
      prepared,
      epoch: this._port.epoch(),
      cancelled: false,
      cancel,
      abandoned,
      done: () => {
        this._pending.delete(wait);
        release();
      },
    };
    this._pending.add(wait);
    composer.ownMount(mount);
    return wait;
  }

  protected cancel(opens: readonly PendingOpen[]): void {
    for (const open of opens) {
      open.cancelled = true;
      open.cancel();
    }
  }

  protected abandon({ done, prepared }: PendingOpen): void {
    done();
    this.forget(prepared);
  }

  protected forget(prepared: readonly ShownLayout[]): void {
    const wanted = this.wantedKeys();
    const unwanted = prepared.filter(({ key }) => !wanted.has(key));
    const keys = new Set(unwanted.map(({ key }) => key));
    const dropped = unwanted
      .flatMap(({ key }) => this._mounted.get(key) ?? [])
      .find((showing) => showing.ahead && this._mounted.within(showing).every(({ key }) => keys.has(key)));
    if (dropped) {
      this.discard(dropped);
    }
    unwanted
      .filter(({ key }) => !this._mounted.has(key))
      .forEach(({ key }) => this._port.assets()?.releaseLayout(key));
  }

  protected wantedKeys(): Set<string> {
    const opening = [...this._pending].flatMap(({ path }) => this._tree.showings(path));
    return new Set([...opening, ...[...this._restoring].flatMap(({ prepared }) => prepared)].map(({ key }) => key));
  }

  protected aheadTops(): MountedLayout[] {
    return this._mounted.ahead().filter(({ parent }) => !parent?.ahead);
  }

  protected dropPassed(path: LayoutPath): void {
    const kept = new Set([...this._tree.keysOf(path), ...this.wantedKeys()]);
    this._mounted
      .ahead()
      .filter(({ key, path: at, parent }) => sameTop(at, path) && !kept.has(key) && (!parent?.ahead || kept.has(parent.key)))
      .forEach((showing) => this.discard(showing));
  }

  protected discard(showing: MountedLayout): void {
    this._mounts.leaveSlot(showing);
    this._mounted.delete(...this._mounted.within(showing));
    this._port.destroyElement(showing.element);
  }

  protected revealAhead(path: LayoutPath): MountedLayout[] {
    const ahead = this._mounts
      .drawn(path)
      .flatMap(({ key }) => this._mounted.get(key) ?? [])
      .filter((showing) => showing.ahead);
    const [top] = ahead;
    if (top) {
      this._port.updateElementUncounted(top.element, { style: { visibility: null } });
      ahead.forEach((showing) => {
        delete showing.ahead;
      });
      ahead
        .flatMap((showing) => this._mounted.children(showing))
        .filter((child) => child.ahead)
        .forEach(({ element }) => this._port.updateElementUncounted(element, { style: { visibility: "hidden" } }));
    }
    return ahead;
  }

  protected arrive(path: LayoutPath, routed: boolean, wait: PendingOpen | undefined, root?: ElementState): MountedLayout[] {
    const { bindings, elements } = this._stage;
    const edits = elements.screenEdits;
    try {
      const ahead = this.revealAhead(path);
      const added = this._mounts.missing(path).length > 0 ? bindings.withoutChanges(() => this._mounts.mount(path)) : [];
      const mounted = [...ahead, ...added];
      this._port.hideUnwritten(mounted[0]!.element);
      if (root) {
        this._port.updateElementUncounted(mounted[0]!.element, root);
      }
      mounted.forEach(({ name }) => this.notifyMounted(name));
      this._port.reveal();
      return mounted;
    } finally {
      wait?.done();
      if (routed) {
        elements.screenEdits = edits;
      }
    }
  }

  protected async enter(
    mounted: readonly MountedLayout[],
    { clauses, instant, routed, parts }: Required<Omit<LayoutMove, "awaitsFonts" | "byGame" | "clauses">> & Pick<LayoutMove, "clauses">,
  ): Promise<void> {
    const { timeline, composer, motions } = this._stage;
    const { element, key, path: opened } = mounted[0]!;
    const restored = Promise.all(this._port.restoreIn(element));
    const styled = this.movesByStyle("enter", mounted, clauses, instant);
    if (!instant) {
      timeline.arrivesInGroup([element]);
    }
    timeline.comesBack(this.placeOf(key), [element], styled);
    [...this._leaving].filter(({ path }) => pathStartsWith(path, opened)).forEach((layout) => this.gone(layout));
    const enter = routed ? [] : layoutAnimations(this._port.context(), "enter", clauses, instant, styled);
    const own = enter.length ? [{ element, animations: enter }] : [];
    const accompanying = instant ? [] : parts;
    if (!routed) {
      [element, ...accompanying.map((part) => part.element)].forEach((moving) => composer.holds.add(composer.composingBeat(), moving));
    }
    const effects = () => [...own, ...accompanying.filter((part) => this._port.live(part.element))];
    if (styled) {
      timeline.arrive([element]);
    }
    if ((own.length || accompanying.length) && !instant) {
      const beat = composer.composingBeat();
      if (beat) {
        let started = false;
        motions.own(beat, {
          phase: "arrive",
          together: true,
          start: () => {
            started = true;
            return timeline.animateElements(effects());
          },
          finish: () => {},
          settle: () => {
            if (!started) {
              return;
            }
            if (this._port.live(element)) {
              this._port.updateElement(element, { attributes: { [PRESENCE_ATTRIBUTE]: null } });
            }
            this.endParts(accompanying);
          },
        });
      } else {
        const entering = timeline.animateElements(effects());
        if (!styled && !composer.composing) {
          await entering;
        }
      }
    }
    await restored;
  }

  protected movesByStyle(
    direction: "enter" | "exit",
    showings: readonly MountedLayout[],
    clauses: LayoutClauses[] | undefined,
    instant: boolean,
  ): boolean {
    const { timeline } = this._stage;
    return (
      showings.some(({ name }) => layoutArrivesByStyle(direction, clauses, timeline.looksOf({ layout: name }))) &&
      !instant &&
      timeline.moving()
    );
  }

  protected async close(
    showing: MountedLayout,
    { clauses, instant = false, routed = false }: LayoutMove = {},
  ): Promise<void> {
    this.cancel([...this._pending].filter(({ path }) => pathStartsWith(path, showing.path)));
    if (!this.shown(showing)) {
      return;
    }
    const { timeline, styleImages, composer } = this._stage;
    const { path, element } = showing;
    const inside = this._mounted.within(showing);
    this._mounts.leaveSlot(showing);
    timeline.noteLeavingRoot(element);
    styleImages.forgetStyleImagePlaces();
    const travels = inside.flatMap(({ key }) => this._port.joinBeforeClose(key, instant) ?? []);
    const travel = travels.length > 1 ? Promise.all(travels) : travels[0];
    const { styled, effects, leaving } = this.departureOf(element, inside, { clauses, instant, routed });
    const assets = this._port.assets();
    const plays = effects.length > 0 && !instant;
    if (!travel && !styled && !plays && leaving.length === 0) {
      this._port.destroyElement(element);
      this._mounted.delete(...inside);
      inside.forEach(({ key }) => assets?.releaseLayout(key));
      return;
    }
    if (!routed) {
      composer.holds.add(composer.composingBeat(), element);
    }
    this._mounted.delete(...inside);
    const pins = inside.flatMap(({ name, key }) => assets?.retireLayout(name, key) ?? []);
    if (travel || styled || leaving.length > 0 || composer.composing || timeline.waitsForLeaving(element)) {
      timeline.retireLayout(element, { place: this.placeOf(showing.key), pins, styled, effects, inside: leaving, ...(travel ? { after: travel } : {}) });
      return;
    }
    const layout: LeavingLayout = { path, element, pins };
    this._leaving.add(layout);
    await Promise.race([timeline.animateElements(effects), new Promise<void>((resolve) => onceGone([layout], () => resolve()))]);
    this.gone(layout);
  }

  protected placeOf(key: string): StandingPlace {
    return { owner: this, key };
  }

  protected departureOf(
    element: Element,
    inside: readonly MountedLayout[],
    { clauses, instant = false, routed = false }: LayoutMove,
  ): { styled: boolean; effects: ElementEffect[]; leaving: Departure[] } {
    const { timeline } = this._stage;
    if (timeline.dropHeldBack([element])) {
      return { styled: false, effects: [], leaving: [] };
    }
    const leaving = instant ? [] : this.leavingWithin(element);
    const styled = this.movesByStyle("exit", inside, clauses, instant);
    const exit = routed ? [] : layoutAnimations(this._port.context(), "exit", clauses, instant, styled);
    if (animationsEnd(exit) === 0) {
      if (timeline.leavesAtOnce([element])) {
        return { styled: false, effects: [], leaving };
      }
      if (leaving.length > 0) {
        return { styled, effects: [], leaving };
      }
    }
    return { styled, effects: exit.length ? [{ element, animations: exit }] : [], leaving };
  }

  protected leavingWithin(element: Element): Departure[] {
    return [
      ...this._stage.timeline.layoutsLeavingWithin(element),
      ...[...this._leaving].filter((layout) => isWithin(layout.element, element)),
    ];
  }

  protected finishAtOnce(leaving: readonly LeavingLayout[], { instant }: LayoutMove): void {
    if (instant) {
      leaving.forEach((layout) => this.gone(layout));
    }
  }

  protected gone(leaving: LeavingLayout): void {
    if (!this._leaving.delete(leaving)) {
      return;
    }
    const { element, pins } = leaving;
    if (this._stage.elements.attached(element)) {
      this._port.destroyElement(element);
    }
    pins.forEach((pin) => this._port.assets()?.releaseRetiredLayout(pin));
    leaving.gone?.forEach((work) => work());
  }

  protected notifyMounted(name: string): void {
    const waiters = this._mountWaiters.get(name) ?? [];
    this._mountWaiters.delete(name);
    waiters.forEach((resolve) => resolve());
  }

  protected reportUnknownVerb(verb: never): void {
    const name = String(verb);
    if (!this._unknownVerbs.has(name)) {
      this._unknownVerbs.add(name);
      this._port.warn(
        `${code(name)} is not a layout command, so it was skipped; the layout commands are ${LAYOUT_VERBS.map(code).join(", ")}.`,
      );
    }
  }
}
