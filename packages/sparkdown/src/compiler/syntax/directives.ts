import { ASSET_VALUE_CLAUSE_WORDS } from "../../../language/sparkdown.clause-words";
import { LayoutVerb, isLayoutVerb } from "../../../language/sparkdown.layout-verbs";
import type { SyntaxNode, Tree } from "@lezer/common";
import { MORPH_PICK_NONE } from "../../morph/types";
import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import diagnostics from "./directives.diagnostics.ts";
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
  path?: DirectiveWord[];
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

const PATH_WORD = "to";

function pathSteps(control: DirectiveWord | undefined, words: readonly DirectiveWord[]): DirectiveWord[] {
  const steps: DirectiveWord[] = [];
  if (control?.text !== LayoutVerb.open) return steps;
  for (let i = 0; words[i]?.text === PATH_WORD; i += 2) {
    const step = words[i + 1];
    if (!step || directiveValueKind(step.text) !== "name") break;
    steps.push(step);
  }
  return steps;
}

export function readDirective(
  bracket: DirectiveBracket,
  content: string,
  kind: DirectiveKind = directiveKind(bracket, content),
): DirectiveReading {
  const words = directiveWords(content);
  const reading: DirectiveReading = { bracket, kind, words, names: [], clauses: [], values: {} };
  let rest = words;
  if (words[0] && isDirectiveControl(kind, words[0].text)) {
    reading.control = words[0];
    if (words[1]) reading.target = words[1];
    rest = words.slice(2);
    const path = pathSteps(reading.control, rest);
    if (path.length > 0) {
      reading.path = path;
      rest = rest.slice(path.length * 2);
    }
  }
  const clauseAt = reading.path ? 0 : rest.findIndex((word) => DIRECTIVE_CLAUSE_WORDS.includes(word.text));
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
  const path = target && reading.names.length === 0 ? pathSteps(control, clauseWords) : [];
  if (path.length > 0) reading.path = path;
  reading.clauses = parseDirectiveClauses(clauseWords.slice(path.length * 2));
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
    ...(reading.path ? { path: reading.path.map(shift) } : {}),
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

export interface OtherClauseKind {
  word: string;
  kind: "transition" | "animation";
  refusal?: Exclude<UsingRefusal, "sound">;
  beside?: string;
}

export function otherClauseKindReport(name: string, { word, kind, refusal, beside }: OtherClauseKind): Reported {
  if (refusal) return report(diagnostics[refusal === "clear" ? "transition-on-clear" : "refused-transition"], { name });
  if (beside !== undefined) return report(diagnostics["second-transition"], { name, using: beside ? `using ${beside}` : "using" });
  return report(diagnostics[kind === "transition" ? "transition-in-with-clause" : "animation-in-using-clause"], { name, word });
}

const USING_LINE_EXAMPLES = { load: "load chapter2", play: "play intro" } as const;

export const usingLineReport = (control: "load" | "play", transition?: string): Reported =>
  transition
    ? report(diagnostics["using-line"], { control, transition })
    : report(diagnostics["using-line-form"], { control, line: USING_LINE_EXAMPLES[control] });

const SPECIAL_CHARACTER = /[.*+?^${}()|[\]\\]/g;

function readerOf(text: string): (message: string) => Readonly<Record<string, string>> | undefined {
  const named = new Set<string>();
  const parts = text.split(/\{\{(\w+)\}\}/).map((part, index) => {
    if (index % 2 === 0) return part.replace(SPECIAL_CHARACTER, "\\$&");
    if (named.has(part)) return `\\k<${part}>`;
    named.add(part);
    return `(?<${part}>[^\`]+)`;
  });
  const pattern = new RegExp(`^${parts.join("")}$`);
  return (message) => pattern.exec(message)?.groups;
}

const readUsingLine = readerOf(diagnostics["using-line"].text);

const CLAUSE_KIND_READERS = [diagnostics["transition-in-with-clause"], diagnostics["animation-in-using-clause"]].map(({ text }) => readerOf(text));

export const usingLineFixOf = (message: string): { transition: string } | undefined => {
  const transition = readUsingLine(message)?.["transition"];
  return transition ? { transition } : undefined;
};

export const clauseWordKindFixOf = (
  message: string,
): { name: string; word: string; written: string } | undefined => {
  const { name, word = "" } = CLAUSE_KIND_READERS.map((read) => read(message)).find((values) => values) ?? {};
  const written = CLAUSE_WORD_SWAPS[word];
  return name && written ? { name, word, written } : undefined;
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
