import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { commentAt, withoutFrontMatterComment } from "./codeComments";

type Read = (from: number, to: number) => string;

const KEYWORD = "FrontMatterFieldKeyword";
const VALUE = "FrontMatterString";

export interface FrontMatterValueLine<N> {
  parts: N[];
  isIndented: boolean;
}

export interface FrontMatterFieldParts<N> {
  keyword: N | undefined;
  lines: FrontMatterValueLine<N>[];
}

function partsOf<N extends SyntaxNodeLike>(node: N, found: NodeOf<N>[] = []): NodeOf<N>[] {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === KEYWORD || child.name === VALUE) found.push(child as NodeOf<N>);
    else partsOf(child, found as SyntaxNodeLike[]);
  }
  return found;
}

function lineStartIn(gap: string): number | undefined {
  let start: number | undefined;
  for (let at = 0; at < gap.length; ) {
    const comment = commentAt(gap, at);
    if (!comment && gap[at] === "\n") start = at + 1;
    at = comment?.to ?? at + 1;
  }
  return start;
}

export function frontMatterFieldParts<N extends SyntaxNodeLike>(field: N, read: Read): FrontMatterFieldParts<NodeOf<N>> {
  const [keyword, ...values] = partsOf(field);
  const lines: FrontMatterValueLine<NodeOf<N>>[] = [];
  let end = keyword?.to ?? field.from;
  for (const part of values) {
    const gap = read(read(end - 1, end) === "\n" ? end - 1 : end, part.from);
    const start = lineStartIn(gap);
    if (start === undefined && lines.length > 0) lines.at(-1)!.parts.push(part);
    else lines.push({ parts: [part], isIndented: start === undefined || !/^\S/.test(gap.slice(start)) });
    end = part.to;
  }
  return { keyword, lines };
}

export function startsFrontMatterField(text: string): boolean {
  const colon = text.indexOf(":");
  const keyword = text.slice(0, colon);
  return colon > 0 && !keyword.includes("=") && withoutFrontMatterComment(keyword) === keyword;
}
