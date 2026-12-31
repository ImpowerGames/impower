import type AnimationPlayer from "../../../../spark-dom/src/classes/AnimationPlayer";
import { finite } from "../../../../spark-dom/src/classes/PresencePlayer";
import { tickAround } from "../../../../spark-dom/src/utils/tickWithPage";
import { playsForward } from "../../../../spark-engine/src/game/modules/ui/utils/playsForward";
import { isLayerTimer, writtenKeyframes } from "../utils/layerSteps";

export interface PictureSteps {
  layer: Element;
  pictures: readonly Element[];
  steps: readonly Animation[];
  leaves: readonly Animation[];
}

export interface PictureSwapsHost {
  pictures(layer: HTMLElement): readonly Element[];
  bending(): readonly Element[];
  drawing(): readonly Element[];
  gated(): boolean;
}

export interface PlayedPictures {
  players: readonly AnimationPlayer[];
  entering: ReadonlyMap<HTMLElement, readonly Animation[]>;
  exiting: ReadonlyMap<HTMLElement, readonly Animation[]>;
  hides: readonly Animation[];
}

const targetOf = (animation: Animation): Element | null | undefined => (animation.effect as KeyframeEffect | null)?.target;

const takesTime = (animation: Animation): boolean => Number(animation.effect?.getComputedTiming?.().activeDuration ?? 0) > 0;

const ended = ({ playState }: Animation): boolean => playState === "finished" || playState === "idle";

const fades = (animation: Animation): boolean => finite(animation) && takesTime(animation) && !ended(animation);

const opacityAt = (animation: Animation, end: 0 | 1): unknown => {
  const keyframes = writtenKeyframes(animation);
  const edge = end === 1 ? keyframes.at(-1) : keyframes.length > 1 ? keyframes[0] : undefined;
  return (edge?.offset ?? end) === end ? edge?.["opacity"] : undefined;
};

const meetsNothing = (animation: Animation, leaves: boolean): boolean => {
  const { direction, iterations = 1 } = animation.effect?.getTiming?.() ?? {};
  const forward = playsForward(direction, leaves ? Math.max(0, Math.ceil(iterations) - 1) : 0);
  const opacity = opacityAt(animation, forward === leaves ? 1 : 0);
  return opacity !== undefined && Number(opacity) === 0;
};

const fadesIn = (element: Element): boolean =>
  (element.getAnimations?.() ?? []).some((animation) => fades(animation) && meetsNothing(animation, false));

const shows = (element: Element): boolean =>
  element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ||
  (element.ownerDocument.defaultView?.getComputedStyle(element).display === "contents" && Array.from(element.children).some(shows));

export class PictureSwaps {
  protected _waiting = new Map<Element, Set<Animation>>();

  protected _changed = new Set<Element>();

  protected _handed = new Set<Element>();

  protected _placed = new Set<Element>();

  constructor(protected readonly _host: PictureSwapsHost) {}

  played(layers: readonly HTMLElement[], { players, entering, exiting, hides }: PlayedPictures): void {
    for (const layer of layers) {
      const pictures = this._host.pictures(layer);
      const playedOn = (each: PlayedPictures["entering"]) => pictures.flatMap((picture) => each.get(picture as HTMLElement) ?? []);
      const exits = playedOn(exiting);
      this.note({
        layer,
        pictures,
        steps: [...players.flatMap(({ animations }) => animations), ...playedOn(entering), ...exits],
        leaves: [...hides, ...exits],
      });
    }
  }

  note({ layer, pictures, steps, leaves }: PictureSteps): void {
    const leaving = new Set(leaves);
    const gradual = steps.filter((step) => fades(step) && meetsNothing(step, leaving.has(step)));
    const arrivesSlowly = new Set(gradual.filter((step) => !leaving.has(step)).map(targetOf));
    const leavesSlowly = new Set(gradual.filter((step) => leaving.has(step)).map(targetOf));
    const still = pictures.some((picture) => !arrivesSlowly.has(picture) && !leavesSlowly.has(picture));
    const swaps = steps.filter((step) => {
      const target = targetOf(step);
      const leaves = leaving.has(step);
      return (
        !takesTime(step) &&
        !isLayerTimer(step) &&
        (target === layer ? leaves || still : pictures.some((picture) => picture === target)) &&
        !(leaves ? leavesSlowly : arrivesSlowly).has(target)
      );
    });
    if (swaps.some(ended)) {
      this.swapNow(layer);
    }
    swaps.filter((step) => !ended(step)).forEach((step) => this.wait(layer, step));
  }

  removing(contentEl: Element): void {
    if (contentEl.firstElementChild) {
      this.swapNow(contentEl);
    }
  }

  placing(element: Element, parent: Element): void {
    if (element.parentElement !== parent) {
      this._placed.add(element);
    }
  }

  revealed(elements: Iterable<Element>): void {
    for (const element of elements) {
      this._placed.add(element);
    }
  }

  removed(element: Element): void {
    this._placed.delete(element);
    const parent = element.parentElement;
    const handled = this._host.gated() ? this._changed : this._handed;
    if (parent && !handled.has(parent) && shows(element)) {
      this.swapNow(parent);
      handled.add(parent);
    }
  }

  frame(): void {
    this._handed.clear();
    tickAround([...this.changing(), ...this.arrivedIn()], true);
    if (!this._host.gated()) {
      this._placed.clear();
    }
  }

  changing(): Element[] {
    const layers = new Set([...this._changed, ...this._waiting.keys()]);
    return [...this._host.bending(), ...this._host.drawing(), ...[...layers].filter((layer) => layer.isConnected).flatMap((layer) => this.around(layer))];
  }

  starting(): Element[] {
    const changing = [...this.changing(), ...this.arrivedIn()];
    this._changed.clear();
    this._placed.clear();
    return changing;
  }

  clear(): void {
    this._handed.clear();
    this._placed.clear();
    this._waiting.clear();
    this._changed.clear();
  }

  protected arrivedIn(): Element[] {
    const parents = new Set<Element>();
    for (const element of this._placed) {
      const parent = element.parentElement;
      if (parent?.isConnected && !parents.has(parent) && !this._placed.has(parent) && shows(element) && !fadesIn(element)) {
        parents.add(parent);
      }
    }
    return [...parents];
  }

  protected swapNow(layer: Element): void {
    tickAround(this.around(layer));
    if (this._host.gated()) {
      this._changed.add(layer);
    }
  }

  protected around(layer: Element): Element[] {
    return [layer, ...this._host.pictures(layer as HTMLElement).filter((picture) => picture.getAnimations?.().some(fades))];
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
