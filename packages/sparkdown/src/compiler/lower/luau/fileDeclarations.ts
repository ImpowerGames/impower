import type { SyntaxNode, Tree } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { topLevelNodes } from "../../syntax/cstTraversal";
import {
  assignmentListName,
  scopeOf,
  topLevelStatements,
  unmarkedStatements,
  valueListAssignmentName,
  VARIABLE_DEFINITION_CONTENT_NAMES,
  VARIABLE_DEFINITION_NAMES,
} from "../../syntax/declarations";
import { isExplicitRuleName } from "../../syntax/ruleNames";
import type { AstStat } from "../../typecheck/luau/Ast";
import { readLuauBlock, type LuauDocumentCache } from "../../typecheck/bridge/readLuauAst";

export type DeclarationKind = "typeDeclaration" | "valueDeclaration";

export interface FileDeclaration {
  readonly text: string;
  readonly isFunction: boolean;
  statement(): AstStat | undefined;
}

type Declared = Map<string, FileDeclaration>;

const typeNameNode = (node: SyntaxNode): SyntaxNode | undefined => {
  if (isExplicitRuleName(node.name, "LuauDataTypeDeclaration")) return getDescendent("LuauTypeName", node);
  if (isExplicitRuleName(node.name, "LuauFunctionTypeDeclaration")) return getDescendent("LuauTypeFunctionName", node);
  return undefined;
};

const indexes = new WeakMap<Tree, FileDeclarations>();

export function fileDeclarationsOf(tree: Tree, documentText: () => string, cache?: LuauDocumentCache): FileDeclarations {
  let index = indexes.get(tree);
  if (!index) {
    index = new FileDeclarations(tree, documentText(), cache);
    indexes.set(tree, index);
  }
  return index;
}

export class FileDeclarations {
  protected _types?: Declared;
  protected _values?: Declared;
  protected _statements?: readonly SyntaxNode[];

  protected readonly readText = (from: number, to: number): string => this.documentText.slice(from, to);

  constructor(
    protected readonly tree: Tree,
    protected readonly documentText: string,
    protected readonly cache?: LuauDocumentCache,
  ) {}

  find(kind: DeclarationKind, name: string): FileDeclaration | undefined {
    const declared =
      kind === "typeDeclaration" ? (this._types ??= this.types()) : (this._values ??= this.values());
    return declared.get(name);
  }

  protected get statements(): readonly SyntaxNode[] {
    if (!this._statements) {
      const nodes = topLevelNodes(this.tree);
      const outsideFlows = topLevelStatements(nodes, this.readText);
      this._statements = nodes.filter((node) => outsideFlows.has(node.from)).flatMap(unmarkedStatements);
    }
    return this._statements;
  }

  protected types(): Declared {
    const declared: Declared = new Map();
    for (const node of this.statements) {
      const name = typeNameNode(node);
      if (name) this.declare(declared, name, node);
    }
    return declared;
  }

  protected values(): Declared {
    const declared: Declared = new Map();
    for (const node of this.statements) {
      if (node.name === "LuauFunctionDefinition") {
        const name = getDescendent("LuauFunctionDeclarationName", node);
        if (name && scopeOf(node, this.readText) !== "local") this.declare(declared, name, node);
      } else if (VARIABLE_DEFINITION_NAMES.has(node.name) && scopeOf(node, this.readText) !== "local") {
        for (const name of this.variableNames(node)) this.declare(declared, name, node);
      }
    }
    return declared;
  }

  protected variableNames(definition: SyntaxNode): SyntaxNode[] {
    const names: SyntaxNode[] = [];
    for (let part = definition.firstChild; part; part = part.nextSibling) {
      if (!VARIABLE_DEFINITION_CONTENT_NAMES.has(part.name)) continue;
      for (let child = part.firstChild; child; child = child.nextSibling) {
        const name = valueListAssignmentName(child) ? null : assignmentListName(child);
        if (name) names.push(name);
      }
    }
    return names;
  }

  protected declare(declared: Declared, nameNode: SyntaxNode, node: SyntaxNode): void {
    const name = this.documentText.slice(nameNode.from, nameNode.to).trim();
    if (declared.has(name)) return;
    const isFunction = node.name === "LuauFunctionDefinition";
    let statement: AstStat | undefined;
    declared.set(name, {
      text: isFunction ? "function" : this.documentText.slice(node.from, node.to).trim(),
      isFunction,
      statement: () => (statement ??= this.read(node)),
    });
  }

  protected read(node: SyntaxNode): AstStat | undefined {
    return readLuauBlock([node], this.documentText, false, {}, this.cache).root.body[0];
  }
}
