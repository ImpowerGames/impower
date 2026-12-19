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

const isDirectiveObject = (obj: ParsedObject | undefined): boolean =>
  obj instanceof PartObject &&
  (obj.part === "directiveClose" ||
    (typeof obj.part === "object" &&
      (obj.part.kind === "directive" || obj.part.kind === "directiveOpen")));

function stripDirectiveSeparators(parts: readonly StoryPart[]): StoryPart[] {
  const out: StoryPart[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (part.kind === "text" && !part.text.trim()) {
      const prev = out.at(-1);
      const next = parts[i + 1];
      if (!prev || !next || prev.kind === "directive" || next.kind === "directive") {
        continue;
      }
    }
    out.push(part);
  }
  return out;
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
    for (let i = 0; i < objs.length; i += 1) {
      const obj = objs[i]!;
      if (obj instanceof PartObject) {
        if (typeof obj.part === "object" && obj.part.kind === "directiveOpen") depth += 1;
        else if (obj.part === "directiveClose") depth = Math.max(0, depth - 1);
        out.push(obj);
      } else if (depth === 0 && obj instanceof Text && !obj.text.trim()) {
        const prev = objs[i - 1];
        const next = objs[i + 1];
        if (prev && next && !isDirectiveObject(prev) && !isDirectiveObject(next)) {
          out.push(obj);
        }
      } else {
        out.push(obj);
      }
    }
  }
  const lastDirective = directives.at(-1);
  const nameParts = name ? trimParts(nodeParts(name, ctx), { throughDirectives: true }) : [];
  if (
    lastDirective &&
    name &&
    nameParts.length > 0 &&
    out.length > 0 &&
    !isDirectiveObject(out.at(-1)) &&
    lastDirective.to < name.from
  ) {
    const gap = ctx.read(lastDirective.to, name.from);
    if (gap) out.push(new Text(gap));
  }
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
    directives.some((found) => Boolean(getDescendent("TextDirective", found))) &&
    typeof (ctx as Partial<LowerContext>).lineNumber === "function";
  const directiveRuns = joinParts(...directives.map((found) => stripDirectiveSeparators(nodeParts(found, ctx))));
  const nameRuns = name ? nodeParts(name, ctx) : [];
  const lastDirective = directives.at(-1);
  const gapRuns: StoryPart[] =
    lastDirective &&
    name &&
    nameRuns.length > 0 &&
    directiveRuns.length > 0 &&
    directiveRuns.at(-1)!.kind !== "directive" &&
    lastDirective.to < name.from
      ? [{ kind: "text", text: ctx.read(lastDirective.to, name.from) }]
      : [];
  return {
    name: trimParts(
      joinParts(directiveRuns, gapRuns, nameRuns),
      { throughDirectives: true },
    ),
    ...(hasTextDirective ? { nameObjects: lowerCueNameObjects(directives, name ?? null, ctx as LowerContext) } : {}),
    ...(speakerName ? { speaker: speakerName } : {}),
    ...(parentheticalRuns.length > 0 ? { parenthetical: parentheticalRuns } : {}),
    ...(variant ? { variant } : {}),
  };
}
