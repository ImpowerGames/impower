import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import { ValueCheck } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ValueCheck";
import { DefinitionReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefinitionReference";
import { ConfigConstant, ConfigVariable, type DefineProperty, propertyContextValue } from "../define/defineScalars";
import type { SourceSpan, StructSource } from "../define/structSource";
import { ContextVariable, UNREAD_VALUE } from "../../syntax/contextEntries";
import { FRAMING_FIELDS } from "../../syntax/fixedFields";
import { isStartAfterValue, START_AFTER } from "../../syntax/startAfter";
import { rangeOf } from "../luau/luauAst";
import { buildDebugMetadata, makeSource } from "../weave/debugMetadata";
import diagnostics from "./validateConfigDefineBody.diagnostics.ts";

// value-level: the shape of one framing field's already-read value
const PERCENTAGE = /^-?(?:\d+(?:[.]\d*)?|[.]\d+)%$/;

function framingValueProblem(key: string, value: unknown): Reported | null {
  if (key === "zoom") {
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? null
      : report(diagnostics["invalid-framing-zoom"]);
  }
  // value-level: the already-read value of the `x` or `y` field
  return typeof value === "string" && PERCENTAGE.test(value)
    ? null
    : report(diagnostics[key === "x" ? "invalid-framing-x" : "invalid-framing-y"]);
}

function readValueProblem(key: string, value: ConfigVariable): Reported | null {
  if (value instanceof ConfigConstant) return value.isRead ? framingValueProblem(key, value.value) : null;
  const { expression } = value;
  return expression instanceof DefinitionReference && expression.namesDefinition
    ? framingValueProblem(key, expression.definitionName)
    : null;
}

export function validateTypewriterBody(properties: readonly DefineProperty[], ctx: LowerContext): void {
  for (const prop of properties) {
    const value = !prop.key && prop.name === START_AFTER ? propertyContextValue(prop, ctx) : undefined;
    if (value === undefined || value === UNREAD_VALUE || value instanceof ContextVariable || isStartAfterValue(value)) continue;
    const { from, to } = prop.value ? rangeOf(prop.value.expr.location, ctx) : prop.node;
    ctx.diagnostics?.push({
      report: report(diagnostics["invalid-start-after"]),
      source: makeSource(from, to, ctx),
    });
  }
}

export function validateFramingBody(
  body: Record<string, unknown>,
  source: StructSource | undefined,
  fallback: SourceSpan,
  ctx: LowerContext,
  checks: ValueCheck[],
): InkDiagnostic[] {
  const found: InkDiagnostic[] = [];
  const push = (problem: Reported, span: SourceSpan | undefined) => {
    const at = span ?? fallback;
    found.push({ report: problem, source: makeSource(at.from, at.to, ctx) });
  };
  for (const [key, value] of Object.entries(body)) {
    if (!FRAMING_FIELDS.has(key)) {
      push(report(diagnostics["unknown-framing-field"], { field: key }), source?.keys.get(key));
    } else if (value instanceof ConfigVariable) {
      const { from, to } = source?.values.get(key) ?? fallback;
      checks.push(new ValueCheck(() => readValueProblem(key, value), buildDebugMetadata(from, to, ctx)));
    } else {
      const problem = framingValueProblem(key, value);
      if (problem !== null) push(problem, source?.values.get(key));
    }
  }
  return found;
}
