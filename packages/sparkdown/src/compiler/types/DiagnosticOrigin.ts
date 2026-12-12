export const FAST_TIER_ORIGIN = "fast-tier";

export const PROJECT_ORIGINS_BEFORE_TYPES = [
  "parse",
  "start-scene",
  "resolve",
  "unreachable-branches",
  "builtin-global-collisions",
  "chunks",
  "files",
  "shared-luau-names",
  "declaration-locations",
  "scene-assets",
  "context",
  "engine-channels",
  "image-things",
  "style-images",
  "morph-channel",
  "references",
  "define-kinds",
  "image-attributes",
  "morphs",
  "write-targets",
  "showing-names",
  "style-image-values",
  "at-rule-lists",
  "cue-variants",
  "clear-targets",
  "stream-layouts",
  "variant-layouts",
  "speaker-names",
  "entry-templates",
  "lints",
] as const;

export const PROJECT_ORIGINS_FROM_TYPES = [
  "types",
  "stores",
  "synth-fields",
  "unsupported-construct",
  "declaration-warnings",
  "compile-throw",
] as const;

export type DiagnosticOrigin =
  | typeof FAST_TIER_ORIGIN
  | (typeof PROJECT_ORIGINS_BEFORE_TYPES)[number]
  | (typeof PROJECT_ORIGINS_FROM_TYPES)[number];

export const DIAGNOSTIC_ORIGINS: readonly DiagnosticOrigin[] = [
  FAST_TIER_ORIGIN,
  ...PROJECT_ORIGINS_BEFORE_TYPES,
  ...PROJECT_ORIGINS_FROM_TYPES,
];

export const COVERS_LUAU_SYNTAX: ReadonlySet<DiagnosticOrigin> = new Set(PROJECT_ORIGINS_BEFORE_TYPES);
