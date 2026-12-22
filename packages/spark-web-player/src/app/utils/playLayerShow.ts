import AnimationPlayer, { getEffectTiming, type AnimationEffect } from "../../../../spark-dom/src/classes/AnimationPlayer";
import { drivenByStyle } from "../../../../spark-dom/src/classes/PresencePlayer";
import { endAtStyleOpacity } from "../../../../spark-dom/src/utils/endAtStyleOpacity";
import { takeOpacityFrom } from "../../../../spark-dom/src/utils/takeOpacityFrom";
import type { LineAnimation } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { PRESENCE_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";

type Played = Element & { getAnimations?: () => globalThis.Animation[] };

const heldOn = (element: Played, players: readonly AnimationPlayer[]): globalThis.Animation[] => [
  ...new Set([
    ...(element.getAnimations?.() ?? []).filter((animation) => !drivenByStyle(animation)),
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

export function playLayerShow(
  layer: HTMLElement,
  show: LineAnimation,
  effects: readonly AnimationEffect[],
  player: AnimationPlayer,
  players: readonly AnimationPlayer[],
  begins: boolean,
  then: { settle: (animation: globalThis.Animation) => void; arrive: (layer: HTMLElement) => void },
): void {
  const elements = [...new Set([layer, ...effects.map(({ element }) => element)])];
  const earlier = elements.flatMap((element) => heldOn(element, players));
  const own = show.keyframes.length > 0 ? effects.flatMap((effect) => player.add(effect)) : [];
  const { delay = 0, duration = 0 } = getEffectTiming(show.timing);
  const lasts = Number(duration) > 0;
  if (!lasts) {
    own.forEach(takeOpacityFrom);
  }
  const release = () => {
    for (const animation of earlier) {
      if (takeOpacityFrom(animation)) {
        players.forEach((each) => each.remove(animation));
      }
    }
  };
  const start = () => {
    for (const animation of earlier) {
      animation.currentTime ??= 0;
    }
    const shown = lasts ? own.map(opacityUnder) : [];
    release();
    shown.forEach((opacity, i) => endAtStyleOpacity(own[i]!, opacity));
  };
  const startLater = () => {
    const unseen = !lasts && Number(opacityOf(layer)) === 0;
    start();
    if (unseen && layer.getAttribute(PRESENCE_ATTRIBUTE) !== "hide" && Number(opacityOf(layer)) > 0) {
      then.arrive(layer);
    }
  };
  if (begins && !(Number(delay) > 0)) {
    start();
  } else {
    void player
      .addKeyframes(layer, [], { ...show.timing, duration: "0s", iterations: 1, fill: "none" })
      .finished.then(startLater, () => undefined);
  }
  for (const animation of own) {
    animation.finished.then(
      () => {
        takeOpacityFrom(animation);
        then.settle(animation);
      },
      () => undefined,
    );
  }
}
