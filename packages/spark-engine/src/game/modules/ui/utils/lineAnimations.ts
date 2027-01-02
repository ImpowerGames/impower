import { ownEntry } from "../../../core/utils/ownEntry";
import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { PICTURE_ELEMENT_NAME, sameTargetElement } from "@impower/sparkdown/src/compiler/syntax";
import { morphReplayStretch } from "@impower/sparkdown/src/morph/timeline";
import type { MorphTiming } from "@impower/sparkdown/src/morph/types";
import type { ImageInstruction, LayoutInstruction, WithInstruction } from "../../../core/types/Instruction";
import { getTimeValue } from "../../../core/utils/getTimeValue";
import type { PresenceLooks } from "../../../core/utils/presenceStyleBlocks";
import type { Element } from "../classes/helpers/Element";
import type { LineAnimation, MorphPlay, WriteImageParams } from "../classes/messages/WriteImageMessage";
import type { Animation } from "../types/Animation";
import type { Ease } from "../types/Ease";
import { opensInside } from "./openPath";
import { playsForward } from "./playsForward";

export interface AnimationContext {
  animation?: Record<string, Animation>;
  transition?: Record<string, any>;
  ease?: Record<string, Ease>;
  style?: Record<string, unknown>;
}

export interface AnimationEvent {
  name: string;
  after?: number;
  afterIsBeatOffset?: true;
  over?: number;
  ease?: string;
  loop?: boolean;
}

export interface LayoutClauses {
  with?: string;
  using?: string;
  after?: number;
  afterIsBeatOffset?: true;
  over?: number;
  ease?: string;
  loop?: boolean;
}

export interface PictureLineAnimations {
  targetAnimations: LineAnimation[];
  enterAnimations: Animation[];
  previousHideAnimations: Animation[];
  exitAnimations: Animation[];
}

export const timingFunction = (ease: Ease) => `${ease.method}(${ease.parameters.join(",")})`;

export const beatOffset = (timed: { afterIsBeatOffset?: true }): { afterIsBeatOffset?: true } =>
  timed.afterIsBeatOffset ? { afterIsBeatOffset: true } : {};

export const withEntries = (e: { with?: WithInstruction[] }): WithInstruction[] => {
  const written: unknown = e.with;
  return Array.isArray(written) ? written : typeof written === "string" && written ? [{ name: written }] : [];
};

export const withTiming = (entry: WithInstruction): Omit<AnimationEvent, "name"> => ({
  after: entry.after,
  ...beatOffset(entry),
  over: entry.over,
  ease: entry.ease,
  ...(entry.loop ? { loop: true } : entry.once ? { loop: false } : {}),
});

export const animationDefinition = (
  context: AnimationContext | undefined,
  event: AnimationEvent,
  instant: boolean,
): Animation | undefined => {
  const { name, after, afterIsBeatOffset, over, ease, loop } = event;
  const animation = ownEntry(context?.animation, name);
  if (!animation) {
    return undefined;
  }
  const easeDefinition = ease ? ownEntry(context?.ease, ease) : null;
  const declaredDelay = getTimeValue(animation.timing?.delay) ?? 0;
  const timing = {
    delay: `${after == null ? declaredDelay : afterIsBeatOffset ? after + declaredDelay : after}s`,
    duration: over != null ? `${over}s` : (animation.timing?.duration ?? "0s"),
    iterations: (loop === true ? "infinite" : loop === false ? 1 : undefined) ?? animation.timing?.iterations ?? 1,
    easing: (easeDefinition != null ? timingFunction(easeDefinition) : null) ?? animation.timing?.easing ?? "ease",
    fill: animation.timing?.fill ?? "none",
    direction: animation.timing?.direction ?? "normal",
  };
  if (instant) {
    timing.delay = "0s";
    timing.duration = "0s";
  }
  return {
    $type: animation.$type,
    $name: animation.$name,
    target: animation.target ?? { $type: "layer", $name: "self" },
    keyframes: animation.keyframes,
    timing,
  } as Animation;
};

const KEYFRAME_TIMING = new Set(["offset", "easing", "composite"]);

const offsetOf = (frame: Record<string, unknown> | undefined): number | undefined => {
  const offset = frame?.["offset"];
  if (typeof offset === "number") {
    return offset;
  }
  if (typeof offset === "string") {
    const value = parseFloat(offset);
    return Number.isFinite(value) ? (offset.trim().endsWith("%") ? value / 100 : value) : undefined;
  }
  return undefined;
};

