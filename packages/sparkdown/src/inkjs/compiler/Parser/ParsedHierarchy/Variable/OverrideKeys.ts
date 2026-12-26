// A colon is in no kind and no name, so no define an author writes can take
// one of these keys. `$override_typewriter` would be the key of
// `define override.typewriter`.
export const rootOverrideKey = (name: string): string => `$override:${name}`;

export const overriddenBuiltinKey = (name: string): string => `$prelude:${name}`;
