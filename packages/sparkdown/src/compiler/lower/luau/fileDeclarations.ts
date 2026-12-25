import type { SyntaxNode, Tree } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { topLevelNodes } from "../../syntax/cstTraversal";
import {
  assignmentListName,
  scopeOf,
  valueListAssignmentName,
  VARIABLE_DEFINITION_CONTENT_NAMES,
  VARIABLE_DEFINITION_NAMES,
} from "../../syntax/declarations";
import type { AstStat } from "../../typecheck/luau/Ast";
import { readLuauBlock, type LuauDocumentCache } from "../../typecheck/bridge/readLuauAst";

export type DeclarationKind = "typeDeclaration" | "valueDeclaration";

export interface FileDeclaration {
  readonly text: string;
  readonly isFunction: boolean;
  statement(): AstStat | undefined;
}

type Declared = Map<string, FileDeclaration>;

const TYPE_DECLARATION_NAMES: Readonly<Record<string, string>> = {
  LuauDataTypeDeclaration: "LuauTypeName",
  LuauFunctionTypeDeclaration: "LuauTypeFunctionName",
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

  protected types(): Declared {
    const declared: Declared = new Map();
    for (const node of topLevelNodes(this.tree)) {
      const nameNode = TYPE_DECLARATION_NAMES[node.name];
      const name = nameNode && getDescendent(nameNode, node);
      if (name) this.declare(declared, name, node);
    }
    return declared;
  }

  protected values(): Declared {
    const declared: Declared = new Map();
    const read = (from: number, to: number) => this.documentText.slice(from, to);
    for (const node of topLevelNodes(this.tree)) {
      if (node.name === "LuauFunctionDefinition") {
        const name = getDescendent("LuauFunctionDeclarationName", node);
        if (name && scopeOf(node, read) !== "local") this.declare(declared, name, node);
      } else if (VARIABLE_DEFINITION_NAMES.has(node.name) && scopeOf(node, read) !== "local") {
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
