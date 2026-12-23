import { isKeyframePosition } from "../../syntax/keyframePositions";
import { ErrorType } from "../../types/Error";
import type { LowerContext } from "../context";
import type { InkDiagnostic } from "../types";
import { makeSource } from "../weave/debugMetadata";
import type { ConfigField } from "./configDefineEval";
import { KEYFRAMES_KEY } from "./structSource";

type NamedField = Extract<ConfigField, { kind: "field" }>;

const isBlock = (field: NamedField): boolean => field.value.kind === "table";

export function reportRepeatedFields(
  fields: readonly ConfigField[],
  dropped: ReadonlySet<ConfigField> | undefined,
  ctx: LowerContext,
  diagnostics: InkDiagnostic[],
  containerKey = "",
): void {
  const isPosition = (field: NamedField) =>
    containerKey === KEYFRAMES_KEY && isKeyframePosition(field.key);
  const read = fields.filter((field) => field.kind !== "pending" && !dropped?.has(field));
  const named = read.filter((field) => field.kind === "field");
  const readAsPositions = named.filter(isBlock).every(isPosition);
  const first = new Map<string, NamedField>();
  for (const field of named) {
    const { key, keySpan } = field;
    const earlier = first.get(key);
    if (!earlier) {
      first.set(key, field);
      continue;
    }
    const blocks = isBlock(field) && isBlock(earlier);
    if (blocks && readAsPositions && isPosition(field)) continue;
    const name = isPosition(field) ? `(${key})` : key;
    const advice = blocks ? `Write all of its fields in one \`${name}\` block.` : "Write it once.";
    diagnostics.push({
      message: `\`${name}\` is already written in this block. ${advice}`,
      severity: ErrorType.Error,
      source: makeSource(keySpan.from, keySpan.to, ctx),
    });
  }
  for (const field of read) {
    if (field.kind === "pending" || field.value.kind !== "table" || field.value.form !== "block") {
      continue;
    }
    const key = field.kind === "field" ? field.key : "";
    reportRepeatedFields(field.value.fields, dropped, ctx, diagnostics, key);
  }
}
