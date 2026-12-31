import { setStructField } from "../../../../../program/StructDefinition";
import { storyTextData } from "../../../../../display/storyParts";
import { report as reportOf } from "../../../../../compiler/diagnostics/defineDiagnostics.ts";
import type { PlainText, Reported } from "../../../../../compiler/types/diagnosticTypes";
import valueDiagnostics from "../../../../../compiler/lower/define/configDefineEval.diagnostics.ts";
import { publishedConstant, publishedReference } from "../../../../../compiler/lower/define/publishedValues";
import { PartsExpression, staticStoryParts } from "../../../../../compiler/lower/display/partObjects";
import { DivertTarget } from "../Divert/DivertTarget";
import { ClosureExpression } from "../Expression/ClosureExpression";
import { Expression } from "../Expression/Expression";
import { NumberExpression } from "../Expression/NumberExpression";
import { ObjectExpression } from "../Expression/ObjectExpression";
import { PictureExpression } from "../Expression/PictureExpression";
import { StringExpression } from "../Expression/StringExpression";
import { FlowBase } from "../Flow/FlowBase";
import { FunctionCall } from "../FunctionCall";
import { Identifier } from "../Identifier";
import { ParsedObject } from "../Object";
import { DefinitionReference } from "../Variable/DefinitionReference";
import { VariableReference } from "../Variable/VariableReference";

type PropertyValueReport = (worded: Reported | PlainText, expression: Expression) => void;

export class StructPropertyDefinition extends ParsedObject {
  override get typeName(): string {
    return "StructProperty";
  }

  get key(): string {
    return `.${this.identifier?.name ?? ""}`;
  }

  constructor(
    identifier: Identifier,
    public readonly expression: Expression | null = null,
    private readonly isNumbered = false,
  ) {
    super();
    this.identifier = identifier;
  }

  public readonly GetValue = (
    report: PropertyValueReport = (worded, expression) => (typeof worded === "string" ? this.Error(worded, expression) : this.Report(worded, expression)),
  ): unknown => {
    if (this.expression === null) {
      return undefined;
    }
    return this.ValueOf(this.expression, this.isNumbered ? null : report);
  };

  private callsNoFunction(expression: Expression): boolean {
    const called =
      expression instanceof FunctionCall &&
      expression.isUserCall &&
      expression.proxyDivert.target?.ResolveFromContext(this);
    return !!called && !(called instanceof FlowBase && called.isFunction);
  }

  private ValueOf(expression: Expression, report: PropertyValueReport | null): unknown {
    const fail = (worded: Reported | PlainText): undefined => {
      report?.(worded, expression);
      return undefined;
    };
    if (expression instanceof NumberExpression) {
      return publishedConstant(expression.value, expression.library);
    }
    if (expression instanceof DefinitionReference) {
      return publishedReference(expression);
    }
    if (expression instanceof PictureExpression) {
      return expression.definitionName;
    }
    if (expression instanceof ClosureExpression) {
      return undefined;
    }
    if (expression instanceof StringExpression) {
      if (!expression.isSingleString) {
        fail("Property strings cannot contain any logic.");
        if (!report) {
          return undefined;
        }
      }
      return publishedConstant(expression.toString(), expression.library);
    }
    if (expression instanceof PartsExpression) {
      const parts = staticStoryParts(expression);
      if (!parts) return fail("Property story text cannot contain any logic.");
      return parts.some((part) => part.kind === "directive") ? undefined : storyTextData(parts);
    }
    if (expression instanceof ObjectExpression) {
      const written = expression.writtenFields;
      if (!written) {
        return undefined;
      }
      const items: unknown[] = [];
      const value: Record<string, unknown> = {};
      for (const [key, expr] of written.fields) {
        const field = this.ValueOf(expr, null);
        if (field === undefined) {
          return undefined;
        }
        if (written.isList) {
          items.push(field);
        } else {
          setStructField(value, key, field);
        }
      }
      return written.isList ? items : value;
    }
    if (expression instanceof VariableReference) {
      if (expression.readsVarargs) {
        return undefined;
      }
      if (expression.path === null) {
        return fail("Property reference is invalid.");
      }
      return undefined;
    }
    if (this.callsNoFunction(expression)) {
      return undefined;
    }
    if (report && expression instanceof DivertTarget) {
      expression.isRefusedValue = true;
    }
    return fail(reportOf(valueDiagnostics["unreadable-property-value"]));
  }

  protected override Prepare(): boolean {
    throw new Error("Not implemented.");
  }

  public override readonly toString = (): string => this.identifier?.name!;
}
