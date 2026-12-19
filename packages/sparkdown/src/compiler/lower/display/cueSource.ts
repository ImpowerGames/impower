import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { type SyntaxNode } from "@lezer/common";
import { joinParts, trimParts, type StoryCue, type StoryPart } from "../../../display/storyParts";
import type { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { cueVariant } from "../../syntax/dialogue";
import type { LowerContext } from "../context";
import { processDisplayBody } from "./displaySegments";
import { readStoryParts, type PartPiece } from "./displaySpans";
import { PartObject, pieceObjects } from "./partObjects";

export type LoweredCue = StoryCue & { nameObjects?: ParsedObject[] };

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

function lowerCueNameObjects(
  directives: readonly SyntaxNode[],
  name: SyntaxNode | null,
  ctx: LowerContext,
): ParsedObject[] {
  let depth = 0;
  const out: ParsedObject[] = [];
  for (const found of directives) {
    const objs = processDisplayBody(found, found.from, found.to, ctx, "inline", {
      divertTail: { objects: [], bodyIndex: -1 },
    });
    for (const obj of objs) {
      if (obj instanceof PartObject) {
        if (typeof obj.part === "object" && obj.part.kind === "directiveOpen") depth += 1;
        else if (obj.part === "directiveClose") depth = Math.max(0, depth - 1);
        out.push(obj);
      } else if (depth > 0 || !(obj instanceof Text) || obj.text.trim()) {
        out.push(obj);
      }
    }
  }
  const nameParts = name ? trimParts(nodeParts(name, ctx), { throughDirectives: true }) : [];
  out.push(...pieceObjects(nameParts));
  return out;
}

export function readCueNode(
  node: SyntaxNode,
  ctx: SourceReader | LowerContext,
): LoweredCue | null {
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
  const hasTextDirective =
    "lineNumber" in ctx &&
    directives.some((found) => Boolean(getDescendent("TextDirective", found)));
  return {
    name: trimParts(
      joinParts(
        ...directives.map((found) => nodeParts(found, ctx).filter((run) => run.kind !== "text" || run.text.trim())),
        name ? nodeParts(name, ctx) : [],
      ),
      { throughDirectives: true },
    ),
    ...(hasTextDirective ? { nameObjects: lowerCueNameObjects(directives, name ?? null, ctx) } : {}),
    ...(speakerName ? { speaker: speakerName } : {}),
    ...(parentheticalRuns.length > 0 ? { parenthetical: parentheticalRuns } : {}),
    ...(variant ? { variant } : {}),
  };
}
