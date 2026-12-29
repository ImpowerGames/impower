import {
  AstExprBinary,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIfElse,
  AstExprInterpString,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprUnary,
  AstExprVarargs,
  AstStatLocal,
  AstStatSparkdownStore,
  AstStatTypeAlias,
  AstStatTypeFunction,
  AstTypeGroup,
  AstTypeOptional,
  AstTypeReference,
  AstTypeTypeof,
  AstTypeUnion,
  type AstExpr,
  type AstGenericType,
  type AstType,
} from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { rawContext } from "../memo/recordingContext";
import type { DeclarationKind, FileDeclaration } from "./fileDeclarations";

const NIL_ADMITTING_TYPES: ReadonlySet<string> = new Set(["nil", "any", "unknown"]);

const VALUES_OTHER_THAN_NIL = [
  AstExprConstantBool,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprInterpString,
  AstExprTable,
];

function isMadeOfConstants(expr: AstExpr): boolean {
  if (expr instanceof AstExprGroup) return isMadeOfConstants(expr.expr);
  if (expr instanceof AstExprUnary) return isMadeOfConstants(expr.expr);
  if (expr instanceof AstExprBinary) return isMadeOfConstants(expr.left) && isMadeOfConstants(expr.right);
  return expr instanceof AstExprConstantBool || expr instanceof AstExprConstantNumber || expr instanceof AstExprConstantString;
}

type Admission = "admits" | "refuses" | "undecided";
type TypeArguments = ReadonlyMap<string, Admission>;

const either = (first: Admission, second: Admission): Admission => {
  if (first === "admits" || second === "admits") return "admits";
  return first === "undecided" || second === "undecided" ? "undecided" : "refuses";
};

const NO_ARGUMENTS: TypeArguments = new Map();

export type DeclarationReader = (kind: DeclarationKind, name: string) => FileDeclaration | undefined;

export const recordedDeclarations =
  (ctx: LowerContext, from: number): DeclarationReader =>
  (kind, name) => {
    const declaration = rawContext(ctx).fileDeclarations?.find(kind, name);
    ctx.recordRead?.({ kind, value: `${name}=${declaration?.text ?? ""}`, node: name, from });
    return declaration;
  };

export class NilAdmission {
  protected readonly _found = new Map<string, FileDeclaration | undefined>();
  protected readonly _decided = new Map<string, Admission>();
  protected readonly _deciding = new Map<string, number>();
  protected _restsOn = Infinity;
  protected readonly _own: TypeArguments;

  constructor(
    protected readonly declarationOf: DeclarationReader,
    generics: readonly AstGenericType[] = [],
  ) {
    this._own = new Map(generics.map(({ name }) => [name, "refuses"]));
  }

  admitsNil(annotation: AstType | undefined): boolean {
    return annotation !== undefined && this.ofType(annotation, this._own) !== "refuses";
  }

  protected ofType(type: AstType, given: TypeArguments): Admission {
    if (type instanceof AstTypeOptional) return "admits";
    if (type instanceof AstTypeGroup) return this.ofType(type.type, given);
    if (type instanceof AstTypeUnion) return this.ofUnion(type, given);
    if (type instanceof AstTypeTypeof) return this.ofExpression(type.expr, given);
    if (type instanceof AstTypeReference) return this.ofReference(type, given);
    return "refuses";
  }

  protected ofUnion(union: AstTypeUnion, given: TypeArguments): Admission {
    let admission: Admission = "refuses";
    for (const type of union.types) admission = either(admission, this.ofType(type, given));
    return admission;
  }

