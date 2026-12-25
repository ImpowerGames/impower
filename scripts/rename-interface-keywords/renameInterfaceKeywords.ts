import { type SyntaxNode } from "@lezer/common";
import type ts from "typescript";
import { createSparkdownParser, topLevelStatements } from "@impower/sparkdown/src/compiler/syntax";
import { applyEdits, descendants, rewriteFences, type Edit } from "../migrate-clear-prop/migrateClearProp";

export type RenamePass = "piece";

export interface RenameResult {
  text: string;
  renamed: number;
  unread: number[];
}

const PASSES = {
  piece: { node: "LuauLayout", keyword: "LuauLayoutKeyword", from: "view", to: "layout" },
} as const;

const parser = createSparkdownParser();

const lineOf = (text: string, at: number): number => text.slice(0, at).split("\n").length;

function enclosing(node: SyntaxNode, name: string): SyntaxNode | null {
  let at = node.parent;
  while (at && at.name !== name) at = at.parent;
  return at;
}

export interface DeclarationsRead {
  text: string;
  written: ReadonlyMap<number, number>;
}

export function declarationsRead(source: string, pass: RenamePass): DeclarationsRead {
  const { from, to } = PASSES[pass];
  const written = new Map<number, number>();
  const text = source.replace(new RegExp(`\\b${from}(?=\\s)`, "g"), (_word, at: number) => {
    written.set(at + written.size * (to.length - from.length), at);
    return to;
  });
  return { text, written };
}

function hasBody(text: string, declaration: SyntaxNode, bodyOnly: boolean): boolean {
  const after = text.slice(declaration.to);
  return descendants(declaration, "LuauSparkleBraceBody").length > 0
    ? /^[ \t]*(?:\r?\n|$|\/\/|--)/.test(after)
    : !bodyOnly && /^\s*\{/.test(after);
}

function keywordsOf(source: string, pass: RenamePass, bodyOnly: boolean): number[] {
  const { node, keyword } = PASSES[pass];
  const { text, written } = declarationsRead(source, pass);
  if (written.size === 0) return [];
  const top = parser.parse(text).topNode;
  const statements: SyntaxNode[] = [];
  for (let child = top.firstChild; child; child = child.nextSibling) statements.push(child);
  const declarations = topLevelStatements(statements, (start, end) => text.slice(start, end));
  return descendants(top, keyword)
    .filter((found) => {
      const declaration = enclosing(found, node);
      return declaration && declarations.has(declaration.from) && hasBody(text, declaration, bodyOnly);
    })
    .flatMap((found) => written.get(found.from) ?? []);
}

function headersOf(text: string, pass: RenamePass): number[] {
  const { from } = PASSES[pass];
  const header = new RegExp(`(?:^|(?<=\\n))([ \\t]*)${from}[ \\t]+(?:[A-Za-z_][\\w@]*[ \\t]*(?:(?:in|as)\\b[^\\n]*|[{:(][^\\n]*)?)?(?=\\r?\\n|$)`, "g");
  return [...text.matchAll(header)].map((match) => match.index + match[1]!.length);
}

function edit(at: number, pass: RenamePass): Edit {
  const { from, to } = PASSES[pass];
  return { from: at, to: at + from.length, insert: to };
}

export function renameSparkdown(text: string, pass: RenamePass, bodyOnly = false): RenameResult {
  const keywords = keywordsOf(text, pass, bodyOnly);
  return {
    text: applyEdits(
      text,
      keywords.map((at) => edit(at, pass)),
    ),
    renamed: keywords.length,
    unread: headersOf(text, pass)
      .filter((at) => !keywords.includes(at))
      .map((at) => lineOf(text, at)),
  };
}

export function renameMarkdown(source: string, pass: RenamePass): RenameResult {
  let renamed = 0;
  const unread: number[] = [];
  const text = rewriteFences(source, (block, language, line) => {
    const result = renameSparkdown(block, pass, language === "");
    renamed += result.renamed;
    unread.push(...result.unread.map((at) => line + at));
    return result.text;
  });
  return { text, renamed, unread };
}

export interface Reading {
  text: string;
  at: number[];
}

const ESCAPE = /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\s\S]))/y;

