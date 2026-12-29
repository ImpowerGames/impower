import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { isLuauFile, processLuauEscapes, RESERVED } from "@impower/sparkdown/src/compiler/syntax";
import { ERROR_TYPE, SPARKDOWN_ONLY, storyLevelPath } from "@impower/sparkdown/src/compiler/typecheck";
import type { CompletionsAt, CompletionsAtResult, TypedCompletion } from "@impower/sparkdown/src/typecheck/typeQueries";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { CompletionItemKind, CompletionItemTag, InsertTextFormat, type CompletionContext, type CompletionItem, type CompletionList, type Range } from "vscode-languageserver";
import { holdsCode, NAME_AFTER, NAME_BEFORE, quotedTextAt, stringPartNodeAt } from "./defineValueAt";
import { isMemberOperator, PLAIN_FIELD } from "./getMemberCompletions";
import { isKindAfterNew } from "./newDefinitions";
import { isInStoryBraces } from "./storyBraces";
import { readableType } from "./typeText";
import { typeNameItem } from "./typeNamesInScope";
import { takesTypesAt } from "./unaskedCompletions";

type Operator = "." | ":";

interface TextSlot {
  open: string;
  range: Range;
  hasCode: boolean;
}

export interface TypedCompletionSite {
  range: Range;
  operator?: { text: Operator; range: Range };
  quoted?: TextSlot;
  called: boolean;
  inTypeFunction: boolean;
}

const enum Rank {
  Matches = "0",
  ReturnsMatch = "1",
  Ordinary = "2",
  Deprecated = "3",
  WrongOperator = "4",
}