const endpointFrames = (
  frames: Record<string, unknown>[],
): { first: Record<string, unknown> | null; last: Record<string, unknown> | null } => {
  const firstOffset = offsetOf(frames[0]) ?? (frames.length === 1 ? 1 : 0);
  const lastOffset = frames.length === 1 ? firstOffset : (offsetOf(frames.at(-1)) ?? 1);
  return {
    first: firstOffset > 0 ? null : frames[0]!,
    last: lastOffset < 1 ? null : frames.at(-1)!,
  };
};

const endsAwayFromStart = (animation: Animation, iterations: number): boolean => {
  const frames: Record<string, unknown>[] = animation.keyframes ?? [];
  if (frames.length === 0 || !(iterations > 0)) {
    return false;
  }
  if (!Number.isInteger(iterations)) {
    return true;
  }
  const { first, last } = endpointFrames(frames);
  const direction = animation.timing?.direction ?? "normal";
  const end = playsForward(direction, iterations - 1) ? last : first;
  if (!end) {
    return false;
  }
  const start = playsForward(direction, 0) ? first : last;
  if (!start) {
    return true;
  }
  return Object.keys({ ...start, ...end }).some(
    (property) =>
      !property.startsWith("$") &&
      !KEYFRAME_TIMING.has(property) &&
      JSON.stringify(start[property]) !== JSON.stringify(end[property]),
  );
};

export const enqueueAnimation = (
  element: Element,
  animation: Animation,
  animationMap: Map<Element, Animation[]>,
  searchForAll: (parent: Element, target: string) => Element[],
  answersTo: (element: Element, target: string) => boolean = (el, target) => el.isMatch(target),
): void => {
  const selector = animation.target?.$name ?? "self";
  const animateEls = selector === "self" || answersTo(element, selector) ? [element] : searchForAll(element, selector);
  for (const animateEl of animateEls) {
    if (!animationMap.has(animateEl)) {
      animationMap.set(animateEl, []);
    }
    animationMap.get(animateEl)!.push(animation);
  }
};

export const heldPose = (context: AnimationContext | undefined, entries: readonly WithInstruction[]): WithInstruction[] =>
  entries.flatMap((entry): WithInstruction[] => {
    const animation = ownEntry(context?.animation, entry.name);
    if (!animation) {
      return [];
    }
    const declared = animation.timing?.iterations ?? 1;
    const iterations = entry.loop ? Infinity : entry.once ? 1 : declared === "infinite" ? Infinity : Number(declared);
    if (iterations === Infinity) {
      return [
        {
          name: entry.name,
          after: 0,
          ...(entry.over !== undefined ? { over: entry.over } : {}),
          ...(entry.ease !== undefined ? { ease: entry.ease } : {}),
          loop: true,
          kept: true,
        },
      ];
    }
    const fill = animation.timing?.fill;
    return (fill === "forwards" || fill === "both") && endsAwayFromStart(animation, iterations)
      ? [
          {
            name: entry.name,
            after: 0,
            over: 0,
            ...(entry.ease !== undefined ? { ease: entry.ease } : {}),
            ...(entry.once ? { once: true } : {}),
            kept: true,
          },
        ]
      : [];
  });

export const armEvent = (
  context: AnimationContext | undefined,
  entry: WithInstruction,
  arm: "on_show" | "on_hide",
): AnimationEvent => {
  const timing = withTiming(entry);
  const transition = ownEntry(context?.transition, entry.name);
  if (!transition) {
    return { name: entry.name, ...timing };
  }
  const armed = transition[arm];
  const name = (typeof armed === "string" ? armed : armed?.$name) || (arm === "on_show" ? "show" : "hide");
  return { name, ...timing, over: stretchedOver(context, entry, name) ?? animationDuration(context, name) };
};

const animationDuration = (context: AnimationContext | undefined, name: string | undefined): number =>
  getTimeValue(ownEntry(context?.animation, name ?? "")?.timing?.duration) ?? 0;

const stretchedOver = (context: AnimationContext | undefined, entry: WithInstruction, name: string): number | undefined => {
  const transition = ownEntry(context?.transition, entry.name);
  if (!transition || entry.over == null) {
    return undefined;
  }
  if (entry.over <= 0) {
    return 0;
  }
  const longest = Math.max(
    0,
    ...Object.entries(transition)
      .filter(([k, v]) => !k.startsWith("$") && v)
      .map(([, v]: [string, any]) => animationDuration(context, typeof v === "string" ? v : v?.$name)),
  );
  return longest > 0 ? (animationDuration(context, name) * entry.over) / longest : entry.over;
};

