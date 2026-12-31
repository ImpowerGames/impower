import {
  PRESENCE_ATTRIBUTE,
  PRESENCE_WAITING,
  type Presence,
} from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { cancelOutranked, continueLook, noteMoved, type LeavingLook, type MovedStyles } from "../utils/continueLook";
import { tickAround } from "../utils/tickWithPage";
import type AnimationHold from "./AnimationHold";

type Animated = Element & {
  getAnimations?: (options?: { subtree?: boolean }) => Animation[];
};

interface Arrival {
  start: (plays: boolean) => void;
  started: Promise<boolean>;
}

interface Motion {
  animations: Animation[];
  end: () => void;
}

const styleDriven = (animation: Animation) =>
  "transitionProperty" in animation || "animationName" in animation;

export const finite = (animation: Animation): boolean =>
  Number.isFinite(Number(animation.effect?.getComputedTiming?.().endTime));

const playStates = (animations: Animation[]) =>
  new Map(animations.map((animation) => [animation, animation.playState] as const));

const carriedAnimations = new WeakSet<Animation>();

export const drivenByStyle = (animation: Animation): boolean =>
  styleDriven(animation) || carriedAnimations.has(animation);

const carry = (
  animation: Animation,
  time: CSSNumberish | null,
): Animation[] => {
  const effect = animation.effect as KeyframeEffect | null;
  const target = effect?.target;
  if (!effect || !target || typeof target.animate !== "function") {
    return [];
  }
  const keyframes = effect
    .getKeyframes()
    .map(({ computedOffset: _, ...keyframe }) => keyframe);
  const carried = target.animate(keyframes as Keyframe[], {
    ...effect.getTiming(),
    ...(effect.pseudoElement ? { pseudoElement: effect.pseudoElement } : {}),
  } as KeyframeAnimationOptions);
  carried.currentTime = time ?? 0;
  carriedAnimations.add(carried);
  return [carried];
};

const startFrom = (animation: Animation, element: Element, opacity: string): void => {
  const effect = animation.effect as KeyframeEffect | null;
  if (!("animationName" in animation) || effect?.target !== element || effect.pseudoElement) {
    return;
  }
  const [first, ...rest] = effect.getKeyframes();
  if (first?.["opacity"] != null) {
    effect.setKeyframes([{ ...first, opacity }, ...rest] as Keyframe[]);
  }
};

const fadedLook = ({ old, held, own }: LeavingLook, element: Element, opacity: string): LeavingLook => ({
  old,
  held: (el, name) => (el === element && name === "opacity" ? opacity : held(el, name)),
  own: [...new Set([...own, "opacity"])],
});

export interface PresenceTurns {
  before(element: HTMLElement, arrival?: number): void;
  after(element: HTMLElement, arrival?: number): Promise<unknown> | undefined;
}

export default class PresencePlayer {
  protected _motions = new Map<Element, Motion>();

  protected _followed = new Map<Element, Set<Animation>>();

  protected _before = new WeakMap<Element, Map<Animation, AnimationPlayState>>();

  protected _carried = new Map<Element, Animation[]>();

  protected _plays = new WeakMap<Element, object>();

  protected _arrivals = new Map<Element, Map<number, Arrival>>();

  protected _arriving = new Set<Promise<void>>();

  protected _begun = new WeakMap<Element, Map<number, Promise<void>>>();

  protected readonly _leftUnseen = new WeakSet<Element>();

  protected readonly _moved: MovedStyles = new WeakMap();

  protected readonly _faded = new WeakMap<Element, { opacity: string; at: CSSNumberish | null | undefined }>();

  constructor(
    protected hold: AnimationHold,
    protected appeared: (element: HTMLElement) => void = () => {},
    protected turns?: PresenceTurns,
    protected changing: () => readonly Element[] = () => [],
    protected turnsFrom: (element: HTMLElement) => LeavingLook | undefined = () => undefined,
  ) {}

  protected animations(element: Element): Animation[] {
    const animated = element as Animated;
    return typeof animated.getAnimations === "function"
      ? animated.getAnimations({ subtree: true }).filter(styleDriven)
      : [];
  }

  noteFaded(element: Element, opacity: string): void {
    this._faded.set(element, { opacity, at: element.ownerDocument.timeline?.currentTime });
  }

  protected fadedTo(element: Element): string | undefined {
    const faded = this._faded.get(element);
    this._faded.delete(element);
    return faded && faded.at === element.ownerDocument.timeline?.currentTime ? faded.opacity : undefined;
  }