const FITS_PROPERTY = "!";
const LINE_READ = 1024;
const OPERATOR_BEFORE = /([.:])\s*$/;
const CALLED_AFTER = /^[ \t]*\(|^["'{`]/;
const FUNCTION_TYPE = /^(?:@checked )?(?:<[^(]*>)?\(/;
const TAKES_STRING_FIRST = /^(?:@checked )?\(string[,)]/;
const UNKNOWN_TYPE = /^(?:any|unknown|\*error-type\*)$/;
const CONTROL = /[\x00-\x1f]/;
const ESCAPABLE = /[\x00-\x1f\\{"'`]/g;
const NAMED_ESCAPES: Readonly<Record<string, string>> = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };
const GENERATED_BODY = /  end$/;
const SNIPPET_SPECIAL = /[\\$}]/g;
const TYPE_FUNCTION_NODE = "LuauFunctionTypeDeclaration";
const TYPE_WITHOUT_VALUES = /\b(?:buffer|vector|integer)\b/;
const FEWEST_LIBRARY_MEMBERS = 10;
const UNSUPPORTED_TYPE = "integer";

const isCheckedLuau = (node: SyntaxNode): boolean => {
  const path = storyLevelPath(node);
  return path.at(-1)!.name.startsWith("Luau") && !path.some(({ name }) => SPARKDOWN_ONLY.has(name));
};

const isInTypeFunction = (node: SyntaxNode): boolean => {
  for (let at: SyntaxNode | null = node; at; at = at.parent) if (at.name === TYPE_FUNCTION_NODE) return true;
  return false;
};

export const typedCompletionSiteAt = (
  document: SparkdownDocument,
  tree: Tree,
  offset: number,
  context: CompletionContext | undefined,
): TypedCompletionSite | undefined => {
  if (!takesTypesAt(document, tree, offset, context)) return undefined;
  const node = tree.resolveInner(offset, -1);
  if (!isLuauFile(document.uri) && !isCheckedLuau(node) && !isInStoryBraces(node)) return undefined;
  const before = document.read(Math.max(0, offset - LINE_READ), offset);
  const after = document.read(offset, offset + LINE_READ);
  const from = offset - NAME_BEFORE.exec(before)![0].length;
  const wordRest = NAME_AFTER.exec(after)![0].length;
  const upToWord = before.slice(0, before.length - (offset - from));
  const written = OPERATOR_BEFORE.exec(upToWord);
  const operatorFrom = from - (written?.[0].length ?? 0);
  const operator = written && isMemberOperator(tree, operatorFrom) ? written : undefined;
  if (written?.[0] === "." && isKindAfterNew(tree.resolveInner(operatorFrom, -1))) return undefined;
  const string = stringPartNodeAt(tree, offset);
  const text = string?.part === "text" ? quotedTextAt(string.node, offset, (start, end) => document.read(start, end)) : undefined;
  if (string?.part === "text" && !text) return undefined;
  const quoted = text && { open: text.open, range: document.range(text.from, text.to), hasCode: holdsCode(string!.node) };
  return {
    range: document.range(from, offset + wordRest),
    ...(operator && !quoted ? { operator: { text: operator[1] as Operator, range: document.range(operatorFrom, operatorFrom + 1) } } : {}),
    ...(quoted ? { quoted } : {}),
    called: CALLED_AFTER.test(after.slice(wordRest)),
    inTypeFunction: isInTypeFunction(node),
  };
};

export const asPropertyValue = (item: CompletionItem, index: number): CompletionItem => ({
  ...item,
  sortText: FITS_PROPERTY + String(index).padStart(10, "0"),
});

const isPropertyValue = ({ sortText }: CompletionItem): boolean => sortText?.startsWith(FITS_PROPERTY) === true;

const rankOf = ({ typeCorrect, wrongIndexType, replaceDotWithColon, deprecated }: TypedCompletion): Rank => {
  if (wrongIndexType && !replaceDotWithColon) return Rank.WrongOperator;
  if (deprecated) return Rank.Deprecated;
  if (typeCorrect === "correct") return Rank.Matches;
  return typeCorrect === "correctFunctionResult" ? Rank.ReturnsMatch : Rank.Ordinary;
};

const typeText = ({ type, truncated }: TypedCompletion): string | undefined =>
  type === null || type === ERROR_TYPE ? undefined : readableType(type, truncated);

const asSnippet = (text: string): string => text.replace(SNIPPET_SPECIAL, (special) => `\\${special}`);

const withCall = (item: CompletionItem, { parens }: TypedCompletion, site: TypedCompletionSite): CompletionItem => {
  if (parens === "none" || site.called || site.quoted || item.insertTextFormat === InsertTextFormat.Snippet) return item;
  const name = asSnippet(item.textEdit?.newText ?? item.insertText ?? item.label);
  const text = parens === "cursorInside" ? `${name}($0)` : `${name}()$0`;
  const called = { ...item, insertTextFormat: InsertTextFormat.Snippet };
  return item.textEdit ? { ...called, textEdit: { ...item.textEdit, newText: text } } : { ...called, insertText: text };
};

const withEntry = (item: CompletionItem, entry: TypedCompletion, site: TypedCompletionSite): CompletionItem => {
  const detail = entry.kind === "keyword" ? undefined : entry.kind === "generatedFunction" ? item.label : typeText(entry);
  const tags = item.tags ?? (entry.deprecated ? [CompletionItemTag.Deprecated] : undefined);
  const colon = entry.replaceDotWithColon && site.operator ? [{ range: site.operator.range, newText: ":" }] : undefined;
  return withCall(
    {
      ...item,
      ...(detail && !(entry.kind === "type" && detail === item.label) ? { detail } : {}),
      ...(tags ? { tags } : {}),
      ...(colon ? { additionalTextEdits: colon } : {}),
    },
    entry,
    site,
  );
};

const memberKind = ({ type }: TypedCompletion) =>
  type !== null && FUNCTION_TYPE.test(type) ? CompletionItemKind.Method : CompletionItemKind.Field;

const isUncallable = ({ wrongIndexType, type }: TypedCompletion) =>
  wrongIndexType && type !== null && !FUNCTION_TYPE.test(type) && !UNKNOWN_TYPE.test(type);

const isWholeLiteral = ({ kind, name }: TypedCompletion) => kind === "string" && name.startsWith('"');

const valueOf = (entry: TypedCompletion): string =>
  entry.kind === "string" ? processLuauEscapes(isWholeLiteral(entry) ? entry.name.slice(1, -1) : entry.name) : entry.name;

const escaped = (character: string, quote: string): string => {
  if (character === "{") return quote === "'" ? character : "\\{";
  if (character < " ") return NAMED_ESCAPES[character] ?? `\\${String(character.charCodeAt(0)).padStart(3, "0")}`;
  return character === "\\" || character === quote ? `\\${character}` : character;
};

const writtenIn = (value: string, open: string): string | undefined => {
  if (!open.startsWith("[")) return value.replace(ESCAPABLE, (character) => escaped(character, open));
  const close = open.replaceAll("[", "]");
  return CONTROL.test(value) || `${value}${close}`.indexOf(close) < value.length ? undefined : value;
};

const labelOf = (entry: TypedCompletion, { quoted }: TypedCompletionSite): string | undefined => {
  if (!quoted) return isWholeLiteral(entry) ? `"${writtenIn(valueOf(entry), '"')}"` : entry.name;
  if (quoted.hasCode || (entry.kind !== "string" && entry.kind !== "property")) return undefined;
  return writtenIn(valueOf(entry), quoted.open);
};

const itemFor = (label: string, entry: TypedCompletion, site: TypedCompletionSite): CompletionItem | undefined => {
  const { kind } = entry;
  const { range, quoted, operator } = site;
  if (!label) return undefined;
  if (quoted) {
    return {
      label,
      kind: kind === "string" ? CompletionItemKind.Constant : CompletionItemKind.Field,
      textEdit: { range: quoted.range, newText: label },
    };
  }
  switch (kind) {
    case "type":
      return label === UNSUPPORTED_TYPE ? undefined : { ...typeNameItem(label), textEdit: { range, newText: label } };
    case "property":
      if (!PLAIN_FIELD.test(label) || RESERVED.has(label) || (operator?.text === ":" && isUncallable(entry))) return undefined;
      return { label, kind: memberKind(entry), textEdit: { range, newText: label } };
    case "string": {
      const plain = valueOf(entry);
      if (!isWholeLiteral(entry) && (!PLAIN_FIELD.test(plain) || RESERVED.has(plain))) return undefined;
      return { label, filterText: plain, kind: CompletionItemKind.Constant, textEdit: { range, newText: label } };
    }
    case "generatedFunction": {
      const text = entry.insertText;
      if (!text) return undefined;
      return {
        label: text.replace(GENERATED_BODY, ""),
        kind: CompletionItemKind.Snippet,
        labelDetails: { description: "new function" },
        insertTextFormat: InsertTextFormat.Snippet,
        textEdit: { range, newText: asSnippet(text).replace(GENERATED_BODY, " $0 end") },
      };
    }
    case "binding":
      if (!site.inTypeFunction) return undefined;
      return { label, kind: memberKind(entry) === CompletionItemKind.Method ? CompletionItemKind.Function : CompletionItemKind.Variable };
    default:
      return undefined;
  }
};

const isKey = (entry: TypedCompletion) => entry.kind === "property" || (entry.kind === "string" && !isWholeLiteral(entry));

const isRefuted = (item: CompletionItem, { context, entries }: CompletionsAt, site: TypedCompletionSite): boolean => {
  if (context === "property") return !site.operator && !site.quoted && entries.length > 0 && entries.every(isKey);
  return site.inTypeFunction && !site.operator && context !== "string" && entries.length > 0 && !RESERVED.has(item.label);
};

const byLabel = (readable: TypedCompletion[], site: TypedCompletionSite): Map<string, TypedCompletion> => {
  const entries = new Map<string, TypedCompletion>();
  for (const entry of readable) {
    const label = labelOf(entry, site);
    if (label !== undefined && (entry.kind === "property" || !entries.has(label))) entries.set(label, entry);
  }
  return entries;
};

const isOutsideTypeFunction = ({ kind, type }: TypedCompletion, site: TypedCompletionSite) => site.inTypeFunction && kind === "binding" && type === null;

const takesStringFirst = ({ type }: TypedCompletion) => type !== null && TAKES_STRING_FIRST.test(type);

const withStringMethods = (entries: TypedCompletion[]): TypedCompletion[] =>
  entries.some((entry) => entry.replaceDotWithColon && takesStringFirst(entry))
    ? entries.map((entry) => (takesStringFirst(entry) ? { ...entry, replaceDotWithColon: true } : entry))
    : entries;

const isUnportedLibrary = (entries: TypedCompletion[]) =>
  entries.length >= FEWEST_LIBRARY_MEMBERS &&
  entries.every(({ kind, type }) => kind === "property" && type !== null && TYPE_WITHOUT_VALUES.test(type));

const kindEntry = (name: string): TypedCompletion => ({
  name,
  kind: "type",
  type: name,
  truncated: false,
  typeCorrect: "none",
  parens: "none",
  wrongIndexType: false,
  indexedWithSelf: false,
  deprecated: false,
  replaceDotWithColon: false,
});

const withKinds = ({ context, entries }: CompletionsAt, kinds: readonly string[], site: TypedCompletionSite): TypedCompletion[] => {
  if (context !== "type" || entries.length === 0 || site.inTypeFunction) return entries;
  const listed = new Set(entries.map(({ name }) => name));
  return [...entries, ...kinds.filter((name) => !listed.has(name)).map(kindEntry)].sort((a, b) => (a.name < b.name ? -1 : 1));
};

const withTypedCompletions = (
  items: CompletionItem[] | null | undefined,
  answer: CompletionsAt,
  site: TypedCompletionSite,
  kinds: readonly string[],
): CompletionItem[] | null | undefined => {
  const readable = withStringMethods(withKinds(answer, kinds, site).filter((entry) => !isOutsideTypeFunction(entry, site)));
  const entries = byLabel(readable, site);
  const listed = new Set<string>();
  const joined: CompletionItem[] = [];
  const add = (item: CompletionItem, rank: Rank, order: string) => joined.push({ ...item, sortText: rank + order });
  const keyword = answer.entries.some(({ kind }) => kind === "generatedFunction") ? items?.find(({ label }) => label === "function") : undefined;
  for (const item of items ?? []) {
    if (isPropertyValue(item)) {
      listed.add(item.label);
      add(item, Rank.Matches, item.sortText!);
      continue;
    }
    const found = entries.get(item.label);
    const isOther = found && isKey(found) && !site.operator && !site.quoted;
    if (isOther && itemFor(item.label, found, site)) continue;
    const entry = isOther ? undefined : found;
    listed.add(item.label);
    const order = `${item.sortText ?? ""}${item === keyword ? "1" : ""}`;
    if (entry) {
      if (site.operator?.text === ":" && isUncallable(entry)) continue;
      add(withEntry(item, entry, site), rankOf(entry), order);
    } else if (!isRefuted(item, answer, site)) {
      add(item, item.tags?.includes(CompletionItemTag.Deprecated) ? Rank.Deprecated : Rank.Ordinary, order);
    }
  }
  const added = isUnportedLibrary(answer.entries) ? [] : [...entries];
  added.forEach(([label, entry], index) => {
    if (listed.has(label)) return;
    const item = itemFor(label, entry, site);
    const order = entry.kind === "generatedFunction" ? keyword?.sortText : undefined;
    if (item) add(withEntry(item, entry, site), rankOf(entry), order ?? String((items?.length ?? 0) + index).padStart(10, "0"));
  });
  return joined.length > 0 || items?.length ? joined : items;
};

export const completionsWithTypes = async (
  items: CompletionItem[] | null | undefined,
  site: TypedCompletionSite | undefined,
  ask: () => Promise<CompletionsAtResult>,
  kinds: () => readonly string[] = () => [],
): Promise<CompletionItem[] | CompletionList | null | undefined> => {
  if (!site) return items;
  const answer = await ask();
  if (answer.status === "ok") return withTypedCompletions(items, answer, site, kinds());
  return answer.status === "outdated" ? { isIncomplete: true, items: items ?? [] } : items;
};
