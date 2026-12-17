import { type SyntaxNode, type Tree } from "@lezer/common";
import type ts from "typescript";
import { sparkleClosureAttributeEnd } from "../../packages/sparkdown/src/compiler/lower/utils/sparkleBlockEntries";
import { readStructBodyEntries, type StructEntry } from "../../packages/sparkdown/src/compiler/lower/utils/structBodyEntries";
import { unescapeString } from "../../packages/sparkdown/src/compiler/lower/utils/unescapeString";
import { structValueNode } from "../../packages/sparkdown/src/compiler/lower/utils/structValueNode";
import { MORPH_LITERAL_KEYS, MORPH_LITERAL_LIST_KEYS } from "../../packages/sparkdown/src/compiler/morph/morphSchema";
import { braceBodyParts, keywordBraceBody } from "../../packages/sparkdown/src/compiler/utils/braceBlocks";
import { createSparkdownParser } from "../../packages/sparkdown/src/compiler/utils/createSparkdownParser";
import { findChildByName } from "../../packages/sparkdown/src/compiler/utils/findChildByName";
import { processLuauEscapes } from "../../packages/sparkdown/src/compiler/utils/stringLiteralValue";
import BUILTINS from "../../packages/sparkdown/src/compiler/builtins/builtins.sd?raw";

export interface DeclarationSkip {
  line: number;
  keyword: string;
  reason: string;
}

export interface DeclarationResult {
  text: string;
  migrated: number;
  skipped: DeclarationSkip[];
}

export type Parents = Map<string, string | null>;

export interface DeclarationOptions {
  parents?: Parents;
}

interface Edit {
  from: number;
  to: number;
  insert: string;
}

interface Migration {
  block: SyntaxNode;
  keyword: string;
  edits: Edit[];
  close: number;
}

const CONFIG_KINDS: ReadonlyMap<string, string> = new Map([
  ["LuauStyle", "style"],
  ["LuauAnimation", "animation"],
  ["LuauTheme", "theme"],
  ["LuauFraming", "framing"],
  ["LuauMorph", "morph"],
  ["LuauStream", "stream"],
]);

const KEY_TOKEN_NAMES = new Set(["BuiltinComponentName", "DeclarationScalarPropertyKey", "CustomComponentName", "PropertyName"]);

const FIELD_VALUE_NAMES = new Set([
  "StringFieldValueInterpolated",
  "StringFieldValue",
  "NumericFieldValue",
  "BooleanFieldValue",
  "StylingValue",
  "UnquotedStringFieldValue",
]);

const SELECTOR_NAME_NODES = new Set(["StyleAttributeName", "SelectorStateName"]);

const LUAU_KEYWORDS = new Set([
  "and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in",
  "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while",
]);

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

const CUSTOM_PROPERTY_REFERENCE = /var\(([ \t]*)--([A-Za-z0-9_-]+)/g;

const parser = createSparkdownParser();

function descendants(node: SyntaxNode, names: ReadonlySet<string>, out: SyntaxNode[] = []): SyntaxNode[] {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (names.has(child.name)) out.push(child);
    descendants(child, names, out);
  }
  return out;
}

function firstDescendant(node: SyntaxNode, names: ReadonlySet<string>): SyntaxNode | null {
  if (names.has(node.name)) return node;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const found = firstDescendant(child, names);
    if (found) return found;
  }
  return null;
}

function find(node: SyntaxNode, name: string, before = node.to): SyntaxNode | null {
  const cursor = node.cursor();
  do {
    if (cursor.from >= before) return null;
    if (cursor.name === name) return cursor.node;
  } while (cursor.next() && cursor.from < node.to);
  return null;
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf("\n"); i >= 0 && i < offset; i = text.indexOf("\n", i + 1)) line += 1;
  return line;
}

export function underscoreName(name: string): string {
  if (name.startsWith("--_")) return name;
  if (name.startsWith("--")) return `__${name.slice(2).replaceAll("-", "_")}`;
  return name.replaceAll("-", "_");
}

export function rewriteCustomPropertyReferences(value: string): string {
  return value.replace(CUSTOM_PROPERTY_REFERENCE, (whole, space: string, name: string) =>
    name.startsWith("_") ? whole : `var(${space}__${name.replaceAll("-", "_")}`,
  );
}

