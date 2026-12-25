import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { isLuauFile, isTopLevelNode, RESERVED } from "@impower/sparkdown/src/compiler/syntax";
import { SPARKDOWN_ONLY } from "@impower/sparkdown/src/compiler/typecheck/bridge/LuauUnitNodes";
import type { CompletionsAt, CompletionsAtResult, TypedCompletion } from "@impower/sparkdown/src/typecheck/typeQueries";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { CompletionItemKind, CompletionItemTag, InsertTextFormat, type CompletionItem, type CompletionList, type Range } from "vscode-languageserver";
import { NAME_AFTER, NAME_BEFORE, stringPartNodeAt } from "./defineValueAt";

type Operator = "." | ":";

interface TextSlot {
  range: Range;
  quote: string;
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

const LINE_READ = 1024;
const OPERATOR_BEFORE = /([.:])\s*$/;
const NOT_A_MEMBER_OPERATOR = /(?:\.\.|::|(?<![\p{L}\p{N}_])\d[\p{L}\p{N}_]*\.)\s*$/u;
const CALLED_AFTER = /^[ \t]*\(|^["'{`]/;
const PLAIN_NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const CHECKED = /^@checked /;
const FUNCTION_TYPE = /^(?:@checked )?(?:<[^(]*>)?\(/;
const UNKNOWN_TYPE = /^(?:any|unknown|\*error-type\*)$/;
const GENERATED_BODY = /  end$/;
const SNIPPET_SPECIAL = /[\\$}]/g;
const STORY_BLOCK_CONTENT = /^LuauSparkdown(?:(?:If|Elseif|Else|Do|Choose)Block|(?:For|While|Repeat)Loop|ChooseThenClause)_content$/;
const TYPE_FUNCTION_NODE = "LuauFunctionTypeDeclaration";
const DECLARED_NAMES: ReadonlySet<string | undefined> = new Set(["var", "param", "const", "function"]);
const LIBRARY_MEMBERS: ReadonlySet<string | undefined> = new Set(["function", "constant", "library"]);

const isCheckedLuau = (node: SyntaxNode): boolean => {
  let at = node;
  while (!isTopLevelNode(at) && at.parent && !STORY_BLOCK_CONTENT.test(at.parent.name)) at = at.parent;
  return at.name.startsWith("Luau") && !SPARKDOWN_ONLY.has(at.name);
};

const isInTypeFunction = (node: SyntaxNode): boolean => {
  for (let at: SyntaxNode | null = node; at; at = at.parent) if (at.name === TYPE_FUNCTION_NODE) return true;
  return false;
};

const quotedSlotAt = (document: SparkdownDocument, tree: Tree, offset: number): TextSlot | undefined => {
  const string = stringPartNodeAt(tree, offset);
  if (string?.part !== "text") return undefined;
  const { node } = string;
  const quote = document.read(node.from, node.from + 1);
  const end = node.getChild(`${node.name}_end`);
  const closed = !!end && document.read(end.from, end.to).startsWith(quote);
  const lineEnd = offset + /^[^\r\n]*/.exec(document.read(offset, offset + LINE_READ))![0].length;
  const to = Math.max(offset, closed ? end.from : Math.min(node.to, lineEnd));
  return { range: document.range(node.from + 1, to), quote };
};

export const typedCompletionSiteAt = (document: SparkdownDocument, tree: Tree, offset: number): TypedCompletionSite | undefined => {
  const node = tree.resolveInner(offset, -1);
  if (!isLuauFile(document.uri) && !isCheckedLuau(node)) return undefined;
  const before = document.read(Math.max(0, offset - LINE_READ), offset);
  const after = document.read(offset, offset + LINE_READ);
  const from = offset - NAME_BEFORE.exec(before)![0].length;
  const wordRest = NAME_AFTER.exec(after)![0].length;
  const upToWord = before.slice(0, before.length - (offset - from));
  const operator = NOT_A_MEMBER_OPERATOR.test(upToWord) ? null : OPERATOR_BEFORE.exec(upToWord);
  const quoted = quotedSlotAt(document, tree, offset);
  const operatorFrom = operator ? from - operator[0].length : from;
  return {
    range: document.range(from, offset + wordRest),
    ...(operator && !quoted ? { operator: { text: operator[1] as Operator, range: document.range(operatorFrom, operatorFrom + 1) } } : {}),
    ...(quoted ? { quoted } : {}),
    called: CALLED_AFTER.test(after.slice(wordRest)),
    inTypeFunction: isInTypeFunction(node),
  };
};

const rankOf = ({ typeCorrect, wrongIndexType, replaceDotWithColon, deprecated }: TypedCompletion): Rank => {
  if (wrongIndexType && !replaceDotWithColon) return Rank.WrongOperator;
  if (deprecated) return Rank.Deprecated;
  if (typeCorrect === "correct") return Rank.Matches;
  return typeCorrect === "correctFunctionResult" ? Rank.ReturnsMatch : Rank.Ordinary;
};

const typeText = ({ type, truncated }: TypedCompletion): string | undefined => (type === null ? undefined : `${type.replace(CHECKED, "")}${truncated ? "…" : ""}`);

const asSnippet = (text: string): string => text.replace(SNIPPET_SPECIAL, (special) => `\\${special}`);

const withCall = (item: CompletionItem, { parens }: TypedCompletion, site: TypedCompletionSite): CompletionItem => {
  if (parens === "none" || site.called || item.insertTextFormat === InsertTextFormat.Snippet) return item;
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
      ...(detail ? { detail } : {}),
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

const textInQuotes = (entry: TypedCompletion, quote: string): string | undefined => {
  if (entry.kind === "property") return /[\\{}\r\n]/.test(entry.name) || entry.name.includes(quote) ? undefined : entry.name;
  return quote === "'" ? entry.name : entry.name.replace(/\{/g, "\\{");
};

const itemFor = (entry: TypedCompletion, site: TypedCompletionSite): CompletionItem | undefined => {
  const { name: label, kind } = entry;
  const { range, quoted, operator } = site;
  if (!label) return undefined;
  if (quoted) {
    if (kind !== "string" && kind !== "property") return undefined;
    const newText = textInQuotes(entry, quoted.quote);
    if (newText === undefined) return undefined;
    return {
      label,
      kind: kind === "string" ? CompletionItemKind.Constant : CompletionItemKind.Field,
      textEdit: { range: quoted.range, newText },
    };
  }
  switch (kind) {
    case "type":
      return { label, labelDetails: { description: "type" }, kind: CompletionItemKind.TypeParameter, textEdit: { range, newText: label } };
    case "property":
      if (!PLAIN_NAME.test(label) || RESERVED.has(label) || (operator?.text === ":" && isUncallable(entry))) return undefined;
      return { label, kind: memberKind(entry), textEdit: { range, newText: label } };
    case "string": {
      const plain = label.replace(/^"|"$/g, "");
      if (operator && !PLAIN_NAME.test(plain)) return undefined;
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

const isKey = ({ kind, name }: TypedCompletion) => kind === "property" || (kind === "string" && !name.startsWith('"'));

const isRefuted = (item: CompletionItem, { context, entries }: CompletionsAt, site: TypedCompletionSite): boolean => {
  if (context === "property") return !site.operator && !site.quoted && entries.length > 0 && entries.every(isKey);
  return site.inTypeFunction && context !== "string" && DECLARED_NAMES.has(item.labelDetails?.description);
};

const listsLibrary = (items: CompletionItem[], site: TypedCompletionSite) =>
  !!site.operator && items.some(({ labelDetails }) => LIBRARY_MEMBERS.has(labelDetails?.description));

export const withTypedCompletions = (
  items: CompletionItem[] | null | undefined,
  answer: CompletionsAt,
  site: TypedCompletionSite,
): CompletionItem[] | null | undefined => {
  const entries = new Map(answer.entries.map((entry) => [entry.name, entry]));
  const listed = new Set<string>();
  const joined: CompletionItem[] = [];
  const add = (item: CompletionItem, rank: Rank, order: string) => joined.push({ ...item, sortText: rank + order });
  const keyword = answer.entries.some(({ kind }) => kind === "generatedFunction") ? items?.find(({ label }) => label === "function") : undefined;
  for (const item of items ?? []) {
    const entry = entries.get(item.label);
    listed.add(item.label);
    const order = `${item.sortText ?? ""}${item === keyword ? "1" : ""}`;
    if (entry) {
      if (site.operator?.text === ":" && isUncallable(entry)) continue;
      add(withEntry(item, entry, site), rankOf(entry), order);
    } else if (!isRefuted(item, answer, site)) {
      add(item, item.tags?.includes(CompletionItemTag.Deprecated) ? Rank.Deprecated : Rank.Ordinary, order);
    }
  }
  const added = listsLibrary(items ?? [], site) ? [] : answer.entries;
  added.forEach((entry, index) => {
    if (listed.has(entry.name)) return;
    const item = itemFor(entry, site);
    const order = entry.kind === "generatedFunction" ? keyword?.sortText : undefined;
    if (item) add(withEntry(item, entry, site), rankOf(entry), order ?? String((items?.length ?? 0) + index).padStart(10, "0"));
  });
  return joined.length > 0 ? joined : items;
};

export const completionsWithTypes = async (
  items: CompletionItem[] | null | undefined,
  site: TypedCompletionSite | undefined,
  ask: () => Promise<CompletionsAtResult>,
): Promise<CompletionItem[] | CompletionList | null | undefined> => {
  if (!site) return items;
  const answer = await ask();
  if (answer.status === "ok") return withTypedCompletions(items, answer, site);
  return answer.status === "outdated" ? { isIncomplete: true, items: items ?? [] } : items;
};
