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
    if (!this._readsValue) this.ReportMissingPath(this.name, this.diagnosticSource, false);
  }

  protected override get reportsUnresolvedPath(): boolean {
    return false;
  }
}
