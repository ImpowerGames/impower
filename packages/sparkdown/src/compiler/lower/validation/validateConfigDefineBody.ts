import { ErrorType } from "../../types/Error";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import { ValueCheck } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ValueCheck";
import { DefinitionReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefinitionReference";
import { ConfigConstant, ConfigVariable, type DefineProperty, propertyContextValue } from "../define/defineScalars";
import type { SourceSpan, StructSource } from "../define/structSource";
import { ContextVariable, UNREAD_VALUE } from "../../syntax/contextEntries";
import { isStartAfterValue, START_AFTER } from "../../syntax/startAfter";
import { rangeOf } from "../luau/luauAst";
import { buildDebugMetadata, makeSource } from "../weave/debugMetadata";

const FRAMING_FIELDS: ReadonlySet<string> = new Set(["x", "y", "zoom"]);

// value-level: the shape of one framing field's already-read value
const PERCENTAGE = /^-?(?:\d+(?:[.]\d*)?|[.]\d+)%$/;

function framingValueProblem(key: string, value: unknown): string | null {
  if (key === "zoom") {
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? null
      : "`zoom` should be a number above zero, where `1` is the picture's size on its layer\n> e.g. `zoom = 1.2`";
  }
  // value-level: the already-read value of the `x` or `y` field
  return typeof value === "string" && PERCENTAGE.test(value)
    ? null
    : `\`${key}\` should be a percentage, where \`0%\` sets the picture's ${key === "x" ? "left" : "top"} edge on the layer's and \`100%\` its ${key === "x" ? "right" : "bottom"} edge\n> e.g. \`${key} = "60%"\``;
}

function readValueProblem(key: string, value: ConfigVariable): string | null {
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
      message:
        "`start_after` should be `resize`, where the text waits for its box to have its size, `motion`, where it waits until nothing in its box is moving, or `nothing`, where it starts with the line",
      severity: ErrorType.Warning,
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
  const diagnostics: InkDiagnostic[] = [];
  const report = (message: string, span: SourceSpan | undefined) => {
    const at = span ?? fallback;
    diagnostics.push({
      message,
      severity: ErrorType.Error,
      source: makeSource(at.from, at.to, ctx),
    });
  };
  for (const [key, value] of Object.entries(body)) {
    if (!FRAMING_FIELDS.has(key)) {
      report(
        `\`${key}\` is not a framing field. A framing sets \`x\`, \`y\` and \`zoom\`.\n> e.g. \`define framing.sofa { x = "60%", y = "100%", zoom = 1.2 }\``,
        source?.keys.get(key),
      );
    } else if (value instanceof ConfigVariable) {
      const { from, to } = source?.values.get(key) ?? fallback;
      checks.push(new ValueCheck(() => readValueProblem(key, value), buildDebugMetadata(from, to, ctx)));
    } else {
      const problem = framingValueProblem(key, value);
      if (problem !== null) report(problem, source?.values.get(key));
    }
  }
  return diagnostics;
}
