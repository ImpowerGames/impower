import type { SyntaxNode, SyntaxNodeRef, Tree } from "@lezer/common";
import GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";
import { createSparkdownParser } from "./parser";

export interface TextRange {
  from: number;
  to: number;
}

const RULE = 1;
const COMMENT = 2;
const STRING = 4;
const MARKUP = 8;
const WHITESPACE = 16;
const SEPARATOR = 32;
const LUAU = 64;

const kindOf = (name: string, scope: string | undefined): number => {
  const scopes = scope?.split(" ") ?? [];
  const first = scopes[0] ?? "";
  const rule = scope !== undefined || name in GRAMMAR_DEFINITION.repository;
  let kind = (rule ? RULE : 0) | (name.startsWith("Luau") ? LUAU : 0);
  if (
    first.startsWith("string.") ||
    scopes.some((s) => s.startsWith("entity.tag."))
  ) {
    kind |= STRING;
  } else if (first.startsWith("comment.")) {
    kind |= COMMENT;
  } else if (first.startsWith("markup.")) {
    kind |= MARKUP;
  } else if (first.startsWith("punctuation.whitespace.")) {
    kind |= WHITESPACE;
    if (!first.startsWith("punctuation.whitespace.newline.")) {
      kind |= SEPARATOR;
    }
  }
  return kind;
};

let kinds: Map<string, number> | undefined;

const kindsByName = (): Map<string, number> => {
  if (!kinds) {
    kinds = new Map();
    for (const node of createSparkdownParser().grammar.nodes) {
      const scope = node.props["name"];
      kinds.set(
        node.typeId,
        kindOf(node.typeId, typeof scope === "string" ? scope : undefined),
      );
    }
  }
  return kinds;
};

const isWhitespace = (code: number): boolean =>
  code === 32 || (code >= 9 && code <= 13);

const NORMALIZER_ONLY_JOINING_PAIRS = new Set([
  "]]",
  "=]",
  "<-",
  "=>",
  "!=",
  "&&",
  "||",
  "<<",
  ">>",
]);

const keepsSpace = (before: string, after: string): boolean =>
  joinsAcrossSpace(before, after) ||
  NORMALIZER_ONLY_JOINING_PAIRS.has(before + after);

class FingerprintWriter {
  out = "";
  private gap = "";
  private stringGap = true;
  private lineGap = true;
  broken = false;
  private strings = 0;
  private readonly rules: number[] = [];
  private readonly contexts: number[] = [];
  private cut = 0;

  constructor(
    private readonly text: string,
    private readonly from: number,
    private readonly to: number,
    private readonly cuts: readonly TextRange[],
  ) {}

  private token(piece: string): void {
    if (this.out.length > 0 && (this.gap.length > 0 || this.broken)) {
      const lines = this.gap.includes("\n");
      if (!this.broken && (lines ? this.stringGap : this.lineGap)) {
        this.out += this.gap;
      } else if (lines) {
        this.out += "\n";
      } else if (keepsSpace(this.out[this.out.length - 1]!, piece[0]!)) {
        this.out += " ";
      }
    }
    this.gap = "";
    this.stringGap = true;
    this.lineGap = true;
    this.broken = false;
    this.out += piece;
  }

  private read(a: number, b: number): void {
    const end = Math.min(b, this.to);
    let i = Math.max(a, this.from);
    if (i >= end) return;
    const rule = this.rules[this.rules.length - 1] ?? 0;
    const context = this.contexts[this.contexts.length - 1];
    const string = this.strings > 0 && !(rule & SEPARATOR);
    const line =
      string ||
      (rule & MARKUP) !== 0 ||
      (context !== undefined && !(context & LUAU));
    while (i < end) {
      const at = i;
      if (isWhitespace(this.text.charCodeAt(i))) {
        while (i < end && isWhitespace(this.text.charCodeAt(i))) i += 1;
        let space = this.text.slice(at, i);
        if (space.includes("\r")) space = space.replace(/\r\n/g, "\n");
        this.gap += space;
        this.stringGap &&= string;
        this.lineGap &&= line;
      } else {
        while (i < end && !isWhitespace(this.text.charCodeAt(i))) i += 1;
        this.token(this.text.slice(at, i));
      }
    }
  }

  mark(): void {
    if (this.out.length > 0 && !this.out.endsWith("\n")) {
      this.out += "\n";
    }
    this.out += "\u0002";
    this.gap = "\n";
    this.stringGap = false;
    this.lineGap = false;
    this.broken = false;
  }

