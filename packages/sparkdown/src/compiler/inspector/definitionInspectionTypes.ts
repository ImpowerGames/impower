import type {
  DefinitionDeclaration,
  DefinitionPoint,
  DefinitionResolver,
  InspectDefinitionResponse,
  TypedDefinitionResolver,
} from "../types/inspectionTypes";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import type { SparkProgram } from "../types/programTypes";

export type { TypedDefinitionResolver };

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
