import AnimationPlayer, { getEffectTiming, type AnimationEffect } from "../../../../spark-dom/src/classes/AnimationPlayer";
import type PresencePlayer from "../../../../spark-dom/src/classes/PresencePlayer";
import { drivenByStyle } from "../../../../spark-dom/src/classes/PresencePlayer";
import { endAtStyleOpacity } from "../../../../spark-dom/src/utils/endAtStyleOpacity";
import { startAtOpacity } from "../../../../spark-dom/src/utils/startAtOpacity";
import { takeOpacityFrom } from "../../../../spark-dom/src/utils/takeOpacityFrom";
import { playsForward } from "../../../../spark-engine/src/game/modules/ui/utils/playsForward";
import type { LineAnimation, WriteImageInstruction } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";

type Played = Element & { getAnimations?: () => globalThis.Animation[] };

export interface LayerWrite {
  startTime?: number;
  now: number;
  due: number;
  player: AnimationPlayer;
  players: readonly AnimationPlayer[];
  presence: PresencePlayer;
  arrivals: WriteImageInstruction["arrivals"];
  settle: (animation: globalThis.Animation) => void;
}

const starts = new WeakMap<globalThis.Animation, number>();

const layerHides = new WeakSet<globalThis.Animation>();

const withheld = new WeakMap<globalThis.Animation, Keyframe[]>();

const arrivals = new WeakMap<Element, { at: number; played: Promise<void> }>();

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
  effect.setKeyframes(written.map(({ opacity: _, ...keyframe }): Keyframe => keyframe));
};

const giveOpacity = (animation: globalThis.Animation): void => {
  const keyframes = withheld.get(animation);
  if (keyframes) {
    withheld.delete(animation);
    (animation.effect as KeyframeEffect).setKeyframes(keyframes);
    if (animation.replaceState === "removed") {
      animation.persist();
    }
  }
};

const startOf = (animation: LineAnimation, { startTime, now }: LayerWrite): number => (startTime ?? now) + delayOf(animation);

const startsLater = (animation: LineAnimation, { startTime, due }: LayerWrite): boolean =>
  delayOf(animation) > 0 || (startTime ?? 0) > due;

const whenDue = (layer: HTMLElement, animation: LineAnimation, player: AnimationPlayer, run: () => void): void => {
  void player
    .addKeyframes(layer, [], { ...animation.timing, duration: "0s", iterations: 1, fill: "none" })
    .finished.then(run, () => undefined);
};

const arriving = (animations: globalThis.Animation[]): globalThis.Animation[] =>
  animations.filter((animation) => drivenByStyle(animation) && setsOpacity(animation));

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
  const added = effects.flatMap((effect) => write.player.add(effect));
  added.forEach((each) => starts.set(each, startOf(animation, write)));
  if (animation.hides) {
    added.forEach((hide) => layerHides.add(hide));
  }
  if (animation.arm == null && startsLater(animation, write)) {
    const late = added.filter((each) => setsOpacity(each) && (animation.hides || !setsOpacityEarly(each)));
    late.forEach(withholdOpacity);
    if (late.length > 0) {
      whenDue(layer, animation, write.player, () => {
        late.filter((each) => withheld.has(each)).forEach(animation.hides ? startHide : giveAfterArrival);
      });
    }
  } else if (animation.arm == null && animation.hides) {
    const meeting = added.filter((hide) => setsOpacity(hide) && arriving(playing((hide.effect as KeyframeEffect).target!)).length > 0);
    meeting.forEach(withholdOpacity);
    meeting.forEach(startHide);
  }
  return added;
};

const playShow = (
  layer: HTMLElement,
  show: LineAnimation,
  effects: readonly AnimationEffect[],
  write: LayerWrite,
): void => {
  const { player, players, presence } = write;
  const elements = [...new Set([layer, ...effects.map(({ element }) => element)])];
  const held = () => elements.flatMap((element) => heldOn(element, players));
  const earlier = held();
  const own = show.keyframes.length > 0 ? effects.flatMap((effect) => player.add(effect)) : [];
  const lasts = Number(getEffectTiming(show.timing).duration ?? 0) > 0;
  if (!lasts) {
    own.forEach(takeOpacityFrom);
  }
  const at = startOf(show, write);
  const arrival = write.arrivals?.find(({ element }) => element === (layer as { __sdId?: string }).__sdId)?.id;
  const start = () => {
    for (const animation of earlier) {
      animation.currentTime ??= 0;
    }
    const hidden = earlier.some((animation) => layerHides.has(animation) && starts.get(animation)! <= at);
    const arrive = presence.arrival(layer, arrival, hidden);
    const shown = lasts ? own.map((animation) => (arrive ? "0" : opacityUnder(animation))) : [];
    for (const animation of earlier) {
      withheld.delete(animation);
      layerHides.delete(animation);
      if (takeOpacityFrom(animation)) {
        players.forEach((each) => each.remove(animation));
      }
    }
    if (arrive) {
      const over = held().filter(
        (animation) =>
          !layerHides.has(animation) && (starts.get(animation) ?? Infinity) <= at && setsOpacity(animation),
      );
      over.forEach(withholdOpacity);
      const played = arrive();
      arrivals.set(layer, { at, played });
      void played.then(() => over.forEach(giveOpacity));
    }
    shown.forEach((opacity, i) => endAtStyleOpacity(own[i]!, opacity));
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
  if (animation.releases) {
    playShow(layer, animation, effects, write);
    return [];
  }
  return playStep(layer, animation, effects, write);
};
