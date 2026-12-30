import { constantNumber, evaluateConfigDefine, fieldsInBlocks, type ConfigEvaluation } from "../../lower/define/configDefineEval";
import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import type { SourceSpan } from "../../lower/define/structSource";
import { pathNames } from "../../lower/expression/pathNames";
import { validateGivenMorph } from "../../morph/validateMorph";
import { isRecord } from "../../morph/morphValidationRules";
import { unreadFields } from "../../morph/unreadFields";
import { type ConfigDefineKind } from "../../syntax/defineSyntax";
import { poseContainers, type MorphIssue } from "../../syntax/morphPoseStates";
import { quoteLuauString } from "../../syntax/ruleNames";
import { isReference } from "../../types/mergedBlock";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { stringText } from "../../typecheck/bridge/readLuauWrites";
import {
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprGlobal,
  AstExprIndexName,
  AstExprUnary,
  QuoteStyle,
  UnaryOp,
  type AstExpr,
} from "../../typecheck/luau/Ast";
import { Location, Position } from "../../typecheck/luau/Location";
import { publishedReport, severityOfLevel } from "../../diagnostics/wordedDiagnostics";
import type { Range, SparkDiagnostic } from "../../types/diagnosticTypes";
import { wrongPropertyType } from "../referenceValidator";
import { refusedEffectName } from "../statement/typewriterEffects";
import { valueTypeOf } from "../tables/declarationExpectations";
import { isRecursiveType } from "../tables/definitionProperties";
import type { DefinedTarget } from "./definitionReadings";
import { typeNamed, valueOfType } from "./definitionValueTypes";
import type { ProgramDefinitions } from "./undeclaredProperties";

const MORPH = "morph";

const TYPEWRITER = "typewriter";

const NOWHERE: SourceSpan = { from: -1, to: -1 };

type Told = Pick<SparkDiagnostic, "code" | "severity" | "message" | "data">;

export interface RefusedValue {
  span: SourceSpan;
  told: (at: { uri: string; range: Range }) => Told;
}

type Definitions = Pick<ProgramDefinitions, "isType" | "view">;

class KnownValues {
  private text = "";
  private lines = 0;

  constructor(
    private readonly definitions: Definitions,
    private readonly isConstant: (value: SourceSpan) => boolean,
  ) {}

  evaluate(fields: readonly ConfigField[], kind: ConfigDefineKind): ConfigEvaluation & { fields: ConfigField[] } {
    const known = this.fieldsOf(fields);
    const { text } = this;
    const position = () => 0;
    const ctx = { read: (from: number, to: number) => text.slice(from, to), documentText: () => text, luauCache: new LuauDocumentCache(), lineNumber: position, characterNumber: position };
    return { ...evaluateConfigDefine(known, kind, ctx), fields: known };
  }

  private fieldsOf(fields: readonly ConfigField[]): ConfigField[] {
    return fields.map((field): ConfigField => {
      if (field.kind === "pending") return field;
      const value = this.valueOf(field.value);
      if (value) return { ...field, value };
      if (field.kind === "field") return { kind: "pending", key: field.key, keySpan: field.keySpan, line: field.line };
      return unknownItem(field.line);
    });
  }

  private valueOf(value: ConfigValue): ConfigValue | undefined {
    if (value.kind === "table") {
      const fields = this.fieldsOf(value.fields);
      return { ...value, fields: value.dropsKeys ? [...fields, unknownItem(NOWHERE)] : fields };
    }
    const expr = value.reported || this.isConstant(value.span) ? undefined : this.literalOf(value.expr);
    return expr && { ...value, expr };
  }

  private literalOf(expr: AstExpr): AstExpr | undefined {
    if (expr instanceof AstExprConstantString) return new AstExprConstantString(this.placed(quoteLuauString(stringText(expr))), expr.value, QuoteStyle.QuotedSimple);
    if (expr instanceof AstExprConstantBool) return new AstExprConstantBool(this.placed(String(expr.value)), expr.value);
    const number = constantNumber(expr);
    if (number !== null) return Number.isFinite(number) ? this.numberOf(number) : undefined;
    const [kind, name, ...rest] = pathNames(expr) ?? [];
    if (!kind || !name || rest.length > 0 || !this.definitions.isType(kind.name) || this.definitions.view.entry(kind.name, name.name) === undefined) return undefined;
    const at = this.placed(`${kind.name}.${name.name}`);
    return new AstExprIndexName(at, new AstExprGlobal(at, kind.name), name.name, at, at.begin, ".");
  }

  private numberOf(number: number): AstExpr {
    const at = this.placed(String(number));
    const size = new AstExprConstantNumber(at, Math.abs(number));
    return number < 0 ? new AstExprUnary(at, UnaryOp.Minus, size) : size;
  }