export function quoteText(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function luauQuote(value: string): string {
  let out = "";
  for (const c of value) {
    if (c === "\\") out += "\\\\";
    else if (c === '"') out += '\\"';
    else if (c === "\n") out += "\\n";
    else if (c === "\r") out += "\\r";
    else if (c === "\t") out += "\\t";
    else if (c.charCodeAt(0) < 0x20) out += `\\${String(c.charCodeAt(0)).padStart(3, "0")}`;
    else out += c;
  }
  return `"${out}"`;
}

function isOneQuotedString(raw: string): boolean {
  if (raw.length < 2 || raw[0] !== '"') return false;
  for (let i = 1; i < raw.length; i += 1) {
    if (raw[i] === "\\") i += 1;
    else if (raw[i] === '"') return i === raw.length - 1;
  }
  return false;
}

function trimmedRange(text: string, node: SyntaxNode): { from: number; to: number } {
  let from = node.from;
  let to = node.to;
  while (from < to && /\s/.test(text[from]!)) from += 1;
  while (to > from && /\s/.test(text[to - 1]!)) to -= 1;
  return { from, to };
}

function isReference(text: string, value: SyntaxNode): boolean {
  const accessor = firstDescendant(value, new Set(["NamespaceAccessor"]));
  if (!accessor) return false;
  const { from, to } = trimmedRange(text, value);
  if (accessor.from !== from || accessor.to !== to) return false;
  return Boolean(firstDescendant(accessor, new Set(["TypeName"])) && firstDescendant(accessor, new Set(["VariableName"])));
}

function renameEdit(text: string, node: SyntaxNode): Edit | null {
  const name = text.slice(node.from, node.to);
  const renamed = underscoreName(name);
  return renamed === name ? null : { from: node.from, to: node.to, insert: renamed };
}

function customPropertyEdits(text: string, from: number, to: number): Edit[] {
  const edits: Edit[] = [];
  const slice = text.slice(from, to);
  for (const match of slice.matchAll(CUSTOM_PROPERTY_REFERENCE)) {
    const replaced = rewriteCustomPropertyReferences(match[0]);
    if (replaced !== match[0]) edits.push({ from: from + match.index!, to: from + match.index! + match[0].length, insert: replaced });
  }
  return edits;
}

const DEFAULT_TOKEN = /\s+|--[^\n]*|"(?:[^"\\]|\\.)*"|\[[^\]]*\]|[{}=,;]|[^\s{}=,;"[\]]+/gy;

function defaultTokens(body: string): string[] {
  const tokens: string[] = [];
  DEFAULT_TOKEN.lastIndex = 0;
  for (let match = DEFAULT_TOKEN.exec(body); match && match[0]; match = DEFAULT_TOKEN.exec(body)) {
    if (!/^\s/.test(match[0]) && !match[0].startsWith("--")) tokens.push(match[0]);
  }
  return tokens;
}

function readDefaultFields(tokens: string[], at: number, prefix: string, out: Set<string>): number {
  let i = at;
  while (i < tokens.length && tokens[i] !== "}") {
    const key = tokens[i++]!;
    if (key === "," || key === ";") continue;
    if (key === "{") {
      i = readDefaultFields(tokens, i, `${prefix}[].`, out) + 1;
      continue;
    }
    if (tokens[i] === "=") i += 1;
    else if (tokens[i] !== "{") continue;
    const value = tokens[i++];
    if (value === "{") {
      i = readDefaultFields(tokens, i, `${prefix}${key}.`, out) + 1;
    } else if (value?.startsWith('"') && IDENTIFIER.test(key)) {
      out.add(`${prefix}${key}`);
    }
  }
  return i;
}

let stringDefaults: Set<string> | undefined;

function hasStringDefault(kind: string, path: string): boolean {
  if (!stringDefaults) {
    stringDefaults = new Set();
    for (const match of BUILTINS.matchAll(/^define ([a-z_]+) \{\r?\n([\s\S]*?)^\}/gm)) {
      readDefaultFields(defaultTokens(match[2]!), 0, `${match[1]}:`, stringDefaults);
    }
  }
  return stringDefaults.has(`${kind}:${path}`);
}

class Unmigratable extends Error {}