const transitionParts = (
  context: AnimationContext | undefined,
  entry: WithInstruction,
  instant: boolean,
): LineAnimation[] =>
  Object.entries(ownEntry(context?.transition, entry.name) ?? {}).flatMap(([k, v]: [string, any]) => {
    if (k.startsWith("$") || k.startsWith("on_")) {
      return [];
    }
    const animateWith = typeof v === "string" ? v : v?.$name;
    const over = animateWith ? stretchedOver(context, entry, animateWith) : undefined;
    const animation = animateWith
      ? animationDefinition(context, { name: animateWith, ...withTiming(entry), ...(over != null ? { over } : {}) }, instant)
      : undefined;
    return animation ? [{ ...animation, arm: k }] : [];
  });

const endingLoops = <T extends Animation>(animations: T[]): T[] =>
  animations.map((animation) =>
    Number.isFinite(Number(animation.timing.iterations ?? 1))
      ? animation
      : { ...animation, timing: { ...animation.timing, iterations: 1 } },
  );

const releaseAtShow = (
  context: AnimationContext | undefined,
  e: ImageInstruction,
  instant: boolean,
): LineAnimation[] => {
  const show = animationDefinition(context, { name: "show", after: e.after, ...beatOffset(e), over: 0 }, instant);
  return show
    ? [
        {
          ...show,
          $name: "release_opacity",
          keyframes: [],
          timing: { delay: show.timing.delay, duration: "0s", iterations: 1, easing: "linear", fill: "none", direction: "normal" },
          releases: "opacity",
        },
      ]
    : [];
};

export const pictureLineAnimations = (
  context: AnimationContext | undefined,
  e: ImageInstruction,
  instant: boolean,
  {
    layerElementName,
    holdOnePass = false,
    revealLayer = true,
  }: { layerElementName?: string; holdOnePass?: boolean; revealLayer?: boolean } = {},
): PictureLineAnimations => {
  const result: PictureLineAnimations = {
    targetAnimations: [],
    enterAnimations: [],
    previousHideAnimations: [],
    exitAnimations: [],
  };
  const assets = e.assets;
  const pictured = Boolean(assets && assets.length > 0);
  if (revealLayer && e.control === "show" && pictured) {
    result.targetAnimations.push(...releaseAtShow(context, e, instant));
  }
  const written = withEntries(e);
  const entries = written.filter((entry) => !entry.kept);
  const kept = written.filter((entry) => entry.kept);
  const lineEvent = (name: string): AnimationEvent => ({
    name,
    after: e.after,
    ...beatOffset(e),
    over: e.over,
    ...(e.ease !== undefined ? { ease: e.ease } : {}),
  });
  const using: WithInstruction | undefined = e.using ? lineEvent(e.using) : undefined;
  const ownMotion = (arm: "on_show" | "on_hide"): AnimationEvent[] =>
    using ? [armEvent(context, using, arm)] : [lineEvent(arm === "on_show" ? "show" : "hide")];
  const withEvent = (entry: WithInstruction): AnimationEvent => ({ name: entry.name, ...withTiming(entry) });
  const definitions = (events: AnimationEvent[]) => events.flatMap((event) => animationDefinition(context, event, instant) ?? []);
  const withs = (): Animation[] => definitions(entries.map(withEvent));
  const usingArms = using ? transitionParts(context, using, instant) : [];
  const hiddenLook = context?.animation?.["hide"]?.keyframes?.at(-1);
  const arrival = (): Animation[] =>
    definitions(ownMotion("on_show")).map((animation) => {
      const [end] = animation.keyframes;
      if (using || !hiddenLook || !end || animation.keyframes.length !== 1) {
        return animation;
      }
      const start = Object.fromEntries(Object.entries(hiddenLook).filter(([property]) => property in end));
      return Object.keys(start).length > 0 ? { ...animation, keyframes: [start, end] } : animation;
    });
  const leavingOwnMotion = (elementName: string): Animation[] => {
    const written = withs();
    return definitions(ownMotion("on_hide")).map((animation) => {
      if (animationsEnd([animation]) > 0) {
        return animation;
      }
      const properties = new Set(animation.keyframes.flatMap((keyframe) => Object.keys(keyframe ?? {})));
      const overlapping = written.filter(
        (other) =>
          sameTargetElement(elementName, other.target?.$name, animation.target?.$name) &&
          other.keyframes.some((keyframe) => Object.keys(keyframe ?? {}).some((p) => properties.has(p))),
      );
      const end = Math.max(0, ...overlapping.map((other) => (holdOnePass ? animationsEnd([other]) : activeEnd(other))));
      return end > 0 ? { ...animation, timing: { ...animation.timing, delay: `${end}s` } } : animation;
    });
  };
  const layerArrival = (): LineAnimation[] => {
    const own = definitions(ownMotion("on_show"));
    if (!revealLayer) {
      return own;
    }
    return own.length > 0 ? own.map((animation) => ({ ...animation, releases: "opacity" })) : releaseAtShow(context, e, instant);
  };
  const layerLeaving = (): LineAnimation[] =>
    leavingOwnMotion(layerElementName ?? "").map((animation) => (revealLayer ? { ...animation, hides: true } : animation));
  const leaving = (): Animation[] => endingLoops([...leavingOwnMotion(PICTURE_ELEMENT_NAME), ...withs()]);
  if (pictured) {
    if (e.control === "show") {
      result.enterAnimations = [...arrival(), ...withs(), ...definitions(kept.map(withEvent))];
      result.previousHideAnimations = leaving();
    } else if (e.control === "hide") {
      result.exitAnimations = leaving();
    } else if (e.control === "animate") {
      result.enterAnimations = arrival();
      result.targetAnimations.push(...withs());
    }
    result.targetAnimations.push(...usingArms);
  } else if (e.control === "hide" || e.control === "show") {
    result.targetAnimations.push(
      ...(e.control === "hide" ? endingLoops(layerLeaving()) : layerArrival()),
      ...usingArms,
      ...(e.control === "hide" ? endingLoops(withs()) : withs()),
    );
  } else if (e.control === "animate") {
    result.targetAnimations.push(...withs());
  }
  return result;
};

