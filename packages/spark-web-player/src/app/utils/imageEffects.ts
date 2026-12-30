import type AnimationPlayer from "../../../../spark-dom/src/classes/AnimationPlayer";
import { resolveAnimationTargets } from "../../../../spark-dom/src/utils/resolveAnimationTargets";
import type { Animation } from "../../../../spark-engine/src/game/modules/ui/types/Animation";

export interface ImageEffect {
  element: HTMLElement;
  animations: Animation[];
  after?: AnimationPlayer;
}

export const addAnimationEffects = (
  effects: ImageEffect[],
  element: HTMLElement,
  animations: Animation[] | undefined,
  after?: AnimationPlayer,
): void => {
  if (!animations?.length) {
    return;
  }
  for (const animation of animations) {
    for (const el of resolveAnimationTargets(element, animation.target?.$name)) {
      effects.push({ element: el, animations: [animation], after });
    }
  }
};