class StructRewriter {
  readonly edits: Edit[] = [];

  constructor(
    private readonly text: string,
    private readonly kind: string,
  ) {}

  entries(entries: StructEntry[], container: string, path = ""): void {
    let previous: StructEntry | undefined;
    for (const entry of entries) {
      if (previous) this.separate(previous, entry);
      previous = entry;
      if (entry.element || entry.continuations) throw new Unmigratable("it holds an element line");
      if (entry.kind === "property") this.property(entry, path);
      else if (entry.kind === "header") this.header(entry, path);
      else if (entry.kind === "item" && entry.children) this.entries(entry.children, container, `${path}[].`);
      else if (entry.kind === "item") this.value(firstDescendant(entry.shape, FIELD_VALUE_NAMES), this.literalItem(container), false);
      else throw new Unmigratable(`it holds a line the script cannot read: ${this.text.slice(entry.line.from, entry.line.to).trim()}`);
    }
  }

  private separate(previous: StructEntry, next: StructEntry): void {
    const end = trimmedRange(this.text, previous.shape).to;
    const start = trimmedRange(this.text, next.shape).from;
    if (start < end || /[,;]$/.test(this.text.slice(0, end))) return;
    if (this.text.slice(end, start).trim() !== "") return;
    if (this.text.slice(end, start).includes("\n")) return;
    this.edits.push({ from: end, to: end, insert: "," });
  }

  private literalItem(container: string): boolean {
    return this.kind === "morph" && MORPH_LITERAL_LIST_KEYS.has(container);
  }

  private property(entry: StructEntry, path: string): void {
    const key = firstDescendant(entry.shape, KEY_TOKEN_NAMES);
    if (!key) throw new Unmigratable("a field has no key the script can read");
    const name = underscoreName(this.text.slice(key.from, key.to).trim());
    if (name.startsWith("--")) throw new Unmigratable(`the key \`${name}\` cannot be written in a define body`);
    const rename = renameEdit(this.text, key);
    if (rename) this.edits.push(rename);
    const value = firstDescendant(entry.shape, FIELD_VALUE_NAMES);
    if (!value) throw new Unmigratable(`the field \`${name}\` has no value`);
    this.value(value, this.kind === "morph" && MORPH_LITERAL_KEYS.has(name), hasStringDefault(this.kind, `${path}${name}`));
  }

  private header(entry: StructEntry, path: string): void {
    const key = entry.key;
    if (!key) throw new Unmigratable("a block has no key the script can read");
    const { from, to } = trimmedRange(this.text, key);
    const written = this.text.slice(from, to);
    const named =
      IDENTIFIER.test(written) && !LUAU_KEYWORDS.has(written) && !firstDescendant(key, new Set(["LuauKeyframeSelector"]));
    if (this.kind === "style" || !named) {
      if (!balanced(written)) throw new Unmigratable(`the key \`${written}\` has unbalanced parentheses`);
      this.edits.push({ from, to: from, insert: "(" });
      for (const node of descendants(key, SELECTOR_NAME_NODES)) {
        const rename = renameEdit(this.text, node);
        if (rename) this.edits.push(rename);
      }
      this.edits.push({ from: to, to, insert: ")" });
    }
    this.entries(entry.children ?? [], written, `${path}${named ? written : "()"}.`);
    const open = this.text.indexOf("{", to);
    if (open >= 0 && /^\s*=\s*$/.test(this.text.slice(to, open)) && holdsBlock(entry.children ?? [])) {
      this.edits.push({ from: to, to: open, insert: " " });
    }
  }

