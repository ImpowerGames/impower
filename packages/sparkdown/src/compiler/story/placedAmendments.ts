import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import type { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import { VariableAssignment } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { Weave } from "../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import type { DefinitionAmendment, DefinitionLayerByName } from "../types/definitionTypes";
import type { SparkProgram } from "../types/programTypes";
import type { SparkleTrees } from "../types/sparkleTypes";

export interface PlacedAmendment {
  readonly record: DefinitionAmendment;
  readonly layers?: DefinitionLayerByName;
  readonly declaration?: VariableAssignment;
  readonly sparkle?: SparkleTrees;
}

export function amendmentDeclarationIn(content: readonly ParsedObject[] | undefined): VariableAssignment | undefined {
  for (const object of content ?? []) {
    const statements = object instanceof Weave ? object.content : [object];
    const found = statements.find((statement) => statement instanceof VariableAssignment && statement.amends);
    if (found instanceof VariableAssignment) return found;
  }
  return undefined;
}

type Definitions = Record<string, any>;

function amendmentDeclarations(
  amendments: readonly PlacedAmendment[],
  definitions: readonly Definitions[],
  builtins: Definitions | undefined,
): VariableAssignment[] {
  const defined = (name: string) =>
    !builtins || [builtins, ...definitions].some((source) => Object.hasOwn(source["style"] ?? {}, name));
  return amendments.flatMap(({ record, declaration }) =>
    declaration && (record.type !== "style" || defined(record.name)) ? [declaration] : [],
  );
}

function replaceSparkleTrees(program: SparkProgram, amendments: readonly PlacedAmendment[]): void {
  for (const { sparkle } of amendments) {
    for (const kind of ["views", "screens", "components"] as const) {
      const published = program.sparkle?.[kind];
      for (const [name, tree] of Object.entries(sparkle?.[kind] ?? {})) {
        if (published && Object.hasOwn(published, name)) published[name] = tree;
      }
    }
  }
}

export function placeAmendments(
  story: Story,
  program: SparkProgram,
  { amendments, context }: { readonly amendments: readonly PlacedAmendment[]; readonly context: readonly Definitions[] },
  builtins: Definitions | undefined,
): void {
  story.amendments = amendmentDeclarations(amendments, context, builtins);
  replaceSparkleTrees(program, amendments);
}
