import { presentTime } from "../utils/presentTime";
import { drawnByPage, tickAround } from "../utils/tickWithPage";

const PRUNE_FLOOR = 64;

const FRAME_MS = 1000 / 60;

const RESTART_LIMIT_MS = 100;

const DUE_SLACK_MS = 1;

const END_SLACK_MS = 0.01;

const STYLE_MOTION_STARTS = ["transitionrun", "animationstart"];

const followsStyle = (animation: Animation): boolean => "animationName" in animation;

const over = (animation: Animation): boolean =>
  animation.playState === "idle" ||
  animation.playState === "finished" ||
  animation.replaceState === "removed" ||
  !(animation.effect as KeyframeEffect | null)?.target?.isConnected;

const fading = (element: Element): boolean =>
  (element.getAnimations?.() ?? []).some(({ playState, effect }) => playState === "running" && Number(effect?.getComputedTiming().activeDuration) > 0);

export interface LineStart {
  readonly behind: number;
  told: boolean;
}

export interface MotionSpan {
  delay: number;
  length: number;
}

export interface MotionClock {
  spoken?: boolean;
  follows?: MotionSpan;
}

interface OwnStart {
  at: number;
  since: number;
  line: LineStart;
}

export default class AnimationHold {
  protected _held = false;
  get held(): boolean {
    return this._held;
  }

  protected _animations = new Map<Animation, () => void>();

  protected _drawn = new Set<Animation>();

  protected _pruneAt = PRUNE_FLOOR;

  protected _pruneDrawnAt = PRUNE_FLOOR;

  protected _watchedRoot?: Element;

  protected _gated?: Set<Animation>;

  get gated(): boolean {
    return this._gated !== undefined;
  }

  get waiting(): boolean {
    return (this._gated?.size ?? 0) > 0;
  }

  protected _timed = new WeakSet<Animation>();

  protected _stilled = new WeakMap<Animation, number>();

  protected _begun = new Map<Animation, OwnStart | undefined>();

  protected _spoken = new WeakSet<Animation>();

  protected _follows = new WeakMap<Animation, MotionSpan>();

  protected _line: LineStart = { behind: 0, told: false };

  protected _posing = false;

  protected _pausedAt?: number;

  protected _restarts = new Map<Animation, number>();

  protected _waits = new Map<Animation, number>();

  protected _restartTimer?: ReturnType<typeof setTimeout>;

  protected _restartFrame?: number;

  get restarting(): boolean {
    return this._restarts.size > 0;
  }

  restartsAt(animation: Animation): number | undefined {
    return this._restarts.get(animation);
  }

  add(animation: Animation, timed = false, { spoken = false, follows }: MotionClock = {}): Promise<unknown> {
    if (timed) {
      this._timed.add(animation);
    }
    if (spoken) {
      this._spoken.add(animation);
    }
    if (follows) {
      this._follows.set(animation, follows);
    }
    const reachedBefore = this._animations.get(animation);
    let reached!: () => void;
    const reachedEnd = new Promise<void>((resolve) => {
      reached = () => {
        reachedBefore?.();
        resolve();
      };
    });
    this._animations.set(animation, reached);
    this.watch(animation);
    if (this._animations.size >= this._pruneAt) {
      this.prune();
      this._pruneAt = Math.max(PRUNE_FLOOR, this._animations.size * 2);
    }
    this._gated?.add(animation);
    if (this._held || this._gated) {
      this.hold(animation, reached, this.position(animation));
    }
    if (this._posing) {
      this.begin(animation);
    }
    return Promise.race([animation.finished, reachedEnd]);
  }

  finish(animation: Animation): void {
    this.giveRate(animation);
    animation.finish();
  }

  protected watch(animation: Animation): void {
    if (drawnByPage(animation)) {
      this._drawn.add(animation);
      if (this._drawn.size >= this._pruneDrawnAt) {
        this.pruneDrawn();
        this._pruneDrawnAt = Math.max(PRUNE_FLOOR, this._drawn.size * 2);
      }
    }
  }

