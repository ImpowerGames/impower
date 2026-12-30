import type { Element } from "../classes/helpers/Element";
import type { BeatComposer } from "../compose/BeatComposer";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { SwapGroups } from "../compose/SwapGroups";
import type { ElementTree } from "../tree/ElementTree";
import type { CastChannel } from "./CastChannel";
import type { StreamChannel } from "./StreamChannel";

export interface WriteTargetParts {
  readonly tree: Pick<ElementTree, "elementsCalled">;
  readonly composer: Pick<BeatComposer, "composing">;
  readonly timeline: Pick<PresenceTimeline, "retiring">;
  readonly streams: Pick<StreamChannel, "active">;
  readonly casts: Pick<CastChannel, "active">;
  readonly swaps: Pick<SwapGroups, "known">;
}

export class WriteTargets {
  constructor(protected readonly _parts: WriteTargetParts) {}

  namesElements(target: string, elements: readonly Element[]): boolean {
    const { tree, composer, timeline, streams, casts, swaps } = this._parts;
    const name = target.split("#")[0]!;
    return (
      composer.composing ||
      timeline.retiring.size > 0 ||
      streams.active ||
      casts.active ||
      swaps.known ||
      elements.some((el) => el.name !== name) ||
      elements.length !== tree.elementsCalled(name).length
    );
  }
}
