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

const SLASHES = /\/{2,}/g;
const COMPOUND_ASSIGNMENT = /^\/\/=(?!=)/;
const LONG_COMMENT_BRACKET = /^\/\/\[=*\[/;
const PROSE = /[\p{L}\p{N}_]\s+[\p{L}\p{N}_]|:\s*$/u;

const STRING_OR_COMMENT_SCOPE = /(?:^|\s)(?:string|comment)\./;
const INLINE_BRACES_SCOPE =
  /(?:^|\s)meta\.template\.expression(?:\.function-shorthand)?\.luau(?:\s|$)/;

const STRAY_SLASH: SparkdownNodeName = "LuauSparkleStraySlash";
const LONG_COMMENT_SCOPE = /(?:^|\s)comment\.block\./;
const ONLY_COMMENTS = /^\s*(?:--\[(=*)\[.*?\]\1\]\s*)*(?:$|--(?!\[=*\[))/;
const CONDITION_CLOSER = /^\s*(?:do|then)(?![\p{L}\p{N}_])/u;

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

const closesBetween = (
  document: TextDocument,
  node: SyntaxNode,
  at: number,
  lineEnd: number,
): boolean => {
  const read = (from: number, to: number) =>
    document.getText({ start: document.positionAt(from), end: document.positionAt(to) });
  if (
    node.name.endsWith("Condition") &&
    node.to <= lineEnd &&
    CONDITION_CLOSER.test(read(node.to, lineEnd))
  ) {
    return true;
  }
  const end = node.lastChild;
  return (
    end?.name === `${node.name}_end` &&
    end.from >= at &&
    end.to <= lineEnd &&
    /\S/.test(read(end.from, end.to))
  );
};

const longCommentLeavesLine = (
  reader: LanguageReader,
  tree: Tree,
  at: number,
  lineEnd: number,
): boolean => {
  for (let node: SyntaxNode | null = tree.resolveInner(lineEnd, -1); node; node = node.parent) {
    if (
      node.from > at &&
      node.to > lineEnd &&
      LONG_COMMENT_SCOPE.test(reader.scope(node.type) ?? "")
    ) {
      return true;
    }
  }
  return false;
};

const canTakeLuauMarker = (
  document: TextDocument,
  reader: LanguageReader,
  tree: Tree,
  at: number,
  lineEnd: number,
): boolean => {
  if (reader.character(tree, at, sparkdownLanguageFor(document.uri)) !== SPARKDOWN_LUAU_LANGUAGE) {
    return false;
  }
  if (longCommentLeavesLine(reader, tree, at, lineEnd)) {
    return false;
  }
  for (let node: SyntaxNode | null = tree.resolveInner(at, 1); node; node = node.parent) {
    if (closesBetween(document, node, at, lineEnd)) {
      return false;
    }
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
          canTakeLuauMarker(document, reader, tree, lineStart + index, lineEnd)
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
