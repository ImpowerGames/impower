import type {
  DefinitionPoint,
  DefinitionResolver,
  InspectDefinitionResponse,
} from "../classes/messages/InspectDefinitionMessage";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import type { SparkdownDocumentRegistry } from "../classes/SparkdownDocumentRegistry";
import type { DefinitionDeclaration } from "../utils/definitionDeclarationAt";
import type { SparkProgram } from "./SparkProgram";

export interface DefinitionInspectionContext {
  readonly documents: SparkdownDocumentRegistry;
  readonly programs: readonly SparkProgram[];
  resolve: DefinitionResolver;
  currentPrograms(uri: string): SparkProgram[];
  declarationError(declaration: DefinitionDeclaration, document: SparkdownDocument, program?: SparkProgram): string | undefined;
  declarationId(uri: string, start: { line: number; character: number }, allocate: boolean): number | undefined;
}

export interface DefinitionInspection {
  noun: string;
  inspect(point: DefinitionPoint, context: DefinitionInspectionContext): InspectDefinitionResponse;
}

export type TypedDefinitionResolver = (
  type: string,
  program: SparkProgram,
  binding: string,
) => Record<string, unknown> | undefined;
