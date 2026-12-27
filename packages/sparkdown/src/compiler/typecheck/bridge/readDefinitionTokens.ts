import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { amendRejection } from "../../syntax/amendHeaders";
import { findChildByName } from "../../syntax/cstTraversal";
import { propertyNameNode } from "../../syntax/declarations";
import {
  configDefineBodyKind,
  defineMemberContent,
  endsPropertyValue,
  isBlockStatement,
  isDefineMethodCall,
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
import { containerValueNodes, findOwnDeclarationName } from "../../syntax/luauTreeHelpers";
import { Location } from "../luau/Location";
import { LuauTokenizer } from "./LuauTokenizer";
import { appendAll, findAll, isNeutral, readsNoValueToken, trimmedRange, type LineIndex } from "./luauLexUtils";
import { isSparkdownExpression } from "./LuauUnitNodes";
import type { LuauDocumentCache } from "./luauDocumentCache";
import type { LuauSyntaxError, Token } from "./luauReadTypes";
import { settledParts } from "./logicalValues";
import { isWholeLuauType, readLuauExpression } from "./readLuauAst";
import type { AstExpr } from "../luau/Ast";

const LOCAL_NAME = "_";

const PLAIN_TYPE = /^\s*:?\s*(?:number|string|boolean)\s*$/;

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
  functionsBetween?: readonly LuauTokenizer[];
}

interface CheckedSpan {
  from: number;
  to: number;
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
  private keepsWords = false;
  private readonly brokenTypes: BrokenType[] = [];
  readonly checked: CheckedSpan[] = [];

  constructor(
    private readonly define: SyntaxNodeLike,
    private readonly text: string,
    private readonly index: LineIndex,
    private readonly cache: LuauDocumentCache | undefined,
  ) {
    this.out = new LuauTokenizer(text, index);
    this.out.source = 0;
    this.out.readDefinition = (inner) => this.definition(inner);
  }

  read(): DefinitionTokensRead | undefined {
    this.level(defineMemberContent(this.define));
    if (this.out.tokens.length === 0) return undefined;
    return { tokenizer: this.out, isSelfContained: this.isSelfContained, brokenTypes: this.brokenTypes };
  }

