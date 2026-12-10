import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { joinRuns, trimRuns, type DisplayCue, type DisplayRun } from "../../../display/displayRuns";
import { cueVariant } from "../../utils/readCue";
import type { LowerContext } from "../context";
import { readDisplayRuns, type RunPiece } from "./displaySpans";

type SourceReader = Pick<LowerContext, "read">;

const unescaped = (text: string): string => text.replace(/\\(.)/gs, "$1");

export function piecesToRuns(pieces: readonly RunPiece[]): DisplayRun[] {
  return joinRuns(
    pieces.map((piece): DisplayRun => (typeof piece === "string" ? { kind: "text", text: unescaped(piece) } : piece)),
  );
}

const nodeRuns = (node: SyntaxNode, ctx: SourceReader): DisplayRun[] =>
  piecesToRuns(readDisplayRuns(node, node.from, node.to, ctx));

export function readCueNode(
  node: SyntaxNode,
  ctx: SourceReader,
): DisplayCue | null {
  const cue = getDescendent("DialogueCharacter", node);
  const name = cue && getDescendent("DialogueCharacterName", cue);
  if (!cue || !name) return null;
  const directives = getDescendent("DialogueCharacterDirectives", cue);
  const speaker = getDescendent("DialogueCharacterSpeaker", cue);
  const parenthetical = getDescendent("DialogueCharacterParenthetical", cue);
  const position = getDescendent("DialogueCharacterPositionContent", cue);
  const variant = position ? cueVariant(ctx.read(position.from, position.to)) : undefined;
  const parentheticalRuns = parenthetical ? trimRuns(nodeRuns(parenthetical, ctx)) : [];
  const speakerName = speaker ? ctx.read(speaker.from, speaker.to).trim() : "";
  return {
    name: trimRuns(joinRuns(directives ? nodeRuns(directives, ctx) : [], nodeRuns(name, ctx))),
    ...(speakerName ? { speaker: speakerName } : {}),
    ...(parentheticalRuns.length > 0 ? { parenthetical: parentheticalRuns } : {}),
    ...(variant ? { variant } : {}),
  };
}