export const layerShowDelay = (context: AnimationContext | undefined, e: ImageInstruction): number =>
  getTimeValue(pictureLineAnimations(context, e, false).targetAnimations.find((animation) => animation.releases)?.timing.delay) ?? 0;

export const layoutAnimation = (
  context: AnimationContext | undefined,
  direction: "enter" | "exit",
  clauses: LayoutClauses,
  instant: boolean,
): Animation | undefined => {
  const transition = clauses.using ? ownEntry(context?.transition, clauses.using) : undefined;
  const fallback = direction === "enter" ? "show" : "hide";
  const arm = transition ? (direction === "enter" ? transition.on_show : transition.on_hide) : undefined;
  const name = transition ? (typeof arm === "string" ? arm : arm?.$name) || fallback : clauses.with || fallback;
  return animationDefinition(
    context,
    {
      name,
      after: clauses.after,
      ...beatOffset(clauses),
      over: clauses.over,
      ...(clauses.ease !== undefined ? { ease: clauses.ease } : {}),
      ...(clauses.loop !== undefined ? { loop: clauses.loop } : {}),
    },
    instant,
  );
};

const layoutUsing = (clauses: LayoutClauses[] | undefined): WithInstruction | undefined => {
  const line = clauses?.find((c) => !c.with);
  return line?.using
    ? {
        name: line.using,
        after: line.after,
        ...beatOffset(line),
        over: line.over,
        ...(line.ease !== undefined ? { ease: line.ease } : {}),
      }
    : undefined;
};

export const layoutTransitionParts = (
  context: AnimationContext | undefined,
  clauses: LayoutClauses[] | undefined,
  instant: boolean,
): LineAnimation[] => {
  const using = layoutUsing(clauses);
  return using ? transitionParts(context, using, instant) : [];
};

export const layoutAnimations = (
  context: AnimationContext | undefined,
  direction: "enter" | "exit",
  clauses: LayoutClauses[] | undefined,
  instant: boolean,
  styled = false,
): Animation[] => {
  const written = clauses?.length ? clauses : [{}];
  const line = written.find((c) => !c.with) ?? {};
  const using = layoutUsing(clauses);
  const own = using
    ? animationDefinition(context, armEvent(context, using, direction === "enter" ? "on_show" : "on_hide"), instant)
    : styled
      ? undefined
      : layoutAnimation(context, direction, line, instant);
  const played = [
    ...(own ? [own] : []),
    ...written.filter((c) => c.with).flatMap((c) => layoutAnimation(context, direction, c, instant) ?? []),
  ];
  return direction === "exit" ? endingLoops(played) : played;
};

export const layoutArrivesByStyle = (
  direction: "enter" | "exit",
  clauses: LayoutClauses[] | undefined,
  looks: PresenceLooks,
): boolean => !clauses?.some((c) => c.using) && looks[direction === "enter" ? "show" : "hide"];

const wholeTransition = (context: AnimationContext | undefined, using: WithInstruction | undefined): Animation[] =>
  using
    ? (["on_show", "on_hide"] as const).flatMap((arm) => animationDefinition(context, armEvent(context, using, arm), false) ?? [])
    : [];

