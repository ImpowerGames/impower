import type { TextEffect } from "@impower/sparkdown/src/compiler/types";

export type WriteParams = {
  target: string;
  instructions: any[];
  instant?: boolean;
  shown?: number;
  elements?: string[];
  textEffects?: Record<string, TextEffect>;
};

export const typesLetters = ({ instructions, instant, shown = 0 }: WriteParams): boolean =>
  !instant && instructions.slice(shown).some((instruction) => (instruction.after ?? 0) > 0);
