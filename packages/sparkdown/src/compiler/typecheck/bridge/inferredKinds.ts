export const INFERRED_KINDS_URI = "inferred:kinds";

const NEXT_KIND = " | ";
const WRITTEN = `${INFERRED_KINDS_URI}\u0002`;
const INFERRED = new RegExp(`[ak]${WRITTEN}([\\w |]+)`, "g");

const INTERCHANGEABLE: readonly (readonly string[])[] = [
  ["image", "layeredimage", "filteredimage"],
  ["audio", "layeredaudio", "synth"],
];

export function inferredKindType(kind: string): string {
  const group = INTERCHANGEABLE.find((kinds) => kinds.includes(kind));
  return group ? `k${WRITTEN}${group.join(NEXT_KIND)}` : `a${WRITTEN}${kind}`;
}

export const isInferredKind = (type: string): boolean => type.startsWith(WRITTEN, 1);

export const kindsNamedIn = (inferred: string): string[] => inferred.split(NEXT_KIND);

export const inferredKindsIn = (shape: string): string[] => [...shape.matchAll(INFERRED)].map(([, written]) => written!);
