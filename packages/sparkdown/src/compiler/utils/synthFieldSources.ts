import type { Tree } from "@lezer/common";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import type { Range } from "../types/SparkDiagnostic";
import type { SparkProgram } from "../types/SparkProgram";
import { defineDeclarationAt } from "./definitionDeclarationAt";
import { definitionFieldSources } from "./definitionFieldSources";
import { asSynthDeclaration } from "./synthDeclarationAt";

interface SynthNumberFieldBase {
  name: string;
  line: number;
  path: string;
  range: Range;
  text: string;
  step: number;
  min: number;
  max: number;
}

export type SynthNumberField =
  | (SynthNumberFieldBase & { calculated?: undefined; value: number })
  | (SynthNumberFieldBase & { calculated: true; value?: undefined });

function schemaRange(schema: unknown, path: string): [number, number, number] | undefined {
  let entry = schema;
  for (const key of path.split(".")) {
    if (Array.isArray(entry) && /^\d+$/.test(key)) {
      entry = entry[0];
      continue;
    }
    if (entry == null || typeof entry !== "object" || Array.isArray(entry)) return undefined;
    entry = (entry as Record<string, unknown>)[key];
  }
  if (!Array.isArray(entry) || entry.length < 3) return undefined;
  const [step, min, max] = entry;
  return typeof step === "number" && typeof min === "number" && typeof max === "number" ? [step, min, max] : undefined;
}

export function synthNumberFields(
  document: SparkdownDocument,
  tree: Tree,
  program: SparkProgram | undefined,
  schema: unknown,
): SynthNumberField[] {
  const fields: SynthNumberField[] = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== "LuauDefine") continue;
    const line = document.positionAt(node.from).line;
    const declaration = asSynthDeclaration(defineDeclarationAt(document, tree, line), program);
    if (!declaration || declaration.range.start.line !== line) continue;
    for (const [path, source] of Object.entries(definitionFieldSources(document, node))) {
      const calculated = source.kind === "expression";
      if (!calculated && (source.kind !== "literal" || typeof source.value !== "number")) continue;
      const range = schemaRange(schema, path);
      if (!range) continue;
      const [step, min, max] = range;
      const field = { name: declaration.name, line, path, range: source.range, text: document.getText(source.range), step, min, max };
      fields.push(typeof source.value === "number" ? { ...field, value: source.value } : { ...field, calculated: true });
    }
  }
  return fields;
}
