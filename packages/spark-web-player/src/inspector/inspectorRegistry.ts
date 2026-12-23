import type { DefinitionInspector, DefinitionInspectorRegistration } from "./DefinitionInspector";

export type AnyDefinitionInspectorRegistration = DefinitionInspectorRegistration<never, DefinitionInspector>;

const registrations = new Map<string, AnyDefinitionInspectorRegistration>();

export function registerDefinitionInspector<S, I extends DefinitionInspector>(
  registration: DefinitionInspectorRegistration<S, I>,
): () => void {
  const registered = registration as unknown as AnyDefinitionInspectorRegistration;
  registrations.set(registration.type, registered);
  return () => {
    if (registrations.get(registration.type) === registered) registrations.delete(registration.type);
  };
}

export function definitionInspectorRegistrations(): readonly AnyDefinitionInspectorRegistration[] {
  return [...registrations.values()];
}
