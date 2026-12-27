import type { NodeType, SyntaxNode, Tree } from "@lezer/common";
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

function ruleName({ type }: SyntaxNode): string {
  let name = ruleNames.get(type);
  if (name === undefined) {
    name = type.name.replace(/(_c[0-9]+|_begin|_content|_end)+$/, "");
    ruleNames.set(type, name);
  }
  return name;
}

const isBlankLine = ({ prevSibling, nextSibling, name }: SyntaxNode): boolean =>
  (name === "Whitespace" || name === "ExtraWhitespace") && prevSibling?.name === "Newline" && nextSibling?.name === "Newline";

function codeParts({ tree, text }: ParsedStory, from: number, to: number): string[] {
  const parts: string[] = [];
  let atLineBreak = false;
  const add = (part: string) => {
    parts.push(part);
    atLineBreak = false;
  };
  const visit = (node: SyntaxNode, holder: string): void => {
    const rule = ruleName(node);
    const kind = KINDS.get(rule);
    if (kind === "newline") {
      if (!atLineBreak || holder.includes("String")) parts.push(LINE_BREAK);
      atLineBreak = true;
      return;
    }
    const isStory = kind === "story";
    if (kind === "text" && (KINDS.get(holder) === "story" || KINDS.get(holder) === "choice")) return;
    if (kind === "text" && !holder.includes("String") && isBlankLine(node)) return;
    const start = parts.length;
    const wasAtLineBreak = atLineBreak;
    add(`<${node.name}`);
    let read = node.from;
    let hasCode = false;
    const readTo = (end: number) => {
      const between = text.slice(Math.max(read, from), Math.min(end, to));
      if (between === "" || (between.trim() === "" && !rule.includes("String"))) return;
      add(between);
      hasCode = true;
    };
    const isLeaf = node.firstChild === null;
    if (isLeaf && !isStory) add(text.slice(node.from, node.to));
    for (let child = node.childAfter(from - 1); child && child.from <= to; child = child.nextSibling) {
      readTo(child.from);
      const before = parts.length;
      visit(child, rule);
      hasCode ||= parts.slice(before).some((part) => part !== LINE_BREAK);
      read = child.to;
    }
    if (!isLeaf) readTo(node.to);
    if (isStory && !hasCode) {
      const holdsBreak = parts.slice(start).includes(LINE_BREAK);
      parts.length = start;
      atLineBreak = wasAtLineBreak;
      if (holdsBreak && !atLineBreak) {
        parts.push(LINE_BREAK);
        atLineBreak = true;
      }
      return;
    }
    if (rule === "DialogueCharacter") {
      parts.length = start;
      add(text.slice(node.from, node.to));
      return;
    }
    add(">");
  };
  visit(tree.topNode, "");
  return parts;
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
