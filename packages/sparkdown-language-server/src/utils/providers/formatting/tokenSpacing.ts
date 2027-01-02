import { type FormatType, SparkdownAnnotations, SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import {
  CALL_LIKE_OPENERS,
  isNameChar,
  JOINING_PAIRS,
  nodeBefore,
  nodeNameSet,
  STORY_ALTERNATORS,
} from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, Tree } from "@lezer/common";
import { type FormattingEdits } from "./formattingEdits";
import { type FormattingScope } from "./formattingScope";
import { COMMENT_NODE_REGEX } from "./nodeReads";
import { DISPLAY_TEXT, isPlayedText, TEXTLESS_NODE_REGEX } from "./playedText";

const WHITESPACE_REGEX = /\s*/;

const NO_SPACE_BEFORE = new Set([")", "]", "}", ",", ";", ":", "."]);
const NO_SPACE_AFTER = new Set(["(", "[", "{", "."]);
const VALUE_CLOSERS = new Set([")", "]", '"', "'", "`"]);
const VALUE_OPENERS = new Set([...CALL_LIKE_OPENERS, '"', "'", "`"]);

function isWordChar(c: string): boolean {
  return /[a-zA-Z0-9_]/.test(c);
}

const DOT_LED_VALUE_REGEX = /^\.(?:\.\.|[0-9])/;

const FORMATTER_ONLY_JOINING_PAIRS = new Set([".="]);

const NUMBER_NODE_REGEX = /^(?:LuauNumeric[A-Za-z]*|NumberLiteral|NumberValue)(?:_|$)/;

const DIVERT_NODE_REGEX = /^(?:Divert|Tunnel)$/;

function endsNumberAt(tree: Tree | undefined, offset: number): boolean {
  const node = tree?.resolveInner(offset, -1);
  return Boolean(
    node &&
      (NUMBER_NODE_REGEX.test(node.name) ||
        (node.parent != null && NUMBER_NODE_REGEX.test(node.parent.name))),
  );
}

function closesStoryAlternator(endKeyword: SyntaxNode): boolean {
  let end = endKeyword.parent;
  while (end && /_end_c\d+$/.test(end.name)) end = end.parent;
  return STORY_ALTERNATORS.has(end?.parent?.name ?? "");
}

function keepsSpaceAfterEnd(tree: Tree, from: number, nextChar: string): boolean {
  const before = tree.resolveInner(from, -1);
  if (before.name !== "LuauEndKeyword") return false;
  return VALUE_OPENERS.has(nextChar) || closesStoryAlternator(before);
}

function commentStartsBetween(tree: Tree, from: number, to: number): boolean {
  for (let node: SyntaxNode | null = tree.resolveInner(to, 1); node && node.from >= from; node = node.parent) {
    if (COMMENT_NODE_REGEX.test(node.name)) return true;
  }
  return false;
}

function mustKeepSpaceBetween(
  prevChar: string,
  nextChar: string,
  afterNumber: boolean,
): boolean {
  const nextIsName = isNameChar(nextChar);
  if (nextIsName && (isNameChar(prevChar) || VALUE_CLOSERS.has(prevChar))) {
    return true;
  }
  if (afterNumber && (nextIsName || nextChar === ".")) return true;
  return (
    JOINING_PAIRS.has(prevChar + nextChar) ||
    FORMATTER_ONLY_JOINING_PAIRS.has(prevChar + nextChar)
  );
}

function shouldInsertSpaceBetween(
  prevChar: string,
  nextChar: string,
): boolean {
  if (/[^\S\r\n\uFEFF]/.test(prevChar + nextChar)) return false;
  if (prevChar === "|" && nextChar === ":") return true;
  if (NO_SPACE_BEFORE.has(nextChar)) return false;
  if (NO_SPACE_AFTER.has(prevChar)) return false;
  if (CALL_LIKE_OPENERS.has(nextChar) && isWordChar(prevChar)) return false;
  return true;
}

function startsTextAfterKeyword(tree: Tree, at: number): boolean {
  for (let node: SyntaxNode | null = tree.resolveInner(at, 1); node && node.from >= at; node = node.parent) {
    if (node.name === "TextAfterKeyword") return true;
  }
  return false;
}

const ACTION_OPENINGS = nodeNameSet(["BlockAction_begin", "InlineAction_begin"] as SparkdownNodeName[]);

function followsDisplayText(tree: Tree, pos: number): boolean {
  let node: SyntaxNode | null = tree.resolveInner(pos, 1);
  while (node && node.from >= pos) node = node.parent;
  for (; node; node = node.parent) {
    if (DISPLAY_TEXT.has(node.name)) return true;
    if (DIVERT_NODE_REGEX.test(node.name) || TEXTLESS_NODE_REGEX.test(node.name)) return false;
  }
  return false;
}

