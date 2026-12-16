import { MORPH_PICK_NONE } from "../../morph/types";
import type { DirectiveWord, SourceDirective } from "./readDirective";

export interface MorphClause {
  keyword: DirectiveWord;
  value?: DirectiveWord;
}

export function morphClauseOf(directive: SourceDirective): MorphClause | undefined {
  if (directive.kind !== "image") return undefined;
  const clause = [...directive.clauses].reverse().find((clause) => clause.word.text === "morph");
  return clause ? { keyword: clause.word, ...(clause.value ? { value: clause.value } : {}) } : undefined;
}

export const isBuiltinMorphName = (name: string): boolean => name.startsWith("$");

export const unknownMorphMessage = (name: string): string =>
  `No morph named \`${name}\`. A \`morph\` clause names a speech morph, or \`${MORPH_PICK_NONE}\` to play none.`;