  async play(
    element: HTMLElement,
    presence: Exclude<Presence, "initial">,
    returns = false,
    arrival?: number,
    continues?: LeavingLook,
  ): Promise<void> {
    if (presence === "hide") {
      this.dropArrivals(element);
      if (element.getAttribute(PRESENCE_ATTRIBUTE) === PRESENCE_WAITING) {
        return;
      }
    }
    const mark = element.getAttribute(PRESENCE_ATTRIBUTE);
    const faded = returns ? this.fadedTo(element) : undefined;
    if (returns && mark === PRESENCE_WAITING) {
      this.dropArrivals(element);
      this.markInitial(element);
      return this.play(element, presence);
    }
    if (presence === "show" && mark !== "initial" && !(returns && (mark === "hide" || faded !== undefined))) {
      return;
    }
    this.end(element);
    const turn = {};
    this._plays.set(element, turn);
    const opacity = faded ?? element.ownerDocument.defaultView?.getComputedStyle(element).opacity;
    const current = this.animations(element);
    const before =
      (presence === "show" ? this._before.get(element) : undefined) ??
      playStates(current);
    this._before.delete(element);
    const initial = new Map(
      current
        .filter((animation) => !before.has(animation) && "animationName" in animation)
        .map((animation) => [animation, animation.currentTime] as const),
    );
    if (presence === "show") {
      this.turns?.before(element, arrival);
    }
    element.setAttribute(PRESENCE_ATTRIBUTE, presence);
    if (continues) {
      continueLook(faded === undefined ? continues : fadedLook(continues, element, faded), element, this._moved, before);
    }
    if (returns) {
      cancelOutranked(element, before);
    }
    const after = this.animations(element);
    if (presence === "hide") {
      noteMoved(this._moved, after);
    }
    if (returns && opacity) {
      after.filter((animation) => !before.has(animation)).forEach((animation) => startFrom(animation, element, opacity));
    }
    if (presence === "show") {
      this.appeared(element);
    }
    const turned = this.turns?.after(element, arrival);
    const carried = [...initial]
      .filter(([animation]) => !after.includes(animation))
      .flatMap(([animation, time]) => carry(animation, time));
    if (carried.length > 0) {
      this._carried.set(element, carried);
    }
    const resumed = (animation: Animation) =>
      before.has(animation) &&
      before.get(animation) !== "running" &&
      animation.playState === "running";
    const started = [
      ...after.filter((animation) => !before.has(animation) || resumed(animation)),
      ...carried,
    ];
    const timed = started.filter(finite);
    const held = started.map((animation) =>
      this.hold.add(animation).catch(() => undefined),
    );
    tickAround([...(turned ? [element] : []), ...this.changing()]);
    if (timed.length > 0) {
      let motion!: Motion;
      await new Promise<void>((resolve) => {
        motion = { animations: timed, end: resolve };
        this._motions.set(element, motion);
        void Promise.all(
          held.filter((_, i) => timed.includes(started[i]!)),
        ).then(() => resolve());
      });
      if (this._motions.get(element) === motion) {
        this._motions.delete(element);
      }
    }
    if (this._plays.get(element) === turn) {
      this._plays.delete(element);
      if (
        presence === "show" &&
        element.getAttribute(PRESENCE_ATTRIBUTE) === "show"
      ) {
        element.removeAttribute(PRESENCE_ATTRIBUTE);
      }
    }
    this.release(element, carried);
    await turned;
  }

  get arriving(): boolean {
    return this._arriving.size > 0;
  }

  arrive(element: Element, id: number): Promise<boolean> {
    const begun = this._begun.get(element);
    const played = begun?.get(id);
    if (played) {
      begun!.delete(id);
      return played.then(() => true);
    }
    const arrivals = this._arrivals.get(element) ?? new Map<number, Arrival>();
    let arrival = arrivals.get(id);
    if (!arrival) {
      let start!: Arrival["start"];
      const started = new Promise<boolean>((resolve) => {
        start = resolve;
      });
      arrival = { start, started };
      this._arrivals.set(element, arrivals.set(id, arrival));
    }
    return arrival.started;
  }

  dropArrivals(element: Element): void {
    const arrivals = this._arrivals.get(element);
    this._arrivals.delete(element);
    this._leftUnseen.delete(element);
    for (const { start } of arrivals?.values() ?? []) {
      start(false);
    }
  }

  awaits(element: Element): boolean {
    return this._arrivals.has(element);
  }

  leftUnseen(element: Element): boolean {
    return this._leftUnseen.has(element);
  }

  waitUnseen(element: Element): void {
    this._leftUnseen.add(element);
    const settle = this.enterInitial([element]);
    element.setAttribute(PRESENCE_ATTRIBUTE, PRESENCE_WAITING);
    settle();
    this._before.delete(element);
  }

