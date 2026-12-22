import AnimationPlayer, { getEffectTiming, type AnimationEffect } from "../../../../spark-dom/src/classes/AnimationPlayer";
import { drivenByStyle } from "../../../../spark-dom/src/classes/PresencePlayer";
import { endAtStyleOpacity } from "../../../../spark-dom/src/utils/endAtStyleOpacity";
import { takeOpacityFrom } from "../../../../spark-dom/src/utils/takeOpacityFrom";
import type { LineAnimation } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";

type Played = Element & { getAnimations?: () => globalThis.Animation[] };

const heldOn = (element: Played, players: readonly AnimationPlayer[]): globalThis.Animation[] => [
  ...new Set([
    ...(element.getAnimations?.() ?? []).filter((animation) => !drivenByStyle(animation)),
    ...players.flatMap((player) => player.animationsOn(element)),
  ]),
];

const opacityOf = (animation: globalThis.Animation): string => {
  const element = (animation.effect as KeyframeEffect | null)?.target;
  return element?.ownerDocument.defaultView?.getComputedStyle(element).opacity ?? "";
};

export function playLayerShow(
  layer: HTMLElement,
  show: LineAnimation,
  effects: readonly AnimationEffect[],
  player: AnimationPlayer,
  players: readonly AnimationPlayer[],
  begins: boolean,
  settle: (animation: globalThis.Animation) => void,
): void {
  const elements = [...new Set([layer, ...effects.map(({ element }) => element)])];
  const earlier = elements.flatMap((element) => heldOn(element, players));
  const own = show.keyframes.length > 0 ? effects.flatMap((effect) => player.add(effect)) : [];
  const { delay = 0, duration = 0 } = getEffectTiming(show.timing);
  const start = () => {
    for (const animation of earlier) {
      animation.currentTime ??= 0;
    }
    const shown = own.map(opacityOf);
    earlier.forEach(takeOpacityFrom);
    own.forEach((animation, i) =>
      Number(duration) > 0 ? endAtStyleOpacity(animation, shown[i]!) : takeOpacityFrom(animation),
    );
  };
  if (begins && !(Number(delay) > 0)) {
    start();
  } else {
    void player
      .addKeyframes(layer, [], { ...show.timing, duration: "0s", iterations: 1, fill: "none" })
      .finished.then(start, () => undefined);
  }
  for (const animation of own) {
    animation.finished.then(
      () => {
        takeOpacityFrom(animation);
        settle(animation);
      },
      () => undefined,
    );
  }
}