  private value(field: SyntaxNode | null, literal: boolean, text: boolean): void {
    if (!field) throw new Unmigratable("a list entry has no value");
    const node = structValueNode(field);
    const { from, to } = trimmedRange(this.text, node);
    const raw = this.text.slice(from, to);
    if (node.name === "NumericFieldValue" && text) {
      this.edits.push({ from, to, insert: quoteText(raw) });
      return;
    }
    if (node.name === "NumericFieldValue" || node.name === "BooleanFieldValue") return;
    if (node.name === "StringFieldValueInterpolated") throw new Unmigratable(`the value ${raw} interpolates`);
    if (node.name === "StringFieldValue" || isOneQuotedString(raw)) {
      const inner = raw.slice(1, -1);
      const read = unescapeString(inner);
      if (!inner.includes("\\") || processLuauEscapes(inner) === read) {
        this.edits.push(...customPropertyEdits(this.text, from, to));
        return;
      }
      const written = luauQuote(rewriteCustomPropertyReferences(read));
      if (processLuauEscapes(written.slice(1, -1)) !== rewriteCustomPropertyReferences(read)) {
        throw new Unmigratable(`the value ${raw} cannot be written so the define form reads the same text`);
      }
      this.edits.push({ from, to, insert: written });
      return;
    }
    if (!literal && isReference(this.text, node)) return;
    this.edits.push({ from, to, insert: quoteText(rewriteCustomPropertyReferences(raw)) });
  }
}

function holdsBlock(entries: StructEntry[]): boolean {
  return entries.some((entry) => entry.kind === "header" || holdsBlock(entry.children ?? []));
}

function balanced(text: string): boolean {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quote) {
      if (c === "\\") i += 1;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth += 1;
    else if (c === ")" && --depth < 0) return false;
  }
  return depth === 0 && !quote;
}