export const pictureLineEnd = (context: AnimationContext | undefined, e: ImageInstruction): number => {
  const plays = pictureLineAnimations(context, e, false, { holdOnePass: true });
  const using: WithInstruction | undefined =
    e.using && (e.control === "show" || e.control === "hide")
      ? { name: e.using, after: e.after, ...beatOffset(e), over: e.over, ...(e.ease !== undefined ? { ease: e.ease } : {}) }
      : undefined;
  return animationsEnd([
    ...plays.targetAnimations,
    ...plays.enterAnimations,
    ...plays.previousHideAnimations,
    ...plays.exitAnimations,
    ...wholeTransition(context, using),
  ]);
};

const layoutEnd = (animations: readonly Animation[]): number =>
  Math.max(0, ...animations.map((animation) => (Number.isFinite(Number(animation.timing?.iterations ?? 1)) ? activeEnd(animation) : 0)));

const seconds = (time: number | undefined): number => Math.max(0, time || 0);

const longestPass = ({ duration, easing, replay = [] }: MorphTiming): number =>
  replay.reduce((length, { from, to, chance, count, delay_max }) => {
    const stretch = chance > 0 ? morphReplayStretch(easing, from, to) : undefined;
    return stretch ? length + count * ((stretch.to - stretch.from) * seconds(duration) + seconds(delay_max)) : length;
  }, seconds(duration));

const morphEnd = (timing: MorphTiming): number => {
  const passes = Number(timing.iterations);
  return timing.trigger !== "speech" && Number.isFinite(passes) && passes > 0
    ? seconds(timing.delay) + longestPass(timing) * passes + seconds(timing.iteration_delay_max) * (passes - 1)
    : 0;
};

const morphsEnd = (plays: readonly Pick<MorphPlay, "timing">[]): number => Math.max(0, ...plays.map(({ timing }) => morphEnd(timing)));

export const pictureWriteLength = ({ instructions, travels = [] }: Pick<WriteImageParams, "instructions" | "travels">): number =>
  instructions.reduce((length, { targetAnimations = [], content }, i) => {
    const travel = travels.find(({ instruction }) => instruction === i);
    const { enterAnimations = [], exitAnimations = [], previousHideAnimations = [], morph, pictures = [] } = content ?? {};
    const plays = [...(morph?.plays ?? []), ...pictures.flatMap(({ files }) => files.flatMap((file) => file.plays ?? []))];
    const moves = Math.max(
      layoutEnd([...enterAnimations, ...exitAnimations, ...previousHideAnimations]),
      travel ? (getTimeValue(travel.timing.delay) ?? 0) + (getTimeValue(travel.timing.duration) ?? 0) : 0,
    );
    return length + Math.max(layoutEnd(targetAnimations) + moves, morphsEnd(plays)) * 1000;
  }, 0);

export const layoutLineEnd = (
  context: AnimationContext | undefined,
  line: Pick<LayoutInstruction, "control" | "name" | "to"> & { turns?: boolean; inTurn?: boolean },
  clauses: LayoutClauses[] | undefined,
  looksFor: (direction: "enter" | "exit") => PresenceLooks,
): number => {
  const directions: ("enter" | "exit")[] =
    line.control === LayoutVerb.open
      ? opensInside(line) || line.turns
        ? ["exit", "enter"]
        : ["enter"]
      : line.control === LayoutVerb.close
        ? ["exit"]
        : [];
  const using = directions.length ? layoutUsing(clauses) : undefined;
  const halves = directions.map((direction) =>
    layoutEnd(layoutAnimations(context, direction, clauses, false, layoutArrivesByStyle(direction, clauses, looksFor(direction)))),
  );
  return Math.max(
    line.inTurn ? halves.reduce((sum, half) => sum + half, 0) : Math.max(0, ...halves),
    layoutEnd([
      ...wholeTransition(context, using),
      ...(directions.length ? layoutTransitionParts(context, clauses, false) : []),
    ]),
  );
};

const activeEnd = (animation: Animation): number => {
  const iterations = Number(animation.timing?.iterations ?? 1);
  const passes = Number.isFinite(iterations) && iterations > 0 ? iterations : 1;
  return (getTimeValue(animation.timing?.delay) ?? 0) + (getTimeValue(animation.timing?.duration) ?? 0) * passes;
};

export const animationsEnd = (animations: readonly Animation[]): number =>
  Math.max(
    0,
    ...animations.map(
      (animation) => (getTimeValue(animation.timing?.delay) ?? 0) + (getTimeValue(animation.timing?.duration) ?? 0),
    ),
  );

export const timedPicture = (context: AnimationContext | undefined, e: ImageInstruction): boolean =>
  Boolean(e.with?.length || e.after || e.over) || pictureLineEnd(context, e) > 0;
