import { ASSET_VALUE_CLAUSE_WORDS } from "../../../language/sparkdown.clause-words";
import { LayoutVerb, isLayoutVerb } from "../../../language/sparkdown.layout-verbs";
import type { SyntaxNode, Tree } from "@lezer/common";
import { MORPH_PICK_NONE } from "../../morph/types";
import { sortFilteredName } from "./imageResolution";

export const DIRECTIVE_CONTROL_WORDS: readonly string[] = [
  "show",
  "hide",
  "animate",
  "play",
  "stop",
  "fade",
  "queue",
  "await",
  "write",
  "load",
];

export const DIRECTIVE_LOAD_WORDS: readonly string[] = ["load"];

export const DIRECTIVE_MOVIE_WORDS: readonly string[] = ["play"];

export const DIRECTIVE_VALUE_WORDS: readonly string[] = ASSET_VALUE_CLAUSE_WORDS;

export const DIRECTIVE_FLAG_WORDS: readonly string[] = ["wait", "loop", "once", "mute", "unmute", "now"];

export const DIRECTIVE_CLAUSE_WORDS: readonly string[] = [...DIRECTIVE_VALUE_WORDS, ...DIRECTIVE_FLAG_WORDS];

export type DirectiveBracket = "image" | "audio";

export type DirectiveKind = "image" | "layout" | "load" | "cutscene" | "audio" | "text";

export interface DirectiveWord {
  text: string;
  from: number;
  to: number;
}

export interface DirectiveClause<W extends { text: string } = DirectiveWord> {
  word: W;
  takesValue: boolean;
  value?: W;
}

export type DirectiveClauseValues = Record<string, string | true | undefined>;

export interface DirectiveReading {
  bracket: DirectiveBracket;
  kind: DirectiveKind;
  words: DirectiveWord[];
  control?: DirectiveWord;
  target?: DirectiveWord;
  names: DirectiveWord[];
  destination?: DirectiveWord;
  clauses: DirectiveClause[];
  values: DirectiveClauseValues;
}

export const DIRECTIVE_CLOSERS: Readonly<Record<DirectiveBracket, string>> = { image: "]]", audio: "))" };

