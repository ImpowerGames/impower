import type { ImageInstruction } from "../../../core/types/Instruction";
import type { WriteImageInstruction } from "../classes/messages/WriteImageMessage";
import { layerShowDelay, type AnimationContext } from "./lineAnimations";

let lastArrival = 0;

export class LaterArrivals<E extends { id: string }> {
  readonly motions: Map<E, number>[] = [];

  readonly opens: boolean;

  protected _later: ImageInstruction[];

  protected _hides: boolean;

  protected _shows = new Map<ImageInstruction, Map<E, number>>();

  constructor(sequence: readonly ImageInstruction[], timed: boolean, context: AnimationContext | undefined) {
    const shows = sequence
      .filter((event) => event.control === "show")
      .flatMap((event) => {
        const delay = layerShowDelay(context, event);
        return delay === undefined ? [] : [{ event, later: (timed && !event.startsWithLine) || delay > 0 }];
      });
    this.opens = shows.some(({ later }) => !later);
    this._later = shows.filter(({ later }) => later).map(({ event }) => event);
    this._hides = sequence.some((event) => event.control === "hide" && !event.assets?.length);
  }

  waits(element: E, shown: boolean): boolean {
    const waits = !shown && !this.opens && this._later.length > 0;
    if (waits || this._hides) {
      for (const event of this._later) {
        this.arrivalsAt(event).set(element, ++lastArrival);
      }
    }
    return waits;
  }

  into(sequence: readonly ImageInstruction[], instructions: WriteImageInstruction[]): WriteImageInstruction[] {
    return instructions.map((instruction, i) => {
      const arrivals = this._shows.get(sequence[i]!);
      return arrivals
        ? { ...instruction, arrivals: [...arrivals].map(([element, id]) => ({ element: element.id, id })) }
        : instruction;
    });
  }

  protected arrivalsAt(event: ImageInstruction): Map<E, number> {
    let arrivals = this._shows.get(event);
    if (!arrivals) {
      arrivals = new Map();
      this._shows.set(event, arrivals);
      this.motions.push(arrivals);
    }
    return arrivals;
  }
}
