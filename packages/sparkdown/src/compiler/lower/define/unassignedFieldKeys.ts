import type { SyntaxNode } from "@lezer/common";
import { bodyFieldsWithoutAssignment, type FieldText } from "../../syntax/unassignedFields";
import type { ConfigField } from "./configDefineEval";
import { readConfigDefine } from "./configDefineReading";

const pendingKeys = (fields: readonly ConfigField[]): number[] =>
  fields.flatMap((field) => {
    if (field.kind === "pending") return [field.keySpan.from];
    return field.value.kind === "table" ? pendingKeys(field.value.fields) : [];
  });

export function unassignedFieldKeys(defines: readonly SyntaxNode[], text: FieldText): Set<number> {
  return new Set(
    defines.flatMap((define) => {
      const config = readConfigDefine(define, text.read);
      return config ? pendingKeys(config.fields) : bodyFieldsWithoutAssignment(define, text).map(({ key }) => key.from);
    }),
  );
}
