import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { withoutFrontMatterComment } from "./codeComments";
import { nodeNameSet } from "./ruleNames";

type Read = (from: number, to: number) => string;

const KEYWORD = "FrontMatterFieldKeyword";
const VALUE = "FrontMatterString";
const PARTS: ReadonlySet<string> = new Set([KEYWORD, VALUE, "Newline"]);
const COMMENTS = nodeNameSet(["SparkdownBlockComment", "SparkdownInlineComment", "LuauBlockComment", "LuauLineComment", "LuauDocLineComment"]);

export interface FrontMatterValueLine<N> {
  parts: N[];
  isIndented: boolean;
}

export interface FrontMatterFieldParts<N> {
  keyword: N | undefined;
  lines: FrontMatterValueLine<N>[];
}

function visitParts<N extends SyntaxNodeLike>(node: N, visit: (part: NodeOf<N>) => void): void {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (PARTS.has(child.name)) visit(child as NodeOf<N>);
    else if (!COMMENTS.has(child.name)) visitParts(child, visit as (part: SyntaxNodeLike) => void);
  }
}

export function frontMatterFieldParts<N extends SyntaxNodeLike>(field: N, read: Read): FrontMatterFieldParts<NodeOf<N>> {
  let keyword: NodeOf<N> | undefined;
  const lines: FrontMatterValueLine<NodeOf<N>>[] = [];
  let lineStart: number | undefined;
  visitParts(field, (part) => {
    if (part.name === KEYWORD) keyword ??= part;
    if (part.name === VALUE) {
      if (lineStart === undefined && lines.length > 0) lines.at(-1)!.parts.push(part);
      else lines.push({ parts: [part], isIndented: lineStart === undefined || /\s/.test(read(lineStart, lineStart + 1)) });
      lineStart = undefined;
    }
    if (part.name !== KEYWORD && read(part.to - 1, part.to) === "\n") lineStart = part.to;
  });
  return { keyword, lines };
}

export function startsFrontMatterField(text: string): boolean {
  const colon = text.indexOf(":");
  const keyword = text.slice(0, colon);
  return colon > 0 && !keyword.includes("=") && withoutFrontMatterComment(keyword) === keyword;
}
