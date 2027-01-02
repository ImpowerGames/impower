import { type SyntaxNode, Tree } from "@lezer/common";
import GRAMMAR_DEFINITION from "../../../sparkdown/language/sparkdown.language-grammar.json";
import type { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { cueVariant, frontMatterFieldParts, isControlledTextDirective, readSkipping } from "@impower/sparkdown/src/compiler/syntax";
import {
  isTextPart,
  joinParts,
  plainText,
  splitPartLines,
  trimParts,
  type PrintedPart,
} from "../../../sparkdown/src/display/storyParts";
import { TextmateGrammarParser } from "../../../textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { ScreenplayToken } from "../types/ScreenplayToken";
import { MetadataTokenType } from "../types/ScreenplayTokenType";
import {
  ALTERNATOR_BLOCKS,
  ALTERNATOR_SEPARATOR,
  GLUED_ALTERNATOR_BLOCKS,
  gluedAlternatorJoin,
  IF_BLOCK,
  IF_BRANCHES,
  markAlternatives,
  separatorBlock,
} from "../utils/alternativeMarks";
import { isLineWords, isStandaloneBareParenthetical, printedLineStart } from "../utils/leadingLinePieces";
import { insertedAt, UNPLACED } from "../utils/printedPosition";
import { blankLineTest } from "../utils/printsAsBlankLine";
import { type OpenTag, openTagsBefore, readStyled, withTagsRestored } from "../utils/readStyled";
import { styledLength, textParts, trimmedCounts } from "../utils/styledParts";
import { isRootFunctionName } from "../utils/rootFunctionName";

const COMPILER_FIELDS = new Set(["typecheck"]);

const SAME_LINE_TEXT_SEPARATORS = new Set([
  "SparkdownBlockComment",
  "SparkdownBlockCommentOnLine",
]);

const TITLE_COMMENTS = new Set(["SparkdownBlockComment", "SparkdownInlineComment", "LuauBlockComment", "LuauLineComment", "LuauDocLineComment"]);

const TEXT_UNPRINTED = new Set(["Glue", "SparkdownBlockComment", "Divert"]);

const CHOICE_UNPRINTED = new Set(["ChoiceLabelLine", "SparkdownBlockComment", "SparkdownInlineComment", "Divert", "Tags", "Tag"]);

const ARM_UNPRINTED = new Set(["ArmTag", "ArmDivert", "ArmTunnel", "ArmUnknown", "ArmLineComment", "SparkdownBlockComment", "SparkdownInlineComment"]);

const TOKENS_ON_LEAVE = new Set(["DialogueCharacter", "Choice"]);

const GLUED_ARM = "LuauSparkdownInlineGluedAlternatorArm";

interface JoinedPositions {
  readonly parts: readonly Positions[];
  readonly length: number;
}

type Positions = readonly number[] | JoinedPositions;

interface Reading {
  text: string;
  styled: PrintedPart[];
  at?: Positions;
}

const NO_TEXT: Reading = { text: "", styled: [] };

const NEWLINE: Reading = { text: "\n", styled: textParts("\n") };

const isFlat = (positions: Positions): positions is readonly number[] => Array.isArray(positions);

const flatten = (positions: Positions): number[] => {
  const flat: number[] = [];
  const pending: Positions[] = [positions];
  while (pending.length > 0) {
    const next = pending.pop()!;
    if (isFlat(next)) {
      for (const position of next) flat.push(position);
    } else {
      for (let index = next.parts.length - 1; index >= 0; index--) pending.push(next.parts[index]!);
    }
  }
  return flat;
};

const withoutLast = (positions: Positions): Positions => {
  if (isFlat(positions)) return positions.slice(0, -1);
  const parts = positions.parts.filter((part) => part.length > 0);
  const last = parts.pop();
  if (!last) return [];
  return { parts: [...parts, withoutLast(last)], length: positions.length - 1 };
};

const placedOf = (reading: { styled: readonly PrintedPart[]; at?: Positions }): Positions =>
  reading.at ?? new Array<number>(styledLength(reading.styled)).fill(UNPLACED);

const join = (...parts: Reading[]): Reading => {
  let text = "";
  for (const part of parts) {
    text += part.text;
  }
  const styled = joinParts(...parts.map((part) => part.styled));
  return parts.some((part) => part.at)
    ? { text, styled, at: { parts: parts.map(placedOf), length: styledLength(styled) } }
    : { text, styled };
};

const printsNothing = (line: readonly PrintedPart[]) =>
  !line.some((run) => run.kind === "source") && plainText(line).trim() === "";

const withoutUnprintedCodes = (
  styled: PrintedPart[],
  at: number[] | undefined,
): { styled: PrintedPart[]; at?: number[] } => {
  const lines = splitPartLines(styled);
  if (!lines.some((line) => line.some((run) => !isTextPart(run)) && printsNothing(line))) {
    return at ? { styled, at } : { styled };
  }
  const kept = joinParts(
    ...lines.map((line, number) => [
      ...(printsNothing(line) ? line.filter(isTextPart) : line),
      ...(number < lines.length - 1 ? textParts("\n") : []),
    ]),
  );
  return at ? { styled: kept, at } : { styled: kept };
};

const flatReading = <T extends { at?: Positions }>(reading: T): Omit<T, "at"> & { at?: number[] } =>
  reading.at ? { ...reading, at: flatten(reading.at) } : (reading as Omit<T, "at">);

const plain = (text: string): Reading => ({ text, styled: textParts(text) });

const trimReading = (
  reading: { styled: PrintedPart[]; at?: Positions },
  options: { start?: boolean; end?: boolean } = {},
): { styled: PrintedPart[]; at?: number[] } => {
  const styled = trimParts(reading.styled, options);
  if (!reading.at) return { styled };
  const placed = flatten(reading.at);
  const { lead, trail } = trimmedCounts(reading.styled, options);
  return { styled, at: placed.slice(lead, placed.length - trail) };
};

const trimmedStart = (reading: Reading): Reading =>
  /^[ \t]/.test(reading.text) ? { text: reading.text.trimStart(), ...trimReading(reading, { end: false }) } : reading;

const trimmedEnd = (reading: Reading): Reading =>
  /[ \t]$/.test(reading.text) ? { text: reading.text.trimEnd(), ...trimReading(reading, { start: false }) } : reading;

const trimAcrossCodes = (reading: { styled: PrintedPart[]; at?: number[] }): { styled: PrintedPart[]; at?: number[] } =>
  trimReading(reading);

const withoutLastNewline = (runs: readonly PrintedPart[]): PrintedPart[] => {
  const out = [...runs];
  const last = out.findLastIndex(isTextPart);
  const run = out[last];
  if (run && isTextPart(run)) {
    const text = run.text.slice(0, -1);
    if (text) out[last] = { kind: run.kind, text };
    else out.splice(last, 1);
  }
  return out;
};

const isTitleComment = (child: SyntaxNode) => TITLE_COMMENTS.has(child.name);

const isTextUnprinted = (child: SyntaxNode) =>
  TEXT_UNPRINTED.has(child.name) || isControlledTextDirective(child);

const isArmUnprinted = (child: SyntaxNode) => ARM_UNPRINTED.has(child.name);

const isChoiceUnprinted = (child: SyntaxNode) =>
  CHOICE_UNPRINTED.has(child.name) || GLUED_ALTERNATOR_BLOCKS.has(child.name);

const trimRanges = (ranges: number[], leading: number, trailing: number): number[] => {
  const trimmed = [...ranges];
  let skip = leading;
  while (skip > 0 && trimmed.length > 0) {
    const width = trimmed[1]! - trimmed[0]!;
    if (width > skip) {
      trimmed[0]! += skip;
      skip = 0;
    } else {
      trimmed.splice(0, 2);
      skip -= width;
    }
  }
  skip = trailing;
  while (skip > 0 && trimmed.length > 0) {
    const width = trimmed.at(-1)! - trimmed.at(-2)!;
    if (width > skip) {
      trimmed[trimmed.length - 1]! -= skip;
      skip = 0;
    } else {
      trimmed.splice(-2, 2);
      skip -= width;
    }
  }
  return trimmed;
};

export const screenplayTokens = (tree: Tree, script: string, positions = false): ScreenplayToken[] => {
    const stack: SparkdownNodeName[] = [];
    const tokens: ScreenplayToken[] = [{ tag: "page_break" }];
    const printsAsBlankLine = blankLineTest(tree);
    let frontMatterKey = "";
    let frontMatterValue = NO_TEXT;
    let frontMatterSource: number[] = [];
    let titleParts: ReadonlyMap<number, "line" | "rest" | "unread"> = new Map();
    let title = NO_TEXT;
    let heading = NO_TEXT;
    let transitional = NO_TEXT;
    let action = NO_TEXT;
    let choice = NO_TEXT;
    let choice_prefix = "";
    let choicePrefixAt: number[] = [];
    let choice_suffix = "";
    let character = NO_TEXT;
    let position: "l" | "r" | undefined = undefined;
    let textSource: number[] = [];
    let characterSource: number[] = [];
    let choiceSource: number[] = [];
    let lineStart = 0;
    const read = (from: number, to: number) => script.slice(from, to);
    let sink: number[] = [];
    const readIntoSink = (from: number, to: number) => {
      if (to > from) sink.push(from, to);
      return read(from, to);
    };
    const readInto = (source: number[]) => {
      sink = source;
      return readIntoSink;
    };
    let leading = false;
    const readWords = (node: SyntaxNode, source: number[]): Reading => {
      const range = { from: printedLineStart(node), to: node.to };
      const line = node.name === "TextChunk" && range.from === node.from ? node : node.parent ?? node;
      const readSource = readInto(source);
      const readInRange = (from: number, to: number) =>
        readSource(Math.max(from, range.from), Math.min(to, range.to));
      const text = readSkipping(line, readInRange, isTextUnprinted);
      const styled = readStyled(line, read, isTextUnprinted, undefined, positions, range);
      if (leading) {
        leading = false;
        return { text: text.trimStart(), ...trimReading(styled, { end: false }) };
      }
      return { text, ...styled };
    };
    const readLine = (node: SyntaxNode, source?: number[]): Reading => {
      if (source && node.to > node.from) source.push(node.from, node.to);
      return { text: read(node.from, node.to), ...readStyled(node, read, undefined, undefined, positions) };
    };

    const readTitleLine = (node: SyntaxNode, source: number[]): Reading => {
      if (node.to > node.from) source.push(node.from, node.to);
      return { text: readSkipping(node, read, isTitleComment), ...readStyled(node, read, isTitleComment, undefined, positions) };
    };

    const textBefore = (node: SyntaxNode) => {
      let before = node.prevSibling;
      while (before && SAME_LINE_TEXT_SEPARATORS.has(before.name)) {
        before = before.prevSibling;
      }
      return before;
    };
    const continuesAfterComment = (node: SyntaxNode): boolean => {
      const before = textBefore(node);
      if (before && GLUED_ALTERNATOR_BLOCKS.has(before.name)) return true;
      return before !== node.prevSibling && before?.name === "TextChunk";
    };
    const continuesBeforeGlued = (node: SyntaxNode): boolean => {
      const before = textBefore(node);
      return before?.name === "TextChunk" || (!!before && GLUED_ALTERNATOR_BLOCKS.has(before.name));
    };
    const withoutEndNewline = (lines: Reading): Reading => {
      const text = lines.text.replace(/\n$/, "");
      const ends = plainText(lines.styled).endsWith("\n");
      const styled = ends ? withoutLastNewline(lines.styled) : lines.styled;
      if (!lines.at) return { text, styled };
      return { text, styled, at: ends ? withoutLast(lines.at) : lines.at };
    };
    const appendLine = (lines: Reading, node: SyntaxNode, line: Reading): Reading =>
      continuesAfterComment(node)
        ? join(withoutEndNewline(lines), line, NEWLINE)
        : join(lines, line, NEWLINE);
    const appendGlued = (lines: Reading, node: SyntaxNode, glued: Reading): Reading =>
      continuesBeforeGlued(node)
        ? join(withoutEndNewline(lines), glued, NEWLINE)
        : join(lines, { text: glued.text.trimStart(), ...trimReading(glued, { end: false }) }, NEWLINE);
    const readArm = (
      arm: SyntaxNode,
      source: number[],
      before: readonly OpenTag[],
    ): { reading: Reading; ranges: number[] } | undefined => {
      const outer = sink;
      const ranges: number[] = [];
      const raw = readSkipping(arm, readInto(ranges), isArmUnprinted);
      sink = outer;
      const text = raw.trim();
      if (!text) return undefined;
      const trimmed = trimRanges(ranges, raw.length - raw.trimStart().length, raw.length - raw.trimEnd().length);
      source.push(...trimmed);
      return {
        reading: { text, ...withTagsRestored(trimAcrossCodes(readStyled(arm, read, isArmUnprinted, undefined, positions)), before) },
        ranges: trimmed,
      };
    };
    const inserted = (text: string, anchor: number): Reading =>
      positions ? { text, styled: textParts(text), at: new Array<number>(text.length).fill(insertedAt(anchor)) } : plain(text);
    const printedLineStartOf = (at: number): number => {
      let start = script.lastIndexOf("\n", at - 1) + 1;
      for (let comment: SyntaxNode | null = tree.resolveInner(start, 1); comment; comment = comment.parent) {
        if (comment.name !== "SparkdownBlockComment" || comment.from >= start) continue;
        start = printedLineStartOf(comment.from);
        break;
      }
      return start;
    };
    const readGlued = (block: SyntaxNode, source: number[]): Reading => {
      const arms: { arm?: { reading: Reading; ranges: number[] }; read: boolean }[] = [];
      const content = block.getChild(`${block.name}_content`);
      const before = openTagsBefore(tree, printedLineStartOf(block.from), block.from, read, (node) =>
        GLUED_ALTERNATOR_BLOCKS.has(node.name) || node.name === "DialogueCharacter",
      );
      for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
        if (child.name === ALTERNATOR_SEPARATOR) {
          arms.push({ read: false });
        } else if (child.name === GLUED_ARM) {
          if (arms.length === 0 || arms.at(-1)!.read) arms.push({ read: false });
          const slot = arms.at(-1)!;
          slot.read = true;
          slot.arm = readArm(child, source, before);
        }
      }
      if (arms.length === 0) return NO_TEXT;
      const printedEnd = (index: number) => arms.slice(0, index + 1).findLast((slot) => slot.arm)?.arm!.ranges.at(-1);
      const startAnchor = (index: number) =>
        arms.slice(index).find((slot) => slot.arm)?.arm!.ranges[0] ?? printedEnd(index) ?? block.from;
      const parts: Reading[] = [inserted(gluedAlternatorJoin("before"), startAnchor(0))];
      arms.forEach((slot, index) => {
        if (index > 0) parts.push(inserted(gluedAlternatorJoin("between"), startAnchor(index)));
        if (slot.arm) parts.push(slot.arm.reading);
      });
      const after = gluedAlternatorJoin("after");
      if (after) parts.push(inserted(after, printedEnd(arms.length - 1) ?? block.from));
      return join(...parts);
    };
    const readChoiceText = (node: SyntaxNode): Reading => {
      const markSource = choiceSource.length;
      const glued = new Map<number, Reading>();
      const gluedReading = (child: SyntaxNode) => {
        if (!GLUED_ALTERNATOR_BLOCKS.has(child.name)) return undefined;
        let reading = glued.get(child.from);
        if (!reading) {
          reading = readGlued(child, choiceSource);
          glued.set(child.from, reading);
        }
        return reading;
      };
      const text = readSkipping(node, readInto(choiceSource), isChoiceUnprinted, (child) => gluedReading(child)?.text ?? "");
      const styled = readStyled(node, read, isChoiceUnprinted, (child) => {
        const reading = gluedReading(child);
        return reading && flatReading(reading);
      }, positions);
      const printed = text.trimStart();
      choiceSource.push(...trimRanges(choiceSource.splice(markSource), text.length - printed.length, 0));
      return { text: printed, ...trimReading(styled, { end: false }) };
    };

    const appendReading = (token: ScreenplayToken, reading: Reading) => {
      const before = token.styled ?? [];
      token.text = `${token.text ?? ""}${reading.text}`;
      token.styled = joinParts(before, reading.styled);
      if (token.at || reading.at) {
        const at = token.at ?? new Array<number>(styledLength(before)).fill(UNPLACED);
        for (const position of flatten(placedOf(reading))) at.push(position);
        token.at = at;
      }
    };

    let headingContinues = false;
    const flushText = () => {
      const source = textSource;
      textSource = [];
      if (title.text) {
        tokens.push({ tag: "title", ...flatReading(title), source });
        title = NO_TEXT;
      }
      if (heading.text) {
        tokens.push(
          headingContinues
            ? { tag: "heading", ...flatReading(heading), continued: true, source }
            : { tag: "heading", ...flatReading(heading), source },
        );
        heading = NO_TEXT;
        headingContinues = true;
      }
      if (transitional.text) {
        tokens.push({ tag: "transitional", ...flatReading(transitional), source });
        transitional = NO_TEXT;
      }
      if (action.text) {
        tokens.push({ tag: "action", ...flatReading(action), source });
        action = NO_TEXT;
      }
    };

    const alternatives: { name: string; from: number; arms: number[] }[] = [];
    const isAlternativesBlock = (name: string) => ALTERNATOR_BLOCKS.has(name) || name === IF_BLOCK;

    let pendingTokens = 0;
    let heldSeparator: number | undefined = undefined;
    const addSeparator = (from: number) => {
      if (pendingTokens > 0) {
        heldSeparator ??= from;
        return;
      }
      flushText();
      if (tokens.at(-1)?.tag !== "separator") {
        tokens.push({ tag: "separator", from });
      }
    };

    const isWhitespaceOnly = (start: number, end: number): boolean => {
      for (let i = start; i < end; i++) {
        const c = script.charCodeAt(i);
        if (c !== 0x20 && c !== 0x09) return false;
      }
      return true;
    };

    tree.iterate({
      enter: (nodeRef) => {
        const name = nodeRef.name as SparkdownNodeName;
        const from = nodeRef.from;
        const to = nodeRef.to;

        if (printsAsBlankLine(nodeRef)) {
          addSeparator(from);
        }
        if (TOKENS_ON_LEAVE.has(name)) {
          pendingTokens++;
        }
        if (name === "SparkdownBlockComment") {
          return false;
        }
        if (name === "Newline") {
          if (isWhitespaceOnly(lineStart, from)) {
            addSeparator(lineStart);
          }
          lineStart = to;
          leading = false;
        }
        if (name === "LeadingGlue") {
          leading = true;
        }

        if (name === "FrontMatterFieldKeyword") {
          frontMatterKey = read(from, to).toLowerCase();
          frontMatterValue = NO_TEXT;
          frontMatterSource = [];
        }
        if (name === "FrontMatterField") {
          titleParts = new Map(
            frontMatterFieldParts(nodeRef.node, read).lines.flatMap(({ parts, isIndented }) =>
              parts.map((part, at) => [part.from, !isIndented ? "unread" : at === 0 ? "line" : "rest"] as const),
            ),
          );
        }
        const titlePart = name === "FrontMatterString" ? titleParts.get(from) : undefined;
        if (titlePart === "line" || titlePart === "rest") {
          const before = trimmedEnd(frontMatterValue);
          const startsLine = titlePart === "line" && frontMatterValue.text !== "" && !frontMatterValue.text.endsWith("\n");
          const line = readTitleLine(nodeRef.node, frontMatterSource);
          const holdsOnlyComments = line.text.trim() === "" && read(from, to).trim() !== "";
          if (titlePart === "rest" && before.text !== "" && !holdsOnlyComments) frontMatterValue = join(before, line);
          else if (startsLine && !holdsOnlyComments) frontMatterValue = join(before, NEWLINE, trimmedStart(line));
          else if (!holdsOnlyComments) frontMatterValue = join(frontMatterValue, trimmedStart(line));
        }

        if (name === "Scene") {
          tokens.push({ tag: "page_break" });
        }
        if (name === "SceneDeclarationName") {
          const text = read(from, to);
          tokens.push({ tag: "scene", text, from });
        }

        if (name === "LuauSparkdownAlternatorArm") {
          flushText();
          const arm = readArm(nodeRef.node, textSource, []);
          if (arm) {
            action = join(arm.reading, NEWLINE);
            flushText();
          } else {
            textSource = [];
          }
          return false;
        }

        if (isAlternativesBlock(name)) {
          flushText();
          alternatives.push({ name, from, arms: name === IF_BLOCK ? [tokens.length] : [] });
        }
        if (name === ALTERNATOR_SEPARATOR || IF_BRANCHES.has(name)) {
          const block = separatorBlock(nodeRef.node);
          const open = alternatives.at(-1);
          if (open && block?.name === open.name && block.from === open.from) {
            flushText();
            open.arms.push(tokens.length);
          }
        }

        if (GLUED_ALTERNATOR_BLOCKS.has(name) && !stack.includes("Choice")) {
          if (stack.includes("BlockDialogue_content") || stack.includes("InlineDialogue_content")) {
            const last = tokens.at(-1);
            if (continuesBeforeGlued(nodeRef.node) && last?.tag === "dialogue_content") {
              appendReading(last, readGlued(nodeRef.node, (last.source ??= [])));
            } else {
              const source: number[] = [];
              const glued = readGlued(nodeRef.node, source);
              if (glued.text) {
                tokens.push({
                  tag: "dialogue_content",
                  text: glued.text.trimStart(),
                  ...trimReading(glued, { end: false }),
                  position,
                  source,
                });
              }
            }
          } else {
            const glued = readGlued(nodeRef.node, textSource);
            if (glued.text) {
              if (stack.includes("BlockTitle") || stack.includes("InlineTitle")) {
                title = appendGlued(title, nodeRef.node, glued);
              } else if (stack.includes("BlockHeading") || stack.includes("InlineHeading")) {
                heading = appendGlued(heading, nodeRef.node, glued);
              } else if (stack.includes("BlockTransitional") || stack.includes("InlineTransitional")) {
                transitional = appendGlued(transitional, nodeRef.node, glued);
              } else {
                action = appendGlued(action, nodeRef.node, glued);
              }
            }
          }
          return false;
        }

        if (name === "BranchDeclarationName") {
          const text = read(from, to);
          tokens.push({ tag: "branch", text, from });
        }

        if (
          name === "LuauFunctionDeclarationName" &&
          isRootFunctionName(nodeRef.node, read)
        ) {
          const text = read(from, to);
          tokens.push({ tag: "function", text, from });
        }

        if (stack.includes("BlockTitle") || stack.includes("InlineTitle")) {
          if (isLineWords(nodeRef)) {
            title = appendLine(title, nodeRef.node, readWords(nodeRef.node, textSource));
          }
        }

        if (stack.includes("BlockHeading") || stack.includes("InlineHeading")) {
          if (isLineWords(nodeRef)) {
            heading = appendLine(heading, nodeRef.node, readWords(nodeRef.node, textSource));
          }
        }

        if (
          stack.includes("BlockTransitional") ||
          stack.includes("InlineTransitional")
        ) {
          if (isLineWords(nodeRef)) {
            transitional = appendLine(
              transitional,
              nodeRef.node,
              readWords(nodeRef.node, textSource),
            );
          }
        }

        if (
          stack.includes("BlockAction") ||
          stack.includes("InlineAction") ||
          stack.includes("ImplicitAction")
        ) {
          if (isLineWords(nodeRef)) {
            action = appendLine(action, nodeRef.node, readWords(nodeRef.node, textSource));
          }
        }

        const choiceCue = stack.includes("ChoiceCue");
        if (name === "DialogueCharacterName" && !choiceCue) {
          characterSource = [];
          character = readLine(nodeRef.node, characterSource);
        }
        if (name === "DialogueCharacterParenthetical" && !choiceCue) {
          character = join(character, readLine(nodeRef.node, characterSource));
        }
        if (name === "DialogueCharacterPositionContent" && !choiceCue) {
          const variant = cueVariant(read(from, to));
          if (variant === "left") {
            position = "l";
          } else if (variant === "right") {
            position = "r";
          }
        }
        if (
          stack.includes("BlockDialogue_content") ||
          stack.includes("InlineDialogue_content")
        ) {
          if (isLineWords(nodeRef)) {
            const continues = continuesAfterComment(nodeRef.node);
            const last = tokens.at(-1);
            if (continues && last?.tag === "dialogue_content") {
              appendReading(last, readWords(nodeRef.node, (last.source ??= [])));
            } else if (!continues && isStandaloneBareParenthetical(nodeRef.node)) {
              const source: number[] = [];
              tokens.push({
                tag: "dialogue_parenthetical",
                ...flatReading(readWords(nodeRef.node, source)),
                position,
                source,
              });
            } else {
              const source: number[] = [];
              tokens.push({
                tag: "dialogue_content",
                ...flatReading(readWords(nodeRef.node, source)),
                position,
                source,
              });
            }
          }
        }

        if (stack.includes("Choice")) {
          if (name === "ChoiceMark") {
            const text = read(from, to);
            choice_prefix += text;
            choiceSource.push(from, to);
            for (let index = from; index < to; index++) choicePrefixAt.push(index);
          }
          if (name === "Choice_content") {
            choice = join(choice, readChoiceText(nodeRef.node));
          }
        }

        stack.push(name);
        return undefined;
      },
      leave: (nodeRef) => {
        const name = nodeRef.name as SparkdownNodeName;
        if (isAlternativesBlock(name)) {
          flushText();
          markAlternatives(tokens, alternatives.pop()!.arms, positions);
        }
        if (name === "FrontMatterField" && !COMPILER_FIELDS.has(frontMatterKey)) {
          tokens.push({
            tag: ("meta:" + frontMatterKey) as MetadataTokenType,
            ...flatReading(trimmedEnd(frontMatterValue)),
            source: frontMatterSource,
          });
        }

        if (
          name === "BlockTitle" ||
          name === "InlineTitle" ||
          name === "BlockHeading" ||
          name === "InlineHeading" ||
          name === "BlockTransitional" ||
          name === "InlineTransitional" ||
          name === "BlockAction" ||
          name === "InlineAction" ||
          name === "ImplicitAction"
        ) {
          flushText();
          headingContinues = false;
        }

        if (name === "DialogueCharacter" && !stack.includes("ChoiceCue")) {
          tokens.push({
            tag: "dialogue_character",
            ...flatReading(character),
            position,
            source: characterSource,
          });
          character = NO_TEXT;
          characterSource = [];
        }
        if (name === "BlockDialogue" || name === "InlineDialogue") {
          position = undefined;
        }

        if (name === "Choice") {
          tokens.push({
            tag: "choice",
            ...flatReading(choice),
            prefix: choice_prefix,
            suffix: choice_suffix,
            source: choiceSource,
            ...(positions ? { at: [...choicePrefixAt, ...flatten(placedOf(choice))] } : {}),
          });
          choice = NO_TEXT;
          choice_prefix = "";
          choicePrefixAt = [];
          choice_suffix = "";
          choiceSource = [];
        }

        if (TOKENS_ON_LEAVE.has(name)) {
          pendingTokens--;
          if (pendingTokens === 0 && heldSeparator !== undefined) {
            const held = heldSeparator;
            heldSeparator = undefined;
            addSeparator(held);
          }
        }

        stack.pop();
      },
    });

    while (tokens.at(0)?.tag === "separator") {
      tokens.shift();
    }
    while (tokens.at(-1)?.tag === "separator") {
      tokens.pop();
    }

    for (const token of tokens) {
      if (token.styled === undefined) continue;
      const kept = withoutUnprintedCodes(token.styled, token.at);
      token.styled = kept.styled;
      if (kept.at) token.at = kept.at;
    }

    return tokens;
};

export default class ScreenplayParser {
  protected _parser = new TextmateGrammarParser(GRAMMAR_DEFINITION);

  parse(script: string): ScreenplayToken[] {
    if (!script) {
      return [];
    }
    return screenplayTokens(this.buildTree(script), script);
  }

  parseAll(scripts: string[]): ScreenplayToken[] {
    return scripts.flatMap((script) => this.parse(script));
  }

  buildTree(script: string): Tree {
    const paddedScript = script + "\n\n";
    return this._parser.parse(paddedScript);
  }
}
