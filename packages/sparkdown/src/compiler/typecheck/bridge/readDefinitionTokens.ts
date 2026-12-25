import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { amendRejection } from "../../syntax/amendHeaders";
import { findChildByName } from "../../syntax/cstTraversal";
import { propertyNameNode } from "../../syntax/declarations";
import {
  defineMemberContent,
  endsPropertyValue,
  parenKeyText,
  propertyAnnotation,
  propertyAssignment,
  propertyKeyNode,
  VALUE_ENDS,
} from "../../syntax/defineSyntax";
import {
  blockLevel,
  definitionAnnotations,
  levelOpenAnnotations,
  propertyBlock,
  untypedDefinitionKind,
  unvaluedAnnotation,
} from "../../syntax/definitionAnnotations";
import { containerValueNodes } from "../../syntax/luauTreeHelpers";
import { Location } from "../luau/Location";
import { LuauTokenizer } from "./LuauTokenizer";
import { appendAll, isNeutral, readsNoValueToken, type LineIndex } from "./luauLexUtils";
import type { LuauDocumentCache } from "./luauDocumentCache";
import type { LuauSyntaxError, Token } from "./luauReadTypes";
import { isWholeLuauType, readLuauExpression } from "./readLuauAst";

const LOCAL_NAME = "_";

function siblingValues(first: SyntaxNodeLike | null, endsAtLine: boolean): SyntaxNodeLike[] {
  const nodes: SyntaxNodeLike[] = [];
  for (let node = first; node; node = node.nextSibling) {
    if (endsPropertyValue(node) || (endsAtLine && node.name === "Newline")) break;
    nodes.push(node);
  }
  return nodes;
}

export interface DefinitionTokensRead {
  tokenizer: LuauTokenizer;
  isSelfContained: boolean;
  brokenTypes: readonly BrokenType[];
}

export interface BrokenType {
  first: Token;
  last: Token;
}

export const brokenTypeSpan = ({ first, last }: BrokenType): Location => new Location(first.location.begin, last.location.end);

export function withOneErrorPerType(errors: LuauSyntaxError[], brokenTypes: readonly Location[]): LuauSyntaxError[] {
  const reported = new Set<Location>();
  return errors.filter(({ location: { begin } }) => {
    const broken = brokenTypes.find((type) => begin.ge(type.begin) && type.end.ge(begin));
    if (!broken) return true;
    if (reported.has(broken)) return false;
    reported.add(broken);
    return true;
  });
}

class DefinitionTokens {
  private readonly out: LuauTokenizer;
  private isSelfContained = true;
  private readonly brokenTypes: BrokenType[] = [];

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
    return { tokenizer: this.out, isSelfContained: this.isSelfContained, brokenTypes: this.brokenTypes };
  }

  private level(level: SyntaxNodeLike | null): void {
    if (!level) return;
    const written = levelOpenAnnotations(level);
    for (const annotation of written) this.typeAlone(annotation);
    const openType = written[0] && this.isWhole(written[0]) ? written[0] : null;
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
    if (own && !this.isWhole(own)) {
      this.typeAlone(own, property);
    } else if (annotation) {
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
    this.equals(property);
  }

  private equals(property: SyntaxNodeLike | undefined): void {
    const assignment = property && this.assignmentOf(property);
    const equals = assignment ? this.text.indexOf("=", assignment.from) : -1;
    if (assignment && equals >= 0 && equals < assignment.to) this.out.push("symbol", equals, equals + 1);
    else this.out.synthetic("symbol", "=", this.out.tokens.at(-1)!.to);
  }

  private isWhole(annotation: SyntaxNodeLike): boolean {
    return isWholeLuauType(annotation, this.text, this.index);
  }

  private typeAlone(annotation: SyntaxNodeLike, property?: SyntaxNodeLike): void {
    const start = this.out.tokens.length;
    this.out.synthetic("keyword", "do", annotation.from);
    this.out.synthetic("keyword", "local", annotation.from);
    this.out.synthetic("name", LOCAL_NAME, annotation.from);
    this.type(annotation);
    this.equals(property);
    const at = this.out.tokens.at(-1)!.to;
    for (const [kind, text] of [["keyword", "nil"], ["symbol", "::"], ["name", "any"], ["keyword", "end"]] as const) {
      this.out.synthetic(kind, text, at);
    }
    if (!this.isWhole(annotation)) this.brokenTypes.push({ first: this.out.tokens[start]!, last: this.out.tokens.at(-1)! });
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
    return propertyBlock(property) ? null : propertyAssignment(property);
  }

  private assignedValue(property: SyntaxNodeLike): boolean {
    const operation = this.assignmentOf(property);
    if (!operation) return false;
    return this.value([...containerValueNodes(operation), ...siblingValues(property.nextSibling, false)]) !== undefined;
  }

  private isBlank(node: SyntaxNodeLike): boolean {
    return isNeutral(node) || readsNoValueToken(node, this.text);
  }

  private value(nodes: readonly SyntaxNodeLike[]): number | undefined {
    if (nodes.every((node) => this.isBlank(node))) return undefined;
    const { expr, errors } = readLuauExpression(nodes, this.text, this.cache);
    const { end } = expr.location;
    if (errors.length > 0 || end.gt(this.index.position(this.define.to))) this.isSelfContained = false;
    const isPastValue = (node: SyntaxNodeLike) => this.index.position(node.from).ge(end);
    if (errors.length > 0) {
      const after = nodes.findIndex((node) => isPastValue(node) && !this.isBlank(node));
      const isOnValueLine = after > 0 && this.index.position(nodes[after]!.from).line === end.line;
      if (after < 1 || (isOnValueLine && nodes[after]!.name !== "LuauStrayCloser")) return undefined;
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
      } else if (!VALUE_ENDS.has(child.name) && !this.isBlank(child)) {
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
    if (!annotation || !this.isWhole(annotation)) return this.assignedValue(property);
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

export function holdsCheckedTypes(define: SyntaxNodeLike, text: string): boolean {
  const read = (from: number, to: number) => text.slice(from, to);
  return definitionAnnotations(define, read).length > 0 && !untypedDefinitionKind(define, read) && !amendRejection(define, read);
}

export function readDefinitionTokens(
  define: SyntaxNodeLike,
  text: string,
  index: LineIndex,
  cache?: LuauDocumentCache,
): DefinitionTokensRead | undefined {
  if (!holdsCheckedTypes(define, text)) return undefined;
  return new DefinitionTokens(define, text, index, cache).read();
}
