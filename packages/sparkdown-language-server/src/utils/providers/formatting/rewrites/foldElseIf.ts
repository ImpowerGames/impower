import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SyntaxNode } from "@lezer/common";
import { elseIfInside } from "../elseIfInside";
import { type Span } from "../formattingEdits";
import { type Rewrite } from "./rewrite";

function deletionsOfEnds(document: SparkdownDocument, ends: Span[]): Span[] {
  const runs: Span[] = [];
  for (const { from, to } of [...ends].sort((a, b) => a.from - b.from)) {
    const run = runs.at(-1);
    if (run && !document.read(run.to, from).trim()) run.to = to;
    else runs.push({ from, to });
  }
  return runs.map(({ from, to }) => {
    const line = document.positionAt(from).line;
    let nextLine = document.positionAt(to).line + 1;
    const lineStart = document.offsetAt({ line, character: 0 });
    const before = document.read(lineStart, from).trimEnd();
    const after = document.read(to, document.offsetAt({ line: nextLine, character: 0 }));
    if (before) return { from: lineStart + before.length, to };
    if (after.trim()) return { from, to: to + after.length - after.trimStart().length };
    if (line > 0 && !document.getLineText(line - 1).trim()) nextLine = lineWithText(document, nextLine);
    return { from: lineStart, to: document.offsetAt({ line: nextLine, character: 0 }) };
  });
}

function lineWithText(document: SparkdownDocument, from: number): number {
  let line = from;
  while (line < document.lineCount && !document.getLineText(line).trim()) line += 1;
  return line;
}

function reachOfDeletedEnd(document: SparkdownDocument, end: Span): number {
  const { line } = document.positionAt(end.to);
  const nextLineStart = document.offsetAt({ line: line + 1, character: 0 });
  const after = document.read(end.to, nextLineStart);
  if (after.trim()) return end.to + after.length - after.trimStart().length;
  return document.offsetAt({ line: lineWithText(document, line + 1), character: 0 });
}

function childEnding(node: SyntaxNode, suffix: string): SyntaxNode | undefined {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name.endsWith(suffix)) return child;
  }
  return undefined;
}

function firstInside(node: SyntaxNode, name: string): Span | undefined {
  let found: Span | undefined;
  node.cursor().iterate((inner) => {
    if (!found && inner.name === name) found = { from: inner.from, to: inner.to };
    return !found;
  });
  return found;
}

export function foldElseIf({ document, tree, walk, edits }: Rewrite): void {
  const droppedEnds: Span[] = [];
  tree.iterate({
    ...walk,
    enter: ({ name, node }) => {
      const ifBlock = elseIfInside(name, childEnding(node, "_content"));
      const elseBegin = ifBlock && childEnding(node, "_begin");
      const ifEnd = ifBlock && childEnding(ifBlock, "_end");
      if (!ifBlock || !elseBegin || !ifEnd) return;
      const elseKeyword = firstInside(elseBegin, "LuauElseKeyword");
      const ifKeyword = firstInside(ifBlock, "LuauIfKeyword");
      const endKeyword = firstInside(ifEnd, "LuauEndKeyword");
      if (!elseKeyword || !ifKeyword || !endKeyword) return;
      const join: Span = { from: elseKeyword.to, to: ifKeyword.from };
      if (!edits.accepts({ from: join.from, to: reachOfDeletedEnd(document, endKeyword) })) return;
      edits.push(join, "", "elseif_join");
      droppedEnds.push(endKeyword);
    },
  });
  for (const span of deletionsOfEnds(document, droppedEnds)) edits.push(span, "", "elseif_drop_end");
}
