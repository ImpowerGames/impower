import ts from "typescript";
import { namesCase } from "./test-case-names.mjs";

const FILLED = "\u0000";
const BLANK = /\{\{\w+\}\}/g;
const WORD = /[\p{L}\p{N}]+(?:['’_-][\p{L}\p{N}]+)*/gu;
const RUN = 3;
const OTHER_RUN = 4;
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
const SNAPSHOT_NAME = /^exports\[`.*?`\] = /;
const JSON_QUOTE = /(?<=[,:{[]\s?)"|"(?=\s?[,:}\]])/;
const REGEX_ATOM = /(\\(?:[pP]\{[^}]*\}|[^])|\[(?:\\[^]|[^\]\\])*\]|\.)((?:[*+]|\{\d+(?:,\d*)?\})\??)?/g;
const VALUE_CLASS = /^\\[wWdDSpP]/;
const REGEX_ANCHORS = /^\^|(?<!\\)\$$/g;
const OPTIONAL_BACKTICK = /`\?(?=\u0000)|(?<=\u0000)`\?/g;
const VALUE_GROUP = /(?<!\\)\((?:\?<\w+>)?[^\p{L}\p{N}()]*\u0000[^\p{L}\p{N}()]*\)[*+?]?/gu;

const wordsOf = (text) => text.match(WORD) ?? [];

const plain = (text) =>
  text
    .replace(/\\+[nrt]/g, " ")
    .replaceAll("\\", "")
    .replace(/\s+/g, " ")
    .trim();

const runsOf = (words, length) => Array.from({ length: Math.max(words.length - length + 1, 0) }, (_, i) => words.slice(i, i + length).join(" "));

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const filledWith = (text, value) => text.split(FILLED).map(escaped).join(value);

const patternOf = (whole, value, valueInCode) =>
  whole
    .split(/(`[^`]*`)/)
    .map((piece, i) => (i % 2 === 1 && piece.includes(FILLED) ? `(?:${filledWith(piece, valueInCode)}|${FILLED})` : filledWith(piece, value)))
    .join("");

const longPattern = (whole) => new RegExp((whole.startsWith(FILLED) ? "^" : "") + patternOf(whole, "[^]*", "[^`]*"));

function shortPattern(whole) {
  const filled = patternOf(whole, "[^]{0,200}?", "[^]{0,200}?");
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
    wholePattern: long.length > 0 && whole.includes(FILLED) ? longPattern(whole) : undefined,
  };
}

const isInCodeSpan = (whole, at, literal) => !literal.includes("`") && whole.slice(0, at).split("`").length % 2 === 0;

function quotesPartOf(whole, literal) {
  if (wordsOf(literal).length < RUN) return false;
  for (let at = whole.indexOf(literal); at >= 0; at = whole.indexOf(literal, at + 1)) if (!isInCodeSpan(whole, at, literal)) return true;
  return false;
}

function holdsOtherWords(whole, text) {
  const known = new Set(wordsOf(whole));
  return text.split(/`[^`]*`|\u0000/).some((words) => runsOf(wordsOf(words).map((word) => (known.has(word) ? "" : word)), OTHER_RUN).some((run) => run.split(" ").every(Boolean)));
}

function isInOtherMessage(whole, full, at, end) {
  const close = full.indexOf('"', end);
  return holdsOtherWords(whole, full.slice(full.lastIndexOf('"', at) + 1, close < 0 ? undefined : close));
}

function holdsPiece(whole, full, piece) {
  for (let at = full.indexOf(piece); at >= 0; at = full.indexOf(piece, at + 1)) if (!isInOtherMessage(whole, full, at, at + piece.length)) return true;
  return false;
}

function holdsWhole({ whole, long, wholePattern }, full) {
  if (!wholePattern || !long.every((piece) => full.includes(piece))) return false;
  return full.split(JSON_QUOTE).some((message) => {
    const found = wholePattern.exec(message);
    return !!found && !holdsOtherWords(whole, message.slice(0, found.index)) && !holdsOtherWords(whole, message.slice(found.index + found[0].length));
  });
}

const quotes = (text, { full, parts, isRegex }) =>
  text.long.some((piece) => holdsPiece(text.whole, full, piece)) ||
  !!text.pattern?.test(full) ||
  holdsWhole(text, full) ||
  parts.some((part) => quotesPartOf(text.whole, part) && (!isRegex || holdsPiece(text.whole, full, part)));

const isModulePath = (node) => ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent);

const isRegexSource = (node) =>
  ts.isRegularExpressionLiteral(node) ||
  ((ts.isNewExpression(node.parent) || ts.isCallExpression(node.parent)) && node.parent.expression.getText() === "RegExp" && node.parent.arguments?.[0] === node);

const splitAtWildcards = (source) =>
  source
    .replace(REGEX_ANCHORS, "")
    .replace(REGEX_ATOM, (matched, atom, repeat) => (VALUE_CLASS.test(atom) || (repeat && !atom.startsWith("\\")) ? FILLED : matched))
    .replace(OPTIONAL_BACKTICK, "")
    .replace(VALUE_GROUP, FILLED)
    .split(FILLED);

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
    const written = literalOf(node);
    if (written && !isModulePath(node)) {
      const isRegex = isRegexSource(node);
      const parts = isRegex ? splitAtWildcards(written.join(FILLED)) : written;
      literals.push({
        node,
        line: parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1,
        full: plain(parts.join(FILLED)),
        parts: parts.map(plain),
        isRegex,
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