  private definition(inner: SyntaxNodeLike): Token[] {
    const { types, functions } = splitDefinition(inner, this.text, this.index, this.cache);
    if (types) {
      this.brokenTypes.push(...types.brokenTypes);
      this.isSelfContained &&= types.isSelfContained;
    }
    const readInner = (define: SyntaxNodeLike) => this.definition(define);
    return [
      ...(types?.tokenizer.tokens ?? []),
      ...functions.flatMap((found) => functionTokens(found, this.text, this.index, readInner).tokens),
    ];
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
      const broken = this.brokenTypes.length;
      this.beginLocal(property, annotation);
      this.keepsWords = !PLAIN_TYPE.test(this.text.slice(annotation.from, annotation.to));
      const read = block ? this.table(block) : this.assignedValue(property);
      if (read) {
        const { to } = this.out.tokens.at(-1)!;
        this.checked.push({ from: property.from, to });
        this.out.synthetic("symbol", ";", to);
        this.out.synthetic("keyword", "end", to);
      } else {
        this.out.tokens.length = mark;
        this.brokenTypes.length = broken;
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
    if (this.out.tokens.length === first) return undefined;
    if (errors.length === 0) this.settle(expr, first);
    return this.out.tokens.at(-1)!.to;
  }

  private settle(expr: AstExpr, first: number): void {
    const parts = [...settledParts(expr, this.keepsWords)].reverse();
    if (parts.length === 0) return;
    const written = this.out.tokens.splice(first);
    const add = (at: number, ...tokens: [Token["kind"], string][]) => tokens.forEach(([kind, text]) => this.out.synthetic(kind, text, at));
    for (const token of written) {
      for (const [{ location }, settled] of parts) {
        if (settled === "word" || !location.begin.equals(token.location.begin)) continue;
        this.symbols(token.from, "(");
        if (settled === "typed") this.symbols(token.from, "{");
      }
      this.out.tokens.push(token);
      for (const [{ location }, settled] of parts) {
        if (!location.end.equals(token.location.end)) continue;
        if (settled === "word") add(token.to, ["symbol", "::"], [token.kind, token.text]);
        else if (settled === "untyped") add(token.to, ["symbol", ")"], ["symbol", "::"], ["name", "any"]);
        else add(token.to, ["symbol", "}"], ["symbol", ")"], ["symbol", "["], ["number", "1"], ["symbol", "]"]);
      }
    }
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

export interface DefinitionRead {
  types?: DefinitionTokensRead;
  functions: LuauTokenizer[];
  typesInFunctions: TypesInFunction[];
}

export interface TypesInFunction {
  tokenizer: LuauTokenizer;
  written: DefinitionTokensRead[];
}

function splitDefinition(
  define: SyntaxNodeLike,
  text: string,
  index: LineIndex,
  cache?: LuauDocumentCache,
): { types?: DefinitionTokensRead; functions: DefinitionFunction[] } {
  const typed = holdsCheckedTypes(define, text) ? new DefinitionTokens(define, text, index, cache) : undefined;
  const types = typed?.read();
  const isChecked = ({ from, to }: SyntaxNodeLike) => typed?.checked.some((span) => span.from <= from && to <= span.to);
  return { ...(types && { types }), functions: functionsIn(define, text, index).filter(({ node }) => !isChecked(node)) };
}

export function readDefinition(define: SyntaxNodeLike, text: string, index: LineIndex, cache?: LuauDocumentCache): DefinitionRead {
  const { types, functions } = splitDefinition(define, text, index, cache);
  const typesInFunctions: TypesInFunction[] = [];
  const tokenizers = functions.map((found) => {
    let holdsDefinition = false;
    const tokenizer = functionTokens(found, text, index, (inner) => {
      holdsDefinition = true;
      return functionTokensIn(inner, text, index, cache);
    });
    if (holdsDefinition) {
      const written: DefinitionTokensRead[] = [];
      const typedTokenizer = functionTokens(found, text, index, writeTypesTo(written, text, index, cache));
      if (written.length > 0) typesInFunctions.push({ tokenizer: typedTokenizer, written });
    }
    return tokenizer;
  });
  return { ...(types && { types }), functions: tokenizers, typesInFunctions };
}

export const writeTypesTo =
  (written: DefinitionTokensRead[], text: string, index: LineIndex, cache?: LuauDocumentCache) =>
  (define: SyntaxNodeLike): Token[] => {
    const { types, typesInFunctions } = readDefinition(define, text, index, cache);
    if (types) written.push({ ...types, functionsBetween: typesInFunctions.map(({ tokenizer }) => tokenizer) });
    for (const inner of typesInFunctions) written.push(...inner.written);
    return [...(types?.tokenizer.tokens ?? []), ...typesInFunctions.flatMap(({ tokenizer }) => tokenizer.tokens)];
  };

export interface DefinitionFunction {
  node: SyntaxNodeLike;
  name: SyntaxNodeLike | null;
}

const MAY_HOLD_FUNCTION = /\(|\bfunction\b/;

function memberFunctionName(member: SyntaxNodeLike, index: LineIndex): SyntaxNodeLike | null {
  if (member.name === "LuauMethodDefinition") {
    return isDefineMethodCall(member, (offset) => index.lineAt(offset)) ? null : (getDescendent("LuauFunctionName", member) ?? null);
  }
  const declared = member.name === "LuauFunctionDefinition" ? findOwnDeclarationName(member) : null;
  return (declared && getDescendent("LuauFunctionName", declared)) ?? null;
}

export function functionsIn(define: SyntaxNodeLike, text: string, index: LineIndex): DefinitionFunction[] {
  const read = (from: number, to: number) => text.slice(from, to);
  if (!MAY_HOLD_FUNCTION.test(read(define.from, define.to)) || configDefineBodyKind(define, read) || amendRejection(define, read)) return [];
  const found = new Map<number, DefinitionFunction>();
  const collect = (node: SyntaxNodeLike): void => {
    if (isSparkdownExpression(node)) return;
    if (node.name === "LuauFunctionDefinition") {
      found.set(node.from, { node, name: null });
      return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling) collect(child);
  };
  const level = (content: SyntaxNodeLike | null, isBlock: boolean): void => {
    for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
      if (child.name === "LuauDefineBlock") {
        level(blockLevel(child), true);
      } else if (child.name === "LuauPropertyDefinition") {
        const block = propertyBlock(child);
        if (block) level(blockLevel(block), true);
        else for (const node of [child, ...siblingValues(child.nextSibling, false)]) collect(node);
      } else if (isBlock) {
        if (!isBlockStatement(child)) collect(child);
      } else {
        const name = memberFunctionName(child, index);
        if (name) found.set(child.from, { node: child, name });
      }
    }
  };
  level(defineMemberContent(define), false);
  return [...found.values()];
}

export function holdsFunctions(define: SyntaxNodeLike, text: string, index: LineIndex): boolean {
  return functionsIn(define, text, index).length > 0;
}

export function holdsTypesInFunctions(define: SyntaxNodeLike, text: string, index: LineIndex): boolean {
  return functionsIn(define, text, index).some(({ node }) =>
    findAll(node, "LuauDefine", true).some((inner) => holdsCheckedTypes(inner, text) || holdsTypesInFunctions(inner, text, index)),
  );
}

function functionTokensIn(define: SyntaxNodeLike, text: string, index: LineIndex, cache?: LuauDocumentCache): Token[] {
  const readInner = (inner: SyntaxNodeLike) => functionTokensIn(inner, text, index, cache);
  const { functions } = splitDefinition(define, text, index, cache);
  return functions.flatMap((found) => functionTokens(found, text, index, readInner).tokens);
}

function functionTokens(
  { node, name }: DefinitionFunction,
  text: string,
  index: LineIndex,
  readInner: (define: SyntaxNodeLike) => Token[],
): LuauTokenizer {
  const out = new LuauTokenizer(text, index);
  out.source = 0;
  out.readDefinition = readInner;
  const [from, to] = trimmedRange(text, node.from, node.to);
  const write = (at: number, ...tokens: [kind: "keyword" | "name" | "symbol", text: string][]) => {
    for (const [kind, written] of tokens) out.synthetic(kind, written, at);
  };
  write(from, ["keyword", "do"]);
  if (name) {
    write(from, ["keyword", "local"], ["name", "self"], ["symbol", ":"], ["name", "any"], ["symbol", "="]);
    write(from, ["keyword", "nil"], ["symbol", "::"], ["name", "any"], ["symbol", ";"]);
  }
  write(from, ["keyword", "local"], ["name", LOCAL_NAME], ["symbol", "="]);
  out.read(node);
  if (name) {
    const at = out.tokens.findIndex((token) => token.to > token.from && token.from === name.from);
    if (node.name === "LuauMethodDefinition") out.tokens[at] = { ...out.tokens[at]!, kind: "keyword", text: "function" };
    else out.tokens.splice(at, 1);
  }
  write(to, ["symbol", ";"], ["keyword", "end"]);
  return out;
}
