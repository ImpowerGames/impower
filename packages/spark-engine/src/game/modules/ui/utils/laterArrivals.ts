import { PRESENCE_ATTRIBUTE, PRESENCE_WAITING } from "../../../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import type { ImageInstruction } from "../../../core/types/Instruction";
import type { WriteImageInstruction } from "../classes/messages/WriteImageMessage";
import { layerShowDelay, type AnimationContext } from "./lineAnimations";

interface LayerStep {
  event: ImageInstruction;
  afterWords: boolean;
  delay: number;
}

const isLater = ({ afterWords, delay }: LayerStep): boolean => afterWords || delay > 0;

let lastArrival = 0;

export class LaterArrivals<E extends { id: string }> {
  readonly motions: Map<E, number>[] = [];

  protected _steps: LayerStep[];

  protected _shows = new Map<ImageInstruction, Map<E, number>>();

  constructor(sequence: readonly ImageInstruction[], timed: boolean, context: AnimationContext | undefined) {
    this._steps = sequence
      .filter((event) => event.control === "show" || (event.control === "hide" && !event.assets?.length))
      .map((event) => ({
        event,
        afterWords: timed && !event.startsWithLine,
        delay: event.control === "show" ? layerShowDelay(context, event) : (event.after ?? 0),
      }))
      .sort((a, b) => Number(a.afterWords) - Number(b.afterWords) || a.delay - b.delay);
  }

  waits(element: E, shown: boolean): boolean {
    let visible = shown;
    let waits: boolean | undefined;
    for (const step of this._steps) {
      const shows = step.event.control === "show";
      if (shows && !visible) {
        waits ??= !shown && isLater(step);
        if (isLater(step)) {
          this.arrivalsAt(step.event).set(element, ++lastArrival);
        }
      }
      visible = shows;
    }
    return waits ?? false;
  }

  mark(waits: boolean, mark: Record<string, string | null>): Record<string, string | null> {
    return waits ? { ...mark, [PRESENCE_ATTRIBUTE]: PRESENCE_WAITING } : mark;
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
