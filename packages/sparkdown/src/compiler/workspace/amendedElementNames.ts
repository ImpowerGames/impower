import { VIEW_STRUCT_TYPE } from "../syntax/ruleNames";
import { collectViewElementNames } from "../syntax/viewElementNames";
import type { DefinitionAmendment } from "../types/definitionTypes";
import type { SparkleTrees } from "../types/sparkleTypes";

interface AmendmentBlock {
  record: DefinitionAmendment;
  sparkle?: SparkleTrees;
}

const treeNames = (sparkle: SparkleTrees | undefined): string[] =>
  (["views", "screens", "components"] as const).flatMap((kind) =>
    Object.keys(sparkle?.[kind] ?? {}).map((name) => `${kind}/${name}`),
  );

export class AmendedLoweringInputs {
  protected readonly _declared = new Set<string>();
  protected readonly _amendments: AmendmentBlock[] = [];

  constructor(builtin: SparkleTrees | undefined) {
    this.declare(builtin);
  }

  declare(sparkle: SparkleTrees | undefined): void {
    for (const name of treeNames(sparkle)) this._declared.add(name);
  }

  amend(amendment: AmendmentBlock | undefined): void {
    if (amendment) this._amendments.push(amendment);
  }

  addElementNames(target: Set<string>): void {
    for (const { record, sparkle } of this._amendments) {
      if (!sparkle || !treeNames(sparkle).every((name) => this._declared.has(name))) continue;
      collectViewElementNames(
        sparkle,
        record.type === VIEW_STRUCT_TYPE ? { [record.name]: record.struct } : undefined,
        target,
      );
    }
  }

  textFallback(
    defined: string,
    fallbackOf: (context: { [type: string]: { [name: string]: any } }) => string | undefined,
  ): string {
    let fallback = defined;
    for (const { record } of this._amendments) {
      const { mode, type, name, struct } = record;
      if (type !== "config" || name !== "interpreter") continue;
      fallback = fallbackOf({ [type]: { [name]: struct } }) ?? (mode === "replace" ? "" : fallback);
    }
    return fallback;
  }
}
