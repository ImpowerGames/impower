import GRAMMAR_DEFINITION from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import {
  SPARKDOWN_EMBEDDED_LANGUAGES,
  SPARKDOWN_LUAU_LANGUAGE,
  sharedSparkdownParser,
  sparkdownLanguageFor,
} from "@impower/sparkdown/src/compiler/syntax";
import {
  createLanguageReader,
  type LanguageReader,
} from "@impower/textmate-grammar-tree/src/tree/utils/createLanguageReader";
import type { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import type { SyntaxNode, Tree } from "@lezer/common";
import type { Range, TextEdit } from "vscode-languageserver";
import type { TextDocument } from "vscode-languageserver-textdocument";

export const SLASH_COMMENT_FIX_TITLE =
  "Comment with `--` (`//` is floor division in Luau code)";

export const SLASH_COMMENT_FIX_DONE = "Changed to a `--` comment.";

const STORY_MARKER = "//";
const LUAU_MARKER = "--";

const LONG_COMMENT_BRACKET = /^\/\/\[=*\[/;

const {
  LUAU_RESERVED_WORDS,
  LUAU_JUMP_KEYWORDS,
  LUAU_MATCH_CASE_END_KEYWORDS,
  LUAU_LOCAL_DECLARATION_KEYWORDS,
  LUAU_MODULE_KEYWORDS,
} = GRAMMAR_DEFINITION.variables;
const STATEMENT_WORDS = new Set([
  ...LUAU_RESERVED_WORDS,
  ...LUAU_JUMP_KEYWORDS,
  ...LUAU_MATCH_CASE_END_KEYWORDS,
  ...LUAU_LOCAL_DECLARATION_KEYWORDS,
  ...LUAU_MODULE_KEYWORDS,
  "type",
]);
const VALUE_WORDS = new Set(["true", "false", "nil"]);

const WORD = /[\p{L}\p{N}_]+/gu;
const PLAIN_WORDS = /^[\p{L}\p{N}_\s.:?!]*$/u;
const PROSE = /[\p{L}\p{N}_]\s+[\p{L}\p{N}_]|:\s*$/u;
const LEAVES_OFF = /[.:]\s*$/;
const CONTINUES_A_NAME = /^(?:[.:([{=,"'`]|--\[=*\[)/;
const BLANK_OR_LINE_COMMENT = /^\s*(?:$|--(?!\[=*\[))/;
const ENTRY =
  /^\s*([\p{L}_][\p{L}\p{N}_]*)\s*=\s*(?:([\p{L}_][\p{L}\p{N}_]*)|\d[\w.]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\s*[,;]?\s*$/u;

const STRING_OR_COMMENT_SCOPE = /(?:^|\s)(?:string|comment)\./;

const STRAY_SLASH: SparkdownNodeName = "LuauSparkleStraySlash";
const ONLY_COMMENTS = /^\s*(?:--\[(=*)\[.*?\]\1\]\s*)*(?:$|--(?!\[=*\[))/;

const readers = new WeakMap<object, LanguageReader>();

const readerFor = (uri: string): LanguageReader => {
  const { grammar } = sharedSparkdownParser(uri);
  let reader = readers.get(grammar);
  if (!reader) {
    reader = createLanguageReader(grammar, SPARKDOWN_EMBEDDED_LANGUAGES);
    readers.set(grammar, reader);
  }
  return reader;
};

const isPlainWords = (text: string): boolean =>
  PLAIN_WORDS.test(text) && !(text.match(WORD) ?? []).some((word) => STATEMENT_WORDS.has(word));

const isWholeEntry = (text: string): boolean => {
  const entry = ENTRY.exec(text);
  if (!entry) {
    return false;
  }
  const [, name, value] = entry;
  return (
    !STATEMENT_WORDS.has(name!) &&
    (value === undefined || VALUE_WORDS.has(value) || !STATEMENT_WORDS.has(value))
  );
};

const isLuauAt = (document: TextDocument, tree: Tree, at: number): boolean =>
  readerFor(document.uri).character(tree, at, sparkdownLanguageFor(document.uri)) ===
  SPARKDOWN_LUAU_LANGUAGE;

const isLuauCodeAt = (document: TextDocument, tree: Tree, at: number): boolean => {
  if (!isLuauAt(document, tree, at)) {
    return false;
  }
  const reader = readerFor(document.uri);
  for (let node: SyntaxNode | null = tree.resolveInner(at, 1); node; node = node.parent) {
    if (STRING_OR_COMMENT_SCOPE.test(reader.scope(node.type) ?? "")) {
      return false;
    }
  }
  return true;
};

const lineAt = (document: TextDocument, line: number): string =>
  document
    .getText({ start: { line, character: 0 }, end: { line: line + 1, character: 0 } })
    .replace(/[\r\n]+$/, "");

const nextLineGoesOn = (document: TextDocument, tree: Tree, line: number, words: string): boolean => {
  let next = line + 1;
  while (next < document.lineCount && BLANK_OR_LINE_COMMENT.test(lineAt(document, next))) {
    next++;
  }
  if (next >= document.lineCount) {
    return false;
  }
  const text = lineAt(document, next);
  const code = text.trimStart();
  const at = document.offsetAt({ line: next, character: text.length - code.length });
  return isLuauAt(document, tree, at) && (LEAVES_OFF.test(words) || CONTINUES_A_NAME.test(code));
};

const markerToChange = (
  document: TextDocument,
  tree: Tree,
  line: number,
  text: string,
): number | undefined => {
  const first = text.indexOf(STORY_MARKER);
  if (text.slice(0, first).trim() === "" && isWholeEntry(text.slice(first + STORY_MARKER.length))) {
    return first;
  }
  const last = text.lastIndexOf(STORY_MARKER);
  const words = text.slice(last + STORY_MARKER.length);
  const noteOpensEarlier = text.slice(first, last).split(STORY_MARKER).some((part) => PROSE.test(part));
  return text[last - 1] !== "/" &&
    !noteOpensEarlier &&
    isPlainWords(words) &&
    !nextLineGoesOn(document, tree, line, words)
    ? last
    : undefined;
};

const strayMarkerAt = (tree: Tree, at: number): SyntaxNode | undefined => {
  for (let node: SyntaxNode | null = tree.resolveInner(at, 1); node; node = node.parent) {
    if (node.name === STRAY_SLASH) {
      return node;
    }
  }
  return undefined;
};

const strayMarkerFix = (document: TextDocument, marker: SyntaxNode): TextEdit | undefined => {
  const start = document.positionAt(marker.from);
  const rest = document
    .getText({ start, end: { line: start.line + 1, character: 0 } })
    .replace(/[\r\n]+$/, "");
  if (LONG_COMMENT_BRACKET.test(rest) || !ONLY_COMMENTS.test(rest.slice(marker.to - marker.from))) {
    return undefined;
  }
  return {
    range: { start, end: document.positionAt(marker.from + STORY_MARKER.length) },
    newText: LUAU_MARKER,
  };
};

export const slashCommentFixOf = (
  document: TextDocument,
  tree: Tree,
  { start, end }: Range,
): TextEdit | undefined => {
  const from = document.offsetAt(start);
  const to = Math.max(document.offsetAt(end), from + 1);
  const stray = strayMarkerAt(tree, from);
  if (stray) {
    return strayMarkerFix(document, stray);
  }
  for (let line = start.line; line <= end.line; line++) {
    const lineStart = document.offsetAt({ line, character: 0 });
    const text = lineAt(document, line);
    if (!text.includes(STORY_MARKER) || from > lineStart + text.length) {
      continue;
    }
    const marker = markerToChange(document, tree, line, text);
    if (
      marker !== undefined &&
      lineStart + marker < to &&
      isLuauCodeAt(document, tree, lineStart + marker)
    ) {
      return {
        range: {
          start: { line, character: marker },
          end: { line, character: marker + STORY_MARKER.length },
        },
        newText: LUAU_MARKER,
      };
    }
  }
  return undefined;
};
