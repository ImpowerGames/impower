import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName } from "../../syntax/cstTraversal";
import { propertyNameNode } from "../../syntax/declarations";
import { defineMemberContent, isDefineMember, parenKeyText, propertyKeyNode } from "../../syntax/defineSyntax";
import {
  blockLevel,
  definitionAnnotations,
  levelOpenAnnotation,
  propertyAnnotation,
  propertyBlock,
  untypedDefinitionKind,
  unvaluedAnnotation,
} from "../../syntax/definitionAnnotations";
import { containerValueNodes } from "../../syntax/luauTreeHelpers";
import { nodeNameSet } from "../../syntax/ruleNames";
import { LuauTokenizer } from "./LuauTokenizer";
import { appendAll, isNeutral, type LineIndex } from "./luauLexUtils";
import type { LuauDocumentCache } from "./luauDocumentCache";
import { readLuauExpression } from "./readLuauAst";

const VALUE_ENDS: ReadonlySet<string> = nodeNameSet([
  "LuauDefineOpenMark",
  "LuauDefineOpenType",
  "LuauDefineBlock",
  "LuauCommaSeparator",
  "LuauSemicolonSeparator",
]);

const LOCAL_NAME = "_";

function siblingValues(first: SyntaxNodeLike | null, endsAtLine: boolean): SyntaxNodeLike[] {
  const nodes: SyntaxNodeLike[] = [];
  for (let node = first; node; node = node.nextSibling) {
    if (VALUE_ENDS.has(node.name) || isDefineMember(node) || (endsAtLine && node.name === "Newline")) break;
    nodes.push(node);
  }
  return nodes;
}

export interface DefinitionTokensRead {
  tokenizer: LuauTokenizer;
  isSelfContained: boolean;
}

class DefinitionTokens {
  private readonly out: LuauTokenizer;
  private isSelfContained = true;

  constructor(
    private readonly define: SyntaxNodeLike,
    private readonly text: string,
    private readonly index: LineIndex,
    private readonly cache: LuauDocumentCache | undefined,
  ) {
    this.out = new LuauTokenizer(text, index);
    this.out.source = 0;
  }

  read(): DefinitionTokensRead | undefined {
    this.level(defineMemberContent(this.define));
    if (this.out.tokens.length === 0) return undefined;
    return { tokenizer: this.out, isSelfContained: this.isSelfContained };
  }

  private level(level: SyntaxNodeLike | null): void {
    if (!level) return;
    const openType = levelOpenAnnotation(level);
    if (openType) this.typeAlone(openType);
    for (let child = level.firstChild; child; child = child.nextSibling) {
      if (child.name === "LuauPropertyDefinition") this.property(child, openType);
      else if (child.name === "LuauDefineBlock") this.level(blockLevel(child));
    }
  }

  private property(property: SyntaxNodeLike, openType: SyntaxNodeLike | null): void {
    if (unvaluedAnnotation(property)) return;
    const block = propertyBlock(property);
    const own = propertyAnnotation(property);
    const annotation = own ?? openType;
    if (annotation) {
      const mark = this.out.tokens.length;
      this.beginLocal(property, annotation);
      const read = block ? this.table(block) : this.assignedValue(property);
      if (read) {
        const { to } = this.out.tokens.at(-1)!;
        this.out.synthetic("symbol", ";", to);
        this.out.synthetic("keyword", "end", to);
      } else {
        this.out.tokens.length = mark;
        if (own) this.typeAlone(own);
      }
    }
    if (block) this.level(blockLevel(block));
  }

  private beginLocal(property: SyntaxNodeLike, annotation: SyntaxNodeLike): void {
    const key = this.keyOf(property) ?? property;
    this.out.synthetic("keyword", "do", key.from);
    this.out.synthetic("keyword", "local", key.from);
    this.out.push("name", key.from, key.to);
    this.out.tokens.at(-1)!.text = LOCAL_NAME;
    this.type(annotation);
    const assignment = this.assignmentOf(property);
    const equals = assignment ? this.text.indexOf("=", assignment.from) : -1;
    if (assignment && equals >= 0 && equals < assignment.to) this.out.push("symbol", equals, equals + 1);
    else this.out.synthetic("symbol", "=", this.out.tokens.at(-1)!.to);
  }

  private typeAlone(annotation: SyntaxNodeLike): void {
    this.out.synthetic("keyword", "do", annotation.from);
    this.out.synthetic("keyword", "local", annotation.from);
    this.out.synthetic("name", LOCAL_NAME, annotation.from);
    this.type(annotation);
    const at = this.out.tokens.at(-1)!.to;
    for (const [kind, text] of [["symbol", "="], ["keyword", "nil"], ["symbol", "::"], ["name", "any"], ["keyword", "end"]] as const) {
      this.out.synthetic(kind, text, at);
    }
  }

  private type(annotation: SyntaxNodeLike, colon = true): void {
    const tokenizer = new LuauTokenizer(this.text, this.index);
    tokenizer.source = this.out.source;
    tokenizer.read(annotation);
    appendAll(this.out.tokens, colon ? tokenizer.tokens : tokenizer.tokens.slice(1));
  }