export function directiveWords(content: string): DirectiveWord[] {
  const words: DirectiveWord[] = [];
  for (const match of content.matchAll(/[^ \t]+/g)) {
    if (/^#+$/.test(match[0])) break;
    words.push({ text: match[0], from: match.index, to: match.index + match[0].length });
  }
  return words;
}

export function parseDirectiveClauses<W extends { text: string }>(words: readonly W[]): DirectiveClause<W>[] {
  const clauses: DirectiveClause<W>[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    if (DIRECTIVE_VALUE_WORDS.includes(word.text)) {
      i += 1;
      const value = words[i];
      clauses.push({ word, takesValue: true, ...(value ? { value } : {}) });
    } else {
      clauses.push({ word, takesValue: false });
    }
  }
  return clauses;
}

export function directiveClauseValues(clauses: readonly DirectiveClause<{ text: string }>[]): DirectiveClauseValues {
  const values: DirectiveClauseValues = {};
  for (const clause of clauses) {
    values[clause.word.text] = clause.takesValue ? clause.value?.text : true;
  }
  return values;
}

export const DIRECTIVE_WITH_OWNED_WORDS: readonly string[] = ["over", "after", "ease", "loop", "once"];

export const DIRECTIVE_TIMING_WORDS: readonly string[] = ["over", "after", "ease"];

export const DIRECTIVE_KINDS_WITH_SEVERAL_WITHS: readonly DirectiveKind[] = ["image", "layout"];

export interface DirectiveWith<W extends { text: string } = DirectiveWord> {
  word: W;
  name?: W;
  clauses: DirectiveClause<W>[];
}

export interface DirectiveOwners<W extends { text: string } = DirectiveWord> {
  line: DirectiveClause<W>[];
  withs: DirectiveWith<W>[];
  using?: DirectiveClause<W>;
}

function ownClauses<W extends { text: string }>(
  clauses: readonly DirectiveClause<W>[],
): DirectiveOwners<W> {
  const owners: DirectiveOwners<W> = { line: [], withs: [] };
  let current: DirectiveWith<W> | undefined;
  for (const clause of clauses) {
    const keyword = clause.word.text;
    if (keyword === "with") {
      current = { word: clause.word, ...(clause.value ? { name: clause.value } : {}), clauses: [] };
      owners.withs.push(current);
    } else if (current && DIRECTIVE_WITH_OWNED_WORDS.includes(keyword)) {
      current.clauses.push(clause);
    } else {
      if (keyword === "using") current = undefined;
      owners.line.push(clause);
    }
  }
  return owners;
}

export function directiveOwners<W extends { text: string }>(
  kind: DirectiveKind,
  clauses: readonly DirectiveClause<W>[],
): DirectiveOwners<W> {
  const using = clauses.findLast((clause) => clause.word.text === "using");
  const first = clauses.find((clause) => clause.word.text === "with");
  const owners: DirectiveOwners<W> = DIRECTIVE_KINDS_WITH_SEVERAL_WITHS.includes(kind)
    ? ownClauses(clauses)
    : { line: clauses.filter((clause) => clause.word.text !== "with" || clause === first), withs: [] };
  return using ? { ...owners, using } : owners;
}

export function directiveKind(bracket: DirectiveBracket, content: string): DirectiveKind {
  if (bracket === "audio") return "audio";
  const verb = content.replaceAll("\t", " ").trimStart().split(" ")[0];
  if (!verb) return "image";
  if (DIRECTIVE_LOAD_WORDS.includes(verb)) return "load";
  if (isLayoutVerb(verb)) return "layout";
  if (DIRECTIVE_MOVIE_WORDS.includes(verb)) return "cutscene";
  return "image";
}

export function isDirectiveControl(kind: DirectiveKind, word: string): boolean {
  if (kind === "text") return word === "write" || word === "erase";
  return kind === "layout" ? isLayoutVerb(word) : DIRECTIVE_CONTROL_WORDS.includes(word);
}

function splitNames(word: DirectiveWord): DirectiveWord[] {
  const names: DirectiveWord[] = [];
  let from = word.from;
  for (const part of word.text.split("+")) {
    if (part) names.push({ text: part, from, to: from + part.length });
    from += part.length + 1;
  }
  return names;
}

export function readDirective(
  bracket: DirectiveBracket,
  content: string,
  kind: DirectiveKind = directiveKind(bracket, content),
): DirectiveReading {
  const words = directiveWords(content);
  const reading: DirectiveReading = { bracket, kind, words, names: [], clauses: [], values: {} };
  if (kind === "layout" && words[0]?.text === LayoutVerb.navigate) {
    reading.control = words[0];
    let i = 1;
    const screen = words[i];
    if (screen && !DIRECTIVE_CLAUSE_WORDS.includes(screen.text)) {
      reading.target = screen;
      i += 1;
    }
    if (words[i]?.text === "to") {
      i += 1;
      const destination = words[i];
      if (destination) {
        reading.destination = destination;
        i += 1;
      }
    }
    reading.clauses = parseDirectiveClauses(words.slice(i));
    reading.values = directiveClauseValues(reading.clauses);
    return reading;
  }
  let rest = words;
  if (words[0] && isDirectiveControl(kind, words[0].text)) {
    reading.control = words[0];
    if (words[1]) reading.target = words[1];
    rest = words.slice(2);
  }
  const clauseAt = rest.findIndex((word) => DIRECTIVE_CLAUSE_WORDS.includes(word.text));
  const nameWords = clauseAt >= 0 ? rest.slice(0, clauseAt) : rest;
  reading.names = nameWords.flatMap(splitNames);
  reading.clauses = parseDirectiveClauses(clauseAt >= 0 ? rest.slice(clauseAt) : []);
  reading.values = directiveClauseValues(reading.clauses);
  return reading;
}

interface DirectiveNode {
  name: string;
  from: number;
  to: number;
  firstChild: DirectiveNode | null;
  nextSibling: DirectiveNode | null;
}

const DIRECTIVE_WORD_NODES: ReadonlySet<string> = new Set([
  "AssetCommandControl",
  "AssetCommandTarget",
  "AssetCommandName",
  "AssetCommandNoneName",
  "AssetCommandClauseKeyword",
  "AssetCommandClauseValue",
]);

export function readDirectiveNode(
  node: DirectiveNode,
  read: (from: number, to: number) => string,
): DirectiveReading | undefined {
  const bracket = Object.hasOwn(DIRECTIVE_NODE_BRACKETS, node.name) ? DIRECTIVE_NODE_BRACKETS[node.name] : undefined;
  if (!bracket) return undefined;
  const found: { kind: string; word: DirectiveWord }[] = [];
  const visit = (parent: DirectiveNode) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (DIRECTIVE_WORD_NODES.has(child.name)) {
        const names = child.name === "AssetCommandName" || child.name === "AssetCommandNoneName";
        const text = read(child.from, child.to).replace(names ? /[+ \t]+$/ : /[ \t]+$/, "");
        found.push({ kind: child.name, word: { text, from: child.from, to: child.from + text.length } });
      } else if (child.name !== "Annotation") {
        visit(child);
      }
    }
  };
  visit(node);
  const words = found.map((entry) => entry.word);
  const control = found.find((entry) => entry.kind === "AssetCommandControl")?.word;
  const kind: DirectiveKind =
    bracket === "audio"
      ? "audio"
      : !control
        ? "image"
        : DIRECTIVE_LOAD_WORDS.includes(control.text)
          ? "load"
          : isLayoutVerb(control.text)
            ? "layout"
            : DIRECTIVE_MOVIE_WORDS.includes(control.text)
              ? "cutscene"
              : "image";
  const reading: DirectiveReading = { bracket, kind, words, names: [], clauses: [], values: {} };
  if (control) reading.control = control;
  const target = found.find((entry) => entry.kind === "AssetCommandTarget")?.word;
  if (target) reading.target = target;
  reading.names = found
    .filter((entry) => entry.kind === "AssetCommandName" || entry.kind === "AssetCommandNoneName")
    .map((entry) => entry.word);
  const clauseWords = found
    .filter((entry) => entry.kind === "AssetCommandClauseKeyword" || entry.kind === "AssetCommandClauseValue")
    .map((entry) => entry.word);
  const navigates = kind === "layout" && control?.text === LayoutVerb.navigate;
  const controlAt = found.findIndex((entry) => entry.kind === "AssetCommandControl");
  const toAt = found[controlAt + 1]?.kind === "AssetCommandTarget" ? controlAt + 2 : controlAt + 1;
  const destinationAt =
    navigates &&
    found[toAt]?.kind === "AssetCommandClauseKeyword" &&
    found[toAt]!.word.text === "to" &&
    found[toAt + 1]?.kind === "AssetCommandClauseValue"
      ? toAt
      : -1;
  if (destinationAt >= 0) {
    reading.destination = found[destinationAt + 1]!.word;
    const skipped = new Set([found[destinationAt]!.word, reading.destination]);
    reading.clauses = parseDirectiveClauses(clauseWords.filter((word) => !skipped.has(word)));
  } else {
    reading.clauses = parseDirectiveClauses(clauseWords);
  }
  reading.values = directiveClauseValues(reading.clauses);
  return reading;
}