  private placed(text: string): Location {
    const line = this.lines;
    this.text += `${text}\n`;
    this.lines += 1;
    return new Location(new Position(line, 0), new Position(line, text.length));
  }
}

const HIDDEN = new Location(new Position(0, 0), new Position(0, 0));

const NIL = new AstExprConstantNil(HIDDEN);

const ANY = valueOfType(HIDDEN, typeNamed("any"));

const unknownItem = (line: SourceSpan): ConfigField => ({ kind: "item", line, misread: true, value: { kind: "scalar", expr: NIL, span: line, reported: true } });

const morphIssue = ({ from, to, report, message, severity }: MorphIssue): RefusedValue => ({
  span: { from, to },
  told: (at) => (report ? publishedReport(report, at) : { code: MORPH, severity: severityOfLevel(severity), message: { kind: "markdown", value: message } }),
});

const recordsIn = (value: unknown): Record<string, unknown>[] => (value && typeof value === "object" ? Object.values(value) : []).filter((held) => isRecord(held) && !isReference(held));

const emptyIn = (record: object): object[] =>
  Object.values(record).flatMap((held) => (!held || typeof held !== "object" ? [] : Object.keys(held).length === 0 ? [held] : emptyIn(held)));

function refusedInMorph(fields: readonly ConfigField[], values: KnownValues): RefusedValue[] {
  const { body, sources, issues } = values.evaluate(fields, MORPH);
  const { keyframes, timing, clips, paints, rest } = body;
  const unread = unreadFields(body, sources).map(({ path }) => path);
  const hasPoses = Array.isArray(keyframes) && keyframes.length > 0;
  const hasTrigger = isRecord(timing) && Object.hasOwn(timing, "trigger");
  const poses = poseContainers(body).flatMap(({ pose }) => (pose === rest ? recordsIn(pose) : [pose, ...recordsIn(pose)]));
  for (const partial of [...recordsIn(clips), ...recordsIn(paints), ...poses, ...emptyIn(body)]) (sources.get(partial)!.unread ??= []).push({ span: NOWHERE });
  const found = validateGivenMorph({
    name: NOWHERE,
    parent: null,
    block: NOWHERE,
    own: { struct: body, sources, issues },
    effective: body,
    parentEffective: null,
    timingWritten: new Set(),
    unread: [...unread, ...(hasPoses ? [] : [["keyframes"]]), ...(hasTrigger ? [] : [["timing", "trigger"]])],
  });
  return found.filter(({ from }) => from !== NOWHERE.from).map(morphIssue);
}

function refusedTypes({ type, name }: DefinedTarget, fields: readonly ConfigField[], definitions: Definitions, given: KnownValues): RefusedValue[] {
  const { values, fields: known } = given.evaluate(fields, type as ConfigDefineKind);
  const checked = type === "style" ? [...known, ...fieldsInBlocks(known)] : known;
  return checked.flatMap((field) => {
    const value = field.kind === "field" ? values.get(field) : undefined;
    if (field.kind !== "field" || value === undefined) return [];
    const wrong = wrongPropertyType([type, name, field.key], valueTypeOf(value), definitions.view);
    return wrong ? [{ span: field.value.span, told: (at) => publishedReport(wrong, at) }] : [];
  });
}

const refusedEffects = (fields: readonly ConfigField[], { view }: Definitions, isConstant: (value: SourceSpan) => boolean): RefusedValue[] =>
  fields.flatMap((field) => {
    if (field.kind !== "field" || field.value.kind !== "scalar") return [];
    const { expr, span, reported } = field.value;
    if (reported || isConstant(span) || !(expr instanceof AstExprConstantString)) return [];
    const refused = refusedEffectName(field.key, stringText(expr), view);
    return refused ? [{ span, told: (at) => publishedReport(refused, at) }] : [];
  });

export function refusedGivenValues(target: DefinedTarget, fields: readonly ConfigField[], definitions: Definitions, isConstant: (value: SourceSpan) => boolean): RefusedValue[] {
  const values = new KnownValues(definitions, isConstant);
  if (isRecursiveType(definitions.view, target.type)) return refusedTypes(target, fields, definitions, values);
  if (target.type === TYPEWRITER) return refusedEffects(fields, definitions, isConstant);
  return target.type === MORPH ? refusedInMorph(fields, values) : [];
}

export const withoutValuesAt = (fields: readonly ConfigField[], refused: readonly SourceSpan[]): ConfigField[] =>
  fields.map((field) => {
    if (field.kind === "pending" || refused.length === 0) return field;
    const { value } = field;
    if (refused.some(({ from, to }) => from <= value.span.from && value.span.to <= to)) return { ...field, value: { kind: "scalar", expr: ANY, span: value.span, reported: true } };
    return value.kind === "table" ? { ...field, value: { ...value, fields: withoutValuesAt(value.fields, refused) } } : field;
  });