  private keyOf(property: SyntaxNodeLike): SyntaxNodeLike | null {
    const written = propertyKeyNode(property) ?? propertyNameNode(property);
    if (written) return written;
    const content = findChildByName(property, "LuauPropertyDefinition_content");
    const bracket = content && findChildByName(content, "LuauBracketKeyAssignment");
    return (bracket && getDescendent("LuauTableIndexDeclaration", bracket)) ?? null;
  }

  private assignmentOf(property: SyntaxNodeLike): SyntaxNodeLike | null {
    const content = findChildByName(property, "LuauPropertyDefinition_content");
    if (!content || propertyBlock(property)) return null;
    return getDescendent("LuauAssignmentOperation", content) ?? null;
  }

  private assignedValue(property: SyntaxNodeLike): boolean {
    const operation = this.assignmentOf(property);
    if (!operation) return false;
    return this.value([...containerValueNodes(operation), ...siblingValues(property.nextSibling, false)]) !== undefined;
  }

  private value(nodes: readonly SyntaxNodeLike[]): number | undefined {
    if (nodes.every(isNeutral)) return undefined;
    const { expr, errors } = readLuauExpression(nodes, this.text, this.cache);
    const { end } = expr.location;
    if (errors.length > 0 || end.gt(this.index.position(this.define.to))) this.isSelfContained = false;
    const isPastValue = (node: SyntaxNodeLike) => this.index.position(node.from).ge(end);
    if (errors.length > 0) {
      const after = nodes.findIndex((node) => isPastValue(node) && !isNeutral(node));
      if (after < 1 || this.index.position(nodes[after]!.from).line === end.line) return undefined;
      return this.value(nodes.slice(0, after));
    }
    const first = this.out.tokens.length;
    for (const node of nodes) if (!isPastValue(node)) this.out.read(node);
    while (this.out.tokens.length > first && this.out.tokens.at(-1)!.location.begin.ge(end)) this.out.tokens.pop();
    return this.out.tokens.length > first ? this.out.tokens.at(-1)!.to : undefined;
  }

  private table(block: SyntaxNodeLike): boolean {
    this.out.synthetic("symbol", "{", block.from);
    const level = blockLevel(block);
    let child = level?.firstChild ?? null;
    while (child) {
      let end = child.to;
      if (child.name === "LuauPropertyDefinition") {
        this.tableKey(child);
        if (!this.tableValue(child)) return false;
        end = this.endField();
      } else if (child.name === "LuauDefineBlock") {
        if (!this.table(child)) return false;
        end = this.endField();
      } else if (!VALUE_ENDS.has(child.name) && !isNeutral(child)) {
        if (this.value(siblingValues(child, true)) === undefined) return false;
        end = this.endField();
      }
      do child = child.nextSibling;
      while (child && child.from < end);
    }
    this.out.synthetic("symbol", "}", block.to);
    return true;
  }

  private tableValue(property: SyntaxNodeLike): boolean {
    const block = propertyBlock(property);
    if (block) return this.table(block);
    const annotation = propertyAnnotation(property);
    if (!annotation) return this.assignedValue(property);
    this.symbols(property.from, "(", "(");
    if (!this.assignedValue(property)) return false;
    const { to } = this.out.tokens.at(-1)!;
    this.symbols(to, ")", "::");
    this.out.synthetic("name", "any", to);
    this.symbols(to, ")", "::");
    this.type(annotation, false);
    return true;
  }

  private symbols(at: number, ...texts: string[]): void {
    for (const text of texts) this.out.synthetic("symbol", text, at);
  }

  private endField(): number {
    const end = this.out.tokens.at(-1)!.to;
    this.out.synthetic("symbol", ",", end);
    return end;
  }

  private tableKey(property: SyntaxNodeLike): void {
    const key = this.keyOf(property) ?? property;
    if (key.name === "LuauVariableName") {
      this.out.push("name", key.from, key.to);
    } else if (key.name === "LuauTableIndexDeclaration") {
      this.out.read(key);
    } else {
      const read = (from: number, to: number) => this.text.slice(from, to);
      const text = key.name === "LuauDefineParenKey" ? parenKeyText(key, read) : read(key.from, key.to).trim();
      this.out.synthetic("symbol", "[", key.from);
      this.out.synthetic("string", JSON.stringify(text), key.from);
      this.out.synthetic("symbol", "]", key.to);
    }
    this.out.synthetic("symbol", "=", key.to);
  }
}

export function readDefinitionTokens(
  define: SyntaxNodeLike,
  text: string,
  index: LineIndex,
  cache?: LuauDocumentCache,
): DefinitionTokensRead | undefined {
  if (definitionAnnotations(define).length === 0) return undefined;
  if (untypedDefinitionKind(define, (from, to) => text.slice(from, to))) return undefined;
  return new DefinitionTokens(define, text, index, cache).read();
}
