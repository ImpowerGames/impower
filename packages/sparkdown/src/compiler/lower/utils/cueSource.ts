import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import type { SparkdownNodeName } from "../../types/SparkdownNodeName";
import type { LowerContext } from "../context";
import { readStyledSource } from "./displaySpans";

const CUE_PARTS: readonly SparkdownNodeName[] = [
  "DialogueCharacterPosition",
  "DialogueCharacterParenthetical",
  "DialogueCharacterSpeaker",
  "DialogueCharacterName",
  "DialogueCharacterDirectives",
];

export function readCueSource(
  node: SyntaxNode,
  ctx: Pick<LowerContext, "read">,
): string | null {
  const cue = getDescendent("DialogueCharacter", node);
  const head =
    cue &&
    (getDescendent("DialogueCharacterDirectives", cue) ??
      getDescendent("DialogueCharacterName", cue));
  if (!cue || !head) return null;
  const to = Math.max(
    ...CUE_PARTS.map((part) => getDescendent(part, cue)?.to ?? head.to),
  );
  return readStyledSource(cue, head.from, to, ctx).trim();
}
