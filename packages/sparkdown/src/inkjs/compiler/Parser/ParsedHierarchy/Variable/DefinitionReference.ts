import { hasTypedValueCheck, OWN_KEYWORD_KINDS } from "../../../../../compiler/syntax/defineSyntax";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { isStdLibFunctionName } from "../../../../../program/stdlib/StdLibSignatures";
import { ConstValue, Op } from "../../../../../program/ProgramInstructions";
import { ObjectExpression, ObjectExpressionEntry } from "../Expression/ObjectExpression";
import { StringExpression } from "../Expression/StringExpression";
import type { Identifier } from "../Identifier";
import type { Story } from "../Story";
import { Text } from "../Text";
import { VariableReference } from "./VariableReference";

export interface DefinitionName {
  readonly $type: string;
  readonly $name: string;
}

export class DefinitionReference extends VariableReference {
  private readonly _table: ObjectExpression;
  private _namesDefinition = true;

  public warnsOfUnknownName = true;

  public libraryRefusal: string | null = null;

  public isPublishedOnly = false;

  constructor(
    pathIdentifiers: Identifier[],
    private readonly _isPlaceholder = false,
  ) {
    super(pathIdentifiers);
    const { $type, $name } = this.definitionName;
    this._table = new ObjectExpression([
      new ObjectExpressionEntry("$type", new StringExpression([new Text($type)])),
      new ObjectExpressionEntry("$name", new StringExpression([new Text($name)])),
    ]);
    this.AddContent(this._table);
  }

  get definitionName(): DefinitionName {
    const [$type, $name] = this.path;
    return { $type: $type!, $name: $name! };
  }

  get namesDefinition(): boolean {
    return this._namesDefinition;
  }

  override get canFail(): boolean {
    return !this._namesDefinition && !this._isPlaceholder && super.canFail;
  }

  override get resolutionKey(): string {
    return this._namesDefinition ? `${this.name}:definition` : super.resolutionKey;
  }

  public override PrepareIntoContainer(): void {
    super.PrepareIntoContainer();
    this._table.PrepareIntoContainer();
  }

  public override ResolveWith(context: Story): void {
    const { $type, $name } = this.definitionName;
    this._namesDefinition = !context.ReadsGlobalField($type, $name);
    if (this.libraryRefusal !== null && !this._namesDefinition && !context.HidesLibrary($type)) {
      if (isStdLibFunctionName(this.name)) this.Error(this.libraryRefusal, this.diagnosticSource);
      else this.ReportMissingPath(this.name, this.diagnosticSource, false);
      return;
    }
    super.ResolveWith(context);
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    if (!this._namesDefinition && !this._isPlaceholder) {
      super.EmitExpression(emitter);
      return;
    }
    emitter.recordResolution(this.resolutionKey);
    if (this._namesDefinition) emitter.emitObject(this._table);
    else emitter.emit(Op.Const, 0, ConstValue.Nil);
  }

  public override isOmittedFrom(emitter: ProgramEmitter): boolean {
    const isOmitted = this.isPublishedOnly && this._namesDefinition;
    if (isOmitted) emitter.recordResolution(this.resolutionKey);
    return isOmitted;
  }

  protected override get reportsUnresolvedPath(): boolean {
    const { $type } = this.definitionName;
    const isCheckedElsewhere = hasTypedValueCheck($type) || OWN_KEYWORD_KINDS.has($type);
    return this.warnsOfUnknownName && !this._isPlaceholder && !!this.identifier?.debugMetadata && !isCheckedElsewhere;
  }
}
