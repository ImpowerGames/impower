import { synthRegistration } from "../synth/synthRegistration";
import type { DefinitionInspector, DefinitionInspectorRegistration } from "./DefinitionInspector";

type AnyRegistration = DefinitionInspectorRegistration<never, DefinitionInspector>;

const registrations = new Map<string, AnyRegistration>([[synthRegistration.type, synthRegistration as unknown as AnyRegistration]]);

export function registerDefinitionInspector<S, I extends DefinitionInspector>(
  registration: DefinitionInspectorRegistration<S, I>,
): () => void {
  const registered = registration as unknown as AnyRegistration;
  registrations.set(registration.type, registered);
  return () => {
    if (registrations.get(registration.type) === registered) registrations.delete(registration.type);
  };
}

export function definitionInspectorRegistrations(): readonly AnyRegistration[] {
  return [...registrations.values()];
}

export function definitionInspectorRegistration(type: string): AnyRegistration | undefined {
  return registrations.get(type);
}
