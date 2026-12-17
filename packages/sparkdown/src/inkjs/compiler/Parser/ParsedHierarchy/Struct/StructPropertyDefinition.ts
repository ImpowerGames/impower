import { setStructField } from "../../../../../runtime/StructDefinition";
import { storyTextData } from "../../../../../display/storyParts";
import { PartsExpression, staticStoryParts } from "../../../../../compiler/lower/utils/partObjects";
import { ClosureExpression } from "../Expression/ClosureExpression";
import { Expression } from "../Expression/Expression";
import { NumberExpression } from "../Expression/NumberExpression";
import { ObjectExpression } from "../Expression/ObjectExpression";
import { StringExpression } from "../Expression/StringExpression";
import { Identifier } from "../Identifier";
import { ParsedObject } from "../Object";
import { VariableReference } from "../Variable/VariableReference";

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

  public readonly GetValue = (): unknown => {
    if (this.expression === null) {
      return undefined;
    }
    return this.ValueOf(this.expression, true);
  };

  private ValueOf(expression: Expression, report: boolean): unknown {
    const fail = (message: string): undefined => {
      if (report) {
        this.Error(message, expression);
      }
      return undefined;
    };
    if (expression instanceof NumberExpression) {
      return expression.value;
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
      return expression.toString();
    }
    if (expression instanceof PartsExpression) {
      const parts = staticStoryParts(expression);
      if (!parts) return fail("Property story text cannot contain any logic.");
      if (parts.some((part) => part.kind === "directive")) {
        return fail("Property story text cannot hold a directive; write it on the line that shows the text.");
      }
      return storyTextData(parts);
    }
    if (expression instanceof ObjectExpression) {
      const entries = expression.entries;
      if (
        entries.length > 0 &&
        entries.every((entry, i) => entry.key === i + 1)
      ) {
        const items: unknown[] = [];
        for (const entry of entries) {
          const item = this.ValueOf(entry.value, false);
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
        const field = this.ValueOf(entry.value, false);
        if (field === undefined) {
          return undefined;
        }
        setStructField(value, key, field);
      }
      return value;
    }
    if (expression instanceof VariableReference) {
      if (expression.path === null) {
        return fail("Property reference is invalid.");
      }
      if (expression.path.length === 1) {
        return { $type: "", $name: expression.path[0] || "" };
      }
      if (expression.path.length === 2) {
        return {
          $type: expression.path[0] || "",
          $name: expression.path[1] || "",
        };
      }
      if (expression.path.length > 2) {
        return fail("Property cannot reference another property.");
      }
    }
    return fail("Initial value must be a number, string, boolean, or reference");
  }

  protected override Prepare(): boolean {
    throw new Error("Not implemented.");
  }

  public override readonly toString = (): string => this.identifier?.name!;
}