  protected ofReference(reference: AstTypeReference, given: TypeArguments): Admission {
    if (reference.prefix !== undefined) return "refuses";
    const own = given.get(reference.name);
    if (own) return own;
    if (NIL_ADMITTING_TYPES.has(reference.name)) return "admits";
    const declaration = this.find("typeDeclaration", reference.name);
    if (!declaration) return reference.hasParameterList ? "undecided" : "refuses";
    const alias = declaration.statement();
    if (alias instanceof AstStatTypeFunction) return "undecided";
    if (!(alias instanceof AstStatTypeAlias)) return "refuses";
    const passed = this.argumentsOf(alias, reference, given);
    return this.once(`type ${alias.name}<${[...passed.values()]}>`, () => this.ofType(alias.type, passed));
  }

  protected argumentsOf(alias: AstStatTypeAlias, reference: AstTypeReference, given: TypeArguments): TypeArguments {
    if (alias.generics.length === 0) return NO_ARGUMENTS;
    const passed = new Map<string, Admission>();
    alias.generics.forEach(({ name, defaultValue }, i) => {
      const argument = reference.parameters[i]?.type;
      if (argument) passed.set(name, this.ofType(argument, given));
      else passed.set(name, defaultValue ? this.ofType(defaultValue, passed) : "refuses");
    });
    return passed;
  }

  protected ofExpression(expr: AstExpr, given: TypeArguments): Admission {
    if (expr instanceof AstExprGroup) return this.ofExpression(expr.expr, given);
    if (expr instanceof AstExprTypeAssertion) return this.ofType(expr.annotation, given);
    if (expr instanceof AstExprConstantNil) return "admits";
    if (expr instanceof AstExprGlobal) return this.ofValue(expr.name);
    if (expr instanceof AstExprIfElse) {
      return either(this.ofExpression(expr.trueExpr, given), this.ofExpression(expr.falseExpr, given));
    }
    const refuses = isMadeOfConstants(expr) || VALUES_OTHER_THAN_NIL.some((value) => expr instanceof value);
    return refuses ? "refuses" : "undecided";
  }

  protected ofValue(name: string): Admission {
    const declaration = this.find("valueDeclaration", name);
    if (!declaration) return "undecided";
    if (declaration.isFunction) return "refuses";
    const statement = declaration.statement();
    if (statement instanceof AstStatSparkdownStore) {
      const i = statement.vars.findIndex((variable) => variable.name === name);
      return this.ofVariable(name, statement.annotations[i], statement.values, i);
    }
    if (statement instanceof AstStatLocal) {
      const i = statement.vars.findIndex((variable) => variable.name === name);
      return this.ofVariable(name, statement.vars[i]?.annotation, statement.values, i);
    }
    return "undecided";
  }

  protected ofVariable(name: string, annotation: AstType | undefined, values: readonly AstExpr[], i: number): Admission {
    return this.once(`value ${name}`, () => {
      if (annotation) return this.ofType(annotation, NO_ARGUMENTS);
      const value = values[i];
      if (value) return this.ofExpression(value, NO_ARGUMENTS);
      const last = values[values.length - 1];
      return last instanceof AstExprCall || last instanceof AstExprVarargs ? "undecided" : "admits";
    });
  }

  protected once(key: string, decide: () => Admission): Admission {
    const decided = this._decided.get(key);
    if (decided) return decided;
    const cycle = this._deciding.get(key);
    if (cycle !== undefined) {
      this._restsOn = Math.min(this._restsOn, cycle);
      return "undecided";
    }
    const restedOn = this._restsOn;
    this._restsOn = Infinity;
    const depth = this._deciding.size;
    this._deciding.set(key, depth);
    const admission = decide();
    this._deciding.delete(key);
    if (this._restsOn >= depth) {
      this._decided.set(key, admission);
      this._restsOn = restedOn;
    } else {
      this._restsOn = Math.min(this._restsOn, restedOn);
    }
    return admission;
  }

  protected find(kind: DeclarationKind, name: string): FileDeclaration | undefined {
    const key = `${kind} ${name}`;
    if (this._found.has(key)) return this._found.get(key);
    const declaration = this.declarationOf(kind, name);
    this._found.set(key, declaration);
    return declaration;
  }
}
