import type { ImageInstruction } from "../../../core/types/Instruction";
import type { PictureTravel, WriteImageParams } from "../classes/messages/WriteImageMessage";
import type { PictureResolver } from "../media/PictureResolver";
import type { PictureView } from "./pictureSequence";

export const travelStart = ({ after }: Pick<ImageInstruction, "after">): number => after ?? 0;

export const startsLast = (event: Pick<ImageInstruction, "after">, latest = -Infinity): boolean => travelStart(event) >= latest;

export const redirects = ({ control, assets }: ImageInstruction): boolean => control === "animate" && !assets?.length;

interface WrittenTravel {
  travel: PictureTravel;
  start: number;
  lasts: boolean;
  stretch: number;
}

const replaces = (later: WrittenTravel, earlier: WrittenTravel): boolean =>
  later.stretch === earlier.stretch && later.start === earlier.start && (earlier.lasts || !later.lasts);

const resolveTravels = (written: readonly WrittenTravel[]): PictureTravel[] =>
  written
    .filter((each, i) => !written.slice(i + 1).some((later) => replaces(later, each)))
    .sort((a, b) => a.start - b.start)
    .map(({ travel }) => travel);

export class TravelGatherer {
  protected _written: WrittenTravel[] = [];

  protected _stretch = 0;

  constructor(
    protected _pictures: Pick<PictureResolver, "getFraming" | "getTravelTiming">,
    protected _instant: boolean,
  ) {}

  add(event: ImageInstruction, view: PictureView, instruction: number): void {
    if (!redirects(event)) {
      this._stretch += 1;
      return;
    }
    if (!event.to || !view.picture) {
      return;
    }
    const framing = this._instant ? view.framing : this._pictures.getFraming(event.to);
    this._written.push({
      travel: { instruction, ...(framing ? { framing } : {}), timing: this._pictures.getTravelTiming(event, this._instant) },
      start: this._instant ? 0 : travelStart(event),
      lasts: !this._instant && (event.over ?? 0) > 0,
      stretch: this._stretch,
    });
  }

  resolved(): Pick<WriteImageParams, "travels"> {
    return this._written.length > 0 ? { travels: resolveTravels(this._written) } : {};
  }
}
