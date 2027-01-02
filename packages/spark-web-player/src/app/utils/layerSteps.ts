import AnimationPlayer, { getEffectTiming, setsProperties, type AnimationEffect } from "../../../../spark-dom/src/classes/AnimationPlayer";
import type PresencePlayer from "../../../../spark-dom/src/classes/PresencePlayer";
import { drivenByStyle, finite } from "../../../../spark-dom/src/classes/PresencePlayer";
import { endAtStyleOpacity } from "../../../../spark-dom/src/utils/endAtStyleOpacity";
import { endSparing, spareReplaced } from "../../../../spark-dom/src/utils/keepAnimation";
import { startAtOpacity } from "../../../../spark-dom/src/utils/startAtOpacity";
import { takeOpacityFrom } from "../../../../spark-dom/src/utils/takeOpacityFrom";
import { keepTicking } from "../../../../spark-dom/src/utils/tickWithPage";
import { PRESENCE_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { playsForward } from "../../../../spark-engine/src/game/modules/ui/utils/playsForward";
import type { ReplacedPictures } from "./ReplacedPictures";
import type { LineAnimation, WriteImageInstruction } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";

type Played = Element & { getAnimations?: () => globalThis.Animation[] };

interface HeldStep {
  player: AnimationPlayer;
  animations: globalThis.Animation[][];
  pictures: readonly HTMLElement[];
}

export interface LayerStep {
  player: AnimationPlayer;
  pictures: readonly HTMLElement[];
  place: WriteImageInstruction["place"];
  held: HeldStep | undefined;
}

export interface LayerWrite {
  startTime?: number;
  now: number;
  due: number;
  player: AnimationPlayer;
  players: readonly AnimationPlayer[];
  presence: PresencePlayer;
  arrivals: WriteImageInstruction["arrivals"];
  returns: Set<string>;
  written: LayerStep;
  settle: (animation: globalThis.Animation) => void;
  replaced?: Pick<ReplacedPictures, "leaveFrom">;
}

const heldSteps = new WeakMap<Element, HeldStep[]>();

const unstarted = new WeakSet<globalThis.Animation>();

const starts = new WeakMap<globalThis.Animation, number>();

const layerHides = new WeakSet<globalThis.Animation>();

const withheld = new WeakMap<globalThis.Animation, Keyframe[]>();

const arrivals = new WeakMap<Element, { at: number; played: Promise<void> }>();

const playedOn = new WeakMap<Element, Set<globalThis.Animation>>();

const timers = new WeakSet<globalThis.Animation>();

const delayOf = (animation: LineAnimation): number => Number(getEffectTiming(animation.timing).delay ?? 0);

const playing = (element: Played): globalThis.Animation[] => element.getAnimations?.() ?? [];

const heldOn = (element: Played, players: readonly AnimationPlayer[]): globalThis.Animation[] => [
  ...new Set([
    ...playing(element).filter((animation) => !drivenByStyle(animation)),
    ...players.flatMap((player) => player.animationsOn(element)),
  ]),
];

const opacityOf = (element: Element): string =>
  element.ownerDocument.defaultView?.getComputedStyle(element).opacity ?? "";

const opacityUnder = (animation: globalThis.Animation): string => {
  const effect = animation.effect as KeyframeEffect;
  const keyframes = effect.getKeyframes() as Keyframe[];
  effect.setKeyframes([]);
  const opacity = opacityOf(effect.target!);
  effect.setKeyframes(keyframes);
  return opacity;
};

const keyframesOf = (animation: globalThis.Animation): ComputedKeyframe[] =>
  (animation.effect as KeyframeEffect | null)?.getKeyframes?.() ?? [];

export const writtenKeyframes = (animation: globalThis.Animation): readonly Keyframe[] =>
  withheld.get(animation) ?? (keyframesOf(animation) as Keyframe[]);

export const isLayerTimer = (animation: globalThis.Animation): boolean => timers.has(animation);

const setsOpacity = (animation: globalThis.Animation): boolean =>
  keyframesOf(animation).some((keyframe) => "opacity" in keyframe);

const setsOpacityEarly = (animation: globalThis.Animation): boolean => {
  const { fill, direction } = animation.effect?.getTiming?.() ?? {};
  const first = playsForward(direction, 0) ? 0 : 1;
  return (
    (fill === "both" || fill === "backwards") &&
    keyframesOf(animation).some((keyframe) => keyframe.computedOffset === first && "opacity" in keyframe)
  );
};

const withholdOpacity = (animation: globalThis.Animation): void => {
  const effect = animation.effect as KeyframeEffect;
  const written = keyframesOf(animation).map(({ computedOffset: _, ...keyframe }): Keyframe => keyframe);
  withheld.set(animation, written);
  spareReplaced(animation);
  effect.setKeyframes(written.map(({ opacity: _, ...keyframe }): Keyframe => keyframe));
};

const giveOpacity = (animation: globalThis.Animation): void => {
  const keyframes = withheld.get(animation);
  if (keyframes) {
    withheld.delete(animation);
    (animation.effect as KeyframeEffect).setKeyframes(keyframes);
    keepTicking(animation);
    if (animation.replaceState === "removed") {
      animation.persist();
    }
    endSparing(animation);
  }
};

const notePlayed = (layer: Element, animations: readonly globalThis.Animation[]): void => {
  const noted = playedOn.get(layer) ?? new Set<globalThis.Animation>();
  playedOn.set(layer, noted);
  for (const animation of animations) {
    noted.add(animation);
    const drop = () => void noted.delete(animation);
    animation.finished.then(drop, drop);
  }
};

export const endLayerSteps = (layer: Element): void => {
  const unfinished = [...(playedOn.get(layer) ?? [])].filter(
    ({ playState }) => playState !== "idle" && playState !== "finished",
  );
  for (const animation of unfinished) {
    if (timers.has(animation)) {
      animation.cancel();
      continue;
    }
    giveOpacity(animation);
    if (finite(animation)) {
      animation.finish();
    }
  }
};

const heldPlayers = (layer: Element): AnimationPlayer[] => (heldSteps.get(layer) ?? []).map(({ player }) => player);

export const layerSteps = (
  layer: Element,
  instructions: readonly WriteImageInstruction[],
  contents: readonly HTMLElement[],
  players: AnimationPlayer[],
  createPlayer: () => AnimationPlayer,
): ((instruction: WriteImageInstruction) => LayerStep) => {
  if (instructions.some(({ place }) => place === "hold")) {
    heldSteps.set(layer, []);
  } else if (!instructions.some(({ place }) => place === "take")) {
    heldSteps.delete(layer);
  }
  return ({ place }) => {
    const drawn = contents.flatMap((content) => Array.from(content.children) as HTMLElement[]);
    const steps = heldSteps.get(layer);
    if (place === "hold") {
      const held = { player: createPlayer(), animations: [], pictures: drawn };
      steps?.push(held);
      return { player: held.player, pictures: drawn, place, held };
    }
    const held = place === "take" ? steps?.shift() : undefined;
    const player = held?.player ?? createPlayer();
    players.push(player);
    return { player, pictures: held ? drawn.filter((picture) => held.pictures.includes(picture)) : drawn, place, held };
  };
};

const holdAnimations = (step: HeldStep, effects: readonly AnimationEffect[]): void => {
  const added = effects.flatMap((effect) => step.player.add(effect));
  added.forEach((animation) => unstarted.add(animation));
  step.animations.push(added);
};

const startHeld = ({ player, animations }: HeldStep): globalThis.Animation[] =>
  (animations.shift() ?? []).filter((animation) => {
    unstarted.delete(animation);
    const plays = setsProperties(keyframesOf(animation) as Keyframe[]);
    if (!plays) {
      player.remove(animation);
    }
    return plays;
  });

const startOf = (animation: LineAnimation, { startTime, now }: LayerWrite): number => (startTime ?? now) + delayOf(animation);

const startsLater = (animation: LineAnimation, { startTime, due }: LayerWrite): boolean =>
  delayOf(animation) > 0 || (startTime ?? 0) > due;

const whenDue = (layer: HTMLElement, animation: LineAnimation, player: AnimationPlayer, run: () => void): void => {
  const timer = player.addKeyframes(layer, [], { ...animation.timing, duration: "0s", iterations: 1, fill: "none" });
  timers.add(timer);
  notePlayed(layer, [timer]);
  void timer.finished.then(run, () => undefined);
};

const arriving = (animations: globalThis.Animation[]): globalThis.Animation[] =>
  animations.filter((animation) => drivenByStyle(animation) && setsOpacity(animation));

const fadesOut = (hide: globalThis.Animation): boolean =>
  layerHides.has(hide) && setsOpacity(hide) && (hide.playState === "running" || hide.playState === "paused") && Number(hide.effect?.getComputedTiming().progress ?? 0) > 0;

const returnsByStyle = (layer: Element): boolean =>
  layer.getAttribute(PRESENCE_ATTRIBUTE) === "hide" && arriving(playing(layer)).length > 0;

const startHide = (hide: globalThis.Animation): void => {
  const element = (hide.effect as KeyframeEffect).target!;
  const from = opacityOf(element);
  const arrives = arriving(playing(element)).length > 0;
  giveOpacity(hide);
  if (arrives) {
    const all = playing(element);
    arriving(all.slice(all.indexOf(hide) + 1)).forEach(takeOpacityFrom);
    startAtOpacity(hide, from);
  }
};

interface HeldFade {
  from: string;
  hides: readonly globalThis.Animation[];
  running: readonly globalThis.Animation[];
}

const holdFade = (layer: Element): HeldFade => {
  const hides = heldOn(layer, heldPlayers(layer)).filter((each) => layerHides.has(each));
  const running = hides.filter((hide) => !withheld.has(hide) && setsOpacity(hide));
  return { from: hides.length > 0 ? opacityOf(layer) : "", hides, running };
};

const fadeOn = (layer: Element, { from, hides, running }: HeldFade): void => {
  const fades = arriving(playing(layer));
  if (fades.length === 0) {
    running.forEach(giveOpacity);
    return;
  }
  for (const hide of hides) {
    layerHides.delete(hide);
    if (withheld.delete(hide)) {
      endSparing(hide);
    }
  }
  for (const fade of fades) {
    const first = playsForward(fade.effect!.getTiming().direction, 0) ? 0 : 1;
    const frames = keyframesOf(fade).map(({ computedOffset, ...frame }): Keyframe =>
      computedOffset === first && "opacity" in frame ? { ...frame, opacity: from } : frame,
    );
    (fade.effect as KeyframeEffect).setKeyframes(frames);
    startAtOpacity(fade, from);
  }
};

export const fadeOnByStyle = <T>(root: Element, leave: () => T): T => {
  const held = [root, ...Array.from(root.querySelectorAll("*"))]
    .map((layer) => [layer, holdFade(layer)] as const)
    .filter(([, { hides }]) => hides.length > 0);
  held.forEach(([, { running }]) => running.forEach(withholdOpacity));
  const left = leave();
  held.forEach(([layer, fade]) => fadeOn(layer, fade));
  return left;
};

const giveAfterArrival = (animation: globalThis.Animation): void => {
  const arrival = arrivals.get((animation.effect as KeyframeEffect).target!);
  if (arrival && starts.get(animation)! <= arrival.at) {
    void arrival.played.then(() => giveOpacity(animation));
  } else {
    giveOpacity(animation);
  }
};

const playStep = (
  layer: HTMLElement,
  animation: LineAnimation,
  effects: readonly AnimationEffect[],
  write: LayerWrite,
): globalThis.Animation[] => {
  const { held } = write.written;
  const added = held && animation.arm == null ? startHeld(held) : effects.flatMap((effect) => write.player.add(effect));
  const under = animation.hides && added.some(setsOpacity)
    ? heldPlayers(layer).flatMap((player) => effects.flatMap(({ element }) => player.animationsOn(element)))
    : [];
  const outrank = () => under.filter((each) => unstarted.has(each)).forEach(takeOpacityFrom);
  added.forEach((each) => starts.set(each, startOf(animation, write)));
  if (animation.arm == null) {
    notePlayed(layer, added);
  }
  if (animation.hides) {
    added.forEach((hide) => layerHides.add(hide));
  }
  if (animation.arm == null && startsLater(animation, write)) {
    const late = added.filter((each) => setsOpacity(each) && (animation.hides || !setsOpacityEarly(each)));
    late.forEach(withholdOpacity);
    if (late.length > 0) {
      whenDue(layer, animation, write.player, () => {
        outrank();
        late.filter((each) => withheld.has(each)).forEach(animation.hides ? startHide : giveAfterArrival);
      });
    }
  } else if (animation.arm == null && animation.hides) {
    outrank();
    const meeting = added.filter((hide) => setsOpacity(hide) && arriving(playing((hide.effect as KeyframeEffect).target!)).length > 0);
    meeting.forEach(withholdOpacity);
    meeting.forEach(startHide);
  }
  return added;
};

const leadToStyleOpacity = (
  own: readonly globalThis.Animation[],
  shown: readonly string[],
  { arrives, fading, faded }: { arrives: boolean; fading: boolean; faded: string | undefined },
): void => {
  const fromNothing = arrives && !fading && faded === undefined;
  own.forEach(giveOpacity);
  shown.forEach((opacity, i) => endAtStyleOpacity(own[i]!, fromNothing ? "0" : opacity));
};

const playShow = (
  layer: HTMLElement,
  show: LineAnimation,
  effects: readonly AnimationEffect[],
  write: LayerWrite,
): void => {
  const { player, players, presence } = write;
  const elements = [...new Set([layer, ...effects.map(({ element }) => element)])];
  const before = heldPlayers(layer);
  const held = () => elements.flatMap((element) => heldOn(element, [...before, ...players]));
  const earlier = held();
  const own = show.keyframes.length > 0 ? effects.flatMap((effect) => player.add(effect)) : [];
  notePlayed(layer, own);
  const lasts = Number(getEffectTiming(show.timing).duration ?? 0) > 0;
  if (!lasts) {
    own.forEach(takeOpacityFrom);
  } else if (startsLater(show, write)) {
    own.filter((animation) => setsOpacity(animation) && !setsOpacityEarly(animation)).forEach(withholdOpacity);
  }
  const at = startOf(show, write);
  const id = (layer as { __sdId?: string }).__sdId;
  const arrival = write.arrivals?.find(({ element }) => element === id)?.id;
  const start = () => {
    const drawnAt = () => (write.replaced ? Number(opacityOf(layer) || 1) : 1);
    const seen = drawnAt();
    for (const animation of earlier) {
      if (!unstarted.has(animation) && animation.replaceState !== "removed") {
        animation.currentTime ??= 0;
      }
    }
    const hidden = earlier.some((animation) => layerHides.has(animation) && starts.get(animation)! <= at);
    const arrive = presence.arrival(layer, arrival, hidden);
    const faded = arrive && earlier.some(fadesOut) ? opacityOf(layer) : undefined;
    const mark = layer.getAttribute(PRESENCE_ATTRIBUTE);
    const unseen = arrive !== undefined && presence.leftUnseen(layer);
    const turns = !arrive && id !== undefined && write.returns.delete(id);
    if (turns) {
      presence.noteFaded(layer, opacityOf(layer));
    }
    const shown = lasts ? own.map(opacityUnder) : [];
    for (const animation of earlier) {
      if (withheld.delete(animation)) {
        endSparing(animation);
      }
      layerHides.delete(animation);
      if (takeOpacityFrom(animation)) {
        [...before, ...players].forEach((each) => each.remove(animation));
      }
    }
    let turnsLater = arrive !== undefined && mark === "hide";
    leadToStyleOpacity(own, shown, { arrives: arrive !== undefined, fading: turnsLater, faded });
    if (arrive) {
      const over = held().filter(
        (animation) =>
          !layerHides.has(animation) && (starts.get(animation) ?? Infinity) <= at && setsOpacity(animation),
      );
      over.forEach(withholdOpacity);
      const played = arrive(faded);
      turnsLater ||= faded !== undefined && arriving(playing(layer)).length > 0;
      arrivals.set(layer, { at, played });
      void played.then(() => over.forEach(giveOpacity));
    }
    const shows = drawnAt();
    write.replaced?.leaveFrom(shows > 0 && !turns && !turnsLater && !unseen && !returnsByStyle(layer) ? Math.min(1, seen / shows) : 0);
  };
  if (startsLater(show, write)) {
    whenDue(layer, show, player, start);
  } else {
    start();
  }
  for (const animation of own) {
    animation.finished.then(
      () => {
        takeOpacityFrom(animation);
        write.settle(animation);
      },
      () => undefined,
    );
  }
};

export const playLayerStep = (
  layer: HTMLElement,
  animation: LineAnimation,
  effects: readonly AnimationEffect[],
  write: LayerWrite,
): globalThis.Animation[] => {
  const { place, held } = write.written;
  if (held && place === "hold") {
    holdAnimations(held, effects);
    return [];
  }
  if (animation.releases) {
    playShow(layer, animation, effects, write);
    return [];
  }
  return playStep(layer, animation, effects, write);
};
