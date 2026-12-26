import type { SyntaxNode, Tree } from "@lezer/common";
import type { ConfigField } from "../../lower/define/configDefineReading";
import { amendModeOf, KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { defineHeader, defineKindNode } from "../../syntax/defineSyntax";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { typedDefines } from "../../typecheck/bridge/annotationTypes";
import type { LuauUnit } from "../../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { type AnnotationOf, ITEM, OPEN_KEY } from "../tables/definitionProperties";
import { definitionReading } from "./definitionReadings";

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

const placeOf = (type: string, name: string, path: readonly string[], amended: boolean): string => JSON.stringify([type, name, amended, ...path]);

const annotationsRead = new WeakMap<Tree, ReadonlyMap<string, string>>();

export type AnnotationsByPlace = ReadonlyMap<string, string>;

export interface BuiltinTypes {
  annotations: AnnotationsByPlace;
  declares: LuauUnit;
}

export function annotationsIn(tree: Tree, text: string, cache: LuauDocumentCache): AnnotationsByPlace {
  let found = annotationsRead.get(tree);
  if (found) return found;
  const annotations = new Map<string, string>();
  const read: Read = (from, to) => text.slice(from, to);
  for (const define of typedDefines(tree, text)) {
    const target = definedTarget(define, read);
    if (!target) continue;
    const amended = amendModeOf(define, read) !== undefined;
    const reading = definitionReading(define, tree, text, cache);
    const readFields = (fields: readonly ConfigField[], path: readonly string[]) => {
      for (const field of fields) {
        if (field.kind === "pending") continue;
        const at = [...path, field.kind === "field" ? field.key : ITEM];
        const annotation = reading.annotations.get(field);
        const place = placeOf(target.type, target.name, at, amended);
        if (annotation && !annotations.has(place)) annotations.set(place, annotation.text);
        if (field.value.kind === "table") readFields(field.value.fields, at);
      }
    };
    readFields(reading.fields, []);
    for (const { level, text } of reading.openAnnotations) {
      const place = placeOf(target.type, target.name, [...level, OPEN_KEY], amended);
      if (!annotations.has(place)) annotations.set(place, text);
    }
  }
  annotationsRead.set(tree, (found = annotations));
  return found;
}

export function annotationLookup(documents: readonly { uri: string; annotations: AnnotationsByPlace }[]): AnnotationOf {
  const read = documents.filter(({ annotations }) => annotations.size > 0);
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