  watchStarts(root: Element | null | undefined): void {
    STYLE_MOTION_STARTS.forEach((event) => this._watchedRoot?.removeEventListener(event, this.styleMotionStarted));
    this._watchedRoot = root ?? undefined;
    STYLE_MOTION_STARTS.forEach((event) => root?.addEventListener(event, this.styleMotionStarted, { passive: true }));
  }

  protected styleMotionStarted = (event: Event): void => {
    const { target, pseudoElement } = event as TransitionEvent;
    for (const animation of (target as Element).getAnimations?.({ subtree: pseudoElement !== "" }) ?? []) {
      const effect = animation.effect as KeyframeEffect | null;
      if (effect?.target === target && (effect.pseudoElement ?? "") === pseudoElement && !over(animation)) {
        this.watch(animation);
      }
    }
  };

  drawing(): Element[] {
    this.pruneDrawn();
    return [...this._drawn].map((animation) => (animation.effect as KeyframeEffect).target!);
  }

  waits(animation: Animation): boolean {
    return this._gated?.has(animation) === true;
  }

  retime(animation: Animation, startTime: number): void {
    this._restarts.delete(animation);
    this._waits.delete(animation);
    this._begun.delete(animation);
    this._gated?.delete(animation);
    animation.startTime = startTime;
    const reached = this._animations.get(animation);
    if (this._held && reached) {
      this.hold(animation, reached, this.position(animation));
    }
  }

  gate(line: LineStart = { behind: 0, told: false }): void {
    this._gated ??= new Set();
    this._line = line;
  }

  pose(root?: Element): void {
    this.gateStyleMotions(root);
    this._posing = true;
    for (const animation of this._gated ?? []) {
      this.begin(animation);
    }
  }

  open(start?: number, late = 0): void {
    const gated = this._gated;
    this._gated = undefined;
    this._posing = false;
    for (const animation of gated ?? []) {
      const from = this._begun.has(animation) ? this.beginFrom(animation, start, late) : this.startFrom(animation, start);
      if (this._held) {
        this.keepWait(animation, from, this.paintedTime(animation));
      } else {
        this.restartOnceShown(animation, from, 0);
      }
    }
    this._begun.clear();
    this.awaitRestarts();
  }

  pause(at?: number): void {
    if (this._held) {
      return;
    }
    this._held = true;
    this._pausedAt = at;
    if (at !== undefined) {
      for (const [animation, own] of this._begun) {
        this._begun.set(animation, own && { ...own, since: at });
      }
    }
    this.prune();
    for (const [animation, reached] of this._animations) {
      const now = at ?? this.now(animation);
      this.hold(animation, reached, this.position(animation, now));
      this.keepWait(animation, this._restarts.get(animation), now);
    }
    this._restarts.clear();
    this.stopWaiting();
  }

  resume(at?: number): void {
    if (!this._held) {
      return;
    }
    this._held = false;
    if (this._pausedAt !== undefined && at !== undefined) {
      for (const [animation, own] of this._begun) {
        this._begun.set(animation, own && { ...own, at: this.startsAt(own, at), since: at });
      }
    }
    this._pausedAt = undefined;
    this.prune();
    for (const animation of this._animations.keys()) {
      if (!this._gated?.has(animation)) {
        const from = at ?? this.now(animation);
        const wait = this._waits.get(animation);
        if (from !== undefined && wait !== undefined) {
          this.restartOnceShown(animation, from + wait, 0);
        } else {
          this.restartOnceShown(animation, from);
        }
      }
    }
    this._waits.clear();
    this.awaitRestarts(at);
  }

  release(): void {
    this.open();
    this.resume();
    this.restartAll();
    this.watchStarts(undefined);
    this._animations.clear();
    this._drawn.clear();
  }

  protected gateStyleMotions(root?: Element): void {
    if (!this._gated || typeof root?.getAnimations !== "function") {
      return;
    }
    for (const animation of root.getAnimations({ subtree: true })) {
      if (animation.startTime != null || animation.playState !== "running") {
        continue;
      }
      if (("transitionProperty" in animation && !this._animations.has(animation)) || this.startedByStyle(animation)) {
        void this.add(animation).catch(() => undefined);
      }
    }
  }