export interface SourceDirective extends DirectiveReading {
  from: number;
  to: number;
  contentFrom: number;
  contentTo: number;
}

export const DIRECTIVE_NODE_BRACKETS: Readonly<Record<string, DirectiveBracket>> = {
  ImageCommand: "image",
  AudioCommand: "audio",
};

export interface TextDirectiveNodeParts {
  readonly control?: DirectiveWord;
  readonly target?: DirectiveWord;
  readonly body?: { readonly from: number; readonly to: number };
  readonly inner: { readonly from: number; readonly to: number };
}

export type TextDirectiveClassification =
  | "bare"
  | "undeclared"
  | "write"
  | "empty-write"
  | "erase"
  | "erase-with-body";

export interface ClassifiedTextDirective extends TextDirectiveNodeParts {
  readonly baseTarget: string;
  readonly bodyText: string;
  readonly kind: TextDirectiveClassification;
}

export function isControlledTextDirective(node: DirectiveNode): boolean {
  if (node.name !== "TextDirective") return false;
  const visit = (parent: DirectiveNode): boolean => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.name === "AssetCommandControl") return true;
      if (
        child.name !== "TextDirectiveBody" &&
        child.name !== "TextDirectiveBeginMark" &&
        child.name !== "TextDirectiveEndMark" &&
        visit(child)
      ) {
        return true;
      }
    }
    return false;
  };
  return visit(node);
}