function structMigration(block: SyntaxNode, text: string): Migration | DeclarationSkip | null {
  const kind = CONFIG_KINDS.get(block.name)!;
  const line = lineOf(text, block.from);
  const body = keywordBraceBody(block);
  if (!body) return { line, keyword: kind, reason: "its body is not in braces" };
  const keyword = find(block, `${block.name}Keyword`);
  const name = find(block, "LuauDefineName", body.from);
  if (!keyword || !name) return { line, keyword: kind, reason: "it has no name" };
  const close = braceBodyParts(body).end;
  if (!close || close.to - close.from !== 1) return { line, keyword: kind, reason: "its body has no closing `}`" };
  const rewriter = new StructRewriter(text, kind);
  try {
    rewriter.entries(readStructBodyEntries(findChildByName(block, `${block.name}_content`), undefined as never), "");
  } catch (error) {
    if (error instanceof Unmigratable) return { line, keyword: kind, reason: error.message };
    throw error;
  }
  const separators = descendants(body, new Set(["LuauStructBlockSeparator"]))
    .filter((node) => text.slice(node.from, node.to) === ";")
    .map((node) => ({ from: node.from, to: node.to, insert: "," }));
  const comments = descendants(body, new Set(["LuauStructBlockSlashComment", "LuauStructBlockValueComment"])).flatMap((node) => {
    const from = text.slice(node.from, node.to).search(/^\s*\/\//);
    if (from < 0) return [];
    const at = text.indexOf("//", node.from);
    return [{ from: at, to: at + 2, insert: "--" }];
  });
  return {
    block,
    keyword: kind,
    edits: [{ from: keyword.from, to: name.from, insert: `define ${kind}.` }, ...rewriter.edits, ...separators, ...comments],
    close: close.to,
  };
}

function rootKind(parents: Parents, parent: string): string {
  const seen = new Set<string>();
  let kind = parent;
  for (let next = parents.get(kind); next && !seen.has(next); next = parents.get(kind)) {
    seen.add(kind);
    kind = next;
  }
  return kind;
}

function defineMigration(block: SyntaxNode, text: string, parents: Parents): Migration | DeclarationSkip | null {
  const begin = findChildByName(block, "LuauDefine_begin");
  const withKeyword = begin ? find(begin, "LuauWithKeyword") : null;
  if (!withKeyword) return null;
  const line = lineOf(text, block.from);
  const name = find(begin!, "LuauDefineName");
  if (!name || find(begin!, "LuauDefineKindName")) return { line, keyword: "define", reason: "its header has no name the script can read" };
  const parentNode = find(begin!, "LuauDefineParentName");
  const end = findChildByName(block, "LuauDefine_end");
  const endKeyword = end ? find(end, "LuauEndKeyword") : null;
  if (!endKeyword) return { line, keyword: "define", reason: "it has no closing end" };
  const parent = parentNode ? text.slice(parentNode.from, parentNode.to) : null;
  const kind = parent ? rootKind(parents, parent) : null;
  const header = `${kind ? `${kind}.` : ""}${text.slice(name.from, name.to)}${parent && parent !== kind ? ` as ${parent}` : ""} {`;
  return {
    block,
    keyword: "define",
    edits: [
      { from: name.from, to: withKeyword.to, insert: header },
      { from: endKeyword.from, to: endKeyword.to, insert: "}" },
    ],
    close: endKeyword.to,
  };
}

const PROP_ATTRIBUTES = new Set(["LuauSparklePropAttribute", "LuauSparklePropParenAttribute", "LuauSparklePropClosureAttribute"]);

function treeEdits(tree: Tree, text: string): Edit[] {
  const edits: Edit[] = [];
  for (const attribute of descendants(tree.topNode, PROP_ATTRIBUTES)) {
    const name = firstDescendant(attribute, new Set(["StyleAttributeName"]));
    if (!name) continue;
    const rename = renameEdit(text, name);
    if (rename) edits.push(rename);
    const nested = descendants(attribute, PROP_ATTRIBUTES)[0];
    const end = Math.min(sparkleClosureAttributeEnd(attribute), nested ? nested.from : attribute.to);
    edits.push(...customPropertyEdits(text, name.to, end));
  }
  return edits;
}

export function collectDeclarations(text: string, parents: Parents = new Map()): Parents {
  const tree = parser.parse(text);
  const defines: SyntaxNode[] = [];
  const blocks: SyntaxNode[] = [];
  tree.iterate({
    enter: (ref) => {
      if (ref.name === "LuauDefine") defines.push(ref.node);
      else if (CONFIG_KINDS.has(ref.name)) blocks.push(ref.node);
    },
  });
  for (const define of defines) {
    const begin = findChildByName(define, "LuauDefine_begin");
    if (!begin) continue;
    const name = find(begin, "LuauDefineName");
    if (!name) continue;
    const kind = find(begin, "LuauDefineKindName");
    const parent = find(begin, "LuauDefineParentName");
    const read = (node: SyntaxNode | null) => (node ? text.slice(node.from, node.to) : null);
    const kindName = read(kind);
    if (kindName) parents.set(kindName, null);
    const declared = read(name)!;
    const value = read(parent) ?? kindName;
    if (!parents.has(declared) || declarationRank(value) >= declarationRank(parents.get(declared)!)) {
      parents.set(declared, value);
    }
  }
  for (const block of blocks) {
    const kind = CONFIG_KINDS.get(block.name)!;
    const body = keywordBraceBody(block);
    const name = find(block, "LuauDefineName", body?.from);
    if (!name) continue;
    const parent = find(block, "LuauDefineParentName", body?.from);
    const declared = text.slice(name.from, name.to);
    const value = parent ? text.slice(parent.from, parent.to) : kind;
    if (!parents.has(kind)) parents.set(kind, null);
    if (!parents.has(declared) || declarationRank(value) >= declarationRank(parents.get(declared)!)) {
      parents.set(declared, value);
    }
  }
  return parents;
}

const STRUCT_KINDS = new Set(CONFIG_KINDS.values());

function declarationRank(parent: string | null): number {
  if (parent === null) return 3;
  if (STRUCT_KINDS.has(parent)) return 1;
  return 2;
}

function applyEdits(text: string, edits: Edit[]): string {
  let result = "";
  let at = 0;
  for (const edit of [...edits].sort((a, b) => a.from - b.from || a.to - b.to)) {
    result += text.slice(at, edit.from) + edit.insert;
    at = edit.to;
  }
  return result + text.slice(at);
}

function mapOffset(offset: number, edits: Edit[], assoc: -1 | 1): number {
  let delta = 0;
  for (const edit of edits) {
    const before = edit.to < offset || (edit.to === offset && (assoc > 0 || edit.from < edit.to));
    if (before) delta += edit.insert.length - (edit.to - edit.from);
  }
  return offset + delta;
}

function hasErrorNode(node: SyntaxNode): boolean {
  const cursor = node.cursor();
  do {
    if (cursor.type.isError) return true;
  } while (cursor.next() && cursor.from < node.to);
  return false;
}

function migratedCleanly(tree: Tree, from: number, close: number): boolean {
  let node: SyntaxNode | null = tree.resolveInner(from, 1);
  while (node && !(node.name === "LuauDefine" && node.from === from)) node = node.parent;
  if (!node) return false;
  const body = findChildByName(findChildByName(node, "LuauDefine_content") ?? node, "LuauDefineBody");
  const end = body ? braceBodyParts(body).end : null;
  return Boolean(end && end.to === close && end.to - end.from === 1 && !hasErrorNode(node));
}

export function migrateDeclarations(source: string, options: DeclarationOptions = {}): DeclarationResult {
  const { lines, separators } = splitLines(source);
  const result = migrateLfText(lines.join("\n"), options);
  if (result.text === lines.join("\n")) return { ...result, text: source };
  const rewritten = result.text.split("\n");
  if (rewritten.length !== lines.length) throw new Error("the rewrite changed the number of lines");
  return { ...result, text: rewritten.map((line, i) => line + separators[i]).join("") };
}

function migrateLfText(source: string, { parents = new Map() }: DeclarationOptions): DeclarationResult {
  const known = collectDeclarations(source, new Map(parents));
  const tree = parser.parse(source);
  const skipped: DeclarationSkip[] = [];
  let pending: Migration[] = [];
  tree.iterate({
    enter: (ref) => {
      const plan = CONFIG_KINDS.has(ref.name)
        ? structMigration(ref.node, source)
        : ref.name === "LuauDefine"
          ? defineMigration(ref.node, source, known)
          : undefined;
      if (plan === undefined) return true;
      if (plan && "reason" in plan) skipped.push(plan);
      else if (plan) pending.push(plan);
      return false;
    },
  });
  const names = treeEdits(tree, source);
  for (;;) {
    const edits = [...pending.flatMap((m) => m.edits), ...names].sort((a, b) => a.from - b.from || a.to - b.to);
    const text = applyEdits(source, edits);
    const after = parser.parse(text);
    const failed = pending.find(
      (m) => !migratedCleanly(after, mapOffset(m.block.from, edits, 1), mapOffset(m.close, edits, -1)),
    );
    if (!failed) {
      return { text, migrated: pending.length, skipped: skipped.sort((a, b) => a.line - b.line) };
    }
    skipped.push({
      line: lineOf(source, failed.block.from),
      keyword: failed.keyword,
      reason: "its rewrite does not read back as one define with a closing `}`",
    });
    pending = pending.filter((m) => m !== failed);
  }
}

const FENCE = /^([ \t]*)(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
const SPARKDOWN_FENCE_LANGUAGES = new Set(["", "sparkdown", "sd"]);

interface Fence {
  first: number;
  last: number;
  prefixes: string[];
  code: string;
}

function splitLines(source: string): { lines: string[]; separators: string[] } {
  const parts = source.split(/(\r\n|\n)/);
  const lines: string[] = [];
  const separators: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    lines.push(parts[i]!);
    separators.push(parts[i + 1] ?? "");
  }
  return { lines, separators };
}

function sparkdownFences(lines: string[]): Fence[] {
  const fences: Fence[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const open = FENCE.exec(lines[i]!);
    if (!open) continue;
    const [, indent, marker, language] = open;
    const closer = new RegExp(`^[ \\t]*${marker![0]}{${marker!.length},}[ \\t]*$`);
    let close = i + 1;
    while (close < lines.length && !closer.test(lines[close]!)) close += 1;
    if (SPARKDOWN_FENCE_LANGUAGES.has(language!.toLowerCase())) {
      const body = lines.slice(i + 1, close);
      const prefixes = body.map((line) => (line.startsWith(indent!) ? indent! : /^[ \t]*/.exec(line)![0]));
      fences.push({ first: i + 1, last: close, prefixes, code: body.map((line, k) => line.slice(prefixes[k]!.length)).join("\n") });
    }
    i = close;
  }
  return fences;
}

export function collectMarkdownDeclarations(source: string, parents: Parents = new Map()): Parents {
  for (const fence of sparkdownFences(splitLines(source).lines)) collectDeclarations(fence.code, parents);
  return parents;
}

export function migrateMarkdownDeclarations(source: string, options: DeclarationOptions = {}): DeclarationResult {
  const { lines, separators } = splitLines(source);
  const parents = collectMarkdownDeclarations(source, new Map(options.parents ?? []));
  const skipped: DeclarationSkip[] = [];
  let migrated = 0;
  let changed = false;
  for (const fence of sparkdownFences(lines)) {
    const result = migrateDeclarations(fence.code, { parents });
    for (const skip of result.skipped) skipped.push({ ...skip, line: skip.line + fence.first });
    if (result.text === fence.code) continue;
    const rewritten = result.text.split("\n");
    if (rewritten.length !== fence.last - fence.first) throw new Error("the rewrite changed the number of lines");
    rewritten.forEach((line, k) => {
      lines[fence.first + k] = fence.prefixes[k] + line;
    });
    migrated += result.migrated;
    changed = true;
  }
  if (!changed) return { text: source, migrated: 0, skipped };
  return { text: lines.map((line, i) => line + separators[i]).join(""), migrated, skipped };
}

const SPARKDOWN_HINT = /(^|\n)[ \t]*(?:define[ \t]+[A-Za-z_@][\w@]*(?:[ \t]+as[ \t]+[A-Za-z_]\w*)?[ \t]+with\b|define[ \t]+[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?(?:[ \t]+as[ \t]+[A-Za-z_]\w*)?[ \t]*\{|(?:style|animation|theme|morph|framing|stream|layout|component|screen)[ \t]+[A-Za-z_][^\n]*\{)/;

interface Literal {
  rawFrom: number;
  cooked: string;
  starts: number[];
  quote: string;
  substitutions: { from: number; to: number }[];
  raw: boolean;
  tag: string | null;
}

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" };

function cook(raw: string, rawFrom: number, quote: string, masks: { from: number; to: number }[], tag: string | null = null): Literal {
  const verbatim = tag !== null;
  let cooked = "";
  const starts: number[] = [];
  const substitutions: { from: number; to: number }[] = [];
  let i = 0;
  const push = (text: string, at: number) => {
    for (let k = 0; k < text.length; k += 1) {
      starts.push(at);
      cooked += text[k];
    }
  };
  while (i < raw.length) {
    const mask = masks.find((m) => m.from === rawFrom + i);
    if (mask) {
      const from = cooked.length;
      for (let k = mask.from; k < mask.to; k += 1) push(raw[k - rawFrom] === "\n" ? "\n" : "_", k);
      substitutions.push({ from, to: cooked.length });
      i = mask.to - rawFrom;
      continue;
    }
    const at = rawFrom + i;
    const c = raw[i]!;
    if (c !== "\\" || verbatim) {
      push(c, at);
      i += 1;
      continue;
    }
    const next = raw[i + 1] ?? "";
    if (next in SIMPLE_ESCAPES && !(next === "0" && /[0-9]/.test(raw[i + 2] ?? ""))) {
      push(SIMPLE_ESCAPES[next]!, at);
      i += 2;
    } else if (next === "x") {
      push(String.fromCharCode(parseInt(raw.slice(i + 2, i + 4), 16)), at);
      i += 4;
    } else if (next === "u" && raw[i + 2] === "{") {
      const close = raw.indexOf("}", i);
      if (close < 0) throw new RangeError("a Unicode escape has no closing `}`");
      push(String.fromCodePoint(parseInt(raw.slice(i + 3, close), 16)), at);
      i = close + 1;
    } else if (next === "u") {
      push(String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16)), at);
      i += 6;
    } else if (next === "\r" || next === "\n") {
      i += next === "\r" && raw[i + 2] === "\n" ? 3 : 2;
    } else {
      push(next, at);
      i += 2;
    }
  }
  starts.push(rawFrom + raw.length);
  return { rawFrom, cooked, starts, quote, substitutions, raw: tag === "String.raw", tag };
}

function encode(text: string, quote: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === "\\") out += "\\\\";
    else if (c === quote) out += `\\${c}`;
    else if (quote === "`" && c === "$" && text[i + 1] === "{") out += "\\$";
    else if (quote !== "`" && c === "\n") out += "\\n";
    else if (quote !== "`" && c === "\r") out += "\\r";
    else out += c;
  }
  return out;
}

