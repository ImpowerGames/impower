import { deepFreeze, joinParts, sameShownParts, shownText, valuePart, type StoryPart, type StoryText } from "../display/storyParts";
import type { InkObject } from "./Object";
import { PartsValue } from "./PartsValue";
import { FloatValue, IntValue, StringValue } from "./Value";

const textOf = (operand: InkObject | null | undefined, numberText: (value: number) => string): StoryText | null => {
  if (operand instanceof PartsValue) return operand.parts;
  if (operand instanceof StringValue) return [valuePart(operand.value ?? "")];
  if (operand instanceof IntValue || operand instanceof FloatValue) return [valuePart(numberText(operand.value ?? 0))];
  return null;
};

export const joinedStoryText = (
  operands: readonly (InkObject | null | undefined)[],
  numberText: (value: number) => string,
): PartsValue | null => {
  if (!operands.some((operand) => operand instanceof PartsValue)) return null;
  const texts: StoryText[] = [];
  for (const operand of operands) {
    const text = textOf(operand, numberText);
    if (!text) return null;
    texts.push(text);
  }
  return new PartsValue(deepFreeze<StoryPart[]>(joinParts(...texts)));
};

export const joinedStoryTextList = (
  items: readonly (InkObject | null | undefined)[],
  separator: PartsValue | StringValue | null,
  numberText: (value: number) => string,
): PartsValue | null => {
  const texts: StoryText[] = [];
  for (const [index, item] of items.entries()) {
    if (index > 0 && separator) texts.push(textOf(separator, numberText)!);
    const text = textOf(item, numberText);
    if (!text) return null;
    texts.push(text);
  }
  return new PartsValue(deepFreeze<StoryPart[]>(joinParts(...texts)));
};

export const sameStoryText = (a: PartsValue, b: PartsValue): boolean => sameShownParts(a.parts, b.parts);

export const storyTextLength = (text: PartsValue): number => shownText(text.parts).length;
