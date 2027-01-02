import {
  SparkdownAnnotations,
  SparkdownCombinedAnnotator,
  SparkdownDocument,
} from "@impower/sparkdown/src/compiler/documents";
import { blockCommentOpener, isExplicitRuleName } from "@impower/sparkdown/src/compiler/syntax";
import { Text } from "@codemirror/state";
import { type SyntaxNode, Tree } from "@lezer/common";
import { type FormattingOptions, type TextEdit } from "vscode-languageserver";
import { TextDocument } from "vscode-languageserver-textdocument";
import { type Span } from "../formattingEdits";
import { COMMENT_NODE_REGEX, insideNode } from "../nodeReads";
import { parseFragment } from "../parseFragment";
import { type Rewrite } from "./rewrite";

const LITERAL_NODE_REGEX = /(?:String|Comment)$/;

const HEADER_LINE_BUDGET = 100;

const HEADER_CLOSERS = { while: "do", for: "do", if: "then" };

const LOOPS = {
  LuauWhileLoop: { keyword: "while", condition: "LuauWhileCondition" },
  LuauForLoop: { keyword: "for", condition: "LuauForCondition" },
} as const;

export interface JoinedHeader extends Span {
  oneLine: boolean;
}

export type FragmentFormatter = (
  document: SparkdownDocument,
  tree: Tree,
  annotations: SparkdownAnnotations,
  options: FormattingOptions,
) => readonly TextEdit[];

interface Header {
  keyword: keyof typeof HEADER_CLOSERS;
  from: number;
}

function formatHeaderOnOneLine(
  { keyword }: Header,
  header: string,
  options: FormattingOptions,
  format: FragmentFormatter,
): string | undefined {
  const before = `function f()\n  ${keyword}`;
  const after = ` ${HEADER_CLOSERS[keyword]}\n  end\nend\n`;
  const text = `${before} ${header}${after}`;
  const tree = parseFragment(text);
  const document = new SparkdownDocument("fragment://header.sd", "sparkdown", 1, text);
  const annotator = new SparkdownCombinedAnnotator();
  annotator.create(tree, Text.of(text.split("\n")));
  const edits = format(document, tree, annotator.get(), {
    ...options,
    tabSize: 2,
    insertSpaces: true,
    insertFinalNewline: false,
  });
  const formatted = TextDocument.applyEdits(document, [...edits]);
  if (!formatted.startsWith(before) || !formatted.endsWith(after)) return undefined;
  return formatted.slice(before.length, -after.length);
}

function ifHeader(thenKeyword: SyntaxNode): Header | undefined {
  for (let node = thenKeyword.parent; node; node = node.parent) {
    if (
      isExplicitRuleName(node.name, "LuauTernaryExpression") ||
      node.name === "LuauSparkdownChooseThenClause" ||
      node.name === "LuauSparkdownIfBlock" ||
      node.name === "LuauSparkdownElseifBlock"
    ) {
      return undefined;
    }
    if (node.name === "LuauIfBlock" || node.name === "LuauElseifBlock") {
      const begin = node.getChild(`${node.name}_begin`);
      return begin ? { keyword: "if", from: begin.to } : undefined;
    }
  }
  return undefined;
}

function loopHeader(doKeyword: SyntaxNode): Header | undefined {
  let block = doKeyword.parent;
  while (block && block.name !== "LuauDoBlock") {
    if (!block.name.startsWith("LuauDoBlock_")) return undefined;
    block = block.parent;
  }
  const content = block?.parent;
  const loop = content?.parent;
  if (!block || !content || !loop || !(loop.name in LOOPS)) return undefined;
  const { keyword, condition } = LOOPS[loop.name as keyof typeof LOOPS];
  if (content.name !== `${loop.name}_content` || block.prevSibling?.name !== condition) return undefined;
  const begin = loop.getChild(`${loop.name}_begin`);
  return begin ? { keyword, from: begin.to } : undefined;
}

function headerBefore(opener: SyntaxNode): Header | undefined {
  if (opener.name === "LuauThenKeyword") return ifHeader(opener);
  return opener.name === "LuauDoKeyword" ? loopHeader(opener) : undefined;
}

function followsLineComment(document: SparkdownDocument, tree: Tree, pos: number): boolean {
  for (let node: SyntaxNode | null = tree.resolveInner(pos, -1); node; node = node.parent) {
    if (COMMENT_NODE_REGEX.test(node.name)) return !blockCommentOpener(document.read(node.from, node.to));
  }
  return false;
}

function readOnOneLine(document: SparkdownDocument, tree: Tree, span: Span): string | undefined {
  let header = "";
  let readTo = span.from;
  for (const run of document.read(span.from, span.to).matchAll(/\s+/g)) {
    if (!run[0].includes("\n")) continue;
    const from = span.from + run.index;
    if (insideNode(tree, from, LITERAL_NODE_REGEX)) continue;
    if (followsLineComment(document, tree, from)) return undefined;
    header += document.read(readTo, from) + " ";
    readTo = from + run[0].length;
  }
  return readTo === span.from ? undefined : header + document.read(readTo, span.to);
}

export function joinHeaders(
  { document, tree, walk, edits }: Rewrite,
  options: FormattingOptions,
  format: FragmentFormatter,
): JoinedHeader[] {
  const joined: JoinedHeader[] = [];
  tree.iterate({
    ...walk,
    enter: ({ node: opener }) => {
      const header = headerBefore(opener);
      if (!header || header.from >= opener.from) return;
      const text = readOnOneLine(document, tree, { from: header.from, to: opener.from });
      if (text === undefined) return;
      const lineStart = document.offsetAt({ line: document.positionAt(header.from).line, character: 0 });
      if (document.read(lineStart, opener.to).replace(/\s+/g, " ").length > HEADER_LINE_BUDGET) return;
      const span: Span = {
        from: lineStart + document.read(lineStart, header.from).trimEnd().length,
        to: opener.from,
      };
      if (!edits.accepts(span)) return;
      const formatted = formatHeaderOnOneLine(header, text.trim(), options, format);
      if (formatted == null) return;
      joined.push({ ...span, oneLine: !formatted.includes("\n") });
      edits.push(span, formatted + " ", "opener_join");
    },
  });
  return joined;
}
