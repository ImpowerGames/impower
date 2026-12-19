import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { type SyntaxNode } from "@lezer/common";
import { joinParts, trimParts, type StoryCue, type StoryPart } from "../../../display/storyParts";
import { cueVariant } from "../../syntax/dialogue";
import type { LowerContext } from "../context";
import { readStoryParts, type PartPiece } from "./displaySpans";

type SourceReader = Pick<LowerContext, "read"> &
  Pick<Partial<LowerContext>, "layoutElementNames">;

function piecesToParts(pieces: readonly PartPiece[]): StoryPart[] {
  return joinParts(
    pieces.map((piece): StoryPart => (typeof piece === "string" ? { kind: "text", text: piece } : piece)),
  );
}

const nodeParts = (node: SyntaxNode, ctx: SourceReader): StoryPart[] =>
  piecesToParts(readStoryParts(node, node.from, node.to, ctx));

export function readCueNameParts(
  node: SyntaxNode,
  ctx: SourceReader,
): StoryPart[] {
  return trimParts(nodeParts(node, ctx), { throughDirectives: true });
}

export function readCueNode(
  node: SyntaxNode,
  ctx: SourceReader,
): StoryCue | null {
  const cue = getDescendent("DialogueCharacter", node);
  if (!cue) return null;
  const name = getDescendent("DialogueCharacterName", cue);
  const directives = getDescendents("DialogueCharacterDirectives", cue).filter((found) => found.to <= cue.to);
  const speaker = getDescendent("DialogueCharacterSpeaker", cue);
  const parenthetical = getDescendent("DialogueCharacterParenthetical", cue);
  const position = getDescendent("DialogueCharacterPositionContent", cue);
  const variant = position ? cueVariant(ctx.read(position.from, position.to)) : undefined;
  const parentheticalRuns = parenthetical ? trimParts(nodeParts(parenthetical, ctx), { throughDirectives: true }) : [];
  const speakerName = speaker ? ctx.read(speaker.from, speaker.to).trim() : "";
  return {
    name: trimParts(
      joinParts(
        ...directives.map((found) => nodeParts(found, ctx).filter((run) => run.kind !== "text" || run.text.trim())),
        name ? nodeParts(name, ctx) : [],
      ),
      { throughDirectives: true },
    ),
    ...(speakerName ? { speaker: speakerName } : {}),
    ...(parentheticalRuns.length > 0 ? { parenthetical: parentheticalRuns } : {}),
    ...(variant ? { variant } : {}),
  };
}
