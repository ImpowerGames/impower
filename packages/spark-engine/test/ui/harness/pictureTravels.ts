import type { PictureTravel, WriteImageInstruction, WriteImageParams } from "../../../src/game/modules/ui/classes/messages/WriteImageMessage";

export type TravellingInstruction = WriteImageInstruction & { travel?: Omit<PictureTravel, "instruction"> };

export const withTravels = <P extends Partial<Pick<WriteImageParams, "instructions" | "travels">>>(
  params: P,
): Omit<P, "instructions" | "travels"> & { instructions: TravellingInstruction[] } => {
  const { instructions = [], travels = [], ...rest } = params;
  return {
    ...rest,
    instructions: instructions.map((instruction, i) => {
      const found = travels.find((travel) => travel.instruction === i);
      if (!found) {
        return instruction;
      }
      const { instruction: _instruction, ...travel } = found;
      return { ...instruction, travel };
    }),
  };
};
