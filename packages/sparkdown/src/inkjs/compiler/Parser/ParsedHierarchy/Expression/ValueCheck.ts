import type { DebugMetadata } from "../../../../../compiler/diagnostics/DebugMetadata";
import type { Reported } from "../../../../../compiler/types/diagnosticTypes";
import { Identifier } from "../Identifier";
import type { Story } from "../Story";
import { Expression } from "./Expression";

export class ValueCheck extends Expression {
  constructor(
    private readonly _problem: () => Reported | null,
    at: DebugMetadata,
    unreadValue?: Expression,
  ) {
    super();
    if (unreadValue) this.AddContent(unreadValue);
    this.identifier = new Identifier("");
    this.identifier.debugMetadata = at;
  }

  override get typeName(): string {
    return "ValueCheck";
  }

  public override PrepareIntoContainer(): void {}

  public override ResolveWith(context: Story): void {
    super.ResolveWith(context);
    const problem = this._problem();
    if (problem !== null) this.Report(problem, this.identifier!);
  }
}
