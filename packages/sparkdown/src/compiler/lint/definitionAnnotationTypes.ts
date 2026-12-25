import type { SyntaxNode, Tree } from "@lezer/common";
import { type ConfigField, readDefine } from "../lower/define/configDefineReading";
import { amendModeOf, KIND_DEFAULTS } from "../syntax/amendSyntax";
import { defineHeader, defineKindNode, propertyAnnotation } from "../syntax/defineSyntax";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { annotationText, typedDefines } from "../typecheck/bridge/annotationTypes";
import type { AnnotationOf } from "../validators/tables/definitionProperties";

type Read = (from: number, to: number) => string;

export interface DefinedTarget {
  type: string;
  name: string;
}

export function definedTarget(define: SyntaxNode, read: Read): DefinedTarget | undefined {
  const header = defineHeader(define);
  const written = header && getDescendent("LuauDefineName", header);
  if (!written) return undefined;
  const name = read(written.from, written.to).trim();
  const kind = defineKindNode(define);
  return kind ? { type: read(kind.from, kind.to).trim(), name } : { type: name, name: KIND_DEFAULTS };
}

export function annotationAt(tree: Tree, { keySpan }: Pick<ConfigField & { kind: "field" }, "keySpan">): SyntaxNode | null {
  let node: SyntaxNode | null = tree.resolveInner(keySpan.from, 1);
  while (node && node.name !== "LuauPropertyDefinition") node = node.parent;
  return node && propertyAnnotation(node);
}

const placeOf = (type: string, name: string, path: readonly string[], amended: boolean): string => JSON.stringify([type, name, amended, ...path]);

const annotationsRead = new WeakMap<Tree, ReadonlyMap<string, string>>();

function annotationsIn(tree: Tree, text: string): ReadonlyMap<string, string> {
  let found = annotationsRead.get(tree);
  if (found) return found;
  const annotations = new Map<string, string>();
  const read: Read = (from, to) => text.slice(from, to);
  for (const define of typedDefines(tree, text)) {
    const target = definedTarget(define, read);
    if (!target) continue;
    const amended = amendModeOf(define, read) !== undefined;
    const readFields = (fields: readonly ConfigField[], path: readonly string[]) => {
      for (const field of fields) {
        if (field.kind === "pending") continue;
        const at = [...path, field.kind === "field" ? field.key : "0"];
        const annotation = field.kind === "field" && field.typeTo !== undefined ? annotationAt(tree, field) : null;
        const place = placeOf(target.type, target.name, at, amended);
        if (annotation && !annotations.has(place)) annotations.set(place, annotationText(annotation, text));
        if (field.value.kind === "table") readFields(field.value.fields, at);
      }
    };
    readFields(readDefine(define, read).fields, []);
  }
  annotationsRead.set(tree, (found = annotations));
  return found;
}

export function definitionAnnotationsIn(documents: readonly { uri: string; tree: Tree; text: string }[]): AnnotationOf {
  const read = documents.map(({ uri, tree, text }) => ({ uri, annotations: annotationsIn(tree, text) })).filter(({ annotations }) => annotations.size > 0);
  return (type, name, path, amended) => {
    if (read.length === 0) return undefined;
    const place = placeOf(type, name, path, amended);
    for (const { uri, annotations } of read) {
      const written = annotations.get(place);
      if (written !== undefined) return `${uri}\u0002${written}`;
    }
    return undefined;
  };
}
