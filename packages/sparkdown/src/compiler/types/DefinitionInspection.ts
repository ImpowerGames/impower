import type {
  DefinitionPoint,
  DefinitionResolver,
  InspectDefinitionResponse,
} from "../classes/messages/InspectDefinitionMessage";
import type { SparkProgram } from "./SparkProgram";

export interface DefinitionInspection {
  noun: string;
  inspect(
    point: DefinitionPoint,
    programs: Iterable<SparkProgram>,
    resolve: DefinitionResolver,
  ): InspectDefinitionResponse;
}

export type TypedDefinitionResolver = (
  type: string,
  program: SparkProgram,
  binding: string,
) => Record<string, unknown> | undefined;