  protected startedByStyle(animation: Animation): boolean {
    return followsStyle(animation) && typeof animation.timeline?.currentTime === "number" && !this._stilled.has(animation);
  }

  protected rateOf(animation: Animation): number {
    return this._stilled.get(animation) ?? animation.playbackRate;
  }

  protected stands(animation: Animation): boolean {
    return animation.playState === (this._stilled.has(animation) ? "running" : "paused");
  }

  protected giveRate(animation: Animation): void {
    const rate = this._stilled.get(animation);
    if (rate !== undefined) {
      this._stilled.delete(animation);
      animation.playbackRate = rate;
    }
  }

  protected keepWait(animation: Animation, at: number | undefined, now: number | undefined): void {
    if (at !== undefined && now !== undefined && at > now && this.rateOf(animation) > 0) {
      this._waits.set(animation, at - now);
    }
  }

  protected awaitRestarts(now?: number): void {
    if (this.restarting) {
      this.stopWaiting();
      this._restartFrame = globalThis.requestAnimationFrame?.(this.restartShown);
      const waits = [...this._restarts].map(([animation, at]) => at - (now ?? this.now(animation) ?? at));
      this._restartTimer = setTimeout(() => this.restartAll(), Math.max(0, ...waits) + RESTART_LIMIT_MS);
    }
  }

  protected begin(animation: Animation): void {
    const time = Number(animation.currentTime ?? NaN);
    const painted = this.paintedTime(animation);
    const now = this.now(animation);
    const reached = this._animations.get(animation);
    if (this._begun.has(animation) || !reached || painted === undefined || now === undefined || !this.stands(animation) || this.rateOf(animation) <= 0) {
      return;
    }
    const rate = this.rateOf(animation);
    const end = this.endOf(animation);
    const moves = this.movesAt(animation);
    const frame = (moves + FRAME_MS) * rate;
    const step = Math.min(frame, end - END_SLACK_MS);
    const timed = this._timed.has(animation);
    const due = time / rate - moves + (timed ? now - painted + DUE_SLACK_MS : 0) >= 0;
    const atOnce = end <= frame && Number(animation.effect?.getComputedTiming().activeDuration) === 0;
    if (this._spoken.has(animation) && !(due && atOnce)) {
      this._gated?.delete(animation);
      if (!this._held) {
        this.restart(animation, painted);
      }
      return;
    }
    if (!due) {
      if (timed) {
        this._begun.set(animation, { at: painted, since: painted, line: this._line });
      }
      return;
    }
    if (atOnce) {
      if (this._held) {
        animation.currentTime = Math.max(time, end);
      } else {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        tickAround(target && fading(target) ? [target] : []);
        this.finish(animation);
        reached();
      }
      return;
    }
    if (time > step) {
      return;
    }
    this._begun.set(animation, undefined);
    this.hold(animation, reached, step);
  }

  protected startsAt({ at, since }: OwnStart, now: number): number {
    return this._pausedAt === undefined ? at : at + Math.max(0, now - Math.max(this._pausedAt, since));
  }

  protected beginFrom(animation: Animation, start: number | undefined, late: number): number | undefined {
    const now = this.paintedTime(animation);
    if (start === undefined || now === undefined || !this.stands(animation)) {
      return now;
    }
    const own = this._begun.get(animation);
    const at = own ? this.ownStart(animation, own, start, now, late) : start;
    if (at > now) {
      return at;
    }
    animation.currentTime = Number(animation.currentTime) + (now - at) * this.rateOf(animation);
    return now;
  }

  protected ownStart(animation: Animation, own: OwnStart, start: number, now: number, late: number): number {
    const at = this.startsAt(own, now) + (own.line.told ? Math.max(0, late - own.line.behind) : 0);
    const moves = at + this.movesAt(animation) - Number(animation.currentTime) / this.rateOf(animation);
    return at + Math.max(0, start - moves);
  }

  protected startFrom(animation: Animation, start: number | undefined): number | undefined {
    const time = animation.currentTime;
    const now = this.paintedTime(animation);
    if (start === undefined || !this.stands(animation) || time == null || now === undefined || (start >= now && this.endsBy(animation, Number(time)))) {
      return now;
    }
    if (start > now) {
      return start;
    }
    animation.currentTime = Number(time) + (now - start) * this.rateOf(animation);
    return now;
  }

