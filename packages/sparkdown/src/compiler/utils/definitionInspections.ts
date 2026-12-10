import type { DefinitionInspection } from "../types/DefinitionInspection";

const inspections = new Map<string, DefinitionInspection>();

export function registerDefinitionInspection(type: string, inspection: DefinitionInspection): () => void {
  inspections.set(type, inspection);
  return () => {
    if (inspections.get(type) === inspection) inspections.delete(type);
  };
}

export function definitionInspection(type: string): DefinitionInspection | undefined {
  return inspections.get(type);
}
