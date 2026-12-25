import { UNRESOLVED_PATH_CODE } from "../../../../../compiler/types/diagnosticTypes";
import type { Story } from "../Story";
import { VariableReference } from "./VariableReference";

export class DefinitionFieldReference extends VariableReference {
  private _readsValue = true;

  get readsValue(): boolean {
    return this._readsValue;
  }

  public override ResolveWith(context: Story): void {
    super.ResolveWith(context);
    const readsFlow = this.resolvedAs === "count" || this.resolvedAs === "function";
    this._readsValue = readsFlow || context.ReadsFieldAlong(this.path);
    if (this._readsValue) return;
    this.Error(`Cannot find item or path named \`${this.name}\``, this.diagnosticSource, false, this, {
      code: UNRESOLVED_PATH_CODE,
      data: { unresolved: this.name },
    });
  }

  protected override get reportsUnresolvedPath(): boolean {
    return false;
  }
}
