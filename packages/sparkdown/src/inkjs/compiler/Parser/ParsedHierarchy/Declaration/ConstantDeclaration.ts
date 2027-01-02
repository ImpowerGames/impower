import { Expression } from "../Expression/Expression";
import { NumberExpression } from "../Expression/NumberExpression";
import { StringExpression } from "../Expression/StringExpression";
import { FunctionCall } from "../FunctionCall";
import { ParsedObject } from "../Object";
import { Story } from "../Story";
import { report } from "../../../../../compiler/diagnostics/defineDiagnostics.ts";
import diagnostics from "./ConstantDeclaration.diagnostics.ts";
import { readableVariableName } from "../../../../../program/ProgramSymbols";
import { SymbolType } from "../SymbolType";
import { Identifier } from "../Identifier";
import { VariableReference } from "../Variable/VariableReference";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";

export class ConstantDeclaration extends ParsedObject {
  get constantName(): string | undefined {
    return this.identifier?.name;
  }

  private _expression: Expression | null = null;

  get expression(): Expression {
    if (!this._expression) {
      throw new Error();
    }

    return this._expression;
  }

  constructor(name: Identifier, assignedExpression: Expression) {
    super();

    this.identifier = name;

    // Defensive programming in case parsing of assignedExpression failed
    if (assignedExpression) {
      this._expression = this.AddContent(assignedExpression) as Expression;
    }
  }

  override get typeName(): string {
    return "const";
  }

  override get hidesLibraryFunction(): boolean {
    return true;
  }

  private _references: VariableReference[] | null = null;

  /** The names its initializer reads, in the order a walk of the
   *  initializer finds them. A constant's syntax does not change once it is
   *  lowered, so the initializer is walked once, however many compiles carry
   *  it (the program path's resolver visits no object of a statement it
   *  carries); a name is read from its reference each time, as the walk
   *  read it. */
  get referencedNames(): string[] {
    this._references ??= this.expression.FindAll(VariableReference)();
    const names: string[] = [];
    for (const ref of this._references) {
      if (ref.name) {
        names.push(ref.name);
      }
    }
    return names;
  }

  private _libraryPaths: (readonly string[])[] | null = null;

  get libraryPaths(): readonly (readonly string[])[] {
    this._libraryPaths ??= [
      ...this.expression.FindAll(NumberExpression)().map((n) => n.library?.path),
      ...this.expression.FindAll(StringExpression)().map((s) => s.library?.path),
      ...this.expression.FindAll(FunctionCall)().map((call) => call.libraryPath),
    ].filter((path) => path != null);
    return this._libraryPaths;
  }

  get dependencies(): string[] {
    return [
      ...this.referencedNames,
      ...this.libraryPaths
        .map(([library]) => library!)
        .filter((library) => library !== this.constantName),
    ];
  }

  // A constant runs nothing where it is written; it initializes with the
  // globals (see `VariableAssignment.EmitProgram`).
  public override EmitProgram(_emitter: ProgramEmitter): void {}

  /** A registered constant's initializer is prepared with the globals. One
   *  the story leaves out of them prepares its own here, as `ResolveWith`
   *  still resolves it for the mistakes inside it. */
  protected override Prepare(): boolean {
    if (!this.story.IsRegisteredConstant(this)) {
      this._expression?.prepare();
    }
    return false;
  }

  public override ResolveWith(context: Story) {
    super.ResolveWith(context);
    context.CheckForNamingCollisions(this, this.identifier!, SymbolType.Var);

    // A constant is initialized before every mutable global, so it can only be
    // built from other constants — reading a `store` here would see nil. This
    // used to fail as a silent whole-program compile failure instead.
    for (const name of context.NonConstantInitializerRefs(this)) {
      this.Report(report(diagnostics["const-from-other-value"], { name: readableVariableName(name) }), this.identifier);
    }

    // Reading a constant that itself couldn't be registered (cycle member, or
    // transitively invalid) is the same failure one step removed. Reporting
    // it here means every member of a bad chain gets a diagnostic instead of
    // only the one where the problem was first detected.
    const invalidRefs = this.dependencies.filter(
      (name) =>
        name !== this.constantName && context.unregisterableConstants.has(name),
    );
    for (const name of invalidRefs) {
      this.Report(report(diagnostics["const-from-invalid-const"], { name }), this.identifier);
    }
  }
}
