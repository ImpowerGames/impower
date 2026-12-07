import type { SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type {
  CarriedClauses,
  CarriedDirective,
  CarriedWith,
} from "../../display/displayStyle";
import { LayoutVerb } from "../../../language/sparkdown.layout-verbs";
import { getNumberValue } from "../../display/getNumberValue";
import { getTimeValue } from "../../display/getTimeValue";
import {
  DIRECTIVE_CLOSERS,
  DIRECTIVE_NODE_BRACKETS,
  DIRECTIVE_VALUE_WORDS,
  directiveKind,
  directiveOwners,
  readDirective,
  type DirectiveBracket,
  type DirectiveClause,
  type DirectiveReading,
  type DirectiveWord,
} from "./readDirective";

export function carriedClauses(
  clauses: readonly DirectiveClause<{ text: string }>[],
): CarriedClauses {
  const values: CarriedClauses = {};
  for (const { word, takesValue, value } of clauses) {
    const key = word.text;
    const read = !takesValue
      ? true
      : key === "after" || key === "over"
        ? getTimeValue(value?.text)
        : key === "to"
          ? getNumberValue(value?.text, undefined)
          : value?.text;
    values[key] = read ?? null;
  }
  return values;
}

function carriedReading(reading: DirectiveReading, written: string): CarriedDirective {
  const owners = directiveOwners(reading.kind, reading.clauses);
  const clauses = carriedClauses(owners.line);
  if (reading.kind === "image") {
    const framing = reading.clauses.findLast((clause) => clause.word.text === "to");
    if (framing) clauses["to"] = framing.value?.text ?? null;
  }
  const withs = owners.withs.flatMap((entry): CarriedWith[] =>
    entry.name ? [{ name: entry.name.text, clauses: carriedClauses(entry.clauses) }] : [],
  );
  return {
    written,
    bracket: reading.bracket,
    kind: reading.kind,
    ...(reading.control ? { control: reading.control.text } : {}),
    ...(reading.target ? { target: reading.target.text } : {}),
    names: reading.names.map((name) => name.text),
    ...(reading.destination ? { destination: reading.destination.text } : {}),
    clauses,
    ...(withs.length > 0 ? { with: withs } : {}),
  };
}

const DIRECTIVE_PARTS: ReadonlySet<string> = new Set([
  "ImageEndMark",
  "AudioEndMark",
  "AssetCommandControl",
  "AssetCommandTarget",
  "AssetCommandName",
  "AssetCommandNoneName",
  "AssetCommandValueClause",
  "AssetCommandBareClause",
  "Annotation",
]);

function directiveParts(node: SyntaxNode): SyntaxNode[] {
  const parts: SyntaxNode[] = [];
  const visit = (parent: SyntaxNode) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (DIRECTIVE_PARTS.has(child.name)) parts.push(child);
      else visit(child);
    }
  };
  visit(node);
  return parts;
}

export function readDirectiveNode(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): (DirectiveReading & { from: number; to: number }) | undefined {
  const bracket = Object.hasOwn(DIRECTIVE_NODE_BRACKETS, node.name)
    ? DIRECTIVE_NODE_BRACKETS[node.name]
    : undefined;
  if (!bracket) return undefined;
  const word = (part: SyntaxNode, to = part.to): DirectiveWord => ({
    text: read(part.from, to),
    from: part.from,
    to,
  });
  const reading: DirectiveReading = { bracket, kind: bracket, words: [], names: [], clauses: [], values: {} };
  let end: SyntaxNode | undefined;
  for (const part of directiveParts(node)) {
    if (part.name === "ImageEndMark" || part.name === "AudioEndMark") {
      end = part;
    } else if (part.name === "AssetCommandControl") {
      reading.control = word(part);
    } else if (part.name === "AssetCommandTarget") {
      reading.target = word(part);
    } else if (part.name === "AssetCommandName") {
      reading.names.push(word(part));
    } else if (part.name === "AssetCommandNoneName") {
      const none = getDescendent("AssetCommandKeywordNone", part);
      const filter = getDescendent("AssetCommandFilter", part);
      if (none) reading.names.push(word(none, filter?.to ?? none.to));
    } else if (part.name === "AssetCommandValueClause" || part.name === "AssetCommandBareClause") {
      const keyword = getDescendent("AssetCommandClauseKeyword", part);
      const value = getDescendent("AssetCommandClauseValue", part);
      if (!keyword) continue;
      const clause = word(keyword);
      reading.clauses.push({
        word: clause,
        takesValue: DIRECTIVE_VALUE_WORDS.includes(clause.text),
        ...(value ? { value: word(value) } : {}),
      });
    }
  }
  if (!end) return undefined;
  if (bracket === "image") {
    reading.kind = reading.control ? directiveKind(bracket, reading.control.text) : "image";
  }
  if (reading.control?.text === LayoutVerb.navigate && reading.clauses[0]?.word.text === "to") {
    const destination = reading.clauses.shift()!.value;
    if (destination) reading.destination = destination;
  }
  reading.words = [
    ...(reading.control ? [reading.control] : []),
    ...(reading.target ? [reading.target] : []),
    ...reading.names,
    ...(reading.destination ? [reading.destination] : []),
    ...reading.clauses.flatMap((clause) => [clause.word, ...(clause.value ? [clause.value] : [])]),
  ].sort((a, b) => a.from - b.from);
  return { ...reading, from: node.from, to: end.to };
}

export function carryDirective(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): { directive: CarriedDirective; to: number } | undefined {
  const reading = readDirectiveNode(node, read);
  return reading && { directive: carriedReading(reading, read(reading.from, reading.to)), to: reading.to };
}

export function carryBuiltDirective(
  bracket: DirectiveBracket,
  content: string,
): CarriedDirective {
  const opener = bracket === "image" ? "[[" : "((";
  return carriedReading(
    readDirective(bracket, content),
    `${opener}${content}${DIRECTIVE_CLOSERS[bracket]}`,
  );
}
