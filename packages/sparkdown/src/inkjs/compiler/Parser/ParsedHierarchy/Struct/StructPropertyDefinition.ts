import { setStructField } from "../../../../../program/StructDefinition";
import { storyTextData } from "../../../../../display/storyParts";
import { publishedConstant, publishedReference } from "../../../../../compiler/lower/define/publishedValues";
import { PartsExpression, staticStoryParts } from "../../../../../compiler/lower/display/partObjects";
import { ClosureExpression } from "../Expression/ClosureExpression";
import { Expression } from "../Expression/Expression";
import { NumberExpression } from "../Expression/NumberExpression";
import { ObjectExpression } from "../Expression/ObjectExpression";
import { StringExpression } from "../Expression/StringExpression";
import { FlowBase } from "../Flow/FlowBase";
import { FunctionCall } from "../FunctionCall";
import { Identifier } from "../Identifier";
import { ParsedObject } from "../Object";
import { DefinitionReference } from "../Variable/DefinitionReference";
import { VariableReference } from "../Variable/VariableReference";

type PropertyValueReport = (message: string, expression: Expression) => void;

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
  ) {
    super();
    this.identifier = identifier;
  }

  public readonly GetValue = (
    report: PropertyValueReport = (message, expression) => this.Error(message, expression),
  ): unknown => {
    if (this.expression === null) {
      return undefined;
    }
    return this.ValueOf(this.expression, report);
  };

  private callsNoFunction(expression: Expression): boolean {
    const called =
      expression instanceof FunctionCall &&
      expression.isUserCall &&
      expression.proxyDivert.target?.ResolveFromContext(this);
    return !!called && !(called instanceof FlowBase && called.isFunction);
  }

  private ValueOf(expression: Expression, report: PropertyValueReport | null): unknown {
    const fail = (message: string): undefined => {
      report?.(message, expression);
      return undefined;
    };
    if (expression instanceof NumberExpression) {
      return publishedConstant(expression.value, expression.library);
    }
    if (expression instanceof DefinitionReference) {
      return publishedReference(expression);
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
      const entries = expression.entries;
      if (
        entries.length > 0 &&
        entries.every((entry, i) => entry.key === i + 1)
      ) {
        const items: unknown[] = [];
        for (const entry of entries) {
          const item = this.ValueOf(entry.value, null);
          if (item === undefined) {
            return undefined;
          }
          items.push(item);
        }
        return items;
      }
      const value: Record<string, unknown> = {};
      for (const entry of entries) {
        const key =
          typeof entry.key === "number"
            ? String(entry.key)
            : entry.key instanceof StringExpression && entry.key.isSingleString
              ? entry.key.toString()
              : entry.key;
        if (typeof key !== "string") {
          return undefined;
        }
        const field = this.ValueOf(entry.value, null);
        if (field === undefined) {
          return undefined;
        }
        setStructField(value, key, field);
      }
      return value;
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
    return fail("Initial value must be a number, string, boolean, or reference");
  }

  protected override Prepare(): boolean {
    throw new Error("Not implemented.");
  }

  public override readonly toString = (): string => this.identifier?.name!;
}
