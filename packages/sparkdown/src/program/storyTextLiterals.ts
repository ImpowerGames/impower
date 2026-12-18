import { STORY_TEXT_KEY, deepFreeze, storyTextOf, type StoryPart, type StoryText } from "../display/storyParts";
import { PartsValue } from "../runtime/PartsValue";
import { isLiteralTable, type Literal, type LiteralTable } from "./startingValueLiterals";

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

const literalOfJson = (json: Json): Literal => {
  if (json === null || typeof json !== "object") return json;
  if (Array.isArray(json)) return { entries: json.map((item) => ({ value: literalOfJson(item) })) };
  return {
    entries: Object.entries(json as { readonly [key: string]: Json }).map(([key, value]) => ({ key, value: literalOfJson(value) })),
  };
};

const jsonOfLiteral = (literal: Literal): Json => {
  if (!isLiteralTable(literal)) return literal;
  if (literal.entries.every((entry) => !("key" in entry))) return literal.entries.map((entry) => jsonOfLiteral(entry.value));
  const json: Record<string, Json> = {};
  for (const entry of literal.entries) {
    if (!("key" in entry) || isLiteralTable(entry.key)) return null;
    json[String(entry.key)] = jsonOfLiteral(entry.value);
  }
  return json;
};

export const storyTextLiteral = (parts: StoryText): LiteralTable =>
  literalOfJson({ [STORY_TEXT_KEY]: parts as unknown as Json }) as LiteralTable;

export const storyTextOfLiteral = (literal: LiteralTable): PartsValue | undefined => {
  const [entry, ...rest] = literal.entries;
  if (!entry || rest.length > 0 || !("key" in entry) || entry.key !== STORY_TEXT_KEY) return undefined;
  const parts = storyTextOf(jsonOfLiteral(literal));
  return parts ? new PartsValue(deepFreeze<StoryPart[]>([...parts])) : undefined;
};
