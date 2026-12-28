import ts from "typescript";
import { namesCase } from "./test-case-names.mjs";

const FILLED = "\u0000";
const BLANK = /\{\{\w+\}\}/g;
const WORD = /[\p{L}\p{N}]+(?:['’_-][\p{L}\p{N}]+)*/gu;
const RUN = 3;
const OTHER_RUN = 4;
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
const SNAPSHOT_NAME = /^exports\[`.*?`\] = /;

const wordsOf = (text) => text.match(WORD) ?? [];

const plain = (text) =>
  text
    .replace(/\\+[nrt]/g, " ")
    .replaceAll("\\", "")
    .replace(/\s+/g, " ")
    .trim();

const runsOf = (words, length) => Array.from({ length: Math.max(words.length - length + 1, 0) }, (_, i) => words.slice(i, i + length).join(" "));

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function shortPattern(whole) {
  const filled = whole.split(FILLED).map(escaped).join("[^]{0,200}?");
  return new RegExp(wordsOf(whole).length > 1 ? filled : `^${filled}$`);
}

function readText(entry, text) {
  const filled = text.replace(BLANK, FILLED);
  const whole = plain(filled);
  const pieces = filled.split(/[\u0000\n]/).map(plain);
  const long = pieces.filter((piece) => wordsOf(piece).length >= RUN);
  const longest = pieces.map(wordsOf).sort((a, b) => b.length - a.length)[0] ?? [];
  return {
    entry,
    whole,
    long,
    probes: long.length > 0 ? long.flatMap((piece) => runsOf(wordsOf(piece), RUN)) : longest.length > 0 ? [longest.join(" ")] : [],
    pattern: long.length > 0 ? undefined : shortPattern(whole),
  };
}

const isInCodeSpan = (whole, at, literal) => !literal.includes("`") && whole.slice(0, at).split("`").length % 2 === 0;

function quotesPartOf(whole, literal) {
  if (wordsOf(literal).length < RUN) return false;
  for (let at = whole.indexOf(literal); at >= 0; at = whole.indexOf(literal, at + 1)) if (!isInCodeSpan(whole, at, literal)) return true;
  return false;
}

function isInOtherMessage(whole, full, at, end) {
  const close = full.indexOf('"', end);
  const message = full.slice(full.lastIndexOf('"', at) + 1, close < 0 ? undefined : close);
  const known = new Set(wordsOf(whole));
  return message.split(/`[^`]*`|\u0000/).some((words) => runsOf(wordsOf(words).map((word) => (known.has(word) ? "" : word)), OTHER_RUN).some((run) => run.split(" ").every(Boolean)));
}

function holdsPiece(whole, full, piece) {
  for (let at = full.indexOf(piece); at >= 0; at = full.indexOf(piece, at + 1)) if (!isInOtherMessage(whole, full, at, at + piece.length)) return true;
  return false;
}

const quotes = ({ whole, long, pattern }, { full, parts }) =>
  long.some((piece) => holdsPiece(whole, full, piece)) || !!pattern?.test(full) || parts.some((part) => quotesPartOf(whole, part));

const isModulePath = (node) => ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent);

function literalOf(node) {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isRegularExpressionLiteral(node)) return [node.text.slice(1, node.text.lastIndexOf("/"))];
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
  return undefined;
}

function literalsInScript(file, source) {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const literals = [];
  const visit = (node) => {
    const parts = literalOf(node);
    if (parts && !isModulePath(node)) {
      literals.push({
        node,
        line: parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1,
        full: plain(parts.join(FILLED)),
        parts: parts.map(plain),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return literals;
}

const linesOf = (source) => source.split("\n").map((line, index) => ({ line: index + 1, full: plain(line.replace(SNAPSHOT_NAME, "")), parts: [] }));

function probedTexts(texts) {
  const probed = new Map();
  const starts = new Set();
  for (const text of texts) {
    for (const probe of text.probes) {
      probed.set(probe, (probed.get(probe) ?? new Set()).add(text));
      starts.add(probe.split(" ")[0]);
    }
  }
  return (source) => {
    const words = wordsOf(plain(source));
    const found = new Set();
    words.forEach((word, at) => {
      if (!starts.has(word)) return;
      for (let length = 1; length <= RUN; length += 1) {
        for (const text of probed.get(words.slice(at, at + length).join(" ")) ?? []) found.add(text);
      }
    });
    return found;
  };
}

export function quotedTexts(entries, files) {
  const texts = entries.flatMap((entry) => [entry.text, entry.note].filter((text) => text !== undefined).map((text) => readText(entry, text)));
  const candidatesIn = probedTexts(texts);
  return files.flatMap(({ file, read }) => {
    const source = read();
    const candidates = candidatesIn(source);
    if (candidates.size === 0) return [];
    const literals = SCRIPT_FILE.test(file) ? literalsInScript(file, source) : linesOf(source);
    return literals.flatMap((literal) => {
      const quoted = [...new Set([...candidates].filter((text) => quotes(text, literal)).map(({ entry }) => entry))];
      return quoted.length > 0 && !(literal.node && namesCase(literal.node)) ? [{ file, line: literal.line, quoted }] : [];
    });
  });
}