  protected markInitial(element: Element): void {
    this._leftUnseen.delete(element);
    const settle = this.enterInitial([element]);
    element.setAttribute(PRESENCE_ATTRIBUTE, "initial");
    settle();
  }

  arrival(element: HTMLElement, id: number | undefined, hidden: boolean): ((faded?: string) => Promise<void>) | undefined {
    const arrivals = this._arrivals.get(element);
    const arrival = id == null ? undefined : arrivals?.get(id);
    if (!arrival) {
      return undefined;
    }
    arrivals!.delete(id!);
    if (arrivals!.size === 0) {
      this._arrivals.delete(element);
    }
    const mark = element.getAttribute(PRESENCE_ATTRIBUTE);
    if (!hidden && mark !== PRESENCE_WAITING && mark !== "hide") {
      arrival.start(false);
      return undefined;
    }
    return (faded) => {
      const turns = mark === "hide" || faded !== undefined;
      const from = turns ? this.turnsFrom(element) : undefined;
      if (faded !== undefined) {
        this.noteFaded(element, faded);
      }
      if (!turns) {
        this.markInitial(element);
      }
      const played: Promise<void> = this.play(element, "show", turns, id, from).then(() => void this._arriving.delete(played));
      this._arriving.add(played);
      this._begun.set(element, (this._begun.get(element) ?? new Map<number, Promise<void>>()).set(id!, played));
      arrival.start(true);
      return played;
    };
  }

  protected release(
    element: Element,
    carried = this._carried.get(element),
  ): void {
    if (this._carried.get(element) === carried) {
      this._carried.delete(element);
    }
    for (const animation of carried ?? []) {
      animation.cancel();
    }
  }

  end(element: Element): void {
    const motion = this._motions.get(element);
    if (motion) {
      this._motions.delete(element);
      motion.end();
    }
    this.release(element);
  }

  endWithin(root: Element): void {
    for (const element of [
      ...this._motions.keys(),
      ...this._followed.keys(),
      ...this._carried.keys(),
      ...this._arrivals.keys(),
    ]) {
      if (root === element || root.contains(element)) {
        this._followed.delete(element);
        this.dropArrivals(element);
        this.end(element);
      }
    }
  }

  endAll(): void {
    this._followed.clear();
    for (const element of [...this._motions.keys(), ...this._carried.keys(), ...this._arrivals.keys()]) {
      this.dropArrivals(element);
      this.end(element);
    }
  }

  follow(element: Element, animations: Animation[]): void {
    const timed = animations.filter(finite);
    if (timed.length === 0) {
      return;
    }
    const followed = this._followed.get(element) ?? new Set<Animation>();
    this._followed.set(element, followed);
    for (const animation of timed) {
      followed.add(animation);
      const drop = () => {
        followed.delete(animation);
        if (followed.size === 0 && this._followed.get(element) === followed) {
          this._followed.delete(element);
        }
      };
      void animation.finished.then(drop, drop);
    }
  }

  settleFollowed(element: Element): void {
    const followed = this._followed.get(element) ?? [];
    this._followed.delete(element);
    for (const animation of followed) {
      this.hold.finish(animation);
    }
  }

  settle(element: Element): void {
    for (const animation of this._motions.get(element)?.animations ?? []) {
      this.hold.finish(animation);
    }
    this.settleFollowed(element);
    this.end(element);
  }

  settleAll(): void {
    for (const element of new Set([...this._motions.keys(), ...this._followed.keys()])) {
      this.settle(element);
    }
  }

  enterInitial(elements: readonly Element[]): () => void {
    const befores = elements.map(
      (element) => [element, playStates(this.animations(element))] as const,
    );
    for (const [element, before] of befores) {
      this._before.set(element, before);
      this.end(element);
    }
    return () => {
      for (const [element, before] of befores) {
        for (const animation of this.animations(element)) {
          if (!before.has(animation) && "transitionProperty" in animation) {
            animation.finish();
          }
        }
      }
    };
  }

  change(element: Element, presence: string | null): () => void {
    this._before.delete(element);
    this.dropArrivals(element);
    if (presence === "initial") {
      return this.enterInitial([element]);
    }
    if (presence != null && presence !== PRESENCE_WAITING) {
      this.end(element);
      return () => {};
    }
    this.settle(element);
    const before = new Set(this.animations(element));
    return () => {
      for (const animation of this.animations(element)) {
        if (!before.has(animation) && finite(animation)) {
          this.hold.finish(animation);
        }
      }
    };
  }
}