export function readTextDirectiveNode(
  node: DirectiveNode,
  read: (from: number, to: number) => string,
): TextDirectiveNodeParts | undefined {
  if (node.name !== "TextDirective") return undefined;
  let control: DirectiveWord | undefined;
  let target: DirectiveWord | undefined;
  let body: { from: number; to: number } | undefined;
  let innerFrom = Math.min(node.from + 1, node.to);
  let innerTo = Math.max(innerFrom, node.to - 1);
  const visit = (parent: DirectiveNode) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.name === "TextDirectiveBeginMark") {
        innerFrom = child.to;
      } else if (child.name === "TextDirectiveEndMark") {
        innerTo = child.from;
      } else if (child.name === "AssetCommandControl" && !control) {
        const text = read(child.from, child.to).trim();
        control = { text, from: child.from, to: child.from + text.length };
      } else if (child.name === "AssetCommandTarget" && !target) {
        const text = read(child.from, child.to).trim();
        target = { text, from: child.from, to: child.from + text.length };
      } else if (child.name === "TextDirectiveBody" && !body) {
        body = { from: child.from, to: child.to };
      } else if (child.name !== "TextDirectiveBody") {
        visit(child);
      }
    }
  };
  visit(node);
  const inner = { from: innerFrom, to: Math.max(innerFrom, innerTo) };
  return {
    ...(control ? { control } : {}),
    ...(target ? { target } : {}),
    ...(body ? { body } : {}),
    inner,
  };
}

export function classifyTextDirective(
  node: DirectiveNode,
  read: (from: number, to: number) => string,
  hasTarget: (name: string) => boolean,
): ClassifiedTextDirective | undefined {
  const parts = readTextDirectiveNode(node, read);
  if (!parts) return undefined;
  if (!parts.control || !parts.target) {
    const range = parts.body ?? parts.inner;
    return {
      ...parts,
      baseTarget: "",
      bodyText: read(range.from, range.to),
      kind: "bare",
    };
  }
  const baseTarget = parts.target.text.split("#")[0] ?? "";
  const bodyText = parts.body ? read(parts.body.from, parts.body.to) : "";
  const hasBody = bodyText.trim().length > 0;
  let kind: TextDirectiveClassification;
  if (!baseTarget || !hasTarget(baseTarget)) {
    kind = "undeclared";
  } else if (parts.control.text === "erase") {
    kind = hasBody ? "erase-with-body" : "erase";
  } else {
    kind = hasBody ? "write" : "empty-write";
  }
  return { ...parts, baseTarget, bodyText, kind };
}

export interface BareTextDirectiveResolution {
  readonly target: string;
  readonly declared: boolean;
  readonly range: { readonly from: number; readonly to: number };
}

export function resolveBareTextDirective(
  classified: ClassifiedTextDirective,
  textFallback: (() => string) | undefined,
  hasLayoutElement: (name: string) => boolean,
): BareTextDirectiveResolution | undefined {
  if (classified.kind !== "bare" && classified.kind !== "undeclared") return undefined;
  const target = textFallback ? textFallback() : "parenthetical";
  const declared = Boolean(target && hasLayoutElement(target));
  const range =
    classified.kind === "bare" && classified.body ? classified.body : classified.inner;
  return { target, declared, range };
}

