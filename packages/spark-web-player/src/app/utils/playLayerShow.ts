import AnimationPlayer, { getEffectTiming, type AnimationEffect } from "../../../../spark-dom/src/classes/AnimationPlayer";
import { drivenByStyle } from "../../../../spark-dom/src/classes/PresencePlayer";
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
  const release = () => earlier.forEach(takeOpacityFrom);
  const { delay = 0, duration = 0 } = getEffectTiming(show.timing);
  const atOnce = begins && !(Number(delay) > 0) && !(Number(duration) > 0);
  if (atOnce) {
    release();
  }
  if (show.keyframes.length === 0) {
    if (!atOnce) {
      void player.addKeyframes(layer, [], show.timing).finished.then(release, () => undefined);
    }
    return;
  }
  const own = effects.flatMap((effect) => player.add(effect));
  const arrives = () => layer.hasAttribute(PRESENCE_ATTRIBUTE);
  if (atOnce && arrives()) {
    own.forEach(takeOpacityFrom);
  }
  for (const animation of own) {
    animation.finished.then(
      () => {
        release();
        if (arrives()) {
          takeOpacityFrom(animation);
        }
        settle(animation);
      },
      () => undefined,
    );
  }
}
