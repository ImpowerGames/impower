import type { AnyDefinitionInspectorRegistration } from "./inspector/inspectorRegistry";
import { synthRegistration } from "./synth/synthRegistration";

export const builtinInspectors: readonly AnyDefinitionInspectorRegistration[] = [
  synthRegistration as unknown as AnyDefinitionInspectorRegistration,
];