  readOutsideCuts(a: number, b: number): void {
    if (this.cuts.length === 0) {
      this.read(a, b);
      return;
    }
    while (a < b) {
      while (this.cut < this.cuts.length && this.cuts[this.cut]!.to <= a) {
        this.cut += 1;
      }
      const next = this.cuts[this.cut];
      if (!next || next.from >= b) {
        this.read(a, b);
        return;
      }
      if (next.from > a) this.read(a, next.from);
      if (a <= next.from) this.mark();
      a = Math.min(b, next.to);
    }
  }

  push(kind: number): void {
    if (kind & STRING) this.strings += 1;
    if (kind & RULE) {
      this.rules.push(kind);
      if (!(kind & WHITESPACE)) this.contexts.push(kind);
    }
  }

  pop(kind: number): void {
    if (kind & STRING) this.strings -= 1;
    if (kind & RULE) {
      this.rules.pop();
      if (!(kind & WHITESPACE)) this.contexts.pop();
    }
  }
}

export const fingerprintSource = (
  tree: Tree | undefined,
  text: string,
  from: number,
  to: number,
  cuts: readonly TextRange[] = [],
): string => {
  if (!tree) {
    return text.slice(from, to).replace(/\r\n/g, "\n");
  }
  const KINDS = kindsByName();
  const writer = new FingerprintWriter(text, from, to, cuts);
  let at = from;
  const enter = (node: SyntaxNodeRef): boolean => {
    if (
      node.to <= from ||
      (cuts.length > 0 && cuts.some((c) => c.from <= node.from && node.to <= c.to))
    ) {
      return false;
    }
    writer.readOutsideCuts(at, node.from);
    at = Math.max(at, node.from);
    const kind = KINDS.get(node.name) ?? 0;
    if (kind & COMMENT) {
      writer.broken = true;
      for (const c of cuts) {
        if (c.from >= at && c.from < node.to && c.from >= from && c.from < to) {
          writer.mark();
        }
      }
      at = Math.max(at, node.to);
      return false;
    }
    writer.push(kind);
    return true;
  };
  const leave = (node: SyntaxNodeRef) => {
    writer.readOutsideCuts(at, node.to);
    at = Math.max(at, node.to);
    writer.pop(KINDS.get(node.name) ?? 0);
  };
  let start = innermostAt(tree, from);
  const holders: SyntaxNode[] = [];
  for (let node = start.parent; node; node = node.parent) holders.unshift(node);
  const comment = holders.findIndex((node) => (KINDS.get(node.name) ?? 0) & COMMENT);
  if (comment >= 0) {
    start = holders[comment]!;
    holders.length = comment;
  }
  holders.forEach((node) => writer.push(KINDS.get(node.name) ?? 0));
  const cursor = start.cursor();
  walk: while (cursor.from < to) {
    let entered = false;
    if (enter(cursor)) {
      if (cursor.firstChild()) continue;
      entered = true;
    }
    for (;;) {
      if (entered) leave(cursor);
      if (cursor.to >= to) break walk;
      if (cursor.nextSibling()) break;
      if (!cursor.parent()) break walk;
      entered = true;
    }
  }
  writer.readOutsideCuts(at, to);
  return writer.out;
};

const topLevel = new WeakMap<Tree, SyntaxNode[]>();

const innermostAt = (tree: Tree, pos: number): SyntaxNode => {
  let nodes = topLevel.get(tree);
  if (!nodes) {
    nodes = [];
    for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
      nodes.push(node);
    }
    topLevel.set(tree, nodes);
  }
  let lo = 0;
  let hi = nodes.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (nodes[mid]!.from <= pos) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const node = nodes[found];
  if (node && node.to > pos) {
    return node.resolveInner(pos, 1);
  }
  return nodes[found + 1] ?? tree.topNode;
};

export const normalizeSource = (source: string): string =>
  fingerprintSource(
    createSparkdownParser().parse(source),
    source,
    0,
    source.length,
  );

const NAME_CHAR = /[\p{L}\p{N}_]/u;

export const JOINING_PAIRS: ReadonlySet<string> = new Set([
  "--",
  "..",
  "==",
  "~=",
  "<=",
  ">=",
  "//",
  "::",
  "->",
  "[[",
  "[=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "^=",
]);

export const isNameChar = (char: string): boolean => NAME_CHAR.test(char);

export const joinsAcrossSpace = (before: string, after: string): boolean =>
  (isNameChar(before) && isNameChar(after)) ||
  JOINING_PAIRS.has(before + after);