export function readSourceDirective(
  node: { name: string; from: number; to: number },
  read: (from: number, to: number) => string,
): SourceDirective | undefined {
  const bracket = Object.hasOwn(DIRECTIVE_NODE_BRACKETS, node.name) ? DIRECTIVE_NODE_BRACKETS[node.name] : undefined;
  if (!bracket) return undefined;
  const text = read(node.from, node.to);
  const closeAt = text.indexOf(DIRECTIVE_CLOSERS[bracket], 2);
  if (closeAt < 0) return undefined;
  const contentFrom = node.from + 2;
  const reading = readDirective(bracket, text.slice(2, closeAt));
  const shift = (word: DirectiveWord): DirectiveWord => ({ text: word.text, from: word.from + contentFrom, to: word.to + contentFrom });
  return {
    bracket,
    kind: reading.kind,
    words: reading.words.map(shift),
    ...(reading.control ? { control: shift(reading.control) } : {}),
    ...(reading.target ? { target: shift(reading.target) } : {}),
    names: reading.names.map(shift),
    ...(reading.destination ? { destination: shift(reading.destination) } : {}),
    clauses: reading.clauses.map((clause) => ({
      word: shift(clause.word),
      takesValue: clause.takesValue,
      ...(clause.value ? { value: shift(clause.value) } : {}),
    })),
    values: reading.values,
    from: node.from,
    to: node.to,
    contentFrom,
    contentTo: node.from + closeAt,
  };
}

export function readSourceDirectives(
  tree: { iterate(spec: { enter(node: { name: string; from: number; to: number }): boolean | void }): void },
  read: (from: number, to: number) => string,
): SourceDirective[] {
  const directives: SourceDirective[] = [];
  tree.iterate({
    enter: (node) => {
      if (!Object.hasOwn(DIRECTIVE_NODE_BRACKETS, node.name)) return undefined;
      const directive = readSourceDirective(node, read);
      if (directive) directives.push(directive);
      return false;
    },
  });
  return directives;
}

const TIME_VALUE = /^-?(?:\d*[.])?\d+(?:ms|s)$/;
const NUMBER_VALUE = /^-?(?:\d*[.])?\d+$/;
const NAME_VALUE = /^[_\p{L}][0-9_\p{L}-]*(?:@[0-9_\p{L}][0-9_\p{L}-]*)*(?<!-)$/u;

export type DirectiveValueKind = "time" | "number" | "name" | "other";

export function directiveValueKind(text: string): DirectiveValueKind {
  if (TIME_VALUE.test(text)) return "time";
  if (NUMBER_VALUE.test(text)) return "number";
  if (NAME_VALUE.test(text)) return "name";
  return "other";
}

export function directiveClauseWords(directive: DirectiveReading): DirectiveWord[] {
  return directive.clauses.flatMap((clause) => [clause.word, ...(clause.value ? [clause.value] : [])]);
}

const ASSET_COMMANDS = new Set(["ImageCommand", "AudioCommand"]);

export function valueClauseOf(node: SyntaxNode | null | undefined): SyntaxNode | null {
  for (let current = node ?? null; current; current = current.parent) {
    if (current.name === "AssetCommandValueClause") return current;
    if (ASSET_COMMANDS.has(current.name)) return null;
  }
  return null;
}

const firstNamed = (node: SyntaxNode, name: string): SyntaxNode | null => {
  const cursor = node.cursor();
  do {
    if (cursor.name === name) return cursor.node;
  } while (cursor.next() && cursor.from < node.to);
  return null;
};

export function clauseKeywordNode(clause: SyntaxNode): SyntaxNode | null {
  return firstNamed(clause, "AssetCommandClauseKeyword");
}

export function clauseValueNode(clause: SyntaxNode): SyntaxNode | null {
  return firstNamed(clause, "AssetCommandClauseValue");
}

export function clauseValueTokenNode(clause: SyntaxNode): SyntaxNode | null {
  const value = clauseValueNode(clause);
  if (!value) return null;
  for (const name of ["TimeValue", "NumberValue", "NameValue"]) {
    const token = firstNamed(value, name);
    if (token && token.from === value.from && token.to === value.to) return token;
  }
  return value;
}

export function keywordOfValue(node: SyntaxNode | null | undefined): SyntaxNode | null {
  const clause = valueClauseOf(node);
  return clause ? clauseKeywordNode(clause) : null;
}

const article = (kind: string): string => (/^[aeiou]/.test(kind) ? "an" : "a");

const CLAUSE_WORD_SWAPS: Readonly<Record<string, string>> = { with: "using", using: "with" };

export type UsingRefusal = "sound" | "clear" | "animate";

export const usingRefusalOf = (directive: {
  bracket: string;
  kind: string;
  control?: { text: string };
  names: readonly unknown[];
}): UsingRefusal | undefined =>
  directive.bracket === "audio"
    ? "sound"
    : directive.kind === "layout" && directive.control?.text === LayoutVerb.clear
      ? "clear"
      : directive.control?.text === "animate" && directive.names.length === 0
        ? "animate"
        : undefined;