const ESCAPED: Readonly<Record<string, string>> = {
  n: "\n",
  r: "\r",
  t: "\t",
  b: "\b",
  f: "\f",
  v: "\v",
  0: "\0",
  "\n": "",
  "\r\n": "",
};

function readLiteral(source: string, from: number, to: number, raw: boolean, into: Reading): void {
  let i = from;
  while (i < to) {
    ESCAPE.lastIndex = i;
    const escape = raw ? null : ESCAPE.exec(source);
    const code = escape?.[1] ?? escape?.[2] ?? escape?.[3];
    const value = !escape
      ? source[i]!
      : code !== undefined
        ? String.fromCodePoint(Number.parseInt(code, 16))
        : (ESCAPED[escape[4]!] ?? escape[4]!);
    for (const unit of value.split("")) {
      into.text += unit;
      into.at.push(i);
    }
    i += escape ? escape[0].length : 1;
  }
}

function renameReadings(
  source: string,
  literals: readonly (readonly Reading[])[],
  pass: RenamePass,
): RenameResult {
  const keywords = new Set<number>();
  const headers = new Set<number>();
  for (const readings of literals) {
    for (const { text, at } of readings) {
      for (const offset of keywordsOf(text, pass, true)) keywords.add(at[offset]!);
    }
    const { text, at } = readings.at(-1)!;
    for (const offset of headersOf(text, pass)) headers.add(at[offset]!);
  }
  const found = [...keywords].sort((a, b) => a - b);
  return {
    text: applyEdits(
      source,
      found.map((at) => edit(at, pass)),
    ),
    renamed: found.length,
    unread: [...headers]
      .filter((at) => !keywords.has(at))
      .sort((a, b) => a - b)
      .map((at) => lineOf(source, at)),
  };
}

const INTERPOLATION_READINGS = [" ", "x"];

function templateReadings(typescript: typeof ts, node: ts.TemplateLiteral, source: string): Reading[] {
  const raw = typescript.isTaggedTemplateExpression(node.parent) && /\braw$/.test(node.parent.tag.getText());
  if (typescript.isNoSubstitutionTemplateLiteral(node)) {
    const reading: Reading = { text: "", at: [] };
    readLiteral(source, node.getStart() + 1, node.end - 1, raw, reading);
    return [reading];
  }
  return INTERPOLATION_READINGS.map((filler) => {
    const reading: Reading = { text: "", at: [] };
    readLiteral(source, node.head.getStart() + 1, node.head.end - 2, raw, reading);
    for (const { literal } of node.templateSpans) {
      reading.text += filler;
      reading.at.push(literal.getStart());
      const closing = typescript.isTemplateTail(literal) ? 1 : 2;
      readLiteral(source, literal.getStart() + 1, literal.end - closing, raw, reading);
    }
    return reading;
  });
}

export function scriptReadings(source: string, typescript: typeof ts, fileName: string): Reading[][] {
  const file = typescript.createSourceFile(fileName, source, typescript.ScriptTarget.Latest, true);
  const literals: Reading[][] = [];
  const visit = (node: ts.Node) => {
    if (typescript.isNoSubstitutionTemplateLiteral(node) || typescript.isTemplateExpression(node)) {
      literals.push(templateReadings(typescript, node, source));
    } else if (typescript.isStringLiteral(node)) {
      const reading: Reading = { text: "", at: [] };
      readLiteral(source, node.getStart() + 1, node.end - 1, false, reading);
      literals.push([reading]);
    }
    typescript.forEachChild(node, visit);
  };
  visit(file);
  return literals;
}

export function renameScript(
  source: string,
  typescript: typeof ts,
  pass: RenamePass,
  fileName = "file.ts",
): RenameResult {
  return renameReadings(source, scriptReadings(source, typescript, fileName), pass);
}

const JSON_STRING = /"(?:[^"\\\n]|\\.)*"/g;

export function jsonReadings(source: string): Reading[][] {
  return [...source.matchAll(JSON_STRING)].map((match) => {
    const reading: Reading = { text: "", at: [] };
    readLiteral(source, match.index + 1, match.index + match[0].length - 1, false, reading);
    return [reading];
  });
}

export function renameJsonLines(source: string, pass: RenamePass): RenameResult {
  return renameReadings(source, jsonReadings(source), pass);
}
