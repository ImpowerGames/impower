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
  Pick<Partial<LowerContext>, "layoutElementNames" | "textFallback">;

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

const isNonInlineDirectivePart = (part: StoryPart | undefined): boolean =>
  part?.kind === "directive" && !part.directive.inline;

const isNonInlineDirectiveObject = (
  objs: readonly ParsedObject[],
  index: number,
): boolean => {
  const obj = objs[index];
  if (!(obj instanceof PartObject)) return false;
  if (typeof obj.part === "object") {
    return (
      (obj.part.kind === "directive" || obj.part.kind === "directiveOpen") &&
      !obj.part.directive.inline
    );
  }
  if (obj.part === "directiveClose") {
    let depth = 0;
    for (let j = index - 1; j >= 0; j -= 1) {
      const prev = objs[j];
      if (!(prev instanceof PartObject)) continue;
      if (prev.part === "directiveClose") depth += 1;
      else if (typeof prev.part === "object" && prev.part.kind === "directiveOpen") {
        if (depth === 0) return !prev.part.directive.inline;
        depth -= 1;
      }
    }
    return true;
  }
  return false;
};

function stripDirectiveSeparators(parts: readonly StoryPart[]): StoryPart[] {
  const out: StoryPart[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (part.kind === "text" && !part.text.trim()) {
      const prev = out.at(-1);
      const next = parts[i + 1];
      if (!prev || !next || isNonInlineDirectivePart(prev) || isNonInlineDirectivePart(next)) {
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
        if (
          i > 0 &&
          i + 1 < objs.length &&
          !isNonInlineDirectiveObject(objs, i - 1) &&
          !isNonInlineDirectiveObject(objs, i + 1)
        ) {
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
    !isNonInlineDirectiveObject(out, out.length - 1) &&
    lastDirective.to < name.from
  ) {
    const gap = ctx.read(lastDirective.to, name.from);
    if (gap) out.push(new Text(gap));
  }
  out.push(...pieceObjects(nameParts));
  return out;
}

function readCueParentheticalParts(
  parenthetical: SyntaxNode,
  ctx: SourceReader,
): StoryPart[] {
  let openEnd: number | undefined;
  let closeStart: number | undefined;
  for (let child = parenthetical.firstChild; child; child = child.nextSibling) {
    const text = ctx.read(child.from, child.to);
    if (openEnd === undefined && text === "(") {
      openEnd = child.to;
    } else if (text === ")") {
      closeStart = child.from;
    }
  }
  if (openEnd === undefined || closeStart === undefined || closeStart <= openEnd) {
    return [];
  }
  return trimParts(
    piecesToParts(readStoryParts(parenthetical, openEnd, closeStart, ctx)),
    { throughDirectives: true },
  );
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
  const parentheticalRuns = parenthetical ? readCueParentheticalParts(parenthetical, ctx) : [];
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
    !isNonInlineDirectivePart(directiveRuns.at(-1)) &&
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