  protected paintedTime(animation: Animation): number | undefined {
    const painted = animation.timeline?.currentTime;
    return painted == null ? undefined : Number(painted);
  }

  protected now(animation: Animation): number | undefined {
    const painted = this.paintedTime(animation);
    return painted === undefined
      ? undefined
      : presentTime(painted, animation.timeline);
  }

  protected restartOnceShown(animation: Animation, at?: number, ahead = FRAME_MS): void {
    const painted = this.paintedTime(animation);
    if (at !== undefined && painted !== undefined && at - painted > ahead) {
      this._restarts.set(animation, at);
    } else {
      this.restart(animation, at);
    }
  }

  protected stopWaiting(): void {
    clearTimeout(this._restartTimer);
    if (this._restartFrame !== undefined) {
      globalThis.cancelAnimationFrame?.(this._restartFrame);
      this._restartFrame = undefined;
    }
  }

  protected restartShown = (): void => {
    this._restartFrame = undefined;
    for (const [animation, at] of this._restarts) {
      if (!((this.paintedTime(animation) ?? at) < at)) {
        this._restarts.delete(animation);
        this.restart(animation, at);
      }
    }
    if (this.restarting) {
      this._restartFrame = globalThis.requestAnimationFrame?.(this.restartShown);
    } else {
      this.stopWaiting();
    }
  };

  protected restartAll(): void {
    this.stopWaiting();
    for (const [animation, at] of this._restarts) {
      this.restart(animation, at);
    }
    this._restarts.clear();
  }

  protected restart(animation: Animation, at?: number): void {
    const time = animation.currentTime;
    const stood = this.stands(animation);
    this.giveRate(animation);
    if (
      !stood ||
      time == null ||
      at === undefined ||
      animation.playbackRate === 0
    ) {
      return;
    }
    animation.startTime = at - Number(time) / animation.playbackRate;
  }

  protected position(
    animation: Animation,
    now = this.paintedTime(animation),
  ): number | null {
    const restarts = this._restarts.get(animation);
    const rate = this.rateOf(animation);
    const start =
      restarts !== undefined
        ? restarts - Number(animation.currentTime) / rate
        : this._stilled.has(animation)
          ? null
          : animation.startTime;
    const time =
      start != null && now !== undefined
        ? (now - Number(start)) * rate
        : Number(animation.currentTime ?? NaN);
    const stands = restarts === undefined || rate < 0 ? time : Math.max(time, Number(animation.currentTime));
    return Number.isFinite(stands) ? stands : null;
  }

  protected endsBy(animation: Animation, time: number): boolean {
    return this.rateOf(animation) > 0 ? time >= this.endOf(animation) : time <= 0;
  }

  protected movesAt(animation: Animation): number {
    const own = Number(animation.effect?.getComputedTiming().delay ?? 0) / this.rateOf(animation);
    const { delay, length } = this._follows.get(animation) ?? { delay: own, length: 0 };
    return (this._timed.has(animation) && delay > FRAME_MS ? delay : 0) - length;
  }

  protected endOf(animation: Animation): number {
    return Number(animation.effect?.getComputedTiming().endTime ?? 0);
  }

  protected hold(
    animation: Animation,
    reached: () => void,
    time: number | null,
  ): void {
    if (time == null) {
      return;
    }
    if (!followsStyle(animation)) {
      animation.pause();
    } else if (!this._stilled.has(animation)) {
      this._stilled.set(animation, animation.playbackRate);
      animation.playbackRate = 0;
    }
    animation.currentTime = time;
    if (this.endsBy(animation, time)) {
      reached();
    }
  }

  protected prune(): void {
    for (const animation of this._animations.keys()) {
      if (over(animation)) {
        this._animations.delete(animation);
      }
    }
    this.pruneDrawn();
  }

  protected pruneDrawn(): void {
    for (const animation of this._drawn) {
      if (over(animation)) {
        this._drawn.delete(animation);
      }
    }
  }
}
