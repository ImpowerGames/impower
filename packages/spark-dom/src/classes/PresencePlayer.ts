import {
  PRESENCE_ATTRIBUTE,
  type Presence,
} from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import type AnimationHold from "./AnimationHold";

const LOOKS =
  /^(?:opacity|fill-opacity|stroke-opacity|stop-opacity|flood-opacity|(?:[a-z]+-)*color|fill|stroke|filter|backdrop-filter|box-shadow|text-shadow|mix-blend-mode|pointer-events|cursor|z-index|user-select|touch-action|will-change|isolation)$/;

const KEYFRAME_TIMING = new Set(["offset", "computedOffset", "easing", "composite"]);

const movesProperty = (name: string, values: unknown[]) =>
  name === "visibility"
    ? values.some((value) => String(value).trim() === "collapse")
    : !LOOKS.test(name);

type Animated = Element & {
  getAnimations?: (options?: { subtree?: boolean }) => Animation[];
};

interface Motion {
  animations: Animation[];
  end: () => void;
}

const styleDriven = (animation: Animation) =>
  "transitionProperty" in animation || "animationName" in animation;

const finite = (animation: Animation) =>
  Number.isFinite(Number(animation.effect?.getComputedTiming?.().endTime));

const cssName = (key: string) =>
  key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export const moves = (animation: Animation): boolean => {
  const keyframes: Record<string, unknown>[] =
    (animation.effect as KeyframeEffect | null)?.getKeyframes?.() ?? [];
  if ("transitionProperty" in animation) {
    const name = String((animation as CSSTransition).transitionProperty);
    return movesProperty(name, keyframes.map((keyframe) => keyframe[name]));
  }
  const keys = [...new Set(keyframes.flatMap((keyframe) => Object.keys(keyframe)))].filter(
    (key) => !KEYFRAME_TIMING.has(key),
  );
  if (keys.length === 0) {
    return true;
  }
  const effect = animation.effect as (KeyframeEffect & { iterationComposite?: string }) | null;
  const additive = composites(effect?.composite) || effect?.iterationComposite === "accumulate";
  return keys.some(
    (key) =>
      changes(keyframes, key, additive) &&
      movesProperty(key.startsWith("--") ? key : cssName(key), keyframes.map((keyframe) => keyframe[key])),
  );
};

const composites = (composite: unknown) => composite === "add" || composite === "accumulate";

const offsetOf = (keyframe: Record<string, unknown>, index: number, count: number) =>
  Number(keyframe["computedOffset"] ?? keyframe["offset"] ?? (count > 1 ? index / (count - 1) : 0));

const sameValue = (key: string, a: unknown, b: unknown): boolean => {
  const first = String(a).trim();
  const second = String(b).trim();
  if (first === second) {
    return true;
  }
  const Matrix = (globalThis as { DOMMatrixReadOnly?: new (value: string) => { toString(): string } }).DOMMatrixReadOnly;
  if (key === "transform" && Matrix) {
    try {
      return new Matrix(first).toString() === new Matrix(second).toString();
    } catch {
      return false;
    }
  }
  return false;
};

const changes = (keyframes: Record<string, unknown>[], key: string, additive: boolean): boolean => {
  if (additive) {
    return true;
  }
  const present = keyframes.filter((keyframe) => key in keyframe);
  const offsets = keyframes.flatMap((keyframe, index) => (key in keyframe ? [offsetOf(keyframe, index, keyframes.length)] : []));
  if (present.length < 2 || !offsets.includes(0) || !offsets.includes(1)) {
    return true;
  }
  if (present.some((keyframe) => composites(keyframe["composite"]))) {
    return true;
  }
  return present.some((keyframe) => !sameValue(key, keyframe[key], present[0]![key]));
};

export const endMove = (animation: Animation): void => {
  if (finite(animation)) {
    if (animation.playbackRate === 0) {
      animation.playbackRate = 1;
    }
    animation.finish();
    return;
  }
  const delay = Number((animation.effect as KeyframeEffect | null)?.getTiming?.().delay ?? 0);
  animation.currentTime = Number.isFinite(delay) && delay > 0 ? delay : 0;
  animation.playbackRate = 0;
};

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
  return [carried];
};

