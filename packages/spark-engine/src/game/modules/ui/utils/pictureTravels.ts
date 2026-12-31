import type { ImageInstruction } from "../../../core/types/Instruction";
import type { PictureTravel } from "../classes/messages/WriteImageMessage";

export const travelStart = ({ after }: Pick<ImageInstruction, "after">): number => after ?? 0;

export const startsLast = (event: Pick<ImageInstruction, "after">, latest = -Infinity): boolean => travelStart(event) >= latest;

export const redirects = ({ control, assets }: ImageInstruction): boolean => control === "animate" && !assets?.length;

export interface WrittenTravel {
  travel: PictureTravel;
  start: number;
  lasts: boolean;
  stretch: number;
}

const replaces = (later: WrittenTravel, earlier: WrittenTravel): boolean =>
  later.stretch === earlier.stretch && later.start === earlier.start && (earlier.lasts || !later.lasts);

export const resolveTravels = (written: readonly WrittenTravel[]): PictureTravel[] =>
  written
    .filter((each, i) => !written.slice(i + 1).some((later) => replaces(later, each)))
    .sort((a, b) => a.start - b.start)
    .map(({ travel }) => travel);
