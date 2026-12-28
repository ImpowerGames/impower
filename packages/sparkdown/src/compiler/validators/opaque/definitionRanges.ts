import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import type { ConfigField } from "../../lower/define/configDefineReading";
import {
  AstExprConstantNumber,
  AstExprGroup,
  AstExprTypeAssertion,
  AstExprUnary,
  UnaryOp,
  type AstExpr,
} from "../../typecheck/luau/Ast";
import type { SparkdownCompilerDefinitions } from "../../types/configTypes";
import { ITEM } from "../tables/definitionProperties";
import type { DefinedTarget } from "./definitionReadings";
import diagnostics from "./definitionRanges.diagnostics.ts";

export type Schemas = SparkdownCompilerDefinitions["schemas"];

interface Bounds {
  min: number;
  max: number;
}

export interface NumberOutOfRange extends Bounds {
  field: ConfigField & { kind: "field" };
  value: number;
}

const isIndex = (key: string): boolean => key !== "" && !Number.isNaN(Number(key));

const inSchema = (schema: unknown, key: string): unknown => {
  if (Array.isArray(schema)) return isIndex(key) ? schema[0] : undefined;
  return schema !== null && typeof schema === "object" && Object.hasOwn(schema, key) ? (schema as Record<string, unknown>)[key] : undefined;
};

const boundsIn = (options: unknown): Bounds | undefined => {
  if (!Array.isArray(options)) return undefined;
  const [step, min, max] = options;
  return typeof step === "number" && typeof min === "number" && typeof max === "number" ? { min, max } : undefined;
};

function boundsAt(schema: Record<string, unknown>, path: readonly string[]): Bounds | undefined {
  const { $limits: limits } = schema;
  const isLimit = limits === "all" || (Array.isArray(limits) && limits.includes(path.filter((key) => !isIndex(key)).join(".")));
  return isLimit ? boundsIn(path.reduce(inSchema, schema)) : undefined;
}

function numberIn(expr: AstExpr): number | undefined {
  if (expr instanceof AstExprGroup || expr instanceof AstExprTypeAssertion) return numberIn(expr.expr);
  if (expr instanceof AstExprUnary && expr.op === UnaryOp.Minus) {
    const value = numberIn(expr.expr);
    return value === undefined ? undefined : -value;
  }
  return expr instanceof AstExprConstantNumber && Number.isFinite(expr.value) ? expr.value : undefined;
}

export function numbersOutOfRange(fields: readonly ConfigField[], { type }: DefinedTarget, schemas: Schemas): NumberOutOfRange[] {
  const schema = schemas?.[type]?.["$schema"];
  if (!schema?.$limits) return [];
  const read = (fields: readonly ConfigField[], path: readonly string[]): NumberOutOfRange[] =>
    fields.flatMap((field) => {
      if (field.kind === "pending" || (field.kind === "item" && field.misread)) return [];
      const at = [...path, field.kind === "field" ? field.key : ITEM];
      if (field.value.kind === "table") return read(field.value.fields, at);
      const value = field.kind === "field" && !field.value.reported ? numberIn(field.value.expr) : undefined;
      const bounds = value === undefined ? undefined : boundsAt(schema, at);
      if (field.kind !== "field" || value === undefined || !bounds || (value >= bounds.min && value <= bounds.max)) return [];
      return [{ ...bounds, field, value }];
    });
  return read(fields, []);
}

export const outOfRangeReport = ({ field, value, min, max }: NumberOutOfRange): Reported =>
  report(diagnostics["out-of-range"], { property: field.key, value, value_min: min, value_max: max });
