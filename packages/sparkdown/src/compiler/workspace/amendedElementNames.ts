import { LAYOUT_STRUCT_TYPE } from "../syntax/ruleNames";
import { collectLayoutElementNames, componentsInUse, elementTagsOf, sparkleElementNames } from "../syntax/layoutElementNames";
import { CONTENT_TAG } from "../syntax/contentKinds";
import { layoutKinds } from "../syntax/variantLayouts";
import type { DefinitionAmendment } from "../types/definitionTypes";
import type { SparkleTrees } from "../types/sparkleTypes";

interface AmendmentBlock {
  record: DefinitionAmendment;
  sparkle?: SparkleTrees;
}

const treeNames = (sparkle: SparkleTrees | undefined): string[] =>
  (["layouts", "components"] as const).flatMap((kind) =>
    Object.keys(sparkle?.[kind] ?? {}).map((name) => `${kind}/${name}`),
  );

const holdsContent = (tree: object): boolean => elementTagsOf(tree).includes(CONTENT_TAG);

export class AmendedLoweringInputs {
  protected readonly _declared = new Set<string>();
  protected readonly _trees = { layouts: {}, components: {} } satisfies SparkleTrees;
  protected readonly _amendments: AmendmentBlock[] = [];

  constructor(builtin: SparkleTrees | undefined) {
    this.declare(builtin);
  }

  declare(sparkle: SparkleTrees | undefined): void {
    for (const name of treeNames(sparkle)) this._declared.add(name);
    this.place(sparkle);
  }

  protected place(sparkle: SparkleTrees | undefined): void {
    Object.assign(this._trees.layouts, sparkle?.layouts);
    Object.assign(this._trees.components, sparkle?.components);
  }

  amend(amendment: AmendmentBlock | undefined): void {
    if (amendment) this._amendments.push(amendment);
  }

  addElementNames(target: Set<string>): void {
    for (const { record, sparkle } of this._amendments) {
      if (!sparkle || !treeNames(sparkle).every((name) => this._declared.has(name))) continue;
      collectLayoutElementNames(
        sparkle,
        record.type === LAYOUT_STRUCT_TYPE ? { [record.name]: record.struct } : undefined,
        target,
      );
      this.place(sparkle);
    }
    for (const [, component] of componentsInUse(this._trees)) {
      for (const name of component.builtin ? sparkleElementNames(component).named : []) target.add(name);
    }
    this.addContentKinds(target);
  }

  protected addContentKinds(target: Set<string>): void {
    const { layouts, components } = this._trees;
    if (![...Object.values<object>(layouts), ...Object.values<object>(components)].some(holdsContent)) return;
    for (const layout of Object.keys(layouts)) {
      for (const kind of layoutKinds(this._trees, layout)) target.add(kind);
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
