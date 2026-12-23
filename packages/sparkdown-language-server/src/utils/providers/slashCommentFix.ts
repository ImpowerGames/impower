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
import type { SyntaxNode, Tree } from "@lezer/common";
import type { Range, TextEdit } from "vscode-languageserver";
import type { TextDocument } from "vscode-languageserver-textdocument";

export const SLASH_COMMENT_FIX_TITLE =
  "Comment with `--` (`//` is floor division in Luau code)";

export const SLASH_COMMENT_FIX_DONE = "Changed to a `--` comment.";

const STORY_MARKER = "//";
const LUAU_MARKER = "--";

const SLASHES = /\/{2,}/g;
const COMPOUND_ASSIGNMENT = /^\/\/=(?!=)/;
const LONG_COMMENT_BRACKET = /^\/\/\[=*\[/;
const PROSE = /[\p{L}\p{N}_]\s+[\p{L}\p{N}_]|:\s*$/u;

const STRING_OR_COMMENT_SCOPE = /(?:^|\s)(?:string|comment)\./;
const INLINE_BRACES_SCOPE =
  /(?:^|\s)meta\.template\.expression(?:\.function-shorthand)?\.luau(?:\s|$)/;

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

const canTakeLuauMarker = (
  reader: LanguageReader,
  tree: Tree,
  uri: string,
  at: number,
  lineEnd: number,
): boolean => {
  if (reader.character(tree, at, sparkdownLanguageFor(uri)) !== SPARKDOWN_LUAU_LANGUAGE) {
    return false;
  }
  for (let node: SyntaxNode | null = tree.resolveInner(at, 1); node; node = node.parent) {
    const scope = reader.scope(node.type);
    if (!scope) {
      continue;
    }
    if (STRING_OR_COMMENT_SCOPE.test(scope)) {
      return false;
    }
    if (INLINE_BRACES_SCOPE.test(scope) && node.to <= lineEnd) {
      return false;
    }
  }
  return true;
};

export const slashCommentFixOf = (
  document: TextDocument,
  tree: Tree,
  { start, end }: Range,
): TextEdit | undefined => {
  const from = document.offsetAt(start);
  const to = Math.max(document.offsetAt(end), from + 1);
  const reader = readerFor(document.uri);
  for (let line = start.line; line <= end.line; line++) {
    const lineStart = document.offsetAt({ line, character: 0 });
    const text = document
      .getText({ start: { line, character: 0 }, end: { line: line + 1, character: 0 } })
      .replace(/[\r\n]+$/, "");
    const lineEnd = lineStart + text.length;
    const markers = [...text.matchAll(SLASHES)]
      .map(({ index }) => index)
      .filter((index) => {
        const rest = text.slice(index);
        return (
          lineStart + index < to &&
          from <= lineEnd &&
          !COMPOUND_ASSIGNMENT.test(rest) &&
          !LONG_COMMENT_BRACKET.test(rest) &&
          canTakeLuauMarker(reader, tree, document.uri, lineStart + index, lineEnd)
        );
      });
    const opener =
      markers.find((marker, i) => {
        const next = markers[i + 1];
        return next !== undefined && PROSE.test(text.slice(marker + STORY_MARKER.length, next));
      }) ?? markers.at(-1);
    if (opener !== undefined) {
      return {
        range: {
          start: { line, character: opener },
          end: { line, character: opener + STORY_MARKER.length },
        },
        newText: LUAU_MARKER,
      };
    }
  }
  return undefined;
};