export const clauseWordKindMessage = (name: string, kind: string, word: string): string =>
  `\`${name}\` is ${article(kind)} ${kind}: write \`${word} ${name}\``;

export const animationOnClearMessage = (name: string): string =>
  `\`${name}\` is an animation, and \`clear\` plays no animation: remove \`with ${name}\``;

export const transitionBesideUsingMessage = (name: string, written: string): string =>
  `\`${name}\` is a transition, and this line already has \`${written ? `using ${written}` : "using"}\`: keep one transition, after \`using\``;

export const transitionWithoutUsingMessage = (name: string, refusal: Exclude<UsingRefusal, "sound">): string =>
  refusal === "clear"
    ? `\`${name}\` is a transition, and \`clear\` plays no animation: remove \`with ${name}\``
    : `\`${name}\` is a transition, and this line takes none: name an animation after \`with\``;

const CLAUSE_WORD_KIND_MESSAGE = /^`([^`]+)` is an? [_a-z]+: write `([a-z]+) \1`$/;

const USING_LINE_EXAMPLES: Readonly<Record<string, string>> = { load: "load chapter2", play: "play intro" };

export const usingLineMessage = (control: "load" | "play", transition?: string): string =>
  transition
    ? `A \`${control}\` line names its transition with \`using\`: write \`using ${transition}\``
    : `A \`${control}\` line names its transition with \`using\`\n> e.g. \`[[${USING_LINE_EXAMPLES[control]} using fade]]\``;

const USING_LINE_MESSAGE = /^A `(?:load|play)` line names its transition with `using`: write `using ([^`]+)`$/;

export const usingLineFixOf = (message: string): { transition: string } | undefined => {
  const match = USING_LINE_MESSAGE.exec(message);
  return match ? { transition: match[1]! } : undefined;
};

export const clauseWordKindFixOf = (
  message: string,
): { name: string; word: string; written: string } | undefined => {
  const match = CLAUSE_WORD_KIND_MESSAGE.exec(message);
  const written = match ? CLAUSE_WORD_SWAPS[match[2]!] : undefined;
  return match && written ? { name: match[1]!, word: match[2]!, written } : undefined;
};

export interface MorphClause {
  keyword: DirectiveWord;
  value?: DirectiveWord;
}

export function morphClauseOf(directive: SourceDirective): MorphClause | undefined {
  if (directive.kind !== "image") return undefined;
  const clause = [...directive.clauses].reverse().find((clause) => clause.word.text === "morph");
  return clause ? { keyword: clause.word, ...(clause.value ? { value: clause.value } : {}) } : undefined;
}

export const isBuiltinMorphName = (name: string): boolean => name.startsWith("$");

export const unknownMorphMessage = (name: string): string =>
  `No morph named \`${name}\`. A \`morph\` clause names a speech morph, or \`${MORPH_PICK_NONE}\` to play none.`;

export const directiveOwnLookPick = (
  tree: Tree,
  read: (from: number, to: number) => string,
  at: number,
): string | undefined =>
  readSourceDirectives(tree, read).some(
    (directive) => directive.kind === "image" && directive.contentFrom <= at && at < directive.contentTo,
  )
    ? MORPH_PICK_NONE
    : undefined;

const FILTERED_NAME = /^([^:]+)((?::[^:\s]+)+)$/u;
const TILDE_JOINED_NAME = /^[_\p{L}][0-9_\p{L}-]*(?:@[0-9_\p{L}][0-9_\p{L}-]*)*(?:~[0-9_\p{L}][0-9_\p{L}.-]*)+$/u;

export interface DirectivePictureNames {
  base: string;
  filtered?: string;
}

export function pictureNamesOf(written: string): DirectivePictureNames | undefined {
  const filtered = FILTERED_NAME.exec(written);
  const base = filtered ? filtered[1]! : written;
  if ((directiveValueKind(base) !== "name" && !TILDE_JOINED_NAME.test(base)) || base === "none") return undefined;
  return { base, ...(filtered ? { filtered: sortFilteredName(written) } : {}) };
}
