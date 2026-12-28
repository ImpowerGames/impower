import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import {
  AstExprCall,
  AstExprConstantNil,
  AstExprGroup,
  AstExprSparkdownCallShorthand,
  AstExprTypeAssertion,
  AstExprVarargs,
  type AstExpr,
} from "../../typecheck/luau/Ast";
import type { ProjectReadView } from "../contracts";
import { isBuiltinList, ITEM } from "../tables/definitionProperties";
import type { DefinedTarget } from "./definitionReadings";

type ListItem = ConfigField & { kind: "item" };

export const LIST_GAP_MESSAGE = "The numbers of a list must run from 1 without a gap.";

export const withoutBrackets = (value: AstExpr): AstExpr => (value instanceof AstExprGroup || value instanceof AstExprTypeAssertion ? withoutBrackets(value.expr) : value);

export const givesNil = ({ value }: Exclude<ConfigField, { kind: "pending" }>): boolean => value.kind === "scalar" && withoutBrackets(value.expr) instanceof AstExprConstantNil;

const mayGiveSeveral = (expr: AstExpr): boolean =>
  expr instanceof AstExprCall || expr instanceof AstExprSparkdownCallShorthand || expr instanceof AstExprVarargs;

const WHOLE_NUMBER = /^[1-9][0-9]*$/;

export const runsFromOne = (keys: ReadonlySet<string>): boolean => [...keys].every((key) => WHOLE_NUMBER.test(key) && Number(key) <= keys.size);

export function isList({ fields, dropsKeys }: { fields: readonly ConfigField[]; dropsKeys?: true }): boolean {
  const keys = new Set<string>();
  let next = 1;
  for (const field of fields) {
    if (field.kind === "pending") continue;
    if (field.kind === "item" && field.misread) return false;
    const key = field.kind === "field" ? field.key : String(field.number ?? next++);
    if (givesNil(field)) keys.delete(key);
    else if (!WHOLE_NUMBER.test(key) && !fields.some((later) => later.kind !== "pending" && givesNil(later))) return false;
    else keys.add(key);
  }
  return !dropsKeys && keys.size > 0 && runsFromOne(keys);
}

function mayBeNoList({ fields, dropsKeys }: ConfigValue & { kind: "table" }): boolean {
  const last = fields.at(-1);
  return (
    dropsKeys === true ||
    fields.some((field) => (field.kind === "item" ? field.misread : field.kind === "pending" || !(WHOLE_NUMBER.test(field.key) || givesNil(field)))) ||
    (last?.kind === "item" && last.number === undefined && last.value.kind === "scalar" && mayGiveSeveral(last.value.expr))
  );
}

function itemOutOfRun(fields: readonly ConfigField[]): ListItem | undefined {
  const held = new Set<number>();
  let next = 1;
  for (const field of fields) {
    if (field.kind === "pending") continue;
    const number = field.kind === "field" ? Number(field.key) : (field.number ?? next++);
    if (givesNil(field)) held.delete(number);
    else held.add(number);
  }
  let length = 0;
  while (held.has(length + 1)) length += 1;
  const isOutOfRun = (number: number): boolean => !Number.isInteger(number) || number < 1 || number > length;
  return fields.find(
    (field): field is ListItem =>
      field.kind === "item" && field.number !== undefined && !givesNil(field) && held.has(field.number) && isOutOfRun(field.number),
  );
}

export function listGaps(
  fields: readonly ConfigField[],
  { type, name }: DefinedTarget,
  view: ProjectReadView,
): ListItem[] {
  const read = (fields: readonly ConfigField[], path: readonly string[]): ListItem[] =>
    fields.flatMap((field) => {
      if (field.kind === "pending" || field.value.kind !== "table") return [];
      const at = [...path, field.kind === "field" ? field.key : ITEM];
      const inside = read(field.value.fields, at);
      const found = mayBeNoList(field.value) ? undefined : itemOutOfRun(field.value.fields);
      return found && isBuiltinList(view, type, name, at) ? [found, ...inside] : inside;
    });
  return read(fields, []);
}