export default class PresencePlayer {
  protected _motions = new Map<Element, Motion>();

  protected _before = new WeakMap<Element, Set<Animation>>();

  protected _carried = new Map<Element, Animation[]>();

  protected _plays = new WeakMap<Element, object>();

  constructor(
    protected hold: AnimationHold,
    protected reducedMotion: () => boolean,
  ) {}

  protected animations(element: Element): Animation[] {
    const animated = element as Animated;
    return typeof animated.getAnimations === "function"
      ? animated.getAnimations({ subtree: true }).filter(styleDriven)
      : [];
  }

  async play(
    element: HTMLElement,
    presence: Exclude<Presence, "initial">,
    marked?: () => void,
  ) {
    if (
      presence === "show" &&
      element.getAttribute(PRESENCE_ATTRIBUTE) !== "initial"
    ) {
      return;
    }
    this.end(element);
    const turn = {};
    this._plays.set(element, turn);
    void element.ownerDocument.defaultView?.getComputedStyle(element).opacity;
    const current = this.animations(element);
    const playing = new Map(current.map((animation) => [animation, animation.playState] as const));
    const before =
      (presence === "show" ? this._before.get(element) : undefined) ??
      new Set(current);
    this._before.delete(element);
    const initial = new Map(
      current
        .filter((animation) => !before.has(animation) && "animationName" in animation)
        .map((animation) => [animation, animation.currentTime] as const),
    );
    element.setAttribute(PRESENCE_ATTRIBUTE, presence);
    const after = this.animations(element);
    marked?.();
    const carried = [...initial]
      .filter(([animation]) => !after.includes(animation))
      .flatMap(([animation, time]) => carry(animation, time));
    if (carried.length > 0) {
      this._carried.set(element, carried);
    }
    const resumed = (animation: Animation) =>
      playing.has(animation) &&
      playing.get(animation) !== "running" &&
      animation.playState === "running";
    const started = [
      ...after.filter((animation) => !before.has(animation) || resumed(animation)),
      ...carried,
    ];
    if (this.reducedMotion()) {
      for (const animation of started) {
        if (moves(animation)) {
          endMove(animation);
        }
      }
    }
    const timed = started.filter(finite);
    const held = started.map((animation) =>
      this.hold.add(animation).catch(() => undefined),
    );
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
    for (const element of [...this._motions.keys(), ...this._carried.keys()]) {
      if (root === element || root.contains(element)) {
        this.end(element);
      }
    }
  }

  endAll(): void {
    for (const element of [...this._motions.keys(), ...this._carried.keys()]) {
      this.end(element);
    }
  }

  follow(element: Element, animations: Animation[]): void {
    const timed = animations.filter(finite);
    if (timed.length === 0) {
      return;
    }
    const motion: Motion = { animations: timed, end: () => {} };
    this._motions.set(element, motion);
    void Promise.allSettled(timed.map((animation) => animation.finished)).then(
      () => {
        if (this._motions.get(element) === motion) {
          this._motions.delete(element);
        }
      },
    );
  }

  settle(element: Element): void {
    for (const animation of this._motions.get(element)?.animations ?? []) {
      animation.finish();
    }
    this.end(element);
  }

  change(element: Element, presence: string | null): () => void {
    this._before.delete(element);
    if (presence === "initial") {
      const before = new Set(this.animations(element));
      this._before.set(element, before);
      this.end(element);
      return () => {
        for (const animation of this.animations(element)) {
          if (!before.has(animation) && "transitionProperty" in animation) {
            animation.finish();
          }
        }
      };
    }
    if (presence != null) {
      this.end(element);
      return () => {};
    }
    this.settle(element);
    const before = new Set(this.animations(element));
    return () => {
      for (const animation of this.animations(element)) {
        if (!before.has(animation) && finite(animation)) {
          animation.finish();
        }
      }
    };
  }
}