function dividesSilentOptionFromDivert(document: SparkdownDocument, tree: Tree, from: number, to: number): boolean {
  if (document.read(to, to + 2) !== "->") return false;
  let bracket: SyntaxNode | null = tree.resolveInner(from, -1);
  while (bracket && bracket.to === from && bracket.name !== "ChoiceInnerText_begin") bracket = bracket.parent;
  if (bracket?.name !== "ChoiceInnerText_begin" || bracket.to !== from) return false;
  let suppression: SyntaxNode | null = bracket;
  while (suppression && suppression.name !== "ChoiceSuppression") suppression = suppression.parent;
  return !!suppression && nodeBefore(suppression)?.name !== "ChoiceStartText";
}

const SPACING_MARKS = ["separator", "keyword_separator", "extra"] as const;

type SpacingMark = (typeof SPACING_MARKS)[number];

export const isSpacingMark = (type: FormatType): type is SpacingMark =>
  (SPACING_MARKS as readonly FormatType[]).includes(type);

export class TokenSpacing {
  protected readonly insertsSpaceAt = new Set<number>();

  protected readonly separatorAt = new Set<number>();

  constructor(
    protected readonly document: SparkdownDocument,
    protected readonly tree: Tree | undefined,
    protected readonly edits: FormattingEdits,
    annotations: SparkdownAnnotations,
    scope: FormattingScope,
  ) {
    const mark = annotations.formatting.iter(scope.from);
    while (mark.value) {
      if (scope.to != null && mark.from > scope.to) break;
      if (mark.from === mark.to) {
        if (mark.value.type === "keyword_separator") this.insertsSpaceAt.add(mark.from);
        else if (mark.value.type === "separator") this.separatorAt.add(mark.from);
      }
      mark.next();
    }
  }

  space(type: SpacingMark, from: number, to: number): void {
    const { document, tree } = this;
    if (isPlayedText(document, tree, from, to)) return;
    const written = document.read(from, to);
    if (tree && followsDisplayText(tree, from) && !dividesSilentOptionFromDivert(document, tree, from, to)) {
      if (written !== "" && written !== " ") this.edits.push({ from, to }, " ", type);
      return;
    }
    const expected = this.keepsSpace(type, from, to) ? " " : "";
    if (written !== expected) this.edits.push({ from, to }, expected, type);
  }

  spaceChoiceMarks(from: number, to: number): void {
    const written = this.document.read(from, to);
    const marks = written.split(WHITESPACE_REGEX).filter((m) => Boolean(m));
    const expected = marks.join(" ") + " ";
    if (written === expected) return;
    const { start, end } = this.document.range(from, to);
    this.edits.pushRange(
      { start: { line: start.line, character: start.character + 1 }, end },
      expected.slice(1),
      "choice_mark",
    );
  }

  protected keepsSpace(type: SpacingMark, from: number, to: number): boolean {
    if (type === "keyword_separator") return true;
    if (type === "extra") return this.keepsJoiningSpace(from, to) || this.separatorKeepsSpace(from, to);
    const atLineStart = from === to && this.document.positionAt(from).character === 0;
    return !atLineStart && (this.insertsSeparatorSpace(from, to) || this.keepsJoiningSpace(from, to));
  }

  protected charBefore(from: number): string {
    const char = Array.from(this.document.read(Math.max(0, from - 2), from)).pop() ?? "";
    return char === "." && this.document.read(from - 3, from) === "..." ? "_" : char;
  }

  protected charAfter(to: number): string {
    const char = Array.from(this.document.read(to, to + 2))[0] ?? "";
    return DOT_LED_VALUE_REGEX.test(this.document.read(to, to + 3)) ? "_" : char;
  }

  protected opensAction(at: number): boolean {
    return (
      !!this.tree &&
      getStack<SparkdownNodeName>(this.tree, at, 1).some((node) => node && ACTION_OPENINGS.has(node.name))
    );
  }

  protected splitsArrow(from: number, to: number): boolean {
    return from === to && this.charBefore(from) === "=" && this.charAfter(to) === ">";
  }

  protected insertsSeparatorSpace(from: number, to: number): boolean {
    return (
      (!this.splitsArrow(from, to) && shouldInsertSpaceBetween(this.charBefore(from), this.charAfter(to))) ||
      (this.charAfter(to) === ":" && this.charBefore(from).trim() !== "" && this.opensAction(to))
    );
  }

  protected separatorKeepsSpace(from: number, to: number): boolean {
    return (
      from !== to &&
      (this.separatorAt.has(from) || this.separatorAt.has(to)) &&
      this.insertsSeparatorSpace(from, to)
    );
  }

  protected keepsJoiningSpace(from: number, to: number): boolean {
    if (from === to || this.insertsSpaceAt.has(from) || this.insertsSpaceAt.has(to)) return false;
    const nextChar = this.charAfter(to);
    const prevChar = this.charBefore(from);
    if (
      this.tree &&
      (keepsSpaceAfterEnd(this.tree, from, nextChar) ||
        commentStartsBetween(this.tree, from, to) ||
        startsTextAfterKeyword(this.tree, to))
    ) {
      return true;
    }
    return mustKeepSpaceBetween(
      prevChar,
      nextChar,
      (isNameChar(nextChar) || nextChar === ".") && endsNumberAt(this.tree, from),
    );
  }
}
