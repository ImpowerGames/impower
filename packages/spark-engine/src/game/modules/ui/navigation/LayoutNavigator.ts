import { LAYOUT_VERBS, LayoutVerb, isLayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { PRESENCE_ATTRIBUTE, templatesReadScope } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { AssetModule } from "../../assets/classes/AssetModule";
import type { Element } from "../classes/helpers/Element";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatMotions } from "../compose/BeatMotions";
import type { ElementEffect } from "../compose/Presence";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { VmBindingRuntime } from "../reactive/VmBindingRuntime";
import type { OpenLayout } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";
import {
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
import { leafOf, pathStartsWith, samePath, topOf, type LayoutPath } from "./layoutPaths";
import { MANAGED_LAYOUTS, type LayoutTree, type ShownLayout } from "./layoutTree";
import type { MountedLayout, MountedLayouts } from "./MountedLayouts";
import { askedPath, nextOpenLayouts, openKeys, tradesScreen } from "./openLayouts";

type NavigatorContext = AnimationContext & { readonly system: { previewing?: unknown; simulating?: unknown } };

export interface LayoutNavigatorPort {
  context(): NavigatorContext;
  sparkle(): SparkProgram["sparkle"];
  assets(): Pick<AssetModule, "prepareLayout" | "releaseLayout" | "releaseRetiredLayout" | "retireLayout"> | undefined;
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
  parts?: ElementEffect[];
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

interface FrameHold {
  frame: string;
  epoch: number;
}

interface LeavingLayout {
  path: LayoutPath;
  element: Element;
  frame: MountedLayout | undefined;
  pins: readonly string[];
}

interface LayoutStep {
  e: LayoutInstruction;
  path: LayoutPath | undefined;
  skipped?: LayoutPath[];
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

  protected readonly _frameHolds = new Set<FrameHold>();

  protected readonly _leaving = new Set<LeavingLayout>();

  protected readonly _mountWaiters = new Map<string, Array<() => void>>();

  protected readonly _work = new Set<Promise<void>>();

  protected readonly _unknownVerbs = new Set<string>();

  protected _resets = 0;

  constructor(
    protected readonly _mounted: MountedLayouts,
    protected readonly _mounts: LayoutMounts,
    protected readonly _tree: LayoutTree,
    protected readonly _stage: {
      bindings: Pick<VmBindingRuntime, "withoutChanges">;
      composer: Pick<BeatComposer, "composing" | "composingBeat" | "ownMount" | "releaseMount">;
      motions: Pick<BeatMotions, "own">;
      timeline: Pick<
        PresenceTimeline,
        "animateElements" | "arrive" | "isLeavingRoot" | "looksOf" | "moving" | "noteLeavingRoot" | "retireLayout"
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
    if (which === "all") {
      this._resets += 1;
    }
    [...this._frameHolds].filter(past).forEach((hold) => this._frameHolds.delete(hold));
    const forgotten = [...this._pending].filter(past);
    this.cancel(forgotten);
    forgotten.forEach(({ done }) => done());
    const restoring = [...this._restoring].filter(past);
    restoring.forEach(({ drop }) => drop());
    this._leaving.forEach((leaving) => this.gone(leaving));
    this.aheadTops().forEach((showing) => this.discard(showing));
    [...forgotten, ...restoring].forEach(({ prepared }) => this.forget(prepared));
    this.releaseIdleFrames();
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
      if (!path || !this._mounts.missing(path).some(({ name, frame }) => !frame && templatesReadScope(sparkle, name))) {
        continue;
      }
      const mounted = this._stage.bindings.withoutChanges(() => this._mounts.mount(path));
      const layouts = mounted.filter(({ frame }) => !frame);
      this._port.hideUnwritten(layouts[0]!.element);
      const [top] = mounted;
      if (!top!.parent?.ahead) {
        this._port.updateElement(top!.element, { style: { visibility: "hidden" } });
      }
      mounted.forEach((showing) => {
        showing.ahead = true;
      });
      layouts.forEach((showing) => this._port.scopesMounted(showing.key));
    }
  }

  async openLayout(name: string, move: LayoutMove = {}): Promise<void> {
    const asked = this._tree.placeOf(name);
    if (!this.showsPath(asked)) {
      await this.open(this._tree.withDefaults(asked), move);
    }
  }

  async open(path: LayoutPath, { clauses, instant = false, routed = false, parts = [] }: LayoutMove = {}): Promise<void> {
    const leaf = leafOf(path);
    if (!this._port.reactive()) {
      this._tree.showings(path).filter(({ frame }) => !frame).forEach(({ name }) => this._port.toggle(name, true));
      return;
    }
    const { system } = this._port.context();
    if (leaf === "loading" && (system.previewing || system.simulating)) {
      return;
    }
    const arriving = this.arriving(path);
    if (arriving.length === 0) {
      return;
    }
    const fonts = this.prepare(arriving);
    const place = this.standing(path);
    const wait = fonts && this.beginWait(path, arriving);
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
        const opening = this.open(stands, { clauses, instant, routed, parts });
        this.abandon(wait);
        await opening;
        return;
      }
    }
    const mounted = this.arrive(path, routed, wait);
    await this.enter(mounted, { clauses, instant, routed, parts });
  }

  async closeLayout(name: string, move: LayoutMove = {}): Promise<void> {
    if (!this._port.reactive()) {
      this._port.toggle(name, false);
      return;
    }
    this.cancel([...this._pending].filter(({ path }) => this._tree.unitName(path) === name));
    this.finishAtOnce(this.leavingNamed(name), move);
    await Promise.all(this.unitsNamed(name).map((showing) => this.close(showing, move)));
  }

  async closeShowings(keys: readonly string[], move: LayoutMove = {}): Promise<void> {
    this.cancel([...this._pending].filter(({ path }) => this._tree.keysOf(path).some((key) => keys.includes(key))));
    this.finishAtOnce([...this._leaving].filter(({ path }) => keys.includes(this._tree.keyOf(path))), move);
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
      this.holdingFrames(paths.flatMap((path) => this.frameIn(path)), () =>
        Promise.all(paths.map((path) => this.open(path, { instant: true, routed: true }))),
      ).then(() => undefined),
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
    const past = this.untilPast();
    const segments: LayoutStep[][] = [[]];
    for (const step of steps) {
      if (opensInside(step.e) && !step.e.auto) {
        segments.push([step], []);
      } else {
        segments[segments.length - 1]!.push(step);
      }
    }
    for (const segment of segments) {
      if (past()) {
        return;
      }
      const [first] = segment;
      if (first && opensInside(first.e) && !first.e.auto) {
        await this.take(first, instant);
      } else if (first) {
        await this.takeTogether(segment, instant, past);
      }
    }
  }

  protected async takeTogether(steps: readonly LayoutStep[], instant: boolean, past: () => boolean): Promise<void> {
    const byLayout = new Map<string, LayoutStep[]>();
    for (const step of steps) {
      const key = step.e.name ?? "";
      byLayout.set(key, [...(byLayout.get(key) ?? []), step]);
    }
    const opened = new Set(
      steps.flatMap(({ e, path }) => (e.control === LayoutVerb.open && path ? this.frameIn(path) : [])),
    );
    await this.holdingFrames([...opened], () =>
      Promise.all(
        [...byLayout.values()].map(async (group) => {
          for (const step of group) {
            if (past()) {
              return;
            }
            await this.take(step, instant);
          }
        }),
      ),
    );
  }

  protected untilPast(): () => boolean {
    const epoch = this._port.epoch();
    const resets = this._resets;
    return () => this._resets !== resets || this._port.superseded(epoch);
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

  protected takeOwn({ e, path, skipped }: LayoutStep, instant: boolean): Promise<void> {
    const step = { e, path: path && this.standing(path), ...(skipped ? { skipped } : {}) };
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
    return this._tree.isScreen(e.name) ? this.closeScreen(e.name, move) : this.closeLayout(e.name, move);
  }

  protected openInside(step: LayoutStep, move: LayoutMove): Promise<void> {
    const { e, path } = step;
    const inside = opensInside(e);
    if (!this._port.reactive()) {
      return this.open(path ?? [openedName(e)], move);
    }
    const { closing, pending, leaving } = this.replacedBy(step);
    this.finishAtOnce(leaving, move);
    step.skipped?.forEach((skipped) => this.forget(this._mounts.drawn(skipped).filter(({ key }) => !path || !this._tree.keysOf(path).includes(key))));
    if (path && !inside && closing.length === 0 && pending.length === 0) {
      return this.open(path, move);
    }
    return this.holdingFrames(path && inside ? this.frameIn(path) : [], async () => {
      this.cancel(pending);
      await Promise.all([
        ...closing.map((showing) => this.close(showing, move)),
        ...(path ? [this.open(path, move)] : []),
      ]);
    });
  }

  protected async closeScreen(screen: string, move: LayoutMove): Promise<void> {
    const { closing, pending, leaving } = this.inFrameOf(screen);
    this.finishAtOnce(leaving, move);
    this.cancel(pending);
    await Promise.all(closing.map((showing) => this.close(showing, move)));
  }

  protected stepsOf(instructions: readonly LayoutInstruction[]): LayoutStep[] {
    let open = this._port.open();
    const steps = instructions.map((e): LayoutStep => {
      open = nextOpenLayouts(open, e, this._tree);
      if (e.control !== LayoutVerb.open) {
        return { e, path: undefined };
      }
      const asked = askedPath(e, this._tree);
      const shows = asked && open?.find(({ path }) => this._tree.leadsTo(asked, path));
      const alone = !asked && !opensInside(e) && this._tree.isLayout(e.name) ? this._tree.placeOf(e.name) : undefined;
      return { e, path: shows?.path ?? alone };
    });
    return this.turnedAsTheyOpen(steps);
  }

  protected turnedAsTheyOpen(steps: readonly LayoutStep[]): LayoutStep[] {
    const kept: LayoutStep[] = [];
    for (const step of steps) {
      const { e, path } = step;
      const moves = (other: LayoutStep) => path !== undefined && this.movesUnit(other, path);
      const last = e.auto && opensInside(e) ? kept.findLastIndex(moves) : -1;
      const opening = kept[last];
      const shown = path && this.showsPath(this._tree.unitOf(path)) && !kept.slice(0, last).some((other) => !other.path && moves(other));
      if (path && opening?.path && (!shown || opensInside(opening.e))) {
        kept[last] = { ...opening, path, skipped: [...(opening.skipped ?? []), opening.path] };
      } else {
        kept.push(step);
      }
    }
    return kept;
  }

  protected movesUnit({ e, path: to }: LayoutStep, path: LayoutPath): boolean {
    return to
      ? this._tree.sameUnit(to, path)
      : e.control === LayoutVerb.close && (e.name === this._tree.unitName(path) || (this._tree.inFrame(path) && e.name === topOf(path)));
  }

  protected unitsNamed(name: string): MountedLayout[] {
    return this._mounted.named(name).filter((showing) => samePath(this._tree.unitOf(showing.path), showing.path));
  }

  protected leavingNamed(name: string): LeavingLayout[] {
    return [...this._leaving].filter(({ path }) => leafOf(path) === name && samePath(this._tree.unitOf(path), path));
  }

  protected inFrameOf(screen: string, stays: (path: LayoutPath) => boolean = () => false): Departures {
    const inside = (path: LayoutPath) => this._tree.inFrame(path) && topOf(path) === screen && !stays(path);
    return {
      closing: [...this._mounted.values()].filter(
        (showing) => showing.path.length === 2 && inside(showing.path) && this.shown(showing),
      ),
      pending: [...this._pending].filter(({ path }) => inside(path)),
      leaving: [...this._leaving].filter(({ path }) => inside(path)),
    };
  }

  protected replacedBy({ e, path }: LayoutStep): Departures {
    const stays = (at: LayoutPath) =>
      MANAGED_LAYOUTS.has(leafOf(at)) || Boolean(path && this._tree.sameUnit(at, path));
    const framed = tradesScreen(e, this._tree) ? this.inFrameOf(e.name, stays) : undefined;
    if (!path) {
      return framed ?? { closing: [], pending: [], leaving: [] };
    }
    const keys = new Set(this._tree.keysOf(path));
    const turned = [...this._mounted.values()].filter(
      (showing) =>
        !keys.has(showing.key) && showing.parent && !showing.parent.frame && keys.has(showing.parent.key) && this.shown(showing),
    );
    const passed = [...this._pending].filter(
      (open) => this._tree.sameUnit(open.path, path) && !pathStartsWith(open.path, path) && !pathStartsWith(path, open.path),
    );
    const leaving = [...this._leaving].filter(({ path: at }) => {
      const [around, left] = this._tree.showings(at).slice(-2);
      return left && !keys.has(left.key) && keys.has(around!.key);
    });
    return {
      closing: [...(framed?.closing ?? []), ...turned],
      pending: [...(framed?.pending ?? []), ...passed],
      leaving: [...(framed?.leaving ?? []), ...leaving],
    };
  }

  protected departingLayouts(step: LayoutStep): { closing: MountedLayout[]; changes: boolean } {
    const { e, path } = step;
    const changed = ({ closing, pending }: Omit<Departures, "leaving">) => closing.length > 0 || pending.some(({ cancelled }) => !cancelled);
    if (e.control === LayoutVerb.close) {
      const leaving = this._tree.isScreen(e.name)
        ? this.inFrameOf(e.name)
        : {
            closing: this.unitsNamed(e.name).filter((showing) => this.shown(showing)),
            pending: [...this._pending].filter((open) => this._tree.unitName(open.path) === e.name),
          };
      return { closing: leaving.closing, changes: changed(leaving) };
    }
    const replaced = this.replacedBy(step);
    return { closing: replaced.closing, changes: !opensInside(e) || changed(replaced) || !this.showsPath(path) };
  }

  protected standing(path: LayoutPath): LayoutPath {
    return this._tree.standing(path) ?? path;
  }

  protected arriving(path: LayoutPath): ShownLayout[] {
    return this._mounts.drawn(path).filter(({ key }) => !this.shown(this._mounted.get(key)));
  }

  protected showsPath(path: LayoutPath | undefined): boolean {
    return path !== undefined && this.shown(this._mounted.get(this._tree.keyOf(path)));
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
      [...this._mounted.frames(), ...this._mounted.values()].filter(({ hosts }) => hosts).map(({ element }) => element),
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
    const playing = timeline.animateElements(effects);
    const beat = composer.composingBeat();
    if (beat) {
      motions.own(beat, { phase: "arrive", start: () => playing, finish: () => {}, settle: () => {} });
    }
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
    const fonts = showings.flatMap(({ name, key, frame }) => (frame ? [] : (assets?.prepareLayout(name, key) ?? [])));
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
      .filter(({ key, frame }) => !frame && !this._mounted.has(key))
      .forEach(({ key }) => this._port.assets()?.releaseLayout(key));
    this.releaseIdleFrames();
  }

  protected wantedKeys(): Set<string> {
    const opening = [...this._pending].flatMap(({ path }) => this._tree.showings(path));
    return new Set([...opening, ...[...this._restoring].flatMap(({ prepared }) => prepared)].map(({ key }) => key));
  }

  protected aheadTops(): MountedLayout[] {
    return this._mounted.ahead().filter(({ parent }) => !parent?.ahead);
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

  protected arrive(path: LayoutPath, routed: boolean, wait: PendingOpen | undefined): MountedLayout[] {
    const { bindings, elements } = this._stage;
    const edits = elements.screenEdits;
    try {
      const ahead = this.revealAhead(path);
      const added = this._mounts.missing(path).length > 0 ? bindings.withoutChanges(() => this._mounts.mount(path)) : [];
      const mounted = [...ahead, ...added];
      const layouts = mounted.filter(({ frame }) => !frame);
      this._port.hideUnwritten(layouts[0]!.element);
      layouts.forEach(({ name }) => this.notifyMounted(name));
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
    { clauses, instant, routed, parts }: Required<Omit<LayoutMove, "clauses">> & Pick<LayoutMove, "clauses">,
  ): Promise<void> {
    const { timeline, composer, motions } = this._stage;
    const arriving = mounted[0]!.element;
    const layouts = mounted.filter(({ frame }) => !frame);
    const { element } = layouts[0]!;
    const restored = Promise.all(this._port.restoreIn(arriving));
    const styled = this.movesByStyle("enter", layouts, clauses, instant);
    const enter = routed ? [] : layoutAnimations(this._port.context(), "enter", clauses, instant, styled);
    const own = enter.length ? [{ element, animations: enter }] : [];
    const accompanying = instant ? [] : parts;
    const effects = () => [...own, ...accompanying.filter((part) => this._port.live(part.element))];
    if (styled) {
      timeline.arrive([arriving]);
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
            if (started) {
              this._port.updateElement(element, { attributes: { [PRESENCE_ATTRIBUTE]: null } });
            }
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
    this.cancel([...this._pending].filter(({ path }) => this._tree.leadsTo(showing.path, path)));
    if (!this.shown(showing)) {
      return;
    }
    const { timeline, styleImages, composer } = this._stage;
    const inside = this._mounted.within(showing);
    const frame = showing.parent?.frame ? showing.parent : undefined;
    const leaving = frame && !this.held(frame, showing) ? frame : undefined;
    if (leaving) {
      this._mounted.delete(leaving);
    } else {
      this._mounts.leaveSlot(showing);
    }
    const element = leaving?.element ?? showing.element;
    timeline.noteLeavingRoot(element);
    styleImages.forgetStyleImagePlaces();
    const travels = inside.flatMap(({ key }) => this._port.joinBeforeClose(key, instant) ?? []);
    const travel = travels.length > 1 ? Promise.all(travels) : travels[0];
    const styled = this.movesByStyle("exit", inside, clauses, instant);
    const exit = routed ? [] : layoutAnimations(this._port.context(), "exit", clauses, instant, styled);
    const effects = exit.length ? [{ element, animations: exit }] : [];
    const assets = this._port.assets();
    const plays = effects.length > 0 && !instant;
    if (!travel && !styled && !plays) {
      this._port.destroyElement(element);
      this._mounted.delete(...inside);
      inside.forEach(({ key }) => assets?.releaseLayout(key));
      this.releaseIdleFrames();
      return;
    }
    this._mounted.delete(...inside);
    const pins = inside.flatMap(({ name, key }) => assets?.retireLayout(name, key) ?? []);
    if (travel || styled || composer.composing) {
      timeline.retireLayout(element, { pins, styled, effects, ...(travel ? { after: travel } : {}) });
      return;
    }
    const layout: LeavingLayout = { path: showing.path, element, frame: leaving ? undefined : frame, pins };
    this._leaving.add(layout);
    await timeline.animateElements(effects);
    this.gone(layout);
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
    this.releaseIdleFrames();
  }

  protected notifyMounted(name: string): void {
    const waiters = this._mountWaiters.get(name) ?? [];
    this._mountWaiters.delete(name);
    waiters.forEach((resolve) => resolve());
  }

  protected frameIn(path: LayoutPath): string[] {
    return this._tree.inFrame(path) ? [topOf(path)] : [];
  }

  protected held(frame: MountedLayout, except?: MountedLayout): boolean {
    return (
      [...this._frameHolds].some((hold) => hold.frame === frame.name) ||
      [...this._leaving].some((leaving) => leaving.frame === frame) ||
      this._mounted.children(frame).some((showing) => showing !== except) ||
      [...this._pending].some(
        ({ path }) => this.frameIn(path).includes(frame.name) && !(except && this._tree.sameUnit(path, except.path)),
      )
    );
  }

  protected releaseIdleFrames(): void {
    for (const frame of this._mounted.frames().filter((it) => !this.held(it))) {
      this._mounted.delete(frame);
      this._port.destroyElement(frame.element);
    }
  }

  protected async holdingFrames<T>(frames: readonly string[], work: () => Promise<T>): Promise<T> {
    const epoch = this._port.epoch();
    const holds = frames.map((frame): FrameHold => ({ frame, epoch }));
    holds.forEach((hold) => this._frameHolds.add(hold));
    try {
      return await work();
    } finally {
      holds.forEach((hold) => this._frameHolds.delete(hold));
      this.releaseIdleFrames();
    }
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
