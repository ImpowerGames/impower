import type { NodeType, SyntaxNode, SyntaxNodeRef, Tree } from "@lezer/common";
import { eachNodeTouching } from "./cstTraversal";
import { keptBeforeEdit, treeMark } from "./treeEdits";

export interface ParsedStory {
  tree: Tree;
  text: string;
}

const STORY_LINES = [
  "ImplicitAction",
  "InlineAction",
  "BlockAction",
  "ActionLineEnd",
  "LineEnd",
  "BlockLineContinue",
  "InlineDialogue",
  "BlockDialogue",
  "DialogueCharacter",
  "DialogueCharacterName",
  "DialogueCharacterParenthetical",
  "DialogueCharacterParentheticalContent",
  "TextChunk",
];
const CHOICE_TEXT = ["ChoiceStartTextContent", "ChoiceOnlyTextContent", "ChoiceInnerTextContent"];
const TEXT = [
  "Word",
  "Space",
  "Punctuation",
  "Whitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "ExtraWhitespace",
  "ColonSeparator",
  "ColonOperator",
];
const KINDS = new Map<string, "story" | "choice" | "text" | "newline">([
  ...STORY_LINES.map((name) => [name, "story"] as const),
  ...CHOICE_TEXT.map((name) => [name, "choice"] as const),
  ...TEXT.map((name) => [name, "text"] as const),
  ["Newline", "newline"],
]);
const MOST_COMPARED = 20_000;
const LINE_BREAK = "\n";

const ruleNames = new WeakMap<NodeType, string>();

function ruleName({ type }: SyntaxNodeRef): string {
  let name = ruleNames.get(type);
  if (name === undefined) {
    name = type.name.replace(/(_c[0-9]+|_begin|_content|_end)+$/, "");
    ruleNames.set(type, name);
  }
  return name;
}

const isBlankLine = ({ prevSibling, nextSibling, name }: SyntaxNode): boolean =>
  (name === "Whitespace" || name === "ExtraWhitespace") && prevSibling?.name === "Newline" && nextSibling?.name === "Newline";

const isStoryText = (rule: string): boolean => KINDS.get(rule) === "story" || KINDS.get(rule) === "choice";

interface OpenNode {
  rule: string;
  start: number;
  wasAtLineBreak: boolean;
  read: number;
  holdsNode: boolean;
}

class CodeParts {
  readonly parts: string[] = [];

  protected _atLineBreak = false;

  protected _open: OpenNode[] = [];

  constructor(
    protected readonly _text: string,
    protected readonly _from: number,
    protected readonly _to: number,
  ) {}

  enter(node: SyntaxNodeRef): boolean {
    const holder = this._open.at(-1);
    if (holder) {
      this.addBetween(holder.read, node.from, holder.rule);
      holder.read = node.to;
      holder.holdsNode = true;
    }
    const rule = ruleName(node);
    const kind = KINDS.get(rule);
    const inString = holder?.rule.includes("String") ?? false;
    if (kind === "newline") {
      this.breakLine(inString);
      return false;
    }
    if (kind === "text" && ((holder && isStoryText(holder.rule)) || (!inString && isBlankLine(node.node)))) return false;
    this._open.push({ rule, start: this.parts.length, wasAtLineBreak: this._atLineBreak, read: node.from, holdsNode: false });
    this.add(`<${node.name}`);
    return true;
  }

  leave(node: SyntaxNodeRef) {
    const open = this._open.pop()!;
    const isStory = KINDS.get(open.rule) === "story";
    if (open.holdsNode) this.addBetween(open.read, node.to, open.rule);
    else if (!isStory) this.add(this.textWithin(node.from, node.to));
    if (isStory) this.leaveStory(node, open);
    else this.add(">");
  }

  protected leaveStory(node: SyntaxNodeRef, { rule, start, wasAtLineBreak }: OpenNode) {
    const held = this.parts.slice(start + 1);
    if (held.every((part) => part === LINE_BREAK)) {
      this.parts.length = start;
      this._atLineBreak = wasAtLineBreak;
      if (held.length > 0) this.breakLine(false);
    } else if (rule === "DialogueCharacter") {
      this.parts.length = start;
      this.add(this.textWithin(node.from, node.to));
    } else {
      this.add(">");
    }
  }

  protected textWithin(from: number, to: number): string {
    return this._text.slice(Math.max(from, this._from), Math.min(to, this._to));
  }

  protected addBetween(from: number, to: number, rule: string) {
    if (from >= to) return;
    const between = this.textWithin(from, to);
    if (between.trim() !== "" || (between !== "" && rule.includes("String"))) this.add(between);
  }

  protected breakLine(isKept: boolean) {
    if (!this._atLineBreak || isKept) this.parts.push(LINE_BREAK);
    this._atLineBreak = true;
  }

  protected add(part: string) {
    this.parts.push(part);
    this._atLineBreak = false;
  }
}

function codeParts({ tree, text }: ParsedStory, from: number, to: number): string[] {
  const code = new CodeParts(text, from, to);
  eachNodeTouching(tree, from, to, (node) => code.enter(node), (node) => code.leave(node));
  return code.parts;
}

const lineStart = (text: string, at: number) => (at <= 0 ? 0 : text.lastIndexOf(LINE_BREAK, at - 1) + 1);

const lineBelow = (text: string, at: number) => {
  const end = text.indexOf(LINE_BREAK, at);
  const next = end < 0 ? -1 : text.indexOf(LINE_BREAK, end + 1);
  return next < 0 ? text.length : next;
};

export function editsOnlyStoryText(before: ParsedStory, after: ParsedStory): boolean {
  if (before.tree === after.tree) return before.text === after.text;
  const edit = keptBeforeEdit(after.tree, new WeakMap([[treeMark(before.tree), true]]))?.edit;
  if (!edit) return false;
  const from = lineStart(after.text, lineStart(after.text, edit.from) - 1);
  const to = lineBelow(after.text, Math.min(edit.to, after.text.length));
  if (to - from > MOST_COMPARED) return false;
  const was = codeParts(before, from, to - edit.shift);
  const is = codeParts(after, from, to);
  return was.length === is.length && was.every((part, at) => part === is[at]);
}
