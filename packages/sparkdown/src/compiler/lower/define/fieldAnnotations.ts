import type { SyntaxNode, Tree } from "@lezer/common";
import { blockLevel, levelOpenAnnotations, propertyBlock } from "../../syntax/definitionAnnotations";
import { defineMemberContent, propertyAnnotation } from "../../syntax/defineSyntax";
import type { DefineFields } from "./configDefineReading";
import type { ConfigField } from "./configDefineEval";

export type FieldLevel = Pick<DefineFields, "fields"> & { openKeys?: DefineFields["openKeys"] };

export interface FieldAnnotations {
  ofFields: ReadonlyMap<ConfigField, SyntaxNode>;
  ofLevels: ReadonlyMap<readonly ConfigField[], SyntaxNode>;
}

function nodeAt(tree: Tree, offset: number, name: string): SyntaxNode | null {
  let node: SyntaxNode | null = tree.resolveInner(offset, 1);
  while (node && node.name !== name) node = node.parent;
  return node;
}

const propertyAt = (tree: Tree, { keySpan }: ConfigField & { kind: "field" }): SyntaxNode | null => nodeAt(tree, keySpan.from, "LuauPropertyDefinition");

function levelIn(tree: Tree, field: ConfigField): SyntaxNode | null {
  if (field.kind === "pending" || field.value.kind !== "table" || field.value.form !== "block") return null;
  const property = field.kind === "field" ? propertyAt(tree, field) : null;
  const block = field.kind === "item" ? nodeAt(tree, field.value.span.from, "LuauDefineBlock") : property && propertyBlock(property);
  return block && blockLevel(block);
}

export function fieldAnnotations(define: SyntaxNode, level: FieldLevel, tree: Tree): FieldAnnotations {
  const ofFields = new Map<ConfigField, SyntaxNode>();
  const ofLevels = new Map<readonly ConfigField[], SyntaxNode>();
  const readLevel = ({ fields, openKeys }: FieldLevel, nodeOf: () => SyntaxNode | null): void => {
    const node = openKeys ? nodeOf() : null;
    const [open] = node ? levelOpenAnnotations(node) : [];
    if (open) ofLevels.set(fields, open);
    for (const field of fields) {
      if (field.kind === "pending") continue;
      const property = field.kind === "field" && field.typeTo !== undefined ? propertyAt(tree, field) : null;
      const annotation = property && propertyAnnotation(property);
      if (annotation) ofFields.set(field, annotation);
      if (field.value.kind === "table") readLevel(field.value, () => levelIn(tree, field));
    }
  };
  readLevel(level, () => defineMemberContent(define));
  return { ofFields, ofLevels };
}