function literalsOf(typescript: typeof ts, file: ts.SourceFile, source: string): Literal[] {
  const literals: Literal[] = [];
  const tagOf = (node: ts.Node) =>
    node.parent && typescript.isTaggedTemplateExpression(node.parent) ? node.parent.tag.getText(file) : null;
  const visit = (node: ts.Node) => {
    if (typescript.isStringLiteral(node) || typescript.isNoSubstitutionTemplateLiteral(node)) {
      const from = node.getStart(file) + 1;
      const to = node.end - 1;
      literals.push(cook(source.slice(from, to), from, source[from - 1]!, [], tagOf(node)));
    } else if (typescript.isTemplateExpression(node)) {
      const from = node.getStart(file) + 1;
      const to = node.end - 1;
      const masks: { from: number; to: number }[] = [];
      let maskFrom = node.head.end - 2;
      for (const span of node.templateSpans) {
        masks.push({ from: maskFrom, to: span.literal.getStart(file) + 1 });
        maskFrom = span.literal.end - 2;
      }
      literals.push(cook(source.slice(from, to), from, "`", masks, tagOf(node)));
    }
    typescript.forEachChild(node, visit);
  };
  visit(file);
  return literals.filter((literal) => SPARKDOWN_HINT.test(literal.cooked));
}

