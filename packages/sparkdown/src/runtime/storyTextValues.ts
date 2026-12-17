import { deepFreeze, joinParts, sameParts, shownText, valuePart, type StoryPart, type StoryText } from "../display/storyParts";
import type { InkObject } from "./Object";
import { PartsValue } from "./PartsValue";
import { FloatValue, IntValue, StringValue } from "./Value";

export const joinedStoryText = (
  operands: readonly (InkObject | null | undefined)[],
  numberText: (value: number) => string,
): PartsValue | null => {
  if (!operands.some((operand) => operand instanceof PartsValue)) return null;
  const texts: StoryText[] = [];
  for (const operand of operands) {
    if (operand instanceof PartsValue) texts.push(operand.parts);
    else if (operand instanceof StringValue) texts.push([valuePart(operand.value ?? "")]);
    else if (operand instanceof IntValue || operand instanceof FloatValue) texts.push([valuePart(numberText(operand.value ?? 0))]);
    else return null;
  }
  return new PartsValue(deepFreeze<StoryPart[]>(joinParts(...texts)));
};

export const sameStoryText = (a: PartsValue, b: PartsValue): boolean => sameParts(a.parts, b.parts);

export const storyTextLength = (text: PartsValue): number => shownText(text.parts).length;
