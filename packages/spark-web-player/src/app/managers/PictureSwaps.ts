import { finite } from "../../../../spark-dom/src/classes/PresencePlayer";

export interface PictureSteps {
  layer: Element;
  pictures: readonly Element[];
  steps: readonly Animation[];
  hides: readonly Animation[];
}

const targetOf = (animation: Animation): Element | null | undefined => (animation.effect as KeyframeEffect | null)?.target;

const takesTime = (animation: Animation): boolean => Number(animation.effect?.getComputedTiming?.().activeDuration ?? 0) > 0;

const ended = ({ playState }: Animation): boolean => playState === "finished" || playState === "idle";

const fades = (animation: Animation): boolean => finite(animation) && takesTime(animation) && !ended(animation);

export class PictureSwaps {
  protected _waiting = new Map<Element, Set<Animation>>();

  constructor(protected readonly _picturesOf: (layer: Element) => readonly Element[]) {}

  note({ layer, pictures, steps, hides }: PictureSteps): void {
    const fading = new Set(steps.filter(fades).map(targetOf));
    const still = pictures.filter((picture) => !fading.has(picture));
    for (const step of steps) {
      const target = targetOf(step);
      const swaps = target === layer ? hides.includes(step) || still.length > 0 : still.some((picture) => picture === target);
      if (swaps && !takesTime(step) && !ended(step)) {
        this.wait(layer, step);
      }
    }
  }

  swapping(): Element[] {
    return [...this._waiting.keys()].filter((layer) => layer.isConnected).flatMap((layer) => [layer, ...this._picturesOf(layer).filter((picture) => picture.getAnimations?.().some(fades))]);
  }

  clear(): void {
    this._waiting.clear();
  }

  protected wait(layer: Element, step: Animation): void {
    const waiting = this._waiting.get(layer) ?? new Set<Animation>();
    this._waiting.set(layer, waiting.add(step));
    const drop = () => {
      waiting.delete(step);
      if (waiting.size === 0 && this._waiting.get(layer) === waiting) {
        this._waiting.delete(layer);
      }
    };
    void step.finished.then(drop, drop);
  }
}