function cookedEdits(before: string, after: string): Edit[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  const edits: Edit[] = [];
  const beforeLines = before.slice(start).split("\n");
  const afterLines = after.slice(start).split("\n");
  if (beforeLines.length !== afterLines.length) {
    return [{ from: start, to: before.length, insert: after.slice(start) }];
  }
  let at = start;
  for (let i = 0; i < beforeLines.length; i += 1) {
    const b = beforeLines[i]!;
    const a = afterLines[i]!;
    if (a !== b) {
      let head = 0;
      while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
      let tail = 0;
      while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
      edits.push({ from: at + head, to: at + b.length - tail, insert: a.slice(head, a.length - tail) });
    }
    at += b.length + 1;
  }
  return edits;
}

export function collectScriptDeclarations(source: string, typescript: typeof ts, fileName = "file.ts", parents: Parents = new Map()): Parents {
  const file = typescript.createSourceFile(fileName, source, typescript.ScriptTarget.Latest, true);
  for (const literal of literalsOf(typescript, file, source)) collectDeclarations(literal.cooked, parents);
  return parents;
}

export function migrateScriptDeclarations(
  source: string,
  typescript: typeof ts,
  fileName = "file.ts",
  options: DeclarationOptions = {},
): DeclarationResult {
  const file = typescript.createSourceFile(fileName, source, typescript.ScriptTarget.Latest, true);
  const literals = literalsOf(typescript, file, source);
  const parents = new Map(options.parents ?? []);
  for (const literal of literals) collectDeclarations(literal.cooked, parents);
  const edits: Edit[] = [];
  const skipped: DeclarationSkip[] = [];
  let migrated = 0;
  for (const literal of literals) {
    const result = migrateDeclarations(literal.cooked, { parents });
    const literalLine = lineOf(source, literal.rawFrom) - 1;
    for (const skip of result.skipped) skipped.push({ ...skip, line: skip.line + literalLine });
    if (result.text === literal.cooked) continue;
    const changes = cookedEdits(literal.cooked, result.text);
    if (literal.tag && !literal.raw) {
      skipped.push({ line: literalLine + 1, keyword: "template", reason: `its text passes through the \`${literal.tag}\` tag, which the script cannot read` });
      continue;
    }
    if (literal.raw && changes.some((edit) => edit.insert.includes("`") || edit.insert.includes("${"))) {
      skipped.push({ line: literalLine + 1, keyword: "template", reason: "its rewrite would need a `` ` `` or `${` that `String.raw` cannot hold" });
      continue;
    }
    if (changes.some((edit) => literal.substitutions.some((s) => edit.from <= s.to && edit.to >= s.from))) {
      skipped.push({ line: literalLine + 1, keyword: "template", reason: "its rewrite would touch a `${…}` substitution" });
      continue;
    }
    migrated += result.migrated;
    for (const edit of changes) {
      edits.push({ from: literal.starts[edit.from]!, to: literal.starts[edit.to]!, insert: literal.raw ? edit.insert : encode(edit.insert, literal.quote) });
    }
  }
  if (edits.length === 0) return { text: source, migrated: 0, skipped };
  return { text: applyEdits(source, edits), migrated, skipped };
}
